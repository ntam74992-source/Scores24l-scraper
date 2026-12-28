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

  const monthsEn = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

  const fmtDot = (d) => {
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    return dd + "." + mm;
  };

  const fmtText = (d) => {
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const mon = monthsEn.at(d.getUTCMonth());
    return dd + " " + mon;
  };

  return {
    todayDot: fmtDot(vnNow),
    tomorrowDot: fmtDot(vnTomorrow),
    todayText: fmtText(vnNow),
    tomorrowText: fmtText(vnTomorrow)
  };
}

async function dismissPopups(page) {
  try {
    await page.keyboard.press("Escape").catch(() => {});
    const closeBtns = page.locator('button[aria-label="Close"], div[role="dialog"] button, button:has-text("×"), button:has-text("✕")');
    const count = await closeBtns.count();
    for (let i = 0; i < Math.min(count, 4); i++) {
      await closeBtns.nth(i).click({ timeout: 500 }).catch(() => {});
    }
  } catch (e) {}
}

async function switchMainModeTab(page, modeName) {
  // modeName: "Live" hoac "Pre-match"
  try {
    await dismissPopups(page);
    const tabBtn = page.locator('button:has-text("' + modeName + '"), div[role="button"]:has-text("' + modeName + '"), a:has-text("' + modeName + '")').first();
    if ((await tabBtn.count()) > 0) {
      await tabBtn.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(2200);
      console.log("  [Chuyen Tab Chinh] -> " + modeName);
      return true;
    }
  } catch (e) {
    console.log("  [Canh bao Chuyen Tab " + modeName + "]: " + e.message);
  }
  return false;
}

async function switchSportIconTab(page, sportConfig, isLiveMode) {
  await dismissPopups(page);
  const targetSlug = "/" + sportConfig.sportKey;

  // 1. Thu bam truc tiep vao nut/the chua bieu tuong hoac ten mon tren thanh ngang
  try {
    const clicked = await page.evaluate(({ spLabel, spKey, sportPosIndex }) => {
      const targetLow = spLabel.toLowerCase();
      // Tim the a hoac button co href chua /trends/soccer (hoac basketball, tennis)
      const links = Array.from(document.querySelectorAll('a[href*="/trends/"]'));
      for (let i = 0; i < links.length; i++) {
        const href = (links.at(i).getAttribute("href") || "").toLowerCase();
        if (href.endsWith("/" + targetLow) || href.endsWith("/" + targetLow + "/")) {
          links.at(i).click();
          return "CLICKED_HREF";
        }
      }
      // Tim theo aria-label, title hoac alt cua icon
      const icons = Array.from(document.querySelectorAll('[aria-label], [title], img[alt]'));
      for (let j = 0; j < icons.length; j++) {
        const el = icons.at(j);
        const val = (el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt") || "").toLowerCase();
        if (val === targetLow || val.indexOf(targetLow) !== -1) {
          const clickable = el.closest("button, a, div[role='button']") || el;
          clickable.click();
          return "CLICKED_ICON";
        }
      }
      // Bam theo vi tri icon ngay canh nut "All" (Soccer=1, Basketball=2, Tennis=3)
      const allBtns = Array.from(document.querySelectorAll("button, a, div[role='button']"));
      const allTab = allBtns.find((b) => (b.innerText || "").trim() === "All" && b.parentElement);
      if (allTab && allTab.parentElement) {
        const siblings = Array.from(allTab.parentElement.querySelectorAll("button, a, div[role='button']"));
        const allIdx = siblings.indexOf(allTab);
        if (allIdx !== -1 && siblings.at(allIdx + sportPosIndex)) {
          siblings.at(allIdx + sportPosIndex).click();
          return "CLICKED_BAR_INDEX";
        }
      }
      return "NOT_FOUND";
    }, { spLabel: sportConfig.label, spKey: sportConfig.sportKey, sportPosIndex: sportConfig.barIndex });

    if (clicked !== "NOT_FOUND") {
      await page.waitForTimeout(2200);
      if (page.url().toLowerCase().indexOf(targetSlug) !== -1) {
        console.log("  [Chuyen Mon] -> " + sportConfig.label + " (" + clicked + ")");
        return;
      }
    }
  } catch (e) {}

  // 2. Du phong neu thanh icon thay doi DOM: Dieu huong thang URL tuong ung
  const fallbackUrl = isLiveMode ? sportConfig.liveUrl : sportConfig.upcomingUrl;
  await page.goto(fallbackUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForTimeout(2500);
  await dismissPopups(page);
  console.log("  [Chuyen Mon URL du phong] -> " + sportConfig.label);
}

async function applyLiveSafeFilters(page, sportLabel) {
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
  } catch (e1) {}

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

    console.log("    [Safe Bets only - " + sportLabel + "] -> " + toggled);
    if (toggled.startsWith("CLICKED")) {
      await page.waitForTimeout(1800);
    }
  } catch (e2) {}
}

