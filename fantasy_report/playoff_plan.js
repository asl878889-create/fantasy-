// 季後賽佈局：每天用網站同一套模擬重算「下一步做什麼」，寫進 docs/playoff-plan.json，給 iPhone 的 Scriptable 小工具讀。不用 AI。
//   node fantasy_report/playoff_plan.js          算一次並寫檔
//   node fantasy_report/playoff_plan.js --dry    只印出，不寫檔
// 算什麼（分數都是每週 fpts，兩種估法平均，跟網站的交易模擬、補強建議同一套算法）：
//   交易：跟其他九隊所有一換一；季後賽要多 6 以上、例行賽不能少超過 3（還要守住第一），對方平均不能少超過 6
//   撿人：前 40 名自由球員，換掉季後賽淨貢獻最低的 3 個人之一；季後賽多 5 以上
//   IR：季後賽前會回來的受傷自由球員；季後賽多 5 以上
//   賭：同樣一換一，但對象正在受傷；例行賽可以少到 20，另外算他沒回來會少幾分
//   季末可能少打：年紀、去年和今年缺賽多寡估的，只看季後賽淨貢獻 8 以上的人；不看球隊戰績（三月才看得出來）
// 已經提出的交易：手動寫進 docs/playoff-plan.json 的 offered（[{ give, get, at }]，球員 id），14 天內小工具會顯示「等對方回覆」
// 街頭主題用的網點人像和名字圖存在 docs/widget/，沒有才畫；畫不出來小工具會改用一般照片，不影響資料
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const DRY = process.argv.includes("--dry");
const DOCS = path.resolve(__dirname, "../docs"), FILE = path.join(DOCS, "playoff-plan.json"), ART = path.join(DOCS, "widget");
const readJ = (f) => { try { return JSON.parse(fs.readFileSync(path.join(DOCS, f), "utf8")); } catch (e) { return null; } };
const DATA = { __ADV: "adv.json", __EPM: "epm.json", __INJN: "injnews.json", __NBAINJ: "nbainj.json", __PBP: "pbp.json", __WOWY: "wowy.json", __PLOG: "pbplog.json", __ASSIST: "assist.json", __BRK: "breakout.json", __B2B: "b2b.json", __RKS: "rookies.json", __HIST: "history.json" };

