import {
  db,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  getDocs,
  serverTimestamp,
  loadPayrollSettings,
  loadShopSettings,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { getLocalMonthString, formatCurrency, formatTime } from "./deduction.js";
import {
  DEFAULT_PAYROLL_SETTINGS,
  aggregateStaffMonthAttendance,
  computePayrollTotals,
  computePayBasisLabel,
} from "./payroll-calc.js";
import { logAudit } from "./audit.js";
import { iconSvg } from "./icons.js";

const loadingSection = document.getElementById("loadingSection");
const payrollSection = document.getElementById("payrollSection");
const adminHeaderSub = document.getElementById("adminHeaderSub");

const payrollMonthInput = document.getElementById("payrollMonthInput");
const generatePayrollBtn = document.getElementById("generatePayrollBtn");
const finalizeMonthBtn = document.getElementById("finalizeMonthBtn");
const markAllPaidBtn = document.getElementById("markAllPaidBtn");
const exportCsvBtn = document.getElementById("exportCsvBtn");
const printAllBtn = document.getElementById("printAllBtn");
const payrollAlert = document.getElementById("payrollAlert");
const payrollEmptyState = document.getElementById("payrollEmptyState");
const payrollMobileCards = document.getElementById("payrollMobileCards");
const payrollDesktopWrap = document.getElementById("payrollDesktopWrap");
const payrollTableBody = document.getElementById("payrollTableBody");
const actionsMenuBtn = document.getElementById("actionsMenuBtn");
const actionsDropdown = document.getElementById("actionsDropdown");

actionsMenuBtn?.addEventListener("click", (e) => {
  e.stopPropagation();
  const isHidden = actionsDropdown.classList.toggle("hidden");
  actionsMenuBtn.setAttribute("aria-expanded", String(!isHidden));
});
document.addEventListener("click", () => {
  if (actionsDropdown && !actionsDropdown.classList.contains("hidden")) {
    actionsDropdown.classList.add("hidden");
    actionsMenuBtn?.setAttribute("aria-expanded", "false");
  }
});
const staffTableBody = document.getElementById("staffTableBody");
const printArea = document.getElementById("printArea");
const kpiStaffCount = document.getElementById("kpiStaffCount");
const kpiTotalNetPay = document.getElementById("kpiTotalNetPay");
const kpiTotalLateDed = document.getElementById("kpiTotalLateDed");
const kpiFinalizedCount = document.getElementById("kpiFinalizedCount");
const kpiMonthLabel = document.getElementById("kpiMonthLabel");

const payrollSettingsForm = document.getElementById("payrollSettingsForm");
const monthlyPayModeSelect = document.getElementById("monthlyPayModeSelect");
const workingDaysInput = document.getElementById("workingDaysInput");
const savePayrollSettingsBtn = document.getElementById("savePayrollSettingsBtn");
const payrollFormulaHint = document.getElementById("payrollFormulaHint");

// Staff Modal
const addStaffBtn = document.getElementById("addStaffBtn");
const staffModal = document.getElementById("staffModal");
const staffModalTitle = document.getElementById("staffModalTitle");
const staffForm = document.getElementById("staffForm");
const staffUidInput = document.getElementById("staffUidInput");
const staffNameInput = document.getElementById("staffNameInput");
const staffRoleInput = document.getElementById("staffRoleInput");
const staffSalaryTypeInput = document.getElementById("staffSalaryTypeInput");
const staffBaseSalaryInput = document.getElementById("staffBaseSalaryInput");
const staffCurrencyInput = document.getElementById("staffCurrencyInput");
const staffShiftStartInput = document.getElementById("staffShiftStartInput");
const staffShiftEndInput = document.getElementById("staffShiftEndInput");
const staffWorkDaysInput = document.getElementById("staffWorkDaysInput");
const staffActiveInput = document.getElementById("staffActiveInput");
const cancelStaffModalBtn = document.getElementById("cancelStaffModalBtn");

// Late Days Modal
const lateModal = document.getElementById("lateModal");
const lateModalTitle = document.getElementById("lateModalTitle");
const lateModalBody = document.getElementById("lateModalBody");
const closeLateModalBtn = document.getElementById("closeLateModalBtn");

// Reopen Modal
const reopenModal = document.getElementById("reopenModal");
const reopenModalInfo = document.getElementById("reopenModalInfo");
const reopenForm = document.getElementById("reopenForm");
const reopenReasonInput = document.getElementById("reopenReasonInput");
const cancelReopenBtn = document.getElementById("cancelReopenBtn");

let currentAdmin = null;
let payrollSettings = { ...DEFAULT_PAYROLL_SETTINGS };
let shopSettings = { exchangeRateKHR: 4100, khrRounding: 100 };
let staffList = [];
let payrollRows = [];
let monthAttendanceMap = new Map(); // uid -> all attendance records (in & out)
let reopeningPayroll = null;

function showAlert(type, msg) {
  payrollAlert.className = `alert alert-${type}`;
  payrollAlert.textContent = msg;
  payrollAlert.classList.remove("hidden");
}

function hideAlert() {
  payrollAlert.classList.add("hidden");
}

async function loadStaffProfiles() {
  const snap = await getDocs(collection(db, "staff"));
  staffList = snap.docs
    .map((d) => ({ uid: d.id, ...d.data() }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  renderStaffTable();
}

function renderStaffTable() {
  const activeCount = staffList.filter((s) => s.active !== false).length;
  if (kpiStaffCount) kpiStaffCount.textContent = String(activeCount);

  if (!staffList.length) {
    staffTableBody.innerHTML = `<tr><td colspan="7" class="text-muted">No staff profiles yet.</td></tr>`;
    return;
  }

  staffTableBody.innerHTML = staffList
    .map((s) => {
      const activeBadge = s.active
        ? `<span class="badge badge-success">Active</span>`
        : `<span class="badge badge-muted">Inactive</span>`;
      return `
        <tr>
          <td><code style="font-size:11px;">${s.uid}</code></td>
          <td><strong>${s.name || "—"}</strong></td>
          <td>${s.role || "staff"}</td>
          <td>${s.salaryType === "daily" ? "Daily" : "Monthly"}</td>
          <td>${formatCurrency(s.baseSalary, s.currency)}</td>
          <td>${activeBadge}</td>
          <td><button class="btn btn-secondary btn-sm edit-staff-btn" data-uid="${s.uid}" type="button">Edit</button></td>
        </tr>
      `;
    })
    .join("");

  document.querySelectorAll(".edit-staff-btn").forEach((btn) => {
    btn.addEventListener("click", () => openStaffModal(btn.dataset.uid));
  });
}

async function openStaffModal(uid = null) {
  if (uid) {
    const s = staffList.find((x) => x.uid === uid);
    if (!s) return;
    const schedSnap = await getDoc(doc(db, "staffSchedule", uid));
    const sched = schedSnap.exists() ? schedSnap.data() : {};
    staffModalTitle.textContent = "Edit Staff Profile";
    staffUidInput.value = s.uid;
    staffUidInput.readOnly = true;
    staffNameInput.value = s.name || "";
    staffRoleInput.value = s.role || "barista";
    staffSalaryTypeInput.value = s.salaryType || "monthly";
    staffBaseSalaryInput.value = s.baseSalary ?? 0;
    staffCurrencyInput.value = s.currency || "USD";
    staffShiftStartInput.value = sched.shiftStart || "08:00";
    staffShiftEndInput.value = sched.shiftEnd || "17:00";
    staffWorkDaysInput.value = Array.isArray(sched.workDays) ? sched.workDays.join(", ") : (sched.workDays || "Mon-Sat");
    staffActiveInput.checked = s.active !== false;
  } else {
    staffModalTitle.textContent = "Add Staff Profile";
    staffUidInput.value = "";
    staffUidInput.readOnly = false;
    staffNameInput.value = "";
    staffRoleInput.value = "barista";
    staffSalaryTypeInput.value = "monthly";
    staffBaseSalaryInput.value = "";
    staffCurrencyInput.value = "USD";
    staffShiftStartInput.value = "08:00";
    staffShiftEndInput.value = "17:00";
    staffWorkDaysInput.value = "Mon-Sat";
    staffActiveInput.checked = true;
  }
  staffModal.classList.remove("hidden");
}

async function loadMonthAttendance(month) {
  const startDate = `${month}-01`;
  const endDate = `${month}-31`;
  const q = query(
    collection(db, "attendance"),
    where("date", ">=", startDate),
    where("date", "<=", endDate)
  );
  const snap = await getDocs(q);
  monthAttendanceMap = new Map();

  for (const d of snap.docs) {
    const rec = { id: d.id, ...d.data() };
    if (!monthAttendanceMap.has(rec.uid)) monthAttendanceMap.set(rec.uid, []);
    monthAttendanceMap.get(rec.uid).push(rec);
  }
}

async function loadPayrollForMonth() {
  const month = payrollMonthInput.value;
  if (!month) return;
  hideAlert();

  payrollTableBody.innerHTML = `<tr><td colspan="13" class="text-muted">Loading...</td></tr>`;
  await loadMonthAttendance(month);

  const q = query(collection(db, "payroll"), where("month", "==", month));
  const snap = await getDocs(q);
  payrollRows = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.staffName || "").localeCompare(b.staffName || ""));

  renderPayrollTable();
}

function statusBadgeHtml(status) {
  if (status === "paid") return `<span class="badge badge-success">Paid</span>`;
  if (status === "finalized") return `<span class="badge badge-info">Finalized</span>`;
  return `<span class="badge badge-warning">Draft</span>`;
}

function updatePayrollKpis() {
  if (!kpiTotalNetPay) return;
  kpiMonthLabel.textContent = payrollMonthInput.value || "Selected month";
  if (!payrollRows.length) {
    kpiTotalNetPay.textContent = "$0.00";
    kpiTotalLateDed.textContent = "$0.00";
    kpiFinalizedCount.textContent = "0 / 0";
    return;
  }
  const cur = payrollRows[0]?.currency || "USD";
  const totalNet = payrollRows.reduce((sum, r) => sum + Number(r.netPay || 0), 0);
  const totalDed = payrollRows.reduce((sum, r) => sum + Number(r.totalLateDeduction || 0), 0);
  const locked = payrollRows.filter((r) => r.status === "finalized" || r.status === "paid").length;
  kpiTotalNetPay.textContent = formatCurrency(totalNet, cur);
  kpiTotalLateDed.textContent = formatCurrency(totalDed, cur);
  kpiFinalizedCount.textContent = `${locked} / ${payrollRows.length}`;
}

function renderPayrollTable() {
  updatePayrollKpis();
  const activeStaffCount = staffList.filter((s) => s.active !== false).length;

  if (!payrollRows.length) {
    payrollMobileCards.innerHTML = "";
    payrollDesktopWrap.classList.add("hidden");
    payrollEmptyState.classList.remove("hidden");
    if (activeStaffCount === 0) {
      payrollEmptyState.innerHTML = `
        <div style="color:var(--accent); margin-bottom:10px;">${iconSvg("users")}</div>
        <h3 style="margin:0 0 6px;">No salary profiles yet</h3>
        <p class="text-muted" style="margin:0 0 14px;">Add active staff profiles and salaries before generating payroll.</p>
        <a href="./staff-manage.html" class="btn btn-primary btn-sm">Go to Staff & Roles</a>
      `;
    } else {
      payrollEmptyState.innerHTML = `
        <div style="color:var(--accent); margin-bottom:10px;">${iconSvg("dollar")}</div>
        <h3 style="margin:0 0 6px;">No payroll for ${payrollMonthInput.value}</h3>
        <p class="text-muted" style="margin:0;">Click <strong>Generate Payroll</strong> for ${payrollMonthInput.value}.</p>
      `;
    }
    return;
  }

  payrollEmptyState.classList.add("hidden");
  payrollDesktopWrap.classList.remove("hidden");

  const hasNegative = payrollRows.some((r) => Number(r.netPay) < 0);
  if (hasNegative) {
    showAlert(
      "warning",
      "Warning: Negative netPay detected (< 0). Please review before finalizing."
    );
  }

  // Mobile Stacked Payroll Cards
  payrollMobileCards.innerHTML = payrollRows
    .map((r) => {
      const isDraft = r.status === "draft";
      const cur = r.currency || "USD";
      const netNegative = Number(r.netPay) < 0;
      const inputAttr = isDraft ? "" : "disabled";

      return `
        <div class="mobile-item-card" data-id="${r.id}">
          <div class="row-between">
            <div>
              <strong>${r.staffName}</strong>
              <div class="text-muted">${r.daysWorked}d • Base: ${formatCurrency(r.baseSalary, cur)} • Late Ded: -${formatCurrency(r.totalLateDeduction, cur)}</div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:18px; font-weight:700; color:${netNegative ? "var(--danger)" : "var(--text)"};">
                ${formatCurrency(r.netPay, cur)}
              </div>
              ${statusBadgeHtml(r.status)}
            </div>
          </div>

          <details style="margin-top: 10px;">
            <summary class="text-muted" style="cursor:pointer;">Edit / Details</summary>
            <div class="form-grid" style="margin-top: 10px;">
              <div class="form-grid form-grid-3">
                <div class="form-group">
                  <label>Bonus</label>
                  <input class="form-control draft-bonus" type="number" min="0" step="any" value="${r.bonus ?? 0}" ${inputAttr} />
                </div>
                <div class="form-group">
                  <label>Advance</label>
                  <input class="form-control draft-advance" type="number" min="0" step="any" value="${r.advance ?? 0}" ${inputAttr} />
                </div>
                <div class="form-group">
                  <label>Other Ded.</label>
                  <input class="form-control draft-other" type="number" min="0" step="any" value="${r.otherDeductions ?? 0}" ${inputAttr} />
                </div>
              </div>
              <div class="form-group">
                <label>Notes</label>
                <input class="form-control draft-notes" type="text" value="${r.notes || ""}" placeholder="Notes" ${inputAttr} />
              </div>
              <div class="row-gap">
                <button class="btn btn-secondary btn-sm drill-late-btn" data-uid="${r.uid}" data-name="${r.staffName}" type="button">
                  Late (${r.lateCount}x / ${r.totalLateMinutes}m)
                </button>
                ${isDraft ? `<button class="btn btn-secondary btn-sm save-draft-btn" data-id="${r.id}" type="button">Save</button>` : ""}
                ${r.status === "finalized" ? `<button class="btn btn-secondary btn-sm mark-paid-btn" data-id="${r.id}" type="button">Mark Paid</button>` : ""}
                ${!isDraft ? `<button class="btn btn-ghost btn-sm reopen-btn" data-id="${r.id}" type="button">Reopen</button>` : ""}
                <button class="btn btn-secondary btn-sm print-one-btn" data-id="${r.id}" type="button">${iconSvg("printer")}</button>
              </div>
            </div>
          </details>
        </div>
      `;
    })
    .join("");

  // Desktop Table with Sticky First Column
  payrollTableBody.innerHTML = payrollRows
    .map((r) => {
      const isDraft = r.status === "draft";
      const cur = r.currency || "USD";
      const netNegative = Number(r.netPay) < 0;

      const waivedNote =
        Number(r.waivedDeduction || 0) > 0
          ? `<div class="text-muted" style="font-size:11px;">Waived: ${formatCurrency(r.waivedDeduction, cur)}</div>`
          : "";

      const inputAttr = isDraft ? "" : "disabled";

      return `
        <tr data-id="${r.id}">
          <td class="sticky-col"><strong>${r.staffName}</strong></td>
          <td>${r.salaryType === "daily" ? "Daily" : "Monthly"}</td>
          <td>${r.daysWorked}</td>
          <td>${formatCurrency(r.baseSalary, cur)}</td>
          <td>
            <button class="btn btn-secondary btn-sm drill-late-btn" data-uid="${r.uid}" data-name="${r.staffName}" type="button">
              ${r.lateCount}x (${r.totalLateMinutes}m)
            </button>
          </td>
          <td>${formatCurrency(r.totalLateDeduction, cur)}${waivedNote}</td>
          <td><input class="form-control draft-bonus" type="number" min="0" step="any" value="${r.bonus ?? 0}" style="width:85px;" ${inputAttr} /></td>
          <td><input class="form-control draft-advance" type="number" min="0" step="any" value="${r.advance ?? 0}" style="width:85px;" ${inputAttr} /></td>
          <td><input class="form-control draft-other" type="number" min="0" step="any" value="${r.otherDeductions ?? 0}" style="width:85px;" ${inputAttr} /></td>
          <td><input class="form-control draft-notes" type="text" value="${r.notes || ""}" placeholder="Notes" style="width:120px;" ${inputAttr} /></td>
          <td>
            <strong style="color:${netNegative ? "var(--danger)" : "inherit"};">
              ${formatCurrency(r.netPay, cur)}
            </strong>
          </td>
          <td>${statusBadgeHtml(r.status)}</td>
          <td>
            <div class="row-gap">
              ${isDraft ? `<button class="btn btn-secondary btn-sm save-draft-btn" data-id="${r.id}" type="button">Save</button>` : ""}
              ${r.status === "finalized" ? `<button class="btn btn-secondary btn-sm mark-paid-btn" data-id="${r.id}" type="button">Paid</button>` : ""}
              ${!isDraft ? `<button class="btn btn-ghost btn-sm reopen-btn" data-id="${r.id}" type="button">Reopen</button>` : ""}
              <button class="btn btn-secondary btn-sm print-one-btn" data-id="${r.id}" type="button">${iconSvg("printer")}</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  document.querySelectorAll(".drill-late-btn").forEach((b) =>
    b.addEventListener("click", () => openLateModal(b.dataset.uid, b.dataset.name))
  );
  document.querySelectorAll(".save-draft-btn").forEach((b) =>
    b.addEventListener("click", () => saveDraftRow(b.dataset.id, b))
  );
  document.querySelectorAll(".mark-paid-btn").forEach((b) =>
    b.addEventListener("click", () => markSinglePaid(b.dataset.id))
  );
  document.querySelectorAll(".reopen-btn").forEach((b) =>
    b.addEventListener("click", () => openReopenModal(b.dataset.id))
  );
  document.querySelectorAll(".print-one-btn").forEach((b) =>
    b.addEventListener("click", () => {
      const row = payrollRows.find((x) => x.id === b.dataset.id);
      if (row) printPayslips([row]);
    })
  );
}

function openLateModal(uid, name) {
  lateModalTitle.textContent = `Late Days: ${name} (${payrollMonthInput.value})`;
  const records = monthAttendanceMap.get(uid) || [];
  const agg = aggregateStaffMonthAttendance(records);

  if (!agg.lateDays.length) {
    lateModalBody.innerHTML = `<p style="padding:12px;" class="text-muted">No late days this month.</p>`;
  } else {
    lateModalBody.innerHTML = `
      <table style="min-width: 100%;">
        <thead>
          <tr>
            <th>Date</th>
            <th>Check-In</th>
            <th>Late</th>
            <th>Deduction</th>
            <th>Waived?</th>
          </tr>
        </thead>
        <tbody>
          ${agg.lateDays
            .map((d) => {
              const waivedBadge = d.waived
                ? `<span class="badge badge-success">Waived</span> <span class="text-muted">(${d.editReason})</span>`
                : "—";
              return `
                <tr>
                  <td>${d.date}</td>
                  <td>${formatTime(d.timestamp)}</td>
                  <td>${d.lateMinutes}m</td>
                  <td>${formatCurrency(d.deduction, d.currency)}</td>
                  <td>${waivedBadge}</td>
                </tr>
              `;
            })
            .join("")}
        </tbody>
      </table>
    `;
  }
  lateModal.classList.remove("hidden");
}

async function generatePayroll() {
  const month = payrollMonthInput.value;
  if (!month) return;
  hideAlert();

  const activeStaff = staffList.filter((s) => s.active !== false);
  if (!activeStaff.length) {
    showAlert("warning", "Please add active staff profiles first.");
    return;
  }

  generatePayrollBtn.disabled = true;
  try {
    await loadMonthAttendance(month);
    let createdOrUpdated = 0;
    let skippedLocked = 0;

    for (const staff of activeStaff) {
      const docId = `${month}_${staff.uid}`;
      const existingSnap = await getDoc(doc(db, "payroll", docId));
      const existing = existingSnap.exists() ? existingSnap.data() : null;

      if (existing && (existing.status === "finalized" || existing.status === "paid")) {
        skippedLocked += 1;
        continue;
      }

      const records = monthAttendanceMap.get(staff.uid) || [];
      const agg = aggregateStaffMonthAttendance(records, staff.currency || "USD", {
        month,
        khrRounding: shopSettings.khrRounding || 100,
      });

      const bonus = existing?.bonus ?? 0;
      const advance = existing?.advance ?? 0;
      const otherDeductions = existing?.otherDeductions ?? 0;
      const notes = existing?.notes ?? "";

      const totals = computePayrollTotals({
        staff,
        daysWorked: agg.daysWorked,
        totalLateDeduction: agg.totalLateDeduction,
        bonus,
        advance,
        otherDeductions,
        payrollSettings,
        shopSettings,
      });

      const payload = {
        month,
        uid: staff.uid,
        staffName: staff.name,
        baseSalary: totals.baseSalary,
        salaryType: totals.salaryType,
        dailyRate: totals.dailyRate,
        payBasisLabel: totals.payBasisLabel,
        monthlyPayMode: totals.monthlyPayMode,
        workingDaysPerMonth: totals.workingDaysPerMonth,
        daysWorked: agg.daysWorked,
        lateCount: agg.lateCount,
        totalLateMinutes: agg.totalLateMinutes,
        totalLateDeduction: agg.totalLateDeduction,
        waivedDeduction: agg.waivedDeduction,
        bonus: totals.bonus,
        advance: totals.advance,
        otherDeductions: totals.otherDeductions,
        netPay: totals.netPay,
        currency: totals.currency,
        status: "draft",
        generatedAt: serverTimestamp(),
        finalizedBy: null,
        paidAt: null,
        notes,
      };

      await setDoc(doc(db, "payroll", docId), payload);
      createdOrUpdated += 1;
    }

    await logAudit({
      actorUid: currentAdmin.uid,
      actorName: currentAdmin.name,
      action: "GENERATE_PAYROLL",
      targetCollection: "payroll",
      targetId: month,
      month,
      details: { createdOrUpdated, skippedLocked },
    });

    await loadPayrollForMonth();
    showAlert(
      "success",
      `Generated ${createdOrUpdated} payroll(s), skipped locked ${skippedLocked}.`
    );
  } catch (err) {
    showAlert("error", `Error: ${err.message}`);
  } finally {
    generatePayrollBtn.disabled = false;
  }
}

async function saveDraftRow(docId, btnEl) {
  const rowEl = btnEl ? btnEl.closest("[data-id]") : document.querySelector(`[data-id="${docId}"]`);
  const record = payrollRows.find((r) => r.id === docId);
  if (!rowEl || !record || record.status !== "draft") return;

  const bonus = Number(rowEl.querySelector(".draft-bonus").value || 0);
  const advance = Number(rowEl.querySelector(".draft-advance").value || 0);
  const otherDeductions = Number(rowEl.querySelector(".draft-other").value || 0);
  const notes = rowEl.querySelector(".draft-notes").value.trim();

  if (bonus < 0 || advance < 0 || otherDeductions < 0) {
    showAlert("error", "Amounts cannot be negative.");
    return;
  }

  const totals = computePayrollTotals({
    staff: { baseSalary: record.baseSalary, salaryType: "monthly", currency: record.currency },
    daysWorked: record.daysWorked,
    totalLateDeduction: record.totalLateDeduction,
    bonus,
    advance,
    otherDeductions,
    payrollSettings: { monthlyPayMode: "fixed", workingDaysPerMonth: payrollSettings.workingDaysPerMonth },
    shopSettings,
  });

  if (totals.isNegative) {
    const ok = window.confirm(
      `Warning: Net pay for ${record.staffName} is negative (${formatCurrency(totals.netPay, record.currency)}). Save anyway?`
    );
    if (!ok) return;
  }

  await updateDoc(doc(db, "payroll", docId), {
    bonus: totals.bonus,
    advance: totals.advance,
    otherDeductions: totals.otherDeductions,
    netPay: totals.netPay,
    notes,
  });

  await logAudit({
    actorUid: currentAdmin.uid,
    actorName: currentAdmin.name,
    action: "UPDATE_PAYROLL_DRAFT",
    targetCollection: "payroll",
    targetId: docId,
    month: record.month,
    details: { bonus: totals.bonus, advance: totals.advance, otherDeductions: totals.otherDeductions, netPay: totals.netPay },
  });

  await loadPayrollForMonth();
}

async function finalizeMonth() {
  const drafts = payrollRows.filter((r) => r.status === "draft");
  if (!drafts.length) {
    showAlert("info", "No draft records to finalize.");
    return;
  }

  const negCount = drafts.filter((r) => Number(r.netPay) < 0).length;
  const warnText = negCount > 0 ? `\n⚠️ ${negCount} staff member(s) have negative net pay!` : "";
  const ok = window.confirm(
    `Finalize ${drafts.length} draft payroll(s) for ${payrollMonthInput.value}?${warnText}`
  );
  if (!ok) return;

  for (const r of drafts) {
    await updateDoc(doc(db, "payroll", r.id), {
      status: "finalized",
      finalizedBy: currentAdmin.name,
    });
  }

  await logAudit({
    actorUid: currentAdmin.uid,
    actorName: currentAdmin.name,
    action: "FINALIZE_MONTH",
    targetCollection: "payroll",
    targetId: payrollMonthInput.value,
    month: payrollMonthInput.value,
    details: { count: drafts.length },
  });

  await loadPayrollForMonth();
  showAlert("success", `Finalized ${drafts.length} payroll(s) successfully!`);
}

async function markSinglePaid(docId) {
  const r = payrollRows.find((x) => x.id === docId);
  if (!r || r.status !== "finalized") return;
  const ok = window.confirm(`Mark ${r.staffName} (${formatCurrency(r.netPay, r.currency)}) as paid?`);
  if (!ok) return;

  await updateDoc(doc(db, "payroll", docId), {
    status: "paid",
    paidAt: serverTimestamp(),
  });

  await logAudit({
    actorUid: currentAdmin.uid,
    actorName: currentAdmin.name,
    action: "MARK_PAID",
    targetCollection: "payroll",
    targetId: docId,
    month: r.month,
    details: { netPay: r.netPay, currency: r.currency },
  });

  await loadPayrollForMonth();
}

async function markAllPaid() {
  const finalized = payrollRows.filter((r) => r.status === "finalized");
  if (!finalized.length) {
    showAlert("info", "No finalized records to mark paid.");
    return;
  }

  const ok = window.confirm(`Mark all ${finalized.length} finalized records as paid?`);
  if (!ok) return;

  for (const r of finalized) {
    await updateDoc(doc(db, "payroll", r.id), {
      status: "paid",
      paidAt: serverTimestamp(),
    });
  }

  await logAudit({
    actorUid: currentAdmin.uid,
    actorName: currentAdmin.name,
    action: "MARK_ALL_PAID",
    targetCollection: "payroll",
    targetId: payrollMonthInput.value,
    month: payrollMonthInput.value,
    details: { count: finalized.length },
  });

  await loadPayrollForMonth();
}

function openReopenModal(docId) {
  const r = payrollRows.find((x) => x.id === docId);
  if (!r) return;
  reopeningPayroll = r;
  reopenModalInfo.textContent = `${r.staffName} • ${r.month} (${r.status})`;
  reopenReasonInput.value = "";
  reopenModal.classList.remove("hidden");
}

function printPayslips(rows) {
  if (!rows.length) return;
  printArea.innerHTML = rows
    .map((r) => {
      const cur = r.currency || "USD";
      return `
        <div class="payslip-page">
          <div class="row-between" style="border-bottom: 2px solid #333; padding-bottom: 8px; margin-bottom: 12px;">
            <div>
              <h2 style="margin:0;">☕ PAYSLIP</h2>
              <div style="font-size:13px;">Month: <strong>${r.month}</strong></div>
              <div style="font-size:12px; color:#555;">${r.payBasisLabel || computePayBasisLabel({ salaryType: r.salaryType }, payrollSettings)}</div>
            </div>
            <div style="text-align:right; font-size:13px;">
              <div>Staff: <strong>${r.staffName}</strong></div>
              <div>Status: <strong>${r.status.toUpperCase()}</strong></div>
            </div>
          </div>
          <table style="width:100%; min-width:0; border:1px solid #ccc;">
            <tbody>
              <tr><td>Days Worked</td><td style="text-align:right;">${r.daysWorked}</td></tr>
              <tr><td>Base Salary (${r.salaryType})</td><td style="text-align:right;">${formatCurrency(r.baseSalary, cur)}</td></tr>
              <tr><td>Bonus (+)</td><td style="text-align:right;">${formatCurrency(r.bonus, cur)}</td></tr>
              <tr><td>Late Deduction (${r.lateCount}x / ${r.totalLateMinutes}m) (-)</td><td style="text-align:right;">-${formatCurrency(r.totalLateDeduction, cur)}</td></tr>
              <tr><td>Advance (-)</td><td style="text-align:right;">-${formatCurrency(r.advance, cur)}</td></tr>
              <tr><td>Other Deductions (-)</td><td style="text-align:right;">-${formatCurrency(r.otherDeductions, cur)}</td></tr>
              <tr><th>NET PAY</th><th style="text-align:right; font-size:16px;">${formatCurrency(r.netPay, cur)}</th></tr>
            </tbody>
          </table>
          ${r.notes ? `<p style="font-size:12px; margin-top:8px;">Notes: ${r.notes}</p>` : ""}
          <div class="payslip-signatures">
            <div class="sig-line">Employer Signature</div>
            <div class="sig-line">Employee Signature</div>
          </div>
        </div>
      `;
    })
    .join("");
  window.print();
}

function exportCsv() {
  if (!payrollRows.length) return;
  const headers = [
    "Month", "UID", "Staff Name", "Salary Type", "Days Worked",
    "Base Salary", "Late Count", "Total Late Min", "Late Deduction",
    "Waived Deduction", "Bonus", "Advance", "Other Deductions",
    "Net Pay", "Currency", "Status", "Notes"
  ];
  const esc = (v) => {
    const s = String(v ?? "");
    return s.includes(",") || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map(esc).join(",")];
  for (const r of payrollRows) {
    lines.push(
      [
        r.month, r.uid, r.staffName, r.salaryType, r.daysWorked,
        r.baseSalary, r.lateCount, r.totalLateMinutes, r.totalLateDeduction,
        r.waivedDeduction, r.bonus, r.advance, r.otherDeductions,
        r.netPay, r.currency, r.status, r.notes || ""
      ].map(esc).join(",")
    );
  }
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `payroll_${payrollMonthInput.value}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// Event Listeners
payrollMonthInput.addEventListener("change", loadPayrollForMonth);
generatePayrollBtn.addEventListener("click", generatePayroll);
finalizeMonthBtn.addEventListener("click", finalizeMonth);
markAllPaidBtn.addEventListener("click", markAllPaid);
exportCsvBtn.addEventListener("click", exportCsv);
printAllBtn.addEventListener("click", () => printPayslips(payrollRows));

addStaffBtn.addEventListener("click", () => openStaffModal(null));
cancelStaffModalBtn.addEventListener("click", () => staffModal.classList.add("hidden"));
closeLateModalBtn.addEventListener("click", () => lateModal.classList.add("hidden"));
cancelReopenBtn.addEventListener("click", () => reopenModal.classList.add("hidden"));

staffForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const uid = staffUidInput.value.trim();
  const salaryPayload = {
    name: staffNameInput.value.trim(),
    role: staffRoleInput.value.trim() || "barista",
    salaryType: staffSalaryTypeInput.value,
    baseSalary: Number(staffBaseSalaryInput.value || 0),
    currency: staffCurrencyInput.value,
    active: staffActiveInput.checked,
    updatedAt: serverTimestamp(),
  };
  const schedulePayload = {
    shiftStart: staffShiftStartInput.value || "08:00",
    shiftEnd: staffShiftEndInput.value || "17:00",
    workDays: staffWorkDaysInput.value
      .split(",")
      .map((d) => d.trim())
      .filter(Boolean),
    updatedAt: serverTimestamp(),
  };
  await Promise.all([
    setDoc(doc(db, "staff", uid), salaryPayload, { merge: true }),
    setDoc(doc(db, "staffSchedule", uid), schedulePayload, { merge: true }),
  ]);
  await logAudit({
    actorUid: currentAdmin.uid,
    actorName: currentAdmin.name,
    action: "UPSERT_STAFF_PROFILE_AND_SCHEDULE",
    targetCollection: "staff",
    targetId: uid,
    details: { salaryPayload, schedulePayload },
  });
  staffModal.classList.add("hidden");
  await loadStaffProfiles();
});

reopenForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!reopeningPayroll) return;
  const reason = reopenReasonInput.value.trim();
  if (!reason) return;

  await updateDoc(doc(db, "payroll", reopeningPayroll.id), {
    status: "draft",
    reopenReason: reason,
    reopenedBy: currentAdmin.name,
    reopenedAt: serverTimestamp(),
  });

  await logAudit({
    actorUid: currentAdmin.uid,
    actorName: currentAdmin.name,
    action: "REOPEN_PAYROLL",
    targetCollection: "payroll",
    targetId: reopeningPayroll.id,
    month: reopeningPayroll.month,
    reason,
  });

  reopenModal.classList.add("hidden");
  reopeningPayroll = null;
  await loadPayrollForMonth();
});

