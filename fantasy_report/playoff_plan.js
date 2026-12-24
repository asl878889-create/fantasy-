// 季後賽佈局：每天用網站同一套模擬重算「下一步做什麼」，寫進 docs/playoff-plan.json，給 iPhone 的 Scriptable 小工具讀。不用 AI。
//   node fantasy_report/playoff_plan.js          算一次並寫檔
//   node fantasy_report/playoff_plan.js --dry    只印出，不寫檔
// 算什麼（分數都是每週 fpts，兩種估法平均，跟網站的交易模擬、補強建議同一套算法）：
//   交易：跟其他九隊所有一換一、二換一；季後賽要多 6 以上、例行賽不能少超過 3（還要守住第一）
//     季後賽分數（fair）照已公布的賽程算，補到空格的分數算數；只扣掉靠撿人也補得到的部分（換之前、換之後都留一格、每週撿 3 次來比）。12/22 使用者問「為什麼要扣」後改的，以前把賽程差異整筆扣掉，Booker 被低估成 +6
//     二換一：拿到的人每場實力要比給的最好那個強 3 以上，不然就是兩個差不多的換一個
//     對方願不願意（過不了的不列）：對方眼中的身價 face＝今年平均和選秀順位（場數越多越看今年平均），打 8 場以上的不會比今年平均低超過 3，
//       再摻近 15 天：對方自己的人取高的（ask），我拿出去的取平均（offer）；
//       一換一：我給的身價不能比拿的低超過 1；二換一：給的最好的那個不能低超過 3。對方戰力（例行賽、季後賽平均）不能少超過 3
//       標準來自本季到 12/22 的實際交易：成交 14 筆裡 8 筆，收提案那邊拿到的最好球員不比送出去的低 2.5 以上，幾乎都是二換一這類；
//       52 筆沒成的裡面，多數是想用身價低一截的人換主力；單純一換一約 11 筆只成 1 筆，所以一換一門檻更嚴
//     60 天內有人對同一位球員出過更好的價碼（最好的球員身價更高）還是沒成，也不列；過了交易截止日不列交易
//   撿人：前 40 名自由球員；丟誰照網站的標準（陣容評估說可以換掉的人，或淨貢獻最低的人）；季後賽多 5 以上
//   IR：一個月內會回來的受傷自由球員；季後賽多 5 以上。更久的回歸日只是外面估的，放到「賭」
//   賭（只列一筆，當成一半機會回來、期望值要是正的）：放 IR 等長期傷兵；或一換一，但對象正在受傷（身價打 85 折）；例行賽可以少到 20，另外算他沒回來會少幾分
//   冠軍機率：網站的例行賽模擬（4000 次）排出種子，接著打三輪季後賽，每次例行賽打 5 遍，共 20000 次；對戰表固定、不重排種子
//     每隊每輪實力用網站同一套逐日模擬；每週起伏 12%（跟網站的季後賽機率一樣），決賽兩週平均起來小一點
//     另外每隊有一個整個季後賽都一樣的偏差 6%：三個月後的陣容、傷兵、狀態跟現在不同（本季前 9 週，隔三到五週的差比隔一兩週多出約 6～7%，樣本少，是抓個大概）
//     交易前後用同一組亂數，差別只來自換人；對方換到的人也算進去
//   季末可能少打：年紀、去年和今年缺賽多寡估的，只看季後賽淨貢獻 8 以上的人；不看球隊戰績（三月才看得出來）
// 我已經提出的交易（ESPN 不登入看不到等待中的提案，要手動加）：寫進 docs/playoff-plan.json 的 offered（[{ give, get, from, at }]，球員 id 和對方隊伍 id），14 天內小工具會顯示「等對方回覆」；存檔裡看到那一隊之後有按拒絕，就移到 refused，60 天內不再建議。沒讀到的話手動移。對方說是非賣品就加 never: true，那位球員整季都不再建議
// 街頭主題用的網點人像和名字圖存在 docs/widget/，沒有才畫；畫不出來小工具會改用一般照片，不影響資料
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const DRY = process.argv.includes("--dry");
const OTHERS = [11]; // 也用對方立場算一份佈局的隊（11 = aespa，奪冠最大對手），寫進 playoff-plan.json 的 other，網站只給管理員看
// 時機還沒到、想之後再談的交易：playoff-plan.json 的 watch（[{ id 主角, from, give, get, wait, cases }]）。wait：{ type: "back", games, gp0 } 等他復出打幾場，或 { type: "form", at } 等近 15 天平均到幾分；cases：{ n 名稱, out 整季不回的人, fix { id: 每場幾分 } }。hold { id, text }：那個人還在傷時顯示的提醒
const DOCS = path.resolve(__dirname, "../docs"), FILE = path.join(DOCS, "playoff-plan.json"), ART = path.join(DOCS, "widget");
const readJ = (f) => { try { return JSON.parse(fs.readFileSync(path.join(DOCS, f), "utf8")); } catch (e) { return null; } };
const DATA = { __ADV: "adv.json", __EPM: "epm.json", __INJN: "injnews.json", __NBAINJ: "nbainj.json", __PBP: "pbp.json", __WOWY: "wowy.json", __PLOG: "pbplog.json", __ASSIST: "assist.json", __BRK: "breakout.json", __B2B: "b2b.json", __RKS: "rookies.json", __HIST: "history.json" };

