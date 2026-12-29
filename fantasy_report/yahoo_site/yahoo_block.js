
// =====================================================================
// Yahoo 類別盟版本（由 tools/patch.py 插入；原本的 ESPN 網站不受影響）
// 做法：Yahoo 給聯盟設定、各隊陣容、對戰、自由球員名單（yahoo.json）；
// 球員數據沿用 ESPN 公開數據（用名字＋球隊對到 ESPN 球員）。
// 每位球員的「分」＝聯盟各類別 z 分數加總換算（25 + 3.5 × z 總和），
// 所以陣容評估、補強、交易模擬這些原本用 fpts 的卡片可以照用；
// 本週對戰、勝率、季後賽則改成逐類別計算。
// =====================================================================
const ESPN_PAGES = "https://asl878889-create.github.io/fantasy-/"; // 跟聯盟無關的傷兵資料，沿用 ESPN 網站每天更新的檔案
const YDATA_URL = "yahoo.json";
const Y_MINE = 7; // 使用者的隊伍：Sz fantasy（公開網頁讀不到哪隊是自己的）
const Y_SLOT = { PG: 0, SG: 1, SF: 2, PF: 3, C: 4, G: 5, F: 6, UTIL: 11, BN: 12, IL: 13, "IL+": 13, IR: 13, NA: 12 };
const Y_ABBR = { GSW: "GS", NOP: "NO", NOR: "NO", NYK: "NY", SAS: "SA", UTA: "UTAH", WAS: "WSH", PHO: "PHX", BRK: "BKN", CHO: "CHA" };
// Yahoo 類別 stat_id → 從 ESPN 數據怎麼算（c：計數；pct：[命中, 出手]；ratio：助失比）；cv：單場起伏（標準差 ÷ 平均）
const YSTAT = {
  "5": { pct: ["13", "14"], zh: "命中率", y: ["4", "3"] }, "8": { pct: ["15", "16"], zh: "罰球命中率", y: ["7", "6"] }, "11": { pct: ["17", "18"], zh: "三分命中率", y: ["10", "9"] },
  "10": { c: "17", zh: "三分", cv: 0.8 }, "12": { c: "0", zh: "得分", cv: 0.4 }, "13": { c: "4", zh: "進攻籃板", cv: 0.8 }, "14": { c: "5", zh: "防守籃板", cv: 0.5 },
  "15": { c: "6", zh: "籃板", cv: 0.45 }, "16": { c: "3", zh: "助攻", cv: 0.5 }, "17": { c: "2", zh: "抄截", cv: 0.85 }, "18": { c: "1", zh: "阻攻", cv: 0.95 },
  "19": { c: "11", zh: "失誤", cv: 0.6 }, "4": { c: "13", zh: "投進", cv: 0.45 }, "7": { c: "15", zh: "罰進", cv: 0.7 },
  "20": { pct: ["3", "11"], ratio: true, zh: "助失比", y: ["16", "19"] }, "27": { c: "37", zh: "雙十", cv: 1.6 }, "28": { c: "38", zh: "大三元", cv: 4 },
};
const Y = { promise: null, at: 0, unknownCats: [] };
let CATM = null; // 類別模型：cats、平均、標準差、聯盟命中率
const yNorm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\./g, "").split(/[^a-z0-9]+/).filter((w) => w && !["jr", "sr", "ii", "iii", "iv"].includes(w)).join(" ");
const yName = (p) => (p.name && typeof p.name === "object" ? p.name.full : p.name) || "";
const yTid = (t) => Number(t.team_id != null ? t.team_id : String(t.team_key).split(".t.")[1]);
const yBool = (v) => v === true || v === 1 || v === "1";
const espnGet = getJson; // 跟 ESPN 版共用打開加速
const SCHED_URL = `${BASE}?view=proTeamSchedules_wl`;
let SCHED_P = null;
const schedGet = () => (SCHED_P = SCHED_P || espnGet(SCHED_URL).catch((e) => { SCHED_P = null; throw e; }));

// ---------- 類別價值 ----------
// 一組數據（ESPN stat id → 數值，gp 場）→ 每場的各類別 { 類別: 每場值 或 [命中, 出手] }
function catLine(st, gp) {
  if (!st || !(gp > 0) || !CATM) return null;
  const o = {};
  for (const c of CATM.cats) { const d = c.def;
    if (d.pct) o[c.id] = [(Number(st[d.pct[0]]) || 0) / gp, (Number(st[d.pct[1]]) || 0) / gp];
    else o[c.id] = (Number(st[d.c]) || 0) / gp; }
  return o;
}
function catZ(line) { // 各類別 z 分數（越大越好；失誤這種越少越好的已經反過來）
  const z = {};
  for (const c of CATM.cats) { const v = line[c.id], m = CATM.mean[c.id], s = CATM.sd[c.id] || 1;
    const raw = Array.isArray(v) ? v[0] - CATM.pbar[c.id] * v[1] : v;
    z[c.id] = ((raw - m) / s) * (c.hi ? 1 : -1); }
  return z;
}
const catValOf = (line) => { if (!line) return 0; const z = catZ(line); return Math.max(1, 25 + 3.5 * Object.values(z).reduce((a, b) => a + b, 0)); };
function buildCatModel(cats, players) { // 用各隊名單球員（今年打 5 場以上）的每場數據定平均和標準差
  CATM = { cats, mean: {}, sd: {}, pbar: {} };
  const lines = players.map((p) => { const s = (p.stats || []).find((x) => x.id === "00" + SEASON && x.statSourceId === 0); const gp = s && s.stats ? Number(s.stats["42"]) || 0 : 0; return gp >= 5 ? catLine(s.stats, gp) : null; }).filter(Boolean);
  for (const c of cats) {
    if (c.def.pct) { const M = lines.reduce((a, l) => a + l[c.id][0], 0), A = lines.reduce((a, l) => a + l[c.id][1], 0); CATM.pbar[c.id] = A ? M / A : 0; }
    const vals = lines.map((l) => Array.isArray(l[c.id]) ? l[c.id][0] - CATM.pbar[c.id] * l[c.id][1] : l[c.id]);
    const m = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
    CATM.mean[c.id] = m; CATM.sd[c.id] = Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, vals.length)) || 1;
  }
}
// 把 ESPN 球員的每一段數據（今年、近 7/15 天、去年、單場）的 appliedAverage／appliedTotal 換成類別價值分
function yValue(pl) {
  for (const s of pl.stats || []) {
    if (!s.stats || s.statSourceId !== 0) continue;
    const gp = Number(s.stats["42"]) || (s.statSplitTypeId === 5 ? 1 : 0); if (!gp) continue;
    const line = catLine(s.stats, gp), v = catValOf(line);
    s.appliedAverage = v; s.appliedTotal = v * gp;
    if (s.id === "00" + SEASON) pl._cat = line; else if (s.id === "02" + SEASON) { pl._cat15 = line; pl._n15 = gp; }
  }
  return pl;
}

