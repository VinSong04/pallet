/**
 * Firestore Security Rules test suite (Firebase Emulator + @firebase/rules-unit-testing).
 *
 * Run with:
 *   npm install --save-dev @firebase/rules-unit-testing firebase
 *   firebase emulators:exec --only firestore "node tests/firestore-rules.test.mjs"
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
  // Seed admin user, settings, staff salary, staffSchedule, and payroll docs
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "users", "admin1"), { role: "admin", name: "Admin" });
    await setDoc(doc(db, "users", "staff1"), { role: "staff", name: "Sokha" });
    await setDoc(doc(db, "settings", "attendance"), {
      storeLat: 11.5564,
      storeLng: 104.9282,
      radiusMeters: 25,
      graceMinutes: 10,
    });
    await setDoc(doc(db, "staff", "staff1"), {
      name: "Sokha",
      baseSalary: 300,
      salaryType: "monthly",
      currency: "USD",
      active: true,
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
      date: "2026-12-19",
      type: "in",
    });
  });

  const staff1Db = testEnv.authenticatedContext("staff1").firestore();
  const adminDb = testEnv.authenticatedContext("admin1").firestore();

  // 1. Staff CAN read settings & own staffSchedule
  await assertSucceeds(getDoc(doc(staff1Db, "settings", "attendance")));
  await assertSucceeds(getDoc(doc(staff1Db, "staffSchedule", "staff1")));

  // 2. Staff CANNOT read staff/{uid} (salary), other's schedule, other's attendance, or auditLogs
  await assertFails(getDoc(doc(staff1Db, "staff", "staff1")));
  await assertFails(getDoc(doc(staff1Db, "staffSchedule", "staff2")));
  await assertFails(getDoc(doc(staff1Db, "attendance", "2026-12-19_staff2_in")));
  await assertFails(getDoc(doc(staff1Db, "auditLogs", "log1")));

  // 3. Staff CANNOT self-promote in users/{uid} or edit settings
  await assertFails(setDoc(doc(staff1Db, "users", "staff1"), { role: "admin" }));
  await assertFails(updateDoc(doc(staff1Db, "settings", "attendance"), { radiusMeters: 9999 }));

  // 4. Staff CANNOT check in with fake client timestamp or distance > radiusMeters
  const validAttendanceBase = {
    uid: "staff1",
    staffName: "Sokha",
    date: "2026-12-20",
    type: "in",
    timestamp: serverTimestamp(),
    lat: 11.5564,
    lng: 104.9282,
    accuracy: 10,
    distance: 12,
    shiftStart: "08:00",
    lateMinutes: 0,
    deduction: 0,
    deductionMode: "fixed",
    currency: "USD",
  };
  await assertFails(
    setDoc(doc(staff1Db, "attendance", "2026-12-20_staff1_in"), {
      ...validAttendanceBase,
      timestamp: Timestamp.now(), // client-supplied time rejected
    })
  );
  await assertFails(
    setDoc(doc(staff1Db, "attendance", "2026-12-20_staff1_in"), {
      ...validAttendanceBase,
      distance: 30, // > 25m rejected
    })
  );

  // 5. Staff CANNOT check out before checking in
  await assertFails(
    setDoc(doc(staff1Db, "attendance", "2026-12-20_staff1_out"), {
      ...validAttendanceBase,
      type: "out",
    })
  );

  // 6. Staff CAN check in once, CANNOT duplicate check-in, CAN check out after check-in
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

  // 7. Staff CAN read finalized payroll, CANNOT read draft payroll
  await assertSucceeds(getDoc(doc(staff1Db, "payroll", "2026-12_staff1")));
  await assertFails(getDoc(doc(staff1Db, "payroll", "2026-11_staff1")));

  // 8. Payroll immutability: finalized -> edit denied; finalized -> paid allowed; reopen with reason allowed
  await assertFails(
    updateDoc(doc(adminDb, "payroll", "2026-12_staff1"), { netPay: 999 })
  );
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

  console.log("ALL FIRESTORE RULES TESTS PASSED");
} finally {
  await testEnv.cleanup();
}
