/**
 * Pure payroll calculation & aggregation utilities.
 */

export function roundByCurrency(amount, currency = "USD") {
  const num = Number(amount || 0);
  if (currency === "KHR") return Math.round(num);
  return Math.round(num * 100) / 100;
}

/**
 * Determine if an attendance check-in record's deduction was waived.
 * A record is waived when an admin edited it to 0 with a reason.
 */
export function isRecordWaived(rec) {
  return Boolean(
    rec &&
      rec.editReason &&
      Number(rec.deduction || 0) === 0 &&
      Number(rec.originalDeduction || 0) > 0
  );
}

/**
 * Aggregate a staff member's check-in attendance records for a single month.
 * Records should be `type === "in"` for that staff member and month.
 */
export function aggregateStaffMonthAttendance(records = [], currency = "USD") {
  const uniqueDates = new Set();
  let lateCount = 0;
  let totalLateMinutes = 0;
  let totalLateDeduction = 0;
  let waivedDeduction = 0;
  const lateDays = [];

  for (const rec of records) {
    if (rec.type !== "in") continue;
    if (rec.date) uniqueDates.add(rec.date);

    const lateMin = Number(rec.lateMinutes || 0);
    const ded = Number(rec.deduction || 0);
    const origDed = Number(rec.originalDeduction ?? ded);
    const waived = isRecordWaived(rec);

    if (lateMin > 0) {
      lateCount += 1;
      totalLateMinutes += lateMin;
      lateDays.push({
        id: rec.id || "",
        date: rec.date || "",
        timestamp: rec.timestamp || null,
        lateMinutes: lateMin,
        deduction: ded,
        originalDeduction: origDed,
        waived,
        editReason: rec.editReason || "",
        currency: rec.currency || currency,
      });
    }

    if (waived) {
      waivedDeduction += origDed;
    } else {
      totalLateDeduction += ded;
    }
  }

  lateDays.sort((a, b) => a.date.localeCompare(b.date));

  return {
    daysWorked: uniqueDates.size,
    lateCount,
    totalLateMinutes,
    totalLateDeduction: roundByCurrency(totalLateDeduction, currency),
    waivedDeduction: roundByCurrency(waivedDeduction, currency),
    lateDays,
  };
}

/**
 * Compute baseSalary and netPay for a staff member's payroll record.
 */
export function computePayrollTotals({
  staff,
  daysWorked,
  totalLateDeduction,
  bonus = 0,
  advance = 0,
  otherDeductions = 0,
}) {
  const currency = staff.currency || "USD";
  const rate = Number(staff.baseSalary || 0);
  const salaryType = staff.salaryType || "monthly";

  const baseSalary =
    salaryType === "daily"
      ? roundByCurrency(rate * Number(daysWorked || 0), currency)
      : roundByCurrency(rate, currency);

  const cleanBonus = Math.max(0, Number(bonus || 0));
  const cleanAdvance = Math.max(0, Number(advance || 0));
  const cleanOther = Math.max(0, Number(otherDeductions || 0));
  const cleanLateDed = Math.max(0, Number(totalLateDeduction || 0));

  const netPay = roundByCurrency(
    baseSalary + cleanBonus - cleanAdvance - cleanLateDed - cleanOther,
    currency
  );

  return {
    baseSalary,
    dailyRate: salaryType === "daily" ? rate : null,
    salaryType,
    bonus: roundByCurrency(cleanBonus, currency),
    advance: roundByCurrency(cleanAdvance, currency),
    otherDeductions: roundByCurrency(cleanOther, currency),
    netPay,
    isNegative: netPay < 0,
    currency,
  };
}