// Yahoo 讀資料程式（fantasy_report/yahoo_read.js）輸出的格式 → 這裡用的格式；all.json 或單一聯盟資料夾的內容都可以
function yNormalize(raw) {
  if (raw.leagues) raw = Object.assign({ fetched_at: raw.fetched_at }, raw.leagues[0]);
  if (!raw.matchups) return raw; // 已經是這裡用的格式（範例資料）
  const P = raw.players || {};
  const pl = (k, extra) => { const p = P[k] || {}; return Object.assign({ player_key: k, name: p.name, editorial_team_abbr: p.nba_team, display_position: p.display_position, eligible_positions: p.positions || [], status: p.status || "", percent_owned: p.percent_owned }, extra); };
  const rosters = {}; for (const [k, ros] of Object.entries((raw.rosters || {}).teams || {})) rosters[k] = ros.map((r) => pl(r.player_key, { selected_position: r.selected_position }));
  const free_agents = (raw.free_agents || []).map((f) => pl(f.player_key, { ownership_type: /waiver/i.test(String(f.ownership || "")) ? "W" : "FA" }));
  const pairStat = (s) => { s = Object.assign({}, s || {}); for (const [k, a, b] of [["9004003", "4", "3"], ["9007006", "7", "6"], ["9010009", "10", "9"]]) if (typeof s[k] === "string" && s[k].includes("/")) { const [m, n] = s[k].split("/").map(Number); if (s[a] == null) s[a] = m; if (s[b] == null) s[b] = n; } return s; };
  const weeks = {}, MS = {};
  for (const m of raw.matchups || []) { (weeks[m.week] = weeks[m.week] || []).push((m.teams || []).map((x) => x.team_key)); for (const x of m.teams || []) if (x.stats) (MS[m.week] = MS[m.week] || {})[x.team_key] = pairStat(x.stats); }
  const league = Object.assign({}, raw.league, { stat_categories: ((raw.league || {}).stat_categories || []).map((c) => Object.assign({ abbr: c.display_name || c.name, is_only_display_stat: c.only_display }, c)) });
  const teams = (raw.teams || []).map((x) => Object.assign({ is_owned_by_current_login: x.is_mine }, x));
  return { league, teams, rosters, free_agents, schedule: Object.entries(weeks).map(([w, ms]) => ({ week: Number(w), matchups: ms })), matchup_stats: MS, fetched_at: raw.fetched_at || (raw.league || {}).fetched_at };
}
// ---------- 讀 Yahoo 資料、對到 ESPN 球員、組成原本網站看得懂的樣子 ----------
function yReady() { if (!Y.promise || Date.now() - Y.at > 60000) { Y.at = Date.now(); Y.promise = yBuild().catch((e) => { Y.promise = null; throw e; }); } return Y.promise; }
async function yBuild() {
  const raw = await fetch(YDATA_URL + "?nc=" + Math.floor(Date.now() / 60000), { cache: "no-store" }).then((r) => { if (!r.ok) throw new Error("讀不到 yahoo.json"); return r.json(); }).then(yNormalize);
  const L = raw.league || {}, sched = await schedGet();
  // 類別
  Y.unknownCats = [];
  const cats = (L.stat_categories || []).filter((c) => !yBool(c.is_only_display_stat) && !yBool(c.is_only_display)).map((c) => {
    const id = String(c.stat_id), def = YSTAT[id]; if (!def) { Y.unknownCats.push(c.abbr || c.display_name || id); return null; }
    return { id, abbr: c.abbr || c.display_name || def.zh, zh: def.zh, hi: String(c.sort_order) !== "0", def };
  }).filter(Boolean);
  // NBA 球隊
  const abbr2id = {}; for (const t of sched.settings.proTeams) abbr2id[t.abbrev.toUpperCase()] = t.id;
  const proOf = (p) => { if (p.pro_team_id_espn != null) return p.pro_team_id_espn; const a = String(p.editorial_team_abbr || "").toUpperCase(); return abbr2id[Y_ABBR[a] || a] ?? null; };
  // 名字對到 ESPN 球員
  const pl = await espnGet(`${BASE}/players?view=players_wl`, { filterActive: { value: true } });
  const byName = new Map(); for (const p of pl) { const k = yNorm(p.fullName); (byName.get(k) || byName.set(k, []).get(k)).push(p); }
  const ik = (n) => { const w = yNorm(n).split(" "); return w.length > 1 ? w[0][0] + "|" + w.slice(1).join(" ") : ""; }; // Yahoo 把長名字縮成「N. Alexander-Walker」
  const byInit = new Map(); for (const p of pl) { const k = ik(p.fullName); if (k) (byInit.get(k) || byInit.set(k, []).get(k)).push(p); }
  const espnIdOf = (p) => { if (p.espn_id) return Number(p.espn_id); let c = byName.get(yNorm(yName(p))) || []; if (!c.length && /^[A-Z]\.\s/.test(yName(p))) c = byInit.get(ik(yName(p))) || []; if (c.length === 1) return c[0].id; const pro = proOf(p); const m = c.find((x) => x.proTeamId === pro); return m ? m.id : null; };
  const teams = (raw.teams || []).map((t) => ({ y: t, id: yTid(t) }));
  const rosterOf = (t) => (raw.rosters || {})[t.y.team_key] || t.y.roster || [];
  const fasRaw = raw.free_agents || [];
  const all = [...teams.flatMap((t) => rosterOf(t)), ...fasRaw];
  const ids = [...new Set(all.map(espnIdOf).filter((x) => x != null))];
  Y.unmatched = all.filter((p) => espnIdOf(p) == null).map(yName);
  const E = {};
  const chunks = []; for (let i = 0; i < ids.length; i += 150) chunks.push(ids.slice(i, i + 150));
  await Promise.all(chunks.map(async (ch) => { const r = await espnGet(`${LEAGUE}?view=kona_player_info`, { players: { filterIds: { value: ch } } }); for (const x of r.players || []) E[x.player.id] = x.player; }));
  // 先用各隊名單定類別模型，再換算每個人的價值分
  const rostered = teams.flatMap((t) => rosterOf(t)).map((p) => E[espnIdOf(p)]).filter(Boolean);
  buildCatModel(cats, rostered);
  Object.values(E).forEach(yValue);
  const elig = (p) => [...new Set((p.eligible_positions || []).map((x) => Y_SLOT[String(x.position || x).toUpperCase()]).filter((s) => s != null && s < 12).concat([11, 12, 13]))];
  const POSD = { PG: 1, SG: 2, SF: 3, PF: 4, C: 5 };
  const pOf = (p, onTeam) => { const e = E[espnIdOf(p)]; if (!e) return null;
    const o = Object.assign({}, e, { eligibleSlots: elig(p).length > 3 ? elig(p) : e.eligibleSlots, proTeamId: proOf(p) ?? e.proTeamId, _yahoo: p });
    const dp = String(p.display_position || p.primary_position || "").split(",")[0].toUpperCase(); if (POSD[dp]) o.defaultPositionId = POSD[dp];
    const ys = String(p.status || "").toUpperCase();
    if (["O", "INJ", "SUSP"].includes(ys) && (!o.injuryStatus || o.injuryStatus === "ACTIVE")) o.injuryStatus = ys === "SUSP" ? "SUSPENSION" : "OUT";
    if ((ys === "GTD" || ys === "DTD") && (!o.injuryStatus || o.injuryStatus === "ACTIVE")) o.injuryStatus = "DAY_TO_DAY";
    if (p.percent_owned != null) o.ownership = { percentOwned: Number(typeof p.percent_owned === "object" ? p.percent_owned.value : p.percent_owned) || 0, percentChange: 0 };
    o.onTeamId = onTeam; return o; };
  // 今天是第幾個比賽日（ESPN scoringPeriodId）：用 NBA 賽程換算
  const today = etToday(), etDay = (ms) => { const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms)).split("-").map(Number); return Date.UTC(y, m - 1, d); };
  let period = null;
  for (const t of sched.settings.proTeams) for (const gs of Object.values(t.proGamesByScoringPeriod || {})) for (const g of gs) if (g.date && g.scoringPeriodId != null && period == null) period = g.scoringPeriodId + Math.round((today - etDay(g.date)) / 86400000);
  const wk = Number(L.current_week) || 1, endW = Number(L.end_week) || wk, poW = Number(L.playoff_start_week) || endW + 1;
  const finalP = period + (endW - wk) * 7 + (6 - weekdayIdx(today));
  // 對戰：每週每一組；分數＝那週已經贏的類別數
  const MS = raw.matchup_stats || {};
  const tk = Object.fromEntries(teams.map((t) => [t.y.team_key, t.id]));
  const catWins = (w, a, b) => { const s = MS[w] || MS[String(w)] || {}, x = s[a], y = s[b]; if (!x || !y) return [0, 0];
    let wa = 0, wb = 0; for (const c of cats) { const u = Number(x[c.id]), v = Number(y[c.id]); if (!(isFinite(u) && isFinite(v)) || u === v) continue; ((u > v) === c.hi) ? wa++ : wb++; } return [wa, wb]; };
  // 戰績：把已經打完的每一週比數加起來（類別勝-敗-和）；Yahoo 頁面讀到的比較完整就用 Yahoo 的
  const past = {}; for (const wkx of raw.schedule || []) if (Number(wkx.week) < wk) for (const m of wkx.matchups || []) {
    const [ka, kb] = (Array.isArray(m) ? m : m.team_keys || m.teams || []).map((x) => typeof x === "object" ? x.team_key : x), s = MS[wkx.week] || MS[String(wkx.week)] || {}; if (!s[ka] || !s[kb]) continue;
    const [a, b] = catWins(wkx.week, ka, kb), n = cats.length - a - b; for (const [k, w, l] of [[ka, a, b], [kb, b, a]]) { const r = past[k] = past[k] || { w: 0, l: 0, t: 0 }; r.w += w; r.l += l; r.t += n; } }
  const recOf = (y) => { const q = { w: Number(y.wins) || 0, l: Number(y.losses) || 0, t: Number(y.ties) || 0 }, r = past[y.team_key]; return r && r.w + r.l + r.t > q.w + q.l + q.t ? r : q; };
  const schedule = [];
  for (const wkx of raw.schedule || []) for (const m of wkx.matchups || []) {
    const keys = (Array.isArray(m) ? m : m.team_keys || m.teams || []).map((x) => typeof x === "object" ? x.team_key : x); if (keys.length < 2) continue;
    const [wa, wb] = catWins(wkx.week, keys[0], keys[1]);
    schedule.push({ matchupPeriodId: Number(wkx.week), home: { teamId: tk[keys[0]], totalPoints: wa, pointsByScoringPeriod: {} }, away: { teamId: tk[keys[1]], totalPoints: wb, pointsByScoringPeriod: {} } });
  }
  const counts = {}; for (const r of L.roster_positions || []) { const s = Y_SLOT[String(r.position).toUpperCase()]; if (s != null) counts[s] = (counts[s] || 0) + (Number(r.count) || 0); }
  const lgTeams = teams.map(({ y, id }) => ({
    id, name: y.name, abbrev: String(y.name || "").slice(0, 4),
    record: ((r) => ({ overall: { wins: r.w, losses: r.l, ties: r.t, pointsFor: r.w, pointsAgainst: r.l } }))(recOf(y)),
    waiverRank: y.waiver_priority != null ? Number(y.waiver_priority) : null,
    transactionCounter: { matchupAcquisitionTotals: { [wk]: Number(y.roster_adds_week ?? (y.roster_adds && y.roster_adds.value)) || 0 } },
    roster: { entries: rosterOf({ y }).map((p) => { const o = pOf(p, id); if (!o) return null; return { playerId: o.id, lineupSlotId: Y_SLOT[String(p.selected_position || "BN").toUpperCase()] ?? 12, playerPoolEntry: { onTeamId: id, player: o } }; }).filter(Boolean) },
    _mine: id === Y_MINE,
  }));
  const maxAdds = Number(L.max_weekly_adds);
  CUR_E = E; Y.raw = raw; Y.cats = cats; Y.period = period; Y.week = wk; Y.MS = MS; Y.tk = tk; Y.poW = poW; Y.scoring = L.scoring_type || "head";
  Y.lg = { scoringPeriodId: period, status: { currentMatchupPeriod: wk, finalScoringPeriod: finalP }, schedule, teams: lgTeams,
    settings: { rosterSettings: { lineupSlotCounts: counts, positionLimits: {} }, acquisitionSettings: { matchupAcquisitionLimit: maxAdds > 0 ? maxAdds : -1, matchupLimitPerScoringPeriod: false },
      scheduleSettings: { matchupPeriodCount: poW - 1, playoffTeamCount: Number(L.num_playoff_teams) || 4 } } };
  Y.fas = fasRaw.map((p) => { const o = pOf(p, 0); return o && { player: o, status: String(p.ownership_type || p.status_type || "").toUpperCase().startsWith("W") ? "WAIVERS" : "FREEAGENT", waiverProcessDate: null }; }).filter(Boolean);
  Y.mine = (lgTeams.find((t) => t._mine) || {}).id;
  return Y;
}
// 原本網站讀 ESPN 聯盟的地方都改從這裡拿：聯盟資料來自 Yahoo，球員數據來自 ESPN
async function get(url, filter) {
  if (url === SCHED_URL) return schedGet();
  if (!url.startsWith(LEAGUE)) return espnGet(url, filter);
  const views = new URL(url).searchParams.getAll("view"), q = new URL(url).searchParams;
  if (views.includes("kona_playercard")) { const r = await espnGet(url, filter); await yReady(); (r.players || []).forEach((x) => yValue(x.player)); return r; }
  await yReady();
  if (views.includes("mSettings")) return Y.lg;
  if (views.includes("kona_player_info")) {
    if (filter && filter.players && filter.players.filterIds) { const r = await espnGet(url, filter); (r.players || []).forEach((x) => yValue(x.player)); return r; }
    return { players: Y.fas };
  }
  if (views.includes("mRoster")) { const f = Number(q.get("forTeamId")); return { teams: f ? Y.lg.teams.filter((t) => t.id === f) : Y.lg.teams }; }
  if (views.includes("mTransactions2")) return { transactions: [] };
  if (views.includes("mBoxscore")) return { schedule: [] };
  return {};
}

