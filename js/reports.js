import {
  db,
  doc,
  getDoc,
  collection,
  query,
  where,
  limit,
  getDocs,
  loadShopSettings,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { getLocalDateString, getLocalMonthString } from "./deduction.js";
import { getPhnomPenhDateKey } from "./payroll-calc.js";
import {
  DEFAULT_SHOP_SETTINGS,
  roundUSD,
  computeExpectedCash,
  formatUSD,
  formatKHR,
  formatBoth,
} from "./money.js";

const loadingSection = document.getElementById("loadingSection");
const mainSection = document.getElementById("mainSection");
const headerSub = document.getElementById("headerSub");

const reportModeSelect = document.getElementById("reportModeSelect");
const dayPickerGroup = document.getElementById("dayPickerGroup");
const reportDayInput = document.getElementById("reportDayInput");
const monthPickerGroup = document.getElementById("monthPickerGroup");
const reportMonthInput = document.getElementById("reportMonthInput");
const loadReportBtn = document.getElementById("loadReportBtn");
const exportSummaryCsvBtn = document.getElementById("exportSummaryCsvBtn");
const exportSalesCsvBtn = document.getElementById("exportSalesCsvBtn");
const printReportBtn = document.getElementById("printReportBtn");
const copySummaryBtn = document.getElementById("copySummaryBtn");
const copySummaryFeedback = document.getElementById("copySummaryFeedback");
const kpiProfitCard = document.getElementById("kpiProfitCard");

const dayCloseDiffAlert = document.getElementById("dayCloseDiffAlert");
const kpiTotalRev = document.getElementById("kpiTotalRev");
const kpiComparisonText = document.getElementById("kpiComparisonText");
const kpiOrdersAvg = document.getElementById("kpiOrdersAvg");
const kpiItemsSoldText = document.getElementById("kpiItemsSoldText");
const kpiPaymentSplit = document.getElementById("kpiPaymentSplit");
const kpiProfitVoids = document.getElementById("kpiProfitVoids");
const kpiExpensesSub = document.getElementById("kpiExpensesSub");

const chartTitle = document.getElementById("chartTitle");
const chartUsdBtn = document.getElementById("chartUsdBtn");
const chartKhrBtn = document.getElementById("chartKhrBtn");
const revenueChartContainer = document.getElementById("revenueChartContainer");

const monthlyInsightsCard = document.getElementById("monthlyInsightsCard");
const dailyExpensesCard = document.getElementById("dailyExpensesCard");
const dailyExpTotalsBadge = document.getElementById("dailyExpTotalsBadge");
const dailyNetCashText = document.getElementById("dailyNetCashText");
const dailyExpensesBody = document.getElementById("dailyExpensesBody");
const monthlyExpensesCard = document.getElementById("monthlyExpensesCard");
const monthlyStockPurchasesText = document.getElementById("monthlyStockPurchasesText");
const monthlyExpenseCatBody = document.getElementById("monthlyExpenseCatBody");
const bestDayText = document.getElementById("bestDayText");
const weekdayPatternBody = document.getElementById("weekdayPatternBody");
const categoryBreakdownBody = document.getElementById("categoryBreakdownBody");
const productBreakdownBody = document.getElementById("productBreakdownBody");
const topSlowCard = document.getElementById("topSlowCard");
const top10List = document.getElementById("top10List");
const slowestList = document.getElementById("slowestList");

let shopSettings = { ...DEFAULT_SHOP_SETTINGS };
let currentSummaries = [];
let currentChartEntries = [];
let chartCurrency = "USD";

function fmt(usd, khr) {
  return formatBoth(usd, khr, shopSettings.displayMode || "both");
}

function shiftDateStr(dateStr, deltaDays) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + deltaDays);
  return getLocalDateString(d);
}

function prevMonthStr(monthStr) {
  const [y, m] = monthStr.split("-").map(Number);
  const d = new Date(y, m - 2, 1);
  return getLocalMonthString(d);
}

