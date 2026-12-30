#!/usr/bin/env python3
"""把 ESPN 日報複製成 Yahoo 類別盟版。用法：python3 patch.py docs/index.html docs/yahoo
可以重複跑：ESPN 版更新後再跑一次就會帶到新功能。"""
import sys, os, re
src, out = sys.argv[1], sys.argv[2]
s = open(src, encoding="utf-8").read()
blk = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "yahoo_block.js"), encoding="utf-8").read()
def R(a, b, n=1):
    global s
    c = s.count(a)
    if c != n: sys.exit(f"找不到要改的地方（{c} 次）：{a[:80]}")
    s = s.replace(a, b)
R("function analyse(D) {", "function analyseBase(D) {")
R("await (p < today - 1 ? getPast : get)(", "await get(") # getPast 直接讀 ESPN 聯盟的比賽日，Yahoo 版不能用
R("function playoffOdds(D, league, each) {", "function playoffOddsBase(D, league, each) {")
R("teams.find((t) => t.name === DEFAULT_TEAM) || teams[0];", "teams.find((t) => t._mine) || teams[0];")
# 本週對決卡換成類別版
i = s.index('  <section class="card">\n      <h2>本週對決</h2>'); j = s.index("    ${contribCard(D)}", i)
s = s[:i] + "  ${catCard(D, A)}\n" + s[j:]
R("${r0(Math.abs(diff))} fpts</b>", "${r0(Math.abs(diff))} 類</b>")
R("${r0(Math.abs(A.next.my - A.next.their))} <small>fpts</small>", "${f1(Math.abs(A.next.my - A.next.their))} <small>類</small>")
R("<b>${r0(A.next.my)}</b>", "<b>${f1(A.next.my)}</b>"); R("<b>${r0(A.next.their)}</b>", "<b>${f1(A.next.their)}</b>")
# 聯盟卡：本週預估改成預估贏幾類
R("wk[t.id] = { now, fin: now + rest(D.rosters[t.id]) };", "wk[t.id] = { now, fin: D.catFin && D.catFin[t.id] != null ? D.catFin[t.id] : now + rest(D.rosters[t.id]) };")
# 聯盟卡展開後先寫目前幾比幾、對誰；最上面寫比數是幾點抓的（Yahoo 不是即時）
R('<div class="lgw"><small>本週</small><span><b>${r0(w.now)}</b> <em>(${nr})</em> → 預估 <b class="${bonus && fr <= half ? "up" : ""}">${r0(w.fin)}</b> <em>第 ${fr}</em></span></div>', '${c9Score(D, t.id)}<div class="lgw"><small>預估</small><span>最後贏 <b>${f1(w.fin)}</b> 類 <em>全聯盟第 ${fr}</em></span></div>')
R('<span class="lgrec">目前 ${rec(t)}</span>', '<span class="lgrec">戰績 ${rec(t)}</span>')
R('<span class="hrchip">戰績 ${rec(D.me)}</span></div>', '<span class="hrchip">戰績 ${rec(D.me)}</span>${c9At()}</div>')
R('"平手 "}${r0(Math.abs(diff))} 類</b>', '"平手"}${diff ? r0(Math.abs(diff)) + " 類" : ""}</b>')
R("整季數據　得分 ${r0(pf)} ／ 失分 ${r0(pa)}", "整季　類別勝 ${r0(pf)} ／ 類別敗 ${r0(pa)}")
# 傷兵資料跟聯盟無關，讀 ESPN 網站每天更新的檔案
# 球員層級的資料（傷兵、進階數據、新秀…）跟聯盟無關，讀 ESPN 網站每天更新的檔案；聯盟自己的（歷史、筆記、預估紀錄）沒有就算了
for f in ["nbainj", "injnews", "adv", "assist", "b2b", "breakout", "epm", "pbp", "pbplog", "wowy", "rookies"]:
    R(f'fetch("{f}.json")', f'fetch(ESPN_PAGES + "{f}.json")')
