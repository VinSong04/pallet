import {
  db,
  doc,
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
import { getLocalDateString, formatTime } from "./deduction.js";
import {
  DEFAULT_SHOP_SETTINGS,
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
const smUsdPreview = document.getElementById("smUsdPreview");
const smReasonGroup = document.getElementById("smReasonGroup");
const smReasonInput = document.getElementById("smReasonInput");
const smFeedback = document.getElementById("smFeedback");

const historyItemFilter = document.getElementById("historyItemFilter");
const movementsBody = document.getElementById("movementsBody");

const expenseForm = document.getElementById("expenseForm");
const expTitleInput = document.getElementById("expTitleInput");
const expCategoryInput = document.getElementById("expCategoryInput");
const expDateInput = document.getElementById("expDateInput");
const expAmountInput = document.getElementById("expAmountInput");
const expCurrencySelect = document.getElementById("expCurrencySelect");
const expUsdPreview = document.getElementById("expUsdPreview");
const expFeedback = document.getElementById("expFeedback");
const expensesBody = document.getElementById("expensesBody");

let currentUser = null;
let shopSettings = { ...DEFAULT_SHOP_SETTINGS };
let stockItems = [];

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
  expUsdPreview.textContent = expCurrencySelect.value === "KHR" && expAmt > 0
    ? `= ${formatUSD(computeAmountUSD(expAmt, "KHR"))} at ${shopSettings.exchangeRateKHR}៛/$`
    : "";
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

historyItemFilter.addEventListener("change", () => loadMovementsForItem(historyItemFilter.value));

async function loadExpenses() {
  if (!["admin", "manager"].includes(currentUser.role)) return;
  const expSnap = await getDocs(
    query(collection(db, "expenses"), orderBy("date", "desc"), limit(50))
  );
  const expRows = expSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  expensesBody.innerHTML = expRows.length
    ? expRows
        .map(
          (r) => `
      <tr>
        <td>${r.date || "—"}</td>
        <td>${r.title || "—"}</td>
        <td>${r.category || "—"}</td>
        <td>${r.currency === "KHR" ? formatKHR(r.amount) : formatUSD(r.amount)}</td>
        <td>${r.exchangeRate || "—"}</td>
        <td><strong>${formatUSD(r.amountUSD)}</strong></td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="6" class="text-muted">No expenses recorded yet.</td></tr>`;
}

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
    const today = getLocalDateString(new Date());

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
        createdByUid: currentUser.uid,
        createdAt: serverTimestamp(),
      });

      batch.update(itemRef, {
        qty: newQty,
        costUSD: unitCostUSD,
        updatedAt: serverTimestamp(),
      });

      batch.set(moveRef, {
        stockItemId: itemId,
        itemName: item.name,
        type: "in_purchase",
        delta,
        newQty,
        reason: `Purchase (${currency === "KHR" ? formatKHR(amount) : formatUSD(amount)})`,
        createdByUid: currentUser.uid,
        createdAt: serverTimestamp(),
      });
    } else if (type === "out_waste") {
      if (qtyInput <= 0) throw new Error("Waste quantity must be > 0.");
      const reason = smReasonInput.value.trim();
      if (!reason) throw new Error("Reason is required.");
      delta = -qtyInput;
      newQty = currentQty + delta;

      batch.update(itemRef, { qty: newQty, updatedAt: serverTimestamp() });
      batch.set(moveRef, {
        stockItemId: itemId,
        itemName: item.name,
        type: "out_waste",
        delta,
        newQty,
        reason,
        createdByUid: currentUser.uid,
        createdAt: serverTimestamp(),
      });
    } else {
      // adjust (physical count)
      const reason = smReasonInput.value.trim();
      if (!reason) throw new Error("Reason is required.");
      newQty = qtyInput;
      delta = newQty - currentQty;

      batch.update(itemRef, { qty: newQty, updatedAt: serverTimestamp() });
      batch.set(moveRef, {
        stockItemId: itemId,
        itemName: item.name,
        type: "adjust",
        delta,
        newQty,
        reason,
        createdByUid: currentUser.uid,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    smQtyInput.value = "";
    smAmountInput.value = "";
    smReasonInput.value = "";
    smFeedback.textContent = "Movement recorded!";
    updatePreviews();
    await loadStockItems();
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
    const title = expTitleInput.value.trim();
    const category = expCategoryInput.value.trim();
    const amount = Number(expAmountInput.value) || 0;
    const currency = expCurrencySelect.value === "KHR" ? "KHR" : "USD";
    const amountUSD = computeAmountUSD(amount, currency);
    if (!title || amount <= 0 || amountUSD <= 0) throw new Error("Invalid description or amount.");

    await addDoc(collection(db, "expenses"), {
      title,
      category,
      date: expDateInput.value,
      amount: currency === "KHR" ? Math.round(amount) : roundUSD(amount),
      currency,
      exchangeRate: shopSettings.exchangeRateKHR,
      amountUSD,
      createdByUid: currentUser.uid,
      createdAt: serverTimestamp(),
    });

    expenseForm.reset();
    expDateInput.value = getLocalDateString(new Date());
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
    : `${profile.name} · Read-Only Stock View`;

  expDateInput.value = getLocalDateString(new Date());
  updateMovementTypeUI();
  await Promise.all([loadStockItems(), loadExpenses()]);
  loadingSection.classList.add("hidden");
  mainSection.classList.remove("hidden");
});
