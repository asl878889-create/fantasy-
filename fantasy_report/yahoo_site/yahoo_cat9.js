// =====================================================================
// 9cat 專用卡片（由 tools/patch.py 插入 Yahoo 頁；ESPN 頁不受影響）
// 球員看 9 類每場數字和強弱（z 分數，命中率看出手數），隊伍看 9 類全聯盟排名，
// 換人看會多贏或少輸哪幾類，不再用 fpts 的想法。
// 「9cat 值」＝9 類各自比聯盟有上場球員高多少（標準差）加總，0 是平均。
// =====================================================================
const zf = (v) => { if (v == null || !isFinite(v)) return "-"; const z = (v - 25) / 3.5; return (z >= 0 ? "+" : "−") + Math.abs(z).toFixed(1); };
const c9zf = (z) => z == null || !isFinite(z) ? "-" : (z >= 0 ? "+" : "−") + Math.abs(z).toFixed(1);
const c9Line = (id, w) => { const e = CUR_E[id] || {}; return w === 15 ? (e._cat15 || null) : (e._cat || null); };
const c9ZOf = (id, w) => { const l = c9Line(id, w); return l && CATM ? catZ(l) : null; };
const c9Sum = (z) => z ? Object.values(z).reduce((a, b) => a + b, 0) : null;
const c9Val = (c, v) => Array.isArray(v) ? (v[1] > 0 ? (c.def.ratio ? (v[0] / v[1]).toFixed(2) : (v[0] / v[1]).toFixed(3).replace(/^0/, "")) : "-") : (Math.round(v * 10) / 10).toFixed(1);
const c9Cls = (z) => z == null ? "" : z >= 0.8 ? "c9g2" : z >= 0.3 ? "c9g1" : z <= -0.8 ? "c9r2" : z <= -0.3 ? "c9r1" : "";
const c9Head = () => CATM.cats.map((c) => `<th class="n">${esc(c.abbr)}</th>`).join("");
function c9Cells(id, w) {
  const l = c9Line(id, w); if (!l || !CATM) return CATM.cats.map(() => '<td class="n sub">-</td>').join("");
  const z = catZ(l); return CATM.cats.map((c) => `<td class="n ${c9Cls(z[c.id])}">${c9Val(c, l[c.id])}${c.def.pct && !c.def.ratio ? `<i>${(l[c.id][1] || 0).toFixed(1)}</i>` : ""}</td>`).join("");
}
function c9Top(id, n = 2) { const z = c9ZOf(id); if (!z) return "-"; return CATM.cats.filter((c) => z[c.id] >= 0.5).sort((a, b) => z[b.id] - z[a.id]).slice(0, n).map((c) => c.abbr).join(" ") || "沒有特別強"; }
function c9Tags(id, w) {
  const z = c9ZOf(id, w); if (!z) return '<span class="sub">ESPN 沒有他的數據</span>';
  const up = CATM.cats.filter((c) => z[c.id] >= 0.5).sort((a, b) => z[b.id] - z[a.id]).slice(0, 3), dn = CATM.cats.filter((c) => z[c.id] <= -0.5).sort((a, b) => z[a.id] - z[b.id]).slice(0, 2);
  return `${up.map((c) => `<span class="c9tag up">${esc(c.abbr)}</span>`).join("")}${dn.map((c) => `<span class="c9tag down">${esc(c.abbr)}</span>`).join("")}` || '<span class="sub">各類都普通</span>';
}
const c9Seg = (k) => `<div class="c9seg" role="group"><button type="button" class="on" onclick="c9W(this,0)">今年</button><button type="button" onclick="c9W(this,15)">近 15 天</button></div>`;
window.c9W = (b, w) => { const s = b.closest("section"); s.querySelectorAll(".c9seg button").forEach((x) => x.classList.toggle("on", x === b)); s.querySelectorAll("[data-c9w]").forEach((e) => { e.hidden = Number(e.dataset.c9w) !== w; }); };

// 每隊 9 類：照 9cat 值挑能上場的人數（先發格數）相加的每場數字，算全聯盟排名
let C9T = null, C9T_D = null;
function c9Teams(D) {
  if (C9T && C9T_D === D) return C9T;
  const val = {}, rank = {};
  for (const t of D.teams) {
    const ros = (D.rosters[t.id] || []).filter((x) => !x.out && x.lineupSlot !== IR).map((x) => ({ x, z: c9Sum(c9ZOf(x.id)) })).filter((o) => o.z != null).sort((a, b) => b.z - a.z).slice(0, D.seats.length);
    const s = {}; for (const c of CATM.cats) s[c.id] = c.def.pct ? [0, 0] : 0;
    for (const { x } of ros) { const l = c9Line(x.id); for (const c of CATM.cats) { if (c.def.pct) { s[c.id][0] += l[c.id][0]; s[c.id][1] += l[c.id][1]; } else s[c.id] += l[c.id]; } }
    val[t.id] = {}; for (const c of CATM.cats) val[t.id][c.id] = c.def.pct ? (s[c.id][1] ? s[c.id][0] / s[c.id][1] : 0) : s[c.id];
    rank[t.id] = {};
  }
  for (const c of CATM.cats) [...D.teams].sort((a, b) => (val[b.id][c.id] - val[a.id][c.id]) * (c.hi ? 1 : -1)).forEach((t, i) => { rank[t.id][c.id] = i + 1; });
  C9T = { val, rank }; C9T_D = D; return C9T;
}
const c9RkCls = (r, n) => r <= Math.ceil(n / 3) ? "c9g1" : r > n - Math.ceil(n / 3) ? "c9r1" : "";
function c9StrongWeak(D, tid) {
  const R = c9Teams(D).rank[tid], n = D.teams.length, cs = [...CATM.cats].sort((a, b) => R[a.id] - R[b.id]);
  return { strong: cs.filter((c) => R[c.id] <= Math.ceil(n / 3)), weak: cs.filter((c) => R[c.id] > n - Math.ceil(n / 3)).reverse(), R, n };
}
// 你需要的類別：全聯盟排名後段，或本週拉鋸（贏的機率 25%～75%）
function c9Needs(D, A) {
  const { R, n } = c9StrongWeak(D, D.me.id), toss = new Set(((A.cat && A.cat.rows) || []).filter((r) => r.pw + r.pt / 2 >= 0.25 && r.pw + r.pt / 2 <= 0.75).map((r) => r.c.id));
  // 拚得到的類別：本週拉鋸的，加上全聯盟排名中後段但不是墊底（墊底的可能是放棄的類別），最多 4 類
  return CATM.cats.filter((c) => toss.has(c.id) || (R[c.id] > n / 3 && R[c.id] <= Math.ceil(n * 0.8))).sort((a, b) => (toss.has(b.id) - toss.has(a.id)) || R[b.id] - R[a.id]).slice(0, 4);
}
const c9Fit = (id, needs) => { const z = c9ZOf(id); if (!z) return null; const ns = new Set(needs.map((c) => c.id)); return CATM.cats.reduce((s, c) => s + z[c.id] * (ns.has(c.id) ? 1 : 0.3), 0); };
const c9Name = (x) => `<span class="pname" data-pid="${x.id}" title="${esc(x.name)}">${esc(noDot(x.name).length > 16 ? noDot(x.name).replace(/^(\S)\S*\s+/, "$1. ") : noDot(x.name))}</span>`;
const c9Inj = (x) => x.injury && x.injury !== "ACTIVE" && x.injury !== "NORMAL" ? ` <span class="pill">${esc(INJURY[x.injury] || x.injury)}</span>` : "";
const c9Games = (D, x) => D.remaining.filter((p) => x.games && x.games.has(p)).length;

