// 開賽前自動排陣容：照網站（docs/index.html）的每場預估排出當天最佳先發，跟 ESPN 上現在的先發不一樣就換。
// 先發「確定缺陣」或「這天沒比賽」算 0 分，所以一定會被換下來；兩個人都有比賽時，預估高的人上場（跟網站「要做」的判斷一樣）。
// 只動陣容位置，不丟人、不交易。已經開打（鎖住）的人一律不動。
// 被 ESPN 列 OUT 的人：在他那場比賽開打前 30 分鐘內，IR 有空位就移進 IR；名單因此空出位置、撿人次數也還有，
// （聯盟規定「當天第一場開打後名單變動算隔天」（rosterLocktimeType=FIRSTGAME_SCORINGPERIOD）的話，改成當天第一場開打前 30 分鐘內；
//   第一場開打後才被列 OUT 的人不移 IR、不撿人，只照平常換下先發，並發一次通知）
// 就撿一個當天有比賽、還沒開打、預估最高的自由球員（只撿 FREEAGENT，不撿 waiver，絕不丟人）。
// 撿人要 AUTOLINEUP_PICKUP=1 才真的送出；沒開的話只發「會撿誰」的通知（每隊每天一次）。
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
//   AUTOLINEUP_NEXT     設成 0：只排今天，不提早排之後的日子
//   AUTOLINEUP_DAYS     提早排幾天：week（預設）＝這個對戰週剩下的每一天（至少排到明天）；數字＝今天之後排幾天（1 就是只排明天）
//   LINEUP_LOCK_FILE    網站「整週出賽陣容」存的鎖定設定，預設 docs/lineup-lock.json：{"聯盟ID:隊伍ID": {"比賽日": {"球員ID": "start" 或 "bench"}}}
//                       start＝那天一定排先發（有比賽、沒缺陣才算），bench＝那天一定坐板凳；沒寫的人照預估排
//   AUTOLINEUP_PICKUP   設成 1：IR 移完有空位時真的去撿自由球員（預設關，只通知會撿誰）
//   AUTOLINEUP_IR_WINDOW  OUT 的人開打前幾分鐘內才移 IR、撿人，預設 30
//   AUTOLINEUP_NOW      測試用：假裝現在是這個時間（ISO 字串），只能試跑
//   PW_CHANNEL          用哪個瀏覽器打開網站（GitHub Actions 用內建的 chrome），沒設就用 playwright 自己的 chromium
//   GITHUB_STEP_SUMMARY GitHub Actions 自動提供，結果也寫進執行紀錄的摘要
const fs = require("fs"), path = require("path");

const SEASON = process.env.ESPN_SEASON || "2027";
const LEAGUES = (process.env.AUTOLINEUP_LEAGUES || "406470928:1").split(",").map((s) => s.trim()).filter(Boolean)
  .map((s) => { const [league, team] = s.split(":"); return { league, team: Number(team) }; });
const LIVE = process.env.AUTOLINEUP_LIVE === "1";
const PICKUP = process.env.AUTOLINEUP_PICKUP === "1";
const IR_WINDOW = (Number(process.env.AUTOLINEUP_IR_WINDOW) || 30) * 60000;
const DAYS = process.env.AUTOLINEUP_DAYS || "week";
// 網站「整週出賽陣容」的鎖定設定（網站用 GitHub 存進 repo；排程從網站分支拿最新版）
const LOCKS = (() => { try { return JSON.parse(fs.readFileSync(process.env.LINEUP_LOCK_FILE || path.resolve(__dirname, "../docs/lineup-lock.json"), "utf8")); } catch (e) { return {}; } })();
const lockOf = (league, teamId, period, id) => ((((LOCKS[`${league}:${teamId}`] || {})[period]) || {})[id]) || null;
const NOW = () => (!LIVE && process.env.AUTOLINEUP_NOW ? Date.parse(process.env.AUTOLINEUP_NOW) : Date.now());
const S2 = process.env.ESPN_S2 || "", SWID = process.env.ESPN_SWID || "";
const READ = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/" + SEASON;
const WRITE = "https://lm-api-writes.fantasy.espn.com/apis/v3/games/fba/seasons/" + SEASON;