async function applyUpcomingSortFilter(page, sportLabel) {
  // Tat Safe Bets only neu dang bat tu luot Live
  try {
    const turnedOff = await page.evaluate(() => {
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

        if (switchInput && switchInput.checked) {
          switchInput.click();
          return "TURNED_OFF";
        }
        if (switchRole && switchRole.getAttribute("aria-checked") === "true") {
          switchRole.click();
          return "TURNED_OFF";
        }
      }
      return "ALREADY_OFF";
    });

    if (turnedOff === "TURNED_OFF") {
      console.log("    [Tat Safe Bets only - " + sportLabel + "] -> TURNED_OFF");
      await page.waitForTimeout(1500);
    }
  } catch (e0) {}

  // Bam vao nut sap xep (3 gach mui ten ben trai nut "All") -> chon "upcoming"
  try {
    const openedSort = await page.evaluate(() => {
      // Tim nut "All" tren thanh filter, nut sort nam ngay lien truoc no
      const buttons = Array.from(document.querySelectorAll("button, div[role='button']"));
      for (let i = 0; i < buttons.length; i++) {
        const txt = (buttons.at(i).innerText || "").trim();
        if (txt === "All" && i > 0) {
          const prevBtn = buttons.at(i - 1);
          prevBtn.click();
          return "CLICKED_BEFORE_ALL";
        }
      }
      return "NOT_FOUND";
    });

    if (openedSort !== "NOT_FOUND") {
      await page.waitForTimeout(800);
      const upcomingOpt = page.locator('text="upcoming"').first();
      if ((await upcomingOpt.count()) > 0) {
        await upcomingOpt.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(1800);
        console.log("    [Sap xep Pre-match - " + sportLabel + "] -> Da chon upcoming");
        return;
      }
    }
  } catch (e) {
    console.log("    [Canh bao Sap xep upcoming - " + sportLabel + "]: " + e.message);
  }
}

