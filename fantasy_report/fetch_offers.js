// 記下等待回覆的交易提案，被拒絕後網站「交易歷史」才看得到換誰（ESPN 拒絕後就不給內容）。聯盟的人 12/30 都同意公開被拒絕的提案（使用者說的）
// 存在 docs/yahoo/offers.json，跟著 yahoo_public.js 的排程跑（大約每 1～4 小時一次），兩次之間提出又被拒絕的會漏掉
// 還沒有結果的提案不公開：內容用提案編號加密，網站要等拒絕紀錄出現、拿到編號才解得開
// 只讀名單上的 pendingTransactionIds；不要改讀 kona_league_communication，那裡會夾帶大家的私訊
// 用法：node fantasy_report/fetch_offers.js
const fs = require("fs"), path = require("path"), C = require("crypto");
const OUT = path.join(__dirname, "../docs/yahoo/offers.json");
const URL_ = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/2027/segments/0/leagues/406470928?view=mRoster";
const sha = (s) => C.createHash("sha256").update(s).digest();
const keyOf = (id) => sha("k|" + id).toString("hex").slice(0, 24);
function seal(id, items) { // AES-GCM，網站用 WebCrypto 解
  const iv = C.randomBytes(12), c = C.createCipheriv("aes-256-gcm", sha("v|" + id), iv);
  return Buffer.concat([iv, c.update(JSON.stringify(items)), c.final(), c.getAuthTag()]).toString("base64");
}
function offersOf(teams) { // { 提案編號: [[球員, 送出的隊, 拿到的隊]] }，只收兩隊的交易
  const tx = {};
  for (const t of teams) for (const e of (t.roster && t.roster.entries) || []) for (const id of e.pendingTransactionIds || []) (tx[id] = tx[id] || []).push([e.playerId, t.id]);
  const out = {};
  for (const [id, l] of Object.entries(tx)) { const tm = [...new Set(l.map((i) => i[1]))]; if (tm.length === 2) out[id] = l.map(([p, a]) => [p, a, tm.find((x) => x !== a)]); }
  return out;
}
async function main() {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error("ESPN 回應 " + r.status);
  let all = {}; if (fs.existsSync(OUT)) all = JSON.parse(fs.readFileSync(OUT, "utf8"));
  let n = 0; for (const [id, items] of Object.entries(offersOf((await r.json()).teams || []))) { const k = keyOf(id); if (!all[k]) { all[k] = seal(id, items); n++; } }
  if (n) fs.writeFileSync(OUT, JSON.stringify(all, null, 1) + "\n");
  console.log(`交易提案：新記下 ${n} 筆，共 ${Object.keys(all).length} 筆`);
}
module.exports = { main, keyOf, seal, offersOf, OUT };
if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