const BENCH = 12, IR = 13;
const SLOT = { 0: "PG", 1: "SG", 2: "SF", 3: "PF", 4: "C", 5: "G", 6: "F", 7: "SG/SF", 8: "G/F", 9: "PF/C", 10: "F/C", 11: "UTIL", 12: "板凳", 13: "IR" };
const TPE = (ms) => new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
// 比賽日的美東日期（例如「週一 12/21」），用那天第一場比賽的開打時間
const WD = ["週日", "週一", "週二", "週三", "週四", "週五", "週六"];
function dayLabel(start) {
  const first = Math.min(...start.values());
  if (!isFinite(first)) return "";
  const part = (o) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", ...o }).format(new Date(first));
  return `${WD[["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(part({ weekday: "short" }))]} ${part({ month: "numeric" })}/${part({ day: "numeric" })}`;
}
// 名字規則跟 fetch_nbainj.js 一樣
const normName = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter((w) => w && !["jr", "sr", "ii", "iii", "iv"].includes(w)).join(" ");

const cookie = () => (S2 ? `espn_s2=${S2}; SWID=${SWID}` : "");
async function get(url, extra = {}) {
  const headers = { "Accept": "application/json", ...extra };
  if (cookie()) headers.Cookie = cookie();
  // ESPN 偶爾會擋一下（403／429／5xx），等幾秒重試，最多試 4 次
  for (let i = 0; ; i++) {
    let r;
    try { r = await fetch(url, { headers }); } catch (e) { r = { ok: false, status: "連不上" }; }
    if (r.ok) return r.json();
    const retry = r.status === "連不上" || r.status === 403 || r.status === 429 || r.status >= 500;
    if (!retry || i >= 3) throw new Error(`讀取 ESPN 失敗（${r.status}）：${url.replace(/\?.*/, "")}`);
    await new Promise((ok) => setTimeout(ok, [3000, 8000, 15000][i]));
  }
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
const OFF_K = { Doubtful: 0.1, Questionable: 0.6, Probable: 0.95, Available: 1 }; // 官方分級的出賽折扣，跟網站的 PLAY_NBA 一樣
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
    const inj = { __NBAINJ: officialReport() }; // 網頁用 file:// 打開讀不到資料檔，先塞進去，數字才會跟網站一樣（出賽機率要官方傷病報告、對手強弱要進階數據）
    for (const [k, f] of Object.entries({ __ADV: "adv.json", __EPM: "epm.json", __PBP: "pbp.json", __WOWY: "wowy.json", __B2B: "b2b.json", __INJN: "injnews.json" })) { try { inj[k] = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../docs/" + f), "utf8")); } catch (e) { /* 沒有這個檔就略過 */ } }
    await page.addInitScript((a) => { window.__NOAUTH = true; for (const k of Object.keys(a)) if (a[k]) window[k] = a[k]; }, inj);
    await page.goto("file://" + path.resolve(__dirname, "../docs/index.html") + `?team=${teamId}`);
    await page.waitForFunction(() => typeof CUR !== "undefined" && CUR && document.querySelector(".tabs"), null, { timeout: 120000 });
    const r = await page.evaluate(() => {
      const proj = CUR.myRoster.map((x) => [x.id, dayProj(x, CUR.period, CUR).proj]);
      // 自由球員的每場預估（撿人用）；算不出來就不給，撿人改用今年平均，不影響原本的排陣容
      for (const x of CUR.fas || []) { try { const v = dayProj(x, CUR.period, CUR).proj; if (isFinite(v)) proj.push([x.id, v]); } catch (e) { /* 略過 */ } }
      // 這週之後每一天的每場預估（跟網站「整週出賽陣容」同一套），提早排之後的日子用
      const byDay = [...(CUR.remaining || []), ...(CUR.nextWeek || [])].filter((p) => p > CUR.period).map((p) => [p, CUR.myRoster.map((x) => [x.id, dayProj(x, p, CUR).proj])]);
      return { period: CUR.period, proj, byDay };
    });
    return { period: r.period, proj: new Map(r.proj), byDay: new Map(r.byDay.map(([p, l]) => [p, new Map(l)])) };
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
    if (!p) return j - pool.length === i ? -0.01 : -Infinity; // 空著比放一個人（就算今天 0 分）差一點點，先發格盡量不留空
    if (!p.elig.includes(s.slot)) return -Infinity;
    // 動的人越少越好：留在原格 +0.02、換到別格 -0.005（遠小於預估分數的差）
    return p.value + (s.cur && s.cur.id === p.id ? 0.02 : -0.005);
  }));
  const res = hungarian(w);
  if (res.some((j) => j < 0 || w[res.indexOf(j)][j] === -Infinity)) return null;
  return res.map((j) => (j < pool.length ? pool[j] : null));
}

