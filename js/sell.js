import {
  db,
  doc,
  collection,
  query,
  where,
  getDocs,
  writeBatch,
  increment,
  serverTimestamp,
  loadShopSettings,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { getLocalDateString, formatTime } from "./deduction.js";
import {
  DEFAULT_SHOP_SETTINGS,
  resolveProductPrices,
  buildSaleLineSnapshot,
  computeCartTotals,
  computeCashPayment,
  formatUSD,
  formatKHR,
  formatBoth,
} from "./money.js";

const loadingSection = document.getElementById("loadingSection");
const mainSection = document.getElementById("mainSection");
const headerSub = document.getElementById("headerSub");

const productSearchInput = document.getElementById("productSearchInput");
const categoryFilterSelect = document.getElementById("categoryFilterSelect");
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
let cart = []; // array of sale line snapshots
let paymentMethod = "cash";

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

function renderProducts() {
  const term = productSearchInput.value.trim().toLowerCase();
  const cat = categoryFilterSelect.value;

  const visible = products.filter((p) => {
    if (p.active === false) return false;
    if (cat && (p.category || "") !== cat) return false;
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
      return `
        <button type="button" class="product-tile" data-id="${p.id}">
          <span class="product-tile-cat">${p.category || "Item"}</span>
          <span class="product-tile-name">${p.name}</span>
          <span class="product-tile-price">${formatBoth(priceUSD, priceKHR, "both")}</span>
        </button>
      `;
    })
    .join("");

  productGrid.querySelectorAll(".product-tile").forEach((btn) => {
    btn.addEventListener("click", () => addToCart(btn.dataset.id));
  });
}

function addToCart(productId) {
  const product = products.find((p) => p.id === productId);
  if (!product) return;

  const existing = cart.find((c) => c.productId === productId);
  if (existing) {
    existing.qty += 1;
    existing.lineTotalUSD = Math.round(existing.unitPriceUSD * existing.qty * 100) / 100;
    existing.lineTotalKHR = existing.unitPriceKHR * existing.qty;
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
    cart[idx].lineTotalUSD = Math.round(cart[idx].unitPriceUSD * cart[idx].qty * 100) / 100;
    cart[idx].lineTotalKHR = cart[idx].unitPriceKHR * cart[idx].qty;
  }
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
          <span style="min-width: 20px; text-align: center;">${item.qty}</span>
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
    completeCashSaleBtn.disabled = !res.isPaid;
  } else {
    const curr = khqrCurrSelect.value;
    khqrExactAmount.textContent = curr === "USD" ? formatUSD(totals.totalUSD) : formatKHR(totals.totalKHR);
    if (shopSettings.khqrImageUrl) {
      khqrPreviewImg.src = shopSettings.khqrImageUrl;
      khqrPreviewImg.classList.remove("hidden");
    } else {
      khqrPreviewImg.classList.add("hidden");
    }
  }
}

