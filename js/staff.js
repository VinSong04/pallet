import {
  auth,
  db,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  getUserProfile,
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
import {
  getCurrentPositionHighAccuracy,
  validateStoreProximity,
} from "./geo.js";
import {
  getLocalDateString,
  computeLateMinutes,
  computeDeduction,
  formatCurrency,
  formatTime,
} from "./deduction.js";

const loadingSection = document.getElementById("loadingSection");
const loginSection = document.getElementById("loginSection");
const staffSection = document.getElementById("staffSection");
const loginForm = document.getElementById("loginForm");
const loginError = document.getElementById("loginError");
const loginSubmitBtn = document.getElementById("loginSubmitBtn");
const logoutBtn = document.getElementById("logoutBtn");
const adminLink = document.getElementById("adminLink");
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
const geoFeedback = document.getElementById("geoFeedback");
const historyList = document.getElementById("historyList");
const refreshHistoryBtn = document.getElementById("refreshHistoryBtn");

let currentProfile = null;
let currentSettings = null;
let currentSchedule = null;
let todayRecords = { in: null, out: null };
let lastAttemptType = null;
let isProcessing = false;

function getStaffShiftStart(uid, settings, schedule) {
  if (schedule?.shiftStart) {
    return schedule.shiftStart;
  }
  const custom = settings?.staffShifts?.[uid];
  if (custom && typeof custom === "object" && custom.shiftStart) {
    return custom.shiftStart;
  }
  if (typeof custom === "string" && custom) {
    return custom;
  }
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
    retryBtn.textContent = "ព្យាយាមម្តងទៀត / Retry";
    retryBtn.addEventListener("click", () => handleAttendanceAction(retryType));
    geoFeedback.appendChild(retryBtn);
  }

  geoFeedback.classList.remove("hidden");
}

function hideFeedback() {
  geoFeedback.classList.add("hidden");
  geoFeedback.innerHTML = "";
}