// 還能撿幾個人：照聯盟的撿人上限（整季、每個對戰週，或「每個比賽日」）算。不知道就當 0（不撿）
async function addsLeft(L, st, teamId, period) {
  const a = st.settings.acquisitionSettings || {}, me = (st.teams || []).find((t) => t.id === teamId) || {};
  const tc = me.transactionCounter || {};
  let n = Infinity, why = "沒有上限";
  if (a.acquisitionLimit != null && a.acquisitionLimit >= 0) {
    const used = tc.acquisitions || 0;
    if (a.acquisitionLimit - used < n) { n = a.acquisitionLimit - used; why = `整季上限 ${a.acquisitionLimit}，已用 ${used}`; }
  }
  const lim = a.matchupAcquisitionLimit;
  if (lim != null && lim >= 0) {
    let used;
    if (a.matchupLimitPerScoringPeriod) {
      // 每個比賽日的上限：數今天已經成功的撿人（自由球員或 waiver）
      const tx = await get(`${L}?view=mTransactions2&scoringPeriodId=${period}`);
      used = (tx.transactions || []).filter((t) => t.status === "EXECUTED" && t.scoringPeriodId === period && ["FREEAGENT", "WAIVER"].includes(t.type)
        && (t.items || []).some((i) => i.type === "ADD" && i.toTeamId === teamId)).length;
      if (lim - used < n) { n = lim - used; why = `每天上限 ${lim}，今天已用 ${used}`; }
    } else {
      used = ((tc.matchupAcquisitionTotals || {})[(st.status || {}).currentMatchupPeriod]) || 0;
      if (lim - used < n) { n = lim - used; why = `這週上限 ${lim}，已用 ${used}`; }
    }
  }
  return { n: Math.max(0, n), why };
}

// 今天最值得撿的自由球員：只看 FREEAGENT（不含 waiver），今天有比賽、還沒開打、沒被列缺陣，位置人數上限也要過
async function bestFreeAgent(L, period, start, now, rep, site, roster, posLimits) {
  const filter = { players: { filterStatus: { value: ["FREEAGENT"] }, sortPercOwned: { sortPriority: 1, sortAsc: false }, limit: 250 } };
  const d = await get(`${L}?scoringPeriodId=${period}&view=kona_player_info`, { "X-Fantasy-Filter": JSON.stringify(filter) });
  const AVAIL = { DAY_TO_DAY: 0.65, QUESTIONABLE: 0.6, DOUBTFUL: 0.1 };
  const posCount = (pos) => roster.filter((x) => x.pos === pos).length;
  const c = [];
  for (const e of d.players || []) {
    if (e.status !== "FREEAGENT") continue;
    const p = e.player, game = start.get(p.proTeamId) || null;
    if (!game || game <= now || e.lineupLocked) continue;
    if (["OUT", "SUSPENSION", "INJURY_RESERVE"].includes(p.injuryStatus)) continue;
    const off = officialStatus(rep, p.fullName, game);
    if (off === "Out") continue;
    const lim = posLimits[p.defaultPositionId];
    if (lim != null && lim > 0 && posCount(p.defaultPositionId) >= lim) continue;
    let proj = site && site.proj.has(p.id) ? site.proj.get(p.id) : seasonAvg(p) * (AVAIL[p.injuryStatus] || 1);
    if (!(site && site.proj.has(p.id)) && OFF_K[off] != null) proj = seasonAvg(p) * OFF_K[off]; // 網站的預估已經看過官方報告，不重複打折
    if (!(proj > 0)) continue;
    c.push({ id: p.id, name: p.fullName, pos: p.defaultPositionId, slot: BENCH, orig: BENCH, elig: p.eligibleSlots, proj, value: proj,
      locked: false, game, injury: p.injuryStatus, official: off, out: false, why: "", fa: true, src: site && site.proj.has(p.id) ? "網站每場預估" : "ESPN 今年平均" });
  }
  c.sort((a, b) => b.proj - a.proj);
  return c[0] || null;
}