// ---------- 本週對戰：逐類別 ----------
const overP = (x, p) => { const g = (TEAM_GAME[x.proTeamId] || {})[p]; return !!g && (g.statsOfficial || Date.now() >= g.date + 3.5 * 3600000); };
const playingOn = (D, ros, p) => bestLineup(canPlayOn(D, ros, p).filter((x) => x.games.has(p) && !overP(x, p)).map((x) => dayProj(x, p, D)), D.seats);
const pCat = (o) => { let b = o; while (!Object.prototype.hasOwnProperty.call(b, "name") && Object.getPrototypeOf(b)) b = Object.getPrototypeOf(b);
  const f = b.proj ? o.proj / b.proj : 1, s = CUR_E[b.id] || {}; return { a: s._cat, r: o.out ? null : s._cat15, n: s._n15, f }; }; // 傷兵只看今年：他們的近 15 天 ESPN 有時給舊的、有時沒有，勝率會跳來跳去
let CUR_E = {}; // ESPN 球員 id → 換算過的 ESPN 球員資料（有 _cat）
// 每場預估：今年＋近 15 天。近 15 天打滿 7 場才占三成，打越少占越少（2 場只占不到一成）
//   以前固定三成，只打兩場的人也一樣，進季後賽機率一天會跳好幾 %。12/24 用本季 1.7 萬場驗證（拿到當天為止的數據猜後兩週）：打 1～4 場的人猜得比較準
const cat15W = (n) => 0.3 * Math.min(1, (n || 0) / 7);
function catProjOf(line15, line, n) {
  if (!line) return null; if (!line15) return line;
  const w = cat15W(n), s = 1 - w;
  const o = {}; for (const k of Object.keys(line)) o[k] = Array.isArray(line[k]) ? [s * line[k][0] + w * line15[k][0], s * line[k][1] + w * line15[k][1]] : s * line[k] + w * line15[k]; return o;
}
// 一隊剩下日子的各類別預估：{ 類別: { m, v } }（計數：總和和變異數；命中率：命中、出手、變異數）
function catRest(lineups) {
  const R = {}; for (const c of CATM.cats) R[c.id] = c.def.pct ? { m: 0, a: 0, v: 0 } : { m: 0, v: 0 };
  for (const day of lineups) for (const o of day) {
    const { a, r, n, f } = pCat(o), line = catProjOf(r, a, n); if (!line) continue;
    for (const c of CATM.cats) { const x = line[c.id], t = R[c.id];
      if (c.def.pct) { const mm = x[0] * f, aa = x[1] * f, p = aa > 0 ? mm / aa : 0; t.m += mm; t.a += aa; t.v += c.def.ratio ? (mm * 0.5) ** 2 / Math.max(1, aa) : aa * p * (1 - p) * 1.3; }
      else { const mu = x * f; t.m += mu; t.v += (c.def.cv * Math.max(mu, 0.15)) ** 2; } }
  }
  return R;
}
// 目前（已打完的部分）：Yahoo 對戰數據
function catNow(D, tid) {
  const s = (Y.MS[D.week] || Y.MS[String(D.week)] || {})[Object.keys(Y.tk).find((k) => Y.tk[k] === tid)] || {};
  const o = {}; for (const c of CATM.cats) {
    if (c.def.pct) { const m = Number(s[c.def.y[0]]), a = Number(s[c.def.y[1]]), v = Number(s[c.id]);
      o[c.id] = isFinite(m) && isFinite(a) ? { m, a, shown: v } : { m: isFinite(v) ? v : 0, a: isFinite(v) ? 1 : 0, shown: v, approx: true }; }
    else o[c.id] = { m: Number(s[c.id]) || 0 };
  }
  return o;
}
const pctTxt = (c, v) => !isFinite(v) ? "-" : c.def.ratio ? v.toFixed(2) : c.def.pct ? (v >= 1 ? "1.000" : v.toFixed(3).replace(/^0/, "")) : String(Math.round(v * 10) / 10);
function catMatch(D, tidA, tidB, lineA, lineB) {
  const nA = catNow(D, tidA), nB = catNow(D, tidB), rA = catRest(lineA), rB = catRest(lineB);
  const rows = CATM.cats.map((c) => {
    let fa, fb, sd, nowA, nowB;
    if (c.def.pct) {
      const ma = nA[c.id].m + rA[c.id].m, aa = nA[c.id].a + rA[c.id].a, mb = nB[c.id].m + rB[c.id].m, ab = nB[c.id].a + rB[c.id].a;
      fa = aa ? ma / aa : 0; fb = ab ? mb / ab : 0; nowA = nA[c.id].a ? nA[c.id].m / nA[c.id].a : NaN; nowB = nB[c.id].a ? nB[c.id].m / nB[c.id].a : NaN;
      sd = Math.sqrt((aa ? rA[c.id].v / aa ** 2 : 0) + (ab ? rB[c.id].v / ab ** 2 : 0));
    } else { nowA = nA[c.id].m; nowB = nB[c.id].m; fa = nowA + rA[c.id].m; fb = nowB + rB[c.id].m; sd = Math.sqrt(rA[c.id].v + rB[c.id].v); }
    sd *= SPREAD_K;
    const d = (fa - fb) * (c.hi ? 1 : -1);
    let pw, pt = 0;
    if (sd < 1e-6) { pw = d > 0 ? 1 : 0; pt = d === 0 ? 1 : 0; }
    else if (c.def.pct) pw = normCdf(d / sd);
    else { pw = normCdf((d - 0.5) / sd); pt = normCdf((d + 0.5) / sd) - pw; }
    return { c, nowA, nowB, fa, fb, pw, pt, pl: Math.max(0, 1 - pw - pt) };
  });
  // 贏幾類的分布（每類各自獨立）
  const n = rows.length; let P = Array.from({ length: n + 1 }, () => new Array(n + 1).fill(0)); P[0][0] = 1;
  for (const r of rows) { const Q = Array.from({ length: n + 1 }, () => new Array(n + 1).fill(0));
    for (let w = 0; w <= n; w++) for (let l = 0; l + w <= n; l++) { const p = P[w][l]; if (!p) continue; if (Q[w + 1]) Q[w + 1][l] += p * r.pw; if (Q[w][l + 1] !== undefined) Q[w][l + 1] += p * r.pl; Q[w][l] += p * r.pt; }
    P = Q; }
  let win = 0, tie = 0; for (let w = 0; w <= n; w++) for (let l = 0; l + w <= n; l++) { if (w > l) win += P[w][l]; else if (w === l) tie += P[w][l]; }
  const expW = rows.reduce((s, r) => s + r.pw + r.pt / 2, 0), expL = rows.reduce((s, r) => s + r.pl + r.pt / 2, 0);
  const nowW = rows.filter((r) => isFinite(r.nowA) && isFinite(r.nowB) && r.nowA !== r.nowB && ((r.nowA > r.nowB) === r.c.hi)).length;
  const nowL = rows.filter((r) => isFinite(r.nowA) && isFinite(r.nowB) && r.nowA !== r.nowB && ((r.nowA > r.nowB) !== r.c.hi)).length;
  return { rows, win: win + tie / 2, winOnly: win, tie, expW, expL, nowW, nowL };
}