// ---------- 在網頁裡跑的計算 ----------
async function compute({ prev, picks0, failed }) {
  const D = CUR, me = D.me.id, W = simWindows(D), poStart = W.po[0], R = Math.round;
  const all = Object.values(D.rosters).flat(), mid = (d, k) => simMid(SIM_MODELS.map(([m]) => d[m][k]));
  // 名字只寫姓；同姓的人寫名字（Amen、Ausar），名字也撞的寫 J. Williams
  const parts = (x) => { const w = x.name.replace(/\s+(Jr\.?|Sr\.?|II|III|IV)$/i, "").split(" "); return [w[0], w.slice(1).join(" ") || w[0]]; };
  const cnt = [new Map(), new Map()]; for (const x of all.concat(D.fas.filter((f) => f.val >= 20))) parts(x).forEach((n, i) => cnt[i].set(n, (cnt[i].get(n) || 0) + 1));
  const mine = new Set(all.concat(D.fas).map((x) => x.id));
  const last = (x) => { const [a, b] = parts(x), other = mine.has(x.id) ? 1 : 0; return (cnt[1].get(b) || 0) <= other ? b : (cnt[0].get(a) || 0) <= other ? a : `${a[0]}. ${b}`; };
const pickOf = new Map(picks0), floor = new Map(); // floor：每位球員被拒絕過的最高價碼
  const face = (x) => { const pv = Math.max(16, 46 - 6.2 * Math.log(pickOf.get(x.id) || 150)), w = (x.gp || 0) / ((x.gp || 0) + 12); return Math.max(w * (x.avg || 0) + (1 - w) * pv, x.gp >= 8 ? x.avg - 3 : 0) * (x.out ? 0.85 : 1); }; // 別人眼中的身價
  const hot = (x) => (x.last15 != null && x.gp >= 8 ? x.avg * 0.65 + x.last15 * 0.35 : x.avg || 0); // 今年平均摻一點近 15 天
  const ask = (x) => Math.max(face(x), Math.max(x.avg || 0, hot(x)) * (x.out ? 0.85 : 1)), offer = (x) => (face(x) + hot(x)) / 2; // 自己的人看好的一面，別人拿來換的打折看
  const lvl = (x) => (simLong(x, "val", D) + simLong(x, "talent", D)) / 2; // 每場實力（網站兩種估法平均）
  // 季後賽多幾分：照已公布的賽程算，補到空格的分數是真的拿得到（使用者的格子大多排不滿）；只扣掉不用交易、靠撿人也補得到的部分
  //   做法：換之前、換之後都留一格輪流撿自由球員（每 7 天最多 STREAM 次，每天最多 1 次），看差多少，再跟不撿人的差距比，取低的
  const STREAM = 3, CAP = simCap(D), FIN = D.lg.status.finalScoringPeriod || 174, memo = new Map(), WK = W.po.length / 7;
  const FAS = Object.fromEntries(SIM_MODELS.map(([m]) => [m, simFA(D, m).slice(0, 40).map((x) => ({ id: x.id, slots: x.slots, games: x.games, v: simLong(x, m, D) }))]));
  const late = (v, p) => v * (p >= FIN - 6 ? lastWeekK(v) : 1), sum = (l) => l.reduce((t, x) => t + x.proj, 0);
  // 每天有比賽的人和最佳先發總分；傷兵回來超過名額時丟誰，跟網站的 simTeam 同一套（價值接近最低的 3 個都試丟）
  const daily = (l, m, cap) => {
    const ir = simIrSet(D, l, m, poStart), now = (x, p) => (x.swap - p <= 30 ? x.after : x.v);
    const go = (ps, i, deep) => {
      const out = [];
      for (; i < W.po.length; i++) {
        const p = W.po[i];
        for (;;) {
          const act = ps.filter((x) => !x.ir || p >= x.back); if (act.length <= cap) break;
          const srt = act.sort((x, y) => now(x, p) - now(y, p)); let cut = srt[0], best = -1;
          if (deep) for (const c of srt.filter((x) => now(x, p) <= now(srt[0], p) + SIM_DROP_GAP).slice(0, 3)) { const t = go(ps.filter((x) => x !== c), i, false).reduce((n, d) => n + d.t, 0); if (t > best) { best = t; cut = c; } }
          ps = ps.filter((x) => x !== cut);
        }
        const on = ps.filter((x) => x.games.has(p) && p >= x.back).map((x) => ({ id: x.id, slots: x.slots, proj: late(p >= x.swap ? x.after : x.v, p) }));
        out.push({ p, on, t: sum(bestLineup(on, D.seats)) });
      }
      return out;
    };
    return go(l.map((x) => { const v = simVal(x, m), mt = m === "l7" ? null : mateOf(x, D); return { id: x.id, slots: x.slots, games: x.games, v, back: simBack(x, D), ir: ir.has(x.id), swap: mt ? mt.back : Infinity, after: mt ? mateAfter(mt, m, v) : v }; }), 0, true);
  };
  const stream = (l, m) => { // 留一格輪流撿人，季後賽每週幾分
    const ds = daily(l, m, CAP - 1), F = FAS[m], none = () => F.map(() => -1e9);
    let S = [F.map(() => 0)]; for (let k = 1; k <= STREAM; k++) S.push(none()); // S[k][j]：這 7 天已經換 k 次、手上是第 j 個自由球員時最多多幾分
    ds.forEach((d, i) => {
      const add = F.map((f) => (f.games.has(d.p) ? sum(bestLineup(d.on.concat([{ id: f.id, slots: f.slots, proj: late(f.v, d.p) }]), D.seats)) - d.t : 0));
      if (i % 7 === 0) { const all7 = F.map((_, j) => Math.max(...S.map((q) => q[j]))); S = S.map((_, k) => (k ? none() : all7)); }
      const top = S.map((q) => Math.max(...q)); S = S.map((q, k) => q.map((v, j) => Math.max(v, k ? top[k - 1] : -1e9) + add[j]));
    });
    return (ds.reduce((n, d) => n + d.t, 0) + Math.max(...S.flat())) / WK;
  };
  const poWk = (l) => simMid(SIM_MODELS.map(([m]) => simTeam(D, l, m, W.po, simFA(D, m)).perWeek));
  const poStream = (l) => { const k = l.map((x) => x.id).sort().join(); if (!memo.has(k)) memo.set(k, simMid(SIM_MODELS.map(([m]) => stream(l, m)))); return memo.get(k); };
  const fair = (before, rest, into) => {
    const a = simTrim(D, before).r, b = simTrim(D, rest.concat(into)).r, real = poWk(b) - poWk(a);
    return real < 3 ? real : Math.min(real, poStream(b) - poStream(a)); // 不撿人就沒賺多少，不用再算
  };
  const P = new Map(all.concat(D.fas).map((x) => [x.id, x])); // 球員 id → 球員
  const ros = D.myRoster, rv = simRosterValue(D, ros), poVal = (x) => -mid(rv[x.id], "po");
  const prevIds = new Set((prev.steps || []).map((s) => s.id)), keep = (id) => (prevIds.has(id) ? 1.15 : 1); // 昨天就在名單上的加一點分，免得每天為了一兩分換來換去
  const backP = (x) => { const r = simReturn(x, D); return r ? D.period + r.days : D.period; };
  const dateOf = (x) => { const r = simReturn(x, D); if (!r || r.days > 300) return null; const t = addDays(D.today, r.days); return `${t.getUTCMonth() + 1}/${t.getUTCDate()}`; };

  for (const o of failed) { const g = o.give.map((i) => P.get(i)), top = g.some((y) => !y) ? null : Math.max(...g.map(offer)); if (top != null) for (const i of o.get) if (D.rosters[o.from].some((y) => y.id === i)) floor.set(i, Math.max(floor.get(i) || 0, top)); }
  const refused = new Set((prev.refused || []).map((o) => [].concat(o.give).sort().join() + ">" + o.get)), never = new Set((prev.refused || []).filter((o) => o.never).map((o) => o.get)), over = Date.now() > (((D.lg.settings || {}).tradeSettings || {}).deadlineDate || Infinity);
  // 交易和賭
  const trades = [], bets = [], chips = ros.filter((g) => !g.out && poVal(g) < 40); // 核心不拿去換；自己受傷的人先不談
  const packs = chips.map((g) => [g]), extra = chips.slice().sort((a, b) => poVal(a) - poVal(b)).slice(0, 5); // 二換一：多給的那個從貢獻最低的 5 個挑
  for (const g of chips) for (const h of extra) if (g !== h && !packs.some((p) => p.length > 1 && p.includes(g) && p.includes(h))) packs.push([g, h]);
  const limOk = (list) => Object.entries(POS_LIM).every(([k, n]) => { const c = (l) => l.filter((y) => isPos(y, Number(k))).length; return c(list) <= Math.max(n, c(ros)); }); // 聯盟的位置人數上限（例如中鋒）
  const fa0 = simFA(D, "val"), base0 = simTeam(D, ros, "val", W.po, fa0).perWeek, quick = (l) => simTeam(D, l, "val", W.po, fa0).perWeek - base0;
  for (const t of D.teams) {
    if (t.id === me || over) continue;
    for (const x of D.rosters[t.id]) {
      if (never.has(x.id)) continue; // 對方說非賣品
      const hurt = !!x.out, fx = ask(x); if (hurt && backP(x) > poStart + 7) continue;
      for (const g of packs) {
        const two = g.length > 1, top = Math.max(...g.map(offer)), gap = top - fx, up = lvl(x) - Math.max(...g.map(lvl)); if (gap < (two ? -3 : -1) || (two && hurt)) continue;
        if (up < (two ? 3 : -1) || (two && g.reduce((n, y) => n + Math.max(0, poVal(y)), 0) > 45)) continue; // 二換一拿到的人每場至少要強 3；兩個都是有用的人也不換
        if (top <= (floor.get(x.id) || 0) || refused.has(g.map((y) => y.id).sort().join() + ">" + x.id)) continue;
        const aft = ros.filter((y) => !g.includes(y)).concat([x]); if (!limOk(aft)) continue;
        if (quick(aft) < (hurt ? 8 : 4)) continue; // 先只算自己的季後賽（快很多），有機會的才完整算雙方
        const r = simTrade(D, me, t.id, g.map((y) => y.id), [x.id]), reg = mid(r.me, "reg"); if (reg < (hurt ? -20 : -3)) continue;
        const po = fair(ros, ros.filter((y) => !g.includes(y)), [x]); if (po < (hurt ? 10 : 6)) continue;
        const th = (fair(D.rosters[t.id], D.rosters[t.id].filter((y) => y !== x), g) + mid(r.them, "reg")) / 2;
        const c = { kind: "trade", id: x.id, name: last(x), full: x.name, give: g.map((y) => y.id), giveName: g.map(last).join("＋"), from: t.id, team: t.name, gain: R(po), reg: R(reg), them: R(th), face: [R(top), R(fx)] };
        if (th < -3) continue;
        if (hurt) { if (po >= 10 && reg >= -20) bets.push(c); }
        else if (po >= 6 && reg >= -3) trades.push(Object.assign(c, { score: (po + Math.min(10, reg) * 0.5 + Math.max(-3, Math.min(6, th)) + Math.min(3, gap) - (two ? 2 : 0)) * keep(x.id) }));
      }
    }
  }
  for (const o of prev.offered || []) { // 已經提出的那筆一定算，過不了上面的門檻也留著（等對方回覆）
    const give = [].concat(o.give), t = D.teams.find((y) => y.id !== me && D.rosters[y.id].some((x) => x.id === o.get)), x = t && D.rosters[t.id].find((y) => y.id === o.get), g = give.map((i) => ros.find((y) => y.id === i));
    if (!x || g.some((y) => !y) || trades.some((c) => c.id === x.id && c.give.join() === give.join())) continue;
    const r = simTrade(D, me, t.id, give, [x.id]), po = fair(ros, ros.filter((y) => !g.includes(y)), [x]), th = (mid(r.them, "po") + mid(r.them, "reg")) / 2;
    trades.push({ kind: "trade", id: x.id, name: last(x), full: x.name, give, giveName: g.map(last).join("＋"), from: t.id, team: t.name, gain: R(po), reg: R(mid(r.me, "reg")), them: R(th), score: po, face: [R(Math.max(...g.map(offer))), R(ask(x))] });
  }
  // 撿人：丟誰照網站的標準（陣容評估說「可以換掉」的，加上全站認定淨貢獻最低的那個），位置上限也一樣
  const weakest = simWeakest(D, ros), low = ros.filter((x) => !x.out && (x === weakest || rosterJudge(x, ros, D).tag === "bad")), picks = [];
  for (const f of D.fas.slice().sort((a, b) => b.val - a.val).slice(0, 40)) for (const d of low) {
    if (!posOk(f, d, ros)) continue;
    const po = fair(ros, ros.filter((y) => y !== d), [f]), reg = simSwapGain(D, ros, d, f);
    if (po >= 5 && reg >= -3) picks.push({ kind: "pick", id: f.id, name: last(f), full: f.name, give: [d.id], giveName: last(d), gain: R(po), reg: R(reg), score: (po + Math.min(10, reg) * 0.5) * keep(f.id) });
  }
  // 受傷的自由球員放 IR：網站的自由球員名單不含受傷的人，另外抓
  const stash = [], hurtFA = new Map();
  try {
    const raw = await get(`${LEAGUE}?${qs({ view: "kona_player_info", scoringPeriodId: D.period })}`, { players: { filterStatus: { value: ["FREEAGENT", "WAIVERS"] }, filterInjured: { value: true }, limit: 60, sortPercOwned: { sortPriority: 1, sortAsc: false } } });
    const pool = all.concat(D.fas), games = {}, abbrev = {}; for (const x of pool) { games[x.proTeamId] = x.games; abbrev[x.proTeamId] = x.team; }
    const slots = new Set(pool.flatMap((x) => x.slots)), cand = raw.players.map((x) => toPlayer(x.player, 12, games, slots, abbrev)).filter((x) => x.injury === "OUT" && !all.some((y) => y.id === x.id));
    const card = cand.length ? await get(`${LEAGUE}?view=kona_playercard`, { players: { filterIds: { value: cand.map((x) => x.id) }, filterStatsForTopScoringPeriodIds: { value: 1, additionalValue: ["00" + SEASON] } } }) : { players: [] };
    const info = Object.fromEntries(card.players.map((p) => [p.player.id, p.player.injuryDetails]));
    for (const x of cand) {
      x.injuryInfo = info[x.id]; const v = x.gp >= 8 ? x.avg : x.lastYear != null && x.gpLY >= 20 ? x.lastYear * 0.85 : 0; // 今年打不到 8 場：用去年的八五折
      const r = simReturn(x, D); if (v < 20 || !r || !dateOf(x) || D.period + r.days > poStart + 7 || r.days < 10) continue;
      x.__fix = v; x.val = x.proj = v; hurtFA.set(x.id, x); const po = mid(simDelta(D, ros, ros.concat([x])), "po");
      if (po < 5) continue;
      if (r.days > 30) bets.push({ kind: "ir", id: x.id, name: last(x), full: x.name, give: [], gain: R(po), reg: 0, back: dateOf(x) }); // 還要一個月以上的，回歸日只是外面估的，算賭不算建議
      else stash.push({ kind: "ir", id: x.id, name: last(x), full: x.name, gain: R(po), reg: 0, back: dateOf(x), score: po * keep(x.id) });
    }
  } catch (e) { console.log("IR 候選抓不到：" + e.message); }

  // 依序挑 4 步：每挑一步就把陣容換過去，下一步在新陣容上還要有六成效果才算
  const steps = [], used = new Set(); let cur = ros;
  const sent = (c) => c.kind === "trade" && (prev.offered || []).some((o) => [].concat(o.give).sort().join() === c.give.slice().sort().join() && o.get === c.id); // 已經提出、還在等回覆的一定留著
  for (const c of trades) if (sent(c)) c.offered = true;
  for (const c of trades.concat(picks, stash).sort((a, b) => !!b.offered - !!a.offered || b.score - a.score)) {
    if (steps.length >= 4) break;
    if (used.has(c.id) || (c.give || []).some((g) => used.has(g)) || (c.kind === "trade" && steps.filter((s) => s.kind === "trade").length >= 3) || (c.kind === "ir" && steps.some((s) => s.kind === "ir"))) continue;
    if (c.kind !== "ir") { const next = cur.filter((x) => !c.give.includes(x.id)).concat([P.get(c.id)]); if (fair(cur, cur.filter((x) => !c.give.includes(x.id)), [P.get(c.id)]) < c.gain * 0.6) continue; cur = next; }
    used.add(c.id); for (const g of c.give || []) used.add(g); steps.push(c);
  }
  steps.sort((a, b) => b.score - a.score);
  // IR 滿了要等誰
  const hurt = ros.filter((x) => x.out).sort((a, b) => backP(a) - backP(b)), wait = hurt.length >= simIrCap(D) ? hurt[0] : null;
  for (const s of steps) if (s.kind === "ir" && wait) { s.wait = wait.id; s.waitName = last(wait); }
  // 賭：扣掉已經用到的人，挑賺最多的；沒回來＝送出去的人白送
  const ev = (b) => (b.gain - b.lose + Math.min(0, b.reg)) / 2; // 當成一半機會回來：回來賺 gain、沒回來少 lose，等他的這段例行賽也會少拿
  const bet = bets.filter((b) => !b.give.some((g) => used.has(g)) && !used.has(b.id)).map((b) => Object.assign(b, { back: b.back || dateOf(P.get(b.id)), lose: b.give.length ? R(poVal(P.get(b.give[0]))) : 0 })).sort((a, b) => ev(b) - ev(a)).find((b) => ev(b) > 0) || null;
  if (bet && bet.kind === "ir" && wait) { bet.wait = wait.id; bet.waitName = last(wait); }
  // 冠軍機率：{ t: { 隊伍id: [打進第 2 輪, 打進決賽, 奪冠] } }；每一步和賭的那筆寫 title＝做完之後我的奪冠機率
  let cupOf = null; // (各隊名單) => 每隊每輪過關機率，觀察中的交易也用這個算
  function titleOdds(steps, bet) {
    const S = D.lg.settings.scheduleSettings, ids = D.teams.map((t) => t.id), regW = S.matchupPeriodCount;
    if (S.playoffTeamCount !== 8 || D.rounds.length !== 3) return null; // 對戰表是照 8 隊三輪寫的，聯盟改制要重寫
    const days = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
    // 已經打完的輪次用真的結果
    const won = (i, a, b) => { const m = D.lg.schedule.find((x) => x.matchupPeriodId === regW + 1 + i && x.home && x.away && [a, b].includes(x.home.teamId) && [a, b].includes(x.away.teamId)); return m && m.winner === "HOME" ? m.home.teamId : m && m.winner === "AWAY" ? m.away.teamId : null; };
    const run = (rosters) => {
      const V = Object.fromEntries(ids.map((id) => [id, D.rounds.map(([, a, b]) => simMid(SIM_MODELS.map(([m]) => simTeam(D, rosters[id], m, days(a, b), simFA(D, m)).perWeek)))]));
      let sd = (D.period * 40503 + 7) >>> 0; const rnd = () => { sd = (sd + 0x6D2B79F5) >>> 0; let t = sd; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const gs = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
      const cup = Object.fromEntries(ids.map((id) => [id, [0, 0, 0]])); let n = 0;
      playoffOdds(Object.assign({}, D, { rosters }), null, (order) => {
        const seeds = D.week > regW ? [...D.teams].sort((a, b) => a.playoffSeed - b.playoffSeed) : order;
        for (let k = 0; k < 5; k++) {
          const sc = {}; for (const id of ids) { const d = 1 + 0.06 * gs(); sc[id] = V[id].map((v, i) => v * (d + (0.12 / (i === 2 ? Math.SQRT2 : 1)) * gs())); } // 每隊照固定順序抽，交易前後才比得起來
          let alive = [1, 8, 4, 5, 2, 7, 3, 6].map((q) => seeds[q - 1].id); n++;
          for (let i = 0; i < 3; i++) { const next = []; for (let j = 0; j < alive.length; j += 2) { const a = alive[j], b = alive[j + 1], w = won(i, a, b) || (sc[a][i] >= sc[b][i] ? a : b); cup[w][i]++; next.push(w); } alive = next; }
        }
      });
      for (const id of ids) cup[id] = cup[id].map((c) => Math.round((c / n) * 1000) / 1000);
      return cup;
    };
    cupOf = run;
    const base = run(D.rosters);
    for (const s of steps.concat(bet || [])) {
      const x = hurtFA.get(s.id) || P.get(s.id), g = (s.give || []).map((i) => P.get(i)), rs = Object.assign({}, D.rosters); if (!x) continue;
      rs[me] = s.kind === "ir" ? ros.concat([x]) : simTrim(D, ros.filter((y) => !g.includes(y)).concat([x])).r;
      if (s.from) rs[s.from] = simTrim(D, D.rosters[s.from].filter((y) => y !== x).concat(g)).r;
      s.title = run(rs)[me][2];
    }
    return { t: base };
  }
  // 季末可能少打
  const risk = ros.filter((x) => poVal(x) >= 8).map((x) => { const e = typeof epmOf === "function" ? epmOf(x) : null, age = e && e.age != null ? e.age : 27, tg = [...x.games].filter((g) => g < D.period).length || 1;
    return { id: x.id, name: last(x), s: Math.max(0, age - 29) / 4 + Math.max(0, 0.85 - (x.gpLY || 60) / 82) * 2 + Math.max(0, 0.85 - Math.min(1, x.gp / tg)) * 1.5, age, gpLY: x.gpLY, gp: x.gp }; }).filter((x) => x.s >= 0.4).sort((a, b) => b.s - a.s).slice(0, 3);
  const title = titleOdds(steps, bet);
  const own = simTrim(D, ros).r, off = Math.max(...SIM_MODELS.map(([m]) => Math.abs(daily(own, m, CAP).reduce((n, d) => n + d.t, 0) / WK - simTeam(D, own, m, W.po, simFA(D, m)).perWeek))); // daily 要跟網站的 simTeam 一致，網站改了這裡沒跟上時看得出來
  if (off > 1) console.log(`每日先發跟網站模擬差 ${off.toFixed(1)}`);
  // 時機還沒到的交易（playoff-plan.json 的 watch）：每天重算每週差多少，和順利、出事時的奪冠機率。成交了或人換隊就移掉
  const watch = [], back0 = simBack;
  for (const w of prev.watch || []) {
    const g = w.give.map((i) => P.get(i)), h = w.get.map((i) => P.get(i)), them = D.rosters[w.from] || [];
    if (over || !cupOf || g.some((y) => !ros.includes(y)) || h.some((y) => !them.includes(y))) continue;
    const mine = ros.filter((y) => !g.includes(y)).concat(h), his = them.filter((y) => !h.includes(y)).concat(g), wk = (l, k) => mid(Object.fromEntries(SIM_MODELS.map(([m]) => [m, { v: simTeam(D, l, m, W[k], simFA(D, m)).perWeek }])), "v");
    const T = (l) => simTrim(D, l).r, a = T(ros), b = T(mine), c = T(them), d = T(his);
    const o = { ...w, name: h.map(last).join("＋"), giveName: g.map(last).join("＋"), team: D.teams.find((t) => t.id === w.from).name, gain: R(poStream(b) - poStream(a)), reg: R(wk(b, "reg") - wk(a, "reg")), them: [R(wk(d, "reg") - wk(c, "reg")), R(wk(d, "po") - wk(c, "po"))] };
    o.cases = w.cases.map((q) => { // 每種狀況「不換」和「換了」都重算，才比得起來
      const out = new Set(q.out || []), fix = Object.entries(q.fix || {}).map(([i, v]) => [P.get(+i), v]).filter(([y]) => y), had = fix.map(([y]) => y.__fix);
      try {
        simBack = (x, dd) => (out.has(x.id) ? 999 : back0(x, dd)); fix.forEach(([y, v]) => { y.__fix = v; }); SIMC.clear();
        const t0 = cupOf(D.rosters)[me][2], t1 = cupOf(Object.assign({}, D.rosters, { [me]: T(mine), [w.from]: T(his) }))[me][2];
        return { ...q, t: [t0, t1] };
      } finally { simBack = back0; fix.forEach(([y], i) => { if (had[i] == null) delete y.__fix; else y.__fix = had[i]; }); SIMC.clear(); }
    });
    watch.push(o);
  }
  return { steps, bet, risk, title, watch, debug: { trades: trades.sort((a, b) => b.score - a.score).slice(0, 14), picks: picks.sort((a, b) => b.score - a.score).slice(0, 5), stash, bets: bets.sort((a, b) => b.gain - a.gain).slice(0, 5) } };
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
  const prev = readJ("playoff-plan.json") || {}, browser = await chromium.launch();
  const inj = {}; for (const [k, f] of Object.entries(DATA)) { const v = readJ(f); if (v) inj[k] = v; }
  const open = async (team) => {
    const page = await browser.newPage(); page.on("console", (m) => { if (/^(IR 候選|每日先發)/.test(m.text())) console.error(m.text()); });
    await page.addInitScript((d) => { window.__NOAUTH = true; window.__TNOTES = {}; window.__PICKN = {}; for (const [k, v] of Object.entries(d)) window[k] = v; }, inj);
    await page.goto("file://" + path.join(DOCS, "index.html") + "?team=" + team);
    await page.waitForFunction((t) => typeof CUR !== "undefined" && CUR && CUR.A && CUR.me.id === t && window.pickFacts, team, { timeout: 180000 });
    await page.waitForTimeout(6000); // 等傷病、逐場數據進來
    return page;
  };
  const arch = (f) => { try { return JSON.parse(fs.readFileSync(path.resolve(__dirname, "../archive/2027/" + f), "utf8")); } catch (e) { return {}; } }; // 選秀順位和沒成的提案，讀整季存檔
  const moves = arch("moves.json").items || [], at = Date.now();
  const failed = moves.filter((m) => m.type === "TRADE_PROPOSAL" && at - m.at < 60 * 864e5).map((m) => { const o = m.items.filter((i) => i[0] === "TRADE"), get = o.filter((i) => i[3] === m.t); return { give: o.filter((i) => i[2] === m.t).map((i) => i[1]), get: get.map((i) => i[1]), from: get.length ? get[0][2] : 0 }; }).filter((o) => o.give.length && o.from);
  prev.offered = (prev.offered || []).filter((o) => at - Date.parse(o.at) < 14 * 864e5); prev.refused = (prev.refused || []).filter((o) => o.never || at - Date.parse(o.at) < 60 * 864e5);
  for (const o of prev.offered.slice()) if (o.from && moves.some((m) => m.type === "TRADE_DECLINE" && m.t === o.from && m.at > Date.parse(o.at))) { prev.offered.splice(prev.offered.indexOf(o), 1); prev.refused.push(Object.assign({}, o, { at: new Date().toISOString() })); console.log("對方拒絕了，移出等待中的提案"); }
  const picks0 = (arch("league.json").draft || []).map((d) => [d.id, d.n]), slim = (r) => { for (const s of r.steps.concat(r.bet || [])) { delete s.score; delete s.full; delete s.face; } return r; }, brief = (l) => l.map((x) => ({ id: x.id, name: x.name }));
  const other = {}, never = (prev.refused || []).filter((o) => o.never), old1 = prev.other || {};
  // 別隊的那幾份各開一頁同時算；算不出來就沿用昨天的（各自有更新時間，太舊網站會標）
  const rest = Promise.all(OTHERS.map(async (id) => {
    try {
      const o = slim(await (await open(id)).evaluate(compute, { prev: { steps: (old1[id] || {}).steps, refused: never }, failed, picks0 }));
      other[id] = { updated: new Date().toISOString(), steps: o.steps, bet: o.bet, risk: brief(o.risk) };
    } catch (e) { console.log(`隊伍 ${id} 的佈局沒算成：` + e.message.split("\n")[0]); if (old1[id]) other[id] = old1[id]; }
  }));
  const page = await open(1), r = await page.evaluate(compute, { prev, failed, picks0 });
  await rest;
  if (DRY) { console.log(JSON.stringify({ ...r, other }, null, 1)); await browser.close(); return; }
  slim(r);
  await art(browser, r.steps).catch((e) => console.log("圖沒畫成：" + e.message));
  await browser.close();
  // 冠軍機率每天記一筆（美東比賽日），網站拿來跟前幾天比；最多留 150 天
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(Date.now() - 3 * 3600000)), old = prev.title || {}, hist = (old.hist || []).filter((h) => h[0] !== day);
  const title = r.title ? Object.assign(r.title, { hist: hist.concat([[day, r.title.t[1][2]]]).slice(-150) }) : null;
  fs.writeFileSync(FILE, JSON.stringify({ updated: new Date().toISOString(), title, steps: r.steps, bet: r.bet, risk: brief(r.risk), other, hold: prev.hold, watch: r.watch, offered: prev.offered, refused: prev.refused }, null, 1) + "\n");
  console.log("季後賽佈局：" + (r.steps.map((s) => `${s.name} +${s.gain}`).join("、") || "沒有值得做的") + (r.bet ? `；可賭 ${r.bet.name} +${r.bet.gain}` : ""));
})().catch((e) => { console.error(e); process.exit(1); });
