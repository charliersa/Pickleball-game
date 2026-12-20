'use strict';

/* ==========================================================
   進擊的匹克團・雙打競技場 遊戲邏輯
   座標皆為畫布像素（520 × 660），我方（team 0）在下半場。
   ========================================================== */

// ---------- 常數 ----------
const W = 520, H = 660;                           // 畫布尺寸
const L = 65, R = 455, T = 55, B = 605;           // 球場邊線：左、右、上（對手底線）、下（我方底線）
const N = 330;                                    // 球網 y
const CENTER_X = 260;                             // 中線 x
const KITCHEN_TOP = 245, KITCHEN_BOTTOM = 415;    // 廚房區（非截擊區）上下界

const WIN_SCORE = 7, WIN_MARGIN = 2;
const PLAYER_RADIUS = 17;
const PLAYER_SPEED = 210;                         // 玩家最高移動速度
const TEAMMATE_SPEED = 175;
const OPPONENT_SPEED = { easy: 125, normal: 185 };
const HIT_REACH = 65;                             // 可擊球的水平距離
const HIT_MAX_HEIGHT = 64;                        // 球高於此無法擊球
const SWING_TIME = 0.22;                          // 揮拍動畫秒數
const AIM_MIN_DRAG = 8;                           // 拖曳少於此像素視為點擊
const AIM_FULL_DRAG = 120;                        // 拖曳到此像素為滿力道

const COLOR = {
  lime: '#d7fb70',
  coral: '#ff986f',
  courtLine: '#d7e6cf',
  warn: '#ffbd77',
};

const DEFAULT_SHOT_TEXT = '短線丁克 · 長線抽球';

// ---------- DOM ----------
const $ = id => document.getElementById(id);
const canvas = $('game');
const ctx = canvas.getContext('2d');
const ui = {
  scoreA: $('scoreA'), scoreB: $('scoreB'), rally: $('rally'), status: $('status'),
  overlay: $('overlay'), title: $('title'), description: $('description'), start: $('start'),
  servePanel: $('servePanel'), serve: $('serve'), serveHint: $('serveHint'),
  shotType: $('shotType'), powerFill: $('powerFill'),
  pause: $('pause'), reset: $('reset'), switchBtn: $('switch'), difficulty: $('difficulty'),
  stick: $('stick'), knob: $('knob'), hit: $('hit'), aimArrow: $('aimArrow'),
};

// ---------- 遊戲狀態 ----------
let players = [];
let ball = {};
let score = [0, 0];
let active = 0;              // 玩家目前控制的隊員（0 或 1）
let playing = false, paused = false, over = false;
let rally = 0;
let waitingServe = false, serveTeam = 0;
let toast = 0;               // 狀態訊息剩餘顯示秒數
let pendingReset = false;    // 正在詢問「重新開賽？」
let lastFrame = 0;

// ---------- 輸入狀態 ----------
const keys = new Set();
const joy = { x: 0, y: 0 };                       // 觸控搖桿輸入（-1 ~ 1）
let stickPointer = null, moveOrigin = { x: 0, y: 0 };
const aim = { pointer: null, startX: 0, startY: 0, x: 0, y: -1, distance: 0, power: 0 };
let lastAim = { x: 0, y: -1, power: 0.5 };        // 空白鍵使用的上次方向
let shotQueue = null;                             // 等待命中的揮拍（短暫容錯）
let shotFlash = null;                             // 放開後殘留的瞄準預覽

// ---------- 工具 ----------
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const keyDown = (...names) => names.some(k => keys.has(k));

/* ==========================================================
   比賽流程
   ========================================================== */

function positions() {
  players = [
    { x: 160, y: 530, team: 0 },   // 你
    { x: 360, y: 505, team: 0 },   // 隊友
    { x: 160, y: 150, team: 1 },   // 電腦 1
    { x: 360, y: 130, team: 1 },   // 電腦 2
  ];
}

function updateScore() {
  ui.scoreA.textContent = score[0];
  ui.scoreB.textContent = score[1];
  ui.rally.textContent = rally;
}

function message(text, seconds = 2) {
  ui.status.textContent = text;
  toast = seconds;
}

