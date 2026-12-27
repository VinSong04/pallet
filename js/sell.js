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
  onSnapshot,
  writeBatch,
  increment,
  serverTimestamp,
  loadShopSettings,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { getLocalDateString, formatTime } from "./deduction.js";
import {
  DEFAULT_SHOP_SETTINGS,
  roundUSD,
  resolveProductPrices,
  buildSaleLineSnapshot,
  computeLineTotals,
  computeCartTotals,
  computeCashPayment,
  computeStockStatus,
  formatUSD,
  formatKHR,
  formatBoth,
} from "./money.js";

const loadingSection = document.getElementById("loadingSection");
const mainSection = document.getElementById("mainSection");
const headerSub = document.getElementById("headerSub");

const todayTotalText = document.getElementById("todayTotalText");
const todayOrdersText = document.getElementById("todayOrdersText");
const todayTop3Text = document.getElementById("todayTop3Text");
const lowStockBadge = document.getElementById("lowStockBadge");
const syncStatusBadge = document.getElementById("syncStatusBadge");
const pendingSyncBadge = document.getElementById("pendingSyncBadge");

const productSearchInput = document.getElementById("productSearchInput");
const toggleSoldOutModeBtn = document.getElementById("toggleSoldOutModeBtn");
const categoryTabs = document.getElementById("categoryTabs");
const productGrid = document.getElementById("productGrid");

const cartItemsContainer = document.getElementById("cartItemsContainer");
const clearCartBtn = document.getElementById("clearCartBtn");
const discountTypeSelect = document.getElementById("discountTypeSelect");
const discountValueInput = document.getElementById("discountValueInput");
const discountCurrSelect = document.getElementById("discountCurrSelect");
const discountCurrGroup = document.getElementById("discountCurrGroup");
const cartSubtotalText = document.getElementById("cartSubtotalText");
const cartDiscountText = document.getElementById("cartDiscountText");
const cartTotalUsdText = document.getElementById("cartTotalUsdText");
const cartTotalKhrText = document.getElementById("cartTotalKhrText");
const openPayModalBtn = document.getElementById("openPayModalBtn");

const todaySalesBody = document.getElementById("todaySalesBody");
const refreshSalesBtn = document.getElementById("refreshSalesBtn");

// Payment Modal Elements
const payModal = document.getElementById("payModal");
const closePayModalBtn = document.getElementById("closePayModalBtn");
const payModalTotalBoth = document.getElementById("payModalTotalBoth");
const tabCashBtn = document.getElementById("tabCashBtn");
const tabKhqrBtn = document.getElementById("tabKhqrBtn");
const cashPaySection = document.getElementById("cashPaySection");
const khqrPaySection = document.getElementById("khqrPaySection");
const receivedUsdInput = document.getElementById("receivedUsdInput");
const receivedKhrInput = document.getElementById("receivedKhrInput");
const exactUsdBtn = document.getElementById("exactUsdBtn");
const exactKhrBtn = document.getElementById("exactKhrBtn");
const paidPercentText = document.getElementById("paidPercentText");
const remainingBothText = document.getElementById("remainingBothText");
const paidProgressBar = document.getElementById("paidProgressBar");
const changeCurrSelect = document.getElementById("changeCurrSelect");
const changeDueDisplay = document.getElementById("changeDueDisplay");
const completeCashSaleBtn = document.getElementById("completeCashSaleBtn");
const khqrCurrSelect = document.getElementById("khqrCurrSelect");
const khqrExactAmount = document.getElementById("khqrExactAmount");
const khqrPreviewImg = document.getElementById("khqrPreviewImg");
const completeKhqrSaleBtn = document.getElementById("completeKhqrSaleBtn");
const payModalError = document.getElementById("payModalError");

let currentUser = null;
let shopSettings = { ...DEFAULT_SHOP_SETTINGS };
let products = [];
let stockItemsMap = new Map();
let cart = [];
let activeCategory = "";
let soldOutMode = false;
let paymentMethod = "cash";
let pendingSaleId = null;
let isSubmitting = false;

