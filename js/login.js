import {
  auth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
} from "./firebase-config.js";
import { fetchStrictUserProfile, ACCOUNT_DISABLED_MSG } from "./auth-guard.js";
import { getRoleHome } from "./roles.js";

const langToggleBtn = document.getElementById("langToggleBtn");
const welcomeTitle = document.getElementById("welcomeTitle");
const welcomeTagline = document.getElementById("welcomeTagline");
const liveClockBox = document.getElementById("liveClockBox");
const a2hsHint = document.getElementById("a2hsHint");

const signedOutCta = document.getElementById("signedOutCta");
const openLoginBtn = document.getElementById("openLoginBtn");
const signedInSplash = document.getElementById("signedInSplash");
const splashGreeting = document.getElementById("splashGreeting");
const continueBtn = document.getElementById("continueBtn");
const switchAccountBtn = document.getElementById("switchAccountBtn");

const loginModalBackdrop = document.getElementById("loginModalBackdrop");
const loginModalCard = document.getElementById("loginModalCard");
const loginModalTitle = document.getElementById("loginModalTitle");
const closeLoginModalBtn = document.getElementById("closeLoginModalBtn");
const loginForm = document.getElementById("loginForm");
const emailInput = document.getElementById("emailInput");
const passwordInput = document.getElementById("passwordInput");
const togglePasswordBtn = document.getElementById("togglePasswordBtn");
const loginSubmitBtn = document.getElementById("loginSubmitBtn");
const loginBtnSpinner = document.getElementById("loginBtnSpinner");
const loginBtnText = document.getElementById("loginBtnText");
const forgotPasswordBtn = document.getElementById("forgotPasswordBtn");
const loginFeedback = document.getElementById("loginFeedback");

let autoRedirectTimer = null;
let isExplicitLogin = false;
let langMode = localStorage.getItem("ui_lang") || "both";

