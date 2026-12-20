import {
  auth,
  db,
  onAuthStateChanged,
  signOut,
  doc,
  getDoc,
} from "./firebase-config.js";
import { ROLE_CONFIG, PAGE_META, isValidRole, isPageAllowed, getRoleHome } from "./roles.js";
import { iconSvg } from "./icons.js";

export const ACCOUNT_DISABLED_MSG =
  "Your account is not set up or is disabled. Please contact the manager.";

export async function fetchStrictUserProfile(user) {
  if (!user) return { ok: false, reason: "NO_USER" };
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (!snap.exists()) return { ok: false, reason: "MISSING_DOC" };
    const data = snap.data();
    if (data.active === false) return { ok: false, reason: "DISABLED" };
    if (!isValidRole(data.role)) return { ok: false, reason: "UNKNOWN_ROLE" };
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

function buildNavLinks(allowedPages, currentPage) {
  const list = document.createElement("nav");
  list.className = "nav-list";
  for (const page of allowedPages) {
    const meta = PAGE_META[page] || { label: page, icon: "home" };
    const link = document.createElement("a");
    link.href = `./${page}`;
    link.className = page === currentPage ? "nav-link active" : "nav-link";
    link.innerHTML = `${iconSvg(meta.icon)}<span>${meta.label}</span>`;
    list.appendChild(link);
  }
  return list;
}

function createSignOutButton() {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn-secondary";
  btn.style.width = "100%";
  btn.innerHTML = `${iconSvg("logOut")}<span>Sign Out</span>`;
  btn.addEventListener("click", async () => {
    await signOut(auth);
    window.location.replace("./index.html");
  });
  return btn;
}

/**
 * Render mobile slim header (role badge + hamburger), slide-over drawer,
 * desktop left sidebar, and staff mobile bottom tab bar from ROLE_CONFIG[role].
 */
export function renderRoleNav(profile, currentPage) {
  const allowedPages = ROLE_CONFIG[profile.role]?.pages || [];
  const headerActions = document.querySelector(".header-actions");

  // 1. Mobile Header Actions: Role Badge + Hamburger
  if (headerActions) {
    headerActions.innerHTML = "";
    const roleBadge = document.createElement("span");
    roleBadge.className = "badge badge-info";
    roleBadge.textContent = profile.role.toUpperCase();
    headerActions.appendChild(roleBadge);

    const hamburger = document.createElement("button");
    hamburger.type = "button";
    hamburger.className = "hamburger-btn";
    hamburger.setAttribute("aria-label", "Open menu");
    hamburger.innerHTML = iconSvg("menu");
    headerActions.appendChild(hamburger);

    // 2. Mobile Slide-Over Drawer
    let backdrop = document.getElementById("navBackdrop");
    let drawer = document.getElementById("navDrawer");
    if (!backdrop) {
      backdrop = document.createElement("div");
      backdrop.id = "navBackdrop";
      backdrop.className = "nav-backdrop hidden";
      document.body.appendChild(backdrop);
    }
    if (!drawer) {
      drawer = document.createElement("aside");
      drawer.id = "navDrawer";
      drawer.className = "nav-drawer hidden";
      document.body.appendChild(drawer);
    }

    drawer.innerHTML = `
      <div>
        <div class="row-between" style="margin-bottom: 16px;">
          <div>
            <strong>${profile.name}</strong>
            <div class="text-muted">${profile.role.toUpperCase()}</div>
          </div>
          <button id="closeDrawerBtn" class="btn btn-ghost icon-btn" type="button" aria-label="Close menu">${iconSvg("x")}</button>
        </div>
      </div>
    `;
    drawer.firstElementChild.appendChild(buildNavLinks(allowedPages, currentPage));
    drawer.appendChild(createSignOutButton());

    const toggleDrawer = (open) => {
      drawer.classList.toggle("hidden", !open);
      backdrop.classList.toggle("hidden", !open);
    };
    hamburger.addEventListener("click", () => toggleDrawer(true));
    backdrop.addEventListener("click", () => toggleDrawer(false));
    drawer.querySelector("#closeDrawerBtn").addEventListener("click", () => toggleDrawer(false));

    // 4. Staff Mobile Bottom Tab Bar
    if (profile.role === "staff") {
      document.body.classList.add("has-bottom-bar");
      let tabBar = document.getElementById("staffBottomBar");
      if (!tabBar) {
        tabBar = document.createElement("nav");
        tabBar.id = "staffBottomBar";
        tabBar.className = "bottom-tab-bar";
        tabBar.innerHTML = `
          <a href="./attendance.html" class="bottom-tab-item ${currentPage === "attendance.html" ? "active" : ""}">
            ${iconSvg("mapPin")}<span>Check In</span>
          </a>
          <a href="./payslip.html" class="bottom-tab-item ${currentPage === "payslip.html" ? "active" : ""}">
            ${iconSvg("dollar")}<span>My Payslip</span>
          </a>
          <button type="button" id="bottomMenuBtn" class="bottom-tab-item">
            ${iconSvg("menu")}<span>Menu</span>
          </button>
        `;
        document.body.appendChild(tabBar);
        tabBar.querySelector("#bottomMenuBtn").addEventListener("click", () => toggleDrawer(true));
      }
    }
  }

  // 3. Desktop Left Sidebar (wrap .app-header and main into .app-shell once)
  if (!document.querySelector(".app-shell")) {
    const header = document.querySelector(".app-header");
    const main = document.querySelector("main");
    if (header && main) {
      const shell = document.createElement("div");
      shell.className = "app-shell";

      const sidebar = document.createElement("aside");
      sidebar.className = "app-sidebar no-print";
      sidebar.innerHTML = `
        <div>
          <img src="./icons/cafe-pallet-logo.jpg" alt="Cafe Pallet" class="sidebar-logo-img" />
          <div class="brand" style="margin-bottom: 20px;">
            <div>
              <div class="brand-title">Cafe Pallet</div>
              <div class="brand-sub">${profile.name} (${profile.role})</div>
            </div>
          </div>
        </div>
      `;
      sidebar.firstElementChild.appendChild(buildNavLinks(allowedPages, currentPage));
      sidebar.appendChild(createSignOutButton());

      const appMain = document.createElement("div");
      appMain.className = "app-main";
      header.parentNode.insertBefore(shell, header);
      appMain.appendChild(header);
      appMain.appendChild(main);
      shell.appendChild(sidebar);
      shell.appendChild(appMain);
    }
  }
}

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
