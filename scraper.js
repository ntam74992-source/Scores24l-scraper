const { chromium } = require("playwright");

const WEBAPP_URL = process.env.GAS_WEBAPP_URL;
const SECRET_TOKEN = process.env.GAS_SECRET;

function convertAmericanToDecimal(rawOdds) {
  const txt = String(rawOdds || "").trim();
  if (/^\d+\.\d{2}$/.test(txt)) return txt;

  const num = parseInt(txt, 10);
  if (isNaN(num) || num === 0) return "";

  if (num > 0) {
    return (1 + num / 100).toFixed(2);
  } else {
    return (1 + 100 / Math.abs(num)).toFixed(2);
  }
}

async function applyLiveSafeFilters(page, sportLabel) {
  // 1. Dam bao bo loc trang thai dang chon "Active"
  try {
    const activeDropdown = page.locator('button:has-text("Active"), div[role="button"]:has-text("Active")').first();
    if ((await activeDropdown.count()) === 0) {
      const firstFilterBtn = page.locator('button:has-text("All"), button:has-text("Ended"), div[role="button"]:has-text("All")').first();
      if ((await firstFilterBtn.count()) > 0) {
        await firstFilterBtn.click().catch(() => {});
        await page.waitForTimeout(600);
        const activeOption = page.locator('text="Active"').first();
        if ((await activeOption.count()) > 0) {
          await activeOption.click().catch(() => {});
          await page.waitForTimeout(1000);
        }
      }
    }
  } catch (e1) {
    console.log("  [Bo loc Active - " + sportLabel + "] Mac dinh hoac khong can doi: " + e1.message);
  }

  // 2. Tu dong bat xanh cong tac "Safe Bets only"
  try {
    const toggled = await page.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
      let labelEl = null;
      let node;
      while ((node = walker.nextNode())) {
        if (node.nodeValue && node.nodeValue.trim().toLowerCase() === "safe bets only") {
          labelEl = node.parentElement;
          break;
        }
      }
      if (!labelEl) return "NOT_FOUND";

      // Tim container chua chu "Safe Bets only" va nut gat ben canh
      let container = labelEl;
      for (let up = 0; up < 4; up++) {
        if (!container.parentElement) break;
        container = container.parentElement;
        const switchInput = container.querySelector('input[type="checkbox"]');
        const switchRole = container.querySelector('[role="switch"]');

        if (switchInput) {
          if (!switchInput.checked) {
            switchInput.click();
            return "CLICKED_INPUT";
          }
          return "ALREADY_ON";
        }
        if (switchRole) {
          const ariaChecked = switchRole.getAttribute("aria-checked");
          if (ariaChecked !== "true") {
            switchRole.click();
            return "CLICKED_ROLE_SWITCH";
          }
          return "ALREADY_ON";
        }
      }

      // Du phong: click truc tiep vao khoi chua nhan "Safe Bets only"
      labelEl.click();
      return "CLICKED_LABEL";
    });

    console.log("  [Safe Bets only - " + sportLabel + "] Trang thai: " + toggled);
    if (toggled.startsWith("CLICKED")) {
      await page.waitForTimeout(1800);
    }
  } catch (e2) {
    console.log("  [Safe Bets only - " + sportLabel + "] Canh bao: " + e2.message);
  }
}

