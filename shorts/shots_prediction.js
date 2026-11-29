// 「預測準不準」那集的網站截圖（高解析度）。用法：node shots_prediction.js
//   shots/queen-bars.png   Derik Queen 球員卡的「分數變化」長條圖＋「最近 10 場」表格（不含最新消息、球員抬頭）
//   shots/pred-eval.png    「球員」分頁最底下的「預估準不準」卡片
// 載入方式照 fantasy_report/predlog.js（window.__NOAUTH = true，帶入 adv/epm/injnews/nbainj）。
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const DOCS = path.resolve(__dirname, "../docs");
const OUT = path.resolve(__dirname, "assets/shots");
const readJ = (f) => { try { return JSON.parse(fs.readFileSync(path.join(DOCS, f), "utf8")); } catch (e) { return null; } };
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 480, height: 1200 }, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") console.log("[console]", m.text().slice(0, 160)); });
  await page.addInitScript((a) => { const _f = window.fetch; window.fetch = (u, ...r) => (String(u) === "pred-log.json" ? Promise.resolve(new Response(JSON.stringify(a.pred), { status: 200 })) : _f(u, ...r)); window.__NOAUTH = true; if (a.adv) window.__ADV = a.adv; if (a.epm) window.__EPM = a.epm; if (a.injn) window.__INJN = a.injn; if (a.nbainj) window.__NBAINJ = a.nbainj; }, { adv: readJ("adv.json"), epm: readJ("epm.json"), injn: readJ("injnews.json"), nbainj: readJ("nbainj.json"), pred: readJ("pred-log.json") });
  await page.goto("file://" + path.join(DOCS, "index.html"));
  await page.waitForFunction(() => typeof CUR !== "undefined" && CUR && CUR.A && typeof predSnapshot === "function", null, { timeout: 120000 });
  await page.evaluate(() => { document.querySelectorAll("*").forEach((e) => { e.style.animation = "none"; }); });

  // ---- 截圖 B：「球員」分頁最底下的「預估準不準」
  await page.click('nav.tabs button[data-pane="p5"]');
  const card = page.locator("section.card", { has: page.locator("h2", { hasText: "預估準不準" }) });
  await card.waitFor({ timeout: 20000 });
  // 卡片預設收合，點開（▶）
  await page.evaluate(() => { const h = [...document.querySelectorAll("h2")].find((e) => e.textContent.includes("預估準不準")); const d = h && h.closest("details"); if (d) d.open = true; else if (h) h.click(); });
  await page.waitForSelector("text=隊伍總分", { timeout: 5000 }).catch(() => {});
  await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await card.screenshot({ path: path.join(OUT, "pred-eval.png") });
  console.log("wrote pred-eval.png", JSON.stringify(await card.locator(".ac2-stats").first().innerText()));

  // ---- 截圖 A：Derik Queen 球員卡，只留「分數變化」長條圖＋「最近 10 場」表格
  await page.setViewportSize({ width: 620, height: 1400 });
  await page.evaluate(() => openPlayer(4869780));
  await page.waitForSelector("#modal .mspark", { timeout: 30000 });
  await page.waitForSelector("#modal table.log", { timeout: 30000 });
  await page.evaluate(() => {
    const box = document.querySelector("#modal .box");
    for (const el of [...box.children]) {
      const keep = el.classList.contains("mspark") || (el.tagName === "H4" && /^最近 \d+ 場/.test(el.textContent.trim())) || el.querySelector("table.log") || el.matches("table.log");
      if (!keep) el.style.display = "none";
    }
    document.querySelector("#modal .close").style.display = "none";
    box.style.padding = "18px 18px 22px"; box.style.background = getComputedStyle(document.body).backgroundColor;
    box.querySelectorAll(".scroll").forEach((e) => { e.style.overflow = "visible"; });
    const sheet = document.querySelector("#modal .sheet"); sheet.style.maxHeight = "none"; sheet.style.overflow = "visible";
  });
  await page.waitForTimeout(400);
  console.log("table rows:", await page.locator("#modal table.log tr").count() - 1);
  await page.locator("#modal .box").screenshot({ path: path.join(OUT, "queen-bars.png") });
  console.log("wrote queen-bars.png");
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