function updateOnlineBadge() {
  const online = navigator.onLine;
  syncStatusBadge.textContent = online ? "Online" : "Offline (Queued)";
  syncStatusBadge.className = online ? "badge badge-success" : "badge badge-warning";
}
window.addEventListener("online", updateOnlineBadge);
window.addEventListener("offline", updateOnlineBadge);

function getDiscountState() {
  return {
    type: discountTypeSelect.value,
    value: Number(discountValueInput.value) || 0,
    currency: discountCurrSelect.value,
  };
}

function getCartTotals() {
  return computeCartTotals(cart, getDiscountState(), shopSettings);
}

function renderCategoryTabs() {
  const cats = [...new Set(products.filter((p) => p.active !== false).map((p) => p.category).filter(Boolean))].sort();
  const allCats = ["", ...cats];
  categoryTabs.innerHTML = allCats
    .map((c) => {
      const label = c || "All";
      const cls = c === activeCategory ? "cat-tab active" : "cat-tab";
      return `<button type="button" class="${cls}" data-cat="${c}">${label}</button>`;
    })
    .join("");

  categoryTabs.querySelectorAll(".cat-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeCategory = btn.dataset.cat;
      renderCategoryTabs();
      renderProducts();
    });
  });
}

function renderProducts() {
  const term = productSearchInput.value.trim().toLowerCase();
  const visible = products.filter((p) => {
    if (p.active === false) return false;
    if (activeCategory && (p.category || "") !== activeCategory) return false;
    if (term && !(p.name || "").toLowerCase().includes(term)) return false;
    return true;
  });

  if (visible.length === 0) {
    productGrid.innerHTML = `<p class="text-muted">No matching products.</p>`;
    return;
  }

  productGrid.innerHTML = visible
    .map((p) => {
      const { priceUSD, priceKHR } = resolveProductPrices(p, shopSettings);
      const isSoldOut = Boolean(p.soldOut);
      return `
        <button type="button" class="product-tile ${isSoldOut ? "sold-out" : ""}" data-id="${p.id}">
          <span class="product-tile-cat">${p.category || "Item"}${isSoldOut ? " · SOLD OUT" : ""}</span>
          <span class="product-tile-name">${p.name}</span>
          <span class="product-tile-price">${formatBoth(priceUSD, priceKHR, shopSettings.displayMode || "both")}</span>
        </button>
      `;
    })
    .join("");

  productGrid.querySelectorAll(".product-tile").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const prod = products.find((p) => p.id === btn.dataset.id);
      if (!prod) return;
      if (soldOutMode) {
        const nextVal = !Boolean(prod.soldOut);
        prod.soldOut = nextVal;
        renderProducts();
        await updateDoc(doc(db, "products", prod.id), { soldOut: nextVal });
        return;
      }
      if (prod.soldOut) return;
      addToCart(prod.id);
    });
  });
}

toggleSoldOutModeBtn.addEventListener("click", () => {
  soldOutMode = !soldOutMode;
  toggleSoldOutModeBtn.textContent = soldOutMode ? "Sold-Out Mode: ON" : "Sold-Out Mode: OFF";
  toggleSoldOutModeBtn.className = soldOutMode ? "btn btn-warning" : "btn btn-secondary";
});

function addToCart(productId) {
  const product = products.find((p) => p.id === productId);
  if (!product) return;

  if (!pendingSaleId) {
    pendingSaleId = doc(collection(db, "sales")).id;
  }

  const existing = cart.find((c) => c.productId === productId);
  if (existing) {
    existing.qty += 1;
    const lt = computeLineTotals(existing.unitPriceUSD, existing.unitPriceKHR, existing.qty);
    existing.lineTotalUSD = lt.lineTotalUSD;
    existing.lineTotalKHR = lt.lineTotalKHR;
  } else {
    cart.push(buildSaleLineSnapshot(product, 1, shopSettings));
  }
  renderCart();
}

