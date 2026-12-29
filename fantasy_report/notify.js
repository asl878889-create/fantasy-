// 每天把重點提醒發到 Discord。
// 用法：node fantasy_report/notify.js [--team 隊伍編號] [--channel 頻道ID] [--dry]   （--dry 只印出訊息，不發送）
// 不指定時是 Podcast P（隊伍 1）和預設頻道；例如 aespa 是 --team 11。
// 頻道 ID 用環境變數 DISCORD_CHANNEL_ID 設定；機器人 Token 由雲端環境的網路代理自動帶上。
// 做法：用無頭瀏覽器打開即時版網頁（docs/index.html），直接用網頁裡的計算結果，數字和網頁完全一致。
const { chromium } = require("playwright");
const { execFileSync } = require("child_process");
const path = require("path");

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const TEAM = arg("--team");
const CHANNEL = arg("--channel") || process.env.DISCORD_CHANNEL_ID || "1568289576332566689";
const SITE = "https://asl878889-create.github.io/fantasy-/" + (TEAM ? `?team=${TEAM}` : "");
const DRY = process.argv.includes("--dry");
// 盯對手：決賽最可能碰到的隊，過去一天撿人、丟人、交易、傷兵有變化才寫。只寫進 Podcast P 的日報，不會出現在別隊的頻道
const RIVAL = 11; // aespa
// 傷病前後比較用整季存檔的每日快照（每天 18:41 存一次）：拿一天前那份，還沒有就用最近一份
const SNAP = (() => { try {
  const rows = require("fs").readFileSync(path.resolve(__dirname, "../archive/2027/daily.jsonl"), "utf8").trim().split("\n").slice(-4).map((l) => JSON.parse(l)), day = Date.now() - 23 * 3600000;
  const r = rows.filter((x) => Date.parse(x.at) <= day).pop() || rows[rows.length - 1];
  return Date.now() - Date.parse(r.at) < 4 * 864e5 ? Object.fromEntries(Object.entries(r.x).map(([id, v]) => [id, v[2]])) : null;
} catch (e) { return null; } })();

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ timezoneId: "Asia/Taipei" }); // 網頁的時間照瀏覽器時區顯示，通知一律用台灣時間
  await page.addInitScript((adv) => { window.__NOAUTH = true; if (adv) window.__ADV = adv; }, (() => { try { return JSON.parse(require("fs").readFileSync(path.resolve(__dirname, "../docs/adv.json"), "utf8")); } catch (e) { return null; } })()); // 網頁有密碼，這支程式在雲端自己打開，直接略過
  await page.goto("file://" + path.resolve(__dirname, "../docs/index.html") + (TEAM ? `?team=${TEAM}` : ""));
  await page.waitForFunction(() => typeof CUR !== "undefined" && CUR && document.querySelector(".tabs"), null, { timeout: 120000 });
  const text = await page.evaluate(async ({ site, rival, snap }) => {
    const D = CUR, A = analyse(D);
    const L = [];
    const f0 = (x) => Math.round(x);
    const pc = (v) => (v >= 0.995 ? ">99%" : v < 0.005 ? "<1%" : Math.round(v * 100) + "%");
    const day = A.label(D.period);
    const diff = D.myScore - D.oppScore;
    L.push(`🏀 **${D.me.name} 日報**　${day}`);
    L.push(`第 ${D.week} 週 vs ${D.opp.name}：目前 ${f0(D.myScore)} : ${f0(D.oppScore)}（${diff >= 0 ? "領先" : "落後"} ${f0(Math.abs(diff))}）`);
    L.push(`預估最終 ${f0(D.myScore + A.myRest)} : ${f0(D.oppScore + A.oppRest)}，本週勝率 ${pc(A.winProb)}`);

    // 要動手的事：有比賽卻在替補、先發有傷兵
    const must = A.todos.filter((t) => t[1] === "要做");
    if (must.length) { L.push("", "🚨 **要做**（日期是美國比賽日）"); must.forEach((t) => L.push(`• ${t[2]}`)); }

    // 今天的比賽：開打時間、DTD/Q 先發
    const tpe = (ms) => new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
    const gameOf = (x, p) => Object.values(GAMES).find((g) => g.scoringPeriodId === p && (ABBR[g.homeProTeamId] === x.team || ABBR[g.awayProTeamId] === x.team));
    const slots = D.dailySlots[D.period] || {};
    const starter = (x) => slots[x.id] != null && slots[x.id] !== BENCH && slots[x.id] !== IR;
    const today = D.myRoster.filter((x) => gameOf(x, D.period) && x.lineupSlot !== IR); // 跟網頁一樣，IR 的人不算
    if (today.length) {
      const first = Math.min(...today.map((x) => gameOf(x, D.period).date));
      L.push("", `📅 **今天** ${today.length} 人有比賽，最早 ${tpe(first)} 開打（台灣時間）`);
      const risky = today.filter((x) => starter(x) && ["DAY_TO_DAY", "QUESTIONABLE", "DOUBTFUL"].includes(x.injury));
      risky.forEach((x) => L.push(`• ⚠ ${x.name}（${INJURY[x.injury]}）${tpe(gameOf(x, D.period).date)} 開打，開打前確認能不能打`));
    }

    // 連兩天比賽：今天和明天都有比賽的主力
    const b2b = D.myRoster.filter((x) => !x.out && x.avg >= 35 && x.games.has(D.period) && x.games.has(D.period + 1));
    if (b2b.length) L.push("", `🔁 **連兩天比賽**：${b2b.map((x) => x.name).join("、")} 今天和明天都有比賽，明天開打前看一下有沒有被排休`);

    // 撿人
    if (A.plan.steps.length) {
      L.push("", `➕ **撿人排程**（本週還可以加 ${A.plan.left} 人，預估多 ${f0(A.plan.total)} 分，台灣時間）`);
      A.plan.steps.forEach((s, i) => { const w = pkWhen(D, s, i); L.push(`• **${w.act}**：撿 ${s.f.name}（${s.f.avg.toFixed(1)}）、丟 ${s.d.name}（${s.d.avg.toFixed(1)}）${w.play ? `，${s.f.name} ${w.play}` : ""}`); });
    }

    // 可以搶：最近 2 天被丟掉、比你陣容最弱的人好的球員
    try {
      const lists = await Promise.all([D.period, D.period - 1].map((p) =>
        get(`${LEAGUE}?${qs({ view: "mTransactions2", scoringPeriodId: p })}`, { transactions: { filterType: { value: ["FREEAGENT", "WAIVER"] } } })));
      const dropped = [...new Set(lists.flatMap((l) => l.transactions || []).filter((t) => t.status === "EXECUTED")
        .flatMap((t) => t.items.filter((i) => i.type === "DROP").map((i) => i.playerId)))];
      const fa = new Map(D.fas.map((f) => [f.id, f]));
      // 跟網頁「可以搶」同一套（pickupGain）：每場預估高 3 分以上，而且模擬剩下球季每週多 3 fpts 以上
      const steal = dropped.map((id) => fa.get(id)).filter(Boolean).map((f) => ({ f, pg: pickupGain(f, D) })).filter((o) => o.pg);
      if (steal.length) L.push("", `🔥 **可以搶**：${steal.map(({ f, pg }) => `${f.name}（${f.status === "WAIVERS" ? "waiver，" : ""}換掉你的 ${pg.base.name} 之後每週大約多拿 ${Math.round(pg.gain)} fpts）`).join("、")} 剛被丟掉`);
    } catch (e) { /* 讀不到聯盟動態就略過 */ }

    // 盯對手
    if (rival) try {
      const t = D.teams.find((x) => x.id === rival), ros = D.rosters[rival], since = Date.now() - 24 * 3600000, R = [];
      const who = (id) => ros.find((x) => x.id === id) || (findPlayer(id) || {}).x || EXTRA[id];
      const nm = (id) => { const x = who(id); return x ? `${x.name}${x.val ? `（每場預估 ${x.val.toFixed(1)}）` : ""}` : "某位球員"; };
      const list = (a) => a.map(nm).join("、");
      for (const m of D.moves.filter((x) => (x.processDate || x.proposedDate) >= since).reverse()) {
        if (m.trade) {
          if (m.teamId !== rival && m.otherId !== rival) continue;
          const o = D.teams.find((x) => x.id === (m.teamId === rival ? m.otherId : m.teamId)), got = m.items.filter((i) => i.toTeamId === rival).map((i) => i.playerId), gave = m.items.filter((i) => i.fromTeamId === rival).map((i) => i.playerId);
          R.push(`交易${o ? `（跟 ${o.name}）` : ""}：${got.length || gave.length ? `拿到 ${list(got) || "無"}，送出 ${list(gave) || "無"}` : "內容讀不到"}`);
        } else if (m.teamId === rival) {
          const ids = (k) => m.items.filter((i) => i.type === k).map((i) => i.playerId), a = ids("ADD"), d = ids("DROP");
          R.push([a.length ? `撿 ${list(a)}` : "", d.length ? `丟 ${list(d)}` : ""].filter(Boolean).join("，"));
        }
      }
      // 傷兵：確定缺陣和回來的都寫；出賽成疑幾乎天天有，只寫每場 30 以上的主力
      const back = (x) => { const d = simReturn(x, D); if (!d || d.days > 300) return ""; const y = addDays(D.today, d.days); return `，預計 ${y.getUTCMonth() + 1}/${y.getUTCDate()} 回來`; };
      if (snap) for (const x of ros) {
        const b = snap[x.id], n = x.injury, avg = x.avg || 0; if (b == null || b === n) continue;
        if (n === "OUT") R.push(`受傷缺陣：${x.name}（今年平均 ${avg.toFixed(1)}）${back(x)}`);
        else if (b === "OUT") R.push(`傷兵回來：${x.name}（今年平均 ${avg.toFixed(1)}）${n === "ACTIVE" ? "" : "，出賽還不確定"}`);
        else if (n !== "ACTIVE" && n !== "NORMAL" && b === "ACTIVE" && avg >= 30) R.push(`出賽成疑：${x.name}（今年平均 ${avg.toFixed(1)}）`);
      }
      if (R.length) {
        const a = simStrength(D, D.myRoster).po, b = simStrength(D, ros).po, d = Math.round(a - b);
        L.push("", `👀 **盯 ${t.name}**（過去一天）`, ...R.map((x) => `• ${x}`), `• 季後賽每週預估：你 ${f0(a)}、他 ${f0(b)}，${d ? `你${d > 0 ? "多" : "少"} ${Math.abs(d)}` : "一樣"}`);
      }
    } catch (e) { /* 算不出來就略過 */ }

    return L.join("\n");
  }, { site: TEAM ? "" : SITE, rival: !TEAM || TEAM === "1" ? RIVAL : 0, snap: SNAP });
  await browser.close();

  console.log(text);
  if (DRY) return;
  const body = JSON.stringify({ content: text.slice(0, 1990), allowed_mentions: { parse: [] } });
  // Discord 機器人 Token 由雲端環境的網路代理自動加上，這裡的 "proxy-injected" 只是佔位
  const out = execFileSync("curl", ["-sS", "-X", "POST", `https://discord.com/api/v10/channels/${CHANNEL}/messages`,
    "-H", "Authorization: Bot proxy-injected", "-H", "Content-Type: application/json", "--data-binary", "@-"], { input: body }).toString();
  const r = JSON.parse(out);
  if (!r.id) { console.error("Discord 發送失敗：", out); process.exit(1); }
  console.log("已發送到 Discord");
})().catch((e) => { console.error(e); process.exit(1); });