// ahead：今天之後第幾天（0＝今天）；site：網站的每場預估（整個執行只開一次網站）
async function team(league, teamId, rep, ahead = 0, site0 = null) {
  const future = ahead > 0;
  const L = `${READ}/segments/0/leagues/${league}`;
  const st = await get(`${L}?view=mSettings&view=mStatus&view=mTeam`);
  const period = future ? st.scoringPeriodId + ahead : (Number(process.env.AUTOLINEUP_PERIOD) || st.scoringPeriodId);
  const rs = st.settings.rosterSettings, counts = rs.lineupSlotCounts;
  const teamName = ((st.teams || []).find((t) => t.id === teamId) || {}).name || `隊伍 ${teamId}`;
  const leagueName = st.settings.name || league;
  const r = await get(`${L}?view=mRoster&scoringPeriodId=${period}&forTeamId=${teamId}`);
  const t = r.teams.find((x) => x.id === teamId);
  if (!t) throw new Error(`聯盟 ${league} 找不到隊伍 ${teamId}`);
  const { start } = await gameTimes(period);
  // 今天用網站今天的每場預估；之後的日子用網站那天的每場預估（DTD 只在今天、明天打折，網站已經算好），網站沒有那天就用今年平均
  const site = !site0 ? null : !future ? (site0.period === period ? site0 : null) : site0.byDay.has(period) ? { proj: site0.byDay.get(period) } : null;
  const now = NOW();
  // 有些聯盟是「當天第一場開打就全部鎖住」，那種聯盟開打後整天都不能改
  const first = Math.min(...start.values());
  const dayLocked = rs.lineupLocktimeType && rs.lineupLocktimeType !== "INDIVIDUAL_GAME" && isFinite(first) && first <= now;
  // 名單變動（移進/移出 IR、撿人）的鎖定：FIRSTGAME_SCORINGPERIOD 的聯盟，當天第一場開打後送出的都會算到隔天
  const firstGameRoster = rs.rosterLocktimeType === "FIRSTGAME_SCORINGPERIOD";
  const rosterLocked = firstGameRoster && isFinite(first) && first <= now;
  const AVAIL = { DAY_TO_DAY: 0.65, QUESTIONABLE: 0.6, DOUBTFUL: 0.1 }; // 跟網站一樣的出賽機率打折（網站打不開時用）

  const players = t.roster.entries.map((e) => {
    const pe = e.playerPoolEntry, p = pe.player;
    const game = start.get(p.proTeamId) || null;
    // 測試用：假裝某些人傷癒（AUTOLINEUP_TEST_HEAL=球員ID）或缺陣（AUTOLINEUP_TEST_OUT=球員ID），只能試跑
    if (!LIVE && (process.env.AUTOLINEUP_TEST_HEAL || "").split(",").includes(String(p.id))) p.injuryStatus = "ACTIVE";
    if (!LIVE && (process.env.AUTOLINEUP_TEST_OUT || "").split(",").includes(String(p.id))) p.injuryStatus = "OUT";
    const off = officialStatus(rep, p.fullName, game);
    const espnOut = ["OUT", "SUSPENSION"].includes(p.injuryStatus);
    let proj = site && site.proj.has(p.id) ? site.proj.get(p.id) : seasonAvg(p) * (AVAIL[p.injuryStatus] || 1);
    if (!(site && site.proj.has(p.id)) && OFF_K[off] != null) proj = seasonAvg(p) * OFF_K[off]; // 網站的預估已經看過官方報告，不重複打折
    const x = {
      id: p.id, name: p.fullName, pos: p.defaultPositionId, slot: e.lineupSlotId, orig: e.lineupSlotId, elig: p.eligibleSlots, proj,
      locked: dayLocked || !!pe.lineupLocked || (game != null && game <= now), game, injury: p.injuryStatus, official: off,
      out: espnOut || off === "Out",
      why: !game ? "這天沒比賽" : espnOut ? "ESPN 列為缺陣" : off === "Out" ? "官方傷病報告 Out" : "",
    };
    x.value = x.game && !x.out ? Math.max(0, x.proj) : 0; // 今天能上場才有分數
    x.base = x.value;
    // 網站上鎖定的人：鎖先發（那天有比賽、沒缺陣才算）一定排上，鎖板凳一定不排
    x.lock = lockOf(league, teamId, period, p.id);
    if (x.lock === "start" && x.value > 0) x.value += 1000;
    if (x.lock === "bench") x.value -= 1000;
    return x;
  });

  const active = (s) => s !== BENCH && s !== IR;

  // IR：傷癒的人移出來（只在當天處理；不丟人）
  const irMoves = [], irBlocked = [];
  if (!future && !rosterLocked) {
    const OUTS = ["OUT", "INJURY_RESERVE"];
    const cap = Object.entries(counts).filter(([k]) => Number(k) !== IR).reduce((a, [, n]) => a + n, 0);
    let open = cap - players.filter((p) => p.slot !== IR).length;
    for (const r of players.filter((p) => p.slot === IR && !p.locked && !OUTS.includes(p.injury) && p.injury !== "SUSPENSION")) {
      if (open > 0) { open--; r.slot = BENCH; irMoves.push(r); continue; }
      const sw = players.filter((p) => p.slot !== IR && !p.locked && OUTS.includes(p.injury))
        .sort((a, b) => (a.slot === BENCH ? 0 : 1) - (b.slot === BENCH ? 0 : 1))[0];
      // 傷癒的人接手 OUT 那個人的位置；位置不合（例如 PG 去不了 SF）就先放板凳，空出來的先發格由下面排陣容補
      if (sw) { r.slot = r.elig.includes(sw.slot) ? sw.slot : BENCH; sw.slot = IR; irMoves.push(r, sw); continue; }
      irBlocked.push(r);
    }
  }
  // ESPN 列 OUT 的人：開打前 IR_WINDOW 內、IR 有空位就移進 IR，空出名單位置後撿一個自由球員
  // 第一場鎖名單的聯盟：看當天第一場開打前 IR_WINDOW 內（那個人當天要有比賽、還沒開打）；其他聯盟：看他自己那場
  const soon = firstGameRoster
    ? (p) => p.game && p.game > now && isFinite(first) && first > now && first - now <= IR_WINDOW
    : (p) => p.game && p.game > now && p.game - now <= IR_WINDOW;
  const irNew = [], irLate = [];
  let pickup = null, fa = null;
  if (!future && rosterLocked) {
    // 第一場已開打：移 IR 會算明天，只記下來通知（先發照平常換下）
    let irOpen = (counts[IR] || 0) - players.filter((p) => p.slot === IR).length;
    if (irOpen > 0) irLate.push(...players.filter((x) => x.slot !== IR && !x.locked && x.injury === "OUT" && x.game && x.game > now));
  }
  if (!future && !rosterLocked) {
    let irOpen = (counts[IR] || 0) - players.filter((p) => p.slot === IR).length;
    for (const p of players.filter((x) => x.slot !== IR && !x.locked && x.injury === "OUT" && soon(x))) {
      if (irOpen <= 0) break;
      irOpen--; p.slot = IR; irMoves.push(p); irNew.push(p);
    }
    // 撿人：IR 裡有開打前 IR_WINDOW 內被列 OUT 的人（這次剛移或之前就在），而且名單有空位
    const trigger = players.filter((p) => p.slot === IR && p.injury === "OUT" && soon(p));
    const cap = Object.entries(counts).filter(([k]) => Number(k) !== IR).reduce((a, [, n]) => a + n, 0);
    const openSpots = cap - players.filter((p) => p.slot !== IR).length;
    if (trigger.length && openSpots > 0) {
      pickup = { for: trigger, open: openSpots };
      try {
        const left = await addsLeft(L, st, teamId, period);
        pickup.left = left;
        if (left.n > 0) {
          fa = await bestFreeAgent(L, period, start, now, rep, site, players, rs.positionLimits || {});
          pickup.fa = fa;
          if (!fa) pickup.skip = "找不到今天有比賽、還沒開打、沒受傷的自由球員";
        } else pickup.skip = `撿人次數用完了（${left.why}）`;
      } catch (e) { pickup.skip = `查不到撿人次數或自由球員：${e.message}`; }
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
  if (fa && PICKUP) pool.push(fa); // 撿人有開：撿來的人一起排；沒開就照原本的人排，只通知

  const out = { league, leagueName, teamId, teamName, period, future, ahead, day: dayLabel(start) || `比賽日 ${period}`, src: site ? "網站每場預估" : "ESPN 今年平均", bad: slots.filter((s) => s.cur && !s.cur.value).map((s) => s.cur), moves: [], ins: [], outs: [], irIn: [], irOut: [], irBlocked, irNew, irLate, pickup, add: null, size: `先發 ${Object.entries(counts).filter(([k, n]) => active(Number(k)) && n).reduce((a, [, n]) => a + n, 0)} 格、板凳 ${counts[BENCH] || 0} 格、IR ${counts[IR] || 0} 格`, note: "", gain: 0 };
  const best = slots.length ? plan(slots, pool) : null;
  if (!best && !irMoves.length && !(fa && PICKUP)) { out.note = slots.length ? "找不到合法的排法" : "先發都已經鎖住了"; return out; }

  const newSlot = new Map();
  if (best) {
    const before = slots.reduce((s, x) => s + (x.cur ? x.cur.value : 0), 0);
    const after = best.reduce((s, p) => s + (p ? p.value : 0), 0);
    out.gain = after - before; // 含鎖定的加減分，違反鎖定一定會換
    if (out.gain >= 0.5 || irMoves.length || (fa && PICKUP)) {
      pool.forEach((p) => newSlot.set(p.id, BENCH));
      best.forEach((p, i) => { if (p) newSlot.set(p.id, slots[i].slot); });
      out.locks = out.gain >= 500;
      out.gain = out.gain >= 0.5 ? best.reduce((s, p) => s + (p ? p.base : 0), 0) - slots.reduce((s, x) => s + (x.cur ? x.cur.base : 0), 0) : 0; // 通知寫的是真的預估差
    } else out.gain = 0;
    if (out.gain < 0.5) out.gain = 0;
  }
  if (!newSlot.size && !irMoves.length && !(fa && PICKUP)) { out.note = "已經是最佳陣容（或換了差不到 0.5 分）"; return out; }
  const fin = (p) => (newSlot.has(p.id) ? newSlot.get(p.id) : p.slot);
  for (const p of players) if (fin(p) !== p.orig) out.moves.push({ p, from: p.orig, to: fin(p) });
  if (fa && PICKUP) out.add = { p: fa, to: fin(fa) }; // 撿來的人先進板凳，要上場的話再換位置
  // ESPN 的「板凳無上限」標記不可靠，一律照板凳和 IR 的格數檢查
  const benchAfter = players.filter((p) => fin(p) === BENCH).length, irAfter = players.filter((p) => fin(p) === IR).length;
  // 有撿人時：撿來的人 ESPN 一定先放板凳，OUT 的人空出的先發格可能沒人能補，板凳會暫時多一個人，所以改成檢查整個名單人數
  const rosterCap = Object.entries(counts).filter(([k]) => Number(k) !== IR).reduce((a, [, n]) => a + n, 0);
  const tooMany = out.add
    ? players.filter((p) => fin(p) !== IR).length + 1 > rosterCap || irAfter > (counts[IR] || 0)
    : benchAfter > (counts[BENCH] || 0) || irAfter > (counts[IR] || 0);
  if (tooMany) { out.moves = []; out.add = null; out.note = "板凳或 IR 會超過名額，不換"; return out; }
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

async function post(league, body, what) {
  const r = await fetch(`${WRITE}/segments/0/leagues/${league}/transactions/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json", "Cookie": cookie(), "x-fantasy-source": "kona", "x-fantasy-platform": "kona-PROD" },
    body: JSON.stringify(body),
  });
  let j = null; try { j = await r.json(); } catch (e) { /* 沒有內容 */ }
  if (!r.ok || !j || j.status !== "EXECUTED") {
    const why = j && j.details ? j.details.map((d) => d.type || d.message).join("、") : "";
    throw new Error(`ESPN 拒絕${what}（${r.status}${why ? "：" + why : ""}）` + (r.status === 401 || r.status === 403 ? "，ESPN 登入 cookie 可能過期了" : ""));
  }
}

const faLine = (p) => `${p.name}（預估 ${p.proj.toFixed(1)}，${p.src}，${TPE(p.game)} 開打）`;

function describe(res) {
  const L = [`**${res.teamName}**（${res.leagueName}）${res.future ? `：先排好${res.ahead === 1 ? "明天" : ""}（美東 ${res.day}）` : ""}`];
  for (const p of res.ins) {
    const m = res.moves.find((x) => x.p.id === p.id);
    L.push(`⬆️ ${p.name} 上場（${SLOT[m.to]}，預估 ${p.proj.toFixed(1)}），${TPE(p.game)} 開打`);
  }
  const f1 = (x) => x.toFixed(1);
  for (const m of res.irIn) L.push(`🩹 ${m.p.name} 傷癒移出 IR（到${SLOT[m.to]}）`);
  for (const m of res.irOut) L.push(`🏥 ${m.p.name} 移進 IR（ESPN 列為 OUT${m.p.game ? `，${TPE(m.p.game)} 開打` : ""}）`);
  if (res.add) L.push(`➕ 撿 ${faLine(res.add.p)}，${res.add.to === BENCH ? "先放板凳" : `排上場（${SLOT[res.add.to]}）`}`);
  for (const p of res.outs) L.push(`⬇️ ${p.name} 下板凳（${p.lock === "bench" ? "你在網站鎖板凳" : p.why || `預估 ${f1(p.proj)}，比換上的人低`}）`);
  if (res.locks) L.push("🔒 照你在網站鎖定的人排");
  if (res.gain) L.push(`${res.future ? "那天" : "今天"}預估多拿 ${f1(res.gain)} fpts（${res.src}）`);
  return L.join("\n");
}

// 今天之後要先排的日子（幾天後）：這個對戰週剩下的每一天，至少排到明天；AUTOLINEUP_DAYS 是數字就排那麼多天
async function futureDays(league) {
  if (DAYS !== "week") return Array.from({ length: Math.max(0, Math.min(14, Number(DAYS) || 0)) }, (_, i) => i + 1);
  const st = await get(`${READ}/segments/0/leagues/${league}?view=mStatus`);
  const today = st.scoringPeriodId;
  // 對戰週是美東週一到週日（ESPN 的 matchupPeriods 沒有列比賽日），用任一場比賽的日期推出今天是星期幾
  const sch = await get(`${READ}?view=proTeamSchedules_wl`);
  let anchor = null;
  for (const t of sch.settings.proTeams) for (const [p, g] of Object.entries(t.proGamesByScoringPeriod || {})) if (g && g.length && !anchor) anchor = { p: Number(p), date: g[0].date };
  if (!anchor) return [1];
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" }).format(new Date(anchor.date)));
  const w = (((wd + today - anchor.p) % 7) + 7) % 7; // 今天星期幾（0＝週日）
  const n = w === 0 ? 7 : 7 - w; // 排到這週日；今天就是週日的話排下一整週
  return Array.from({ length: n }, (_, i) => i + 1);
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
  for (const { league, team: tid } of LEAGUES) {
    // 要排哪幾天：今天，加上這個對戰週剩下的每一天（至少排到明天）
    let aheads = [0];
    if (NEXT && !process.env.AUTOLINEUP_PERIOD) {
      try { aheads = aheads.concat(await futureDays(league)); } catch (e) { aheads.push(1); }
    }
    const site = await siteProj(league, tid); // 整個執行只開一次網站，每一天都用它的每場預估
    for (const ahead of aheads) {
    const future = ahead > 0;
    try {
      // 之後的日子：官方傷病報告是今天比賽的，不拿來用，只看 ESPN 的傷病標記
      const res = await team(league, tid, future ? null : rep, ahead, site);
      if (STATE.fails) delete STATE.fails[`readfail:${league}:${tid}:${ahead}`];
      log.push(`[${res.leagueName} / ${res.teamName}] 比賽日 ${res.period}${future ? `（美東 ${res.day}，先排）` : ""}（預估來源：${res.src}；${res.size}）`);
      res.bad.forEach((p) => log.push(`  先發 ${p.name}（${SLOT[p.slot]}）：${p.why || "不能上場"}`));
      for (const p of res.irBlocked || []) {
        log.push(`  ⚠️ ${p.name} 在 IR 但已經沒被列 OUT，名單滿了要丟人才能移出來（只通知）`);
        const key = `${league}:${tid}:${p.id}:${res.period}`;
        if (LIVE && !STATE.notified[key]) {
          STATE.notified[key] = Date.now();
          msgs.push(`⚠️ **${res.teamName}**（${res.leagueName}）：${p.name} 已經沒被 ESPN 列為 OUT，可以從 IR 回來，但名單滿了、也沒有被列 OUT 的人可以對調。要丟一個人才能把他移出來，這個要你自己決定。`);
        }
      }
      for (const p of res.irLate || []) {
        log.push(`  ⏰ ${p.name} 被列 OUT，但當天第一場已開打，現在移 IR 或撿人都會算明天，所以只換下先發`);
        const key = `irlate:${league}:${tid}:${p.id}:${res.period}`;
        if (LIVE && !STATE.notified[key]) {
          STATE.notified[key] = Date.now();
          msgs.push(`⏰ **${res.teamName}**（${res.leagueName}）：${p.name} 被 ESPN 列為 OUT（${TPE(p.game)} 開打），但當天第一場已經開打，這個聯盟規定之後的名單變動算明天，所以沒移 IR、沒撿人，只把他換下先發（板凳有人能補的話）。`);
        }
      }
      const pk = res.pickup;
      if (pk) {
        const who = pk.for.map((p) => p.name).join("、");
        log.push(`  撿人：${who} 在 IR、名單空 ${pk.open} 格；${pk.left ? `還能撿 ${pk.left.n === Infinity ? "不限" : pk.left.n} 個（${pk.left.why}）` : ""}`);
        if (pk.fa) log.push(`  ${PICKUP ? "要撿" : "會撿（撿人功能沒開，不會真的撿）"}：${faLine(pk.fa)}`);
        if (pk.skip) log.push(`  不撿：${pk.skip}`);
        // 撿人功能沒開、或不能撿：同一隊一天只通知一次
        const key = `pickup:${league}:${tid}:${res.period}`;
        if (LIVE && !STATE.notified[key] && (pk.skip || (pk.fa && !PICKUP))) {
          STATE.notified[key] = Date.now();
          msgs.push(pk.skip
            ? `⚠️ **${res.teamName}**（${res.leagueName}）：${who} 移進 IR 後名單有空位，但沒有撿人：${pk.skip}。`
            : `👀 **${res.teamName}**（${res.leagueName}）：${who} 移進 IR 後名單有空位，會撿 ${faLine(pk.fa)}。撿人功能還沒打開，所以沒有真的撿。`);
        }
      }
      if (!res.moves.length && !res.add) { log.push("  " + (res.note || "不用換")); continue; }
      res.moves.forEach((m) => log.push(`  ${m.p.name}（預估 ${m.p.proj.toFixed(1)}）：${SLOT[m.from]} → ${SLOT[m.to]}`));
      if (res.add) log.push(`  撿 ${res.add.p.name}（預估 ${res.add.p.proj.toFixed(1)}）：自由球員 → ${SLOT[res.add.to]}`);
      if (res.locks) log.push("  照網站鎖定的人排");
      if (res.gain) log.push(`  ${future ? "那天" : "今天"}預估多拿 ${res.gain.toFixed(1)} fpts`);
      if (LIVE) {
        if (!res.add) { await submit(res); log.push("  ✅ 已送出"); }
        else {
          // 有撿人：先把 OUT 的人移進 IR（空出名單位置）→ 撿人 → 其他換位置連同撿來的人一起送。撿失敗就不動其他位置，10 分鐘後重排
          const all = res.moves, toIR = all.filter((m) => m.to === IR && m.from !== IR), rest = all.filter((m) => !toIR.includes(m));
          if (toIR.length) { await submit({ ...res, moves: toIR }); log.push("  ✅ 已移進 IR"); }
          try {
            await post(res.league, { isLeagueManager: false, teamId: res.teamId, memberId: SWID || undefined, scoringPeriodId: res.period, executionType: "EXECUTE", type: "FREEAGENT", items: [{ playerId: res.add.p.id, type: "ADD", toTeamId: res.teamId }] }, `撿 ${res.add.p.name}`);
            log.push("  ✅ 已撿人");
            const fin = rest.concat(res.add.to !== BENCH ? [{ p: res.add.p, from: BENCH, to: res.add.to }] : []);
            if (fin.length) { await submit({ ...res, moves: fin }); log.push("  ✅ 已排好陣容"); }
          } catch (e) {
            log.push(`  ❌ ${e.message}`); msgs.push(`❌ **撿人或排陣容失敗**（${res.teamName}）：${e.message}`);
            res.moves = toIR; res.add = null; res.ins = []; res.outs = []; res.irIn = []; res.gain = 0;
          }
        }
        if (res.moves.length || res.add) msgs.push("🔄 **自動換人**\n" + describe(res));
      }
      else log.push("  （試跑，沒有送出）");
    } catch (e) {
      log.push(`[${league}:${tid}${future ? ` 第 ${ahead} 天後` : ""}] ❌ ${e.message}`);
      // 只是讀資料被 ESPN 擋（重試後還是不行）：10 分鐘後會再跑，連續兩次都讀不到才通知；送出換人失敗一定通知
      const fk = `readfail:${league}:${tid}:${ahead}`, readFail = e.message.startsWith("讀取 ESPN 失敗");
      if (LIVE && readFail) { STATE.fails = STATE.fails || {}; STATE.fails[fk] = (STATE.fails[fk] || 0) + 1; }
      const ek = `err:${league}:${tid}:${ahead}:${new Date().toISOString().slice(0, 10)}:${e.message.slice(0, 80)}`;
      if (LIVE && !readFail && STATE.notified[ek]) continue; // 同一隊同一個錯誤一天只通知一次
      if (LIVE && !readFail) STATE.notified[ek] = Date.now();
      if (LIVE && (!readFail || STATE.fails[fk] >= 2)) msgs.push(`❌ **自動換人失敗**（聯盟 ${league}${future ? `，先排 ${ahead} 天後` : ""}）：${e.message}`);
      continue;
    }
    }
  }
  const text = log.join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, "```\n" + text + "\n```\n");
  if (msgs.length) await discord(msgs.join("\n\n"));
  saveState();
})().catch((e) => { console.error(e.message); process.exit(1); });
