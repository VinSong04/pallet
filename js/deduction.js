/**
 * Late arrival and salary deduction calculation utilities.
 */

/**
 * Returns local YYYY-MM-DD date string for a Date object.
 */
export function getLocalDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Returns local YYYY-MM month string for a Date object.
 */
export function getLocalMonthString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

/**
 * Parse "HH:mm" string into minutes since midnight.
 */
export function parseTimeToMinutes(hhmm) {
  if (!hhmm || typeof hhmm !== "string" || !hhmm.includes(":")) return 8 * 60;
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return 8 * 60;
  return h * 60 + m;
}

/**
 * Compute late minutes:
 * lateMinutes = checkInTime - (shiftStart + graceMinutes)
 * Returns 0 if <= 0.
 */
export function computeLateMinutes(checkInDate, shiftStartHHmm, graceMinutes = 10) {
  const checkInMinutes = checkInDate.getHours() * 60 + checkInDate.getMinutes();
  const shiftMinutes = parseTimeToMinutes(shiftStartHHmm);
  const deadlineMinutes = shiftMinutes + Number(graceMinutes || 0);
  const diff = checkInMinutes - deadlineMinutes;
  return diff > 0 ? diff : 0;
}

/**
 * Compute deduction snapshot based on settings.deductionMode:
 * "fixed" | "perMinute" | "tiered"
 */
export function computeDeduction(lateMinutes, settings) {
  if (!lateMinutes || lateMinutes <= 0) return 0;

  const mode = settings.deductionMode || "fixed";

  if (mode === "fixed") {
    return roundMoney(Number(settings.fixedAmount || 0), settings.currency);
  }

  if (mode === "perMinute") {
    const raw = lateMinutes * Number(settings.perMinuteAmount || 0);
    return roundMoney(raw, settings.currency);
  }

  if (mode === "tiered") {
    const tiers = Array.isArray(settings.tiers) ? settings.tiers : [];
    const matched = tiers.find((t) => {
      const from = Number(t.fromMin ?? 0);
      const to = t.toMin === null || t.toMin === "" || t.toMin === undefined
        ? Infinity
        : Number(t.toMin);
      return lateMinutes >= from && lateMinutes <= to;
    });
    return matched ? roundMoney(Number(matched.amount || 0), settings.currency) : 0;
  }

  return 0;
}

function roundMoney(amount, currency = "USD") {
  if (currency === "KHR") {
    return Math.round(amount);
  }
  return Math.round(amount * 100) / 100;
}

export function formatCurrency(amount, currency = "USD") {
  const num = Number(amount || 0);
  if (currency === "KHR") {
    return `${num.toLocaleString()} KHR`;
  }
  return `$${num.toFixed(2)}`;
}

/**
 * Format a Firestore Timestamp or Date into HH:mm.
 */
export function formatTime(tsOrDate) {
  if (!tsOrDate) return "—";
  const date = typeof tsOrDate.toDate === "function" ? tsOrDate.toDate() : new Date(tsOrDate);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
