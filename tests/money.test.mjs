import assert from "node:assert/strict";
import {
  roundUSD,
  roundKHR,
  usdToKhr,
  khrToUsd,
  resolveProductPrices,
  buildSaleLineSnapshot,
  computeLineTotals,
  computeCartTotals,
  computeCashPayment,
  computeExpectedCash,
  computeDayCloseDiff,
  computeStockStatus,
  formatUSD,
  formatKHR,
  formatBoth,
} from "../js/money.js";

export function runMoneyTests() {
  const results = [];
  function test(name, fn) {
    try {
      fn();
      results.push({ name, pass: true });
    } catch (err) {
      results.push({ name, pass: false, error: err.message });
    }
  }

  // 1. KHR rounding (100, 500, 1000)
  test("Rounds KHR to 100, 500, and 1000", () => {
    assert.equal(roundKHR(10240, 100), 10200);
    assert.equal(roundKHR(10250, 100), 10300);
    assert.equal(roundKHR(10240, 500), 10000);
    assert.equal(roundKHR(10260, 500), 10500);
    assert.equal(roundKHR(10499, 1000), 10000);
    assert.equal(roundKHR(10500, 1000), 11000);
    assert.equal(usdToKhr(2.5, 4100, 100), 10300); // 10,250 -> 10,300
    assert.equal(usdToKhr(2.5, 4100, 500), 10500); // 10,250 -> 10,500
    assert.equal(khrToUsd(10250, 4100), 2.5);
  });

  // 2. Price override vs computed KHR
  test("Uses optional priceKHR override or computes from priceUSD * rate", () => {
    const settings = { exchangeRateKHR: 4100, khrRounding: 100 };
    const computed = resolveProductPrices({ priceUSD: 1.25 }, settings);
    assert.equal(computed.priceUSD, 1.25);
    assert.equal(computed.priceKHR, 5100); // 1.25 * 4100 = 5125 -> 5100
    assert.equal(computed.isKhrOverridden, false);

    const overridden = resolveProductPrices({ priceUSD: 1.25, priceKHR: 5000 }, settings);
    assert.equal(overridden.priceUSD, 1.25);
    assert.equal(overridden.priceKHR, 5000);
    assert.equal(overridden.isKhrOverridden, true);

    const khrOnly = resolveProductPrices({ priceKHR: 6000 }, { exchangeRateKHR: 4000, khrRounding: 100 });
    assert.equal(khrOnly.priceUSD, 1.5);
    assert.equal(khrOnly.priceKHR, 6000);
  });

  // 3. Mixed cash payment ($2 + 6,000៛ on $5.00 / 20,500៛ order)
  test("Evaluates partial and completed mixed USD+KHR cash payment", () => {
    const partial = computeCashPayment({
      totalUSD: 5.0,
      totalKHR: 20500,
      receivedUSD: 2,
      receivedKHR: 6000,
      changeCurrency: "KHR",
      khrRounding: 100,
    });
    assert.equal(partial.isPaid, false);
    assert.ok(Math.abs(partial.paidFraction - (2 / 5 + 6000 / 20500)) < 1e-6);
    assert.ok(partial.remainingUSD > 1.5 && partial.remainingUSD < 1.6);
    assert.ok(partial.remainingKHR >= 6200 && partial.remainingKHR <= 6400);

    // Complete with $2 + 15,000៛ => paidFraction = 0.4 + 15000/20500 = 1.1317
    const overpaid = computeCashPayment({
      totalUSD: 5.0,
      totalKHR: 20500,
      receivedUSD: 2,
      receivedKHR: 15000,
      changeCurrency: "KHR",
      khrRounding: 100,
    });
    assert.equal(overpaid.isPaid, true);
    assert.equal(overpaid.changeUSD, 0);
    assert.equal(overpaid.changeKHR, 2700);
  });

  // 4. Change in KHR vs USD
  test("Computes change in chosen currency (KHR vs USD)", () => {
    const inKhr = computeCashPayment({
      totalUSD: 2.5,
      totalKHR: 10000,
      receivedUSD: 5,
      receivedKHR: 0,
      changeCurrency: "KHR",
      khrRounding: 100,
    });
    assert.equal(inKhr.isPaid, true);
    assert.equal(inKhr.changeUSD, 0);
    assert.equal(inKhr.changeKHR, 10000);

    const inUsd = computeCashPayment({
      totalUSD: 2.5,
      totalKHR: 10000,
      receivedUSD: 5,
      receivedKHR: 0,
      changeCurrency: "USD",
      khrRounding: 100,
    });
    assert.equal(inUsd.isPaid, true);
    assert.equal(inUsd.changeUSD, 2.5);
    assert.equal(inUsd.changeKHR, 0);
  });

  // 5. Discount applied proportionally to both totals
  test("Applies percent and fixed discounts proportionally to both USD and KHR totals", () => {
    const items = [
      { unitPriceUSD: 2.5, unitPriceKHR: 10000, qty: 2 }, // $5.00 / 20,000៛
    ];
    const pct = computeCartTotals(items, { type: "percent", value: 10 }, { khrRounding: 100 });
    assert.equal(pct.subtotalUSD, 5.0);
    assert.equal(pct.subtotalKHR, 20000);
    assert.equal(pct.discountUSD, 0.5);
    assert.equal(pct.discountKHR, 2000);
    assert.equal(pct.totalUSD, 4.5);
    assert.equal(pct.totalKHR, 18000);

    const fixedUsd = computeCartTotals(items, { type: "fixed", value: 1.0, currency: "USD" }, { khrRounding: 100 });
    assert.equal(fixedUsd.discountUSD, 1.0);
    assert.equal(fixedUsd.discountKHR, 4000);
    assert.equal(fixedUsd.totalUSD, 4.0);
    assert.equal(fixedUsd.totalKHR, 16000);

    const fixedKhr = computeCartTotals(items, { type: "fixed", value: 5000, currency: "KHR" }, { khrRounding: 100 });
    assert.equal(fixedKhr.discountKHR, 5000);
    assert.equal(fixedKhr.discountUSD, 1.25);
    assert.equal(fixedKhr.totalKHR, 15000);
    assert.equal(fixedKhr.totalUSD, 3.75);
  });

  // 6. Rate change does not alter old sale snapshots
  test("Exchange rate change does not alter old sale line snapshots", () => {
    const product = { id: "p1", name: "Iced Latte", priceUSD: 2.5, costUSD: 0.8 };
    const snapAt4000 = buildSaleLineSnapshot(product, 2, { exchangeRateKHR: 4000, khrRounding: 100 });
    assert.equal(snapAt4000.unitPriceUSD, 2.5);
    assert.equal(snapAt4000.unitPriceKHR, 10000);
    assert.equal(snapAt4000.lineTotalKHR, 20000);

    // Rate changes to 4200 later; snapshot remains 10,000៛ per unit
    const snapAt4200 = buildSaleLineSnapshot(product, 2, { exchangeRateKHR: 4200, khrRounding: 100 });
    assert.equal(snapAt4000.unitPriceKHR, 10000);
    assert.equal(snapAt4200.unitPriceKHR, 10500);
  });

  // 7. Day-close difference per currency
  test("Computes day-close difference per currency and combined USD", () => {
    const diff = computeDayCloseDiff({
      expectedUSD: 120.5,
      expectedKHR: 410000,
      countedUSD: 118.5, // -2.00 USD
      countedKHR: 418200, // +8,200 KHR (+2.00 USD at 4100)
      rate: 4100,
    });
    assert.equal(diff.diffUSD, -2);
    assert.equal(diff.diffKHR, 8200);
    assert.equal(diff.combinedDiffUSD, 0);
  });

  // 8. Formatting helpers
  test("Formats USD, KHR, and both according to displayMode", () => {
    assert.equal(formatUSD(2.5), "$2.50");
    assert.equal(formatUSD(-1.2), "-$1.20");
    assert.equal(formatKHR(10000), "10,000៛");
    assert.equal(formatBoth(2.5, 10000, "both"), "$2.50 · 10,000៛");
    assert.equal(formatBoth(2.5, 10000, "usd"), "$2.50");
    assert.equal(formatBoth(2.5, 10000, "khr"), "10,000៛");
  });

  // 9. Line totals & stock status helpers
  test("Computes line totals and stock status (OK/Low/Out/Negative)", () => {
    const lt = computeLineTotals(1.25, 5000, 3);
    assert.equal(lt.lineTotalUSD, 3.75);
    assert.equal(lt.lineTotalKHR, 15000);

    assert.equal(computeStockStatus(20, 10).status, "ok");
    assert.equal(computeStockStatus(10, 10).status, "low");
    assert.equal(computeStockStatus(0, 10).status, "out");
    assert.equal(computeStockStatus(-5, 10).isNegative, true);
  });

  // 10. Expected cash with drawer expenses, Stock IN purchases, "other", rejected, voided
  test("Computes expected cash with drawer expenses, Stock IN purchases, other, rejected, and voided", () => {
    const res = computeExpectedCash({
      openingUSD: 50,
      openingKHR: 100000,
      netCashSalesUSD: 120,
      netCashSalesKHR: 200000,
      expenses: [
        { amount: 5, currency: "USD", paidFrom: "drawer", status: "pending" },
        { amount: 12000, currency: "KHR", paidFrom: "drawer", status: "approved" },
        { amount: 30, currency: "USD", paidFrom: "other", status: "approved" }, // owner paid -> no drawer effect
        { amount: 10, currency: "USD", paidFrom: "drawer", status: "rejected" }, // rejected -> cash still left drawer
        { amount: 25, currency: "USD", paidFrom: "drawer", status: "voided" }, // voided -> excluded
      ],
      purchases: [
        { amount: 15, currency: "USD", paidFrom: "drawer" },
        { amount: 8000, currency: "KHR", paidFrom: "drawer" },
        { amount: 40, currency: "USD", paidFrom: "other" }, // owner paid -> no drawer effect
      ],
    });
    // USD: 50 + 120 - (5 + 10) - 15 = 140
    // KHR: 100000 + 200000 - 12000 - 8000 = 280000
    assert.equal(res.drawerExpensesUSD, 15);
    assert.equal(res.drawerExpensesKHR, 12000);
    assert.equal(res.drawerPurchasesUSD, 15);
    assert.equal(res.drawerPurchasesKHR, 8000);
    assert.equal(res.expectedUSD, 140);
    assert.equal(res.expectedKHR, 280000);
  });

  return results;
}

if (typeof process !== "undefined" && process.argv?.[1]?.endsWith("money.test.mjs")) {
  const results = runMoneyTests();
  let failed = 0;
  for (const r of results) {
    console.log(`${r.pass ? "PASS" : "FAIL"}: ${r.name}${r.error ? ` -> ${r.error}` : ""}`);
    if (!r.pass) failed++;
  }
  process.exit(failed > 0 ? 1 : 0);
}
