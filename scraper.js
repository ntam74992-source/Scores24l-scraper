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

function getVietnamTodayAndTomorrowTags() {
  const nowUtc = new Date();
  const vnNow = new Date(nowUtc.getTime() + 7 * 60 * 60 * 1000);
  const vnTomorrow = new Date(vnNow.getTime() + 24 * 60 * 60 * 1000);

  const fmt = (d) => {
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    return dd + "." + mm;
  };

  return {
    todayTag: fmt(vnNow),
    tomorrowTag: fmt(vnTomorrow)
  };
}

async function dismissPopups(page) {
  try {
    await page.keyboard.press("Escape").catch(() => {});
    const closeBtns = page.locator('button[aria-label="Close"], div[role="dialog"] button, button:has-text("×"), button:has-text("✕")');
    const count = await closeBtns.count();
    for (let i = 0; i < Math.min(count, 3); i++) {
      await closeBtns.nth(i).click({ timeout: 500 }).catch(() => {});
    }
  } catch (e) {}
}

async function applyLiveFilters(page, sportLabel) {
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
    console.log("  [Bo loc Active - " + sportLabel + "] Mac dinh: " + e1.message);
  }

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

      labelEl.click();
      return "CLICKED_LABEL";
    });

    console.log("  [Safe Bets only - " + sportLabel + " (LIVE)] Trang thai: " + toggled);
    if (toggled.startsWith("CLICKED")) {
      await page.waitForTimeout(1800);
    }
  } catch (e2) {
    console.log("  [Safe Bets only - " + sportLabel + "] Canh bao: " + e2.message);
  }
}

