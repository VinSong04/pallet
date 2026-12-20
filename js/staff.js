import {
  db,
  loadAttendanceSettings,
  doc,
  getDoc,
  setDoc,
  collection,
  query,
  where,
  getDocs,
  serverTimestamp,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { iconSvg } from "./icons.js";
import {
  watchBestPositionHighAccuracy,
  validateStoreProximity,
  detectInAppBrowser,
} from "./geo.js";
import {
  getLocalDateString,
  computeLateMinutes,
  computeDeduction,
  formatCurrency,
  formatTime,
} from "./deduction.js";

const loadingSection = document.getElementById("loadingSection");
const staffSection = document.getElementById("staffSection");
const headerSub = document.getElementById("headerSub");

const staffGreeting = document.getElementById("staffGreeting");
const todayDateLabel = document.getElementById("todayDateLabel");
const shiftBadge = document.getElementById("shiftBadge");
const todayStatusValue = document.getElementById("todayStatusValue");
const todayInValue = document.getElementById("todayInValue");
const todayOutValue = document.getElementById("todayOutValue");
const todayLateValue = document.getElementById("todayLateValue");

const checkInBtn = document.getElementById("checkInBtn");
const checkOutBtn = document.getElementById("checkOutBtn");
const checkInIcon = document.getElementById("checkInIcon");
const checkOutIcon = document.getElementById("checkOutIcon");
if (checkInIcon) checkInIcon.innerHTML = iconSvg("logIn");
if (checkOutIcon) checkOutIcon.innerHTML = iconSvg("logOut");
const gpsChip = document.getElementById("gpsChip");
const geoFeedback = document.getElementById("geoFeedback");
const inAppBanner = document.getElementById("inAppBanner");
const historyList = document.getElementById("historyList");
const refreshHistoryBtn = document.getElementById("refreshHistoryBtn");

let currentProfile = null;
let currentSettings = null;
let currentSchedule = null;
let todayRecords = { in: null, out: null };
let lastAttemptType = null;
let isProcessing = false;

function getStaffShiftStart(uid, settings, schedule) {
  if (schedule?.shiftStart) return schedule.shiftStart;
  const custom = settings?.staffShifts?.[uid];
  if (custom && typeof custom === "object" && custom.shiftStart) return custom.shiftStart;
  if (typeof custom === "string" && custom) return custom;
  return settings?.defaultShiftStart || "08:00";
}

function showFeedback(type, htmlContent, retryType = null) {
  geoFeedback.className = `alert alert-${type}`;
  geoFeedback.innerHTML = "";
  const msgDiv = document.createElement("div");
  msgDiv.innerHTML = htmlContent;
  geoFeedback.appendChild(msgDiv);

  if (retryType) {
    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "btn btn-secondary btn-sm";
    retryBtn.style.marginTop = "10px";
    retryBtn.textContent = "Retry";
    retryBtn.addEventListener("click", () => handleAttendanceAction(retryType));
    geoFeedback.appendChild(retryBtn);
  }

  geoFeedback.classList.remove("hidden");
}

function updateTodayUI() {
  const todayStr = getLocalDateString(new Date());
  todayDateLabel.textContent = `Today: ${todayStr}`;

  const shiftStart = getStaffShiftStart(currentProfile.uid, currentSettings, currentSchedule);
  shiftBadge.textContent = `Shift: ${shiftStart}`;

  const inRec = todayRecords.in;
  const outRec = todayRecords.out;

  todayInValue.textContent = inRec ? formatTime(inRec.timestamp) : "—";
  todayOutValue.textContent = outRec ? formatTime(outRec.timestamp) : "—";

  if (inRec && outRec) {
    todayStatusValue.innerHTML = `<span class="badge badge-checkout">Checked Out</span>`;
  } else if (inRec) {
    todayStatusValue.innerHTML = `<span class="badge badge-checkin">Checked In</span>`;
  } else {
    todayStatusValue.innerHTML = `<span class="badge badge-warning">Not In</span>`;
  }

  if (inRec) {
    if (inRec.lateMinutes > 0) {
      const dedText = formatCurrency(inRec.deduction, inRec.currency);
      todayLateValue.innerHTML = `<span class="badge badge-warning">${inRec.lateMinutes}m (-${dedText})</span>`;
    } else {
      todayLateValue.innerHTML = `<span class="badge badge-success">On Time</span>`;
    }
  } else {
    todayLateValue.textContent = "—";
  }

  checkInBtn.disabled = isProcessing || Boolean(inRec);
  checkOutBtn.disabled = isProcessing || !inRec || Boolean(outRec);
}

async function loadStaffData() {
  const todayStr = getLocalDateString(new Date());
  const [settings, schedSnap] = await Promise.all([
    loadAttendanceSettings(),
    getDoc(doc(db, "staffSchedule", currentProfile.uid)),
  ]);
  currentSettings = settings;
  currentSchedule = schedSnap.exists() ? schedSnap.data() : null;

  const q = query(
    collection(db, "attendance"),
    where("uid", "==", currentProfile.uid)
  );

  const snap = await getDocs(q);
  const records = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => {
      const ta = a.timestamp?.toMillis ? a.timestamp.toMillis() : 0;
      const tb = b.timestamp?.toMillis ? b.timestamp.toMillis() : 0;
      return tb - ta;
    })
    .slice(0, 30);

  todayRecords = { in: null, out: null };
  for (const rec of records) {
    if (rec.date === todayStr) {
      if (rec.type === "in" && !todayRecords.in) todayRecords.in = rec;
      if (rec.type === "out" && !todayRecords.out) todayRecords.out = rec;
    }
  }

  updateTodayUI();
  renderHistory(records);
}