// ---------- 分析：先跑原本的（陣容、撿人、交易都用類別價值分），再把對戰相關的換成類別 ----------
function analyse(D) {
  const A = analyseBase(D);
  const line = (ros, ps) => ps.map((p) => playingOn(D, ros, p)), mine = line(D.myRoster, D.remaining), theirs = line(D.oppRoster, D.remaining);
  A.cat = catMatch(D, D.me.id, D.opp.id, mine, theirs);
  A.winProb = A.cat.win; A.final = A.cat.expW - A.cat.expL; A.chase = null;
  // 每一組對戰的預估（聯盟分頁、季後賽模擬用）
  D.catFin = {}; D.catWeek = {};
  for (const m of D.lg.schedule.filter((x) => x.matchupPeriodId === D.week && x.away)) {
    const a = m.home.teamId, b = m.away.teamId, la = D.remaining.map((p) => playingOn(D, D.rosters[a], p)), lb = D.remaining.map((p) => playingOn(D, D.rosters[b], p));
    const r = a === D.me.id && b === D.opp.id ? A.cat : catMatch(D, a, b, la, lb);
    D.catFin[a] = r.expW; D.catFin[b] = r.expL; D.catWeek[a + "_" + b] = r;
  }
  A.odds = playoffOdds(D, A.league);
  // 撿人換類別：前 30 位自由球員，換掉最該丟的人（沒有就是淨貢獻最低的人），本週預估多贏幾類
  A.catPick = [];
  const out = A.drop || A.worst;
  if (out) {
    const base = A.cat.expW - A.cat.expL;
    for (const f of D.fas.filter((x) => !x.out && D.remaining.some((p) => x.games.has(p))).slice(0, 40)) {
      if (!posOk(f, out, D.myRoster)) continue;
      const ros = D.myRoster.filter((x) => x.id !== out.id).concat([f]);
      const r = catMatch(D, D.me.id, D.opp.id, D.remaining.map((p) => playingOn(D, ros, p)), theirs);
      A.catPick.push({ f, d: out, r, gain: (r.expW - r.expL) - base });
    }
    A.catPick.sort((a, b) => b.gain - a.gain); A.catPick = A.catPick.slice(0, 5);
  }
  // 下週：照現在陣容逐類別
  if (A.next && D.nextOpp) {
    const save = D.week; D.week = -1; // 下週還沒有已打完的數據
    const r = catMatch(D, D.me.id, D.nextOpp.id, line(D.myRoster, D.nextWeek), line(D.rosters[D.nextOpp.id], D.nextWeek));
    D.week = save; A.next.my = r.expW; A.next.their = r.expL; A.next.cat = r;
  }
  return A;
}