function renderChart() {
  chartUsdBtn.className = chartCurrency === "USD" ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm";
  chartKhrBtn.className = chartCurrency === "KHR" ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm";

  if (currentChartEntries.length === 0) {
    revenueChartContainer.innerHTML = `<p class="text-muted">No chart data available.</p>`;
    return;
  }

  const values = currentChartEntries.map((e) =>
    chartCurrency === "USD" ? roundUSD(e.usd || 0) : Math.round(e.khr || 0)
  );
  const maxVal = Math.max(1, ...values);
  const barW = 38;
  const gap = 12;
  const chartH = 150;
  const width = Math.max(320, currentChartEntries.length * (barW + gap) + 20);

  const bars = currentChartEntries
    .map((e, idx) => {
      const val = values[idx];
      const h = Math.max(2, Math.round((val / maxVal) * (chartH - 30)));
      const x = 12 + idx * (barW + gap);
      const y = chartH - h - 22;
      const valLabel = chartCurrency === "USD" ? `$${val.toFixed(0)}` : `${Math.round(val / 1000)}k`;
      return `
        <g>
          <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="4" fill="var(--accent)" />
          <text x="${x + barW / 2}" y="${y - 4}" text-anchor="middle" fill="var(--text)" font-size="10">${valLabel}</text>
          <text x="${x + barW / 2}" y="${chartH - 6}" text-anchor="middle" fill="var(--text-muted)" font-size="10">${e.label}</text>
        </g>
      `;
    })
    .join("");

  revenueChartContainer.innerHTML = `
    <svg width="${width}" height="${chartH}" viewBox="0 0 ${width} ${chartH}" role="img" aria-label="Revenue chart">
      ${bars}
    </svg>
  `;
}

