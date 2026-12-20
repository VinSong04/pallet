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
const langToggleBtn = document.getElementById("langToggleBtn");
const loginFeedback = document.getElementById("loginFeedback");

// Show/hide password toggle
togglePasswordBtn?.addEventListener("click", () => {
  const isPass = passwordInput.type === "password";
  passwordInput.type = isPass ? "text" : "password";
  togglePasswordBtn.textContent = isPass ? "🙈" : "👁";
});

// Language toggle (both | km | en)
let langMode = localStorage.getItem("ui_lang") || "both";
function applyLoginLang() {
  const t = {
    both: {
      title: "ប្រព័ន្ធគ្រប់គ្រងហាងកាហ្វេ / Cafe System",
      sub: "ចូលប្រើប្រាស់ដោយគណនីរបស់អ្នក / Sign in to continue",
      email: "អ៊ីមែល / Email",
      pass: "ពាក្យសម្ងាត់ / Password",
      btn: "ចូលប្រើប្រាស់ / Sign In",
      forgot: "ភ្លេចពាក្យសម្ងាត់? / Forgot password?",
      toggle: "🌐 ខ្មែរ / EN",
    },
    km: {
      title: "ប្រព័ន្ធគ្រប់គ្រងហាងកាហ្វេ",
      sub: "សូមចូលប្រើប្រាស់ដោយគណនីរបស់អ្នក",
      email: "អ៊ីមែល",
      pass: "ពាក្យសម្ងាត់",
      btn: "ចូលប្រើប្រាស់",
      forgot: "ភ្លេចពាក្យសម្ងាត់?",
      toggle: "🌐 ខ្មែរ",
    },
    en: {
      title: "Cafe Management System",
      sub: "Sign in with your account to continue",
      email: "Email",
      pass: "Password",
      btn: "Sign In",
      forgot: "Forgot password?",
      toggle: "🌐 EN",
    },
  }[langMode];
  document.getElementById("loginTitle").textContent = t.title;
  document.getElementById("loginSubtitle").textContent = t.sub;
  document.getElementById("emailLabel").textContent = t.email;
  document.getElementById("passwordLabel").textContent = t.pass;
  loginSubmitBtn.textContent = t.btn;
  forgotPasswordBtn.textContent = t.forgot;
  langToggleBtn.textContent = t.toggle;
}
applyLoginLang();
langToggleBtn?.addEventListener("click", () => {
  langMode = langMode === "both" ? "km" : langMode === "km" ? "en" : "both";
  localStorage.setItem("ui_lang", langMode);
  applyLoginLang();
});

function showFeedback(type, msg) {
  loginFeedback.className = `alert alert-${type}`;
  loginFeedback.textContent = msg;
  loginFeedback.classList.remove("hidden");
}

function hideFeedback() {
  loginFeedback.classList.add("hidden");
}

// Show any error passed from auth-guard redirect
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
    // onAuthStateChanged handles role lookup and redirect
  } catch (err) {
    const code = err?.code || "";
    if (
      code === "auth/invalid-credential" ||
      code === "auth/wrong-password" ||
      code === "auth/user-not-found"
    ) {
      showFeedback(
        "error",
        "អ៊ីមែល ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវ / Invalid email or password."
      );
    } else if (code === "auth/too-many-requests") {
      showFeedback(
        "error",
        "ព្យាយាមចូលច្រើនដងពេក។ សូមរង់ចាំបន្តិច / Too many failed attempts. Please try again later."
      );
    } else {
      showFeedback("error", `ការចូលបរាជ័យ / Login failed: ${err.message}`);
    }
    loginSubmitBtn.disabled = false;
  }
});

forgotPasswordBtn.addEventListener("click", async () => {
  hideFeedback();
  const email = emailInput.value.trim();
  if (!email) {
    showFeedback(
      "warning",
      "សូមបញ្ចូលអ៊ីមែលរបស់អ្នកជាមុនសិន / Please enter your email address first."
    );
    emailInput.focus();
    return;
  }

  forgotPasswordBtn.disabled = true;
  try {
    await sendPasswordResetEmail(auth, email);
    showFeedback(
      "success",
      `បានផ្ញើលីងកំណត់ពាក្យសម្ងាត់ឡើងវិញទៅ ${email} / Password reset email sent to ${email}.`
    );
  } catch (err) {
    showFeedback("error", `មិនអាចផ្ញើអ៊ីមែលបានទេ / Failed to send reset email: ${err.message}`);
  } finally {
    forgotPasswordBtn.disabled = false;
  }
});
