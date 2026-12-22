// Yahoo（Sz fantasy）有人丟出值得撿的球員時，發到你自己的 Discord 頻道。不用 AI。
//   node fantasy_report/yahoo_drops.js             重抓一次 Yahoo，跟上次檢查的名單比，值得撿才發
//   node fantasy_report/yahoo_drops.js --dry       只印出，不發送、不寫檔
//   --no-fetch                                     不叫 GitHub 重抓，用正式分支現有的 yahoo.json
//   --pretend "名字,名字"                          測試用：假裝這些人剛被丟掉（一定不發送、不寫檔）
// 做法：Yahoo 公開網頁讀不到異動紀錄，所以比兩次的各隊名單：上次在別隊、這次哪隊都沒有，就是被丟了（中間就被別人撿走的不算）。
// 值得撿（都要過）：換掉你價值最低的三個健康球員之一，季後賽每週平均多贏 0.1 類以上（每日建議「長期撿人」門檻的兩倍），而且進季後賽機率多 3% 以上；
//   今年打 5 場以上；傷兵要 30 天內回得來。同一個人 14 天內只發一次。
// 紀錄在 archive/2027/yahoo-drops.json：roster 上次的名單、sent 發過的人、moves 看到的每次異動（[時間, Yahoo 球員 id, 名字, 從哪隊, 到哪隊]，0＝沒有隊）
const { execFileSync } = require("child_process");
const fs = require("fs"), path = require("path"), { latestYahoo, inPage } = require("./yahoo_page.js");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const PRETEND = arg("--pretend"), DRY = process.argv.includes("--dry") || !!PRETEND, FILE = path.resolve(__dirname, "../archive/2027/yahoo-drops.json");
const CHANNEL = arg("--channel") || process.env.DISCORD_CHANNEL_ID || "1568289576332566689";
const MIN_GAIN = 0.1, MIN_PO = 0.03, MAX_DAYS = 30, REPEAT = 14 * 86400000, MINE = 7; // MINE：Sz fantasy

function judge({ dropped, minGain, minPo, maxDays }) {
  const D = CUR, me = D.me.id, ros = D.myRoster, others = D.teams.filter((t) => t.id !== me), L = {}; for (const t of others) L[t.id] = c9PoWeek(D, t.id);
  const week = (l) => { L[me] = c9PoWeek(D, 0, l); const c = CATM.cats.map(() => 0); let w = 0; for (const t of others) { const r = c9WeekMatch(D, me, t.id, L); w += r.expW / others.length; r.rows.forEach((x, i) => { c[i] += (x.pw + x.pt / 2) / others.length; }); } return { w, c }; };
  const po = (l) => { const save = D.rosters[me]; D.rosters[me] = l; try { return playoffOdds(D, D.A.league).rows.find((r) => r.t.id === me).po; } finally { D.rosters[me] = save; } };
  const low = ros.filter((x) => !x.out && x.lineupSlot !== IR).sort((a, b) => a.val - b.val).slice(0, 3), b0 = week(ros), p0 = po(ros), all = [];
  for (const o of dropped) {
    const e = Y.lg.teams.find((t) => t.id === o.by).roster.entries.find((x) => x.playerPoolEntry.player._yahoo.player_key === o.key), f = e && D.rosters[o.by].find((x) => x.id === e.playerId); if (!f || !c9Line(f.id)) { all.push({ ...o, why: "沒有他的數據" }); continue; }
    const days = (simReturn(f, D) || { days: 0 }).days; let best = null;
    for (const d of low) { if (!posOk(f, d, ros)) continue; const l = ros.filter((x) => x !== d).concat([f]), r = week(l), g = r.w - b0.w; if (!best || g > best.gain) best = { gain: g, give: noDot(d.name), l, c: r.c.map((v, i) => v - b0.c[i]) }; }
    if (!best) { all.push({ ...o, why: "位置放不下" }); continue; }
    const p = best.gain >= minGain ? po(best.l) : null, { l, c, ...b } = best;
    all.push({ ...o, ...b, days, from: p0, to: p, own: Math.round(f.own || 0), inj: f.injury && !["ACTIVE", "NORMAL"].includes(f.injury) ? INJURY[f.injury] || f.injury : "",
      cats: CATM.cats.map((x, i) => [x.zh, c[i]]).filter((x) => x[1] >= 0.03).sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]), ok: best.gain >= minGain && p - p0 >= minPo && days <= maxDays && f.gp >= 5 });
  }
  return all;
}

