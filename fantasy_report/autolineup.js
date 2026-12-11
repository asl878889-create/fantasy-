// 開賽前自動排陣容：照網站（docs/index.html）的每場預估排出當天最佳先發，跟 ESPN 上現在的先發不一樣就換。
// 先發「確定缺陣」或「這天沒比賽」算 0 分，所以一定會被換下來；兩個人都有比賽時，預估高的人上場（跟網站「要做」的判斷一樣）。
// 只動陣容位置：不撿人、不丟人、不交易。已經開打（鎖住）的人一律不動。
// IR：傷癒（ESPN 不再列 OUT）的人，只有「名單有空位」或「能跟另一個被列 OUT 的人對調」時才移出來；要丟人才能移的話只發通知。
// 網站打不開（或不是 TPBL）時，改用 ESPN 的今年平均當預估。
//
// 用法：
//   node fantasy_report/autolineup.js            只算、印出會怎麼換（試跑，預設）
//   AUTOLINEUP_LIVE=1 node fantasy_report/autolineup.js   真的送到 ESPN
//
// 環境變數：
//   AUTOLINEUP_LEAGUES  要處理的聯盟，格式「聯盟ID:隊伍ID」，多個用逗號分開。預設 TPBL 的 Podcast P（406470928:1）
//   ESPN_SEASON         球季，預設 2027
//   ESPN_S2、ESPN_SWID  ESPN 登入 cookie（真的送出時一定要；私人聯盟讀資料也要）。程式不會印出它們。
//   NBAINJ_FILE         NBA 官方傷病報告（fetch_nbainj.js 產生的 JSON），有的話「Out」也算缺陣。預設 docs/nbainj.json
//   DISCORD_WEBHOOK_URL 有換人（或送出失敗）時發通知到這個 Discord webhook；沒設就只印出來
//   AUTOLINEUP_PERIOD   測試用：指定某個比賽日（只能試跑，ESPN 只接受今天的換人）
//   AUTOLINEUP_CHECK    設成 1：檢查 ESPN cookie 能不能用（讀需要登入的私人聯盟），並發一則 Discord 測試通知
//   AUTOLINEUP_NEXT     設成 0：不要提早排明天（預設會排：當天照最新消息排，明天先用今年平均排好）
//   PW_CHANNEL          用哪個瀏覽器打開網站（GitHub Actions 用內建的 chrome），沒設就用 playwright 自己的 chromium
//   GITHUB_STEP_SUMMARY GitHub Actions 自動提供，結果也寫進執行紀錄的摘要
const fs = require("fs"), path = require("path");

const SEASON = process.env.ESPN_SEASON || "2027";
const LEAGUES = (process.env.AUTOLINEUP_LEAGUES || "406470928:1").split(",").map((s) => s.trim()).filter(Boolean)
  .map((s) => { const [league, team] = s.split(":"); return { league, team: Number(team) }; });
const LIVE = process.env.AUTOLINEUP_LIVE === "1";
const S2 = process.env.ESPN_S2 || "", SWID = process.env.ESPN_SWID || "";
const READ = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/" + SEASON;
const WRITE = "https://lm-api-writes.fantasy.espn.com/apis/v3/games/fba/seasons/" + SEASON;

const BENCH = 12, IR = 13;
const SLOT = { 0: "PG", 1: "SG", 2: "SF", 3: "PF", 4: "C", 5: "G", 6: "F", 7: "SG/SF", 8: "G/F", 9: "PF/C", 10: "F/C", 11: "UTIL", 12: "板凳", 13: "IR" };
const TPE = (ms) => new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
// 名字規則跟 fetch_nbainj.js 一樣
const normName = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter((w) => w && !["jr", "sr", "ii", "iii", "iv"].includes(w)).join(" ");

