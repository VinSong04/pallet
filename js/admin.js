import {
  db,
  loadAttendanceSettings,
  doc,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  getDocs,
  serverTimestamp,
  Timestamp,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { getCurrentPositionHighAccuracy } from "./geo.js";
import { getPhnomPenhDateKey } from "./payroll-calc.js";
import { logAudit } from "./audit.js";
import {
  getLocalDateString,
  getLocalMonthString,
  computeLateMinutes,
  computeDeduction,
  formatCurrency,
  formatTime,
} from "./deduction.js";

const loadingSection = document.getElementById("loadingSection");
const adminSection = document.getElementById("adminSection");
const settingsCard = document.getElementById("settingsCard");
const adminHeaderSub = document.getElementById("adminHeaderSub");

// Settings Elements
const settingsForm = document.getElementById("settingsForm");
const useLocationBtn = document.getElementById("useLocationBtn");
const storeLatInput = document.getElementById("storeLat");
const storeLngInput = document.getElementById("storeLng");
const radiusMetersInput = document.getElementById("radiusMeters");
const maxAccuracyMetersInput = document.getElementById("maxAccuracyMeters");
const graceMinutesInput = document.getElementById("graceMinutes");
const defaultShiftStartInput = document.getElementById("defaultShiftStart");
const currencySelect = document.getElementById("currencySelect");
const deductionModeSelect = document.getElementById("deductionMode");
const fixedAmountGroup = document.getElementById("fixedAmountGroup");
const fixedAmountInput = document.getElementById("fixedAmount");
const perMinuteGroup = document.getElementById("perMinuteGroup");
const perMinuteAmountInput = document.getElementById("perMinuteAmount");
const tiersGroup = document.getElementById("tiersGroup");
const tiersContainer = document.getElementById("tiersContainer");
const addTierBtn = document.getElementById("addTierBtn");
const staffShiftsContainer = document.getElementById("staffShiftsContainer");
const addStaffShiftBtn = document.getElementById("addStaffShiftBtn");
const settingsFeedback = document.getElementById("settingsFeedback");

// Table & Filter Elements
const filterStartDate = document.getElementById("filterStartDate");
const filterEndDate = document.getElementById("filterEndDate");
const filterStaff = document.getElementById("filterStaff");
const attendanceTableBody = document.getElementById("attendanceTableBody");
const attendanceMobileCards = document.getElementById("attendanceMobileCards");
const summaryTableBody = document.getElementById("summaryTableBody");
const exportCsvBtn = document.getElementById("exportCsvBtn");
const kpiTotalCheckIns = document.getElementById("kpiTotalCheckIns");
const kpiOnTime = document.getElementById("kpiOnTime");
const kpiLateCount = document.getElementById("kpiLateCount");
const kpiTotalDed = document.getElementById("kpiTotalDed");

// Edit Modal Elements
const editModal = document.getElementById("editModal");
const editModalInfo = document.getElementById("editModalInfo");
const editDeductionForm = document.getElementById("editDeductionForm");
const editDeductionAmount = document.getElementById("editDeductionAmount");
const editReason = document.getElementById("editReason");
const waiveZeroBtn = document.getElementById("waiveZeroBtn");
const cancelEditBtn = document.getElementById("cancelEditBtn");

// Check-out Modal Elements
const checkoutModal = document.getElementById("checkoutModal");
const checkoutModalInfo = document.getElementById("checkoutModalInfo");
const checkoutForm = document.getElementById("checkoutForm");
const checkoutTimeInput = document.getElementById("checkoutTimeInput");
const checkoutReasonInput = document.getElementById("checkoutReasonInput");
const cancelCheckoutBtn = document.getElementById("cancelCheckoutBtn");

let currentAdmin = null;
let currentSettings = null;
let rawRecords = [];
let pairedRows = [];
let editingRecord = null;
let fixingCheckoutRow = null;

function initDefaultDateFilters() {
  const monthPrefix = getLocalMonthString(new Date());
  filterStartDate.value = `${monthPrefix}-01`;
  filterEndDate.value = getLocalDateString(new Date());
}

function toggleDeductionModeUI() {
  const mode = deductionModeSelect.value;
  fixedAmountGroup.classList.toggle("hidden", mode !== "fixed");
  perMinuteGroup.classList.toggle("hidden", mode !== "perMinute");
  tiersGroup.classList.toggle("hidden", mode !== "tiered");
}

function renderTierRow(tier = { fromMin: 1, toMin: 15, amount: 1 }) {
  const row = document.createElement("div");
  row.className = "form-grid form-grid-3 tier-row";
  row.style.alignItems = "end";
  row.innerHTML = `
    <div class="form-group">
      <label>From Min</label>
      <input class="form-control tier-from" type="number" min="1" value="${tier.fromMin ?? 1}" required />
    </div>
    <div class="form-group">
      <label>To Min (empty = ∞)</label>
      <input class="form-control tier-to" type="number" min="1" value="${tier.toMin ?? ""}" placeholder="∞" />
    </div>
    <div class="form-group">
      <label>Amount</label>
      <div class="row-gap">
        <input class="form-control tier-amount" type="number" min="0" step="any" value="${tier.amount ?? 0}" required />
        <button type="button" class="btn btn-danger btn-sm remove-row-btn">✕</button>
      </div>
    </div>
  `;
  row.querySelector(".remove-row-btn").addEventListener("click", () => row.remove());
  tiersContainer.appendChild(row);
}

function renderStaffShiftRow(uid = "", name = "", shiftStart = "08:00") {
  const row = document.createElement("div");
  row.className = "form-grid form-grid-3 staff-shift-row";
  row.style.alignItems = "end";
  row.innerHTML = `
    <div class="form-group">
      <label>Staff UID</label>
      <input class="form-control shift-uid" type="text" value="${uid}" placeholder="Firebase UID" required />
    </div>
    <div class="form-group">
      <label>Staff Name</label>
      <input class="form-control shift-name" type="text" value="${name}" placeholder="e.g. Sokha" />
    </div>
    <div class="form-group">
      <label>Shift Start</label>
      <div class="row-gap">
        <input class="form-control shift-time" type="time" value="${shiftStart}" required />
        <button type="button" class="btn btn-danger btn-sm remove-row-btn">✕</button>
      </div>
    </div>
  `;
  row.querySelector(".remove-row-btn").addEventListener("click", () => row.remove());
  staffShiftsContainer.appendChild(row);
}

function populateSettingsForm(settings) {
  storeLatInput.value = settings.storeLat;
  storeLngInput.value = settings.storeLng;
  radiusMetersInput.value = settings.radiusMeters;
  maxAccuracyMetersInput.value = settings.maxAccuracyMeters ?? 60;
  graceMinutesInput.value = settings.graceMinutes;
  defaultShiftStartInput.value = settings.defaultShiftStart || "08:00";
  currencySelect.value = settings.currency || "USD";
  deductionModeSelect.value = settings.deductionMode || "fixed";
  fixedAmountInput.value = settings.fixedAmount ?? 2;
  perMinuteAmountInput.value = settings.perMinuteAmount ?? 0.1;

  tiersContainer.innerHTML = "";
  (settings.tiers || []).forEach((t) => renderTierRow(t));

  staffShiftsContainer.innerHTML = "";
  const shifts = settings.staffShifts || {};
  Object.entries(shifts).forEach(([uid, val]) => {
    const name = typeof val === "object" ? val.name || "" : "";
    const shiftStart = typeof val === "object" ? val.shiftStart || "08:00" : val;
    renderStaffShiftRow(uid, name, shiftStart);
  });

  toggleDeductionModeUI();
}

async function loadAttendanceData() {
  const start = filterStartDate.value;
  const end = filterEndDate.value;
  if (!start || !end) return;

  const q = query(
    collection(db, "attendance"),
    where("date", ">=", start),
    where("date", "<=", end)
  );
  const snap = await getDocs(q);
  rawRecords = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  populateStaffFilter(rawRecords);
  renderTables();
}

function populateStaffFilter(records) {
  const prev = filterStaff.value;
  const staffMap = new Map();
  for (const r of records) {
    if (r.uid && !staffMap.has(r.uid)) {
      staffMap.set(r.uid, r.staffName || r.uid);
    }
  }
  filterStaff.innerHTML = `<option value="">All Staff</option>`;
  for (const [uid, name] of staffMap.entries()) {
    const opt = document.createElement("option");
    opt.value = uid;
    opt.textContent = name;
    filterStaff.appendChild(opt);
  }
  filterStaff.value = prev;
}

function pairRecordsByStaffAndDate(records) {
  const map = new Map();
  for (const r of records) {
    const key = `${r.uid}__${r.date}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        uid: r.uid,
        staffName: r.staffName || r.uid,
        date: r.date,
        inRec: null,
        outRec: null,
      });
    }
    const entry = map.get(key);
    if (r.type === "in") entry.inRec = r;
    if (r.type === "out") entry.outRec = r;
  }
  return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
}

function renderTables() {
  const selectedUid = filterStaff.value;
  const filtered = selectedUid
    ? rawRecords.filter((r) => r.uid === selectedUid)
    : rawRecords;

  pairedRows = pairRecordsByStaffAndDate(filtered);

  // Update Admin KPI strip
  if (kpiTotalCheckIns) {
    const checkIns = pairedRows.filter((r) => r.inRec);
    const lateOnes = checkIns.filter((r) => Number(r.inRec.lateMinutes || 0) > 0);
    const totalDed = checkIns.reduce((s, r) => s + Number(r.inRec.deduction || 0), 0);
    const cur = currentSettings?.currency || "USD";
    kpiTotalCheckIns.textContent = String(checkIns.length);
    kpiOnTime.textContent = String(checkIns.length - lateOnes.length);
    kpiLateCount.textContent = String(lateOnes.length);
    kpiTotalDed.textContent = formatCurrency(totalDed, cur);
  }

  if (!pairedRows.length) {
    if (attendanceMobileCards) {
      attendanceMobileCards.innerHTML = `<div class="mobile-item-card"><span class="text-muted">No matching records.</span></div>`;
    }
    attendanceTableBody.innerHTML = `<tr><td colspan="10" class="text-muted">No matching records.</td></tr>`;
    summaryTableBody.innerHTML = `<tr><td colspan="4" class="text-muted">No summary data.</td></tr>`;
    return;
  }

  const todayKey = getPhnomPenhDateKey(new Date());

  // Mobile Stacked Cards for Attendance Records
  if (attendanceMobileCards) {
    attendanceMobileCards.innerHTML = pairedRows
      .map((row) => {
        const inRec = row.inRec;
        const outRec = row.outRec;
        const primary = inRec || outRec;
        const inTime = inRec ? formatTime(inRec.timestamp) : "—";
        const outTime = outRec ? formatTime(outRec.timestamp) : "—";
        const isMissingCheckout = Boolean(inRec && !outRec && row.date < todayKey);
        const lateMin = inRec ? Number(inRec.lateMinutes || 0) : 0;
        const currency = primary?.currency || currentSettings?.currency || "USD";
        const dedAmount = inRec ? Number(inRec.deduction || 0) : 0;
        const dist = primary?.distance !== undefined ? `${primary.distance}m` : "—";
        const acc = primary?.accuracy !== undefined ? `±${primary.accuracy}m` : "—";
        const lateBadge =
          lateMin > 0
            ? `<span class="badge badge-warning">Late ${lateMin}m (-${formatCurrency(dedAmount, currency)})</span>`
            : `<span class="badge badge-success">On Time</span>`;
        const lowAccBadge =
          primary?.accuracy !== undefined && Number(primary.accuracy) > 40
            ? `<span class="badge badge-warning">Low GPS</span>`
            : "";

        return `
          <div class="mobile-item-card">
            <div class="row-between">
              <div>
                <strong>${row.staffName}</strong>
                <div class="text-muted">${row.date}</div>
                <div class="row-gap" style="margin-top:4px; flex-wrap:wrap;">
                  ${inRec ? `<span class="badge badge-checkin">IN ${inTime}</span>` : ""}
                  ${outRec ? `<span class="badge badge-checkout">OUT ${outTime}${outRec.manualAdjustment ? " (Adj)" : ""}</span>` : ""}
                  ${isMissingCheckout ? `<span class="badge badge-danger">Missing check-out</span>` : ""}
                </div>
              </div>
              ${lateBadge}
            </div>
            <div class="row-between" style="margin-top: 8px;">
              <span class="text-muted">Dist: ${dist} (${acc}) ${lowAccBadge}</span>
              <div class="row-gap">
                ${primary?.lat !== undefined ? `<a class="btn btn-ghost btn-sm" href="https://maps.google.com/?q=${primary.lat},${primary.lng}" target="_blank" rel="noopener">Map</a>` : ""}
                ${inRec ? `<button class="btn btn-secondary btn-sm edit-ded-btn" data-id="${inRec.id}" type="button">Edit</button>` : ""}
                ${inRec ? `<button class="btn btn-secondary btn-sm fix-checkout-btn" data-key="${row.key}" type="button">${outRec ? "Fix Out" : "+ Add Out"}</button>` : ""}
              </div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  attendanceTableBody.innerHTML = pairedRows
    .map((row) => {
      const inRec = row.inRec;
      const outRec = row.outRec;
      const primary = inRec || outRec;
      const isMissingCheckout = Boolean(inRec && !outRec && row.date < todayKey);
      const inTime = inRec ? `<span class="badge badge-checkin">${formatTime(inRec.timestamp)}</span>` : "—";
      let outTime = "—";
      if (outRec) {
        outTime = `<span class="badge badge-checkout">${formatTime(outRec.timestamp)}</span>`;
        if (outRec.manualAdjustment) {
          outTime += `<br><span class="badge badge-info" title="Adjusted by ${outRec.editedByName || ""}: ${outRec.editReason || ""}">Adjusted</span>`;
        }
      } else if (isMissingCheckout) {
        outTime = `<span class="badge badge-danger">Missing check-out</span>`;
      }
      const lateMin = inRec ? Number(inRec.lateMinutes || 0) : 0;
      const lateHtml =
        lateMin > 0
          ? `<span class="badge badge-warning">${lateMin}m</span>`
          : `<span class="badge badge-success">0m</span>`;

      const currency = primary?.currency || currentSettings?.currency || "USD";
      const dedAmount = inRec ? Number(inRec.deduction || 0) : 0;
      let dedHtml = formatCurrency(dedAmount, currency);
      if (inRec?.editReason) {
        dedHtml += `<br><span class="badge badge-warning" title="Edited by ${inRec.editedByName || ""}: ${inRec.editReason}">Edited</span>`;
      } else if (inRec && inRec.timestamp && typeof inRec.timestamp.toDate === "function" && currentSettings) {
        // Tamper check: recompute expected lateMinutes & deduction against current settings
        const expectedLate = computeLateMinutes(
          inRec.timestamp.toDate(),
          inRec.shiftStart || currentSettings.defaultShiftStart,
          currentSettings.graceMinutes
        );
        const expectedDed = computeDeduction(expectedLate, currentSettings);
        const lateMismatch = expectedLate !== Number(inRec.lateMinutes || 0);
        const dedMismatch =
          inRec.deductionMode === currentSettings.deductionMode &&
          expectedDed !== dedAmount;
        if (lateMismatch || dedMismatch) {
          dedHtml += `<br><span class="badge badge-danger" title="Expected ${expectedLate}m / ${formatCurrency(expectedDed, currency)}">⚠ Mismatch</span>`;
        }
      }

      const dist = primary?.distance !== undefined ? `${primary.distance}m` : "—";
      const accNum = primary?.accuracy !== undefined ? Number(primary.accuracy) : null;
      let acc = accNum !== null ? `±${accNum}m` : "—";
      if (accNum !== null && accNum > 40) {
        acc += `<br><span class="badge badge-warning">Low GPS accuracy</span>`;
      }
      const mapLink =
        primary?.lat !== undefined && primary?.lng !== undefined
          ? `<a href="https://maps.google.com/?q=${primary.lat},${primary.lng}" target="_blank" rel="noopener">📍 Map</a>`
          : "—";

      const actionHtml = inRec
        ? `<div class="row-gap">
             <button class="btn btn-secondary btn-sm edit-ded-btn" data-id="${inRec.id}" type="button">Edit</button>
             <button class="btn btn-secondary btn-sm fix-checkout-btn" data-key="${row.key}" type="button">${outRec ? "Fix Out" : "+ Add Out"}</button>
           </div>`
        : "—";

      return `
        <tr>
          <td><strong>${row.date}</strong></td>
          <td>${row.staffName}</td>
          <td>${inTime}</td>
          <td>${outTime}</td>
          <td>${lateHtml}</td>
          <td>${dedHtml}</td>
          <td>${dist}</td>
          <td>${acc}</td>
          <td>${mapLink}</td>
          <td>${actionHtml}</td>
        </tr>
      `;
    })
    .join("");

  document.querySelectorAll(".edit-ded-btn").forEach((btn) => {
    btn.addEventListener("click", () => openEditModal(btn.dataset.id));
  });
  document.querySelectorAll(".fix-checkout-btn").forEach((btn) => {
    btn.addEventListener("click", () => openCheckoutModal(btn.dataset.key));
  });

  // Monthly Summary per staff
  const summaryMap = new Map();
  for (const row of pairedRows) {
    if (!summaryMap.has(row.uid)) {
      summaryMap.set(row.uid, {
        staffName: row.staffName,
        daysWorked: 0,
        totalLate: 0,
        totalDeduction: 0,
        currency: row.inRec?.currency || currentSettings?.currency || "USD",
      });
    }
    const s = summaryMap.get(row.uid);
    if (row.inRec) {
      if (row.outRec) s.daysWorked += 1;
      s.totalLate += Number(row.inRec.lateMinutes || 0);
      s.totalDeduction += Number(row.inRec.deduction || 0);
    }
  }

  summaryTableBody.innerHTML = Array.from(summaryMap.values())
    .map(
      (s) => `
      <tr>
        <td><strong>${s.staffName}</strong></td>
        <td>${s.daysWorked}</td>
        <td>${s.totalLate} min</td>
        <td><strong>${formatCurrency(s.totalDeduction, s.currency)}</strong></td>
      </tr>
    `
    )
    .join("");
}

function openEditModal(docId) {
  const rec = rawRecords.find((r) => r.id === docId);
  if (!rec) return;
  editingRecord = rec;
  editModalInfo.textContent = `${rec.staffName} • ${rec.date} • Late: ${rec.lateMinutes || 0}m`;
  editDeductionAmount.value = rec.deduction ?? 0;
  editReason.value = rec.editReason || "";
  editModal.classList.remove("hidden");
}

function closeEditModal() {
  editingRecord = null;
  editModal.classList.add("hidden");
}

function openCheckoutModal(rowKey) {
  const row = pairedRows.find((r) => r.key === rowKey);
  if (!row || !row.inRec) return;
  fixingCheckoutRow = row;
  checkoutModalInfo.textContent = `${row.staffName} • ${row.date} (IN: ${formatTime(row.inRec.timestamp)})`;
  checkoutTimeInput.value = row.outRec ? formatTime(row.outRec.timestamp) : "17:00";
  checkoutReasonInput.value = row.outRec?.editReason || "";
  checkoutModal.classList.remove("hidden");
}

function closeCheckoutModal() {
  fixingCheckoutRow = null;
  checkoutModal.classList.add("hidden");
}

cancelCheckoutBtn?.addEventListener("click", closeCheckoutModal);

checkoutForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!fixingCheckoutRow || !fixingCheckoutRow.inRec || !currentAdmin) return;
  const timeVal = checkoutTimeInput.value;
  const reason = checkoutReasonInput.value.trim();
  if (!timeVal || !reason) return;

  const { uid, staffName, date, inRec, outRec } = fixingCheckoutRow;
  const outDate = new Date(`${date}T${timeVal}:00+07:00`);
  if (Number.isNaN(outDate.getTime())) return;

  const outDocId = `${date}_${uid}_out`;
  const saveBtn = document.getElementById("saveCheckoutBtn");
  if (saveBtn) saveBtn.disabled = true;

  try {
    if (outRec) {
      await updateDoc(doc(db, "attendance", outDocId), {
        timestamp: Timestamp.fromDate(outDate),
        manualAdjustment: true,
        editReason: reason,
        editedByUid: currentAdmin.uid,
        editedByName: currentAdmin.name,
        editedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, "attendance", outDocId), {
        uid,
        staffName,
        date,
        type: "out",
        timestamp: Timestamp.fromDate(outDate),
        lat: Number(inRec.lat ?? 0),
        lng: Number(inRec.lng ?? 0),
        accuracy: 0,
        distance: 0,
        shiftStart: inRec.shiftStart || currentSettings?.defaultShiftStart || "08:00",
        lateMinutes: 0,
        deduction: 0,
        deductionMode: inRec.deductionMode || currentSettings?.deductionMode || "fixed",
        currency: inRec.currency || currentSettings?.currency || "USD",
        manualAdjustment: true,
        editReason: reason,
        editedByUid: currentAdmin.uid,
        editedByName: currentAdmin.name,
        editedAt: serverTimestamp(),
      });
    }

    await logAudit({
      actorUid: currentAdmin.uid,
      actorName: currentAdmin.name,
      action: "FIX_MISSING_CHECKOUT",
      targetCollection: "attendance",
      targetId: outDocId,
      month: date.slice(0, 7),
      reason,
      details: { uid, staffName, date, time: timeVal, hadExistingOut: Boolean(outRec) },
    });

    closeCheckoutModal();
    await loadAttendanceData();
  } catch (err) {
    alert(`Could not save check-out: ${err.message}`);
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
});

