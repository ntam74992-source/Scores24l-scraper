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
  } catch (e) {}
}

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

async function purgeAdsAndPopups(page) {
  try {
    await page.keyboard.press("Escape").catch(() => {});
    await page.evaluate(() => {
      document.querySelectorAll("iframe, ins, [class*='banner'], [class*='promo'], [id*='banner'], [class*='popup'], [class*='modal']").forEach((el) => {
        if (!el.closest("main")) el.remove();
      });
      document.querySelectorAll("div, section, aside").forEach((el) => {
        if (el.closest("main")) return;
        const st = window.getComputedStyle(el);
        if ((st.position === "fixed" || st.position === "sticky") && el.offsetHeight > 30) {
          el.remove();
        }
      });
      const okBtn = Array.from(document.querySelectorAll("button")).find((b) => (b.innerText || "").trim() === "OK");
      if (okBtn) okBtn.click();
    });
  } catch (e) {}
}

async function configureFooterOddsAndGmt7(page, firstUrl) {
  try {
    await page.goto(firstUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(2500);
    await purgeAdsAndPopups(page);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(1000);

    const oddsStatus = await page.evaluate(() => {
      const footer = document.querySelector("footer") || document.body;
      const btns = Array.from(footer.querySelectorAll("button, div[role='button']"));
      const usBtn = btns.find((b) => (b.innerText || "").indexOf("US (") !== -1);
      if (usBtn) { usBtn.click(); return "OPENED_US"; }
      const euBtn = btns.find((b) => (b.innerText || "").indexOf("EU (") !== -1);
      if (euBtn) return "ALREADY_EU";
      return "NOT_FOUND";
    });

    if (oddsStatus === "OPENED_US") {
      await page.waitForTimeout(700);
      await page.evaluate(() => {
        const opts = Array.from(document.querySelectorAll("div, li, button, span"));
        const euOpt = opts.find((el) => (el.innerText || "").trim().indexOf("EU (") === 0 && el.children.length === 0);
        if (euOpt) euOpt.click();
      });
      await page.waitForTimeout(1200);
      console.log("  [Cai dat Chan trang] -> Da chuyen Odds sang EU");
    }

    const tzStatus = await page.evaluate(() => {
      const footer = document.querySelector("footer") || document.body;
      const btns = Array.from(footer.querySelectorAll("button, div[role='button']"));
      const tzBtn = btns.find((b) => (b.innerText || "").indexOf("(GMT") !== -1);
      if (!tzBtn) return "NOT_FOUND";
      if ((tzBtn.innerText || "").indexOf("GMT+07:00") !== -1) return "ALREADY_GMT7";
      tzBtn.click();
      return "OPENED_TZ";
    });

    if (tzStatus === "OPENED_TZ") {
      await page.waitForTimeout(700);
      await page.evaluate(() => {
        const opts = Array.from(document.querySelectorAll("div, li, button, span"));
        const gmt7 = opts.find((el) => (el.innerText || "").indexOf("(GMT+07:00)") !== -1 && el.children.length === 0);
        if (gmt7) gmt7.click();
      });
      await page.waitForTimeout(1500);
      console.log("  [Cai dat Chan trang] -> Da chuyen Mui gio sang GMT+07:00");
    }

    await page.evaluate(() => window.scrollTo(0, 0));
  } catch (e) {}
}

async function selectSportInLivePage(page, sportConfig) {
  await purgeAdsAndPopups(page);
  const clicked = await page.evaluate(({ barIdx, spLabel }) => {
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
        const target = siblings.at(idx + barIdx);
        target.click();
        const inner = target.querySelector("a, button, div[role='button']");
        if (inner && inner.click) inner.click();
        return "CLICKED_BAR_" + spLabel;
      }
    }
    return "NOT_FOUND";
  }, { barIdx: sportConfig.liveBarIdx, spLabel: sportConfig.label });

  console.log("    [Chon mon Live] -> " + clicked);
  await page.waitForTimeout(2200);
  await purgeAdsAndPopups(page);
}