async function extractCurrentViewMatches(page, sportConfig, isLiveMode, dateTags) {
const modeTag = isLiveMode ? "LIVE" : "UPCOMING";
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
const results = new Array();
const betKeywordsLower = new Array(
"to win", "won", "lost", "total", "corners", "both teams", "handicap",
"over", "under", "double chance", "win (inc. ot)", "1st half", "2nd half",
"points", "games", "sets", "goals", "draw"
);
const ignoreExactTexts = new Array(
"halftime", "half time", "ended", "interrupted", "postponed",
"live", "not started", "show more", "overtime", "penalties", "on pen.",
"safe bets only", "active", "pre-match", "match result", "trends", "upcoming"
);
const finishedStatuses = new Array(
"ended", "finished", "ft", "aet", "after penalties",
"postponed", "canceled", "cancelled", "interrupted"
);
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
const href = anchors.at(a).getAttribute("href") || "";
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
let status = lines.at(0) || (isLive ? "LIVE" : "");
let leagueStartIndex = 1;
if (isLive) {
if (
status.endsWith(",") &&
lines.at(1) &&
(/^(\d{1,3}(+\d+)?'|OT|ET|\d{2}:\d{2})$/.test(lines.at(1)) || lines.at(1).length <= 8)
) {
status = status + " " + lines.at(1);
leagueStartIndex = 2;
} else if (
/^(H1|H2|1Q|2Q|3Q|4Q|Set \d|Game \d|S\d|P1|P2|P3)$/i.test(status) &&
lines.at(1) &&
/^(\d{1,3}(+\d+)?'|\d{1,2}:\d{2})$/.test(lines.at(1))
) {
status = status + ", " + lines.at(1);
leagueStartIndex = 2;
}
const statusLower = status.toLowerCase().trim();
if (finishedStatuses.some((st) => statusLower === st || statusLower.startsWith(st))) return;
if (statusLower === "not started") return;
} else {
// LUONG UPCOMING: Bat ca 2 dinh dang "13:10 • 27 Dec" hoac "03:30 • 28.12"
let matchedTime = "";
let matchedDateRaw = "";
for (let tIdx = 0; tIdx < Math.min(lines.length, 8); tIdx++) {
const candLine = lines.at(tIdx);
const dtMatch = candLine.match(/(\d{1,2}:\d{2})\s*[•·|-]?\s*(\d{1,2}.\d{2}|\d{1,2}\s+[A-Za-z]{3})?/);
if (dtMatch) {
matchedTime = dtMatch.at(1);
matchedDateRaw = (dtMatch.at(2) || "").toLowerCase().trim();
if (matchedDateRaw.length === 4 && matchedDateRaw.indexOf(".") === 1) {
matchedDateRaw = "0" + matchedDateRaw;
}
if (matchedDateRaw.length === 5 && matchedDateRaw.indexOf(" ") === 1) {
matchedDateRaw = "0" + matchedDateRaw;
}
break;
}
}
if (!matchedTime) return;
if (matchedDateRaw) {
const isToday = (matchedDateRaw === dTags.todayDot || matchedDateRaw === dTags.todayText);
const isEarlyTomorrow = ((matchedDateRaw === dTags.tomorrowDot || matchedDateRaw === dTags.tomorrowText) && matchedTime <= "06:30");
if (!isToday && !isEarlyTomorrow) return;
status = matchedTime + " (" + matchedDateRaw + ")";
} else {
status = matchedTime;
}
leagueStartIndex = 0;
}
const formattedStatus = isLive ? ("1. LIVE | " + status) : ("2. Sắp đá | " + status);
let countryLeague = cfg.defaultTag;
for (let hIdx = 0; hIdx < Math.min(lines.length, 6); hIdx++) {
const hLine = lines.at(hIdx);
if (hLine.indexOf("•") !== -1 && !/^\d{1,2}:\d{2}\s*•/.test(hLine)) {
const parts = hLine.split("•").map((p) => p.trim()).filter(Boolean);
if (parts.length >= 2) {
countryLeague = parts.slice(1).join(" - ");
break;
}
}
}
const teamNames = new Array();
const imgs = block.querySelectorAll("img[alt]");
imgs.forEach((img) => {
const alt = (img.getAttribute("alt") || "").trim();
if (alt && alt !== "en" && alt !== "Empty" && alt.length > 1 && teamNames.indexOf(alt) === -1) {
teamNames.push(alt);
}
});
const homeTeam = teamNames.at(0) || "";
const awayTeam = teamNames.at(1) || "";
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
const mainScore = homeScores.at(0) + " - " + awayScores.at(0);
const periodList = new Array();
for (let p = 1; p < homeScores.length; p++) {
periodList.push(cfg.periodPrefix + p + ": " + homeScores.at(p) + "-" + awayScores.at(p));
}
scoreAndStats = periodList.length > 0 ? (mainScore + " [" + periodList.join(", ") + "]") : mainScore;
} else if (scoreNums.length >= 2) {
scoreAndStats = scoreNums.at(0) + " - " + scoreNums.at(1);
}
const extraStatLine = lines.find((l) => /^\d+:\d+\s*\d+:\d+$/.test(l));
if (extraStatLine) {
scoreAndStats += " | Chỉ số: " + extraStatLine;
}
}
const seenBetsInMatch = new Set();
for (let idx = 0; idx < lines.length; idx++) {
const line = lines.at(idx);
const lowerLine = line.toLowerCase();
if (ignoreExactTexts.indexOf(lowerLine) !== -1) continue;
if (line.indexOf(homeTeam + " - " + awayTeam) !== -1 || line.indexOf(homeTeam + " vs " + awayTeam) !== -1) continue;
const isBetLine = betKeywordsLower.some((kw) => lowerLine.indexOf(kw) !== -1) && line.length >= 5 && line.length < 85;
if (!isBetLine) continue;
if (line.endsWith(".")) continue;
if (seenBetsInMatch.has(line)) continue;
let rawOdds = "";
for (let k = idx + 1; k <= idx + 3 && k < lines.length; k++) {
const oddsCandidate = lines.at(k);
if (/^(\d+.\d{2}|[+-]\d{3})$/.test(oddsCandidate)) {
rawOdds = oddsCandidate;
break;
}
// Bat them dinh dang khoang Odds (VD: "1.63 - 1.7") neu co -> lay moc dau tien
const rangeMatch = oddsCandidate.match(/^(\d+.\d{1,2})\s*-\s*\d+.\d{1,2}$/);
if (rangeMatch) {
rawOdds = parseFloat(rangeMatch.at(1)).toFixed(2);
break;
}
}
if (!rawOdds) continue;
seenBetsInMatch.add(line);
const nextLine = (idx + 1 < lines.length) ? lines.at(idx + 1) : "";
const prevLine = (idx > 0) ? lines.at(idx - 1) : "";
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
if (!isLiveMode && formattedItems.length > 20) {
formattedItems = formattedItems.slice(0, 20);
}
console.log("    -> Thu duoc " + formattedItems.length + " keo [" + modeTag + "] cho mon " + sportConfig.label);
return formattedItems;
}
async function runAllSportsScraper() {
if (!WEBAPP_URL || !SECRET_TOKEN) {
console.error("Thieu bien moi truong GAS_WEBAPP_URL hoac GAS_SECRET!");
process.exit(1);
}
const dateTags = getVietnamTodayAndTomorrowTags();
console.log("Khung ngay quet (GMT+7): Hom nay = " + dateTags.todayText + " (" + dateTags.todayDot + ") | Rang sang mai = " + dateTags.tomorrowText + " (<= 06:30)");
const host = ["scores24", "live"].join(".");
const liveRoot = "https://" + host + "/en/trends/live";
const liveBase = liveRoot + "/";
const upcomingBase = "https://" + host + "/en/trends/";
const sportsList = new Array(
{ sportKey: "soccer", label: "Soccer", barIndex: 1, defaultTag: "SOCCER", periodPrefix: "H", liveUrl: liveBase + "soccer", upcomingUrl: upcomingBase + "soccer" },
{ sportKey: "basketball", label: "Basketball", barIndex: 2, defaultTag: "BASKETBALL", periodPrefix: "Q", liveUrl: liveBase + "basketball", upcomingUrl: upcomingBase + "basketball" },
{ sportKey: "tennis", label: "Tennis", barIndex: 3, defaultTag: "TENNIS", periodPrefix: "S", liveUrl: liveBase + "tennis", upcomingUrl: upcomingBase + "tennis" }
);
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
let allMatches = new Array();
const seenDedupeKeys = new Set();
// Mo 1 phien duy nhat tai trang Trends chinh (mac dinh dang o tab "All")
await page.goto(liveRoot, { waitUntil: "domcontentloaded", timeout: 45000 });
await page.waitForSelector("img[alt]", { timeout: 10000 }).catch(() => {});
await page.waitForTimeout(2000);
await dismissPopups(page);
// =========================================================================
// LUOT 1 (3 LAN BAM): TAB "LIVE" -> BAM CHU DONG SOCCER -> BASKETBALL -> TENNIS
// =========================================================================
await switchMainModeTab(page, "Live");
for (let i = 0; i < sportsList.length; i++) {
const sp = sportsList.at(i);
try {
await switchSportIconTab(page, sp, true);
await applyLiveSafeFilters(page, sp.label);
const liveItems = await extractCurrentViewMatches(page, sp, true, dateTags);
liveItems.forEach((it) => {
const dKey = (it.sport + "|" + it.homeTeam + "|" + it.awayTeam + "|" + it.betPick).toLowerCase();
if (!seenDedupeKeys.has(dKey)) {
seenDedupeKeys.add(dKey);
allMatches.push(it);
}
});
} catch (errLive) {
console.log("Canh bao luot LIVE " + sp.label + ": " + errLive.message);
}
}
// =========================================================================
// LUOT 2 (3 LAN BAM): TAB "PRE-MATCH" -> SAP XEP "UPCOMING" -> 3 MON
// =========================================================================
await switchMainModeTab(page, "Pre-match");
for (let j = 0; j < sportsList.length; j++) {
const spUp = sportsList.at(j);
try {
await switchSportIconTab(page, spUp, false);
await applyUpcomingSortFilter(page, spUp.label);
const upItems = await extractCurrentViewMatches(page, spUp, false, dateTags);
upItems.forEach((it) => {
const dKey = (it.sport + "|" + it.homeTeam + "|" + it.awayTeam + "|" + it.betPick).toLowerCase();
if (!seenDedupeKeys.has(dKey)) {
seenDedupeKeys.add(dKey);
allMatches.push(it);
}
});
} catch (errUp) {
console.log("Canh bao luot PRE-MATCH " + spUp.label + ": " + errUp.message);
}
}
console.log("Tong cong 6 lan bam (LIVE + PRE-MATCH UPCOMING): " + allMatches.length + " keo sach.");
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
