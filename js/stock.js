import {
  db,
  doc,
  updateDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  writeBatch,
  addDoc,
  serverTimestamp,
  loadShopSettings,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { formatTime } from "./deduction.js";
import { getPhnomPenhDateKey } from "./payroll-calc.js";
import { logAudit } from "./audit.js";
import {
  DEFAULT_SHOP_SETTINGS,
  DEFAULT_EXPENSE_CATEGORIES,
  roundUSD,
  khrToUsd,
  computeStockStatus,
  formatUSD,
  formatKHR,
} from "./money.js";

const loadingSection = document.getElementById("loadingSection");
const mainSection = document.getElementById("mainSection");
const headerSub = document.getElementById("headerSub");

const kpiTotalItems = document.getElementById("kpiTotalItems");
const kpiLowOutCount = document.getElementById("kpiLowOutCount");
const kpiStockValueUsd = document.getElementById("kpiStockValueUsd");

const toggleNewItemBtn = document.getElementById("toggleNewItemBtn");
const newStockItemForm = document.getElementById("newStockItemForm");
const siNameInput = document.getElementById("siNameInput");
const siUnitInput = document.getElementById("siUnitInput");
const siMinQtyInput = document.getElementById("siMinQtyInput");
const siQtyInput = document.getElementById("siQtyInput");
const siCostInput = document.getElementById("siCostInput");
const siCostCurrSelect = document.getElementById("siCostCurrSelect");
const siFeedback = document.getElementById("siFeedback");

const stockItemsBody = document.getElementById("stockItemsBody");
const reorderListContainer = document.getElementById("reorderListContainer");

const stockMovementForm = document.getElementById("stockMovementForm");
const smItemSelect = document.getElementById("smItemSelect");
const smTypeSelect = document.getElementById("smTypeSelect");
const smQtyLabel = document.getElementById("smQtyLabel");
const smQtyInput = document.getElementById("smQtyInput");
const smCostGroup = document.getElementById("smCostGroup");
const smAmountInput = document.getElementById("smAmountInput");
const smCurrencySelect = document.getElementById("smCurrencySelect");
const smPaidFromSelect = document.getElementById("smPaidFromSelect");
const smUsdPreview = document.getElementById("smUsdPreview");
const smReasonGroup = document.getElementById("smReasonGroup");
const smReasonInput = document.getElementById("smReasonInput");
const smFeedback = document.getElementById("smFeedback");

const historyItemFilter = document.getElementById("historyItemFilter");
const movementsBody = document.getElementById("movementsBody");
const staffAdjustmentsBody = document.getElementById("staffAdjustmentsBody");

const expenseForm = document.getElementById("expenseForm");
const expAmountInput = document.getElementById("expAmountInput");
const expCurrencySelect = document.getElementById("expCurrencySelect");
const expCategorySelect = document.getElementById("expCategorySelect");
const expPaidFromSelect = document.getElementById("expPaidFromSelect");
const expDateInput = document.getElementById("expDateInput");
const expNoteInput = document.getElementById("expNoteInput");
const expNoteReqBadge = document.getElementById("expNoteReqBadge");
const expUsdPreview = document.getElementById("expUsdPreview");
const expFeedback = document.getElementById("expFeedback");
const expListTitle = document.getElementById("expListTitle");
const expFilterStart = document.getElementById("expFilterStart");
const expFilterEnd = document.getElementById("expFilterEnd");
const expFilterCat = document.getElementById("expFilterCat");
const expFilterStatus = document.getElementById("expFilterStatus");
const expensesBody = document.getElementById("expensesBody");

const expActionModal = document.getElementById("expActionModal");
const expModalTitle = document.getElementById("expModalTitle");
const expModalInfo = document.getElementById("expModalInfo");
const expActionForm = document.getElementById("expActionForm");
const expEditFields = document.getElementById("expEditFields");
const expEditAmount = document.getElementById("expEditAmount");
const expEditCategory = document.getElementById("expEditCategory");
const expEditPaidFrom = document.getElementById("expEditPaidFrom");
const expEditNote = document.getElementById("expEditNote");
const expActionReasonLabel = document.getElementById("expActionReasonLabel");
const expActionReason = document.getElementById("expActionReason");
const cancelExpModalBtn = document.getElementById("cancelExpModalBtn");

let currentUser = null;
let shopSettings = { ...DEFAULT_SHOP_SETTINGS };
let stockItems = [];
let loadedExpenses = [];
let activeExpAction = null; // { mode: "reject" | "edit" | "void", exp }

function getYesterdayKey() {
  return getPhnomPenhDateKey(new Date(Date.now() - 24 * 60 * 60 * 1000));
}

function computeAmountUSD(amount, currency) {
  const n = Number(amount) || 0;
  return currency === "KHR"
    ? khrToUsd(n, shopSettings.exchangeRateKHR)
    : roundUSD(n);
}

function updatePreviews() {
  const smAmt = Number(smAmountInput.value) || 0;
  smUsdPreview.textContent = smCurrencySelect.value === "KHR" && smAmt > 0
    ? `= ${formatUSD(computeAmountUSD(smAmt, "KHR"))} at ${shopSettings.exchangeRateKHR}៛/$`
    : "";

  const expAmt = Number(expAmountInput.value) || 0;
  const expUSD = computeAmountUSD(expAmt, expCurrencySelect.value);
  expUsdPreview.textContent = expCurrencySelect.value === "KHR" && expAmt > 0
    ? `= ${formatUSD(expUSD)} at ${shopSettings.exchangeRateKHR}៛/$`
    : "";

  const threshold = Number(shopSettings.expenseReviewThresholdUSD ?? 20);
  const needsNote = expUSD > threshold;
  expNoteInput.required = needsNote;
  if (expNoteReqBadge) {
    expNoteReqBadge.textContent = needsNote
      ? `(Required over ${formatUSD(threshold)})`
      : `(Optional under ${formatUSD(threshold)})`;
    expNoteReqBadge.style.color = needsNote ? "var(--warning)" : "";
  }
}

function updateMovementTypeUI() {
  const t = smTypeSelect.value;
  const isPurchase = t === "in_purchase";
  smCostGroup.classList.toggle("hidden", !isPurchase);
  smReasonGroup.classList.toggle("hidden", isPurchase);
  smAmountInput.required = isPurchase;
  smReasonInput.required = !isPurchase;
  smQtyLabel.textContent = t === "adjust" ? "Counted Physical Qty (New Total)" : "Quantity";
}

smTypeSelect.addEventListener("change", updateMovementTypeUI);
[smAmountInput, smCurrencySelect, expAmountInput, expCurrencySelect].forEach((el) => {
  el.addEventListener("input", updatePreviews);
  el.addEventListener("change", updatePreviews);
});

toggleNewItemBtn.addEventListener("click", () => {
  newStockItemForm.classList.toggle("hidden");
});

async function loadStockItems() {
  const snap = await getDocs(query(collection(db, "stockItems"), limit(200)));
  stockItems = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

  let lowOrOut = 0;
  let totalValueUSD = 0;
  const reorderItems = [];

  for (const item of stockItems) {
    const qty = Number(item.qty) || 0;
    const minQty = Number(item.minQty) || 0;
    const costUSD = Number(item.costUSD) || 0;
    if (qty > 0) totalValueUSD += qty * costUSD;
    const st = computeStockStatus(qty, minQty);
    if (st.status !== "ok") {
      lowOrOut++;
      reorderItems.push({ ...item, st });
    }
  }

  kpiTotalItems.textContent = String(stockItems.length);
  kpiLowOutCount.textContent = String(lowOrOut);
  kpiLowOutCount.style.color = lowOrOut > 0 ? "var(--danger)" : "var(--success)";
  kpiStockValueUsd.textContent = formatUSD(totalValueUSD);

  const opts = stockItems.map((i) => `<option value="${i.id}">${i.name} (${i.qty ?? 0} ${i.unit || ""})</option>`).join("");
  smItemSelect.innerHTML = opts || `<option value="">No stock items</option>`;
  const prevHist = historyItemFilter.value;
  historyItemFilter.innerHTML = `<option value="">Select item to view...</option>` + opts;
  if (prevHist) historyItemFilter.value = prevHist;

  stockItemsBody.innerHTML = stockItems.length
    ? stockItems
        .map((i) => {
          const qty = Number(i.qty) || 0;
          const minQty = Number(i.minQty) || 0;
          const cost = Number(i.costUSD) || 0;
          const st = computeStockStatus(qty, minQty);
          const badgeClass = st.status === "out" ? "badge-danger" : st.status === "low" ? "badge-warning" : "badge-success";
          const val = qty > 0 ? roundUSD(qty * cost) : 0;
          return `
            <tr>
              <td><strong>${i.name}</strong> <span class="text-muted">(${i.unit || ""})</span></td>
              <td>${qty}</td>
              <td>${minQty}</td>
              <td><span class="badge ${badgeClass}">${st.label}</span></td>
              <td>${formatUSD(cost)}</td>
              <td>${formatUSD(val)}</td>
              <td><button type="button" class="btn btn-secondary btn-sm view-hist-btn" data-id="${i.id}">History</button></td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="7" class="text-muted">No stock items yet.</td></tr>`;

  stockItemsBody.querySelectorAll(".view-hist-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      historyItemFilter.value = btn.dataset.id;
      loadMovementsForItem(btn.dataset.id);
    });
  });

  reorderListContainer.innerHTML = reorderItems.length
    ? reorderItems
        .map(
          (r) =>
            `<div class="row-between" style="padding: 6px 0; border-bottom: 1px solid var(--border);">
              <span><strong>${r.name}</strong> (${r.qty} / min ${r.minQty} ${r.unit || ""})</span>
              <span class="badge ${r.st.status === "out" ? "badge-danger" : "badge-warning"}">${r.st.label}</span>
            </div>`
        )
        .join("")
    : `<span class="text-muted">All stock levels OK.</span>`;
}