// ---------- 陣容 9 類 ----------
function c9RosterCard(D, A) {
  const ORD = { 0: 0, 1: 1, 5: 2, 2: 3, 3: 4, 6: 5, 4: 6, 11: 7, 12: 8, 13: 9 };
  const ros = [...D.myRoster].sort((a, b) => (ORD[a.lineupSlot] ?? 8) - (ORD[b.lineupSlot] ?? 8) || (b.avg || 0) - (a.avg || 0));
  const { strong, weak, R, n } = c9StrongWeak(D, D.me.id);
  const tbl = (w) => `<div class="scroll" data-c9w="${w}"${w ? " hidden" : ""}><table class="c9t"><tr><th>位置</th><th>球員</th><th class="n">9cat 值</th><th class="n">本週</th>${c9Head()}</tr>
    ${ros.map((x) => `<tr${x.lineupSlot === IR ? ' class="c9ir"' : ""}><td class="slot">${esc(SLOT_LABEL[x.lineupSlot] || "")}</td><td class="c9nm">${c9Name(x)}${c9Inj(x)}</td><td class="n big">${c9zf(c9Sum(c9ZOf(x.id, w)))}</td><td class="n">${c9Games(D, x)} 場</td>${c9Cells(x.id, w)}</tr>`).join("")}
    <tr class="c9rk"><td colspan="4">全隊排名（${n} 隊）</td>${CATM.cats.map((c) => `<td class="n ${c9RkCls(R[c.id], n)}">${R[c.id]}</td>`).join("")}</tr></table></div>`;
  return `<section class="card"><h2>陣容 9 類 <small>每場平均</small></h2>${c9Seg()}${tbl(0)}${tbl(15)}
    <p class="c9sum">強項 <b class="up">${strong.map((c) => c.abbr).join("、") || "沒有"}</b>　弱項 <b class="down">${weak.map((c) => c.abbr).join("、") || "沒有"}</b></p>
    <details class="notefold"><summary>ⓘ 說明</summary><p class="note">綠＝這類比聯盟平均強、紅＝弱，命中率看出手數：投得多又準才算強，投得多又不準拖得最多（小字是每場出手）。9cat 值＝9 類各自比聯盟有上場球員高多少加總，0 是平均。全隊排名用能上場人數挑 9cat 值最高的人，相加每場數字和全聯盟比。</p></details></section>`;
}

// ---------- 自由球員 9 類 ----------
const C9L = { k: "fit", open: new Set(), cat: false }; // 自動更新重畫後，選的名單和展開狀態保持原樣
document.addEventListener("click", (e) => { const q = (s) => e.target.closest && e.target.closest(s), t = q("[data-c9tab]"), m = q("[data-c9more]");
  if (t) { C9L.k = t.dataset.c9tab; const c = t.closest(".card"); c.querySelectorAll("[data-c9tab]").forEach((b) => b.classList.toggle("on", b === t)); c.querySelectorAll("[data-c9l]").forEach((x) => { x.hidden = x.dataset.c9l !== C9L.k; }); }
  if (m) { const k = m.dataset.c9more, box = m.parentNode, on = !C9L.open.has(k); C9L.open[on ? "add" : "delete"](k); box.classList.toggle("all", on); m.textContent = on ? "收起來" : `看其他 ${box.querySelector("table").querySelectorAll(".c9x").length} 人`; } });
document.addEventListener("toggle", (e) => { if (e.target.matches && e.target.matches(".c9cats")) C9L.cat = e.target.open; }, true);
function c9FaCard(D, A) {
  const needs = c9Needs(D, A), lim = weeklyLimit(D);
  const fas = D.fas.filter((x) => c9Line(x.id)).map((x) => ({ x, z: c9Sum(c9ZOf(x.id)), fit: c9Fit(x.id, needs) }));
  const row = (o, w) => `<tr><td class="c9nm">${c9Name(o.x)}${wvTag(o.x)}${c9Inj(o.x)}<small>${esc(o.x.pos || "")} · ${esc(o.x.team || "")}</small></td><td class="n big">${c9zf(c9Sum(c9ZOf(o.x.id, w)))}</td><td class="n">${c9zf(o.fit)}</td><td class="n">${c9Games(D, o.x)} 場</td>${c9Cells(o.x.id, w)}</tr>`;
  // 兩張名單（最補你需要的、9cat 值最高）放同一個位置，按上面切換；各先列 6 人，其他的點了才展開
  const tbl = (list, w) => { const head = `<tr><th>球員</th><th class="n">9cat 值</th><th class="n">補需要</th><th class="n">本週</th>${c9Head()}</tr>`;
    return `<div class="scroll" data-c9w="${w}"${w ? " hidden" : ""}><table class="c9t">${head}${list.map((o, i) => row(o, w).replace("<tr>", i < 6 ? "<tr>" : '<tr class="c9x">')).join("")}</table></div>`; };
  const pane = (k, list) => `<div data-c9l="${k}" class="${C9L.open.has(k) ? "all" : ""}"${C9L.k === k ? "" : " hidden"}>${tbl(list, 0)}${tbl(list, 15)}${list.length > 6 ? `<button type="button" class="c9more" data-c9more="${k}">${C9L.open.has(k) ? "收起來" : `看其他 ${list.length - 6} 人`}</button>` : ""}</div>`;
  const byFit = [...fas].sort((a, b) => b.fit - a.fit).slice(0, 12), byZ = [...fas].sort((a, b) => b.z - a.z).slice(0, 20), tab = (k, n) => `<button type="button" data-c9tab="${k}"${C9L.k === k ? ' class="on"' : ""}>${n}</button>`;
  return `<section class="card"><h2>自由球員 9 類 <small>本週已加 ${A.adds} 人${lim ? ` / 上限 ${lim} 人` : ""}</small></h2>
    <p class="c9sum">你需要 <b class="warn-t">${needs.map((c) => c.abbr).join("、") || "沒有特別缺"}</b></p>${c9Seg()}
    <div class="c9tabs">${tab("fit", "最補你需要的")}${tab("z", "9cat 值最高")}</div>${pane("fit", byFit)}${pane("z", byZ)}
    <details class="notefold"><summary>ⓘ 說明</summary><p class="note">你需要的＝本週拉鋸，或全聯盟排名中後段、還拚得上來的類別。補需要＝你需要的類別照他的強弱全算，其他類別只算三成：補你缺的類別又不太拖其他類的人排前面。名字旁的 W 是還在 waiver。顏色和 9cat 值的意思跟陣容 9 類一樣。</p></details></section>`;
}