const cookie = () => (S2 ? `espn_s2=${S2}; SWID=${SWID}` : "");
async function get(url) {
  const headers = { "Accept": "application/json" };
  if (cookie()) headers.Cookie = cookie();
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(`讀取 ESPN 失敗（${r.status}）：${url.replace(/\?.*/, "")}`);
  return r.json();
}

// 每個隊伍今天（scoringPeriod）比賽的開打時間
async function gameTimes(period) {
  const s = await get(`${READ}?view=proTeamSchedules_wl`);
  const m = new Map(), abbr = {};
  for (const t of s.settings.proTeams) {
    abbr[t.id] = t.abbrev;
    const g = (t.proGamesByScoringPeriod || {})[period];
    if (g && g.length) m.set(t.id, g[0].date);
  }
  return { start: m, abbr };
}

function officialReport() {
  const file = process.env.NBAINJ_FILE || path.resolve(__dirname, "../docs/nbainj.json");
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return null; }
}
// 球員在某個美國比賽日（YYYY-MM-DD）的官方狀態
function officialStatus(rep, name, gameMs) {
  if (!rep || !gameMs) return null;
  const gd = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(gameMs));
  const l = (rep.items || {})[normName(name)] || [];
  const it = l.find((x) => x.gd === gd);
  return it ? it.st : null;
}

const seasonAvg = (p) => {
  const st = p.stats || [];
  const real = st.find((s) => s.id === "00" + SEASON);
  const proj = st.find((s) => s.id === "10" + SEASON);
  return (real && real.appliedAverage) || (proj && proj.appliedAverage) || 0;
};

// 網站的每場預估：用無頭瀏覽器打開即時版網頁，拿它算好的數字（跟 notify.js 同一種做法），數字跟網站完全一致。
// 回傳 Map(球員ID → 今天的預估)，DTD 等已經照網站打折；打不開就回傳 null
async function siteProj(league, teamId) {
  if (league !== "406470928") return null; // 網站只看 TPBL
  let browser;
  try {
    const { chromium } = require("playwright");
    browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
    const page = await browser.newPage();
    const adv = (() => { try { return JSON.parse(fs.readFileSync(path.resolve(__dirname, "../docs/adv.json"), "utf8")); } catch (e) { return null; } })();
    await page.addInitScript((a) => { window.__NOAUTH = true; if (a) window.__ADV = a; }, adv);
    await page.goto("file://" + path.resolve(__dirname, "../docs/index.html") + `?team=${teamId}`);
    await page.waitForFunction(() => typeof CUR !== "undefined" && CUR && document.querySelector(".tabs"), null, { timeout: 120000 });
    const r = await page.evaluate(() => ({ period: CUR.period, proj: CUR.myRoster.map((x) => [x.id, dayProj(x, CUR.period, CUR).proj]) }));
    return { period: r.period, proj: new Map(r.proj) };
  } catch (e) {
    console.error(`打不開網站拿每場預估，改用今年平均：${e.message.split("\n")[0]}`);
    return null;
  } finally { if (browser) await browser.close().catch(() => {}); }
}

