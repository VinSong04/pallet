import {
  auth,
  db,
  onAuthStateChanged,
  signOut,
  doc,
  getDoc,
} from "./firebase-config.js";
import { ROLE_CONFIG, PAGE_META, isValidRole, isPageAllowed, getRoleHome } from "./roles.js";

export const ACCOUNT_DISABLED_MSG =
  "Your account is not set up or is disabled. Please contact the manager. / គណនីរបស់អ្នកមិនទាន់ត្រូវបានរៀបចំ ឬត្រូវបានបិទ។ សូមទាក់ទងអ្នកគ្រប់គ្រង។";

/**
 * Fetch strict user profile from `users/{uid}`.
 * Returns { ok: true, profile } or { ok: false, reason }.
 */
export async function fetchStrictUserProfile(user) {
  if (!user) return { ok: false, reason: "NO_USER" };
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (!snap.exists()) {
      return { ok: false, reason: "MISSING_DOC" };
    }
    const data = snap.data();
    if (data.active === false) {
      return { ok: false, reason: "DISABLED" };
    }
    if (!isValidRole(data.role)) {
      return { ok: false, reason: "UNKNOWN_ROLE" };
    }
    return {
      ok: true,
      profile: {
        uid: user.uid,
        email: user.email || data.email || "",
        name: data.name || user.displayName || user.email || "User",
        role: data.role,
        active: data.active !== false,
      },
    };
  } catch (err) {
    console.error("Error fetching users/{uid}:", err);
    return { ok: false, reason: "FETCH_ERROR" };
  }
}

/**
 * Render role-filtered navigation links + Sign Out button into `.header-actions`.
 */
export function renderRoleNav(profile, currentPage) {
  const container = document.querySelector(".header-actions");
  if (!container) return;

  const allowedPages = ROLE_CONFIG[profile.role]?.pages || [];
  container.innerHTML = "";

  for (const page of allowedPages) {
    const meta = PAGE_META[page] || { label: page, icon: "" };
    const link = document.createElement("a");
    link.href = `./${page}`;
    link.className = page === currentPage ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm";
    link.textContent = `${meta.icon} ${meta.label}`.trim();
    container.appendChild(link);
  }

  const logoutBtn = document.createElement("button");
  logoutBtn.type = "button";
  logoutBtn.className = "btn btn-secondary btn-sm";
  logoutBtn.textContent = "ចាកចេញ / Sign Out";
  logoutBtn.addEventListener("click", async () => {
    await signOut(auth);
    window.location.replace("./index.html");
  });
  container.appendChild(logoutBtn);
}

/**
 * Protect a page with role-based routing.
 * Calls `onAuthorized(profile)` only when signed in, active, and allowed on `currentPage`.
 */
export function requireRoleGuard(currentPage, onAuthorized) {
  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      window.location.replace("./index.html");
      return;
    }

    const res = await fetchStrictUserProfile(user);
    if (!res.ok) {
      sessionStorage.setItem("auth_error", ACCOUNT_DISABLED_MSG);
      await signOut(auth);
      window.location.replace("./index.html");
      return;
    }

    const { profile } = res;
    if (!isPageAllowed(profile.role, currentPage)) {
      window.location.replace(`./${getRoleHome(profile.role)}`);
      return;
    }

    renderRoleNav(profile, currentPage);
    await onAuthorized(profile);
  });
}