function showOverlay(title, description, buttonText) {
  ui.title.textContent = title;
  ui.description.textContent = description;
  ui.start.textContent = buttonText;
  ui.overlay.hidden = false;
}

/** 清除所有進行中的輸入（搖桿、瞄準、按鍵） */
function clearInput() {
  keys.clear();
  releaseStick();
  clearSwing();
}

function reset() {
  lastAim = { x: 0, y: -1, power: 0.5 };
  score = [0, 0];
  active = 0;
  serveTeam = 0;
  over = false;
  playing = true;
  paused = false;
  ui.pause.textContent = '暫停';
  ui.overlay.hidden = true;
  newPoint();
}

function newPoint() {
  releaseStick();
  clearSwing();
  positions();
  rally = 0;
  updateScore();
  waitingServe = true;
  if (serveTeam === 0) active = 0;

  // 發球員站在底線外
  const server = players[serveTeam ? 2 : 0];
  server.y = serveTeam ? T - 28 : B + 28;
  ball = { x: server.x, y: server.y, z: 15, flight: false, last: serveTeam };

  syncServeUI();
  message(servePrompt());
}

function servePrompt() {
  return serveTeam
    ? '對手等待中 · 按「準備接發球」開始'
    : '輪到你發球 · 準備好後按「發球」';
}

function syncServeUI() {
  const waiting = playing && waitingServe && !over;
  ui.servePanel.hidden = !waiting;
  ui.serve.disabled = !waiting || paused;
  ui.serve.textContent = serveTeam ? '準備接發球' : '發球';
  ui.serveHint.textContent = serveTeam ? '對手等你準備好，沒有倒數' : '準備好再發球，沒有倒數';
}

function serveNow() {
  if (!playing || paused || over || !waitingServe) return;
  const server = players[serveTeam ? 2 : 0];
  waitingServe = false;
  clearInput();
  launch(server, 360, serveTeam ? 510 : 150);
  server.swing = SWING_TIME;
  syncServeUI();
  message(serveTeam ? '對手已發球，準備回擊' : '你已發球，進入回合');
}

/** 某隊得分；達勝利條件則結束比賽，否則換發球開始下一分 */
function point(team, why) {
  releaseStick();
  clearSwing();
  score[team]++;
  updateScore();

  if (score[team] >= WIN_SCORE && Math.abs(score[0] - score[1]) >= WIN_MARGIN) {
    over = true;
    playing = false;
    waitingServe = false;
    syncServeUI();
    showOverlay(
      team === 0 ? '青檸隊獲勝！' : '珊瑚隊獲勝',
      score[0] + ' : ' + score[1] + ' · ' + (team === 0 ? '漂亮的雙打配合！' : '再來一場，找回節奏。'),
      '再戰一場'
    );
    message('比賽結束');
    // 通知其他模組（例如 line.js 顯示分享鈕）
    document.dispatchEvent(new CustomEvent('matchend', { detail: { score: [...score], winner: team } }));
    return;
  }

  serveTeam = 1 - serveTeam;
  newPoint();
  message((team === 0 ? '青檸隊' : '珊瑚隊') + '得分 · ' + why, 1.2);
}

function togglePause() {
  if (!playing) return;
  pendingReset = false;
  paused = !paused;
  ui.pause.textContent = paused ? '繼續' : '暫停';
  ui.overlay.hidden = !paused;
  if (paused) showOverlay('休息一下', '準備好再繼續這場雙打。', '繼續比賽');
  clearInput();
  syncServeUI();
}

/** 比賽進行中先暫停並詢問確認；否則直接重開 */
function requestReset() {
  if (!playing || over) { reset(); return; }
  clearInput();
  pendingReset = true;
  paused = true;
  showOverlay('重新開賽？', '目前比分將歸零。按下方按鈕開始新比賽，或按「繼續」返回。', '確認重新開賽');
  ui.pause.textContent = '繼續';
  syncServeUI();
}

function switchPlayer() {
  if (waitingServe && serveTeam === 0) {
    message('請先發球，再切換隊員');
    return;
  }
  releaseStick();
  clearSwing();
  active = 1 - active;
}

/* ==========================================================
   擊球
   ========================================================== */

