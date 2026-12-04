// 下載今年的 EPM 預期能力（Dunks & Threes，經蘇人 NBA 整理）：每位球員預期的每百回合得分、籃板、助攻…，存成 docs/epm.json。
// 蘇人網站賽季中會更新（meta.generated_at），所以放進每日資料更新。
//   node fantasy_report/fetch_epm.js                 （從網站抓）
//   node fantasy_report/fetch_epm.js --file x.json   （用已下載的檔案）
// 新來源沒有投籃分布、命中率、年齡、位置：沿用舊 epm.json 同一人的資料（2026/12/4 使用者決定）。
//   出手數照新的每百回合得分等比例調整（兩分、三分、罰球比例和命中率不變）；舊檔沒有的人用聯盟平均比例。
//   舊檔是上一季的，年齡 +1。
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const SEASON = "2026-27";
const URL = `https://www.surennba.com/NBA/data/player/player-stats-${SEASON}-epm.json`;
const FILE = path.resolve(__dirname, "../docs/epm.json");
const getJson = (url) => new Promise((resolve, reject) => { const c = spawn("curl", ["-sS", "--max-time", "60", "-f", "-A", "Mozilla/5.0", url]); let o = ""; c.stdout.on("data", (d) => (o += d)); c.on("close", (code) => { try { code ? reject(new Error("curl " + code)) : resolve(JSON.parse(o)); } catch (e) { reject(e); } }); });
const norm = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
const r = (v, d) => (v == null || !isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const SHOT = ["fg2a", "fg3a", "fta"], PCT = ["fg2p", "fg3p", "ftp"];
(async () => {
  const fi = process.argv.indexOf("--file");
  const src = fi > 0 ? JSON.parse(fs.readFileSync(process.argv[fi + 1], "utf8")) : await getJson(URL);
  if (!src || !src.meta || !Array.isArray(src.players) || src.players.length < 300) throw new Error("資料格式不對或人數太少");
  let old = {}; try { old = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch (e) {}
  if (old.updated && src.meta.generated_at && old.season === SEASON && old.updated >= src.meta.generated_at && fi < 0) { console.log(`沒有新的一份（${old.updated}）`); return; }
  const oldP = old.players || {}, ageAdd = old.season && old.season !== SEASON ? 1 : 0;
  // 聯盟平均：每 1 分得分要幾次出手（用舊檔所有人加總）、命中率（用出手數加權）
  const sum = { pts: 0, fg2a: 0, fg3a: 0, fta: 0, fg2m: 0, fg3m: 0, ftm: 0 };
  for (const v of Object.values(oldP)) { if (!(v.pts > 0) || SHOT.some((k) => v[k] == null) || PCT.some((k) => v[k] == null)) continue; sum.pts += v.pts; sum.fg2a += v.fg2a; sum.fg3a += v.fg3a; sum.fta += v.fta; sum.fg2m += v.fg2a * v.fg2p; sum.fg3m += v.fg3a * v.fg3p; sum.ftm += v.fta * v.ftp; }
  const lg = sum.pts > 0 ? { fg2a: sum.fg2a / sum.pts, fg3a: sum.fg3a / sum.pts, fta: sum.fta / sum.pts, fg2p: sum.fg2m / sum.fg2a, fg3p: sum.fg3m / sum.fg3a, ftp: sum.ftm / sum.fta } : { fg2a: 0.3, fg3a: 0.33, fta: 0.12, fg2p: 0.54, fg3p: 0.36, ftp: 0.78 };
  const out = {}; let kept = 0, avg = 0;
  for (const p of src.players) {
    const s = p.stats || {}, k = norm(p.player_name), o = oldP[k];
    const pts = s.p_pts_100;
    const e = { n: p.player_name, team: p.team_abbreviation || null, pos: o ? o.pos : null, age: o && o.age != null ? o.age + ageAdd : null, mp48: r(s.p_mp_48, 1),
      off: r(s.off, 2), def: r(s.def, 2), tot: r(s.tot, 2), usg: r(s.p_usg * 100, 1), ts: r(s.p_tspct * 100, 1), pts: r(pts, 1), ast: r(s.p_ast_100, 1), tov: r(s.p_tov_100, 1),
      orb: r(s.p_orb_100, 1), drb: r(s.p_drb_100, 1), stl: r(s.p_stl_100, 2), blk: r(s.p_blk_100, 2) };
    if (e.pts == null) continue;
    if (o && o.pts > 0 && SHOT.every((x) => o[x] != null) && PCT.every((x) => o[x] != null)) { const f = pts / o.pts; SHOT.forEach((x) => (e[x] = r(o[x] * f, 1))); PCT.forEach((x) => (e[x] = o[x])); e.shot = o.shot || "old"; kept++; }
    else { SHOT.forEach((x) => (e[x] = r(lg[x] * pts, 1))); PCT.forEach((x) => (e[x] = r(lg[x], 3))); e.shot = "lg"; avg++; }
    out[k] = e;
  }
  fs.writeFileSync(FILE, JSON.stringify({ season: SEASON, updated: src.meta.generated_at || null, source: "Dunks & Threes EPM via surennba.com（投籃分布沿用上季）", players: out }));
  console.log(`已寫入 ${FILE}：${Object.keys(out).length} 位球員（資料日期 ${src.meta.generated_at}；投籃分布沿用舊檔 ${kept} 人、聯盟平均 ${avg} 人）`);
})().catch((e) => { console.error("抓不到 EPM：", e.message); process.exit(1); });
