const { connect } = require("puppeteer-real-browser");

const WEBAPP_URL = process.env.GAS_WEBAPP_URL;
const SECRET_TOKEN = process.env.GAS_SECRET;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runScraper() {
  if (!WEBAPP_URL || !SECRET_TOKEN) {
    console.error("Thieu bien moi truong GAS_WEBAPP_URL hoac GAS_SECRET!");
    process.exit(1);
  }

  const proto = "https://";
  const host = ["www", "forebet", "com"].join(".");
  const path = "/en/basketball/predictions-today";
  const targetUrl = proto + host + path;

  console.log("Dang khoi dong trinh duyet that (Real Browser + Turnstile Bypass)...");
  const { browser, page } = await connect({
    headless: false,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
    customConfig: {},
    turnstile: true,
    connectOption: { defaultViewport: { width: 1366, height: 768 } },
    disableXvfb: true,
    ignoreAllFlags: false
  });

  try {
    console.log("Dang truy cap trang Forebet Basketball...");
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 60000 });

    // Cho tu dong giai Cloudflare Turnstile (toi da 35 giay)
    let passed = false;
    for (let attempt = 1; attempt <= 7; attempt++) {
      await sleep(5000);
      const title = await page.title();
      console.log("Lan kiem tra " + attempt + "/7 - Tieu de trang: " + title);

      if (title && title.indexOf("Just a moment") === -1 && title.indexOf("Attention Required") === -1) {
        passed = true;
        break;
      }
    }

    if (!passed) {
      console.log("Canh bao: Cloudflare van giu o man hinh cho sau 35 giay.");
    }

    await page.waitForSelector(".rcnt, .tr_0, .tr_1", { timeout: 20000 }).catch(() => {
      console.log("Khong tim thay bo chon bang tran dau (.rcnt).");
    });

    await page.evaluate(() => window.scrollBy(0, 800));
    await sleep(2000);

    const matches = await page.evaluate(() => {
      const results = [];
      const rows = document.querySelectorAll("div.rcnt, tr.tr_0, tr.tr_1");

      rows.forEach((row) => {
        const getText = (sel) => {
          const el = row.querySelector(sel);
          return el ? el.innerText.replace(/\s+/g, " ").trim() : "";
        };

        let homeTeam = getText(".homeTeam span") || getText(".homeTeam");
        let awayTeam = getText(".awayTeam span") || getText(".awayTeam");

        if (!homeTeam || !awayTeam) {
          const links = row.querySelectorAll("a.tnmscn, .tnms a");
          if (links.length >= 2) {
            homeTeam = links[0].innerText.replace(/\s+/g, " ").trim();
            awayTeam = links[1].innerText.replace(/\s+/g, " ").trim();
          }
        }

        if (!homeTeam || !awayTeam || homeTeam === awayTeam) return;

        const league = getText(".shortTag") || getText(".l_code") || "BASKETBALL";
        const dateRaw = getText(".date_bah") || getText("time");
        const timeMatch = dateRaw.match(/([0-1]?[0-9]|2[0-3]):([0-5][0-9])/);
        const rawTime = timeMatch ? timeMatch[0] : "";

        let prob1 = "";
        let prob2 = "";
        const probNodes = row.querySelectorAll(".fprc span, .fprc div");
        if (probNodes.length >= 2) {
          prob1 = probNodes[0].innerText.trim();
          prob2 = probNodes[1].innerText.trim();
        } else {
          const fprcText = getText(".fprc");
          const nums = fprcText.match(/\d+/g);
          if (nums && nums.length >= 2) {
            prob1 = nums[0];
            prob2 = nums[1];
          }
        }

        const predPick = getText(".forepr span") || getText(".forepr") || "N/A";
        const exactRaw = getText(".ex_sc");
        const exNums = exactRaw.match(/\d+/g);
        const correctScore = (exNums && exNums.length >= 2)
          ? (exNums[0] + " - " + exNums[1])
          : (exactRaw || "N/A");

        const avgPoints = getText(".avg_sc") || "N/A";
        const coef = getText(".haodd span") || getText(".haodd") || "-";

        const quarterRaw = getText(".l_scr_q") || getText(".q_sc") || getText(".pr_q");
        const liveScoreRaw = getText(".l_scr") || getText(".scr_live");
        let liveInfo = "Chưa đá";
        if (liveScoreRaw || quarterRaw) {
          liveInfo = [liveScoreRaw, quarterRaw ? ("[" + quarterRaw + "]") : ""].join(" ").trim();
        }

        results.push({
          league: league,
          rawTime: rawTime,
          homeTeam: homeTeam,
          awayTeam: awayTeam,
          predPick: predPick,
          prob1: prob1,
          prob2: prob2,
          correctScore: correctScore,
          avgPoints: avgPoints,
          coef: coef,
          liveInfo: liveInfo
        });
      });

      return results;
    });

    console.log("Da boc tach duoc tong cong: " + matches.length + " tran dau.");

    if (matches.length === 0) {
      console.log("Khong co tran nao de gui ve Google Sheets.");
      return;
    }

    const response = await fetch(WEBAPP_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: SECRET_TOKEN,
        matches: matches
      })
    });

    const resText = await response.text();
    console.log("Phan hoi tu Google Apps Script: " + resText);
  } finally {
    await browser.close();
  }
}

runScraper().catch((err) => {
  console.error("Loi nghiem trong:", err);
  process.exit(1);
});