/** 球員圓形代表落腳範圍；踩到廚房線也算在區內 */
function inKitchen(p) {
  const nearX = clamp(p.x, L, R);
  const nearY = clamp(p.y, KITCHEN_TOP, KITCHEN_BOTTOM);
  return Math.hypot(p.x - nearX, p.y - nearY) <= PLAYER_RADIUS;
}

/** 依力道（0~1）決定球速、弧度與球種 */
function shotProfile(direction) {
  const power = clamp(direction.power ?? 0.5, 0, 1);
  return {
    power,
    speed: 130 + 500 * power,
    arc: 75 - 40 * power,
    name: power < 0.35 ? '丁克球' : power < 0.7 ? '推球' : '抽球',
    pace: power < 0.35 ? '慢速' : power < 0.7 ? '中速' : '快速',
  };
}

function dragPower(distance) {
  return clamp((distance - AIM_MIN_DRAG) / (AIM_FULL_DRAG - AIM_MIN_DRAG), 0, 1);
}

/** 依球員位置與力道計算落點：力道越大落點越遠 */
function shotTarget(p, direction) {
  const profile = shotProfile(direction);
  const near = clamp(p.y - (N - 35), 65, 180);
  const far = clamp(p.y - 100, 180, 540);
  const range = near + (far - near) * profile.power;
  return { x: p.x + direction.x * range, y: p.y + direction.y * range };
}

/** 落點是否在場內且過網 */
function targetLegal(p, target) {
  const inside = target.x >= L && target.x <= R && target.y >= T && target.y <= B;
  return inside && (p.team === 0 ? target.y < N : target.y > N);
}

/** 讓球從球員 p 飛向 (tx, ty)；profile 為 null 時用電腦預設球路 */
function launch(p, tx, ty, profile = null) {
  ball = {
    x: p.x, y: p.y, z: 18,
    sx: p.x, sy: p.y, sz: 18,
    tx, ty,
    t: 0,
    duration: profile ? Math.hypot(tx - p.x, ty - p.y) / profile.speed : 1.1,
    arc: profile ? profile.arc : 100,
    power: profile ? profile.power : 0.5,
    bounces: 0,
    last: p.team,
    flight: true,
  };
  rally++;
  ui.rally.textContent = rally;
}

/** 第 i 位球員嘗試擊球；成功回傳 true */
function hit(i, direction = lastAim) {
  const p = players[i];
  if (!ball.flight || p.team === ball.last || ball.z > HIT_MAX_HEIGHT || dist(p, ball) > HIT_REACH) return false;

  if (ball.bounces === 0 && inKitchen(p)) {
    point(1 - p.team, '廚房區截擊犯規（含踩線）');
    return false;
  }

  const isPlayer = i === active;
  const target = isPlayer
    ? shotTarget(p, direction)
    : { x: 95 + Math.random() * 330, y: p.team === 0 ? 105 + Math.random() * 115 : 445 + Math.random() * 110 };

  launch(p, target.x, target.y, isPlayer ? shotProfile(direction) : null);

  const length = Math.hypot(target.x - p.x, target.y - p.y) || 1;
  p.shotDirection = { x: (target.x - p.x) / length, y: (target.y - p.y) / length };
  p.swing = SWING_TIME;
  message(isPlayer ? shotProfile(direction).name + '回擊！' : '隊友與對手正在拉鋸', 0.7);
  return true;
}

/** 玩家揮拍：排入短暫的命中佇列，讓稍早放開也能擊中 */
function requestSwing(direction) {
  if (!playing || paused || waitingServe) return;
  const p = players[active];
  const d = { x: direction.x, y: direction.y, power: clamp(direction.power ?? 0.5, 0, 1) };
  showPower(d);
  shotQueue = { player: active, direction: d, ttl: 0.16 };
  shotFlash = { x: p.x, y: p.y, direction: d, ttl: 0.25 };
  p.shotDirection = d;
  p.swing = SWING_TIME;
}

function showPower(direction) {
  const profile = shotProfile(direction);
  const pct = Math.round(profile.power * 100);
  ui.shotType.textContent = profile.name + ' · ' + profile.pace + ' · ' + pct + '%';
  ui.powerFill.style.width = pct + '%';
  ui.powerFill.style.background = profile.power >= 0.7 ? COLOR.warn : COLOR.lime;
}

