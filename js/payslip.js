import {
  db,
  doc,
  getDoc,
  collection,
  query,
  where,
  limit,
  getDocs,
  loadPayrollSettings,
  loadShopSettings,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { formatTime } from "./deduction.js";
import { formatUSD, formatKHR, usdToKhr, khrToUsd } from "./money.js";
import {
  DEFAULT_PAYROLL_SETTINGS,
  getPhnomPenhDateKey,
  getPhnomPenhMonthKey,
  buildMonthAttendanceDays,
  computePayrollTotals,
  computePayBasisLabel,
  isRecordWaived,
} from "./payroll-calc.js";

const loadingSection = document.getElementById("loadingSection");
const payslipSection = document.getElementById("payslipSection");
const headerSub = document.getElementById("headerSub");
const payslipMonthInput = document.getElementById("payslipMonthInput");
const monthLoadingSkeleton = document.getElementById("monthLoadingSkeleton");
const officialPayslipContainer = document.getElementById("officialPayslipContainer");
const estimateContainer = document.getElementById("estimateContainer");

const noSalaryProfileAlert = document.getElementById("noSalaryProfileAlert");
const heroNetPrimary = document.getElementById("heroNetPrimary");
const heroNetSecondary = document.getElementById("heroNetSecondary");
const heroNegativeNote = document.getElementById("heroNegativeNote");
const heroDaysWorked = document.getElementById("heroDaysWorked");
const heroEarned = document.getElementById("heroEarned");
const heroLateDed = document.getElementById("heroLateDed");
const heroPayBasis = document.getElementById("heroPayBasis");

const daysCountLabel = document.getElementById("daysCountLabel");
const dayListEmpty = document.getElementById("dayListEmpty");
const dayMobileCards = document.getElementById("dayMobileCards");
const dayDesktopWrap = document.getElementById("dayDesktopWrap");
const dayTableBody = document.getElementById("dayTableBody");
const lateHistoryList = document.getElementById("lateHistoryList");

let currentUserProfile = null;
let myStaffProfile = null;
let payrollSettings = { ...DEFAULT_PAYROLL_SETTINGS };
let shopSettings = { exchangeRateKHR: 4100, khrRounding: 100 };

function formatMoney(amount, currency = "USD") {
  return currency === "KHR" ? formatKHR(amount) : formatUSD(amount);
}

function formatEquivalent(amount, currency = "USD") {
  const rate = Number(shopSettings?.exchangeRateKHR) > 0 ? Number(shopSettings.exchangeRateKHR) : 4100;
  const rounding = Number(shopSettings?.khrRounding) > 0 ? Number(shopSettings.khrRounding) : 100;
  if (currency === "KHR") {
    return `≈ ${formatUSD(khrToUsd(amount, rate))}`;
  }
  return `≈ ${formatKHR(usdToKhr(amount, rate, rounding))}`;
}

function formatHours(hours) {
  if (hours === null || hours === undefined) return "—";
  return `${hours.toFixed(1)}h`;
}

function renderOfficialPayslip(r) {
  const cur = r.currency || "USD";
  const statusBadge =
    r.status === "paid"
      ? `<span class="badge badge-success">Paid</span>`
      : `<span class="badge badge-info">Finalized</span>`;
  const payBasis =
    r.payBasisLabel ||
    computePayBasisLabel({ salaryType: r.salaryType }, payrollSettings);

  officialPayslipContainer.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>Official Payslip: ${r.month}</span>
        ${statusBadge}
      </div>
      <div class="text-muted" style="font-size: 12px; margin-bottom: 10px;">
        ${payBasis}
      </div>
      <div class="status-grid" style="margin-bottom: 12px;">
        <div class="stat-box">
          <div class="stat-label">Days</div>
          <div class="stat-value">${r.daysWorked}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">Base</div>
          <div class="stat-value">${formatMoney(r.baseSalary, cur)}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">Late Ded.</div>
          <div class="stat-value">-${formatMoney(r.totalLateDeduction, cur)}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">Net Pay</div>
          <div class="stat-value" style="color: var(--success);">${formatMoney(r.netPay, cur)}</div>
          <div class="text-muted" style="font-size: 11px;">${formatEquivalent(r.netPay, cur)}</div>
        </div>
      </div>
      <div class="text-muted" style="font-size: 13px;">
        Bonus: +${formatMoney(r.bonus, cur)} •
        Advance: -${formatMoney(r.advance, cur)} •
        Other: -${formatMoney(r.otherDeductions, cur)}
        ${Number(r.waivedDeduction || 0) > 0 ? ` • Waived: ${formatMoney(r.waivedDeduction, cur)}` : ""}
      </div>
      ${r.notes ? `<div class="text-muted" style="margin-top:6px;">Notes: ${r.notes}</div>` : ""}
    </div>
  `;
}

function renderStatusBadge(status) {
  if (status === "counted") {
    return `<span class="badge badge-success">Counted</span>`;
  }
  if (status === "in_progress") {
    return `<span class="badge badge-info">In progress</span>`;
  }
  return `<span class="badge badge-danger">Missing check-out - not counted</span>
          <div style="color: var(--danger); font-size: 11px; margin-top: 2px;">Ask the manager to fix</div>`;
}

function renderLateCell(day) {
  if (day.lateMinutes <= 0) {
    return `<span class="badge badge-success">On time</span>`;
  }
  const cur = day.currency || myStaffProfile?.currency || "USD";
  if (day.waived) {
    return `
      <span class="badge badge-warning" style="text-decoration: line-through;">
        ${day.lateMinutes}m (-${formatMoney(day.originalDeduction, cur)})
      </span>
      <span class="badge badge-info">Waived</span>
      ${day.editReason ? `<div class="text-muted" style="font-size: 11px; margin-top: 2px;">${day.editReason}</div>` : ""}
    `;
  }
  return `<span class="badge badge-warning">${day.lateMinutes}m (-${formatMoney(day.deduction, cur)})</span>`;
}

function renderDayEarned(day, totals) {
  if (!myStaffProfile) return "—";
  if (day.status !== "counted") return "—";
  if (totals.monthlyPayMode === "fixed") return "Fixed";
  if (totals.perDayAmount === null) return "—";
  return formatMoney(totals.perDayAmount, totals.currency);
}

function renderMonthBreakdown(agg, totals) {
  const days = [...agg.days].sort((a, b) => b.date.localeCompare(a.date));
  daysCountLabel.textContent = days.length ? `${days.length} day(s)` : "";

  if (!days.length) {
    dayListEmpty.classList.remove("hidden");
    dayMobileCards.innerHTML = "";
    dayDesktopWrap.classList.add("hidden");
    return;
  }

  dayListEmpty.classList.add("hidden");
  dayDesktopWrap.classList.remove("hidden");

  dayMobileCards.innerHTML = days
    .map((d) => {
      const inStr = d.inRec ? formatTime(d.inRec.timestamp) : "—";
      const outStr = d.outRec ? formatTime(d.outRec.timestamp) : "—";
      return `
        <div class="mobile-item-card">
          <div class="row-between" style="gap: 8px; align-items: flex-start;">
            <div>
              <strong>${d.date}</strong>
              <div class="text-muted" style="font-size: 12px; margin-top: 2px;">
                IN ${inStr} • OUT ${outStr} (${formatHours(d.hoursWorked)})
              </div>
            </div>
            <div style="text-align: right;">
              <strong>${renderDayEarned(d, totals)}</strong>
            </div>
          </div>
          <div class="row-between" style="margin-top: 8px; gap: 8px; flex-wrap: wrap;">
            <div>${renderLateCell(d)}</div>
            <div style="text-align: right;">${renderStatusBadge(d.status)}</div>
          </div>
        </div>
      `;
    })
    .join("");

  dayTableBody.innerHTML = days
    .map((d) => {
      const inStr = d.inRec ? formatTime(d.inRec.timestamp) : "—";
      const outStr = d.outRec ? formatTime(d.outRec.timestamp) : "—";
      return `
        <tr>
          <td><strong>${d.date}</strong></td>
          <td>${inStr}</td>
          <td>${outStr}</td>
          <td>${formatHours(d.hoursWorked)}</td>
          <td>${renderLateCell(d)}</td>
          <td><strong>${renderDayEarned(d, totals)}</strong></td>
          <td>${renderStatusBadge(d.status)}</td>
        </tr>
      `;
    })
    .join("");
}

function renderLateHistory(records) {
  const lateRecords = records
    .filter((r) => r.type === "in" && Number(r.lateMinutes || 0) > 0)
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
    .slice(0, 30);

  if (!lateRecords.length) {
    lateHistoryList.innerHTML = `<p class="text-muted">No late arrivals recorded this month.</p>`;
    return;
  }

  lateHistoryList.innerHTML = lateRecords
    .map((r) => {
      const waived = isRecordWaived(r);
      const cur = r.currency || myStaffProfile?.currency || "USD";
      const badge = waived
        ? `<span class="badge badge-info" style="text-decoration: line-through;">-${formatMoney(r.originalDeduction, cur)}</span> <span class="badge badge-info">Waived</span>`
        : `<span class="badge badge-warning">-${formatMoney(r.deduction, cur)}</span>`;
      return `
        <div class="history-item">
          <div>
            <strong>${r.date}</strong> <span class="badge badge-checkin">IN ${formatTime(r.timestamp)}</span> • Late: ${r.lateMinutes}m
            ${r.editReason ? `<div class="text-muted">${r.editReason}</div>` : ""}
          </div>
          <div>${badge}</div>
        </div>
      `;
    })
    .join("");
}

async function loadMonthView(month) {
  if (!currentUserProfile || !month) return;
  const uid = currentUserProfile.uid;

  monthLoadingSkeleton.classList.remove("hidden");
  officialPayslipContainer.innerHTML = "";
  estimateContainer.classList.add("hidden");

  try {
    const startDate = `${month}-01`;
    const endDate = `${month}-31`;

    const [officialSnap, attSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, "payroll"),
          where("uid", "==", uid),
          where("month", "==", month),
          where("status", "in", ["finalized", "paid"])
        )
      ),
      getDocs(
        query(
          collection(db, "attendance"),
          where("uid", "==", uid),
          where("date", ">=", startDate),
          where("date", "<=", endDate),
          limit(62)
        )
      ),
    ]);

    const records = attSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderLateHistory(records);

    if (!officialSnap.empty) {
      const officialRow = { id: officialSnap.docs[0].id, ...officialSnap.docs[0].data() };
      renderOfficialPayslip(officialRow);
      estimateContainer.classList.add("hidden");
      return;
    }

    // Running Estimate View
    estimateContainer.classList.remove("hidden");
    const currency = myStaffProfile?.currency || "USD";
    const todayDateKey = getPhnomPenhDateKey(new Date());
    const agg = buildMonthAttendanceDays(records, {
      month,
      currency,
      todayDateKey,
      khrRounding: shopSettings.khrRounding || 100,
    });

    if (!myStaffProfile) {
      noSalaryProfileAlert.classList.remove("hidden");
      heroNetPrimary.textContent = "—";
      heroNetSecondary.textContent = "";
      heroNegativeNote.classList.add("hidden");
      heroDaysWorked.textContent = String(agg.daysWorked);
      heroEarned.textContent = "—";
      heroLateDed.textContent = `-${formatMoney(agg.totalLateDeduction, currency)}`;
      heroPayBasis.textContent = "Pay basis: not set";
      renderMonthBreakdown(agg, { perDayAmount: null, currency });
      return;
    }

    noSalaryProfileAlert.classList.add("hidden");
    const totals = computePayrollTotals({
      staff: myStaffProfile,
      daysWorked: agg.daysWorked,
      totalLateDeduction: agg.totalLateDeduction,
      payrollSettings,
      shopSettings,
    });

    heroNetPrimary.textContent = formatMoney(totals.netEstimateDisplay, totals.currency);
    heroNetPrimary.style.color = totals.isNegative ? "var(--danger)" : "var(--success)";
    heroNetSecondary.textContent = formatEquivalent(totals.netEstimateDisplay, totals.currency);
    heroNegativeNote.classList.toggle("hidden", !totals.isNegative);

    heroDaysWorked.textContent = String(agg.daysWorked);
    heroEarned.textContent = formatMoney(totals.earned, totals.currency);
    heroLateDed.textContent = `-${formatMoney(agg.totalLateDeduction, totals.currency)}`;

    if (totals.monthlyPayMode === "fixed") {
      heroPayBasis.textContent = "Monthly salary (fixed) • Pay basis: monthly fixed";
    } else {
      heroPayBasis.textContent = totals.payBasisLabel;
    }

    renderMonthBreakdown(agg, totals);
  } catch (err) {
    console.error("Payslip load error:", err);
    officialPayslipContainer.innerHTML = `<div class="alert alert-danger">Could not load payslip data: ${err?.message || "Unknown error"}</div>`;
    estimateContainer.classList.add("hidden");
    lateHistoryList.innerHTML = `<p class="text-muted">Could not load late history.</p>`;
  } finally {
    monthLoadingSkeleton.classList.add("hidden");
  }
}

payslipMonthInput?.addEventListener("change", () => {
  loadMonthView(payslipMonthInput.value);
});

requireRoleGuard("payslip.html", async (profile) => {
  currentUserProfile = profile;
  headerSub.textContent = `${profile.name} (${profile.role})`;

  const currentMonth = getPhnomPenhMonthKey(new Date());
  if (payslipMonthInput) {
    payslipMonthInput.value = currentMonth;
    payslipMonthInput.max = currentMonth;
  }

  const [staffSnap, pSettings, sSettings] = await Promise.all([
    getDoc(doc(db, "staff", profile.uid)).catch(() => null),
    loadPayrollSettings(),
    loadShopSettings(),
  ]);

  myStaffProfile = staffSnap && staffSnap.exists() ? { uid: staffSnap.id, ...staffSnap.data() } : null;
  payrollSettings = pSettings;
  shopSettings = sSettings;

  loadingSection.classList.add("hidden");
  payslipSection.classList.remove("hidden");

  await loadMonthView(currentMonth);
});