function updateCartQty(productId, delta) {
  const idx = cart.findIndex((c) => c.productId === productId);
  if (idx === -1) return;
  cart[idx].qty += delta;
  if (cart[idx].qty <= 0) {
    cart.splice(idx, 1);
  } else {
    const lt = computeLineTotals(cart[idx].unitPriceUSD, cart[idx].unitPriceKHR, cart[idx].qty);
    cart[idx].lineTotalUSD = lt.lineTotalUSD;
    cart[idx].lineTotalKHR = lt.lineTotalKHR;
  }
  if (cart.length === 0) pendingSaleId = null;
  renderCart();
}

function renderCart() {
  const totals = getCartTotals();
  discountCurrGroup.classList.toggle("hidden", discountTypeSelect.value !== "fixed");

  if (cart.length === 0) {
    cartItemsContainer.innerHTML = `<p class="text-muted">Tap a product to add it to the cart.</p>`;
  } else {
    cartItemsContainer.innerHTML = cart
      .map(
        (item) => `
      <div class="cart-item-row">
        <div>
          <div style="font-weight: 600;">${item.name}</div>
          <div class="text-muted" style="font-size: 12px;">
            ${formatUSD(item.unitPriceUSD)} · ${formatKHR(item.unitPriceKHR)} × ${item.qty}
          </div>
        </div>
        <div class="qty-controls">
          <button type="button" class="btn btn-secondary btn-sm qty-dec-btn" data-id="${item.productId}">-</button>
          <span style="min-width: 24px; text-align: center;">${item.qty}</span>
          <button type="button" class="btn btn-secondary btn-sm qty-inc-btn" data-id="${item.productId}">+</button>
        </div>
      </div>
    `
      )
      .join("");

    cartItemsContainer.querySelectorAll(".qty-dec-btn").forEach((b) =>
      b.addEventListener("click", () => updateCartQty(b.dataset.id, -1))
    );
    cartItemsContainer.querySelectorAll(".qty-inc-btn").forEach((b) =>
      b.addEventListener("click", () => updateCartQty(b.dataset.id, 1))
    );
  }

  cartSubtotalText.textContent = formatBoth(totals.subtotalUSD, totals.subtotalKHR, "both");
  cartDiscountText.textContent = formatBoth(totals.discountUSD, totals.discountKHR, "both");
  cartTotalUsdText.textContent = formatUSD(totals.totalUSD);
  cartTotalKhrText.textContent = formatKHR(totals.totalKHR);
  openPayModalBtn.disabled = cart.length === 0 || totals.totalUSD <= 0;
}

clearCartBtn.addEventListener("click", () => {
  cart = [];
  pendingSaleId = null;
  discountTypeSelect.value = "none";
  discountValueInput.value = "0";
  renderCart();
});

[discountTypeSelect, discountValueInput, discountCurrSelect].forEach((el) => {
  el.addEventListener("input", renderCart);
  el.addEventListener("change", renderCart);
});

function switchPaymentTab(method) {
  paymentMethod = method;
  tabCashBtn.className = method === "cash" ? "btn btn-primary" : "btn btn-secondary";
  tabKhqrBtn.className = method === "khqr" ? "btn btn-primary" : "btn btn-secondary";
  cashPaySection.classList.toggle("hidden", method !== "cash");
  khqrPaySection.classList.toggle("hidden", method !== "khqr");
  updatePaymentModalCalculations();
}

function updatePaymentModalCalculations() {
  const totals = getCartTotals();
  payModalTotalBoth.textContent = formatBoth(totals.totalUSD, totals.totalKHR, "both");

  if (paymentMethod === "cash") {
    const res = computeCashPayment({
      totalUSD: totals.totalUSD,
      totalKHR: totals.totalKHR,
      receivedUSD: Number(receivedUsdInput.value) || 0,
      receivedKHR: Number(receivedKhrInput.value) || 0,
      changeCurrency: changeCurrSelect.value,
      khrRounding: shopSettings.khrRounding,
    });
    paidPercentText.textContent = `${res.paidPercent}%`;
    paidProgressBar.style.width = `${res.paidPercent}%`;
    remainingBothText.textContent = res.isPaid
      ? "Paid in full"
      : `Remaining: ${formatBoth(res.remainingUSD, res.remainingKHR, "both")}`;
    changeDueDisplay.textContent =
      res.changeCurrency === "USD" ? formatUSD(res.changeUSD) : formatKHR(res.changeKHR);
    completeCashSaleBtn.disabled = !res.isPaid || isSubmitting;
  } else {
    const curr = khqrCurrSelect.value;
    khqrExactAmount.textContent = curr === "USD" ? formatUSD(totals.totalUSD) : formatKHR(totals.totalKHR);
    if (shopSettings.khqrImageUrl) {
      khqrPreviewImg.src = shopSettings.khqrImageUrl;
      khqrPreviewImg.classList.remove("hidden");
    } else {
      khqrPreviewImg.classList.add("hidden");
    }
    completeKhqrSaleBtn.disabled = isSubmitting;
  }
}