function cancelAim() {
  const pointerId = aim.pointer;
  aim.pointer = null;
  aim.distance = 0;
  ui.hit.classList.remove('aiming');
  if (pointerId !== null && ui.hit.hasPointerCapture(pointerId)) ui.hit.releasePointerCapture(pointerId);
}

function clearSwing() {
  cancelAim();
  shotQueue = null;
  shotFlash = null;
  ui.shotType.textContent = DEFAULT_SHOT_TEXT;
  ui.powerFill.style.width = '0%';
}

/* ==========================================================
   每幀更新
   ========================================================== */

function move(p, tx, ty, speed, dt) {
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
  if (d > 2) {
    const f = Math.min(d, speed * dt) / d;
    p.x += dx * f;
    p.y += dy * f;
  }
  // 限制在自己半場
  p.x = clamp(p.x, 40, 480);
  p.y = clamp(p.y, p.team === 0 ? 352 : 22, p.team === 0 ? H - 22 : 308);
}

function step(dt) {
  if (!playing || paused) return;

  if (shotFlash) {
    shotFlash.ttl -= dt;
    if (shotFlash.ttl <= 0) shotFlash = null;
  }

  toast -= dt;
  if (waitingServe) {
    if (toast <= 0) ui.status.textContent = servePrompt();
    return;
  }
  if (toast <= 0) ui.status.textContent = rallyHint();

  moveActivePlayer(dt);
  updateComputerPlayers(dt);
  if (waitingServe || !playing) return;   // 電腦擊球可能已判分
  updateShotQueue(dt);
  if (waitingServe || !playing) return;   // 玩家擊球可能已判分
  updateBall(dt);
}

function rallyHint() {
  if (!inKitchen(players[active])) return '靠近球 · 滑動瞄準 · 放開出拍';
  return ball.last !== 0 && ball.bounces >= 1
    ? '球已落地 · 可在廚房區回擊'
    : '廚房區內（含踩線）· 必須等球落地再回擊';
}

function moveActivePlayer(dt) {
  const p = players[active];
  const dx = joy.x + (keyDown('ArrowRight', 'd') ? 1 : 0) - (keyDown('ArrowLeft', 'a') ? 1 : 0);
  const dy = joy.y + (keyDown('ArrowDown', 's') ? 1 : 0) - (keyDown('ArrowUp', 'w') ? 1 : 0);
  const magnitude = Math.hypot(dx, dy);
  const norm = Math.max(1, magnitude);
  move(p, p.x + dx / norm * 100, p.y + dy / norm * 100, PLAYER_SPEED * Math.min(1, magnitude), dt);
}

/** 電腦球員：接球方最近落點者去追球，其他人回到站位；球落地後自動回擊 */
function updateComputerPlayers(dt) {
  const receiving = 1 - ball.last;
  const nearest = players
    .map((p, i) => ({ p, i }))
    .filter(o => o.p.team === receiving)
    .sort((a, b) => Math.hypot(a.p.x - ball.tx, a.p.y - ball.ty) - Math.hypot(b.p.x - ball.tx, b.p.y - ball.ty))[0]?.i;

  players.forEach((p, i) => {
    p.swing = Math.max(0, (p.swing || 0) - dt);
    if (i === active || waitingServe || !playing) return;

    let tx = i % 2 ? 355 : 165;
    let ty = p.team === 0 ? 490 : 170;
    if (p.team === receiving && nearest === i) {
      tx = ball.tx;
      ty = ball.ty;
    }
    const speed = p.team === 0 ? TEAMMATE_SPEED : OPPONENT_SPEED[ui.difficulty.value === 'easy' ? 'easy' : 'normal'];
    move(p, tx, ty, speed, dt);
    if (p.team === receiving && ball.bounces >= 1) hit(i);
  });
}

function updateShotQueue(dt) {
  if (!shotQueue) return;
  const shot = shotQueue;
  if (shot.player !== active || hit(shot.player, shot.direction)) {
    shotQueue = null;
    return;
  }
  if (shotQueue !== shot) return;          // 犯規判分時已被清除
  shot.ttl -= dt;
  if (shot.ttl <= 0) {
    shotQueue = null;
    message('揮空了 · 靠近球，抓準時機放開', 0.9);
  }
}

