const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const WEBAPP_URL = process.env.GAS_WEBAPP_URL;
const SECRET_TOKEN = process.env.GAS_SECRET;
const SHOT_DIR = path.join(__dirname, "debug_shots");

async function saveDebugShot(page, filename) {
  try {
    if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, filename), fullPage: false });
    console.log("    [Chup anh] -> " + filename);
  } catch (e) {
    console.log("    [Loi chup anh " + filename + "]: " + e.message);
  }
}

function convertAmericanToDecimal(rawOdds) {
  const BS = String.fromCharCode(92);
  const reDec = new RegExp("^[0-9]+" + BS + ".[0-9]{2}$");
  const txt = String(rawOdds || "").trim();
  if (reDec.test(txt)) return txt;
  const num = parseInt(txt, 10);
  if (isNaN(num) || num === 0) return "";
  return num > 0 ? (1 + num / 100).toFixed(2) : (1 + 100 / Math.abs(num)).toFixed(2);
}

function getVietnamTodayAndTomorrowTags() {
  const nowUtc = new Date();
  const vnNow = new Date(nowUtc.getTime() + 7 * 60 * 60 * 1000);
  const vnTomorrow = new Date(vnNow.getTime() + 24 * 60 * 60 * 1000);
  const monthsEn = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const fmtDot = (d) => String(d.getUTCDate()).padStart(2, "0") + "." + String(d.getUTCMonth() + 1).padStart(2, "0");
  const fmtText = (d) => String(d.getUTCDate()).padStart(2, "0") + " " + monthsEn[d.getUTCMonth()];
  return { todayDot: fmtDot(vnNow), tomorrowDot: fmtDot(vnTomorrow), todayText: fmtText(vnNow), tomorrowText: fmtText(vnTomorrow) };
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
  try {
    await dismissPopups(page);
    const tabBtn = page.locator('button:has-text("' + modeName + '"), div[role="button"]:has-text("' + modeName + '"), a:has-text("' + modeName + '")').first();
    if ((await tabBtn.count()) > 0) {
      await tabBtn.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(2200);
      console.log("  [Chuyen Tab Chinh] -> " + modeName);
      return true;
    }
  } catch (e) {}
  return false;
}

async function switchSportIconTab(page, sportConfig, isLiveMode) {
  await dismissPopups(page);
  const targetSlug = "/" + sportConfig.sportKey;
  try {
    const clicked = await page.evaluate(({ spLabel, spKey, sportPosIndex }) => {
      const targetLow = spLabel.toLowerCase();
      const links = Array.from(document.querySelectorAll('a[href*="/trends/"]'));
      for (let i = 0; i < links.length; i++) {
        const href = (links[i].getAttribute("href") || "").toLowerCase();
        if (href.endsWith("/" + spKey) || href.endsWith("/" + spKey + "/")) {
          links[i].click();
          return "CLICKED_HREF";
        }
      }
      const icons = Array.from(document.querySelectorAll('[aria-label], [title], img[alt]'));
      for (let j = 0; j < icons.length; j++) {
        const el = icons[j];
        const val = (el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt") || "").toLowerCase();
        if (val === targetLow || val.indexOf(targetLow) !== -1) {
          (el.closest("button, a, div[role='button']") || el).click();
          return "CLICKED_ICON_ATTR";
        }
      }
      const allBtns = Array.from(document.querySelectorAll("button, a, div[role='button']"));
      const allTab = allBtns.find((b) => (b.innerText || "").trim() === "All" && b.parentElement);
      if (allTab && allTab.parentElement) {
        const siblings = Array.from(allTab.parentElement.querySelectorAll("button, a, div[role='button']"));
        const allIdx = siblings.indexOf(allTab);
        if (allIdx !== -1 && siblings[allIdx + sportPosIndex]) {
          siblings[allIdx + sportPosIndex].click();
          return "CLICKED_BAR_INDEX";
        }
      }
      return "NOT_FOUND";
    }, { spLabel: sportConfig.label, spKey: sportConfig.sportKey, sportPosIndex: sportConfig.barIndex });

    if (clicked !== "NOT_FOUND") {
      await page.waitForTimeout(2400);
      if (page.url().toLowerCase().indexOf(targetSlug) !== -1) {
        console.log("  [Chuyen Mon] -> " + sportConfig.label + " (" + clicked + ")");
        return;
      }
    }
  } catch (e) {}

  const fallbackUrl = isLiveMode ? sportConfig.liveUrl : sportConfig.upcomingUrl;
  await page.goto(fallbackUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForTimeout(2500);
  await dismissPopups(page);
  console.log("  [Chuyen Mon URL] -> " + sportConfig.label);
}

async function setSafeBetsSwitch(page, shouldEnable, sportLabel) {
  try {
    const toggled = await page.evaluate((wantOn) => {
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
          if (switchInput.checked !== wantOn) { switchInput.click(); return wantOn ? "TURNED_ON" : "TURNED_OFF"; }
          return wantOn ? "ALREADY_ON" : "ALREADY_OFF";
        }
        if (switchRole) {
          const isChecked = switchRole.getAttribute("aria-checked") === "true";
          if (isChecked !== wantOn) { switchRole.click(); return wantOn ? "TURNED_ON" : "TURNED_OFF"; }
          return wantOn ? "ALREADY_ON" : "ALREADY_OFF";
        }
      }
      if (wantOn) { labelEl.click(); return "CLICKED_LABEL"; }
      return "SKIPPED";
    }, shouldEnable);
    console.log("    [Safe Bets (" + (shouldEnable ? "BAT" : "TAT") + ") - " + sportLabel + "] -> " + toggled);
    if (toggled === "TURNED_ON" || toggled === "TURNED_OFF" || toggled === "CLICKED_LABEL") await page.waitForTimeout(1800);
  } catch (e) {}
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
        if ((await activeOption.count()) > 0) { await activeOption.click().catch(() => {}); await page.waitForTimeout(1000); }
      }
    }
  } catch (e1) {}
  await setSafeBetsSwitch(page, true, sportLabel);
}

