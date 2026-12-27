# Cafe Staff Attendance Module (វត្តមានបុគ្គលិក)

Mobile-first, bilingual (Khmer + English) GPS Staff Attendance PWA built with modular vanilla JS, Firebase Auth, and Cloud Firestore. Designed to run as a static site on **GitHub Pages** (HTTPS) with zero build tools.

## Project Files

- `index.html` & `js/staff.js`: Staff Check In / Check Out page, high-accuracy GPS check (15s timeout), Haversine distance + accuracy validation, today's status, and recent history.
- `admin.html` & `js/admin.js`: Admin attendance dashboard (`role == "admin"`), store GPS & deduction settings (`settings/attendance`), attendance table with date/staff filters, monthly summary per staff, CSV export, and deduction edit/waive with required reason audit log.
- `payroll-admin.html` & `js/payroll-admin.js`: Admin Payroll dashboard (`staff/{uid}`, `payroll/{YYYY-MM}_{uid}`, `auditLogs`), monthly payroll generation, draft editing, late-day drill-down, finalize/mark paid/reopen with reason, CSV export, and printable A5/A4 payslips.
- `payslip.html` & `js/payslip.js`: Staff/Manager/Admin read-only "My Payslip" page featuring the **This month so far / ប្រាក់ខែបច្ចុប្បន្ន** running salary estimate (with month selector, dual-currency equivalent, day-by-day breakdown, and missing check-out alerts) plus finalized/paid payslips and late arrival history.
- `js/payroll-calc.js` & `js/audit.js`: Pure payroll aggregation/calculation logic and `auditLogs` writer.
- `tests/payroll.test.mjs` & `tests/test-runner.html`: Unit test cases for payroll aggregation, waived deductions, daily/monthly salaries, and negative netPay checks.
- `js/firebase-config.js`: Firebase v11 modular SDK setup, `getUserProfile`, and `loadAttendanceSettings`.
- `js/geo.js`: Haversine distance formula, `navigator.geolocation.getCurrentPosition` wrapper (`enableHighAccuracy: true`, `timeout: 15000`), and radius/accuracy validation.
- `js/deduction.js`: `lateMinutes` and `deduction` snapshot calculations (`fixed`, `perMinute`, `tiered`).
- `css/styles.css`: Mobile-first responsive styles with Khmer + English font support.
- `firestore.rules`: Strict Firestore Security Rules enforcing `request.time`, `uid == request.auth.uid`, `distance <= radiusMeters`, `accuracy <= radiusMeters`, and admin-only edits.
- `manifest.json`, `sw.js`, `icons/`: PWA support for "Add to Home Screen".

---

## Step 1: Firebase Setup

