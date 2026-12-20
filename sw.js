const CACHE_NAME = "cafe-attendance-v18";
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
  "./backup.html",
  "./css/styles.css",
  "./js/firebase-config.js",
  "./js/roles.js",
  "./js/auth-guard.js",
  "./js/login.js",
  "./js/home-dashboard.js",
  "./js/geo.js",
  "./js/deduction.js",
  "./js/payroll-calc.js",
  "./js/audit.js",
  "./js/staff.js",
  "./js/admin.js",
  "./js/payroll-admin.js",
  "./js/payslip.js",
  "./js/staff-manage.js",
  "./js/backup.js",
  "./js/backup-crypto.js",
  "./manifest.json",
  "./icons/icon-192.svg",
  "./icons/icon-512.svg",
  "./icons/cafe-pallet-logo.jpg"
];

const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];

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
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);

  // Cache-first for Google Fonts so Inter & Khmer work offline
  if (FONT_HOSTS.includes(url.hostname)) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((res) => {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          return res;
        });
      })
    );
    return;
  }

  // Never intercept Firebase Auth, Firestore, or any cross-origin API requests
  if (url.origin !== self.location.origin) {
    return;
  }

  // Network-first with no-store for HTML / index.html so entry page is never served stale
  const isHtml =
    event.request.mode === "navigate" ||
    url.pathname.endsWith(".html") ||
    url.pathname.endsWith("/");

  if (isHtml) {
    event.respondWith(
      fetch(new Request(event.request, { cache: "no-store" }))
        .then((res) => {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          return res;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  // Network-first for local JS/CSS/images with cache fallback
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