// ---------- 在網頁裡跑的計算 ----------
async function compute(prev) {
  const D = CUR, me = D.me.id, W = simWindows(D), poStart = W.po[0], R = Math.round;
  const all = Object.values(D.rosters).flat(), mid = (d, k) => simMid(SIM_MODELS.map(([m]) => d[m][k]));
  // 名字只寫姓；同姓的人寫名字（Amen、Ausar），名字也撞的寫 J. Williams
  const parts = (x) => { const w = x.name.replace(/\s+(Jr\.?|Sr\.?|II|III|IV)$/i, "").split(" "); return [w[0], w.slice(1).join(" ") || w[0]]; };
  const cnt = [new Map(), new Map()]; for (const x of all.concat(D.fas.filter((f) => f.val >= 20))) parts(x).forEach((n, i) => cnt[i].set(n, (cnt[i].get(n) || 0) + 1));
  const mine = new Set(all.concat(D.fas).map((x) => x.id));
  const last = (x) => { const [a, b] = parts(x), other = mine.has(x.id) ? 1 : 0; return (cnt[1].get(b) || 0) <= other ? b : (cnt[0].get(a) || 0) <= other ? a : `${a[0]}. ${b}`; };
  const face = (x) => (x.lastYear != null && x.gpLY >= 20 ? ((x.avg || x.lastYear) + x.lastYear) / 2 : x.avg || 0); // 別人眼中的身價：今年和去年平均各半
  const ros = D.myRoster, rv = simRosterValue(D, ros), poVal = (x) => -mid(rv[x.id], "po");
  const prevIds = new Set((prev.steps || []).map((s) => s.id)), keep = (id) => (prevIds.has(id) ? 1.15 : 1); // 昨天就在名單上的加一點分，免得每天為了一兩分換來換去
  const backP = (x) => { const r = simReturn(x, D); return r ? D.period + r.days : D.period; };
  const dateOf = (x) => { const r = simReturn(x, D); if (!r || r.days > 300) return null; const t = addDays(D.today, r.days); return `${t.getUTCMonth() + 1}/${t.getUTCDate()}`; };

  // 交易和賭
  const trades = [], bets = [];
  for (const t of D.teams) {
    if (t.id === me) continue;
    for (const g of ros) {
      if (poVal(g) >= 40 || g.out) continue; // 核心不拿去換；自己受傷的人先不談
      for (const x of D.rosters[t.id]) {
        const hurt = !!x.out; if (hurt && backP(x) > poStart + 7) continue;
        if (x.val - g.val < (hurt ? 0 : -6) || face(x) - face(g) > (hurt ? 14 : 7)) continue; // 身價差太多對方不會理，也省時間
        const r = simTrade(D, me, t.id, [g.id], [x.id]), po = mid(r.me, "po"), reg = mid(r.me, "reg"), th = (mid(r.them, "po") + mid(r.them, "reg")) / 2;
        const c = { kind: "trade", id: x.id, name: last(x), full: x.name, give: g.id, giveName: last(g), from: t.id, team: t.name, gain: R(po), reg: R(reg), them: R(th) };
        if (hurt) { if (po >= 10 && reg >= -20 && th >= -8) bets.push(c); }
        else if (po >= 6 && reg >= -3 && th >= -6) trades.push(Object.assign(c, { score: (po + Math.min(10, reg) * 0.5 + Math.min(0, th) * 0.5) * keep(x.id) }));
      }
    }
  }
  // 撿人
  const low = ros.filter((x) => !x.out).sort((a, b) => poVal(a) - poVal(b)).slice(0, 3), picks = [];
  for (const f of D.fas.slice().sort((a, b) => b.val - a.val).slice(0, 40)) for (const d of low) {
    const po = simSwapGainIn(D, ros, d, f, W.po), reg = simSwapGain(D, ros, d, f);
    if (po >= 5 && reg >= -3) picks.push({ kind: "pick", id: f.id, name: last(f), full: f.name, give: d.id, giveName: last(d), gain: R(po), reg: R(reg), score: (po + Math.min(10, reg) * 0.5) * keep(f.id) });
  }
  // 受傷的自由球員放 IR：網站的自由球員名單不含受傷的人，另外抓
  const stash = [];
  try {
    const raw = await get(`${LEAGUE}?${qs({ view: "kona_player_info", scoringPeriodId: D.period })}`, { players: { filterStatus: { value: ["FREEAGENT", "WAIVERS"] }, filterInjured: { value: true }, limit: 60, sortPercOwned: { sortPriority: 1, sortAsc: false } } });
    const pool = all.concat(D.fas), games = {}, abbrev = {}; for (const x of pool) { games[x.proTeamId] = x.games; abbrev[x.proTeamId] = x.team; }
    const slots = new Set(pool.flatMap((x) => x.slots)), cand = raw.players.map((x) => toPlayer(x.player, 12, games, slots, abbrev)).filter((x) => x.injury === "OUT" && !all.some((y) => y.id === x.id));
    const card = cand.length ? await get(`${LEAGUE}?view=kona_playercard`, { players: { filterIds: { value: cand.map((x) => x.id) }, filterStatsForTopScoringPeriodIds: { value: 1, additionalValue: ["00" + SEASON] } } }) : { players: [] };
    const info = Object.fromEntries(card.players.map((p) => [p.player.id, p.player.injuryDetails]));
    for (const x of cand) {
      x.injuryInfo = info[x.id]; const v = x.gp >= 8 ? x.avg : x.lastYear != null && x.gpLY >= 20 ? x.lastYear * 0.85 : 0; // 今年打不到 8 場：用去年的八五折
      const r = simReturn(x, D); if (v < 20 || !r || !dateOf(x) || D.period + r.days > poStart + 7 || r.days < 10) continue;
      x.__fix = v; x.val = x.proj = v; const po = mid(simDelta(D, ros, ros.concat([x])), "po");
      if (po >= 5) stash.push({ kind: "ir", id: x.id, name: last(x), full: x.name, gain: R(po), reg: 0, back: dateOf(x), score: po * keep(x.id) });
    }
  } catch (e) { console.log("IR 候選抓不到：" + e.message); }

  // 依序挑 4 步：每挑一步就把陣容換過去，下一步在新陣容上還要有六成效果才算
  const steps = [], used = new Set(); let cur = ros;
  const P = new Map(all.concat(D.fas).map((x) => [x.id, x]));
  const sent = (c) => c.kind === "trade" && (prev.offered || []).some((o) => o.give === c.give && o.get === c.id && Date.now() - Date.parse(o.at) < 14 * 864e5); // 已經提出、還在等回覆的一定留著
  for (const c of trades) if (sent(c)) c.offered = true;
  for (const c of trades.concat(picks, stash).sort((a, b) => !!b.offered - !!a.offered || b.score - a.score)) {
    if (steps.length >= 4) break;
    if (used.has(c.id) || used.has(c.give) || (c.kind === "trade" && steps.filter((s) => s.kind === "trade").length >= 3) || (c.kind === "ir" && steps.some((s) => s.kind === "ir"))) continue;
    if (c.kind !== "ir") { const next = cur.filter((x) => x.id !== c.give).concat([P.get(c.id)]); if (mid(simDelta(D, cur, next), "po") < c.gain * 0.6) continue; cur = next; }
    used.add(c.id); if (c.give) used.add(c.give); steps.push(c);
  }
  steps.sort((a, b) => b.score - a.score);
  // IR 滿了要等誰
  const hurt = ros.filter((x) => x.out).sort((a, b) => backP(a) - backP(b)), wait = hurt.length >= simIrCap(D) ? hurt[0] : null;
  for (const s of steps) if (s.kind === "ir" && wait) { s.wait = wait.id; s.waitName = last(wait); }
  // 賭：扣掉已經用到的人，挑賺最多的；沒回來＝送出去的人白送
  const bet = bets.filter((b) => !used.has(b.give) && !used.has(b.id)).sort((a, b) => b.gain - a.gain)[0] || null;
  if (bet) { bet.back = dateOf(P.get(bet.id)); bet.lose = R(poVal(P.get(bet.give))); }
  // 季末可能少打
  const risk = ros.filter((x) => poVal(x) >= 8).map((x) => { const e = typeof epmOf === "function" ? epmOf(x) : null, age = e && e.age != null ? e.age : 27, tg = [...x.games].filter((g) => g < D.period).length || 1;
    return { id: x.id, name: last(x), s: Math.max(0, age - 29) / 4 + Math.max(0, 0.85 - (x.gpLY || 60) / 82) * 2 + Math.max(0, 0.85 - Math.min(1, x.gp / tg)) * 1.5, age, gpLY: x.gpLY, gp: x.gp }; }).filter((x) => x.s >= 0.4).sort((a, b) => b.s - a.s).slice(0, 3);
  for (const c of trades) c.face = P.has(c.id) ? [R(face(P.get(c.give))), R(face(P.get(c.id)))] : null;
  return { steps, bet, risk, debug: { trades: trades.sort((a, b) => b.score - a.score).slice(0, 14), picks: picks.sort((a, b) => b.score - a.score).slice(0, 5), stash, bets: bets.sort((a, b) => b.gain - a.gain).slice(0, 5) } };
}

