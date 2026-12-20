import {
  firebaseConfig,
  db,
  initializeApp,
  getAuth,
  createUserWithEmailAndPassword,
  deleteUser,
  signOut,
  doc,
  updateDoc,
  writeBatch,
  collection,
  getDocs,
  serverTimestamp,
} from "./firebase-config.js";
import { requireRoleGuard } from "./auth-guard.js";
import { logAudit } from "./audit.js";
import { iconSvg } from "./icons.js";

const loadingSection = document.getElementById("loadingSection");
const manageSection = document.getElementById("manageSection");
const headerSub = document.getElementById("headerSub");

const addStaffModal = document.getElementById("addStaffModal");
const openNewStaffModalBtn = document.getElementById("openNewStaffModalBtn");
const closeNewStaffModalBtn = document.getElementById("closeNewStaffModalBtn");
const cancelNewStaffBtn = document.getElementById("cancelNewStaffBtn");
const addStaffForm = document.getElementById("addStaffForm");
const createStaffBtn = document.getElementById("createStaffBtn");
const createStaffFeedback = document.getElementById("createStaffFeedback");
const usersTableBody = document.getElementById("usersTableBody");
const usersMobileCards = document.getElementById("usersMobileCards");
const tableFeedback = document.getElementById("tableFeedback");
const refreshUsersBtn = document.getElementById("refreshUsersBtn");
if (refreshUsersBtn) refreshUsersBtn.innerHTML = iconSvg("refresh");

function openNewStaffModal() {
  hideElAlert(createStaffFeedback);
  addStaffModal.classList.remove("hidden");
}

function closeNewStaffModal() {
  addStaffModal.classList.add("hidden");
}

openNewStaffModalBtn?.addEventListener("click", openNewStaffModal);
closeNewStaffModalBtn?.addEventListener("click", closeNewStaffModal);
cancelNewStaffBtn?.addEventListener("click", closeNewStaffModal);
addStaffModal?.addEventListener("click", (e) => {
  if (e.target === addStaffModal) closeNewStaffModal();
});

let currentAdmin = null;
let usersList = [];

// Secondary Firebase App instance so creating a user never signs out the admin
const secondaryApp = initializeApp(firebaseConfig, "secondary-staff-creator");
const secondaryAuth = getAuth(secondaryApp);

function showElAlert(el, type, msg) {
  el.className = `alert alert-${type}`;
  el.textContent = msg;
  el.classList.remove("hidden");
}

function hideElAlert(el) {
  el.classList.add("hidden");
}

function countActiveAdmins() {
  return usersList.filter((u) => u.role === "admin" && u.active !== false).length;
}

