import { db, collection, query, where, limit, getDocs, loadAttendanceSettings } from "./firebase-config.js";
import { getLocalDateString, formatCurrency, formatTime } from "./deduction.js";
import { computeStockStatus } from "./money.js";
import { iconSvg } from "./icons.js";

/**
 * Populate Today's KPI cards, status-aware Check-In hero button,
 * and compact Today's attendance list (max 8 rows).
 */
export async function loadHomeDashboard(currentUid = null) {
  const todayStr = getLocalDateString(new Date());
  const dateEl = document.getElementById("todayDateSub");
  if (dateEl) dateEl.textContent = `Today: ${todayStr}`;

  try {
    const [settings, attSnap, schedSnap, stockSnap, expSnap] = await Promise.all([
      loadAttendanceSettings(),
      getDocs(query(collection(db, "attendance"), where("date", "==", todayStr))),
      getDocs(collection(db, "staffSchedule")),
      getDocs(query(collection(db, "stockItems"), limit(200))),
      getDocs(query(collection(db, "expenses"), where("status", "==", "pending"), limit(100))),
    ]);

    const expBadge = document.getElementById("pendingExpensesHomeBadge");
    if (expBadge) {
      const pendingCount = expSnap.size;
      let largeCount = 0;
      expSnap.docs.forEach((d) => {
        if (d.data().flaggedLarge) largeCount++;
      });
      if (pendingCount > 0) {
        expBadge.textContent = largeCount > 0 ? `${pendingCount} exp · ${largeCount} large` : `${pendingCount} exp`;
        expBadge.classList.remove("hidden");
      } else {
        expBadge.classList.add("hidden");
      }
    }

    const lowBadge = document.getElementById("lowStockHomeBadge");
    if (lowBadge) {
      let lowCount = 0;
      stockSnap.docs.forEach((d) => {
        const s = d.data();
        if (computeStockStatus(s.qty, s.minQty).status !== "ok") lowCount++;
      });
      lowBadge.textContent = `${lowCount} low`;
      lowBadge.classList.toggle("hidden", lowCount === 0);
    }

    const allToday = attSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const checkIns = allToday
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

    // Show 0 when loaded and count is 0 (never "—")
    document.getElementById("kpiPresent").textContent = String(presentCount);
    document.getElementById("kpiLate").textContent = String(lateCount);
    document.getElementById("kpiNotIn").textContent = String(notInYet);
    document.getElementById("kpiDedToday").textContent = formatCurrency(totalDed, currency);

    // Status-aware Check In / Check Out hero button
    const heroBtn = document.getElementById("checkInHeroBtn");
    const heroTitle = document.getElementById("checkInHeroTitle");
    const heroSub = document.getElementById("checkInHeroSub");
    const heroIcon = document.getElementById("checkInHeroIcon");
    const heroStatus = document.getElementById("checkInHeroStatus");

    if (heroBtn && currentUid) {
      const myIn = allToday.find((r) => r.uid === currentUid && r.type === "in");
      const myOut = allToday.find((r) => r.uid === currentUid && r.type === "out");

      if (myIn && myOut) {
        heroBtn.className = "btn btn-secondary checkin-hero-btn";
        heroBtn.setAttribute("aria-disabled", "true");
        heroBtn.addEventListener("click", (e) => e.preventDefault());
        if (heroIcon) heroIcon.innerHTML = iconSvg("checkCircle");
        heroTitle.textContent = "Done / រួចរាល់";
        heroSub.textContent = `Checked in at ${formatTime(myIn.timestamp)}`;
        if (heroStatus) heroStatus.innerHTML = `<span class="badge badge-success">Done</span>`;
      } else if (myIn) {
        heroBtn.className = "btn btn-checkout checkin-hero-btn";
        if (heroIcon) heroIcon.innerHTML = iconSvg("logOut");
        heroTitle.textContent = "Check Out / កត់ត្រាចេញ";
        heroSub.textContent = `Checked in at ${formatTime(myIn.timestamp)}`;
        if (heroStatus) heroStatus.innerHTML = `<span class="badge badge-checkin">Checked In</span>`;
      } else {
        heroBtn.className = "btn btn-checkin checkin-hero-btn";
        if (heroIcon) heroIcon.innerHTML = iconSvg("logIn");
        heroTitle.textContent = "Check In / កត់ត្រាវត្តមាន";
        heroSub.textContent = "Record today's GPS attendance";
        if (heroStatus) heroStatus.innerHTML = "";
      }
    }

    const listEl = document.getElementById("todayAttendanceList");
    if (!listEl) return;

    if (!checkIns.length) {
      listEl.innerHTML = `<p class="text-muted">No check-ins recorded today yet.</p>`;
      return;
    }

    listEl.innerHTML = checkIns
      .slice(0, 8)
      .map((r) => {
        const lateBadge =
          Number(r.lateMinutes || 0) > 0
            ? `<span class="badge badge-warning">Late ${r.lateMinutes}m</span>`
            : `<span class="badge badge-success">On Time</span>`;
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
  } catch (err) {
    console.error("Dashboard load error:", err);
    ["kpiPresent", "kpiLate", "kpiNotIn", "kpiDedToday"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = "—";
    });
  }
}
