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
R("function playoffOdds(D, league) {", "function playoffOddsBase(D, league) {")
R("teams.find((t) => t.name === DEFAULT_TEAM) || teams[0];", "teams.find((t) => t._mine) || teams[0];")
# 本週對決卡換成類別版
i = s.index('  <section class="card">\n      <h2>本週對決</h2>'); j = s.index("    ${marginCard(D, A)}", i)
s = s[:i] + "  ${catCard(D, A)}\n" + s[j:]
R("${r0(Math.abs(diff))} fpts</b>", "${r0(Math.abs(diff))} 類</b>")
R("${r0(Math.abs(A.next.my - A.next.their))} <small>fpts</small>", "${f1(Math.abs(A.next.my - A.next.their))} <small>類</small>")
R("<b>${r0(A.next.my)}</b>", "<b>${f1(A.next.my)}</b>"); R("<b>${r0(A.next.their)}</b>", "<b>${f1(A.next.their)}</b>")
# 聯盟卡：本週預估改成預估贏幾類
R("wk[t.id] = { now, fin: now + rest(D.rosters[t.id]) };", "wk[t.id] = { now, fin: D.catFin && D.catFin[t.id] != null ? D.catFin[t.id] : now + rest(D.rosters[t.id]) };")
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
s = re.sub(r"^const CHANGES = \[\[.*\]\];$", lambda m: 'const CHANGES = [["Yahoo 類別盟版\\n照 ESPN 日報的版面和卡片做成類別盟版：本週對決改成逐類別勝率，撿人建議看能多贏幾類，季後賽機率逐類別模擬。球員的「分」是各類別換算的價值分，不是 fpts。", false, 1]];', s, count=1, flags=re.M)
# 插在最後一行啟動之前（同名函式後面的會蓋掉前面的）
R("authInit().then(run);\n</script>", blk + "\nauthInit().then(run);\n</script>")
# 放在 docs/yahoo/：圖檔用上一層的；上面的「Yahoo」按鈕換成回 ESPN 的「ESPN」
for a in ['href="favicon.png"', 'href="apple-touch-icon.png"']: s = s.replace(a, a.replace('="', '="../'))
s = s.replace('src="pg-', 'src="../pg-')
R("""<button id="lgsw" type="button" aria-label="切換到 Yahoo 聯盟" title="切換到 Yahoo 聯盟" onclick="location.href='yahoo/'">Yahoo</button>""",
  """<button id="lgsw" type="button" aria-label="切換到 ESPN 聯盟" title="切換到 ESPN 聯盟" onclick="location.href='../'">ESPN</button>""")
os.makedirs(out, exist_ok=True)
open(os.path.join(out, "index.html"), "w", encoding="utf-8").write(s)
print("ok", len(s))