for a, b in [("讀不到 ESPN 資料", "讀不到 Yahoo 資料"), ("ESPN 上現在排在替補", "Yahoo 上現在排在替補"), ("ESPN 不會自動換", "Yahoo 不會自動換"),
             ("逐日讀了 ESPN 的先發", "逐日讀了 Yahoo 的先發"), ("在 ESPN 上的位置", "在 Yahoo 上的位置")]:
    if a in s: s = s.replace(a, b)
s = s.replace("<title>Fantasy 日報</title>", "<title>Yahoo 類別盟日報</title>").replace('content="Fantasy 日報"', 'content="Yahoo 日報"')
s = s.replace("fpts", "分")
s = s.replace("<footer>資料來源：ESPN Fantasy Basketball · 每次打開都即時讀取 · 預估僅供參考</footer>", "<footer>資料來源：Yahoo Fantasy（聯盟、陣容、對戰）・ESPN（球員數據、傷兵）· 預估僅供參考</footer>")
s = s.replace('["熱度", "ESPN 持有率",', '["熱度", "Yahoo 持有率",')
# 更新紀錄換成這個版本自己的（原本那些是 ESPN 版的改版紀錄）
s = re.sub(r"^const CHANGES = \[\[.*\]\];$", lambda m: 'const CHANGES = [["小字、小按鈕更好按：沒點準也算，外觀沒變；加到桌面的 iPhone 版可以往下拉更新", false], ["戰績補上已經打完的週（第 9 週起每週類別勝敗加總），預估戰績和季後賽機率跟著重算", false], ["聯盟分頁點開隊伍，先寫目前幾比幾、對誰；最上面加上比數是幾點抓的", false], ["「丟誰、撿誰」和輪流撿人改成台灣時間：直接寫哪天幾點動手（上場前一天），旁邊寫撿來的人幾點上場", false], ["音樂按鈕修好：滑動時才讓開，手一停就回來；位置往上移一點，比較好按", false], ["丟誰、撿誰加上備案\\n計畫裡的人撿不到時，那天改列備案，也寫出原因：被別隊撿走，或是缺陣、最快哪天回來。本週的輪流撿人一起換", false], ["補強直接寫哪天丟誰、撿誰；交易標上你給、你拿", false], ["補強精簡：自由球員兩張名單合成一張，按鈕切換；下週準備改成領先、拉鋸、落後三行，點了看每類數字；球員照片改成淡灰底", false], ["最上面那排重做：拿掉灰色立體按鈕，隊名當標題（點了換隊），重新整理、換配色改成細線圖示；音樂按鈕縮小半透明", false], ["機率比較不會亂跳\\n1. 近 15 天只打兩三場的人，近況少看一點，打滿 7 場才占三成\\n2. 名額不夠時，模擬改用整季表現決定丟誰，受傷的主力不會再因為最後一場打得少被當成最弱的人", false], ["季後賽機率說明為什麼變\\n「季後賽」最上面多一段：進季後賽機率比前一天多或少幾 %，是因為誰的近況、傷兵、換人還是本週對戰。只看 Sz fantasy，每天重算一次", false], ["每天自動算交易和撿人建議\\n「本週」多一張輪流撿人：用陣容最後一格，一週裡哪天換誰、勝率會變多少。「補強」多一張可以談的交易：找你變強、對方也可能收的，看進季後賽機率和哪幾類會變多變少。只算 Sz fantasy，每天重算一次；原本的長期換人併到交易卡最下面", false], ["勝率算進傷兵回來的日子\\n本週和下週對戰以前把現在受傷的人整週當成不打，現在兩邊都從預計回歸日起算；IL 的人回來會佔名額，超過就當作丟掉價值最低的人。下週準備會列出兩邊誰預計回來", false], ["Yahoo 類別盟版\\n照 ESPN 日報的版面和卡片做成類別盟版：本週對決改成逐類別勝率，撿人建議看能多贏幾類，季後賽機率逐類別模擬。球員的「分」是各類別換算的價值分，不是 fpts。", false, 1]];', s, count=1, flags=re.M)
# 插在最後一行啟動之前（同名函式後面的會蓋掉前面的）
R("authInit().then(run);\n</script>", blk + "\nauthInit().then(run);\n</script>")
# ===== 9cat：把 fpts 想法的卡片換成 9 類的（yahoo_cat9.js）=====
def cut(a, b, new):
    global s
    i = s.index(a); j = s.index(b, i); s = s[:i] + new + s[j:]