1. Open [Firebase Console](https://console.firebase.google.com/) and select your Cafe Management System project.
2. **Get Web Config**:
   - Go to **Project Settings → General → Your apps → Web app**.
   - Copy `firebaseConfig` and paste it into `js/firebase-config.js`.
3. **Enable Email/Password Auth**:
   - Go to **Authentication → Sign-in method** and ensure **Email/Password** is enabled.
4. **Authorize your GitHub Pages Domain**:
   - Go to **Authentication → Settings → Authorized domains**.
   - Click **Add domain** and enter `<your-github-username>.github.io`.
5. **Create First Admin User**:
   - Create a user in **Authentication → Users** (or use an existing user) and copy their **User UID**.
   - In **Firestore Database**, create a document at `users/<ADMIN_UID>`:
     ```json
     {
       "name": "Admin Name",
       "role": "admin"
     }
     ```
   - Staff users can have `"role": "staff"` (or no doc, which defaults to `"staff"`).
6. **Deploy Firestore Security Rules**:
   - Copy the contents of `firestore.rules` into **Firestore Database → Rules** and click **Publish** (or deploy with `firebase deploy --only firestore:rules`).
   - Note: `firestore.rules` requires `settings/attendance` to exist before staff can check in. Sign in to `admin.html` first and click **Save Settings** to create `settings/attendance`.
7. **Firestore Index (Staff History Query)**:
   - On first load of `index.html`, the query `where("uid", "==", uid) + orderBy("timestamp", "desc")` may log a link in the browser console to create a composite index (`uid` ASC, `timestamp` DESC). Click that link once to create it automatically.

---

## Step 2: Deploy to GitHub Pages

1. Push this folder to the GitHub repository (`https://github.com/VinSong04/pallet`).
2. Open your repository on GitHub → **Settings → Pages**.
3. Under **Build and deployment**:
   - **Source**: Deploy from a branch
   - **Branch**: `main` (and `/ (root)`)
4. Click **Save**. Your site is live at:
   `https://vinsong04.github.io/pallet/`
5. **Firebase Authorized Domain**: In Firebase Console → **Authentication → Settings → Authorized domains**, ensure `vinsong04.github.io` is listed (domain stays `vinsong04.github.io` regardless of repository name).
6. Open on your phone in Safari (iOS) or Chrome (Android) over HTTPS and tap **Add to Home Screen** to install it as a PWA.

---

## Step 3: Production Deployment Checklist

- **Deploy Firestore Security Rules separately from GitHub Pages**:
  - Run `firebase deploy --only firestore:rules` (and `firebase deploy --only firestore:indexes` if you use `firestore.indexes.json`), OR copy `firestore.rules` into **Firebase Console → Firestore Database → Rules** and click **Publish**.
- **Authorized Domains**:
  - Ensure `<your-github-username>.github.io` is added in **Firebase Console → Authentication → Settings → Authorized domains**.
- **Service Worker Cache Version Bump**:
  - Whenever you deploy changes, bump `CACHE_NAME` in `sw.js` (e.g., `cafe-attendance-v29` → `cafe-attendance-v30`). Users refresh once (or close and reopen the installed PWA) to activate the new worker.
- **Public Firebase Web Config & Secrets**:
  - `firebaseConfig` in `js/firebase-config.js` is **public by design** in static web apps; all data protection is enforced by `firestore.rules`.
  - **Never** commit Firebase Admin SDK service account keys, `.env` secrets, or private tokens to the repository.
- **Admin Role Setup (Safe Bootstrap)**:
  - Admin access is determined exclusively by `users/{uid}.role == "admin"` in Firestore.
  - Because `firestore.rules` blocks all non-admin writes to `users/{uid}`, a normal user can never promote themselves.
  - Create the first admin manually in **Firebase Console → Firestore Database** by creating `users/<ADMIN_UID>` with `{ "name": "Admin Name", "role": "admin" }`.
- **Schedule / Salary Split Migration Note**:
  - Salary fields (`baseSalary`, `salaryType`, `currency`, `active`) live in `staff/{uid}` (admin-only).
  - Shift schedules (`shiftStart`, `shiftEnd`, `workDays`) live in `staffSchedule/{uid}` (readable by that staff member and admins).
  - If upgrading from an older setup where `shiftStart` was only in `settings/attendance.staffShifts`, open `payroll-admin.html`, edit each staff member, and click **Save** to populate `staffSchedule/{uid}`.
- **Security Rule Limitation Note**:
  - Firestore Security Rules enforce `request.time` timestamps, deterministic `{date}_{uid}_{type}` IDs (blocking duplicate check-ins), `distance <= radiusMeters` (default `25m`), and `accuracy <= maxAccuracyMeters` (default `60m`, admin-editable `10–200m`). Because Rules cannot iterate dynamic `tiers` or parse `"HH:mm"` shift strings, `lateMinutes` and `deduction` are computed client-side at check-in and **cross-checked by the Admin Attendance View**, which flags any mismatch with a `⚠ Mismatch` badge and flags `accuracy > 40m` with a `Low GPS accuracy` badge.

---

## Entry Flow & Role-Based Routing (`index.html` + `js/roles.js` + `js/auth-guard.js`)

The entry flow is **Welcome Page (`index.html`) → Login Popup Modal → Role Home (`location.replace`)**:
- Signed-out users see the Welcome screen with live clock, language toggle (`ខ្មែរ / English`), and **Login** button opening an accessible modal (`role="dialog"`, focus trap, `ESC`/backdrop close, bottom sheet on mobile).
- Already signed-in users see a ~1s Welcome splash with **Continue as `<name>`** and **Switch account** before auto-continuing to `ROLE_CONFIG[role].home`.
- Signing out returns to the Welcome page (`index.html`).

| Role | Home Page | Allowed Pages | Permissions |
|---|---|---|---|
| `admin` | `admin-home.html` | `admin-home.html`, `admin.html`, `payroll-admin.html`, `staff-manage.html`, `attendance.html`, `payslip.html` | Full access (Attendance, Payroll, Settings, Staff & Role Management, Check In/Out, Payslip) |
| `manager` | `manager-home.html` | `manager-home.html`, `admin.html`, `attendance.html`, `payslip.html` | Attendance Admin (view/filter/export, waive deductions with reason), Check In/Out, own Payslip. No Payroll, no Settings, no Role Management, no auditLogs. |
| `staff` | `attendance.html` | `attendance.html`, `payslip.html` | Check In/Out, own Payslip |

- **Adding Staff (`staff-manage.html`)**: Admins can create new staff accounts directly in `staff-manage.html` (creates the Firebase Auth user via a secondary app instance so the admin stays signed in, and writes `users/{uid}`, `staff/{uid}`, and `staffSchedule/{uid}` in one atomic batch).
- **First Admin Setup**: Create the first user in Firebase Authentication, then manually create `users/<ADMIN_UID>` in Firestore with `{ "name": "Admin Name", "email": "...", "role": "admin", "active": true }`.

---

## Dark Design System Tokens (`css/styles.css`)

| Token | Value | Usage |
|---|---|---|
| `--bg-page` | `#121820` | Main page background |
| `--bg-base` | `#1A222C` | Header, mobile drawer, desktop sidebar, `theme-color` |
| `--surface` | `#222C38` | Cards, login card |
| `--surface-raised` | `#2A3644` | Secondary buttons, modals, table headers |
| `--border` | `#34414F` | Subtle borders & dividers |
| `--text` | `#EEF2F6` | Primary text |
| `--text-muted` | `#9AA8B8` | Labels & secondary text |
| `--accent` | `#E3A857` | Primary CTA, active nav highlight, logo |
| `--accent-hover` | `#F0BA6E` | Primary CTA hover |
| `--on-accent` | `#1A222C` | Text on accent buttons |
| `--success` | `#3FBF8A` | On-time, paid, active |
| `--danger` | `#F0646E` | Errors, mismatch, denied |
| `--warning` | `#F2B84B` | Late, low GPS accuracy |
| `--info` | `#5BA8F0` | Waived, role badge, info |

---

## Backup & Export Routine (Free Spark Plan)

- **Monthly Routine**: After finalizing payroll each month, open `backup.html` and click **Download full backup** (optionally encrypted as `.json.enc`).
- **Two Copies Rule**: Keep at least **2 separate copies** of each monthly backup (e.g., private Google Drive + an encrypted USB drive or second admin account). Never store backups in a public folder.
- **Regular Restore Test**: Periodically upload a backup file into the **Dry-Run Preview** on `backup.html` to verify the file decrypts and validates cleanly.

### Optional: Automated Scheduled Backups (Blaze Plan Only)
If you upgrade from the free Spark plan to the **Blaze (pay-as-you-go)** plan, you can schedule automated exports to a Cloud Storage bucket:
- **Cost Warning**: Cloud Storage + Firestore export reads + Cloud Scheduler incur small monthly charges on Blaze (typically a few cents to a few dollars depending on DB size and retention).
- **Export command**:
  ```bash
  gcloud firestore export gs://YOUR_BACKUP_BUCKET/$(date +%F) --project=cafe-attendance-pos
  ```
- **Schedule**: Create a Cloud Scheduler job calling the Firestore `exportDocuments` REST API or a scheduled Cloud Function.
- **Restore command**:
  ```bash
  gcloud firestore import gs://YOUR_BACKUP_BUCKET/YYYY-MM-DD --project=cafe-attendance-pos
  ```

---

## Step 4: Manual QA Script (Pre-Production)

1. **Check-In Inside Radius**: Sign in as a non-admin staff user in `index.html` within `radiusMeters` of the store → tap **Check In** → verify record is created in `attendance/{YYYY-MM-DD}_{uid}_in` and duplicate check-in is blocked.
2. **Check-In Outside Radius**: Move outside `radiusMeters` (or test with a farther store coordinate) → tap **Check In** → verify UI blocks it with distance/accuracy error and **Retry** button, and Firestore rules reject any direct write with `distance > radiusMeters`.
3. **Late Deduction Applied**: Check in more than `graceMinutes` (10 min) after `staffSchedule/{uid}.shiftStart` → verify `lateMinutes > 0` and `deduction` matches `settings/attendance`.
4. **Generate Payroll**: Sign in as admin in `payroll-admin.html` → select month → click **Generate Payroll** → verify `daysWorked`, `lateCount`, `totalLateDeduction`, and `netPay`.
5. **Finalize, Mark Paid & Print**: Click **Finalize Month** (confirm dialog) → click **Paid** (confirm dialog) → click **🖨** to verify A5/A4 print payslip layout with breakdown and signature lines.
6. **Staff My Payslip**: Sign in as staff in `payslip.html` → verify only their own `finalized`/`paid` payslips and late history are visible.
7. **Immutability Check**: From browser DevTools console (authenticated as staff or admin), attempt to `updateDoc` a `finalized` payroll doc's `netPay` directly → verify Firestore rejects with `permission-denied`.

---

## Dual-Currency Sales, Stock & Reports (USD + KHR)

- **Shared Money Module (`js/money.js`)**: Centralizes all USD/KHR conversions, KHR rounding (`100` / `500` / `1000` riels), proportional discounts, mixed cash payment math, day-close diffs, and formatting (`formatUSD`, `formatKHR`, `formatBoth`).
- **Shop Settings (`settings/shop`)**: Stores `exchangeRateKHR` (default `4100`), `khrRounding` (default `100`), `displayMode` (`"both" | "usd" | "khr"`), `defaultPayCurrency` (`"USD" | "KHR"`), and optional `khqrImageUrl`, configurable in `menu-manage.html`.
- **Immutable Exchange Rate Snapshots**:
  - Products keep `priceUSD` as canonical and an optional `priceKHR` override (otherwise computed as `priceUSD × exchangeRateKHR` rounded to `khrRounding`).
  - Every sale line in `sales/{id}` snapshots `unitPriceUSD`, `unitPriceKHR`, and `costSnapshotUSD`, and the sale snapshots `exchangeRate`. Changing the shop exchange rate or menu prices later **never alters historical sales or reports**.
  - Stock purchases (`stockPurchases`) and expenses (`expenses`) store the original `amount`, `currency`, `exchangeRate` snapshot, and computed `amountUSD` so monthly profit stays in USD while preserving the original currency.
- **Mixed Cash & Day Close**:
  - `sell.html` supports mixed USD + KHR cash payments (`paidFraction = receivedUSD/totalUSD + receivedKHR/totalKHR >= 1`), selectable change currency, category tabs, sold-out toggles, idempotent sale IDs, offline multi-tab persistence (`persistentLocalCache`), staff 10-minute self-undo, and automatic recipe-based `stockItems` / `stockMovements` (`out_sale` / `in_void`) updates.
  - `day-close.html` (admin/manager only) tracks expected and counted cash separately in USD and KHR (`dayClose/{YYYY-MM-DD}`), prefilling opening floats from the previous day's counted cash, and flags non-zero differences in `reports.html`.
- **Firestore Indexes (`firestore.indexes.json`)**:
  - Composite indexes for `sales` (`date ASC, createdAt DESC` and `cashierUid ASC, date ASC, createdAt DESC`), `stockMovements` (`stockItemId ASC, createdAt DESC`), `stockPurchases` (`date DESC, createdAt DESC`), and `expenses` (`date DESC, createdAt DESC`). Deploy with `firebase deploy --only firestore:indexes`.
