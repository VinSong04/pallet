import {
  db,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
  loadShopSettings,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { getLocalDateString } from "./deduction.js";
import { logAudit } from "./audit.js";
import {
  DEFAULT_SHOP_SETTINGS,
  roundUSD,
  computeDayCloseDiff,
  formatUSD,
  formatKHR,
} from "./money.js";

const loadingSection = document.getElementById("loadingSection");
const mainSection = document.getElementById("mainSection");
const headerSub = document.getElementById("headerSub");

const closeDateInput = document.getElementById("closeDateInput");
const kpiNetCashUsd = document.getElementById("kpiNetCashUsd");
const kpiNetCashKhr = document.getElementById("kpiNetCashKhr");
const kpiExpectedUsd = document.getElementById("kpiExpectedUsd");
const kpiExpectedKhr = document.getElementById("kpiExpectedKhr");

const openingUsdInput = document.getElementById("openingUsdInput");
const openingKhrInput = document.getElementById("openingKhrInput");
const countedUsdInput = document.getElementById("countedUsdInput");
const countedKhrInput = document.getElementById("countedKhrInput");
const diffUsdDisplay = document.getElementById("diffUsdDisplay");
const diffKhrDisplay = document.getElementById("diffKhrDisplay");
const closeRateLabel = document.getElementById("closeRateLabel");
const combinedDiffDisplay = document.getElementById("combinedDiffDisplay");
const closeNotesInput = document.getElementById("closeNotesInput");
const dayCloseForm = document.getElementById("dayCloseForm");
const closeFeedback = document.getElementById("closeFeedback");

let currentUser = null;
let shopSettings = { ...DEFAULT_SHOP_SETTINGS };
let netCashSalesUSD = 0;
let netCashSalesKHR = 0;

function getPreviousDateStr(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() - 1);
  return getLocalDateString(d);
}

function updateDiffUI() {
  const openUSD = Math.max(0, Number(openingUsdInput.value) || 0);
  const openKHR = Math.max(0, Number(openingKhrInput.value) || 0);
  const expectedUSD = roundUSD(openUSD + netCashSalesUSD);
  const expectedKHR = Math.round(openKHR + netCashSalesKHR);

  kpiExpectedUsd.textContent = formatUSD(expectedUSD);
  kpiExpectedKhr.textContent = formatKHR(expectedKHR);

  const countedUSD = Number(countedUsdInput.value) || 0;
  const countedKHR = Number(countedKhrInput.value) || 0;
  const diff = computeDayCloseDiff({
    expectedUSD,
    expectedKHR,
    countedUSD,
    countedKHR,
    rate: shopSettings.exchangeRateKHR,
  });

  diffUsdDisplay.textContent = formatUSD(diff.diffUSD);
  diffUsdDisplay.style.color = diff.diffUSD === 0 ? "var(--success)" : "var(--warning)";
  diffKhrDisplay.textContent = formatKHR(diff.diffKHR);
  diffKhrDisplay.style.color = diff.diffKHR === 0 ? "var(--success)" : "var(--warning)";
  combinedDiffDisplay.textContent = formatUSD(diff.combinedDiffUSD);
}

async function loadDayData(dateStr) {
  closeFeedback.textContent = "";
  const prevDateStr = getPreviousDateStr(dateStr);

  const [summarySnap, closeSnap, prevCloseSnap] = await Promise.all([
    getDoc(doc(db, "dailySummary", dateStr)),
    getDoc(doc(db, "dayClose", dateStr)),
    getDoc(doc(db, "dayClose", prevDateStr)),
  ]);

  const summary = summarySnap.exists() ? summarySnap.data() : {};
  netCashSalesUSD = roundUSD(summary.netCashExpected?.usd ?? 0);
  netCashSalesKHR = Math.round(summary.netCashExpected?.khr ?? 0);

  kpiNetCashUsd.textContent = formatUSD(netCashSalesUSD);
  kpiNetCashKhr.textContent = formatKHR(netCashSalesKHR);

  if (closeSnap.exists()) {
    const dc = closeSnap.data();
    openingUsdInput.value = dc.openingUSD ?? 0;
    openingKhrInput.value = dc.openingKHR ?? 0;
    countedUsdInput.value = dc.countedUSD ?? 0;
    countedKhrInput.value = dc.countedKHR ?? 0;
    closeNotesInput.value = dc.notes || "";
  } else {
    const prev = prevCloseSnap.exists() ? prevCloseSnap.data() : null;
    openingUsdInput.value = prev?.countedUSD ?? 0;
    openingKhrInput.value = prev?.countedKHR ?? 0;
    countedUsdInput.value = roundUSD((prev?.countedUSD ?? 0) + netCashSalesUSD);
    countedKhrInput.value = Math.round((prev?.countedKHR ?? 0) + netCashSalesKHR);
    closeNotesInput.value = "";
  }

  updateDiffUI();
}

[openingUsdInput, openingKhrInput, countedUsdInput, countedKhrInput].forEach((el) => {
  el.addEventListener("input", updateDiffUI);
});

closeDateInput.addEventListener("change", () => {
  if (closeDateInput.value) loadDayData(closeDateInput.value);
});

dayCloseForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  closeFeedback.textContent = "Saving...";
  try {
    const dateStr = closeDateInput.value;
    const openingUSD = roundUSD(Math.max(0, Number(openingUsdInput.value) || 0));
    const openingKHR = Math.round(Math.max(0, Number(openingKhrInput.value) || 0));
    const expectedUSD = roundUSD(openingUSD + netCashSalesUSD);
    const expectedKHR = Math.round(openingKHR + netCashSalesKHR);
    const countedUSD = roundUSD(Math.max(0, Number(countedUsdInput.value) || 0));
    const countedKHR = Math.round(Math.max(0, Number(countedKhrInput.value) || 0));

    const diff = computeDayCloseDiff({
      expectedUSD,
      expectedKHR,
      countedUSD,
      countedKHR,
      rate: shopSettings.exchangeRateKHR,
    });

    await setDoc(doc(db, "dayClose", dateStr), {
      date: dateStr,
      openingUSD,
      openingKHR,
      expectedUSD,
      expectedKHR,
      countedUSD,
      countedKHR,
      diffUSD: diff.diffUSD,
      diffKHR: diff.diffKHR,
      combinedDiffUSD: diff.combinedDiffUSD,
      exchangeRate: shopSettings.exchangeRateKHR,
      notes: closeNotesInput.value.trim(),
      closedByUid: currentUser.uid,
      closedByName: currentUser.name,
      closedAt: serverTimestamp(),
    });

    if (currentUser.role === "admin") {
      await logAudit({
        actorUid: currentUser.uid,
        actorName: currentUser.name,
        action: "DAY_CLOSE",
        targetId: dateStr,
        details: { diffUSD: diff.diffUSD, diffKHR: diff.diffKHR, combinedDiffUSD: diff.combinedDiffUSD },
      });
    }

    closeFeedback.textContent = "Day Close saved!";
  } catch (err) {
    closeFeedback.textContent = `Error: ${err.message}`;
  }
});

requireRoleGuard("day-close.html", async (profile) => {
  currentUser = profile;
  shopSettings = await loadShopSettings();
  closeRateLabel.textContent = shopSettings.exchangeRateKHR.toLocaleString("en-US");
  headerSub.textContent = `${profile.name} · Rate: ${formatKHR(shopSettings.exchangeRateKHR)} / $1`;

  const today = getLocalDateString(new Date());
  closeDateInput.value = today;
  await loadDayData(today);

  loadingSection.classList.add("hidden");
  mainSection.classList.remove("hidden");
});
