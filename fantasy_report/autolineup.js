// 開賽前自動排陣容：先發有人「確定缺陣」或「今天沒比賽」，而板凳有人今天有比賽，就把板凳的人換上去。
// 只動陣容位置：不撿人、不丟人、不交易、不碰 IR。已經開打（鎖住）的人一律不動。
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

// 在「沒鎖住的先發位置」裡重新分配：沒鎖、今天會打的先發一定要留在先發；
// 板凳上今天會打的人盡量排進去（先比能上場的人數，再比平均分）；換位置的人越少越好。
function plan(slots, keep, cands) {
  // slots: [{slot, cur}]  cur = 目前在這格的球員（可能是缺陣的先發，或空的 null）
  let best = null;
  const used = new Set();
  const assign = new Array(slots.length).fill(null);
  const keepIds = new Set(keep.map((p) => p.id));
  const pool = [...keep, ...cands];
  function score() {
    let s = 0;
    for (let i = 0; i < slots.length; i++) {
      const p = assign[i];
      if (!p) continue;
      if (!keepIds.has(p.id)) s += 1000 + p.avg; // 換上場的板凳球員
      if (!slots[i].cur || slots[i].cur.id !== p.id) s -= 1; // 每多動一個人扣一點
    }
    return s;
  }
  function rec(i) {
    if (i === slots.length) {
      if ([...keepIds].some((id) => !used.has(id))) return;
      const s = score();
      if (!best || s > best.s) best = { s, assign: assign.slice() };
      return;
    }
    // 剩下的格子數不夠放還沒排的必留先發，就不用往下找
    let left = 0; for (const id of keepIds) if (!used.has(id)) left++;
    if (left > slots.length - i) return;
    for (const p of pool) {
      if (used.has(p.id) || !p.elig.includes(slots[i].slot)) continue;
      used.add(p.id); assign[i] = p; rec(i + 1); used.delete(p.id); assign[i] = null;
    }
    // 這格不放必留的先發：維持原狀（缺陣的人或空著）
    rec(i + 1);
  }
  rec(0);
  return best;
}

async function team(league, teamId, rep) {
  const L = `${READ}/segments/0/leagues/${league}`;
  const st = await get(`${L}?view=mSettings&view=mStatus&view=mTeam`);
  const period = Number(process.env.AUTOLINEUP_PERIOD) || st.scoringPeriodId;
  const counts = st.settings.rosterSettings.lineupSlotCounts;
  const teamName = ((st.teams || []).find((t) => t.id === teamId) || {}).name || `隊伍 ${teamId}`;
  const leagueName = st.settings.name || league;
  const r = await get(`${L}?view=mRoster&scoringPeriodId=${period}&forTeamId=${teamId}`);
  const t = r.teams.find((x) => x.id === teamId);
  if (!t) throw new Error(`聯盟 ${league} 找不到隊伍 ${teamId}`);
  const { start } = await gameTimes(period);
  const now = Date.now();

  const players = t.roster.entries.map((e) => {
    const pe = e.playerPoolEntry, p = pe.player;
    const game = start.get(p.proTeamId) || null;
    const off = officialStatus(rep, p.fullName, game);
    const espnOut = ["OUT", "SUSPENSION"].includes(p.injuryStatus);
    return {
      id: p.id, name: p.fullName, slot: e.lineupSlotId, elig: p.eligibleSlots, avg: seasonAvg(p),
      locked: !!pe.lineupLocked || (game != null && game <= now), game, injury: p.injuryStatus, official: off,
      out: espnOut || off === "Out",
      why: !game ? "今天沒比賽" : espnOut ? "ESPN 列為缺陣" : off === "Out" ? "官方傷病報告 Out" : "",
    };
  });

  const active = (s) => s !== BENCH && s !== IR;
  const plays = (p) => p.game && !p.out && !p.locked;
  // 先發格子（展開成一格一格），標上目前的人
  const slots = [];
  const occupants = {};
  for (const p of players) if (active(p.slot)) (occupants[p.slot] = occupants[p.slot] || []).push(p);
  for (const [s, n] of Object.entries(counts)) {
    const id = Number(s);
    if (!active(id) || !n) continue;
    const occ = occupants[id] || [];
    for (let k = 0; k < n; k++) {
      const cur = occ[k] || null;
      if (cur && cur.locked) continue; // 鎖住的格子不能動
      slots.push({ slot: id, cur });
    }
  }
  const bad = slots.filter((x) => x.cur && !plays(x.cur)).map((x) => x.cur);
  const keep = slots.filter((x) => x.cur && plays(x.cur)).map((x) => x.cur);
  const cands = players.filter((p) => p.slot === BENCH && plays(p) && p.official !== "Doubtful");
  const out = { league, leagueName, teamId, teamName, period, bad, moves: [], ins: [], outs: [], note: "" };
  if (!bad.length && !slots.some((x) => !x.cur)) { out.note = "先發沒有缺陣或沒比賽的人"; return out; }
  if (!cands.length) { out.note = "板凳上沒有今天能上場的人可以換"; return out; }

  const best = plan(slots, keep, cands);
  if (!best) { out.note = "找不到合法的排法"; return out; }
  const newSlot = new Map();
  best.assign.forEach((p, i) => { if (p) newSlot.set(p.id, slots[i].slot); });
  for (const p of [...keep, ...cands]) if (newSlot.has(p.id) && newSlot.get(p.id) !== p.slot) out.moves.push({ p, from: p.slot, to: newSlot.get(p.id) });
  // 原本在格子裡、但格子被別人佔走的缺陣先發 → 下板凳
  best.assign.forEach((p, i) => {
    const cur = slots[i].cur;
    if (p && cur && cur.id !== p.id && !newSlot.has(cur.id)) out.moves.push({ p: cur, from: cur.slot, to: BENCH });
  });
  out.ins = out.moves.filter((m) => m.from === BENCH).map((m) => m.p);
  out.outs = out.moves.filter((m) => m.to === BENCH).map((m) => m.p);
  if (!out.ins.length) { out.moves = []; out.note = "板凳的人位置不合，換不上去"; }
  return out;
}