// Live date & clock
function updateClock() {
  const now = new Date();
  const dateStr = now.toLocaleDateString(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  const timeStr = now.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  liveClockBox.textContent = `📅 ${dateStr} • 🕒 ${timeStr}`;
}
updateClock();
setInterval(updateClock, 1000);

// Show "Add to Home Screen" hint on mobile browsers when not installed
const isStandalone =
  window.matchMedia("(display-mode: standalone)").matches ||
  window.navigator.standalone === true;
const isMobileUA = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
if (!isStandalone && isMobileUA && a2hsHint) {
  a2hsHint.classList.remove("hidden");
}

// Language toggle (both | km | en)
function applyLanguage() {
  const copy = {
    both: {
      title: "ប្រព័ន្ធគ្រប់គ្រងហាងកាហ្វេ<br />Cafe Attendance & Payroll",
      tagline: "កត់ត្រាវត្តមាន GPS និងគ្រប់គ្រងប្រាក់ខែ • Smart GPS Attendance & Payroll",
      openBtn: "ចូលប្រើ / Login",
      modalTitle: "ចូលប្រើប្រាស់ / Sign In",
      emailLabel: "អ៊ីមែល / Email",
      passLabel: "ពាក្យសម្ងាត់ / Password",
      loginBtn: "ចូលប្រើ / Login",
      forgotBtn: "ភ្លេចពាក្យសម្ងាត់? / Forgot password?",
      switchBtn: "ប្តូរគណនី / Switch account",
      toggle: "🌐 ខ្មែរ / English",
    },
    km: {
      title: "ប្រព័ន្ធគ្រប់គ្រងហាងកាហ្វេ",
      tagline: "កត់ត្រាវត្តមាន GPS និងគ្រប់គ្រងប្រាក់ខែ",
      openBtn: "ចូលប្រើ",
      modalTitle: "ចូលប្រើប្រាស់",
      emailLabel: "អ៊ីមែល",
      passLabel: "ពាក្យសម្ងាត់",
      loginBtn: "ចូលប្រើ",
      forgotBtn: "ភ្លេចពាក្យសម្ងាត់?",
      switchBtn: "ប្តូរគណនី",
      toggle: "🌐 ខ្មែរ",
    },
    en: {
      title: "Cafe Attendance & Payroll",
      tagline: "Smart GPS Attendance & Payroll Management",
      openBtn: "Login",
      modalTitle: "Sign In",
      emailLabel: "Email",
      passLabel: "Password",
      loginBtn: "Login",
      forgotBtn: "Forgot password?",
      switchBtn: "Switch account",
      toggle: "🌐 English",
    },
  }[langMode];

  welcomeTitle.innerHTML = copy.title;
  welcomeTagline.textContent = copy.tagline;
  openLoginBtn.textContent = copy.openBtn;
  loginModalTitle.textContent = copy.modalTitle;
  document.getElementById("emailLabel").textContent = copy.emailLabel;
  document.getElementById("passwordLabel").textContent = copy.passLabel;
  loginBtnText.textContent = copy.loginBtn;
  forgotPasswordBtn.textContent = copy.forgotBtn;
  switchAccountBtn.textContent = copy.switchBtn;
  langToggleBtn.textContent = copy.toggle;
}
applyLanguage();

langToggleBtn.addEventListener("click", () => {
  langMode = langMode === "both" ? "km" : langMode === "km" ? "en" : "both";
  localStorage.setItem("ui_lang", langMode);
  applyLanguage();
});

// Modal Open / Close & Focus Trap
function getFocusableElements() {
  return Array.from(
    loginModalCard.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  );
}

function openLoginModal() {
  loginModalBackdrop.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  setTimeout(() => emailInput.focus(), 20);
}

function closeLoginModal() {
  loginModalBackdrop.classList.add("hidden");
  document.body.style.overflow = "";
  openLoginBtn?.focus();
}

openLoginBtn.addEventListener("click", () => {
  hideFeedback();
  openLoginModal();
});

closeLoginModalBtn.addEventListener("click", closeLoginModal);
loginModalBackdrop.addEventListener("click", (e) => {
  if (e.target === loginModalBackdrop) closeLoginModal();
});

document.addEventListener("keydown", (e) => {
  if (loginModalBackdrop.classList.contains("hidden")) return;

  if (e.key === "Escape") {
    e.preventDefault();
    closeLoginModal();
    return;
  }

  if (e.key === "Tab") {
    const focusables = getFocusableElements();
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});

togglePasswordBtn.addEventListener("click", () => {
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

function setLoading(loading) {
  loginSubmitBtn.disabled = loading;
  loginBtnSpinner.classList.toggle("hidden", !loading);
}

// Show any error passed from auth-guard redirect
const pendingError = sessionStorage.getItem("auth_error");
if (pendingError) {
  sessionStorage.removeItem("auth_error");
  openLoginModal();
  showFeedback("error", pendingError);
}

function cancelAutoRedirect() {
  if (autoRedirectTimer) {
    clearTimeout(autoRedirectTimer);
    autoRedirectTimer = null;
  }
}

// Auth State Observer
onAuthStateChanged(auth, async (user) => {
  cancelAutoRedirect();

  if (!user) {
    signedInSplash.classList.add("hidden");
    signedOutCta.classList.remove("hidden");
    return;
  }

  const res = await fetchStrictUserProfile(user);
  if (!res.ok) {
    await signOut(auth);
    signedInSplash.classList.add("hidden");
    signedOutCta.classList.remove("hidden");
    openLoginModal();
    showFeedback("error", ACCOUNT_DISABLED_MSG);
    return;
  }

  const { profile } = res;
  const targetUrl = `./${getRoleHome(profile.role)}`;

  if (isExplicitLogin) {
    // Show short welcome success state (~600ms) inside modal before replacing location
    setLoading(false);
    showFeedback("success", `សូមស្វាគមន៍ / Welcome, ${profile.name}`);
    autoRedirectTimer = setTimeout(() => {
      window.location.replace(targetUrl);
    }, 600);
    return;
  }

  // Already signed-in session on startup: show brief splash (~1s) with Continue / Switch account
  signedOutCta.classList.add("hidden");
  signedInSplash.classList.remove("hidden");
  splashGreeting.textContent = `សូមស្វាគមន៍ / Welcome back, ${profile.name}`;
  continueBtn.textContent = `បន្តក្នុងនាម ${profile.name} / Continue as ${profile.name}`;

  continueBtn.onclick = () => {
    cancelAutoRedirect();
    window.location.replace(targetUrl);
  };

  switchAccountBtn.onclick = async () => {
    cancelAutoRedirect();
    await signOut(auth);
    signedInSplash.classList.add("hidden");
    signedOutCta.classList.remove("hidden");
    hideFeedback();
    openLoginModal();
  };

  autoRedirectTimer = setTimeout(() => {
    window.location.replace(targetUrl);
  }, 1000);
});

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideFeedback();
  setLoading(true);
  isExplicitLogin = true;

  try {
    await signInWithEmailAndPassword(auth, emailInput.value.trim(), passwordInput.value);
  } catch (err) {
    isExplicitLogin = false;
    setLoading(false);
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
    } else if (code === "auth/invalid-email") {
      showFeedback("error", "ទម្រង់អ៊ីមែលមិនត្រឹមត្រូវ / Invalid email address.");
    } else if (code === "auth/too-many-requests") {
      showFeedback(
        "error",
        "ព្យាយាមច្រើនដងពេក។ សូមរង់ចាំបន្តិច / Too many attempts. Please try again later."
      );
    } else if (code === "auth/network-request-failed" || !navigator.onLine) {
      showFeedback(
        "error",
        "គ្មានការតភ្ជាប់អ៊ីនធឺណិត / Network error or offline. Please check your connection."
      );
    } else {
      showFeedback("error", "ការចូលបរាជ័យ / Unable to sign in. Please try again.");
    }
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
    // Generic message so we never reveal whether an account exists
    showFeedback(
      "success",
      `ប្រសិនបើគណនីមានសម្រាប់ ${email} លីងកំណត់ពាក្យសម្ងាត់ឡើងវិញត្រូវបានផ្ញើ។ / If an account exists for ${email}, a password reset link has been sent.`
    );
  } catch (err) {
    if (err?.code === "auth/invalid-email") {
      showFeedback("error", "ទម្រង់អ៊ីមែលមិនត្រឹមត្រូវ / Invalid email address.");
    } else if (err?.code === "auth/network-request-failed" || !navigator.onLine) {
      showFeedback("error", "គ្មានការតភ្ជាប់អ៊ីនធឺណិត / Network error. Please check your connection.");
    } else {
      showFeedback(
        "success",
        `ប្រសិនបើគណនីមានសម្រាប់ ${email} លីងកំណត់ពាក្យសម្ងាត់ឡើងវិញត្រូវបានផ្ញើ។ / If an account exists for ${email}, a password reset link has been sent.`
      );
    }
  } finally {
    forgotPasswordBtn.disabled = false;
  }
});
