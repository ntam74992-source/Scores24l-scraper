const { chromium } = require("playwright");

const WEBAPP_URL = process.env.GAS_WEBAPP_URL;
const SECRET_TOKEN = process.env.GAS_SECRET;

async function runScores24Scraper() {
  if (!WEBAPP_URL || !SECRET_TOKEN) {
    console.error("Thieu bien moi truong GAS_WEBAPP_URL hoac GAS_SECRET!");
    process.exit(1);
  }

  const proto = "https://";
  const host = ["scores24", "live"].join(".");
  const path = "/en/trends/live/soccer";
  const targetUrl = proto + host + path;

  console.log("Dang khoi dong trinh duyet Chromium cào Scores24 Live Trends...");
  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
  });

  try {
    const context = await browser.newContext({
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      viewport: { width: 1366, height: 900 },
      locale: "en-US"
    });

    const page = await context.newPage();
    console.log("Dang truy cap trang Scores24 Live Trends...");
    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForTimeout(3000);

    // Bam mo rong tat ca nut "Show more" (neu co) de lay du tran
    for (let clickIdx = 0; clickIdx < 3; clickIdx++) {
      const showMoreBtn = await page.$('button:has-text("Show more"), a:has-text("Show more")');
      if (showMoreBtn) {
        await showMoreBtn.click().catch(() => {});
        await page.waitForTimeout(1500);
      } else {
        break;
      }
    }

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(1500);

    const parsedBets = await page.evaluate((baseUrl) => {
      const results = [];
      // Tim cac khoi tran dau chua thong tin trang thai & ten doi
      const allCards = Array.from(document.querySelectorAll("div")).filter((el) => {
        const txt = el.innerText || "";
        return (
          txt.indexOf("to Win") !== -1 ||
          txt.indexOf("Total") !== -1 ||
          txt.indexOf("Corners") !== -1 ||
          txt.indexOf("Both Teams") !== -1 ||
          txt.indexOf("Handicap") !== -1
        ) && el.querySelectorAll("img").length >= 2 && el.innerText.length < 1500;
      });

      // Loc lay cac the cha bao tron tung tran dau doc lap (khong long nhau)
      const matchBlocks = allCards.filter((el) => {
        return !allCards.some((other) => other !== el && other.contains(el));
      });

      matchBlocks.forEach((block) => {
        const lines = block.innerText
          .split("\n")
          .map((s) => s.trim())
          .filter((s) => s.length > 0);

        if (lines.length < 5) return;

        // Lay link tran con neu co the <a> tro toi /matches/ hoac /soccer/
        let matchLink = baseUrl;
        const anchors = Array.from(block.querySelectorAll("a[href]"));
        for (let a = 0; a < anchors.length; a++) {
          const href = anchors[a].getAttribute("href") || "";
          if (href && href.indexOf("/trends/live") === -1 && (href.indexOf("/soccer/") !== -1 || href.indexOf("/match") !== -1)) {
            matchLink = href.startsWith("http") ? href : ("https://scores24.live" + href);
            break;
          }
        }

        // Dong dau thuong la Trang thai + Quoc gia + Giai dau (VD: H1, 45+1' • Ethiopia • ESL)
        const headerLine = lines[0] || "";
        let status = "LIVE";
        let countryLeague = "SOCCER";

        if (headerLine.indexOf("•") !== -1) {
          const hParts = headerLine.split("•").map((p) => p.trim());
          status = hParts[0] || "LIVE";
          countryLeague = hParts.slice(1).join(" - ") || "SOCCER";
        } else {
          status = headerLine;
          if (lines[1] && lines[1].length < 40) {
            countryLeague = lines[1];
          }
        }

        // Tim 2 ten doi bong gan logo (the img)
        const teamNames = [];
        const imgs = block.querySelectorAll("img[alt]");
        imgs.forEach((img) => {
          const alt = (img.getAttribute("alt") || "").trim();
          if (alt && alt !== "en" && alt.length > 1 && teamNames.indexOf(alt) === -1) {
            teamNames.push(alt);
          }
        });

        const homeTeam = teamNames[0] || "";
        const awayTeam = teamNames[1] || "";
        if (!homeTeam || !awayTeam) return;

        // Trich xuat cac so ty so (cac dong chi gom chu so ngan 1-2 ky tu)
        const scoreNums = lines.filter((l) => /^\d{1,2}$/.test(l));
        let scoreAndStats = "0 - 0";
        if (scoreNums.length >= 2) {
          const halfLen = Math.floor(scoreNums.length / 2);
          const homeScores = scoreNums.slice(0, halfLen);
          const awayScores = scoreNums.slice(halfLen);
          const mainScore = homeScores[0] + " - " + awayScores[0];
          const periodList = [];
          for (let p = 1; p < homeScores.length; p++) {
            periodList.push("H" + p + ": " + homeScores[p] + "-" + awayScores[p]);
          }
          scoreAndStats = periodList.length > 0 ? (mainScore + " [" + periodList.join(", ") + "]") : mainScore;
        }

        // Tim chi so phu nhu goc/the (VD: 3:3 (2:0))
        const extraStatLine = lines.find((l) => /^\d+:\d+\s*\(\d+:\d+\)$/.test(l));
        if (extraStatLine) {
          scoreAndStats += " | Chỉ số: " + extraStatLine;
        }

        // Tim cac dong keo goi y & dieu kien kich hoat + odds thap phan (VD: 1.44, 1.81)
        const betKeywords = ["to Win", "Total", "Corners", "Both Teams", "Handicap", "Over", "Under", "Double Chance"];
        for (let idx = 0; idx < lines.length; idx++) {
          const line = lines[idx];
          const isBetLine = betKeywords.some((kw) => line.indexOf(kw) !== -1) && line.length < 70;
          if (!isBetLine) continue;

          // Tranh trung lap neu 1 keo bi lap 2 dong lien tiep
          if (idx > 0 && lines[idx - 1] === line) continue;

          const triggerText = (idx > 0 && lines[idx - 1].length > 10 && !/^\d+(\.\d+)?$/.test(lines[idx - 1]))
            ? lines[idx - 1]
            : "-";

          // Tim ty le Odds ngay sau dong keo (VD: 1.44 hoac -133)
          let oddsVal = "-";
          for (let k = idx + 1; k <= idx + 3 && k < lines.length; k++) {
            if (/^(\d+\.\d{2}|[+-]\d{3})$/.test(lines[k])) {
              oddsVal = lines[k];
              break;
            }
          }

          let resultTag = status === "Ended" ? "Đã kết thúc" : "Đang chạy ⏳";
          const oddsAndResult = oddsVal + " | " + resultTag;

          results.push({
            countryLeague: countryLeague,
            status: status,
            homeTeam: homeTeam,
            awayTeam: awayTeam,
            scoreAndStats: scoreAndStats,
            triggerText: triggerText,
            betPick: line,
            oddsAndResult: oddsAndResult,
            matchLink: matchLink
          });
        }
      });

      return results;
    }, targetUrl);

    console.log("Da boc tach duoc tong cong: " + parsedBets.length + " keo Live Trends tu Scores24.");

    if (parsedBets.length === 0) {
      console.log("Khong co keo nao de gui ve Google Sheets.");
      return;
    }

    const response = await fetch(WEBAPP_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: SECRET_TOKEN,
        source: "scores24_trends",
        matches: parsedBets
      })
    });

    const resText = await response.text();
    console.log("Phan hoi tu Google Apps Script: " + resText);
  } finally {
    await browser.close();
  }
}

runScores24Scraper().catch((err) => {
  console.error("Loi nghiem trong:", err);
  process.exit(1);
});
