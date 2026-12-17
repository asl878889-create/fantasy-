// Yahoo Fantasy 官方 API 共用工具（yahoo_auth.js、yahoo_read.js 用）。只讀資料，不改陣容、不撿人。
//
// 授權：OAuth 2.0。refresh token 用 Yahoo app 的 client secret 加密後存成檔案（預設 .yahoo-state/token.enc），
// 沒有 client secret 打不開，所以檔案外流也讀不到。Yahoo 換發新的 refresh token 時會自動覆蓋。
//
// 環境變數：
//   YAHOO_CLIENT_ID、YAHOO_CLIENT_SECRET  Yahoo Developer 上那個 app 的 Client ID / Client Secret（一定要）
//   YAHOO_REDIRECT_URI  預設 oob（Yahoo 直接在頁面上顯示授權碼）
//   YAHOO_TOKEN_FILE    加密的 refresh token 存哪裡，預設 .yahoo-state/token.enc
//   YAHOO_REFRESH_TOKEN 直接給 refresh token（不用檔案時）
const fs = require("fs"), path = require("path"), crypto = require("crypto");

const API = "https://fantasysports.yahooapis.com/fantasy/v2/";
const AUTH = "https://api.login.yahoo.com/oauth2/";
const ID = () => need("YAHOO_CLIENT_ID"), SECRET = () => need("YAHOO_CLIENT_SECRET");
const REDIRECT = () => process.env.YAHOO_REDIRECT_URI || "oob";
const TOKEN_FILE = () => process.env.YAHOO_TOKEN_FILE || ".yahoo-state/token.enc";

function need(k) {
  const v = (process.env[k] || "").trim();
  if (!v) throw new Error(`少了 ${k}（Yahoo app 的設定，放在 GitHub Secrets）`);
  return v;
}

function authUrl() {
  const q = new URLSearchParams({ client_id: ID(), redirect_uri: REDIRECT(), response_type: "code" });
  return AUTH + "request_auth?" + q;
}

async function tokenRequest(params) {
  const r = await fetch(AUTH + "get_token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: "Basic " + Buffer.from(`${ID()}:${SECRET()}`).toString("base64"),
    },
    body: new URLSearchParams({ redirect_uri: REDIRECT(), ...params }),
  });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch (e) {}
  if (!r.ok || !j || !j.access_token) {
    // 不印出整個回應（可能含 token），只印錯誤代碼
    const why = j ? [j.error, j.error_description].filter(Boolean).join("：") : text.slice(0, 120);
    throw new Error(`Yahoo 授權失敗（${r.status}）${why ? "：" + why : ""}`);
  }
  return j;
}

// 加密存 refresh token：AES-256-GCM，金鑰 = sha256(client secret)
function key() { return crypto.createHash("sha256").update("yahoo-token:" + SECRET()).digest(); }
function saveRefresh(token) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(token, "utf8"), c.final()]);
  const f = TOKEN_FILE();
  fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ v: 1, iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: enc.toString("base64") }));
}
function loadRefresh() {
  if (process.env.YAHOO_REFRESH_TOKEN) return process.env.YAHOO_REFRESH_TOKEN.trim();
  const f = TOKEN_FILE();
  if (!fs.existsSync(f)) throw new Error("還沒授權：找不到 refresh token，先跑一次 yahoo_auth.js（GitHub 上就是用授權碼跑一次 workflow）");
  const o = JSON.parse(fs.readFileSync(f, "utf8"));
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(o.iv, "base64"));
  d.setAuthTag(Buffer.from(o.tag, "base64"));
  try { return Buffer.concat([d.update(Buffer.from(o.data, "base64")), d.final()]).toString("utf8"); }
  catch (e) { throw new Error("refresh token 檔案打不開（client secret 換過了？）要重新授權一次"); }
}

