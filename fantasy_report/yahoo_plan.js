// Yahoo 類別盟（Sz fantasy）每日建議：交易、長期撿人、輪流撿人，寫進 docs/yahoo/plan.json 給網站的建議卡讀。不用 AI。
//   node fantasy_report/yahoo_plan.js          算一次並寫檔
//   node fantasy_report/yahoo_plan.js --dry    只印出，不寫檔
// 用 docs/yahoo/index.html 同一套預估（真實賽程每天排最佳先發、傷兵從預計回歸日起算、人不夠用自由球員補）。
//   交易：跟其他隊所有一換一、二換一、二換二；看季後賽那四週平均每週多贏幾類（對全聯盟平均），前幾名再模擬進季後賽機率
//     對方願不願意（過不了的不列）：身價＝今年 9 類值 65%、去年 35%；對方自己的人看好的一面（再跟近 15 天取高的），我拿出去的跟近 15 天平均
//       最好的那個最多差 1.5（二換一 4）、第二個最多差 4、二換二合計最多差 4；對方每週不能少贏超過 0.05 類，進季後賽機率不能掉超過 5%
//       名氣也要接近（9 類值算起來差不多，但沒人要的球員換不到名將）：最好的那個 Yahoo 持有率最多低 15%、平均選秀順位最多晚 55 名；第二個持有率最多低 30%；二換一多給的那個至少 30%
//   長期撿人：換掉價值最低的三個健康球員之一，季後賽那四週每週要多贏 0.05 類以上
//   輪流撿人：本週還沒定（勝率 5%～95%）就算本週，不然算下週；拿價值最低的健康球員那一格，照每週撿人上限一步一步挑讓勝率加最多的人
// 對方拒絕的交易可以手動寫進 plan.json 的 refused（[{ give: [球員 id], get: [球員 id], at }]），60 天內不再建議
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), http = require("http");
const DRY = process.argv.includes("--dry"), DOCS = path.resolve(__dirname, "../docs"), FILE = path.join(DOCS, "yahoo/plan.json");
const TYPE = { ".html": "text/html; charset=utf-8", ".json": "application/json" };
const PAGES = "https://asl878889-create.github.io/fantasy-/"; // 網站讀的每日資料檔，改讀手邊剛更新的

