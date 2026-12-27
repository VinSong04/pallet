import assert from "node:assert/strict";
import {
  aggregateStaffMonthAttendance,
  buildMonthAttendanceDays,
  computePayrollTotals,
  computePayBasisLabel,
  getPhnomPenhDateKey,
  getPhnomPenhMonthKey,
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

  // Test 1: 3 late days (mix of fixed & tiered), 1 waived, plus 2 on-time days (all with in & out)
  test("Aggregates 3 late days with 1 waived and 2 on-time days", () => {
    const records = [
      { id: "1i", type: "in", date: "2026-12-01", lateMinutes: 0, deduction: 0, currency: "USD" },
      { id: "1o", type: "out", date: "2026-12-01" },
      { id: "2i", type: "in", date: "2026-12-02", lateMinutes: 12, deduction: 1, deductionMode: "tiered", currency: "USD" },
      { id: "2o", type: "out", date: "2026-12-02" },
      {
        id: "3i",
        type: "in",
        date: "2026-12-03",
        lateMinutes: 20,
        deduction: 0,
        originalDeduction: 2,
        editReason: "Heavy rain",
        deductionMode: "fixed",
        currency: "USD",
      },
      { id: "3o", type: "out", date: "2026-12-03" },
      { id: "4i", type: "in", date: "2026-12-04", lateMinutes: 35, deduction: 5, deductionMode: "tiered", currency: "USD" },
      { id: "4o", type: "out", date: "2026-12-04" },
      { id: "5i", type: "in", date: "2026-12-05", lateMinutes: 0, deduction: 0, currency: "USD" },
      { id: "5o", type: "out", date: "2026-12-05" },
    ];

    const agg = aggregateStaffMonthAttendance(records, "USD", { todayDateKey: "2026-12-10" });
    assert.equal(agg.daysWorked, 5);
    assert.equal(agg.lateCount, 3);
    assert.equal(agg.totalLateMinutes, 67);
    assert.equal(agg.totalLateDeduction, 6); // 1 + 0 (waived) + 5
    assert.equal(agg.waivedDeduction, 2);
    assert.equal(agg.lateDays.length, 3);
    assert.equal(agg.lateDays[1].waived, true);
  });

  // Test 2: Daily 2 days $10 with one $2 deduction = $18.00
  test("Daily 2 days $10 with one $2 deduction = $18.00", () => {
    const totals = computePayrollTotals({
      staff: { baseSalary: 10, salaryType: "daily", currency: "USD" },
      daysWorked: 2,
      totalLateDeduction: 2,
    });
    assert.equal(totals.baseSalary, 20);
    assert.equal(totals.netPay, 18);
    assert.equal(totals.payBasisLabel, "Pay basis: daily rate");
  });

  // Test 3: Monthly $300 prorated 26 days, 2 days, $2 deduction = $21.08
  test("Monthly $300 prorated 26 days, 2 days, $2 deduction = $21.08", () => {
    const totals = computePayrollTotals({
      staff: { baseSalary: 300, salaryType: "monthly", currency: "USD" },
      daysWorked: 2,
      totalLateDeduction: 2,
      payrollSettings: { monthlyPayMode: "prorated", workingDaysPerMonth: 26 },
    });
    assert.equal(totals.baseSalary, 23.08);
    assert.equal(totals.netPay, 21.08);
    assert.equal(totals.payBasisLabel, "Pay basis: monthly prorated (26 days)");
  });

  // Test 4: Monthly fixed mode ignores daysWorked for earned baseSalary
  test("Monthly fixed mode pays full baseSalary regardless of daysWorked", () => {
    const totals = computePayrollTotals({
      staff: { baseSalary: 300, salaryType: "monthly", currency: "USD" },
      daysWorked: 2,
      totalLateDeduction: 2,
      payrollSettings: { monthlyPayMode: "fixed", workingDaysPerMonth: 26 },
    });
    assert.equal(totals.baseSalary, 300);
    assert.equal(totals.netPay, 298);
    assert.equal(totals.payBasisLabel, "Pay basis: monthly fixed");
  });

  // Test 5: Waived deduction excluded from lateDeduction
  test("Waived deduction is excluded from totalLateDeduction", () => {
    const records = [
      { id: "1i", type: "in", date: "2026-12-01", lateMinutes: 15, deduction: 0, originalDeduction: 2, editReason: "Approved" },
      { id: "1o", type: "out", date: "2026-12-01" },
    ];
    const agg = buildMonthAttendanceDays(records, { month: "2026-12", todayDateKey: "2026-12-05" });
    assert.equal(agg.daysWorked, 1);
    assert.equal(agg.totalLateDeduction, 0);
    assert.equal(agg.waivedDeduction, 2);
  });

  // Test 6: Missing check-out day is NOT counted in daysWorked
  test("Missing check-out day is not counted in daysWorked", () => {
    const records = [
      { id: "1i", type: "in", date: "2026-12-01", lateMinutes: 0, deduction: 0 },
      { id: "1o", type: "out", date: "2026-12-01" },
      { id: "2i", type: "in", date: "2026-12-02", lateMinutes: 0, deduction: 0 }, // past day, no out
      { id: "3i", type: "in", date: "2026-12-05", lateMinutes: 0, deduction: 0 }, // today, in progress
    ];
    const agg = buildMonthAttendanceDays(records, { month: "2026-12", todayDateKey: "2026-12-05" });
    assert.equal(agg.daysWorked, 1);
    assert.equal(agg.days[0].status, "counted");
    assert.equal(agg.days[1].status, "missing_checkout");
    assert.equal(agg.days[2].status, "in_progress");
  });

  // Test 7: KHR rounding with shop rounding step (100 KHR)
  test("Rounds KHR prorated salary to shop KHR step", () => {
    const totals = computePayrollTotals({
      staff: { baseSalary: 1200000, salaryType: "monthly", currency: "KHR" },
      daysWorked: 2,
      totalLateDeduction: 8000,
      payrollSettings: { monthlyPayMode: "prorated", workingDaysPerMonth: 26 },
      shopSettings: { khrRounding: 100 },
    });
    // 1200000 / 26 * 2 = 92307.69 -> 92300; 92300 - 8000 = 84300
    assert.equal(totals.baseSalary, 92300);
    assert.equal(totals.netPay, 84300);
  });

  // Test 8: Month boundaries (Asia/Phnom_Penh, dateKey based)
  test("Month boundaries respect Asia/Phnom_Penh and dateKey filtering", () => {
    // 2026-11-30T17:30:00Z is 2026-12-01 00:30 in Asia/Phnom_Penh (+07:00)
    const utcLateNov = new Date("2026-11-30T17:30:00Z");
    assert.equal(getPhnomPenhDateKey(utcLateNov), "2026-12-01");
    assert.equal(getPhnomPenhMonthKey(utcLateNov), "2026-12");

    const records = [
      { id: "n1", type: "in", date: "2026-11-30", lateMinutes: 0, deduction: 0 },
      { id: "n2", type: "out", date: "2026-11-30" },
      { id: "d1", type: "in", date: "2026-12-01", lateMinutes: 0, deduction: 0 },
      { id: "d2", type: "out", date: "2026-12-01" },
    ];
    const dec = buildMonthAttendanceDays(records, { month: "2026-12", todayDateKey: "2026-12-10" });
    assert.equal(dec.daysWorked, 1);
    assert.equal(dec.days[0].date, "2026-12-01");
  });

  // Test 9: Negative netPay warning flag and floored display
  test("Flags negative netPay with isNegative = true and netEstimateDisplay = 0", () => {
    const totals = computePayrollTotals({
      staff: { baseSalary: 100, salaryType: "monthly", currency: "USD" },
      daysWorked: 10,
      totalLateDeduction: 20,
      bonus: 0,
      advance: 100,
      otherDeductions: 0,
      payrollSettings: { monthlyPayMode: "fixed", workingDaysPerMonth: 26 },
    });
    assert.equal(totals.netPay, -20);
    assert.equal(totals.netEstimateDisplay, 0);
    assert.equal(totals.isNegative, true);
  });

  // Test 10: isRecordWaived helper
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