openPayModalBtn.addEventListener("click", () => {
  payModalError.classList.add("hidden");
  if (!pendingSaleId) {
    pendingSaleId = doc(collection(db, "sales")).id;
  }
  receivedUsdInput.value = "0";
  receivedKhrInput.value = "0";
  changeCurrSelect.value = shopSettings.defaultPayCurrency || "KHR";
  khqrCurrSelect.value = shopSettings.defaultPayCurrency || "KHR";
  switchPaymentTab("cash");
  payModal.classList.remove("hidden");
});

closePayModalBtn.addEventListener("click", () => payModal.classList.add("hidden"));
tabCashBtn.addEventListener("click", () => switchPaymentTab("cash"));
tabKhqrBtn.addEventListener("click", () => switchPaymentTab("khqr"));

document.querySelectorAll(".quick-usd-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    receivedUsdInput.value = String((Number(receivedUsdInput.value) || 0) + Number(btn.dataset.amt));
    updatePaymentModalCalculations();
  });
});

document.querySelectorAll(".quick-khr-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    receivedKhrInput.value = String((Number(receivedKhrInput.value) || 0) + Number(btn.dataset.amt));
    updatePaymentModalCalculations();
  });
});

exactUsdBtn.addEventListener("click", () => {
  const totals = getCartTotals();
  receivedUsdInput.value = totals.totalUSD.toFixed(2);
  receivedKhrInput.value = "0";
  updatePaymentModalCalculations();
});

exactKhrBtn.addEventListener("click", () => {
  const totals = getCartTotals();
  receivedUsdInput.value = "0";
  receivedKhrInput.value = String(totals.totalKHR);
  updatePaymentModalCalculations();
});

[receivedUsdInput, receivedKhrInput, changeCurrSelect, khqrCurrSelect].forEach((el) => {
  el.addEventListener("input", updatePaymentModalCalculations);
  el.addEventListener("change", updatePaymentModalCalculations);
});

