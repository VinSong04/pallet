import {
  doc,
  getDoc,
  setDoc,
  writeBatch,
  collection,
  query,
  where,
  limit,
  startAfter,
  getDocs,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { requireRoleGuard } from "./auth-guard.js";
import { getLocalMonthString, getLocalDateString, formatTime } from "./deduction.js";
import { aggregateStaffMonthAttendance } from "./payroll-calc.js";
import { logAudit } from "./audit.js";
import {
  encryptBackupJson,
  decryptBackupJson,
  serializeFirestoreData,
  deserializeFirestoreData,
} from "./backup-crypto.js";

// Re-use initialized Firestore instance from firebase-config via auth-guard import chain
import { db as appDb } from "./firebase-config.js";

const BACKUP_COLLECTIONS = [
  "users",
  "staff",
  "staffSchedule",
  "settings",
  "attendance",
  "payroll",
  "auditLogs",
  "products",
  "sales",
  "dailySummary",
  "dayClose",
  "stockItems",
  "stockMovements",
  "stockPurchases",
  "expenses",
];

const loadingSection = document.getElementById("loadingSection");
const backupSection = document.getElementById("backupSection");
const offlineBanner = document.getElementById("offlineBanner");
const headerSub = document.getElementById("headerSub");

const lastBackupBadge = document.getElementById("lastBackupBadge");
const lastBackupAtVal = document.getElementById("lastBackupAtVal");
const lastBackupByVal = document.getElementById("lastBackupByVal");
const lastBackupTypeVal = document.getElementById("lastBackupTypeVal");
const backupAgeWarning = document.getElementById("backupAgeWarning");

const encryptBackupChk = document.getElementById("encryptBackupChk");
const encryptPasswordGroup = document.getElementById("encryptPasswordGroup");
const backupPasswordInput = document.getElementById("backupPasswordInput");
const downloadFullBackupBtn = document.getElementById("downloadFullBackupBtn");
const cancelBackupBtn = document.getElementById("cancelBackupBtn");
const backupProgressWrap = document.getElementById("backupProgressWrap");
const backupProgressBar = document.getElementById("backupProgressBar");
const backupProgressText = document.getElementById("backupProgressText");
const backupFeedback = document.getElementById("backupFeedback");

const csvMonthInput = document.getElementById("csvMonthInput");
const csvStartDate = document.getElementById("csvStartDate");
const csvEndDate = document.getElementById("csvEndDate");
const csvStaffSelect = document.getElementById("csvStaffSelect");
const csvDataType = document.getElementById("csvDataType");
const exportSingleCsvBtn = document.getElementById("exportSingleCsvBtn");
const downloadMonthlyZipBtn = document.getElementById("downloadMonthlyZipBtn");
const csvFeedback = document.getElementById("csvFeedback");

const restoreFileInput = document.getElementById("restoreFileInput");
const restorePasswordGroup = document.getElementById("restorePasswordGroup");
const restorePasswordInput = document.getElementById("restorePasswordInput");
const restoreModeSelect = document.getElementById("restoreModeSelect");
const restoreConfirmWordGroup = document.getElementById("restoreConfirmWordGroup");
const restoreConfirmWordInput = document.getElementById("restoreConfirmWordInput");
const previewRestoreBtn = document.getElementById("previewRestoreBtn");
const executeRestoreBtn = document.getElementById("executeRestoreBtn");
const restorePreviewWrap = document.getElementById("restorePreviewWrap");
const restorePreviewBody = document.getElementById("restorePreviewBody");
const restoreFeedback = document.getElementById("restoreFeedback");

let currentAdmin = null;
let cancelBackupRequested = false;
let parsedBackupForRestore = null;
let restorePlan = null;

function yieldUi() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function showElAlert(el, type, msg) {
  el.className = `alert alert-${type}`;
  el.textContent = msg;
  el.classList.remove("hidden");
}

function hideElAlert(el) {
  el.classList.add("hidden");
}

function updateOnlineState() {
  if (offlineBanner) {
    offlineBanner.classList.toggle("hidden", navigator.onLine);
  }
}
window.addEventListener("online", updateOnlineState);
window.addEventListener("offline", updateOnlineState);

function triggerDownload(filename, content, mimeType = "application/octet-stream") {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function formatBackupFilename(ext = "json") {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `cafe-backup-${y}-${m}-${d}-${hh}${mm}.${ext}`;
}

async function loadBackupMeta() {
  try {
    const snap = await getDoc(doc(appDb, "settings", "backupMeta"));
    if (!snap.exists()) {
      lastBackupAtVal.textContent = "Never";
      lastBackupByVal.textContent = "—";
      lastBackupTypeVal.textContent = "—";
      lastBackupBadge.className = "badge badge-warning";
      lastBackupBadge.textContent = "Never Backed Up";
      backupAgeWarning.classList.remove("hidden");
      return;
    }

    const data = snap.data();
    const dt = data.lastBackupAt?.toDate ? data.lastBackupAt.toDate() : null;
    lastBackupAtVal.textContent = dt ? dt.toLocaleString() : "—";
    lastBackupByVal.textContent = data.lastBackupBy || "—";
    lastBackupTypeVal.textContent = data.lastBackupType || "—";

    const daysOld = dt ? (Date.now() - dt.getTime()) / (1000 * 60 * 60 * 24) : 999;
    if (daysOld > 30) {
      lastBackupBadge.className = "badge badge-warning";
      lastBackupBadge.textContent = `${Math.floor(daysOld)}d ago`;
      backupAgeWarning.classList.remove("hidden");
    } else {
      lastBackupBadge.className = "badge badge-success";
      lastBackupBadge.textContent = "Up to date";
      backupAgeWarning.classList.add("hidden");
    }
  } catch (err) {
    lastBackupBadge.className = "badge badge-danger";
    lastBackupBadge.textContent = "Meta Error";
    console.warn("Could not read settings/backupMeta:", err.message);
  }
}

async function loadStaffDropdown() {
  const snap = await getDocs(collection(appDb, "users"));
  const users = snap.docs
    .map((d) => ({ uid: d.id, ...d.data() }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  csvStaffSelect.innerHTML = `<option value="">All Staff / ទាំងអស់</option>`;
  for (const u of users) {
    const opt = document.createElement("option");
    opt.value = u.uid;
    opt.textContent = `${u.name || u.email || u.uid} (${u.role || "staff"})`;
    csvStaffSelect.appendChild(opt);
  }
}

// 1. FULL BACKUP (PAGINATED 500s)
async function readCollectionPaginated(colName, onPage) {
  if (colName === "settings") {
    // Explicit known docs so we never rely on wildcard settings reads
    const out = {};
    for (const id of ["attendance", "backupMeta"]) {
      const s = await getDoc(doc(appDb, "settings", id));
      if (s.exists()) out[id] = serializeFirestoreData(s.data());
    }
    onPage(Object.keys(out).length);
    return out;
  }

  const out = {};
  let lastDoc = null;
  const pageSize = 500;

  while (true) {
    if (cancelBackupRequested) throw new Error("BACKUP_CANCELLED");
    const q = lastDoc
      ? query(collection(appDb, colName), limit(pageSize), startAfter(lastDoc))
      : query(collection(appDb, colName), limit(pageSize));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      out[d.id] = serializeFirestoreData(d.data());
    }
    onPage(Object.keys(out).length);
    if (snap.docs.length < pageSize) break;
    lastDoc = snap.docs[snap.docs.length - 1];
    await yieldUi();
  }
  return out;
}

encryptBackupChk.addEventListener("change", () => {
  encryptPasswordGroup.classList.toggle("hidden", !encryptBackupChk.checked);
});

cancelBackupBtn.addEventListener("click", () => {
  cancelBackupRequested = true;
});

downloadFullBackupBtn.addEventListener("click", async () => {
  hideElAlert(backupFeedback);
  const useEncrypt = encryptBackupChk.checked;
  const password = backupPasswordInput.value;

  if (useEncrypt && (!password || password.length < 6)) {
    showElAlert(backupFeedback, "error", "Encryption password must be at least 6 characters.");
    return;
  }

  cancelBackupRequested = false;
  downloadFullBackupBtn.disabled = true;
  cancelBackupBtn.classList.remove("hidden");
  backupProgressWrap.classList.remove("hidden");
  backupProgressBar.style.width = "0%";

  try {
    const data = {};
    const counts = {};

    for (let i = 0; i < BACKUP_COLLECTIONS.length; i++) {
      const col = BACKUP_COLLECTIONS[i];
      backupProgressText.textContent = `Reading ${col}... (${i + 1}/${BACKUP_COLLECTIONS.length})`;
      data[col] = await readCollectionPaginated(col, (count) => {
        backupProgressText.textContent = `Reading ${col}: ${count} docs (${i + 1}/${BACKUP_COLLECTIONS.length})`;
      });
      counts[col] = Object.keys(data[col]).length;
      const pct = Math.round(((i + 1) / BACKUP_COLLECTIONS.length) * 100);
      backupProgressBar.style.width = `${pct}%`;
      await yieldUi();
    }

    const payload = {
      meta: {
        app: "pallet",
        version: 1,
        createdAt: new Date().toISOString(),
        createdBy: currentAdmin.email || currentAdmin.uid,
        collections: counts,
      },
      data,
    };

    const jsonString = JSON.stringify(payload, null, 2);
    if (useEncrypt) {
      backupProgressText.textContent = "Encrypting with AES-GCM...";
      const encrypted = await encryptBackupJson(jsonString, password);
      triggerDownload(formatBackupFilename("json.enc"), encrypted, "application/json");
    } else {
      triggerDownload(formatBackupFilename("json"), jsonString, "application/json");
    }

    await setDoc(
      doc(appDb, "settings", "backupMeta"),
      {
        lastBackupAt: serverTimestamp(),
        lastBackupBy: currentAdmin.name || currentAdmin.email,
        lastBackupType: useEncrypt ? "encrypted-json" : "json",
      },
      { merge: true }
    );

    await logAudit({
      actorUid: currentAdmin.uid,
      actorName: currentAdmin.name,
      action: "backup_created",
      targetCollection: "settings",
      targetId: "backupMeta",
      details: { encrypted: useEncrypt, collections: counts },
    });

    await loadBackupMeta();
    const totalDocs = Object.values(counts).reduce((a, b) => a + b, 0);
    showElAlert(backupFeedback, "success", `Backup downloaded (${totalDocs} documents across ${BACKUP_COLLECTIONS.length} collections).`);
  } catch (err) {
    if (err.message === "BACKUP_CANCELLED") {
      showElAlert(backupFeedback, "warning", "Backup cancelled.");
    } else {
      showElAlert(backupFeedback, "error", `Backup failed: ${err.message}`);
    }
  } finally {
    downloadFullBackupBtn.disabled = false;
    cancelBackupBtn.classList.add("hidden");
  }
});

// 2. EXPORT CSV / MONTHLY PACK ZIP
function escapeCsv(val) {
  const s = String(val ?? "");
  return s.includes(",") || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildCsv(headers, rows) {
  const lines = [headers.map(escapeCsv).join(",")];
  for (const r of rows) {
    lines.push(r.map(escapeCsv).join(","));
  }
  return "\uFEFF" + lines.join("\n");
}

function getDateFilterRange() {
  if (csvStartDate.value && csvEndDate.value) {
    return { start: csvStartDate.value, end: csvEndDate.value, month: csvStartDate.value.slice(0, 7) };
  }
  const m = csvMonthInput.value || getLocalMonthString(new Date());
  return { start: `${m}-01`, end: `${m}-31`, month: m };
}

async function fetchAttendanceCsv(range, staffUid) {
  const q = query(
    collection(appDb, "attendance"),
    where("date", ">=", range.start),
    where("date", "<=", range.end)
  );
  const snap = await getDocs(q);
  let docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  if (staffUid) docs = docs.filter((r) => r.uid === staffUid);
  docs.sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  const headers = [
    "date", "uid", "staffName", "type", "time", "shiftStart",
    "lateMinutes", "deduction", "currency", "distance", "accuracy", "editReason"
  ];
  const rows = docs.map((r) => [
    r.date || "",
    r.uid || "",
    r.staffName || "",
    r.type || "",
    formatTime(r.timestamp),
    r.shiftStart || "",
    Number(r.lateMinutes || 0),
    Number(r.deduction || 0),
    r.currency || "USD",
    Number(r.distance || 0),
    Number(r.accuracy || 0),
    r.editReason || "",
  ]);
  return { csv: buildCsv(headers, rows), count: rows.length };
}

async function fetchPayrollCsv(month, staffUid) {
  const q = query(collection(appDb, "payroll"), where("month", "==", month));
  const snap = await getDocs(q);
  let docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  if (staffUid) docs = docs.filter((r) => r.uid === staffUid);
  docs.sort((a, b) => (a.staffName || "").localeCompare(b.staffName || ""));

  const headers = [
    "month", "uid", "staffName", "salaryType", "daysWorked", "baseSalary",
    "lateCount", "totalLateMinutes", "totalLateDeduction", "waivedDeduction",
    "bonus", "advance", "otherDeductions", "netPay", "currency", "status"
  ];
  const rows = docs.map((r) => [
    r.month || month,
    r.uid || "",
    r.staffName || "",
    r.salaryType || "monthly",
    Number(r.daysWorked || 0),
    Number(r.baseSalary || 0),
    Number(r.lateCount || 0),
    Number(r.totalLateMinutes || 0),
    Number(r.totalLateDeduction || 0),
    Number(r.waivedDeduction || 0),
    Number(r.bonus || 0),
    Number(r.advance || 0),
    Number(r.otherDeductions || 0),
    Number(r.netPay || 0),
    r.currency || "USD",
    r.status || "draft",
  ]);
  return { csv: buildCsv(headers, rows), count: rows.length };
}

async function fetchSummaryCsv(range, staffUid) {
  const q = query(
    collection(appDb, "attendance"),
    where("date", ">=", range.start),
    where("date", "<=", range.end)
  );
  const snap = await getDocs(q);
  let docs = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => r.type === "in");
  if (staffUid) docs = docs.filter((r) => r.uid === staffUid);

  const byUid = new Map();
  for (const r of docs) {
    if (!byUid.has(r.uid)) byUid.set(r.uid, { name: r.staffName || r.uid, currency: r.currency || "USD", records: [] });
    byUid.get(r.uid).records.push(r);
  }

  const headers = ["uid", "staffName", "daysWorked", "lateCount", "totalLateMinutes", "totalLateDeduction", "waivedDeduction", "currency"];
  const rows = [];
  for (const [uid, info] of byUid.entries()) {
    const agg = aggregateStaffMonthAttendance(info.records, info.currency);
    rows.push([
      uid,
      info.name,
      agg.daysWorked,
      agg.lateCount,
      agg.totalLateMinutes,
      agg.totalLateDeduction,
      agg.waivedDeduction,
      info.currency,
    ]);
  }
  return { csv: buildCsv(headers, rows), count: rows.length };
}

async function fetchSalesCsv(range) {
  const snap = await getDocs(
    query(collection(appDb, "sales"), where("date", ">=", range.start), where("date", "<=", range.end))
  );
  const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const header = [
    "id", "date", "status", "method", "totalUSD", "totalKHR",
    "exchangeRate", "receivedUSD", "receivedKHR", "changeUSD", "changeKHR", "cashierName"
  ];
  const lines = rows.map((s) =>
    [
      s.id,
      s.date || "",
      s.status || "completed",
      s.payment?.method || "",
      (Number(s.totalUSD) || 0).toFixed(2),
      Math.round(Number(s.totalKHR) || 0),
      s.exchangeRate || "",
      (Number(s.payment?.receivedUSD) || 0).toFixed(2),
      Math.round(Number(s.payment?.receivedKHR) || 0),
      (Number(s.payment?.changeUSD) || 0).toFixed(2),
      Math.round(Number(s.payment?.changeKHR) || 0),
      `"${String(s.cashierName || "").replaceAll('"', '""')}"`,
    ].join(",")
  );
  return { csv: [header.join(","), ...lines].join("\n"), count: rows.length };
}

async function fetchDailySummaryCsv(range) {
  const snap = await getDocs(
    query(collection(appDb, "dailySummary"), where("date", ">=", range.start), where("date", "<=", range.end))
  );
  const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const header = [
    "date", "saleCount", "totalUSD", "totalKHR",
    "cashUSD", "cashKHR", "khqrUSD", "khqrKHR", "netCashExpectedUSD", "netCashExpectedKHR"
  ];
  const lines = rows.map((d) =>
    [
      d.date || d.id,
      d.saleCount || 0,
      (Number(d.totalUSD) || 0).toFixed(2),
      Math.round(Number(d.totalKHR) || 0),
      (Number(d.byPayment?.cash?.usd) || 0).toFixed(2),
      Math.round(Number(d.byPayment?.cash?.khr) || 0),
      (Number(d.byPayment?.khqr?.usd) || 0).toFixed(2),
      Math.round(Number(d.byPayment?.khqr?.khr) || 0),
      (Number(d.netCashExpected?.usd) || 0).toFixed(2),
      Math.round(Number(d.netCashExpected?.khr) || 0),
    ].join(",")
  );
  return { csv: [header.join(","), ...lines].join("\n"), count: rows.length };
}

async function fetchExpensesCsv(range) {
  const snap = await getDocs(
    query(collection(appDb, "expenses"), where("date", ">=", range.start), where("date", "<=", range.end))
  );
  const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const header = [
    "date", "category", "note", "paidFrom", "amount", "currency",
    "exchangeRate", "amountUSD", "status", "flaggedLarge", "createdByName", "reviewComment"
  ];
  const esc = (v) => {
    const s = String(v ?? "");
    return s.includes(",") || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = rows.map((e) =>
    [
      e.date || "",
      e.category || "",
      e.note || "",
      e.paidFrom || "drawer",
      e.amount ?? 0,
      e.currency || "USD",
      e.exchangeRate || "",
      (Number(e.amountUSD) || 0).toFixed(2),
      e.status || "pending",
      Boolean(e.flaggedLarge),
      e.createdByName || "",
      e.reviewComment || e.voidReason || "",
    ].map(esc).join(",")
  );
  return { csv: [header.join(","), ...lines].join("\n"), count: rows.length };
}

exportSingleCsvBtn.addEventListener("click", async () => {
  hideElAlert(csvFeedback);
  const range = getDateFilterRange();
  const staffUid = csvStaffSelect.value;
  const type = csvDataType.value;

  exportSingleCsvBtn.disabled = true;
  try {
    let res;
    if (type === "attendance") res = await fetchAttendanceCsv(range, staffUid);
    else if (type === "payroll") res = await fetchPayrollCsv(range.month, staffUid);
    else if (type === "sales") res = await fetchSalesCsv(range);
    else if (type === "dailySummary") res = await fetchDailySummaryCsv(range);
    else if (type === "expenses") res = await fetchExpensesCsv(range);
    else res = await fetchSummaryCsv(range, staffUid);

    triggerDownload(`${type}_${range.start}_to_${range.end}.csv`, res.csv, "text/csv;charset=utf-8;");
    showElAlert(csvFeedback, "success", `Exported ${res.count} rows (${type}.csv).`);
  } catch (err) {
    showElAlert(csvFeedback, "error", `Export failed: ${err.message}`);
  } finally {
    exportSingleCsvBtn.disabled = false;
  }
});

async function loadJsZip() {
  if (window.JSZip) return window.JSZip;
  await new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";
    s.onload = resolve;
    s.onerror = () => reject(new Error("JSZip unavailable"));
    document.head.appendChild(s);
  });
  return window.JSZip;
}

downloadMonthlyZipBtn.addEventListener("click", async () => {
  hideElAlert(csvFeedback);
  const month = csvMonthInput.value || getLocalMonthString(new Date());
  const range = { start: `${month}-01`, end: `${month}-31`, month };
  const staffUid = csvStaffSelect.value;

  downloadMonthlyZipBtn.disabled = true;
  try {
    const [att, pay, sum] = await Promise.all([
      fetchAttendanceCsv(range, staffUid),
      fetchPayrollCsv(month, staffUid),
      fetchSummaryCsv(range, staffUid),
    ]);

    try {
      const JSZip = await loadJsZip();
      const zip = new JSZip();
      zip.file("attendance.csv", att.csv);
      zip.file("payroll.csv", pay.csv);
      zip.file("summary.csv", sum.csv);
      const blob = await zip.generateAsync({ type: "blob" });
      triggerDownload(`cafe-monthly-pack-${month}.zip`, blob, "application/zip");
      showElAlert(csvFeedback, "success", `Downloaded cafe-monthly-pack-${month}.zip`);
    } catch (_) {
      // Fallback: download 3 separate CSV files if JSZip CDN is unavailable
      triggerDownload(`attendance-${month}.csv`, att.csv, "text/csv;charset=utf-8;");
      triggerDownload(`payroll-${month}.csv`, pay.csv, "text/csv;charset=utf-8;");
      triggerDownload(`summary-${month}.csv`, sum.csv, "text/csv;charset=utf-8;");
      showElAlert(csvFeedback, "info", "ZIP library unavailable; downloaded 3 separate CSV files instead.");
    }
  } catch (err) {
    showElAlert(csvFeedback, "error", `Monthly pack failed: ${err.message}`);
  } finally {
    downloadMonthlyZipBtn.disabled = false;
  }
});

// 3. RESTORE (DRY-RUN PREVIEW + BATCHED WRITE)
restoreFileInput.addEventListener("change", () => {
  const f = restoreFileInput.files?.[0];
  const isEnc = f && f.name.endsWith(".enc");
  restorePasswordGroup.classList.toggle("hidden", !isEnc);
  executeRestoreBtn.classList.add("hidden");
  restorePreviewWrap.classList.add("hidden");
  parsedBackupForRestore = null;
  restorePlan = null;
});

restoreModeSelect.addEventListener("change", () => {
  const isOverwrite = restoreModeSelect.value === "overwrite";
  restoreConfirmWordGroup.classList.toggle("hidden", !isOverwrite);
});

async function buildRestorePreview(backupObj, mode) {
  const plan = {
    perCollection: {},
    writes: [], // { col, id, data, isExisting }
  };

  // Load current users to enforce active-admin safety
  const existingUsersSnap = await getDocs(collection(appDb, "users"));
  const existingUsers = new Map(existingUsersSnap.docs.map((d) => [d.id, d.data()]));

  for (const col of BACKUP_COLLECTIONS) {
    const colDocs = backupObj.data[col] || {};
    const entries = Object.entries(colDocs);
    let newCount = 0;
    let existingCount = 0;
    let skippedCount = 0;

    // Fetch existing doc IDs for this collection
    let existingIds = new Set();
    let existingDocsMap = new Map();
    if (col === "settings") {
      for (const id of ["attendance", "backupMeta"]) {
        const s = await getDoc(doc(appDb, "settings", id));
        if (s.exists()) {
          existingIds.add(id);
          existingDocsMap.set(id, s.data());
        }
      }
    } else if (col !== "auditLogs") {
      const snap = await getDocs(collection(appDb, col));
      for (const d of snap.docs) {
        existingIds.add(d.id);
        existingDocsMap.set(d.id, d.data());
      }
    }

    for (const [docId, rawFields] of entries) {
      // auditLogs are immutable append-only in rules
      if (col === "auditLogs") {
        skippedCount++;
        continue;
      }

      const exists = existingIds.has(docId);

      // Safety: never demote or deactivate current admin
      if (col === "users" && docId === currentAdmin.uid) {
        if (rawFields.role !== "admin" || rawFields.active === false) {
          skippedCount++;
          continue;
        }
      }

      // Safety: never touch finalized/paid payroll unless overwrite mode
      if (col === "payroll" && exists) {
        const curDoc = existingDocsMap.get(docId);
        if ((curDoc?.status === "finalized" || curDoc?.status === "paid") && mode !== "overwrite") {
          skippedCount++;
          continue;
        }
      }

      if (exists && mode === "merge") {
        skippedCount++;
        continue;
      }

      if (exists) existingCount++;
      else newCount++;

      plan.writes.push({
        col,
        id: docId,
        data: deserializeFirestoreData(rawFields),
        isExisting: exists,
      });
    }

    plan.perCollection[col] = { newCount, existingCount, skippedCount };
    await yieldUi();
  }

  return plan;
}

previewRestoreBtn.addEventListener("click", async () => {
  hideElAlert(restoreFeedback);
  const file = restoreFileInput.files?.[0];
  if (!file) {
    showElAlert(restoreFeedback, "warning", "Please select a backup file first.");
    return;
  }

  previewRestoreBtn.disabled = true;
  try {
    let text = await file.text();
    if (file.name.endsWith(".enc")) {
      const pwd = restorePasswordInput.value;
      if (!pwd) throw new Error("Please enter the decryption password.");
      text = await decryptBackupJson(text, pwd);
    }

    const obj = JSON.parse(text);
    if (!obj?.meta || obj.meta.app !== "pallet" || !obj.data || typeof obj.data !== "object") {
      throw new Error("Invalid backup file: meta.app must be 'pallet'.");
    }

    parsedBackupForRestore = obj;
    const mode = restoreModeSelect.value;
    restorePlan = await buildRestorePreview(obj, mode);

    restorePreviewBody.innerHTML = BACKUP_COLLECTIONS.map((col) => {
      const c = restorePlan.perCollection[col] || { newCount: 0, existingCount: 0, skippedCount: 0 };
      return `
        <tr>
          <td><strong>${col}</strong></td>
          <td>${c.newCount}</td>
          <td>${c.existingCount}</td>
          <td>${c.skippedCount}</td>
        </tr>
      `;
    }).join("");

    restorePreviewWrap.classList.remove("hidden");
    executeRestoreBtn.classList.toggle("hidden", restorePlan.writes.length === 0);
    showElAlert(
      restoreFeedback,
      "info",
      `Dry-run ready (${mode} mode): ${restorePlan.writes.length} document(s) queued to write.`
    );
  } catch (err) {
    showElAlert(restoreFeedback, "error", `Preview failed: ${err.message}`);
  } finally {
    previewRestoreBtn.disabled = false;
  }
});

executeRestoreBtn.addEventListener("click", async () => {
  if (!restorePlan || !restorePlan.writes.length) return;
  hideElAlert(restoreFeedback);

  const mode = restoreModeSelect.value;
  if (mode === "overwrite") {
    if (restoreConfirmWordInput.value.trim() !== "RESTORE") {
      showElAlert(restoreFeedback, "error", 'Please type "RESTORE" to confirm overwrite mode.');
      return;
    }
    const ok = window.confirm(
      `DANGER: Overwrite mode will replace existing documents (${restorePlan.writes.length} writes). Proceed?`
    );
    if (!ok) return;
  } else {
    const ok = window.confirm(`Restore ${restorePlan.writes.length} missing document(s)?`);
    if (!ok) return;
  }

  executeRestoreBtn.disabled = true;
  let written = 0;

  try {
    const batchSize = 400;
    for (let i = 0; i < restorePlan.writes.length; i += batchSize) {
      const chunk = restorePlan.writes.slice(i, i + batchSize);
      const batch = writeBatch(appDb);
      for (const item of chunk) {
        batch.set(doc(appDb, item.col, item.id), item.data);
      }
      await batch.commit();
      written += chunk.length;
      await yieldUi();
    }

    await logAudit({
      actorUid: currentAdmin.uid,
      actorName: currentAdmin.name,
      action: "restore_performed",
      targetCollection: "backup",
      targetId: parsedBackupForRestore?.meta?.createdAt || "manual",
      details: { mode, written, perCollection: restorePlan.perCollection },
    });

    executeRestoreBtn.classList.add("hidden");
    showElAlert(restoreFeedback, "success", `Restore complete: ${written} document(s) written.`);
  } catch (err) {
    showElAlert(
      restoreFeedback,
      "error",
      `Restore stopped after ${written} of ${restorePlan.writes.length} writes: ${err.message}`
    );
  } finally {
    executeRestoreBtn.disabled = false;
  }
});

requireRoleGuard("backup.html", async (profile) => {
  currentAdmin = profile;
  loadingSection.classList.add("hidden");
  backupSection.classList.remove("hidden");
  headerSub.textContent = `${profile.name} (${profile.role})`;
  csvMonthInput.value = getLocalMonthString(new Date());
  updateOnlineState();
  await Promise.all([loadBackupMeta(), loadStaffDropdown()]);
});