function renderHistory(records) {
  if (!records.length) {
    historyList.innerHTML = `<p class="text-muted">No attendance records yet.</p>`;
    return;
  }

  historyList.innerHTML = records
    .map((rec) => {
      const isIn = rec.type === "in";
      const typeBadge = isIn
        ? `<span class="badge badge-checkin">IN / ចូល</span>`
        : `<span class="badge badge-checkout">OUT / ចេញ</span>`;

      let lateHtml = "";
      if (isIn && rec.lateMinutes > 0) {
        const ded = formatCurrency(rec.deduction, rec.currency);
        lateHtml = `<span class="badge badge-warning">Late ${rec.lateMinutes}m (-${ded})</span>`;
      }

      const distText =
        rec.distance !== undefined ? `${rec.distance}m (±${rec.accuracy}m)` : "";

      return `
        <div class="history-item">
          <div>
            <div class="row-gap">
              <strong>${rec.date}</strong>
              ${typeBadge}
              ${lateHtml}
            </div>
            <div class="text-muted" style="margin-top: 3px;">
              Time: ${formatTime(rec.timestamp)} • Dist: ${distText}
            </div>
          </div>
          <div style="font-weight: 700;">${formatTime(rec.timestamp)}</div>
        </div>
      `;
    })
    .join("");
}