async function applyLiveFilters(page, sportLabel) {
  try {
    const openedAll = await page.evaluate(() => {
      const root = document.querySelector("main") || document.body;
      const els = Array.from(root.querySelectorAll("button, div[role='button'], span, div"));
      const allFilter = els.find((el) => (el.innerText || "").trim() === "All" && el.parentElement && el.parentElement.innerText.indexOf("Markets") !== -1 && el.children.length <= 2);
      if (allFilter) { allFilter.click(); return "OPENED_ALL"; }
      return "NOT_FOUND";
    });
    if (openedAll === "OPENED_ALL") {
      await page.waitForTimeout(700);
      await page.evaluate(() => {
        const root = document.querySelector("main") || document.body;
        const opts = Array.from(root.querySelectorAll("div, li, button, span"));
        const act = opts.find((el) => (el.innerText || "").trim() === "Active" && el.children.length === 0);
        if (act) act.click();
      });
      await page.waitForTimeout(1500);
      console.log("    [Trang thai Live - " + sportLabel + "] -> Active");
    }
  } catch (e) {}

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
    console.log("    [Safe Bets only - " + sportLabel + "] -> " + toggled);
    if (toggled === "TURNED_ON") await page.waitForTimeout(1800);
  } catch (e) {}

  await purgeAdsAndPopups(page);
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
await purgeAdsAndPopups(page);
const clickedMore = await page.evaluate(() => {
const root = document.querySelector("main") || document.body;
const btns = Array.from(root.querySelectorAll("button, a, div[role='button']"));
const moreBtn = btns.find((b) => {
const t = (b.innerText || "").trim().toLowerCase();
return t === "show more" || t === "load more" || t === "next";
});
if (moreBtn) { moreBtn.click(); return "CLICKED_MORE"; }
return "NONE";
});
if (clickedMore === "NONE") await page.waitForTimeout(900);
else await page.waitForTimeout(1600);
}
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(300);
}
async function applyPrematchFiltersDomOnly(page, sportLabel) {
await purgeAdsAndPopups(page);
try {
const dateStep = await page.evaluate(() => {
const root = document.querySelector("main") || document.body;
const nodes = Array.from(root.querySelectorAll("button, div[role='button'], div, span"));
const dateBtn = nodes.find((el) => {
const t = (el.innerText || "").trim();
return t === "Date" && el.parentElement && el.parentElement.innerText.indexOf("Markets") !== -1 && el.children.length <= 2;
});
if (!dateBtn) return "NO_DATE_BTN";
dateBtn.click();
return "OPENED_DATE";
});
if (dateStep === "OPENED_DATE") {
await page.waitForTimeout(700);
const pickedToday = await page.evaluate(() => {
const root = document.querySelector("main") || document.body;
const opts = Array.from(root.querySelectorAll("div, li, button, span, label"));
const todayOpt = opts.find((el) => (el.innerText || "").trim() === "Today" && el.children.length === 0);
if (todayOpt) {
todayOpt.click();
if (todayOpt.parentElement && todayOpt.parentElement.click) todayOpt.parentElement.click();
return "SELECTED_TODAY";
}
return "NO_TODAY_OPT";
});
await page.waitForTimeout(1600);
console.log("    [Loc Ngay Pre-match - " + sportLabel + "] -> " + dateStep + " / " + pickedToday);
}
} catch (e) {}
try {
const sortStep = await page.evaluate(() => {
const root = document.querySelector("main") || document.body;
const nodes = Array.from(root.querySelectorAll("button, div[role='button'], div, span"));
const marketsNode = nodes.find((el) => (el.innerText || "").trim() === "Markets" && el.children.length <= 2);
if (!marketsNode) return "NO_MARKETS";
let bar = marketsNode.parentElement;
for (let up = 0; up < 5; up++) {
if (!bar) break;
const txt = bar.innerText || "";
if (txt.indexOf("Markets") !== -1 && txt.indexOf("Tournaments") !== -1) {
const first = bar.firstElementChild;
if (first) {
first.click();
const inner = first.querySelector("button, div[role='button'], svg");
if (inner && inner.click) inner.click();
return "OPENED_SORT";
}
}
bar = bar.parentElement;
}
return "NO_BAR";
});
if (sortStep === "OPENED_SORT") {
await page.waitForTimeout(700);
const pickedUpcoming = await page.evaluate(() => {
const root = document.querySelector("main") || document.body;
const opts = Array.from(root.querySelectorAll("div, li, button, span, label"));
const upOpt = opts.find((el) => (el.innerText || "").trim().toLowerCase() === "upcoming" && el.children.length === 0);
if (upOpt) {
upOpt.click();
if (upOpt.parentElement && upOpt.parentElement.click) upOpt.parentElement.click();
return "SELECTED_UPCOMING";
}
return "NO_UPCOMING_OPT";
});
await page.waitForTimeout(1800);
console.log("    [Sap xep Pre-match - " + sportLabel + "] -> " + sortStep + " / " + pickedUpcoming);
}
} catch (e) {}
await purgeAdsAndPopups(page);
await page.evaluate(() => window.scrollTo(0, 0));
}
async function extractMatchesFromPage(page, sportConfig, isLiveMode, dateTags) {
const modeTag = isLiveMode ? "LIVE" : "UPCOMING";
const items = await page.evaluate(({ cfg, isLive, dTags }) => {
const BS = String.fromCharCode(92);
const results = new Array();
const betKeywordsLower = new Array("to win", "won", "lost", "total", "corners", "both teams", "handicap", "over", "under", "double chance", "win (inc. ot)", "1st half", "2nd half", "points", "games", "sets", "goals", "draw");
const ignoreExactTexts = new Array("halftime", "half time", "ended", "interrupted", "postponed", "live", "not started", "show more", "overtime", "penalties", "on pen.", "safe bets only", "active", "pre-match", "match result", "trends", "upcoming", "today", "tomorrow");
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
results.push({ sport: cfg.sportKey, countryLeague: countryLeague, status: formattedStatus, homeTeam: homeTeam, awayTeam: awayTeam, scoreAndStats: scoreAndStats, triggerText: triggerText, betPick: line, rawOdds: rawOdds, matchLink: matchLink, isLive: isLive });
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
return { sport: it.sport, countryLeague: it.countryLeague, status: it.status, homeTeam: it.homeTeam, awayTeam: it.awayTeam, scoreAndStats: it.scoreAndStats, triggerText: it.triggerText, betPick: it.betPick, oddsAndResult: decimalOdds + " | " + (it.isLive ? "Đang chạy ⏳" : "Sắp đá 🕒"), matchLink: it.matchLink };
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
{ sportKey: "soccer", label: "Soccer", liveBarIdx: 1, defaultTag: "SOCCER", periodPrefix: "H", liveUrl: liveRoot, upcomingUrl: upcomingBase + "soccer" },
{ sportKey: "basketball", label: "Basketball", liveBarIdx: 2, defaultTag: "BASKETBALL", periodPrefix: "Q", liveUrl: liveRoot, upcomingUrl: upcomingBase + "basketball" },
{ sportKey: "tennis", label: "Tennis", liveBarIdx: 3, defaultTag: "TENNIS", periodPrefix: "S", liveUrl: liveRoot, upcomingUrl: upcomingBase + "tennis" }
);
const browser = await chromium.launch({ headless: true, args: new Array("--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage") });
try {
const context = await browser.newContext({
userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
viewport: { width: 1366, height: 900 },
locale: "en-US",
timezoneId: "Asia/Ho_Chi_Minh"
});
const page = await context.newPage();
await page.route("**/*", (route) => {
const u = route.request().url().toLowerCase();
if (
u.indexOf("betonline") !== -1 || u.indexOf("bovada") !== -1 || u.indexOf("1win") !== -1 ||
u.indexOf("doubleclick") !== -1 || u.indexOf("googlesyndication") !== -1 ||
u.indexOf("/sportsbooks") !== -1 || u.indexOf("/bookmakers") !== -1 || u.indexOf("/bonuses") !== -1
) {
return route.abort();
}
return route.continue();
});
await configureFooterOddsAndGmt7(page, liveRoot);
const allMatches = new Array();
const seenDedupeKeys = new Set();
await page.goto(liveRoot, { waitUntil: "domcontentloaded", timeout: 45000 });
await page.waitForSelector("img[alt]", { timeout: 12000 }).catch(() => {});
await page.waitForTimeout(2000);
await purgeAdsAndPopups(page);
for (let i = 0; i < sportsList.length; i++) {
const sp = sportsList.at(i);
try {
console.log("[LIVE " + (i + 1) + "/3] Chon mon: " + sp.label);
await selectSportInLivePage(page, sp);
await applyLiveFilters(page, sp.label);
const targetLiveCount = await getLiveTrackingTargetCount(page);
console.log("    [Muc tieu Live - " + sp.label + "] -> Currently tracking " + targetLiveCount + " live matches");
await loadAllLivePagination(page, sp.label, targetLiveCount);
await saveDebugShot(page, "0" + (i + 1) + "live" + sp.sportKey + ".png");
const liveItems = await extractMatchesFromPage(page, sp, true, dateTags);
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
await page.goto(spUp.upcomingUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
await page.waitForSelector("img[alt]", { timeout: 12000 }).catch(() => {});
await page.waitForTimeout(2500);
await purgeAdsAndPopups(page);
await page.evaluate(() => window.scrollTo(0, 0));
await applyPrematchFiltersDomOnly(page, spUp.label);
await saveDebugShot(page, "0" + (j + 4) + "prematch" + spUp.sportKey + ".png");
const upItems = await extractMatchesFromPage(page, spUp, false, dateTags);
upItems.forEach((it) => {
const dKey = (it.sport + "|" + it.homeTeam + "|" + it.awayTeam + "|" + it.betPick).toLowerCase();
if (!seenDedupeKeys.has(dKey)) { seenDedupeKeys.add(dKey); allMatches.push(it); }
});
} catch (errUp) { console.log("Canh bao PRE-MATCH " + spUp.label + ": " + errUp.message); }
}
console.log("Tong cong 6 luot quet: " + allMatches.length + " keo sach.");
const response = await fetch(WEBAPP_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret: SECRET_TOKEN, source: "scores24_trends", matches: allMatches }) });
console.log("Phan hoi GAS: " + (await response.text()));
} finally {
await browser.close();
}
}
runAllSportsScraper().catch((err) => { console.error("Loi nghiem trong:", err); process.exit(1); });