// ---------- 在網頁裡跑的計算 ----------
function compute({ refused, before }) {
  const D = CUR, A = D.A, me = D.me.id, ros = D.myRoster, r2 = (v) => Math.round(v * 100) / 100, r3 = (v) => Math.round(v * 1000) / 1000;
  const others = D.teams.filter((t) => t.id !== me), info = (x) => ({ id: x.id, name: noDot(x.name) });
  const sum = (a) => a.reduce((s, v) => s + v, 0), desc = (a) => [...a].sort((x, y) => y - x);
  // 一隊季後賽一週的各類別預估；兩隊對打每一類贏的機率（跟 catMatch 同一個算法，不算幾勝幾敗的分布，快很多）
  const week = (l) => catRest(c9PoWeek(D, 0, l)), W = {}; for (const t of D.teams) W[t.id] = week(D.rosters[t.id]);
  const probs = (a, b) => CATM.cats.map((c) => { const x = a[c.id], y = b[c.id]; let d, sd;
    if (c.def.pct) { d = (x.a ? x.m / x.a : 0) - (y.a ? y.m / y.a : 0); sd = Math.sqrt((x.a ? x.v / x.a ** 2 : 0) + (y.a ? y.v / y.a ** 2 : 0)); } else { d = x.m - y.m; sd = Math.sqrt(x.v + y.v); }
    return normCdf(((c.hi ? 1 : -1) * d) / Math.max(sd * SPREAD_K, 1e-6)); });
  const versus = (tid, w) => { const o = D.teams.filter((t) => t.id !== tid && (t.id !== me || tid === me)), s = CATM.cats.map(() => 0); for (const t of o) probs(w, W[t.id]).forEach((p, i) => { s[i] += p / o.length; }); return s; };
  const base = {}; for (const t of D.teams) base[t.id] = versus(t.id, W[t.id]);
  const gain = (tid, l) => { const v = versus(tid, week(l)); return { d: sum(v) - sum(base[tid]), cat: v.map((p, i) => p - base[tid][i]) }; };
  const cats = (d) => CATM.cats.map((c, i) => [c.zh, Math.round(d[i] * 100)]).filter((x) => Math.abs(x[1]) >= 4).sort((a, b) => b[1] - a[1]);

  // ---------- 交易 ----------
  const face = (x) => (x.lastYear && x.gpLY >= 20 ? 0.65 * x.avg + 0.35 * x.lastYear : x.avg || 0), hot = (x) => (x.last15 ? 0.65 * x.avg + 0.35 * x.last15 : x.avg || 0);
  const ask = (x) => Math.max(face(x), hot(x)), offer = (x) => (face(x) + hot(x)) / 2;
  const own = (x) => x.own || 0, adp = (x) => (((CUR_E[x.id] || {}).ownership || {}).averageDraftPosition) || 140;
  const wanted = (g, h) => { const a = [...g].sort((x, y) => own(y) - own(x)), b = [...h].sort((x, y) => own(y) - own(x)); // 對方看名氣肯不肯談
    return own(a[0]) >= own(b[0]) - 15 && Math.min(...g.map(adp)) <= Math.min(...h.map(adp)) + 55 && (a.length < 2 || own(a[1]) >= (b[1] ? own(b[1]) - 30 : 30)); };
  const packs = (a, two) => { const o = a.map((x) => [x]); if (two) a.forEach((x, i) => a.slice(i + 1).forEach((y) => o.push([x, y]))); return o; };
  const star = [...ros].sort((a, b) => b.val - a.val)[0], mine = packs(ros.filter((x) => x !== star && !x.out && x.gp >= 5), true);
  const days = (x) => (simReturn(x, D) || { days: 0 }).days, key = (g, h) => g.map((x) => x.id).sort().join() + ">" + h.map((x) => x.id).sort().join(), no = new Set(refused.map((o) => [...o.give].sort().join() + ">" + [...o.get].sort().join())), had = new Set(before); // had：昨天就在名單上的加一點分，免得每天為了一點點差距換來換去
  const found = []; let tried = 0;
  for (const t of others) { const R = D.rosters[t.id], theirs = packs(R.filter((x) => x.gp >= 5 && ask(x) >= 22 && days(x) <= 30), true);
    for (const g of mine) for (const h of theirs) {
      if (h.length > g.length) continue;
      const a = desc(g.map(offer)), b = desc(h.map(ask)), one = g.length > h.length;
      if (b[0] - a[0] > (one ? 4 : 1.5) || (b.length > 1 && (b[1] - a[1] > 4 || sum(b) - sum(a) > 4))) continue;
      if (sum(h.map((x) => x.val)) + (one ? 25 : 0) < sum(g.map((x) => x.val)) - 6 || no.has(key(g, h)) || !wanted(g, h)) continue; // 自己明顯虧的不用算
      tried++;
      const m = gain(me, ros.filter((x) => !g.includes(x)).concat(h)); if (m.d < 0.1) continue;
      const th = gain(t.id, R.filter((x) => !h.includes(x)).concat(g)); if (th.d < -0.05) continue;
      found.push({ t, g, h, m, th, s: m.d + Math.min(0, th.d) + Math.min(0.03, Math.max(0, a[0] - b[0]) * 0.01) + (had.has(key(g, h)) ? 0.03 : 0) });
    } }
  found.sort((a, b) => b.s - a.s);
  const top = [], seen = {}; for (const o of found) { const k = o.h[0].id; if (seen[k] || o.h.some((x) => seen[x.id])) continue; o.h.forEach((x) => { seen[x.id] = 1; }); top.push(o); if (top.length >= 8) break; }
  // 換過去再把剩下的例行賽模擬一次；也算對上預估會進季後賽的隊，打一週的勝率
  const oddsOf = () => { const x = playoffOdds(D, A.league).rows; return (id) => x.find((r) => r.t.id === id).po; }, o0 = oddsOf(), rivals = playoffOdds(D, A.league).rows.filter((r) => r.t.id !== me).slice(0, 5).map((r) => r.t.id);
  const winPo = (l) => { const L = {}; for (const i of rivals) L[i] = c9PoWeek(D, i); L[me] = c9PoWeek(D, 0, l); return sum(rivals.map((i) => c9WeekMatch(D, me, i, L).win)) / rivals.length; }, w0 = winPo(ros);
  const swap = (tid, g, h, fn) => { const a = D.rosters[me], b = D.rosters[tid]; D.rosters[me] = a.filter((x) => !g.includes(x)).concat(h); D.rosters[tid] = b.filter((x) => !h.includes(x)).concat(g); try { return fn(); } finally { D.rosters[me] = a; D.rosters[tid] = b; } };
  const trades = top.map((o) => { const po = swap(o.t.id, o.g, o.h, () => oddsOf()), after = ros.filter((x) => !o.g.includes(x)).concat(o.h);
    return { from: o.t.id, team: o.t.name, give: [...o.g].sort((a, b) => b.val - a.val).map(info), get: [...o.h].sort((a, b) => b.val - a.val).map((x) => Object.assign(info(x), x.out ? { back: days(x) } : {})), me: r2(o.m.d), them: r2(o.th.d), po: r3(po(me)), poThem: r3(po(o.t.id) - o0(o.t.id)), win: r3(winPo(after)), cats: cats(o.m.cat), face: [desc(o.g.map(offer)).map(r2), desc(o.h.map(ask)).map(r2)] }; })
    .filter((x) => x.poThem >= -0.05 && (x.po > o0(me) || x.win > w0 + 0.01)).sort((a, b) => b.po - o0(me) + (b.win - w0) - (a.po - o0(me) + (a.win - w0))).slice(0, 3);

  // ---------- 長期撿人 ----------
  const low = ros.filter((x) => !x.out && x.lineupSlot !== IR).sort((a, b) => a.val - b.val).slice(0, 3), picks = [];
  const fas = D.fas.filter((x) => !x.out && c9Line(x.id));
  for (const f of [...fas].sort((a, b) => b.val - a.val).slice(0, 40)) { let best = null; for (const d of low) { if (!posOk(f, d, ros)) continue; const m = gain(me, ros.filter((x) => x !== d).concat([f])); if (!best || m.d > best.me) best = { get: info(f), give: info(d), wv: f.status === "WAIVERS" || !!wvTag(f), me: m.d, cats: cats(m.cat) }; }
    if (best && best.me >= 0.05) picks.push(Object.assign(best, { me: r2(best.me) })); }
  picks.sort((a, b) => b.me - a.me);

  // ---------- 輪流撿人 ----------
  const md = (p) => { const t = addDays(D.base, p); return `${t.getUTCMonth() + 1}/${t.getUTCDate()}`; };
  const wd = (p) => "一二三四五六日"[weekdayIdx(addDays(D.base, p))], wk = D.week, lim = weeklyLimit(D);
  const now = A.cat.win > 0.05 && A.cat.win < 0.95 && D.remaining.length > 1, opp = now ? D.opp : D.nextOpp, ps = now ? D.remaining.filter((p) => p > D.period) : D.nextWeek, stream = (() => {
    if (!opp || !ps.length) return null;
    const left = Math.max(0, Math.min(7, (lim || 7) - (now ? A.adds || 0 : 0))), hold = low[0]; if (!left || !hold) return null;
    const rest = ros.filter((x) => x !== hold), fixed = now ? [playingOn(D, ros, D.period)] : [], opl = (now ? [D.period] : []).concat(ps).map((p) => playingOn(D, D.rosters[opp.id], p));
    const memo = new Map(), day = (p, x) => { const k = p + "_" + x.id; if (!memo.has(k)) memo.set(k, playingOn(D, rest.concat([x]), p)); return memo.get(k); };
    const save = D.week; if (!now) D.week = -1;
    try {
      const rate = (who) => catMatch(D, me, opp.id, fixed.concat(ps.map((p, i) => day(p, who[i]))), opl), who0 = ps.map(() => hold), b0 = rate(who0);
      let who = who0, cur = b0; const at = new Map();
      for (let n = 0; n < left; n++) { let best = null;
        for (let i = 0; i < ps.length; i++) { if (at.has(i)) continue; let end = i + 1; while (end < ps.length && !at.has(end)) end++;
          for (const f of fas) { if (who.includes(f) || !f.games.has(ps[i])) continue; const w = who.map((x, j) => (j >= i && j < end ? f : x)), r = rate(w); if (!best || r.win > best.r.win) best = { i, f, w, r }; } }
        if (!best || best.r.win - cur.win < 0.004) break; at.set(best.i, best.f); who = best.w; cur = best.r; }
      if (!at.size) return null; // 撿了也沒差
      const steps = [...at.keys()].sort((a, b) => a - b).map((i) => { let n = 0; for (let j = i; j < ps.length && who[j] === at.get(i); j++) if (at.get(i).games.has(ps[j])) n++; return Object.assign({ at: i, games: n, wv: !!wvTag(at.get(i)) }, info(at.get(i))); });
      return { wk: now ? wk : wk + 1, opp: opp.id, lim, win: r3(b0.win), to: r3(cur.win), give: info(hold), days: ps.map((p) => ({ p, d: md(p), w: wd(p) })), steps, cats: cats(cur.rows.map((r, i) => r.pw + r.pt / 2 - b0.rows[i].pw - b0.rows[i].pt / 2)) };
    } finally { D.week = save; }
  })();
  return { base: { po: r3(o0(me)), win: r3(w0) }, trades, picks: picks.slice(0, 3), stream, data: Y.raw.fetched_at, debug: { tried, found: found.length, low: low.map((x) => x.name) } };
}

