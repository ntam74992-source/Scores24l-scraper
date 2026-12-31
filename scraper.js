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

function getVietnamDateContext() {
  const nowUtc = new Date();
  const vnNow = new Date(nowUtc.getTime() + 7 * 60 * 60 * 1000);
  const vnTomorrow = new Date(vnNow.getTime() + 24 * 60 * 60 * 1000);
  const fmtDot = (d) => String(d.getUTCDate()).padStart(2, "0") + "." + String(d.getUTCMonth() + 1).padStart(2, "0");
  return {
    todayDot: fmtDot(vnNow),
    tomorrowDot: fmtDot(vnTomorrow),
    vnYear: vnNow.getUTCFullYear()
  };
}

async function dismissPopups(page) {
  try {
    await page.keyboard.press("Escape").catch(() => {});
    const okCookie = page.locator('button:has-text("OK")').first();
    if ((await okCookie.count()) > 0) await okCookie.click({ timeout: 500 }).catch(() => {});
    const closeBtns = page.locator('button[aria-label="Close"], div[role="dialog"] button, button:has-text("×"), button:has-text("✕")');
    const count = await closeBtns.count();
    for (let i = 0; i < Math.min(count, 4); i++) {
      await closeBtns.nth(i).click({ timeout: 500 }).catch(() => {});
    }
  } catch (e) {}
}

async function openCleanTrendPage(page, targetUrl, sportKey) {
  await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForSelector('a[href*="/' + sportKey + '/"], img[alt]', { timeout: 12000 }).catch(() => {});
  await page.waitForTimeout(2500);
  await dismissPopups(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
}

async function applyLiveFilters(page, sportLabel) {
  try {
    const activeAlready = page.locator('button:has-text("Active"), div[role="button"]:has-text("Active")').first();
    if ((await activeAlready.count()) === 0) {
      const statusBtn = page.locator('button:has-text("All"), button:has-text("Ended"), div[role="button"]:has-text("All")').first();
      if ((await statusBtn.count()) > 0) {
        await statusBtn.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(700);
        const activeOpt = page.locator('text="Active"').first();
        if ((await activeOpt.count()) > 0) {
          await activeOpt.click({ timeout: 2000 }).catch(() => {});
          await page.waitForTimeout(1500);
          console.log("    [Trang thai Live - " + sportLabel + "] -> Da chon Active");
        }
      }
    }
  } catch (e) {}

  try {
    const toggled = await page.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
      let labelEl = null, node;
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
        const inp = container.querySelector('input[type="checkbox"]');
        if (inp) {
          if (!inp.checked) { inp.click(); return "TURNED_ON"; }
          return "ALREADY_ON";
        }
        const sw = container.querySelector('[role="switch"]');
        if (sw) {
          if (sw.getAttribute("aria-checked") !== "true") { sw.click(); return "TURNED_ON"; }
          return "ALREADY_ON";
        }
      }
      labelEl.click();
      return "CLICKED_LABEL";
    });
    console.log("    [Safe Bets only - " + sportLabel + "] -> " + toggled);
    if (toggled === "TURNED_ON" || toggled === "CLICKED_LABEL") await page.waitForTimeout(1800);
  } catch (e) {}

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
}

async function applyUpcomingSort(page, sportLabel) {
  try {
    const clickedSortIcon = await page.evaluate(() => {
      const allElems = Array.from(document.querySelectorAll("button, div[role='button']"));
      const allBtn = allElems.find((el) => (el.innerText || "").trim() === "All");
      if (allBtn && allBtn.parentElement) {
        const prev = allBtn.previousElementSibling;
        if (prev) { prev.click(); return "CLICKED_PREV_SIBLING"; }
        const parentPrev = allBtn.parentElement.previousElementSibling;
        if (parentPrev) { parentPrev.click(); return "CLICKED_PARENT_PREV"; }
      }
      const idx = allElems.indexOf(allBtn);
      if (idx > 0) { allElems.at(idx - 1).click(); return "CLICKED_PREV_BTN"; }
      return "NOT_FOUND";
    });

    if (clickedSortIcon !== "NOT_FOUND") {
      await page.waitForTimeout(800);
      const upcomingOpt = page.locator('text=/^upcoming$/i').first();
      if ((await upcomingOpt.count()) > 0) {
        await upcomingOpt.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(2000);
        console.log("    [Sap xep Pre-match - " + sportLabel + "] -> Da chon upcoming (" + clickedSortIcon + ")");
      } else {
        console.log("    [Canh bao Sap xep - " + sportLabel + "] -> Mo menu (" + clickedSortIcon + ") nhung khong thay chu upcoming");
      }
    }
  } catch (e) {}

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
}