openPayModalBtn.addEventListener("click", () => {
  payModalError.classList.add("hidden");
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
  payModalError.classList.add("hidden");
  const totals = getCartTotals();
  const rate = shopSettings.exchangeRateKHR;
  const dateStr = getLocalDateString(new Date());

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
    if (!calc.isPaid) {
      payModalError.textContent = "Received amount is less than total.";
      payModalError.classList.remove("hidden");
      return;
    }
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

  try {
    const batch = writeBatch(db);
    const saleRef = doc(collection(db, "sales"));
    batch.set(saleRef, {
      date: dateStr,
      items: cart,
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

    // Update dailySummary/{YYYY-MM-DD} atomically in the same batch
    const summaryRef = doc(db, "dailySummary", dateStr);
    const cashUsdInc = method === "cash" ? totals.totalUSD : 0;
    const cashKhrInc = method === "cash" ? totals.totalKHR : 0;
    const khqrUsdInc = method === "khqr" && payment.khqrCurrency === "USD" ? totals.totalUSD : 0;
    const khqrKhrInc = method === "khqr" && payment.khqrCurrency === "KHR" ? totals.totalKHR : 0;

    const cashInUsd = method === "cash" ? payment.receivedUSD : 0;
    const cashInKhr = method === "cash" ? payment.receivedKHR : 0;
    const changeOutUsd = method === "cash" ? payment.changeUSD : 0;
    const changeOutKhr = method === "cash" ? payment.changeKHR : 0;

    const productsSummaryUpdate = {};
    for (const item of cart) {
      if (!item.productId) continue;
      productsSummaryUpdate[item.productId] = {
        name: item.name,
        qty: increment(item.qty),
        revenueUSD: increment(item.lineTotalUSD),
        revenueKHR: increment(item.lineTotalKHR),
      };
      const prodObj = products.find((p) => p.id === item.productId);
      if (prodObj?.trackStock) {
        batch.update(doc(db, "products", item.productId), {
          stockQty: increment(-item.qty),
        });
      }
    }

    batch.set(
      summaryRef,
      {
        date: dateStr,
        saleCount: increment(1),
        totalUSD: increment(totals.totalUSD),
        totalKHR: increment(totals.totalKHR),
        byPayment: {
          cash: { usd: increment(cashUsdInc), khr: increment(cashKhrInc) },
          khqr: { usd: increment(khqrUsdInc), khr: increment(khqrKhrInc) },
        },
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
    discountTypeSelect.value = "none";
    discountValueInput.value = "0";
    payModal.classList.add("hidden");
    renderCart();
    await Promise.all([loadTodaySales(), loadProducts()]);
  } catch (err) {
    payModalError.textContent = `Failed to save sale: ${err.message}`;
    payModalError.classList.remove("hidden");
  }
}

completeCashSaleBtn.addEventListener("click", () => submitSale("cash"));
completeKhqrSaleBtn.addEventListener("click", () => submitSale("khqr"));

async function voidSale(sale) {
  if (!["admin", "manager"].includes(currentUser.role)) return;
  const reason = prompt(`Void sale (${formatBoth(sale.totalUSD, sale.totalKHR)})? Enter reason:`);
  if (!reason || !reason.trim()) return;

  const batch = writeBatch(db);
  batch.update(doc(db, "sales", sale.id), {
    status: "voided",
    voidReason: reason.trim(),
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

  const productsDec = {};
  for (const item of sale.items || []) {
    if (!item.productId) continue;
    productsDec[item.productId] = {
      qty: increment(-item.qty),
      revenueUSD: increment(-(item.lineTotalUSD || 0)),
      revenueKHR: increment(-(item.lineTotalKHR || 0)),
    };
  }

  batch.set(
    doc(db, "dailySummary", sale.date),
    {
      saleCount: increment(-1),
      totalUSD: increment(-sale.totalUSD),
      totalKHR: increment(-sale.totalKHR),
      byPayment: {
        cash: { usd: increment(cashUsdDec), khr: increment(cashKhrDec) },
        khqr: { usd: increment(khqrUsdDec), khr: increment(khqrKhrDec) },
      },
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
  await loadTodaySales();
}

async function loadProducts() {
  const snap = await getDocs(collection(db, "products"));
  products = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

  const cats = [...new Set(products.map((p) => p.category).filter(Boolean))].sort();
  const prevCat = categoryFilterSelect.value;
  categoryFilterSelect.innerHTML = `<option value="">All Categories</option>` +
    cats.map((c) => `<option value="${c}">${c}</option>`).join("");
  categoryFilterSelect.value = prevCat;
  renderProducts();
}

async function loadTodaySales() {
  const today = getLocalDateString(new Date());
  const snap = await getDocs(query(collection(db, "sales"), where("date", "==", today)));
  const rows = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => {
      const ta = a.createdAt?.seconds || 0;
      const tb = b.createdAt?.seconds || 0;
      return tb - ta;
    });

  if (rows.length === 0) {
    todaySalesBody.innerHTML = `<tr><td colspan="7" class="text-muted">No sales recorded today.</td></tr>`;
    return;
  }

  const canVoid = ["admin", "manager"].includes(currentUser.role);
  todaySalesBody.innerHTML = rows
    .map((s) => {
      const itemsText = (s.items || []).map((i) => `${i.qty}× ${i.name}`).join(", ");
      const methodText = s.payment?.method === "khqr"
        ? `KHQR (${s.payment?.khqrCurrency || "KHR"})`
        : "Cash";
      const statusBadge = s.status === "voided"
        ? `<span class="badge badge-danger">Voided</span>`
        : `<span class="badge badge-success">Completed</span>`;
      const actionHtml = canVoid && s.status === "completed"
        ? `<button type="button" class="btn btn-danger btn-sm void-sale-btn" data-id="${s.id}">Void</button>`
        : "—";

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
      if (sale) voidSale(sale);
    });
  });
}

productSearchInput.addEventListener("input", renderProducts);
categoryFilterSelect.addEventListener("change", renderProducts);
refreshSalesBtn.addEventListener("click", loadTodaySales);

requireRoleGuard("sell.html", async (profile) => {
  currentUser = profile;
  shopSettings = await loadShopSettings();
  headerSub.textContent = `${profile.name} · Rate: ${formatKHR(shopSettings.exchangeRateKHR)} / $1`;
  await Promise.all([loadProducts(), loadTodaySales()]);
  renderCart();
  loadingSection.classList.add("hidden");
  mainSection.classList.remove("hidden");
});
