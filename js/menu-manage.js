import {
  db,
  doc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  serverTimestamp,
  loadShopSettings,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import {
  DEFAULT_SHOP_SETTINGS,
  DEFAULT_EXPENSE_CATEGORIES,
  roundUSD,
  usdToKhr,
  khrToUsd,
  resolveProductPrices,
  formatUSD,
  formatKHR,
} from "./money.js";

const loadingSection = document.getElementById("loadingSection");
const mainSection = document.getElementById("mainSection");
const headerSub = document.getElementById("headerSub");

// Shop Settings Elements
const shopSettingsForm = document.getElementById("shopSettingsForm");
const exchangeRateInput = document.getElementById("exchangeRateInput");
const khrRoundingSelect = document.getElementById("khrRoundingSelect");
const displayModeSelect = document.getElementById("displayModeSelect");
const defaultPayCurrencySelect = document.getElementById("defaultPayCurrencySelect");
const khqrImageUrlInput = document.getElementById("khqrImageUrlInput");
const expenseThresholdInput = document.getElementById("expenseThresholdInput");
const expenseCategoriesInput = document.getElementById("expenseCategoriesInput");
const rateUpdatedAtLabel = document.getElementById("rateUpdatedAtLabel");
const shopSettingsFeedback = document.getElementById("shopSettingsFeedback");

// Product Form Elements
const productForm = document.getElementById("productForm");
const productFormTitle = document.getElementById("productFormTitle");
const resetProductFormBtn = document.getElementById("resetProductFormBtn");
const editProductId = document.getElementById("editProductId");
const prodNameInput = document.getElementById("prodNameInput");
const prodCategoryInput = document.getElementById("prodCategoryInput");
const prodPriceUsdInput = document.getElementById("prodPriceUsdInput");
const prodPriceKhrInput = document.getElementById("prodPriceKhrInput");
const khrOverrideHint = document.getElementById("khrOverrideHint");
const clearKhrOverrideBtn = document.getElementById("clearKhrOverrideBtn");
const prodCostInput = document.getElementById("prodCostInput");
const prodCostCurrSelect = document.getElementById("prodCostCurrSelect");
const costUsdPreview = document.getElementById("costUsdPreview");
const prodStockInput = document.getElementById("prodStockInput");
const prodTrackStockChk = document.getElementById("prodTrackStockChk");
const prodActiveChk = document.getElementById("prodActiveChk");
const addRecipeRowBtn = document.getElementById("addRecipeRowBtn");
const recipeRowsContainer = document.getElementById("recipeRowsContainer");
const productFeedback = document.getElementById("productFeedback");

// Table & CSV Elements
const productCount = document.getElementById("productCount");
const productsTableBody = document.getElementById("productsTableBody");
const exportMenuCsvBtn = document.getElementById("exportMenuCsvBtn");
const importMenuCsvInput = document.getElementById("importMenuCsvInput");
const csvImportFeedback = document.getElementById("csvImportFeedback");

let currentUser = null;
let shopSettings = { ...DEFAULT_SHOP_SETTINGS };
let products = [];
let stockItems = [];
let khrManuallyOverridden = false;

function formatUpdatedAt(ts) {
  if (!ts) return "Not saved yet";
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString();
}

function populateShopSettingsUI() {
  exchangeRateInput.value = shopSettings.exchangeRateKHR;
  khrRoundingSelect.value = String(shopSettings.khrRounding);
  displayModeSelect.value = shopSettings.displayMode;
  defaultPayCurrencySelect.value = shopSettings.defaultPayCurrency;
  khqrImageUrlInput.value = shopSettings.khqrImageUrl || "";
  if (expenseThresholdInput) {
    expenseThresholdInput.value = shopSettings.expenseReviewThresholdUSD ?? 20;
  }
  if (expenseCategoriesInput) {
    const cats = Array.isArray(shopSettings.expenseCategories) && shopSettings.expenseCategories.length
      ? shopSettings.expenseCategories
      : DEFAULT_EXPENSE_CATEGORIES;
    expenseCategoriesInput.value = cats.join(", ");
  }
  rateUpdatedAtLabel.textContent = `Updated: ${formatUpdatedAt(shopSettings.updatedAt)}`;
}

function updateOverrideUI() {
  khrOverrideHint.textContent = khrManuallyOverridden ? "(manual override)" : "(auto from USD)";
  clearKhrOverrideBtn.classList.toggle("hidden", !khrManuallyOverridden);
}

function updateCostPreview() {
  const val = Number(prodCostInput.value) || 0;
  if (prodCostCurrSelect.value === "KHR" && val > 0) {
    const usd = khrToUsd(val, shopSettings.exchangeRateKHR);
    costUsdPreview.textContent = `= ${formatUSD(usd)} at ${shopSettings.exchangeRateKHR}៛/$`;
  } else {
    costUsdPreview.textContent = "";
  }
}

prodPriceUsdInput.addEventListener("input", () => {
  const usd = Number(prodPriceUsdInput.value);
  if (!khrManuallyOverridden) {
    if (prodPriceUsdInput.value !== "" && Number.isFinite(usd) && usd >= 0) {
      prodPriceKhrInput.value = usdToKhr(usd, shopSettings.exchangeRateKHR, shopSettings.khrRounding);
    } else {
      prodPriceKhrInput.value = "";
    }
  }
});

prodPriceKhrInput.addEventListener("input", () => {
  const khr = Number(prodPriceKhrInput.value);
  if (prodPriceKhrInput.value === "") {
    khrManuallyOverridden = false;
    const usd = Number(prodPriceUsdInput.value);
    if (prodPriceUsdInput.value !== "" && Number.isFinite(usd)) {
      prodPriceKhrInput.value = usdToKhr(usd, shopSettings.exchangeRateKHR, shopSettings.khrRounding);
    }
  } else if (prodPriceUsdInput.value === "" && Number.isFinite(khr) && khr > 0) {
    // Typing KHR only derives USD rounded to cents
    prodPriceUsdInput.value = khrToUsd(khr, shopSettings.exchangeRateKHR);
    khrManuallyOverridden = true;
  } else {
    khrManuallyOverridden = true;
  }
  updateOverrideUI();
});

clearKhrOverrideBtn.addEventListener("click", () => {
  khrManuallyOverridden = false;
  const usd = Number(prodPriceUsdInput.value) || 0;
  prodPriceKhrInput.value = usd > 0 ? usdToKhr(usd, shopSettings.exchangeRateKHR, shopSettings.khrRounding) : "";
  updateOverrideUI();
});

prodCostInput.addEventListener("input", updateCostPreview);
prodCostCurrSelect.addEventListener("change", updateCostPreview);

function addRecipeRow(entry = { stockItemId: "", qty: 1 }) {
  const row = document.createElement("div");
  row.className = "recipe-row";
  row.style.cssText = "display: flex; gap: 8px; align-items: center;";
  const opts = stockItems
    .map((s) => `<option value="${s.id}" ${s.id === entry.stockItemId ? "selected" : ""}>${s.name} (${s.unit || ""})</option>`)
    .join("");
  row.innerHTML = `
    <select class="form-control recipe-item-select" style="flex: 2;">
      <option value="">Select stock item...</option>
      ${opts}
    </select>
    <input class="form-control recipe-qty-input" type="number" step="any" min="0.01" value="${entry.qty ?? 1}" style="flex: 1; max-width: 110px;" placeholder="Qty" />
    <button type="button" class="btn btn-danger btn-sm remove-recipe-btn">✕</button>
  `;
  row.querySelector(".remove-recipe-btn").addEventListener("click", () => row.remove());
  recipeRowsContainer.appendChild(row);
}

addRecipeRowBtn.addEventListener("click", () => addRecipeRow());

function readRecipeFromForm() {
  const rows = recipeRowsContainer.querySelectorAll(".recipe-row");
  const recipe = [];
  rows.forEach((row) => {
    const stockItemId = row.querySelector(".recipe-item-select").value;
    const qty = Number(row.querySelector(".recipe-qty-input").value) || 0;
    if (!stockItemId || qty <= 0) return;
    const item = stockItems.find((s) => s.id === stockItemId);
    recipe.push({
      stockItemId,
      name: item?.name || "",
      unit: item?.unit || "",
      qty,
    });
  });
  return recipe;
}

function resetProductForm() {
  editProductId.value = "";
  productFormTitle.textContent = "Add Product / បន្ថែមមុខទំនិញ";
  resetProductFormBtn.classList.add("hidden");
  productForm.reset();
  prodActiveChk.checked = true;
  prodCostCurrSelect.value = "USD";
  khrManuallyOverridden = false;
  recipeRowsContainer.innerHTML = "";
  updateOverrideUI();
  updateCostPreview();
}

resetProductFormBtn.addEventListener("click", resetProductForm);

function startEditProduct(p) {
  editProductId.value = p.id;
  productFormTitle.textContent = `Edit: ${p.name}`;
  resetProductFormBtn.classList.remove("hidden");
  prodNameInput.value = p.name || "";
  prodCategoryInput.value = p.category || "";
  prodPriceUsdInput.value = p.priceUSD ?? "";
  const resolved = resolveProductPrices(p, shopSettings);
  khrManuallyOverridden = resolved.isKhrOverridden;
  prodPriceKhrInput.value = resolved.isKhrOverridden ? p.priceKHR : resolved.priceKHR;
  prodCostInput.value = p.costUSD ?? 0;
  prodCostCurrSelect.value = "USD";
  prodStockInput.value = p.stockQty ?? 0;
  prodTrackStockChk.checked = Boolean(p.trackStock);
  prodActiveChk.checked = p.active !== false;
  recipeRowsContainer.innerHTML = "";
  (p.recipe || []).forEach((r) => addRecipeRow(r));
  updateOverrideUI();
  updateCostPreview();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function loadProducts() {
  const snap = await getDocs(collection(db, "products"));
  products = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  renderProductsTable();
}

function renderProductsTable() {
  productCount.textContent = String(products.length);
  if (products.length === 0) {
    productsTableBody.innerHTML = `<tr><td colspan="7" class="text-muted">No products yet. Add one above or import CSV.</td></tr>`;
    return;
  }

  productsTableBody.innerHTML = products
    .map((p) => {
      const resolved = resolveProductPrices(p, shopSettings);
      const overrideTag = resolved.isKhrOverridden ? ` <span class="badge badge-info">Fixed ៛</span>` : "";
      const stockText = p.trackStock ? `${p.stockQty ?? 0}` : "—";
      const statusBadge = p.active !== false
        ? `<span class="badge badge-success">Active</span>`
        : `<span class="badge badge-danger">Hidden</span>`;

      return `
        <tr>
          <td><strong>${p.name || ""}</strong></td>
          <td>${p.category || "—"}</td>
          <td>${formatUSD(resolved.priceUSD)} · ${formatKHR(resolved.priceKHR)}${overrideTag}</td>
          <td>${formatUSD(p.costUSD || 0)}</td>
          <td>${stockText}</td>
          <td>${statusBadge}</td>
          <td>
            <div style="display: flex; gap: 6px;">
              <button type="button" class="btn btn-secondary btn-sm edit-prod-btn" data-id="${p.id}">Edit</button>
              <button type="button" class="btn btn-danger btn-sm del-prod-btn" data-id="${p.id}">Del</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  productsTableBody.querySelectorAll(".edit-prod-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const prod = products.find((x) => x.id === btn.dataset.id);
      if (prod) startEditProduct(prod);
    });
  });

  productsTableBody.querySelectorAll(".del-prod-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const prod = products.find((x) => x.id === btn.dataset.id);
      if (!prod || !confirm(`Delete "${prod.name}"?`)) return;
      await deleteDoc(doc(db, "products", prod.id));
      await loadProducts();
    });
  });
}

shopSettingsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  shopSettingsFeedback.textContent = "Saving...";
  try {
    const payload = {
      exchangeRateKHR: Math.max(100, Number(exchangeRateInput.value) || 4100),
      khrRounding: Number(khrRoundingSelect.value) || 100,
      displayMode: displayModeSelect.value || "both",
      defaultPayCurrency: defaultPayCurrencySelect.value || "KHR",
      khqrImageUrl: khqrImageUrlInput.value.trim(),
      expenseReviewThresholdUSD: Math.max(1, Number(expenseThresholdInput?.value) || 20),
      expenseCategories: (expenseCategoriesInput?.value || "")
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean),
      updatedAt: serverTimestamp(),
      updatedByUid: currentUser.uid,
    };
    await setDoc(doc(db, "settings", "shop"), payload, { merge: true });
    shopSettings = await loadShopSettings();
    populateShopSettingsUI();
    renderProductsTable();
    shopSettingsFeedback.textContent = "Saved!";
  } catch (err) {
    shopSettingsFeedback.textContent = `Error: ${err.message}`;
  }
});

productForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  productFeedback.textContent = "Saving...";
  try {
    const name = prodNameInput.value.trim();
    const category = prodCategoryInput.value.trim();
    let priceUSD = prodPriceUsdInput.value !== "" ? roundUSD(Number(prodPriceUsdInput.value)) : 0;
    const rawKHR = prodPriceKhrInput.value !== "" ? Math.round(Number(prodPriceKhrInput.value)) : null;

    if (priceUSD <= 0 && rawKHR && rawKHR > 0) {
      priceUSD = khrToUsd(rawKHR, shopSettings.exchangeRateKHR);
    }
    if (!name || priceUSD <= 0) {
      productFeedback.textContent = "Please enter a name and valid price (> 0).";
      return;
    }

    const rawCost = Number(prodCostInput.value) || 0;
    const costUSD = prodCostCurrSelect.value === "KHR"
      ? khrToUsd(rawCost, shopSettings.exchangeRateKHR)
      : roundUSD(rawCost);

    const payload = {
      name,
      category,
      priceUSD,
      priceKHR: khrManuallyOverridden && rawKHR && rawKHR > 0 ? rawKHR : null,
      costUSD,
      stockQty: Math.max(0, Math.floor(Number(prodStockInput.value) || 0)),
      trackStock: prodTrackStockChk.checked,
      recipe: readRecipeFromForm(),
      active: prodActiveChk.checked,
      updatedAt: serverTimestamp(),
    };

    const existingId = editProductId.value;
    if (existingId) {
      await updateDoc(doc(db, "products", existingId), payload);
    } else {
      payload.createdAt = serverTimestamp();
      await addDoc(collection(db, "products"), payload);
    }

    resetProductForm();
    productFeedback.textContent = "Saved!";
    await loadProducts();
  } catch (err) {
    productFeedback.textContent = `Error: ${err.message}`;
  }
});

// CSV Export (includes both priceUSD and priceKHR)
exportMenuCsvBtn.addEventListener("click", () => {
  const header = ["id", "name", "category", "priceUSD", "priceKHR", "costUSD", "stockQty", "trackStock", "active"];
  const rows = products.map((p) => {
    const resolved = resolveProductPrices(p, shopSettings);
    return [
      p.id,
      `"${String(p.name || "").replaceAll('"', '""')}"`,
      `"${String(p.category || "").replaceAll('"', '""')}"`,
      resolved.priceUSD.toFixed(2),
      p.priceKHR ? String(p.priceKHR) : String(resolved.priceKHR),
      roundUSD(p.costUSD || 0).toFixed(2),
      String(p.stockQty ?? 0),
      String(Boolean(p.trackStock)),
      String(p.active !== false),
    ].join(",");
  });
  const csv = [header.join(","), ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "pallet-menu.csv";
  a.click();
  URL.revokeObjectURL(url);
});

// CSV Import (supports both priceUSD and priceKHR)
importMenuCsvInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  csvImportFeedback.classList.add("hidden");
  try {
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) throw new Error("CSV has no data rows.");
    const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
    let imported = 0;

    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].match(/(".*?"|[^",\s]+)(?=\s*,|\s*$)/g) || lines[i].split(",");
      const row = {};
      headers.forEach((h, idx) => {
        row[h] = (cols[idx] || "").trim().replace(/^"|"$/g, "").replaceAll('""', '"');
      });
      if (!row.name) continue;
      let priceUSD = Number(row.priceUSD) || 0;
      const priceKHR = row.priceKHR ? Math.round(Number(row.priceKHR)) : null;
      if (priceUSD <= 0 && priceKHR && priceKHR > 0) {
        priceUSD = khrToUsd(priceKHR, shopSettings.exchangeRateKHR);
      }
      if (priceUSD <= 0) continue;

      const payload = {
        name: row.name,
        category: row.category || "",
        priceUSD: roundUSD(priceUSD),
        priceKHR: priceKHR && priceKHR > 0 ? priceKHR : null,
        costUSD: roundUSD(Number(row.costUSD) || 0),
        stockQty: Math.max(0, Math.floor(Number(row.stockQty) || 0)),
        trackStock: row.trackStock === "true",
        active: row.active !== "false",
        updatedAt: serverTimestamp(),
      };
      if (row.id) {
        await setDoc(doc(db, "products", row.id), payload, { merge: true });
      } else {
        payload.createdAt = serverTimestamp();
        await addDoc(collection(db, "products"), payload);
      }
      imported++;
    }

    csvImportFeedback.className = "alert alert-success";
    csvImportFeedback.textContent = `Imported ${imported} products.`;
    csvImportFeedback.classList.remove("hidden");
    await loadProducts();
  } catch (err) {
    csvImportFeedback.className = "alert alert-error";
    csvImportFeedback.textContent = `CSV Import failed: ${err.message}`;
    csvImportFeedback.classList.remove("hidden");
  } finally {
    importMenuCsvInput.value = "";
  }
});

requireRoleGuard("menu-manage.html", async (profile) => {
  currentUser = profile;
  headerSub.textContent = `${profile.name} (${profile.role})`;
  shopSettings = await loadShopSettings();
  populateShopSettingsUI();
  const siSnap = await getDocs(collection(db, "stockItems"));
  stockItems = siSnap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  await loadProducts();
  loadingSection.classList.add("hidden");
  mainSection.classList.remove("hidden");
});