function escapeCsv(val) {
  const str = String(val ?? "");
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function exportCsv() {
  if (!pairedRows.length) return;
  const headers = [
    "Date",
    "Staff",
    "Check In",
    "Check Out",
    "Late Minutes",
    "Deduction",
    "Currency",
    "Distance (m)",
    "Accuracy (m)",
    "Edit Reason",
    "Edited By",
  ];
  const lines = [headers.map(escapeCsv).join(",")];

  for (const row of pairedRows) {
    const inRec = row.inRec;
    const outRec = row.outRec;
    const primary = inRec || outRec;
    lines.push(
      [
        row.date,
        row.staffName,
        inRec ? formatTime(inRec.timestamp) : "",
        outRec ? formatTime(outRec.timestamp) : "",
        inRec ? inRec.lateMinutes ?? 0 : 0,
        inRec ? inRec.deduction ?? 0 : 0,
        primary?.currency || currentSettings?.currency || "USD",
        primary?.distance ?? "",
        primary?.accuracy ?? "",
        inRec?.editReason || "",
        inRec?.editedByName || "",
      ]
        .map(escapeCsv)
        .join(",")
    );
  }

  const csvContent = "\uFEFF" + lines.join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `attendance_${filterStartDate.value}_to_${filterEndDate.value}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

// Event Listeners
deductionModeSelect.addEventListener("change", toggleDeductionModeUI);
addTierBtn.addEventListener("click", () => renderTierRow());
addStaffShiftBtn.addEventListener("click", () => renderStaffShiftRow());

useLocationBtn.addEventListener("click", async () => {
  useLocationBtn.disabled = true;
  settingsFeedback.textContent = "Getting location...";
  try {
    const pos = await getCurrentPositionHighAccuracy(15000);
    storeLatInput.value = pos.lat;
    storeLngInput.value = pos.lng;
    settingsFeedback.textContent = `Location captured (±${pos.accuracy}m)`;
  } catch (err) {
    settingsFeedback.textContent = err.message || "Failed to get location";
  } finally {
    useLocationBtn.disabled = false;
  }
});

settingsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  settingsFeedback.textContent = "Saving...";

  const tiers = Array.from(document.querySelectorAll(".tier-row")).map((row) => {
    const toVal = row.querySelector(".tier-to").value;
    return {
      fromMin: Number(row.querySelector(".tier-from").value),
      toMin: toVal === "" ? null : Number(toVal),
      amount: Number(row.querySelector(".tier-amount").value),
    };
  });

  const staffShifts = {};
  document.querySelectorAll(".staff-shift-row").forEach((row) => {
    const uid = row.querySelector(".shift-uid").value.trim();
    const name = row.querySelector(".shift-name").value.trim();
    const shiftStart = row.querySelector(".shift-time").value;
    if (uid) {
      staffShifts[uid] = { name, shiftStart };
    }
  });

  const maxAcc = Number(maxAccuracyMetersInput.value);
  if (Number.isNaN(maxAcc) || maxAcc < 10 || maxAcc > 200) {
    settingsFeedback.textContent = "Max GPS Accuracy must be between 10 and 200 meters.";
    return;
  }

  const payload = {
    storeLat: Number(storeLatInput.value),
    storeLng: Number(storeLngInput.value),
    radiusMeters: Number(radiusMetersInput.value),
    maxAccuracyMeters: maxAcc,
    graceMinutes: Number(graceMinutesInput.value),
    defaultShiftStart: defaultShiftStartInput.value,
    currency: currencySelect.value,
    deductionMode: deductionModeSelect.value,
    fixedAmount: Number(fixedAmountInput.value || 0),
    perMinuteAmount: Number(perMinuteAmountInput.value || 0),
    tiers,
    staffShifts,
    updatedAt: serverTimestamp(),
    updatedBy: currentAdmin.uid,
  };

  try {
    await setDoc(doc(db, "settings", "attendance"), payload, { merge: true });
    currentSettings = payload;
    settingsFeedback.textContent = "Settings saved!";
  } catch (err) {
    settingsFeedback.textContent = `Error: ${err.message}`;
  }
});

filterStartDate.addEventListener("change", loadAttendanceData);
filterEndDate.addEventListener("change", loadAttendanceData);
filterStaff.addEventListener("change", renderTables);
exportCsvBtn.addEventListener("click", exportCsv);

waiveZeroBtn.addEventListener("click", () => {
  editDeductionAmount.value = 0;
});
cancelEditBtn.addEventListener("click", closeEditModal);

editDeductionForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!editingRecord || !currentAdmin) return;
  const reason = editReason.value.trim();
  if (!reason) return;

  const newAmount = Number(editDeductionAmount.value);
  await updateDoc(doc(db, "attendance", editingRecord.id), {
    originalDeduction: editingRecord.originalDeduction ?? editingRecord.deduction ?? 0,
    deduction: newAmount,
    editReason: reason,
    editedByUid: currentAdmin.uid,
    editedByName: currentAdmin.name,
    editedAt: serverTimestamp(),
  });

  closeEditModal();
  await loadAttendanceData();
});

requireRoleGuard("admin.html", async (profile) => {
  currentAdmin = profile;
  loadingSection.classList.add("hidden");
  adminSection.classList.remove("hidden");
  adminHeaderSub.textContent = `${profile.name} (${profile.role})`;

  // Managers can view/export/waive attendance but cannot view/edit settings
  if (profile.role !== "admin" && settingsCard) {
    settingsCard.classList.add("hidden");
  }

  initDefaultDateFilters();
  currentSettings = await loadAttendanceSettings();
  if (profile.role === "admin") {
    populateSettingsForm(currentSettings);
  }
  await loadAttendanceData();
});
