// pbpstats 逐場紀錄：聯盟 10 隊陣容＋前 150 位自由球員，每場的上場時間、球權、真實命中率、出手區域、FPTS
// 給網頁的「單場為什麼高或低」說明用（例如「這場球權只有 18%，平常 26%」），存成 docs/pbplog.json
// 另外每場記犯規數、球隊比分差、是不是背靠背第二場（判斷上場時間少的原因），
// 和各隊主力（wowy.json 的那批）打了哪幾場（判斷「隊友缺陣才打得好」、主力復出提醒）
// pbpstats 常回 502／503：連續 5 人失敗就放棄、舊檔不動；抓失敗或沒抓到的人保留舊資料；跑到 17 分鐘先存檔
//   node fantasy_report/fetch_pbplog.js
const { execFileSync } = require("child_process");
const fs = require("fs"), path = require("path");
const SEASON = process.argv[2] || "2026-27", API = process.env.PBP_API || "https://api.pbpstats.com", Q = `Season=${SEASON}&SeasonType=Regular%20Season`;
const LEAGUE = process.env.ESPN_LEAGUE || "https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/2027/segments/0/leagues/406470928";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now(), BUDGET = Number(process.env.PBP_BUDGET_MS) || 17 * 60e3, MAX_FAIL = 5; // 時間上限（外面 timeout 是 20 分鐘）、連續失敗幾人就放棄
const curl = (url, filter, maxT = 120) => JSON.parse(execFileSync("curl", ["-sS", "--max-time", String(maxT), "-A", "Mozilla/5.0", "-f", ...(filter ? ["-H", "X-Fantasy-Filter: " + JSON.stringify(filter)] : []), url], { maxBuffer: 80e6 }).toString());
const get = async (url, tries = 4, wait = 15000, maxT = 120) => { for (let i = 0; i < tries; i++) { try { return curl(url, null, maxT); } catch (e) { if (i === tries - 1) throw e; await sleep(wait * (i + 1)); } } };
const norm = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
const alt = (s) => { const t = String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter((w) => w && !["jr", "sr", "ii", "iii", "iv"].includes(w)); return t.length ? t[t.length - 1] + "_" + t[0][0] : ""; };
const round = (v, d = 1) => (v == null || !isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const pct = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 100));
const mmss = (m) => { if (typeof m === "number") return m; const [a, b] = String(m || "0:0").split(":").map(Number); return (a || 0) + (b || 0) / 60; };
function fp(p) { // 聯盟計分（同 fetch_wowy.js；球隊贏球 +2 另外算）
  const g = (k) => Number(p[k]) || 0, fgm = g("FG2M") + g("FG3M"), fga = g("FG2A") + g("FG3A");
  return g("Points") + g("Rebounds") + g("OffRebounds") + 2 * g("Assists") + 4 * g("Steals") + 4 * g("Blocks") - 2 * g("Turnovers") - g("Fouls")
    + 2 * fgm - fga + g("FtPoints") - g("FTA") + 2 * g("FG3M") - g("FG3A");
}

