# ESPN Fantasy 專案

這個專案把原本分開的幾個部分放在同一處，共用同一份 ESPN 資料：

| 資料夾 | 內容 |
|---|---|
| `fantasy_report/` | 日報／戰報程式：抓 ESPN 與 NBA 資料、產生報告和網站（含連載影片 `story_*`） |
| `docs/` | 即時版網站和每天更新的資料（`*.json`），GitHub Pages 從這裡發布 |
| `shorts/` | YouTube Shorts 產生器，直接讀 `docs/*.json` 的資料，見 [shorts/README.md](shorts/README.md) |

資料流向：ESPN／NBA 資料 → `fantasy_report` 更新 `docs/*.json` → `shorts` 拿來做每週影片。

## ESPN Fantasy 籃球日報

讀取 ESPN Fantasy 聯盟資料，產生一份手機好讀的每日報告：

- 本週比分、領先/落後幾分、預估最後比分
- 今天要做的事（先發有沒有排錯、哪天先發有空位、可以撿哪個自由球員）
- 剩下每天你和對手各有幾人上場
- 陣容平均分、自由球員推薦、傷兵、聯盟排名

## 使用方式

```bash
pip install -r requirements.txt
python -m fantasy_report.build
```

報告會產生在 `output/report.html`。

## 設定（環境變數）

| 名稱 | 說明 | 預設 |
|---|---|---|
| `ESPN_LEAGUE_ID` | 聯盟 ID | `406470928` |
| `ESPN_SEASON` | 球季（2026-27 球季是 2027） | `2027` |
| `ESPN_TEAM` | 你的隊名或隊伍編號 | `Podcast P` |
| `ESPN_S2`、`ESPN_SWID` | 私人聯盟才需要的登入 cookie | 不用設 |

聯盟目前是公開可見，所以不需要 cookie。

## 預估方式

每位球員每場預估分數 = 今年平均和近 15 場平均各一半。每天只算排得上先發的人（依位置限制挑最佳組合），受傷缺陣和傷兵名單的人不算。

## 即時版網頁

`docs/index.html` 是即時版：每次打開都直接從 ESPN 讀最新資料，開著時每 2 分鐘自動更新。用 GitHub Pages 發布（來源選這個分支的 `/docs` 資料夾）。網址後面加 `?team=隊伍編號` 可以看別隊，例如 `?team=11`。

## 開賽前自動排陣容

`fantasy_report/autolineup.js` 在美國比賽時間每 10 分鐘檢查一次（GitHub Actions，排程檔在 main 分支的 `.github/workflows/autolineup.yml`）：
照網站的每場預估（用無頭瀏覽器打開 `docs/index.html` 拿數字）排出當天最佳先發，跟 ESPN 上的不一樣、而且預估多 0.5 分以上就換。
今天沒比賽、ESPN 列缺陣或 NBA 官方傷病報告 Out 的人算 0 分；官方 Doubtful 打六折。網站打不開時改用 ESPN 今年平均。
只動陣容位置，不撿人、不丟人、不交易；已經開打鎖住的人不動。換了誰會發到 Discord。

IR：傷癒（ESPN 不再列 OUT）的人，只在「名單有空位」或「能跟另一個被列 OUT 的人對調」時移出來；要丟人才能移的話只發 Discord 通知（同一件事一天一次），由你自己決定。

- 試跑（只印出會怎麼換）：`node fantasy_report/autolineup.js`；測別天加 `AUTOLINEUP_PERIOD=54`，測別隊加 `AUTOLINEUP_LEAGUES=406470928:9`
- 真的送出需要 `ESPN_S2`、`ESPN_SWID`（存在 GitHub 的 Actions secrets），並把 workflow 裡的 `AUTOLINEUP_LIVE` 改成 `1`
- 換人用的是 ESPN 網頁自己用的接口（不是公開 API），ESPN 改版時可能失效；失敗會發 Discord 通知

- 每次檢查也會先把**明天**的陣容排好（用 ESPN 的 `FUTURE_ROSTER` 格式，預估用今年平均、只看 ESPN 傷病標記），當天再照最新消息修一次。`AUTOLINEUP_NEXT=0` 可以關掉。

## 讀取 Yahoo 聯盟（只讀）

`fantasy_report/yahoo_read.js` 用 Yahoo 官方 Fantasy API 讀自己帳號的 NBA 聯盟（私人盟也可以），存成 JSON 給 SZ Fantasy 管理模式測試用。只讀，不改陣容、不撿人。
排程檔在 main 分支的 `.github/workflows/yahoo.yml`（每天台灣時間 13:17 跑一次，也可以手動跑），結果在執行紀錄的 Artifacts「yahoo-data」。統計的 key 都是 Yahoo 的 stat_id，名稱在 `league.json` 的 `stat_names`。

- 設定：Yahoo Developer 開一個 app（Fantasy Sports 只勾 Read），Client ID 存成 Actions **Variable** `YAHOO_CLIENT_ID`，Client Secret 存成 Actions **Secret** `YAHOO_CLIENT_SECRET`
- 第一次授權：跑一次 workflow → 摘要裡的連結按同意 → 拿到授權碼 → 再跑一次，填「授權碼」（`fantasy_report/yahoo_auth.js`）
- refresh token 用 client secret 加密後放在 Actions 快取；快取 7 天沒用到會被刪，被刪了就重新授權一次
- 輸出 `output/yahoo/<league_key>/`：`league.json`、`teams.json`、`rosters.json`、`matchups.json`、`free_agents.json`、`players.json`，另有全部合在一起的 `output/yahoo/all.json`；欄位說明在 `yahoo_read.js` 開頭。不含其他經理的暱稱、email、帳號
- 在自己電腦跑：設好 `YAHOO_CLIENT_ID`、`YAHOO_CLIENT_SECRET`，`node fantasy_report/yahoo_auth.js` 拿網址、`YAHOO_AUTH_CODE=授權碼 node fantasy_report/yahoo_auth.js`，之後 `node fantasy_report/yahoo_read.js`