function renderBreakdowns(summaries) {
  let totalQty = 0;
  const prodMap = new Map();
  const catMap = new Map();

  for (const s of summaries) {
    for (const [pid, info] of Object.entries(s.products || {})) {
      const q = Number(info.qty) || 0;
      if (q <= 0) continue;
      totalQty += q;
      const cur = prodMap.get(pid) || { name: info.name || pid, qty: 0, usd: 0, khr: 0 };
      cur.qty += q;
      cur.usd += Number(info.revenueUSD) || 0;
      cur.khr += Number(info.revenueKHR) || 0;
      prodMap.set(pid, cur);
    }
    for (const [cat, info] of Object.entries(s.byCategory || {})) {
      const q = Number(info.qty) || 0;
      if (q <= 0) continue;
      const cur = catMap.get(cat) || { name: cat, qty: 0, usd: 0, khr: 0 };
      cur.qty += q;
      cur.usd += Number(info.revenueUSD) || 0;
      cur.khr += Number(info.revenueKHR) || 0;
      catMap.set(cat, cur);
    }
  }

  const sortedProds = [...prodMap.values()].sort((a, b) => b.qty - a.qty);
  productBreakdownBody.innerHTML = sortedProds.length
    ? sortedProds
        .map((p) => {
          const share = totalQty > 0 ? ((p.qty / totalQty) * 100).toFixed(1) : "0.0";
          return `
            <tr>
              <td>${p.name}</td>
              <td>${p.qty}</td>
              <td>${share}%</td>
              <td>${fmt(p.usd, p.khr)}</td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="4" class="text-muted">No item sales recorded.</td></tr>`;

  const sortedCats = [...catMap.values()].sort((a, b) => b.qty - a.qty);
  categoryBreakdownBody.innerHTML = sortedCats.length
    ? sortedCats
        .map((c) => {
          const share = totalQty > 0 ? ((c.qty / totalQty) * 100).toFixed(1) : "0.0";
          return `
            <tr>
              <td>${c.name}</td>
              <td>${c.qty}</td>
              <td>${fmt(c.usd, c.khr)}</td>
              <td>${share}%</td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="4" class="text-muted">No category data.</td></tr>`;

  // Top 10 & Slowest
  top10List.innerHTML = sortedProds
    .slice(0, 10)
    .map((p) => `<li>${p.name} — ${p.qty} (${fmt(p.usd, p.khr)})</li>`)
    .join("") || `<li class="text-muted">—</li>`;

  const slowest = [...sortedProds].reverse().slice(0, 10);
  slowestList.innerHTML = slowest
    .map((p) => `<li>${p.name} — ${p.qty} (${fmt(p.usd, p.khr)})</li>`)
    .join("") || `<li class="text-muted">—</li>`;
}

async function loadSingleDayReport(dateStr) {
  monthlyInsightsCard.classList.add("hidden");
  topSlowCard.classList.add("hidden");
  monthlyExpensesCard?.classList.add("hidden");
  dailyExpensesCard?.classList.remove("hidden");
  chartTitle.textContent = `Sales by Hour (${dateStr})`;

  const yestStr = shiftDateStr(dateStr, -1);
  const lastWeekStr = shiftDateStr(dateStr, -7);

  const [todaySnap, yestSnap, lwSnap, closeSnap, expSnap, purSnap] = await Promise.all([
    getDoc(doc(db, "dailySummary", dateStr)),
    getDoc(doc(db, "dailySummary", yestStr)),
    getDoc(doc(db, "dailySummary", lastWeekStr)),
    getDoc(doc(db, "dayClose", dateStr)),
    getDocs(query(collection(db, "expenses"), where("date", "==", dateStr), limit(200))),
    getDocs(query(collection(db, "stockPurchases"), where("date", "==", dateStr), limit(200))),
  ]);

  const d = todaySnap.exists() ? todaySnap.data() : {};
  currentSummaries = todaySnap.exists() ? [{ id: dateStr, ...d }] : [];

  const totalUSD = Number(d.totalUSD) || 0;
  const totalKHR = Number(d.totalKHR) || 0;
  const orders = Number(d.saleCount) || 0;
  const itemsSold = Number(d.itemsSold) || 0;
  const avgUSD = orders > 0 ? roundUSD(totalUSD / orders) : 0;
  const voids = Number(d.voidCount) || 0;
  const cogsUSD = Number(d.totalCostUSD) || 0;

  const dayExps = expSnap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }));
  const dayPurs = purSnap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }));

  let expUSD = 0;
  let expOrigUSD = 0;
  let expOrigKHR = 0;
  for (const e of dayExps) {
    if (e.status === "rejected" || e.status === "voided") continue;
    expUSD += Number(e.amountUSD) || 0;
    if (e.currency === "KHR") expOrigKHR += Math.round(Number(e.amount) || 0);
    else expOrigUSD += Number(e.amount) || 0;
  }
  const estProfitUSD = roundUSD(totalUSD - cogsUSD - expUSD);

  const cashFlow = computeExpectedCash({
    openingUSD: 0,
    openingKHR: 0,
    netCashSalesUSD: Number(d.netCashExpected?.usd) || 0,
    netCashSalesKHR: Number(d.netCashExpected?.khr) || 0,
    expenses: dayExps,
    purchases: dayPurs,
  });

  if (dailyExpTotalsBadge) {
    dailyExpTotalsBadge.textContent = `Valid Exp: ${formatUSD(expOrigUSD)} · ${formatKHR(expOrigKHR)} (${formatUSD(expUSD)} eq.)`;
  }
  if (dailyNetCashText) {
    dailyNetCashText.innerHTML = `<strong>Net cash movement:</strong> ${formatUSD(cashFlow.netCashMovementUSD)} · ${formatKHR(cashFlow.netCashMovementKHR)} (Sales cash − Drawer exp − Drawer Stock IN)`;
  }
  lastDailyPlainSummary = [
    `📊 Daily Report / របាយការណ៍ប្រចាំថ្ងៃ (${dateStr})`,
    `Orders / វិក្កយបត្រ: ${orders} (${itemsSold} items)`,
    `Total Sales / លក់សរុប: ${formatUSD(totalUSD)} · ${formatKHR(totalKHR)}`,
    `Cash / សាច់ប្រាក់: ${formatUSD(d.byPayment?.cash?.usd || 0)} · ${formatKHR(d.byPayment?.cash?.khr || 0)}`,
    `KHQR: ${formatUSD(d.byPayment?.khqr?.usd || 0)} · ${formatKHR(d.byPayment?.khqr?.khr || 0)}`,
    `Expenses / ចំណាយ: ${formatUSD(expOrigUSD)} · ${formatKHR(expOrigKHR)}`,
    `Net Cash Movement / លុយសាច់ប្រាក់សុទ្ធ: ${formatUSD(cashFlow.netCashMovementUSD)} · ${formatKHR(cashFlow.netCashMovementKHR)}`,
  ].join("\n");
  if (dailyExpensesBody) {
    dailyExpensesBody.innerHTML = dayExps.length
      ? dayExps
          .map((e) => {
            const amtStr = e.currency === "KHR" ? formatKHR(e.amount) : formatUSD(e.amount);
            const st = e.status || "pending";
            const stBadge =
              st === "approved"
                ? `<span class="badge badge-success">Approved</span>`
                : st === "rejected"
                ? `<span class="badge badge-danger">Rejected (excl. profit)</span>`
                : st === "voided"
                ? `<span class="badge badge-muted">Voided</span>`
                : `<span class="badge badge-warning">Pending</span>`;
            return `
              <tr>
                <td><strong>${e.category || "Other"}</strong>${e.note ? ` — ${e.note}` : ""}</td>
                <td>${e.paidFrom === "other" ? "Other" : "Drawer"}</td>
                <td>${amtStr}</td>
                <td>${stBadge}</td>
              </tr>
            `;
          })
          .join("")
      : `<tr><td colspan="4" class="text-muted">No expenses recorded on ${dateStr}.</td></tr>`;
  }

  const yestUSD = yestSnap.exists() ? Number(yestSnap.data().totalUSD) || 0 : 0;
  const lwUSD = lwSnap.exists() ? Number(lwSnap.data().totalUSD) || 0 : 0;

  kpiTotalRev.textContent = fmt(totalUSD, totalKHR);
  kpiComparisonText.textContent = `vs Yest: ${formatUSD(totalUSD - yestUSD)} | vs Last Wk: ${formatUSD(totalUSD - lwUSD)}`;
  kpiOrdersAvg.textContent = `${orders} / ${formatUSD(avgUSD)}`;
  kpiItemsSoldText.textContent = `${itemsSold} items sold`;
  kpiPaymentSplit.textContent = `Cash: ${fmt(d.byPayment?.cash?.usd || 0, d.byPayment?.cash?.khr || 0)} | KHQR: ${fmt(d.byPayment?.khqr?.usd || 0, d.byPayment?.khqr?.khr || 0)}`;
  kpiProfitVoids.textContent = `${formatUSD(estProfitUSD)} / ${voids} voids`;
  kpiExpensesSub.textContent = `COGS: ${formatUSD(cogsUSD)} · Exp: ${formatUSD(expUSD)}`;

  // Day Close Non-Zero Difference Flag
  if (closeSnap.exists()) {
    const dc = closeSnap.data();
    if ((dc.diffUSD || 0) !== 0 || (dc.diffKHR || 0) !== 0) {
      dayCloseDiffAlert.textContent = `Day Close Cash Difference Flagged: USD ${formatUSD(dc.diffUSD || 0)} | KHR ${dc.diffKHR || 0}៛ (Combined: ${formatUSD(dc.combinedDiffUSD || 0)})`;
      dayCloseDiffAlert.classList.remove("hidden");
    } else {
      dayCloseDiffAlert.classList.add("hidden");
    }
  } else {
    dayCloseDiffAlert.classList.add("hidden");
  }

  // Hourly Chart
  const byHour = d.byHour || {};
  currentChartEntries = Object.keys(byHour)
    .sort()
    .map((h) => ({
      label: `${h}h`,
      usd: byHour[h].usd || 0,
      khr: byHour[h].khr || 0,
    }));

  renderChart();
  renderBreakdowns(currentSummaries);
}

