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

async function applyLiveFilters(page, sportLabel) {
  try {
    const statusAllLoc = page.locator('main :text-is("All")').first();
    if ((await statusAllLoc.count()) > 0) {
      await statusAllLoc.click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(700);
      const actOpt = page.locator(':text-is("Active")').first();
      if ((await actOpt.count()) > 0) {
        await actOpt.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(1500);
        console.log("    [Trang thai Live - " + sportLabel + "] -> Active");
      }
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

async function applyPrematchSortThenToday(page, sportLabel) {
  await page.evaluate(() => window.scrollTo(0, 0));

  // BUOC 1: BAM ICON SAP XEP (3 GACH BEN TRAI NUT ALL) -> CHON UPCOMING TRUOC
  try {
    const marked = await page.evaluate(() => {
