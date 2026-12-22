// 整季存檔：把「過了就抓不回來」的資料存到 archive/<球季>/，下一季調整算法、做選秀排名時用。網站不讀這些檔案。
// 為什麼要存：聯盟換季後，舊球季在 ESPN 會變成不公開（2025、2026 球季現在都讀不到）；持有率、傷病狀態、每場預估則是只有當下的版本。
//   node fantasy_report/archive.js          存今天的快照，並補齊漏掉的比賽日（可以重複跑）
//   node fantasy_report/archive.js --dry    只印出，不寫檔
// 檔案：
//   league.json    聯盟設定（計分、名額、季後賽）、隊伍戰績、選秀結果、每週對戰（含每天得分）
//   moves.json     撿人、丟人、waiver（含失敗的）、交易紀錄；排先發的異動不存，看 rosters.jsonl 就有
//   rosters.jsonl  每個比賽日一行：{ p, d, t: { 隊伍id: [[球員id, 位置格, 當天 fpts（沒比賽是 null）]] } }
//   daily.jsonl    每天一行：{ p, d, at, x: { 球員id: [持有%, 先發%, 傷病狀態, 隊伍id（0=自由球員）, 每場預估, 長期水準] } }
//   injuries.jsonl 每個比賽日一行：NBA 官方傷病報告 { p, d, files, x: { 正規化名字: [分級, 原因, 對戰] } }；用美東中午 12:00 和傍晚 6:30 兩份，同一個人以傍晚為準
//   players.json   球員id → [名字, NBA 球隊id, 守備位置id]
// 每場球員數據（得分、籃板…）不用存：ESPN 之後還查得到以前球季的球員逐場紀錄。
const { execFile } = require("child_process");
const fs = require("fs"), path = require("path"), os = require("os");
const SEASON = 2027, DAY1 = "2026-10-20"; // DAY1：第 1 個比賽日（美東）；換季時兩個一起改
const POOL = 600; // 每天記持有率最高的前幾人（有隊伍的球員一定會記）
const DRY = process.argv.includes("--dry");
const LEAGUE = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/${SEASON}/segments/0/leagues/406470928`;
const DIR = process.env.ARCHIVE_DIR || path.resolve(__dirname, `../archive/${SEASON}`);
const curl1 = (url, filter) => new Promise((res, rej) => execFile("curl", ["-sS", "--max-time", "90", "-f", ...(filter ? ["-H", "X-Fantasy-Filter: " + JSON.stringify(filter)] : []), url], { maxBuffer: 256 * 1024 * 1024 }, (e, out) => { if (e) return rej(e); try { res(JSON.parse(out)); } catch (e2) { rej(e2); } }));
const curl = async (q, filter) => { for (let i = 0; ; i++) { try { return await curl1(`${LEAGUE}?${q}`, filter); } catch (e) { if (i >= 2) throw e; await new Promise((r) => setTimeout(r, 3000 * (i + 1))); } } };
const file = (n) => path.join(DIR, n);
const readJ = (n, d) => (fs.existsSync(file(n)) ? JSON.parse(fs.readFileSync(file(n), "utf8")) : d); // 檔案壞掉就直接報錯，不要當成空的蓋掉
const readL = (n) => (fs.existsSync(file(n)) ? fs.readFileSync(file(n), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const save = (n, s) => { if (DRY) return; fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(file(n) + ".tmp", s); fs.renameSync(file(n) + ".tmp", file(n)); };
const saveL = (n, rows) => save(n, rows.sort((a, b) => a.p - b.p).map((r) => JSON.stringify(r)).join("\n") + "\n");
const r1 = (v) => (typeof v === "number" && isFinite(v) ? Math.round(v * 10) / 10 : null);
const dateOf = (p) => new Date(Date.parse(DAY1 + "T12:00:00Z") + (p - 1) * 864e5).toISOString().slice(0, 10);

// 網站算的每場預估和長期水準（用無頭瀏覽器開網頁拿，跟網站上看到的一樣）
async function siteValues() {
  const { chromium } = require("playwright");
  const docs = (f) => { try { return JSON.parse(fs.readFileSync(path.resolve(__dirname, "../docs/" + f), "utf8")); } catch (e) { return null; } };
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.addInitScript((a) => { window.__NOAUTH = true; if (a.adv) window.__ADV = a.adv; if (a.epm) window.__EPM = a.epm; if (a.injn) window.__INJN = a.injn; if (a.nbainj) window.__NBAINJ = a.nbainj; }, { adv: docs("adv.json"), epm: docs("epm.json"), injn: docs("injnews.json"), nbainj: docs("nbainj.json") });
    await page.goto("file://" + path.resolve(__dirname, "../docs/index.html"));
    await page.waitForFunction(() => typeof CUR !== "undefined" && CUR && CUR.A && typeof talentVal === "function", null, { timeout: 120000 });
    return await page.evaluate(() => { const o = {}; for (const x of [...Object.values(CUR.rosters).flat(), ...CUR.fas]) o[x.id] = [x.val, talentVal(x)]; return o; });
  } finally { await browser.close(); }
}

// 某一天的官方傷病報告（解析用 fetch_nbainj.js，這裡只指定要哪一份）；那一份不存在就回 null
const NBA = "https://ak-static.cms.nba.com/referee/injury/";
const run = (cmd, args, env) => new Promise((res, rej) => execFile(cmd, args, { env: { ...process.env, ...env }, timeout: 90000 }, (e, out, err) => (e ? rej(new Error((err || e.message).trim().split("\n")[0])) : res(out))));
async function injReport(name, tmp) {
  const code = (await run("curl", ["-sS", "-I", "--max-time", "30", "-A", "Mozilla/5.0", "-o", os.devNull, "-w", "%{http_code}", NBA + name])).trim();
  if (code !== "200") { if (code === "404" || code === "403") return null; throw new Error(`${name} 回 ${code}`); }
  const out = path.join(tmp, name + ".json");
  await run("node", [path.join(__dirname, "fetch_nbainj.js")], { NBAINJ_OUT: out, NBAINJ_REPORT: name });
  const j = JSON.parse(fs.readFileSync(out, "utf8"));
  if (j.file !== name) throw new Error(`${name} 下載失敗`); // fetch_nbainj 抓不到指定的會改抓最新一份，不能拿來當那天的
  return j.items;
}
async function injDay(p, tmp) {
  const d = dateOf(p), files = [], x = {};
  for (const t of ["12_00PM", "06_30PM"]) {
    const name = `Injury-Report_${d}_${t}.pdf`, items = await injReport(name, tmp); if (!items) continue;
    files.push(name);
    for (const [k, l] of Object.entries(items)) for (const v of l) if (v.gd === d) x[k] = [v.st, v.why, v.mu];
  }
  return { p, d, files, x };
}

(async () => {
  const problems = [];
  const L = await curl("view=mSettings&view=mStatus&view=mTeam&view=mDraftDetail&view=mMatchupScore&view=mMatchup");
  const now = L.scoringPeriodId, last = Math.min(now - 1, L.status.finalScoringPeriod);
  if (!(now > 0) || !(L.teams || []).length || !(L.schedule || []).length) throw new Error("聯盟資料不完整，不更新");
  const players = readJ("players.json", {});
  const know = (pl) => { if (pl && pl.id) players[pl.id] = [pl.fullName, pl.proTeamId, pl.defaultPositionId]; };

  // 聯盟設定、戰績、選秀、對戰（只留需要的欄位，不存成員帳號資料）
  const S = L.settings, side = (s) => (s ? { t: s.teamId, pts: s.totalPoints, days: s.pointsByScoringPeriod || {} } : null);
  save("league.json", JSON.stringify({
    season: SEASON, day1: DAY1, period: now, finalPeriod: L.status.finalScoringPeriod,
    settings: { name: S.name, size: S.size, scoring: S.scoringSettings, roster: S.rosterSettings, schedule: S.scheduleSettings, acquisition: S.acquisitionSettings, trade: S.tradeSettings },
    teams: L.teams.map((t) => ({ id: t.id, name: t.name || `${t.location || ""} ${t.nickname || ""}`.trim(), abbrev: t.abbrev, seed: t.playoffSeed, finalRank: t.rankCalculatedFinal, record: t.record && t.record.overall, tx: t.transactionCounter })),
    draft: ((L.draftDetail || {}).picks || []).map((k) => ({ n: k.overallPickNumber, r: k.roundId, t: k.teamId, id: k.playerId, auto: k.autoDraftTypeId })),
    matchups: L.schedule.map((m) => ({ week: m.matchupPeriodId, tier: m.playoffTierType, winner: m.winner, home: side(m.home), away: side(m.away) })),
  }, null, 1));

  // 異動紀錄：第一次抓整季，之後重抓最近 4 個比賽日（waiver、交易可能隔天才定案）
  const mv = readJ("moves.json", { through: 0, items: [] }), byId = new Map(mv.items.map((x) => [x.id, x]));
  let through = mv.through;
  for (let p = Math.max(1, mv.through - 3); p <= now; p++) {
    try {
      for (const x of (await curl(`view=mTransactions2&scoringPeriodId=${p}`)).transactions || []) {
        if (["ROSTER", "FUTURE_ROSTER", "DRAFT"].includes(x.type)) continue;
        const items = (x.items || []).filter((i) => i.type !== "LINEUP").map((i) => [i.type, i.playerId, i.fromTeamId, i.toTeamId]);
        byId.set(x.id, { id: x.id, p: x.scoringPeriodId, type: x.type, st: x.status, t: x.teamId, at: x.processDate || x.proposedDate, rel: x.relatedTransactionId, items });
      }
      through = p;
    } catch (e) { problems.push(`第 ${p} 天異動紀錄：${e.message}`); break; } // 下次從這天接著抓
  }
  const moves = [...byId.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  save("moves.json", `{"through":${through},"items":[\n${moves.map((x) => JSON.stringify(x)).join(",\n")}\n]}\n`);

  // 每天的陣容：補齊還沒存的比賽日；最近 7 天重抓，ESPN 有時過幾天才更正數據
  const ros = new Map(readL("rosters.jsonl").map((r) => [r.p, r]));
  let addR = 0;
  for (let p = 1; p <= last; p++) {
    if (ros.has(p) && p <= last - 7) continue;
    try {
      const d = await curl(`view=mRoster&scoringPeriodId=${p}`), t = {};
      for (const tm of d.teams) t[tm.id] = tm.roster.entries.map((e) => {
        const pl = e.playerPoolEntry.player; know(pl);
        const g = (pl.stats || []).find((s) => s.statSourceId === 0 && s.statSplitTypeId === 5 && s.scoringPeriodId === p && s.seasonId === SEASON);
        return [e.playerId, e.lineupSlotId, g ? r1(g.appliedTotal) : null];
      });
      if (!ros.has(p)) addR++;
      ros.set(p, { p, d: dateOf(p), t });
    } catch (e) { problems.push(`第 ${p} 天陣容：${e.message}`); }
  }
  saveL("rosters.jsonl", [...ros.values()]);

  // 官方傷病報告：補齊還沒存的比賽日（一次 4 天）
  const inj = new Map(readL("injuries.jsonl").map((r) => [r.p, r])), need = [], tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arcinj-"));
  const played = (p) => !ros.has(p) || Object.values(ros.get(p).t).flat().some((e) => e[2] != null); // 全聯盟沒人出賽＝那天沒有比賽，不用找報告
  for (let p = 1; p <= last; p++) if (!inj.has(p) && played(p)) need.push(p);
  const bad = [];
  await Promise.all([0, 1, 2, 3].map(async () => {
    while (need.length) { const p = need.shift(); try { const r = await injDay(p, tmp); if (r.files.length) inj.set(p, r); else bad.push(`第 ${p} 天沒有報告`); } catch (e) { bad.push(`第 ${p} 天 ${e.message}`); } }
  }));
  fs.rmSync(tmp, { recursive: true, force: true });
  if (bad.length) problems.push(`官方傷病報告 ${bad.length} 天沒抓到（${bad.slice(0, 3).join("、")}）`);
  if (inj.size) saveL("injuries.jsonl", [...inj.values()]);

  // 今天的快照：持有率、傷病狀態、每場預估
  let vals = {};
  if (now <= L.status.finalScoringPeriod) {
    try { vals = await siteValues(); } catch (e) { problems.push(`網站預估：${e.message}`); }
    const x = {}, put = (q) => { const pl = q.player, o = pl.ownership || {}, v = vals[pl.id] || []; know(pl); x[pl.id] = [r1(o.percentOwned), r1(o.percentStarted), pl.injuryStatus || "", q.onTeamId || 0, r1(v[0]), r1(v[1])]; };
    const pool = await curl("view=kona_player_info", { players: { limit: POOL, sortPercOwned: { sortPriority: 1, sortAsc: false } } });
    pool.players.forEach(put);
    const miss = Object.keys(vals).map(Number).filter((id) => !x[id]);
    if (miss.length) (await curl("view=kona_player_info", { players: { filterIds: { value: miss } } })).players.forEach(put);
    if (Object.keys(x).length < 300) throw new Error("球員名單太少，快照不存");
    const daily = readL("daily.jsonl"), old = daily.find((r) => r.p === now);
    if (!old || Object.keys(vals).length) saveL("daily.jsonl", [...daily.filter((r) => r.p !== now), { p: now, d: dateOf(now), at: new Date().toISOString(), x }]);
    console.log(`快照：第 ${now} 天（美東 ${dateOf(now)}）${Object.keys(x).length} 人，其中 ${Object.values(x).filter((v) => v[4] != null).length} 人有每場預估`);
  }
  save("players.json", "{\n" + Object.entries(players).map(([k, v]) => `"${k}":${JSON.stringify(v)}`).join(",\n") + "\n}\n");
  const gaps = []; for (let p = 1; p <= last; p++) if (!ros.has(p)) gaps.push(p);
  console.log(`陣容：${ros.size} 天（新增 ${addR} 天${gaps.length ? `，還缺第 ${gaps.join("、")} 天` : "，沒有缺"}）；官方傷病報告 ${inj.size} 天；異動 ${moves.length} 筆${DRY ? "（--dry，沒有寫檔）" : ""}`);
  if (problems.length) { console.error("有部分失敗，下次會自動補：" + problems.join("；")); process.exitCode = 1; }
})().catch((e) => { console.error("存檔失敗：", e.message); process.exit(1); });