async function loadMonthlyReport(monthStr) {
  dayCloseDiffAlert.classList.add("hidden");
  dailyExpensesCard?.classList.add("hidden");
  monthlyExpensesCard?.classList.remove("hidden");
  monthlyInsightsCard.classList.remove("hidden");
  topSlowCard.classList.remove("hidden");
  chartTitle.textContent = `Daily Revenue (${monthStr})`;

  const start = `${monthStr}-01`;
  const end = `${monthStr}-31`;
  const prevM = prevMonthStr(monthStr);

  const [sumSnap, prevSnap, expSnap, purSnap] = await Promise.all([
    getDocs(query(collection(db, "dailySummary"), where("date", ">=", start), where("date", "<=", end), limit(31))),
    getDocs(query(collection(db, "dailySummary"), where("date", ">=", `${prevM}-01`), where("date", "<=", `${prevM}-31`), limit(31))),
    getDocs(query(collection(db, "expenses"), where("date", ">=", start), where("date", "<=", end), limit(200))),
    getDocs(query(collection(db, "stockPurchases"), where("date", ">=", start), where("date", "<=", end), limit(200))),
  ]);

  currentSummaries = sumSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  let totalUSD = 0;
  let totalKHR = 0;
  let orders = 0;
  let itemsSold = 0;
  let cashUSD = 0;
  let cashKHR = 0;
  let khqrUSD = 0;
  let khqrKHR = 0;
  let cogsUSD = 0;
  let voids = 0;
  let bestDay = null;

  const weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const weekdayAgg = weekdayNames.map((name) => ({ name, orders: 0, usd: 0, khr: 0 }));

  for (const s of currentSummaries) {
    const u = Number(s.totalUSD) || 0;
    const k = Number(s.totalKHR) || 0;
    totalUSD += u;
    totalKHR += k;
    orders += Number(s.saleCount) || 0;
    itemsSold += Number(s.itemsSold) || 0;
    cashUSD += Number(s.byPayment?.cash?.usd) || 0;
    cashKHR += Number(s.byPayment?.cash?.khr) || 0;
    khqrUSD += Number(s.byPayment?.khqr?.usd) || 0;
    khqrKHR += Number(s.byPayment?.khqr?.khr) || 0;
    cogsUSD += Number(s.totalCostUSD) || 0;
    voids += Number(s.voidCount) || 0;

    if (!bestDay || u > bestDay.usd) {
      bestDay = { date: s.date, usd: u, khr: k };
    }
    if (s.date) {
      const wd = new Date(`${s.date}T00:00:00`).getDay();
      weekdayAgg[wd].orders += Number(s.saleCount) || 0;
      weekdayAgg[wd].usd += u;
      weekdayAgg[wd].khr += k;
    }
  }

  let prevUSD = 0;
  prevSnap.docs.forEach((docSnap) => {
    prevUSD += Number(docSnap.data().totalUSD) || 0;
  });

  let expUSD = 0;
  const expByCat = new Map();
  expSnap.docs.forEach((docSnap) => {
    const e = docSnap.data();
    if (e.status === "rejected" || e.status === "voided") return;
    const amt = Number(e.amountUSD) || 0;
    expUSD += amt;
    const cat = e.category || "Other";
    const cur = expByCat.get(cat) || { cat, count: 0, usd: 0 };
    cur.count += 1;
    cur.usd = roundUSD(cur.usd + amt);
    expByCat.set(cat, cur);
  });

  let stockPurchasesUSD = 0;
  purSnap.docs.forEach((docSnap) => {
    stockPurchasesUSD += Number(docSnap.data().amountUSD) || 0;
  });

  if (monthlyStockPurchasesText) {
    monthlyStockPurchasesText.textContent = `Stock purchases (cash-flow only): ${formatUSD(stockPurchasesUSD)}`;
  }
  if (monthlyExpenseCatBody) {
    const cats = [...expByCat.values()].sort((a, b) => b.usd - a.usd);
    monthlyExpenseCatBody.innerHTML = cats.length
      ? cats
          .map(
            (c) => `
          <tr>
            <td>${c.cat}</td>
            <td>${c.count}</td>
            <td><strong>${formatUSD(c.usd)}</strong></td>
          </tr>`
          )
          .join("")
      : `<tr><td colspan="3" class="text-muted">No approved/pending expenses this month.</td></tr>`;
  }

  const avgUSD = orders > 0 ? roundUSD(totalUSD / orders) : 0;
  const estProfitUSD = roundUSD(totalUSD - cogsUSD - expUSD);

  kpiTotalRev.textContent = fmt(totalUSD, totalKHR);
  kpiComparisonText.textContent = `vs Last Month (${prevM}): ${formatUSD(totalUSD - prevUSD)}`;
  kpiOrdersAvg.textContent = `${orders} / ${formatUSD(avgUSD)}`;
  kpiItemsSoldText.textContent = `${itemsSold} items sold`;
  kpiPaymentSplit.textContent = `Cash: ${fmt(cashUSD, cashKHR)} | KHQR: ${fmt(khqrUSD, khqrKHR)}`;
  kpiProfitVoids.textContent = `${formatUSD(estProfitUSD)} / ${voids} voids`;
  kpiExpensesSub.textContent = `COGS: ${formatUSD(cogsUSD)} · Exp: ${formatUSD(expUSD)}`;

  bestDayText.innerHTML = bestDay
    ? `<strong>Best Day:</strong> ${bestDay.date} — ${fmt(bestDay.usd, bestDay.khr)}`
    : `<span class="text-muted">Best Day: —</span>`;

  weekdayPatternBody.innerHTML = weekdayAgg
    .map(
      (w) => `
    <tr>
      <td>${w.name}</td>
      <td>${w.orders}</td>
      <td>${fmt(w.usd, w.khr)}</td>
    </tr>`
    )
    .join("");

  currentChartEntries = currentSummaries.map((s) => ({
    label: (s.date || "").slice(8),
    usd: s.totalUSD || 0,
    khr: s.totalKHR || 0,
  }));

  renderChart();
  renderBreakdowns(currentSummaries);
}

