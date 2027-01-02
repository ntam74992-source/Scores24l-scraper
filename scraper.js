const { chromium } = require("playwright");

const WEBAPP_URL = process.env.GAS_WEBAPP_URL;
const SECRET_TOKEN = process.env.GAS_SECRET;

function normalizeDecimalOdds(rawOdds) {
  const BS = String.fromCharCode(92);
  const reDec = new RegExp("^[0-9]+" + BS + ".[0-9]{1,2}$");
  const txt = String(rawOdds || "").trim();
  if (reDec.test(txt)) return parseFloat(txt).toFixed(2);
  const num = parseInt(txt, 10);
  if (isNaN(num) || num === 0) return "";
  return num > 0 ? (1 + num / 100).toFixed(2) : (1 + 100 / Math.abs(num)).toFixed(2);
}

function getVietnamTodayAndTomorrowTags() {
  const nowUtc = new Date();
  const vnNow = new Date(nowUtc.getTime() + 7 * 60 * 60 * 1000);
  const vnTomorrow = new Date(vnNow.getTime() + 24 * 60 * 60 * 1000);
  const monthsEn = new Array("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec");

  const fmtDot = (d) => String(d.getUTCDate()).padStart(2, "0") + "." + String(d.getUTCMonth() + 1).padStart(2, "0");
  const fmtText = (d) => String(d.getUTCDate()).padStart(2, "0") + " " + monthsEn.at(d.getUTCMonth());

  return {
    todayDot: fmtDot(vnNow),
    tomorrowDot: fmtDot(vnTomorrow),
    todayText: fmtText(vnNow),
    tomorrowText: fmtText(vnTomorrow)
  };
}

async function dismissCookieOnly(page) {
  try {
    await page.keyboard.press("Escape").catch(() => {});
    const okBtn = page.locator('button:has-text("OK")').first();
    if ((await okBtn.count()) > 0) await okBtn.click({ timeout: 600 }).catch(() => {});
  } catch (e) {}
}

async function waitForCloudflarePass(page) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    const title = (await page.title().catch(() => "")) || "";
    const bodyTxt = await page.evaluate(() => (document.body ? document.body.innerText.slice(0, 300) : "")).catch(() => "");
    if (title.toLowerCase().indexOf("just a moment") !== -1 || bodyTxt.toLowerCase().indexOf("verify you are human") !== -1) {
      console.log("  [Cloudflare] Dang cho xac thuc tu nhien lan " + attempt + "/6...");
      await page.waitForTimeout(3000);
    } else {
      return true;
    }
  }
  return false;
}