async function scrapeSportPage(page, sportConfig) {
  console.log("Dang quet mon: " + sportConfig.label + " (" + sportConfig.url + ")");
  await page.goto(sportConfig.url, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForTimeout(3500);

  // Ap dung 2 bo loc: Active + Bat xanh Safe Bets only
  await applyLiveSafeFilters(page, sportConfig.label);

  for (let clickIdx = 0; clickIdx < 2; clickIdx++) {
    const showMoreBtn = await page.$('button:has-text("Show more"), a:has-text("Show more")');
    if (showMoreBtn) {
      await showMoreBtn.click().catch(() => {});
      await page.waitForTimeout(1200);
    } else {
      break;
    }
  }

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(1000);

  const items = await page.evaluate((cfg) => {
    const results = [];
    const betKeywords = [
      "to Win", "Total", "Corners", "Both Teams", "Handicap",
      "Over", "Under", "Double Chance", "Win (inc. OT)", "1st half", "2nd half"
    ];

    const ignoreExactTexts = [
      "halftime", "half time", "ended", "interrupted", "postponed",
      "live", "not started", "show more", "overtime", "penalties", "on pen.",
      "safe bets only", "active"
    ];

    const finishedOrNotLiveStatuses = [
      "ended", "finished", "ft", "aet", "after penalties",
      "not started", "postponed", "canceled", "cancelled", "interrupted"
    ];

    const allCards = Array.from(document.querySelectorAll("div")).filter((el) => {
      const txt = el.innerText || "";
      const hasKeyword = betKeywords.some((kw) => txt.indexOf(kw) !== -1);
      return hasKeyword && el.querySelectorAll("img").length >= 2 && txt.length < 1800;
    });

    const matchBlocks = allCards.filter((el) => {
      return !allCards.some((other) => other !== el && other.contains(el));
    });

    matchBlocks.forEach((block) => {
      const lines = block.innerText
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);

      if (lines.length < 5) return;

      // Trich xuat link tran con neu co
      let matchLink = cfg.url;
      const anchors = Array.from(block.querySelectorAll("a[href]"));
      for (let a = 0; a < anchors.length; a++) {
        const href = anchors[a].getAttribute("href") || "";
        if (
          href &&
          href.indexOf("/trends/live") === -1 &&
          (href.indexOf("/soccer/") !== -1 ||
            href.indexOf("/basketball/") !== -1 ||
            href.indexOf("/tennis/") !== -1 ||
            href.indexOf("/match") !== -1)
        ) {
          matchLink = href.startsWith("http") ? href : ("https://scores24.live" + href);
          break;
        }
      }

      // Gop chuan Trang thai Live (VD: "H2," + "56'" -> "H2, 56'")
      let status = lines[0] || "LIVE";
      let leagueStartIndex = 1;

      if (
        status.endsWith(",") &&
        lines[1] &&
        (/^(\d{1,3}(\+\d+)?'|OT|ET|\d{2}:\d{2})$/.test(lines[1]) || lines[1].length <= 8)
      ) {
        status = status + " " + lines[1];
        leagueStartIndex = 2;
      } else if (
        /^(H1|H2|1Q|2Q|3Q|4Q|Set \d|Game \d|S\d|P1|P2|P3)$/i.test(status) &&
        lines[1] &&
        /^(\d{1,3}(\+\d+)?'|\d{1,2}:\d{2})$/.test(lines[1])
      ) {
        status = status + ", " + lines[1];
        leagueStartIndex = 2;
      }

      // CHI LAY CAC TRAN DANG DA (Loai bo tran da ket thuc hoac chua bat dau)
      const statusLower = status.toLowerCase().trim();
      if (finishedOrNotLiveStatuses.some((st) => statusLower === st || statusLower.startsWith(st))) {
        return;
      }

      // Trich xuat Quoc gia & Giai dau
      let countryLeague = cfg.defaultTag;
      const headerCandidate = lines.slice(0, leagueStartIndex + 2).join(" ");
      if (headerCandidate.indexOf("•") !== -1) {
        const parts = headerCandidate.split("•").map((p) => p.trim()).filter(Boolean);
        if (parts.length >= 2) {
          countryLeague = parts.slice(1).join(" - ");
        }
      } else if (lines[leagueStartIndex] && lines[leagueStartIndex].length < 45) {
        const l1 = lines[leagueStartIndex];
        const l2 = (lines[leagueStartIndex + 1] && lines[leagueStartIndex + 1].length < 45) ? lines[leagueStartIndex + 1] : "";
        if (l2 && l2 !== l1 && !/^\d+$/.test(l2)) {
          countryLeague = l1 + " - " + l2;
        } else {
          countryLeague = l1;
        }
      }

      // Lay ten 2 doi / VDV tu the img[alt]
      const teamNames = [];
      const imgs = block.querySelectorAll("img[alt]");
      imgs.forEach((img) => {
        const alt = (img.getAttribute("alt") || "").trim();
        if (alt && alt !== "en" && alt !== "Empty" && alt.length > 1 && teamNames.indexOf(alt) === -1) {
          teamNames.push(alt);
        }
      });

      const homeTeam = teamNames[0] || "";
      const awayTeam = teamNames[1] || "";
      if (!homeTeam || !awayTeam) return;

      // Tach rieng cum so ty so nam o phan dau the tran dau
      const firstBetIdx = lines.findIndex((l) => {
        const low = l.toLowerCase();
        if (ignoreExactTexts.indexOf(low) !== -1) return false;
        return betKeywords.some((kw) => l.indexOf(kw) !== -1) && l.length < 80;
      });

      const scoreZoneLines = firstBetIdx > 0 ? lines.slice(0, firstBetIdx) : lines.slice(0, 14);
      const scoreNums = scoreZoneLines.filter((l) => /^\d{1,3}$/.test(l));

      let scoreAndStats = "0 - 0";
      if (scoreNums.length >= 2 && scoreNums.length % 2 === 0) {
        const halfLen = scoreNums.length / 2;
        const homeScores = scoreNums.slice(0, halfLen);
        const awayScores = scoreNums.slice(halfLen);
        const mainScore = homeScores[0] + " - " + awayScores[0];
        const periodList = [];
        for (let p = 1; p < homeScores.length; p++) {
          periodList.push(cfg.periodPrefix + p + ": " + homeScores[p] + "-" + awayScores[p]);
        }
        scoreAndStats = periodList.length > 0 ? (mainScore + " [" + periodList.join(", ") + "]") : mainScore;
      } else if (scoreNums.length >= 2) {
        scoreAndStats = scoreNums[0] + " - " + scoreNums[1];
      }

      const extraStatLine = lines.find((l) => /^\d+:\d+\s*\(\d+:\d+\)$/.test(l));
      if (extraStatLine) {
        scoreAndStats += " | Chỉ số: " + extraStatLine;
      }

      // Loc cac keo goi y chuan xac (bat buoc co Odds hop le di kem)
      const seenBetsInMatch = new Set();
      for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx];
        const lowerLine = line.toLowerCase();

        if (ignoreExactTexts.indexOf(lowerLine) !== -1) continue;
        const isBetLine = betKeywords.some((kw) => line.indexOf(kw) !== -1) && line.length >= 6 && line.length < 80;
        if (!isBetLine) continue;

        if (line.endsWith(".")) continue;
if (seenBetsInMatch.has(line)) continue;
let rawOdds = "";
for (let k = idx + 1; k <= idx + 3 && k < lines.length; k++) {
if (/^(\d+.\d{2}|[+-]\d{3})$/.test(lines[k])) {
rawOdds = lines[k];
break;
}
}
if (!rawOdds) continue;
seenBetsInMatch.add(line);
const prevLine = idx > 0 ? lines[idx - 1] : "";
const triggerText = (
prevLine.length > 10 &&
ignoreExactTexts.indexOf(prevLine.toLowerCase()) === -1 &&
!/^(\d+(.\d+)?|[+-]\d{3})$/.test(prevLine)
) ? prevLine : "-";
results.push({
sport: cfg.sportKey,
countryLeague: countryLeague,
status: status,
homeTeam: homeTeam,
awayTeam: awayTeam,
scoreAndStats: scoreAndStats,
triggerText: triggerText,
betPick: line,
rawOdds: rawOdds,
matchLink: matchLink
});
}
});
return results;
}, sportConfig);
const formattedItems = items
.map((it) => {
const decimalOdds = convertAmericanToDecimal(it.rawOdds);
if (!decimalOdds) return null;
return {
sport: it.sport,
countryLeague: it.countryLeague,
status: it.status,
homeTeam: it.homeTeam,
awayTeam: it.awayTeam,
scoreAndStats: it.scoreAndStats,
triggerText: it.triggerText,
betPick: it.betPick,
oddsAndResult: decimalOdds + " | Đang chạy ⏳",
matchLink: it.matchLink
};
})
.filter(Boolean);
console.log(" -> Thu duoc " + formattedItems.length + " keo Safe Bets dang da cho mon " + sportConfig.label);
return formattedItems;
}
async function runAllSportsScraper() {
if (!WEBAPP_URL || !SECRET_TOKEN) {
console.error("Thieu bien moi truong GAS_WEBAPP_URL hoac GAS_SECRET!");
process.exit(1);
}
const host = ["scores24", "live"].join(".");
const base = "https://" + host + "/en/trends/live/";
const sportsList = [
{ sportKey: "soccer", label: "Soccer", defaultTag: "SOCCER", periodPrefix: "H", url: base + "soccer" },
{ sportKey: "basketball", label: "Basketball", defaultTag: "BASKETBALL", periodPrefix: "Q", url: base + "basketball" },
{ sportKey: "tennis", label: "Tennis", defaultTag: "TENNIS", periodPrefix: "S", url: base + "tennis" }
];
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
let allMatches = [];
for (let i = 0; i < sportsList.length; i++) {
try {
const sportItems = await scrapeSportPage(page, sportsList[i]);
allMatches = allMatches.concat(sportItems);
} catch (sportErr) {
console.log("Canh bao khi quet " + sportsList[i].label + ": " + sportErr.message);
}
}
console.log("Tong cong tat ca 3 mon: " + allMatches.length + " keo Safe Bets Live.");
if (allMatches.length === 0) {
console.log("Khong co keo Safe Bets nao dang da de gui ve Google Sheets.");
return;
}
const response = await fetch(WEBAPP_URL, {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({
secret: SECRET_TOKEN,
source: "scores24_trends",
matches: allMatches
})
});
const resText = await response.text();
console.log("Phan hoi tu Google Apps Script: " + resText);
} finally {
await browser.close();
}
}
runAllSportsScraper().catch((err) => {
console.error("Loi nghiem trong:", err);
process.exit(1);
});
