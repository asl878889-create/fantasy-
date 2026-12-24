// Yahoo 進季後賽機率「今天為什麼變」：每天留一份底，隔天把昨天和今天的差別一樣一樣換過去重算，看是誰造成的。不用 AI。
// yahoo_plan.js 每天算建議時一起跑；結果寫進 docs/yahoo/plan.json 的 why 給網站讀，留底寫進 archive/2027/yahoo-state.json（網站不讀，只留最近一天）。
//   why：[{ d 美東日期, po 進季後賽機率, from 前一次的日期, d0 前一次的機率, items: [{ k 種類, v 影響, t 隊伍 id, id 球員 id, n 名字, x 補充 }…] }…]，新的在後面，最多 60 天
//     種類：week 本週對戰（自己那組；x＝[之前, 之後] 預估贏幾類）、weekN 換到新的一週（上週打完）、weekO 本週別組的對戰、inj 傷兵（x＝[之前, 之後] 預計回來的日期，null＝沒受傷）、
//           lvl 自己球員的近況（x＝近 15 天打幾場）、lvlT 別隊整隊的近況、move 換人（x＝[走的人, 來的人] 名字）、rest 剩下太零碎的
// 做法：
//   機率用固定的一組亂數模擬 4 萬次，每組對戰只抽一次（贏幾類的分布先算好），所以兩天比起來幾乎沒有抽樣誤差
//   每一項算兩次再平均：「昨天的樣子只換這一項」和「今天的樣子只退回這一項」；加起來跟總變化差一點的部分歸到 rest，不硬塞
//   本週以前的對戰用當天留底的各類別勝率整包換（裡面包含比分、傷兵、近況），下週起的對戰才拆到球員
// 跟網站上即時算的機率可能差 1% 左右（網站模擬 4000 次，而且是打開當下的資料）