(async () => {
  const file = path.resolve(__dirname, "../docs/pbplog.json");
  let old = { players: {}, stars: {} };
  try { old = JSON.parse(fs.readFileSync(file)); } catch (e) { console.error("舊的 pbplog.json 讀不到，沒有舊資料可保留：", e.message); }
  // 要抓誰：聯盟陣容＋前 150 位自由球員（跟開竅名單同一批）
  const want = new Set();
  const ros = curl(`${LEAGUE}?view=mRoster`);
  for (const t of ros.teams) for (const e of t.roster.entries) want.add(e.playerPoolEntry.player.fullName);
  const fa = curl(`${LEAGUE}?view=kona_player_info`, { players: { filterStatus: { value: ["FREEAGENT", "WAIVERS"] }, limit: 150, sortPercOwned: { sortPriority: 1, sortAsc: false } } });
  for (const x of fa.players) want.add(x.player.fullName);
  // ESPN 名字 → pbpstats 的 NBA 球員 ID
  const all = (await get(`${API}/get-totals/nba?${Q}&Type=Player`)).multi_row_table_data.filter((p) => p.GamesPlayed);
  const byN = new Map(all.map((p) => [norm(p.Name), p])), byA = new Map(), dup = new Set();
  for (const p of all) { const a = alt(p.Name); if (byA.has(a)) dup.add(a); else byA.set(a, p); }
  dup.forEach((a) => byA.delete(a));
  const list = [...want].map((n) => byN.get(norm(n)) || byA.get(alt(n))).filter(Boolean);
  // 賽程和比分：每隊打過的比賽（日期、比分差、是不是連兩天的第二場）
  const games = ((await get(`${API}/get-games/nba?${Q}`)).results || []).sort((a, b) => (a.Date < b.Date ? -1 : 1));
  const teams = {}, G = {};
  for (const g of games) {
    const add = (ab, mg) => { const L = (teams[ab] = teams[ab] || []), prev = L[L.length - 1];
      const b2b = prev && (new Date(g.Date) - new Date(prev[1])) / 86400000 === 1 ? 1 : 0; L.push([g.GameId, g.Date, mg, b2b]); (G[g.GameId] = G[g.GameId] || {})[ab] = { mg, b2b }; };
    add(g.HomeTeamAbbreviation, g.HomePoints - g.AwayPoints); add(g.AwayTeamAbbreviation, g.AwayPoints - g.HomePoints);
  }
  // 主力：wowy.json 每隊 3 位，不在名單裡的也抓逐場（只記打了哪幾場）
  const stars = {}, starIds = new Map();
  try { const W = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../docs/wowy.json"))); for (const [ab, L] of Object.entries(W.teams)) for (const s of L) starIds.set(s.id, { ab, n: s.n }); }
  catch (e) { console.error("wowy.json 讀不到，略過主力：", e.message); }
  const players = {}, gotStar = new Set(); let fail = 0, streak = 0, done = 0, stop = "";
  const inList = new Set(list.map((p) => p.EntityId));
  for (const [id, s] of starIds) if (!inList.has(id)) { const p = all.find((q) => q.EntityId === id); if (p) list.push(p); }
  for (const p of list) {
    if (Date.now() - T0 > BUDGET) { stop = "跑超過 17 分鐘，先存檔"; break; }
    try {
      // 逐人請求：重試 3 次、間隔 5／10 秒、每次最多 60 秒，掛掉時不要每人卡 90 秒
      const rows = (await get(`${API}/get-game-logs/nba?${Q}&EntityId=${p.EntityId}&EntityType=Player`, 3, 5000, 60)).multi_row_table_data || [];
      streak = 0; done++;
      const st = starIds.get(p.EntityId);
      if (st) { gotStar.add(st.ab + "|" + p.Name); (stars[st.ab] = stars[st.ab] || []).push({ n: p.Name, g: rows.filter((r) => mmss(r.Minutes) > 0).map((r) => r.GameId) }); }
      if (!inList.has(p.EntityId)) { await sleep(700); continue; }
      players[norm(p.Name)] = { n: p.Name, g: rows.map((r) => { const m = mmss(r.Minutes), gi = (G[r.GameId] || {})[r.Team] || {};
        return { d: r.Date, gid: r.GameId, o: r.Opponent, min: round(m), usg: round(r.Usage), ts: pct(r.TsPct), rim: pct(r.AtRimFrequency), three: pct(r.FG3APct), sq: round(r.ShotQualityAvg, 3), fp: round(fp(r)),
          pf: Number(r.Fouls) || 0, mg: gi.mg ?? null, b2b: gi.b2b ?? 0 }; }) };
    } catch (e) {
      fail++; streak++; console.error(`${p.Name} 抓不到，略過：`, e.message);
      if (streak >= MAX_FAIL) { stop = `連續 ${streak} 人抓不到，pbpstats 可能掛了`; break; }
    }
    await sleep(700);
  }
  if (!done) { console.error(`一個都沒抓到（${stop || "全部失敗"}），舊檔不動`); process.exit(1); }
  // 抓失敗或沒輪到的人：保留舊資料，不要讓人從檔案裡消失
  let kept = 0;
  const wantStar = new Set(list.filter((p) => starIds.has(p.EntityId)).map((p) => starIds.get(p.EntityId).ab + "|" + p.Name));
  for (const p of list) { const k = norm(p.Name); if (inList.has(p.EntityId) && !players[k] && old.players?.[k]) { players[k] = old.players[k]; kept++; } }
  for (const [ab, L] of Object.entries(old.stars || {})) for (const s of L) {
    if (wantStar.has(ab + "|" + s.n) && !gotStar.has(ab + "|" + s.n)) (stars[ab] = stars[ab] || []).push(s);
  }
  fs.writeFileSync(file, JSON.stringify({ generated: new Date().toISOString(), season: SEASON, players, teams, stars, ...(stop || kept ? { partial: { stop, kept } } : {}) }));
  console.log(`已寫入 ${file}：${Object.keys(players).length} 位球員、${Object.values(stars).reduce((a, l) => a + l.length, 0)} 位主力（要抓 ${want.size} 位、對到 ${list.length} 位、成功 ${done} 位、失敗 ${fail} 位、沿用舊資料 ${kept} 位）${stop ? "；" + stop : ""}`);
  // 只存了一部分也算成功（檔案是完整可用的），讓排程照常 commit
})().catch((e) => { console.error("抓不到逐場紀錄：", e.message); process.exit(1); });