// 用 refresh token 換 access token（1 小時有效）；Yahoo 給了新的 refresh token 就存起來
async function accessToken() {
  const old = loadRefresh();
  const j = await tokenRequest({ grant_type: "refresh_token", refresh_token: old });
  if (j.refresh_token && j.refresh_token !== old && !process.env.YAHOO_REFRESH_TOKEN) saveRefresh(j.refresh_token);
  return j.access_token;
}

// Yahoo 的 JSON 很怪：清單是 {"0":{...},"1":{...},"count":2}，一個東西的欄位拆成 [{a},{b},[],{c}]。
// simplify 把它攤平成一般的物件和陣列：
//   - 陣列裡全是物件（空陣列略過、巢狀陣列攤開）而且欄位不重複 → 合併成一個物件
//   - 物件有 count 和 "0".."n-1" → 陣列；每一項如果只有一個欄位（例如 {"team":{...}}）就拆掉那層
//   - 物件裡混著數字欄位（例如 scoreboard 的 {"week":"8","0":{"matchups":…}}）→ 數字欄位的內容併進來
function simplify(x) {
  if (Array.isArray(x)) {
    const flat = [];
    const walk = (a) => a.forEach((v) => (Array.isArray(v) ? walk(v) : flat.push(v)));
    walk(x);
    const objs = flat.filter((v) => v && typeof v === "object");
    if (objs.length === flat.length) {
      const keys = objs.flatMap((o) => Object.keys(o));
      if (new Set(keys).size === keys.length) {
        const out = {};
        for (const o of objs) for (const k of Object.keys(o)) out[k] = simplify(o[k]);
        return out;
      }
    }
    return flat.map(simplify);
  }
  if (x && typeof x === "object") {
    const keys = Object.keys(x), num = keys.filter((k) => /^\d+$/.test(k)).sort((a, b) => a - b);
    const other = keys.filter((k) => !/^\d+$/.test(k) && k !== "count");
    if (num.length && !other.length) {
      return num.map((k) => {
        const v = simplify(x[k]);
        if (v && typeof v === "object" && !Array.isArray(v)) { const ks = Object.keys(v); if (ks.length === 1) return v[ks[0]]; }
        return v;
      });
    }
    const out = {};
    for (const k of other) out[k] = simplify(x[k]);
    if ("count" in x && !num.length) out.count = x.count;
    for (const k of num) {
      const v = simplify(x[k]);
      if (v && typeof v === "object" && !Array.isArray(v)) Object.assign(out, v); else out[k] = v;
    }
    return out;
  }
  return x;
}

let TOKEN = null, CALLS = 0;
async function api(resource) {
  if (!TOKEN) TOKEN = await accessToken();
  const url = API + resource + (resource.includes("?") ? "&" : "?") + "format=json";
  for (let i = 0; ; i++) {
    CALLS++;
    const r = await fetch(url, { headers: { Authorization: "Bearer " + TOKEN, Accept: "application/json" } });
    if (r.status === 401 && i === 0) { TOKEN = await accessToken(); continue; }
    if ((r.status === 999 || r.status === 429 || r.status >= 500) && i < 3) { await new Promise((s) => setTimeout(s, 2000 * (i + 1))); continue; }
    const text = await r.text();
    if (!r.ok) throw new Error(`讀取 Yahoo 失敗（${r.status}）：${resource.split("?")[0]} ${text.replace(/\s+/g, " ").slice(0, 200)}`
      + (r.status === 403 ? "\n→ Yahoo 說這個 app 還沒開通 Fantasy API：確認 developer.yahoo.com/apps 裡這個 app 有勾 Fantasy Sports（Read），並填 Yahoo 的開通確認表 sports.yahoo.com/developer/application-confirmation/，開通後再重新授權" : ""));
    return simplify(JSON.parse(text).fantasy_content);
  }
}

module.exports = { authUrl, tokenRequest, saveRefresh, loadRefresh, accessToken, simplify, api, calls: () => CALLS };
