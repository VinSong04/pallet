/**
 * Firestore Security Rules test suite (Firebase Emulator + @firebase/rules-unit-testing).
 * Covers all 3 roles: admin, manager, staff + disabled accounts + payroll immutability.
 */
import fs from "node:fs";
import assert from "node:assert/strict";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  Timestamp,
} from "firebase/firestore";

const PROJECT_ID = "cafe-attendance-test";

const testEnv = await initializeTestEnvironment({
  projectId: PROJECT_ID,
  firestore: {
    rules: fs.readFileSync("firestore.rules", "utf8"),
  },
});

try {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users", "admin1"), { role: "admin", name: "Admin", active: true });
    await setDoc(doc(db, "users", "manager1"), { role: "manager", name: "Manager", active: true });
    await setDoc(doc(db, "users", "staff1"), { role: "staff", name: "Sokha", active: true });
    await setDoc(doc(db, "users", "disabled1"), { role: "staff", name: "Disabled", active: false });

    await setDoc(doc(db, "settings", "attendance"), {
      storeLat: 11.5564,
      storeLng: 104.9282,
      radiusMeters: 25,
      maxAccuracyMeters: 60,
      graceMinutes: 10,
    });
    await setDoc(doc(db, "staff", "staff1"), {
      name: "Sokha",
      baseSalary: 300,
      salaryType: "monthly",
      currency: "USD",
      active: true,
    });
    await setDoc(doc(db, "staff", "staff2"), {
      name: "Vann",
      baseSalary: 250,
      salaryType: "monthly",
      currency: "USD",
      active: true,
    });
    await setDoc(doc(db, "settings", "payroll"), {
      monthlyPayMode: "prorated",
      workingDaysPerMonth: 26,
    });
    await setDoc(doc(db, "staffSchedule", "staff1"), {
      shiftStart: "08:00",
      shiftEnd: "17:00",
      workDays: ["Mon-Sat"],
    });
    await setDoc(doc(db, "payroll", "2026-12_staff1"), {
      month: "2026-12",
      uid: "staff1",
      status: "finalized",
      netPay: 290,
    });
    await setDoc(doc(db, "payroll", "2026-11_staff1"), {
      month: "2026-11",
      uid: "staff1",
      status: "draft",
      netPay: 300,
    });
    await setDoc(doc(db, "attendance", "2026-12-19_staff2_in"), {
      uid: "staff2",
      staffName: "Staff 2",
      date: "2026-12-19",
      type: "in",
      timestamp: Timestamp.now(),
      lat: 11.5564,
      lng: 104.9282,
      accuracy: 10,
      distance: 10,
      shiftStart: "08:00",
      lateMinutes: 15,
      deduction: 2,
      deductionMode: "fixed",
      currency: "USD",
    });
    await setDoc(doc(db, "auditLogs", "log1"), {
      actorUid: "admin1",
      action: "TEST",
    });
  });

  const adminDb = testEnv.authenticatedContext("admin1").firestore();
  const managerDb = testEnv.authenticatedContext("manager1").firestore();
  const staff1Db = testEnv.authenticatedContext("staff1").firestore();
  const disabledDb = testEnv.authenticatedContext("disabled1").firestore();

  // 1. Staff CAN read settings & own staffSchedule; CANNOT read others
  await assertSucceeds(getDoc(doc(staff1Db, "settings", "attendance")));
  await assertSucceeds(getDoc(doc(staff1Db, "staffSchedule", "staff1")));
  await assertFails(getDoc(doc(staff1Db, "staffSchedule", "manager1")));

  // 2. Staff CAN read own staff/{uid} and settings/payroll; CANNOT read others' staff/{uid}, write staff/{uid}, read others' attendance, or read auditLogs
  await assertSucceeds(getDoc(doc(staff1Db, "staff", "staff1")));
  await assertFails(getDoc(doc(staff1Db, "staff", "staff2")));
  await assertFails(setDoc(doc(staff1Db, "staff", "staff1"), { baseSalary: 9999 }));
  await assertSucceeds(getDoc(doc(staff1Db, "settings", "payroll")));
  await assertFails(setDoc(doc(staff1Db, "settings", "payroll"), { workingDaysPerMonth: 10 }));
  await assertFails(getDoc(doc(staff1Db, "attendance", "2026-12-19_staff2_in")));
  await assertFails(getDoc(doc(staff1Db, "auditLogs", "log1")));

  // 3. Self-promotion & user role/active writes blocked for staff & manager
  await assertFails(updateDoc(doc(staff1Db, "users", "staff1"), { role: "admin" }));
  await assertFails(updateDoc(doc(managerDb, "users", "manager1"), { role: "admin" }));
  await assertFails(updateDoc(doc(staff1Db, "users", "staff1"), { active: false }));

  // 4. Disabled user cannot read settings
  await assertFails(getDoc(doc(disabledDb, "settings", "attendance")));

  // 5. Manager CAN read all attendance & staffSchedule, and waive ONLY deduction fields with reason
  await assertSucceeds(getDoc(doc(managerDb, "attendance", "2026-12-19_staff2_in")));
  await assertSucceeds(getDoc(doc(managerDb, "staffSchedule", "staff1")));
  await assertSucceeds(
    updateDoc(doc(managerDb, "attendance", "2026-12-19_staff2_in"), {
      deduction: 0,
      editReason: "Rain delay",
      editedByUid: "manager1",
      editedAt: serverTimestamp(),
    })
  );
  // Manager CANNOT mutate non-deduction fields on attendance
  await assertFails(
    updateDoc(doc(managerDb, "attendance", "2026-12-19_staff2_in"), {
      lateMinutes: 0,
      deduction: 0,
      editReason: "Tamper",
      editedByUid: "manager1",
      editedAt: serverTimestamp(),
    })
  );

  // 6. Manager CANNOT read/write other's payroll, other's staff salary, settings write, auditLogs read, or users roles
  await assertFails(getDoc(doc(managerDb, "staff", "staff1")));
  await assertFails(getDoc(doc(managerDb, "payroll", "2026-12_staff1")));
  await assertFails(updateDoc(doc(managerDb, "settings", "attendance"), { radiusMeters: 50 }));
  await assertFails(updateDoc(doc(managerDb, "settings", "payroll"), { workingDaysPerMonth: 20 }));
  await assertFails(getDoc(doc(managerDb, "auditLogs", "log1")));

  // 6b. Manager CAN fix a missing check-out with reason + manualAdjustment + FIX_MISSING_CHECKOUT audit log
  await assertSucceeds(
    setDoc(doc(managerDb, "attendance", "2026-12-19_staff2_out"), {
      uid: "staff2",
      staffName: "Staff 2",
      date: "2026-12-19",
      type: "out",
      timestamp: Timestamp.now(),
      lat: 11.5564,
      lng: 104.9282,
      accuracy: 0,
      distance: 0,
      shiftStart: "08:00",
      lateMinutes: 0,
      deduction: 0,
      deductionMode: "fixed",
      currency: "USD",
      manualAdjustment: true,
      editReason: "Forgot to check out",
      editedByUid: "manager1",
      editedByName: "Manager",
      editedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    setDoc(doc(managerDb, "auditLogs", "fix_log1"), {
      actorUid: "manager1",
      actorName: "Manager",
      action: "FIX_MISSING_CHECKOUT",
      reason: "Forgot to check out",
      timestamp: serverTimestamp(),
    })
  );

  // 7. Attendance create: deterministic ID, request.time, radius, check-out requires check-in
  const validAttendanceBase = {
    uid: "staff1",
    staffName: "Sokha",
    date: "2026-12-20",
    type: "in",
    timestamp: serverTimestamp(),
    lat: 11.5564,
    lng: 104.9282,
    accuracy: 35,
    distance: 0.5,
    maxAccuracyMeters: 60,
    shiftStart: "08:00",
    lateMinutes: 0,
    deduction: 0,
    deductionMode: "fixed",
    currency: "USD",
  };
  await assertFails(
    setDoc(doc(staff1Db, "attendance", "2026-12-20_staff1_in"), {
      ...validAttendanceBase,
      timestamp: Timestamp.now(),
    })
  );
  await assertFails(
    setDoc(doc(staff1Db, "attendance", "2026-12-20_staff1_in"), {
      ...validAttendanceBase,
      distance: 30,
    })
  );
  await assertFails(
    setDoc(doc(staff1Db, "attendance", "2026-12-20_staff1_in"), {
      ...validAttendanceBase,
      distance: 10,
      accuracy: 80,
    })
  );
  await assertFails(
    setDoc(doc(staff1Db, "attendance", "2026-12-20_staff1_out"), {
      ...validAttendanceBase,
      type: "out",
    })
  );
  await assertSucceeds(
    setDoc(doc(staff1Db, "attendance", "2026-12-20_staff1_in"), validAttendanceBase)
  );
  await assertFails(
    setDoc(doc(staff1Db, "attendance", "2026-12-20_staff1_in"), validAttendanceBase)
  );
  await assertSucceeds(
    setDoc(doc(staff1Db, "attendance", "2026-12-20_staff1_out"), {
      ...validAttendanceBase,
      type: "out",
    })
  );

  // 8. Staff CAN read finalized payroll, CANNOT read draft payroll
  await assertSucceeds(getDoc(doc(staff1Db, "payroll", "2026-12_staff1")));
  await assertFails(getDoc(doc(staff1Db, "payroll", "2026-11_staff1")));

  // 9. Payroll immutability: finalized -> edit denied; finalized -> paid allowed; reopen with reason allowed
  await assertFails(updateDoc(doc(adminDb, "payroll", "2026-12_staff1"), { netPay: 999 }));
  await assertSucceeds(
    updateDoc(doc(adminDb, "payroll", "2026-12_staff1"), {
      status: "paid",
      paidAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(adminDb, "payroll", "2026-12_staff1"), {
      status: "draft",
      reopenReason: "Bonus correction",
      reopenedAt: serverTimestamp(),
    })
  );

  // 10. Admin CAN read auditLogs and staff salary
  await assertSucceeds(getDoc(doc(adminDb, "auditLogs", "log1")));
  await assertSucceeds(getDoc(doc(adminDb, "staff", "staff1")));

  // 11. settings/backupMeta: admin can read/write; manager and staff are denied
  await assertSucceeds(
    setDoc(doc(adminDb, "settings", "backupMeta"), {
      lastBackupAt: serverTimestamp(),
      lastBackupBy: "Admin",
      lastBackupType: "json",
    })
  );
  await assertSucceeds(getDoc(doc(adminDb, "settings", "backupMeta")));
  await assertFails(getDoc(doc(managerDb, "settings", "backupMeta")));
  await assertFails(getDoc(doc(staff1Db, "settings", "backupMeta")));
  await assertFails(setDoc(doc(managerDb, "settings", "backupMeta"), { lastBackupBy: "Mgr" }));
  await assertFails(setDoc(doc(staff1Db, "settings", "backupMeta"), { lastBackupBy: "Staff" }));

  // 12. Dual-currency settings/shop & products: staff read-only on prices/rates; manager/admin can write
  await assertSucceeds(
    setDoc(doc(managerDb, "settings", "shop"), {
      exchangeRateKHR: 4100,
      khrRounding: 100,
      displayMode: "both",
      defaultPayCurrency: "KHR",
    })
  );
  await assertSucceeds(getDoc(doc(staff1Db, "settings", "shop")));
  await assertFails(setDoc(doc(staff1Db, "settings", "shop"), { exchangeRateKHR: 5000 }));
  await assertFails(setDoc(doc(adminDb, "settings", "shop"), { exchangeRateKHR: 0 }));

  await assertSucceeds(
    setDoc(doc(managerDb, "products", "latte1"), {
      name: "Iced Latte",
      priceUSD: 2.5,
      priceKHR: 10000,
      stockQty: 10,
    })
  );
  await assertFails(setDoc(doc(staff1Db, "products", "latte1"), { priceUSD: 0.01 }));
  await assertSucceeds(updateDoc(doc(staff1Db, "products", "latte1"), { soldOut: true }));
  await assertSucceeds(updateDoc(doc(staff1Db, "products", "latte1"), { stockQty: 9 }));

  // 13. Sales: staff read own only; validate totalUSD, totalKHR, exchangeRate > 0;
  // immutable except admin/manager void OR staff 10-min self-undo
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(unauthDb, "settings", "shop")));
  await assertFails(getDoc(doc(unauthDb, "sales", "sale1")));

  const ppFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const todayStr = ppFmt.format(new Date());
  const oldDateStr = "2020-01-01";

  await assertFails(
    setDoc(doc(staff1Db, "sales", "saleBad"), {
      date: todayStr,
      cashierUid: "staff1",
      createdAt: serverTimestamp(),
      status: "completed",
      totalUSD: 0,
      totalKHR: 10000,
      exchangeRate: 4100,
    })
  );
  await assertSucceeds(
    setDoc(doc(staff1Db, "sales", "sale1"), {
      date: todayStr,
      cashierUid: "staff1",
      createdAt: serverTimestamp(),
      status: "completed",
      totalUSD: 2.5,
      totalKHR: 10000,
      exchangeRate: 4100,
    })
  );
  await assertSucceeds(
    setDoc(doc(managerDb, "sales", "saleMgr"), {
      date: todayStr,
      cashierUid: "manager1",
      createdAt: serverTimestamp(),
      status: "completed",
      totalUSD: 3.0,
      totalKHR: 12000,
      exchangeRate: 4100,
    })
  );
  await assertFails(getDoc(doc(staff1Db, "sales", "saleMgr"))); // staff cannot read others' sales
  await assertFails(updateDoc(doc(staff1Db, "sales", "sale1"), { totalUSD: 1.0 }));
  await assertSucceeds(
    updateDoc(doc(staff1Db, "sales", "sale1"), {
      status: "voided",
      voidReason: "Staff 10-min self undo",
      voidedByUid: "staff1",
      voidedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    updateDoc(doc(managerDb, "sales", "saleMgr"), {
      status: "voided",
      voidReason: "Customer cancelled",
      voidedByUid: "manager1",
      voidedAt: serverTimestamp(),
    })
  );

  // 14. Day Close: staff can close today once (note required if diff != 0); cannot close twice, edit, or close 2 days ago
  const twoDaysAgoStr = ppFmt.format(new Date(Date.now() - 2 * 24 * 60 * 60 * 1000));
  await assertFails(
    setDoc(doc(staff1Db, "dayClose", twoDaysAgoStr), {
      date: twoDaysAgoStr,
      closedByUid: "staff1",
      closedAt: serverTimestamp(),
      countedUSD: 50,
      countedKHR: 100000,
      diffUSD: 0,
      diffKHR: 0,
    })
  );
  // Staff cannot read last week's dailySummary
  await assertFails(getDoc(doc(staff1Db, "dailySummary", oldDateStr)));
  await assertSucceeds(getDoc(doc(staff1Db, "dailySummary", todayStr)));

  // 15. StockItems & StockMovements: staff cannot create stock items, can adjust qty & write adjust/waste with reason
  await assertFails(
    setDoc(doc(staff1Db, "stockItems", "milk_staff"), { name: "Illegal", qty: 1 })
  );
  await assertSucceeds(
    setDoc(doc(managerDb, "stockItems", "milk1"), {
      name: "Whole Milk",
      unit: "ml",
      qty: 1000,
      minQty: 200,
      costUSD: 0.002,
    })
  );
  await assertSucceeds(getDoc(doc(staff1Db, "stockItems", "milk1")));
  await assertFails(updateDoc(doc(staff1Db, "stockItems", "milk1"), { name: "Hacked" }));
  await assertSucceeds(updateDoc(doc(staff1Db, "stockItems", "milk1"), { qty: -50 })); // negative allowed

  await assertFails(
    setDoc(doc(staff1Db, "stockMovements", "movBad"), {
      stockItemId: "milk1",
      type: "adjust",
      delta: 100,
      reason: "",
      createdByUid: "staff1",
      createdAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    setDoc(doc(staff1Db, "stockMovements", "movAdjust"), {
      stockItemId: "milk1",
      type: "adjust",
      delta: 100,
      reason: "Physical count",
      createdByUid: "staff1",
      createdAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    setDoc(doc(staff1Db, "stockMovements", "movSale"), {
      stockItemId: "milk1",
      type: "out_sale",
      delta: -200,
      createdByUid: "staff1",
      createdAt: serverTimestamp(),
    })
  );
  await assertFails(updateDoc(doc(adminDb, "stockMovements", "movSale"), { delta: 0 }));

  // 16. Expenses, Stock Purchases & Day Close Lock
  // Staff can add an expense & stockPurchase today before dayClose
  await assertSucceeds(
    setDoc(doc(staff1Db, "expenses", "exp_staff_today"), {
      date: todayStr,
      dateKey: todayStr,
      createdByUid: "staff1",
      createdAt: serverTimestamp(),
      amount: 10000,
      amountUSD: 2.44,
      exchangeRate: 4100,
      currency: "KHR",
      paidFrom: "drawer",
      status: "pending",
      category: "Ice",
      note: "Morning ice",
    })
  );
  await assertSucceeds(
    setDoc(doc(staff1Db, "stockPurchases", "pur1"), {
      date: todayStr,
      createdByUid: "staff1",
      createdAt: serverTimestamp(),
      amount: 10,
      amountUSD: 10,
      exchangeRate: 4100,
      currency: "USD",
      paidFrom: "drawer",
    })
  );
  await assertFails(updateDoc(doc(staff1Db, "stockPurchases", "pur1"), { amount: 1 }));

  // Staff can read today's expense, CANNOT edit, delete, or approve it
  await assertSucceeds(getDoc(doc(staff1Db, "expenses", "exp_staff_today")));
  await assertFails(updateDoc(doc(staff1Db, "expenses", "exp_staff_today"), { amount: 1 }));
  await assertFails(updateDoc(doc(staff1Db, "expenses", "exp_staff_today"), { status: "approved" }));
  await assertFails(deleteDoc(doc(staff1Db, "expenses", "exp_staff_today")));
  await assertFails(deleteDoc(doc(adminDb, "expenses", "exp_staff_today"))); // no deletes even by admin

  // Staff CANNOT add an expense for last week
  await assertFails(
    setDoc(doc(staff1Db, "expenses", "exp_staff_old"), {
      date: oldDateStr,
      dateKey: oldDateStr,
      createdByUid: "staff1",
      createdAt: serverTimestamp(),
      amount: 5,
      amountUSD: 5,
      exchangeRate: 4100,
      currency: "USD",
      paidFrom: "drawer",
      status: "pending",
    })
  );

  // Staff closes today once (note required if diff != 0)
  await assertFails(
    setDoc(doc(staff1Db, "dayClose", todayStr), {
      date: todayStr,
      closedByUid: "staff1",
      closedAt: serverTimestamp(),
      countedUSD: 45,
      countedKHR: 100000,
      diffUSD: -5,
      diffKHR: 0,
      notes: "",
    })
  );
  await assertSucceeds(
    setDoc(doc(staff1Db, "dayClose", todayStr), {
      date: todayStr,
      closedByUid: "staff1",
      closedAt: serverTimestamp(),
      countedUSD: 50,
      countedKHR: 100000,
      diffUSD: 0,
      diffKHR: 0,
      notes: "",
    })
  );
  // Staff CANNOT close twice or edit submitted close
  await assertFails(
    setDoc(doc(staff1Db, "dayClose", todayStr), {
      date: todayStr,
      closedByUid: "staff1",
      closedAt: serverTimestamp(),
      countedUSD: 60,
      countedKHR: 100000,
      diffUSD: 0,
      diffKHR: 0,
    })
  );
  await assertFails(updateDoc(doc(staff1Db, "dayClose", todayStr), { countedUSD: 60 }));

  // Staff CANNOT add sale, expense, or stockPurchase after dayClose exists for todayStr
  await assertFails(
    setDoc(doc(staff1Db, "sales", "sale_after_close"), {
      date: todayStr,
      cashierUid: "staff1",
      createdAt: serverTimestamp(),
      status: "completed",
      totalUSD: 2.5,
      totalKHR: 10000,
      exchangeRate: 4100,
    })
  );
  await assertFails(
    setDoc(doc(staff1Db, "expenses", "exp_after_close"), {
      date: todayStr,
      dateKey: todayStr,
      createdByUid: "staff1",
      createdAt: serverTimestamp(),
      amount: 5,
      amountUSD: 5,
      exchangeRate: 4100,
      currency: "USD",
      paidFrom: "drawer",
      status: "pending",
    })
  );
  await assertFails(
    setDoc(doc(staff1Db, "stockPurchases", "pur_after_close"), {
      date: todayStr,
      createdByUid: "staff1",
      createdAt: serverTimestamp(),
      amount: 5,
      amountUSD: 5,
      exchangeRate: 4100,
      currency: "USD",
      paidFrom: "drawer",
    })
  );

  // Manager CAN approve, reject (with comment), and void (with reason)
  await assertSucceeds(
    updateDoc(doc(managerDb, "expenses", "exp_staff_today"), {
      status: "approved",
      reviewedByUid: "manager1",
    })
  );
  await assertFails(
    updateDoc(doc(managerDb, "expenses", "exp_staff_today"), {
      status: "rejected",
      reviewComment: "",
    })
  );
  await assertSucceeds(
    updateDoc(doc(managerDb, "expenses", "exp_staff_today"), {
      status: "rejected",
      reviewComment: "Not authorized",
    })
  );
  await assertSucceeds(
    updateDoc(doc(managerDb, "expenses", "exp_staff_today"), {
      status: "voided",
      voidReason: "Duplicate entry",
    })
  );

  console.log("ALL FIRESTORE RULES TESTS PASSED");
} finally {
  await testEnv.cleanup();
}