// ---------- 每日建議（docs/yahoo/plan.json，fantasy_report/yahoo_plan.js 每天算一次，只算使用者自己的隊）----------
let YPLAN = null;
async function loadPPlan() { // 蓋掉 ESPN 版的季後賽佈局，這裡讀 Yahoo 自己的
  PPLAN = false; if (YPLAN !== null) return YPLAN;
  try { const r = await fetch("plan.json?nc=" + Math.floor(Date.now() / 600000)); YPLAN = r.ok ? await r.json() : false; } catch (e) { YPLAN = false; }
  return YPLAN;
}
const c9Plan = (D) => (D.me.id === Y_MINE && YPLAN && Date.now() - new Date(YPLAN.updated) < 3 * 86400000 ? YPLAN : null); // 超過 3 天沒更新就不顯示
const c9Face = (x) => `<i class="c9f"><img src="https://a.espncdn.com/combiner/i?img=/i/headshots/nba/players/full/${x.id}.png&w=120&h=88" alt="" loading="lazy" onerror="this.remove()"></i>`;
const c9Last = (n) => n.split(" ").slice(1).join(" ") || n;
function c9Short(D, x) { // 只寫姓；同姓的加名字第一個字母
  if (x.id === 1966) return "LeBron"; const l = c9Last(x.name), same = Object.values(D.rosters).flat().concat(D.fas).some((y) => y.id !== x.id && c9Last(noDot(y.name)) === l);
  return same ? `${x.name[0]}. ${l}` : l;
}
const c9Pn = (D, x, last) => `<span class="pname" data-pid="${x.id}" title="${esc(x.name)}">${esc(last && x.id !== 1966 ? c9Last(x.name) : c9Short(D, x))}</span>`;
const c9Cats = (c) => { const u = c.filter((x) => x[1] > 0).slice(0, 3).map((x) => x[0]), d = c.filter((x) => x[1] < 0).slice(-2).map((x) => x[0]);
  return [u.length ? `多贏 <b class="up">${u.join("、")}</b>` : "", d.length ? `少贏 <span class="down">${d.join("、")}</span>` : ""].filter(Boolean).join("，"); };
