/**
 * Central Role Configuration (Single Source of Truth).
 * To add a new role: add an entry here and update firestore.rules.
 */
export const ROLE_CONFIG = {
  admin: {
    home: "admin-home.html",
    pages: [
      "admin-home.html",
      "admin.html",
      "payroll-admin.html",
      "staff-manage.html",
      "attendance.html",
      "payslip.html",
    ],
  },
  manager: {
    home: "manager-home.html",
    pages: ["manager-home.html", "admin.html", "attendance.html", "payslip.html"],
  },
  staff: {
    home: "attendance.html",
    pages: ["attendance.html", "payslip.html"],
  },
};

export const PAGE_META = {
  "admin-home.html": { label: "ផ្ទាំងគ្រប់គ្រង / Admin Home", icon: "🏠" },
  "manager-home.html": { label: "ផ្ទាំងអ្នកគ្រប់គ្រង / Manager Home", icon: "🏠" },
  "attendance.html": { label: "វត្តមាន / Check In", icon: "📍" },
  "payslip.html": { label: "ប័ណ្ណប្រាក់ខែ / My Payslip", icon: "💵" },
  "admin.html": { label: "គ្រប់គ្រងវត្តមាន / Attendance Admin", icon: "📋" },
  "payroll-admin.html": { label: "គ្រប់គ្រងប្រាក់ខែ / Payroll", icon: "💰" },
  "staff-manage.html": { label: "បុគ្គលិក & តួនាទី / Staff & Roles", icon: "👥" },
};

export function isValidRole(role) {
  return Boolean(role && Object.prototype.hasOwnProperty.call(ROLE_CONFIG, role));
}

export function getRoleHome(role) {
  return isValidRole(role) ? ROLE_CONFIG[role].home : "index.html";
}

export function isPageAllowed(role, pageName) {
  if (!isValidRole(role)) return false;
  return ROLE_CONFIG[role].pages.includes(pageName);
}
