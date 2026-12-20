import { db, collection, query, where, getDocs, loadAttendanceSettings } from "./firebase-config.js";
import { getLocalDateString, formatCurrency, formatTime } from "./deduction.js";

/**
 * Populate Today's KPI cards (Present, Late, Not checked in yet, Deductions today)
 * and compact Today's attendance list (max 8 rows) for admin-home & manager-home.
 */
export async function loadHomeDashboard() {
  const todayStr = getLocalDateString(new Date());
  const dateEl = document.getElementById("todayDateSub");
  if (dateEl) dateEl.textContent = `ថ្ងៃនេះ / Today: ${todayStr}`;

  const [settings, attSnap, schedSnap] = await Promise.all([
    loadAttendanceSettings(),
    getDocs(query(collection(db, "attendance"), where("date", "==", todayStr))),
    getDocs(collection(db, "staffSchedule")),
  ]);

  const checkIns = attSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter((r) => r.type === "in")
    .sort((a, b) => {
      const ta = a.timestamp?.toMillis ? a.timestamp.toMillis() : 0;
      const tb = b.timestamp?.toMillis ? b.timestamp.toMillis() : 0;
      return tb - ta;
    });

  const totalScheduled = schedSnap.size;
  const presentCount = checkIns.length;
  const lateCount = checkIns.filter((r) => Number(r.lateMinutes || 0) > 0).length;
  const notInYet = Math.max(0, totalScheduled - presentCount);
  const totalDed = checkIns.reduce((s, r) => s + Number(r.deduction || 0), 0);
  const currency = settings.currency || "USD";

  document.getElementById("kpiPresent").textContent = String(presentCount);
  document.getElementById("kpiLate").textContent = String(lateCount);
  document.getElementById("kpiNotIn").textContent = totalScheduled ? String(notInYet) : "—";
  document.getElementById("kpiDedToday").textContent = formatCurrency(totalDed, currency);

  const listEl = document.getElementById("todayAttendanceList");
  if (!listEl) return;

  if (!checkIns.length) {
    listEl.innerHTML = `<p class="text-muted">មិនទាន់មានអ្នកកត់ត្រាចូលថ្ងៃនេះទេ / No check-ins recorded today yet.</p>`;
    return;
  }

  listEl.innerHTML = checkIns
    .slice(0, 8)
    .map((r) => {
      const lateBadge =
        Number(r.lateMinutes || 0) > 0
          ? `<span class="badge badge-warning">យឺត / Late ${r.lateMinutes}m</span>`
          : `<span class="badge badge-success">ទាន់ពេល / On Time</span>`;
      return `
        <div class="history-item">
          <div>
            <strong>${r.staffName || r.uid}</strong>
            <div class="text-muted">${formatTime(r.timestamp)} • ${r.distance ?? 0}m</div>
          </div>
          ${lateBadge}
        </div>
      `;
    })
    .join("");
}
