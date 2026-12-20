'use strict';

/* ==========================================================
   LINE 串接（LIFF）
   - LINE 登入，顯示頭像與名稱
   - 比賽結束後用「分享對象選擇器」把戰績傳給好友或群組
   沒有設定 LIFF_ID、離線或用 file:// 開啟時，LINE 功能會自動隱藏，遊戲照常可玩。
   需在 game.js 之後載入（會用到 game.js 的 $ 與 message）。
   ========================================================== */

// 在 LINE Developers 建立 LIFF app 後，把 LIFF ID 貼在這裡，例如 '2001234567-AbCdEfGh'
const LIFF_ID = '2012621364-BTCqnFfK';

const lineUi = {
  box: $('lineBox'),
  login: $('lineLogin'),
  profile: $('lineProfile'),
  avatar: $('lineAvatar'),
  name: $('lineName'),
  logout: $('lineLogout'),
  share: $('lineShare'),
  teamAName: $('teamAName'),
};

let lineReady = false;
let lastMatch = null;   // { score: [我方, 對手], winner: 0 | 1 }

async function initLine() {
  if (!LIFF_ID || typeof liff === 'undefined') return;   // 未設定或 SDK 載入失敗
  try {
    await liff.init({ liffId: LIFF_ID });
  } catch (err) {
    console.warn('LIFF 初始化失敗：', err);
    return;
  }
  lineReady = true;
  lineUi.box.hidden = false;

  if (!liff.isLoggedIn()) {
    lineUi.login.hidden = false;      // 外部瀏覽器需手動登入；LINE 內開啟會自動登入
    return;
  }
  await showProfile();
}

async function showProfile() {
  try {
    const profile = await liff.getProfile();
    lineUi.name.textContent = profile.displayName;
    if (profile.pictureUrl) lineUi.avatar.src = profile.pictureUrl;
    lineUi.avatar.hidden = !profile.pictureUrl;
    lineUi.teamAName.textContent = profile.displayName + ' ＋ 電腦隊友';
    lineUi.login.hidden = true;
    lineUi.profile.hidden = false;
    // LINE App 內無法登出，只在外部瀏覽器顯示登出鈕
    lineUi.logout.hidden = liff.isInClient();
  } catch (err) {
    console.warn('取得 LINE 個人資料失敗：', err);
  }
}

function canShare() {
  return lineReady && liff.isLoggedIn() && liff.isApiAvailable('shareTargetPicker');
}

function shareText(match) {
  const [a, b] = match.score;
  const lines = [
    '🏓 進擊的匹克團・雙打戰績',
    '青檸隊 ' + a + ' : ' + b + ' 珊瑚隊',
    match.winner === 0 ? '我們贏了！來挑戰我吧！' : '這場輸了，下次一起雪恥！',
    '一起來玩：https://liff.line.me/' + LIFF_ID,
  ];
  return lines.join('\n');
}

async function shareResult() {
  if (!lastMatch || !canShare()) return;
  try {
    const result = await liff.shareTargetPicker([{ type: 'text', text: shareText(lastMatch) }]);
    message(result ? '已分享到 LINE！' : '已取消分享', 1.5);
  } catch (err) {
    console.warn('分享失敗：', err);
    message('分享失敗，請稍後再試', 1.5);
  }
}

// ---------- 事件 ----------
lineUi.login.onclick = () => liff.login({ redirectUri: location.href });
lineUi.logout.onclick = () => {
  liff.logout();
  location.reload();
};
lineUi.share.onclick = shareResult;

// game.js 在比賽結束時發出 matchend 事件
document.addEventListener('matchend', e => {
  lastMatch = e.detail;
  lineUi.share.hidden = !canShare();
});
// 開始新比賽時隱藏分享鈕，避免出現在暫停畫面
const hideShare = () => { lineUi.share.hidden = true; };
$('start').addEventListener('click', hideShare);
$('reset').addEventListener('click', hideShare);

initLine();