async function handleAttendanceAction(type) {
  if (isProcessing || !currentProfile) return;
  lastAttemptType = type;

  if (type === "in" && todayRecords.in) {
    showFeedback("warning", "You have already checked in today.");
    return;
  }
  if (type === "out" && !todayRecords.in) {
    showFeedback("warning", "Please check in first before checking out.");
    return;
  }
  if (type === "out" && todayRecords.out) {
    showFeedback("warning", "You have already checked out today.");
    return;
  }

  isProcessing = true;
  updateTodayUI();
  if (type === "in" && checkInIcon) checkInIcon.innerHTML = `<span class="btn-spinner"></span>`;
  if (type === "out" && checkOutIcon) checkOutIcon.innerHTML = `<span class="btn-spinner"></span>`;
  showFeedback("info", "Getting GPS... (up to 20s)");

  const gpsTipHtml =
    `<div class="text-muted" style="margin-top:6px;">💡 Open in Chrome/Safari (not Telegram/Facebook browser), turn on Precise Location and Wi-Fi.</div>`;

  try {
    currentSettings = await loadAttendanceSettings();
    const coords = await watchBestPositionHighAccuracy({
      timeoutMs: 20000,
      targetAccuracy: 20,
      onProgress: (best) => {
        if (gpsChip) {
          gpsChip.className = "badge badge-info";
          gpsChip.textContent = `📍 GPS: ±${best.accuracy}m`;
        }
        showFeedback("info", `Getting GPS... ±${best.accuracy}m`);
      },
    });
    const check = validateStoreProximity(coords, currentSettings);
    if (gpsChip) {
      gpsChip.className = check.allowed ? "badge badge-success" : "badge badge-danger";
      gpsChip.textContent = `📍 ${check.distance}m | ±${check.accuracy}m | ${check.allowed ? "In range: Yes" : "In range: No"}`;
    }

    if (!check.allowed) {
      const reasons = [];
      if (!check.withinDistance) {
        reasons.push(
          `Too far from store: <strong>${check.distance}m</strong> (Limit: ≤ ${check.radius}m)`
        );
      }
      if (!check.acceptableAccuracy) {
        reasons.push(
          `GPS accuracy too low: <strong>±${check.accuracy}m</strong> (Limit: ≤ ${check.maxAccuracy}m)`
        );
      }
      showFeedback(
        "error",
        `${reasons.join("<br>")}<br><span class="text-muted">Distance: ${check.distance}m (limit ${check.radius}m) | Accuracy: ±${check.accuracy}m (limit ${check.maxAccuracy}m)</span>${gpsTipHtml}`,
        type
      );
      return;
    }

    const now = new Date();
    const todayStr = getLocalDateString(now);
    const shiftStart = getStaffShiftStart(currentProfile.uid, currentSettings, currentSchedule);

    let lateMinutes = 0;
    let deduction = 0;
    if (type === "in") {
      lateMinutes = computeLateMinutes(now, shiftStart, currentSettings.graceMinutes);
      deduction = computeDeduction(lateMinutes, currentSettings);
    }

    const record = {
      uid: currentProfile.uid,
      staffName: currentProfile.name,
      date: todayStr,
      type,
      timestamp: serverTimestamp(),
      lat: coords.lat,
      lng: coords.lng,
      accuracy: coords.accuracy,
      distance: check.distance,
      maxAccuracyMeters: check.maxAccuracy,
      shiftStart,
      lateMinutes,
      deduction,
      deductionMode: currentSettings.deductionMode,
      currency: currentSettings.currency || "USD",
    };

    const docId = `${todayStr}_${currentProfile.uid}_${type}`;
    await setDoc(doc(db, "attendance", docId), record);
    await loadStaffData();

    const actionLabel = type === "in" ? "Checked In" : "Checked Out";
    showFeedback(
      "success",
      `<strong>${actionLabel}</strong><br>Distance: ${check.distance}m (±${check.accuracy}m)`
    );
  } catch (err) {
    console.error("Attendance error:", err);
    const msg = err?.message || "Failed to record attendance.";
    showFeedback("error", `${msg}${gpsTipHtml}`, lastAttemptType);
  } finally {
    isProcessing = false;
    if (checkInIcon) checkInIcon.innerHTML = iconSvg("logIn");
    if (checkOutIcon) checkOutIcon.innerHTML = iconSvg("logOut");
    updateTodayUI();
  }
}

checkInBtn.addEventListener("click", () => handleAttendanceAction("in"));
checkOutBtn.addEventListener("click", () => handleAttendanceAction("out"));
refreshHistoryBtn.addEventListener("click", () => {
  if (currentProfile) loadStaffData();
});

requireRoleGuard("attendance.html", async (profile) => {
  currentProfile = profile;
  loadingSection.classList.add("hidden");
  staffSection.classList.remove("hidden");
  staffGreeting.textContent = `Hello, ${profile.name}`;
  headerSub.textContent = `${profile.name} (${profile.role})`;

  const inApp = detectInAppBrowser();
  if (inApp && inAppBanner) {
    inAppBanner.innerHTML =
      `⚠️ You are using the <strong>${inApp}</strong> in-app browser, which can reduce GPS accuracy. Please open in <strong>Chrome or Safari</strong>.`;
    inAppBanner.classList.remove("hidden");
  }

  try {
    await loadStaffData();
  } catch (err) {
    console.error("Failed to load staff data:", err);
    showFeedback("error", `Failed to load attendance data: ${err.message}`);
  }
});
