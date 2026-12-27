/**
 * Pure payroll calculation & aggregation utilities.
 * Single source of truth used by both Generate Payroll (payroll-admin.js)
 * and the running salary estimate (payslip.js).
 */
import { DEFAULT_SHOP_SETTINGS, roundUSD, roundKHR } from "./money.js";

export const DEFAULT_PAYROLL_SETTINGS = {
  monthlyPayMode: "prorated", // "prorated" | "fixed"
  workingDaysPerMonth: 26,
};

export const PHNOM_PENH_TIMEZONE = "Asia/Phnom_Penh";

/**
 * Return YYYY-MM-DD in Asia/Phnom_Penh timezone.
 */
export function getPhnomPenhDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: PHNOM_PENH_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/**
 * Return YYYY-MM in Asia/Phnom_Penh timezone.
 */
export function getPhnomPenhMonthKey(date = new Date()) {
  return getPhnomPenhDateKey(date).slice(0, 7);
}

export function roundByCurrency(amount, currency = "USD", khrRounding = 100) {
  const num = Number(amount || 0);
  if (currency === "KHR") return roundKHR(num, khrRounding);
  return roundUSD(num);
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

function toMillis(tsOrDate) {
  if (!tsOrDate) return null;
  if (typeof tsOrDate.toMillis === "function") return tsOrDate.toMillis();
  if (typeof tsOrDate.toDate === "function") return tsOrDate.toDate().getTime();
  if (tsOrDate instanceof Date) return tsOrDate.getTime();
  if (typeof tsOrDate === "number") return tsOrDate;
  const parsed = Date.parse(tsOrDate);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Build day-by-day attendance summary for a single staff member in a month.
 * A day is only counted in `daysWorked` if it has BOTH an "in" and an "out" record.
 *
 * @param {Array} records - Attendance records (in & out) for the staff member
 * @param {Object} options
 * @param {string} [options.month] - Optional YYYY-MM filter (dateKey-based)
 * @param {string} [options.currency] - Staff salary currency ("USD" | "KHR")
 * @param {string} [options.todayDateKey] - Today's YYYY-MM-DD in Asia/Phnom_Penh
 * @param {number} [options.khrRounding] - KHR rounding step
 */
export function buildMonthAttendanceDays(
  records = [],
  {
    month = null,
    currency = "USD",
    todayDateKey = getPhnomPenhDateKey(),
    khrRounding = DEFAULT_SHOP_SETTINGS.khrRounding,
  } = {}
) {
  const byDate = new Map();

  for (const rec of records) {
    if (!rec || !rec.date) continue;
    if (month && !String(rec.date).startsWith(`${month}-`)) continue;

    if (!byDate.has(rec.date)) {
      byDate.set(rec.date, { date: rec.date, inRec: null, outRec: null });
    }
    const entry = byDate.get(rec.date);
    if (rec.type === "in") entry.inRec = rec;
    else if (rec.type === "out") entry.outRec = rec;
  }

  let daysWorked = 0;
  let lateCount = 0;
  let totalLateMinutes = 0;
  let totalLateDeduction = 0;
  let waivedDeduction = 0;
  const lateDays = [];
  const days = [];

  const sortedDates = Array.from(byDate.keys()).sort((a, b) => a.localeCompare(b));

  for (const date of sortedDates) {
    const { inRec, outRec } = byDate.get(date);
    if (!inRec) continue; // Absent or stray out without in

    const hasOut = Boolean(outRec);
    let status = "missing_checkout";
    if (hasOut) {
      status = "counted";
      daysWorked += 1;
    } else if (date >= todayDateKey) {
      status = "in_progress";
    }

    const inMs = toMillis(inRec.timestamp);
    const outMs = hasOut ? toMillis(outRec.timestamp) : null;
    const hoursWorked =
      inMs !== null && outMs !== null && outMs >= inMs
        ? Math.round(((outMs - inMs) / 3600000) * 100) / 100
        : null;

    const lateMinutes = Number(inRec.lateMinutes || 0);
    const deduction = Number(inRec.deduction || 0);
    const originalDeduction = Number(inRec.originalDeduction ?? deduction);
    const waived = isRecordWaived(inRec);

    if (lateMinutes > 0) {
      lateCount += 1;
      totalLateMinutes += lateMinutes;
      lateDays.push({
        id: inRec.id || "",
        date,
        timestamp: inRec.timestamp || null,
        lateMinutes,
        deduction,
        originalDeduction,
        waived,
        editReason: inRec.editReason || "",
        currency: inRec.currency || currency,
      });
    }

    if (waived) {
      waivedDeduction += originalDeduction;
    } else {
      totalLateDeduction += deduction;
    }

    days.push({
      date,
      inRec,
      outRec,
      status, // "counted" | "in_progress" | "missing_checkout"
      hoursWorked,
      lateMinutes,
      deduction,
      originalDeduction,
      waived,
      editReason: inRec.editReason || "",
      currency: inRec.currency || currency,
    });
  }

  return {
    daysWorked,
    days,
    lateCount,
    totalLateMinutes,
    totalLateDeduction: roundByCurrency(totalLateDeduction, currency, khrRounding),
    waivedDeduction: roundByCurrency(waivedDeduction, currency, khrRounding),
    lateDays,
  };
}

/**
 * Aggregate a staff member's attendance records for a single month.
 * Counts only dates with BOTH "in" and "out" records in `daysWorked`.
 */
export function aggregateStaffMonthAttendance(records = [], currency = "USD", options = {}) {
  return buildMonthAttendanceDays(records, { ...options, currency });
}

/**
 * Human-readable pay basis string for payslips and printouts.
 */
export function computePayBasisLabel(staff = {}, payrollSettings = DEFAULT_PAYROLL_SETTINGS) {
  const salaryType = staff?.salaryType || "monthly";
  if (salaryType === "daily") {
    return "Pay basis: daily rate";
  }
  const mode = payrollSettings?.monthlyPayMode === "fixed" ? "fixed" : "prorated";
  const workingDays = Math.max(1, Number(payrollSettings?.workingDaysPerMonth || 26));
  if (mode === "fixed") {
    return "Pay basis: monthly fixed";
  }
  return `Pay basis: monthly prorated (${workingDays} days)`;
}

/**
 * Compute earned salary, baseSalary, and netPay for a staff member.
 * Reused by both Generate Payroll and the Payslip running estimate.
 */
export function computePayrollTotals({
  staff = {},
  daysWorked = 0,
  totalLateDeduction = 0,
  bonus = 0,
  advance = 0,
  otherDeductions = 0,
  payrollSettings = DEFAULT_PAYROLL_SETTINGS,
  shopSettings = DEFAULT_SHOP_SETTINGS,
}) {
  const currency = staff.currency || "USD";
  const khrRounding = Number(shopSettings?.khrRounding) > 0 ? Number(shopSettings.khrRounding) : 100;
  const rate = Number(staff.baseSalary || 0);
  const salaryType = staff.salaryType || "monthly";
  const mode = payrollSettings?.monthlyPayMode === "fixed" ? "fixed" : "prorated";
  const workingDays = Math.max(1, Number(payrollSettings?.workingDaysPerMonth || 26));
  const cleanDays = Math.max(0, Number(daysWorked || 0));

  let baseSalary = 0;
  let perDayAmount = null;

  if (salaryType === "daily") {
    baseSalary = roundByCurrency(rate * cleanDays, currency, khrRounding);
    perDayAmount = roundByCurrency(rate, currency, khrRounding);
  } else if (mode === "fixed") {
    baseSalary = roundByCurrency(rate, currency, khrRounding);
    perDayAmount = null;
  } else {
    baseSalary = roundByCurrency((rate / workingDays) * cleanDays, currency, khrRounding);
    perDayAmount = roundByCurrency(rate / workingDays, currency, khrRounding);
  }

  const cleanBonus = Math.max(0, Number(bonus || 0));
  const cleanAdvance = Math.max(0, Number(advance || 0));
  const cleanOther = Math.max(0, Number(otherDeductions || 0));
  const cleanLateDed = Math.max(0, Number(totalLateDeduction || 0));

  const netPay = roundByCurrency(
    baseSalary + cleanBonus - cleanAdvance - cleanLateDed - cleanOther,
    currency,
    khrRounding
  );

  return {
    baseSalary,
    earned: baseSalary,
    dailyRate: salaryType === "daily" ? rate : null,
    perDayAmount,
    salaryType,
    monthlyPayMode: salaryType === "monthly" ? mode : null,
    workingDaysPerMonth: salaryType === "monthly" && mode === "prorated" ? workingDays : null,
    payBasisLabel: computePayBasisLabel(staff, payrollSettings),
    bonus: roundByCurrency(cleanBonus, currency, khrRounding),
    advance: roundByCurrency(cleanAdvance, currency, khrRounding),
    otherDeductions: roundByCurrency(cleanOther, currency, khrRounding),
    netPay,
    netEstimateDisplay: Math.max(0, netPay),
    isNegative: netPay < 0,
    currency,
  };
}
