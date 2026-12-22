// Yahoo 類別盟預估對帳：每天記下全聯盟每組對戰的預估，打完再補上實際結果，存在 archive/2027/yahoo-pred.json（網站不讀）。不用 AI。
//   node fantasy_report/yahoo_predlog.js            重抓一次 Yahoo，記今天的預估、補上打完那幾週的結果
//   node fantasy_report/yahoo_predlog.js --dry      只印出，不寫檔
//   --no-fetch                                      不叫 GitHub 重抓，用正式分支現有的 yahoo.json
// snaps：一天一筆 { p 比賽日, date 美東日期, week 第幾週, d 那週第幾天（0＝週一）, data Yahoo 資料時間, stale 資料是不是比昨晚比賽打完還舊, po 各隊進季後賽機率,
//          now 本週各組, next 下週各組 }，每一組是 [甲隊, 乙隊, 甲勝率（平手算一半）, 預估甲贏幾類, 預估乙贏幾類, [各類別甲贏的機率，順序照 cats]]
// results：第幾週 → 各組 { a, b, w 甲贏幾類, l, t, cats 各類別（1 甲贏、0 乙贏、0.5 平手）}；最近三週每次重算，Yahoo 事後更正也會跟上
// summary：離那週週一幾天的預估（−7～−1 是前一週就先算的）各準不準：n 組數、right 看好的隊真的贏的比例（平手不算）、brier 勝率誤差（0 最準、0.25 等於亂猜）、catBrier 單一類別的誤差
const fs = require("fs"), path = require("path"), { latestYahoo, inPage } = require("./yahoo_page.js");
const DRY = process.argv.includes("--dry"), FILE = path.resolve(__dirname, "../archive/2027/yahoo-pred.json");

function snapshot() {
  const D = CUR, A = D.A || analyse(D), r3 = (v) => Math.round(v * 1000) / 1000;
  const row = (a, b, r) => [a, b, r3(r.win), r3(r.expW), r3(r.expL), r.rows.map((x) => r3(x.pw + x.pt / 2))];
  const now = Object.entries(D.catWeek).map(([k, r]) => row(...k.split("_").map(Number), r));
  const line = (id) => D.nextWeek.map((p) => playingOn(D, D.rosters[id], p)), save = D.week; let next = [];
  D.week = -1; // 下週還沒有已打完的數據
  try { next = D.lg.schedule.filter((m) => m.matchupPeriodId === save + 1 && m.away).map((m) => row(m.home.teamId, m.away.teamId, catMatch(D, m.home.teamId, m.away.teamId, line(m.home.teamId), line(m.away.teamId)))); } finally { D.week = save; }
  return { p: D.period, date: new Date(D.today).toISOString().slice(0, 10), week: D.week, d: weekdayIdx(D.today), data: Y.raw.fetched_at, stale: new Date(Y.raw.fetched_at) < new Date(D.today).getTime() + 8 * 3600000, // 美東凌晨 3 點
    po: Object.fromEntries(A.odds.rows.map((r) => [r.t.id, r3(r.po)])), now, next, cats: CATM.cats.map((c) => c.abbr) };
}

// 一週打完的結果：直接比 Yahoo 對戰頁上的數字（跟網站算「目前類別」一樣）
function result(raw, week) {
  const S = raw.matchup_stats[week] || {}, cats = raw.league.stat_categories, id = (k) => Number(k.split(".t.")[1]), pairs = (raw.schedule.find((s) => Number(s.week) === week) || {}).matchups || [], out = [];
  for (const [a, b] of pairs) { const x = S[a], y = S[b]; if (!x || !y) continue;
    const c = cats.map(({ stat_id: k, sort_order }) => { const u = Number(x[k]), v = Number(y[k]); return !isFinite(u) || !isFinite(v) ? null : u === v ? 0.5 : (u > v) === (String(sort_order) !== "0") ? 1 : 0; });
    if (c.includes(null)) continue; const n = (v) => c.filter((o) => o === v).length;
    out.push({ a: id(a), b: id(b), w: n(1), l: n(0), t: n(0.5), cats: c }); }
  return pairs.length && out.length === pairs.length ? out : null; // 少一組就先不記，下次再補
}

function summarize(log) {
  const by = {}, add = (day, week, rows) => { for (const [a, b, win, , , cats] of rows) {
    const r = (log.results[week] || []).find((o) => (o.a === a && o.b === b) || (o.a === b && o.b === a)); if (!r) continue;
    const same = r.a === a, real = r.w === r.l ? 0.5 : (r.w > r.l) === same ? 1 : 0, s = (by[day] = by[day] || { n: 0, dec: 0, right: 0, brier: 0, cat: 0 });
    s.n++; s.brier += (win - real) ** 2; if (real !== 0.5) { s.dec++; if ((win > 0.5) === (real === 1)) s.right++; }
    s.cat += cats.reduce((t, p, i) => t + (p - (same ? r.cats[i] : 1 - r.cats[i])) ** 2, 0) / cats.length; } };
  for (const s of log.snaps) if (!s.stale) { add(s.d, s.week, s.now); add(s.d - 7, s.week + 1, s.next); }
  const r3 = (v) => Math.round(v * 1000) / 1000;
  return Object.fromEntries(Object.keys(by).map(Number).sort((a, b) => a - b).map((d) => { const s = by[d]; return ["day" + d, { n: s.n, right: s.dec ? r3(s.right / s.dec) : null, brier: r3(s.brier / s.n), catBrier: r3(s.cat / s.n) }]; }));
}

async function main() {
  let log = { cats: [], snaps: [], results: {} }; if (fs.existsSync(FILE)) log = JSON.parse(fs.readFileSync(FILE, "utf8")); // 檔案壞掉就停，不要蓋掉紀錄
  const raw = await latestYahoo(!process.argv.includes("--no-fetch")), wk = Number(raw.league.current_week);
  for (let w = wk - 3; w < wk; w++) { const r = result(raw, w); if (r) log.results[w] = r; }
  const { cats, ...s } = await inPage(snapshot, null, raw), last = log.snaps[log.snaps.length - 1]; log.cats = cats;
  let msg = "";
  if (log.snaps.some((o) => o.p === s.p)) msg = "今天記過了，不重複記";
  else if (s.d === 0 && last && last.week === s.week) msg = "Yahoo 還沒換到新的一週，今天不記";
  else if (!s.now.length) throw new Error("算不出本週對戰");
  else { log.snaps.push(s); msg = `第 ${s.week} 週第 ${s.d + 1} 天：本週 ${s.now.length} 組、下週 ${s.next.length} 組${s.stale ? "（Yahoo 資料太舊，這筆不列入比較）" : ""}`; }
  log.updated = new Date().toISOString(); log.summary = summarize(log);
  console.log(msg + `；有結果的週：${Object.keys(log.results).join("、") || "還沒有"}`); console.log("準度：", JSON.stringify(log.summary));
  if (DRY) { console.log(JSON.stringify(s)); return; }
  const { snaps, ...rest } = log; // 一天一行，看得到每天加了什麼
  fs.writeFileSync(FILE, JSON.stringify(rest).slice(0, -1) + ',"snaps":[\n' + snaps.map((o) => JSON.stringify(o)).join(",\n") + "\n]}\n");
}
module.exports = { result, summarize };
if (require.main === module) main().catch((e) => { console.error("Yahoo 預估對帳失敗：" + e.message); process.exit(1); });
