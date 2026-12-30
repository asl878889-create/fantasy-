// 讀 Yahoo 公開聯盟（不用登入、不用 Yahoo API）：從公開網頁抓設定、各隊陣容、對戰、自由球員，存成網站 yahoo/ 頁面用的 yahoo.json
// 用法：YAHOO_PUBLIC_LEAGUE=293997 [YAHOO_MY_TEAM=隊伍編號] [YAHOO_OUT=docs/yahoo/yahoo.json] [YAHOO_DUMP=資料夾] node fantasy_report/yahoo_public.js
// 只讀，不改陣容、不撿人。讀不懂網頁時會失敗並把原始網頁存在 YAHOO_DUMP，方便修。
const fs = require("fs"), path = require("path");
const LID = String(process.env.YAHOO_PUBLIC_LEAGUE || "293997");
const OUT = process.env.YAHOO_OUT || "docs/yahoo/yahoo.json";
const DUMP = process.env.YAHOO_DUMP || "";
const MY = process.env.YAHOO_MY_TEAM || "";
const HOST = "https://basketball.fantasysports.yahoo.com";
const LK = `y.l.${LID}`, tkey = (n) => `${LK}.t.${n}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let nGet = 0, LAST = "";
async function page(p) {
  await sleep(nGet++ ? 800 : 0);
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(HOST + p, { headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36", "accept-language": "en-US,en;q=0.9" } });
      const t = await r.text();
      if (DUMP) { fs.mkdirSync(DUMP, { recursive: true }); fs.writeFileSync(path.join(DUMP, p.replace(/[^a-z0-9]+/gi, "_").slice(0, 120) + ".html"), t); }
      if (r.ok) return (LAST = t.replace(/&#x2F;|&#47;/gi, "/").replace(/&amp;/g, "&"));
      if (r.status < 500 && r.status !== 429) throw new Error(`${p} 回應 ${r.status}`);
    } catch (e) { if (i === 2) throw e; }
    await sleep(3000 * (i + 1));
  }
}
const txt = (h) => String(h || "").replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/\s+/g, " ").trim();
const rows = (h) => (h.match(/<tr[\s>][\s\S]*?<\/tr>/gi) || []);
const cells = (r) => (r.match(/<t[dh][\s>][\s\S]*?<\/t[dh]>/gi) || []).map(txt);
const fail = (m) => { if (process.env.YAHOO_DEBUG !== "0") console.log("---- 最後一頁的文字（除錯用）----\n" + (() => { const t = txt(LAST), i = Math.max(0, t.search(/Scoring Type|Roster|Matchups|Week \d/)); return t.slice(i, i + Number(process.env.YAHOO_DEBUG_LEN || 6000)); })()); throw new Error(m + (DUMP ? `（原始網頁存在 ${DUMP}）` : "（設 YAHOO_DUMP 可以存原始網頁）")); };

// 類別名稱 → Yahoo stat_id（跟官方 API 一樣，網站的 YSTAT 認得）
const CAT = { "FG%": "5", "FT%": "8", "3PTM": "10", "PTS": "12", "REB": "15", "AST": "16", "ST": "17", "STL": "17", "BLK": "18", "TO": "19", "3PT%": "11", "OREB": "13", "DREB": "14", "FGM": "4", "FTM": "7", "A/T": "20", "DD": "27", "TD": "28" };
const LOW = new Set(["19"]); // 越少越好

function parseSettings(h) {
  const t = txt(h), L = { league_key: LK, name: "", scoring_type: "head" };
  const tt = (h.match(/<title>([^<]*)<\/title>/i) || [])[1]; if (tt) L.name = txt(tt).split(" - ")[0].replace(/\s*\|.*$/, "").trim();
  const ln = t.match(/League Name:?\s+(.*?)\s+League Logo/); if (ln) L.name = ln[1].trim();
  const sc = (t.match(/Scoring Type:?\s+(Head-to-Head[^A-Z]*-\s*\w+|Rotisserie|Points)/i) || [])[1] || "";
  L.scoring_label = sc; if (/points/i.test(sc)) L.scoring_type = "headpoint"; else if (/roto/i.test(sc)) L.scoring_type = "roto";
  const cats = []; const cm = t.match(/Stat Categories:?\s+(.*?)(?:\s+(?:Yahoo Sports|Roster Positions|Max Games|Trade|Waiver|Playoff|Weekly Deadline)\b|$)/i);
  for (const m of ((cm && cm[1]) || "").matchAll(/\(([A-Z0-9%/]+)\)/g)) { const id = CAT[m[1]]; if (id && !cats.some((c) => c.stat_id === id)) cats.push({ stat_id: id, abbr: m[1], sort_order: LOW.has(id) ? 0 : 1, is_only_display_stat: 0 }); }
  if (!cats.length) fail("設定頁找不到 Stat Categories");
  L.stat_categories = cats;
  const rp = (t.match(/Roster Positions:?\s+((?:[A-Za-z+]{1,4},\s*)+[A-Za-z+]{1,4})/) || [])[1];
  if (!rp) fail("設定頁找不到 Roster Positions");
  const cnt = {}; for (const p of rp.split(/[,\s]+/).filter(Boolean)) cnt[p] = (cnt[p] || 0) + 1;
  L.roster_positions = Object.entries(cnt).map(([position, count]) => ({ position, count }));
  const ma = t.match(/Max Acquisitions per Week:?\s+(\d+|No maximum)/i); L.max_weekly_adds = ma && /\d/.test(ma[1]) ? Number(ma[1]) : -1;
  const po = t.match(/Playoffs:?\s+(\d+)\s+teams?\s*-\s*Week\s+(\d+)(?:[^()]*?(\d+))?/i);
  if (po) { L.num_playoff_teams = Number(po[1]); L.playoff_start_week = Number(po[2]); }
  const mt = t.match(/Max Teams:?\s+(\d+)/i); if (mt) L.num_teams = Number(mt[1]);
  L.uses_faab = /FAB|FAAB|Free Agent Budget/i.test((t.match(/Waiver Type:?\s+(.{0,40})/i) || [])[1] || "");
  const ss = t.match(/Start Scoring on:?\s+Week\s+(\d+)/i); if (ss) L.start_week = Number(ss[1]);
  return L;
}
// 一列球員：Yahoo 球員 id、名字、NBA 隊、可打位置、傷病、% Ros、（陣容頁）位置格
function parsePlayerRow(r, withSlot) {
  const a = r.match(/sports\.yahoo\.com\/nba\/players\/(\d+)"[^>]*>([^<]+)<\/a>/i); if (!a) return null;
  const tp = r.match(/>\s*([A-Za-z]{2,4})\s+-\s+([A-Z][A-Z,]*)\s*</);
  const c = cells(r), pos = tp ? tp[2].split(",") : [];
  const el = new Set(pos); if (pos.some((p) => /G/.test(p))) el.add("G"); if (pos.some((p) => /F/.test(p))) el.add("F"); el.add("Util");
  const st = (r.match(/class="[^"]*(?:F-injury|injury)[^"]*"[^>]*>\s*([A-Za-z+-]{1,5})\s*</i) || [])[1] || "";
  const pct = (c.join(" ").match(/\b(\d{1,3})%/g) || []).map((x) => parseFloat(x));
  return { player_key: `y.p.${a[1]}`, player_id: Number(a[1]), name: txt(a[2]), editorial_team_abbr: tp ? tp[1].toUpperCase() : "", display_position: pos.join(","), eligible_positions: [...el],
    selected_position: withSlot ? (c[0] || "BN").replace(/\s.*/, "") : null, status: st.toUpperCase(), percent_owned: pct.length ? pct[pct.length > 1 ? 1 : 0] : null };
}
function parseTeam(h, id) {
  const t = txt(h), tt = txt((h.match(/<title>([^<]*)<\/title>/i) || [])[1] || "");
  const name = (tt.split(" - ")[1] || "").replace(/\s*\|.*$/, "").trim() || `Team ${id}`;
  const rec = (t.match(/(\d+)-(\d+)-(\d+)\s+Record/) || []).slice(1).map(Number);
  if (String(id) === String(MY || 1)) console.log(`戰績文字：${((t.match(/.{0,60}\bRecord\b.{0,60}/) || [])[0] || "找不到 Record")}`); // 讀不到戰績時看這行；網頁會改用每週比數加總
  const ros = []; for (const r of rows(h)) { const p = parsePlayerRow(r, true); if (p && !ros.some((x) => x.player_key === p.player_key)) ros.push(p); }
  const mv = t.match(/(\d+)\s+Moves?\b/i), wp = t.match(/Waiver(?: Priority)?\s*#?\s*(\d+)/i);
  return { team: { team_key: tkey(id), team_id: id, name, is_owned_by_current_login: String(id) === String(MY), wins: rec[0] || 0, losses: rec[1] || 0, ties: rec[2] || 0, number_of_moves: mv ? Number(mv[1]) : null, waiver_priority: wp ? Number(wp[1]) : null }, roster: ros };
}
// 某週的對戰：網址裡的 mid1/mid2
function parsePairs(h, week) {
  const out = [], seen = new Set();
  for (const m of h.matchAll(/matchup\?(?:[^"']*?&(?:amp;)?)?week=(\d+)[^"']*?mid1=(\d+)[^"']*?mid2=(\d+)/g)) {
    if (week != null && Number(m[1]) !== Number(week)) continue; const k = [m[2], m[3]].sort().join("-"); if (seen.has(k)) continue; seen.add(k); out.push([Number(m[1]), Number(m[2]), Number(m[3])]); }
  return out;
}
// 對戰頁的類別數字：表頭（FGM/A、FG%…）對到每隊那列
function parseMatchStats(h) {
  const res = {};
  for (const tb of h.match(/<table[\s\S]*?<\/table>/gi) || []) {
    const rs = rows(tb); const hi = rs.findIndex((r) => /FG%|PTS/.test(txt(r))); if (hi < 0) continue;
    const head = cells(rs[hi]);
    for (const r of rs.slice(hi + 1)) {
      const tid = (r.match(new RegExp(`/nba/${LID}/(\\d+)"`)) || [])[1]; if (!tid) continue;
      const c = cells(r), off = c.length - head.length, s = {};
      head.forEach((k, i) => { const v = c[i + off]; if (v == null || v === "-" || v === "") return; k = k.replace(/\*$/, "");
        if (/^(FG|FT)M\/A$/.test(k)) { const [m, a] = v.split("/").map(Number); if (!isFinite(m) || !isFinite(a)) return; if (k[1] === "G") { s["4"] = m; s["3"] = a; } else { s["7"] = m; s["6"] = a; } }
        else if (CAT[k] && isFinite(Number(v.replace(/^\./, "0.")))) s[CAT[k]] = Number(v.replace(/^\./, "0.")); });
      if (Object.keys(s).length) res[tkey(tid)] = s;
    }
    if (Object.keys(res).length) break;
  }
  return res;
}