// 最大權重配對（匈牙利演算法）：rows 個格子、cols 個人（cols ≥ rows），w[i][j] 越大越好，不能放的給 -Infinity
function hungarian(w) {
  const n = w.length, m = w[0].length, BIG = 1e9;
  const a = (i, j) => (w[i - 1][j - 1] === -Infinity ? BIG : -w[i - 1][j - 1]);
  const u = new Array(n + 1).fill(0), v = new Array(m + 1).fill(0), p = new Array(m + 1).fill(0), way = new Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i; let j0 = 0;
    const minv = new Array(m + 1).fill(Infinity), used = new Array(m + 1).fill(false);
    do {
      used[j0] = true; const i0 = p[j0]; let delta = Infinity, j1 = 0;
      for (let j = 1; j <= m; j++) if (!used[j]) {
        const cur = a(i0, j) - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= m; j++) if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const res = new Array(n).fill(-1);
  for (let j = 1; j <= m; j++) if (p[j]) res[p[j] - 1] = j - 1;
  return res;
}

// 在「沒鎖住的先發位置」裡排出預估總分最高的組合；分數一樣時動的人越少越好。
// 每格可以放：沒鎖住的球員（位置要合）或空著。沒排進先發的人回板凳。
function plan(slots, pool) {
  const cols = [...pool, ...slots.map(() => null)]; // 每格各一個「空著」
  const w = slots.map((s, i) => cols.map((p, j) => {
    if (!p) return j - pool.length === i ? 0 : -Infinity;
    if (!p.elig.includes(s.slot)) return -Infinity;
    // 動的人越少越好：留在原格 +0.02、換到別格 -0.005（遠小於預估分數的差）
    return p.value + (s.cur && s.cur.id === p.id ? 0.02 : -0.005);
  }));
  const res = hungarian(w);
  if (res.some((j) => j < 0 || w[res.indexOf(j)][j] === -Infinity)) return null;
  return res.map((j) => (j < pool.length ? pool[j] : null));
}

async function team(league, teamId, rep, future = false) {
  const L = `${READ}/segments/0/leagues/${league}`;
  const st = await get(`${L}?view=mSettings&view=mStatus&view=mTeam`);
  const period = future ? st.scoringPeriodId + 1 : (Number(process.env.AUTOLINEUP_PERIOD) || st.scoringPeriodId);
  const rs = st.settings.rosterSettings, counts = rs.lineupSlotCounts;
  const teamName = ((st.teams || []).find((t) => t.id === teamId) || {}).name || `隊伍 ${teamId}`;
  const leagueName = st.settings.name || league;
  const r = await get(`${L}?view=mRoster&scoringPeriodId=${period}&forTeamId=${teamId}`);
  const t = r.teams.find((x) => x.id === teamId);
  if (!t) throw new Error(`聯盟 ${league} 找不到隊伍 ${teamId}`);
  const { start } = await gameTimes(period);
  const site = future ? null : await siteProj(league, teamId);
  const now = Date.now();
  // 有些聯盟是「當天第一場開打就全部鎖住」，那種聯盟開打後整天都不能改
  const first = Math.min(...start.values());
  const dayLocked = rs.lineupLocktimeType && rs.lineupLocktimeType !== "INDIVIDUAL_GAME" && isFinite(first) && first <= now;
  const AVAIL = { DAY_TO_DAY: 0.9, QUESTIONABLE: 0.85, DOUBTFUL: 0.6 }; // 跟網站一樣的出賽機率打折（網站打不開時用）

  const players = t.roster.entries.map((e) => {
    const pe = e.playerPoolEntry, p = pe.player;
    const game = start.get(p.proTeamId) || null;
    const off = officialStatus(rep, p.fullName, game);
    const espnOut = ["OUT", "SUSPENSION"].includes(p.injuryStatus);
    let proj = site && site.proj.has(p.id) ? site.proj.get(p.id) : seasonAvg(p) * (AVAIL[p.injuryStatus] || 1);
    if (off === "Doubtful") proj *= 0.6; // 官方報告「可能缺陣」，跟網站的 DOUBTFUL 同樣打折
    // 測試用：假裝某些人傷癒（AUTOLINEUP_TEST_HEAL=球員ID）或缺陣（AUTOLINEUP_TEST_OUT=球員ID），只能試跑
    if (!LIVE && (process.env.AUTOLINEUP_TEST_HEAL || "").split(",").includes(String(p.id))) p.injuryStatus = "ACTIVE";
    if (!LIVE && (process.env.AUTOLINEUP_TEST_OUT || "").split(",").includes(String(p.id))) p.injuryStatus = "OUT";
    const x = {
      id: p.id, name: p.fullName, slot: e.lineupSlotId, orig: e.lineupSlotId, elig: p.eligibleSlots, proj,
      locked: dayLocked || !!pe.lineupLocked || (game != null && game <= now), game, injury: p.injuryStatus, official: off,
      out: espnOut || off === "Out",
      why: !game ? "這天沒比賽" : espnOut ? "ESPN 列為缺陣" : off === "Out" ? "官方傷病報告 Out" : "",
    };
    x.value = x.game && !x.out ? Math.max(0, x.proj) : 0; // 今天能上場才有分數
    return x;
  });

  const active = (s) => s !== BENCH && s !== IR;

  // IR：傷癒的人移出來（只在當天處理；不丟人）
  const irMoves = [], irBlocked = [];
  if (!future) {
    const OUTS = ["OUT", "INJURY_RESERVE"];
    const cap = Object.entries(counts).filter(([k]) => Number(k) !== IR).reduce((a, [, n]) => a + n, 0);
    let open = cap - players.filter((p) => p.slot !== IR).length;
    for (const r of players.filter((p) => p.slot === IR && !p.locked && !OUTS.includes(p.injury) && p.injury !== "SUSPENSION")) {
      if (open > 0) { open--; r.slot = BENCH; irMoves.push(r); continue; }
      const sw = players.filter((p) => p.slot !== IR && !p.locked && OUTS.includes(p.injury))
        .sort((a, b) => (a.slot === BENCH ? 0 : 1) - (b.slot === BENCH ? 0 : 1))[0];
      if (sw) { r.slot = sw.slot; sw.slot = IR; irMoves.push(r, sw); continue; }
      irBlocked.push(r);
    }
  }
  // 先發格子（展開成一格一格），標上目前的人；鎖住的格子不能動
  const slots = [], occupants = {};
  for (const p of players) if (active(p.slot)) (occupants[p.slot] = occupants[p.slot] || []).push(p);
  for (const [s, n] of Object.entries(counts)) {
    const id = Number(s);
    if (!active(id) || !n) continue;
    const occ = occupants[id] || [];
    for (let k = 0; k < n; k++) { const cur = occ[k] || null; if (!(cur && cur.locked)) slots.push({ slot: id, cur }); }
  }
  const pool = players.filter((p) => !p.locked && p.slot !== IR && (p.slot === BENCH || slots.some((s) => s.cur === p)));
  const out = { league, leagueName, teamId, teamName, period, future, src: site ? "網站每場預估" : "ESPN 今年平均", bad: slots.filter((s) => s.cur && !s.cur.value).map((s) => s.cur), moves: [], ins: [], outs: [], irIn: [], irOut: [], irBlocked, size: `先發 ${Object.entries(counts).filter(([k, n]) => active(Number(k)) && n).reduce((a, [, n]) => a + n, 0)} 格、板凳 ${counts[BENCH] || 0} 格、IR ${counts[IR] || 0} 格`, note: "", gain: 0 };
  const best = slots.length ? plan(slots, pool) : null;
  if (!best && !irMoves.length) { out.note = slots.length ? "找不到合法的排法" : "先發都已經鎖住了"; return out; }

  const newSlot = new Map();
  if (best) {
    const before = slots.reduce((s, x) => s + (x.cur ? x.cur.value : 0), 0);
    const after = best.reduce((s, p) => s + (p ? p.value : 0), 0);
    out.gain = after - before;
    if (out.gain >= 0.5) {
      pool.forEach((p) => newSlot.set(p.id, BENCH));
      best.forEach((p, i) => { if (p) newSlot.set(p.id, slots[i].slot); });
    } else out.gain = 0;
  }
  if (!newSlot.size && !irMoves.length) { out.note = "已經是最佳陣容（或換了差不到 0.5 分）"; return out; }
  const fin = (p) => (newSlot.has(p.id) ? newSlot.get(p.id) : p.slot);
  for (const p of players) if (fin(p) !== p.orig) out.moves.push({ p, from: p.orig, to: fin(p) });
  // ESPN 的「板凳無上限」標記不可靠，一律照板凳和 IR 的格數檢查
  const benchAfter = players.filter((p) => fin(p) === BENCH).length, irAfter = players.filter((p) => fin(p) === IR).length;
  if (benchAfter > (counts[BENCH] || 0) || irAfter > (counts[IR] || 0)) { out.moves = []; out.note = "板凳或 IR 會超過名額，不換"; return out; }
  out.ins = out.moves.filter((m) => (m.from === BENCH || m.from === IR) && active(m.to)).map((m) => m.p);
  out.outs = out.moves.filter((m) => active(m.from) && m.to === BENCH).map((m) => m.p);
  out.irIn = out.moves.filter((m) => m.from === IR).map((m) => m);
  out.irOut = out.moves.filter((m) => m.to === IR).map((m) => m);
  if (!out.moves.length) out.note = "已經是最佳陣容（或換了差不到 0.5 分）";
  return out;
}

const NEXT = process.env.AUTOLINEUP_NEXT !== "0";
// 通知過的事記在這裡（GitHub Actions 用快取保留），同一件事一天只通知一次
const STATE_FILE = process.env.AUTOLINEUP_STATE || "";
const STATE = (() => { try { return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch (e) { return { notified: {} }; } })();
function saveState() {
  if (!STATE_FILE) return;
  const week = Date.now() - 7 * 864e5;
  for (const [k, t] of Object.entries(STATE.notified)) if (t < week) delete STATE.notified[k];
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(STATE));
}

async function submit(res) {
  const body = {
    isLeagueManager: false, teamId: res.teamId, type: res.future ? "FUTURE_ROSTER" : "ROSTER", memberId: SWID || undefined,
    scoringPeriodId: res.period, executionType: "EXECUTE",
    items: res.moves.map((m) => ({ playerId: m.p.id, type: "LINEUP", fromLineupSlotId: m.from, toLineupSlotId: m.to })),
  };
  const r = await fetch(`${WRITE}/segments/0/leagues/${res.league}/transactions/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json", "Cookie": cookie(), "x-fantasy-source": "kona", "x-fantasy-platform": "kona-PROD" },
    body: JSON.stringify(body),
  });
  let j = null; try { j = await r.json(); } catch (e) { /* 沒有內容 */ }
  if (!r.ok || !j || j.status !== "EXECUTED") {
    const why = j && j.details ? j.details.map((d) => d.type || d.message).join("、") : "";
    throw new Error(`ESPN 拒絕這次換人（${r.status}${why ? "：" + why : ""}）` + (r.status === 401 || r.status === 403 ? "，ESPN 登入 cookie 可能過期了" : ""));
  }
}

function describe(res) {
  const L = [`**${res.teamName}**（${res.leagueName}）${res.future ? "：先排好明天" : ""}`];
  for (const p of res.ins) {
    const m = res.moves.find((x) => x.p.id === p.id);
    L.push(`⬆️ ${p.name} 上場（${SLOT[m.to]}，預估 ${p.proj.toFixed(1)}），${TPE(p.game)} 開打`);
  }
  const f1 = (x) => x.toFixed(1);
  for (const m of res.irIn) L.push(`🩹 ${m.p.name} 傷癒移出 IR（到${SLOT[m.to]}）`);
  for (const m of res.irOut) L.push(`🏥 ${m.p.name} 移進 IR（ESPN 列為 OUT）`);
  for (const p of res.outs) L.push(`⬇️ ${p.name} 下板凳（${p.why || `預估 ${f1(p.proj)}，比換上的人低`}）`);
  if (res.gain) L.push(`${res.future ? "明天" : "今天"}預估多拿 ${f1(res.gain)} fpts（${res.src}）`);
  return L.join("\n");
}

async function discord(text) {
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return;
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: text.slice(0, 1990), allowed_mentions: { parse: [] } }) });
  if (!r.ok) console.error(`Discord 通知送不出去（${r.status}）`);
}

// cookie 檢查：私人聯盟（三分菌）沒有登入讀不到，讀得到就代表 cookie 有效。只讀，不改任何東西
async function checkLogin() {
  if (!S2) return "沒有設定 ESPN_S2，沒辦法檢查";
  if (!/^\{[0-9A-Fa-f-]{36}\}$/.test(SWID.trim())) return "❌ ESPN_SWID 格式不對（應該像 {XXXXXXXX-XXXX-...}，要含大括號）";
  const r = await fetch(`${READ}/segments/0/leagues/1965893654?view=mSettings`, { headers: { Cookie: cookie(), Accept: "application/json" } });
  return r.ok ? "✅ ESPN 登入 cookie 有效" : `❌ ESPN 登入 cookie 無效（${r.status}），請重新複製 espn_s2 和 SWID`;
}

(async () => {
  if (process.env.AUTOLINEUP_CHECK === "1") {
    const msg = await checkLogin();
    console.log(msg);
    if (process.env.DISCORD_WEBHOOK_URL) { await discord(`🧪 自動排陣容測試通知：${msg}`); console.log("已發 Discord 測試通知"); }
    else console.log("沒有設定 DISCORD_WEBHOOK_URL");
  }
  if (LIVE && process.env.AUTOLINEUP_PERIOD) throw new Error("AUTOLINEUP_PERIOD 只能用在試跑");
  if (LIVE && !S2) throw new Error("要真的送出，需要設定 ESPN_S2 和 ESPN_SWID");
  const rep = officialReport();
  const msgs = [], log = [];
  for (const { league, team: tid } of LEAGUES) for (const future of NEXT && !process.env.AUTOLINEUP_PERIOD ? [false, true] : [false]) {
    try {
      // 明天：官方傷病報告是今天比賽的，不拿來用，只看 ESPN 的傷病標記
      const res = await team(league, tid, future ? null : rep, future);
      log.push(`[${res.leagueName} / ${res.teamName}] 比賽日 ${res.period}${future ? "（明天，先排）" : ""}（預估來源：${res.src}；${res.size}）`);
      res.bad.forEach((p) => log.push(`  先發 ${p.name}（${SLOT[p.slot]}）：${p.why || "不能上場"}`));
      for (const p of res.irBlocked || []) {
        log.push(`  ⚠️ ${p.name} 在 IR 但已經沒被列 OUT，名單滿了要丟人才能移出來（只通知）`);
        const key = `${league}:${tid}:${p.id}:${res.period}`;
        if (LIVE && !STATE.notified[key]) {
          STATE.notified[key] = Date.now();
          msgs.push(`⚠️ **${res.teamName}**（${res.leagueName}）：${p.name} 已經沒被 ESPN 列為 OUT，可以從 IR 回來，但名單滿了、也沒有被列 OUT 的人可以對調。要丟一個人才能把他移出來，這個要你自己決定。`);
        }
      }
      if (!res.moves.length) { log.push("  " + (res.note || "不用換")); continue; }
      res.moves.forEach((m) => log.push(`  ${m.p.name}（預估 ${m.p.proj.toFixed(1)}）：${SLOT[m.from]} → ${SLOT[m.to]}`));
      if (res.gain) log.push(`  ${future ? "明天" : "今天"}預估多拿 ${res.gain.toFixed(1)} fpts`);
      if (LIVE) { await submit(res); log.push("  ✅ 已送出"); msgs.push("🔄 **自動換人**\n" + describe(res)); }
      else log.push("  （試跑，沒有送出）");
    } catch (e) {
      log.push(`[${league}:${tid}${future ? " 明天" : ""}] ❌ ${e.message}`);
      if (LIVE) msgs.push(`❌ **自動換人失敗**（聯盟 ${league}${future ? "，先排明天" : ""}）：${e.message}`);
    }
  }
  const text = log.join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, "```\n" + text + "\n```\n");
  if (msgs.length) await discord(msgs.join("\n\n"));
  saveState();
})().catch((e) => { console.error(e.message); process.exit(1); });
