// Yahoo 頁（docs/yahoo/index.html）共用工具：叫 GitHub 重抓一次 Yahoo、用無頭瀏覽器打開頁面拿計算結果。
// yahoo_plan.js、yahoo_predlog.js、yahoo_drops.js 用。
const { execFileSync } = require("child_process");
const fs = require("fs"), path = require("path"), http = require("http");
const DOCS = path.resolve(__dirname, "../docs"), ROOT = path.resolve(__dirname, "..");
const TYPE = { ".html": "text/html; charset=utf-8", ".json": "application/json" };
const PAGES = "https://asl878889-create.github.io/fantasy-/"; // 網站讀的每日資料檔，改讀手邊剛更新的
const BRANCH = "claude/espn-fantasy-program-5xkd16", FLOW = "repos/asl878889-create/fantasy-/actions/workflows/yahoo-public.yml";
const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64e6, stdio: ["ignore", "pipe", "pipe"] }).trim();

// 正式分支最新的 yahoo.json。排程表寫每 30 分鐘抓一次，但 GitHub 實際常隔 5～8 小時，所以先叫它現在抓；叫不動就用現有的那份
async function latestYahoo(refetch = true) {
  const read = () => { run("git", ["fetch", "-q", "origin", BRANCH]); return JSON.parse(run("git", ["show", "FETCH_HEAD:docs/yahoo/yahoo.json"])); };
  let cur = read(); const old = cur.fetched_at;
  if (!refetch || Date.now() - new Date(old) < 10 * 60000) return cur;
  try { run("gh", ["api", "-X", "POST", FLOW + "/dispatches", "-f", "ref=main"]); } catch (e) { console.log("叫 GitHub 重抓 Yahoo 失敗，用現有資料：" + String(e.stderr || e.message).trim().slice(0, 200)); return cur; }
  for (const end = Date.now() + 5 * 60000; Date.now() < end;) { await new Promise((ok) => setTimeout(ok, 15000)); cur = read(); if (cur.fetched_at !== old) return cur; }
  console.log("等不到新的 Yahoo 資料，用現有的"); return cur;
}

// 打開 Yahoo 頁，在裡面跑 fn(arg)。raw：改用這份 yahoo.json（不給就讀 docs/yahoo/yahoo.json）
async function inPage(fn, arg, raw) {
  const { chromium } = require("playwright");
  const srv = http.createServer((q, r) => { const f = path.join(DOCS, decodeURIComponent(q.url.split("?")[0])); fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { "content-type": TYPE[path.extname(f)] || "application/octet-stream" }); r.end(e ? "" : b); }); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const px = process.env.HTTPS_PROXY, b = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, proxy: px ? { server: px, bypass: "localhost,127.0.0.1" } : undefined });
  try {
    const p = await b.newPage(); p.on("pageerror", (e) => console.log("網頁錯誤：" + e.message));
    await p.route(PAGES + "**", (r) => { const f = path.join(DOCS, r.request().url().slice(PAGES.length).split("?")[0]); return fs.existsSync(f) ? r.fulfill({ path: f, headers: { "access-control-allow-origin": "*" }, contentType: "application/json" }) : r.fulfill({ status: 404, body: "" }); });
    if (raw) await p.route("**/yahoo/yahoo.json*", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(raw) }));
    await p.goto(`http://127.0.0.1:${srv.address().port}/yahoo/index.html`); await p.waitForSelector("#p3", { state: "attached", timeout: 90000 });
    await p.waitForLoadState("networkidle", { timeout: 60000 }).catch(() => {}); await p.waitForTimeout(3000); // 等進階數據、傷兵新聞都讀完，預估才是最後的數字
    return await p.evaluate(fn, arg);
  } finally { await b.close(); srv.close(); }
}
module.exports = { latestYahoo, inPage, ROOT };
