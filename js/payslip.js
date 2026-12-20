import {
  auth,
  db,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  getUserProfile,
  collection,
  query,
  where,
  getDocs,
} from "./firebase-config.js";
import { formatCurrency, formatTime } from "./deduction.js";
import { isRecordWaived } from "./payroll-calc.js";

const loadingSection = document.getElementById("loadingSection");
const loginSection = document.getElementById("loginSection");
const payslipSection = document.getElementById("payslipSection");
const loginForm = document.getElementById("loginForm");
const loginError = document.getElementById("loginError");
const logoutBtn = document.getElementById("logoutBtn");
const headerSub = document.getElementById("headerSub");
const payslipList = document.getElementById("payslipList");
const lateHistoryList = document.getElementById("lateHistoryList");

async function loadMyPayslips(uid) {
  payslipList.innerHTML = `<div class="card"><p class="text-muted">កំពុងផ្ទុក... / Loading payslips...</p></div>`;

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
        <p class="text-muted">មិនទាន់មានប័ណ្ណប្រាក់ខែដែលបានបញ្ចប់ (Finalized) នៅឡើយទេ។ / No finalized payslips yet.</p>
      </div>
    `;
    return;
  }

  payslipList.innerHTML = rows
    .map((r) => {
      const cur = r.currency || "USD";
      const statusBadge =
        r.status === "paid"
          ? `<span class="badge badge-success">បានបង់ / Paid</span>`
          : `<span class="badge badge-info">បានបញ្ចប់ / Finalized</span>`;

      return `
        <div class="card">
          <div class="card-title">
            <span>ខែ / Month: ${r.month}</span>
            ${statusBadge}
          </div>
          <div class="status-grid" style="margin-bottom: 12px;">
            <div class="stat-box">
              <div class="stat-label">ថ្ងៃធ្វើការ / Days</div>
              <div class="stat-value">${r.daysWorked}</div>
            </div>
            <div class="stat-box">
              <div class="stat-label">ប្រាក់គោល / Base</div>
              <div class="stat-value">${formatCurrency(r.baseSalary, cur)}</div>
            </div>
            <div class="stat-box">
              <div class="stat-label">កាត់យឺត / Late Ded.</div>
              <div class="stat-value">-${formatCurrency(r.totalLateDeduction, cur)}</div>
            </div>
            <div class="stat-box">
              <div class="stat-label">ប្រាក់សុទ្ធ / Net Pay</div>
              <div class="stat-value" style="color: var(--success);">${formatCurrency(r.netPay, cur)}</div>
            </div>
          </div>
          <div class="text-muted">
            ប្រាក់បន្ថែម / Bonus: +${formatCurrency(r.bonus, cur)} •
            បើកមុន / Advance: -${formatCurrency(r.advance, cur)} •
            ផ្សេងៗ / Other: -${formatCurrency(r.otherDeductions, cur)}
            ${Number(r.waivedDeduction || 0) > 0 ? ` • លើកលែង / Waived: ${formatCurrency(r.waivedDeduction, cur)}` : ""}
          </div>
          ${r.notes ? `<div class="text-muted" style="margin-top:6px;">កំណត់ចំណាំ / Notes: ${r.notes}</div>` : ""}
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
    lateHistoryList.innerHTML = `<p class="text-muted">គ្មានប្រវត្តិមកយឺតទេ / No late arrivals recorded.</p>`;
    return;
  }

  lateHistoryList.innerHTML = lateRecords
    .map((r) => {
      const waived = isRecordWaived(r);
      const badge = waived
        ? `<span class="badge badge-success">លើកលែង / Waived</span>`
        : `<span class="badge badge-danger">-${formatCurrency(r.deduction, r.currency)}</span>`;
      return `
        <div class="history-item">
          <div>
            <strong>${r.date}</strong> • ចូល / In: ${formatTime(r.timestamp)} • យឺត / Late: ${r.lateMinutes}m
            ${r.editReason ? `<div class="text-muted">${r.editReason}</div>` : ""}
          </div>
          <div>${badge}</div>
        </div>
      `;
    })
    .join("");
}

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.classList.add("hidden");
  try {
    await signInWithEmailAndPassword(
      auth,
      document.getElementById("emailInput").value.trim(),
      document.getElementById("passwordInput").value
    );
  } catch (err) {
    loginError.textContent = err.message;
    loginError.classList.remove("hidden");
  }
});

logoutBtn.addEventListener("click", () => signOut(auth));

onAuthStateChanged(auth, async (user) => {
  loadingSection.classList.add("hidden");
  if (!user) {
    loginSection.classList.remove("hidden");
    payslipSection.classList.add("hidden");
    logoutBtn.classList.add("hidden");
    return;
  }

  const profile = await getUserProfile(user);
  loginSection.classList.add("hidden");
  payslipSection.classList.remove("hidden");
  logoutBtn.classList.remove("hidden");
  headerSub.textContent = `${profile.name} (${profile.role})`;

  await Promise.all([loadMyPayslips(profile.uid), loadMyLateHistory(profile.uid)]);
});
