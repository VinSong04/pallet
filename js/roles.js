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
      "backup.html",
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
  "admin-home.html": { label: "Admin Home", icon: "home" },
  "manager-home.html": { label: "Manager Home", icon: "home" },
  "attendance.html": { label: "Check In", icon: "mapPin" },
  "payslip.html": { label: "My Payslip", icon: "dollar" },
  "admin.html": { label: "Attendance Admin", icon: "clipboard" },
  "payroll-admin.html": { label: "Payroll", icon: "dollar" },
  "staff-manage.html": { label: "Staff & Roles", icon: "users" },
  "backup.html": { label: "Backup / បម្រុងទុក", icon: "hardDrive" },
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