let currentUserProfile = null;
let lastDailyPlainSummary = "";

async function loadActiveReport() {
  if (currentUserProfile && !["admin", "manager"].includes(currentUserProfile.role)) {
    reportModeSelect.value = "day";
    dayPickerGroup.classList.remove("hidden");
    monthPickerGroup.classList.add("hidden");
  }
  if (reportModeSelect.value === "day") {
    await loadSingleDayReport(reportDayInput.value);
  } else {
    await loadMonthlyReport(reportMonthInput.value);
  }
}

reportModeSelect.addEventListener("change", () => {
  const isDay = reportModeSelect.value === "day";
  dayPickerGroup.classList.toggle("hidden", !isDay);
  monthPickerGroup.classList.toggle("hidden", isDay);
  loadActiveReport();
});

loadReportBtn.addEventListener("click", loadActiveReport);
printReportBtn.addEventListener("click", () => window.print());
chartUsdBtn.addEventListener("click", () => {
  chartCurrency = "USD";
  renderChart();
});
chartKhrBtn.addEventListener("click", () => {
  chartCurrency = "KHR";
  renderChart();
});

function downloadCsv(filename, csvText) {
  const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

exportSummaryCsvBtn.addEventListener("click", () => {
  const header = [
    "date", "saleCount", "itemsSold", "totalUSD", "totalKHR",
    "cashUSD", "cashKHR", "khqrUSD", "khqrKHR", "voidCount", "netCashExpectedUSD", "netCashExpectedKHR"
  ];
  const rows = currentSummaries.map((d) =>
    [
      d.date || d.id,
      d.saleCount || 0,
      d.itemsSold || 0,
      roundUSD(d.totalUSD || 0).toFixed(2),
      Math.round(d.totalKHR || 0),
      roundUSD(d.byPayment?.cash?.usd || 0).toFixed(2),
      Math.round(d.byPayment?.cash?.khr || 0),
      roundUSD(d.byPayment?.khqr?.usd || 0).toFixed(2),
      Math.round(d.byPayment?.khqr?.khr || 0),
      d.voidCount || 0,
      roundUSD(d.netCashExpected?.usd || 0).toFixed(2),
      Math.round(d.netCashExpected?.khr || 0),
    ].join(",")
  );
  downloadCsv(`summary-${reportModeSelect.value === "day" ? reportDayInput.value : reportMonthInput.value}.csv`, [header.join(","), ...rows].join("\n"));
});

exportSalesCsvBtn.addEventListener("click", async () => {
  const isDay = reportModeSelect.value === "day";
  const start = isDay ? reportDayInput.value : `${reportMonthInput.value}-01`;
  const end = isDay ? reportDayInput.value : `${reportMonthInput.value}-31`;
  const snap = await getDocs(
    query(collection(db, "sales"), where("date", ">=", start), where("date", "<=", end), limit(200))
  );
  const header = [
    "id", "date", "status", "method", "totalUSD", "totalKHR",
    "exchangeRate", "receivedUSD", "receivedKHR", "changeUSD", "changeKHR", "cashierName"
  ];
  const rows = snap.docs.map((docSnap) => {
    const s = docSnap.data();
    return [
      docSnap.id,
      s.date || "",
      s.status || "completed",
      s.payment?.method || "",
      roundUSD(s.totalUSD || 0).toFixed(2),
      Math.round(s.totalKHR || 0),
      s.exchangeRate || "",
      roundUSD(s.payment?.receivedUSD || 0).toFixed(2),
      Math.round(s.payment?.receivedKHR || 0),
      roundUSD(s.payment?.changeUSD || 0).toFixed(2),
      Math.round(s.payment?.changeKHR || 0),
      `"${String(s.cashierName || "").replaceAll('"', '""')}"`,
    ].join(",");
  });
  downloadCsv(`sales-${start}-to-${end}.csv`, [header.join(","), ...rows].join("\n"));
});

copySummaryBtn?.addEventListener("click", async () => {
  if (!lastDailyPlainSummary) return;
  try {
    await navigator.clipboard.writeText(lastDailyPlainSummary);
    if (copySummaryFeedback) {
      copySummaryFeedback.textContent = "Copied!";
      setTimeout(() => { copySummaryFeedback.textContent = ""; }, 2000);
    }
  } catch {
    if (copySummaryFeedback) copySummaryFeedback.textContent = "Copy failed";
  }
});

requireRoleGuard("reports.html", async (profile) => {
  currentUserProfile = profile;
  shopSettings = await loadShopSettings();
  const isMgr = ["admin", "manager"].includes(profile.role);
  headerSub.textContent = `${profile.name} · Display: ${(shopSettings.displayMode || "both").toUpperCase()}`;

  const today = getPhnomPenhDateKey(new Date());
  const yesterday = getPhnomPenhDateKey(new Date(Date.now() - 24 * 60 * 60 * 1000));
  reportDayInput.value = today;
  reportMonthInput.value = getLocalMonthString(new Date());

  if (!isMgr) {
    // Staff: Daily mode only (today/yesterday), hide profit/cost KPIs
    reportModeSelect.value = "day";
    reportModeSelect.classList.add("hidden");
    monthPickerGroup.classList.add("hidden");
    reportDayInput.min = yesterday;
    reportDayInput.max = today;
    if (kpiProfitCard) kpiProfitCard.classList.add("hidden");
    if (exportSalesCsvBtn) exportSalesCsvBtn.classList.add("hidden");
  }

  await loadActiveReport();
  loadingSection.classList.add("hidden");
  mainSection.classList.remove("hidden");
});
