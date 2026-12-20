import assert from "node:assert/strict";
import {
  aggregateStaffMonthAttendance,
  computePayrollTotals,
  isRecordWaived,
} from "../js/payroll-calc.js";

export function runPayrollTests() {
  const results = [];
  function test(name, fn) {
    try {
      fn();
      results.push({ name, pass: true });
    } catch (err) {
      results.push({ name, pass: false, error: err.message });
    }
  }

  // Test 1: 3 late days (mix of fixed & tiered), 1 waived, plus 2 on-time days
  test("Aggregates 3 late days with 1 waived and 2 on-time days", () => {
    const records = [
      { id: "1", type: "in", date: "2026-12-01", lateMinutes: 0, deduction: 0, currency: "USD" },
      { id: "2", type: "in", date: "2026-12-02", lateMinutes: 12, deduction: 1, deductionMode: "tiered", currency: "USD" },
      {
        id: "3",
        type: "in",
        date: "2026-12-03",
        lateMinutes: 20,
        deduction: 0,
        originalDeduction: 2,
        editReason: "Heavy rain",
        deductionMode: "fixed",
        currency: "USD",
      },
      { id: "4", type: "in", date: "2026-12-04", lateMinutes: 35, deduction: 5, deductionMode: "tiered", currency: "USD" },
      { id: "5", type: "in", date: "2026-12-05", lateMinutes: 0, deduction: 0, currency: "USD" },
      { id: "6", type: "out", date: "2026-12-05", lateMinutes: 0, deduction: 0, currency: "USD" }, // ignored for check-in count
    ];

    const agg = aggregateStaffMonthAttendance(records, "USD");
    assert.equal(agg.daysWorked, 5);
    assert.equal(agg.lateCount, 3);
    assert.equal(agg.totalLateMinutes, 67);
    assert.equal(agg.totalLateDeduction, 6); // 1 + 0 (waived) + 5
    assert.equal(agg.waivedDeduction, 2);
    assert.equal(agg.lateDays.length, 3);
    assert.equal(agg.lateDays[1].waived, true);
  });

  // Test 2: Monthly salary netPay calculation
  test("Computes monthly salary netPay correctly", () => {
    const totals = computePayrollTotals({
      staff: { baseSalary: 300, salaryType: "monthly", currency: "USD" },
      daysWorked: 26,
      totalLateDeduction: 6,
      bonus: 25,
      advance: 50,
      otherDeductions: 4,
    });
    assert.equal(totals.baseSalary, 300);
    assert.equal(totals.netPay, 265); // 300 + 25 - 50 - 6 - 4
    assert.equal(totals.isNegative, false);
  });

  // Test 3: Daily salary calculation (dailyRate * daysWorked)
  test("Computes daily salary as dailyRate * daysWorked", () => {
    const totals = computePayrollTotals({
      staff: { baseSalary: 12.5, salaryType: "daily", currency: "USD" },
      daysWorked: 20,
      totalLateDeduction: 5,
      bonus: 10,
      advance: 0,
      otherDeductions: 0,
    });
    assert.equal(totals.baseSalary, 250);
    assert.equal(totals.dailyRate, 12.5);
    assert.equal(totals.netPay, 255);
  });

  // Test 4: Negative netPay warning flag
  test("Flags negative netPay with isNegative = true", () => {
    const totals = computePayrollTotals({
      staff: { baseSalary: 100, salaryType: "monthly", currency: "USD" },
      daysWorked: 10,
      totalLateDeduction: 20,
      bonus: 0,
      advance: 100,
      otherDeductions: 0,
    });
    assert.equal(totals.netPay, -20);
    assert.equal(totals.isNegative, true);
  });

  // Test 5: KHR currency rounding
  test("Rounds KHR currency to whole riels", () => {
    const totals = computePayrollTotals({
      staff: { baseSalary: 40000, salaryType: "daily", currency: "KHR" },
      daysWorked: 25,
      totalLateDeduction: 8000,
      bonus: 20000,
      advance: 100000,
      otherDeductions: 0,
    });
    assert.equal(totals.baseSalary, 1000000);
    assert.equal(totals.netPay, 912000);
  });

  // Test 6: isRecordWaived helper
  test("Identifies waived vs non-waived records accurately", () => {
    assert.equal(
      isRecordWaived({ deduction: 0, originalDeduction: 2, editReason: "Approved" }),
      true
    );
    assert.equal(
      isRecordWaived({ deduction: 1, originalDeduction: 2, editReason: "Reduced" }),
      false
    );
    assert.equal(isRecordWaived({ deduction: 0 }), false);
  });

  return results;
}

if (typeof process !== "undefined" && process.argv?.[1]?.endsWith("payroll.test.mjs")) {
  const results = runPayrollTests();
  let failed = 0;
  for (const r of results) {
    console.log(`${r.pass ? "PASS" : "FAIL"}: ${r.name}${r.error ? ` -> ${r.error}` : ""}`);
    if (!r.pass) failed++;
  }
  process.exit(failed > 0 ? 1 : 0);
}
