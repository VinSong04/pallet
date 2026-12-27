import {
  db,
  collection,
  query,
  where,
  getDocs,
  loadShopSettings,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { getLocalDateString, getLocalMonthString } from "./deduction.js";
import {
  DEFAULT_SHOP_SETTINGS,
  roundUSD,
  usdToKhr,
  formatUSD,
  formatKHR,
  formatBoth,
} from "./money.js";

const loadingSection = document.getElementById("loadingSection");
const mainSection = document.getElementById("mainSection");
const headerSub = document.getElementById("headerSub");

const reportStartDate = document.getElementById("reportStartDate");
const reportEndDate = document.getElementById("reportEndDate");
const applyReportFilterBtn = document.getElementById("applyReportFilterBtn");
const exportSummaryCsvBtn = document.getElementById("exportSummaryCsvBtn");
const exportSalesCsvBtn = document.getElementById("exportSalesCsvBtn");

const kpiTotalRev = document.getElementById("kpiTotalRev");
const kpiCashRev = document.getElementById("kpiCashRev");
const kpiKhqrRev = document.getElementById("kpiKhqrRev");
const kpiSaleCount = document.getElementById("kpiSaleCount");
const kpiExpenses = document.getElementById("kpiExpenses");
const kpiStockPurchases = document.getElementById("kpiStockPurchases");
const kpiNetProfitUsd = document.getElementById("kpiNetProfitUsd");

const chartUsdBtn = document.getElementById("chartUsdBtn");
const chartKhrBtn = document.getElementById("chartKhrBtn");
const revenueChartContainer = document.getElementById("revenueChartContainer");
const dailySummaryBody = document.getElementById("dailySummaryBody");
const productBreakdownBody = document.getElementById("productBreakdownBody");

let shopSettings = { ...DEFAULT_SHOP_SETTINGS };
let dailySummaries = [];
let periodSales = [];
let chartCurrency = "USD";

function fmt(usd, khr) {
  return formatBoth(usd, khr, shopSettings.displayMode || "both");
}

function renderChart() {
  chartUsdBtn.className = chartCurrency === "USD" ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm";
  chartKhrBtn.className = chartCurrency === "KHR" ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm";

  if (dailySummaries.length === 0) {
    revenueChartContainer.innerHTML = `<p class="text-muted">No daily data for selected range.</p>`;
    return;
  }

  const values = dailySummaries.map((d) =>
    chartCurrency === "USD" ? roundUSD(d.totalUSD || 0) : Math.round(d.totalKHR || 0)
  );
  const maxVal = Math.max(1, ...values);
  const barW = 42;
  const gap = 14;
  const chartH = 150;
  const width = Math.max(320, dailySummaries.length * (barW + gap) + 20);

  const bars = dailySummaries
    .map((d, idx) => {
      const val = values[idx];
      const h = Math.max(2, Math.round((val / maxVal) * (chartH - 30)));
      const x = 12 + idx * (barW + gap);
      const y = chartH - h - 22;
      const label = (d.date || "").slice(5);
      const valLabel = chartCurrency === "USD" ? `$${val.toFixed(0)}` : `${Math.round(val / 1000)}k`;
      return `
        <g>
          <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="4" fill="var(--accent)" />
          <text x="${x + barW / 2}" y="${y - 4}" text-anchor="middle" fill="var(--text)" font-size="10">${valLabel}</text>
          <text x="${x + barW / 2}" y="${chartH - 6}" text-anchor="middle" fill="var(--text-muted)" font-size="10">${label}</text>
        </g>
      `;
    })
    .join("");

  revenueChartContainer.innerHTML = `
    <svg width="${width}" height="${chartH}" viewBox="0 0 ${width} ${chartH}" role="img" aria-label="Daily revenue chart">
      ${bars}
    </svg>
  `;
}

async function loadReports() {
  const start = reportStartDate.value;
  const end = reportEndDate.value;

  const [sumSnap, salesSnap, expSnap, spSnap] = await Promise.all([
    getDocs(query(collection(db, "dailySummary"), where("date", ">=", start), where("date", "<=", end))),
    getDocs(query(collection(db, "sales"), where("date", ">=", start), where("date", "<=", end))),
    getDocs(query(collection(db, "expenses"), where("date", ">=", start), where("date", "<=", end))),
    getDocs(query(collection(db, "stockPurchases"), where("date", ">=", start), where("date", "<=", end))),
  ]);

  dailySummaries = sumSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  periodSales = salesSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  // Totals use recorded totalUSD and recorded totalKHR (never re-converted)
  let totalUSD = 0;
  let totalKHR = 0;
  let cashUSD = 0;
  let cashKHR = 0;
  let khqrUSD = 0;
  let khqrKHR = 0;
  let saleCount = 0;
  const productAgg = new Map();

  for (const d of dailySummaries) {
    totalUSD += Number(d.totalUSD) || 0;
    totalKHR += Number(d.totalKHR) || 0;
    cashUSD += Number(d.byPayment?.cash?.usd) || 0;
    cashKHR += Number(d.byPayment?.cash?.khr) || 0;
    khqrUSD += Number(d.byPayment?.khqr?.usd) || 0;
    khqrKHR += Number(d.byPayment?.khqr?.khr) || 0;
    saleCount += Number(d.saleCount) || 0;

    if (d.products) {
      for (const [pid, info] of Object.entries(d.products)) {
        const cur = productAgg.get(pid) || { name: info.name || pid, qty: 0, usd: 0, khr: 0 };
        cur.qty += Number(info.qty) || 0;
        cur.usd += Number(info.revenueUSD) || 0;
        cur.khr += Number(info.revenueKHR) || 0;
        productAgg.set(pid, cur);
      }
    }
  }

  let expUSD = 0;
  let expKHR = 0;
  for (const docSnap of expSnap.docs) {
    const e = docSnap.data();
    expUSD += Number(e.amountUSD) || 0;
    expKHR += e.currency === "KHR" ? Number(e.amount) || 0 : usdToKhr(e.amountUSD || 0, e.exchangeRate || shopSettings.exchangeRateKHR, shopSettings.khrRounding);
  }

  let spUSD = 0;
  let spKHR = 0;
  for (const docSnap of spSnap.docs) {
    const s = docSnap.data();
    spUSD += Number(s.amountUSD) || 0;
    spKHR += s.currency === "KHR" ? Number(s.amount) || 0 : usdToKhr(s.amountUSD || 0, s.exchangeRate || shopSettings.exchangeRateKHR, shopSettings.khrRounding);
  }

  const netProfitUSD = roundUSD(totalUSD - expUSD - spUSD);

  kpiTotalRev.textContent = fmt(totalUSD, totalKHR);
  kpiCashRev.textContent = fmt(cashUSD, cashKHR);
  kpiKhqrRev.textContent = fmt(khqrUSD, khqrKHR);
  kpiSaleCount.textContent = String(saleCount);
  kpiExpenses.textContent = fmt(expUSD, expKHR);
  kpiStockPurchases.textContent = fmt(spUSD, spKHR);
  kpiNetProfitUsd.textContent = formatUSD(netProfitUSD);
  kpiNetProfitUsd.style.color = netProfitUSD >= 0 ? "var(--success)" : "var(--danger)";

  dailySummaryBody.innerHTML = dailySummaries.length
    ? dailySummaries
        .map(
          (d) => `
      <tr>
        <td>${d.date || d.id}</td>
        <td>${d.saleCount || 0}</td>
        <td>${fmt(d.totalUSD || 0, d.totalKHR || 0)}</td>
        <td>${fmt(d.byPayment?.cash?.usd || 0, d.byPayment?.cash?.khr || 0)}</td>
        <td>${fmt(d.byPayment?.khqr?.usd || 0, d.byPayment?.khqr?.khr || 0)}</td>
        <td>${fmt(d.netCashExpected?.usd || 0, d.netCashExpected?.khr || 0)}</td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="6" class="text-muted">No data for this period.</td></tr>`;

  const sortedProds = [...productAgg.values()].sort((a, b) => b.usd - a.usd);
  productBreakdownBody.innerHTML = sortedProds.length
    ? sortedProds
        .map(
          (p) => `
      <tr>
        <td>${p.name}</td>
        <td>${p.qty}</td>
        <td>${fmt(p.usd, p.khr)}</td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="3" class="text-muted">No product sales yet.</td></tr>`;

  renderChart();
}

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
    "date",
    "saleCount",
    "totalUSD",
    "totalKHR",
    "cashUSD",
    "cashKHR",
    "khqrUSD",
    "khqrKHR",
    "netCashExpectedUSD",
    "netCashExpectedKHR",
  ];
  const rows = dailySummaries.map((d) =>
    [
      d.date || d.id,
      d.saleCount || 0,
      roundUSD(d.totalUSD || 0).toFixed(2),
      Math.round(d.totalKHR || 0),
      roundUSD(d.byPayment?.cash?.usd || 0).toFixed(2),
      Math.round(d.byPayment?.cash?.khr || 0),
      roundUSD(d.byPayment?.khqr?.usd || 0).toFixed(2),
      Math.round(d.byPayment?.khqr?.khr || 0),
      roundUSD(d.netCashExpected?.usd || 0).toFixed(2),
      Math.round(d.netCashExpected?.khr || 0),
    ].join(",")
  );
  downloadCsv(`daily-summary-${reportStartDate.value}-to-${reportEndDate.value}.csv`, [header.join(","), ...rows].join("\n"));
});