(async () => {
  let S = null; if (fs.existsSync(FILE)) S = JSON.parse(fs.readFileSync(FILE, "utf8"));
  const raw = await latestYahoo(!process.argv.includes("--no-fetch")), at = raw.fetched_at, tid = (k) => Number(k.split(".t.")[1]);
  const now = {}, who = {}; for (const [k, l] of Object.entries(raw.rosters)) { if (l.length < 8) throw new Error(`第 ${tid(k)} 隊只讀到 ${l.length} 人，可能讀壞了，這次不比`); for (const p of l) { now[p.player_key] = tid(k); who[p.player_key] = p; } }
  for (const p of raw.free_agents) who[p.player_key] = who[p.player_key] || p;
  const team = (id) => (raw.teams.find((t) => t.team_id === id) || {}).name || "";
  let dropped = [], moves = [];
  if (PRETEND) for (const n of PRETEND.split(",")) { const p = Object.values(who).find((x) => x.name === n.trim() && now[x.player_key]); if (!p) throw new Error("名單上找不到 " + n); dropped.push({ key: p.player_key, name: p.name, by: now[p.player_key] }); }
  else if (S) {
    for (const k of new Set([...Object.keys(S.roster), ...Object.keys(now)])) { const a = S.roster[k] || 0, b = now[k] || 0; if (a !== b) moves.push([at, k, (who[k] || S.info[k] || {}).name || "", a, b]); }
    if (moves.length > 60) throw new Error(`一次變動 ${moves.length} 人，太多了，可能讀壞了，這次不比`);
    dropped = moves.filter((m) => m[3] && !m[4] && m[3] !== MINE).map((m) => ({ key: m[1], name: m[2], by: m[3] })).filter((o) => !S.sent.some((x) => x.key === o.key && Date.now() - new Date(x.at) < REPEAT));
  }
  console.log(S || PRETEND ? `Yahoo 資料 ${at}；異動 ${moves.length} 人，別隊丟掉還沒人撿 ${dropped.length} 人` : `第一次跑，先記下名單（${Object.keys(now).length} 人）`);
  let hits = [];
  if (dropped.length) {
    // 算的時候先把他放回原本那隊：留在自由球員裡，模擬會拿他補大家的空位，好處會被低估；而且他不一定在自由球員前 100 名裡
    const fa = Object.fromEntries(raw.free_agents.map((p) => [p.player_key, p])), gone = new Set(dropped.map((o) => o.key)), key = (id) => raw.teams.find((t) => t.team_id === id).team_key;
    const R = Object.fromEntries(Object.entries(raw.rosters).map(([k, l]) => [k, l.filter((p) => !gone.has(p.player_key))]));
    for (const o of dropped) { o.wv = !fa[o.key] || fa[o.key].ownership_type === "W"; R[key(o.by)].push({ ...(who[o.key] || S.info[o.key]), selected_position: "BN" }); }
    const all = await inPage(judge, { dropped, minGain: MIN_GAIN, minPo: MIN_PO, maxDays: MAX_DAYS }, { ...raw, rosters: R, free_agents: raw.free_agents.filter((p) => !gone.has(p.player_key)) });
    for (const o of all) console.log(`  ${o.ok ? "值得" : "不發"}　${o.name}（${team(o.by)}）${o.why || `每週 ${o.gain.toFixed(2)} 類，進季後賽 ${o.to == null ? "沒算" : `${Math.round(o.from * 100)}%→${Math.round(o.to * 100)}%`}${o.days ? `，${o.days} 天後回來` : ""}`}`);
    hits = all.filter((o) => o.ok).sort((a, b) => b.gain - a.gain).slice(0, 5);
  }
  if (hits.length) {
    const text = ["🔥 **Yahoo 有人丟了好球員**（Sz fantasy）", ...hits.map((o) => `• **${o.name}**（持有率 ${o.own}%${o.inj ? `，${o.inj}${o.days ? `，約 ${o.days} 天後回來` : ""}` : ""}）被 ${team(o.by)} 丟掉：${o.wv ? "在 waiver，要出價搶" : "自由球員，現在就能直接撿"}；換掉你的 ${o.give}，進季後賽機率 ${Math.round(o.from * 100)}% → ${Math.round(o.to * 100)}%，季後賽每週多贏 ${o.gain.toFixed(1)} 類${o.cats.length ? `（${o.cats.join("、")}變強）` : ""}`)].join("\n");
    console.log(text);
    if (!DRY) { // Discord 機器人 Token 由雲端環境的網路代理自動加上，這裡的 "proxy-injected" 只是佔位
      const out = execFileSync("curl", ["-sS", "-X", "POST", `https://discord.com/api/v10/channels/${CHANNEL}/messages`, "-H", "Authorization: Bot proxy-injected", "-H", "Content-Type: application/json", "--data-binary", "@-"], { input: JSON.stringify({ content: text.slice(0, 1990), allowed_mentions: { parse: [] } }) }).toString();
      if (!JSON.parse(out).id) throw new Error("Discord 發送失敗：" + out); console.log("已發送到 Discord");
    }
  } else console.log("沒有發送：沒有符合的");
  if (DRY) return;
  const info = Object.fromEntries(Object.keys(now).map((k) => { const { name, editorial_team_abbr, display_position, eligible_positions, player_id, status, percent_owned } = who[k]; return [k, { player_key: k, player_id, name, editorial_team_abbr, display_position, eligible_positions, status, percent_owned }]; }));
  const T = new Date().toISOString(), line = (o) => Object.entries(o).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n");
  const sent = ((S && S.sent) || []).concat(hits.map((o) => ({ key: o.key, name: o.name, by: o.by, at: T }))), log = ((S && S.moves) || []).concat(moves);
  fs.writeFileSync(FILE, `{"data":${JSON.stringify(at)},\n"sent":${JSON.stringify(sent)},\n"moves":[\n${log.map((m) => JSON.stringify(m)).join(",\n")}\n],\n"roster":${JSON.stringify(now)},\n"info":{\n${line(info)}\n}}\n`);
})().catch((e) => { console.error("Yahoo 丟人檢查失敗：" + e.message); process.exit(1); });