async function scrapeSportPage(page, sportConfig, isLiveMode, dateTags) {
  const targetUrl = isLiveMode ? sportConfig.liveUrl : sportConfig.upcomingUrl;
  const modeTag = isLiveMode ? "LIVE" : "UPCOMING";
  console.log("Dang quet [" + modeTag + "] mon: " + sportConfig.label + " (" + targetUrl + ")");

  await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForSelector("img[alt]", { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(2000);
  await dismissPopups(page);

  if (isLiveMode) {
    await applyLiveFilters(page, sportConfig.label);
  }

  for (let clickIdx = 0; clickIdx < 2; clickIdx++) {
    const showMoreBtn = await page.$('button:has-text("Show more"), a:has-text("Show more")');
    if (showMoreBtn) {
      await showMoreBtn.click().catch(() => {});
      await page.waitForTimeout(1000);
    } else {
      break;
    }
  }

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(800);

  const items = await page.evaluate(({ cfg, isLive, dTags }) => {
    const results = [];
    const betKeywordsLower = [
      "to win", "won", "lost", "total", "corners", "both teams", "handicap",
      "over", "under", "double chance", "win (inc. ot)", "1st half", "2nd half",
      "points", "games", "sets", "goals", "draw"
    ];

    const ignoreExactTexts = [
      "halftime", "half time", "ended", "interrupted", "postponed",
      "live", "not started", "show more", "overtime", "penalties", "on pen.",
      "safe bets only", "active", "pre-match", "match result", "trends"
    ];

    const finishedStatuses = [
      "ended", "finished", "ft", "aet", "after penalties",
      "postponed", "canceled", "cancelled", "interrupted"
    ];

    const allCards = Array.from(document.querySelectorAll("div")).filter((el) => {
      const txt = el.innerText || "";
      const lowTxt = txt.toLowerCase();
      const hasKeyword = betKeywordsLower.some((kw) => lowTxt.indexOf(kw) !== -1);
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

      if (lines.length < 4) return;

      let matchLink = isLive ? cfg.liveUrl : cfg.upcomingUrl;
      const anchors = Array.from(block.querySelectorAll("a[href]"));
      for (let a = 0; a < anchors.length; a++) {
        const href = anchors[a].getAttribute("href") || "";
        if (
          href &&
          href.indexOf("/trends/") === -1 &&
          (href.indexOf("/soccer/") !== -1 ||
            href.indexOf("/basketball/") !== -1 ||
            href.indexOf("/tennis/") !== -1 ||
            href.indexOf("/match") !== -1)
        ) {
          matchLink = href.startsWith("http") ? href : ("https://scores24.live" + href);
          break;
        }
      }

      let status = lines[0] || (isLive ? "LIVE" : "");
      let leagueStartIndex = 1;

      if (isLive) {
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

        const statusLower = status.toLowerCase().trim();
        if (finishedStatuses.some((st) => statusLower === st || statusLower.startsWith(st))) return;
        if (statusLower === "not started") return;
      } else {
        // LUONG UPCOMING: Tim dinh dang "HH:mm • DD.MM" (VD: "03:30 • 28.12") hoac "HH:mm"
        let matchedTime = "";
        let matchedDate = "";

        for (let tIdx = 0; tIdx < Math.min(lines.length, 8); tIdx++) {
          const candLine = lines[tIdx];
          const dtMatch = candLine.match(/(\d{1,2}:\d{2})\s*[•·|-]?\s*(\d{2}\.\d{2})?/);
          if (dtMatch) {
            matchedTime = dtMatch[1];
            matchedDate = dtMatch[2] || "";
            break;
          }
        }

        if (!matchedTime) return;

        // Kiem tra ngay: Lay toan bo tran Hom nay + rang sang Ngay mai (00:00 -> 06:30)
        if (matchedDate) {
          const isToday = (matchedDate === dTags.todayTag);
          const isEarlyTomorrow = (matchedDate === dTags.tomorrowTag && matchedTime <= "06:30");
          if (!isToday && !isEarlyTomorrow) return;
          status = matchedTime + " (" + matchedDate + ")";
        } else {
          status = matchedTime;
        }
        leagueStartIndex = 0;
      }

      const formattedStatus = isLive ? ("1. LIVE | " + status) : ("2. Sắp đá | " + status);

      // Trich xuat Quoc gia & Giai dau
      let countryLeague = cfg.defaultTag;
      const headerCandidate = lines.slice(0, 4).join(" ");
      if (headerCandidate.indexOf("•") !== -1 && !/^\d{1,2}:\d{2}\s*•/.test(headerCandidate)) {
        const parts = headerCandidate.split("•").map((p) => p.trim()).filter(Boolean);
        if (parts.length >= 2) {
          countryLeague = parts.slice(1).join(" - ");
        }
      } else if (isLive && lines[leagueStartIndex] && lines[leagueStartIndex].length < 45) {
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
let scoreAndStats = isLive ? "0 - 0" : "Chưa đá";
if (isLive) {
const firstBetIdx = lines.findIndex((l) => {
const low = l.toLowerCase();
if (ignoreExactTexts.indexOf(low) !== -1) return false;
return betKeywordsLower.some((kw) => low.indexOf(kw) !== -1) && l.length < 80;
});
const scoreZoneLines = firstBetIdx > 0 ? lines.slice(0, firstBetIdx) : lines.slice(0, 14);
const scoreNums = scoreZoneLines.filter((l) => /^\d{1,3}$/.test(l));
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
const extraStatLine = lines.find((l) => /^\d+:\d+\s*\d+:\d+$/.test(l));
if (extraStatLine) {
scoreAndStats += " | Chỉ số: " + extraStatLine;
}
}
const seenBetsInMatch = new Set();
for (let idx = 0; idx < lines.length; idx++) {
const line = lines[idx];
const lowerLine = line.toLowerCase();
if (ignoreExactTexts.indexOf(lowerLine) !== -1) continue;
// Bo qua ten tran dau bi bat nham la keo
if (line.indexOf(homeTeam + " - " + awayTeam) !== -1 || line.indexOf(homeTeam + " vs " + awayTeam) !== -1) continue;
const isBetLine = betKeywordsLower.some((kw) => lowerLine.indexOf(kw) !== -1) && line.length >= 5 && line.length < 85;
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
// Lay dong thong ke/trigger phia sau hoac phia truoc dong keo
const nextLine = (idx + 1 < lines.length) ? lines[idx + 1] : "";
const prevLine = (idx > 0) ? lines[idx - 1] : "";
let triggerText = "-";
if (nextLine && nextLine.toLowerCase().indexOf("in ") !== -1 && nextLine.length > 8) {
triggerText = nextLine;
} else if (
prevLine.length > 10 &&
ignoreExactTexts.indexOf(prevLine.toLowerCase()) === -1 &&
!/^(\d+(.\d+)?|[+-]\d{3})$/.test(prevLine) &&
prevLine.indexOf(homeTeam) === -1
) {
triggerText = prevLine;
}
results.push({
sport: cfg.sportKey,
countryLeague: countryLeague,
status: formattedStatus,
homeTeam: homeTeam,
awayTeam: awayTeam,
scoreAndStats: scoreAndStats,
triggerText: triggerText,
betPick: line,
rawOdds: rawOdds,
matchLink: matchLink,
isLive: isLive
});
}
});
return results;
}, { cfg: sportConfig, isLive: isLiveMode, dTags: dateTags });
let formattedItems = items
.map((it) => {
const decimalOdds = convertAmericanToDecimal(it.rawOdds);
if (!decimalOdds) return null;
// Luong UPCOMING: Chi giu keo co ty le Odds chuan an toan 1.25 - 2.20
if (!it.isLive) {
const oddNum = parseFloat(decimalOdds);
if (isNaN(oddNum) || oddNum < 1.25 || oddNum > 2.20) {
return null;
}
}
const stateBadge = it.isLive ? "Đang chạy ⏳" : "Sắp đá 🕒";
return {
sport: it.sport,
countryLeague: it.countryLeague,
status: it.status,
homeTeam: it.homeTeam,
awayTeam: it.awayTeam,
scoreAndStats: it.scoreAndStats,
triggerText: it.triggerText,
betPick: it.betPick,
oddsAndResult: decimalOdds + " | " + stateBadge,
matchLink: it.matchLink
};
})
.filter(Boolean);
// Gioi han toi da 20 keo UPCOMING gan nhat cho moi mon de luon gon gang & biet khung gio trong
if (!isLiveMode && formattedItems.length > 20) {
formattedItems = formattedItems.slice(0, 20);
}
console.log(" -> Thu duoc " + formattedItems.length + " keo [" + modeTag + "] cho mon " + sportConfig.label);
return formattedItems;
}
async function runAllSportsScraper() {
if (!WEBAPP_URL || !SECRET_TOKEN) {
console.error("Thieu bien moi truong GAS_WEBAPP_URL hoac GAS_SECRET!");
process.exit(1);
}
const dateTags = getVietnamTodayAndTomorrowTags();
console.log("Khung ngay quet (GMT+7): Hom nay = " + dateTags.todayTag + " | Rang sang mai = " + dateTags.tomorrowTag + " (<= 06:30)");
const host = ["scores24", "live"].join(".");
const liveBase = "https://" + host + "/en/trends/live/";
const upcomingBase = "https://" + host + "/en/trends/";
const sportsList = [
{ sportKey: "soccer", label: "Soccer", defaultTag: "SOCCER", periodPrefix: "H", liveUrl: liveBase + "soccer", upcomingUrl: upcomingBase + "soccer" },
{ sportKey: "basketball", label: "Basketball", defaultTag: "BASKETBALL", periodPrefix: "Q", liveUrl: liveBase + "basketball", upcomingUrl: upcomingBase + "basketball" },
{ sportKey: "tennis", label: "Tennis", defaultTag: "TENNIS", periodPrefix: "S", liveUrl: liveBase + "tennis", upcomingUrl: upcomingBase + "tennis" }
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
const seenDedupeKeys = new Set();
// 1. Quet toan bo keo LIVE truoc (uu tien)
for (let i = 0; i < sportsList.length; i++) {
try {
const liveItems = await scrapeSportPage(page, sportsList[i], true, dateTags);
liveItems.forEach((it) => {
const dKey = (it.sport + "|" + it.homeTeam + "|" + it.awayTeam + "|" + it.betPick).toLowerCase();
if (!seenDedupeKeys.has(dKey)) {
seenDedupeKeys.add(dKey);
allMatches.push(it);
}
});
} catch (sportErr) {
console.log("Canh bao khi quet LIVE " + sportsList[i].label + ": " + sportErr.message);
}
}
// 2. Quet tiep keo UPCOMING (Hom nay + Rang sang mai <= 06:30, toi da 20 keo/mon)
for (let j = 0; j < sportsList.length; j++) {
try {
const upItems = await scrapeSportPage(page, sportsList[j], false, dateTags);
upItems.forEach((it) => {
const dKey = (it.sport + "|" + it.homeTeam + "|" + it.awayTeam + "|" + it.betPick).toLowerCase();
if (!seenDedupeKeys.has(dKey)) {
seenDedupeKeys.add(dKey);
allMatches.push(it);
}
});
} catch (upErr) {
console.log("Canh bao khi quet UPCOMING " + sportsList[j].label + ": " + upErr.message);
}
}
console.log("Tong cong tat ca 3 mon (LIVE + UPCOMING): " + allMatches.length + " keo sach.");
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