// 某一週能用的人：傷兵那週內會回來才算，超過名額先丟最弱的，不夠就用最好的自由球員補（跟 ESPN 版模擬同一個原則；不補的話，傷兵多的隊會被低估）
// 名額不夠時先丟誰：看整季表現，不看近況（主力受傷那場提早下場，近況會變得很低，以前會被當成最弱的丟掉）；今年打不到 10 場就跟去年比、取高的
const keepVal = (x) => (x.gp < 10 && x.lastYear && x.gpLY >= 20 ? Math.max(x.avg || 0, x.lastYear) : x.avg || x.val || 0);
function canPlayOn(D, ros, p) { // 跟 ESPN 版同一個做法，只差丟人看 keepVal
  const back = (x) => (x.out ? Math.max(simBack(x, D), D.period + 1) : 0), a = ros.filter((x) => p >= back(x)), room = simCap(D) - Math.max(0, ros.length - a.length - simIrCap(D));
  return a.length > room ? [...a].sort((x, y) => keepVal(y) - keepVal(x)).slice(0, room) : a;
}
function yActive(D, ros, p0) {
  const cap = simCap(D), a = ros.map((x) => ({ x, back: simBack(x, D) })).filter((o) => o.back <= p0 + 6).sort((u, v) => keepVal(v.x) - keepVal(u.x)).slice(0, cap);
  for (const f of simFA(D, "val")) { if (a.length >= cap) break; if (!ros.includes(f)) a.push({ x: f, back: 0 }); }
  return a;
}
// ---------- 季後賽機率：逐類別模擬剩下的例行賽 ----------
function playoffOdds(D, league) {
  if (!D.catWeek) return { spots: Y.lg.settings.scheduleSettings.playoffTeamCount, reg: Y.poW - 1, bonus: false, detail: {}, rows: [] }; // 先跳過，analyse 算完本週對戰再算
  const reg = Y.poW - 1, spots = Y.lg.settings.scheduleSettings.playoffTeamCount, teams = D.teams, one = /one/i.test(Y.scoring);
  // 每隊每週的各類別水準：真實賽程每天排最佳先發，傷兵從預計回歸日起算（以前受傷的人當成整季不打、每人固定 3.4 場）
  const wkStr = {};
  for (const t of teams) { for (let w = D.week + 1; w <= reg; w++) { const ros = yActive(D, D.rosters[t.id], D.weekPeriods[0] + 7 * (w - D.week)); wkStr[t.id + "_" + w] = catRest(D.weekPeriods.map((p0) => { const p = p0 + 7 * (w - D.week); return bestLineup(ros.filter((o) => p >= o.back && o.x.games.has(p)).map((o) => o.x), D.seats); })); } }
  const prob = (a, b, w) => CATM.cats.map((c) => { const A = (wkStr[a + "_" + w] || {})[c.id], B = (wkStr[b + "_" + w] || {})[c.id]; if (!A || !B) return 0.5;
    let d, sd; if (c.def.pct) { d = (A.a ? A.m / A.a : 0) - (B.a ? B.m / B.a : 0); sd = Math.sqrt((A.a ? A.v / A.a ** 2 : 0) + (B.a ? B.v / B.a ** 2 : 0)); } else { d = A.m - B.m; sd = Math.sqrt(A.v + B.v); }
    sd = Math.max(sd * SPREAD_K, 1e-6); return normCdf(((c.hi ? 1 : -1) * d) / sd); });
  const sched = D.lg.schedule.filter((x) => x.away && x.matchupPeriodId >= D.week && x.matchupPeriodId <= reg);
  const P = {}; for (const m of sched) { const k = m.home.teamId + "_" + m.away.teamId, wk = k + "_" + m.matchupPeriodId;
    P[wk] = m.matchupPeriodId === D.week && D.catWeek[k] ? D.catWeek[k].rows.map((r) => r.pw + r.pt / 2) : prob(m.home.teamId, m.away.teamId, m.matchupPeriodId); }
  let seed = (D.period * 2654435761) >>> 0; const rnd = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const N = 4000, res = Object.fromEntries(teams.map((t) => [t.id, { wins: 0, po: 0, top4: 0, first: 0 }])), hw = {};
  for (let n = 0; n < N; n++) {
    const W = {}; teams.forEach((t) => { W[t.id] = t.record.overall.wins + t.record.overall.ties / 2; });
    for (const m of sched) { const a = m.home.teamId, b = m.away.teamId, ps = P[a + "_" + b + "_" + m.matchupPeriodId];
      let wa = 0, wb = 0; for (const p of ps) (rnd() < p ? wa++ : wb++);
      if (one) { if (wa > wb) W[a]++; else if (wb > wa) W[b]++; else { W[a] += 0.5; W[b] += 0.5; } } else { W[a] += wa; W[b] += wb; }
      const win = wa >= wb ? a : b; hw[win + "_" + m.matchupPeriodId] = (hw[win + "_" + m.matchupPeriodId] || 0) + 1; }
    const order = [...teams].sort((x, y) => W[y.id] - W[x.id] || rnd() - 0.5);
    order.forEach((t, i) => { const r = res[t.id]; r.wins += W[t.id]; if (i < spots) r.po++; if (i < 4) r.top4++; if (i === 0) r.first++; });
  }
  const per = one ? 1 : CATM.cats.length;
  const played = (t) => t.record.overall.wins + t.record.overall.losses + t.record.overall.ties;
  const detail = Object.fromEntries(teams.map((t) => [t.id, sched.filter((x) => x.home.teamId === t.id || x.away.teamId === t.id).sort((a, b) => a.matchupPeriodId - b.matchupPeriodId)
    .map((x) => ({ w: x.matchupPeriodId, opp: x.home.teamId === t.id ? x.away.teamId : x.home.teamId, h: (hw[t.id + "_" + x.matchupPeriodId] || 0) / N, m: 0 }))]));
  return { spots, reg, bonus: false, detail, rows: teams.map((t) => { const r = res[t.id], w = r.wins / N, tot = played(t) + sched.filter((x) => x.home.teamId === t.id || x.away.teamId === t.id).length * per;
    return { t, w, l: tot - w, po: r.po / N, top4: r.top4 / N, first: r.first / N }; }).sort((a, b) => b.po - a.po || b.w - a.w) };
}

