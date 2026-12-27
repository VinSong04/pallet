/**
 * Shared Dual-Currency (USD + KHR) Money & Rounding Module.
 * Single source of truth for all conversions, rounding, cart totals,
 * mixed cash payments, change calculation, day-close diffs, and formatting.
 */

export const DEFAULT_EXPENSE_CATEGORIES = [
  "Ice",
  "Fuel/Gas",
  "Supplies (cups, bags, tissue)",
  "Cleaning",
  "Transport",
  "Utilities",
  "Other",
];

export const DEFAULT_SHOP_SETTINGS = {
  exchangeRateKHR: 4100,
  khrRounding: 100,
  displayMode: "both", // "both" | "usd" | "khr"
  defaultPayCurrency: "KHR", // "USD" | "KHR"
  khqrImageUrl: "",
  expenseCategories: [...DEFAULT_EXPENSE_CATEGORIES],
  expenseReviewThresholdUSD: 20,
  updatedAt: null,
};

export const KHR_ROUNDING_OPTIONS = [100, 500, 1000];

/**
 * Round USD to 2 decimal places (cents).
 */
export function roundUSD(amount) {
  const n = Number(amount) || 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Round KHR to nearest khrRounding unit (100, 500, or 1000; default 100).
 */
export function roundKHR(amount, rounding = 100) {
  const n = Number(amount) || 0;
  const step = Number(rounding) > 0 ? Number(rounding) : 100;
  return Math.round(n / step) * step;
}

/**
 * Convert USD to KHR using the given exchange rate and rounding step.
 */
export function usdToKhr(usd, rate = DEFAULT_SHOP_SETTINGS.exchangeRateKHR, rounding = DEFAULT_SHOP_SETTINGS.khrRounding) {
  const r = Number(rate) > 0 ? Number(rate) : DEFAULT_SHOP_SETTINGS.exchangeRateKHR;
  return roundKHR((Number(usd) || 0) * r, rounding);
}

/**
 * Convert KHR to USD (rounded to cents) using the given exchange rate.
 */
export function khrToUsd(khr, rate = DEFAULT_SHOP_SETTINGS.exchangeRateKHR) {
  const r = Number(rate) > 0 ? Number(rate) : DEFAULT_SHOP_SETTINGS.exchangeRateKHR;
  return roundUSD((Number(khr) || 0) / r);
}

/**
 * Resolve effective USD and KHR prices for a product given shop settings.
 * - priceUSD is canonical; if missing and priceKHR > 0, derives from priceKHR.
 * - priceKHR uses optional override if > 0; otherwise computes priceUSD * rate rounded to khrRounding.
 */
export function resolveProductPrices(product = {}, settings = DEFAULT_SHOP_SETTINGS) {
  const rate = Number(settings?.exchangeRateKHR) > 0 ? Number(settings.exchangeRateKHR) : DEFAULT_SHOP_SETTINGS.exchangeRateKHR;
  const rounding = Number(settings?.khrRounding) > 0 ? Number(settings.khrRounding) : DEFAULT_SHOP_SETTINGS.khrRounding;

  const rawUSD = Number(product.priceUSD);
  const rawKHR = Number(product.priceKHR);
  const hasOverrideKHR = product.priceKHR !== null && product.priceKHR !== undefined && product.priceKHR !== "" && Number.isFinite(rawKHR) && rawKHR > 0;

  let priceUSD = Number.isFinite(rawUSD) && rawUSD >= 0 ? roundUSD(rawUSD) : 0;
  if (priceUSD === 0 && hasOverrideKHR) {
    priceUSD = khrToUsd(rawKHR, rate);
  }

  const priceKHR = hasOverrideKHR ? Math.round(rawKHR) : usdToKhr(priceUSD, rate, rounding);

  return {
    priceUSD,
    priceKHR,
    isKhrOverridden: hasOverrideKHR,
  };
}

/**
 * Create an immutable sale line snapshot from a product and quantity.
 */
export function buildSaleLineSnapshot(product, qty, settings = DEFAULT_SHOP_SETTINGS) {
  const { priceUSD, priceKHR } = resolveProductPrices(product, settings);
  const cleanQty = Math.max(1, Math.floor(Number(qty) || 1));
  return {
    productId: product.id || "",
    name: product.name || "Item",
    category: product.category || "",
    qty: cleanQty,
    unitPriceUSD: priceUSD,
    unitPriceKHR: priceKHR,
    costSnapshotUSD: roundUSD(Number(product.costUSD) || 0),
    lineTotalUSD: roundUSD(priceUSD * cleanQty),
    lineTotalKHR: priceKHR * cleanQty,
  };
}

/**
 * Compute cart subtotals, proportional discounts, and final totals in both USD and KHR.
 * Discount: { type: "none" | "percent" | "fixed", value: number, currency?: "USD" | "KHR" }
 */
export function computeCartTotals(items = [], discount = { type: "none", value: 0, currency: "USD" }, settings = DEFAULT_SHOP_SETTINGS) {
  const rounding = Number(settings?.khrRounding) > 0 ? Number(settings.khrRounding) : DEFAULT_SHOP_SETTINGS.khrRounding;

  let rawSubUSD = 0;
  let rawSubKHR = 0;
  for (const item of items) {
    const qty = Math.max(0, Number(item.qty) || 0);
    rawSubUSD += (Number(item.unitPriceUSD) || 0) * qty;
    rawSubKHR += (Number(item.unitPriceKHR) || 0) * qty;
  }

  const subtotalUSD = roundUSD(rawSubUSD);
  const subtotalKHR = roundKHR(rawSubKHR, rounding);

  let discountUSD = 0;
  let discountKHR = 0;
  const dType = discount?.type || "none";
  const dVal = Math.max(0, Number(discount?.value) || 0);
  const dCurr = discount?.currency === "KHR" ? "KHR" : "USD";

  if (dType === "percent" && dVal > 0 && subtotalUSD > 0) {
    const pct = Math.min(100, dVal) / 100;
    discountUSD = roundUSD(subtotalUSD * pct);
    discountKHR = roundKHR(subtotalKHR * pct, rounding);
  } else if (dType === "fixed" && dVal > 0) {
    if (dCurr === "KHR" && subtotalKHR > 0) {
      discountKHR = Math.min(subtotalKHR, roundKHR(dVal, rounding));
      const frac = subtotalKHR > 0 ? discountKHR / subtotalKHR : 0;
      discountUSD = roundUSD(subtotalUSD * frac);
    } else if (subtotalUSD > 0) {
      discountUSD = Math.min(subtotalUSD, roundUSD(dVal));
      const frac = subtotalUSD > 0 ? discountUSD / subtotalUSD : 0;
      discountKHR = roundKHR(subtotalKHR * frac, rounding);
    }
  }

  const totalUSD = roundUSD(Math.max(0, subtotalUSD - discountUSD));
  const totalKHR = roundKHR(Math.max(0, subtotalKHR - discountKHR), rounding);

  return {
    subtotalUSD,
    subtotalKHR,
    discountUSD,
    discountKHR,
    totalUSD,
    totalKHR,
  };
}

/**
 * Evaluate a mixed USD + KHR cash payment and compute remaining & change.
 * paidFraction = receivedUSD/totalUSD + receivedKHR/totalKHR.
 * Allowed to complete when paidFraction >= 1 - tolerance (1 KHR rounding unit).
 */
export function computeCashPayment({
  totalUSD = 0,
  totalKHR = 0,
  receivedUSD = 0,
  receivedKHR = 0,
  changeCurrency = "KHR",
  khrRounding = DEFAULT_SHOP_SETTINGS.khrRounding,
}) {
  const tUSD = Math.max(0, Number(totalUSD) || 0);
  const tKHR = Math.max(0, Number(totalKHR) || 0);
  const rUSD = Math.max(0, Number(receivedUSD) || 0);
  const rKHR = Math.max(0, Number(receivedKHR) || 0);
  const rounding = Number(khrRounding) > 0 ? Number(khrRounding) : DEFAULT_SHOP_SETTINGS.khrRounding;

  if (tUSD === 0 && tKHR === 0) {
    return {
      paidFraction: 1,
      paidPercent: 100,
      isPaid: true,
      remainingUSD: 0,
      remainingKHR: 0,
      changeUSD: 0,
      changeKHR: 0,
      changeCurrency: changeCurrency === "USD" ? "USD" : "KHR",
    };
  }

  const fracUSD = tUSD > 0 ? rUSD / tUSD : 0;
  const fracKHR = tKHR > 0 ? rKHR / tKHR : 0;
  const paidFraction = fracUSD + fracKHR;

  // Tolerance of one KHR rounding unit
  const tolerance = tKHR > 0 ? rounding / tKHR : 0.005;
  const isPaid = paidFraction >= 1 - tolerance;

  const remainingFraction = Math.max(0, 1 - paidFraction);
  const remainingUSD = isPaid ? 0 : roundUSD(tUSD * remainingFraction);
  const remainingKHR = isPaid ? 0 : roundKHR(tKHR * remainingFraction, rounding);

  const overFraction = Math.max(0, paidFraction - 1);
  const chosenChangeCurr = changeCurrency === "USD" ? "USD" : "KHR";

  let changeUSD = 0;
  let changeKHR = 0;
  if (isPaid && overFraction > 0) {
    if (chosenChangeCurr === "USD") {
      changeUSD = roundUSD(tUSD * overFraction);
    } else {
      changeKHR = roundKHR(tKHR * overFraction, rounding);
    }
  }

  return {
    paidFraction,
    paidPercent: Math.min(100, Math.round(paidFraction * 1000) / 10),
    isPaid,
    remainingUSD,
    remainingKHR,
    changeUSD,
    changeKHR,
    changeCurrency: chosenChangeCurr,
  };
}

/**
 * Compute Day Close expected cash per currency, factoring in:
 * opening float + net cash sales (received - change) - drawer expenses - drawer Stock IN purchases.
 * Note:
 * - Rejected expenses with paidFrom === "drawer" STILL reduce expected cash (cash actually left the drawer).
 * - Voided expenses are excluded.
 * - Expenses/purchases with paidFrom === "other" do not affect drawer cash.
 */
export function computeExpectedCash({
  openingUSD = 0,
  openingKHR = 0,
  netCashSalesUSD = 0,
  netCashSalesKHR = 0,
  expenses = [],
  purchases = [],
} = {}) {
  let drawerExpensesUSD = 0;
  let drawerExpensesKHR = 0;

  for (const exp of expenses) {
    if (!exp || exp.status === "voided") continue;
    if (exp.paidFrom !== "drawer") continue;
    const amt = Number(exp.amount) || 0;
    if (exp.currency === "KHR") {
      drawerExpensesKHR += Math.round(amt);
    } else {
      drawerExpensesUSD = roundUSD(drawerExpensesUSD + amt);
    }
  }

  let drawerPurchasesUSD = 0;
  let drawerPurchasesKHR = 0;

  for (const pur of purchases) {
    if (!pur) continue;
    const paidFrom = pur.paidFrom || "drawer";
    if (paidFrom !== "drawer") continue;
    const amt = Number(pur.amount) || 0;
    if (pur.currency === "KHR") {
      drawerPurchasesKHR += Math.round(amt);
    } else {
      drawerPurchasesUSD = roundUSD(drawerPurchasesUSD + amt);
    }
  }

  const netCashMovementUSD = roundUSD(netCashSalesUSD - drawerExpensesUSD - drawerPurchasesUSD);
  const netCashMovementKHR = Math.round(netCashSalesKHR - drawerExpensesKHR - drawerPurchasesKHR);

  const expectedUSD = roundUSD((Number(openingUSD) || 0) + netCashMovementUSD);
  const expectedKHR = Math.round((Number(openingKHR) || 0) + netCashMovementKHR);

  return {
    expectedUSD,
    expectedKHR,
    drawerExpensesUSD: roundUSD(drawerExpensesUSD),
    drawerExpensesKHR: Math.round(drawerExpensesKHR),
    drawerPurchasesUSD: roundUSD(drawerPurchasesUSD),
    drawerPurchasesKHR: Math.round(drawerPurchasesKHR),
    netCashMovementUSD,
    netCashMovementKHR,
  };
}

/**
 * Compute Day Close cash differences per currency and optional combined USD difference.
 */
export function computeDayCloseDiff({
  expectedUSD = 0,
  expectedKHR = 0,
  countedUSD = 0,
  countedKHR = 0,
  rate = DEFAULT_SHOP_SETTINGS.exchangeRateKHR,
}) {
  const r = Number(rate) > 0 ? Number(rate) : DEFAULT_SHOP_SETTINGS.exchangeRateKHR;
  const diffUSD = roundUSD((Number(countedUSD) || 0) - (Number(expectedUSD) || 0));
  const diffKHR = Math.round((Number(countedKHR) || 0) - (Number(expectedKHR) || 0));
  const combinedDiffUSD = roundUSD(diffUSD + diffKHR / r);
  return {
    diffUSD,
    diffKHR,
    combinedDiffUSD,
  };
}

/**
 * Compute line totals for a given quantity using money module rounding.
 */
export function computeLineTotals(unitPriceUSD, unitPriceKHR, qty) {
  const cleanQty = Math.max(0, Math.floor(Number(qty) || 0));
  return {
    lineTotalUSD: roundUSD((Number(unitPriceUSD) || 0) * cleanQty),
    lineTotalKHR: Math.round((Number(unitPriceKHR) || 0) * cleanQty),
  };
}

/**
 * Determine stock status: "out" (<= 0, flagged if negative), "low" (<= minQty), or "ok".
 */
export function computeStockStatus(qty, minQty = 0) {
  const q = Number(qty) || 0;
  const m = Number(minQty) || 0;
  if (q <= 0) return { status: "out", isNegative: q < 0, label: q < 0 ? "Out (Neg)" : "Out" };
  if (q <= m) return { status: "low", isNegative: false, label: "Low" };
  return { status: "ok", isNegative: false, label: "OK" };
}

/**
 * Format USD currency string, e.g. "$2.50" or "-$1.25".
 */
export function formatUSD(amount) {
  const n = roundUSD(amount);
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toFixed(2)}`;
}

/**
 * Format KHR currency string, e.g. "10,000៛" or "-5,000៛".
 */
export function formatKHR(amount) {
  const n = Math.round(Number(amount) || 0);
  const sign = n < 0 ? "-" : "";
  return `${sign}${Math.abs(n).toLocaleString("en-US")}៛`;
}

/**
 * Format dual currency string respecting displayMode ("both" | "usd" | "khr").
 */
export function formatBoth(usd, khr, displayMode = "both") {
  if (displayMode === "usd") return formatUSD(usd);
  if (displayMode === "khr") return formatKHR(khr);
  return `${formatUSD(usd)} · ${formatKHR(khr)}`;
}
