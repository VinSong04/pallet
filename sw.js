const CACHE_NAME = "cafe-attendance-v7";
const APP_SHELL = [
  "./",
  "./index.html",
  "./attendance.html",
  "./admin-home.html",
  "./manager-home.html",
  "./admin.html",
  "./payroll-admin.html",
  "./payslip.html",
  "./staff-manage.html",
  "./css/styles.css",
  "./js/firebase-config.js",
  "./js/roles.js",
  "./js/auth-guard.js",
  "./js/login.js",
  "./js/geo.js",
  "./js/deduction.js",
  "./js/payroll-calc.js",
  "./js/audit.js",
  "./js/staff.js",
  "./js/admin.js",
  "./js/payroll-admin.js",
  "./js/payslip.js",
  "./js/staff-manage.js",
  "./manifest.json",
  "./icons/icon-192.svg",
  "./icons/icon-512.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Never cache Firebase / Google APIs or non-GET requests
  if (
    event.request.method !== "GET" ||
    url.origin !== self.location.origin
  ) {
    return;
  }

  // Network-first for HTML/JS/CSS so updates deploy cleanly, with cache fallback
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        const clone = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
