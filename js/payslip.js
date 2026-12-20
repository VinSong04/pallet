import {
  db,
  collection,
  query,
  where,
  getDocs,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { formatCurrency, formatTime } from "./deduction.js";
import { isRecordWaived } from "./payroll-calc.js";

const loadingSection = document.getElementById("loadingSection");
const payslipSection = document.getElementById("payslipSection");
const headerSub = document.getElementById("headerSub");
const payslipList = document.getElementById("payslipList");
const lateHistoryList = document.getElementById("lateHistoryList");

async function loadMyPayslips(uid) {
  payslipList.innerHTML = `<div class="card"><p class="text-muted">Loading payslips...</p></div>`;

  const q = query(
    collection(db, "payroll"),
    where("uid", "==", uid),
    where("status", "in", ["finalized", "paid"])
  );
  const snap = await getDocs(q);
  const rows = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.month || "").localeCompare(a.month || ""));

  if (!rows.length) {
    payslipList.innerHTML = `
      <div class="card">
        <p class="text-muted">No finalized payslips yet.</p>
      </div>
    `;
    return;
  }

  payslipList.innerHTML = rows
    .map((r) => {
      const cur = r.currency || "USD";
      const statusBadge =
        r.status === "paid"
          ? `<span class="badge badge-success">Paid</span>`
          : `<span class="badge badge-info">Finalized</span>`;

      return `
        <div class="card">
          <div class="card-title">
            <span>Month: ${r.month}</span>
            ${statusBadge}
          </div>
          <div class="status-grid" style="margin-bottom: 12px;">
            <div class="stat-box">
              <div class="stat-label">Days</div>
              <div class="stat-value">${r.daysWorked}</div>
            </div>
            <div class="stat-box">
              <div class="stat-label">Base</div>
              <div class="stat-value">${formatCurrency(r.baseSalary, cur)}</div>
            </div>
            <div class="stat-box">
              <div class="stat-label">Late Ded.</div>
              <div class="stat-value">-${formatCurrency(r.totalLateDeduction, cur)}</div>
            </div>
            <div class="stat-box">
              <div class="stat-label">Net Pay</div>
              <div class="stat-value" style="color: var(--success);">${formatCurrency(r.netPay, cur)}</div>
            </div>
          </div>
          <div class="text-muted">
            Bonus: +${formatCurrency(r.bonus, cur)} •
            Advance: -${formatCurrency(r.advance, cur)} •
            Other: -${formatCurrency(r.otherDeductions, cur)}
            ${Number(r.waivedDeduction || 0) > 0 ? ` • Waived: ${formatCurrency(r.waivedDeduction, cur)}` : ""}
          </div>
          ${r.notes ? `<div class="text-muted" style="margin-top:6px;">Notes: ${r.notes}</div>` : ""}
        </div>
      `;
    })
    .join("");
}

async function loadMyLateHistory(uid) {
  const q = query(
    collection(db, "attendance"),
    where("uid", "==", uid)
  );
  const snap = await getDocs(q);
  const lateRecords = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((r) => r.type === "in" && Number(r.lateMinutes || 0) > 0)
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
    .slice(0, 30);

  if (!lateRecords.length) {
    lateHistoryList.innerHTML = `<p class="text-muted">No late arrivals recorded.</p>`;
    return;
  }

  lateHistoryList.innerHTML = lateRecords
    .map((r) => {
      const waived = isRecordWaived(r);
      const badge = waived
        ? `<span class="badge badge-info">Waived</span>`
        : `<span class="badge badge-warning">-${formatCurrency(r.deduction, r.currency)}</span>`;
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

requireRoleGuard("payslip.html", async (profile) => {
  loadingSection.classList.add("hidden");
  payslipSection.classList.remove("hidden");
  headerSub.textContent = `${profile.name} (${profile.role})`;

  await Promise.all([loadMyPayslips(profile.uid), loadMyLateHistory(profile.uid)]);
});