async function loadMovementsForItem(stockItemId) {
  if (!stockItemId) {
    movementsBody.innerHTML = `<tr><td colspan="5" class="text-muted">Select an item above.</td></tr>`;
    return;
  }
  const snap = await getDocs(
    query(
      collection(db, "stockMovements"),
      where("stockItemId", "==", stockItemId),
      orderBy("createdAt", "desc"),
      limit(50)
    )
  );
  const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  movementsBody.innerHTML = rows.length
    ? rows
        .map((m) => {
          const deltaText = m.delta >= 0 ? `+${m.delta}` : String(m.delta);
          return `
            <tr>
              <td>${formatTime(m.createdAt)}</td>
              <td><span class="badge badge-info">${m.type}</span></td>
              <td>${deltaText}</td>
              <td>${m.newQty ?? "—"}</td>
              <td>${m.reason || m.refId || "—"}</td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="5" class="text-muted">No movements recorded for this item.</td></tr>`;
}

async function loadStaffAdjustments() {
  if (!staffAdjustmentsBody || !["admin", "manager"].includes(currentUser.role)) return;
  const [wasteSnap, adjSnap] = await Promise.all([
    getDocs(query(collection(db, "stockMovements"), where("type", "==", "out_waste"), orderBy("createdAt", "desc"), limit(25))),
    getDocs(query(collection(db, "stockMovements"), where("type", "==", "adjust"), orderBy("createdAt", "desc"), limit(25))),
  ]);
  const rows = [...wasteSnap.docs, ...adjSnap.docs]
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
    .slice(0, 30);

  staffAdjustmentsBody.innerHTML = rows.length
    ? rows
        .map((m) => {
          const deltaText = m.delta >= 0 ? `+${m.delta}` : String(m.delta);
          return `
            <tr>
              <td>${formatTime(m.createdAt)}</td>
              <td>${m.createdByName || m.createdByUid || "—"}</td>
              <td><strong>${m.itemName || "—"}</strong></td>
              <td><span class="badge ${m.type === "out_waste" ? "badge-danger" : "badge-warning"}">${m.type}</span></td>
              <td>${deltaText}</td>
              <td>${m.newQty ?? "—"}</td>
              <td>${m.reason || "—"}</td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="7" class="text-muted">No waste or count adjustments recorded.</td></tr>`;
}

function populateExpenseCategories() {
  const cats =
    Array.isArray(shopSettings.expenseCategories) && shopSettings.expenseCategories.length
      ? shopSettings.expenseCategories
      : DEFAULT_EXPENSE_CATEGORIES;
  const opts = cats.map((c) => `<option value="${c}">${c}</option>`).join("");
  expCategorySelect.innerHTML = opts;
  if (expEditCategory) expEditCategory.innerHTML = opts;
  if (expFilterCat) {
    expFilterCat.innerHTML = `<option value="">All Categories</option>` + opts;
  }
}

function expStatusBadge(exp) {
  const s = exp.status || "pending";
  let badge = `<span class="badge badge-warning">Pending</span>`;
  if (s === "approved") badge = `<span class="badge badge-success">Approved</span>`;
  else if (s === "rejected") badge = `<span class="badge badge-danger">Rejected</span>`;
  else if (s === "voided") badge = `<span class="badge badge-muted">Voided</span>`;
  if (exp.flaggedLarge) badge += ` <span class="badge badge-warning">Large</span>`;
  return badge;
}

function renderExpensesTable() {
  const isMgr = ["admin", "manager"].includes(currentUser.role);
  let rows = [...loadedExpenses];

  if (isMgr) {
    const start = expFilterStart?.value || "";
    const end = expFilterEnd?.value || "";
    const cat = expFilterCat?.value || "";
    const st = expFilterStatus?.value || "";
    rows = rows.filter((r) => {
      if (start && (r.date || "") < start) return false;
      if (end && (r.date || "") > end) return false;
      if (cat && r.category !== cat) return false;
      if (st && (r.status || "pending") !== st) return false;
      return true;
    });
  }

  const colSpan = isMgr ? 6 : 5;
  if (!rows.length) {
    expensesBody.innerHTML = `<tr><td colspan="${colSpan}" class="text-muted">No expenses recorded.</td></tr>`;
    return;
  }

  expensesBody.innerHTML = rows
    .map((r) => {
      const origAmt = r.currency === "KHR" ? formatKHR(r.amount) : formatUSD(r.amount);
      const paidBadge =
        r.paidFrom === "other"
          ? `<span class="badge badge-info">Other (Owner)</span>`
          : `<span class="badge badge-secondary">Drawer</span>`;
      const commentHtml = r.reviewComment
        ? `<div class="text-muted" style="font-size:11px;">Review: ${r.reviewComment}</div>`
        : r.voidReason
        ? `<div class="text-muted" style="font-size:11px;">Void: ${r.voidReason}</div>`
        : r.editReason
        ? `<div class="text-muted" style="font-size:11px;">Edit: ${r.editReason}</div>`
        : "";
      const rowStyle = r.flaggedLarge ? ` style="background: rgba(245, 158, 11, 0.08);"` : "";
      const actionCell = isMgr
        ? `<td>
             <div class="row-gap" style="flex-wrap:wrap;">
               ${r.status !== "approved" && r.status !== "voided" ? `<button class="btn btn-secondary btn-sm exp-approve-btn" data-id="${r.id}" type="button">Approve</button>` : ""}
               ${r.status !== "rejected" && r.status !== "voided" ? `<button class="btn btn-secondary btn-sm exp-reject-btn" data-id="${r.id}" type="button">Reject</button>` : ""}
               ${r.status !== "voided" ? `<button class="btn btn-secondary btn-sm exp-edit-btn" data-id="${r.id}" type="button">Edit</button>` : ""}
               ${r.status !== "voided" ? `<button class="btn btn-danger btn-sm exp-void-btn" data-id="${r.id}" type="button">Void</button>` : ""}
             </div>
           </td>`
        : "";

      return `
        <tr${rowStyle}>
          <td>${r.date || "—"}</td>
          <td>
            <strong>${r.category || "Other"}</strong>
            ${r.note ? `<div class="text-muted" style="font-size:12px;">${r.note}</div>` : ""}
            ${r.createdByName ? `<div class="text-muted" style="font-size:11px;">By: ${r.createdByName}</div>` : ""}
            ${commentHtml}
          </td>
          <td>${paidBadge}</td>
          <td>
            <strong>${origAmt}</strong>
            ${r.currency === "KHR" ? `<div class="text-muted" style="font-size:11px;">${formatUSD(r.amountUSD)}</div>` : ""}
          </td>
          <td>${expStatusBadge(r)}</td>
          ${actionCell}
        </tr>
      `;
    })
    .join("");

  if (isMgr) {
    expensesBody.querySelectorAll(".exp-approve-btn").forEach((btn) => {
      btn.addEventListener("click", () => approveExpense(btn.dataset.id));
    });
    expensesBody.querySelectorAll(".exp-reject-btn").forEach((btn) => {
      btn.addEventListener("click", () => openExpModal("reject", btn.dataset.id));
    });
    expensesBody.querySelectorAll(".exp-edit-btn").forEach((btn) => {
      btn.addEventListener("click", () => openExpModal("edit", btn.dataset.id));
    });
    expensesBody.querySelectorAll(".exp-void-btn").forEach((btn) => {
      btn.addEventListener("click", () => openExpModal("void", btn.dataset.id));
    });
  }
}

async function loadExpenses() {
  const isMgr = ["admin", "manager"].includes(currentUser.role);
  const q = isMgr
    ? query(collection(db, "expenses"), orderBy("date", "desc"), limit(200))
    : query(
        collection(db, "expenses"),
        where("date", ">=", getYesterdayKey()),
        where("date", "<=", getPhnomPenhDateKey()),
        limit(100)
      );
  const expSnap = await getDocs(q);
  loadedExpenses = expSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  renderExpensesTable();
}

async function approveExpense(id) {
  const exp = loadedExpenses.find((e) => e.id === id);
  if (!exp) return;
  await updateDoc(doc(db, "expenses", id), {
    status: "approved",
    reviewedByUid: currentUser.uid,
    reviewedByName: currentUser.name,
    reviewedAt: serverTimestamp(),
  });
  await logAudit({
    actorUid: currentUser.uid,
    actorName: currentUser.name,
    action: "EXPENSE_REVIEW",
    targetCollection: "expenses",
    targetId: id,
    month: (exp.date || "").slice(0, 7),
    reason: "Approved expense",
    details: { status: "approved", amountUSD: exp.amountUSD },
  });
  await loadExpenses();
}

function openExpModal(mode, id) {
  const exp = loadedExpenses.find((e) => e.id === id);
  if (!exp) return;
  activeExpAction = { mode, exp };
  expModalInfo.textContent = `${exp.date} • ${exp.category} • ${exp.currency === "KHR" ? formatKHR(exp.amount) : formatUSD(exp.amount)}`;
  expActionReason.value = "";

  if (mode === "edit") {
    expModalTitle.textContent = "Edit Expense";
    expEditFields.classList.remove("hidden");
    expEditAmount.value = exp.amount;
    expEditCategory.value = exp.category || "Other";
    expEditPaidFrom.value = exp.paidFrom || "drawer";
    expEditNote.value = exp.note || "";
    expActionReasonLabel.textContent = "Edit Reason (Required)";
  } else if (mode === "reject") {
    expModalTitle.textContent = "Reject Expense";
    expEditFields.classList.add("hidden");
    expActionReasonLabel.textContent = "Rejection Comment (Required)";
  } else {
    expModalTitle.textContent = "Void Expense";
    expEditFields.classList.add("hidden");
    expActionReasonLabel.textContent = "Void Reason (Required)";
  }
  expActionModal.classList.remove("hidden");
}

cancelExpModalBtn?.addEventListener("click", () => {
  activeExpAction = null;
  expActionModal.classList.add("hidden");
});

expActionForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeExpAction) return;
  const { mode, exp } = activeExpAction;
  const reason = expActionReason.value.trim();
  if (!reason) return;

  if (mode === "reject") {
    await updateDoc(doc(db, "expenses", exp.id), {
      status: "rejected",
      reviewComment: reason,
      reviewedByUid: currentUser.uid,
      reviewedByName: currentUser.name,
      reviewedAt: serverTimestamp(),
    });
    await logAudit({
      actorUid: currentUser.uid,
      actorName: currentUser.name,
      action: "EXPENSE_REVIEW",
      targetCollection: "expenses",
      targetId: exp.id,
      month: (exp.date || "").slice(0, 7),
      reason,
      details: { status: "rejected" },
    });
  } else if (mode === "void") {
    await updateDoc(doc(db, "expenses", exp.id), {
      status: "voided",
      voidReason: reason,
      reviewedByUid: currentUser.uid,
      reviewedByName: currentUser.name,
      reviewedAt: serverTimestamp(),
    });
    await logAudit({
      actorUid: currentUser.uid,
      actorName: currentUser.name,
      action: "EXPENSE_VOID",
      targetCollection: "expenses",
      targetId: exp.id,
      month: (exp.date || "").slice(0, 7),
      reason,
      details: { status: "voided", originalAmount: exp.amount },
    });
  } else if (mode === "edit") {
    const newAmt = Number(expEditAmount.value) || 0;
    if (newAmt <= 0) return;
    const newAmtUSD = computeAmountUSD(newAmt, exp.currency || "USD");
    const threshold = Number(shopSettings.expenseReviewThresholdUSD ?? 20);
    await updateDoc(doc(db, "expenses", exp.id), {
      originalAmount: exp.originalAmount ?? exp.amount,
      amount: exp.currency === "KHR" ? Math.round(newAmt) : roundUSD(newAmt),
      amountUSD: newAmtUSD,
      category: expEditCategory.value,
      paidFrom: expEditPaidFrom.value,
      note: expEditNote.value.trim(),
      flaggedLarge: newAmtUSD > threshold,
      editReason: reason,
      reviewedByUid: currentUser.uid,
      reviewedByName: currentUser.name,
      reviewedAt: serverTimestamp(),
    });
    await logAudit({
      actorUid: currentUser.uid,
      actorName: currentUser.name,
      action: "EXPENSE_EDIT",
      targetCollection: "expenses",
      targetId: exp.id,
      month: (exp.date || "").slice(0, 7),
      reason,
      details: { oldAmount: exp.amount, newAmount: newAmt },
    });
  }

  activeExpAction = null;
  expActionModal.classList.add("hidden");
  await loadExpenses();
});

[expFilterStart, expFilterEnd, expFilterCat, expFilterStatus].forEach((el) => {
  el?.addEventListener("change", renderExpensesTable);
});

newStockItemForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  siFeedback.textContent = "Saving...";
  try {
    const costRaw = Number(siCostInput.value) || 0;
    const costUSD = computeAmountUSD(costRaw, siCostCurrSelect.value);
    const qty = Number(siQtyInput.value) || 0;
    await addDoc(collection(db, "stockItems"), {
      name: siNameInput.value.trim(),
      unit: siUnitInput.value.trim(),
      minQty: Math.max(0, Number(siMinQtyInput.value) || 0),
      qty,
      costUSD,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    newStockItemForm.reset();
    siFeedback.textContent = "Saved!";
    await loadStockItems();
  } catch (err) {
    siFeedback.textContent = `Error: ${err.message}`;
  }
});

stockMovementForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  smFeedback.textContent = "Saving...";
  try {
    const itemId = smItemSelect.value;
    const item = stockItems.find((i) => i.id === itemId);
    if (!item) throw new Error("Select a stock item.");

    const type = smTypeSelect.value;
    const qtyInput = Number(smQtyInput.value);
    if (!Number.isFinite(qtyInput)) throw new Error("Invalid quantity.");

    const currentQty = Number(item.qty) || 0;
    let delta = 0;
    let newQty = currentQty;
    const isMgr = ["admin", "manager"].includes(currentUser.role);
    const today = getPhnomPenhDateKey();

    const batch = writeBatch(db);
    const itemRef = doc(db, "stockItems", itemId);
    const moveRef = doc(collection(db, "stockMovements"));

    if (type === "in_purchase") {
      if (qtyInput <= 0) throw new Error("Purchase quantity must be > 0.");
      const amount = Number(smAmountInput.value) || 0;
      const currency = smCurrencySelect.value === "KHR" ? "KHR" : "USD";
      const amountUSD = computeAmountUSD(amount, currency);
      if (amount <= 0 || amountUSD <= 0) throw new Error("Cost amount must be > 0.");

      delta = qtyInput;
      newQty = currentQty + delta;
      const unitCostUSD = roundUSD(amountUSD / qtyInput);

      batch.set(doc(collection(db, "stockPurchases")), {
        stockItemId: itemId,
        productName: item.name,
        date: today,
        qty: qtyInput,
        amount: currency === "KHR" ? Math.round(amount) : roundUSD(amount),
        currency,
        exchangeRate: shopSettings.exchangeRateKHR,
        amountUSD,
        paidFrom: smPaidFromSelect?.value || "drawer",
        createdByUid: currentUser.uid,
        createdAt: serverTimestamp(),
      });

      batch.update(
        itemRef,
        isMgr ? { qty: newQty, costUSD: unitCostUSD, updatedAt: serverTimestamp() } : { qty: newQty }
      );

      batch.set(moveRef, {
        stockItemId: itemId,
        itemName: item.name,
        type: "in_purchase",
        delta,
        newQty,
        reason: `Purchase (${currency === "KHR" ? formatKHR(amount) : formatUSD(amount)})`,
        createdByUid: currentUser.uid,
        createdByName: currentUser.name,
        createdAt: serverTimestamp(),
      });
    } else if (type === "out_waste") {
      if (qtyInput <= 0) throw new Error("Waste quantity must be > 0.");
      const reason = smReasonInput.value.trim();
      if (!reason) throw new Error("Reason is required.");
      delta = -qtyInput;
      newQty = currentQty + delta;

      batch.update(itemRef, isMgr ? { qty: newQty, updatedAt: serverTimestamp() } : { qty: newQty });
      batch.set(moveRef, {
        stockItemId: itemId,
        itemName: item.name,
        type: "out_waste",
        delta,
        newQty,
        reason,
        createdByUid: currentUser.uid,
        createdByName: currentUser.name,
        createdAt: serverTimestamp(),
      });
    } else {
      // adjust (physical count)
      newQty = qtyInput;
      delta = newQty - currentQty;
      const reason = smReasonInput.value.trim() || (delta === 0 ? "Physical count matched" : "");
      if (delta !== 0 && !reason) throw new Error("Reason is required when count differs.");

      batch.update(itemRef, isMgr ? { qty: newQty, updatedAt: serverTimestamp() } : { qty: newQty });
      batch.set(moveRef, {
        stockItemId: itemId,
        itemName: item.name,
        type: "adjust",
        delta,
        newQty,
        reason,
        createdByUid: currentUser.uid,
        createdByName: currentUser.name,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    smQtyInput.value = "";
    smAmountInput.value = "";
    smReasonInput.value = "";
    smFeedback.textContent = "Movement recorded!";
    updatePreviews();
    await Promise.all([loadStockItems(), loadStaffAdjustments()]);
    if (historyItemFilter.value === itemId) {
      await loadMovementsForItem(itemId);
    }
  } catch (err) {
    smFeedback.textContent = `Error: ${err.message}`;
  }
});

expenseForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  expFeedback.textContent = "Saving...";
  try {
    const category = expCategorySelect.value || "Other";
    const note = expNoteInput.value.trim();
    const paidFrom = expPaidFromSelect.value === "other" ? "other" : "drawer";
    const dateVal = expDateInput.value || getPhnomPenhDateKey();
    const amount = Number(expAmountInput.value) || 0;
    const currency = expCurrencySelect.value === "KHR" ? "KHR" : "USD";
    const amountUSD = computeAmountUSD(amount, currency);
    if (amount <= 0 || amountUSD <= 0) throw new Error("Amount must be greater than 0.");

    const threshold = Number(shopSettings.expenseReviewThresholdUSD ?? 20);
    const flaggedLarge = amountUSD > threshold;
    if (flaggedLarge && !note) {
      throw new Error(`Note is required for expenses over ${formatUSD(threshold)}.`);
    }

    await addDoc(collection(db, "expenses"), {
      date: dateVal,
      dateKey: dateVal,
      amount: currency === "KHR" ? Math.round(amount) : roundUSD(amount),
      currency,
      exchangeRate: shopSettings.exchangeRateKHR,
      amountUSD,
      category,
      note,
      paidFrom,
      status: "pending",
      flaggedLarge,
      createdByUid: currentUser.uid,
      createdByName: currentUser.name,
      createdAt: serverTimestamp(),
    });

    expenseForm.reset();
    expDateInput.value = getPhnomPenhDateKey();
    expFeedback.textContent = "Saved!";
    updatePreviews();
    await loadExpenses();
  } catch (err) {
    expFeedback.textContent = `Error: ${err.message}`;
  }
});

requireRoleGuard("stock.html", async (profile) => {
  currentUser = profile;
  shopSettings = await loadShopSettings();
  const isMgr = ["admin", "manager"].includes(profile.role);
  document.querySelectorAll(".manager-only").forEach((el) => {
    el.classList.toggle("hidden", !isMgr);
  });
  headerSub.textContent = isMgr
    ? `${profile.name} · Rate: ${formatKHR(shopSettings.exchangeRateKHR)} / $1`
    : `${profile.name} · Expenses & Stock`;

  const today = getPhnomPenhDateKey();
  expDateInput.value = today;
  if (!isMgr) {
    expDateInput.min = getYesterdayKey();
    expDateInput.max = today;
    if (expListTitle) expListTitle.textContent = "Today & Yesterday Expenses";
  }
  populateExpenseCategories();
  updatePreviews();
  updateMovementTypeUI();
  await Promise.all([loadStockItems(), loadExpenses(), loadStaffAdjustments()]);
  loadingSection.classList.add("hidden");
  mainSection.classList.remove("hidden");
});