async function loadUsers() {
  const snap = await getDocs(collection(db, "users"));
  usersList = snap.docs
    .map((d) => ({ uid: d.id, ...d.data() }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  renderUsersTable();
}

function renderUsersTable() {
  if (!usersList.length) {
    usersTableBody.innerHTML = `<tr><td colspan="5" class="text-muted">No users found.</td></tr>`;
    if (usersMobileCards) {
      usersMobileCards.innerHTML = `<div class="mobile-item-card"><span class="text-muted">No users found.</span></div>`;
    }
    return;
  }

  // Mobile Stacked Cards
  if (usersMobileCards) {
    usersMobileCards.innerHTML = usersList
      .map((u) => {
        const isSelf = u.uid === currentAdmin.uid;
        const isActive = u.active !== false;
        const initial = (u.name || u.email || "?").trim().charAt(0).toUpperCase();
        const emailText = u.email ? u.email : "No email saved";
        const statusBadge = isActive
          ? `<span class="badge badge-success">Active</span>`
          : `<span class="badge badge-danger">Disabled</span>`;
        const roleOptions = ["admin", "manager", "staff"]
          .map((r) => `<option value="${r}" ${u.role === r ? "selected" : ""}>${r}</option>`)
          .join("");

        return `
          <div class="mobile-item-card" data-uid="${u.uid}">
            <div class="row-between" style="align-items: flex-start;">
              <div class="row-gap" style="flex: 1; min-width: 0;">
                <div class="avatar-circle">${initial}</div>
                <div style="min-width: 0;">
                  <div class="row-gap">
                    <strong>${u.name || "—"}</strong>
                    ${isSelf ? `<span class="badge badge-info">You</span>` : ""}
                  </div>
                  <div class="text-muted" style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${emailText}</div>
                </div>
              </div>
              <div class="row-gap" style="flex-shrink: 0;">
                <span class="badge badge-muted">${u.role || "staff"}</span>
                ${statusBadge}
              </div>
            </div>

            <div class="row-gap" style="margin-top: 12px;">
              <select class="form-control row-role-select" style="flex: 1; min-width: 110px;" ${isSelf ? "disabled" : ""}>
                ${roleOptions}
              </select>
              <button class="btn btn-secondary btn-sm save-role-btn" type="button" ${isSelf ? "disabled" : ""}>
                Save Role
              </button>
              <button class="btn btn-secondary btn-sm toggle-active-btn" type="button" ${isSelf ? "disabled" : ""}>
                ${isActive ? "Disable" : "Enable"}
              </button>
            </div>

            <details style="margin-top: 10px;">
              <summary class="text-muted" style="cursor: pointer;">Details</summary>
              <div class="text-muted" style="margin-top: 6px; word-break: break-all;">UID: <code>${u.uid}</code></div>
            </details>
          </div>
        `;
      })
      .join("");
  }

  // Desktop Table
  usersTableBody.innerHTML = usersList
    .map((u) => {
      const isSelf = u.uid === currentAdmin.uid;
      const isActive = u.active !== false;
      const emailText = u.email ? u.email : `<span class="text-muted">No email saved</span>`;
      const statusBadge = isActive
        ? `<span class="badge badge-success">Active</span>`
        : `<span class="badge badge-danger">Disabled</span>`;

      const roleOptions = ["admin", "manager", "staff"]
        .map((r) => `<option value="${r}" ${u.role === r ? "selected" : ""}>${r}</option>`)
        .join("");

      return `
        <tr data-uid="${u.uid}">
          <td>
            <strong>${u.name || "—"}</strong>
            ${isSelf ? `<span class="badge badge-info">You</span>` : ""}
            <details style="margin-top:2px;">
              <summary class="text-muted" style="cursor:pointer; font-size:11px;">Details</summary>
              <code style="font-size:11px;">${u.uid}</code>
            </details>
          </td>
          <td style="overflow:hidden; text-overflow:ellipsis;">${emailText}</td>
          <td>
            <select class="form-control row-role-select" style="width:100%;" ${isSelf ? "disabled" : ""}>
              ${roleOptions}
            </select>
          </td>
          <td>${statusBadge}</td>
          <td>
            <div class="row-gap">
              <button class="btn btn-secondary btn-sm save-role-btn" type="button" ${isSelf ? "disabled" : ""}>
                Save Role
              </button>
              <button class="btn btn-secondary btn-sm toggle-active-btn" type="button" ${isSelf ? "disabled" : ""}>
                ${isActive ? "Disable" : "Enable"}
              </button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  document.querySelectorAll(".save-role-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const container = btn.closest("[data-uid]");
      const uid = container.dataset.uid;
      const newRole = container.querySelector(".row-role-select").value;
      handleRoleChange(uid, newRole);
    });
  });

  document.querySelectorAll(".toggle-active-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const container = btn.closest("[data-uid]");
      handleToggleActive(container.dataset.uid);
    });
  });
}

async function handleRoleChange(uid, newRole) {
  hideElAlert(tableFeedback);
  const target = usersList.find((u) => u.uid === uid);
  if (!target) return;

  if (uid === currentAdmin.uid) {
    showElAlert(tableFeedback, "error", "Cannot change your own role.");
    return;
  }

  const oldRole = target.role;
  if (oldRole === newRole) {
    showElAlert(tableFeedback, "info", "Role unchanged.");
    return;
  }

  if (oldRole === "admin" && target.active !== false && newRole !== "admin" && countActiveAdmins() <= 1) {
    showElAlert(
      tableFeedback,
      "error",
      "At least one active admin must always exist."
    );
    renderUsersTable();
    return;
  }

  try {
    await updateDoc(doc(db, "users", uid), {
      role: newRole,
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      actorUid: currentAdmin.uid,
      actorName: currentAdmin.name,
      action: "CHANGE_USER_ROLE",
      targetCollection: "users",
      targetId: uid,
      details: { oldRole, newRole },
    });
    await loadUsers();
    showElAlert(tableFeedback, "success", `Updated ${target.name} role from ${oldRole} to ${newRole}.`);
  } catch (err) {
    showElAlert(tableFeedback, "error", `Error: ${err.message}`);
  }
}

async function handleToggleActive(uid) {
  hideElAlert(tableFeedback);
  const target = usersList.find((u) => u.uid === uid);
  if (!target) return;

  if (uid === currentAdmin.uid) {
    showElAlert(tableFeedback, "error", "Cannot deactivate yourself.");
    return;
  }

  const oldActive = target.active !== false;
  const newActive = !oldActive;

  if (target.role === "admin" && oldActive && !newActive && countActiveAdmins() <= 1) {
    showElAlert(
      tableFeedback,
      "error",
      "Cannot deactivate the last active admin."
    );
    return;
  }

  try {
    await updateDoc(doc(db, "users", uid), {
      active: newActive,
      updatedAt: serverTimestamp(),
    });
    await logAudit({
      actorUid: currentAdmin.uid,
      actorName: currentAdmin.name,
      action: newActive ? "ENABLE_USER" : "DISABLE_USER",
      targetCollection: "users",
      targetId: uid,
      details: { oldActive, newActive },
    });
    await loadUsers();
    showElAlert(
      tableFeedback,
      "success",
      `${target.name}: ${newActive ? "Enabled" : "Disabled"}`
    );
  } catch (err) {
    showElAlert(tableFeedback, "error", `Error: ${err.message}`);
  }
}

addStaffForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideElAlert(createStaffFeedback);
  createStaffBtn.disabled = true;

  const name = document.getElementById("newName").value.trim();
  const email = document.getElementById("newEmail").value.trim();
  const password = document.getElementById("newPassword").value;
  const role = document.getElementById("newRole").value;
  const salaryType = document.getElementById("newSalaryType").value;
  const baseSalary = Number(document.getElementById("newBaseSalary").value || 0);
  const currency = document.getElementById("newCurrency").value;
  const shiftStart = document.getElementById("newShiftStart").value || "08:00";
  const shiftEnd = document.getElementById("newShiftEnd").value || "17:00";

  let createdAuthUser = null;
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    createdAuthUser = cred.user;
    const uid = createdAuthUser.uid;

    const batch = writeBatch(db);
    batch.set(doc(db, "users", uid), {
      name,
      email,
      role,
      active: true,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, "staff", uid), {
      name,
      role,
      salaryType,
      baseSalary,
      currency,
      active: true,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, "staffSchedule", uid), {
      shiftStart,
      shiftEnd,
      workDays: ["Mon-Sat"],
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    await logAudit({
      actorUid: currentAdmin.uid,
      actorName: currentAdmin.name,
      action: "CREATE_STAFF_ACCOUNT",
      targetCollection: "users",
      targetId: uid,
      details: { name, email, role, salaryType, baseSalary, currency, shiftStart, shiftEnd },
    });

    await signOut(secondaryAuth);
    addStaffForm.reset();
    document.getElementById("newShiftStart").value = "08:00";
    document.getElementById("newShiftEnd").value = "17:00";

    await loadUsers();
    closeNewStaffModal();
    showElAlert(
      tableFeedback,
      "success",
      `Created ${name} (${role}) without logging you out.`
    );
  } catch (err) {
    if (createdAuthUser) {
      try {
        await deleteUser(createdAuthUser);
      } catch (cleanupErr) {
        console.warn("Cleanup deleteUser failed:", cleanupErr);
      }
    }
    try {
      await signOut(secondaryAuth);
    } catch (_) {}
    showElAlert(createStaffFeedback, "error", `Failed: ${err.message}`);
  } finally {
    createStaffBtn.disabled = false;
  }
});

refreshUsersBtn.addEventListener("click", loadUsers);

requireRoleGuard("staff-manage.html", async (profile) => {
  currentAdmin = profile;
  loadingSection.classList.add("hidden");
  manageSection.classList.remove("hidden");
  headerSub.textContent = `${profile.name} (${profile.role})`;
  await loadUsers();
});