// 對戰頁讀不到數字時，印出表格長相（除錯用）
function dumpMatch(h) {
  const tbs = h.match(/<table[\s\S]*?<\/table>/gi) || [];
  console.log(`---- 對戰頁讀不到數字：${h.length} 字、${tbs.length} 個表格 ----`);
  tbs.slice(0, 6).forEach((t, i) => console.log(`[表 ${i}] ` + rows(t).slice(0, 4).map((r) => cells(r).join(" | ").slice(0, 300)).join("\n        ")));
  const i = h.search(/FG%/); console.log("[FG% 附近] " + (i < 0 ? "整頁沒有 FG%" : h.slice(Math.max(0, i - 300), i + 1500).replace(/\s+/g, " ")));
}

(async () => {
  await require("./fetch_offers").main().catch((e) => console.log("交易提案沒記到：" + e.message)); // 借這個排程記等待中的 ESPN 交易提案，失敗不影響 Yahoo
  const L = parseSettings(await page(`/nba/${LID}/settings`));
  const home = await page(`/nba/${LID}`);
  const wk = Number((txt(home).match(/Week\s+(\d+)\s+Matchups/) || txt(home).match(/Week\s+(\d+)/) || [])[1]); if (!wk) fail("聯盟首頁找不到現在第幾週");
  L.current_week = wk; L.season = Number(process.env.YAHOO_SEASON || new Date().getUTCFullYear() + (new Date().getUTCMonth() >= 8 ? 1 : 0));
  const tids = [...new Set([...home.matchAll(new RegExp(`/nba/${LID}/(\\d+)(?=["/?])`, "g"))].map((m) => Number(m[1])).filter((n) => n > 0 && n < 40))].sort((a, b) => a - b);
  if (tids.length < 2) fail("聯盟首頁找不到隊伍");
  const teams = [], rosters = {};
  for (const id of tids) { const { team, roster } = parseTeam(await page(`/nba/${LID}/${id}`), id); teams.push(team); rosters[team.team_key] = roster; }
  if (!Object.values(rosters).some((r) => r.length)) fail("隊伍頁讀不到球員");
  L.num_teams = teams.length; L.playoff_start_week = L.playoff_start_week || 21; L.end_week = L.playoff_start_week + 2;
  // 對戰：這週（含類別數字）＋之前幾週的結果＋到例行賽結束的賽程
  const schedule = [], MS = {}, miss = [];
  const first = Number(process.env.YAHOO_FIRST_WEEK || Math.max(L.start_week || 1, wk - 3));
  for (let w = first; w < L.playoff_start_week; w++) {
    const h = w === wk ? home : await page(`/nba/${LID}?matchup_week=${w}&module=matchups&lhst=matchups`);
    const pairs = parsePairs(h, w); if (!pairs.length) continue;
    schedule.push({ week: w, matchups: pairs.map(([, a, b]) => [tkey(a), tkey(b)]) });
    if (w <= wk) for (const [, a, b] of pairs) {
      // 有比賽在打時，預設開的是 Live 分頁，數字是空的；指定 Totals 才有整週累計
      let mh = await page(`/nba/${LID}/matchup?date=totals&week=${w}&mid1=${a}&mid2=${b}`), ms = parseMatchStats(mh);
      if (!ms[tkey(a)] || !ms[tkey(b)]) { const h2 = await page(`/nba/${LID}/matchup?week=${w}&mid1=${a}&mid2=${b}`), m2 = parseMatchStats(h2); if (Object.keys(m2).length > Object.keys(ms).length) ms = m2; } Object.assign(MS[w] = MS[w] || {}, ms);
      if (!ms[tkey(a)] || !ms[tkey(b)]) { miss.push(`第 ${w} 週 ${a}-${b}`); if (miss.length === 1) dumpMatch(mh); }
    }
  }
  if (!schedule.some((s) => s.week === wk)) { LAST = home; console.log("第", wk, "週；讀到的週：", schedule.map((x) => x.week), "首頁對戰：", parsePairs(home, null).slice(0, 3)); fail("讀不到這週的對戰"); }
  // 有隊伍沒抓到類別數字：沿用上次同一週的，不要變成 0:0
  if (miss.length) {
    let old = {}; try { old = JSON.parse(fs.readFileSync(OUT, "utf8")); } catch (e) { /* 第一次跑沒有舊檔 */ }
    let kept = 0; if ((old.league || {}).season === L.season) for (const w of Object.keys(MS)) for (const [k, v] of Object.entries((old.matchup_stats || {})[w] || {})) if (!MS[w][k]) { MS[w][k] = v; kept++; }
    console.log(`對戰頁沒抓到數字：${miss.join("、")}；沿用上次的 ${kept} 隊`);
  }
  // 自由球員（含 waiver），照 Yahoo 排名前 100
  const fas = [];
  for (let c = 0; c < 100; c += 25) { const h = await page(`/nba/${LID}/players?status=A&pos=P&stat1=S_S_${L.season - 1}&sort=AR&sdir=1&count=${c}`);
    for (const r of rows(h)) { const p = parsePlayerRow(r, false); if (p && !fas.some((x) => x.player_key === p.player_key)) fas.push(Object.assign(p, { ownership_type: /\bW\s*\(/.test(txt(r)) ? "W" : "FA" })); } }
  const out = { source: "Yahoo 公開聯盟網頁", generated_at: new Date().toISOString(), fetched_at: new Date().toISOString(), league: L, teams, rosters, free_agents: fas, schedule, matchup_stats: MS };
  fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(out));
  console.log(`${L.name}｜${L.scoring_label}｜${L.stat_categories.map((c) => c.abbr).join(" ")}｜第 ${wk} 週｜${teams.length} 隊｜陣容 ${Object.values(rosters).reduce((a, r) => a + r.length, 0)} 人｜對戰 ${schedule.length} 週｜自由球員 ${fas.length}｜讀了 ${nGet} 頁`);
})().catch((e) => { console.error("讀 Yahoo 公開聯盟失敗：", e.message); process.exit(1); });