async function extractMatchesFromPage(page, sportConfig, isLiveMode, dateCtx) {
  const modeTag = isLiveMode ? "LIVE" : "UPCOMING";
  const showMoreBtn = await page.$('button:has-text("Show more"), a:has-text("Show more")');
  if (showMoreBtn) {
    await showMoreBtn.click().catch(() => {});
    await page.waitForTimeout(1200);
  }

  const items = await page.evaluate(({ cfg, isLive, dCtx }) => {
    const BS = String.fromCharCode(92);
    const results = new Array();
    const betKeywordsLower = new Array("to win", "won", "lost", "total", "corners", "both teams", "handicap", "over", "under", "double chance", "win (inc. ot)", "1st half", "2nd half", "points", "games", "sets", "goals", "draw");
    const ignoreExactTexts = new Array("halftime", "half time", "ended", "interrupted", "postponed", "live", "not started", "show more", "overtime", "penalties", "on pen.", "safe bets only", "active", "pre-match", "match result", "trends", "upcoming");
    const finishedStatuses = new Array("ended", "finished", "ft", "aet", "after penalties", "postponed", "canceled", "cancelled", "interrupted");
    const monthsMap = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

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

    function convertGmt0ToVn(timeStr, dateRaw, yearNum) {
      const tParts = timeStr.split(":");
      const hh = parseInt(tParts.at(0), 10);
      const mm = parseInt(tParts.at(1), 10);
      if (isNaN(hh) || isNaN(mm)) return null;

      let dayNum = parseInt(dCtx.todayDot.split(".").at(0), 10);
      let monIdx = parseInt(dCtx.todayDot.split(".").at(1), 10) - 1;

      if (dateRaw) {
        if (dateRaw.indexOf(".") !== -1) {
          const dParts = dateRaw.split(".");
          dayNum = parseInt(dParts.at(0), 10);
          monIdx = parseInt(dParts.at(1), 10) - 1;
        } else if (dateRaw.indexOf(" ") !== -1) {
          const sParts = dateRaw.split(" ");
          dayNum = parseInt(sParts.at(0), 10);
          const mStr = (sParts.at(1) || "").toLowerCase().slice(0, 3);
          if (monthsMap[mStr] !== undefined) monIdx = monthsMap[mStr];
        }
      }

      const utcMs = Date.UTC(yearNum, monIdx, dayNum, hh, mm, 0);
      const vnDate = new Date(utcMs + 7 * 60 * 60 * 1000);
      const vnHH = String(vnDate.getUTCHours()).padStart(2, "0");
      const vnMM = String(vnDate.getUTCMinutes()).padStart(2, "0");
      const vnDD = String(vnDate.getUTCDate()).padStart(2, "0");
      const vnMon = String(vnDate.getUTCMonth() + 1).padStart(2, "0");
      return { vnTime: vnHH + ":" + vnMM, vnDot: vnDD + "." + vnMon };
    }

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
const href = anchors.at(a).getAttribute("href") || "";
if (href && href.indexOf("/trends/") === -1 && (href.indexOf("/soccer/") !== -1 || href.indexOf("/basketball/") !== -1 || href.indexOf("/tennis/") !== -1 || href.indexOf("/match") !== -1)) {
matchLink = href.startsWith("http") ? href : ("https://scores24.live" + href);
break;
}
}
let status = lines.at(0) || (isLive ? "LIVE" : "");
if (isLive) {
if (status.endsWith(",") && lines.at(1) && (reMinuteSuffix.test(lines.at(1)) || lines.at(1).length <= 8)) status = status + " " + lines.at(1);
else if (rePeriodPrefix.test(status) && lines.at(1) && rePeriodMinute.test(lines.at(1))) status = status + ", " + lines.at(1);
const statusLower = status.toLowerCase().trim();
if (finishedStatuses.some((st) => statusLower === st || statusLower.startsWith(st)) || statusLower === "not started") return;
} else {
let matchedTime = "", matchedDateRaw = "";
for (let tIdx = 0; tIdx < Math.min(lines.length, 8); tIdx++) {
const dtMatch = lines.at(tIdx).match(reDateTime);
if (dtMatch) {
matchedTime = dtMatch.at(1);
matchedDateRaw = (dtMatch.at(2) || "").toLowerCase().trim();
break;
}
}
if (!matchedTime) return;
const vnConv = convertGmt0ToVn(matchedTime, matchedDateRaw, dCtx.vnYear);
if (!vnConv) return;
const isToday = (vnConv.vnDot === dCtx.todayDot);
const isEarlyTomorrow = (vnConv.vnDot === dCtx.tomorrowDot && vnConv.vnTime <= "06:30");
if (!isToday && !isEarlyTomorrow) return;
status = vnConv.vnTime + " (" + vnConv.vnDot + ")";
}
const formattedStatus = isLive ? ("1. LIVE | " + status) : ("2. Sắp đá | " + status);
let countryLeague = cfg.defaultTag;
for (let hIdx = 0; hIdx < Math.min(lines.length, 6); hIdx++) {
const hLine = lines.at(hIdx);
if (hLine.indexOf("•") !== -1 && !reTimePrefixDot.test(hLine)) {
const parts = hLine.split("•").map((p) => p.trim()).filter(Boolean);
if (parts.length >= 2) { countryLeague = parts.slice(1).join(" - "); break; }
}
}
const teamNames = new Array();
block.querySelectorAll("img[alt]").forEach((img) => {
const alt = (img.getAttribute("alt") || "").trim();
if (alt && alt !== "en" && alt !== "Empty" && alt.length > 1 && teamNames.indexOf(alt) === -1) teamNames.push(alt);
});
const homeTeam = teamNames.at(0) || "", awayTeam = teamNames.at(1) || "";
if (!homeTeam || !awayTeam) return;
let scoreAndStats = isLive ? "0 - 0" : "Chưa đá";
if (isLive) {
const firstBetIdx = lines.findIndex((l) => ignoreExactTexts.indexOf(l.toLowerCase()) === -1 && betKeywordsLower.some((kw) => l.toLowerCase().indexOf(kw) !== -1) && l.length < 80);
const scoreZoneLines = firstBetIdx > 0 ? lines.slice(0, firstBetIdx) : lines.slice(0, 14);
const scoreNums = scoreZoneLines.filter((l) => reScoreNum.test(l));
if (scoreNums.length >= 2 && scoreNums.length % 2 === 0) {
const halfLen = scoreNums.length / 2;
const homeScores = scoreNums.slice(0, halfLen), awayScores = scoreNums.slice(halfLen);
const periodList = new Array();
for (let p = 1; p < homeScores.length; p++) periodList.push(cfg.periodPrefix + p + ": " + homeScores.at(p) + "-" + awayScores.at(p));
scoreAndStats = homeScores.at(0) + " - " + awayScores.at(0) + (periodList.length > 0 ? (" [" + periodList.join(", ") + "]") : "");
} else if (scoreNums.length >= 2) {
scoreAndStats = scoreNums.at(0) + " - " + scoreNums.at(1);
}
const extraStatLine = lines.find((l) => reExtraStats.test(l));
if (extraStatLine) scoreAndStats += " | Chỉ số: " + extraStatLine;
}
const seenBetsInMatch = new Set();
for (let idx = 0; idx < lines.length; idx++) {
const line = lines.at(idx), lowerLine = line.toLowerCase();
if (ignoreExactTexts.indexOf(lowerLine) !== -1 || line.indexOf(homeTeam + " - " + awayTeam) !== -1 || line.indexOf(homeTeam + " vs " + awayTeam) !== -1) continue;
if (!(betKeywordsLower.some((kw) => lowerLine.indexOf(kw) !== -1) && line.length >= 5 && line.length < 85) || line.endsWith(".") || seenBetsInMatch.has(line)) continue;
let rawOdds = "";
for (let k = idx + 1; k <= idx + 3 && k < lines.length; k++) {
const oddsCandidate = lines.at(k);
if (reSingleOdds.test(oddsCandidate)) { rawOdds = oddsCandidate; break; }
const rangeMatch = oddsCandidate.match(reRangeOdds);
if (rangeMatch) { rawOdds = parseFloat(rangeMatch.at(1)).toFixed(2); break; }
}
if (!rawOdds) continue;
seenBetsInMatch.add(line);
const nextLine = (idx + 1 < lines.length) ? lines.at(idx + 1) : "";
const prevLine = (idx > 0) ? lines.at(idx - 1) : "";
let triggerText = "-";
if (nextLine && nextLine.toLowerCase().indexOf("in ") !== -1 && nextLine.length > 8) triggerText = nextLine;
else if (prevLine.length > 10 && ignoreExactTexts.indexOf(prevLine.toLowerCase()) === -1 && !reAnyNum.test(prevLine) && prevLine.indexOf(homeTeam) === -1) triggerText = prevLine;
results.push({ sport: cfg.sportKey, countryLeague: countryLeague, status: formattedStatus, homeTeam: homeTeam, awayTeam: awayTeam, scoreAndStats: scoreAndStats, triggerText: triggerText, betPick: line, rawOdds: rawOdds, matchLink: matchLink, isLive: isLive });
}
});
return results;
}, { cfg: sportConfig, isLive: isLiveMode, dCtx: dateCtx });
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
const dateCtx = getVietnamDateContext();
console.log("Khung ngay quet (GMT+7): Hom nay = " + dateCtx.todayDot + " | Rang sang mai = " + dateCtx.tomorrowDot + " (<= 06:30)");
const host = new Array("scores24", "live").join(".");
const liveBase = "https://" + host + "/en/trends/live/";
const upcomingBase = "https://" + host + "/en/trends/";
const sportsList = new Array(
{ sportKey: "soccer", label: "Soccer", defaultTag: "SOCCER", periodPrefix: "H", liveUrl: liveBase + "soccer", upcomingUrl: upcomingBase + "soccer" },
{ sportKey: "basketball", label: "Basketball", defaultTag: "BASKETBALL", periodPrefix: "Q", liveUrl: liveBase + "basketball", upcomingUrl: upcomingBase + "basketball" },
{ sportKey: "tennis", label: "Tennis", defaultTag: "TENNIS", periodPrefix: "S", liveUrl: liveBase + "tennis", upcomingUrl: upcomingBase + "tennis" }
);
const browser = await chromium.launch({ headless: true, args: new Array("--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage") });
try {
const context = await browser.newContext({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36", viewport: { width: 1366, height: 900 }, locale: "en-US" });
const page = await context.newPage();
const allMatches = new Array();
const seenDedupeKeys = new Set();
for (let i = 0; i < sportsList.length; i++) {
const sp = sportsList.at(i);
try {
console.log("[LIVE " + (i + 1) + "/3] Mo thang URL: " + sp.liveUrl);
await openCleanTrendPage(page, sp.liveUrl, sp.sportKey);
await applyLiveFilters(page, sp.label);
await saveDebugShot(page, "0" + (i + 1) + "live" + sp.sportKey + ".png");
const liveItems = await extractMatchesFromPage(page, sp, true, dateCtx);
liveItems.forEach((it) => {
const dKey = (it.sport + "|" + it.homeTeam + "|" + it.awayTeam + "|" + it.betPick).toLowerCase();
if (!seenDedupeKeys.has(dKey)) { seenDedupeKeys.add(dKey); allMatches.push(it); }
});
} catch (errLive) { console.log("Canh bao LIVE " + sp.label + ": " + errLive.message); }
}
for (let j = 0; j < sportsList.length; j++) {
const spUp = sportsList.at(j);
try {
console.log("[PRE-MATCH " + (j + 1) + "/3] Mo thang URL: " + spUp.upcomingUrl);
await openCleanTrendPage(page, spUp.upcomingUrl, spUp.sportKey);
await applyUpcomingSort(page, spUp.label);
await saveDebugShot(page, "0" + (j + 4) + "prematch" + spUp.sportKey + ".png");
const upItems = await extractMatchesFromPage(page, spUp, false, dateCtx);
upItems.forEach((it) => {
const dKey = (it.sport + "|" + it.homeTeam + "|" + it.awayTeam + "|" + it.betPick).toLowerCase();
if (!seenDedupeKeys.has(dKey)) { seenDedupeKeys.add(dKey); allMatches.push(it); }
});
} catch (errUp) { console.log("Canh bao PRE-MATCH " + spUp.label + ": " + errUp.message); }
}
console.log("Tong cong 6 URL doc lap: " + allMatches.length + " keo sach.");
const response = await fetch(WEBAPP_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret: SECRET_TOKEN, source: "scores24_trends", matches: allMatches }) });
console.log("Phan hoi GAS: " + (await response.text()));
} finally {
await browser.close();
}
}
runAllSportsScraper().catch((err) => { console.error("Loi nghiem trong:", err); process.exit(1); });