async function submitSale(method) {
  if (isSubmitting) return;
  isSubmitting = true;
  completeCashSaleBtn.disabled = true;
  completeKhqrSaleBtn.disabled = true;
  payModalError.classList.add("hidden");

  try {
    const totals = getCartTotals();
    const rate = shopSettings.exchangeRateKHR;
    const now = new Date();
    const dateStr = getLocalDateString(now);
    const hourKey = String(now.getHours()).padStart(2, "0");

    let payment;
    if (method === "cash") {
      const rUSD = Math.max(0, Number(receivedUsdInput.value) || 0);
      const rKHR = Math.max(0, Number(receivedKhrInput.value) || 0);
      const calc = computeCashPayment({
        totalUSD: totals.totalUSD,
        totalKHR: totals.totalKHR,
        receivedUSD: rUSD,
        receivedKHR: rKHR,
        changeCurrency: changeCurrSelect.value,
        khrRounding: shopSettings.khrRounding,
      });
      if (!calc.isPaid) throw new Error("Received amount is less than total.");
      payment = {
        method: "cash",
        receivedUSD: rUSD,
        receivedKHR: rKHR,
        changeUSD: calc.changeUSD,
        changeKHR: calc.changeKHR,
        khqrCurrency: null,
      };
    } else {
      const khqrCurr = khqrCurrSelect.value === "USD" ? "USD" : "KHR";
      payment = {
        method: "khqr",
        receivedUSD: khqrCurr === "USD" ? totals.totalUSD : 0,
        receivedKHR: khqrCurr === "KHR" ? totals.totalKHR : 0,
        changeUSD: 0,
        changeKHR: 0,
        khqrCurrency: khqrCurr,
      };
    }

    const saleId = pendingSaleId || doc(collection(db, "sales")).id;
    const batch = writeBatch(db);
    const saleRef = doc(db, "sales", saleId);

    let itemsSoldCount = 0;
    let totalCostUSD = 0;
    const productsSummaryUpdate = {};
    const categorySummaryUpdate = {};
    const stockDeductions = new Map();

    for (const item of cart) {
      itemsSoldCount += item.qty;
      totalCostUSD = roundUSD(totalCostUSD + (item.costSnapshotUSD || 0) * item.qty);

      if (item.productId) {
        productsSummaryUpdate[item.productId] = {
          name: item.name,
          category: item.category || "Other",
          qty: increment(item.qty),
          revenueUSD: increment(item.lineTotalUSD),
          revenueKHR: increment(item.lineTotalKHR),
        };
        const catKey = item.category || "Other";
        if (!categorySummaryUpdate[catKey]) {
          categorySummaryUpdate[catKey] = { qty: increment(0), revenueUSD: increment(0), revenueKHR: increment(0) };
        }
        categorySummaryUpdate[catKey].qty = increment(item.qty);
        categorySummaryUpdate[catKey].revenueUSD = increment(item.lineTotalUSD);
        categorySummaryUpdate[catKey].revenueKHR = increment(item.lineTotalKHR);

        const prodObj = products.find((p) => p.id === item.productId);
        if (prodObj?.trackStock) {
          batch.update(doc(db, "products", item.productId), {
            stockQty: increment(-item.qty),
          });
        }
        for (const r of prodObj?.recipe || []) {
          if (!r.stockItemId || !(r.qty > 0)) continue;
          const prev = stockDeductions.get(r.stockItemId) || 0;
          stockDeductions.set(r.stockItemId, prev + r.qty * item.qty);
        }
      }
    }

    // Deduct recipe stock items & record out_sale movements in the same batch
    for (const [stockItemId, deductQty] of stockDeductions.entries()) {
      const si = stockItemsMap.get(stockItemId);
      const currentQty = Number(si?.qty) || 0;
      const newQty = currentQty - deductQty;
      batch.update(doc(db, "stockItems", stockItemId), {
        qty: increment(-deductQty),
      });
      batch.set(doc(collection(db, "stockMovements")), {
        stockItemId,
        itemName: si?.name || stockItemId,
        type: "out_sale",
        delta: -deductQty,
        newQty,
        refId: saleId,
        reason: `Sale ${saleId}`,
        createdByUid: currentUser.uid,
        createdAt: serverTimestamp(),
      });
    }

    batch.set(saleRef, {
      date: dateStr,
      hour: hourKey,
      items: cart,
      itemsSoldCount,
      totalCostUSD,
      subtotalUSD: totals.subtotalUSD,
      subtotalKHR: totals.subtotalKHR,
      discountUSD: totals.discountUSD,
      discountKHR: totals.discountKHR,
      totalUSD: totals.totalUSD,
      totalKHR: totals.totalKHR,
      exchangeRate: rate,
      payment,
      status: "completed",
      cashierUid: currentUser.uid,
      cashierName: currentUser.name,
      createdAt: serverTimestamp(),
    });

    const summaryRef = doc(db, "dailySummary", dateStr);
    const cashUsdInc = method === "cash" ? totals.totalUSD : 0;
    const cashKhrInc = method === "cash" ? totals.totalKHR : 0;
    const khqrUsdInc = method === "khqr" && payment.khqrCurrency === "USD" ? totals.totalUSD : 0;
    const khqrKhrInc = method === "khqr" && payment.khqrCurrency === "KHR" ? totals.totalKHR : 0;
    const cashInUsd = method === "cash" ? payment.receivedUSD : 0;
    const cashInKhr = method === "cash" ? payment.receivedKHR : 0;
    const changeOutUsd = method === "cash" ? payment.changeUSD : 0;
    const changeOutKhr = method === "cash" ? payment.changeKHR : 0;

    batch.set(
      summaryRef,
      {
        date: dateStr,
        saleCount: increment(1),
        itemsSold: increment(itemsSoldCount),
        totalCostUSD: increment(totalCostUSD),
        totalUSD: increment(totals.totalUSD),
        totalKHR: increment(totals.totalKHR),
        byPayment: {
          cash: { usd: increment(cashUsdInc), khr: increment(cashKhrInc) },
          khqr: { usd: increment(khqrUsdInc), khr: increment(khqrKhrInc) },
        },
        byHour: {
          [hourKey]: {
            count: increment(1),
            usd: increment(totals.totalUSD),
            khr: increment(totals.totalKHR),
          },
        },
        byCategory: categorySummaryUpdate,
        cashIn: { usd: increment(cashInUsd), khr: increment(cashInKhr) },
        cashChangeOut: { usd: increment(changeOutUsd), khr: increment(changeOutKhr) },
        netCashExpected: {
          usd: increment(cashInUsd - changeOutUsd),
          khr: increment(cashInKhr - changeOutKhr),
        },
        products: productsSummaryUpdate,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    await batch.commit();

    cart = [];
    pendingSaleId = null;
    discountTypeSelect.value = "none";
    discountValueInput.value = "0";
    payModal.classList.add("hidden");
    renderCart();
    await Promise.all([loadProducts(), loadStockAlerts()]);
  } catch (err) {
    payModalError.textContent = `Failed to save sale: ${err.message}`;
    payModalError.classList.remove("hidden");
  } finally {
    isSubmitting = false;
    updatePaymentModalCalculations();
  }
}

completeCashSaleBtn.addEventListener("click", () => submitSale("cash"));
completeKhqrSaleBtn.addEventListener("click", () => submitSale("khqr"));

async function voidOrUndoSale(sale, isSelfUndo) {
  let reason = "Staff 10-min self undo";
  if (!isSelfUndo) {
    if (!["admin", "manager"].includes(currentUser.role)) return;
    const promptVal = prompt(`Void sale (${formatBoth(sale.totalUSD, sale.totalKHR)})? Enter reason:`);
    if (!promptVal || !promptVal.trim()) return;
    reason = promptVal.trim();
  } else if (!confirm("Undo your last sale?")) {
    return;
  }

  const batch = writeBatch(db);
  batch.update(doc(db, "sales", sale.id), {
    status: "voided",
    voidReason: reason,
    voidedByUid: currentUser.uid,
    voidedAt: serverTimestamp(),
  });

  const p = sale.payment || {};
  const isCash = p.method === "cash";
  const cashUsdDec = isCash ? -sale.totalUSD : 0;
  const cashKhrDec = isCash ? -sale.totalKHR : 0;
  const khqrUsdDec = !isCash && p.khqrCurrency === "USD" ? -sale.totalUSD : 0;
  const khqrKhrDec = !isCash && p.khqrCurrency === "KHR" ? -sale.totalKHR : 0;
  const cashInUsd = isCash ? -(p.receivedUSD || 0) : 0;
  const cashInKhr = isCash ? -(p.receivedKHR || 0) : 0;
  const changeOutUsd = isCash ? -(p.changeUSD || 0) : 0;
  const changeOutKhr = isCash ? -(p.changeKHR || 0) : 0;

  let itemsSoldDec = 0;
  let totalCostDec = 0;
  const productsDec = {};
  const categoryDec = {};
  const stockReversals = new Map();

  for (const item of sale.items || []) {
    itemsSoldDec += item.qty || 0;
    totalCostDec = roundUSD(totalCostDec + (item.costSnapshotUSD || 0) * (item.qty || 0));
    if (!item.productId) continue;
    productsDec[item.productId] = {
      qty: increment(-(item.qty || 0)),
      revenueUSD: increment(-(item.lineTotalUSD || 0)),
      revenueKHR: increment(-(item.lineTotalKHR || 0)),
    };
    const catKey = item.category || "Other";
    categoryDec[catKey] = {
      qty: increment(-(item.qty || 0)),
      revenueUSD: increment(-(item.lineTotalUSD || 0)),
      revenueKHR: increment(-(item.lineTotalKHR || 0)),
    };

    const prodObj = products.find((pr) => pr.id === item.productId);
    if (prodObj?.trackStock) {
      batch.update(doc(db, "products", item.productId), {
        stockQty: increment(item.qty || 0),
      });
    }
    for (const r of prodObj?.recipe || []) {
      if (!r.stockItemId || !(r.qty > 0)) continue;
      const prev = stockReversals.get(r.stockItemId) || 0;
      stockReversals.set(r.stockItemId, prev + r.qty * (item.qty || 0));
    }
  }

  for (const [stockItemId, addQty] of stockReversals.entries()) {
    const si = stockItemsMap.get(stockItemId);
    const newQty = (Number(si?.qty) || 0) + addQty;
    batch.update(doc(db, "stockItems", stockItemId), {
      qty: increment(addQty),
    });
    batch.set(doc(collection(db, "stockMovements")), {
      stockItemId,
      itemName: si?.name || stockItemId,
      type: "in_void",
      delta: addQty,
      newQty,
      refId: sale.id,
      reason: `Void ${sale.id}: ${reason}`,
      createdByUid: currentUser.uid,
      createdAt: serverTimestamp(),
    });
  }

  const hourUpdate = sale.hour
    ? {
        [sale.hour]: {
          count: increment(-1),
          usd: increment(-sale.totalUSD),
          khr: increment(-sale.totalKHR),
        },
      }
    : {};

  batch.set(
    doc(db, "dailySummary", sale.date),
    {
      saleCount: increment(-1),
      voidCount: increment(1),
      voidedUSD: increment(sale.totalUSD),
      voidedKHR: increment(sale.totalKHR),
      itemsSold: increment(-itemsSoldDec),
      totalCostUSD: increment(-totalCostDec),
      totalUSD: increment(-sale.totalUSD),
      totalKHR: increment(-sale.totalKHR),
      byPayment: {
        cash: { usd: increment(cashUsdDec), khr: increment(cashKhrDec) },
        khqr: { usd: increment(khqrUsdDec), khr: increment(khqrKhrDec) },
      },
      byHour: hourUpdate,
      byCategory: categoryDec,
      cashIn: { usd: increment(cashInUsd), khr: increment(cashInKhr) },
      cashChangeOut: { usd: increment(changeOutUsd), khr: increment(changeOutKhr) },
      netCashExpected: {
        usd: increment(cashInUsd - changeOutUsd),
        khr: increment(cashInKhr - changeOutKhr),
      },
      products: productsDec,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  await batch.commit();
  await loadStockAlerts();
}

async function loadProducts() {
  const snap = await getDocs(query(collection(db, "products"), limit(200)));
  products = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  renderCategoryTabs();
  renderProducts();
}

async function loadStockAlerts() {
  const snap = await getDocs(query(collection(db, "stockItems"), limit(200)));
  stockItemsMap = new Map();
  let lowCount = 0;
  for (const d of snap.docs) {
    const data = { id: d.id, ...d.data() };
    stockItemsMap.set(d.id, data);
    const st = computeStockStatus(data.qty, data.minQty);
    if (st.status !== "ok") lowCount++;
  }
  lowStockBadge.textContent = `Low Stock: ${lowCount}`;
  lowStockBadge.classList.toggle("hidden", lowCount === 0);
}

function subscribeTodaySummary() {
  const today = getLocalDateString(new Date());
  onSnapshot(doc(db, "dailySummary", today), (snap) => {
    const d = snap.exists() ? snap.data() : {};
    todayTotalText.textContent = formatBoth(d.totalUSD || 0, d.totalKHR || 0, shopSettings.displayMode || "both");
    todayOrdersText.textContent = `(${d.saleCount || 0} orders)`;
    const top3 = Object.values(d.products || {})
      .filter((p) => (p.qty || 0) > 0)
      .sort((a, b) => (b.qty || 0) - (a.qty || 0))
      .slice(0, 3)
      .map((p) => `${p.name} (${p.qty})`);
    todayTop3Text.textContent = top3.length ? `Top: ${top3.join(", ")}` : "Top: —";
  });
}

function subscribeTodaySales() {
  const today = getLocalDateString(new Date());
  const isMgr = ["admin", "manager"].includes(currentUser.role);
  const q = isMgr
    ? query(collection(db, "sales"), where("date", "==", today), orderBy("createdAt", "desc"), limit(50))
    : query(
        collection(db, "sales"),
        where("cashierUid", "==", currentUser.uid),
        where("date", "==", today),
        orderBy("createdAt", "desc"),
        limit(20)
      );

  onSnapshot(q, (snap) => {
    let pendingCount = 0;
    const rows = snap.docs.map((d) => {
      if (d.metadata.hasPendingWrites) pendingCount++;
      return { id: d.id, ...d.data() };
    });

    pendingSyncBadge.textContent = `Pending: ${pendingCount}`;
    pendingSyncBadge.classList.toggle("hidden", pendingCount === 0);

    if (rows.length === 0) {
      todaySalesBody.innerHTML = `<tr><td colspan="7" class="text-muted">No sales recorded today.</td></tr>`;
      return;
    }

    const nowMs = Date.now();
    const firstOwnCompleted = rows.find((r) => r.cashierUid === currentUser.uid && r.status === "completed");

    todaySalesBody.innerHTML = rows
      .map((s) => {
        const itemsText = (s.items || []).map((i) => `${i.qty}× ${i.name}`).join(", ");
        const methodText = s.payment?.method === "khqr"
          ? `KHQR (${s.payment?.khqrCurrency || "KHR"})`
          : "Cash";
        const statusBadge = s.status === "voided"
          ? `<span class="badge badge-danger">Voided</span>`
          : `<span class="badge badge-success">Completed</span>`;

        const createdMs = typeof s.createdAt?.toMillis === "function" ? s.createdAt.toMillis() : nowMs;
        const within10Min = (nowMs - createdMs) <= 10 * 60 * 1000;
        const canSelfUndo = firstOwnCompleted?.id === s.id && within10Min;

        let actionHtml = "—";
        if (s.status === "completed") {
          if (isMgr) {
            actionHtml = `<button type="button" class="btn btn-danger btn-sm void-sale-btn" data-id="${s.id}">Void</button>`;
          } else if (canSelfUndo) {
            actionHtml = `<button type="button" class="btn btn-warning btn-sm undo-sale-btn" data-id="${s.id}">Undo</button>`;
          }
        }

        return `
          <tr>
            <td>${formatTime(s.createdAt)}</td>
            <td>${itemsText}</td>
            <td>${methodText}</td>
            <td>${formatBoth(s.totalUSD, s.totalKHR, "both")}</td>
            <td>${s.exchangeRate || 4100}</td>
            <td>${statusBadge}</td>
            <td>${actionHtml}</td>
          </tr>
        `;
      })
      .join("");

    todaySalesBody.querySelectorAll(".void-sale-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sale = rows.find((x) => x.id === btn.dataset.id);
        if (sale) voidOrUndoSale(sale, false);
      });
    });
    todaySalesBody.querySelectorAll(".undo-sale-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sale = rows.find((x) => x.id === btn.dataset.id);
        if (sale) voidOrUndoSale(sale, true);
      });
    });
  });
}

productSearchInput.addEventListener("input", renderProducts);
refreshSalesBtn.addEventListener("click", () => {
  loadProducts();
  loadStockAlerts();
});

requireRoleGuard("sell.html", async (profile) => {
  currentUser = profile;
  updateOnlineBadge();
  shopSettings = await loadShopSettings();
  headerSub.textContent = `${profile.name} · Rate: ${formatKHR(shopSettings.exchangeRateKHR)} / $1`;
  await Promise.all([loadProducts(), loadStockAlerts()]);
  subscribeTodaySummary();
  subscribeTodaySales();
  renderCart();
  loadingSection.classList.add("hidden");
  mainSection.classList.remove("hidden");
});