// ---------- 街頭主題的圖：黑白網點人像、大窄字名字 ----------
const halftone = async (u) => {
  const i = new Image(); i.src = u; await i.decode();
  const w = 1200, h = 872, s = document.createElement("canvas"); s.width = w; s.height = h;
  const x = s.getContext("2d"); x.drawImage(i, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data;
  const lum = (j) => (d[j] * 0.35 + d[j + 1] * 0.5 + d[j + 2] * 0.15) / 255, v = []; // 用臉的亮度當基準，深淺膚色都看得清楚
  for (let Y = h * 0.2 | 0; Y < h * 0.62; Y += 3) for (let X = w * 0.4 | 0; X < w * 0.6; X += 3) { const j = (Y * w + X) * 4; if (d[j + 3] > 200) v.push(lum(j)); }
  if (v.length < 500) return null; // 沒有照片的人（ESPN 給空白剪影）
  v.sort((a, b) => a - b); const lo = v[v.length * 0.06 | 0], hi = v[v.length * 0.93 | 0], g = 9;
  const o = document.createElement("canvas"); o.width = w; o.height = h; const y = o.getContext("2d");
  y.drawImage(i, 0, 0, w, h); y.globalCompositeOperation = "source-in"; y.fillStyle = "#f1ead9"; y.fillRect(0, 0, w, h);
  y.globalCompositeOperation = "source-atop"; y.fillStyle = "#151413";
  for (let r = -10; r < h / g * 1.6; r++) for (let k = -10; k < w / g * 1.6; k++) {
    const X = (k - r) * g * 0.7071 + w / 2, Y = (k + r) * g * 0.7071 - h * 0.35; if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
    const j = ((Y | 0) * w + (X | 0)) * 4; if (d[j + 3] < 90) continue;
    const rad = g * 0.74 * Math.sqrt(1 - Math.min(1, Math.max(0, (lum(j) - lo) / (hi - lo || 1))));
    if (rad > 0.6) { y.beginPath(); y.arc(X, Y, rad, 0, 7); y.fill(); }
  }
  const c = document.createElement("canvas"); c.width = 660; c.height = 480; const e = c.getContext("2d");
  e.imageSmoothingQuality = "high"; e.drawImage(o, 0, 0, 660, 480); return c.toDataURL();
};
const word = async ([n, font]) => { // 500x240，字貼齊左下；太長先壓窄到八成，再縮小
  if (![...document.fonts].some((f) => f.family === "Anton")) { const f = new FontFace("Anton", `url(${font})`); await f.load(); document.fonts.add(f); }
  const c = document.createElement("canvas"); c.width = 500; c.height = 240; const x = c.getContext("2d");
  x.font = "100px Anton"; const nat = x.measureText(n).width / 100, z = Math.min(260, 490 / (nat * 0.8)), sx = Math.min(1.04, 490 / (nat * z));
  x.translate(5, 235); x.scale(sx, 1); x.font = `${z}px Anton`; x.fillStyle = "#151413"; x.fillText(n, 0, 0); return c.toDataURL();
};
async function art(browser, list) {
  fs.mkdirSync(ART, { recursive: true });
  const page = await browser.newPage(), file = (f) => path.join(ART, f), put = (f, u) => fs.writeFileSync(file(f), Buffer.from(u.split(",")[1], "base64"));
  const font = "data:font/woff2;base64," + fs.readFileSync(path.join(__dirname, "anton.woff2")).toString("base64");
  const one = async (f, what, fn) => { if (fs.existsSync(file(f))) return; try { const u = await fn(); if (u) put(f, u); } catch (e) { console.log(`${what}沒畫成：${e.message.split("\n")[0]}`); } };
  for (const s of list) {
    await one(`n${s.id}-${s.name.toUpperCase().replace(/[^A-Z]/g, "")}.png`, s.name + " 名字圖", () => page.evaluate(word, [s.name.toUpperCase(), font]));
    await one(`p${s.id}.png`, s.name + " 人像", () => page.evaluate(halftone, "data:image/png;base64," + execFileSync("curl", ["-sS", "-f", "--max-time", "30", `https://a.espncdn.com/i/headshots/nba/players/full/${s.id}.png`], { maxBuffer: 2e7 }).toString("base64")));
  }
}

(async () => {
  const prev = readJ("playoff-plan.json") || {}, browser = await chromium.launch(), page = await browser.newPage();
  page.on("console", (m) => { if (/^IR 候選/.test(m.text())) console.error(m.text()); });
  const inj = {}; for (const [k, f] of Object.entries(DATA)) { const v = readJ(f); if (v) inj[k] = v; }
  await page.addInitScript((d) => { window.__NOAUTH = true; window.__TNOTES = {}; window.__PICKN = {}; for (const [k, v] of Object.entries(d)) window[k] = v; }, inj);
  await page.goto("file://" + path.join(DOCS, "index.html"));
  await page.waitForFunction(() => typeof CUR !== "undefined" && CUR && CUR.A && window.pickFacts, null, { timeout: 180000 });
  await page.waitForTimeout(6000); // 等傷病、逐場數據進來
  const r = await page.evaluate(compute, prev);
  if (DRY) { console.log(JSON.stringify(r, null, 1)); await browser.close(); return; }
  const offered = (prev.offered || []).filter((o) => Date.now() - Date.parse(o.at) < 14 * 864e5);
  for (const s of r.steps.concat(r.bet || [])) { delete s.score; delete s.full; delete s.face; }
  await art(browser, r.steps).catch((e) => console.log("圖沒畫成：" + e.message));
  await browser.close();
  fs.writeFileSync(FILE, JSON.stringify({ updated: new Date().toISOString(), steps: r.steps, bet: r.bet, risk: r.risk.map((x) => ({ id: x.id, name: x.name })), offered }, null, 1) + "\n");
  console.log("季後賽佈局：" + (r.steps.map((s) => `${s.name} +${s.gain}`).join("、") || "沒有值得做的") + (r.bet ? `；可賭 ${r.bet.name} +${r.bet.gain}` : ""));
})().catch((e) => { console.error(e); process.exit(1); });
