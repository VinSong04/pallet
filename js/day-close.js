import {
  db,
  doc,
  getDoc,
  setDoc,
  collection,
  query,
  where,
  limit,
  getDocs,
  serverTimestamp,
  loadShopSettings,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { getLocalDateString } from "./deduction.js";
import { logAudit } from "./audit.js";
import {
  DEFAULT_SHOP_SETTINGS,
  roundUSD,
  computeExpectedCash,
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
const rejectedDrawerAlert = document.getElementById("rejectedDrawerAlert");
const bdOpening = document.getElementById("bdOpening");
const bdSales = document.getElementById("bdSales");
const bdExpenses = document.getElementById("bdExpenses");
const bdPurchases = document.getElementById("bdPurchases");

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
let dayExpenses = [];
let dayPurchases = [];

function getPreviousDateStr(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() - 1);
  return getLocalDateString(d);
}

function updateDiffUI() {
  const openUSD = Math.max(0, Number(openingUsdInput.value) || 0);
  const openKHR = Math.max(0, Number(openingKhrInput.value) || 0);
  const expCash = computeExpectedCash({
    openingUSD: openUSD,
    openingKHR: openKHR,
    netCashSalesUSD,
    netCashSalesKHR,
    expenses: dayExpenses,
    purchases: dayPurchases,
  });

  if (bdOpening) bdOpening.textContent = `${formatUSD(openUSD)} · ${formatKHR(openKHR)}`;
  if (bdSales) bdSales.textContent = `${formatUSD(netCashSalesUSD)} · ${formatKHR(netCashSalesKHR)}`;
  if (bdExpenses) bdExpenses.textContent = `-${formatUSD(expCash.drawerExpensesUSD)} · -${formatKHR(expCash.drawerExpensesKHR)}`;
  if (bdPurchases) bdPurchases.textContent = `-${formatUSD(expCash.drawerPurchasesUSD)} · -${formatKHR(expCash.drawerPurchasesKHR)}`;

  kpiExpectedUsd.textContent = formatUSD(expCash.expectedUSD);
  kpiExpectedKhr.textContent = formatKHR(expCash.expectedKHR);

  const hasCounted = countedUsdInput.value !== "" || countedKhrInput.value !== "";
  if (!hasCounted) {
    diffUsdDisplay.textContent = "Enter counted cash";
    diffUsdDisplay.style.color = "var(--text-muted)";
    diffKhrDisplay.textContent = "Enter counted cash";
    diffKhrDisplay.style.color = "var(--text-muted)";
    combinedDiffDisplay.textContent = "—";
    return;
  }

  const countedUSD = Number(countedUsdInput.value) || 0;
  const countedKHR = Number(countedKhrInput.value) || 0;
  const diff = computeDayCloseDiff({
    expectedUSD: expCash.expectedUSD,
    expectedKHR: expCash.expectedKHR,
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

  const [summarySnap, closeSnap, prevCloseSnap, expSnap, purSnap] = await Promise.all([
    getDoc(doc(db, "dailySummary", dateStr)),
    getDoc(doc(db, "dayClose", dateStr)),
    getDoc(doc(db, "dayClose", prevDateStr)),
    getDocs(query(collection(db, "expenses"), where("date", "==", dateStr), limit(200))),
    getDocs(query(collection(db, "stockPurchases"), where("date", "==", dateStr), limit(200))),
  ]);

  const summary = summarySnap.exists() ? summarySnap.data() : {};
  netCashSalesUSD = roundUSD(summary.netCashExpected?.usd ?? 0);
  netCashSalesKHR = Math.round(summary.netCashExpected?.khr ?? 0);
  dayExpenses = expSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  dayPurchases = purSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  const rejectedDrawer = dayExpenses.filter((e) => e.status === "rejected" && e.paidFrom === "drawer");
  if (rejectedDrawerAlert) {
    if (rejectedDrawer.length > 0) {
      const details = rejectedDrawer
        .map((e) => `${e.category} (${e.currency === "KHR" ? formatKHR(e.amount) : formatUSD(e.amount)})`)
        .join(", ");
      rejectedDrawerAlert.textContent = `Rejected drawer expense(s) still deducted from expected cash: ${details}`;
      rejectedDrawerAlert.classList.remove("hidden");
    } else {
      rejectedDrawerAlert.classList.add("hidden");
    }
  }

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
    // Blind count: leave counted cash blank until staff enters actual count
    countedUsdInput.value = "";
    countedKhrInput.value = "";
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
    const expCash = computeExpectedCash({
      openingUSD,
      openingKHR,
      netCashSalesUSD,
      netCashSalesKHR,
      expenses: dayExpenses,
      purchases: dayPurchases,
    });
    const expectedUSD = expCash.expectedUSD;
    const expectedKHR = expCash.expectedKHR;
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
      drawerExpensesUSD: expCash.drawerExpensesUSD,
      drawerExpensesKHR: expCash.drawerExpensesKHR,
      drawerPurchasesUSD: expCash.drawerPurchasesUSD,
      drawerPurchasesKHR: expCash.drawerPurchasesKHR,
      netCashMovementUSD: expCash.netCashMovementUSD,
      netCashMovementKHR: expCash.netCashMovementKHR,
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