# 本週貢獻榜是照 fpts 算的，Yahoo 版不放
R("    ${contribCard(D)}\n", "")
cut('<div class="pane" id="p2">', '\n\n  <div class="rkov" id="p12"', '<div class="pane" id="p2">${weekLineupCard(D)}${c9RosterCard(D, A)}${injuryCard(D)}</div>')
cut('<div class="pane" id="p5">', '\n\n  <div class="pane" id="p7">', '<div class="pane" id="p5">${c9TradeCard(D, A)}${c9AddCard(D, A)}${c9NextCard(D, A)}${c9FaCard(D, A)}</div>\n  <div class="pane" id="p3">${c9PlayoffPane(D, A)}</div>')
R('<div class="pane" id="p7">${leagueCard(D, A)}', '<div class="pane" id="p7">${leagueCard(D, A)}${c9LeagueCard(D, A)}')
# 聯盟比較表：Yahoo 沒有陣容實力和近 7 天，改放進季後賽機率；展開後多一行強弱類別
R('["fin", "本週", (x) => r0(x.fin), "34px"], ["pow", "實力", (x) => r0(x.pow), "34px"], ["hot", "近 7", (x) => r0(x.hot), "34px"]]', '["po", "季後賽", (x) => (x.po >= 0.995 ? ">99%" : x.po > 0 && x.po < 0.005 ? "<1%" : `${Math.round(x.po * 100)}%`), "46px"], ["fin", "本週", (x) => f1(x.fin), "34px"]]')
R('<div class="lgx"><button type="button" class="lgt"', '<div class="lgp"><small>${esc(c9TeamLine(D, t.id))}</small></div><div class="lgx"><button type="button" class="lgt"')
R("<b>${f1(x.avg)}</b>${one", "<b>${esc(c9Top(x.id))}</b>${one")
# 每日建議（plan.json）：輪流撿人放「本週」最上面
R('<div class="pane" id="p1">${strategyCard(D, A)}', '<div class="pane" id="p1">${c9StreamCard(D, A)}${strategyCard(D, A)}')
R("${keepAdvice(x, hit.team)}${bounceBox(x)}", "")
R("  const ov = x ? `", "  const ov = x ? c9PlayerBlock(x) + `")
R("formCard + barsCard + `", "c9Logs(logs, vs) + `")
R("const volTag = (id) => {", 'const volTag = (id) => { if (Y) return "";')
R("function teamReport(v, D, views) {", "function teamReportBase(v, D, views) {")
for k in ["x.avg", "x.last7", "x.last15", "x.lastYear", "f.avg", "x.proj"]: s = s.replace("f1(" + k + ")", "zf(" + k + ")")
s = re.sub(r"(?<![A-Za-z])(FPTS|Fpts)(?![A-Za-z(])", "9cat 值", s)
s = s.replace("</style>", """.c9t{border-collapse:collapse;font-size:13px;width:100%;font-variant-numeric:tabular-nums}.c9t th,.c9t td{padding:4px 5px;border-bottom:1px solid var(--line);white-space:nowrap}.c9t th{font-weight:600;color:var(--muted)}.c9t td i{display:block;font-style:normal;font-size:10px;opacity:.6}
.c9g2{color:#3ddc84;font-weight:700}.c9g1{color:#7fd8a4}.c9r1{color:#f2a08a}.c9r2{color:#ff6b57;font-weight:700}.c9nm small{display:block;font-size:11px;color:var(--muted)}.c9ir td{opacity:.55}.c9rk td{font-weight:600}.c9me td{background:color-mix(in srgb,var(--accent,#4da3ff) 14%,transparent)}.c9op td{background:color-mix(in srgb,#ff9f43 12%,transparent)}
.c9seg{display:flex;gap:6px;margin:4px 0 8px}.c9seg button{font:inherit;font-size:13px;padding:3px 10px;border-radius:8px;border:1px solid var(--line);background:none;color:var(--muted)}.c9seg button.on{color:var(--ink);border-color:var(--ink)}
.c9tag{display:inline-block;font-size:12px;margin:2px 6px 0 0}.c9tag.up{color:#3ddc84}.c9tag.down{color:#ff6b57}.c9sum{margin:8px 0}.c9li{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;padding:4px 0}.c9li small{color:var(--muted)}.c9pc{margin-bottom:10px}#modal .pline,#modal .g6fold{display:none}
.c9f{display:block;overflow:hidden;background:linear-gradient(color-mix(in srgb,var(--ink) 20%,var(--card)),color-mix(in srgb,var(--ink) 9%,var(--card)));border-radius:10px;width:52px;height:46px;flex:none}.c9f img{width:62px;max-width:none;margin-left:-5px;display:block}
.c9wr{display:flex;align-items:baseline;gap:10px;margin-top:4px;color:var(--muted);font-size:13px}.c9wr b{font-size:34px;line-height:1.1;color:var(--ink)}.c9wr b.up{color:var(--ok)}
.c9wk{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr));gap:4px;margin:14px 0 6px;text-align:center;max-width:560px}.c9wk small{display:block;color:var(--muted);font-size:11px}.c9wk .c9f{width:100%;height:42px;margin:6px 0 5px;display:flex;justify-content:center}.c9wk .c9f img{width:56px;margin:0;flex:none}.c9wk .pname{display:block;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.c9wk .k .c9f{opacity:.35}.c9wk .k span{display:block;font-size:11px;color:var(--muted)}.c9wk .past{opacity:.35}
.c9tr{padding:14px 0;border-bottom:1px solid var(--line)}.c9tr>div{display:flex;justify-content:space-between;align-items:center;gap:8px}.c9tr>div>span{display:flex;gap:6px}.c9tr em{font-style:normal;color:var(--accent);font-size:20px}.c9tr .m{font-weight:700;font-size:14.5px;margin:7px 0 5px;white-space:nowrap}.c9tr .m>span{gap:0;min-width:0}.c9tr small{display:block;color:var(--muted);font-size:12.5px;line-height:1.6}.c9tr small b{font-weight:600}
.c9why{margin-top:14px;border-top:1px solid var(--hero-line,#5a3820);padding-top:10px}.c9why h3{display:flex;justify-content:space-between;align-items:baseline;gap:10px;margin:0 0 4px;font-size:15px}.c9why h3 b{font-size:22px;white-space:nowrap}.c9why small{color:var(--hero-muted);font-size:12px;font-weight:400}.c9y{display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:7px 0;border-bottom:1px solid var(--line);font-size:15px}.c9y:last-child{border-bottom:0}.c9y span{min-width:0}.c9y small{display:block;margin-top:1px}.c9y i{font-style:normal;display:inline-block}.c9y b{font-size:17px;white-space:nowrap;font-variant-numeric:tabular-nums}.c9y.o,.c9y.o b{color:var(--hero-muted)}.c9y.o b.up{color:var(--ok)}.c9y.o b.down{color:var(--bad)}
.c9tr .g{margin-bottom:4px}.c9sw{margin-bottom:10px}.c9sw>div{display:grid;grid-template-columns:78px minmax(0,1fr) minmax(0,1.15fr);gap:6px;align-items:baseline;padding:9px 0;border-bottom:1px solid var(--line);font-size:14.5px;white-space:nowrap}.c9sw .c9dd b{display:block;color:var(--ink);font-weight:700;margin-top:2px}.c9tw{margin:2px 0 0}.c9sw small{color:var(--muted);font-size:12.5px}.c9sw span small{display:block;margin-left:20px}.c9sw .y{grid-column:2/-1;white-space:normal}.c9sw small.y .pname{font-weight:400}.c9sw i{font-style:normal;font-size:13px;margin-right:6px}.c9sw .pname{font-weight:600}.c9nw{display:flex;align-items:baseline;gap:10px;margin:2px 0 6px}.c9nw b{font-size:28px;font-weight:800}.c9nw span{color:var(--muted);font-size:14px}.c9bk{font-size:13px;line-height:1.6;color:var(--muted)}.c9bk>div{display:grid;grid-template-columns:62px minmax(0,1fr)}.c9bk b{font-weight:600;color:var(--ink)}.c9bk .nw{white-space:nowrap}
.c9gp{margin-top:6px}.c9gp>div{display:grid;grid-template-columns:44px minmax(0,1fr);padding:9px 0;border-bottom:1px solid var(--line);font-size:15px}.c9gp b{font-size:14px}.c9cats{border-bottom:1px solid var(--line);margin-bottom:14px}.c9cats>summary{display:flex;justify-content:space-between;align-items:center;padding:12px 2px 12px 0;font-size:14.5px;cursor:pointer;list-style:none}.c9cats>summary::-webkit-details-marker{display:none}.c9cats>summary::after{content:"";width:6px;height:6px;border-right:1.5px solid var(--muted);border-bottom:1.5px solid var(--muted);transform:rotate(-45deg)}.c9cats[open]>summary::after{transform:rotate(45deg)}
.c9tabs{display:flex;gap:18px;border-bottom:1px solid var(--line);margin:4px 0}.c9tabs button{font:inherit;font-size:14px;color:var(--muted);background:none;border:0;border-bottom:2px solid transparent;padding:6px 0 8px;margin-bottom:-1px;cursor:pointer}.c9tabs button.on{color:var(--ink);font-weight:700;border-bottom-color:var(--accent)}[data-c9l]:not(.all) .c9x{display:none}.c9more{display:block;width:100%;font:inherit;font-size:14px;color:var(--muted);background:none;border:0;padding:12px 0 4px;cursor:pointer}
@media(min-width:900px){.c9trs{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:0 28px}}
</style>""", 1)
blk9 = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "yahoo_cat9.js"), encoding="utf-8").read()
R("authInit().then(run);\n</script>", blk9 + "\nauthInit().then(run);\n</script>")
# 放在 docs/yahoo/：圖檔用上一層的；上面的「Yahoo」按鈕換成回 ESPN 的「ESPN」
for a in ['href="favicon.png"', 'href="apple-touch-icon.png"']: s = s.replace(a, a.replace('="', '="../'))
s = s.replace('src="pg-', 'src="../pg-')
R("""<button id="lgsw" type="button" aria-label="切換到 Yahoo 聯盟" title="切換到 Yahoo 聯盟" onclick="location.href='yahoo/'">Yahoo ›</button>""",
  """<button id="lgsw" type="button" aria-label="切換到 ESPN 聯盟" title="切換到 ESPN 聯盟" onclick="location.href='../'">ESPN ›</button>""")
# 季後賽分頁只給特定隊是 ESPN 聯盟的規則（隊伍編號不同聯盟不通用），Yahoo 版照舊每隊都有
R('${poTab(D) ? \'<button role="tab" data-pane="p3">', '${PO_TAB ? \'<button role="tab" data-pane="p3">')
os.makedirs(out, exist_ok=True)
open(os.path.join(out, "index.html"), "w", encoding="utf-8").write(s)
print("ok", len(s))