(async () => {
  let prev = {}; try { prev = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch (e) { /* 第一次還沒有檔案 */ }
  const refused = (prev.refused || []).filter((o) => Date.now() - new Date(o.at) < 60 * 86400000);
  const srv = http.createServer((q, r) => { const f = path.join(DOCS, decodeURIComponent(q.url.split("?")[0])); fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { "content-type": TYPE[path.extname(f)] || "application/octet-stream" }); r.end(e ? "" : b); }); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const px = process.env.HTTPS_PROXY, b = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, proxy: px ? { server: px, bypass: "localhost,127.0.0.1" } : undefined });
  try {
    const p = await b.newPage(); p.on("pageerror", (e) => console.log("網頁錯誤：" + e.message));
    await p.route(PAGES + "**", (r) => { const f = path.join(DOCS, r.request().url().slice(PAGES.length).split("?")[0]); return fs.existsSync(f) ? r.fulfill({ path: f, headers: { "access-control-allow-origin": "*" }, contentType: "application/json" }) : r.fulfill({ status: 404, body: "" }); });
    await p.goto(`http://127.0.0.1:${srv.address().port}/yahoo/index.html`); await p.waitForSelector("#p3", { state: "attached", timeout: 90000 });
    await p.waitForLoadState("networkidle", { timeout: 60000 }).catch(() => {}); await p.waitForTimeout(3000); // 等進階數據、傷兵新聞都讀完，預估才是最後的數字
    const { debug, ...r } = await p.evaluate(compute, { refused, before: (prev.trades || []).map((o) => o.give.map((x) => x.id).sort().join() + ">" + o.get.map((x) => x.id).sort().join()) });
    console.log(JSON.stringify(debug)); if (DRY) console.log(JSON.stringify(r, null, 1));
    if (Date.now() - new Date(r.data) > 36 * 3600000) throw new Error("Yahoo 陣容資料超過 36 小時沒更新，不寫檔");
    if (!DRY) { fs.writeFileSync(FILE, JSON.stringify({ updated: new Date().toISOString(), ...r, refused }, null, 1)); console.log(`寫好了：交易 ${r.trades.length} 筆、長期撿人 ${r.picks.length} 筆、輪流撿人 ${r.stream ? r.stream.steps.length : 0} 步`); }
  } finally { await b.close(); srv.close(); }
})().catch((e) => { console.error("Yahoo 每日建議失敗：" + e.message); process.exit(1); });
