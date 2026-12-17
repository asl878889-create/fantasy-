// 讀 Yahoo Fantasy 籃球聯盟（私人盟也可以）的資料，存成乾淨的 JSON，給 SZ Fantasy 管理模式測試用。只讀，不改任何東西。
//
// 用法：node fantasy_report/yahoo_read.js
//   第一次要先授權：node fantasy_report/yahoo_auth.js（見那支的說明）
//
// 環境變數（另見 yahoo_lib.js）：
//   YAHOO_LEAGUE     要讀的聯盟 league_key（例如 466.l.12345）或 league_id（12345），多個用逗號分開；沒設就讀這個帳號今年所有 NBA 聯盟
//   YAHOO_OUT        輸出資料夾，預設 output/yahoo
//   YAHOO_FA_COUNT   自由球員抓幾個（依 Yahoo 排名），預設 50
//   YAHOO_WEEKS      對戰要抓哪幾週：all（預設，整季賽程）、played（第 1 週到本週）、current（只有本週）、或例如 5-8
//
// 輸出（每個聯盟一個資料夾 output/yahoo/<league_key>/，另有 all.json 把全部包在一起）：
//   league.json       聯盟設定：名稱、球季、隊數、計分方式、週次、先發位置、統計項目（sort_order、積分盟的分數權重）、stat_names（stat_id → 名稱）
//   teams.json        各隊：隊名、戰績、排名、總得分、是不是我的隊（is_mine）。不含其他經理的暱稱、email、帳號
//   rosters.json      各隊名單（今天）：{date, teams: {team_key: [球員, 排在哪個位置 selected_position]}}
//   matchups.json     每週對戰（整季）：兩隊得分、預估得分、勝隊；類別盟有每隊該週統計 stats 和每類勝隊 stat_winners
//   free_agents.json  可撿的球員（FA + waiver），依 Yahoo 排名
//   players.json      上面出現的所有球員：球隊、位置、傷病、持有率、本季／近 7 天／近 30 天的統計（key 是 stat_id）和 fantasy 分數
const fs = require("fs"), path = require("path");
const { api, calls } = require("./yahoo_lib");

const OUT = process.env.YAHOO_OUT || "output/yahoo";
const FA_COUNT = Number(process.env.YAHOO_FA_COUNT) || 50;
const WEEKS = (process.env.YAHOO_WEEKS || "all").trim();

// Yahoo 只有一個東西時不會給陣列，統一變成陣列；元素外面包一層 {stat:…}、{position:…} 的也拆掉
const list = (x, inner) => (x == null ? [] : Array.isArray(x) ? x : [x]).map((v) => (inner && v && typeof v === "object" && inner in v ? v[inner] : v));
const num = (v) => (v === "" || v == null || v === "-" ? null : isNaN(Number(v)) ? v : Number(v));

async function leagueKeys() {
  const want = (process.env.YAHOO_LEAGUE || "").split(",").map((s) => s.trim()).filter(Boolean);
  const u = await api("users;use_login=1/games;game_keys=nba/leagues");
  const game = list(list(u.users)[0]?.games)[0] || {};
  const mine = list(game.leagues).map((l) => ({ key: l.league_key, id: String(l.league_id), name: l.name }));
  console.log(`這個 Yahoo 帳號 ${game.season || ""} 球季的 NBA 聯盟：` + (mine.length ? "" : "（沒有）"));
  mine.forEach((l) => console.log(`  ${l.key}  ${l.name}`));
  if (!want.length) return mine.map((l) => l.key);
  return want.map((w) => (w.includes(".l.") ? w : (mine.find((l) => l.id === w) || {}).key || `${game.game_key}.l.${w}`));
}

// Yahoo NBA 常見的統計代號（聯盟設定沒列到的項目用這個補名字）
const NBA_STATS = { 0: "GP", 1: "GS", 2: "MIN", 3: "FGA", 4: "FGM", 5: "FG%", 6: "FTA", 7: "FTM", 8: "FT%", 9: "3PTA", 10: "3PTM", 11: "3PT%", 12: "PTS", 13: "OREB", 14: "DREB", 15: "REB", 16: "AST", 17: "ST", 18: "BLK", 19: "TO", 20: "A/T", 21: "PF", 27: "DD", 28: "TD", 9004003: "FGM/A", 9007006: "FTM/A" };