function updatePayrollFormulaHint() {
  if (!payrollFormulaHint) return;
  const mode = monthlyPayModeSelect?.value || "prorated";
  const days = Math.max(1, Number(workingDaysInput?.value || 26));
  if (workingDaysInput) workingDaysInput.disabled = mode === "fixed";
  payrollFormulaHint.textContent =
    mode === "fixed"
      ? "Fixed: Full monthly salary − late deductions (days worked not prorated)"
      : `Prorated: Monthly salary / ${days} working days × days worked − late deductions`;
}

monthlyPayModeSelect?.addEventListener("change", updatePayrollFormulaHint);
workingDaysInput?.addEventListener("input", updatePayrollFormulaHint);

payrollSettingsForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const mode = monthlyPayModeSelect.value === "fixed" ? "fixed" : "prorated";
  const workingDays = Math.min(31, Math.max(1, Math.round(Number(workingDaysInput.value || 26))));
  savePayrollSettingsBtn.disabled = true;
  try {
    payrollSettings = { monthlyPayMode: mode, workingDaysPerMonth: workingDays };
    await setDoc(
      doc(db, "settings", "payroll"),
      { ...payrollSettings, updatedAt: serverTimestamp() },
      { merge: true }
    );
    await logAudit({
      actorUid: currentAdmin.uid,
      actorName: currentAdmin.name,
      action: "UPDATE_PAYROLL_SETTINGS",
      targetCollection: "settings",
      targetId: "payroll",
      details: payrollSettings,
    });
    updatePayrollFormulaHint();
    showAlert("success", `Saved payroll settings (${mode}, ${workingDays} days). Click Generate Payroll to recalculate drafts.`);
  } catch (err) {
    showAlert("error", `Could not save settings: ${err.message}`);
  } finally {
    savePayrollSettingsBtn.disabled = false;
  }
});

requireRoleGuard("payroll-admin.html", async (profile) => {
  currentAdmin = profile;
  loadingSection.classList.add("hidden");
  payrollSection.classList.remove("hidden");
  adminHeaderSub.textContent = `${profile.name} (${profile.role})`;

  [payrollSettings, shopSettings] = await Promise.all([
    loadPayrollSettings(),
    loadShopSettings(),
  ]);
  if (monthlyPayModeSelect) monthlyPayModeSelect.value = payrollSettings.monthlyPayMode || "prorated";
  if (workingDaysInput) workingDaysInput.value = payrollSettings.workingDaysPerMonth || 26;
  updatePayrollFormulaHint();

  payrollMonthInput.value = getLocalMonthString(new Date());
  await loadStaffProfiles();
  await loadPayrollForMonth();
});
