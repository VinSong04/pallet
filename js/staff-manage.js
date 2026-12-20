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
const tableFeedback = document.getElementById("tableFeedback");
const refreshUsersBtn = document.getElementById("refreshUsersBtn");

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
    usersTableBody.innerHTML = `<tr><td colspan="5" class="text-muted">មិនទាន់មានអ្នកប្រើប្រាស់ / No users found.</td></tr>`;
    return;
  }

  usersTableBody.innerHTML = usersList
    .map((u) => {
      const isSelf = u.uid === currentAdmin.uid;
      const isActive = u.active !== false;
      const statusBadge = isActive
        ? `<span class="badge badge-success">សកម្ម / Active</span>`
        : `<span class="badge badge-danger">បិទ / Disabled</span>`;

      const roleOptions = ["admin", "manager", "staff"]
        .map((r) => `<option value="${r}" ${u.role === r ? "selected" : ""}>${r}</option>`)
        .join("");

      return `
        <tr data-uid="${u.uid}">
          <td>
            <strong>${u.name || "—"}</strong>
            ${isSelf ? `<span class="badge badge-info">You</span>` : ""}
            <div class="text-muted" style="font-size:11px;"><code>${u.uid}</code></div>
          </td>
          <td>${u.email || "—"}</td>
          <td>
            <select class="form-control row-role-select" style="width:130px;" ${isSelf ? "disabled" : ""}>
              ${roleOptions}
            </select>
          </td>
          <td>${statusBadge}</td>
          <td>
            <div class="row-gap">
              <button class="btn btn-primary btn-sm save-role-btn" type="button" ${isSelf ? "disabled" : ""}>
                រក្សាទុក / Save Role
              </button>
              <button class="btn btn-secondary btn-sm toggle-active-btn" type="button" ${isSelf ? "disabled" : ""}>
                ${isActive ? "បិទ / Disable" : "បើក / Enable"}
              </button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  document.querySelectorAll(".save-role-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tr = btn.closest("tr");
      const uid = tr.dataset.uid;
      const newRole = tr.querySelector(".row-role-select").value;
      handleRoleChange(uid, newRole);
    });
  });

  document.querySelectorAll(".toggle-active-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tr = btn.closest("tr");
      handleToggleActive(tr.dataset.uid);
    });
  });
}

async function handleRoleChange(uid, newRole) {
  hideElAlert(tableFeedback);
  const target = usersList.find((u) => u.uid === uid);
  if (!target) return;

  if (uid === currentAdmin.uid) {
    showElAlert(tableFeedback, "error", "អ្នកមិនអាចប្តូរតួនាទីខ្លួនឯងបានទេ / Cannot change your own role.");
    return;
  }

  const oldRole = target.role;
  if (oldRole === newRole) {
    showElAlert(tableFeedback, "info", "តួនាទីដូចដើម / Role unchanged.");
    return;
  }

  if (oldRole === "admin" && target.active !== false && newRole !== "admin" && countActiveAdmins() <= 1) {
    showElAlert(
      tableFeedback,
      "error",
      "ត្រូវតែមាន Admin សកម្មយ៉ាងតិច ១ នាក់ / At least one active admin must always exist."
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
    showElAlert(tableFeedback, "success", `បានប្តូរតួនាទី ${target.name} ពី ${oldRole} ទៅ ${newRole} / Role updated.`);
  } catch (err) {
    showElAlert(tableFeedback, "error", `Error: ${err.message}`);
  }
}

async function handleToggleActive(uid) {
  hideElAlert(tableFeedback);
  const target = usersList.find((u) => u.uid === uid);
  if (!target) return;

  if (uid === currentAdmin.uid) {
    showElAlert(tableFeedback, "error", "អ្នកមិនអាចបិទគណនីខ្លួនឯងបានទេ / Cannot deactivate yourself.");
    return;
  }

  const oldActive = target.active !== false;
  const newActive = !oldActive;

  if (target.role === "admin" && oldActive && !newActive && countActiveAdmins() <= 1) {
    showElAlert(
      tableFeedback,
      "error",
      "ត្រូវតែមាន Admin សកម្មយ៉ាងតិច ១ នាក់ / Cannot deactivate the last active admin."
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
      `${target.name}: ${newActive ? "បានបើក / Enabled" : "បានបិទ / Disabled"}`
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
      `បានបង្កើតគណនី ${name} (${role}) ជោគជ័យ! / Created ${name} (${role}) without logging you out.`
    );
  } catch (err) {
    // Rollback half-created Auth user if Firestore batch failed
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
    showElAlert(createStaffFeedback, "error", `បរាជ័យ / Failed: ${err.message}`);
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