// ---------- 類別盟的卡片 ----------
const catPct = (v) => v >= 0.995 ? ">99%" : v > 0 && v < 0.005 ? "<1%" : `${Math.round(v * 100)}%`;
const catTag = (p) => p >= 0.85 ? ["up", "穩贏"] : p >= 0.6 ? ["up", "領先"] : p > 0.4 ? ["warn-t", "拉鋸"] : p > 0.15 ? ["down", "落後"] : ["down", "難追"];
function catCard(D, A) {
  const C = A.cat; if (!C) return "";
  const rows = C.rows.map((r) => { const [cl, tg] = catTag(r.pw + r.pt / 2), f = (v) => pctTxt(r.c, v);
    return `<tr><td class="name"><b>${esc(r.c.abbr)}</b>${r.c.hi ? "" : '<small class="sub"> 少的贏</small>'}</td><td class="n">${f(r.nowA)}<small class="sub"> → ${f(r.fa)}</small></td><td class="n">${f(r.nowB)}<small class="sub"> → ${f(r.fb)}</small></td><td class="n ${cl}"><b>${catPct(r.pw + r.pt / 2)}</b></td><td class="${cl}">${tg}</td></tr>`; }).join("");
  return `<section class="card">
    <h2>本週類別對決 <small>${esc(shortTeam(D.me.name))} vs ${esc(shortTeam(D.opp.name))}</small></h2>
    <div class="vsw2"><div><small>你的勝率</small><b class="${A.winProb >= 0.5 ? "up" : "down"}">${catPct(A.winProb)}</b></div><div class="vsmeter" style="--p:${Math.round(A.winProb * 100)}"><i></i></div><div class="r"><small>對手勝率</small><b class="${A.winProb < 0.5 ? "up" : "down"}">${catPct(1 - A.winProb)}</b></div></div>
    <div class="vst"><div class="vstile ${C.nowW > C.nowL ? "win" : C.nowW < C.nowL ? "lose" : "neu"}"><small>目前類別</small><b>${C.nowW}–${C.nowL}</b><span>贏–輸</span></div>
      <div class="vstile ${C.expW > C.expL ? "win" : C.expW < C.expL ? "lose" : "neu"}"><small>預估最後</small><b>${f1(C.expW)}–${f1(C.expL)}</b><span>平均贏幾類</span></div></div>
    <div class="scroll"><table><thead><tr><th>類別</th><th class="n">你 → 預估</th><th class="n">對手 → 預估</th><th class="n">贏的機率</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="note">箭頭左邊是 Yahoo 上目前的數字，右邊是加上剩下每天最佳先發的預估。拉鋸＝贏的機率 40% 到 60%，最值得花撿人名額去拚；穩贏和難追的類別多拚也改變不了。${Y.unknownCats.length ? `這幾個類別還不會算，先跳過：${esc(Y.unknownCats.join("、"))}。` : ""}${Y.unmatched && Y.unmatched.length ? `這幾位在 ESPN 找不到同名球員，先不算：${esc(Y.unmatched.slice(0, 8).join("、"))}${Y.unmatched.length > 8 ? ` 等 ${Y.unmatched.length} 人` : ""}。` : ""}${Y.raw && Y.raw.fetched_at ? `Yahoo 資料是台北 ${new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(Y.raw.fetched_at))} 讀的，之後的換人和比分要等下次更新。` : ""}</p>
  </section>`;
}
function strategyCard(D, A) { // 類別盟的應對策略：哪幾類在拉鋸、撿誰最能把拉鋸的類別翻過來
  const C = A.cat; if (!C) return "";
  const swing = C.rows.filter((r) => { const p = r.pw + r.pt / 2; return p > 0.25 && p < 0.75; }).sort((a, b) => Math.abs(a.pw - 0.5) - Math.abs(b.pw - 0.5));
  const safe = C.rows.filter((r) => r.pw + r.pt / 2 >= 0.75), lost = C.rows.filter((r) => r.pw + r.pt / 2 <= 0.25);
  const nm = (l) => l.map((r) => r.c.abbr).join("、") || "沒有";
  const picks = (A.catPick || []).filter((x) => x.gain >= 0.2 || x.r.win - A.winProb >= 0.03).slice(0, 3).map((x) => {
    const up = x.r.rows.filter((r, i) => r.pw + r.pt / 2 - (C.rows[i].pw + C.rows[i].pt / 2) >= 0.05).map((r) => r.c.abbr);
    return `<div class="todo"><span class="tag ok">撿人</span><div><b>撿 <span class="pname" data-pid="${x.f.id}">${esc(x.f.name)}</span>、丟 <span class="pname" data-pid="${x.d.id}">${esc(x.d.name)}</span></b><div class="sub">本週預估多贏 ${f1(x.gain / 2)} 類，勝率 ${catPct(A.winProb)} → ${catPct(x.r.win)}${up.length ? `，主要幫 ${esc(up.join("、"))}` : ""}。他本週還有 ${D.remaining.filter((p) => x.f.games.has(p)).length} 場。</div></div></div>`; }).join("");
  return `<section class="card">
    <h2>應對策略 <small>根據各類別勝率</small></h2>
    <div class="todo"><span class="tag ${swing.length ? "warn" : "done"}">拉鋸</span><div><b>${nm(swing)}</b><div class="sub">這幾類最有機會翻盤，撿人、排先發優先顧這幾類。</div></div></div>
    <div class="todo"><span class="tag done">穩</span><div><b>${nm(safe)}</b><div class="sub">贏面大，不用再花名額。</div></div></div>
    <div class="todo"><span class="tag bad">放</span><div><b>${nm(lost)}</b><div class="sub">很難追，可以不管（punt），名額拿去拚拉鋸的類別。</div></div></div>
    ${picks || `<p class="sub">${A.drop || A.worst ? "目前自由球員換進來都沒辦法讓本週多贏類別。" : "陣容裡沒有建議換掉的人。"}</p>`}
    <p class="note">撿人建議是把自由球員換掉 ${esc((A.drop || A.worst || {}).name || "")}，重排剩下每天的最佳先發，看本週預估贏的類別數變多少。</p>
  </section>`;
}
// 這幾張是 ESPN 的 fpts 或 ESPN 的交易紀錄才算得出來，類別盟版先不顯示
function todayCard() { return ""; }
function weekBattle() { return ""; }
function marginCard() { return ""; }
function contribCard() { return ""; }
function habitCard() { return ""; }
function movesCard() { return ""; }
function historyCard() { return ""; }
function rookieCard() { return ""; }
// 本機設定跟 ESPN 網站分開存（兩個網站可能在同一個網址底下）
function store(k, v) { k = "yh:" + k; try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
async function authInit() { AUTHED = { role: "admin" }; } // 不設密碼（資料放在公開的 GitHub 上，鎖了也擋不住）