async function submit(res) {
  const body = {
    isLeagueManager: false, teamId: res.teamId, type: "ROSTER", memberId: SWID || undefined,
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
  const L = [`**${res.teamName}**（${res.leagueName}）`];
  for (const p of res.ins) {
    const m = res.moves.find((x) => x.p.id === p.id);
    L.push(`⬆️ ${p.name} 上場（${SLOT[m.to]}），${TPE(p.game)} 開打`);
  }
  for (const p of res.outs) L.push(`⬇️ ${p.name} 下板凳（${p.why}）`);
  return L.join("\n");
}

async function discord(text) {
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return;
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: text.slice(0, 1990), allowed_mentions: { parse: [] } }) });
  if (!r.ok) console.error(`Discord 通知送不出去（${r.status}）`);
}

(async () => {
  if (LIVE && process.env.AUTOLINEUP_PERIOD) throw new Error("AUTOLINEUP_PERIOD 只能用在試跑");
  if (LIVE && !S2) throw new Error("要真的送出，需要設定 ESPN_S2 和 ESPN_SWID");
  const rep = officialReport();
  const msgs = [], log = [];
  for (const { league, team: tid } of LEAGUES) {
    try {
      const res = await team(league, tid, rep);
      log.push(`[${res.leagueName} / ${res.teamName}] 比賽日 ${res.period}`);
      res.bad.forEach((p) => log.push(`  先發 ${p.name}（${SLOT[p.slot]}）：${p.why || "不能上場"}`));
      if (!res.moves.length) { log.push("  " + (res.note || "不用換")); continue; }
      res.moves.forEach((m) => log.push(`  ${m.p.name}：${SLOT[m.from]} → ${SLOT[m.to]}`));
      if (LIVE) { await submit(res); log.push("  ✅ 已送出"); msgs.push("🔄 **自動換人**\n" + describe(res)); }
      else log.push("  （試跑，沒有送出）");
    } catch (e) {
      log.push(`[${league}:${tid}] ❌ ${e.message}`);
      if (LIVE) msgs.push(`❌ **自動換人失敗**（聯盟 ${league}）：${e.message}`);
    }
  }
  const text = log.join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, "```\n" + text + "\n```\n");
  if (msgs.length) await discord(msgs.join("\n\n"));
})().catch((e) => { console.error(e.message); process.exit(1); });
