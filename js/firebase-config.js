// Firebase Modular SDK v11.0.2 (ESM via gstatic CDN - zero build step for GitHub Pages)
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  createUserWithEmailAndPassword,
  deleteUser,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  writeBatch,
  increment,
  onSnapshot,
  onSnapshotsInSync,
  collection,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  getDocs,
  serverTimestamp,
  Timestamp,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

/**
 * Replace these placeholder values with your Firebase project's web app config
 * from Firebase Console -> Project Settings -> General -> Your apps.
 */
export const firebaseConfig = {
  apiKey: "AIzaSyDskWk2MCcnlLTmAHf5c35t001yfsssuss",
  authDomain: "cafe-attendance-pos.firebaseapp.com",
  projectId: "cafe-attendance-pos",
  storageBucket: "cafe-attendance-pos.firebasestorage.app",
  messagingSenderId: "127406511611",
  appId: "1:127406511611:web:ad697a93f3bb456db7675e",
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
let firestoreInstance;
try {
  firestoreInstance = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
} catch {
  firestoreInstance = getFirestore(app);
}
export const db = firestoreInstance;

export const DEFAULT_ATTENDANCE_SETTINGS = {
  storeLat: 11.5564, // Default: Phnom Penh
  storeLng: 104.9282,
  radiusMeters: 25,
  maxAccuracyMeters: 60,
  graceMinutes: 10,
  defaultShiftStart: "08:00",
  staffShifts: {}, // { [uid]: { name: "Sokha", shiftStart: "08:00" } }
  deductionMode: "fixed", // "fixed" | "perMinute" | "tiered"
  fixedAmount: 2,
  perMinuteAmount: 0.1,
  tiers: [
    { fromMin: 1, toMin: 15, amount: 1 },
    { fromMin: 16, toMin: 30, amount: 2 },
    { fromMin: 31, toMin: null, amount: 5 },
  ],
  currency: "USD",
};

/**
 * Fetch user profile from `users/{uid}`.
 * Falls back to basic auth info with role "staff" if no profile doc exists yet.
 */
export async function getUserProfile(user) {
  if (!user) return null;
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (snap.exists()) {
      const data = snap.data();
      return {
        uid: user.uid,
        email: user.email || "",
        name: data.name || data.displayName || user.displayName || user.email || "Staff",
        role: data.role || "staff",
      };
    }
  } catch (err) {
    console.warn("Could not load users/{uid} profile:", err);
  }
  return {
    uid: user.uid,
    email: user.email || "",
    name: user.displayName || user.email || "Staff",
    role: "staff",
  };
}

/**
 * Load attendance settings from `settings/attendance`.
 */
export async function loadAttendanceSettings() {
  const snap = await getDoc(doc(db, "settings", "attendance"));
  if (!snap.exists()) {
    return { ...DEFAULT_ATTENDANCE_SETTINGS };
  }
  return {
    ...DEFAULT_ATTENDANCE_SETTINGS,
    ...snap.data(),
  };
}

import { DEFAULT_SHOP_SETTINGS } from "./money.js";
import { DEFAULT_PAYROLL_SETTINGS } from "./payroll-calc.js";

/**
 * Load shop settings from `settings/shop` (exchange rate, KHR rounding, display mode).
 */
export async function loadShopSettings() {
  try {
    const snap = await getDoc(doc(db, "settings", "shop"));
    if (!snap.exists()) {
      return { ...DEFAULT_SHOP_SETTINGS };
    }
    return {
      ...DEFAULT_SHOP_SETTINGS,
      ...snap.data(),
    };
  } catch (err) {
    console.warn("Could not load settings/shop:", err);
    return { ...DEFAULT_SHOP_SETTINGS };
  }
}

/**
 * Load payroll settings from `settings/payroll` (monthlyPayMode, workingDaysPerMonth).
 */
export async function loadPayrollSettings() {
  try {
    const snap = await getDoc(doc(db, "settings", "payroll"));
    if (!snap.exists()) {
      return { ...DEFAULT_PAYROLL_SETTINGS };
    }
    return {
      ...DEFAULT_PAYROLL_SETTINGS,
      ...snap.data(),
    };
  } catch (err) {
    console.warn("Could not load settings/payroll:", err);
    return { ...DEFAULT_PAYROLL_SETTINGS };
  }
}

export {
  initializeApp,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  createUserWithEmailAndPassword,
  deleteUser,
  signOut,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  writeBatch,
  increment,
  onSnapshot,
  onSnapshotsInSync,
  collection,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  getDocs,
  serverTimestamp,
  Timestamp,
};