async function applyUpcomingSortFilter(page, sportLabel) {
  await setSafeBetsSwitch(page, false, sportLabel);
  try {
    const openedSort = await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll("button, div[role='button']"));
      for (let i = 0; i < buttons.length; i++) {
        if ((buttons[i].innerText || "").trim() === "All" && i > 0) { buttons[i - 1].click(); return "CLICKED_BEFORE_ALL"; }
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
      }
    }
  } catch (e) {}
}

async function extractCurrentViewMatches(page, sportConfig, isLiveMode, dateTags) {
  const modeTag = isLiveMode ? "LIVE" : "UPCOMING";
  for (let clickIdx = 0; clickIdx < 2; clickIdx++) {
    const showMoreBtn = await page.$('button:has-text("Show more"), a:has-text("Show more")');
    if (showMoreBtn) { await showMoreBtn.click().catch(() => {}); await page.waitForTimeout(1000); }
    else break;
  }
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(800);

  const items = await page.evaluate(({ cfg, isLive, dTags }) => {
    const BS = String.fromCharCode(92);
    const results = [];
    const betKeywordsLower = ["to win", "won", "lost", "total", "corners", "both teams", "handicap", "over", "under", "double chance", "win (inc. ot)", "1st half", "2nd half", "points", "games", "sets", "goals", "draw"];
    const ignoreExactTexts = ["halftime", "half time", "ended", "interrupted", "postponed", "live", "not started", "show more", "overtime", "penalties", "on pen.", "safe bets only", "active", "pre-match", "match result", "trends", "upcoming"];
    const finishedStatuses = ["ended", "finished", "ft", "aet", "after penalties", "postponed", "canceled", "cancelled", "interrupted"];

    const reMinuteSuffix = new RegExp("^([0-9]{1,3}(?:[+][0-9]+)?'|OT|ET|[0-9]{2}:[0-9]{2})$");
    const rePeriodPrefix = new RegExp("^(H1|H2|1Q|2Q|3Q|4Q|Set [0-9]|Game [0-9]|S[0-9]|P1|P2|P3)$", "i");
    const rePeriodMinute = new RegExp("^([0-9]{1,3}(?:[+][0-9]+)?'|[0-9]{1,2}:[0-9]{2})$");
const reDateTime = new RegExp("([0-9]{1,2}:[0-9]{2})" + BS + "s*[•·|-]?" + BS + "s*([0-9]{1,2}" + BS + ".[0-9]{2}|[0-9]{1,2}" + BS + "s+[A-Za-z]{3})?");
const reTimePrefixDot = new RegExp("^[0-9]{1,2}:[0-9]{2}" + BS + "s*•");
const reScoreNum = new RegExp("^[0-9]{1,3}$");
const reExtraStats = new RegExp("^[0-9]+:[0-9]+" + BS + "s*[0-9]+:[0-9]+$");
const reSingleOdds = new RegExp("^([0-9]+" + BS + ".[0-9]{2}|[+-][0-9]{3})$");
const reRangeOdds = new RegExp("^([0-9]+" + BS + ".[0-9]{1,2})" + BS + "s*-" + BS + "s*[0-9]+" + BS + ".[0-9]{1,2}$");
const reAnyNum = new RegExp("^([0-9]+(?:" + BS + ".[0-9]+)?|[+-][0-9]{3})$");
const allCards = Array.from(document.querySelectorAll("div")).filter((el) => {
const txt = el.innerText || "";
const lowTxt = txt.toLowerCase();
return betKeywordsLower.some((kw) => lowTxt.indexOf(kw) !== -1) && el.querySelectorAll("img").length >= 2 && txt.length < 1800;
});
const matchBlocks = allCards.filter((el) => !allCards.some((other) => other !== el && other.contains(el)));
matchBlocks.forEach((block) => {
const lines = block.innerText.split("\n").map((s) => s.trim()).filter((s) => s.length > 0);
if (lines.length < 4) return;
let matchLink = isLive ? cfg.liveUrl : cfg.upcomingUrl;
const anchors = Array.from(block.querySelectorAll("a[href]"));
for (let a = 0; a < anchors.length; a++) {
const href = anchors[a].getAttribute("href") || "";
if (href && href.indexOf("/trends/") === -1 && (href.indexOf("/soccer/") !== -1 || href.indexOf("/basketball/") !== -1 || href.indexOf("/tennis/") !== -1 || href.indexOf("/match") !== -1)) {
matchLink = href.startsWith("http") ? href : ("https://scores24.live" + href);
break;
}
}
let status = lines[0] || (isLive ? "LIVE" : "");
if (isLive) {
if (status.endsWith(",") && lines[1] && (reMinuteSuffix.test(lines[1]) || lines[1].length <= 8)) status = status + " " + lines[1];
else if (rePeriodPrefix.test(status) && lines[1] && rePeriodMinute.test(lines[1])) status = status + ", " + lines[1];
const statusLower = status.toLowerCase().trim();
if (finishedStatuses.some((st) => statusLower === st || statusLower.startsWith(st)) || statusLower === "not started") return;
} else {
let matchedTime = "", matchedDateRaw = "";
for (let tIdx = 0; tIdx < Math.min(lines.length, 8); tIdx++) {
const dtMatch = lines[tIdx].match(reDateTime);
if (dtMatch) {
matchedTime = dtMatch[1];
matchedDateRaw = (dtMatch[2] || "").toLowerCase().trim();
if (matchedDateRaw.length === 4 && matchedDateRaw.indexOf(".") === 1) matchedDateRaw = "0" + matchedDateRaw;
if (matchedDateRaw.length === 5 && matchedDateRaw.indexOf(" ") === 1) matchedDateRaw = "0" + matchedDateRaw;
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
}
const formattedStatus = isLive ? ("1. LIVE | " + status) : ("2. Sắp đá | " + status);
let countryLeague = cfg.defaultTag;
for (let hIdx = 0; hIdx < Math.min(lines.length, 6); hIdx++) {
const hLine = lines[hIdx];
if (hLine.indexOf("•") !== -1 && !reTimePrefixDot.test(hLine)) {
const parts = hLine.split("•").map((p) => p.trim()).filter(Boolean);
if (parts.length >= 2) { countryLeague = parts.slice(1).join(" - "); break; }
}
}
const teamNames = [];
block.querySelectorAll("img[alt]").forEach((img) => {
const alt = (img.getAttribute("alt") || "").trim();
if (alt && alt !== "en" && alt !== "Empty" && alt.length > 1 && teamNames.indexOf(alt) === -1) teamNames.push(alt);
});
const homeTeam = teamNames[0] || "", awayTeam = teamNames[1] || "";
if (!homeTeam || !awayTeam) return;
let scoreAndStats = isLive ? "0 - 0" : "Chưa đá";
if (isLive) {
const firstBetIdx = lines.findIndex((l) => ignoreExactTexts.indexOf(l.toLowerCase()) === -1 && betKeywordsLower.some((kw) => l.toLowerCase().indexOf(kw) !== -1) && l.length < 80);
const scoreZoneLines = firstBetIdx > 0 ? lines.slice(0, firstBetIdx) : lines.slice(0, 14);
const scoreNums = scoreZoneLines.filter((l) => reScoreNum.test(l));
if (scoreNums.length >= 2 && scoreNums.length % 2 === 0) {
const halfLen = scoreNums.length / 2;
const homeScores = scoreNums.slice(0, halfLen), awayScores = scoreNums.slice(halfLen);
const periodList = [];
for (let p = 1; p < homeScores.length; p++) periodList.push(cfg.periodPrefix + p + ": " + homeScores[p] + "-" + awayScores[p]);
scoreAndStats = homeScores[0] + " - " + awayScores[0] + (periodList.length > 0 ? (" [" + periodList.join(", ") + "]") : "");
} else if (scoreNums.length >= 2) {
scoreAndStats = scoreNums[0] + " - " + scoreNums[1];
}
const extraStatLine = lines.find((l) => reExtraStats.test(l));
if (extraStatLine) scoreAndStats += " | Chỉ số: " + extraStatLine;
}
const seenBetsInMatch = new Set();
for (let idx = 0; idx < lines.length; idx++) {
const line = lines[idx], lowerLine = line.toLowerCase();
if (ignoreExactTexts.indexOf(lowerLine) !== -1 || line.indexOf(homeTeam + " - " + awayTeam) !== -1 || line.indexOf(homeTeam + " vs " + awayTeam) !== -1) continue;
if (!(betKeywordsLower.some((kw) => lowerLine.indexOf(kw) !== -1) && line.length >= 5 && line.length < 85) || line.endsWith(".") || seenBetsInMatch.has(line)) continue;
let rawOdds = "";
for (let k = idx + 1; k <= idx + 3 && k < lines.length; k++) {
const oddsCandidate = lines[k];
if (reSingleOdds.test(oddsCandidate)) { rawOdds = oddsCandidate; break; }
const rangeMatch = oddsCandidate.match(reRangeOdds);
if (rangeMatch) { rawOdds = parseFloat(rangeMatch[1]).toFixed(2); break; }
}
if (!rawOdds) continue;
seenBetsInMatch.add(line);
const nextLine = (idx + 1 < lines.length) ? lines[idx + 1] : "";
const prevLine = (idx > 0) ? lines[idx - 1] : "";
let triggerText = "-";
if (nextLine && nextLine.toLowerCase().indexOf("in ") !== -1 && nextLine.length > 8) triggerText = nextLine;
else if (prevLine.length > 10 && ignoreExactTexts.indexOf(prevLine.toLowerCase()) === -1 && !reAnyNum.test(prevLine) && prevLine.indexOf(homeTeam) === -1) triggerText = prevLine;
results.push({ sport: cfg.sportKey, countryLeague: countryLeague, status: formattedStatus, homeTeam: homeTeam, awayTeam: awayTeam, scoreAndStats: scoreAndStats, triggerText: triggerText, betPick: line, rawOdds: rawOdds, matchLink: matchLink, isLive: isLive });
}
});
return results;
}, { cfg: sportConfig, isLive: isLiveMode, dTags: dateTags });
let formattedItems = items.map((it) => {
const decimalOdds = convertAmericanToDecimal(it.rawOdds);
if (!decimalOdds) return null;
if (!it.isLive) {
const oddNum = parseFloat(decimalOdds);
if (isNaN(oddNum) || oddNum < 1.25 || oddNum > 2.20) return null;
}
return { sport: it.sport, countryLeague: it.countryLeague, status: it.status, homeTeam: it.homeTeam, awayTeam: it.awayTeam, scoreAndStats: it.scoreAndStats, triggerText: it.triggerText, betPick: it.betPick, oddsAndResult: decimalOdds + " | " + (it.isLive ? "Đang chạy ⏳" : "Sắp đá 🕒"), matchLink: it.matchLink };
}).filter(Boolean);
if (!isLiveMode && formattedItems.length > 20) formattedItems = formattedItems.slice(0, 20);
console.log("    -> Thu duoc " + formattedItems.length + " keo [" + modeTag + "] cho mon " + sportConfig.label);
return formattedItems;
}
async function runAllSportsScraper() {
if (!WEBAPP_URL || !SECRET_TOKEN) { console.error("Thieu bien moi truong!"); process.exit(1); }
const dateTags = getVietnamTodayAndTomorrowTags();
const host = ["scores24", "live"].join(".");
const liveRoot = "https://" + host + "/en/trends/live";
const sportsList = [
{ sportKey: "soccer", label: "Soccer", barIndex: 1, defaultTag: "SOCCER", periodPrefix: "H", liveUrl: liveRoot + "/soccer", upcomingUrl: "https://" + host + "/en/trends/soccer" },
{ sportKey: "basketball", label: "Basketball", barIndex: 2, defaultTag: "BASKETBALL", periodPrefix: "Q", liveUrl: liveRoot + "/basketball", upcomingUrl: "https://" + host + "/en/trends/basketball" },
{ sportKey: "tennis", label: "Tennis", barIndex: 3, defaultTag: "TENNIS", periodPrefix: "S", liveUrl: liveRoot + "/tennis", upcomingUrl: "https://" + host + "/en/trends/tennis" }
];
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"] });
try {
const context = await browser.newContext({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36", viewport: { width: 1366, height: 900 }, locale: "en-US" });
const page = await context.newPage();
const allMatches = [], seenDedupeKeys = new Set();
await page.goto(liveRoot, { waitUntil: "domcontentloaded", timeout: 45000 });
await page.waitForSelector("img[alt]", { timeout: 10000 }).catch(() => {});
await page.waitForTimeout(2000);
await dismissPopups(page);
await saveDebugShot(page, "01_open_live_root.png");
await switchMainModeTab(page, "Live");
await saveDebugShot(page, "02_after_click_live_tab.png");
for (let i = 0; i < sportsList.length; i++) {
const sp = sportsList[i];
try {
await switchSportIconTab(page, sp, true);
await applyLiveSafeFilters(page, sp.label);
await saveDebugShot(page, "0" + (3 + i) + "live" + sp.sportKey + ".png");
const liveItems = await extractCurrentViewMatches(page, sp, true, dateTags);
liveItems.forEach((it) => {
const dKey = (it.sport + "|" + it.homeTeam + "|" + it.awayTeam + "|" + it.betPick).toLowerCase();
if (!seenDedupeKeys.has(dKey)) { seenDedupeKeys.add(dKey); allMatches.push(it); }
});
} catch (errLive) { console.log("Canh bao LIVE " + sp.label + ": " + errLive.message); }
}
await switchMainModeTab(page, "Pre-match");
await saveDebugShot(page, "06_after_click_prematch_tab.png");
for (let j = 0; j < sportsList.length; j++) {
const spUp = sportsList[j];
try {
await switchSportIconTab(page, spUp, false);
await applyUpcomingSortFilter(page, spUp.label);
await saveDebugShot(page, "0" + (7 + j) + "prematch" + spUp.sportKey + ".png");
const upItems = await extractCurrentViewMatches(page, spUp, false, dateTags);
upItems.forEach((it) => {
const dKey = (it.sport + "|" + it.homeTeam + "|" + it.awayTeam + "|" + it.betPick).toLowerCase();
if (!seenDedupeKeys.has(dKey)) { seenDedupeKeys.add(dKey); allMatches.push(it); }
});
} catch (errUp) { console.log("Canh bao PRE-MATCH " + spUp.label + ": " + errUp.message); }
}
console.log("Tong cong 6 lan bam: " + allMatches.length + " keo sach.");
const response = await fetch(WEBAPP_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret: SECRET_TOKEN, source: "scores24_trends", matches: allMatches }) });
console.log("Phan hoi GAS: " + (await response.text()));
} finally {
await browser.close();
}
}
runAllSportsScraper().catch((err) => { console.error("Loi nghiem trong:", err); process.exit(1); });