exportSalesCsvBtn.addEventListener("click", () => {
  const header = [
    "id",
    "date",
    "status",
    "method",
    "totalUSD",
    "totalKHR",
    "exchangeRate",
    "receivedUSD",
    "receivedKHR",
    "changeUSD",
    "changeKHR",
    "cashierName",
  ];
  const rows = periodSales.map((s) =>
    [
      s.id,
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
    ].join(",")
  );
  downloadCsv(`sales-${reportStartDate.value}-to-${reportEndDate.value}.csv`, [header.join(","), ...rows].join("\n"));
});

chartUsdBtn.addEventListener("click", () => {
  chartCurrency = "USD";
  renderChart();
});
chartKhrBtn.addEventListener("click", () => {
  chartCurrency = "KHR";
  renderChart();
});
applyReportFilterBtn.addEventListener("click", loadReports);

requireRoleGuard("reports.html", async (profile) => {
  shopSettings = await loadShopSettings();
  headerSub.textContent = `${profile.name} · Display: ${(shopSettings.displayMode || "both").toUpperCase()}`;
  const monthPrefix = getLocalMonthString(new Date());
  reportStartDate.value = `${monthPrefix}-01`;
  reportEndDate.value = getLocalDateString(new Date());
  await loadReports();
  loadingSection.classList.add("hidden");
  mainSection.classList.remove("hidden");
});