// 統計一律用 Yahoo 的 stat_id 當 key（名字查 league.json 的 stat_categories 或 stat_names）
function statsObj(stats) {
  const o = {};
  for (const s of list(stats, "stat")) o[String(s.stat_id)] = num(s.value);
  return o;
}

function playerBase(p) {
  return {
    player_key: p.player_key,
    player_id: String(p.player_id),
    name: p.name && (p.name.full || p.name),
    nba_team: p.editorial_team_abbr || null,
    nba_team_full: p.editorial_team_full_name || null,
    display_position: p.display_position || null,
    positions: list(p.eligible_positions, "position"),
    status: p.status || null,            // 例如 INJ、O、GTD、DTD；健康的是 null
    status_full: p.status_full || null,
    injury_note: p.injury_note || null,
    headshot: (p.headshot && p.headshot.url) || p.image_url || null,
  };
}

async function readLeague(lk) {
  const L = (await api(`league/${lk};out=settings,standings`)).league;
  const st = L.settings || {};
  const cats = list(st.stat_categories && st.stat_categories.stats, "stat");
  const mods = {};
  for (const m of list(st.stat_modifiers && st.stat_modifiers.stats, "stat")) mods[m.stat_id] = num(m.value);
  const names = { ...NBA_STATS };
  for (const c of cats) names[c.stat_id] = c.display_name || c.name;

  const league = {
    league_key: L.league_key, league_id: String(L.league_id), name: L.name, season: String(L.season),
    num_teams: num(L.num_teams), scoring_type: L.scoring_type, league_type: L.league_type,
    draft_status: L.draft_status, current_week: num(L.current_week), start_week: num(L.start_week), end_week: num(L.end_week),
    start_date: L.start_date, end_date: L.end_date, is_finished: !!num(L.is_finished),
    playoff_start_week: num(st.playoff_start_week), num_playoff_teams: num(st.num_playoff_teams),
    waiver_type: st.waiver_type || null, uses_faab: st.uses_faab === "1" || st.uses_faab === 1, max_weekly_adds: num(st.max_weekly_adds ?? st.max_adds),
    roster_positions: list(st.roster_positions, "roster_position").map((r) => ({ position: r.position, count: num(r.count), is_starting: r.is_starting_position == null ? null : !!num(r.is_starting_position) })),
    stat_categories: cats.map((c) => ({ stat_id: String(c.stat_id), name: c.name, display_name: c.display_name, sort_order: num(c.sort_order), only_display: !!num(c.is_only_display_stat), points: mods[c.stat_id] ?? null })), // sort_order 1 = 高的贏，0 = 低的贏（例如 TO）
    stat_names: null,
  };

  league.stat_names = Object.fromEntries(Object.entries(names).map(([k, v]) => [String(k), v]));

  const teamsRaw = list(L.standings && L.standings.teams, "team");
  const teams = teamsRaw.map((t) => {
    const s = t.team_standings || {}, o = s.outcome_totals || {};
    return {
      team_key: t.team_key, team_id: String(t.team_id), name: t.name,
      logo: (list(t.team_logos, "team_logo")[0] || {}).url || null,
      is_mine: !!num(t.is_owned_by_current_login),
      rank: num(s.rank), wins: num(o.wins), losses: num(o.losses), ties: num(o.ties), win_pct: num(o.percentage),
      points_for: num(s.points_for ?? (t.team_points || {}).total), points_against: num(s.points_against),
      games_back: s.games_back ?? null, playoff_seed: num(s.playoff_seed),
      waiver_priority: num(t.waiver_priority), faab_balance: num(t.faab_balance),
      moves: num(t.number_of_moves), trades: num(t.number_of_trades),
    };
  });

  // 名單（今天）
  const rosters = { date: null, teams: {} }, players = {};
  for (const t of teams) {
    const r = (await api(`team/${t.team_key}/roster/players`)).team.roster || {};
    rosters.teams[t.team_key] = list(r.players, "player").map((p) => {
      players[p.player_key] = playerBase(p);
      return { player_key: p.player_key, name: players[p.player_key].name, selected_position: (p.selected_position || {}).position || null };
    });
    rosters.date = r.date || rosters.date;
  }

  // 每週對戰
  const cw = league.current_week || 1, sw = league.start_week || 1;
  let weeks = [];
  if (WEEKS === "current") weeks = [cw];
  else if (/^\d+-\d+$/.test(WEEKS)) { const [a, b] = WEEKS.split("-").map(Number); for (let w = a; w <= b; w++) weeks.push(w); }
  else if (WEEKS === "played") for (let w = sw; w <= cw; w++) weeks.push(w);
  else for (let w = sw; w <= (league.end_week || cw); w++) weeks.push(w); // all：整季賽程，還沒打的週只有對手、沒有分數
  const matchups = [];
  if (league.draft_status === "postdraft") for (const w of weeks) {
    const sb = (await api(`league/${lk}/scoreboard;week=${w}`)).league.scoreboard || {};
    for (const m of list(sb.matchups, "matchup")) {
      matchups.push({
        week: num(m.week), week_start: m.week_start, week_end: m.week_end, status: m.status,
        is_playoffs: !!num(m.is_playoffs), is_consolation: !!num(m.is_consolation), is_tied: !!num(m.is_tied),
        winner_team_key: m.winner_team_key || null,
        teams: list(m.teams, "team").map((t) => ({
          team_key: t.team_key, name: t.name,
          points: num((t.team_points || {}).total), projected_points: num((t.team_projected_points || {}).total),
          stats: t.team_stats ? statsObj(t.team_stats.stats) : null, // 類別盟看這個
        })),
        // 類別盟：每個類別誰贏
        stat_winners: list(m.stat_winners, "stat_winner").map((s) => ({ stat_id: String(s.stat_id), winner_team_key: s.winner_team_key || null, is_tied: !!num(s.is_tied) })),
      });
    }
  }

  // 自由球員（FA + waiver），依 Yahoo 排名
  const fa = [];
  for (let start = 0; start < FA_COUNT; start += 25) {
    const n = Math.min(25, FA_COUNT - start);
    const r = (await api(`league/${lk}/players;status=A;sort=AR;start=${start};count=${n}`)).league.players;
    const got = list(r, "player");
    got.forEach((p, i) => { players[p.player_key] = players[p.player_key] || playerBase(p); fa.push({ rank: start + i + 1, player_key: p.player_key, name: players[p.player_key].name, ownership: p.ownership ? p.ownership.ownership_type : null }); });
    if (got.length < n) break;
  }

  // 所有球員的統計、fantasy 分數、持有率（一次 25 個）
  const keys = Object.keys(players);
  for (let i = 0; i < keys.length; i += 25) {
    const batch = keys.slice(i, i + 25).join(",");
    for (const [type, field] of [["season", "season"], ["lastweek", "last_7_days"], ["lastmonth", "last_30_days"]]) {
      const r = list((await api(`league/${lk}/players;player_keys=${batch}/stats;type=${type}`)).league.players, "player");
      for (const p of r) {
        const pl = players[p.player_key]; if (!pl) continue;
        pl["stats_" + field] = p.player_stats ? statsObj(p.player_stats.stats) : null;
        pl["points_" + field] = num((p.player_points || {}).total);
      }
    }
    const r = list((await api(`league/${lk}/players;player_keys=${batch}/percent_owned`)).league.players, "player");
    for (const p of r) if (players[p.player_key]) players[p.player_key].percent_owned = num((p.percent_owned || {}).value);
  }

  return { league, teams, rosters, matchups, free_agents: fa, players };
}

