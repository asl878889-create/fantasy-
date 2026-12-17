// Yahoo Fantasy 一次性授權：拿到 refresh token，加密存起來，之後 yahoo_read.js 自己換 access token。
//
// 步驟：
//   1. 沒有 YAHOO_AUTH_CODE 時：印出授權網址。打開、登入 Yahoo、按同意，頁面會顯示一串授權碼（約 10 分鐘內有效）。
//   2. YAHOO_AUTH_CODE=授權碼 node fantasy_report/yahoo_auth.js：換成 refresh token，用 client secret 加密存到
//      YAHOO_TOKEN_FILE（預設 .yahoo-state/token.enc），再列出這個帳號的 NBA 聯盟確認讀得到。
// 程式不會印出 client secret、access token 或 refresh token。
const fs = require("fs");
const { authUrl, tokenRequest, saveRefresh, api } = require("./yahoo_lib");

(async () => {
  // GitHub 上授權碼從 workflow 的輸入讀（不放進環境變數，免得印在公開的記錄裡），讀到就先遮掉
  let code = (process.env.YAHOO_AUTH_CODE || "").trim();
  if (!code && process.env.GITHUB_EVENT_PATH) {
    try { code = String(JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")).inputs?.code || "").trim(); } catch (e) {}
  }
  if (code && process.env.GITHUB_ACTIONS) console.log("::add-mask::" + code);
  if (!code) {
    const url = authUrl();
    console.log("還沒授權。打開這個網址，登入 Yahoo 按同意，把頁面上的授權碼貼回來：\n" + url);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `### Yahoo 還沒授權\n1. 打開 [Yahoo 授權頁](${url})，登入、按同意\n2. 複製頁面上的授權碼\n3. 再跑一次這個 workflow，把授權碼貼進「授權碼」欄位（10 分鐘內）\n`);
    return;
  }
  const j = await tokenRequest({ grant_type: "authorization_code", code });
  if (!j.refresh_token) throw new Error("Yahoo 沒給 refresh token");
  saveRefresh(j.refresh_token);
  console.log("授權成功，refresh token 已加密存好");
  if (j.scope) console.log("Yahoo 給的權限：" + j.scope);
  const u = await api("users;use_login=1/games;game_keys=nba/leagues");
  const g = (Array.isArray(u.users) ? u.users[0] : u.users)?.games;
  const game = (Array.isArray(g) ? g[0] : g) || {};
  const ls = game.leagues ? (Array.isArray(game.leagues) ? game.leagues : [game.leagues]) : [];
  console.log(`${game.season || ""} 球季的 NBA 聯盟：` + (ls.length ? ls.map((l) => `${l.name}（${l.league_key}）`).join("、") : "沒有"));
})().catch((e) => { console.error(e.message); process.exit(1); });