async function ensureOnTrendsPage(page, fallbackUrl) {
  const cur = (page.url() || "").toLowerCase();
  if (cur.indexOf("/trends") === -1) {
    console.log("    [Tu phuc hoi URL] -> Quay ve " + fallbackUrl);
    await page.goto(fallbackUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(2500);
    await waitForCloudflarePass(page);
  }
}

async function configureFooterOddsAndGmt7(page, fallbackUrl) {
  try {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(1000);

    const usLoc = page.locator('footer :text("US (")').first();
    if ((await usLoc.count()) > 0) {
      await usLoc.click({ timeout: 2500 }).catch(() => {});
      await page.waitForTimeout(800);
      const euOpt = page.locator('footer :text("EU (")').first();
      if ((await euOpt.count()) > 0) {
        await euOpt.click({ timeout: 2500 }).catch(() => {});
        await page.waitForTimeout(1500);
        console.log("  [Cai dat Chan trang] -> Da chuyen Odds sang EU");
      }
    }

    const tzLoc = page.locator('footer :text("(GMT")').first();
    if ((await tzLoc.count()) > 0) {
      const tzTxt = (await tzLoc.innerText().catch(() => "")) || "";
      if (tzTxt.indexOf("GMT+07:00") === -1) {
        await tzLoc.click({ timeout: 2500 }).catch(() => {});
        await page.waitForTimeout(800);
        const gmt7Opt = page.locator('footer :text("GMT+07:00")').first();
        if ((await gmt7Opt.count()) > 0) {
          await gmt7Opt.click({ timeout: 2500 }).catch(() => {});
          await page.waitForTimeout(1500);
          console.log("  [Cai dat Chan trang] -> Da chuyen Mui gio sang GMT+07:00");
        }
      }
    }

    await ensureOnTrendsPage(page, fallbackUrl);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(400);
  } catch (e) {}
}

async function clickMainTab(page, tabLabel, fallbackUrl) {
  try {
    await ensureOnTrendsPage(page, fallbackUrl);
    await page.evaluate(() => window.scrollTo(0, 0));
    const tabLoc = page.locator('main :text-is("' + tabLabel + '")').first();
    if ((await tabLoc.count()) > 0) {
      await tabLoc.click({ timeout: 2500 }).catch(() => {});
      await page.waitForTimeout(2000);
      console.log("  [Chuyen Tab] -> " + tabLabel);
    }
  } catch (e) {}
}

async function selectSportByHrefOrBar(page, sportConfig, fallbackUrl) {
  await ensureOnTrendsPage(page, fallbackUrl);
  await page.evaluate(() => window.scrollTo(0, 0));

  const hrefLoc = page.locator('main a[href$="/' + sportConfig.sportKey + '"], main a[href$="/' + sportConfig.sportKey + '/"]').first();
  if ((await hrefLoc.count()) > 0) {
    await hrefLoc.click({ timeout: 2500 }).catch(() => {});
    await page.waitForTimeout(2200);
    console.log("    [Chon Mon] -> " + sportConfig.label);
    return;
  }

  const clickedBar = await page.evaluate(({ barIdx, spLabel }) => {
    const root = document.querySelector("main") || document.body;
    const allNodes = Array.from(root.querySelectorAll("button, a, div[role='button'], div, span"));
    const allSportNode = allNodes.find((el) => {
      const t = (el.innerText || "").trim();
      return t === "All" && el.parentElement && el.parentElement.children.length >= 6 && el.parentElement.innerText.indexOf("Markets") === -1;
    });
    if (allSportNode && allSportNode.parentElement) {
      const siblings = Array.from(allSportNode.parentElement.children);
      const idx = siblings.indexOf(allSportNode);
      if (idx !== -1 && siblings.at(idx + barIdx)) {
        siblings.at(idx + barIdx).click();
        return "CLICKED_BAR_" + spLabel;
      }
    }
    return "NOT_FOUND";
  }, { barIdx: sportConfig.barIdx, spLabel: sportConfig.label });

  console.log("    [Chon Mon (Bar)] -> " + clickedBar);
  await page.waitForTimeout(2200);
}

async function openToolbarDropdownByDomLocator(page, controlType) {
  const prep = await page.evaluate((cType) => {
    const root = document.querySelector("main") || document.body;
    root.querySelectorAll("[data-s24-btn]").forEach((el) => el.removeAttribute("data-s24-btn"));

    const allNodes = Array.from(root.querySelectorAll("*"));
    const marketsLeaf = allNodes.find((el) => (el.innerText || "").trim() === "Markets" && el.children.length === 0);
    if (!marketsLeaf) return "NO_MARKETS";

    let toolbarRow = marketsLeaf.parentElement;
    for (let up = 0; up < 6; up++) {
      if (!toolbarRow) break;
      const txt = toolbarRow.innerText || "";
      if (txt.indexOf("Markets") !== -1 && txt.indexOf("Tournaments") !== -1 && toolbarRow.children.length >= 3) {
        break;
      }
      toolbarRow = toolbarRow.parentElement;
    }
    if (!toolbarRow) return "NO_TOOLBAR";

    const items = Array.from(toolbarRow.children);
    const marketsIdx = items.findIndex((child) => (child.innerText || "").indexOf("Markets") !== -1);
    if (marketsIdx === -1) return "NO_MARKETS_IDX";

    let targetWrapper = null;
    if (cType === "FILTER_ALL") {
      for (let i = 0; i < marketsIdx; i++) {
        const t = (items.at(i).innerText || "").trim().toLowerCase();
        if (t === "all" || t === "active" || t === "finished" || t === "safe bets only" || t === "uninterrupted streak") {
          targetWrapper = items.at(i);
          break;
        }
      }
    } else if (cType === "SORT_ARROW") {
      if (marketsIdx >= 2) {
        targetWrapper = items.at(0);
      }
    } else if (cType === "DATE_BTN") {
      for (let j = marketsIdx + 1; j < items.length; j++) {
        const t = (items.at(j).innerText || "").trim().toLowerCase();
        if (t === "date" || t === "day" || t === "today" || t === "tomorrow" || t === "after tomorrow") {
          targetWrapper = items.at(j);
          break;
        }
      }
    }

    if (!targetWrapper) return "NOT_FOUND";

    const currentTxt = (targetWrapper.innerText || "").trim().toLowerCase();
    if (cType === "DATE_BTN" && currentTxt === "today") return "ALREADY_TODAY";

    const clickable = targetWrapper.querySelector("button, [role='button']") || targetWrapper.firstElementChild || targetWrapper;
    clickable.setAttribute("data-s24-btn", "1");
    return "READY:" + currentTxt;
  }, controlType);

  if (prep === "ALREADY_TODAY") return "ALREADY_TODAY";
  if (!prep.startsWith("READY:")) return "";

  const btnLoc = page.locator('[data-s24-btn="1"]').first();
  if ((await btnLoc.count()) === 0) return "";

  await btnLoc.click({ timeout: 2500 }).catch(() => {});
  await page.waitForTimeout(850);
  return prep;
}

async function pickDropdownItemByDomLocator(page, optionLabels) {
  const found = await page.evaluate((labels) => {
    document.querySelectorAll("[data-s24-opt]").forEach((el) => el.removeAttribute("data-s24-opt"));
    const targets = labels.map((l) => l.toLowerCase());
    const leaves = Array.from(document.querySelectorAll("*")).filter((el) => {
      if (el.children.length > 0) return false;
      const t = (el.innerText || "").trim().toLowerCase();
      if (targets.indexOf(t) === -1) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });

    if (leaves.length === 0) return "";
    const chosenLeaf = leaves.at(leaves.length - 1);
    const clickBox = chosenLeaf.closest("label, li, button, [role='option'], [role='menuitem']") || chosenLeaf.parentElement || chosenLeaf;
    clickBox.setAttribute("data-s24-opt", "1");
    return (chosenLeaf.innerText || "").trim();
  }, optionLabels);

  if (!found) {
    await page.keyboard.press("Escape").catch(() => {});
    return "";
  }

  const optLoc = page.locator('[data-s24-opt="1"]').first();
  if ((await optLoc.count()) > 0) {
    await optLoc.click({ timeout: 2500 }).catch(() => {});
    await page.waitForTimeout(1600);
    return found;
  }
await page.keyboard.press("Escape").catch(() => {});
return "";
}
async function applyLiveFilters(page, sportLabel) {
await page.evaluate(() => window.scrollTo(0, 0));
// BUOC 1: BAM ALL (TREN THANH LOC) -> CHON ACTIVE
try {
const opened = await openToolbarDropdownByDomLocator(page, "FILTER_ALL");
if (opened === "READY:active") {
await page.keyboard.press("Escape").catch(() => {});
console.log("    [Buoc 1 Live - " + sportLabel + "] -> Da o san Active");
} else if (opened) {
const chosen = await pickDropdownItemByDomLocator(page, new Array("Active", "active"));
console.log("    [Buoc 1 Live - " + sportLabel + "] -> " + (chosen ? ("All -> " + chosen) : "Khong thay Active"));
} else {
console.log("    [Buoc 1 Live - " + sportLabel + "] -> Khong tim thay nut All");
}
} catch (e) {}
// BUOC 2: BAT SAFE BETS ONLY
try {
const toggled = await page.evaluate(() => {
const root = document.querySelector("main") || document.body;
const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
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
return "SKIPPED";
});
console.log("    [Buoc 2 Live Safe Bets - " + sportLabel + "] -> " + toggled);
if (toggled === "TURNED_ON") await page.waitForTimeout(1800);
} catch (e) {}
await page.evaluate(() => window.scrollTo(0, 0));
}
async function applyPrematchFilters(page, sportLabel) {
await page.evaluate(() => window.scrollTo(0, 0));
// BUOC 1: BAM MUI TEN XUONG (≡↓) -> CHON UPCOMING
try {
const openedSort = await openToolbarDropdownByDomLocator(page, "SORT_ARROW");
if (openedSort) {
const chosenSort = await pickDropdownItemByDomLocator(page, new Array("upcoming", "Upcoming"));
console.log("    [Buoc 1 Pre-match - " + sportLabel + "] -> " + (chosenSort ? ("Mui ten xuong -> " + chosenSort) : "Khong thay upcoming"));
} else {
console.log("    [Buoc 1 Pre-match - " + sportLabel + "] -> Khong tim thay nut mui ten xuong");
}
} catch (e) {}
// BUOC 2: BAM ALL -> CHON SAFE BETS ONLY
try {
const openedAll = await openToolbarDropdownByDomLocator(page, "FILTER_ALL");
if (openedAll === "READY:safe bets only") {
await page.keyboard.press("Escape").catch(() => {});
console.log("    [Buoc 2 Pre-match - " + sportLabel + "] -> Da o san Safe Bets only");
} else if (openedAll) {
const chosenSafe = await pickDropdownItemByDomLocator(page, new Array("Safe Bets only", "safe bets only"));
console.log("    [Buoc 2 Pre-match - " + sportLabel + "] -> " + (chosenSafe ? ("All -> " + chosenSafe) : "Khong thay Safe Bets only"));
} else {
console.log("    [Buoc 2 Pre-match - " + sportLabel + "] -> Khong tim thay nut All");
}
} catch (e) {}
// BUOC 3: BAM DATE -> CHON TODAY
try {
const openedDate = await openToolbarDropdownByDomLocator(page, "DATE_BTN");
if (openedDate === "ALREADY_TODAY") {
console.log("    [Buoc 3 Pre-match - " + sportLabel + "] -> Da o san Today");
} else if (openedDate) {
const chosenToday = await pickDropdownItemByDomLocator(page, new Array("Today", "today"));
console.log("    [Buoc 3 Pre-match - " + sportLabel + "] -> " + (chosenToday ? ("Date -> " + chosenToday) : "Khong thay Today"));
} else {
console.log("    [Buoc 3 Pre-match - " + sportLabel + "] -> Khong tim thay nut Date");
}
} catch (e) {}
await page.evaluate(() => window.scrollTo(0, 0));
}
async function getLiveTrackingTargetCount(page) {
return await page.evaluate(() => {
const BS = String.fromCharCode(92);
const reTrack = new RegExp("tracking" + BS + "s+([0-9]+)" + BS + "s+live", "i");
const root = document.querySelector("main") || document.body;
const m = (root.innerText || "").match(reTrack);
return m ? parseInt(m.at(1), 10) : 0;
});
}
async function loadAllLivePagination(page, sportLabel, targetLiveMatches) {
if (targetLiveMatches <= 0) return;
let prevCardCount = 0;
let stagnantRounds = 0;
for (let step = 1; step <= 10; step++) {
const currentCardCount = await page.evaluate(() => {
const root = document.querySelector("main") || document.body;
const imgs = Array.from(root.querySelectorAll("img[alt]")).filter((im) => {
const a = (im.getAttribute("alt") || "").trim();
return a && a !== "en" && a !== "Empty";
});
return Math.floor(imgs.length / 2);
});
console.log("    [Vong lap Live " + sportLabel + " buoc " + step + "] -> Hien thi ~" + currentCardCount + "/" + targetLiveMatches + " tran");
if (currentCardCount >= targetLiveMatches) break;
if (currentCardCount === prevCardCount) {
stagnantRounds++;
if (stagnantRounds >= 2) break;
} else {
stagnantRounds = 0;
}
prevCardCount = currentCardCount;
await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
await page.waitForTimeout(800);
const moreBtn = page.locator('main :text-is("Show more")').first();
if ((await moreBtn.count()) > 0) {
await moreBtn.click({ timeout: 2000 }).catch(() => {});
await page.waitForTimeout(1600);
} else {
await page.waitForTimeout(900);
}
}
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(300);
}
async function extractMatchesFromPage(page, sportConfig, isLiveMode, dateTags) {
const modeTag = isLiveMode ? "LIVE" : "UPCOMING";
const items = await page.evaluate(({ cfg, isLive, dTags }) => {
const BS = String.fromCharCode(92);
const results = new Array();
const betKeywordsLower = new Array("to win", "won", "lost", "total", "corners", "both teams", "handicap", "over", "under", "double chance", "win (inc. ot)", "1st half", "2nd half", "points", "games", "sets", "goals", "draw");
const ignoreExactTexts = new Array("halftime", "half time", "ended", "interrupted", "postponed", "live", "not started", "show more", "overtime", "penalties", "on pen.", "safe bets only", "uninterrupted streak", "active", "finished", "pre-match", "match result", "trends", "upcoming", "today", "tomorrow", "after tomorrow", "day", "date", "by top ranking", "streaks", "odds");
const finishedStatuses = new Array("ended", "finished", "ft", "aet", "after penalties", "postponed", "canceled", "cancelled", "interrupted");
const reMinuteSuffix = new RegExp("^([0-9]{1,3}(?:[+][0-9]+)?'|OT|ET|[0-9]{2}:[0-9]{2})$");
const rePeriodPrefix = new RegExp("^(H1|H2|1Q|2Q|3Q|4Q|Set [0-9]|Game [0-9]|S[0-9]|P1|P2|P3)$", "i");
const rePeriodMinute = new RegExp("^([0-9]{1,3}(?:[+][0-9]+)?'|[0-9]{1,2}:[0-9]{2})$");
const reDateTime = new RegExp("([0-9]{1,2}:[0-9]{2})" + BS + "s*[•·|-]?" + BS + "s*([0-9]{1,2}" + BS + ".[0-9]{2}|[0-9]{1,2}" + BS + "s+[A-Za-z]{3})?");
const reTimePrefixDot = new RegExp("^[0-9]{1,2}:[0-9]{2}" + BS + "s*•");
const reScoreNum = new RegExp("^[0-9]{1,3}$");
const reExtraStats = new RegExp("^[0-9]+:[0-9]+" + BS + "s*[0-9]+:[0-9]+$");
const reSingleOdds = new RegExp("^([0-9]+" + BS + ".[0-9]{1,2}|[+-][0-9]{3})$");
const reRangeOdds = new RegExp("^([0-9]+" + BS + ".[0-9]{1,2})" + BS + "s*-" + BS + "s*[0-9]+" + BS + ".[0-9]{1,2}$");
const reAnyNum = new RegExp("^([0-9]+(?:" + BS + ".[0-9]+)?|[+-][0-9]{3})$");
const root = document.querySelector("main") || document.body;
const allCards = Array.from(root.querySelectorAll("div")).filter((el) => {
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
if (matchedTime.length === 4) matchedTime = "0" + matchedTime;
matchedDateRaw = (dtMatch.at(2) || "").toLowerCase().trim();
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
let formattedItems = items.map((it) => {
const decimalOdds = normalizeDecimalOdds(it.rawOdds);
if (!decimalOdds) return null;
if (!it.isLive) {
const oddNum = parseFloat(decimalOdds);
if (isNaN(oddNum) || oddNum < 1.25 || oddNum > 2.20) return null;
}
return {
sport: it.sport,
countryLeague: it.countryLeague,
status: it.status,
homeTeam: it.homeTeam,
awayTeam: it.awayTeam,
scoreAndStats: it.scoreAndStats,
triggerText: it.triggerText,
betPick: it.betPick,
oddsAndResult: decimalOdds + " | " + (it.isLive ? "Đang chạy ⏳" : "Sắp đá 🕒"),
matchLink: it.matchLink
};
}).filter(Boolean);
if (!isLiveMode && formattedItems.length > 20) formattedItems = formattedItems.slice(0, 20);
console.log("    -> Thu duoc " + formattedItems.length + " keo [" + modeTag + "] cho mon " + sportConfig.label);
return formattedItems;
}
async function runAllSportsScraper() {
if (!WEBAPP_URL || !SECRET_TOKEN) { console.error("Thieu bien moi truong!"); process.exit(1); }
const dateTags = getVietnamTodayAndTomorrowTags();
console.log("Khung ngay quet (GMT+7): Hom nay = " + dateTags.todayText + " (" + dateTags.todayDot + ") | Rang sang mai = " + dateTags.tomorrowText + " (<= 06:30)");
const host = new Array("scores24", "live").join(".");
const liveRoot = "https://" + host + "/en/trends/live";
const upcomingBase = "https://" + host + "/en/trends/";
const sportsList = new Array(
{ sportKey: "soccer", label: "Soccer", barIdx: 1, defaultTag: "SOCCER", periodPrefix: "H", liveUrl: liveRoot, upcomingUrl: upcomingBase + "soccer" },
{ sportKey: "basketball", label: "Basketball", barIdx: 2, defaultTag: "BASKETBALL", periodPrefix: "Q", liveUrl: liveRoot, upcomingUrl: upcomingBase + "basketball" },
{ sportKey: "tennis", label: "Tennis", barIdx: 3, defaultTag: "TENNIS", periodPrefix: "S", liveUrl: liveRoot, upcomingUrl: upcomingBase + "tennis" }
);
const browser = await chromium.launch({
headless: true,
args: new Array("--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled")
});
try {
const context = await browser.newContext({
userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
viewport: { width: 1366, height: 900 },
locale: "en-US",
timezoneId: "Asia/Ho_Chi_Minh"
});
await context.addInitScript(() => {
Object.defineProperty(navigator, "webdriver", { get: () => undefined });
});
const page = await context.newPage();
console.log("[Mo trang duy nhat] -> " + liveRoot);
await page.goto(liveRoot, { waitUntil: "domcontentloaded", timeout: 45000 });
await page.waitForTimeout(5000);
await waitForCloudflarePass(page);
await page.waitForSelector("img[alt]", { timeout: 12000 }).catch(() => {});
await dismissCookieOnly(page);
await configureFooterOddsAndGmt7(page, liveRoot);
const allMatches = new Array();
const seenDedupeKeys = new Set();
await clickMainTab(page, "Live", liveRoot);
for (let i = 0; i < sportsList.length; i++) {
const sp = sportsList.at(i);
try {
console.log("[LIVE " + (i + 1) + "/3] Chon mon: " + sp.label);
await selectSportByHrefOrBar(page, sp, liveRoot);
await applyLiveFilters(page, sp.label);
const targetLiveCount = await getLiveTrackingTargetCount(page);
console.log("    [Muc tieu Live - " + sp.label + "] -> Currently tracking " + targetLiveCount + " live matches");
await loadAllLivePagination(page, sp.label, targetLiveCount);
const liveItems = await extractMatchesFromPage(page, sp, true, dateTags);
liveItems.forEach((it) => {
const dKey = (it.sport + "|" + it.homeTeam + "|" + it.awayTeam + "|" + it.betPick).toLowerCase();
if (!seenDedupeKeys.has(dKey)) { seenDedupeKeys.add(dKey); allMatches.push(it); }
});
} catch (errLive) { console.log("Canh bao LIVE " + sp.label + ": " + errLive.message); }
}
await clickMainTab(page, "Pre-match", upcomingBase + "soccer");
for (let j = 0; j < sportsList.length; j++) {
const spUp = sportsList.at(j);
try {
console.log("[PRE-MATCH " + (j + 1) + "/3] Chon mon: " + spUp.label);
await selectSportByHrefOrBar(page, spUp, spUp.upcomingUrl);
await applyPrematchFilters(page, spUp.label);
const upItems = await extractMatchesFromPage(page, spUp, false, dateTags);
upItems.forEach((it) => {
const dKey = (it.sport + "|" + it.homeTeam + "|" + it.awayTeam + "|" + it.betPick).toLowerCase();
if (!seenDedupeKeys.has(dKey)) { seenDedupeKeys.add(dKey); allMatches.push(it); }
});
} catch (errUp) { console.log("Canh bao PRE-MATCH " + spUp.label + ": " + errUp.message); }
}
console.log("Tong cong 6 luot quet: " + allMatches.length + " keo sach.");
const response = await fetch(WEBAPP_URL, {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({ secret: SECRET_TOKEN, source: "scores24_trends", matches: allMatches })
});
console.log("Phan hoi GAS: " + (await response.text()));
} finally {
await browser.close();
}
}
runAllSportsScraper().catch((err) => { console.error("Loi nghiem trong:", err); process.exit(1); });
