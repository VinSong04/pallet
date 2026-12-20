import {
  auth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
} from "./firebase-config.js";
import { fetchStrictUserProfile, ACCOUNT_DISABLED_MSG } from "./auth-guard.js";
import { getRoleHome } from "./roles.js";

const loadingSection = document.getElementById("loadingSection");
const loginSection = document.getElementById("loginSection");
const loginForm = document.getElementById("loginForm");
const emailInput = document.getElementById("emailInput");
const passwordInput = document.getElementById("passwordInput");
const loginSubmitBtn = document.getElementById("loginSubmitBtn");
const forgotPasswordBtn = document.getElementById("forgotPasswordBtn");
const togglePasswordBtn = document.getElementById("togglePasswordBtn");
const loginFeedback = document.getElementById("loginFeedback");

togglePasswordBtn?.addEventListener("click", () => {
  const isPass = passwordInput.type === "password";
  passwordInput.type = isPass ? "text" : "password";
  togglePasswordBtn.textContent = isPass ? "🙈" : "👁";
});

function showFeedback(type, msg) {
  loginFeedback.className = `alert alert-${type}`;
  loginFeedback.textContent = msg;
  loginFeedback.classList.remove("hidden");
}

function hideFeedback() {
  loginFeedback.classList.add("hidden");
}

const pendingError = sessionStorage.getItem("auth_error");
if (pendingError) {
  sessionStorage.removeItem("auth_error");
  showFeedback("error", pendingError);
}

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    loadingSection.classList.add("hidden");
    loginSection.classList.remove("hidden");
    return;
  }

  const res = await fetchStrictUserProfile(user);
  if (!res.ok) {
    await signOut(auth);
    loadingSection.classList.add("hidden");
    loginSection.classList.remove("hidden");
    showFeedback("error", ACCOUNT_DISABLED_MSG);
    return;
  }

  window.location.replace(`./${getRoleHome(res.profile.role)}`);
});

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideFeedback();
  loginSubmitBtn.disabled = true;

  try {
    await signInWithEmailAndPassword(auth, emailInput.value.trim(), passwordInput.value);
  } catch (err) {
    const code = err?.code || "";
    if (
      code === "auth/invalid-credential" ||
      code === "auth/wrong-password" ||
      code === "auth/user-not-found"
    ) {
      showFeedback("error", "Invalid email or password.");
    } else if (code === "auth/too-many-requests") {
      showFeedback("error", "Too many failed attempts. Please try again later.");
    } else {
      showFeedback("error", `Login failed: ${err.message}`);
    }
    loginSubmitBtn.disabled = false;
  }
});

forgotPasswordBtn.addEventListener("click", async () => {
  hideFeedback();
  const email = emailInput.value.trim();
  if (!email) {
    showFeedback("warning", "Please enter your email address first.");
    emailInput.focus();
    return;
  }

  forgotPasswordBtn.disabled = true;
  try {
    await sendPasswordResetEmail(auth, email);
    showFeedback("success", `Password reset email sent to ${email}.`);
  } catch (err) {
    showFeedback("error", `Failed to send reset email: ${err.message}`);
  } finally {
    forgotPasswordBtn.disabled = false;
  }
});