const c9Upd = (P) => new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(P.updated));
// 計畫裡的人現在撿不撿得到：mine 已經在我隊上、taken 在別隊、out 那天還缺陣、late 現在缺陣但那天之前會回來；撿得到是空字串
function c9Avail(D, s, p) {
  if (D.myRoster.some((x) => x.id === s.id)) return { k: "mine" };
  if (Object.values(D.rosters).some((l) => l.some((x) => x.id === s.id))) return { k: "taken" };
  const f = Y.fas.find((o) => o.player.id === s.id), inj = f && f.player.injuryStatus; if (inj !== "OUT" && inj !== "SUSPENSION") return { k: "" };
  const r = simReturn({ id: s.id, out: true, injury: inj }, D), it = INJN && INJN.items && INJN.items[s.id]; let n = r.days, sure = !/^沒有預計/.test(r.why);
  // 沒有回歸日時看新聞寫的「下次可能出賽是週幾」（最快的日子）；也沒有就照 simReturn 當作缺兩週，不寫日期
  const m = sure || !it ? null : /next (?:opportunity|chance)[^.]*?\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day/.exec(it.story || "");
  if (m) { const w = new Date(it.when), g = ["Mon", "Tues", "Wednes", "Thurs", "Fri", "Satur", "Sun"].indexOf(m[1]), at = new Date(new Date(w - 5 * 3600000).toISOString().slice(0, 10)); // 新聞時間換成美東日期
    const d = Math.round((at - D.today) / 86400000) + ((g - weekdayIdx(at) + 6) % 7) + 1; if (d >= 0) { n = d; sure = true; } }
  const t = addDays(D.today, n + 1); return { k: D.period + n < p ? "late" : "out", d: sure && n <= 200 ? `${t.getUTCMonth() + 1}/${t.getUTCDate()}` : "" };
}
// 輪流撿人每一步實際要撿誰：原本的人被撿走或缺陣，就換成勝率最高、現在還撿得到的備案；都沒有就那天不換（x 是 null）
function c9Steps(D, S) {
  const used = new Set(S.steps.map((s) => s.id)), mine = (s) => [s, ...(s.alt || [])].find((x) => D.myRoster.some((y) => y.id === x.id)); let prev = S.give, to = S.to;
  const list = S.steps.map((s, i) => { const p = S.days[s.at].p, st = c9Avail(D, s, p), had = mine(s); let x = s;
    if (had) x = had; // 已經撿了（原本的人或備案）
    else if (p >= D.period && (st.k === "taken" || st.k === "out")) x = (s.alt || []).find((a) => !used.has(a.id) && ["", "late"].includes(c9Avail(D, a, p).k)) || null;
    if (x !== s) { if (x) used.add(x.id); to += (x ? x.win : s.skip ?? S.to) - S.to; }
    const o = { s, x, st, had: !!had, out: prev, at: s.at }; if (x) prev = x; return o; });
  return { list, to: Math.max(S.win, to) };
}
const c9Why = (D, o) => (o.st.k === "taken" ? `${c9Pn(D, o.s)}，但被別隊撿走了` : `${c9Pn(D, o.s)}，但缺陣${o.st.d ? `（最快 ${o.st.d} 回）` : ""}`);
// 比賽日換成台灣日期（美東的比賽在台灣是隔天）；美國 12/30 的比賽寫台灣 12/31
const c9Tw = (ms) => { const o = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { w: "日一二三四五六"[["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(o.weekday)], d: `${o.month}/${o.day}`, t: `${o.hour}:${o.minute}` }; };
const c9Day = (D, p) => { const d = addDays(D.today, p - D.period + 1); return { w: "日一二三四五六"[d.getUTCDay()], d: `${d.getUTCMonth() + 1}/${d.getUTCDate()}` }; };
// 什麼時候動手：上場的前一天；要丟的人前一天還有比賽，就等他打完（開打後 3 小時）
function c9Due(D, p, get, out) {
  const all = Object.values(D.rosters).flat().concat(D.fas, Y.fas.map((o) => o.player));
  const tip = (id, q) => { const x = all.find((y) => y.id === id), g = x && (TEAM_GAME[x.proTeamId] || {})[q]; return g ? g.date : null; };
  const play = tip(get, p); if (!play) return null;
  const due = Math.min(play, tip(out, p) || Infinity), eve = Math.floor((due + 8 * 3600000) / 86400000) * 86400000 - 32 * 3600000; // eve = 台灣前一天 0 點
  let end = 0; for (let q = p - 1; q >= p - 7 && !end; q--) { const t = tip(out, q); if (t) end = t + 3 * 3600000; }
  const at = Math.max(eve, end), now = Date.now(), ready = now >= at && D.myRoster.some((x) => x.id === out);
  const o = c9Tw(at); return { w: o.w, d: o.d, t: now >= due ? "已開打" : ready ? "現在就換" : at > eve ? `${o.t} 後` : "整天都行", play: c9Tw(play) };
}
function c9StreamCard(D, A) {
  const P = c9Plan(D), S = P && P.stream, opp = S && D.teams.find((t) => t.id === S.opp); if (!opp || S.wk < D.week || S.wk > D.week + 1) return "";
  if (!D.myRoster.some((x) => x.id === S.give.id || S.steps.some((s) => [s, ...(s.alt || [])].some((y) => y.id === x.id)))) return ""; // 那一格的人已經不在了，等下次重算
  const { list, to } = c9Steps(D, S), does = list.filter((o) => o.x), alt = list.filter((o) => o.x !== o.s && !o.had && S.days[o.at].p >= D.period);
  let cur = null; const cells = S.days.map((o, i) => { const s = (does.find((x) => x.at === i) || {}).x, past = o.p < D.period ? " past" : ""; if (s) cur = s;
    const x = cur || S.give; return `<div class="${s ? "" : "k"}${past}"><small>${c9Day(D, o.p).w}</small><small>${c9Day(D, o.p).d}</small>${c9Face(x)}${s ? c9Pn(D, s) : `<span>${cur ? "續留" : "先不動"}</span>`}</div>`; }).join("");
  return `<section class="card"><h2>輪流撿人 <small>${S.wk > D.week ? "下週" : "本週"}對 ${esc(shortTeam(opp.name))}</small></h2>
    <div class="c9wr"><b>${catPct(S.win)}</b><span>→</span><b class="up">${catPct(to)}</b><span>預估勝率</span></div>
    <div class="c9wk" style="--n:${S.days.length}">${cells}</div>
    <p class="sub">先丟 ${c9Pn(D, S.give)}，之後每次丟前一個撿來的，共撿 ${does.length} 次${S.lim ? `（每週上限 ${S.lim}）` : ""}。${c9Cats(S.cats || [])}。</p>
    ${alt.map((o) => `<p class="sub">週${c9Day(D, S.days[o.at].p).w}原本撿 ${c9Why(D, o)}，${o.x ? `改撿備案 ${c9Pn(D, o.x)}` : "沒有值得撿的備案，那天先不換"}。</p>`).join("")}
    <p class="note">台灣 ${c9Upd(P)} 算的，每天重算。日期是台灣時間的上場日，前一天就要撿好；如果聯盟設定撿人隔天才生效，要提早一天。勝率是照最佳先發和傷兵預計回歸日估的，對手也可能撿人，實際會有出入。撿之前先確認那個人還沒被撿走、有沒有受傷。</p></section>`;
}
function c9Swaps(D) { // 輪流撿人寫成一天一行：丟誰、撿誰（圖和勝率在「本週」的輪流撿人）
  const P = c9Plan(D), S = P && P.stream; if (!S || !c9StreamCard(D)) return "";
  const { list, to } = c9Steps(D, S), rows = list.map((q) => { const o = S.days[q.at], sw = q.x !== q.s && !q.had; if (o.p < D.period) return "";
    const due = q.x ? c9Due(D, o.p, q.x.id, q.out.id) : null, dd = due || c9Day(D, o.p), play = due ? `週${due.play.w} ${due.play.t} 上場` : "";
    const day = q.had ? '<small class="c9dd">已換好</small>' : `<small class="c9dd">週${dd.w} ${dd.d}${due ? `<b>${due.t}</b>` : ""}</small>`;
    const tag = `${play ? ` <small>${play}</small>` : ""}${q.had ? "" : sw && q.x ? `<small class="warn-t">備案${q.x.wv ? "・waiver 要先申請" : ""}</small>` : q.x && q.x.wv ? '<small class="warn-t">waiver 要先申請</small>' : ""}`;
    const why = sw ? `<small class="y">原本撿 ${c9Why(D, q)}</small>` : q.st.k === "late" ? `<small class="y">${c9Pn(D, q.s)} 現在缺陣${q.st.d ? `，最快 ${q.st.d} 回` : ""}</small>` : "";
    return `<div>${day}${q.x ? `<span><i class="down">丟</i>${c9Pn(D, q.out)}</span><span><i class="up">撿</i>${c9Pn(D, q.x)}${tag}</span>` : '<span class="y">先不換，沒有值得撿的備案</span>'}${why}</div>`; }).join("");
  return rows ? `<div class="tmsec">${S.wk > D.week ? "下週" : "本週"}丟誰、撿誰 <small>勝率 <b class="up">+${Math.round((to - S.win) * 100)}%</b>・${c9Upd(P).split(" ")[0]} 算的</small></div><p class="sub c9tw">左邊是你動手的時間（台灣），上場前一天就換好。</p><div class="c9sw">${rows}</div>` : "";
}
function c9TradeCard(D, A) {
  const P = c9Plan(D); if (!P) return "";
  const has = (tid, l) => l.every((x) => (D.rosters[tid] || []).some((y) => y.id === x.id)), side = (l) => l.map((x) => c9Pn(D, x, true)).join("＋") /* 有照片，只寫姓才放得下 */;
  const ts = P.trades.filter((t) => has(D.me.id, t.give) && has(t.from, t.get)), pk = P.picks.filter((o) => has(D.me.id, [o.give]) && D.fas.some((f) => f.id === o.get.id));
  return `<section class="card"><h2>可以談的交易 <small>不換是 ${catPct(P.base.po)} 進季後賽</small></h2>
    ${ts.length ? `<div class="c9trs">${ts.map((t) => { const hurt = t.get.filter((x) => x.back), th = D.teams.find((y) => y.id === t.from);
      return `<div class="c9tr"><div class="g"><small>你給</small><small>你拿</small></div><div><span>${t.give.map(c9Face).join("")}</span><em>⇄</em><span>${t.get.map(c9Face).join("")}</span></div><div class="m"><span>${side(t.give)}</span><span>${side(t.get)}</span></div>
        <small>${esc(shortTeam(th.name))}・進季後賽 <b class="up">${catPct(t.po)}</b>${hurt.length ? `・<span class="warn-t">${hurt.map((x) => `${esc(c9Short(D, x))} 傷，約 ${x.back} 天後回`).join("、")}</span>` : ""}</small><small>${c9Cats(t.cats)}</small></div>`; }).join("")}</div>`
      : '<p class="sub">今天沒有你變強、對方又可能收的交易。</p>'}
    ${c9Swaps(D)}
    <p class="sub">整季長期留的：${pk.length ? pk.map((o) => `丟 ${c9Pn(D, o.give)}、撿 ${c9Pn(D, o.get)}（${c9Cats(o.cats)}）`).join("；") : "今天沒有值得換的。"}</p>
    <p class="note">台灣 ${c9Upd(P)} 算的，每天重算。對方肯不肯收是估的：兩邊 9 類值、Yahoo 持有率和選秀順位要接近，對方也不能明顯變弱。多贏、少贏是季後賽那幾週對全聯盟平均，機率變動比較大的類別。丟誰、撿誰的左邊的時間是台灣時間：上場的前一天，要丟的人那天還有比賽就等他打完（開打後 3 小時）；聯盟設定隔天才生效的話要提早一天。</p></section>`;
}

// ---------- 長期換人（取代補強建議；看自己的隊時由上面的每日建議取代）----------
function c9AddCard(D, A) {
  if (c9Plan(D)) return "";
  const needs = c9Needs(D, A), drop = A.drop || A.worst; if (!drop || !c9Line(drop.id)) return "";
  const zd = c9ZOf(drop.id), base = c9Fit(drop.id, needs);
  const cand = D.fas.filter((x) => !x.out && c9Line(x.id) && posOk(x, drop, D.myRoster)).map((x) => ({ x, z: c9ZOf(x.id), g: c9Fit(x.id, needs) - base })).filter((o) => o.g > 0.5).sort((a, b) => b.g - a.g).slice(0, 4);
  const diff = (z) => { const up = CATM.cats.filter((c) => z[c.id] - zd[c.id] >= 0.4), dn = CATM.cats.filter((c) => z[c.id] - zd[c.id] <= -0.4);
    return `${up.map((c) => `<span class="c9tag up">+${esc(c.abbr)}</span>`).join("")}${dn.map((c) => `<span class="c9tag down">−${esc(c.abbr)}</span>`).join("")}`; };
  return `<section class="card"><h2>長期換人 <small>換掉 9cat 值最低的 ${esc(drop.name)}</small></h2>
    ${cand.length ? cand.map((o) => `<div class="todo"><span class="tag ok">撿人</span><div><b>撿 ${c9Name(o.x)}${wvTag(o.x)}${c9Inj(o.x)}、丟 ${c9Name(drop)}</b><div>${diff(o.z)}<small class="sub"> 補需要 ${c9zf(o.g)}・本週 ${c9Games(D, o.x)} 場</small></div></div></div>`).join("")
      : `<p class="sub">目前沒有自由球員能明顯補你需要的類別（${needs.map((c) => c.abbr).join("、") || "-"}），${esc(drop.name)} 先留著。</p>`}
    <details class="notefold"><summary>ⓘ 說明</summary><p class="note">綠色是換了之後每場明顯變強的類別、紅色是變弱的類別；補需要＝你需要的類別全算、其他算三成，比原本的人多多少。丟人是永久的，自己決定。</p></details></section>`;
}

// ---------- 下週準備（逐類別）----------
function c9NextCard(D, A) {
  if (!A.next || !A.next.cat) return "";
  const r = A.next.cat;
  const fas = (A.next.fas || []).slice(0, 5), end = D.nextWeek[D.nextWeek.length - 1];
  // 現在受傷、下週結束前預計回來的人：已經從那天起算進勝率
  const back = (ros) => ros.filter((x) => x.out && simBack(x, D) <= end).map((x) => { const t = addDays(D.today, Math.max(1, simBack(x, D) - D.period)); return `<span class="nw">${c9Pn(D, x)} ${t.getUTCMonth() + 1}/${t.getUTCDate()}</span>`; }).join("、");
  const bk = [["你的傷兵", back(D.myRoster)], ["對手傷兵", back(D.rosters[A.next.opp.id])]].filter((o) => o[1]).map((o) => `<div><b>${o[0]}</b><span>${o[1]}</span></div>`).join("");
  const pOf = (x) => x.pw + x.pt / 2, grp = [["領先", "up", (p) => p >= 0.6], ["拉鋸", "warn-t", (p) => p > 0.4 && p < 0.6], ["落後", "down", (p) => p <= 0.4]].map(([n, cl, ok]) => { const l = r.rows.filter((x) => ok(pOf(x))).sort((a, b) => pOf(b) - pOf(a)); return `<div><b class="${cl}">${n}</b><span>${l.map((x) => esc(x.c.abbr)).join("、") || "沒有"}</span></div>`; }).join("");
  return `<section class="card"><h2>下週準備 <small>對手：${esc(A.next.opp.name)}</small></h2>
    <div class="c9nw"><b>勝率 ${catPct(r.win)}</b><span>預估 ${f1(r.expW)}–${f1(r.expL)} 類</span></div>
    ${bk ? `<div class="c9bk">${bk}</div>` : ""}<div class="c9gp">${grp}</div>
    <details class="c9cats"${C9L.cat ? " open" : ""}><summary>每一類的數字</summary>
    <div class="scroll"><table class="c9t"><tr><th>類別</th><th class="n">你</th><th class="n">對手</th><th class="n">贏的機率</th></tr>
    ${r.rows.map((x) => { const p = x.pw + x.pt / 2, [cl, tg] = catTag(p); return `<tr><td>${esc(x.c.abbr)}</td><td class="n">${pctTxt(x.c, x.fa)}</td><td class="n">${pctTxt(x.c, x.fb)}</td><td class="n ${cl}">${catPct(p)} ${tg}</td></tr>`; }).join("")}</table></div></details>
    ${fas.length ? `<div class="tmsec">下週比賽多的自由球員</div>${fas.map((f) => `<div class="c9li">${c9Name(f)}${wvTag(f)}<small>下週 ${f.nextGames != null ? f.nextGames : D.nextWeek.filter((p) => f.games.has(p)).length} 場</small>${c9Tags(f.id)}</div>`).join("")}` : ""}
    <p class="note">照現在的陣容算。傷兵從預計回歸日（美東）起算進勝率，實際可能更晚。贏的機率 60% 以上算領先，40% 以下算落後。</p></section>`;
}

// ---------- 季後賽 9 類 ----------
// 季後賽一般一週對上某隊各類別的輸贏：到時候傷癒的人都算，每人每週幾場＝最後四週照真實賽程排最佳先發的平均（Yahoo 沒給每輪日期，所以不分輪）
function c9PoWeek(D, tid, ros) {
  const fin = D.lg.status.finalScoringPeriod, n = {}, ps = yActive(D, ros || D.rosters[tid], fin - 27);
  for (let p = fin - 27; p <= fin; p++) for (const x of bestLineup(ps.filter((o) => p >= o.back && o.x.games.has(p)).map((o) => o.x), D.seats)) n[x.id] = (n[x.id] || 0) + 1;
  return [ps.filter((o) => n[o.x.id]).map((o) => Object.assign(Object.create(o.x), { proj: o.x.proj * n[o.x.id] / 4 }))];
}
function c9WeekMatch(D, a, b, L) {
  const save = D.week; D.week = -1; // 不算本週已打完的數據
  try { return catMatch(D, a, b, L[a], L[b]); } finally { D.week = save; }
}
// 進季後賽機率比前一次變多少、因為什麼（plan.json 的 why，算法在 fantasy_report/yahoo_why.js）
function c9WhyHtml(D) {
  const pl = c9Plan(D), w = pl && (pl.why || []).slice(-1)[0]; if (!w || !w.items) return "";
  const pc = (v) => Math.round(v * 100), tot = pc(w.po) - pc(w.d0), nm = (t) => { const o = D.teams.find((x) => x.id === t); return o ? esc(shortTeam(o.name)) : "別隊"; }, md = (d) => d.slice(5).split("-").map(Number).join("/");
  const near = new Date(w.d) - new Date(w.from) <= 86400000, sg = (n) => (n > 0 ? "+" : "−") + Math.abs(n) + "%", ppl = (a) => esc(a.map(noDot).join("、"));
  const txt = (o) => { const up = o.v > 0, mine = o.t === D.me.id, who = o.n ? esc(noDot(o.n)) : "";
    if (o.k === "week") return ["本週對戰" + (up ? "變好" : "變差"), o.x ? `預估贏 ${f1(o.x[0])} 類 → ${f1(o.x[1])} 類` : ""];
    if (o.k === "weekN") return ["上週打完了", "全聯盟的戰績和新一週的對戰一起算"];
    if (o.k === "weekO") return ["本週別隊的對戰", up ? "結果對你有利" : "結果對你不利"];
    if (o.k === "lvl") return [`${who} 最近${up ? "打得好" : "打得差"}`, o.x ? `近 15 天${o.x <= 4 ? `只有 ${o.x} 場，還會再變` : ` ${o.x} 場`}` : ""];
    if (o.k === "lvlT") return [`${nm(o.t)} ${up ? "近況變差" : "近況變好"}`, "整隊球員的最近表現"];
    if (o.k === "inj") { const [a, b] = o.x, t = (d) => (d === "季末" ? "本季不會回來" : `預計 ${d} 回來`); return [`${who} ${!b ? "傷癒" : !a ? "受傷" : "回歸日改了"}`, [mine ? "" : nm(o.t), !b ? "" : !a || a === "季末" || b === "季末" ? t(b) : `${a} → ${b}`].filter(Boolean).join("，")]; }
    if (o.k === "move") return [`${mine ? "你" : nm(o.t)}換人`, [["走", o.x[0]], ["來", o.x[1]]].filter((q) => q[1].length).map((q) => `<i>${q[0]} ${ppl(q[1])}</i>`).join("　")];
    return null; };
  const show = w.items.filter((o) => o.k !== "rest" && Math.abs(pc(o.v)) >= 1 && txt(o)).slice(0, 4), other = tot - show.reduce((s, o) => s + pc(o.v), 0);
  const row = (h, sub, n, c = "") => `<div class="c9y${c}"><span>${h}${sub ? `<small>${sub}</small>` : ""}</span><b class="${n > 0 ? "up" : n < 0 ? "down" : ""}">${n ? sg(n) : "差不多"}</b></div>`;
  return `<div class="c9why"><h3><span>${near ? "比前一天" : `比 ${md(w.from)}`} <small>${md(w.d)} 算的，${pc(w.d0)}% → ${pc(w.po)}%</small></span><b class="${tot > 0 ? "up" : tot < 0 ? "down" : ""}">${tot ? sg(tot) : "沒變"}</b></h3>${Math.abs(tot) < 2 && !show.some((o) => Math.abs(pc(o.v)) >= 2) ? "" : show.map((o) => row(...txt(o), pc(o.v))).join("") + (show.length || other ? row("其他加起來", "", other, " o") : "")}</div>`;
}
function c9PlayoffPane(D, A) {
  const O = A.odds; if (!O || !O.rows.length) return '<section class="card"><h2>季後賽</h2><p class="sub">還算不出季後賽機率，等下次更新。</p></section>';
  const me = D.me.id, rows = [...O.rows].sort((a, b) => b.w - a.w), seed = rows.findIndex((r) => r.t.id === me) + 1, my = rows[seed - 1], left = Y.poW - D.week, M = {};
  const L = {}; for (const t of D.teams) L[t.id] = c9PoWeek(D, t.id);
  for (const t of D.teams) if (t.id !== me) M[t.id] = c9WeekMatch(D, me, t.id, L);
  // 6 隊：前 2 種子第 1 輪輪空，3-6、4-5 先打；Yahoo 沒給對戰表，先當作不重排種子（1 碰 4-5 贏家、2 碰 3-6 贏家）
  const sets = O.spots !== 6 || seed > 6 ? null : { 1: [null, [4, 5], [2, 3, 6]], 2: [null, [3, 6], [1, 4, 5]], 3: [[6], [2], [1, 4, 5]], 6: [[3], [2], [1, 4, 5]], 4: [[5], [1], [2, 3, 6]], 5: [[4], [1], [2, 3, 6]] }[seed];
  const names = ["第 1 輪", "第 2 輪", "決賽"], tl = (t) => `<span class="tlink" data-tid="${t.id}">${esc(shortTeam(t.name))}</span>`;
  const path = !sets ? `<p class="sub popout">${seed > O.spots ? `照現在的預估是第 ${seed} 名，前 ${O.spots} 名才進季後賽` : "這種隊數的對戰表還沒做"}</p>` : sets.map((q, i) => {
    const head = `<div class="pord1"><b>${names[i]}</b><small>第 ${Y.poW + i} 週</small></div>`;
    if (!q) return `<div class="pord">${head}<div class="porvs">前 2 名輪空，直接晉級</div><b></b></div>`;
    const o = q.map((s) => ({ t: rows[s - 1].t, m: M[rows[s - 1].t.id] })).sort((a, b) => a.m.win - b.m.win)[0];
    return `<div class="pord">${head}<div><div class="porvs"><small>${q.length > 1 ? "可能碰到" : "預估對手"}</small> ${tl(o.t)}</div><i class="nx2bar"><u style="width:${Math.round(o.m.win * 100)}%"></u></i><div class="pors"><b>${f1(o.m.expW)} 類</b><span>${f1(o.m.expL)} 類</span></div></div><b class="${o.m.win >= 0.5 ? "up" : "down"}">${catPct(o.m.win)}</b></div>`; }).join("");
  // 每一類對上預估會進季後賽的其他隊，平均贏的機率
  const riv = rows.slice(0, O.spots).filter((r) => r.t.id !== me), cats = CATM.cats.map((c, i) => ({ c, p: riv.reduce((s, r) => { const x = M[r.t.id].rows[i]; return s + x.pw + x.pt / 2; }, 0) / Math.max(1, riv.length) })).sort((a, b) => b.p - a.p);
  return `<section class="card pohero"><div class="pok"><div><small>離季後賽</small><b>${left > 0 ? `${left}<em>週</em>` : "開打"}</b></div><div><small>預估種子</small><b>${seed}</b></div><div><small>進季後賽</small><b>${poPct(my.po).replace("%", "<em>%</em>")}</b></div></div>
      ${c9WhyHtml(D)}<div class="popath">${path}</div>
      <p class="note">右邊是照現在陣容、季後賽打一週的勝率（傷兵從預計回歸日算起），下面是兩邊預估各贏幾類。對手照預估戰績排種子推出來，可能碰到不只一隊時列最難打的。Yahoo 沒給季後賽每週的日期，所以只寫第幾週，也沒算那幾週誰比賽多。${c9WhyHtml(D) ? "機率變動每天台灣傍晚算一次：把前一天和今天的差別一樣一樣換過去重算，看各影響多少；最上面的機率是打開當下算的，比賽打完會先變，原因等傍晚才更新。" : ""}</p></section>
    <div class="pogrid"><div class="pocol"><section class="card"><h2>季後賽每一類 <small>對其他 ${riv.length} 隊平均</small></h2>
      ${cats.map(({ c, p }) => { const [cl, tg] = catTag(p); return `<div class="pocat"><span>${esc(c.zh)}</span><i class="hbar"><u style="width:${Math.max(3, Math.round(p * 100))}%"></u></i><b class="${cl}">${catPct(p)}</b><small>${tg}</small></div>`; }).join("")}
      <p class="note">對上預估會進季後賽的其他隊，這一類平均贏的機率。拉鋸的類別最值得補強。</p></section></div>
    <div class="pocol"><section class="card"><h2>各隊進季後賽機率 <small>前 ${O.spots} 名進</small></h2>
      <div class="popt poh"><span></span><small>進季後賽</small><small>你贏他</small></div>
      ${rows.map((r, i) => `<div class="popt${r.t.id === me ? " mine" : ""}${i === O.spots - 1 ? " cut" : ""}"><span>${i + 1}. ${tl(r.t)}</span><b>${poPct(r.po)}</b><em>${r.t.id === me ? "你" : catPct(M[r.t.id].win)}</em></div>`).join("")}
      <p class="note">照預估戰績排，橘線以上進季後賽。機率是把剩下的例行賽逐類別模擬 4000 次；傷兵從預計回歸日算起，人不夠的隊用最好的自由球員補滿。你贏他是季後賽打一週的勝率。</p></section></div></div>`;
}

// ---------- 聯盟 9 類排名 ----------
function c9LeagueCard(D, A) {
  const T = c9Teams(D), n = D.teams.length, avg = (t) => CATM.cats.reduce((s, c) => s + T.rank[t.id][c.id], 0) / CATM.cats.length;
  const ts = [...D.teams].sort((a, b) => avg(a) - avg(b));
  return `<section class="card"><h2>9 類全聯盟排名 <small>能上場的人每場相加</small></h2><div class="scroll"><table class="c9t"><tr><th>隊伍</th><th class="n">平均</th>${c9Head()}</tr>
    ${ts.map((t) => `<tr class="${t.id === D.me.id ? "c9me" : t.id === (D.opp && D.opp.id) ? "c9op" : ""}"><td class="c9nm">${esc(shortTeam(t.name))}</td><td class="n">${f1(avg(t))}</td>${CATM.cats.map((c) => `<td class="n ${c9RkCls(T.rank[t.id][c.id], n)}">${T.rank[t.id][c.id]}</td>`).join("")}</tr>`).join("")}</table></div>
    <p class="note">數字是第幾名，綠＝前三分之一、紅＝後三分之一。拿來看誰跟你強弱互補，適合談交易。</p></section>`;
}
const c9TeamLine = (D, tid) => { const { strong, weak } = c9StrongWeak(D, tid); return `強 ${strong.slice(0, 3).map((c) => c.abbr).join(" ") || "-"}・弱 ${weak.slice(0, 3).map((c) => c.abbr).join(" ") || "-"}`; };

// ---------- 球員卡：9 類區塊、逐場 9 類 ----------
function c9PlayerBlock(x) {
  if (!x || !CATM) return "";
  const rows = [[0, "今年"], [15, "近 15 天"]].filter(([w]) => c9Line(x.id, w));
  if (!rows.length) return "";
  return `<div class="c9pc"><div class="scroll"><table class="c9t"><tr><th></th><th class="n">9cat 值</th>${c9Head()}</tr>${rows.map(([w, k]) => `<tr><td>${k}</td><td class="n big">${c9zf(c9Sum(c9ZOf(x.id, w)))}</td>${c9Cells(x.id, w)}</tr>`).join("")}</table></div><p class="c9sum">${c9Tags(x.id)}</p></div>`;
}
function c9Logs(logs, vs) {
  if (!logs || !logs.length) return '<p class="sub">讀不到這位球員最近的比賽紀錄。</p>';
  const S = (st, k) => Number(st.stats[k]) || 0;
  return `<div class="tmsec">最近 ${logs.length} 場</div><div class="scroll"><table class="c9t"><tr><th>日期</th><th>對手</th><th class="n">9cat 值</th><th class="n">分鐘</th><th class="n">FG</th><th class="n">FT</th><th class="n">3PTM</th><th class="n">PTS</th><th class="n">REB</th><th class="n">AST</th><th class="n">ST</th><th class="n">BLK</th><th class="n">TO</th></tr>
    ${logs.map((st) => { const [d, o] = vs(st), l = catLine(st.stats, 1), z = l ? c9Sum(catZ(l)) : null;
      return `<tr><td>${d}</td><td>${esc(o)}</td><td class="n ${c9Cls(z / 3)}">${c9zf(z)}</td><td class="n">${Math.round(S(st, "40"))}</td><td class="n">${S(st, "13")}/${S(st, "14")}</td><td class="n">${S(st, "15")}/${S(st, "16")}</td><td class="n">${S(st, "17")}</td><td class="n">${S(st, "0")}</td><td class="n">${S(st, "6")}</td><td class="n">${S(st, "3")}</td><td class="n">${S(st, "2")}</td><td class="n">${S(st, "1")}</td><td class="n">${S(st, "11")}</td></tr>`; }).join("")}</table></div>`;
}

// ---------- 隊伍卡：改成 9 類 ----------
function teamReport(v, D, views) {
  const r = teamReportBase(v, D, views);
  if (!CATM) return r;
  const { strong, weak, R, n } = c9StrongWeak(D, v.t.id);
  r.judge = `9 類全聯盟排名：強項 ${strong.map((c) => `${c.abbr} 第 ${R[c.id]}`).join("、") || "沒有"}；弱項 ${weak.map((c) => `${c.abbr} 第 ${R[c.id]}`).join("、") || "沒有"}。`;
  r.cards = [...strong.slice(0, 2).map((c) => ({ c: "ok", h: "強項", b: `${c.abbr} 第 ${R[c.id]}`, s: `${n} 隊` })), ...weak.slice(0, 2).map((c) => ({ c: "bad", h: "弱項", b: `${c.abbr} 第 ${R[c.id]}`, s: `${n} 隊` }))];
  if (v.t.id !== D.me.id) {
    const M = c9Teams(D).rank[D.me.id], better = CATM.cats.filter((c) => M[c.id] < R[c.id]), worse = CATM.cats.filter((c) => M[c.id] > R[c.id]);
    r.toYou = `跟你比，你在 ${better.map((c) => c.abbr).join("、") || "沒有一類"} 比較強，${worse.map((c) => c.abbr).join("、") || "沒有一類"} 比較弱（照全聯盟排名）。`;
    r.tcards = [{ c: better.length >= 5 ? "ok" : better.length <= 4 ? "bad" : "", h: "9 類對比", b: `你強 ${better.length} 類`, s: `弱 ${worse.length} 類` }];
  } else { r.toYou = ""; r.tcards = []; }
  return r;
}
function trendCard() { return ""; }
// ---------- 目前比數：聯盟分頁每一隊這週跟誰打、幾比幾；最上面寫比數是幾點抓的 ----------
function c9Score(D, tid) {
  const m = Y.lg.schedule.find((x) => x.matchupPeriodId === D.week && (x.home.teamId === tid || x.away.teamId === tid)); if (!m) return "";
  const [a, b] = m.home.teamId === tid ? [m.home, m.away] : [m.away, m.home], o = D.teams.find((t) => t.id === b.teamId);
  return `<div class="lgw"><small>本週</small><span><b class="${a.totalPoints > b.totalPoints ? "up" : a.totalPoints < b.totalPoints ? "down" : ""}">${a.totalPoints}：${b.totalPoints}</b> <em>對 ${esc(shortTeam(o ? o.name : ""))}</em></span></div>`;
}
const c9At = () => { const d = Y.raw && Y.raw.fetched_at ? new Date(Y.raw.fetched_at) : null; if (!d) return "";
  const today = d.toDateString() === new Date().toDateString(), t = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  return `<span class="hrchip">比數 ${new Intl.DateTimeFormat("zh-TW", today ? t : { month: "numeric", day: "numeric", ...t }).format(d)} 抓的</span>`; };