function updateBall(dt) {
  if (!ball.flight) return;
  ball.t += dt;
  const u = clamp(ball.t / ball.duration, 0, 1);
  ball.x = ball.sx + (ball.tx - ball.sx) * u;
  ball.y = ball.sy + (ball.ty - ball.sy) * u;
  ball.z = ball.sz * (1 - u) + Math.sin(u * Math.PI) * (ball.bounces ? 38 : (ball.arc ?? 100));
  if (u < 1) return;

  // 落地判定
  if (ball.x < L || ball.x > R || ball.y < T || ball.y > B) { point(1 - ball.last, '出界'); return; }
  if (ball.last === 0 ? ball.y >= N : ball.y <= N) { point(1 - ball.last, '未過網'); return; }
  ball.bounces++;
  if (ball.bounces >= 2) { point(ball.last, '落地兩次'); return; }

  // 彈起後再往前滑一小段
  ball.sx = ball.x;
  ball.sy = ball.y;
  ball.sz = 0;
  ball.tx += clamp((ball.tx - CENTER_X) * 0.1, -16, 16);
  ball.ty += ball.last === 0 ? -22 : 22;
  ball.t = 0;
  ball.duration = 0.7;
}

/* ==========================================================
   繪圖
   ========================================================== */

function circle(x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function line(x, y, x2, y2, color, width = 2) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function ellipse(x, y, rx, ry, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
}

function draw() {
  drawCourt();
  drawLandingMarker();
  drawPlayers();
  drawNet();
  drawAim();
  drawBall();
}

function drawCourt() {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#376a55';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#2a635b';
  ctx.fillRect(L, T, R - L, B - T);
  ctx.fillStyle = '#69926b';
  ctx.fillRect(L, KITCHEN_TOP, R - L, KITCHEN_BOTTOM - KITCHEN_TOP);

  ctx.strokeStyle = COLOR.courtLine;
  ctx.lineWidth = 3;
  ctx.strokeRect(L, T, R - L, B - T);
  line(L, KITCHEN_TOP, R, KITCHEN_TOP, COLOR.courtLine);
  line(L, KITCHEN_BOTTOM, R, KITCHEN_BOTTOM, COLOR.courtLine);
  line(CENTER_X, T, CENTER_X, KITCHEN_TOP, COLOR.courtLine);
  line(CENTER_X, KITCHEN_BOTTOM, CENTER_X, B, COLOR.courtLine);

  ctx.globalAlpha = 0.22;
  ctx.fillStyle = '#f1f3d9';
  ctx.font = 'bold 14px system-ui';
  ctx.textAlign = 'center';
  ctx.fillText('DOUBLES CLUB', CENTER_X, 90);
  ctx.fillText('進 擊 的 匹 克 團', CENTER_X, 585);
  ctx.globalAlpha = 1;
}

function drawLandingMarker() {
  if (!ball.flight) return;
  ctx.strokeStyle = '#e5f89180';
  ctx.setLineDash([4, 5]);
  ellipse(ball.tx, ball.ty, 21, 10);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawPlayers() {
  players.forEach((p, i) => {
    const isActive = i === active;

    // 影子
    ctx.fillStyle = '#0d302e55';
    ellipse(p.x, p.y + 13, 20, 9);
    ctx.fill();

    // 操控中外圈（碰到廚房區變橘色）
    if (isActive) {
      ctx.strokeStyle = inKitchen(p) ? COLOR.warn : '#effcc3';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 25, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 身體
    circle(p.x, p.y, PLAYER_RADIUS, p.team === 0 ? COLOR.lime : COLOR.coral);
    circle(p.x - 4, p.y - 5, 5, '#ffffff50');

    // 球拍方向：瞄準中 > 揮拍中 > 預設
    const paddle = isActive && aim.pointer !== null && aim.distance >= AIM_MIN_DRAG
      ? aim
      : (p.swing > 0 && p.shotDirection ? p.shotDirection : { x: 0.86, y: 0.5 });
    line(p.x + paddle.x * 12, p.y + paddle.y * 12, p.x + paddle.x * 30, p.y + paddle.y * 30, '#e7e0c6', 4);
    ctx.fillStyle = p.team === 0 ? '#204e43' : '#823f35';
    ellipse(p.x + paddle.x * 36, p.y + paddle.y * 36, 8, 12, Math.atan2(paddle.y, paddle.x) + Math.PI / 2);
    ctx.fill();

    // 名稱
    ctx.fillStyle = isActive ? '#fff' : '#d6e3d6';
    ctx.font = 'bold 12px system-ui';
    ctx.textAlign = 'center';
    const label = isActive ? '你' : i < 2 ? '隊友' : '電腦 ' + (i - 1);
    ctx.fillText(label, p.x, p.y > B ? p.y - 30 : p.y + 38);
  });
}

function drawNet() {
  ctx.fillStyle = '#0d292955';
  ctx.fillRect(48, N + 4, 424, 12);
  for (let x = 50; x < 475; x += 9) line(x, N - 8, x, N + 10, '#183b32', 1);
  line(48, N - 8, 474, N - 8, '#ebeed8', 4);
  line(48, N + 10, 474, N + 10, '#183b32');
  circle(48, N, 5, '#eee5cb');
  circle(474, N, 5, '#eee5cb');
}

/** 瞄準中或剛放開時，顯示出球方向箭頭與預計落點 */
function drawAim() {
  if (!playing || paused) return;
  const dragging = aim.pointer !== null && aim.distance >= AIM_MIN_DRAG;
  const flash = dragging ? null : shotFlash;
  if (!dragging && !flash) return;

  const p = dragging ? players[active] : flash;
  const d = dragging ? aim : flash.direction;
  const target = shotTarget(p, d);
  const color = targetLegal({ team: 0 }, target) ? '#f4ffd1' : '#ffae91';

  ctx.save();
  ctx.globalAlpha = flash ? Math.min(1, flash.ttl * 4) : 0.9;

  // 虛線路徑
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 6]);
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(target.x, target.y);
  ctx.stroke();
  ctx.setLineDash([]);

  // 箭頭（長度代表力道）
  const aimLength = 30 + shotProfile(d).power * 110;
  const ex = p.x + d.x * aimLength, ey = p.y + d.y * aimLength;
  line(p.x, p.y, ex, ey, color, 4);
  line(ex, ey, ex - d.x * 15 - d.y * 9, ey - d.y * 15 + d.x * 9, color, 4);
  line(ex, ey, ex - d.x * 15 + d.y * 9, ey - d.y * 15 - d.x * 9, color, 4);

  // 落點
  ellipse(target.x, target.y, 12, 7);
  ctx.stroke();
  ctx.restore();
}

function drawBall() {
  if (!ball.x) return;
  ctx.fillStyle = '#102d2c66';
  ellipse(ball.x, ball.y + 5, 8, 4);
  ctx.fill();

  const y = ball.y - ball.z * 0.6;     // 依高度往上畫
  circle(ball.x, y, 8, '#edff89');
  circle(ball.x - 2, y - 2, 2, '#a1bc4e');
  circle(ball.x + 3, y + 2, 1.6, '#a1bc4e');
}

/* ==========================================================
   輸入：觸控搖桿
   ========================================================== */

function stickMove(e) {
  const dx = e.clientX - moveOrigin.x, dy = e.clientY - moveOrigin.y, d = Math.hypot(dx, dy);
  const deadZone = 3, maxTravel = 36;
  const strength = clamp((d - deadZone) / (maxTravel - deadZone), 0, 1);
  joy.x = d ? dx / d * strength : 0;
  joy.y = d ? dy / d * strength : 0;
  ui.knob.style.transform = `translate(${joy.x * 27}px,${joy.y * 27}px)`;
}

function releaseStick() {
  const id = stickPointer;
  stickPointer = null;
  joy.x = joy.y = 0;
  ui.knob.style.transform = '';
  ui.stick.classList.remove('active');
  if (id !== null && ui.stick.hasPointerCapture(id)) ui.stick.releasePointerCapture(id);
}

ui.stick.onpointerdown = e => {
  if (stickPointer !== null || !playing || paused || (e.pointerType === 'mouse' && e.button !== 0)) return;
  e.preventDefault();
  stickPointer = e.pointerId;
  moveOrigin = { x: e.clientX, y: e.clientY };
  joy.x = joy.y = 0;
  ui.knob.style.transform = '';
  ui.stick.classList.add('active');
  ui.stick.setPointerCapture(stickPointer);
};
ui.stick.onpointermove = e => {
  if (e.pointerId !== stickPointer) return;
  e.preventDefault();
  stickMove(e);
};
ui.stick.onpointerup =
ui.stick.onpointercancel =
ui.stick.onlostpointercapture = e => {
  if (e.pointerId === stickPointer) releaseStick();
};
ui.stick.oncontextmenu = e => e.preventDefault();

/* ==========================================================
   輸入：揮拍瞄準
   ========================================================== */

function updateAim(e) {
  const dx = e.clientX - aim.startX, dy = e.clientY - aim.startY;
  aim.distance = Math.hypot(dx, dy);
  if (aim.distance >= AIM_MIN_DRAG) {
    aim.x = dx / aim.distance;
    aim.y = dy / aim.distance;
  }
  aim.power = dragPower(aim.distance);
  if (aim.distance >= AIM_MIN_DRAG) showPower(aim);
  ui.aimArrow.setAttribute('transform', 'rotate(' + (Math.atan2(aim.x, -aim.y) * 180 / Math.PI) + ' 45 45)');
}

ui.hit.onpointerdown = e => {
  if (aim.pointer !== null || !playing || paused || waitingServe || (e.pointerType === 'mouse' && e.button !== 0)) return;
  e.preventDefault();
  Object.assign(aim, { pointer: e.pointerId, startX: e.clientX, startY: e.clientY, x: 0, y: -1, distance: 0, power: 0 });
  showPower(aim);
  ui.aimArrow.setAttribute('transform', 'rotate(0 45 45)');
  ui.hit.classList.add('aiming');
  ui.hit.setPointerCapture(e.pointerId);
};
ui.hit.onpointermove = e => {
  if (e.pointerId !== aim.pointer) return;
  e.preventDefault();
  updateAim(e);
};
ui.hit.onpointerup = e => {
  if (e.pointerId !== aim.pointer) return;
  updateAim(e);
  const moved = aim.distance >= AIM_MIN_DRAG;
  const d = { x: aim.x, y: aim.y, power: dragPower(aim.distance) };
  cancelAim();
  if (moved) {
    lastAim = d;
    requestSwing(d);
  } else {
    message('按住揮拍區，滑動方向後放開', 1.5);
  }
};
ui.hit.onpointercancel =
ui.hit.onlostpointercapture = e => {
  if (e.pointerId === aim.pointer) cancelAim();
};
ui.hit.oncontextmenu = e => e.preventDefault();

/* ==========================================================
   輸入：按鈕與鍵盤
   ========================================================== */

ui.serve.onclick = serveNow;
ui.pause.onclick = togglePause;
ui.reset.onclick = requestReset;
ui.switchBtn.onclick = switchPlayer;
ui.start.onclick = () => {
  if (pendingReset) { pendingReset = false; reset(); return; }
  if (paused) { togglePause(); return; }
  reset();
};

const normalizeKey = e => (e.key.length === 1 ? e.key.toLowerCase() : e.key);

window.addEventListener('keydown', e => {
  if (e.target.tagName === 'SELECT') return;
  const k = normalizeKey(e);
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(k)) e.preventDefault();
  keys.add(k);
  if (e.repeat) return;
  if (k === 'q') switchPlayer();
  if (k === ' ') requestSwing(lastAim);
  if (k === 'p') togglePause();
});
window.addEventListener('keyup', e => keys.delete(normalizeKey(e)));

// 切換視窗或分頁時自動暫停
window.addEventListener('blur', () => {
  clearInput();
  if (playing && !paused) togglePause();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && playing && !paused) togglePause();
});

/* ==========================================================
   主迴圈
   ========================================================== */

function frame(t) {
  const dt = Math.min((t - lastFrame) / 1000, 0.035);
  lastFrame = t;
  step(dt);
  draw();
  requestAnimationFrame(frame);
}

positions();
ball = { x: 160, y: 530, z: 12 };
requestAnimationFrame(frame);