(async () => {
  const fetched_at = new Date().toISOString();
  const all = { fetched_at, source: "Yahoo Fantasy Sports API", leagues: [] };
  for (const lk of await leagueKeys()) {
    const d = await readLeague(lk);
    const dir = path.join(OUT, lk);
    fs.mkdirSync(dir, { recursive: true });
    for (const [k, v] of Object.entries(d)) fs.writeFileSync(path.join(dir, k + ".json"), JSON.stringify(k === "league" ? { ...v, fetched_at } : v, null, 2));
    all.leagues.push(d);
    const me = d.teams.find((t) => t.is_mine);
    const msg = `${d.league.name}（${lk}）：${d.teams.length} 隊、名單 ${Object.keys(d.rosters.teams).length} 隊、對戰 ${d.matchups.length} 場、自由球員 ${d.free_agents.length}、球員 ${Object.keys(d.players).length}` + (me ? `；我的隊 ${me.name} 第 ${me.rank} 名 ${me.wins}-${me.losses}` : "");
    console.log(msg);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${msg}\n`);
  }
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "all.json"), JSON.stringify(all, null, 2));
  console.log(`完成，呼叫 Yahoo API ${calls()} 次，檔案在 ${OUT}/`);
})().catch((e) => { console.error(e.message); process.exit(1); });