// ---------- 以下兩個函式在網頁裡跑 ----------
function whyLib() {
  const N = 40000, r3 = (v) => Math.round(v * 1000) / 1000, sig = (v) => Number(v.toPrecision(5));
  const D = CUR, reg = Y.poW - 1, spots = Y.lg.settings.scheduleSettings.playoffTeamCount, tids = D.teams.map((t) => t.id), one = /one/i.test(Y.scoring);
  const pack = (l) => l && CATM.cats.map((c) => (Array.isArray(l[c.id]) ? l[c.id].map(sig) : sig(l[c.id])));
  const unpack = (a) => a && Object.fromEntries(CATM.cats.map((c, i) => [c.id, a[i]]));
  const games = {}; for (const x of Object.values(D.rosters).flat().concat(D.fas)) games[x.proTeamId] = x.games;
  const sched = D.lg.schedule.filter((x) => x.away && x.matchupPeriodId <= reg).map((m) => ({ a: m.home.teamId, b: m.away.teamId, w: m.matchupPeriodId, k: `${m.home.teamId}_${m.away.teamId}_${m.matchupPeriodId}` }));

  // 今天的樣子。pl：[名字, 傷兵?, 預計哪個比賽日回來, 每場預估, 今年每場, 近 15 天每場, NBA 球隊, 位置, 近 15 天幾場, 名額不夠時比誰先丟的分數]
  //   v：算法或欄位改了就加 1，跟舊的留底不比（不然會把改算法說成球員的關係）
  const state = () => {
    const fas = simFA(D, "val").slice(0, 25), pl = {};
    for (const x of Object.values(D.rosters).flat().concat(fas)) pl[x.id] = [x.name, x.out ? 1 : 0, simBack(x, D), sig(x.val || 0), pack((CUR_E[x.id] || {})._cat), x.out ? null : pack((CUR_E[x.id] || {})._cat15), x.proTeamId, x.slots, (CUR_E[x.id] || {})._n15 || 0, sig(keepVal(x))];
    return { v: 2, p: D.period, date: new Date(D.today).toISOString().slice(0, 10), week: D.week, monday: D.weekPeriods[0], cats: CATM.cats.map((c) => c.id), data: Y.raw.fetched_at,
      rec: Object.fromEntries(D.teams.map((t) => { const r = t.record.overall; return [t.id, [r.wins, r.losses, r.ties]]; })),
      ros: Object.fromEntries(tids.map((id) => [id, D.rosters[id].map((x) => x.id)])), fas: fas.map((x) => x.id), pl };
  };
  const probOf = (x, y) => CATM.cats.map((c) => { const u = x[c.id], v = y[c.id]; let d, sd;
    if (c.def.pct) { d = (u.a ? u.m / u.a : 0) - (v.a ? v.m / v.a : 0); sd = Math.sqrt((u.a ? u.v / u.a ** 2 : 0) + (v.a ? v.v / v.a ** 2 : 0)); } else { d = u.m - v.m; sd = Math.sqrt(u.v + v.v); }
    return normCdf(((c.hi ? 1 : -1) * d) / Math.max(sd * SPREAD_K, 1e-6)); }); // 跟網站 playoffOdds 同一個算法

  // 一個世界：球員各看各的資料（pl 可以混昨天和今天的），算每隊每週的各類別預估；monday 是本週一的比賽日
  const cap = simCap(D), memo = new Map(), wkCache = new Map();
  const obj = (id, q) => { const k = JSON.stringify(q); let m = memo.get(id); if (!m) memo.set(id, (m = new Map())); let o = m.get(k);
    if (!o) { o = { id: Number(id), name: q[0], out: !!q[1], back: q[1] ? q[2] : 0, val: q[3], proj: q[3], slots: q[7], games: games[q[6]] || new Set(), a: unpack(q[4]), r: unpack(q[5]), n: q[8], keep: q[9], key: id + "#" + m.size }; m.set(k, o); }
    return o; };
  const line = (o) => o.line || (o.line = catProjOf(o.r, o.a, o.n));
  const rest = (days) => { const R = {}; for (const c of CATM.cats) R[c.id] = c.def.pct ? { m: 0, a: 0, v: 0 } : { m: 0, v: 0 }; // 跟網站的 catRest 一樣，球員資料改讀世界裡的
    for (const day of days) for (const o of day) { const l = line(o); if (!l) continue;
      for (const c of CATM.cats) { const x = l[c.id], t = R[c.id];
        if (c.def.pct) { const p = x[1] > 0 ? x[0] / x[1] : 0; t.m += x[0]; t.a += x[1]; t.v += c.def.ratio ? (x[0] * 0.5) ** 2 / Math.max(1, x[1]) : x[1] * p * (1 - p) * 1.3; } else { t.m += x; t.v += (c.def.cv * Math.max(x, 0.15)) ** 2; } } }
    return R; };
  const strength = (W, tid, w) => {
    const p0 = D.weekPeriods[0] + 7 * (w - D.week), ros = W.ros[tid].map((id) => obj(id, W.pl[id])), a = ros.filter((o) => o.back <= p0 + 6).sort((u, v) => v.keep - u.keep).slice(0, cap);
    if (a.length < cap) { const used = new Set(Object.values(W.ros).flat()); for (const f of W.fas.filter((id) => !used.has(id) && !W.pl[id][1]).map((id) => obj(id, W.pl[id])).sort((u, v) => v.val - u.val)) { if (a.length >= cap) break; a.push(f); } }
    const k = w + "|" + a.map((o) => o.key).sort().join(); let r = wkCache.get(k);
    if (!r) wkCache.set(k, (r = rest([0, 1, 2, 3, 4, 5, 6].map((i) => bestLineup(a.filter((o) => p0 + i >= o.back && o.games.has(p0 + i)), D.seats)))));
    return r; };
  // 贏幾類的累積分布，抽一個數字就知道贏幾類（同一個亂數，勝率高的世界贏的類別不會比較少，兩邊才比得準）
  const cdf = (ps) => { let q = [1]; for (const p of ps) { const n = new Array(q.length + 1).fill(0); q.forEach((v, i) => { n[i] += v * (1 - p); n[i + 1] += v * p; }); q = n; } let s = 0; return q.map((v) => (s += v)); };
  const M = sched.filter((m) => m.w >= D.week), idx = Object.fromEntries(tids.map((t, i) => [t, i]));
  let sd = 0; const rnd = () => { sd = (sd + 0x6d2b79f5) >>> 0; let t = sd; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let U = null; const all = new Map(); // 上一次留底如果是上週，那週的對戰也要抽（用留底的勝率），所以亂數照對戰編號固定
  const uni = (k) => { if (!all.has(k)) { let h = 20270406; for (const ch of k) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; sd = h; all.set(k, Float32Array.from({ length: N }, rnd)); } return all.get(k); };
  const tieU = () => U || (U = tids.map((t) => uni("tie" + t)));
  // 進季後賽機率。W.P：已經有勝率的對戰（本週和以前），其他照陣容算
  const po = (W, who) => {
    const ms = sched.filter((m) => m.w >= W.week), n = tids.length, win = new Float32Array(N * n), T = tieU(), C = CATM.cats.length;
    tids.forEach((t, i) => { const r = W.rec[t]; for (let s = 0; s < N; s++) win[s * n + i] = r[0] + r[2] / 2 + T[i][s] * 0.01; }); // 同勝場用固定的亂數分先後
    for (const m of ms) { const ps = W.P[m.k] || probOf(strength(W, m.a, m.w), strength(W, m.b, m.w)), q = cdf(ps), u = uni(m.k), a = idx[m.a], b = idx[m.b];
      for (let s = 0; s < N; s++) { let x = 0; while (x < C && u[s] > q[x]) x++; const o = s * n; if (one) { win[o + a] += x * 2 > C ? 1 : x * 2 === C ? 0.5 : 0; win[o + b] += x * 2 < C ? 1 : x * 2 === C ? 0.5 : 0; } else { win[o + a] += x; win[o + b] += C - x; } } }
    const i = idx[who]; let c = 0; for (let s = 0; s < N; s++) { const v = win[s * n + i]; let up = 0; for (let j = 0; j < n; j++) if (win[s * n + j] > v) up++; if (up < spots) c++; }
    return c / N; };
  // 本週（D.catWeek 有比分）和下週的各類別勝率：下週的也留，因為換週後它就變成「本週」
  const probs = (W) => { const P = {}; for (const m of M) { if (m.w === D.week && D.catWeek[`${m.a}_${m.b}`]) P[m.k] = D.catWeek[`${m.a}_${m.b}`].rows.map((r) => r3(r.pw + r.pt / 2)); else if (m.w === D.week + 1) P[m.k] = probOf(strength(W, m.a, m.w), strength(W, m.b, m.w)).map(r3); } return P; };
  return { state, probs, po, D, r3, sched };
}

function whyRun({ lib, prev, now }) {
  const L = (0, eval)("(" + lib + ")")(), { D, r3 } = L, me = D.me.id, S1 = now || L.state(); if (!now) S1.P = L.probs(S1);
  const cur = D.week, keep = (P) => Object.fromEntries(Object.entries(P).filter(([k]) => Number(k.split("_")[2]) <= cur)), W1 = Object.assign({}, S1, { P: keep(S1.P) }), p1 = L.po(W1, me);
  const out = { d: S1.date, po: r3(p1) }; if (!prev || prev.v !== S1.v || prev.cats.join() !== S1.cats.join() || S1.p <= prev.p || cur - prev.week > 1) return { state: S1, row: out };
  const W0 = Object.assign({}, prev, { P: keep(prev.P), pl: Object.assign({}, S1.pl, prev.pl) }); W1.pl = Object.assign({}, prev.pl, S1.pl); // 只有一天有資料的人（自由球員進出名單）兩邊當成一樣
  const p0 = L.po(W0, me), J = JSON.stringify, F = [], teamOf = {}; for (const S of [prev, S1]) for (const [t, l] of Object.entries(S.ros)) for (const id of l) teamOf[id] = Number(t);
  // 每一項：ap(要改的世界, 來源世界) 把這一項換成來源的樣子
  const plMix = (ids, fields) => (W, from) => Object.assign({}, W, { pl: Object.assign({}, W.pl, Object.fromEntries(ids.map((id) => { const q = W.pl[id].slice(); for (const i of fields) q[i] = from.pl[id][i]; return [id, q]; }))) });
  // 本週以前的對戰：昨天的世界可能從上週開始，戰績和那幾週的勝率要一起換
  const mineK = new Set(L.sched.filter((m) => m.w <= cur && (m.a === me || m.b === me)).map((m) => m.k));
  const sameWeek = prev.week === cur;
  if (sameWeek) { const mix = (mine) => (W, from) => Object.assign({}, W, { P: Object.fromEntries(Object.keys(W.P).map((k) => [k, mineK.has(k) === mine ? from.P[k] : W.P[k]])) }); const k = [...mineK].find((q) => q.endsWith("_" + cur)), sum = (W) => { const n = W.P[k].reduce((a, b) => a + b, 0); return Math.round((k.startsWith(me + "_") ? n : W.P[k].length - n) * 10) / 10; }; F.push({ i: { k: "week", t: me, x: k ? [sum(W0), sum(W1)] : null }, ap: mix(true) }, { i: { k: "weekO" }, ap: mix(false) }); }
  else F.push({ i: { k: "weekN" }, ap: (W, from) => Object.assign({}, W, { week: from.week, rec: from.rec, P: from.P }) });
  const ids = Object.keys(teamOf), INJ = [1, 2], LVL = [3, 4, 5, 8, 9];
  const drift = (id) => { const a = W0.pl[id], b = W1.pl[id]; return a[1] !== b[1] || (a[1] && Math.abs(a[2] - b[2]) > 2); }; // 沒有回歸日的人每天往後延一天，不算新消息
  const small = [], name = (id) => W1.pl[id][0], day = (q) => { if (!q[1]) return null; const t = addDays(D.today, q[2] - D.period); return q[2] - D.period > 300 ? "季末" : `${t.getUTCMonth() + 1}/${t.getUTCDate()}`; };
  const gp15 = (id) => { const s = ((CUR_E[id] || {}).stats || []).find((x) => x.id === "02" + SEASON); return s && s.stats ? Number(s.stats["42"]) || 0 : null; };
  for (const id of ids) if (J([1, 2].map((i) => W0.pl[id][i])) !== J([1, 2].map((i) => W1.pl[id][i]))) { if (drift(id)) F.push({ i: { k: "inj", t: teamOf[id], id: Number(id), n: name(id), x: [day(W0.pl[id]), day(W1.pl[id])] }, ap: plMix([id], INJ) }); else small.push(id); }
  if (small.length) F.push({ i: { k: "rest" }, ap: plMix(small, INJ) });
  const lv = ids.filter((id) => J(LVL.map((i) => W0.pl[id][i])) !== J(LVL.map((i) => W1.pl[id][i])));
  for (const t of Object.keys(S1.ros).map(Number)) { const l = lv.filter((id) => teamOf[id] === t); if (t === me) for (const id of l) F.push({ i: { k: "lvl", t, id: Number(id), n: name(id), x: gp15(id) }, ap: plMix([id], LVL) }); else if (l.length) F.push({ i: { k: "lvlT", t }, ap: plMix(l, LVL) }); }
  const fa = [...new Set(prev.fas.concat(S1.fas))].filter((id) => !teamOf[id]); F.push({ i: { k: "rest" }, ap: (W, from) => Object.assign({}, plMix(fa.map(String), [1, 2].concat(LVL))(W, from), { fas: from.fas }) });
  // 換人：同一天互換球員的隊伍綁成一項（交易），不然中間會有人同時在兩隊
  const moved = Object.keys(S1.ros).map(Number).filter((t) => J([...prev.ros[t]].sort()) !== J([...S1.ros[t]].sort())), grp = [];
  for (const t of moved) { const link = grp.filter((g) => g.some((u) => prev.ros[u].some((id) => S1.ros[t].includes(id)) || prev.ros[t].some((id) => S1.ros[u].includes(id)))); link.forEach((g) => grp.splice(grp.indexOf(g), 1)); grp.push([t].concat(...link)); }
  for (const g of grp) { const t = g.includes(me) ? me : g[0], nm = (l) => l.map((id) => W1.pl[id][0]); F.push({ i: { k: "move", t, x: [nm(prev.ros[t].filter((id) => !S1.ros[t].includes(id))), nm(S1.ros[t].filter((id) => !prev.ros[t].includes(id)))] }, ap: (W, from) => Object.assign({}, W, { ros: Object.assign({}, W.ros, Object.fromEntries(g.map((u) => [u, from.ros[u]]))) }) }); }
  for (const f of F) f.v = (L.po(f.ap(W0, W1), me) - p0 + p1 - L.po(f.ap(W1, W0), me)) / 2;
    const items = F.filter((f) => f.i.k !== "rest" && Math.abs(f.v) >= 0.0005).sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 12).map((f) => Object.assign({ v: r3(f.v) }, f.i));
  return { state: S1, row: Object.assign(out, { from: prev.date, d0: r3(p0), items: items.concat({ k: "rest", v: r3(p1 - p0 - items.reduce((s, f) => s + f.v, 0)) }) }) };
}
module.exports = { whyRun, whyArg: (prev, now) => ({ lib: whyLib.toString(), prev, now }) };