function updateTodayUI() {
  const todayStr = getLocalDateString(new Date());
  todayDateLabel.textContent = `ថ្ងៃនេះ / Today: ${todayStr}`;

  const shiftStart = getStaffShiftStart(currentProfile.uid, currentSettings, currentSchedule);
  shiftBadge.textContent = `ម៉ោងចូល / Shift: ${shiftStart}`;

  const inRec = todayRecords.in;
  const outRec = todayRecords.out;

  todayInValue.textContent = inRec ? formatTime(inRec.timestamp) : "—";
  todayOutValue.textContent = outRec ? formatTime(outRec.timestamp) : "—";

  if (inRec && outRec) {
    todayStatusValue.innerHTML = `<span class="badge badge-muted">ចេញរួច / Checked Out</span>`;
  } else if (inRec) {
    todayStatusValue.innerHTML = `<span class="badge badge-success">កំពុងធ្វើការ / Working</span>`;
  } else {
    todayStatusValue.innerHTML = `<span class="badge badge-warning">មិនទាន់ចូល / Not In</span>`;
  }

  if (inRec) {
    if (inRec.lateMinutes > 0) {
      const dedText = formatCurrency(inRec.deduction, inRec.currency);
      todayLateValue.innerHTML = `<span class="badge badge-danger">${inRec.lateMinutes}m (-${dedText})</span>`;
    } else {
      todayLateValue.innerHTML = `<span class="badge badge-success">ទាន់ពេល / On Time</span>`;
    }
  } else {
    todayLateValue.textContent = "—";
  }

  // Button states: prevent duplicate check-in; check-out requires existing check-in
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
    historyList.innerHTML = `<p class="text-muted">មិនទាន់មានទិន្នន័យ / No attendance records yet.</p>`;
    return;
  }

  historyList.innerHTML = records
    .map((rec) => {
      const isIn = rec.type === "in";
      const typeBadge = isIn
        ? `<span class="badge badge-success">ចូល / IN</span>`
        : `<span class="badge badge-info">ចេញ / OUT</span>`;

      let lateHtml = "";
      if (isIn && rec.lateMinutes > 0) {
        const ded = formatCurrency(rec.deduction, rec.currency);
        lateHtml = `<span class="badge badge-danger">យឺត / Late ${rec.lateMinutes}m (-${ded})</span>`;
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
              ម៉ោង / Time: ${formatTime(rec.timestamp)} • ចម្ងាយ / Dist: ${distText}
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

  // Double-check state before GPS request
  if (type === "in" && todayRecords.in) {
    showFeedback("warning", "អ្នកបានកត់ត្រាចូលរួចហើយថ្ងៃនេះ / You have already checked in today.");
    return;
  }
  if (type === "out" && !todayRecords.in) {
    showFeedback("warning", "សូមកត់ត្រាចូលជាមុនសិន / Please check in first before checking out.");
    return;
  }
  if (type === "out" && todayRecords.out) {
    showFeedback("warning", "អ្នកបានកត់ត្រាចេញរួចហើយថ្ងៃនេះ / You have already checked out today.");
    return;
  }

  isProcessing = true;
  updateTodayUI();
  showFeedback("info", "កំពុងស្វែងរកទីតាំង GPS... / Getting high-accuracy GPS location (up to 15s)...");

  try {
    currentSettings = await loadAttendanceSettings();
    const coords = await getCurrentPositionHighAccuracy(15000);
    const check = validateStoreProximity(coords, currentSettings);

    if (!check.allowed) {
      const reasons = [];
      if (!check.withinDistance) {
        reasons.push(
          `ចម្ងាយឆ្ងាយពេក / Too far from store: <strong>${check.distance}m</strong> (អនុញ្ញាត / Max: ${check.radius}m)`
        );
      }
      if (!check.acceptableAccuracy) {
        reasons.push(
          `ភាពជាក់លាក់ GPS ទាប / GPS accuracy too low: <strong>±${check.accuracy}m</strong> (តម្រូវ / Required: ≤ ${check.radius}m)`
        );
      }
      showFeedback(
        "error",
        `${reasons.join("<br>")}<br><span class="text-muted">Distance: ${check.distance}m | Accuracy: ±${check.accuracy}m</span>`,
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
      shiftStart,
      lateMinutes,
      deduction,
      deductionMode: currentSettings.deductionMode,
      currency: currentSettings.currency || "USD",
    };

    const docId = `${todayStr}_${currentProfile.uid}_${type}`;
    await setDoc(doc(db, "attendance", docId), record);
    await loadStaffData();

    const actionLabel = type === "in" ? "កត់ត្រាចូលជោគជ័យ / Checked In" : "កត់ត្រាចេញជោគជ័យ / Checked Out";
    showFeedback(
      "success",
      `<strong>${actionLabel}</strong><br>ចម្ងាយ / Distance: ${check.distance}m (±${check.accuracy}m)`
    );
  } catch (err) {
    console.error("Attendance error:", err);
    const msg = err?.message || "Failed to record attendance. / មិនអាចកត់ត្រាបានទេ។";
    showFeedback("error", msg, lastAttemptType);
  } finally {
    isProcessing = false;
    updateTodayUI();
  }
}

// Event Listeners
loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.classList.add("hidden");
  loginSubmitBtn.disabled = true;

  const email = document.getElementById("emailInput").value.trim();
  const password = document.getElementById("passwordInput").value;

  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    loginError.textContent = `ការចូលបរាជ័យ / Login failed: ${err.message}`;
    loginError.classList.remove("hidden");
  } finally {
    loginSubmitBtn.disabled = false;
  }
});

logoutBtn.addEventListener("click", async () => {
  await signOut(auth);
});

checkInBtn.addEventListener("click", () => handleAttendanceAction("in"));
checkOutBtn.addEventListener("click", () => handleAttendanceAction("out"));
refreshHistoryBtn.addEventListener("click", () => {
  if (currentProfile) loadStaffData();
});

onAuthStateChanged(auth, async (user) => {
  loadingSection.classList.add("hidden");
  hideFeedback();

  if (!user) {
    currentProfile = null;
    loginSection.classList.remove("hidden");
    staffSection.classList.add("hidden");
    logoutBtn.classList.add("hidden");
    adminLink.classList.add("hidden");
    headerSub.textContent = "Cafe Management System";
    return;
  }

  currentProfile = await getUserProfile(user);
  loginSection.classList.add("hidden");
  staffSection.classList.remove("hidden");
  logoutBtn.classList.remove("hidden");

  if (currentProfile.role === "admin") {
    adminLink.classList.remove("hidden");
  } else {
    adminLink.classList.add("hidden");
  }

  staffGreeting.textContent = `សួស្តី / Hello, ${currentProfile.name}`;
  headerSub.textContent = `${currentProfile.name} (${currentProfile.role})`;

  try {
    await loadStaffData();
  } catch (err) {
    console.error("Failed to load staff data:", err);
    showFeedback("error", `Failed to load attendance data: ${err.message}`);
  }
});
