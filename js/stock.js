import {
  db,
  doc,
  collection,
  getDocs,
  writeBatch,
  addDoc,
  increment,
  serverTimestamp,
  loadShopSettings,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { getLocalDateString } from "./deduction.js";
import {
  DEFAULT_SHOP_SETTINGS,
  roundUSD,
  khrToUsd,
  formatUSD,
  formatKHR,
} from "./money.js";

const loadingSection = document.getElementById("loadingSection");
const mainSection = document.getElementById("mainSection");
const headerSub = document.getElementById("headerSub");

const stockPurchaseForm = document.getElementById("stockPurchaseForm");
const spProductSelect = document.getElementById("spProductSelect");
const spDateInput = document.getElementById("spDateInput");
const spQtyInput = document.getElementById("spQtyInput");
const spAmountInput = document.getElementById("spAmountInput");
const spCurrencySelect = document.getElementById("spCurrencySelect");
const spUsdPreview = document.getElementById("spUsdPreview");
const spUpdateCostChk = document.getElementById("spUpdateCostChk");
const spFeedback = document.getElementById("spFeedback");

const expenseForm = document.getElementById("expenseForm");
const expTitleInput = document.getElementById("expTitleInput");
const expCategoryInput = document.getElementById("expCategoryInput");
const expDateInput = document.getElementById("expDateInput");
const expAmountInput = document.getElementById("expAmountInput");
const expCurrencySelect = document.getElementById("expCurrencySelect");
const expUsdPreview = document.getElementById("expUsdPreview");
const expFeedback = document.getElementById("expFeedback");

const stockPurchasesBody = document.getElementById("stockPurchasesBody");
const expensesBody = document.getElementById("expensesBody");

let currentUser = null;
let shopSettings = { ...DEFAULT_SHOP_SETTINGS };
let products = [];

function computeAmountUSD(amount, currency) {
  const n = Number(amount) || 0;
  return currency === "KHR"
    ? khrToUsd(n, shopSettings.exchangeRateKHR)
    : roundUSD(n);
}

function updatePreviews() {
  const spAmt = Number(spAmountInput.value) || 0;
  spUsdPreview.textContent = spCurrencySelect.value === "KHR" && spAmt > 0
    ? `= ${formatUSD(computeAmountUSD(spAmt, "KHR"))} at ${shopSettings.exchangeRateKHR}៛/$`
    : "";

  const expAmt = Number(expAmountInput.value) || 0;
  expUsdPreview.textContent = expCurrencySelect.value === "KHR" && expAmt > 0
    ? `= ${formatUSD(computeAmountUSD(expAmt, "KHR"))} at ${shopSettings.exchangeRateKHR}៛/$`
    : "";
}

[spAmountInput, spCurrencySelect, expAmountInput, expCurrencySelect].forEach((el) => {
  el.addEventListener("input", updatePreviews);
  el.addEventListener("change", updatePreviews);
});

async function loadProducts() {
  const snap = await getDocs(collection(db, "products"));
  products = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

  spProductSelect.innerHTML = products.length
    ? products.map((p) => `<option value="${p.id}">${p.name} (Stock: ${p.stockQty ?? 0})</option>`).join("")
    : `<option value="">No products available</option>`;
}

async function loadLists() {
  const [spSnap, expSnap] = await Promise.all([
    getDocs(collection(db, "stockPurchases")),
    getDocs(collection(db, "expenses")),
  ]);

  const spRows = spSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
    .slice(0, 30);

  stockPurchasesBody.innerHTML = spRows.length
    ? spRows
        .map(
          (r) => `
      <tr>
        <td>${r.date || "—"}</td>
        <td>${r.productName || "—"}</td>
        <td>+${r.qty || 0}</td>
        <td>${r.currency === "KHR" ? formatKHR(r.amount) : formatUSD(r.amount)}</td>
        <td>${r.exchangeRate || "—"}</td>
        <td><strong>${formatUSD(r.amountUSD)}</strong></td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="6" class="text-muted">No stock purchases yet.</td></tr>`;

  const expRows = expSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
    .slice(0, 30);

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

stockPurchaseForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  spFeedback.textContent = "Saving...";
  try {
    const productId = spProductSelect.value;
    const prod = products.find((p) => p.id === productId);
    if (!prod) throw new Error("Select a product.");

    const qty = Math.max(1, Math.floor(Number(spQtyInput.value) || 1));
    const amount = Number(spAmountInput.value) || 0;
    const currency = spCurrencySelect.value === "KHR" ? "KHR" : "USD";
    const amountUSD = computeAmountUSD(amount, currency);
    if (amount <= 0 || amountUSD <= 0) throw new Error("Amount must be > 0.");

    const batch = writeBatch(db);
    const spRef = doc(collection(db, "stockPurchases"));
    batch.set(spRef, {
      productId,
      productName: prod.name || "",
      date: spDateInput.value,
      qty,
      amount: currency === "KHR" ? Math.round(amount) : roundUSD(amount),
      currency,
      exchangeRate: shopSettings.exchangeRateKHR,
      amountUSD,
      createdByUid: currentUser.uid,
      createdAt: serverTimestamp(),
    });

    const prodUpdate = {
      stockQty: increment(qty),
      updatedAt: serverTimestamp(),
    };
    if (spUpdateCostChk.checked) {
      prodUpdate.costUSD = roundUSD(amountUSD / qty);
    }
    batch.update(doc(db, "products", productId), prodUpdate);

    await batch.commit();
    spAmountInput.value = "";
    spQtyInput.value = "1";
    spFeedback.textContent = "Saved!";
    updatePreviews();
    await Promise.all([loadProducts(), loadLists()]);
  } catch (err) {
    spFeedback.textContent = `Error: ${err.message}`;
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
    await loadLists();
  } catch (err) {
    expFeedback.textContent = `Error: ${err.message}`;
  }
});

requireRoleGuard("stock.html", async (profile) => {
  currentUser = profile;
  shopSettings = await loadShopSettings();
  headerSub.textContent = `${profile.name} · Rate: ${formatKHR(shopSettings.exchangeRateKHR)} / $1`;
  const today = getLocalDateString(new Date());
  spDateInput.value = today;
  expDateInput.value = today;
  await Promise.all([loadProducts(), loadLists()]);
  loadingSection.classList.add("hidden");
  mainSection.classList.remove("hidden");
});
