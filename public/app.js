const state = {
  user: null,
  topics: [],
  problems: [],
  selectedTopic: "all",
  filteredProblemIds: [],
  currentProblem: null,
  lastJudgeResults: [],
  activeTcIdx: 0,
  mcqQuiz: null,
  mcqAnswers: {},
  randomData: null,
  randomMcqAnswers: {},
  lbTimer: null,
  activeView: 'prepare',
  mocks: [],
  mockFilter: 'all',
  mockActive: false,
  mockGraceUntil: 0,
  mockPaper: null,
  mockMcqAnswers: {},
  mockPseudoAnswers: {},
  mockCodingMap: {},
  mockActiveCodeIdx: 0,
  mockTimerHandle: null,
  mockSecLeft: 0,
  mockStream: null,
  mockStreams: [],
  mockAudioCtx: null,
  mockAnalyser: null,
  mockMonitorLoop: null,
  mockVoiceStreak: 0,
  mockLastVoiceAlertAt: 0,
  mockVoiceAlerts: 0,
  mockTabSwitches: 0,
  mockPendingId: null,
  dobPromptShown: false,
  tutorials: [],
  activeTutId: null,
  tutSearch: "",
  tutSnippets: [],
  leaderboardRows: [],
  resultsData: null,
  mocksLoaded: false,
  mockReviewData: null,
  mockReviewTab: "mistakes",
  problemDetailCache: {},
  problemsPackLoaded: false,
  dailySummary: null,
  judgeBusy: false,
  mcqSubmitting: false,
  randomMcqSubmitting: false,
  onlyTodayDrops: false,
};

const el = (id) => document.getElementById(id);

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatQuestionHtml(rawText) {
  const s = String(rawText ?? "");
  const dbl = s.indexOf("\n\n");
  if (dbl >= 0) {
    const head = s.slice(0, dbl).trim();
    const code = s.slice(dbl + 2);
    return `<div>${esc(head)}</div><pre class="mcq-code-pre">${esc(code)}</pre>`;
  }
  const nlIdx = s.indexOf("\n");
  if (nlIdx >= 0) {
    const head = s.slice(0, nlIdx).trim();
    const code = s.slice(nlIdx + 1);
    return `<div>${esc(head)}</div><pre class="mcq-code-pre">${esc(code)}</pre>`;
  }
  return esc(s);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1", ...(opts.headers || {}) },
    credentials: "same-origin",
    ...opts,
  });
  const rawTxt = await res.text().catch(() => ""); let data = {}; try { data = rawTxt ? JSON.parse(rawTxt) : {}; } catch (_) { data = {}; }
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function apiWithRetry(url, opts = {}, maxRetries = 3) {
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await api(url, opts);
    } catch (err) {
      lastErr = err;
      const transient = !err.status || err.status === 502 || err.status === 503 || err.status === 504;
      if (!transient || attempt === maxRetries) throw err;
      const delayMs = Math.round(650 * Math.pow(2, attempt) + Math.random() * 550);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

// ==================== AUTH & PASSWORD CHANGE ====================
function switchAuthTab(tab) {
  if (_pwResetToken && tab !== "reset") return;
  el("tab-login")?.classList.toggle("active", tab === "login");
  el("tab-signup")?.classList.remove("active");
  el("login-form")?.classList.toggle("hidden", tab !== "login");
  el("password-form")?.classList.toggle("hidden", tab !== "password");
  el("pw-reset-sent-panel")?.classList.add("hidden");
  el("pw-reset-link-panel")?.classList.add("hidden");
  el("auth-error").classList.add("hidden");
  el("cp-feedback") && el("cp-feedback").classList.add("hidden");
  el("cp-dob-feedback") && el("cp-dob-feedback").classList.add("hidden");
}

function togglePw(inputId, btn) {
  const inp = el(inputId);
  if (inp.type === "password") {
    inp.type = "text";
    btn.textContent = "Hide";
  } else {
    inp.type = "password";
    btn.textContent = "Show";
  }
}

function setAuthLoading(on, title = "Signing in", sub = "Verifying your student account") {
  const scr = el("auth-screen");
  const box = el("auth-loading");
  if (!box) return;
  if (on) {
    el("auth-load-title").textContent = title;
    el("auth-load-sub").textContent = sub;
    scr && scr.classList.add("authenticating");
    box.classList.remove("hidden");
  } else {
    scr && scr.classList.remove("authenticating");
    box.classList.add("hidden");
  }
}

async function handleLogin(ev) {
  ev.preventDefault();
  el("auth-error").classList.add("hidden");
  if (typeof window.showPiRankPOverlay === "function") window.showPiRankPOverlay("", "Verifying credentials", false);
  setAuthLoading(true, "Signing in", "Verifying credentials");
  try {
    const loginRes = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({
        identifier: el("login-identifier").value.trim(),
        password: el("login-password").value,
        cf_turnstile_response: (window.turnstile && _turnstileWidgetId !== null ? window.turnstile.getResponse(_turnstileWidgetId) : "") || _turnstileToken,
      }),
    });
    try { localStorage.removeItem("py_token"); } catch (_) {}
    el("auth-load-title").textContent = "Welcome, " + (loginRes.user.full_name || loginRes.user.roll_no);
    el("auth-load-sub").textContent = "Opening your workspace";
    _turnstileToken = ""; if (window.turnstile && _turnstileWidgetId !== null) { try { window.turnstile.reset(_turnstileWidgetId); } catch (_) {} }
    await bootstrapApp(loginRes);
    setAuthLoading(false);
    if (typeof window.hidePiRankPOverlay === "function") window.hidePiRankPOverlay(120);
  } catch (err) {
    setAuthLoading(false);
    if (typeof window.hidePiRankPOverlay === "function") window.hidePiRankPOverlay(0);
    if (err.data && err.data.require_pw_reset_link) {
      const resetIdent = err.data.identifier || el("login-identifier").value.trim();
      openPwResetSentPanel(resetIdent, err.data.masked_email || "");
      if (err.data.auto_send && resetIdent) {
        api("/api/auth/send-password-reset-link", {
          method: "POST",
          body: JSON.stringify({ identifier: resetIdent }),
        }).then((d) => {
          const okEl = el("pw-reset-sent-ok");
          const emEl = el("pw-reset-sent-email");
          if (emEl && d && d.masked_email) emEl.textContent = d.masked_email;
          if (okEl && d && d.message) { okEl.textContent = d.message; okEl.classList.remove("hidden"); }
        }).catch((sendErr) => {
          const errEl = el("pw-reset-sent-err");
          if (errEl) { errEl.textContent = sendErr.message || "Could not send link. Tap Resend below."; errEl.classList.remove("hidden"); }
        });
      }
      return;
    }
    const errBox = el("auth-error");
    if (err.data && err.data.activation_required) {
      const actEmail = String(err.data.email || el("login-identifier").value || "").trim().toLowerCase();
      window._pendingActivationEmail = actEmail;
      errBox.textContent = err.message + " ";
      const resendBtn = document.createElement("button");
      resendBtn.type = "button";
      resendBtn.id = "auth-resend-act-btn";
      resendBtn.textContent = "Resend activation link";
      resendBtn.style.cssText = "background:none;border:none;padding:0;margin-left:2px;color:inherit;text-decoration:underline;font:inherit;font-weight:700;cursor:pointer;";
      const stSpan = document.createElement("span");
      stSpan.id = "auth-resend-act-status";
      stSpan.style.cssText = "display:block;margin-top:4px;font-size:12px;font-weight:500;";
      resendBtn.addEventListener("click", async () => {
        if (!actEmail || !actEmail.includes("@")) {
          stSpan.textContent = "Please enter your email address above and try again.";
          return;
        }
        resendBtn.disabled = true;
        resendBtn.textContent = "Sending...";
        stSpan.textContent = "";
        try {
          const r = await fetch("/api/auth/resend-activation", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1" },
            body: JSON.stringify({ email: actEmail })
          });
          const d = await r.json().catch(() => ({}));
          if (r.ok && d.ok) {
            stSpan.textContent = d.message || "Activation link sent! Check your inbox and spam folder.";
            resendBtn.textContent = "Resend again";
          } else {
            stSpan.textContent = d.error || "Could not send activation link. Please try again.";
            resendBtn.textContent = "Resend activation link";
          }
        } catch (_) {
          stSpan.textContent = "Network error. Please try again.";
          resendBtn.textContent = "Resend activation link";
        } finally {
          resendBtn.disabled = false;
        }
      });
      errBox.appendChild(resendBtn);
      errBox.appendChild(stSpan);
    } else {
      errBox.textContent = err.message;
    }
    if (err.status !== 403 && window.turnstile && _turnstileWidgetId !== null) { try { window.turnstile.reset(_turnstileWidgetId); _turnstileToken = ""; } catch (_) {} }
    errBox.classList.remove("hidden");
  }
}


let _pwResetIdent = "";
let _pwResetToken = "";
function openPwResetSentPanel(identifier, maskedEmail) {
  _pwResetIdent = (identifier || "").trim();
  el("auth-error")?.classList.add("hidden");
  el("login-form")?.classList.add("hidden");
  el("password-form")?.classList.add("hidden");
  el("google-2fa-panel")?.classList.add("hidden");
  el("pw-reset-link-panel")?.classList.add("hidden");
  el("pw-reset-sent-err")?.classList.add("hidden");
  el("pw-reset-sent-ok")?.classList.add("hidden");
  const emEl = el("pw-reset-sent-email");
  if (emEl) emEl.textContent = maskedEmail || "your email";
  document.querySelector(".auth-tabs")?.classList.add("hidden");
  el("pw-reset-sent-panel")?.classList.remove("hidden");
}
function openPwResetLinkPanel(token) {
  _pwResetToken = (token || "").trim();
  el("signup-screen")?.classList.add("hidden");
  el("faculty-auth-screen")?.classList.add("hidden");
  el("auth-screen")?.classList.remove("hidden");
  el("app-shell")?.classList.add("hidden");
  el("auth-error")?.classList.add("hidden");
  el("login-form")?.classList.add("hidden");
  el("password-form")?.classList.add("hidden");
  el("google-2fa-panel")?.classList.add("hidden");
  el("pw-reset-sent-panel")?.classList.add("hidden");
  el("pw-reset-link-err")?.classList.add("hidden");
  el("pw-reset-link-ok")?.classList.add("hidden");
  el("pw-reset-link-form")?.reset();
  document.querySelector(".auth-tabs")?.classList.add("hidden");
  el("pw-reset-link-panel")?.classList.remove("hidden");
  setTimeout(() => el("pw-reset-new")?.focus(), 80);
}
function cancelPasswordResetLink() {
  _pwResetIdent = "";
  _pwResetToken = "";
  window._pwResetTokenActive = false;
  el("pw-reset-sent-panel")?.classList.add("hidden");
  el("pw-reset-link-panel")?.classList.add("hidden");
  document.querySelector(".auth-tabs")?.classList.remove("hidden");
  el("login-form")?.classList.remove("hidden");
  el("auth-error")?.classList.add("hidden");
  if (typeof initTurnstileIfEnabled === "function") initTurnstileIfEnabled();
}
async function resendPasswordResetLink() {
  const errEl = el("pw-reset-sent-err");
  const okEl = el("pw-reset-sent-ok");
  const btn = el("btn-pw-reset-resend");
  errEl?.classList.add("hidden");
  okEl?.classList.add("hidden");
  if (btn) { btn.disabled = true; btn.textContent = "Sending..."; }
  try {
    const _tsR = (window.turnstile && _turnstileWidgetId !== null ? window.turnstile.getResponse(_turnstileWidgetId) : "") || _turnstileToken || "";
    const res = await api("/api/auth/send-password-reset-link", {
      method: "POST",
      body: JSON.stringify({ identifier: _pwResetIdent, cf_turnstile_response: _tsR }),
    });
    if (res.masked_email && el("pw-reset-sent-email")) el("pw-reset-sent-email").textContent = res.masked_email;
    if (okEl) { okEl.textContent = res.message || "A new password reset link was sent."; okEl.classList.remove("hidden"); }
  } catch (err) {
    if (errEl) { errEl.textContent = err.message; errEl.classList.remove("hidden"); }
  } finally {
    _turnstileToken = "";
    if (window.turnstile && _turnstileWidgetId !== null) { try { window.turnstile.reset(_turnstileWidgetId); } catch (_) {} }
    if (btn) { btn.disabled = false; btn.textContent = "Resend Reset Link"; }
  }
}
async function submitPasswordResetLink(ev) {
  ev.preventDefault();
  const errEl = el("pw-reset-link-err");
  const okEl = el("pw-reset-link-ok");
  const btn = el("btn-pw-reset-save");
  errEl?.classList.add("hidden");
  okEl?.classList.add("hidden");
  const new_password = el("pw-reset-new")?.value || "";
  const confirm_password = el("pw-reset-confirm")?.value || "";
  if (btn) { btn.disabled = true; btn.textContent = "Saving..."; }
  try {
    const res = await api("/api/auth/complete-password-reset", {
      method: "POST",
      body: JSON.stringify({ token: _pwResetToken, new_password, confirm_password }),
    });
    if (okEl) { okEl.textContent = res.message || "Password updated!"; okEl.classList.remove("hidden"); }
    setTimeout(() => {
      const rn = res.roll_no || "";
      cancelPasswordResetLink();
      _setFirstTimePwHidden(false, "");
      if (el("login-identifier") && rn) el("login-identifier").value = rn;
      if (el("login-password")) { el("login-password").value = ""; el("login-password").focus(); }
    }, 900);
  } catch (err) {
    if (errEl) { errEl.textContent = err.message; errEl.classList.remove("hidden"); }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Set Password"; }
  }
}
// Auto-open Set New Password panel when arriving via ?reset_token=...
(function checkResetTokenOnLoad() {
  try {
    const params = new URLSearchParams(window.location.search);
    const rt = params.get("reset_token");
    if (rt) {
      _pwResetToken = rt.trim();
      window._pwResetTokenActive = true;
      params.delete("reset_token");
      const qs = params.toString();
      window.history.replaceState({}, document.title, window.location.pathname + (qs ? "?" + qs : "") + window.location.hash);
      const run = () => { if (_pwResetToken) openPwResetLinkPanel(_pwResetToken); };
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
      else setTimeout(run, 0);
    }
  } catch (_) {}
})();


let _ftCheckTimer = null;
let _ftLastChecked = "";
let _ftCurrentIdent = "";
function _setFirstTimePwHidden(hide, maskedEmail) {
  const pwField = el("login-pw-field");
  const pwInput = el("login-password");
  const submitBtn = el("btn-login-submit");
  const note = el("login-first-time-note");
  const em = el("login-first-time-email");
  if (hide) {
    pwField?.classList.add("login-pw-faded");
    submitBtn?.classList.add("login-pw-faded");
    if (pwInput) { pwInput.required = false; pwInput.value = ""; }
    if (em) em.textContent = maskedEmail || "your email";
    note?.classList.remove("hidden");
  } else {
    pwField?.classList.remove("login-pw-faded");
    submitBtn?.classList.remove("login-pw-faded");
    if (pwInput) pwInput.required = true;
    note?.classList.add("hidden");
  }
}
async function _checkFirstTimeLoginIdent(force = false) {
  const inp = el("login-identifier");
  if (!inp) return;
  const val = inp.value.trim();
  const low = val.toLowerCase();
  const looksMbu = low.endsWith("@mbu.asia") || (
    !val.includes("@") && /^\d+[A-Za-z][A-Za-z0-9]*$/i.test(val) && val.length >= 8
  );
  if (!looksMbu) {
    _ftLastChecked = "";
    _ftCurrentIdent = "";
    _setFirstTimePwHidden(false, "");
    return;
  }
  if (!force && low === _ftLastChecked) return;
  _ftLastChecked = low;
  try {
    const r = await api("/api/auth/check-first-login", {
      method: "POST",
      body: JSON.stringify({ identifier: val }),
    });
    if (inp.value.trim().toLowerCase() !== low) return;
    if (r && r.first_time) {
      _ftCurrentIdent = r.roll_no || val;
      _setFirstTimePwHidden(true, r.masked_email || "your email");
      if (r.sent === false && !r.cooldown) {
        const noteEl = el("login-first-time-note");
        if (noteEl) {
          const btnEl = el("btn-login-ft-resend");
          if (btnEl) btnEl.textContent = "Send reset link";
        }
      }
    } else {
      _ftCurrentIdent = "";
      _setFirstTimePwHidden(false, "");
    }
  } catch (_) {
    _setFirstTimePwHidden(false, "");
  }
}
async function resendFirstTimeResetLink() {
  const btn = el("btn-login-ft-resend");
  const ident = _ftCurrentIdent || el("login-identifier")?.value.trim() || "";
  if (!ident) return;
  if (btn) { btn.disabled = true; btn.textContent = "Sending..."; }
  try {
    const _tsF = (window.turnstile && _turnstileWidgetId !== null ? window.turnstile.getResponse(_turnstileWidgetId) : "") || _turnstileToken || "";
    const res = await api("/api/auth/send-password-reset-link", {
      method: "POST",
      body: JSON.stringify({ identifier: ident, cf_turnstile_response: _tsF }),
    });
    if (res.masked_email && el("login-first-time-email")) el("login-first-time-email").textContent = res.masked_email;
    if (btn) btn.textContent = "Link sent!";
    _turnstileToken = "";
    if (window.turnstile && _turnstileWidgetId !== null) { try { window.turnstile.reset(_turnstileWidgetId); } catch (_) {} }
    setTimeout(() => { if (btn) { btn.disabled = false; btn.textContent = "Resend link"; } }, 3000);
  } catch (err) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Retry link";
      btn.title = (err && err.message) || "Could not send link right now.";
    }
    const errBox = el("auth-error");
    if (errBox) {
      errBox.textContent = (err && err.message) || "Could not send password reset link right now. Please try again.";
      errBox.classList.remove("hidden");
    }
  }
}
(function wireFirstTimeLoginCheck() {
  const bind = () => {
    const inp = el("login-identifier");
    if (!inp || inp._ftWired) return;
    inp._ftWired = true;
    inp.addEventListener("input", () => {
      clearTimeout(_ftCheckTimer);
      _ftCheckTimer = setTimeout(() => _checkFirstTimeLoginIdent(false), 450);
    });
    inp.addEventListener("blur", () => {
      clearTimeout(_ftCheckTimer);
      _checkFirstTimeLoginIdent(false);
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();

function switchPwMode(scope, mode) {
  const map = { auth: "auth-form-pw", modal: "modal-form-pw", profile: "prof-form-pw" };
  const formPw = map[scope];
  if (formPw) el(formPw)?.classList.remove("hidden");
}

async function _submitPwUpdate(url, payload, fbEl, formEl, afterOk) {
  fbEl.className = "feedback-err hidden";
  try {
    const res = await api(url, { method: "POST", body: JSON.stringify(payload) });
    fbEl.className = "feedback-ok";
    fbEl.textContent = res.message;
    formEl.reset();
    if (afterOk) await afterOk(res);
  } catch (err) {
    fbEl.className = "feedback-err";
    fbEl.textContent = err.message;
  }
}

function handleAuthChangePassword(ev) {
  ev.preventDefault();
  return _submitPwUpdate("/api/change-password", {
    identifier: el("cp-identifier").value.trim(),
    current_password: el("cp-current").value,
    new_password: el("cp-new").value,
    confirm_password: el("cp-confirm").value,
  }, el("cp-feedback"), ev.target);
}

function handleAuthDobReset(ev) {
  ev.preventDefault();
  return _submitPwUpdate("/api/reset-password-dob", {
    identifier: el("cp-dob-ident").value.trim(),
    dob: el("cp-dob-val").value,
    new_password: el("cp-dob-new").value,
    confirm_password: el("cp-dob-confirm").value,
  }, el("cp-dob-feedback"), ev.target);
}

function openPwModal() {
  el("m-cp-feedback")?.classList.add("hidden");
  el("m-dob-feedback")?.classList.add("hidden");
  switchPwMode("modal", "pw");
  el("pw-modal").classList.remove("hidden");
}

function closePwModal() {
  el("pw-modal").classList.add("hidden");
}

async function _afterAuthedPasswordReset() {
  if (state.user) {
    state.user.must_change_password = false;
  }
  await refreshUserHeader().catch(() => {});
}

function handleModalChangePassword(ev) {
  ev.preventDefault();
  return _submitPwUpdate("/api/change-password", {
    current_password: el("m-cp-current").value,
    new_password: el("m-cp-new").value,
    confirm_password: el("m-cp-confirm").value,
  }, el("m-cp-feedback"), ev.target, _afterAuthedPasswordReset);
}

function handleModalDobReset(ev) {
  ev.preventDefault();
  return _submitPwUpdate("/api/reset-password-dob", {
    dob: el("m-dob-val").value,
    new_password: el("m-dob-new").value,
    confirm_password: el("m-dob-confirm").value,
  }, el("m-dob-feedback"), ev.target, _afterAuthedPasswordReset);
}

function handleProfileChangePassword(ev) {
  ev.preventDefault();
  return _submitPwUpdate("/api/change-password", {
    current_password: el("prof-cur-pw").value,
    new_password: el("prof-new-pw").value,
    confirm_password: el("prof-confirm-pw").value,
  }, el("prof-pw-feedback"), ev.target, _afterAuthedPasswordReset);
}

function handleProfileDobReset(ev) {
  ev.preventDefault();
  return _submitPwUpdate("/api/reset-password-dob", {
    dob: el("prof-dob-verify").value,
    new_password: el("prof-dob-new").value,
    confirm_password: el("prof-dob-confirm").value,
  }, el("prof-dob-reset-fb"), ev.target, _afterAuthedPasswordReset);
}

function maybeShowDobSetupModal(user) { return;
  if (!user || user.dob_set || state.dobPromptShown) return;
  state.dobPromptShown = true;
  el("dob-modal-feedback")?.classList.add("hidden");
  el("dob-modal")?.classList.remove("hidden");
}

function dismissDobModalLater() {
  el("dob-modal")?.classList.add("hidden");
}

async function _saveDobCommon(dobVal, fbEl, onDone) { return;
  fbEl.className = "feedback-err hidden";
  try {
    const res = await api("/api/profile/dob", {
      method: "POST",
      body: JSON.stringify({ dob: dobVal }),
    });
    if (state.user) {
      state.user.dob_set = true;
      state.user.dob_masked = res.dob_masked || "Verified & Saved";
    }
    fbEl.className = "feedback-ok";
    fbEl.textContent = "Date of Birth saved! You can use it anytime to reset your password.";
    renderProfileView();
    if (onDone) onDone();
  } catch (err) {
    fbEl.className = "feedback-err";
    fbEl.textContent = err.message;
  }
}

function handleFirstLoginDobSave(ev) {
  ev.preventDefault();
  return _saveDobCommon(el("dob-modal-input").value, el("dob-modal-feedback"), () => {
    setTimeout(() => el("dob-modal")?.classList.add("hidden"), 700);
  });
}

function saveDobFromProfile(ev) { ev?.preventDefault(); return;
  ev.preventDefault();
  return _saveDobCommon(el("prof-dob-input").value, el("prof-dob-fb"));
}

function renderAvatarEl(targetEl, avatarData, fallbackChar) {
  if (!targetEl) return;
  if (avatarData && avatarData.startsWith("data:image/")) {
    targetEl.innerHTML = `<img src="${esc(avatarData)}" alt="Avatar">`;
  } else {
    targetEl.textContent = fallbackChar;
  }
}

function applyUserToHeader(user) {
  state.user = user;
  const fullName = (user.full_name || user.roll_no || "Student").trim();
  const shortName = fullName.split(/\s+/)[0] || fullName;
  const initial = (shortName[0] || "S").toUpperCase();
  _syncFacultyNav(); if (el("sd-faculty-btn")) el("sd-faculty-btn").classList.toggle("hidden", !(state.user && state.user.role === "faculty")); el("nav-points").textContent = `${user.total_points || 0} pts`;
  renderHeaderStreak();
  el("nav-username").textContent = shortName;
  renderAvatarEl(el("nav-avatar"), user.avatar_data, initial);
  if (el("nav-fullname")) el("nav-fullname").textContent = fullName;
  const _isIntCode = user.role === "public_student" || user.role === "google_student" || /^(PR|G)-/i.test(user.roll_no || "");
  el("nav-roll").textContent = _isIntCode ? (user.email || "") : (user.roll_no || "");
  const isGuest = !!(state.isGuest || user?.is_guest || user?.role === "guest");
  syncGuestUiState(isGuest);
  // password prompt accessible from account menu
  if (state.activeView === "profile") renderProfileView();
}

function syncGuestUiState(isGuest) {
  try {
    if (!isGuest && state.user && !state.user.is_guest && state.user.role !== "guest") localStorage.setItem("pirank_authed", "1");
  } catch (_) {}
  document.body.classList.toggle("is-guest", !!isGuest);
  el("ud-pw-btn")?.classList.toggle("hidden", !!isGuest);
  el("ud-logout-btn")?.classList.toggle("hidden", !!isGuest);
  el("ud-guest-signin-btn")?.classList.toggle("hidden", !isGuest);
  el("ud-guest-signup-btn")?.classList.toggle("hidden", !isGuest);
  el("sd-guest-actions")?.classList.toggle("hidden", !isGuest);
  el("sd-account-actions")?.classList.toggle("hidden", !!isGuest);
  el("guest-bottom-bar")?.classList.toggle("hidden", !isGuest || state.activeView === "leaderboard");
  el("guest-lb-cta")?.classList.toggle("hidden", !isGuest);
  el("guest-profile-card")?.classList.toggle("hidden", !isGuest);
  el("prof-account-settings-card")?.classList.toggle("hidden", !!isGuest);
  el("prof-edit-btn")?.classList.toggle("hidden", !!isGuest);
  el("prof-edit-icon-btn")?.classList.toggle("hidden", !!isGuest);
  el("guest-settings-card")?.classList.toggle("hidden", !isGuest);
  el("settings-google-card")?.classList.toggle("hidden", !!isGuest);
  el("settings-auth-rows")?.classList.toggle("hidden", !!isGuest);
}

function toggleUserMenu(ev) {
  ev && ev.stopPropagation();
  closeAllCustomSelects();
  if (typeof closeNotifMenu === "function") closeNotifMenu();
  const wrap = el("user-menu-wrap");
  if (!wrap) return;
  const open = wrap.classList.toggle("open");
  const btn = wrap.querySelector(".user-pill-btn");
  if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function closeUserMenu() {
  const wrap = el("user-menu-wrap");
  if (wrap) {
    wrap.classList.remove("open");
    const btn = wrap.querySelector(".user-pill-btn");
    if (btn) btn.setAttribute("aria-expanded", "false");
  }
}

function handleLogout() {
  stopLeaderboardLive();
  stopProctoringStreams();
  const _wasFac = state.user && state.user.role === "faculty";
    fetch("/api/logout", {
    method: "POST",
    body: "{}",
    credentials: "same-origin",
    keepalive: true,
    headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1" },
  }).catch(() => {});
  state.user = null; state.token = null;
  state.dobPromptShown = false;
  state.leaderboardRows = [];
  state.resultsData = null;
  state.mocksLoaded = false;
  state._mocksFetchedAt = 0;
  state._resultsFetchedAt = 0;
  state._lbFetchedAt = 0;
  state._examsFetchedAt = 0;
  state._duelsFetchedAt = 0;
  state._friendsFetchedAt = 0;
  state._facFetchedAt = 0;
  state.randomData = null;
  state.problemDetailCache = {};
  try { _studentExamsCache = []; _duelsCache = []; _facExamsCache = []; _facResultsCache = []; } catch (_) {}
  try {
    sessionStorage.removeItem("pyrank_boot_v1"); localStorage.removeItem("pyrank_boot_v1");
    localStorage.removeItem("pyrank_results_v1");
    localStorage.removeItem("pyrank_lb_v1");
    localStorage.removeItem("py_token");
    sessionStorage.clear();
  } catch (_) {}
  try { _activeChatFriend = null; } catch (_) {}
  try {
    const msgs = el("fr-chat-messages");
    if (msgs) msgs.innerHTML = "";
    el("fr-chat-active")?.classList.add("hidden");
    el("fr-chat-empty")?.classList.remove("hidden");
  } catch (_) {}
  el("app-shell").classList.add("hidden");
  
  if (_wasFac) { openFacultyLoginPage(true); } else { closeFacultyLoginPage(true); }
  el("login-password").value = "";
}

async function refreshUserHeader() {
  const me = await api("/api/me");
  applyUserToHeader(me.user);
}

function syncBackgroundCaches() {
  state._lbStale = true;
  state._resultsStale = true;
  scheduleBadgeUnlockCheck();
}

function _loadTutorialsCached() {
  if (state.tutorials.length && state.tutorials.some((c) => c && c.videos)) {
    return Promise.resolve(state.tutorials);
  }
  try { localStorage.removeItem("pyrank_tutorials_v1"); localStorage.removeItem("pyrank_tutorials_v3"); } catch (_) {}
  try {
    const raw = localStorage.getItem("pyrank_tutorials_v3");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length && parsed.some((c) => c && c.videos)) {
        state.tutorials = parsed;
        return Promise.resolve(parsed);
      }
    }
  } catch (_) {}
  return fetch("/tutorials.json?v=20261227yt3", { credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : api("/api/tutorials")))
    .then((d) => {
      state.tutorials = d.chapters || [];
      try { localStorage.setItem("pyrank_tutorials_v3", JSON.stringify(state.tutorials)); } catch (_) {}
      return state.tutorials;
    });
}

const _prefetchInFlight = {};
let _duelsCache = [];
let _facExamsCache = [];
let _facResultsCache = [];
let _duelsInFlight = null;
let _friendsInFlight = null;

function _saveMocksCache(d) {
  state.mocks = d.mocks || state.mocks;
  state.mockAttempts = d.attempts || [];
  state.monitorEvents = d.monitor_events || [];
  state.mocksLoaded = true;
  state._mocksFetchedAt = Date.now();
  try { sessionStorage.setItem("pyrank_mocks_v1", JSON.stringify({ mocks: state.mocks, attempts: state.mockAttempts, monitor_events: state.monitorEvents, ts: state._mocksFetchedAt })); } catch (_) {}
}

function prefetchSubpage(view) {
  if (!state.user || !view) return;
  const now = Date.now();
  const runOnce = (key, fn) => {
    if (_prefetchInFlight[key]) return;
    _prefetchInFlight[key] = Promise.resolve()
      .then(fn)
      .catch(() => {})
      .finally(() => { delete _prefetchInFlight[key]; });
  };
  if (view === "tutorials" && !state.tutorials.length) {
    runOnce("tutorials", () => _loadTutorialsCached());
  } else if (view === "solve" && !state.problemsPackLoaded) {
    runOnce("pack", () => api("/api/problems-pack").then((d) => {
      if (d && d.problems) { Object.assign(state.problemDetailCache, d.problems); state.problemsPackLoaded = true; }
      if (d && d.daily) { state.dailySummary = d.daily; renderDailyDropBar(); }
    }));
  } else if (view === "mock" && (!state.mocksLoaded || now - (state._mocksFetchedAt || 0) > 30000)) {
    runOnce("mocks", () => api("/api/mocks").then((d) => { if (d) _saveMocksCache(d); }));
  } else if (view === "leaderboard" && (!state.leaderboardRows.length || now - (state._lbFetchedAt || 0) > 30000)) {
    runOnce("lb", () => (_lbInFlight || loadLeaderboard(true)));
  } else if (!state.isGuest && (view === "results" || view === "history") && (!state.resultsData || now - (state._resultsFetchedAt || 0) > 30000)) {
    runOnce("results", () => api("/api/results").then((res) => {
      if (!res) return;
      state.resultsData = res;
      state._resultsStale = false;
      state._resultsFetchedAt = Date.now();
      try { localStorage.setItem("pyrank_results_v1", JSON.stringify(res)); } catch (_) {}
    }));
  } else if (!state.isGuest && view === "random" && !state.randomData) {
    runOnce("random", () => api("/api/random-set").then((d) => { if (d) state.randomData = d; }));
  } else if (!state.isGuest && view === "assessments" && state.user.role !== "faculty" && (!_studentExamsCache.length || now - (state._examsFetchedAt || 0) > 30000)) {
    runOnce("exams", () => api("/api/student/exams").then((d) => {
      if (!d) return;
      _studentExamsCache = d.exams || [];
      state._examsFetchedAt = Date.now();
      try { sessionStorage.setItem("pyrank_exams_v1", JSON.stringify({ exams: _studentExamsCache, ts: state._examsFetchedAt })); } catch (_) {}
    }));
  } else if (!state.isGuest && view === "duels" && now - (state._friendsFetchedAt || 0) > 20000) {
    runOnce("friends", () => api("/api/friends").then((fData) => {
      if (!fData) return;
      _saveFriendsToStorage(fData);
      state.friendIds = new Set((fData.friend_ids || []).map(String));
      state.friendIdsLoaded = true;
      state._friendsFetchedAt = Date.now();
      _friendsCache = fData.friends || [];
      _incomingReqsCache = fData.incoming || [];
      _outgoingReqsCache = fData.outgoing || [];
      _quickAddCache = fData.quick_add || [];
    }));
  }
}

(function wireNavPrefetch() {
  const onHover = (ev) => {
    const target = ev.target && ev.target.closest ? ev.target.closest(".nav-btn[data-view], .sd-item[data-view], .mbn-btn[data-view]") : null;
    if (!target) return;
    const v = target.getAttribute("data-view");
    if (v && v !== state.activeView) prefetchSubpage(v);
  };
  document.addEventListener("pointerenter", onHover, true);
  document.addEventListener("touchstart", onHover, { passive: true, capture: true });
})();

function prefetchSecondaryTabs() {
  const idle = (cb, ms) => {
    if (typeof requestIdleCallback === "function") {
      setTimeout(() => requestIdleCallback(() => cb(), { timeout: 1200 }), ms);
    } else {
      setTimeout(cb, ms);
    }
  };
  idle(() => {
    if (!state.user || document.visibilityState === "hidden") return;
    prefetchSubpage("tutorials");
    prefetchSubpage("solve");
  }, 150);
  idle(() => {
    if (!state.user || document.visibilityState === "hidden") return;
    prefetchSubpage("leaderboard");
    prefetchSubpage("mock");
  }, 450);
  idle(() => {
    if (!state.user || state.isGuest || document.visibilityState === "hidden") return;
    prefetchSubpage("results");
    prefetchSubpage("duels");
  }, 850);
  idle(() => {
    if (!state.user || state.isGuest || document.visibilityState === "hidden") return;
    prefetchSubpage("random");
    prefetchSubpage("assessments");
  }, 1300);
}

async function bootstrapApp(prefetched = null) {
  if (!prefetched && _pwResetToken) {
    openPwResetLinkPanel(_pwResetToken);
    return;
  }
  try {
    const preUser = prefetched && prefetched.user ? prefetched.user : prefetched;
    if (preUser) {
      state.isGuest = !!(preUser.is_guest || preUser.role === "guest");
      applyUserToHeader(preUser);
      if (prefetched && prefetched.topics && prefetched.problems) {
        state.topics = prefetched.topics;
        state.problems = prefetched.problems;
        if (prefetched.daily) state.dailySummary = prefetched.daily;
        state.filteredProblemIds = state.problems.map((p) => p.id);
      } else {
        await loadPrepareData();
      }
    } else {
      let usedBootCache = false;
      try {
        const rawBc = sessionStorage.getItem("pyrank_boot_v1") || localStorage.getItem("pyrank_boot_v1");
        const bc = JSON.parse(rawBc || "null");
        if (bc && bc.user && Array.isArray(bc.problems) && bc.problems.length) {
          state.isGuest = !!(bc.user.is_guest || bc.user.role === "guest");
          applyUserToHeader(bc.user);
          state.topics = bc.topics || [];
          state.problems = bc.problems;
          if (bc.daily) state.dailySummary = bc.daily;
          state.filteredProblemIds = state.problems.map((p) => p.id);
          usedBootCache = true;
        }
      } catch (_) {}

      const syncBoot = Promise.all([api("/api/me"), api("/api/problems")]).then(([me, prep]) => {
        state.isGuest = !!(me.user?.is_guest || me.user?.role === "guest");
        applyUserToHeader(me.user);
        if (!state.isGuest) { _claimGuestProgressIfAny(); }
        if (["profile", "profile-edit", "settings", "security", "mfa"].includes(state.activeView)) {
          renderProfileView();
        }
        state.topics = prep.topics;
        state.problems = prep.problems;
        if (prep.daily) state.dailySummary = prep.daily;
        state.filteredProblemIds = state.problems.map((p) => p.id);
        const snap = JSON.stringify({
          user: me.user, topics: prep.topics, problems: prep.problems, daily: prep.daily || null,
        });
        try { sessionStorage.setItem("pyrank_boot_v1", snap); } catch (_) {}
        try { localStorage.setItem("pyrank_boot_v1", snap); } catch (_) {}
        if (typeof window.hidePiRankPOverlay === "function") window.hidePiRankPOverlay(0);
        if (usedBootCache && state.activeView === "prepare") renderPrepare();
      });

      if (!usedBootCache) {
        const curPath = (window.location.pathname || "/").toLowerCase();
        const isAuthPath = curPath.includes("login") || curPath.includes("signup") || curPath.includes("auth") || curPath.includes("faculty");
        if (!isAuthPath) {
          try {
            const gCache = JSON.parse(localStorage.getItem("pyrank_guest_boot_v1") || "null");
            if (gCache && gCache.user && Array.isArray(gCache.problems) && gCache.problems.length) {
              state.isGuest = true;
              state.user = gCache.user;
              state.topics = gCache.topics || [];
              state.problems = gCache.problems;
              state.dailySummary = gCache.daily || null;
              state.filteredProblemIds = state.problems.map((p) => p.id);
              try { state.guestSolvedIds = new Set(JSON.parse(localStorage.getItem("py_guest_solved") || "[]")); } catch (_) { state.guestSolvedIds = new Set(); }
              applyUserToHeader(state.user);
              el("auth-screen")?.classList.add("hidden");
              el("signup-screen")?.classList.add("hidden");
              el("faculty-auth-screen")?.classList.add("hidden");
              el("app-shell")?.classList.remove("hidden");
              navigate(_initialViewFromPath(), "replace");
              usedBootCache = true;
            }
          } catch (_) {}
        }
        if (!usedBootCache) {
          await syncBoot;
        } else {
          syncBoot.catch(() => {
            try { sessionStorage.removeItem("pyrank_boot_v1"); localStorage.removeItem("pyrank_boot_v1"); } catch (_) {}
            if (typeof window.hidePiRankPOverlay === "function") window.hidePiRankPOverlay(0);
            // Keep guest view alive and refresh in background
            const gid = _getOrCreateGuestId();
            api(`/api/guest/bootstrap?guest_id=${encodeURIComponent(gid)}`).then((gData) => {
              if (!gData || !Array.isArray(gData.problems)) return;
              state.isGuest = true;
              state.user = gData.user;
              state.topics = gData.topics || [];
              state.problems = gData.problems;
              state.dailySummary = gData.daily || null;
              state.filteredProblemIds = state.problems.map((p) => p.id);
              try { localStorage.setItem("pyrank_guest_boot_v1", JSON.stringify(gData)); } catch (_) {}
              applyUserToHeader(state.user);
              if (state.activeView === "prepare") renderPrepare();
            }).catch(() => {});
          });
        }
      } else {
        syncBoot.catch(() => {
          try { sessionStorage.removeItem("pyrank_boot_v1"); localStorage.removeItem("pyrank_boot_v1"); } catch (_) {}
          if (typeof window.hidePiRankPOverlay === "function") window.hidePiRankPOverlay(0);
          const pCur = (window.location.pathname || "/").toLowerCase();
          const isAuthCur = pCur.includes("login") || pCur.includes("signup") || pCur.includes("auth") || pCur.includes("faculty");
          if (!isAuthCur) {
            bootstrapApp();
          } else {
            _showAuthRouteScreen();
            el("app-shell").classList.add("hidden");
          }
        });
      }
    }
    el("auth-screen")?.classList.add("hidden");
    el("signup-screen")?.classList.add("hidden");
    el("faculty-auth-screen")?.classList.add("hidden");
    el("app-shell").classList.remove("hidden");
    buildMcqTopicPills();
    const _uName = String(state.user?.full_name || "").trim().toUpperCase();
    const _uRoll = String(state.user?.roll_no || "").trim().toUpperCase();
    const _needsDetails = !_uName || (_uRoll && _uName === _uRoll);
    navigate(_needsDetails ? "profile-edit" : _initialViewFromPath(), "replace");
    /* DOB setup removed */
    prefetchSecondaryTabs();
    if ((window.location.search || "").indexOf("tour=1") !== -1) setTimeout(() => { try { startPiRankTour(); } catch (_) {} }, 600);
  } catch (err) {
    const p = (window.location.pathname || "/").toLowerCase();
    const explicitAuth = p.includes("login") || p.includes("signup") || p.includes("auth") || p.includes("faculty");
    if (!explicitAuth && !state.isGuest) {
      try {
        const gid = _getOrCreateGuestId();
        const gData = await api(`/api/guest/bootstrap?guest_id=${encodeURIComponent(gid)}`);
        state.isGuest = true;
        state.user = gData.user;
        state.topics = gData.topics || [];
        state.problems = gData.problems || [];
        state.dailySummary = gData.daily || null;
        state.filteredProblemIds = state.problems.map((p) => p.id);
        try { localStorage.setItem("pyrank_guest_boot_v1", JSON.stringify(gData)); } catch (_) {}
        try { state.guestSolvedIds = new Set(JSON.parse(localStorage.getItem("py_guest_solved") || "[]")); } catch (_) { state.guestSolvedIds = new Set(); }
        applyUserToHeader(state.user);
        el("auth-screen")?.classList.add("hidden");
        el("signup-screen")?.classList.add("hidden");
        el("faculty-auth-screen")?.classList.add("hidden");
        el("app-shell")?.classList.remove("hidden");
        navigate(_initialViewFromPath(), "replace");
        if (typeof window.hidePiRankPOverlay === "function") window.hidePiRankPOverlay(0);
        setTimeout(() => { try { if (typeof maybeStartPiRankTour === "function") maybeStartPiRankTour(); } catch (_) {} }, 900);
        return;
      } catch (_ge) {
        if (typeof window.hidePiRankPOverlay === "function") window.hidePiRankPOverlay(0);
      }
    }
    _showAuthRouteScreen();
    el("app-shell").classList.add("hidden");
  }
}

// ==================== NAVIGATION ====================
function toggleSideDrawer(ev) {
  ev && ev.stopPropagation();
  closeAllCustomSelects();
  closeUserMenu();
  const drawer = el("side-drawer");
  const backdrop = el("side-drawer-backdrop");
  const btn = el("btn-left-menu");
  if (!drawer) return;
  const open = drawer.classList.toggle("open");
  drawer.setAttribute("aria-hidden", open ? "false" : "true");
  if (backdrop) backdrop.classList.toggle("hidden", !open);
  if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function closeSideDrawer() {
  const drawer = el("side-drawer");
  const backdrop = el("side-drawer-backdrop");
  const btn = el("btn-left-menu");
  if (drawer) {
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
  }
  if (backdrop) backdrop.classList.add("hidden");
  if (btn) btn.setAttribute("aria-expanded", "false");
  const tSkip = document.getElementById("pr-tour-skip");
  if (tSkip && window._prTourDrawerForced) {
    window._prTourDrawerForced = false;
    tSkip.click();
  }
}

const _VIEW_TO_PATH = {
  prepare: "/practice",
  solve: "/practice",
  workspace: "/workspace",
  tutorials: "/learn",
  dsa: "/dsa",
  "dsa": "/dsa",
  "dsa-python": "/dsa",
  "dsa-java": "/dsa",
  "dsa-course": "/dsa/course",
  interview: "/interview-prep",
  mock: "/mocks",
  mcq: "/practice/mcq",
  assessments: "/assessments",
  faculty: "/faculty",
  leaderboard: "/leaderboard",
  duels: "/arena",
  results: "/badges",
  profile: "/profile",
  "profile-edit": "/profile/edit",
  settings: "/settings",
  history: "/settings/history",
  security: "/settings/security",
  mfa: "/settings/security/mfa",
  pseudocode: "/practice/pseudocode",
  random: "/random",
};
const _PATH_TO_VIEW = {
  "/": "prepare",
  "/login": "prepare",
  "/dashboard": "prepare",
  "/problems": "prepare",
  "/practice": "prepare",
  "/practice/mcq": "mcq",
  "/practice/pseudocode": "pseudocode",
  "/tutorials": "tutorials",
  "/learn": "tutorials",
  "/arena": "duels",
  "/dsa": "dsa",
  "/dsa/python": "dsa",
  "/dsa/java": "dsa",
  "/dsa/course": "dsa-course",
  "/interview-prep": "interview",
  "/mocks": "mock",
  "/mcqs": "mcq",
  "/assessments": "assessments",
  "/faculty": "faculty",
  "/faculty-login": "faculty",
  "/leaderboard": "leaderboard",
  "/friends": "duels",
  "/compete": "duels",
  "/duels": "duels",
  "/results": "results",
  "/profile": "profile",
  "/profile/edit": "profile-edit",
  "/settings": "settings",
  "/settings/history": "history",
  "/badges": "results",
  "/settings/security": "security",
  "/security": "security",
  "/settings/security/mfa": "mfa",
  "/pseudocode": "pseudocode",
  "/workspace": "workspace",
  "/random": "random",
};
function _initialViewFromPath() {
  const p = (location.pathname || "/").replace(/\/+$/, "") || "/";
  if (p === "/practice/python" || p === "/problems/python") { state.prepLang = "python"; return "prepare"; }
  if (p === "/practice/java" || p === "/problems/java") { state.prepLang = "java"; return "prepare"; }
  if (p === "/learn/python") { state.tutTrack = "python"; return "tutorials"; }
  if (p === "/learn/java") { state.tutTrack = "java"; return "tutorials"; }
  const dm = p.match(/^\/dsa\/([a-z0-9-]+)$/i);
  if (dm && dm[1] !== "python" && dm[1] !== "java" && dm[1] !== "course") {
    state.dsaModId = dm[1].toLowerCase();
    state.dsaTab = "problems";
    return "dsa";
  }
  const v = _PATH_TO_VIEW[p] || "prepare";
  if (v === "faculty" && !(state.user && state.user.role === "faculty")) return "prepare";
  return v;
}
const _SEO_TITLES = {
  prepare: "Practice Python, Java, DSA & MCQs Free Online | Pi Rank",
  tutorials: "Programming Tutorials & Video Guides (En/Hi/Te) | Pi Rank",
  dsa: "DSA — Python & Java | Pi Rank",
  "dsa": "5,100+ DSA Problems & Solutions (Python, Java, C++) | Pi Rank",
  "dsa-python": "DSA — Problems & Notes | Pi Rank",
  "dsa-java": "DSA — Problems & Notes | Pi Rank",
  "dsa-course": "DSA Course — Basic to Advanced | Pi Rank",
  interview: "Interview Prep — Checklist & Placement Guides | Pi Rank",
  mock: "Timed Programming Mock Exams & Practice Tests | Pi Rank",
  mcq: "Programming & Pseudocode MCQs with Explanations | Pi Rank",
  assessments: "Programming Assessments | Pi Rank",
  pseudocode: "Pseudocode Practice & Output Tracing Guide | Pi Rank",
  workspace: "Multi-Language Coding Workspace | Pi Rank",
  leaderboard: "Programming Leaderboard | Pi Rank",
  duels: "Friends & 1v1 Coding Duels | Pi Rank",
  results: "My Practice Results & Streaks | Pi Rank",
  profile: "Profile | Pi Rank",
  "profile-edit": "Edit Profile | Pi Rank",
  settings: "Settings | Pi Rank",
  security: "Security | Pi Rank",
  mfa: "Multi-Factor Authentication (MFA) | Pi Rank",
  faculty: "Faculty Exam Studio | Pi Rank",
};
function _syncSeoMeta(view) {
  document.title = _SEO_TITLES[view] || "Pi Rank — Practice Programming for Beginners";
  const canon = document.getElementById("canonical-link");
  if (canon) {
    const p = _VIEW_TO_PATH[view] || "/";
    canon.setAttribute("href", "https://pirank.online" + p);
  }
}

function navigate(view, pushUrl = true) {
  _syncSeoMeta(view);
  if (state.mockActive && view !== "mock") {
    showSurpassedToast([], null, 0, "Exam Locked!", "Finish or submit your active Mock Exam before switching pages.");
    return;
  }
  closeSideDrawer();
  document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
  document.querySelectorAll(".nav-btn, .mbn-btn, .sd-item").forEach((b) => b.classList.remove("active"));

  const _isDsaSub = view === "dsa-python" || view === "dsa-java" || view === "dsa-course";
  if (view === "dsa") { state.dsaTab = "problems"; }
  else if (view === "dsa-python") { state.dsaLang = "python"; state.dsaTab = "problems"; }
  else if (view === "dsa-java") { state.dsaLang = "java"; state.dsaTab = "problems"; }
  else if (view === "dsa-course") { state.dsaTab = "course"; }
  const viewEl = el(_isDsaSub ? "view-dsa" : `view-${view}`);
  if (viewEl) viewEl.classList.remove("hidden");
  const _practiceViews = new Set(["prepare", "solve", "workspace", "dsa", "dsa-python", "dsa-java", "dsa-course", "interview", "mcq", "pseudocode", "random"]);
  const _competeViews = new Set(["duels"]);
  const _mockViews = new Set(["mock", "assessments"]);
  const _learnViews = new Set(["tutorials", "reels"]);
  const activeKey = _practiceViews.has(view) ? "prepare" : (_competeViews.has(view) ? "duels" : (_mockViews.has(view) ? "mock" : (_learnViews.has(view) ? "tutorials" : view)));
  let sdKey = _isDsaSub ? "dsa" : (view === "solve" ? "prepare" : view);
  if (view === "prepare" && state.prepLang === "python") sdKey = "prepare-python";
  else if (view === "prepare" && state.prepLang === "java") sdKey = "prepare-java";
  document.querySelectorAll(`.nav-btn[data-view="${activeKey}"], .mbn-btn[data-view="${activeKey}"]`).forEach((b) => {
    b.classList.add("active");
  });
  document.querySelectorAll(`.sd-item[data-view="${sdKey}"]`).forEach((b) => {
    b.classList.add("active");
  });
  const menuViews = new Set(["mcq", "pseudocode", "random", "results", "profile", "profile-edit", "settings", "security", "mfa"]);
  if (menuViews.has(view)) {
    el("mbn-menu-btn")?.classList.add("active");
  }
  window.scrollTo({ top: 0, behavior: "instant" });

  const targetPath = _VIEW_TO_PATH[view]; if (targetPath && location.pathname !== targetPath) { try { if (pushUrl === "replace") { history.replaceState({ view }, "", targetPath); } else if (pushUrl) { history.pushState({ view }, "", targetPath); } } catch (_) {} }
  state.activeView = view;
  document.body.dataset.view = view;
  if (view !== 'prepare') { const _tb = document.getElementById('pr-tour-backdrop'); if (_tb) _tb.click(); }
  if (state.isGuest) {
    el("guest-bottom-bar")?.classList.toggle("hidden", view === "leaderboard");
  }
  if (view === "leaderboard") {
    startLeaderboardLive();
  } else {
    stopLeaderboardLive();
  }
  if (view === "prepare") { if (!state._skipPrepStageReset && !state.prepLang) showPrepareLangStage(); else renderPrepare(); state._skipPrepStageReset = false; }
  if (view === "solve") { setTimeout(() => { try { _getPyWorker(); } catch (_) {} }, 120); }
  if (view === "tutorials") loadTutorialsView();
  if (view === "dsa" || _isDsaSub) loadDsaView();
  if (view === "interview") { navigate("dsa"); return; }
  if (view === "pseudocode") { if (!state._skipPsStageReset) showPseudoLangStage(); state._skipPsStageReset = false; }
  if (view === "workspace") initWorkspaceView();
  if (["profile", "profile-edit", "settings", "security", "mfa"].includes(view)) renderProfileView();
  if (view === "mock") loadMocks();
  if (view === "mcq" && !state._skipMcqStageReset) showMcqLangStage();
  state._skipMcqStageReset = false;
  if (view === "assessments") loadStudentExams();
  if (view === "faculty") loadFacultyDashboard();
  if (view === "random") loadRandomSet();
  if (view === "results") { state._badgesAnimatedOnce = false; state._badgesAnimStartedAt = 0; }
  if (view === "results" || view === "history") loadResults();
  if (view === "leaderboard") { loadLeaderboard(false); requestAnimationFrame(() => updateLbTabSlider(true)); }
  if (view === "duels") loadDuelsView();
  if (view === "reels") loadReelsView();
  const showGc = (view === "prepare" || view === "leaderboard");
  el("global-chat-fab")?.classList.toggle("hidden", !showGc);
  if (!showGc && typeof toggleGlobalChat === "function") toggleGlobalChat(false);
  else { stopDuelPolling(); stopFriendChatPolling(); }
  if (view !== "results") requestAnimationFrame(() => observeUiReveals(`#view-${view} .card-panel, #view-${view} .mock-card, #view-${view} .preset-card, #view-${view} .kpi-box, #view-${view} .pk-item`));
  requestAnimationFrame(() => { updateNavSlider(false); updateMbnSlider(false); });
}

// ==================== PREPARE TRACK (LEFT SIDEBAR TOPICS) ====================
async function loadPrepareData() {
  const data = await api("/api/problems");
  state.topics = data.topics;
  state.problems = data.problems;
  if (data.daily) state.dailySummary = data.daily;
  if (!state.filteredProblemIds.length) {
    state.filteredProblemIds = state.problems.map((p) => p.id);
  }
}

function renderDailyDropBar() {
  if (state.prepLang === "java") {
    const _jAll = _getProblemsForLang("java");
    const _jNew = _jAll.filter((p) => p.is_new_today).length;
    const _jTot = _jAll.length + Math.max(0, _javaDailyAll.length - _getUnlockedJavaDaily().length);
    const _txtEl = el("ddb-progress-text");
    if (_txtEl) _txtEl.textContent = `${_jAll.length} of ${_jTot} problems · ${_jNew} added today`;
    return;
  }

  const ds = state.dailySummary;
  const unlocked = ds ? ds.unlocked_total : state.problems.length;
  const target = ds ? ds.target_total : 500;
  const addedToday = ds ? ds.added_today : state.problems.filter((p) => p.is_new_today).length;
  if (el("ddb-progress-text")) {
    el("ddb-progress-text").textContent = addedToday > 0
      ? `${unlocked} of ${target} problems · ${addedToday} added today`
      : `${unlocked} of ${target} problems`;
  }
  const btn = el("btn-todays-drops");
  if (btn) {
    btn.textContent = state.onlyTodayDrops ? "All Problems" : "Today's Drops";
    btn.classList.toggle("active-filter-btn", state.onlyTodayDrops);
  }
}

function filterTodaysDrops() {
  state.onlyTodayDrops = !state.onlyTodayDrops;
  renderDailyDropBar();
  if (state.prepLang === "java" && el("ddb-progress-text")) {
    const _jAll = _getProblemsForLang("java");
    const _jNew = _jAll.filter((p) => p.is_new_today).length;
    el("ddb-progress-text").textContent = `${_jAll.length} of ${_jAll.length + Math.max(0, _javaDailyAll.length - _getUnlockedJavaDaily().length)} problems · ${_jNew} added today`;
  }
  renderProblemList();
}


// ==================== RESUME IN-PROGRESS PROBLEM ====================
function _resumeStorageKey() {
  if (!state.user || !state.user.roll_no) return null;
  return `pirank_resume_v1_${encodeURIComponent(String(state.user.roll_no))}`;
}
function _saveResumePointer(prob, codeVal) {
  const key = _resumeStorageKey();
  if (!key || !prob || prob.solved) return;
  const starter = String(prob.starter_code || "").trim();
  const cur = String(codeVal !== undefined ? codeVal : "").trim();
  if (!cur || cur === starter) return;
  try {
    localStorage.setItem(key, JSON.stringify({
      id: String(prob.id),
      ts: Date.now(),
    }));
  } catch (_) {}
}
function _clearResumePointer(pid = null) {
  const key = _resumeStorageKey();
  if (!key) return;
  try {
    if (pid !== null) {
      const raw = localStorage.getItem(key);
      if (raw) {
        const d = JSON.parse(raw);
        if (d && String(d.id) !== String(pid)) return;
      }
    }
    localStorage.removeItem(key);
  } catch (_) {}
}
function _formatResumeAge(ts) {
  const diff = Math.max(0, Math.floor((Date.now() - Number(ts || 0)) / 1000));
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}
function renderResumeProblemBanner() {
  const slot = el("resume-problem-slot");
  if (!slot) return;
  const key = _resumeStorageKey();
  if (!key || !Array.isArray(state.problems) || !state.problems.length) {
    slot.classList.add("hidden");
    slot.innerHTML = "";
    return;
  }
  let entry = null;
  try {
    const raw = localStorage.getItem(key);
    if (raw && raw.length < 512) entry = JSON.parse(raw);
  } catch (_) { entry = null; }
  if (!entry || typeof entry.id !== "string") {
    slot.classList.add("hidden");
    slot.innerHTML = "";
    return;
  }
  const prob = state.problems.find((p) => String(p.id) === entry.id);
  if (!prob || prob.solved) {
    _clearResumePointer(entry.id);
    slot.classList.add("hidden");
    slot.innerHTML = "";
    return;
  }
  const _apwLang = state._pendingOpenLang || state.prepLang || "python";
  const draftKey = _apwLang === "python" ? `pypractice_${state.user.roll_no}_${prob.id}` : `pypractice_${state.user.roll_no}_${prob.id}_${_apwLang}`;
  const hasDraft = Boolean((localStorage.getItem(draftKey) || "").trim());
  if (!hasDraft) {
    _clearResumePointer(entry.id);
    slot.classList.add("hidden");
    slot.innerHTML = "";
    return;
  }
  const age = entry.ts ? _formatResumeAge(entry.ts) : "";
  const ptsLbl = prob.saw_solution ? "0 pts" : `+${Number(prob.points) || 0} pts`;
  slot.innerHTML = `
    <div class="resume-prob-card" role="region" aria-label="Continue unsolved problem">
      <div class="resume-prob-left">
        <div class="resume-prob-kicker">
          <span>Continue Coding</span>
          ${age ? `<span class="resume-prob-age">&middot; ${esc(age)}</span>` : ""}
        </div>
        <div class="resume-prob-title">${esc(prob.title || prob.id)}</div>
        <div class="resume-prob-meta">${esc(prob.part_title || "")}${prob.difficulty ? ` &middot; ${esc(prob.difficulty)}` : ""} &middot; ${esc(ptsLbl)} &middot; Draft saved</div>
      </div>
      <div class="resume-prob-actions">
        <button type="button" class="btn btn-primary resume-prob-btn" data-resume-open="${esc(prob.id)}">Resume</button>
        <button type="button" class="resume-prob-dismiss" data-resume-dismiss="${esc(prob.id)}" aria-label="Dismiss resume prompt" title="Dismiss">&times;</button>
      </div>
    </div>`;
  slot.classList.remove("hidden");
  if (!slot.dataset.delegated) {
    slot.dataset.delegated = "1";
    slot.addEventListener("click", (ev) => {
      const openBtn = ev.target && ev.target.closest ? ev.target.closest("[data-resume-open]") : null;
      if (openBtn) { openProblem(openBtn.getAttribute("data-resume-open")); return; }
      const disBtn = ev.target && ev.target.closest ? ev.target.closest("[data-resume-dismiss]") : null;
      if (disBtn) { _clearResumePointer(disBtn.getAttribute("data-resume-dismiss")); renderResumeProblemBanner(); }
    });
  }
}

const _JAVA_HELLO_WORLD = {
  id: "JAVA-000",
  title: "Hello, World!",
  part: 1,
  part_title: "Java Fundamentals",
  difficulty: "Easy",
  points: 10,
  origin: "Pathway",
  is_new_today: false,
  solved: false,
  saw_solution: false,
  prompt: "Write a Java program that prints exactly:\n\nHello, World!",
  input_format: "No input required.",
  output_format: "Print Hello, World! on a single line.",
  constraints: "Time limit: 2.5 seconds",
  samples: [{ label: "Sample 1", stdin: "", expected: "Hello, World!", is_sample: true }],
  sample_tests: [{ label: "Sample 1", stdin: "", expected: "Hello, World!", is_sample: true }],
  hidden_count: 0,
  starter_code: `public class Main {\n    public static void main(String[] args) {\n        // Print Hello, World! below\n        \n    }\n}\n`,
  solution_code: `public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, World!");\n    }\n}\n`,
};

function _getJavaSolvedSet() {
  try {
    const arr = JSON.parse(localStorage.getItem("pirank_java_solved_v1") || "[]");
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch (_) { return new Set(); }
}
function _markJavaSolved(pid) {
  const s = _getJavaSolvedSet();
  s.add(String(pid));
  try { localStorage.setItem("pirank_java_solved_v1", JSON.stringify(Array.from(s))); } catch (_) {}
}
let _javaCoreProbs = [];
let _javaDailyAll = [];
let _javaDailyStart = "2026-12-28";
let _javaDailyBatch = 10;
let _javaCoreProbsPromise = null;

function _getUnlockedJavaDaily() {
  if (!_javaDailyAll.length) return [];
  // IST date (UTC + 5:30) matching Python daily_problems.py
  const nowIstMs = Date.now() + (5.5 * 3600 * 1000);
  const istDay = Math.floor(nowIstMs / 86400000);
  const startDay = Math.floor(Date.parse(_javaDailyStart + "T00:00:00Z") / 86400000);
  const daysElapsed = Math.max(0, istDay - startDay);
  const limit = Math.min(_javaDailyAll.length, (daysElapsed + 1) * _javaDailyBatch);
  return _javaDailyAll.slice(0, limit).map((p) => ({
    ...p,
    is_new_today: Number(p.release_day) === daysElapsed,
  }));
}

function _ensureJavaCoreProbs() {
  if (_javaCoreProbs.length) return Promise.resolve(_javaCoreProbs);
  if (!_javaCoreProbsPromise) {
    _javaCoreProbsPromise = fetch("/java-problems.json", { credentials: "same-origin" })
      .then((r) => r.ok ? r.json() : null)
      .then((d) => {
        _javaCoreProbs = (d && Array.isArray(d.problems)) ? d.problems : [];
        _javaDailyAll = (d && Array.isArray(d.daily_problems)) ? d.daily_problems : [];
        if (d && d.daily_start_date) _javaDailyStart = d.daily_start_date;
        if (d && d.daily_batch_size) _javaDailyBatch = Number(d.daily_batch_size) || 10;
        return _javaCoreProbs;
      })
      .catch(() => { _javaCoreProbsPromise = null; return []; });
  }
  return _javaCoreProbsPromise;
}
function _getProblemsForLang(lang) {
  if (lang === "java") {
    const jSet = _getJavaSolvedSet();
    const mapped = state.problems.map((p) => ({
      ...p,
      is_new_today: false,
      solved: jSet.has(String(p.id)),
      saw_solution: false,
    }));
    const hw = { ..._JAVA_HELLO_WORLD, solved: jSet.has("JAVA-000") };
    const extras = _javaCoreProbs.map((p) => ({ ...p, solved: jSet.has(String(p.id)), saw_solution: false }));
    const dailies = _getUnlockedJavaDaily().map((p) => ({ ...p, solved: jSet.has(String(p.id)), saw_solution: false }));
    return [hw, ...extras, ...dailies, ...mapped];
  }
  return state.problems;
}
const _JAVA_TOPIC_NAMES = {
  1: "Java Fundamentals",
  2: "Operators, Conditions & Loops",
  3: "Strings",
  4: "Arrays & Collections",
  5: "Maps & Sets",
  6: "Methods & Recursion",
  7: "Object-Oriented Programming",
  8: "Exception Handling",
  9: "File I/O & NIO",
  10: "Pseudocode & Algorithms",
};
function _topicLabelForLang(t, lang) {
  if (lang === "java" && _JAVA_TOPIC_NAMES[t.part]) return _JAVA_TOPIC_NAMES[t.part];
  return t.name;
}
function showPrepareLangStage() {
  _ensureJavaCoreProbs().then(() => { const cards = document.querySelectorAll("#prepare-lang-stage .mcq-lang-count"); const cnt = (state.problems && state.problems.length) || 0; if (cnt && cards[1]) cards[1].textContent = `${(state.topics && state.topics.length) || 10} topics · ${cnt + 1 + _javaCoreProbs.length + _getUnlockedJavaDaily().length} problems`; });
  state.prepLang = null;
  document.querySelectorAll(".sd-item").forEach((b) => b.classList.remove("active"));
  document.querySelectorAll('.sd-item[data-view="prepare"]').forEach((b) => b.classList.add("active"));
  try { if (/^\/(practice|problems)\/(python|java)$/.test(location.pathname)) history.pushState({ view: "prepare" }, "", "/practice"); } catch (_) {}
  el("prepare-lang-stage")?.classList.remove("hidden");
  el("prepare-content-stage")?.classList.add("hidden");
  el("prep-head-actions")?.classList.add("hidden");
  el("prep-back-btn")?.classList.add("hidden");
  if (el("prep-heading")) el("prep-heading").textContent = "Practice";
  if (el("ddb-progress-text")) el("ddb-progress-text").textContent = "Choose a path";
  const cnt = (state.problems && state.problems.length) ? state.problems.length : 0;
  if (cnt) {
    const tCnt = (state.topics && state.topics.length) || 10;
    const cards = document.querySelectorAll("#prepare-lang-stage .mcq-lang-count");
    if (cards[0]) cards[0].textContent = `${tCnt} topics · ${cnt} problems`;
    if (cards[1]) cards[1].textContent = `${tCnt} topics · ${cnt + 1 + _javaCoreProbs.length + _getUnlockedJavaDaily().length} problems`;
  }
}
function selectPrepareLanguage(lang) {
  const norm = lang === "java" ? "java" : "python";
  state.prepLang = norm;
  document.querySelectorAll(".sd-item").forEach((b) => b.classList.remove("active"));
  document.querySelectorAll(`.sd-item[data-view="prepare-${norm}"]`).forEach((b) => b.classList.add("active"));
  try { const tp = `/practice/${norm}`; if (location.pathname !== tp) history.pushState({ view: "prepare", prepLang: norm }, "", tp); } catch (_) {}
  el("prepare-lang-stage")?.classList.add("hidden");
  el("prepare-content-stage")?.classList.remove("hidden");
  el("prep-head-actions")?.classList.remove("hidden");
  el("prep-back-btn")?.classList.remove("hidden");
  if (el("prep-heading")) el("prep-heading").textContent = norm === "java" ? "Java Problems" : "Python Problems";
  document.title = norm === "java" ? "Java Coding Problems & Practice Challenges | Pi Rank" : "Python Coding Problems for Beginners & Practice | Pi Rank";
  if (norm === "java" && !_javaCoreProbs.length) { _ensureJavaCoreProbs().then(() => { if (state.prepLang === "java") renderPrepare(); }); }
  renderPrepare();
}
function startQuickMcqForLang() {
  const lang = state.prepLang || "python";
  state._skipMcqStageReset = true;
  state.mcqLang = lang;
  navigate("mcq");
  loadMcqQuiz("all_topics", 20, true, lang);
}

function renderPrepare() {
  renderDailyDropBar();
  renderResumeProblemBanner();
  const activeLang = state.prepLang || "python";
  const langProbs = _getProblemsForLang(activeLang);
  const totalSolved = langProbs.filter((p) => p.solved).length;
  const totalPct = langProbs.length ? Math.round((totalSolved / langProbs.length) * 100) : 0;

  const allItem = `
    <div class="topic-nav-item ${state.selectedTopic === "all" ? "active" : ""}" data-topic="all" onclick="selectTopicFilter('all')">
      <div class="tni-top"><span>${activeLang === "java" ? "JAVA ROADMAP" : "ALL TOPICS"}</span><span>${totalSolved}/${langProbs.length}</span></div>
      <div class="tni-name">${activeLang === "java" ? "All Steps (Hello World → End)" : "All Problems"}</div>
      <div class="bar-bg"><div class="bar-fill" style="width:${totalPct}%"></div></div>
    </div>`;

  const topicItems = state.topics
    .map((t) => {
      const list = langProbs.filter((p) => p.part === t.part);
      const solved = list.filter((p) => p.solved).length;
      const pct = list.length ? Math.round((solved / list.length) * 100) : 0;
      const isAct = state.selectedTopic === String(t.part) ? "active" : "";
      return `
        <div class="topic-nav-item ${isAct}" data-topic="${t.part}" onclick="selectTopicFilter(this.dataset.topic)">
          <div class="tni-top"><span>TOPIC ${String(t.part).padStart(2, "0")}</span><span>${solved}/${list.length}</span></div>
          <div class="tni-name">${esc(_topicLabelForLang(t, state.prepLang || "python"))}</div>
          <div class="bar-bg"><div class="bar-fill" style="width:${pct}%"></div></div>
        </div>`;
    })
    .join("");

  el("topic-cards").innerHTML = allItem + topicItems;
  renderProblemList();
}

function selectTopicFilter(part, lang = null) {
  if (lang) state.prepLang = lang === 'java' ? 'java' : 'python';
  else if (!state.prepLang) state.prepLang = 'python';
  el('prepare-lang-stage')?.classList.add('hidden');
  el('prepare-content-stage')?.classList.remove('hidden');
  el('prep-head-actions')?.classList.remove('hidden');
  el('prep-back-btn')?.classList.remove('hidden');
  if (el('prep-heading')) el('prep-heading').textContent = state.prepLang === 'java' ? 'Java Problems' : 'Python Problems';
  state._skipPrepStageReset = true;
  state.selectedTopic = String(part);
  el("topic-cards")?.querySelectorAll(".topic-nav-item").forEach((item) => {
    item.classList.toggle("active", item.getAttribute("data-topic") === state.selectedTopic);
  });
  renderProblemList();
  const plist = el("problem-list");
  if (plist) plist.scrollTop = 0;
}

function renderProblemList() {
  const q = el("search-box").value.trim().toLowerCase();
  const topic = state.selectedTopic;
  const diff = el("filter-diff").value;
  const origin = el("filter-origin")?.value || "all";
  const status = el("filter-status").value;

  const activeLangRpl = state.prepLang || "python";
  const filtered = _getProblemsForLang(activeLangRpl).filter((p) => {
    if (state.onlyTodayDrops && !p.is_new_today) return false;
    if (topic !== "all" && String(p.part) !== topic) return false;
    if (diff !== "all" && p.difficulty !== diff) return false;
    if (origin !== "all" && p.origin !== origin) return false;
    if (status === "solved" && !p.solved) return false;
    if (status === "saw_solution" && !p.saw_solution) return false;
    if (status === "unsolved" && (p.solved || p.saw_solution)) return false;
    if (q && !p.title.toLowerCase().includes(q) && !p.id.toLowerCase().includes(q) && !p.part_title.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  const orderedFiltered = _sortGuidedProblems(filtered);
  if (activeLangRpl === "java") {
    const javaCore = orderedFiltered.filter((p) => String(p.id).startsWith("JAVA-")).sort((a, b) => a.id.localeCompare(b.id));
    const javaNew = orderedFiltered.filter((p) => String(p.id).startsWith("JD-") && p.is_new_today);
    const javaOldD = orderedFiltered.filter((p) => String(p.id).startsWith("JD-") && !p.is_new_today);
    const rest = orderedFiltered.filter((p) => !String(p.id).startsWith("JAVA-") && !String(p.id).startsWith("JD-"));
    orderedFiltered.splice(0, orderedFiltered.length, ...javaCore, ...javaNew, ...javaOldD, ...rest);
  }
  state.filteredProblemIds = orderedFiltered.map((p) => p.id);

  const container = el("problem-list");
  if (!filtered.length) {
    container.innerHTML = `<div style="padding:18px;" class="muted">No matching questions found.</div>`;
    return;
  }

  container.innerHTML = orderedFiltered
    .map((p) => {
      const impBadge = "";
      const newBadge = p.is_new_today ? `<span class="tag tag-new-today">New Today</span>` : "";
      const statusBadge = (p.solved
        ? `<span class="tag tag-solved">Solved</span>`
        : (p.saw_solution ? `<span class="tag tag-saw">Saw Solution · 0 pts</span>` : "")) + impBadge + newBadge;
      const btnText = p.solved ? "Review" : (p.saw_solution ? "Practice" : "Solve");
      const btnCls = (p.solved || p.saw_solution) ? "btn-secondary" : "btn-primary";
      return `
        <div class="prob-card ${p.solved ? "solved" : ""}">
          <div>
            <div class="prob-title-row">
              <span class="prob-id">${esc(p.id)}</span>
              <span class="prob-title">${esc(p.title)}</span>
              ${statusBadge}
            </div>
            <div class="prob-sub">
              <span class="tag">${p.difficulty} · ${p.saw_solution ? "0 pts (Saw Solution)" : "+" + p.points + " pts"}</span>
              <span>Topic ${p.part}: ${esc(_topicLabelForLang({ part: p.part, name: p.part_title }, state.prepLang || "python"))}</span>
            </div>
          </div>
          <button class="btn ${btnCls} btn-sm-top" data-pid="${esc(p.id)}" onclick="openProblem(this.dataset.pid)">
            ${btnText}
          </button>
        </div>`;
    })
    .join("");
}

function openSurpriseProblem() {
  const pool = state.problems.filter((p) => !p.solved);
  const pickFrom = pool.length ? pool : state.problems;
  if (!pickFrom.length) return;
  openProblem(pickFrom[Math.floor(Math.random() * pickFrom.length)].id);
}

// ==================== CODING IDE + NEXT QUESTION ====================
function _diffRank(d) {
  const s = String(d || "").trim().toLowerCase();
  if (s === "easy" || s === "basic" || s === "beginner") return 1;
  if (s === "medium" || s === "moderate" || s === "intermediate") return 2;
  if (s === "hard" || s === "advanced") return 3;
  return 2;
}

function _sortGuidedProblems(list) {
  return list.slice().sort((a, b) => {
    // Keep fresh unsolved at top, saw-solution below them, solved at bottom
    const statusRank = (p) => (p.solved ? 2 : (p.saw_solution ? 1 : 0));
    const sa = statusRank(a);
    const sb = statusRank(b);
    if (sa !== sb) return sa - sb;
    const pa = Number(a.part || 99);
    const pb = Number(b.part || 99);
    if (pa !== pb) return pa - pb;
    const da = _diffRank(a.difficulty);
    const db = _diffRank(b.difficulty);
    if (da !== db) return da - db;
    const ptsA = Number(a.points || 0);
    const ptsB = Number(b.points || 0);
    if (ptsA !== ptsB) return ptsA - ptsB;
    return String(a.id || "").localeCompare(String(b.id || ""));
  });
}

function getNextProblemId() {
  if (!state.currentProblem || !state.problems.length) return null;
  const cur = state.currentProblem;
  const curPart = Number(cur.part || 0);
  const curDiff = _diffRank(cur.difficulty);

  // Never serve already-solved problems when clicking Next
  const unsolved = state.problems.filter((p) => p.id !== cur.id && !p.solved);
  if (!unsolved.length) return null;

  // Prefer unsolved problems in the currently active filter if one is applied
  const filterSet = state.filteredProblemIds.length ? new Set(state.filteredProblemIds) : null;
  const pool = filterSet
    ? unsolved.filter((p) => filterSet.has(p.id))
    : [];
  const activePool = _sortGuidedProblems(pool.length ? pool : unsolved);

  // 1) Same concept/topic, same or higher difficulty (basic -> advanced within concept)
  const sameTopicNext = activePool.find((p) => Number(p.part || 0) === curPart && _diffRank(p.difficulty) >= curDiff);
  if (sameTopicNext) return sameTopicNext.id;

  // 2) Any remaining unsolved problem in the same concept (finish concept completely)
  const sameTopicAny = activePool.find((p) => Number(p.part || 0) === curPart);
  if (sameTopicAny) return sameTopicAny.id;

  // 3) Advance to the next concept/topic starting from its easiest problem
  const nextTopic = activePool.find((p) => Number(p.part || 0) > curPart);
  if (nextTopic) return nextTopic.id;

  // 4) Otherwise loop back to the earliest unsolved problem in basic -> advanced order
  return activePool[0]?.id || null;
}

function goToNextQuestion() {
  const nextId = getNextProblemId();
  if (nextId) {
    openProblem(nextId);
  } else {
    navigate(_initialViewFromPath(), "replace");
  }
}

function _applyProblemToWorkspace(prob, isRefresh = false) {
  state.currentProblem = prob;
  updateSolveHeaderAndSolutionLock();
  if (isRefresh) return;
  el("solve-title").textContent = prob.title;
  el("solve-prompt").textContent = prob.prompt;
  el("solve-input-fmt").textContent = prob.input_format;
  const _dsaMeta = (typeof _isDsaPid === "function" && _isDsaPid(String(prob.id)) && prob.pattern) ? `Pattern: ${prob.pattern} · Difficulty: ${prob.difficulty || "Easy"} · ` : "";
  el("solve-constraints").textContent = _dsaMeta + (prob.constraints || "Execution time limit: 2.5 seconds");
  el("solve-output-fmt").textContent = prob.output_format;
  el("solve-hint").textContent = "";
  el("solve-hint").classList.add("hidden");
  el("solve-solution-confirm").innerHTML = "";
  el("solve-solution-confirm").classList.add("hidden");
  el("solve-solution").textContent = "";
  el("solve-solution").classList.add("hidden");
  el("btn-next-question").classList.add("hidden");

  el("solve-samples").innerHTML = prob.samples
    .map(
      (s) => `
      <div class="sample-card">
        <div class="sample-head">${esc(s.label)}</div>
        <div class="sample-grid">
          <div class="sample-col"><small>Input</small><pre>${esc(s.stdin.trim() || "(none)")}</pre></div>
          <div class="sample-col"><small>Expected Output</small><pre>${esc(s.expected)}</pre></div>
        </div>
      </div>`
    )
    .join("") + (prob.hidden_count ? `<div class="muted" style="font-size:12px;">+ ${prob.hidden_count} hidden test case(s) on Submit.</div>` : "");

  const draftKey = state.user ? `pypractice_${state.user.roll_no}_${prob.id}` : null;
  const saved = draftKey ? localStorage.getItem(draftKey) : null;
  el("code-editor").value = saved !== null ? saved : (prob.starter_code || "");
  if (state.user && !prob.solved && saved !== null && saved.trim() !== String(prob.starter_code || "").trim()) { _saveResumePointer(prob, saved); }
  updateGutter();
  if (typeof _resetEdHist === "function") _resetEdHist(el("code-editor").value);

  el("use-custom-input").checked = false;
  el("custom-input-box").classList.add("hidden");
  el("custom-stdin").value = (prob.samples && prob.samples[0]?.stdin) || "";
  const activeLang = state._pendingOpenLang || state.prepLang || state.solveLang || "python";
  state._pendingOpenLang = null;
  if (typeof setSolveLanguage === "function") setSolveLanguage(activeLang, true);
  const _cfg = (typeof IDE_LANGS !== "undefined" && IDE_LANGS[activeLang]) ? IDE_LANGS[activeLang] : { label: "Python 3", solveFile: "solution.py", runCmd: (f) => `$ python3 ${f}` };
  el("judge-output").innerHTML = `<div class="judge-empty"><strong>${esc(_cfg.label)}</strong> &middot; <code>${esc(_cfg.runCmd(_cfg.solveFile))}</code><br><span style="opacity:.78;">Ready — click <strong>Run</strong> to test samples or <strong>Submit</strong> to grade all test cases.</span></div>`;

  setMobileSolvePane("code");
  navigate("solve");
  el("solve-left") && (el("solve-left").scrollTop = 0);
}

function _mergeProblemFlags(prob) {
  const summary = state.problems.find((p) => p.id === prob.id);
  return {
    ...prob,
    solved: summary ? Boolean(summary.solved) : Boolean(prob.solved),
    saw_solution: summary ? Boolean(summary.saw_solution) : Boolean(prob.saw_solution),
    failed_attempts: summary && typeof summary.failed_attempts === "number" ? summary.failed_attempts : (prob.failed_attempts || 0),
  };
}

function backFromSolve() {
  const pid = String(state.currentProblem?.id || "");
  if (_isDsaPid(pid) || state._openedFromView === "dsa-python" || state._openedFromView === "dsa-java" || state._openedFromView === "dsa-course") {
    navigate("dsa");
    return;
  }
  navigate("prepare");
}
async function openProblem(pid, preferredLang = null) {
  state._openedFromView = state.activeView || "";
  if (preferredLang) state._pendingOpenLang = preferredLang;
  else if (state.prepLang) state._pendingOpenLang = state.prepLang;
  if (_isDsaPid(pid)) {
    _syncDsaSolvedFromServer(false);
    const dProb = await _findDsaProblemById(pid);
    if (dProb) {
      const lang = preferredLang || state.dsaLang || "python";
      const sSet = _getDsaSolvedSet(lang);
      state._pendingOpenLang = lang;
      const starter = lang === "java" ? dProb.starter_java : (lang === "python" ? dProb.starter_python : ((IDE_LANGS[lang] && IDE_LANGS[lang].starter) || ""));
      _applyProblemToWorkspace({ ...dProb, starter_code: starter, solved: sSet.has(pid) }, false);
      return;
    }
  }
  if (pid === "JAVA-000" || pid.startsWith("JAVA-") || pid.startsWith("JD-")) {
    const jSet = _getJavaSolvedSet();
    if (pid === "JAVA-000") {
      state._pendingOpenLang = "java";
      _applyProblemToWorkspace({ ..._JAVA_HELLO_WORLD, solved: jSet.has("JAVA-000") }, false);
      return;
    }
    if (!_javaCoreProbs.length) await _ensureJavaCoreProbs();
    const found = _javaCoreProbs.find((p) => p.id === pid) || _getUnlockedJavaDaily().find((p) => p.id === pid);
    if (found) {
      state._pendingOpenLang = "java";
      _applyProblemToWorkspace({ ...found, solved: jSet.has(pid) }, false);
      return;
    }
  }
  const cached = state.problemDetailCache[pid];
  if (cached) {
    _applyProblemToWorkspace(_mergeProblemFlags(cached), false);
    return;
  }
  try {
    const data = await api(`/api/problem/${encodeURIComponent(pid)}`);
    const prob = _mergeProblemFlags(data.problem);
    state.problemDetailCache[pid] = prob;
    _applyProblemToWorkspace(prob, false);
  } catch (err) {
    showSurpassedToast([], null, 0, "Could not open problem", err.message || "Please try again.");
  }
}

const TOPIC_TO_TUTORIAL_ID = {
  1: "python-intro",
  2: "decision-making",
  3: "strings-basics",
  4: "sequences-basics",
  5: "dictionaries",
  6: "functions-scope-return",
  7: "oop-classes-inheritance",
  8: "errors-debugger",
  9: "file-handling-libraries",
};

function openCurrentProblemTutorial() {
  if (!state.currentProblem) return;
  const part = Number(state.currentProblem.part || 1);
  if (part === 10) {
    state._skipPsStageReset = true;
    navigate("pseudocode");
    selectPseudoLanguage(state.solveLang === "java" ? "java" : "python");
    return;
  }
  const tutId = TOPIC_TO_TUTORIAL_ID[part] || "python-intro";
  openTutorialChapter(tutId);
}

function resetStarter() {
  const ed = el("code-editor");
  if (!state.currentProblem || !ed) return;
  if (typeof _pushEdHist === "function") _pushEdHist(ed.value);
  const lang = state.solveLang || "python";
  const cfg = (typeof IDE_LANGS === "object" && IDE_LANGS[lang]) ? IDE_LANGS[lang] : { starter: "" };
  const isDsa = typeof _isDsaPid === "function" && _isDsaPid(String(state.currentProblem.id));
  const isJavaOnly = String(state.currentProblem.id).startsWith("JAVA-") || String(state.currentProblem.id).startsWith("JD-");
  ed.value = isDsa
    ? (lang === "java" ? (state.currentProblem.starter_java || cfg.starter) : (lang === "python" ? (state.currentProblem.starter_python || cfg.starter) : cfg.starter))
    : (isJavaOnly && lang === "java"
        ? (state.currentProblem.starter_code || cfg.starter)
        : (lang === "python" ? (state.currentProblem.starter_code || cfg.starter) : cfg.starter));
  if (state.user) {
    const k = typeof _solveDraftKeyFor === "function" ? _solveDraftKeyFor(lang) : `pypractice_${state.user.roll_no}_${state.currentProblem.id}`;
    if (k) try { localStorage.removeItem(k); } catch (_) {}
  }
  updateGutter();
}

async function askAiHint() {
  if (!state.currentProblem) return;
  const box = el("solve-hint");
  if (!box.classList.contains("hidden")) {
    box.classList.add("hidden");
    return;
  }
  if (typeof _isDsaPid === "function" && _isDsaPid(String(state.currentProblem.id))) {
    const pHint = state.currentProblem.hint || (state.currentProblem.pattern ? `Approach using ${state.currentProblem.pattern}. Trace a small sample input first, then handle edge cases (empty/single element, duplicates, negatives).` : "Break the problem down into a small example and trace time/space complexity.");
    box.textContent = pHint;
    box.classList.remove("hidden");
    return;
  }
  box.textContent = "Checking hint";
  box.classList.remove("hidden");
  try {
    const data = await api(`/api/problem/${encodeURIComponent(state.currentProblem.id)}/ai-hint`, {
      method: "POST",
      body: JSON.stringify({ code: el("code-editor").value }),
    });
    box.textContent = data.hint;
  } catch (err) {
    box.textContent = err.message || "Could not load hint.";
  }
}

function updateSolveHeaderAndSolutionLock() {
  const prob = state.currentProblem;
  if (!prob) return;
  const req = prob.attempts_required || 2;
  const tries = prob.failed_attempts || 0;

  let badgeHtml = "";
  if (prob.solved) {
    badgeHtml = `<span class="tag tag-solved">Solved</span>`;
  } else if (prob.saw_solution) {
    badgeHtml = `<span class="tag tag-saw">Saw Solution · 0 pts</span>`;
  }

  el("solve-meta").innerHTML = `
    <span class="tag">Topic ${prob.part || prob.module_num || 1}: ${esc(prob.part_title || prob.pattern || "DSA")}</span>
    <span class="tag">${prob.difficulty} (${prob.saw_solution ? "0 pts" : "+" + prob.points + " pts"})</span>
    ${badgeHtml}
  `;

  const btn = el("btn-reveal-solution");
  if (!btn) return;
  if (prob.solved) {
    btn.className = "btn btn-secondary btn-sm-top";
    btn.textContent = "Solution";
  } else if (prob.saw_solution) {
    btn.className = "btn btn-secondary btn-sm-top";
    btn.textContent = "View Solution (0 pts)";
  } else if (tries < req) {
    btn.className = "btn btn-locked btn-sm-top";
    btn.textContent = `Solution Locked (${tries}/${req} tries)`;
  } else {
    btn.className = "btn btn-secondary btn-sm-top";
    btn.textContent = "Unlock Solution (0 pts)";
  }
}

async function revealSolution() {
  const prob = state.currentProblem;
  if (!prob) return;
  const box = el("solve-solution");
  const confirmBox = el("solve-solution-confirm");
  const hintBox = el("solve-hint");

  if (!box.classList.contains("hidden")) {
    box.classList.add("hidden");
    return;
  }

  const req = prob.attempts_required || 2;
  const tries = prob.failed_attempts || 0;

  if (!prob.solved && !prob.saw_solution && tries < req) {
    confirmBox.classList.add("hidden");
    hintBox.textContent = `Solution is locked so you try first! Write your own Python attempt and Run/Submit ${req - tries} more failed try(ies) to unlock.`;
    hintBox.classList.remove("hidden");
    return;
  }

  if (!prob.solved && !prob.saw_solution) {
    confirmBox.innerHTML = `
      <div><strong>Unlock Solution?</strong> Viewing the solution marks this question as <strong>Saw Solution</strong>, does not count it as solved, and awards <strong>0 points</strong>.</div>
      <div class="sol-confirm-btns">
        <button type="button" class="btn btn-primary btn-sm-top" onclick="confirmRevealSolution()">View Solution (0 pts)</button>
        <button type="button" class="btn btn-secondary btn-sm-top" onclick="cancelRevealSolution()">Keep Trying</button>
      </div>
    `;
    confirmBox.classList.remove("hidden");
    return;
  }

  await confirmRevealSolution();
}

function cancelRevealSolution() {
  el("solve-solution-confirm").classList.add("hidden");
}

async function confirmRevealSolution() {
  const prob = state.currentProblem;
  if (!prob) return;
  const box = el("solve-solution");
  const confirmBox = el("solve-solution-confirm");
  confirmBox.classList.add("hidden");
  try {
    const data = await api(`/api/problem/${encodeURIComponent(prob.id)}/reveal-solution`, { method: "POST", body: "{}" });
    if (data.saw_solution && !prob.solved) {
      prob.saw_solution = true;
      prob.solved = false;
      const pObj = state.problems.find((p) => p.id === prob.id);
      if (pObj) {
        pObj.saw_solution = true;
        pObj.solved = false;
      }
      updateSolveHeaderAndSolutionLock();
      syncBackgroundCaches();
    }
    box.textContent = data.solution_code;
    box.classList.remove("hidden");
  } catch (err) {
    const hintBox = el("solve-hint");
    hintBox.textContent = err.message;
    hintBox.classList.remove("hidden");
  }
}

function toggleCustomInput() {
  el("custom-input-box").classList.toggle("hidden", !el("use-custom-input").checked);
}


/* ==================== PYTHON SYNTAX HIGHLIGHTER & SMART EDITOR ==================== */
const _VS_CTRL_KW = new Set(["if","elif","else","for","while","return","break","continue","try","except","finally","raise","with","as","import","from","pass","yield","assert","del","match","case"]);
const _VS_DEF_KW = new Set(["def","class","lambda","and","or","not","in","is","global","nonlocal","async","await","True","False","None"]);
const _VS_BUILTINS_FN = new Set(["print","input","len","range","sum","min","max","abs","round","sorted","reversed","enumerate","zip","map","filter","any","all","open","chr","ord","hex","bin","oct","pow","divmod","repr","format","id","hash","dir","help","next","iter","eval","exec","getattr","setattr","hasattr","callable","isinstance","issubclass","super","vars","globals","locals"]);
const _VS_BUILTINS_TYPE = new Set(["int","float","str","bool","list","dict","set","tuple","frozenset","bytes","bytearray","complex","type","object","slice","memoryview","Exception","BaseException","ValueError","TypeError","KeyError","IndexError","ZeroDivisionError","RuntimeError","StopIteration","AttributeError","NameError","FileNotFoundError","OSError","IOError","AssertionError","ImportError","ModuleNotFoundError"]);
const _VS_STDLIB_MODS = new Set(["math","sys","os","re","json","collections","itertools","functools","heapq","bisect","random","datetime","time","string","typing","copy","decimal","fractions","statistics","operator","array","queue","threading","asyncio","pathlib","csv","io","hashlib","hmac","base64","urllib","http","numpy","np","pandas","pd","matplotlib","plt","scipy","sklearn","torch","cv2"]);
const _VS_PAIRS = { "(": ")", "[": "]", "{": "}", '"': '"', "'": "'" };
const _VS_BRACKET_PAIRS = { "(": ")", "[": "]", "{": "}" };
const _VS_CLOSER_TO_OPENER = { ")": "(", "]": "[", "}": "{" };
const _VS_CLOSERS = new Set([")", "]", "}", '"', "'", ";"]);
const _ED_DEDENT_COLON_RE = /^(\s+)(else|elif\b.*|except\b.*|finally)\s*$/;
const _ED_BLOCK_END_RE = /^(return\b|break\b|continue\b|pass\b|raise\b)/;

function _findMatchingBrackets(code, caretPos) {
  if (!code || caretPos < 0 || caretPos > code.length) return { a: -1, b: -1, err: -1 };
  const tokenRe = /(#[^\n]*)|([fFrRbBuU]{0,2}(?:\x22\x22\x22[\s\S]*?(?:\x22\x22\x22|$)|\x27\x27\x27[\s\S]*?(?:\x27\x27\x27|$)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'))|([()\[\]{}])/g;
  const brackets = [];
  let m;
  while ((m = tokenRe.exec(code)) !== null) {
    if (m[3]) brackets.push({ idx: m.index, ch: m[3] });
  }
  if (!brackets.length) return { a: -1, b: -1, err: -1 };
  const stack = [];
  const pairOf = new Map();
  for (const item of brackets) {
    if (_VS_BRACKET_PAIRS[item.ch]) {
      stack.push(item);
    } else if (_VS_CLOSER_TO_OPENER[item.ch]) {
      const want = _VS_CLOSER_TO_OPENER[item.ch];
      let matchedIdx = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].ch === want) { matchedIdx = i; break; }
      }
      if (matchedIdx !== -1) {
        const opener = stack.splice(matchedIdx, 1)[0];
        pairOf.set(opener.idx, item.idx);
        pairOf.set(item.idx, opener.idx);
      } else {
        pairOf.set(item.idx, -1);
      }
    }
  }
  for (const leftover of stack) pairOf.set(leftover.idx, -1);
  let target = -1;
  if (caretPos < code.length && pairOf.has(caretPos)) target = caretPos;
  else if (caretPos > 0 && pairOf.has(caretPos - 1)) target = caretPos - 1;
  if (target === -1) return { a: -1, b: -1, err: -1 };
  const partner = pairOf.get(target);
  if (partner === -1 || partner === undefined) return { a: -1, b: -1, err: target };
  return { a: target, b: partner, err: -1 };
}

function _escCodeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function _highlightStrEscapes(strTok) {
  return _escCodeHtml(strTok).replace(/(\\[ntrbfv\\'"0]|\\x[0-9a-fA-F]{2}|\\u[0-9a-fA-F]{4})/g, '<span class="vs-esc">$1</span>');
}

function highlightPythonCode(code, caretPos = -1) {
  if (!code) return "";
  // Collect imported module names dynamically for accurate module coloring
  const importedMods = new Set(_VS_STDLIB_MODS);
  const impRe = /\b(?:import|from)\s+([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)(?:\s+as\s+([A-Za-z_]\w*))?/g;
  let im;
  while ((im = impRe.exec(code)) !== null) {
    im[1].split(",").forEach((p) => { const t = p.trim(); if (t) importedMods.add(t); });
    if (im[2]) importedMods.add(im[2].trim());
  }

  const tokenRe = /(#[^\n]*)|([fFrRbBuU]{0,2}(?:\x22\x22\x22[\s\S]*?(?:\x22\x22\x22|$)|\x27\x27\x27[\s\S]*?(?:\x27\x27\x27|$)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'))|(@[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)|(\b0[xXbBoO][0-9a-fA-F_]+\b|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[jJ]?\b)|(\b[A-Za-z_]\w*\b)|([()\[\]{}])|(==|!=|<=|>=|\*\*|\/\/|->|:=|[+\-*/%=&|^~<>!:,.;])/g;
  let out = "";
  let last = 0;
  let m;
  let prevKw = "";
  let brkDepth = 0;
  while ((m = tokenRe.exec(code)) !== null) {
    if (m.index > last) out += _escCodeHtml(code.slice(last, m.index));
    const [full, com, str, dec, num, ident, brk, op] = m;
    if (com) {
      out += `<span class="vs-com">${_escCodeHtml(com)}</span>`;
      prevKw = "";
    } else if (str) {
      out += `<span class="vs-str">${_highlightStrEscapes(str)}</span>`;
      prevKw = "";
    } else if (dec) {
      out += `<span class="vs-dec">${_escCodeHtml(dec)}</span>`;
      prevKw = "";
    } else if (num) {
      out += `<span class="vs-num">${_escCodeHtml(num)}</span>`;
      prevKw = "";
    } else if (ident) {
      const nextCh = code[tokenRe.lastIndex] || "";
      if (prevKw === "def") {
        out += `<span class="vs-fn">${_escCodeHtml(ident)}</span>`;
      } else if (prevKw === "class") {
        out += `<span class="vs-bi">${_escCodeHtml(ident)}</span>`;
      } else if (prevKw === "import" || prevKw === "from") {
        out += `<span class="vs-mod">${_escCodeHtml(ident)}</span>`;
      } else if (_VS_CTRL_KW.has(ident)) {
        out += `<span class="vs-ctrl">${ident}</span>`;
      } else if (_VS_DEF_KW.has(ident)) {
        out += `<span class="vs-kw">${ident}</span>`;
      } else if (ident === "self" || ident === "cls") {
        out += `<span class="vs-self">${ident}</span>`;
      } else if (_VS_BUILTINS_TYPE.has(ident)) {
        out += `<span class="vs-bi">${ident}</span>`;
      } else if (importedMods.has(ident)) {
        out += `<span class="vs-mod">${_escCodeHtml(ident)}</span>`;
      } else if (_VS_BUILTINS_FN.has(ident) || nextCh === "(") {
        out += `<span class="vs-fn">${_escCodeHtml(ident)}</span>`;
      } else if (/^[A-Z][A-Z0-9_]{1,}$/.test(ident)) {
        out += `<span class="vs-const">${_escCodeHtml(ident)}</span>`;
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(ident)) {
        out += `<span class="vs-bi">${_escCodeHtml(ident)}</span>`;
      } else {
        out += `<span class="vs-var">${_escCodeHtml(ident)}</span>`;
      }
      prevKw = (ident === "def" || ident === "class" || ident === "import" || ident === "from") ? ident : "";
    } else if (brk) {
      let depthCls = "ed-brk-d0";
      if (_VS_BRACKET_PAIRS[brk]) {
        depthCls = `ed-brk-d${brkDepth % 3}`;
        brkDepth++;
      } else {
        brkDepth = Math.max(0, brkDepth - 1);
        depthCls = `ed-brk-d${brkDepth % 3}`;
      }
      out += `<span class="vs-brk ${depthCls}">${brk}</span>`;
      prevKw = "";
    } else if (op) {
      const punctCls = (op === ":" || op === ";") ? " ed-punct" : "";
      out += `<span class="vs-op${punctCls}">${_escCodeHtml(op)}</span>`;
      if (op !== "," && op !== ".") prevKw = "";
    }
    last = tokenRe.lastIndex;
  }
  if (last < code.length) out += _escCodeHtml(code.slice(last));
  if (code.endsWith("\n")) out += " ";
  return out;
}

function syncCodeHighlight(ed, hlId) {
  const pre = el(hlId);
  if (!ed || !pre) return;
  const codeEl = pre.firstElementChild || pre;
  const isFocused = document.activeElement === ed;
  const caretPos = isFocused && ed.selectionStart === ed.selectionEnd ? (ed.selectionStart ?? -1) : -1;
  codeEl.innerHTML = highlightPythonCode(ed.value, caretPos);
  pre.scrollTop = ed.scrollTop;
  pre.scrollLeft = ed.scrollLeft;
}

function _replaceEditorRange(ed, start, end, text, selStart, selEnd) {
  if (typeof ed.setRangeText === "function") {
    ed.setRangeText(text, start, end, "end");
  } else {
    const val = ed.value;
    ed.value = val.slice(0, start) + text + val.slice(end);
  }
  const st = selStart !== undefined ? selStart : start + text.length;
  const en = selEnd !== undefined ? selEnd : st;
  try { ed.setSelectionRange(st, en); } catch (_) { ed.selectionStart = st; ed.selectionEnd = en; }
  _ensureEditorCaretVisible(ed);
}

function _ensureEditorCaretVisible(ed) {
  if (!ed) return;
  try {
    const pos = ed.selectionEnd || 0;
    const lineIdx = ed.value.slice(0, pos).split("\n").length - 1;
    const cs = getComputedStyle(ed);
    const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) * 1.55) || 21;
    const padTop = parseFloat(cs.paddingTop) || 12;
    const caretTop = padTop + lineIdx * lh;
    const caretBottom = caretTop + lh + 6;
    if (caretBottom > ed.scrollTop + ed.clientHeight) {
      ed.scrollTop = caretBottom - ed.clientHeight;
    } else if (caretTop < ed.scrollTop) {
      ed.scrollTop = Math.max(0, caretTop - padTop);
    }
  } catch (_) {}
}

function _handleEditorAutoPairs(e, ed, onChange) {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  const s = ed.selectionStart;
  const end = ed.selectionEnd;
  const val = ed.value;

  if (e.key === "Backspace" && s === end && s > 0) {
    const prev = val[s - 1];
    const next = val[s];
    if (_VS_PAIRS[prev] && _VS_PAIRS[prev] === next) {
      e.preventDefault();
      _replaceEditorRange(ed, s - 1, s + 1, "", s - 1, s - 1);
      onChange();
      return true;
    }
    const ls = val.lastIndexOf("\n", s - 1) + 1;
    const beforeOnLine = val.slice(ls, s);
    if (beforeOnLine.length >= 4 && /^ +$/.test(beforeOnLine)) {
      const drop = beforeOnLine.length % 4 === 0 ? 4 : beforeOnLine.length % 4;
      e.preventDefault();
      _replaceEditorRange(ed, s - drop, s, "", s - drop, s - drop);
      onChange();
      return true;
    }
    return false;
  }

  // Smart colon dedent for else:, elif ...:, except ...:, finally:
  if (e.key === ":" && s === end) {
    const ls = val.lastIndexOf("\n", s - 1) + 1;
    const lineBefore = val.slice(ls, s);
    const mDed = lineBefore.match(_ED_DEDENT_COLON_RE);
    if (mDed && mDed[1].length >= 4) {
      const prevLines = val.slice(0, Math.max(0, ls - 1)).split("\n");
      let prevIndent = -1;
      for (let i = prevLines.length - 1; i >= 0; i--) {
        if (prevLines[i].trim()) {
          prevIndent = (prevLines[i].match(/^(\s*)/) || ["", ""])[1].length;
          break;
        }
      }
      if (prevIndent >= mDed[1].length) {
        const dedented = lineBefore.slice(4) + ":";
        e.preventDefault();
        _replaceEditorRange(ed, ls, s, dedented, ls + dedented.length, ls + dedented.length);
        onChange();
        return true;
      }
    }
    return false;
  }

  // Overtype existing closing bracket, quote, or semicolon directly under the cursor
  if (s === end && _VS_CLOSERS.has(e.key) && val[s] === e.key) {
    const isQuote = (e.key === "'" || e.key === '"');
    if (isQuote && s >= 2 && val[s - 1] === e.key && val[s - 2] === e.key && val.slice(s, s + 3) !== e.key.repeat(3)) {
      e.preventDefault();
      _replaceEditorRange(ed, s, s, e.key.repeat(4), s + 1, s + 1);
      onChange();
      return true;
    }
    e.preventDefault();
    ed.setSelectionRange(s + 1, s + 1);
    _ensureEditorCaretVisible(ed);
    onChange();
    return true;
  }

  const closeCh = _VS_PAIRS[e.key];
  if (closeCh) {
    if (s !== end) {
      e.preventDefault();
      const sel = val.slice(s, end);
      _replaceEditorRange(ed, s, end, e.key + sel + closeCh, s + 1, end + 1);
      onChange();
      return true;
    }

    const prevCh = s > 0 ? val[s - 1] : "";
    const nextCh = s < val.length ? val[s] : "";
    const isQuote = (e.key === "'" || e.key === '"');
    const isWordChar = (ch) => /[A-Za-z0-9_]/.test(ch);

    if (isQuote) {
      if (s >= 2 && val[s - 1] === e.key && val[s - 2] === e.key) {
        e.preventDefault();
        _replaceEditorRange(ed, s, end, e.key.repeat(4), s + 1, s + 1);
        onChange();
        return true;
      }
      const lineBefore = val.slice(val.lastIndexOf("\n", s - 1) + 1, s);
      const isPyPrefix = /(?:^|[^A-Za-z0-9_])[fFrRbBuU]{1,2}$/.test(lineBefore);
      if ((isWordChar(prevCh) && !isPyPrefix) || isWordChar(nextCh)) {
        return false;
      }
    } else if (isWordChar(nextCh)) {
      // Brackets (, [, { always auto-close after identifiers like print(, arr[, d{
      return false;
    }

    e.preventDefault();
    _replaceEditorRange(ed, s, end, e.key + closeCh, s + 1, s + 1);
    onChange();
    return true;
  }
  return false;
}

function updateGutter() {
  const ed = el("code-editor");
  const gut = el("editor-gutter");
  if (!ed || !gut) return;
  const lines = ed.value.split("\n").length;
  let nums = "";
  for (let i = 1; i <= lines; i++) nums += i + "\n";
  gut.textContent = nums;
  gut.scrollTop = ed.scrollTop;
  syncCodeHighlight(ed, "code-hl");
}

function _handleEditorEnter(e, ed, onChange) {
  const s = ed.selectionStart;
  const end = ed.selectionEnd;
  const val = ed.value;
  const ls = val.lastIndexOf("\n", s - 1) + 1;
  const line = val.substring(ls, s);
  const indent = (line.match(/^(\s*)/) || ["", ""])[1];
  const prevCh = s > 0 ? val[s - 1] : "";
  const nextCh = end < val.length ? val[end] : "";

  // Expand between matching brackets: (|), [|], {|} -> clean indented block
  if (s === end && _VS_BRACKET_PAIRS[prevCh] && _VS_BRACKET_PAIRS[prevCh] === nextCh) {
    const inner = indent + "    ";
    const insert = "\n" + inner + "\n" + indent;
    e.preventDefault();
    _replaceEditorRange(ed, s, end, insert, s + 1 + inner.length, s + 1 + inner.length);
    onChange();
    return true;
  }

  const codeOnly = line.replace(/#.*$/, "").trimEnd();
  let nextIndent = indent;
  if (codeOnly.endsWith(":") || codeOnly.endsWith("(") || codeOnly.endsWith("[") || codeOnly.endsWith("{")) {
    nextIndent = indent + "    ";
  } else if (_ED_BLOCK_END_RE.test(codeOnly.trim()) && indent.length >= 4) {
    nextIndent = indent.slice(4);
  }

  if (nextIndent.length > 0 || nextIndent !== indent) {
    e.preventDefault();
    _replaceEditorRange(ed, s, end, "\n" + nextIndent, s + 1 + nextIndent.length, s + 1 + nextIndent.length);
    onChange();
    return true;
  }
  requestAnimationFrame(() => _ensureEditorCaretVisible(ed));
  return false;
}

function _handleEditorTab(e, ed, onChange) {
  e.preventDefault();
  const s = ed.selectionStart;
  const end = ed.selectionEnd;
  if (e.shiftKey) {
    const val = ed.value;
    const ls = val.lastIndexOf("\n", s - 1) + 1;
    const linePrefix = val.slice(ls, s);
    const remove = linePrefix.startsWith("    ") ? 4 : (linePrefix.match(/^ {1,3}/)?.[0].length || 0);
    if (remove > 0) {
      _replaceEditorRange(ed, ls, ls + remove, "", Math.max(ls, s - remove), Math.max(ls, end - remove));
      onChange();
    }
    return;
  }
  _replaceEditorRange(ed, s, end, "    ", s + 4, s + 4);
  onChange();
}

(function wireEditor() {
  const ed = el("code-editor");
  if (!ed) return;
  let _skipBeforeInput = false;
  let _draftTimer = null;
  const _saveDraft = () => {
    if (!state.currentProblem || !state.user) return;
    if (_draftTimer) clearTimeout(_draftTimer);
    const key = `pypractice_${state.user.roll_no}_${state.currentProblem.id}`;
    const val = ed.value;
    const probRef = state.currentProblem;
    _draftTimer = setTimeout(() => {
      try { localStorage.setItem(key, val); } catch (_) {}
      _saveResumePointer(probRef, val);
    }, 350);
  };
  const _syncScroll = () => {
    const gut = el("editor-gutter");
    if (gut) gut.scrollTop = ed.scrollTop;
    const pre = el("code-hl");
    if (pre) { pre.scrollTop = ed.scrollTop; pre.scrollLeft = ed.scrollLeft; }
  };
  ed.addEventListener("input", () => {
    updateGutter();
    _saveDraft();
  });
  let _hlRaf = 0;
  const _refreshBracketHl = () => {
    if (_hlRaf) return;
    _hlRaf = requestAnimationFrame(() => {
      _hlRaf = 0;
      syncCodeHighlight(ed, "code-hl");
      _syncScroll();
    });
  };
  ed.addEventListener("scroll", _syncScroll, { passive: true });
  ed.addEventListener("click", _refreshBracketHl);
  ed.addEventListener("keyup", _refreshBracketHl);
  ed.addEventListener("select", _refreshBracketHl);
  ed.addEventListener("focus", _refreshBracketHl);
  ed.addEventListener("blur", _refreshBracketHl);
  ed.addEventListener("beforeinput", (e) => {
    if (_skipBeforeInput) { _skipBeforeInput = false; return; }
    if (e.inputType === "insertText" && e.data && e.data.length === 1 && (_VS_PAIRS[e.data] || _VS_CLOSERS.has(e.data) || e.data === ":")) {
      _handleEditorAutoPairs({ key: e.data, ctrlKey: false, metaKey: false, altKey: false, preventDefault: () => e.preventDefault() }, ed, () => { updateGutter(); _saveDraft(); });
    }
  });
  ed.addEventListener("keydown", (e) => {
    _skipBeforeInput = false;
    if (_handleEditorAutoPairs(e, ed, () => { updateGutter(); _saveDraft(); })) {
      _skipBeforeInput = true;
      return;
    }
    if (e.key === "Tab") {
      _handleEditorTab(e, ed, () => { updateGutter(); _saveDraft(); });
    } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) submitCode();
      else runCode();
    } else if (e.key === "Enter") {
      _handleEditorEnter(e, ed, () => { updateGutter(); _saveDraft(); });
    }
  });
})();

const _RUN_ICO_SVG = '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><path d="M6.5 4.8a1 1 0 0 1 1.52-.85l11.2 6.7a1 1 0 0 1 0 1.72l-11.2 6.7a1 1 0 0 1-1.52-.86V4.8Z"/></svg>';
const _SUB_ICO_SVG = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
const _SPIN_ICO_SVG = '<svg class="pr-spin-ico" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';

function _setJudgeBusy(busy, labelMode = "") {
  state.judgeBusy = busy;
  const runBtn = el("btn-run-code");
  const subBtn = el("btn-submit-code");
  if (runBtn) {
    runBtn.disabled = busy;
    runBtn.innerHTML = busy && labelMode === "run" ? _SPIN_ICO_SVG : _RUN_ICO_SVG;
  }
  if (subBtn) {
    subBtn.disabled = busy;
    subBtn.innerHTML = busy && labelMode === "submit" ? _SPIN_ICO_SVG : _SUB_ICO_SVG;
  }
}

function toggleMobileSplitPrompt() {
  const vs = el("view-solve");
  if (!vs) return;
  const collapsed = vs.classList.toggle("split-prompt-collapsed");
  const btn = el("btn-toggle-split-prompt");
  if (btn) btn.style.transform = collapsed ? "rotate(180deg)" : "";
}
window.toggleMobileSplitPrompt = toggleMobileSplitPrompt;


// ==================== PYODIDE WEBASSEMBLY EXECUTION LANE ====================
let _pyWorker = null;
let _pyJobId = 0;
const _pyPending = new Map();

function _getPyWorker() {
  if (!_pyWorker) {
    _pyWorker = new Worker("/pyodide-worker.js?v=20261227ws9");
    _pyWorker.onmessage = (e) => {
      const { id, ...res } = e.data;
      const p = _pyPending.get(id);
      if (p) {
        clearTimeout(p.timer);
        _pyPending.delete(id);
        p.resolve(res);
      }
    };
    _pyWorker.onerror = (err) => {
      for (const [id, p] of _pyPending.entries()) {
        clearTimeout(p.timer);
        _pyPending.delete(id);
        p.reject(new Error(err.message || "Pyodide worker error"));
      }
      if (_pyWorker) { _pyWorker.terminate(); _pyWorker = null; }
    };
  }
  return _pyWorker;
}

function runPyodideLocal(code, stdin = "", timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    if (typeof Worker === "undefined") return reject(new Error("Web Workers unavailable"));
    const id = ++_pyJobId;
    const worker = _getPyWorker();
    const timer = setTimeout(() => {
      _pyPending.delete(id);
      if (_pyWorker) { _pyWorker.terminate(); _pyWorker = null; }
      resolve({ ok: false, stdout: "", stderr: "Time Limit Exceeded (4.5s)", error_type: "TimeoutError", runtime_ms: timeoutMs });
    }, timeoutMs);
    _pyPending.set(id, { resolve, reject, timer });
    worker.postMessage({ id, code, stdin });
  });
}

async function runPyodideSamples(code, samples) {
  const results = [];
  let passed = 0;
  let total_runtime_ms = 0;
  for (let i = 0; i < samples.length; i++) {
    const tc = samples[i];
    const stdin = tc.stdin ?? tc.input ?? "";
    const expected = (tc.expected ?? tc.output ?? "").trim();
    const r = await runPyodideLocal(code, stdin);
    const actual = (r.stdout || "").trim();
    const ok = r.ok && actual === expected;
    if (ok) passed++;
    total_runtime_ms += r.runtime_ms || 0;
    results.push({ index: i + 1, stdin, expected, actual, stderr: r.stderr || "", passed: ok, runtime_ms: r.runtime_ms || 0 });
  }
  return { mode: "sample", accepted: passed === samples.length, passed, total: samples.length, total_runtime_ms, results };
}
async function runCode() {
  if (typeof toggleSolveTerminal === "function") toggleSolveTerminal(true);
  if (!state.currentProblem || state.judgeBusy) return;
  const code = el("code-editor").value;
  const isCustom = el("use-custom-input").checked;
  const customStdin = el("custom-stdin").value;
  const curLang = state.solveLang || "python";
  const drawer = el("judge-output");
  if (curLang !== "python") {
    await runMultiLanguageSolve(curLang, code, isCustom, customStdin);
    return;
  }
  drawer.innerHTML = `<div class="judge-empty">Running Python 3...</div>`;
  _setJudgeBusy(true, "run");
  try {
    // Fast client-side Pyodide WebAssembly lane for instant custom & sample test runs
    if (typeof Worker !== "undefined") {
      try {
        if (isCustom) {
          const cr = await runPyodideLocal(code, customStdin, 4000);
          drawer.innerHTML = `
            <div class="judge-banner ${cr.ok ? "jb-pass" : "jb-fail"}">
              <span>${cr.ok ? "Execution Finished" : cr.error_type || "Error"}</span>
              <span>${cr.runtime_ms} ms</span>
            </div>
            <div class="tc-detail" style="grid-template-columns:1fr 1fr;">
              <div class="tc-box"><small>Input</small><pre>${esc(customStdin || "(none)")}</pre></div>
              <div class="tc-box"><small>Output</small><pre>${esc(cr.stdout || "(empty)")}</pre></div>
            </div>
            ${cr.stderr ? `<pre class="err-pre">${esc(cr.stderr)}</pre>` : ""}
          `;
          return;
        }
        const samples = state.currentProblem.sample_tests || state.currentProblem.samples || [];
        if (Array.isArray(samples) && samples.length > 0) {
          const localRes = await runPyodideSamples(code, samples);
          renderJudgeReport(localRes, false);
          return;
        }
      } catch (_) {
        // Fall through to server /api/run if Pyodide worker is unavailable
      }
    }

    const res = await apiWithRetry("/api/run", {
      method: "POST",
      body: JSON.stringify({
        problem_id: state.currentProblem.id,
        code,
        mode: isCustom ? "custom" : "sample",
        custom_stdin: customStdin,
      }),
    });
    if (res.mode === "custom") {
      const cr = res.custom_result;
      drawer.innerHTML = `
        <div class="judge-banner ${cr.ok ? "jb-pass" : "jb-fail"}">
          <span>${cr.ok ? "Execution Finished" : cr.error_type || "Error"}</span>
          <span>${cr.runtime_ms} ms</span>
        </div>
        <div class="tc-detail" style="grid-template-columns:1fr 1fr;">
          <div class="tc-box"><small>Input</small><pre>${esc(customStdin || "(none)")}</pre></div>
          <div class="tc-box"><small>Output</small><pre>${esc(cr.stdout || "(empty)")}</pre></div>
        </div>
        ${cr.stderr ? `<pre class="err-pre">${esc(cr.stderr)}</pre>` : ""}
      `;
      return;
    }
    if (typeof res.failed_attempts === "number" && state.currentProblem) {
      state.currentProblem.failed_attempts = res.failed_attempts;
      if (res.solved) { _clearResumePointer(state.currentProblem.id); } else { _saveResumePointer(state.currentProblem, el("code-editor")?.value); }
      renderResumeProblemBanner();
      updateSolveHeaderAndSolutionLock();
    }
    renderJudgeReport(res, false);
  } catch (err) {
    drawer.innerHTML = `<pre class="err-pre">${esc(err.message)}</pre>`;
  } finally {
    setTimeout(() => _setJudgeBusy(false), 150);
  }
}

async function submitCode() {
  if (typeof toggleSolveTerminal === "function") toggleSolveTerminal(true);
  if (!state.currentProblem || state.judgeBusy) return;
  const wasAlreadySolved = Boolean(state.currentProblem.solved);
  if (state.isGuest && !wasAlreadySolved && state.guestSolvedIds && state.guestSolvedIds.size >= 15) {
    el("guest-badge-modal")?.classList.remove("hidden");
    return;
  }
  const activeLang = state.solveLang || "python";
  const langLabel = (typeof IDE_LANGS !== "undefined" && IDE_LANGS[activeLang]) ? IDE_LANGS[activeLang].label : "Python 3";
  const drawer = el("judge-output");
  drawer.innerHTML = `<div class="judge-empty">Grading all test cases (${esc(langLabel)})...</div>`;
  _setJudgeBusy(true, "submit");
  try {
    if (_isDsaPid(String(state.currentProblem.id))) {
      const codeTxt = el("code-editor").value;
      const _lnMap = { python: "Python", java: "Java", c: "C", cpp: "C++", js: "JavaScript" };
      const _ln = _lnMap[activeLang] || langLabel || "Code";
      if (state.user && !state.isGuest) {
        const srv = await apiWithRetry("/api/dsa/submit", {
          method: "POST",
          body: JSON.stringify({ problem_id: state.currentProblem.id, language: activeLang, code: codeTxt }),
        });
        if (srv && srv.accepted) _markDsaSolved(state.currentProblem.id, activeLang);
        if (srv && typeof srv.total_points === "number") {
          state.user.total_points = srv.total_points;
          if (el("nav-points")) el("nav-points").textContent = `${srv.total_points} pts`;
        }
        state.currentProblem.solved = Boolean(srv && srv.accepted) || _getDsaSolvedSet(activeLang).has(state.currentProblem.id);
        renderJudgeReport(srv, true);
        if (srv && srv.accepted && typeof showSurpassedToast === "function") {
          const _pe = Number(srv.points_value) || 0;
          showSurpassedToast([], null, _pe, `${state.currentProblem.title} Accepted`, `${_pe > 0 ? `+${_pe} pts · ` : ""}Solved in ${_ln} · DSA`);
        }
        return;
      }
      const tcs = Array.isArray(state.currentProblem.test_cases) && state.currentProblem.test_cases.length
        ? state.currentProblem.test_cases
        : (state.currentProblem.samples || []);
      const runOne = async (tc) => {
        if (activeLang === "python") {
          const pr = await runPyodideLocal(codeTxt, tc.stdin || "", 4000);
          return { ok: pr.ok, stdout: pr.stdout || "", stderr: pr.stderr || "", compiler_error: "", elapsed_ms: pr.runtime_ms || 0 };
        }
        return await apiWithRetry("/api/multi/run", {
          method: "POST",
          body: JSON.stringify({ language: activeLang, code: codeTxt, stdin: tc.stdin || "" }),
        });
      };
      let rawRuns = [];
      if (tcs.length) {
        const first = await runOne(tcs[0]);
        if (first.compiler_error) {
          rawRuns = tcs.map((_, i) => i === 0 ? first : { ok: false, stdout: "", compiler_error: first.compiler_error, elapsed_ms: 0 });
        } else if (activeLang === "python") {
          rawRuns = [first];
          for (let i = 1; i < tcs.length; i++) rawRuns.push(await runOne(tcs[i]));
        } else {
          const rest = await Promise.all(tcs.slice(1).map((tc) => runOne(tc)));
          rawRuns = [first, ...rest];
        }
      }
      const results = [];
      let passed = 0, totalMs = 0;
      for (let i = 0; i < tcs.length; i++) {
        const tc = tcs[i], r = rawRuns[i] || {};
        const ms = Number(r.elapsed_ms) || 0;
        totalMs += ms;
        const got = String(r.stdout || "").replace(/\r\n/g, "\n").trim();
        const exp = String(tc.expected || "").replace(/\r\n/g, "\n").trim();
        const ok = Boolean(r.ok) && got === exp;
        if (ok) passed++;
        const isS = tc.is_sample !== false;
        results.push({
          index: i + 1, label: tc.label || `Test ${i + 1}`, is_sample: isS, passed: ok,
          stdin: isS ? (tc.stdin || "") : "(Hidden Test Input)",
          expected: isS ? exp : "(Hidden Expected Output)",
          actual: isS ? got : (ok ? "Matched Expected Output" : "Output mismatch"),
          stderr: r.compiler_error || r.stderr || "", runtime_ms: ms,
        });
      }
      const allOk = tcs.length > 0 && passed === tcs.length;
      const _wasSolvedInLang = _getDsaSolvedSet(activeLang).has(state.currentProblem.id);
      const _ptsEarned = (allOk && !_wasSolvedInLang) ? (Number(state.currentProblem.points) || 10) : 0;
      if (allOk && !_wasSolvedInLang) {
        _markDsaSolved(state.currentProblem.id, activeLang);
        try {
          const prevPts = Number(localStorage.getItem("pirank_dsa_pts_v1") || 0) || 0;
          localStorage.setItem("pirank_dsa_pts_v1", String(prevPts + _ptsEarned));
        } catch (_) {}
      }
      state.currentProblem.solved = allOk || _getDsaSolvedSet(activeLang).has(state.currentProblem.id);
      renderJudgeReport({ accepted: allOk, passed, total: tcs.length, total_runtime_ms: totalMs, points_value: _ptsEarned, already_solved: _wasSolvedInLang, results }, true);
      if (allOk && typeof showSurpassedToast === "function") { const _ln = ({ python: "Python", java: "Java", c: "C", cpp: "C++", js: "JavaScript" })[activeLang] || langLabel || "Code"; showSurpassedToast([], null, _ptsEarned, `${state.currentProblem.title} Accepted`, `${_ptsEarned > 0 ? `+${_ptsEarned} pts · ` : ""}Solved in ${_ln} · DSA`); }
      return;
    }
    if (String(state.currentProblem.id).startsWith("JAVA-") || String(state.currentProblem.id).startsWith("JD-")) {
      const tcs = Array.isArray(state.currentProblem.test_cases) && state.currentProblem.test_cases.length
        ? state.currentProblem.test_cases
        : (state.currentProblem.samples || []);
      const codeTxt = el("code-editor").value;
      const results = [];
      let passed = 0, totalMs = 0, compErr = "";
      for (let i = 0; i < tcs.length; i++) {
        const tc = tcs[i];
        let r;
        if (compErr) {
          r = { ok: false, stdout: "", compiler_error: compErr, elapsed_ms: 0 };
        } else {
          r = await apiWithRetry("/api/multi/run", {
            method: "POST",
            body: JSON.stringify({ language: "java", code: codeTxt, stdin: tc.stdin || "" }),
          });
          if (r.compiler_error) compErr = r.compiler_error;
        }
        const ms = Number(r.elapsed_ms) || 0;
        totalMs += ms;
        const got = String(r.stdout || "").trim();
        const exp = String(tc.expected || "").trim();
        const ok = Boolean(r.ok) && got === exp;
        if (ok) passed++;
        const isS = tc.is_sample !== false;
        results.push({
          index: i + 1, label: tc.label || `Test ${i + 1}`, is_sample: isS, passed: ok,
          stdin: isS ? (tc.stdin || "") : "(Hidden Test Input)",
          expected: isS ? exp : "(Hidden Expected Output)",
          actual: isS ? got : (ok ? "Matched Expected Output" : "Output mismatch"),
          stderr: r.compiler_error || r.stderr || "", runtime_ms: ms,
        });
      }
      const allOk = tcs.length > 0 && passed === tcs.length;
      if (allOk) _markJavaSolved(state.currentProblem.id);
      state.currentProblem.solved = allOk || _getJavaSolvedSet().has(state.currentProblem.id);
      renderJudgeReport({ accepted: allOk, passed, total: tcs.length, total_runtime_ms: totalMs, points_value: 0, already_solved: wasAlreadySolved, results }, true);
      if (allOk && typeof showSurpassedToast === "function") showSurpassedToast([], null, 0, `${state.currentProblem.title} Accepted`, "Solved in Java Problems.");
      return;
    }
    const res = await apiWithRetry("/api/submit", {
      method: "POST",
      body: JSON.stringify({ problem_id: state.currentProblem.id, code: el("code-editor").value, language: activeLang }),
    });
    if (activeLang === "java" && (res.accepted || res.solved)) {
      _markJavaSolved(state.currentProblem.id);
    }
    el("btn-next-question").classList.remove("hidden");
    if (state.currentProblem) {
      if (typeof res.failed_attempts === "number") state.currentProblem.failed_attempts = res.failed_attempts;
      if (typeof res.saw_solution === "boolean") state.currentProblem.saw_solution = res.saw_solution;
      if (typeof res.solved === "boolean") state.currentProblem.solved = res.solved;
      const pObj = state.problems.find((p) => p.id === state.currentProblem.id);
      if (pObj) {
        pObj.solved = Boolean(res.solved);
        pObj.saw_solution = Boolean(res.saw_solution);
        if (typeof res.failed_attempts === "number") pObj.failed_attempts = res.failed_attempts;
      }
      updateSolveHeaderAndSolutionLock();
    }
    if (state.user) {
      if (typeof res.total_points === "number") {
        state.user.total_points = res.total_points;
        _syncFacultyNav(); if (el("sd-faculty-btn")) el("sd-faculty-btn").classList.toggle("hidden", !(state.user && state.user.role === "faculty")); el("nav-points").textContent = `${res.total_points} pts`;
      }
      if (res.streak) {
        const prevB = (state.user.streak && state.user.streak.badges) || {};
        const nextB = res.streak.badges || {};
        state.user.streak = res.streak;
        renderHeaderStreak();
        if (nextB.d100 && !prevB.d100) showSurpassedToast([], null, 0, "100-Day Streak Badge Unlocked", "100 consecutive days of coding.");
        else if (nextB.d50 && !prevB.d50) showSurpassedToast([], null, 0, "50-Day Streak Badge Unlocked", "50 consecutive days of coding.");
        else if (nextB.d10 && !prevB.d10) showSurpassedToast([], null, 0, "10-Day Streak Badge Unlocked", "10 consecutive days of coding.");
      }
      syncBackgroundCaches();
    }
    if (state.isGuest && (res.solved || res.accepted) && state.currentProblem) {
      recordGuestSolve(state.currentProblem.id);
    }
    const isFreshSolve = Boolean(res.solved) && !wasAlreadySolved && !res.already_solved && Number(res.points_value || 0) > 0;
    if (isFreshSolve && state.currentProblem) { trackGA("problem_solved", { problem_id: state.currentProblem.id, points: res.points_value || 0 }); scheduleBadgeUnlockCheck(true); if (window.PiRankNY2027 && typeof window.PiRankNY2027.onProblemSolved === "function") window.PiRankNY2027.onProblemSolved(state.currentProblem.title || ""); }
    if (res.points_value > 0 || (res.surpassed && res.surpassed.length)) {
      showSurpassedToast(res.surpassed || [], res.new_rank, res.points_value || 0);
    }
    renderJudgeReport(res, true);
  } catch (err) {
    drawer.innerHTML = `<pre class="err-pre">${esc(err.message)}</pre>`;
  } finally {
    setTimeout(() => _setJudgeBusy(false), 900);
  }
}

function renderJudgeReport(res, isSubmit) {
  if (window.innerWidth <= 860) {
    setMobileSolvePane("code");
  }
  state.lastJudgeResults = res.results || [];
  state.activeTcIdx = 0;
  const cls = res.accepted ? "jb-pass" : "jb-fail";
  let label;
  if (res.accepted && isSubmit && res.saw_solution) {
    label = `Passed · Saw Solution (${res.passed}/${res.total} passed)`;
  } else if (res.accepted && isSubmit && res.already_solved) {
    label = `Accepted · Already Solved (${res.passed}/${res.total} passed)`;
  } else if (res.accepted) {
    label = `${isSubmit ? "Accepted" : "Sample Passed"} (${res.passed}/${res.total} passed)`;
  } else {
    label = `Failed (${res.passed}/${res.total} passed)`;
  }
  let pts = "";
  if (isSubmit && res.accepted) {
    if (res.saw_solution) pts = " · 0 pts (Saw Solution)";
    else if (res.already_solved || Number(res.points_value || 0) === 0) pts = " · 0 new pts (Already Solved)";
    else pts = ` · +${res.points_value} pts`;
  }

  el("judge-output").innerHTML = `
    <div class="judge-banner ${cls}">
      <span>${esc(label)}${pts} <span class="muted" style="font-weight:400;font-size:12px;">(${res.total_runtime_ms} ms)</span></span>
    </div>
    <div class="tc-tabs" id="tc-tabs"></div>
    <div id="tc-detail-pane"></div>
  `;
  drawTcTabs();
  if (window.innerWidth <= 860) {
    setTimeout(() => el("judge-output")?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 60);
  }
}

function drawTcTabs() {
  const tabs = el("tc-tabs");
  if (!tabs) return;
  tabs.innerHTML = state.lastJudgeResults
    .map((r, i) => `<button class="tc-tab ${r.passed ? "ok" : "bad"} ${i === state.activeTcIdx ? "active" : ""}" onclick="selectTcTab(${i})">${r.passed ? "PASS" : "FAIL"} · ${esc(r.label)}</button>`)
    .join("");
  const r = state.lastJudgeResults[state.activeTcIdx];
  if (!r) return;
  el("tc-detail-pane").innerHTML = `
    <div class="tc-detail">
      <div class="tc-box"><small>Input</small><pre>${esc(r.stdin.trim() || "(none)")}</pre></div>
      <div class="tc-box"><small>Your Output</small><pre>${esc(r.actual || "(empty)")}</pre></div>
      <div class="tc-box"><small>Expected Output</small><pre>${esc(r.expected)}</pre></div>
    </div>
    ${r.stderr ? `<pre class="err-pre">${esc(r.stderr)}</pre>` : ""}
  `;
}

function selectTcTab(i) {
  state.activeTcIdx = i;
  drawTcTabs();
}

// ==================== MCQs (Language Cards -> Topic List -> Quiz) ====================
const _MCQ_PY_FALLBACK_TOPICS = [
  { part: 1, name: "Python Basics", count: 100 },
  { part: 2, name: "Operators, Conditions & Loops", count: 100 },
  { part: 3, name: "Strings", count: 100 },
  { part: 4, name: "Lists, Tuples & Sets", count: 100 },
  { part: 5, name: "Dictionaries", count: 100 },
  { part: 6, name: "Functions", count: 100 },
  { part: 7, name: "Object-Oriented Programming", count: 100 },
  { part: 8, name: "Exception Handling", count: 100 },
  { part: 9, name: "Files, Modules & Regex", count: 100 },
  { part: 10, name: "Pseudocode & Algorithms", count: 108 },
];
const _MCQ_CHEV_SVG = `<svg class="mcq-chev" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 3 11 8 6 13"/></svg>`;
let _javaMcqBankPromise = null;
let _javaMcqBank = null;

function _getJavaMcqBestMap() {
  try {
    const raw = JSON.parse(localStorage.getItem("pirank_java_mcq_best_v1") || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch (_) { return {}; }
}
function _saveJavaMcqBest(modeKey, correct, total) {
  if (!total) return;
  const pct = Math.round((correct / total) * 100);
  const map = _getJavaMcqBestMap();
  const prev = map[modeKey];
  if (!prev || pct > prev.pct || (pct === prev.pct && correct > prev.correct)) {
    map[modeKey] = { correct, total, pct };
    try { localStorage.setItem("pirank_java_mcq_best_v1", JSON.stringify(map)); } catch (_) {}
  }
}

async function _ensureJavaMcqBank() {
  if (_javaMcqBank) return _javaMcqBank;
  if (!_javaMcqBankPromise) {
    _javaMcqBankPromise = fetch("/java-mcqs.json", { credentials: "same-origin" })
      .then((r) => {
        if (!r.ok) throw new Error("Failed to load Java MCQs.");
        return r.json();
      })
      .then((data) => {
        _javaMcqBank = data;
        const cEl = el("mcq-java-count");
        if (cEl && Array.isArray(data.questions)) {
          const tLen = Array.isArray(data.topics) ? data.topics.length : 9;
          cEl.textContent = `${tLen} topics · ${data.questions.length} Qs`;
        }
        return data;
      })
      .catch((err) => {
        _javaMcqBankPromise = null;
        throw err;
      });
  }
  return _javaMcqBankPromise;
}

function _shuffleCopy(arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function buildMcqTopicPills() {
  if (state.mcqLang && el("mcq-topics-stage") && !el("mcq-topics-stage").classList.contains("hidden")) {
    _renderMcqTopicsList(state.mcqLang);
  }
}

function showMcqLangStage() {
  state.mcqLang = null;
  el("mcq-lang-stage")?.classList.remove("hidden");
  el("mcq-topics-stage")?.classList.add("hidden");
  el("mcq-quiz-panel")?.classList.add("hidden");
  el("mcq-results-panel")?.classList.add("hidden");
  _ensureJavaMcqBank().catch(() => {});
}

async function selectMcqLanguage(lang) {
  const norm = lang === "java" ? "java" : "python";
  state.mcqLang = norm;
  el("mcq-lang-stage")?.classList.add("hidden");
  el("mcq-quiz-panel")?.classList.add("hidden");
  el("mcq-results-panel")?.classList.add("hidden");
  el("mcq-topics-stage")?.classList.remove("hidden");

  const titleEl = el("mcq-topics-lang-title");
  if (titleEl) titleEl.textContent = norm === "java" ? "Java" : "Python";

  const listEl = el("mcq-topics-list");
  if (norm === "java") {
    try {
      await _ensureJavaMcqBank();
    } catch (err) {
      if (listEl) listEl.innerHTML = `<div class="mcq-topic-row"><pre class="err-pre" style="margin:0;width:100%;">${esc(err.message || "Could not load Java MCQs.")}</pre></div>`;
      return;
    }
  } else if ((!state.topics || !state.topics.length) && typeof loadPrepareData === "function") {
    try { await loadPrepareData(); } catch (_) {}
  }

  _renderMcqTopicsList(norm);
}

function _renderMcqTopicsList(lang) {
  const listEl = el("mcq-topics-list");
  if (!listEl) return;

  if (lang === "java") {
    const bank = _javaMcqBank;
    const qs = (bank && Array.isArray(bank.questions)) ? bank.questions : [];
    const topics = (bank && Array.isArray(bank.topics)) ? bank.topics : [];
    const best = _getJavaMcqBestMap();
    const counts = {};
    qs.forEach((q) => { counts[q.part] = (counts[q.part] || 0) + 1; });

    listEl.innerHTML = topics.map((t) => {
      const modeKey = `part${t.part}`;
      const c = counts[t.part] || 6;
      const b = best[modeKey];
      return `
        <button type="button" class="mcq-topic-row" onclick="loadMcqQuiz('${modeKey}', ${c}, true, 'java')">
          <span class="mcq-topic-row-left">
            <span class="mcq-topic-idx">${t.part}</span>
            <span class="mcq-topic-name">${esc(t.name)}</span>
          </span>
          <span class="mcq-topic-right">
            ${b ? `<span class="mcq-best-tag">${b.correct}/${b.total}</span>` : ""}
            <span class="mcq-topic-count">${c} Qs</span>
            ${_MCQ_CHEV_SVG}
          </span>
        </button>`;
    }).join("");
    return;
  }

  const fallbackMap = new Map(_MCQ_PY_FALLBACK_TOPICS.map((t) => [t.part, t.count]));
  const srcTopics = (state.topics && state.topics.length) ? state.topics : _MCQ_PY_FALLBACK_TOPICS;

  listEl.innerHTML = srcTopics.map((t) => {
    const total = fallbackMap.get(t.part) || 10;
    const quizCount = Math.min(10, total);
    return `
      <button type="button" class="mcq-topic-row" onclick="loadMcqQuiz('part${t.part}', ${quizCount}, true, 'python')">
        <span class="mcq-topic-row-left">
          <span class="mcq-topic-idx">${t.part}</span>
          <span class="mcq-topic-name">${esc(t.name)}</span>
        </span>
        <span class="mcq-topic-right">
          <span class="mcq-topic-count">${total} Qs</span>
          ${_MCQ_CHEV_SVG}
        </span>
      </button>`;
  }).join("");
}

function openMcqAllTopics() {
  const lang = state.mcqLang || "python";
  loadMcqQuiz("all_topics", 20, true, lang);
}

function backToMcqTopics() {
  const lang = (state.mcqQuiz && state.mcqQuiz.lang) || state.mcqLang || "python";
  selectMcqLanguage(lang);
}

function startQuickMcq345() {
  state._skipMcqStageReset = true;
  state.mcqLang = "python";
  navigate("mcq");
  loadMcqQuiz("all_topics", 20, true, "python");
}

function _getGuestMcqSetsCount() {
  try { return Math.max(0, Number(localStorage.getItem("py_guest_mcq_sets") || 0)); } catch (_) { return 0; }
}
function _incGuestMcqSetsCount() {
  try { localStorage.setItem("py_guest_mcq_sets", String(_getGuestMcqSetsCount() + 1)); } catch (_) {}
}
function _getGuestMockIds() {
  try {
    const raw = JSON.parse(localStorage.getItem("py_guest_mock_ids") || "[]");
    return Array.isArray(raw) ? raw.map(String) : [];
  } catch (_) { return []; }
}
function _recordGuestMockId(mid) {
  const arr = _getGuestMockIds();
  if (!arr.includes(String(mid))) {
    arr.push(String(mid));
    try { localStorage.setItem("py_guest_mock_ids", JSON.stringify(arr)); } catch (_) {}
  }
}

async function loadMcqQuiz(mode, count, fresh = true, lang = null) {
  const activeLang = lang || state.mcqLang || "python";
  state.mcqLang = activeLang;

  if (activeLang === "python" && state.isGuest && _getGuestMcqSetsCount() >= 2) {
    if (typeof showSurpassedToast === "function") showSurpassedToast([], null, 0, "Free Guest MCQ Limit Reached", "Sign up or sign in to unlock unlimited MCQ sets & earn XP!");
    openGuestSignUp();
    return;
  }
  if (state.activeView !== "mcq") {
    state._skipMcqStageReset = true;
    navigate("mcq");
  }

  el("mcq-lang-stage")?.classList.add("hidden");
  el("mcq-topics-stage")?.classList.add("hidden");
  el("mcq-results-panel")?.classList.add("hidden");

  if (activeLang === "java") {
    try {
      const bank = await _ensureJavaMcqBank();
      let pool = Array.isArray(bank.questions) ? bank.questions.slice() : [];
      let modeLabel = "All Topics";
      if (mode && mode.startsWith("part") && /^\d+$/.test(mode.slice(4))) {
        const pno = Number(mode.slice(4));
        pool = pool.filter((q) => Number(q.part) === pno);
        const tObj = (bank.topics || []).find((t) => Number(t.part) === pno);
        modeLabel = tObj ? tObj.name : `Topic ${pno}`;
      }
      const picked = _shuffleCopy(pool).slice(0, Math.min(count || 10, pool.length));
      state.mcqQuiz = { lang: "java", mode, count: picked.length, modeLabel, questions: picked };
      state.mcqAnswers = {};
      el("mcq-quiz-panel")?.classList.remove("hidden");
      el("mcq-mode-title").textContent = modeLabel;
      renderMcqQuestions();
    } catch (err) {
      el("mcq-quiz-panel")?.classList.add("hidden");
      el("mcq-results-panel")?.classList.remove("hidden");
      el("mcq-results-panel").innerHTML = `<pre class="err-pre">${esc(err.message || "Could not load Java MCQs.")}</pre>`;
    }
    return;
  }

  try {
    const data = await api(`/api/mcqs?mode=${encodeURIComponent(mode)}&count=${count}&fresh=${fresh ? 1 : 0}`);
    state.mcqQuiz = { lang: "python", mode, count, modeLabel: data.mode_label, questions: data.questions };
    state.mcqAnswers = {};
    el("mcq-quiz-panel")?.classList.remove("hidden");
    el("mcq-mode-title").textContent = data.mode_label;
    renderMcqQuestions();
  } catch (err) {
    if (state.isGuest) _incGuestMcqSetsCount();
    el("mcq-quiz-panel")?.classList.add("hidden");
    el("mcq-results-panel")?.classList.remove("hidden");
    el("mcq-results-panel").innerHTML = `<pre class="err-pre">${esc(err.message)}</pre>`;
  }
}

function retryCurrentMcqQuiz() {
  if (!state.mcqQuiz) return loadMcqQuiz("all_topics", 20, true, state.mcqLang || "python");
  loadMcqQuiz(state.mcqQuiz.mode, state.mcqQuiz.count, true, state.mcqQuiz.lang || state.mcqLang || "python");
}

function reshuffleCurrentMcq() {
  if (!state.mcqQuiz) return loadMcqQuiz("all_topics", 20, true, state.mcqLang || "python");
  loadMcqQuiz(state.mcqQuiz.mode, state.mcqQuiz.count, true, state.mcqQuiz.lang || state.mcqLang || "python");
}

function renderMcqQuestions() {
  const qs = state.mcqQuiz.questions;
  el("mcq-progress-text").textContent = `${Object.keys(state.mcqAnswers).length} / ${qs.length}`;
  el("mcq-questions-list").innerHTML = qs
    .map((m, idx) => {
      const chosen = state.mcqAnswers[m.id] || "";
      return `
        <div class="mcq-item">
          <div class="mcq-qhead"><span>Q${idx + 1} · ${esc(m.topic)}</span></div>
          <div class="mcq-qtext">${formatQuestionHtml(m.q)}</div>
          <div class="mcq-opts">
            ${["A", "B", "C", "D"].map((k) => `<div class="mcq-opt ${chosen === k ? "selected" : ""}" data-mid="${esc(m.id)}" data-opt="${k}" onclick="pickMcq(this.dataset.mid,this.dataset.opt)"><strong>${k})</strong> <span>${esc(m.options[k])}</span></div>`).join("")}
          </div>
        </div>`;
    })
    .join("");
}

function pickMcq(qid, opt) {
  state.mcqAnswers[qid] = opt;
  renderMcqQuestions();
}

async function submitMcqQuiz() {
  if (!state.mcqQuiz || state.mcqSubmitting) return;

  if (state.mcqQuiz.lang === "java") {
    const qs = state.mcqQuiz.questions;
    let correct = 0;
    const details = qs.map((q) => {
      const chosen = state.mcqAnswers[q.id] || "";
      const isOk = chosen === q.ans;
      if (isOk) correct++;
      return {
        id: q.id,
        topic: q.topic,
        q: q.q,
        options: q.options,
        chosen,
        correct_ans: q.ans,
        is_correct: isOk,
        explanation: q.explanation,
      };
    });
    const total = qs.length;
    const accuracy = total ? Math.round((correct / total) * 100) : 0;
    _saveJavaMcqBest(state.mcqQuiz.mode, correct, total);
    el("mcq-quiz-panel")?.classList.add("hidden");
    const rp = el("mcq-results-panel");
    rp.classList.remove("hidden");
    rp.innerHTML = `<div class="mcq-results-head"><button type="button" class="mcq-text-back" onclick="backToMcqTopics()">&larr; Topics</button></div>` +
      renderMcqResultHtml({ correct, total, accuracy, points_awarded: 0, details, isPractice: true }, "retryCurrentMcqQuiz");
    return;
  }

  state.mcqSubmitting = true;
  const subBtn = el("btn-mcq-submit");
  if (subBtn) { subBtn.disabled = true; subBtn.textContent = "Submitting..."; }
  try {
    const res = await api("/api/mcq/submit", {
      method: "POST",
      body: JSON.stringify({
        question_ids: state.mcqQuiz.questions.map((q) => q.id),
        answers: state.mcqAnswers,
        mode_name: state.mcqQuiz.modeLabel,
        topic_filter: state.mcqQuiz.mode,
      }),
    });
    if (state.user && typeof res.total_points === "number") { state.user.total_points = res.total_points; _syncFacultyNav(); if (el("sd-faculty-btn")) el("sd-faculty-btn").classList.toggle("hidden", !(state.user && state.user.role === "faculty")); el("nav-points").textContent = `${res.total_points} pts`; syncBackgroundCaches(); }
    if (res.points_awarded > 0 || (res.surpassed && res.surpassed.length)) {
      showSurpassedToast(res.surpassed || [], res.new_rank, res.points_awarded || 0);
    }
    el("mcq-quiz-panel").classList.add("hidden");
    const rp = el("mcq-results-panel");
    rp.classList.remove("hidden");
    rp.innerHTML = `<div class="mcq-results-head"><button type="button" class="mcq-text-back" onclick="backToMcqTopics()">&larr; Topics</button></div>` +
      renderMcqResultHtml(res, "retryCurrentMcqQuiz");
  } catch (err) {
    const rp = el("mcq-results-panel");
    if (rp) {
      rp.classList.remove("hidden");
      rp.innerHTML = `<pre class="err-pre">${esc(err.message)}</pre>`;
    }
  } finally {
    state.mcqSubmitting = false;
    if (subBtn) { subBtn.disabled = false; subBtn.textContent = "Submit"; }
  }
}

function renderMcqResultHtml(res, retryAction) {
  const pass = res.accuracy >= 60;
  const safeAct = retryAction === "refreshRandomSet" ? "refreshRandomSet" : "retryCurrentMcqQuiz";
  const scoreTail = res.isPractice ? "" : ` · +${res.points_awarded} pts`;
  const okBadge = res.isPractice ? "Correct" : "Correct (+5 pts)";
  return `
    <div class="judge-banner ${pass ? "jb-pass" : "jb-fail"}" style="margin-bottom:14px;">
      <span>Score: ${res.correct} / ${res.total} (${res.accuracy}%)${scoreTail}</span>
      <button type="button" class="btn btn-primary btn-sm-top" data-mcq-retry="${safeAct}">Retry</button>
    </div>
    ${res.details
      .map(
        (d, idx) => `
        <div class="res-card ${d.is_correct ? "res-ok" : "res-bad"}">
          <div class="mcq-qhead"><span>Q${idx + 1} · ${esc(d.topic)}</span><strong>${d.is_correct ? okBadge : "Incorrect"}</strong></div>
          <div class="mcq-qtext">${formatQuestionHtml(d.q)}</div>
          <div style="font-size:12.5px; margin-bottom:4px;">
            Your Answer: <strong>${esc(d.chosen ? `${d.chosen}) ${d.options[d.chosen]}` : "Skipped")}</strong>
            &nbsp;|&nbsp; Correct: <strong>${esc(`${d.correct_ans}) ${d.options[d.correct_ans]}`)}</strong>
          </div>
          <div class="muted" style="font-size:12px;">${esc(d.explanation)}</div>
        </div>`
      )
      .join("")}
  `;
}

// ==================== RANDOM SET ====================
function _renderRandomCodingCards() {
  if (!state.randomData) return;
  const flagMap = new Map((state.problems || []).map((p) => [p.id, p]));
  el("random-coding-list").innerHTML = state.randomData.coding
    .map((p) => {
      const live = flagMap.get(p.id);
      const solved = live ? Boolean(live.solved) : Boolean(p.solved);
      const saw = live ? Boolean(live.saw_solution) : Boolean(p.saw_solution);
      return `
      <div class="prob-card ${solved ? "solved" : ""}">
        <div>
          <div class="prob-title-row">
            <span class="prob-id">${esc(p.id)}</span>
            <span class="prob-title">${esc(p.title)}</span>
            ${solved ? `<span class="tag tag-solved">Solved</span>` : (saw ? `<span class="tag tag-saw">Saw Solution · 0 pts</span>` : "")}
          </div>
          <div class="prob-sub">
            <span class="tag">${p.difficulty} · ${saw ? "0 pts" : "+" + p.points + " pts"}</span>
            <span>Topic ${p.part}: ${esc(p.part_title)}</span>
          </div>
        </div>
        <button class="btn btn-primary btn-sm-top" data-pid="${esc(p.id)}" onclick="openProblem(this.dataset.pid)">${solved ? "Review" : "Solve"}</button>
      </div>`;
    })
    .join("");
}

async function loadRandomSet() {
  if (state.randomData) {
    _renderRandomCodingCards();
    return;
  }
  try {
    const data = await api("/api/random-set");
    renderRandomSet(data);
  } catch (err) {
    el("random-coding-list").innerHTML = `<pre class="err-pre">${esc(err.message || "Could not load random set.")}</pre>`;
  }
}

async function refreshRandomSet() {
  try {
    const data = await api("/api/random-set/refresh", { method: "POST", body: "{}" });
    renderRandomSet(data);
  } catch (err) {
    showSurpassedToast([], null, 0, "Refresh failed", err.message || "Could not refresh random set.");
  }
}

function renderRandomSet(data) {
  state.randomData = data;
  state.randomMcqAnswers = {};
  el("random-seed-label").textContent = `#${data.seed}`;
  el("random-mcq-result").innerHTML = "";
  el("random-mcq-status").textContent = "";

  _renderRandomCodingCards();

  renderRandomMcqs();
}

function renderRandomMcqs() {
  if (!state.randomData) return;
  el("random-mcq-list").innerHTML = state.randomData.mcqs
    .map((m, idx) => {
      const chosen = state.randomMcqAnswers[m.id] || "";
      return `
        <div class="mcq-item">
          <div class="mcq-qhead"><span>Q${idx + 1} · Topic ${m.part}: ${esc(m.topic)}</span><span>${esc(m.source)}</span></div>
          <div class="mcq-qtext">${formatQuestionHtml(m.q)}</div>
          <div class="mcq-opts">
            ${["A", "B", "C", "D"].map((k) => `<div class="mcq-opt ${chosen === k ? "selected" : ""}" data-mid="${esc(m.id)}" data-opt="${k}" onclick="pickRandomMcq(this.dataset.mid,this.dataset.opt)"><strong>${k})</strong> <span>${esc(m.options[k])}</span></div>`).join("")}
          </div>
        </div>`;
    })
    .join("");
}

function pickRandomMcq(qid, opt) {
  state.randomMcqAnswers[qid] = opt;
  el("random-mcq-status").textContent = `${Object.keys(state.randomMcqAnswers).length} / ${state.randomData.mcqs.length} answered`;
  renderRandomMcqs();
}

async function submitRandomMcqs() {
  if (!state.randomData || state.randomMcqSubmitting) return;
  state.randomMcqSubmitting = true;
  try {
    const res = await api("/api/mcq/submit", {
      method: "POST",
      body: JSON.stringify({
        question_ids: state.randomData.mcqs.map((q) => q.id),
        answers: state.randomMcqAnswers,
        mode_name: `Personal Random Set #${state.randomData.seed}`,
        topic_filter: "all_topics",
      }),
    });
    if (state.user && typeof res.total_points === "number") {
      state.user.total_points = res.total_points;
      _syncFacultyNav(); if (el("sd-faculty-btn")) el("sd-faculty-btn").classList.toggle("hidden", !(state.user && state.user.role === "faculty")); el("nav-points").textContent = `${res.total_points} pts`;
      syncBackgroundCaches();
    }
    if (res.points_awarded > 0 || (res.surpassed && res.surpassed.length)) {
      showSurpassedToast(res.surpassed || [], res.new_rank, res.points_awarded || 0);
    }
    el("random-mcq-result").innerHTML = renderMcqResultHtml(res, "refreshRandomSet");
  } catch (err) {
    el("random-mcq-result").innerHTML = `<pre class="err-pre">${esc(err.message)}</pre>`;
  } finally {
    state.randomMcqSubmitting = false;
  }
}

// ==================== RESULTS & LEADERBOARD ====================
function _buildEarnedBadgesList(res) {
  if (window.PiRankBadges && typeof window.PiRankBadges.evaluateUserBadges === "function") {
    const st = res.streak || (state.user && state.user.streak) || {};
    return window.PiRankBadges.evaluateUserBadges({
      total_points: res.total_points || 0,
      solved_count: res.solved_count || 0,
      coding_score: res.coding_score || 0,
      mcq_score: res.mcq_score || 0,
      mock_score: res.mock_score || 0,
      topics345_best_accuracy: res.topics345_best_accuracy || 0,
      rank: res.rank || (state.user && state.user.rank) || 0,
      streak: st,
    });
  }
  return [];
}

function renderEarnedBadges(res) {
  const grid = el("results-badges-grid");
  if (!grid) return;
  checkBadgesAgainstResults(res, true);
  const badges = _buildEarnedBadgesList(res);
  const earnedList = badges.filter((b) => b.earned);
  const lockedList = badges
    .filter((b) => !b.earned)
    .sort((a, b) => (b.current / Math.max(1, b.target)) - (a.current / Math.max(1, a.target)));

  const countEl = el("res-badges-count");
  if (countEl) {
    countEl.textContent = `${earnedList.length} / ${badges.length} Earned`;
    countEl.classList.toggle("tag-solved", earnedList.length > 0);
  }

  const now = new Date();
  const issueYear = now.getFullYear();
  const issueMonth = now.getMonth() + 1;
  const u = state.user || {};
  const publicId = String(u.id || "CODER").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 16);
  const lockSvg = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;

  const earnedHtml = earnedList.length
    ? `<div class="bdg-sec-lbl">Earned</div>
       <div class="bdg-earned-grid">${earnedList.map((b) => {
         const title = b.name || b.title;
         const certName = `Pi Rank — ${title} (Programming)`;
         const certId = `${b.code || "PRK"}-${publicId}`;
         const credUrl = `https://pirank.online/credential/${encodeURIComponent(b.id)}/${encodeURIComponent(publicId)}`;
         const addUrl =
           "https://www.linkedin.com/profile/add?startTask=CERTIFICATION_NAME" +
           `&name=${encodeURIComponent(certName)}` +
           `&organizationName=${encodeURIComponent("Pi Rank")}` +
           `&issueYear=${issueYear}&issueMonth=${issueMonth}` +
           `&certUrl=${encodeURIComponent(credUrl)}` +
           `&certId=${encodeURIComponent(certId)}`;
         const svgHtml = (window.PiRankBadges && window.PiRankBadges.renderBadgeSVG(b.id, "res")) || "";
         const dynR = window.PiRankBadges && window.PiRankBadges.getDynamicRarity
           ? window.PiRankBadges.getDynamicRarity(b.id)
           : { rarity: b.rarity || "Rare", label: "" };
         return `
           <div class="bdg-card bdg-earned-card">
             <div class="bdg-card-body" style="cursor:pointer;" data-bid="${esc(b.id)}" onclick="replayBadgeUnlock(this.dataset.bid)" title="Click to preview badge animation">
               <div class="bdg-emblem" data-bid="${b.id}">${svgHtml}</div>
               <div class="bdg-title">${esc(title)}</div>
               <div class="bdg-sub" data-rarity-bid="${b.id}">${esc(dynR.rarity)} &middot; ${esc(dynR.label)}</div>
             </div>
             <div class="bdg-foot">
               <a class="bdg-li-pill" href="${addUrl}" target="_blank" rel="noopener noreferrer">Add to LinkedIn</a>
               <a class="bdg-verify-link" href="${credUrl}" target="_blank" rel="noopener noreferrer">Verify &nearr;</a>
             </div>
           </div>`;
       }).join("")}</div>`
    : "";

  const lockedHtml = lockedList.length
    ? `<div class="bdg-sec-lbl" style="${earnedList.length ? "margin-top:26px;" : ""}">Locked (${lockedList.length})</div>
       <div class="bdg-locked-grid">${lockedList.map((b) => {
         const title = b.name || b.title;
         const pct = Math.min(100, Math.round((b.current / Math.max(1, b.target)) * 100));
         const svgHtml = (window.PiRankBadges && window.PiRankBadges.renderBadgeSVG(b.id, "res")) || "";
         return `
           <div class="bdg-card bdg-locked-card">
             <div class="bdg-emblem bdg-emblem-locked">
               <span class="ach-svg-inner">${svgHtml}</span>
               <span class="ach-lock-ic" aria-hidden="true">${lockSvg}</span>
             </div>
             <div class="bdg-title">${esc(title)}</div>
             <div class="bdg-sub">${esc(b.req || b.subtitle)}</div>
             <div class="bdg-prog-track"><div class="bdg-prog-fill" style="width:${pct}%"></div></div>
           </div>`;
       }).join("")}</div>`
    : "";

  grid.classList.remove("badge-showcase-grid");
  grid.innerHTML = earnedHtml + lockedHtml;



  if (window.PiRankBadges && window.PiRankBadges.fetchLiveRarity) {
    window.PiRankBadges.fetchLiveRarity().then((rData) => {
      if (!rData) return;
      grid.querySelectorAll("[data-rarity-bid]").forEach((node) => {
        const d = window.PiRankBadges.getDynamicRarity(node.dataset.rarityBid);
        node.textContent = `${d.rarity} · ${d.label}`;
      });
    });
  }
}

function renderResultsData(res) {
  el("results-kpis").innerHTML = `
    <div class="kpi-box"><div class="kpi-label">Total Score</div><div class="kpi-val">${res.total_points}</div><div class="muted">${esc(res.rank_badge)}</div></div>
    <div class="kpi-box"><div class="kpi-label">Problems Solved</div><div class="kpi-val">${res.solved_count}/${res.total_problems}</div><div class="muted">${res.coding_score} coding pts</div></div>
    <div class="kpi-box"><div class="kpi-label">MCQ Points</div><div class="kpi-val">${res.mcq_score}</div><div class="muted">${res.mcq_attempts.length} quizzes</div></div>
    <div class="kpi-box"><div class="kpi-label">All Topics MCQ</div><div class="kpi-val">${res.topics345_best_accuracy}%</div><div class="muted">Best accuracy</div></div>
  `;
  animateKpiNumbers("#results-kpis .kpi-val");
  const _stObj = res.streak || (state.user && state.user.streak) || {};
  const _bdgSig = [
    res.total_points || 0,
    res.solved_count || 0,
    res.coding_score || 0,
    res.mcq_score || 0,
    res.mock_score || 0,
    res.topics345_best_accuracy || 0,
    res.rank || 0,
    _stObj.current || _stObj.current_streak || 0,
    _stObj.best || _stObj.longest_streak || 0,
  ].join("|");
  const _gridHasCards = !!(el("results-badges-grid") && el("results-badges-grid").querySelector(".bdg-card"));
  const _animInFlight = state._badgesAnimatedOnce && _gridHasCards && (Date.now() - (state._badgesAnimStartedAt || 0)) < 3500;
  const _needRedrawBadges = !_animInFlight && (!state._badgesAnimatedOnce || !_gridHasCards || state._lastBadgesSig !== _bdgSig);

  if (_needRedrawBadges) {
    state._lastBadgesSig = _bdgSig;
    const _shouldAnimNow = !state._badgesAnimatedOnce && state.activeView === "results";
    renderStreakPanel("results-streak-card", _stObj);
    renderEarnedBadges(res);
    if (_shouldAnimNow) {
      state._badgesAnimatedOnce = true;
      state._badgesAnimStartedAt = Date.now();
      const stCard = el("results-streak-card");
      const grid = el("results-badges-grid");
      const seq = [];
      if (stCard && !stCard.classList.contains("hidden")) {
        seq.push(stCard);
      }
      if (grid) {
        grid.querySelectorAll(".bdg-sec-lbl, .bdg-card").forEach((n) => seq.push(n));
      }
      // Hide synchronously before first paint so nothing flashes early
      seq.forEach((n) => { n.style.opacity = "0"; });
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          seq.forEach((node, idx) => {
            const d = idx * 115;
            const anim = node.animate([
              { opacity: 0, transform: "translateY(24px) scale(0.96)" },
              { opacity: 1, transform: "translateY(0) scale(1)" }
            ], {
              duration: 640,
              delay: d,
              easing: "cubic-bezier(0.22, 1, 0.36, 1)",
              fill: "both"
            });
            anim.onfinish = () => { node.style.opacity = ""; };
            const em = node.querySelector && node.querySelector(".bdg-emblem[data-bid]");
            if (em && window.PiRankBadges && window.PiRankBadges.animateBadgeElement) {
              window.PiRankBadges.animateBadgeElement(em, em.dataset.bid, "pedestal", d + 120);
            }
          });
        });
      });
    }
  }
  renderResultsMockAnalysis(res);
  el("topic-bars").innerHTML = res.topic_progress
    .map((tp) => `<div class="tbar-row"><div class="tbar-head"><span>${tp.part}. ${esc(tp.name)}</span><span>${tp.solved}/${tp.total} (${tp.pct}%)</span></div><div class="bar-bg"><div class="bar-fill" style="width:${tp.pct}%"></div></div></div>`)
    .join("");
  el("mcq-history-table").innerHTML = res.mcq_attempts.length
    ? `<div class="table-scroll"><table class="data-tbl"><tr><th>Quiz</th><th>Score</th><th>Accuracy</th><th>Pts</th></tr>${res.mcq_attempts.map((a) => `<tr><td>${esc(a.mode_name)}</td><td>${a.correct_count}/${a.total_count}</td><td>${a.accuracy}%</td><td>+${a.points_awarded}</td></tr>`).join("")}</table></div>`
    : `<p class="muted">No quizzes taken yet.</p>`;
  el("coding-history-table").innerHTML = res.coding_submissions.length
    ? `<div class="table-scroll"><table class="data-tbl"><tr><th>Problem</th><th>Status</th><th>Time</th><th>Pts</th></tr>${res.coding_submissions.map((s) => `<tr><td><strong>${esc(s.problem_id)}</strong> ${esc(s.title)}</td><td>${esc(s.status)}</td><td>${s.runtime_ms} ms</td><td>+${s.score_awarded}</td></tr>`).join("")}</table></div>`
    : `<p class="muted">No coding submissions yet.</p>`;
  el("activity-log-table").innerHTML = res.activity_logs.length
    ? `<div class="table-scroll"><table class="data-tbl"><tr><th>Event</th><th>Details</th><th>UTC</th></tr>${res.activity_logs.map((l) => `<tr><td><code>${esc(l.event_type)}</code></td><td>${esc(l.summary)}</td><td class="muted">${esc(l.created_at.replace(" UTC", ""))}</td></tr>`).join("")}</table></div>`
    : `<p class="muted">No activity logged.</p>`;
}

async function loadResults() {
  if (!state.resultsData) {
    try {
      const cr = JSON.parse(localStorage.getItem("pyrank_results_v1") || "null");
      if (cr && typeof cr.total_points === "number") state.resultsData = cr;
    } catch (_) {}
  }
  if (state.resultsData) {
    renderResultsData(state.resultsData);
    if (!state._resultsStale && state._resultsFetchedAt && (Date.now() - state._resultsFetchedAt) < 30000) return;
  }
  try {
    const res = await api("/api/results");
    state.resultsData = res;
    state._resultsStale = false;
    state._resultsFetchedAt = Date.now();
    try { localStorage.setItem("pyrank_results_v1", JSON.stringify(res)); } catch (_) {}
    if (state.activeView === "results" || state.activeView === "history") renderResultsData(res);
  } catch (err) {
    if (!state.resultsData) el("results-kpis").innerHTML = `<pre class="err-pre">${esc(err.message)}</pre>`;
  }
}

function startLeaderboardLive() {
  stopLeaderboardLive();
  const intervalMs = 25000 + Math.round(Math.random() * 5000);
  state.lbTimer = setInterval(() => {
    if (state.activeView === "leaderboard" && document.visibilityState === "visible") {
      loadLeaderboard(true);
    }
  }, intervalMs);
}

function stopLeaderboardLive() {
  if (state.lbTimer) {
    clearInterval(state.lbTimer);
    state.lbTimer = null;
  }
}

function _lbAvatarHtml(r) {
  const av = (r.avatar_data || "").trim();
  const initial = ((r.full_name || r.roll_no || "S").trim()[0] || "S").toUpperCase();
  const inner = av.startsWith("data:image/") ? `<img src="${esc(av)}" alt="">` : esc(initial);
  const dot = r.online ? '<span class="lb-online-white-dot" title="Online"></span>' : "";
  return `<span class="lb-avatar" aria-hidden="true">${inner}${dot}</span>`;
}

function updateLbTabSlider(instant = false) {
  const wrap = el("lb-subtabs");
  const slider = el("lb-tab-slider");
  if (!wrap || !slider) return;
  const active = wrap.querySelector(".acct-tab.active") || el("lb-tab-all");
  if (!active || !active.offsetWidth) return;
  if (instant) slider.style.transition = "none";
  slider.style.width = `${active.offsetWidth}px`;
  slider.style.transform = `translateX(${active.offsetLeft - 3}px)`;
  if (instant) {
    void slider.offsetWidth;
    slider.style.transition = "";
  }
}

let _lbFilterToken = 0;
let _lbLastRenderSig = "";
let _lbInFlight = null;

function _hydrateCachedFriendIds() {
  if (state.friendIdsLoaded) return true;
  try {
    const raw = sessionStorage.getItem("pyrank_fids_v1");
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        state.friendIds = new Set(arr.map(String));
        state.friendIdsLoaded = true;
        return true;
      }
    }
  } catch (_) {}
  if (typeof _friendsCache !== "undefined" && Array.isArray(_friendsCache) && _friendsCache.length) {
    state.friendIds = new Set(_friendsCache.map((f) => String(f.id)));
    state.friendIdsLoaded = true;
    return true;
  }
  return false;
}

function _cacheFriendIds(ids) {
  if (!Array.isArray(ids)) return;
  const clean = ids.map(String);
  state.friendIds = new Set(clean);
  state.friendIdsLoaded = true;
  try { sessionStorage.setItem("pyrank_fids_v1", JSON.stringify(clean)); } catch (_) {}
}

function setLeaderboardFilter(mode) {
  const nextMode = mode === "friends" ? "friends" : "all";
  const myToken = ++_lbFilterToken;
  state.lbFilter = nextMode;
  _lbLastRenderSig = "";
  el("lb-tab-all")?.classList.toggle("active", nextMode === "all");
  el("lb-tab-friends")?.classList.toggle("active", nextMode === "friends");
  requestAnimationFrame(() => updateLbTabSlider(false));

  if (nextMode === "friends") {
    _hydrateCachedFriendIds();
    if (state.friendIdsLoaded) {
      renderLeaderboardRows(state.leaderboardRows || [], true);
      // Silently refresh if leaderboard data is stale
      if (!state._lbFetchedAt || (Date.now() - state._lbFetchedAt) > 20000) {
        loadLeaderboard(true);
      }
      return;
    }
    // Immediately clear All Learners table so it NEVER leaks into the Friends tab while loading
    const tbl = el("leaderboard-table");
    if (tbl) tbl.innerHTML = '<div class="muted" style="padding:14px;">Loading Friends leaderboard...</div>';
    loadLeaderboard(true).then(() => {
      if (myToken !== _lbFilterToken || state.lbFilter !== "friends") return;
      if (state.friendIdsLoaded) {
        renderLeaderboardRows(state.leaderboardRows || [], true);
        return;
      }
      api("/api/friends").then((d) => {
        _cacheFriendIds(d.friend_ids || []);
        if (myToken === _lbFilterToken && state.lbFilter === "friends") {
          renderLeaderboardRows(state.leaderboardRows || [], true);
        }
      }).catch(() => {
        if (myToken === _lbFilterToken && state.lbFilter === "friends") {
          renderLeaderboardRows(state.leaderboardRows || [], true);
        }
      });
    });
    return;
  }
  renderLeaderboardRows(state.leaderboardRows || [], true);
}

function renderLeaderboardRows(rows, force = false) {
  const tblWrap = el("leaderboard-table");
  if (!tblWrap) return;
  const prevScroll = tblWrap.querySelector(".table-scroll")?.scrollLeft || 0;
  let list = rows || [];
  let myExtraRow = null;
  if (state.lbFilter === "friends") {
    _hydrateCachedFriendIds();
    if (!state.friendIdsLoaded) {
      tblWrap.innerHTML = '<div class="muted" style="padding:14px;">Loading Friends leaderboard...</div>';
      return;
    }
    const fset = state.friendIds || new Set();
    list = list.filter((r) => r.is_me || fset.has(String(r.id)));
  } else {
    const allList = list;
    list = allList.slice(0, 15);
    const meInTop = list.some((r) => r.is_me);
    if (!meInTop) {
      myExtraRow = allList.find((r) => r.is_me) || null;
    }
  }
  const sig = `${state.isGuest ? 1 : 0}|${state.lbFilter}|${list.length}|${list.map((r) => `${r.id}:${r.rank}:${r.total_points}:${r.current_streak || 0}`).join(",")}|${myExtraRow ? `${myExtraRow.rank}:${myExtraRow.total_points}` : ""}`;
  if (!force && sig === _lbLastRenderSig && tblWrap.firstElementChild) return;
  _lbLastRenderSig = sig;

  const blurAllGuest = Boolean(state.isGuest && state.lbFilter !== "friends");
  const renderRow = (r) => {
    const isBlurred = blurAllGuest;
    const rowCls = [r.is_me ? "row-me" : "", isBlurred ? "lb-guest-blur" : ""].filter(Boolean).join(" ");
    const blurStyle = isBlurred ? ' style="filter:blur(7.5px);opacity:0.48;user-select:none;pointer-events:none;" aria-hidden="true"' : "";
    const btnAct = isBlurred ? 'disabled tabindex="-1"' : 'onclick="openPublicProfile(this.dataset.id)"';
    return `<tr class="${rowCls}"${blurStyle}><td>#${r.rank}</td><td><div class="lb-student-cell"><button type="button" class="lb-name-btn" data-id="${esc(String(r.id))}" ${btnAct} title="View ${esc(r.full_name)}'s profile, badges &amp; streak graph">${_lbAvatarHtml(r)}<span class="lb-name-txt">${esc(r.full_name)}</span></button>${_lbStreakBadgesHtml(r)}</div></td><td>Year ${esc(r.year || "I")}</td><td>${r.solved_count}</td><td>${r.coding_score}</td><td><strong>${r.total_points}</strong></td></tr>`;
  };
  const myFooterHtml = myExtraRow
    ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:12px;padding:12px 16px;border-radius:14px;background:var(--accent-soft, rgba(37,99,235,0.08));border:1px solid var(--border, rgba(15,23,42,0.09));">
        <div style="display:flex;align-items:center;gap:10px;">
          <span class="tag tag-solved" style="font-size:13px;">Your Rank: #${myExtraRow.rank}</span>
          <strong>${esc(myExtraRow.full_name)}</strong>
        </div>
        <div class="muted" style="font-size:13px;">Solved <strong>${myExtraRow.solved_count}</strong> &middot; Coding <strong>${myExtraRow.coding_score}</strong> &middot; Total <strong>${myExtraRow.total_points}</strong></div>
      </div>`
    : "";
  tblWrap.innerHTML = list.length
    ? `<div class="table-scroll"><table class="data-tbl"><tr><th>Rank</th><th>Student</th><th>Year</th><th>Solved</th><th>Coding</th><th>Total</th></tr>${list.map(renderRow).join("")}</table></div>${myFooterHtml}`
    : `<p class="muted">${state.lbFilter === "friends" ? "No friends on the leaderboard yet. Click any learner under All Learners to add them as a friend!" : "No activity yet."}</p>`;
  const newScroll = tblWrap.querySelector(".table-scroll");
  if (newScroll && prevScroll) newScroll.scrollLeft = prevScroll;
}

async function loadLeaderboard(silent = false) {
  _hydrateCachedFriendIds();
  if (!state.leaderboardRows.length) {
    try {
      const sessLb = JSON.parse(sessionStorage.getItem("pyrank_lb_v2") || "[]");
      if (Array.isArray(sessLb) && sessLb.length) state.leaderboardRows = sessLb;
      else {
        const cachedLb = JSON.parse(localStorage.getItem("pyrank_lb_v1") || "[]");
        if (Array.isArray(cachedLb) && cachedLb.length) state.leaderboardRows = cachedLb;
      }
    } catch (_) {}
  }
  if (!silent && state.leaderboardRows.length) {
    renderLeaderboardRows(state.leaderboardRows);
    if (!state._lbStale && state._lbFetchedAt && (Date.now() - state._lbFetchedAt) < 30000 && state.friendIdsLoaded) return;
  } else if (!silent && !state.leaderboardRows.length) {
    const tbl = el("leaderboard-table");
    if (tbl && !tbl.innerHTML.trim()) tbl.innerHTML = '<div class="muted" style="padding:12px;">Updating leaderboard...</div>';
  }
  if (_lbInFlight) return _lbInFlight;
  if (silent && state.leaderboardRows.length && Date.now() - (state._lbFetchedAt || 0) < 15000) return;
  _lbInFlight = (async () => {
    try {
      const data = await api("/api/leaderboard");
      const rows = data.leaderboard || [];
      state.leaderboardRows = rows;
      if (Array.isArray(data.friend_ids)) _cacheFriendIds(data.friend_ids);
      state._lbStale = false;
      state._lbFetchedAt = Date.now();
      try { sessionStorage.setItem("pyrank_lb_v2", JSON.stringify(rows)); } catch (_) {}
      try { localStorage.setItem("pyrank_lb_v1", JSON.stringify(rows.slice(0, 60))); } catch (_) {}
      if (state.activeView === "leaderboard") renderLeaderboardRows(rows);
      const pill = el("lb-live-pill");
      if (pill) {
        const nowStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        pill.innerHTML = `<span class="live-dot"></span>Live · ${nowStr}`;
      }
    } catch (err) {
      if (!silent && !state.leaderboardRows.length) {
        const tbl = el("leaderboard-table");
        if (tbl) tbl.innerHTML = `<pre class="err-pre">${esc(err.message)}</pre>`;
      }
    } finally {
      _lbInFlight = null;
    }
  })();
  return _lbInFlight;
}



let _turnstileWidgetId = null;
let _turnstileToken = "";
let _turnstileInitPromise = null;

function loadTurnstileScript() {
  return new Promise((resolve) => {
    if (document.getElementById("cf-turnstile-script")) {
      if (window.turnstile) resolve();
      else {
        const check = setInterval(() => {
          if (window.turnstile) {
            clearInterval(check);
            resolve();
          }
        }, 50);
      }
      return;
    }
    const sc = document.createElement("script");
    sc.id = "cf-turnstile-script";
    sc.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    sc.async = true;
    sc.defer = true;
    sc.onload = () => {
      const check = setInterval(() => {
        if (window.turnstile) {
          clearInterval(check);
          resolve();
        }
      }, 50);
    };
    sc.onerror = () => resolve();
    document.head.appendChild(sc);
  });
}

async function ensureTurnstileReady() {
  if (_turnstileInitPromise) return _turnstileInitPromise;
  _turnstileInitPromise = (async () => {
    await loadTurnstileScript();
    const res = await fetch("/api/config", { credentials: "same-origin" }).catch(() => ({ json: () => ({}) }));
    const cfg = await res.json().catch(() => ({}));
    const key = cfg && cfg.turnstile_site_key;
    if (key) window._turnstileSiteKey = key;
    if (cfg && cfg.supabase_url) window._supabaseUrl = cfg.supabase_url;
    window._googleAuthEnabled = !!(cfg && cfg.google_auth_enabled);
    window._googleDirectOAuth = !!(cfg && cfg.google_direct_oauth);
    return key;
  })();
  return _turnstileInitPromise;
}

function initTurnstileIfEnabled() {
  ensureTurnstileReady().then((key) => {
    if (!key) return;
    const wrap = el("turnstile-login-wrap");
    if (!wrap) return;
    wrap.classList.remove("hidden");
    if (window.turnstile && _turnstileWidgetId === null) {
      _turnstileWidgetId = window.turnstile.render("#turnstile-login-wrap", {
        sitekey: key,
        action: "login",
        appearance: "always",
        callback: (tok) => { _turnstileToken = tok; },
        "expired-callback": () => { _turnstileToken = ""; },
      });
    }
  });
}

function openLegalModal(tab = "privacy") {
  const modal = el("legal-modal");
  const title = el("legal-modal-title");
  const body = el("legal-modal-body");
  if (!modal || !body) return;
  el("legal-tab-privacy")?.classList.toggle("active", tab === "privacy");
  el("legal-tab-terms")?.classList.toggle("active", tab === "terms");
  if (tab === "privacy") {
    title.textContent = "Privacy Policy";
    body.innerHTML = `
      <p><strong>Effective Date:</strong> December 2026 · <strong>Pi Rank</strong> (Academic Python Practice &amp; Assessment Portal)</p>
      <p><strong>1. Information We Collect:</strong> We store your Roll Number, institutional email (<code>@mbu.asia</code>), full name, academic year, encrypted password hash, optional Date of Birth (encrypted for password recovery), coding submissions, quiz/mock scores, and proctoring telemetry during active mock exams.</p>
      <p><strong>2. How We Use Data:</strong> Your data is used strictly for educational practice, automated code grading, leaderboard rankings, and exam integrity.</p>
      <p><strong>3. Security &amp; Encryption:</strong> Passwords are hashed with <code>scrypt</code>. Sensitive fields (email, recovery DOB, and submission details) are encrypted at rest using AES-256-GCM. Camera/microphone streams during proctored mock exams are processed locally in your browser and are never recorded or uploaded as video/audio files.</p>
      <p><strong>4. Data Sharing:</strong> We do not sell or share student data with third-party advertisers.</p>
    `;
  } else {
    title.textContent = "Terms of Service";
    body.innerHTML = `
      <p><strong>1. Academic Use:</strong> Pi Rank is an educational coding and assessment platform for students. You agree to submit your own original code and refrain from attempting to bypass the execution sandbox or proctoring controls.</p>
      <p><strong>2. Acceptable Conduct:</strong> Automated scraping, credential sharing, brute-force attempts, or submitting malicious code designed to exhaust system resources are strictly prohibited.</p>
      <p><strong>3. Mock Exam Integrity:</strong> Proctored mock exams require fullscreen mode and active camera/microphone permissions. Leaving the exam window or switching tabs terminates the active exam attempt.</p>
      <p><strong>4. Availability:</strong> The platform is provided on an as-is basis for academic practice.</p>
    `;
  }
  modal.classList.remove("hidden");
}

function closeLegalModal() {
  el("legal-modal")?.classList.add("hidden");
}

async function startGoogleLogin() {
  const errEl = el("auth-error");
  if (errEl) { errEl.classList.add("hidden"); errEl.textContent = ""; }
  const btn = el("btn-google-login");
  const lbl = el("btn-google-login-label");
  if (btn) btn.disabled = true;
  if (lbl) lbl.textContent = "Redirecting to Google...";
  try {
    await ensureTurnstileReady();
    if (window._googleDirectOAuth === undefined) {
      const r = await fetch("/api/config", { credentials: "same-origin" });
      const cfg = await r.json().catch(() => ({}));
      if (cfg && cfg.supabase_url) window._supabaseUrl = cfg.supabase_url;
      window._googleDirectOAuth = !!(cfg && cfg.google_direct_oauth);
    }
    if (window._googleDirectOAuth) {
      window.location.href = "/api/auth/google/start";
      return;
    }
    const sbUrl = window._supabaseUrl;
    if (!sbUrl) throw new Error("Google sign-in is not configured yet.");
    const redirectTo = window.location.origin;
    window.location.href = `${sbUrl}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectTo)}`;
  } catch (err) {
    if (btn) btn.disabled = false;
    if (lbl) lbl.textContent = "Continue with Google";
    if (errEl) {
      errEl.textContent = err.message || "Could not start Google sign-in.";
      errEl.classList.remove("hidden");
    }
  }
}

async function _handleGoogleOAuthCallback() {
  const rawHash = (window.location.hash || "").replace(/^#/, "");
  const rawQuery = (window.location.search || "").replace(/^\?/, "");
  const hashParams = new URLSearchParams(rawHash);
  const queryParams = new URLSearchParams(rawQuery);
  const accessToken = hashParams.get("access_token");
  const oauthErr = hashParams.get("error_description") || queryParams.get("error_description") || hashParams.get("error") || queryParams.get("error");
  if (!accessToken && !oauthErr) return false;

  // Immediately scrub token from URL bar so it never stays in browser history
  try { history.replaceState(null, "", "/login"); } catch (_) {}

  if (oauthErr) {
    _showAuthRouteScreen();
    const errEl = el("auth-error");
    if (errEl) {
      errEl.textContent = decodeURIComponent(oauthErr.replace(/\+/g, " "));
      errEl.classList.remove("hidden");
    }
    return true;
  }

  _showAuthRouteScreen();
  const loadEl = el("auth-loading");
  if (loadEl) {
    if (el("auth-load-title")) el("auth-load-title").textContent = "Signing in with Google";
    if (el("auth-load-sub")) el("auth-load-sub").textContent = "Verifying your Google account";
    loadEl.classList.remove("hidden");
  }
  try {
    const r = await fetch("/api/auth/google", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1" },
      body: JSON.stringify({ access_token: accessToken }),
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok && data.needs_signup) {
      if (loadEl) loadEl.classList.add("hidden");
      openSignupPage(true);
      return true;
    }
    if (!r.ok || !data.user) {
      throw new Error(data.error || "Google sign-in verification failed.");
    }
    state.token = data.token;
    try { localStorage.removeItem("py_token"); } catch (_) {}
    try {
      sessionStorage.setItem("pyrank_boot_v1", JSON.stringify({
        user: data.user, topics: data.topics || [], problems: data.problems || [], daily: data.daily || null, ts: Date.now()
      }));
    } catch (_) {}
    if (loadEl) loadEl.classList.add("hidden");
    await bootstrapApp(data);
    return true;
  } catch (err) {
    if (loadEl) loadEl.classList.add("hidden");
    const errEl = el("auth-error");
    if (errEl) {
      errEl.textContent = err.message || "Google sign-in failed. Please try again.";
      errEl.classList.remove("hidden");
    }
    return true;
  }
}

if (!_pwResetToken) initTurnstileIfEnabled();
_handleGoogleOAuthCallback().then((handled) => {
  if (handled) return;
  if (_pwResetToken) {
    openPwResetLinkPanel(_pwResetToken);
    return;
  }
  const _bootQp = new URLSearchParams(window.location.search || "");
  if (_bootQp.get("google_linked") === "1" || _bootQp.get("google_error")) {
    try { sessionStorage.removeItem("pyrank_boot_v1"); localStorage.removeItem("pyrank_boot_v1"); } catch (_) {}
  }
  if (_bootQp.get("2fa") === "1") {
    try { sessionStorage.removeItem("pyrank_boot_v1"); localStorage.removeItem("pyrank_boot_v1"); localStorage.removeItem("py_token"); } catch (_) {}
    openGoogle2faPanel();
    return;
  }
  if (_isSignupRoute()) {
    const isGoogleSignup = new URLSearchParams(window.location.search || "").get("google") === "1";
    if (isGoogleSignup) {
      try { sessionStorage.removeItem("pyrank_boot_v1"); localStorage.removeItem("pyrank_boot_v1"); localStorage.removeItem("py_token"); } catch (_) {}
      state.token = null;
      state.user = null;
      openSignupPage(false);
      return;
    }
  }
  bootstrapApp();
});

// ==================== THEME-MATCHED CUSTOM DROPDOWNS ====================
function closeAllCustomSelects(exceptWrap = null) {
  document.querySelectorAll(".cs-wrap.open").forEach((w) => {
    if (w !== exceptWrap) w.classList.remove("open");
  });
}

function toggleCustomSelect(triggerBtn) {
  const wrap = triggerBtn.closest(".cs-wrap");
  if (!wrap) return;
  const willOpen = !wrap.classList.contains("open");
  closeAllCustomSelects(wrap);
  wrap.classList.toggle("open", willOpen);
}

function pickCustomOption(optBtn) {
  const wrap = optBtn.closest(".cs-wrap");
  if (!wrap) return;
  const hiddenId = wrap.dataset.select;
  const val = optBtn.dataset.value;
  const labelEl = wrap.querySelector(".cs-label");
  if (labelEl) {
    if (val === "all" && hiddenId === "filter-diff") labelEl.textContent = "Level";
    else if (val === "all" && hiddenId === "filter-status") labelEl.textContent = "Status";
    else labelEl.textContent = optBtn.textContent.trim();
  }
  wrap.querySelectorAll(".cs-option").forEach((b) => b.classList.toggle("active", b === optBtn));
  const hiddenInput = el(hiddenId);
  if (hiddenInput) {
    hiddenInput.value = val;
    if (optBtn.dataset.name !== undefined) hiddenInput.dataset.name = optBtn.dataset.name;
  }
  wrap.classList.remove("open");
  if (!String(hiddenId || "").startsWith("duel-")) renderProblemList();
}

document.addEventListener("click", (e) => {
  if (!e.target.closest(".cs-wrap")) closeAllCustomSelects();
  if (!e.target.closest(".user-menu-wrap")) closeUserMenu();
  if (!e.target.closest(".notif-menu-wrap") && !e.target.closest("#notif-dropdown") && typeof closeNotifMenu === "function") closeNotifMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { closeAllCustomSelects(); closeUserMenu(); if (typeof closeNotifMenu === "function") closeNotifMenu(); closeSideDrawer(); closeMockReviewModal(); }
});

// ==================== MOBILE CODING WORKSPACE HELPERS ====================
function setMobileSolvePane(pane) {
  const shell = el("view-solve");
  if (!shell) return;
  shell.classList.toggle("mobile-tab-problem", pane === "problem");
  shell.classList.toggle("mobile-tab-code", pane === "code");
  if (pane === "code") {
    updateGutter();
  }
}

function _applySnippetToEditor(ed, snippet) {
  const s = ed.selectionStart ?? ed.value.length;
  const end = ed.selectionEnd ?? ed.value.length;
  const sel = ed.value.slice(s, end);
  const isWrapPair = snippet === "()" || snippet === "[]" || snippet === "{}" || snippet === "''" || snippet === '""';
  ed.focus();
  if (sel && isWrapPair) {
    _replaceEditorRange(ed, s, end, snippet[0] + sel + snippet[1], s + 1, end + 1);
  } else if (sel && snippet === "print()") {
    _replaceEditorRange(ed, s, end, `print(${sel})`, s + 6, end + 6);
  } else {
    const insidePair = isWrapPair || snippet === "print()";
    const caretPos = s + (insidePair ? snippet.length - 1 : snippet.length);
    _replaceEditorRange(ed, s, end, snippet, caretPos, caretPos);
  }
}

function insertEditorSnippet(snippet) {
  const ed = el("code-editor");
  if (!ed) return;
  _applySnippetToEditor(ed, snippet);
  updateGutter();
  if (state.currentProblem && state.user) {
    localStorage.setItem(`pypractice_${state.user.roll_no}_${state.currentProblem.id}`, ed.value);
  }
}

// ==================== INTRODUCTION TO PSEUDOCODE PAGE ====================
const _PSEUDO_TRANS = {
  python: [
    ["READ n", "n = int(input())", "Wrap input() with int() or float()"],
    ["SET total ← 0", "total = 0", "Initialize accumulators before the loop"],
    ["q ← n DIV 10, r ← n MOD 10", "q = n // 10; r = n % 10", "// drops decimals; % gives remainder"],
    ["IF c1 ... ELSE IF c2 ... ENDIF", "if c1: ... elif c2: ... else: ...", "Python uses elif and colons"],
    ["FOR i ← 1 TO n DO", "for i in range(1, n + 1):", "TO n is inclusive; range stops before n + 1"],
    ["FOR i ← n DOWNTO 1 DO", "for i in range(n, 0, -1):", "Use -1 step and stop 0 to include 1"],
    ["WHILE n > 0 DO", "while n > 0:", "Update n inside loop body"],
    ["REPEAT ... UNTIL cond", "while True: ... if cond: break", "Emulate post-test loop with break"],
    ["SET A ← [10, 20, 30]", "A = [10, 20, 30]", "0-indexed (A[0] is 10)"],
    ["FUNCTION add(a, b)", "def add(a, b): return a + b", "Un-indent to end block"],
  ],
  java: [
    ["READ n", "int n = sc.nextInt();", "Use Scanner sc = new Scanner(System.in)"],
    ["SET total ← 0", "int total = 0;", "Declare explicit type before use"],
    ["q ← n DIV 10, r ← n MOD 10", "int q = n / 10, r = n % 10;", "int / int truncates automatically"],
    ["IF c1 ... ELSE IF c2 ... ENDIF", "if (c1) { ... } else if (c2) { ... }", "Wrap conditions in parentheses"],
    ["FOR i ← 1 TO n DO", "for (int i = 1; i <= n; i++)", "Use <= n for inclusive bound"],
    ["FOR i ← n DOWNTO 1 DO", "for (int i = n; i >= 1; i--)", "Decrement with i-- down to 1"],
    ["WHILE n > 0 DO", "while (n > 0) { ... }", "Update n inside loop body"],
    ["REPEAT ... UNTIL cond", "do { ... } while (!cond);", "Negate UNTIL condition in do-while"],
    ["SET A ← [10, 20, 30]", "int[] A = {10, 20, 30};", "0-indexed; size is A.length"],
    ["FUNCTION add(a, b)", "static int add(int a, int b) { return a + b; }", "Declare return and parameter types"],
  ],
};
const _PSEUDO_EX = {
  python: {
    label: "Python",
    ex1: `n = int(input())
total = 0
for i in range(1, n + 1):
    if i % 2 == 0:
        total += i
print(total)`,
    ex2: `n = int(input())
orig, rev = n, 0
while n > 0:
    digit = n % 10
    rev = rev * 10 + digit
    n //= 10
print("Palindrome" if rev == orig else "Not Palindrome")`,
  },
  java: {
    label: "Java",
    ex1: `Scanner sc = new Scanner(System.in);
int n = sc.nextInt(), total = 0;
for (int i = 1; i <= n; i++) {
    if (i % 2 == 0) total += i;
}
System.out.println(total);`,
    ex2: `Scanner sc = new Scanner(System.in);
int n = sc.nextInt(), orig = n, rev = 0;
while (n > 0) {
    rev = rev * 10 + (n % 10);
    n /= 10;
}
System.out.println(rev == orig ? "Palindrome" : "Not Palindrome");`,
  },
};

const _PSEUDO_MISTAKES = {
  python: [
    ["Off-by-one loops", "<code>FOR i &larr; 1 TO n</code> includes <code>n</code> &mdash; use <code>range(1, n + 1)</code>, not <code>range(1, n)</code>."],
    ["Float vs floor division", "Translate <code>DIV</code> as <code>//</code> in Python (<code>/</code> returns a float)."],
    ["Overwriting input <code>n</code>", "Save <code>orig = n</code> before dividing <code>n //= 10</code> down to 0."],
    ["Accumulator inside loop", "Initialize <code>total = 0</code> or <code>fact = 1</code> once before the loop starts."],
    ["<code>=</code> vs <code>==</code>", "<code>SET x &larr; 5</code> assigns (<code>=</code>); <code>IF x == 5</code> compares (<code>==</code>)."],
    ["Infinite <code>WHILE</code>", "Always update the condition variable inside the loop body."],
  ],
  java: [
    ["Off-by-one loops", "<code>FOR i &larr; 1 TO n</code> includes <code>n</code> &mdash; use <code>i &lt;= n</code>, not <code>i &lt; n</code>."],
    ["Missing variable types", "Declare explicit types (<code>int total = 0;</code>) before using variables."],
    ["Overwriting input <code>n</code>", "Save <code>int orig = n;</code> before dividing <code>n /= 10;</code> down to 0."],
    ["<code>UNTIL</code> condition trap", "Negate the condition when converting <code>REPEAT...UNTIL</code> to <code>do { } while (!cond);</code>."],
    ["<code>=</code> vs <code>==</code>", "<code>SET x &larr; 5</code> assigns (<code>=</code>); <code>IF x == 5</code> compares (<code>==</code>). Use <code>.equals()</code> for Strings."],
    ["Infinite <code>WHILE</code>", "Always update the condition variable inside the loop body."],
  ],
};

function showPseudoLangStage() {
  state._pseudoLang = null;
  el("ps-lang-stage")?.classList.remove("hidden");
  el("ps-content-stage")?.classList.add("hidden");
  el("ps-head-actions")?.classList.add("hidden");
}

function selectPseudoLanguage(lang) {
  const active = lang === "java" ? "java" : "python";
  state._pseudoLang = active;
  el("ps-lang-stage")?.classList.add("hidden");
  el("ps-content-stage")?.classList.remove("hidden");
  el("ps-head-actions")?.classList.remove("hidden");
  setPseudoLang(active);
  renderPseudocodeView();
}

function openPseudoMcqs() {
  const lang = state._pseudoLang || "python";
  loadMcqQuiz("part10", 10, true, lang);
}

function openPseudoChallenges() {
  const lang = state._pseudoLang || "python";
  selectTopicFilter("10", lang);
  navigate("prepare");
}

function setPseudoLang(lang) {
  const active = lang === "java" ? "java" : "python";
  state._pseudoLang = active;
  const label = active === "java" ? "Java" : "Python";
  if (el("ps-active-lang-title")) el("ps-active-lang-title").textContent = label;
  if (el("ps-trans-heading")) el("ps-trans-heading").textContent = `Pseudocode to ${label}`;
  if (el("ps-challenges-heading")) el("ps-challenges-heading").textContent = `${label} Challenges`;
  if (el("ps-lead-copy")) {
    el("ps-lead-copy").textContent = active === "java"
      ? "Plan algorithm logic clearly before writing typed Java code."
      : "Plan algorithm logic clearly before writing Python code.";
  }
  const tbl = el("ps-translate-tbl");
  if (tbl) {
    const rows = _PSEUDO_TRANS[active];
    tbl.innerHTML =
      `<tr><th>Pseudocode</th><th>${label}</th><th>Note</th></tr>` +
      rows.map(([p, c, n]) => `<tr><td><code>${esc(p)}</code></td><td><code>${esc(c)}</code></td><td>${esc(n)}</td></tr>`).join("");
  }
  const ex = _PSEUDO_EX[active];
  if (el("ps-ex1-lang")) el("ps-ex1-lang").textContent = ex.label;
  if (el("ps-ex2-lang")) el("ps-ex2-lang").textContent = ex.label;
  if (el("ps-ex1-code")) el("ps-ex1-code").textContent = ex.ex1;
  if (el("ps-ex2-code")) el("ps-ex2-code").textContent = ex.ex2;
  const mg = el("ps-mistakes-grid");
  if (mg) {
    mg.innerHTML = _PSEUDO_MISTAKES[active].map(([t, d]) => `<div><strong>${t}</strong><span>${d}</span></div>`).join("");
  }
}

function renderPseudocodeView() {
  setPseudoLang(state._pseudoLang || "python");
  const list = state.problems.filter((p) => p.part === 10);
  const container = el("pseudo-problems-list");
  if (!container) return;
  if (!list.length) {
    container.innerHTML = `<div style="padding:18px;" class="muted">No pseudocode challenges loaded yet.</div>`;
    return;
  }
  container.innerHTML = list
    .map((p) => {
      const statusBadge = p.solved
        ? `<span class="tag tag-solved">Solved</span>`
        : (p.saw_solution ? `<span class="tag tag-saw">Saw Solution · 0 pts</span>` : "");
      const btnText = p.solved ? "Review" : (p.saw_solution ? "Practice" : "Solve");
      const btnCls = (p.solved || p.saw_solution) ? "btn-secondary" : "btn-primary";
      return `
        <div class="prob-card ${p.solved ? "solved" : ""}">
          <div>
            <div class="prob-title-row">
              <span class="prob-id">${esc(p.id)}</span>
              <span class="prob-title">${esc(p.title)}</span>
              ${statusBadge}
            </div>
            <div class="prob-sub">
              <span class="tag">${p.difficulty} · ${p.saw_solution ? "0 pts (Saw Solution)" : "+" + p.points + " pts"}</span>
              <span>Topic ${p.part}: ${esc(p.part_title)}</span>
            </div>
          </div>
          <button class="btn ${btnCls} btn-sm-top" data-pid="${esc(p.id)}" onclick="openProblem(this.dataset.pid)">
            ${btnText}
          </button>
        </div>`;
    })
    .join("");
}

// ==================== ADDICTIVE HURRAY!! SURPASSED TOAST ====================
/* notif-sound-wired */ function showSurpassedToast(surpassed = [], newRank = null, earnedPts = 0, customTitle = null, customSub = null) {
  _playNotificationSound();
  const container = el("toast-container");
  if (!container) return;

  let title = customTitle;
  let sub = customSub;
  if (!title) {
    if (surpassed && surpassed.length) {
      const names = surpassed.map((n) => n.split(" ")[0]).join(", ");
      title = `You surpassed ${names}`;
      sub = `${newRank ? `Rank #${newRank} · ` : ""}+${earnedPts} pts`;
    } else {
      return;
    }
  }

  const toast = document.createElement("div");
  toast.className = "toast-hurray";
  toast.innerHTML = `
    <div>
      <div class="th-title">${esc(title)}</div>
      <div class="th-sub">${esc(sub || "")}</div>
    </div>
  `;
  container.appendChild(toast);
  if (typeof pushNotification === "function") {
    pushNotification({
      title: String(title || "Notification"),
      body: String(sub || ""),
      kind: (surpassed && surpassed.length) ? "rank" : "info",
    });
  }
  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(-6px)";
    toast.style.transition = "opacity 0.3s ease, transform 0.3s ease";
    setTimeout(() => toast.remove(), 320);
  }, 5200);
}

// ==================== PROCTORED MOCK EXAMS & MONITOR SYSTEM ====================
function switchMockTab(tab) {
  if (el("mtab-exams")) el("mtab-exams").classList.toggle("active", tab === "exams");
  if (el("mtab-monitor")) el("mtab-monitor").classList.toggle("active", tab === "monitor");
  el("mock-exams-pane").classList.toggle("hidden", tab !== "exams");
  if (el("mock-monitor-pane")) el("mock-monitor-pane").classList.toggle("hidden", tab !== "monitor");
}

function filterMocks(diff, btn) {
  state.mockFilter = diff;
  document.querySelectorAll("#mock-diff-pills .topic-pill").forEach((b) => b.classList.toggle("active", b === btn));
  renderMockCatalog();
}

const DEFAULT_MOCK_CATALOG = [{"id": "SEM1-01", "series": "sem1", "title": "Sem 1 Mock Exam 1", "subtitle": "Loops, Conditions & Array Iteration", "difficulty": "Easy", "duration_min": 90, "topics": [2, 4], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "SEM1-02", "series": "sem1", "title": "Sem 1 Mock Exam 2", "subtitle": "Collections & Arrays (Lists, Tuples, Sets, Dicts)", "difficulty": "Easy", "duration_min": 90, "topics": [3, 4, 5], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "SEM1-03", "series": "sem1", "title": "Sem 1 Mock Exam 3", "subtitle": "Functions, Recursion & Loops", "difficulty": "Medium", "duration_min": 100, "topics": [2, 6], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "SEM1-04", "series": "sem1", "title": "Sem 1 Mock Exam 4", "subtitle": "Collections, Arrays & Functions", "difficulty": "Medium", "duration_min": 100, "topics": [4, 5, 6], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "SEM1-05", "series": "sem1", "title": "Sem 1 Mock Exam 5", "subtitle": "Loops, Collections, Arrays & Functions (Hard)", "difficulty": "Hard", "duration_min": 120, "topics": [2, 3, 4, 5, 6], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "SEM1-06", "series": "sem1", "title": "Sem 1 Mock Exam 6", "subtitle": "Grand Sem 1 Final Simulator", "difficulty": "Hard", "duration_min": 120, "topics": [2, 4, 5, 6, 10], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "MOCK-01", "series": "practice", "title": "Mock 01: Foundations Sprint", "subtitle": "", "difficulty": "Easy", "duration_min": 90, "topics": [1, 2, 3], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "MOCK-02", "series": "practice", "title": "Mock 02: Strings, Lists & Dicts", "subtitle": "", "difficulty": "Easy", "duration_min": 90, "topics": [3, 4, 5], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "MOCK-03", "series": "practice", "title": "Mock 03: Functions, Files & Pseudo", "subtitle": "", "difficulty": "Easy", "duration_min": 90, "topics": [6, 9, 10], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "MOCK-04", "series": "practice", "title": "Mock 04: Sem 1 Basics Warmup", "subtitle": "", "difficulty": "Easy", "duration_min": 90, "topics": [1, 2, 3, 4, 5, 6], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "MOCK-05", "series": "practice", "title": "Mock 05: Core Topics Mastery", "subtitle": "", "difficulty": "Medium", "duration_min": 100, "topics": [3, 4, 5, 9], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "MOCK-06", "series": "practice", "title": "Mock 06: OOP, Functions & Files", "subtitle": "", "difficulty": "Medium", "duration_min": 100, "topics": [6, 7, 9], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "MOCK-07", "series": "practice", "title": "Mock 07: Algorithms & Pseudocode", "subtitle": "", "difficulty": "Medium", "duration_min": 100, "topics": [2, 4, 6, 10], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "MOCK-08", "series": "practice", "title": "Mock 08: Balanced Full Simulator", "subtitle": "", "difficulty": "Medium", "duration_min": 100, "topics": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "MOCK-09", "series": "practice", "title": "Mock 09: Problem Solving Hard", "subtitle": "", "difficulty": "Hard", "duration_min": 120, "topics": [2, 3, 4, 6, 8], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "MOCK-10", "series": "practice", "title": "Mock 10: OOP, Exceptions & Regex", "subtitle": "", "difficulty": "Hard", "duration_min": 120, "topics": [7, 8, 9], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "MOCK-11", "series": "practice", "title": "Mock 11: Algorithm & Dict Pro", "subtitle": "", "difficulty": "Hard", "duration_min": 120, "topics": [4, 5, 6, 10], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}, {"id": "MOCK-12", "series": "practice", "title": "Mock 12: Grand Master Final", "subtitle": "", "difficulty": "Hard", "duration_min": 120, "topics": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], "coding_policy": "best_of_5", "coding_count": 8, "round_no": 1, "completed": false, "best_score": 0}];

async function loadMocks() {
  if (!state.mocksLoaded) {
    try {
      const cm = JSON.parse(sessionStorage.getItem("pyrank_mocks_v1") || "null");
      if (cm && Array.isArray(cm.mocks) && cm.mocks.length) {
        state.mocks = cm.mocks;
        state.mockAttempts = cm.attempts || [];
        state.monitorEvents = cm.monitor_events || [];
        state.mocksLoaded = true;
        state._mocksFetchedAt = cm.ts || 0;
      }
    } catch (_) {}
  }
  if (!state.mocks.length) {
    state.mocks = DEFAULT_MOCK_CATALOG.map((m) => ({ ...m }));
    state.mockAttempts = state.mockAttempts || [];
    state.monitorEvents = state.monitorEvents || [];
  }
  renderMockCatalog();
  renderMonitorSystem();
  if (state.mocksLoaded && state._mocksFetchedAt && (Date.now() - state._mocksFetchedAt) < 30000) return;
  try {
    const data = await api("/api/mocks");
    if (data) _saveMocksCache(data);
    if (state.activeView === "mock") {
      renderMockCatalog();
      renderMonitorSystem();
    }
  } catch (_) {}
}

function renderMockCatalog() {
  const grid = el("mock-catalog-grid");
  if (!grid) return;
  const list = state.mocks.filter((m) => {
    if (state.mockFilter === "all") return true;
    if (state.mockFilter === "sem1") return m.series === "sem1" || String(m.id).startsWith("SEM1-");
    return m.difficulty === state.mockFilter;
  });
  grid.innerHTML = list
    .map((m) => {
      const isSem1 = m.series === "sem1" || String(m.id).startsWith("SEM1-");
      const seriesBadge = isSem1 ? `<span class="tag tag-mid2">Sem 1 Series</span>` : "";
      const codePattern = "8 Code [Write Any 5 &times; 12m]";
      const doneBadge = m.completed
        ? `<span class="tag tag-solved">Completed · Best ${m.best_score}/100</span>`
        : `<span class="tag">Round #${m.round_no}</span>`;
      const refreshBtn = m.completed
        ? `<button type="button" class="btn btn-secondary btn-sm-top" data-mid="${esc(m.id)}" onclick="refreshMockSet(this.dataset.mid)">Refresh Set</button>`
        : "";
      return `
        <div class="mock-card">
          <div>
            <div class="mock-meta-row">
              ${seriesBadge}
              <span class="tag">${m.difficulty} · ${m.duration_min} min</span>
              ${doneBadge}
            </div>
            <h3>${esc(m.title)}</h3>
            ${m.subtitle ? `<div class="muted" style="font-size:12px;margin-top:2px;">${esc(m.subtitle)}</div>` : ""}
            <div class="muted" style="font-size:12px;margin-top:6px;">20 MCQ (20m) + 20 Pseudocode (20m) + ${codePattern} = <strong>100 Marks</strong></div>
            <div class="muted" style="font-size:11.5px;margin-top:4px;">Topics: ${m.topics.join(", ")}</div>
          </div>
          <div class="mock-actions">
            <button type="button" class="btn btn-primary btn-sm-top" style="flex:1;" data-mid="${esc(m.id)}" onclick="startDirectMock(this.dataset.mid)">
              ${m.completed ? "Retake Mock" : "Take Mock Exam"}
            </button>
            ${refreshBtn}
          </div>
        </div>`;
    })
    .join("");
}

async function refreshMockSet(mockId) {
  if (state._mockPreload && state._mockPreload.mockId === mockId) state._mockPreload = null;
  try {
    const res = await api(`/api/mocks/${encodeURIComponent(mockId)}/refresh`, { method: "POST", body: "{}" });
    showSurpassedToast([], null, 0, `${mockId} Refreshed!`, `New randomized Round #${res.round_no} question paper ready.`);
    await loadMocks();
  } catch (err) {
    showSurpassedToast([], null, 0, "Refresh failed", err.message || "Could not refresh mock set.");
  }
}

function renderMonitorSystem() {
  const attempts = state.mockAttempts || [];
  const events = state.monitorEvents || [];
  const completedCount = attempts.filter((a) => a.status === "Completed").length;
  const bestScore = attempts.reduce((mx, a) => Math.max(mx, a.total_score || 0), 0);
  const tabViol = attempts.reduce((s, a) => s + (a.tab_switches || 0), 0);
  const voiceViol = attempts.reduce((s, a) => s + (a.voice_alerts || 0), 0);

  if (el("monitor-kpis")) el("monitor-kpis").innerHTML = `
    <div class="kpi-box"><div class="kpi-label">Completed Mocks</div><div class="kpi-val">${completedCount}</div><div class="muted">${attempts.length} total tries</div></div>
    <div class="kpi-box"><div class="kpi-label">Best Mock Score</div><div class="kpi-val">${bestScore}/100</div><div class="muted">20 MCQ + 20 Pseudo + 60 Code</div></div>
    <div class="kpi-box"><div class="kpi-label">Tab Switch Alerts</div><div class="kpi-val">${tabViol}</div><div class="muted">Strict window lock</div></div>
    <div class="kpi-box"><div class="kpi-label">Voice Detections</div><div class="kpi-val">${voiceViol}</div><div class="muted">Mic audio telemetry</div></div>
  `;

  if (el("mock-attempts-table")) el("mock-attempts-table").innerHTML = attempts.length
    ? `<div class="table-scroll"><table class="data-tbl"><tr><th>Exam</th><th>Rnd</th><th>MCQ+Pseudo</th><th>Code</th><th>Total</th><th>Status</th><th>Tabs</th><th>Voice</th><th>Time</th></tr>${attempts.map((a) => `<tr><td><strong>${esc(a.mock_id)}</strong></td><td>#${a.round_no}</td><td>${a.mcq_score}/40</td><td>${a.coding_score}/60</td><td><strong>${a.total_score}/100</strong></td><td>${esc(a.status)}</td><td>${a.tab_switches}</td><td>${a.voice_alerts}</td><td class="muted">${esc((a.submitted_at || "").replace(" UTC", ""))}</td></tr>`).join("")}</table></div>`
    : `<p class="muted">No proctored mock attempts recorded yet.</p>`;

  if (el("mock-monitor-events-table")) el("mock-monitor-events-table").innerHTML = events.length
    ? `<div class="table-scroll"><table class="data-tbl"><tr><th>Exam</th><th>Event</th><th>Details</th><th>UTC</th></tr>${events.map((e) => `<tr><td><strong>${esc(e.mock_id)}</strong></td><td><code>${esc(e.event_type)}</code></td><td>${esc(e.detail)}</td><td class="muted">${esc((e.created_at || "").replace(" UTC", ""))}</td></tr>`).join("")}</table></div>`
    : `<p class="muted">No proctor telemetry events logged yet.</p>`;
}

// ==================== PROCTORING: CAMERA, VOICE ANALYZER & FULLSCREEN ====================
function stopProctoringStreams() {
  if (state.mockMonitorLoop) {
    clearInterval(state.mockMonitorLoop);
    state.mockMonitorLoop = null;
  }
  if (state.mockTimerHandle) {
    clearInterval(state.mockTimerHandle);
    state.mockTimerHandle = null;
  }
  if (state.mockAudioCtx) {
    try { state.mockAudioCtx.close(); } catch (_) {}
    state.mockAudioCtx = null;
    state.mockAnalyser = null;
  }
  const allStreams = new Set(state.mockStreams || []);
  if (state.mockStream) allStreams.add(state.mockStream);
  allStreams.forEach((stream) => {
    try {
      stream.getTracks().forEach((track) => {
        try { track.enabled = false; } catch (_) {}
        try { track.stop(); } catch (_) {}
        try { stream.removeTrack(track); } catch (_) {}
      });
    } catch (_) {}
  });
  state.mockStream = null;
  state.mockStreams = [];
  ["pre-cam-video", "live-cam-video"].forEach((vidId) => {
    const v = el(vidId);
    if (v) {
      try { v.pause(); } catch (_) {}
      v.srcObject = null;
    }
  });
}

function _preloadMockPaper(mockId) {
  if (state._mockPreload && state._mockPreload.mockId === mockId) {
    return state._mockPreload.promise;
  }
  const promise = api(`/api/mocks/${encodeURIComponent(mockId)}/start`, {
    method: "POST",
    body: JSON.stringify({ camera_active: true, mic_active: true }),
  }).catch((err) => {
    if (state._mockPreload && state._mockPreload.mockId === mockId) state._mockPreload = null;
    throw err;
  });
  state._mockPreload = { mockId, promise };
  return promise;
}

async function openProctorModal(mockId) {
  const spec = state.mocks.find((m) => m.id === mockId);
  state.mockPendingId = mockId;
  _preloadMockPaper(mockId).catch(() => {});
  el("pm-title").textContent = spec ? `Proctored Setup · ${spec.title}` : "Proctored Exam Setup";
  el("pm-error").classList.add("hidden");
  el("pm-cam-status").textContent = "Camera: Click Test Cam & Mic";
  el("pm-mic-status").textContent = "Voice Mic: Click Test Cam & Mic";
  if (el("proctor-modal")) el("proctor-modal").classList.remove("hidden");
}

function closeProctorModal() {
  if (!state.mockActive) stopProctoringStreams();
  if (el("proctor-modal")) el("proctor-modal").classList.add("hidden");
}

async function initProctorMedia() {
  if (state.mockStream) {
    const vTracks = state.mockStream.getVideoTracks ? state.mockStream.getVideoTracks() : [];
    const aTracks = state.mockStream.getAudioTracks ? state.mockStream.getAudioTracks() : [];
    const allLive = vTracks.length > 0 && aTracks.length > 0 && vTracks.every((t) => t.readyState === "live") && aTracks.every((t) => t.readyState === "live");
    if (allLive) {
      if (state.mockAudioCtx && state.mockAudioCtx.state === "suspended") {
        await state.mockAudioCtx.resume().catch(() => {});
      }
      return state.mockStream;
    }
    stopProctoringStreams();
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("Camera & Microphone API unavailable in this browser/context (requires HTTPS).");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 320 }, height: { ideal: 240 }, facingMode: "user" },
    audio: { echoCancellation: true, noiseSuppression: true },
  });
  const vTracks = stream.getVideoTracks ? stream.getVideoTracks() : [];
  const aTracks = stream.getAudioTracks ? stream.getAudioTracks() : [];
  if (!vTracks.length || !aTracks.length) {
    stream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
    throw new Error("Both Camera and Microphone must be enabled to start the proctored exam.");
  }
  vTracks.forEach((t) => { t.enabled = true; });
  aTracks.forEach((t) => { t.enabled = true; });

  state.mockStream = stream;
  state.mockStreams = state.mockStreams || [];
  state.mockStreams.push(stream);

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (AudioCtx) {
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    state.mockAudioCtx = ctx;
    state.mockAnalyser = analyser;
  }
  return stream;
}

function measureVoiceRmsPct() {
  if (!state.mockAnalyser) return 0;
  const buf = new Uint8Array(state.mockAnalyser.frequencyBinCount);
  state.mockAnalyser.getByteTimeDomainData(buf);
  let sumSq = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = (buf[i] - 128) / 128;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / buf.length);
  return Math.min(100, Math.round(rms * 350));
}

async function testProctorDevices() {
  el("pm-error").classList.add("hidden");
  try {
    const stream = await initProctorMedia();
    const preVid = el("pre-cam-video");
    if (preVid) { preVid.srcObject = stream; preVid.play().catch(() => {}); }
    el("pm-cam-status").textContent = "Camera: Active (Video Ready)";
    el("pm-mic-status").textContent = "Voice Mic: Active (Listening)";
    if (!state.mockMonitorLoop) {
      state.mockMonitorLoop = setInterval(() => {
        const pct = measureVoiceRmsPct();
        const bar = el("pre-voice-fill");
        if (bar) bar.style.width = `${Math.max(4, pct)}%`;
      }, 150);
    }
  } catch (err) {
    el("pm-error").textContent = "Camera & Microphone access denied or unavailable: " + err.message;
    el("pm-error").classList.remove("hidden");
  }
}

function startDirectMock(mockId) {
  if (state.isGuest && _getGuestMockIds().length >= 2) {
    if (typeof showSurpassedToast === "function") showSurpassedToast([], null, 0, "Free Guest Mock Limit Reached", "Sign up or sign in to unlock all mock exams & save scores!");
    openGuestSignUp();
    return;
  }
  state.mockPendingId = mockId;
  launchProctoredMock();
}

async function launchProctoredMock() {
  const mockId = state.mockPendingId;
  if (!mockId || state._mockLaunching) return;
  state._mockLaunching = true;
  el("pm-error").classList.add("hidden");
  try {
    const data = await _preloadMockPaper(mockId);
    state.mockGraceUntil = Date.now() + 2500;
    if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
      try { document.documentElement.requestFullscreen().catch(() => {}); } catch (_) {}
    }
    state._mockPreload = null;
    state.mockPaper = data.paper;
    sendMonitorEvent(mockId, "EXAM_START", "info", `Started ${mockId} Round #${state.mockPaper.round_no || 1}`);
    state.mockMcqAnswers = {};
    state.mockPseudoAnswers = {};
    state.mockCodingMap = {};
    state.mockPaper.coding.forEach((c) => {
      state.mockCodingMap[c.id] = "# start cooking here\n";
    });
    state.mockActiveCodeIdx = 0;
    state.mockVoiceAlerts = 0;
    state.mockTabSwitches = 0;
    state.mockVoiceStreak = 0;
    state.mockLastVoiceAlertAt = 0;
    state.mockCamLostLogged = false;
    state.mockActive = true;

    if (el("proctor-modal")) el("proctor-modal").classList.add("hidden");
    el("mock-exams-pane").classList.add("hidden");
    if (el("mock-monitor-pane")) el("mock-monitor-pane").classList.add("hidden");
    el("mock-exam-arena").classList.remove("hidden");
    document.body.classList.add("exam-lock-mode");

    
    el("me-title").textContent = state.mockPaper.title;
    if (el("hud-viol-badge")) el("hud-viol-badge").textContent = "0 Alerts";
    if (el("hud-fs-badge")) el("hud-fs-badge").textContent = document.fullscreenElement ? "Fullscreen Locked" : "Monitor Active";

    const codeTab = el("esec-code");
    if (codeTab) {
      const cLen = (state.mockPaper.coding || []).length;
      if (state.mockPaper.coding_policy === "best_of_5") {
        codeTab.textContent = `Section C: ${cLen} Coding (Write Any 5 · 60m)`;
      } else if (state.mockPaper.coding_policy === "best_of_2") {
        codeTab.textContent = `Section C: ${cLen} Coding (Best 2 · 20m)`;
      } else {
        codeTab.textContent = `Section C: ${cLen} Coding Qs (20m)`;
      }
    }
    renderMockExamMcqs();
    renderMockExamPseudos();
    renderMockExamCodingTabs();
    openExamCodingIdx(0);
    switchExamSection("mcq");
    updateExamProgress();

    // Start countdown timer
    state.mockSecLeft = (state.mockPaper.duration_min || 45) * 60;
    updateExamTimerLabel();
    state.mockTimerHandle = setInterval(() => {
      state.mockSecLeft -= 1;
      updateExamTimerLabel();
      if (state.mockSecLeft <= 0) {
        clearInterval(state.mockTimerHandle);
        state.mockTimerHandle = null;
        const jitterMs = Math.round(Math.random() * 1400);
        showSurpassedToast([], null, 0, "Time Up — Submitting Exam", "Grading your answers securely...");
        setTimeout(() => submitActiveMock("Completed"), jitterMs);
      }
    }, 1000);

    // Real-time Voice & Video Monitor Loop (250ms cadence)
    if (state.mockMonitorLoop) clearInterval(state.mockMonitorLoop);
    state.mockMonitorLoop = setInterval(() => {
      if (!state.mockActive) return;
      const pct = measureVoiceRmsPct();
      const fill = el("live-voice-fill");
      const lbl = el("hud-voice-status");
      if (fill) fill.style.width = `${Math.max(4, pct)}%`;
      if (pct >= 28) {
        state.mockVoiceStreak += 1;
        if (lbl) lbl.textContent = "Voice Detected!";
        if (state.mockVoiceStreak >= 4 && (Date.now() - state.mockLastVoiceAlertAt) > 8000) {
          state.mockLastVoiceAlertAt = Date.now();
          state.mockVoiceStreak = 0;
          state.mockVoiceAlerts += 1;
          if (el("hud-viol-badge")) el("hud-viol-badge").textContent = `${state.mockVoiceAlerts} Voice Alert(s)`;
          sendMonitorEvent(state.mockPaper.mock_id, "VOICE_ALERT", "warn", `Sustained voice/audio detected (${pct}% level)`);
        }
      } else {
        state.mockVoiceStreak = 0;
        if (lbl) lbl.textContent = "Mic Quiet";
      }
      // Verify live camera track still active
      const vTrack = state.mockStream?.getVideoTracks?.()[0];
      if (!vTrack || vTrack.readyState !== "live") {
        if (!state.mockCamLostLogged) {
          state.mockCamLostLogged = true;
          sendMonitorEvent(state.mockPaper.mock_id, "CAMERA_LOST", "critical", "Webcam feed disconnected during exam");
        }
        if (el("hud-fs-badge")) el("hud-fs-badge").textContent = "Camera Lost!";
      } else if (state.mockCamLostLogged) {
        state.mockCamLostLogged = false;
        if (el("hud-fs-badge")) el("hud-fs-badge").textContent = document.fullscreenElement ? "Fullscreen Locked" : "Monitor Active";
      }
    }, 250);
  } catch (err) {
    if (!state.mockActive && document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    el("pm-error").textContent = err.message || "Could not start proctored exam.";
    el("pm-error").classList.remove("hidden");
  } finally {
    state._mockLaunching = false;
  }
}

function updateExamTimerLabel() {
  const s = Math.max(0, state.mockSecLeft);
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  el("me-timer").textContent = `${mm}:${ss}`;
}

function sendMonitorEvent(mockId, eventType, severity, detail) {
  fetch("/api/mocks/monitor", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1" },
    credentials: "same-origin",
    keepalive: true,
    body: JSON.stringify({ mock_id: mockId, event_type: eventType, severity, detail }),
  }).catch(() => {});
}

function switchExamSection(sec) {
  el("esec-mcq")?.classList.toggle("active", sec === "mcq");
  el("esec-pseudo")?.classList.toggle("active", sec === "pseudo");
  el("esec-code")?.classList.toggle("active", sec === "code");
  el("exam-section-mcq")?.classList.toggle("hidden", sec !== "mcq");
  el("exam-section-pseudo")?.classList.toggle("hidden", sec !== "pseudo");
  el("exam-section-code")?.classList.toggle("hidden", sec !== "code");
}

function updateExamProgress() {
  if (!state.mockPaper) return;
  const mTot = (state.mockPaper.mcqs || []).length || 20;
  const pTot = (state.mockPaper.pseudocode || []).length || 20;
  const cTot = state.mockPaper.coding_policy === "best_of_5" ? 5 : ((state.mockPaper.coding || []).length || 8);
  const mDone = Object.keys(state.mockMcqAnswers).length;
  const pDone = Object.keys(state.mockPseudoAnswers || {}).length;
  const cDone = state.mockPaper.coding.filter((c) => {
    const code = (state.mockCodingMap[c.id] || "").replace(/^#.*$/gm, "").trim();
    return code.length > 0;
  }).length;
  el("me-progress").textContent = `${mDone}/${mTot} MCQ · ${pDone}/${pTot} Pseudo · ${cDone}/${cTot} Code`;
}

function renderMockExamMcqs() {
  if (!state.mockPaper) return;
  el("exam-mcq-list").innerHTML = state.mockPaper.mcqs
    .map((m, idx) => {
      const chosen = state.mockMcqAnswers[m.id] || "";
      return `
        <div class="mcq-item" data-qid="${m.id}">
          <div class="mcq-qhead"><span>MCQ ${idx + 1} / ${state.mockPaper.mcqs.length} · Topic ${m.part}: ${esc(m.topic)}</span><span>1 Mark</span></div>
          <div class="mcq-qtext">${formatQuestionHtml(m.q)}</div>
          <div class="mcq-opts">
            ${["A", "B", "C", "D"].map((k) => `<div class="mcq-opt ${chosen === k ? "selected" : ""}" data-opt="${k}" onclick="pickExamMcq('${m.id}','${k}')"><strong>${k})</strong> <span>${esc(m.options[k])}</span></div>`).join("")}
          </div>
        </div>`;
    })
    .join("");
}

function _toggleMcqCardSelection(containerId, qid, opt) {
  const host = el(containerId);
  if (!host) return;
  const card = host.querySelector(`.mcq-item[data-qid="${qid}"]`);
  if (!card) return;
  card.querySelectorAll(".mcq-opt").forEach((n) => n.classList.toggle("selected", n.dataset.opt === opt));
}

function pickExamMcq(qid, opt) {
  state.mockMcqAnswers[qid] = opt;
  _toggleMcqCardSelection("exam-mcq-list", qid, opt);
  updateExamProgress();
}

function renderMockExamPseudos() {
  if (!state.mockPaper) return;
  const list = state.mockPaper.pseudocode || [];
  const box = el("exam-pseudo-list");
  if (!box) return;
  box.innerHTML = list
    .map((m, idx) => {
      const chosen = (state.mockPseudoAnswers || {})[m.id] || "";
      return `
        <div class="mcq-item" data-qid="${m.id}">
          <div class="mcq-qhead"><span>Pseudocode ${idx + 1} / ${list.length} · ${esc(m.topic)}</span><span>1 Mark</span></div>
          <div class="mcq-qtext">${formatQuestionHtml(m.q)}</div>
          <div class="mcq-opts">
            ${["A", "B", "C", "D"].map((k) => `<div class="mcq-opt ${chosen === k ? "selected" : ""}" data-opt="${k}" onclick="pickExamPseudo('${m.id}','${k}')"><strong>${k})</strong> <span>${esc(m.options[k])}</span></div>`).join("")}
          </div>
        </div>`;
    })
    .join("");
}

function pickExamPseudo(qid, opt) {
  state.mockPseudoAnswers[qid] = opt;
  _toggleMcqCardSelection("exam-pseudo-list", qid, opt);
  updateExamProgress();
}

function renderMockExamCodingTabs() {
  if (!state.mockPaper) return;
  el("exam-code-pills").innerHTML = state.mockPaper.coding
    .map((c, idx) => `<button type="button" class="topic-pill ${idx === state.mockActiveCodeIdx ? "active" : ""}" onclick="openExamCodingIdx(${idx})">Q${idx + 1}: ${esc(c.title)} (${c.exam_marks}m)</button>`)
    .join("");
}

function openExamCodingIdx(idx) {
  if (!state.mockPaper) return;
  const prevC = state.mockPaper.coding[state.mockActiveCodeIdx];
  if (prevC && el("exam-code-editor")) {
    state.mockCodingMap[prevC.id] = el("exam-code-editor").value;
  }
  state.mockActiveCodeIdx = idx;
  renderMockExamCodingTabs();
  const c = state.mockPaper.coding[idx];
  el("ec-meta").innerHTML = `<span class="tag">Topic ${c.part}: ${esc(c.part_title)}</span><span class="tag">${c.difficulty} · ${c.exam_marks} Marks</span>`;
  el("ec-title").textContent = c.title;
  el("ec-prompt").textContent = c.prompt;
  el("ec-input").textContent = c.input_format;
  el("ec-constraints").textContent = c.constraints || "Execution time limit: 2.5 seconds";
  el("ec-output").textContent = c.output_format;
  el("ec-samples").innerHTML = c.samples
    .map((s) => `<div class="sample-card"><div class="sample-head">${esc(s.label)}</div><div class="sample-grid"><div class="sample-col"><small>Input</small><pre>${esc(s.stdin.trim() || "(none)")}</pre></div><div class="sample-col"><small>Expected Output</small><pre>${esc(s.expected)}</pre></div></div></div>`)
    .join("");
  el("exam-code-editor").value = state.mockCodingMap[c.id] || "# start cooking here\n";
  updateExamGutter();
  const prevBtn = el("btn-exam-prev");
  const nextBtn = el("btn-exam-next");
  if (prevBtn) prevBtn.disabled = idx <= 0;
  if (nextBtn) nextBtn.textContent = idx >= state.mockPaper.coding.length - 1 ? "Submit Exam →" : "Next Q →";
  el("exam-judge-out").innerHTML = `<div class="judge-empty">$ python3 mock_solution.py — ready. Write code above and click Run Sample.</div>`;
}

function updateExamGutter() {
  const ed = el("exam-code-editor");
  const gut = el("exam-gutter");
  if (!ed || !gut) return;
  const lines = ed.value.split("\n").length;
  let nums = "";
  for (let i = 1; i <= lines; i++) nums += i + "\n";
  gut.textContent = nums;
  syncCodeHighlight(ed, "exam-code-hl");
}

function goToExamCodingDelta(delta) {
  if (!state.mockPaper) return;
  const nextIdx = state.mockActiveCodeIdx + delta;
  if (nextIdx >= state.mockPaper.coding.length) {
    submitActiveMock("Completed");
    return;
  }
  if (nextIdx >= 0 && nextIdx < state.mockPaper.coding.length) {
    openExamCodingIdx(nextIdx);
  }
}

if (el("duel-code-editor")) {
  const ded = el("duel-code-editor");
  const _syncDuel = () => {
    const curP = _activeDuel && (_activeDuel.problems || [])[_activeDuelProbIdx];
    if (curP) _duelCodeDrafts[curP.id] = ded.value;
  };
  let _skipDuelBeforeInput = false;
  ded.addEventListener("beforeinput", (e) => {
    if (_skipDuelBeforeInput) { _skipDuelBeforeInput = false; return; }
    if (e.inputType === "insertText" && e.data && e.data.length === 1 && (_VS_PAIRS[e.data] || _VS_CLOSERS.has(e.data) || e.data === ":")) {
      _handleEditorAutoPairs({ key: e.data, ctrlKey: false, metaKey: false, altKey: false, preventDefault: () => e.preventDefault() }, ded, _syncDuel);
    }
  });
  ded.addEventListener("keydown", (e) => {
    _skipDuelBeforeInput = false;
    if (_handleEditorAutoPairs(e, ded, _syncDuel)) {
      _skipDuelBeforeInput = true;
      return;
    }
    if (e.key === "Tab") {
      _handleEditorTab(e, ded, _syncDuel);
    } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      submitDuelCode();
    } else if (e.key === "Enter") {
      _handleEditorEnter(e, ded, _syncDuel);
    }
  });
}

if (el("exam-code-editor")) {
  const eed = el("exam-code-editor");
  eed.addEventListener("input", () => {
    updateExamGutter();
    if (!state.mockPaper) return;
    const c = state.mockPaper.coding[state.mockActiveCodeIdx];
    if (c) state.mockCodingMap[c.id] = eed.value;
    updateExamProgress();
  });
  eed.addEventListener("scroll", () => {
    if (el("exam-gutter")) el("exam-gutter").scrollTop = eed.scrollTop;
    const pre = el("exam-code-hl");
    if (pre) { pre.scrollTop = eed.scrollTop; pre.scrollLeft = eed.scrollLeft; }
  });
  const _syncExamCode = () => {
    if (!state.mockPaper) return;
    const c = state.mockPaper.coding[state.mockActiveCodeIdx];
    if (c) state.mockCodingMap[c.id] = eed.value;
    updateExamProgress();
  };
  let _examHlRaf = 0;
  const _refreshExamHl = () => {
    if (_examHlRaf) return;
    _examHlRaf = requestAnimationFrame(() => {
      _examHlRaf = 0;
      syncCodeHighlight(eed, "exam-code-hl");
    });
  };
  eed.addEventListener("click", _refreshExamHl);
  eed.addEventListener("keyup", _refreshExamHl);
  eed.addEventListener("select", _refreshExamHl);
  eed.addEventListener("focus", _refreshExamHl);
  eed.addEventListener("blur", _refreshExamHl);
  let _skipExamBeforeInput = false;
  eed.addEventListener("beforeinput", (e) => {
    if (_skipExamBeforeInput) { _skipExamBeforeInput = false; return; }
    if (e.inputType === "insertText" && e.data && e.data.length === 1 && (_VS_PAIRS[e.data] || _VS_CLOSERS.has(e.data) || e.data === ":")) {
      _handleEditorAutoPairs({ key: e.data, ctrlKey: false, metaKey: false, altKey: false, preventDefault: () => e.preventDefault() }, eed, () => { updateExamGutter(); _syncExamCode(); });
    }
  });
  eed.addEventListener("keydown", (e) => {
    _skipExamBeforeInput = false;
    if (_handleEditorAutoPairs(e, eed, () => { updateExamGutter(); _syncExamCode(); })) {
      _skipExamBeforeInput = true;
      return;
    }
    if (e.key === "Tab") {
      _handleEditorTab(e, eed, () => { updateExamGutter(); _syncExamCode(); });
    } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      runExamSampleCode();
    } else if (e.key === "Enter") {
      _handleEditorEnter(e, eed, () => { updateExamGutter(); _syncExamCode(); });
    }
  });
}

function resetExamCode() {
  if (!state.mockPaper) return;
  const c = state.mockPaper.coding[state.mockActiveCodeIdx];
  if (!c) return;
  el("exam-code-editor").value = "# start cooking here\n";
  state.mockCodingMap[c.id] = "# start cooking here\n";
  updateExamGutter();
  updateExamProgress();
}

function insertExamSnippet(snippet) {
  const ed = el("exam-code-editor");
  if (!ed) return;
  _applySnippetToEditor(ed, snippet);
  updateExamGutter();
  if (state.mockPaper) {
    const c = state.mockPaper.coding[state.mockActiveCodeIdx];
    if (c) state.mockCodingMap[c.id] = ed.value;
    updateExamProgress();
  }
}

async function runExamSampleCode() {
  if (!state.mockPaper || state.examJudgeBusy) return;
  const c = state.mockPaper.coding[state.mockActiveCodeIdx];
  if (!c) return;
  const code = el("exam-code-editor").value;
  state.mockCodingMap[c.id] = code;
  state.examJudgeBusy = true;
  const out = el("exam-judge-out");
  out.innerHTML = `<div class="judge-empty">Running sample cases...</div>`;
  try {
    const res = await apiWithRetry("/api/run", {
      method: "POST",
      body: JSON.stringify({ problem_id: c.id, code, mode: "sample", in_mock: true }),
    });
    const r0 = (res.results || []).find((r) => !r.passed) || (res.results || [])[0];
    const nextBtn = state.mockActiveCodeIdx < state.mockPaper.coding.length - 1
      ? `<button type="button" class="btn btn-primary btn-sm-top" onclick="goToExamCodingDelta(1)">Next Question &rarr;</button>`
      : `<button type="button" class="btn btn-primary btn-sm-top" onclick="submitActiveMock('Completed')">Submit Exam</button>`;
    out.innerHTML = `
      <div class="judge-banner ${res.accepted ? "jb-pass" : "jb-fail"}">
        <span>${res.accepted ? "Sample Passed" : "Sample Failed"} (${res.passed}/${res.total}) <span class="muted">(${res.total_runtime_ms} ms)</span></span>
        ${nextBtn}
      </div>
      ${r0 ? `<div class="tc-detail"><div class="tc-box"><small>Input</small><pre>${esc((r0.stdin || "").trim() || "(none)")}</pre></div><div class="tc-box"><small>Your Output</small><pre>${esc(r0.actual || "(empty)")}</pre></div><div class="tc-box"><small>Expected Output</small><pre>${esc(r0.expected || "")}</pre></div></div>` : ""}
      ${r0 && r0.stderr ? `<pre class="err-pre">${esc(r0.stderr)}</pre>` : ""}
    `;
  } catch (err) {
    out.innerHTML = `<pre class="err-pre">${esc(err.message)}</pre>`;
  } finally {
    setTimeout(() => { state.examJudgeBusy = false; }, 900);
  }
}

async function submitActiveMock(status = "Completed") {
  if (!state.mockActive || !state.mockPaper || state.mockSubmitting) return;
  state.mockSubmitting = true;
  const currC = state.mockPaper.coding[state.mockActiveCodeIdx];
  if (currC && el("exam-code-editor")) {
    state.mockCodingMap[currC.id] = el("exam-code-editor").value;
  }
  state.mockActive = false;
  stopProctoringStreams();
  document.body.classList.remove("exam-lock-mode");
  if (el("fs-lock-overlay")) el("fs-lock-overlay").classList.add("hidden");
  if (document.fullscreenElement && document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }

  const payload = {
    round_no: state.mockPaper.round_no,
    mcq_answers: state.mockMcqAnswers,
    pseudo_answers: state.mockPseudoAnswers,
    coding_submissions: state.mockCodingMap,
    status,
    tab_switches: state.mockTabSwitches,
    voice_alerts: state.mockVoiceAlerts,
    camera_active: true,
    mic_active: true,
  };

  const mockIdToSub = state.mockPaper.mock_id;
  try {
    sessionStorage.setItem(`pyrank_pending_mock_${mockIdToSub}`, JSON.stringify(payload));
  } catch (_) {}

  el("mock-exam-arena").classList.add("hidden");
  el("mock-exams-pane").classList.remove("hidden");

  try {
    if (state._activeFacultyStream) { try { state._activeFacultyStream.getTracks().forEach((t) => t.stop()); } catch (_) {} state._activeFacultyStream = null; }
    const submitEndpoint = state.mockPaper && state.mockPaper.is_faculty_exam ? `/api/student/exams/${encodeURIComponent(mockIdToSub)}/submit` : `/api/mocks/${encodeURIComponent(mockIdToSub)}/submit`;
    const res = await apiWithRetry(submitEndpoint, {
      method: "POST",
      body: JSON.stringify(payload),
    }, 3);
    if (state.isGuest) _recordGuestMockId(mockIdToSub);
    try { sessionStorage.removeItem(`pyrank_pending_mock_${mockIdToSub}`); } catch (_) {}
    if (state.user && typeof res.total_points === "number") {
      state.user.total_points = res.total_points;
      _syncFacultyNav(); if (el("sd-faculty-btn")) el("sd-faculty-btn").classList.toggle("hidden", !(state.user && state.user.role === "faculty")); el("nav-points").textContent = `${res.total_points} pts`;
    }
    if (res.total_score > 0 || (res.surpassed && res.surpassed.length)) {
      showSurpassedToast(res.surpassed || [], res.new_rank, res.total_score || 0);
    }
    trackGA("mock_submitted", { mock_id: mockIdToSub, score: res.total_score || 0 });
    openMockReviewModal(res);
    syncBackgroundCaches();
    await loadMocks();
  } catch (err) {
    state._pendingMockRetry = { mockId: mockIdToSub, payload };
    const isTransient = !err.status || err.status === 429 || err.status >= 500; showSurpassedToast([], null, 0, isTransient ? "High Traffic — Retrying" : "Submission Error", (err.message || "Could not submit mock exam.") + (isTransient ? " Your answers are saved locally; retrying in 3s..." : ""));
    setTimeout(() => {
      if (state._pendingMockRetry && !state.mockSubmitting) {
        retryPendingMockSubmit();
      }
    }, 3000);
  } finally {
    state.mockSubmitting = false;
  }
}

async function retryPendingMockSubmit() {
  const p = state._pendingMockRetry;
  if (!p || state.mockSubmitting) return;
  state.mockSubmitting = true;
  try {
    const res = await apiWithRetry(`/api/mocks/${encodeURIComponent(p.mockId)}/submit`, {
      method: "POST",
      body: JSON.stringify(p.payload),
    }, 3);
    state._pendingMockRetry = null;
    try { sessionStorage.removeItem(`pyrank_pending_mock_${p.mockId}`); } catch (_) {}
    if (state.user && typeof res.total_points === "number") {
      state.user.total_points = res.total_points;
      _syncFacultyNav(); if (el("sd-faculty-btn")) el("sd-faculty-btn").classList.toggle("hidden", !(state.user && state.user.role === "faculty")); el("nav-points").textContent = `${res.total_points} pts`;
    }
    openMockReviewModal(res);
    syncBackgroundCaches();
    await loadMocks();
  } catch (err) {
    showSurpassedToast([], null, 0, "Submission delayed", err.message || "Click Retake/Submit later if offline.");
  } finally {
    state.mockSubmitting = false;
  }
}

function abortMockOnTabSwitch(reason = "You switched tab!") {
  if (!state.mockActive || !state.mockPaper) return;
  const mockId = state.mockPaper.mock_id;
  const paper = state.mockPaper;
  state.mockTabSwitches += 1;
  state.mockActive = false;

  sendMonitorEvent(mockId, "TAB_SWITCH", "critical", `Aborted ${mockId}: ${reason}`);
  fetch(`/api/mocks/${encodeURIComponent(mockId)}/submit`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1" },
    credentials: "same-origin",
    keepalive: true,
    body: JSON.stringify({
      round_no: paper.round_no,
      mcq_answers: {},
      pseudo_answers: {},
      coding_submissions: {},
      status: "Terminated - Tab Switch",
      tab_switches: state.mockTabSwitches,
      voice_alerts: state.mockVoiceAlerts,
      camera_active: false,
      mic_active: false,
    }),
  }).catch(() => {});

  stopProctoringStreams();
  document.body.classList.remove("exam-lock-mode");
  if (el("fs-lock-overlay")) el("fs-lock-overlay").classList.add("hidden");
  el("mock-exam-arena").classList.add("hidden");
  el("mock-exams-pane").classList.remove("hidden");
  if (document.fullscreenElement && document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }

  navigate("prepare");
  el("exam-alert-msg").textContent = "You switched tab! Switching tabs or leaving the proctored Mock Exam window immediately returns you home.";
  el("exam-alert-banner").classList.remove("hidden");
}

async function reenterMockFullscreen() {
  try {
    if (document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen();
    }
    if (el("fs-lock-overlay")) el("fs-lock-overlay").classList.add("hidden");
  } catch (_) {}
}

document.addEventListener("visibilitychange", () => {
  if (state.mockActive && document.hidden && Date.now() > state.mockGraceUntil) {
    abortMockOnTabSwitch("You switched tab!");
  }
});

window.addEventListener("blur", () => {
  if (state.mockActive && Date.now() > state.mockGraceUntil) {
    setTimeout(() => {
      if (state.mockActive && !document.hasFocus() && Date.now() > state.mockGraceUntil) {
        abortMockOnTabSwitch("Left exam window / switched tab!");
      }
    }, 180);
  }
});

document.addEventListener("fullscreenchange", () => {
  if (state.mockActive && !document.fullscreenElement && Date.now() > state.mockGraceUntil) {
    sendMonitorEvent(state.mockPaper?.mock_id || "MOCK", "FULLSCREEN_EXIT", "warn", "Student exited fullscreen during exam");
    el("fs-lock-overlay").classList.remove("hidden");
  }
});
window.addEventListener('pagehide', stopProctoringStreams);
window.addEventListener('beforeunload', stopProctoringStreams);

// ==================== DARK MODE THEME ====================
function applyTheme(theme, persist = true) {
  const isDark = theme === "dark";
  const nextAttr = isDark ? "dark" : "light";
  const root = document.documentElement;
  root.setAttribute("data-theme", nextAttr);
  root.style.colorScheme = nextAttr;
  if (document.body) {
    document.body.setAttribute("data-theme", nextAttr);
  }
  if (persist) {
    try { localStorage.setItem("pyrank_theme", nextAttr); } catch (_) {}
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute("content", isDark ? "#050508" : "#fbfbfd");
  let metaCS = document.querySelector('meta[name="color-scheme"]');
  if (!metaCS) {
    metaCS = document.createElement("meta");
    metaCS.name = "color-scheme";
    document.head.appendChild(metaCS);
  }
  metaCS.content = isDark ? "dark" : "light";

  const moon = el("theme-icon-moon");
  const sun = el("theme-icon-sun");
  if (moon) moon.classList.toggle("hidden", isDark);
  if (sun) sun.classList.toggle("hidden", !isDark);
  const authMoon = el("auth-icon-moon");
  const authSun = el("auth-icon-sun");
  if (authMoon) authMoon.classList.toggle("hidden", isDark);
  if (authSun) authSun.classList.toggle("hidden", !isDark);

  // Also sync theme button labels/icons on Sign Up and Faculty screens
  document.querySelectorAll(".theme-toggle-btn").forEach((btn) => {
    btn.setAttribute("title", isDark ? "Switch to Light Mode" : "Switch to Dark Mode");
    btn.setAttribute("aria-label", isDark ? "Switch to Light Mode" : "Switch to Dark Mode");
    btn.setAttribute("aria-pressed", isDark ? "true" : "false");
  });

  const settingsThemeBtn = el("btn-settings-theme");
  if (settingsThemeBtn) settingsThemeBtn.textContent = isDark ? "Switch to Light Mode" : "Switch to Dark Mode";
}

function _getThemeToggleOrigin(ev) {
  let targetBtn = ev && ev.currentTarget && ev.currentTarget.getBoundingClientRect ? ev.currentTarget : null;
  if (!targetBtn && ev && ev.target && ev.target.closest) {
    targetBtn = ev.target.closest(".theme-toggle-btn");
  }
  if (!targetBtn) {
    const candidates = ["btn-auth-theme", "btn-fac-auth-theme", "btn-settings-theme"];
    for (const id of candidates) {
      const node = el(id);
      if (node && node.offsetParent !== null) { targetBtn = node; break; }
    }
  }
  if (targetBtn) {
    const r = targetBtn.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    }
  }
  return { x: Math.round((window.innerWidth || 1280) - 36), y: 36 };
}

function toggleTheme(ev) {
  const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const next = cur === "dark" ? "light" : "dark";

  if (
    state._themeFolding ||
    (document.body && document.body.classList.contains("exam-lock-mode")) ||
    (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  ) {
    if (!state._themeFolding) applyTheme(next, true);
    return;
  }

  state._themeFolding = true;

  document.querySelectorAll(".theme-toggle-btn").forEach((btn) => {
    btn.classList.remove("duo-spin");
    void btn.offsetWidth;
    btn.classList.add("duo-spin");
  });

  // Always guarantee unlock even if anything throws in a strict browser
  const unlockSafety = setTimeout(() => { state._themeFolding = false; }, 1400);

  const { x: ox, y: oy } = _getThemeToggleOrigin(ev);
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;
  const maxR = Math.ceil(Math.hypot(Math.max(ox, vw - ox), Math.max(oy, vh - oy)));
  const diam = maxR * 2;

  const oldRipple = document.getElementById("pr-theme-ripple");
  if (oldRipple) oldRipple.remove();

  // Pure GPU-composited transform:scale() + opacity (60fps silky-smooth & slow on mobile + desktop)
  const ripple = document.createElement("div");
  ripple.id = "pr-theme-ripple";
  ripple.setAttribute("aria-hidden", "true");
  ripple.style.cssText = [
    "position:fixed",
    `left:${ox}px`,
    `top:${oy}px`,
    `width:${diam}px`,
    `height:${diam}px`,
    "border-radius:50%",
    "z-index:2147483000",
    "pointer-events:none",
    "background:" + (next === "dark" ? "#050508" : "#fbfbfd"),
    "opacity:1",
    "transform:translate3d(-50%,-50%,0) scale(0)",
    "-webkit-transform:translate3d(-50%,-50%,0) scale(0)",
    "will-change:transform,opacity",
    "backface-visibility:hidden",
    "-webkit-backface-visibility:hidden",
    "transition:transform 860ms cubic-bezier(0.22,1,0.36,1),-webkit-transform 860ms cubic-bezier(0.22,1,0.36,1),opacity 440ms cubic-bezier(0.22,1,0.36,1)"
  ].join(";");
  document.body.appendChild(ripple);

  void ripple.offsetWidth;
  requestAnimationFrame(() => {
    ripple.style.transform = "translate3d(-50%,-50%,0) scale(1)";
    ripple.style.webkitTransform = "translate3d(-50%,-50%,0) scale(1)";
  });

  setTimeout(() => {
    const html = document.documentElement;
    html.classList.add("pr-theme-switching");
    try { applyTheme(next, true); } catch (_) {}
    requestAnimationFrame(() => {
      requestAnimationFrame(() => { html.classList.remove("pr-theme-switching"); });
    });
  }, 540);

  setTimeout(() => {
    ripple.style.opacity = "0";
  }, 880);

  setTimeout(() => {
    clearTimeout(unlockSafety);
    if (ripple.parentNode) ripple.parentNode.removeChild(ripple);
    state._themeFolding = false;
  }, 1340);
}
(() => {
  let saved = null;
  try { saved = typeof localStorage !== "undefined" ? localStorage.getItem("pyrank_theme") : null; } catch (_) {}
  const prefersDark = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  applyTheme(saved || (prefersDark ? "dark" : "light"), Boolean(saved));
})();

// ==================== PROFILE VIEW & AVATAR COMPRESSION ====================
function renderProfileView() {
  if (!state.user) return;
  const u = state.user;
  const fullName = (u.full_name || u.roll_no || "Student").trim();
  const initial = (fullName[0] || "S").toUpperCase();
  renderAvatarEl(el("profile-avatar-preview"), u.avatar_data, initial);
  if (el("prof-fullname")) el("prof-fullname").textContent = fullName;
  const profRollEl = el("prof-roll");
  if (profRollEl) {
    const isInternalCode = u.role === "public_student" || u.role === "google_student" || /^(PR|G)-/i.test(u.roll_no || "");
    profRollEl.textContent = isInternalCode ? "" : (u.roll_no || "");
    profRollEl.classList.toggle("hidden", isInternalCode || !u.roll_no);
  }
  if (el("prof-email")) el("prof-email").textContent = state.isGuest ? "Guest session — sign in to save progress" : (u.email || "");
  const acadParts = [canonicalCourseOrEmpty(u.course || ""), u.college].filter(Boolean);
  const acadEl = el("prof-academic-line");
  if (acadEl) {
    acadEl.textContent = acadParts.join(" · ");
    acadEl.classList.toggle("hidden", !acadParts.length);
  }
  const profRelEl = el("prof-relationship");
  if (profRelEl) {
    const rs = (u.relationship_status === "Single" || u.relationship_status === "Committed") ? u.relationship_status : "";
    profRelEl.innerHTML = rs ? _relStatusIconHtml(rs, 22) : "";
    profRelEl.classList.toggle("hidden", !rs);
  }
  const hlEl = el("prof-headline-line");
  if (hlEl) {
    hlEl.textContent = u.headline || "";
    hlEl.classList.toggle("hidden", !u.headline);
  }
  const liEl = el("prof-linkedin-link");
  if (liEl) {
    if (u.linkedin_url) { liEl.href = u.linkedin_url; liEl.classList.remove("hidden"); }
    else liEl.classList.add("hidden");
  }
  renderAvatarEl(el("profile-edit-avatar-preview"), u.avatar_data, initial);
  if (el("prof-edit-hero-name")) el("prof-edit-hero-name").textContent = fullName;
  if (el("prof-edit-hero-sub")) el("prof-edit-hero-sub").textContent = u.email || "Update your academic details";
  const editCard = el("profile-edit-card");
  if (editCard) {
    const canEdit = u.role !== "faculty" && !state.isGuest;
    editCard.classList.toggle("hidden", !canEdit);
    if (canEdit) {
      if (el("prof-edit-name")) el("prof-edit-name").value = u.full_name || "";
      if (el("prof-edit-college")) el("prof-edit-college").value = u.college || "";
      if (el("prof-edit-year")) {
        const yVal = u.year || "1st Year";
        const hid = el("prof-edit-year");
        const wrap = hid.closest(".cs-wrap");
        const opts = wrap ? Array.from(wrap.querySelectorAll(".cs-option")) : [];
        const match = opts.find((o) => o.dataset.value === yVal) || opts[0];
        const finalVal = match ? match.dataset.value : yVal;
        hid.value = finalVal;
        if (wrap) {
          opts.forEach((o) => o.classList.toggle("active", o.dataset.value === finalVal));
          const lbl = wrap.querySelector(".cs-label");
          if (lbl) lbl.textContent = match ? match.textContent : finalVal;
        }
      }
      if (el("prof-edit-course")) el("prof-edit-course").value = canonicalCourseOrEmpty(u.course || "");
      if (el("prof-edit-headline")) el("prof-edit-headline").value = u.headline || "";
      if (el("prof-edit-linkedin")) el("prof-edit-linkedin").value = u.linkedin_url || "";
      if (el("prof-edit-github")) el("prof-edit-github").value = u.github_url || "";
      if (el("prof-edit-relationship")) {
        const rsVal = (u.relationship_status === "Single" || u.relationship_status === "Committed") ? u.relationship_status : "";
        const hid = el("prof-edit-relationship");
        const wrap = hid.closest(".cs-wrap");
        const opts = wrap ? Array.from(wrap.querySelectorAll(".cs-option")) : [];
        const match = opts.find((o) => o.dataset.value === rsVal) || opts[0];
        const finalVal = match ? match.dataset.value : rsVal;
        hid.value = finalVal;
        if (wrap) {
          opts.forEach((o) => o.classList.toggle("active", o.dataset.value === finalVal));
          const lbl = wrap.querySelector(".cs-label");
          if (lbl) lbl.textContent = match ? match.textContent : "Not specified";
        }
      }
      setAccountTypeToggle(u.account_type === "personal" ? "personal" : "professional");
    }
  }
  const mfaOn = Boolean(u.mfa_enabled);
  if (el("sec-mfa-switch")) el("sec-mfa-switch").checked = mfaOn;
  [el("sec-mfa-badge"), el("sec-mfa-row-badge")].forEach((b) => {
    if (b) { b.textContent = mfaOn ? "Enabled" : "Disabled"; b.classList.toggle("tag-solved", mfaOn); }
  });
  if (el("prof-mfa-summary")) el("prof-mfa-summary").textContent = mfaOn ? "Email 2FA active on Google Sign-In" : "Email 2FA is off (opt-in)";
  if (el("prof-google-summary")) {
    const gEm = u.linked_google_email || (u.google_verified ? u.email : "");
    el("prof-google-summary").textContent = gEm ? `Connected: ${gEm}` : "Connect your personal Gmail for one-click sign-in";
  }
  const dobSet = Boolean(u.dob_set);
  el("prof-dob-unset-wrap")?.classList.toggle("hidden", dobSet);
  el("prof-dob-set-wrap")?.classList.toggle("hidden", !dobSet);
  const stEl = el("prof-dob-status");
  if (stEl) {
    stEl.textContent = dobSet ? "Saved & Locked" : "Not Set";
    stEl.classList.toggle("tag-solved", dobSet);
  }
  if (el("prof-dob-masked")) el("prof-dob-masked").textContent = u.dob_masked || "Verified & Saved";
  if (el("prof-points")) el("prof-points").textContent = `${u.total_points || 0} pts`;
  if (el("prof-badge")) el("prof-badge").textContent = u.rank_badge || "Starter";
  if (el("prof-year")) {
    const yrRaw = String(u.year || "I").trim();
    el("prof-year").textContent = /^(I|II|III|IV|V|[1-4])$/i.test(yrRaw) ? `Year ${yrRaw}` : yrRaw;
  }
  const secEl = el("prof-section");
  if (secEl) {
    const secTxt = u.semester || "";
    secEl.textContent = secTxt;
    secEl.classList.toggle("hidden", !secTxt);
  }
  const glBox = el("prof-google-link-box");
  if (glBox) {
    const isFac = u.role === "faculty";
    glBox.classList.toggle("hidden", isFac);
    if (!isFac) {
      const isPublicG = (u.role === "public_student" || u.role === "google_student") && u.google_verified;
      const linkedEm = u.linked_google_email || (isPublicG ? (u.email || "") : "");
      el("btn-glink-disconnect")?.classList.toggle("hidden", isPublicG);
      const stTag = el("prof-glink-status");
      if (stTag) {
        stTag.textContent = linkedEm ? "Connected" : "Not Connected";
        stTag.classList.toggle("tag-solved", !!linkedEm);
      }
      el("prof-glink-unset")?.classList.toggle("hidden", !!linkedEm);
      const setWrap = el("prof-glink-set");
      if (setWrap) {
        setWrap.classList.toggle("hidden", !linkedEm);
        setWrap.style.display = linkedEm ? "flex" : "none";
      }
      if (el("prof-glink-email")) el("prof-glink-email").textContent = linkedEm;
      const qp = new URLSearchParams(window.location.search || "");
      const fb = el("prof-glink-fb");
      if (qp.get("google_linked") === "1" && fb) {
        const gEmParam = qp.get("gemail") || "";
        if (gEmParam && state.user) {
          state.user.linked_google_email = gEmParam;
          if (el("prof-glink-email")) el("prof-glink-email").textContent = gEmParam;
          if (stTag) { stTag.textContent = "Connected"; stTag.classList.add("tag-solved"); }
          el("prof-glink-unset")?.classList.add("hidden");
          if (setWrap) { setWrap.classList.remove("hidden"); setWrap.style.display = "flex"; }
        }
        fb.textContent = "Google email connected! A confirmation email has been sent and one-click Google Sign-In is now active.";
        fb.className = "feedback-ok";
        try { history.replaceState(null, "", "/profile"); } catch (_) {}
      } else if (qp.get("google_error") && fb) {
        fb.textContent = decodeURIComponent(qp.get("google_error").replace(/\+/g, " "));
        fb.className = "feedback-err";
        try { history.replaceState(null, "", "/profile"); } catch (_) {}
      }
    }
  }
  renderStreakPanel("profile-streak-box", u.streak, true);
  applyTheme(document.documentElement.getAttribute("data-theme") || "light");
}

function connectGoogleAccount() {
  window.location.href = "/api/auth/google/link/start";
}

async function unlinkGoogleAccount() {
  const fb = el("prof-glink-fb");
  if (fb) fb.classList.add("hidden");
  try {
    await api("/api/profile/unlink-google", { method: "POST", body: JSON.stringify({}) });
    if (state.user) state.user.linked_google_email = "";
    renderProfileView();
    if (fb) { fb.textContent = "Google account disconnected."; fb.className = "feedback-ok"; }
  } catch (err) {
    if (fb) { fb.textContent = err.message || "Could not disconnect Google account."; fb.className = "feedback-err"; }
  }
}

function handleAvatarFilePick(ev) {
  const file = ev.target.files && ev.target.files[0];
  if (!file) return;
  const fb = el("avatar-feedback");
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = async () => {
      const size = 180;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      const minSide = Math.min(img.width, img.height);
      const sx = (img.width - minSide) / 2;
      const sy = (img.height - minSide) / 2;
      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
      let dataUrl = canvas.toDataURL("image/webp", 0.84);
      if (!dataUrl.startsWith("data:image/webp")) {
        dataUrl = canvas.toDataURL("image/jpeg", 0.85);
      }
      try {
        const res = await api("/api/profile/avatar", {
          method: "POST",
          body: JSON.stringify({ avatar_data: dataUrl }),
        });
        state.user.avatar_data = res.avatar_data;
        applyUserToHeader(state.user);
        renderProfileView();
        syncBackgroundCaches();
        fb.className = "feedback-ok";
        fb.textContent = "Profile photo updated.";
      } catch (err) {
        fb.className = "feedback-err";
        fb.textContent = err.message;
      }
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

async function removeProfileAvatar() {
  const fb = el("avatar-feedback");
  try {
    await api("/api/profile/avatar", { method: "POST", body: JSON.stringify({ avatar_data: "" }) });
    state.user.avatar_data = null;
    applyUserToHeader(state.user);
    renderProfileView();
    syncBackgroundCaches();
    fb.className = "feedback-ok";
    fb.textContent = "Profile photo removed.";
  } catch (err) {
    fb.className = "feedback-err";
    fb.textContent = err.message;
  }
}

// ==================== W3SCHOOLS-STYLE PYTHON TUTORIALS ====================
async function _loadJavaTutorialsCached() {
  if (state.javaTutorials && state.javaTutorials.length) return state.javaTutorials;
  try {
    const raw = localStorage.getItem("pyrank_java_tutorials_v5");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) {
        state.javaTutorials = parsed;
        return parsed;
      }
    }
  } catch (_) {}
  const r = await fetch("/java-tutorials.json?v=20261228java12", { credentials: "same-origin" });
  if (!r.ok) throw new Error("Could not load Java tutorials.");
  const d = await r.json();
  state.javaTutorials = d.chapters || [];
  try { localStorage.setItem("pyrank_java_tutorials_v5", JSON.stringify(state.javaTutorials)); } catch (_) {}
  return state.javaTutorials;
}
function _syncTutTrackUI() {
  const track = state.tutTrack === "dsa" ? "dsa" : (state.tutTrack === "java" ? "java" : "python");
  document.querySelectorAll("[data-tut-track]").forEach((b) => {
    const act = b.getAttribute("data-tut-track") === track;
    b.classList.toggle("active", act);
    b.setAttribute("aria-selected", act ? "true" : "false");
  });
  const headTitle = document.querySelector("#view-tutorials .tut-sb-head h3, #view-tutorials .tut-sb-head strong, #view-tutorials .tut-sb-title");
  if (headTitle) headTitle.textContent = track === "dsa" ? "DSA Topics (1–26)" : (track === "java" ? "Java Guide" : "Python Guide");
}
async function switchTutorialTrack(track, chapterId = null) {
  state.tutTrack = track === "dsa" ? "dsa" : (track === "java" ? "java" : "python");
  state.tutSearch = "";
  const sbox = el("tut-search");
  if (sbox) sbox.value = "";
  state.activeTutId = chapterId || null;
  _syncTutTrackUI();
  await loadTutorialsView(chapterId || null);
}
async function loadTutorialsView(targetId = null) {
  const track = state.tutTrack === "dsa" ? "dsa" : (state.tutTrack === "java" ? "java" : "python");
  _syncTutTrackUI();
  const sb = el("tut-sidebar-list");
  if (track === "dsa") {
    if (!state._dsaTutorials || !state._dsaTutorials.length) {
      if (sb) sb.innerHTML = '<div class="muted" style="padding:10px;font-size:12.5px;">Loading DSA tutorials...</div>';
      const sheet = await _ensureDsaSheet();
      const tierLabels = { basic: "Basic DSA (1–9)", moderate: "Moderate DSA (10–18)", advanced: "Advanced DSA (19–26)" };
      state._dsaTutorials = (sheet.modules || []).map((m) => {
        const vLangs = m.video_langs && typeof m.video_langs === "object"
          ? m.video_langs
          : (m.video ? { en: m.video } : {});
        return {
          id: `dsa-${m.id}`,
          group: tierLabels[m.tier] || "DSA",
          title: `${m.num}. ${m.title}`,
          subtitle: m.subtitle,
          simple_analogy: m.analogy || m.beginner_intro || m.subtitle,
          videos: vLangs,
          sections: [
            { heading: "1. When To Use", body: (m.when_to_use || []).join(" • ") },
            { heading: "2. How It Works", body: (m.how_it_works || []).join(" → ") },
            { heading: "3. Step-by-Step Trace", body: "Trace the state changes on a small input before coding:", code: m.dry_run || "" },
            { heading: "4. Python Template & Syntax", body: ((m.syntax_explain && m.syntax_explain.python) || m.python_syntax || []).join(" • "), code: (m.code && m.code.python) || m.python_code || "", try_code: (m.code && m.code.python) || m.python_code || "" },
            { heading: "5. Java Template & Syntax", body: ((m.syntax_explain && m.syntax_explain.java) || m.java_syntax || []).join(" • "), code: (m.code && m.code.java) || m.java_code || "" },
            { heading: "6. Key Patterns & Common Mistakes", body: `Patterns: ${(m.key_patterns || []).join(", ")}\nAvoid: ${(m.common_mistakes || []).join(" • ")}` }
          ],
          takeaways: m.notes || [],
        };
      });
    }
    state.tutorials = state._dsaTutorials;
  } else if (track === "java") {
    if (!state.javaTutorials || !state.javaTutorials.length || !state.javaTutorials.some((c) => c && c.videos)) {
      if (sb) sb.innerHTML = '<div class="muted" style="padding:10px;font-size:12.5px;">Loading Java tutorials...</div>';
      try { await _loadJavaTutorialsCached(); }
      catch (err) { el("tut-sections").innerHTML = `<pre class="err-pre">${esc(err.message)}</pre>`; return; }
    }
    state.tutorials = state.javaTutorials;
  } else {
    if (!state._pyTutorials || !state._pyTutorials.length || !state._pyTutorials.some((c) => c && c.videos)) {
      if (sb) sb.innerHTML = '<div class="muted" style="padding:10px;font-size:12.5px;">Loading tutorials...</div>';
      try {
        await _loadTutorialsCached();
        state._pyTutorials = state.tutorials;
      } catch (err) {
        el("tut-sections").innerHTML = `<pre class="err-pre">${esc(err.message)}</pre>`;
        return;
      }
    } else {
      state.tutorials = state._pyTutorials;
    }
  }
  const hasTarget = targetId && state.tutorials.some((c) => c.id === targetId);
  const desired = hasTarget ? targetId : (state.tutorials.some((c) => c.id === state.activeTutId) ? state.activeTutId : (state.tutorials[0] && state.tutorials[0].id));
  renderTutorialSidebar();
  if (desired) selectTutorialChapter(desired, false);
}

function openTutorialChapter(chapterId) {
  if (state.activeView !== "tutorials") {
    state.activeTutId = chapterId;
    navigate("tutorials");
  } else {
    selectTutorialChapter(chapterId, true);
  }
}

function onTutSearchInput(val) {
  state.tutSearch = (val || "").trim().toLowerCase();
  renderTutorialSidebar();
}

function renderTutorialSidebar() {
  const sb = el("tut-sidebar-list");
  if (!sb) return;
  const q = state.tutSearch;
  const chapters = state.tutorials.filter((ch) => {
    if (!q) return true;
    if ((ch.title || "").toLowerCase().includes(q) || (ch.group || "").toLowerCase().includes(q) || (ch.subtitle || "").toLowerCase().includes(q)) return true;
    return (ch.sections || []).some((s) => (s.heading || "").toLowerCase().includes(q) || (s.text || "").toLowerCase().includes(q));
  });
  if (!chapters.length) {
    sb.innerHTML = '<div class="muted" style="padding:10px;font-size:12.5px;">No matching tutorial topic.</div>';
    return;
  }
  let html = "";
  let lastGroup = "";
  for (const ch of chapters) {
    if (ch.group !== lastGroup) {
      html += `<div class="tut-group-lbl">${esc(ch.group)}</div>`;
      lastGroup = ch.group;
    }
    const active = ch.id === state.activeTutId ? "active" : "";
    html += `<button type="button" class="tut-sub-btn ${active}" data-id="${esc(ch.id)}" onclick="selectTutorialChapter(this.dataset.id)">${esc(ch.title)}</button>`;
  }
  sb.innerHTML = html;
}

function _tutValidYtId(vid) {
  return typeof vid === "string" && /^[A-Za-z0-9_-]{11}$/.test(vid);
}
let _tutYtFadeTimer = null;
let _tutYtPingTimer = null;
let _tutYtMsgBound = false;
function _stopTutYtPing() {
  if (_tutYtPingTimer) { clearInterval(_tutYtPingTimer); _tutYtPingTimer = null; }
}
function _setTutOverlayPlaying(isPlaying, immediate) {
  const ov = el("tut-vlang-overlay");
  if (_tutYtFadeTimer) { clearTimeout(_tutYtFadeTimer); _tutYtFadeTimer = null; }
  if (!ov) return;
  if (!isPlaying) {
    ov.classList.remove("is-playing");
    return;
  }
  if (immediate) {
    ov.classList.add("is-playing");
    const cw = ov.querySelector(".cs-wrap.open");
    if (cw) cw.classList.remove("open");
  } else {
    _tutYtFadeTimer = setTimeout(() => {
      const cur = el("tut-vlang-overlay");
      if (cur) { cur.classList.add("is-playing"); const cw = cur.querySelector(".cs-wrap.open"); if (cw) cw.classList.remove("open"); }
    }, 900);
  }
}
function _bindTutYtMessageListener() {
  if (_tutYtMsgBound) return;
  _tutYtMsgBound = true;
  window.addEventListener("message", (ev) => {
    if (ev.origin !== "https://www.youtube.com") return;
    const frame = el("tut-video-frame");
    const ifr = frame && frame.querySelector("iframe.tut-video-iframe");
    if (!ifr || ev.source !== ifr.contentWindow) return;
    let data = ev.data;
    if (typeof data === "string") {
      if (data.length > 65536) return;
      try { data = JSON.parse(data); } catch (_) { return; }
    }
    if (!data || typeof data !== "object") return;
    if (data.event === "onReady" || data.event === "initialDelivery") {
      _stopTutYtPing();
      if (data.event === "onReady") {
        try {
          ifr.contentWindow.postMessage(JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"], id: 1, channel: "widget" }), "https://www.youtube.com");
        } catch (_) {}
      }
    }
    let st = null;
    if (data.event === "onStateChange" && typeof data.info === "number") {
      st = data.info;
    } else if (data.event === "infoDelivery" && data.info && typeof data.info.playerState === "number") {
      st = data.info.playerState;
    }
    if (st === 1) {
      // Actually playing -> quietly fade out dropdown
      _setTutOverlayPlaying(true, false);
    } else if (st === 0 || st === 2 || st === -1) {
      // Ended / Paused / Unstarted -> smoothly reappear
      _setTutOverlayPlaying(false, true);
    }
  });
}
function _buildTutVideoCardHtml(ch) {
  const vids = ch && ch.videos;
  if (!vids || typeof vids !== "object") return "";
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const validKeys = ["en", "hi", "te"].filter((k) => has(vids, k) && vids[k] && _tutValidYtId(vids[k].id));
  if (!validKeys.length) return "";
  const lang = state.tutVideoLang || "en";
  const activeKey = validKeys.includes(lang) ? lang : (validKeys.includes("en") ? "en" : validKeys[0]);
  const v = vids[activeKey];
  const labels = { en: "English", hi: "Hindi", te: "Telugu" };
  const optsHtml = validKeys.map((k) =>
    `<button type="button" class="cs-option${k === activeKey ? " active" : ""}" role="option" aria-selected="${k === activeKey}" data-tut-vlang="${k}">${labels[k]}</button>`
  ).join("");
  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`;
  const thumbMax = `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/maxresdefault.jpg`;
  const thumbHq = `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg`;
  return `
    <section class="tut-video-card" id="tut-video-card" aria-label="Video Lecture">
      <div class="tut-video-stage">
        <div class="tut-video-frame" id="tut-video-frame" data-yt-id="${esc(v.id)}">
          <button type="button" class="tut-video-facade" data-tut-play="${esc(v.id)}" aria-label="Play video lecture: ${esc(v.title || ch.title || "")}">
            <img src="${thumbMax}" data-tut-fb="${thumbHq}" alt="${esc(v.title || ch.title || "")}" loading="lazy" decoding="async">
            <span class="tut-play-btn" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>
            </span>
          </button>
        </div>
        <div class="tut-vlang-overlay" id="tut-vlang-overlay">
          <div class="cs-wrap tut-vlang-cs" data-tut-cs>
            <button type="button" class="cs-trigger tut-vlang-trigger" data-tut-cs-toggle aria-haspopup="listbox" aria-expanded="false" aria-label="Lecture language">
              <span class="cs-label">${labels[activeKey]}</span>
              <svg class="cs-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
            </button>
            <div class="cs-menu tut-vlang-menu" role="listbox" aria-label="Lecture language">${optsHtml}</div>
          </div>
        </div>
      </div>
      <div class="tut-video-meta">
        <div class="tut-video-title">${esc(v.title || ch.title || "")}</div>
        <div class="tut-video-foot">
          <span class="tut-video-source">Source: <a href="${watchUrl}" target="_blank" rel="noopener noreferrer">${esc(v.channel || "YouTube Creator")}</a></span>
          <span class="tut-video-legal"><span class="tut-video-legal-sep">&middot; </span>Embedded via YouTube &middot; <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">YouTube Terms</a> &middot; <a href="/privacy" target="_blank" rel="noopener">Privacy</a> &middot; <a href="/terms#youtube-embeds" target="_blank" rel="noopener">Terms</a></span>
        </div>
      </div>
    </section>`;
}
function setTutVideoLang(lang) {
  state.tutVideoLang = (lang === "hi" || lang === "te") ? lang : "en";
  try { localStorage.setItem("pirank_tut_lang_v1", state.tutVideoLang); } catch (_) {}
  _stopTutYtPing();
  _setTutOverlayPlaying(false, true);
  const ch = state.tutorials.find((c) => c.id === state.activeTutId);
  const old = el("tut-video-card");
  if (!ch || !old) return;
  const tmp = document.createElement("div");
  tmp.innerHTML = _buildTutVideoCardHtml(ch);
  const fresh = tmp.firstElementChild;
  if (fresh) old.replaceWith(fresh);
}
function playTutVideo(vid) {
  if (!_tutValidYtId(vid)) return;
  const frame = el("tut-video-frame");
  if (!frame) return;
  _bindTutYtMessageListener();
  _stopTutYtPing();
  _setTutOverlayPlaying(false, true);
  const origin = encodeURIComponent(window.location.origin);
  const ifr = document.createElement("iframe");
  ifr.id = "tut-yt-player";
  ifr.src = `https://www.youtube.com/embed/${encodeURIComponent(vid)}?autoplay=1&rel=0&fs=1&enablejsapi=1&widgetid=1&origin=${origin}`;
  ifr.title = "Pi Rank Tutorial Video Lecture";
  ifr.setAttribute("allow", "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen");
  ifr.allowFullscreen = true;
  ifr.setAttribute("allowfullscreen", "");
  ifr.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
  ifr.className = "tut-video-iframe";
  const sendListen = () => {
    try {
      if (ifr.contentWindow) {
        ifr.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "https://www.youtube.com");
      }
    } catch (_) {}
  };
  let pings = 0;
  ifr.addEventListener("load", () => {
    sendListen();
    _tutYtPingTimer = setInterval(() => {
      pings += 1;
      if (pings > 20 || !document.body.contains(ifr)) { _stopTutYtPing(); return; }
      sendListen();
    }, 350);
  });
  frame.innerHTML = "";
  frame.appendChild(ifr);
}
function selectTutorialChapter(id, scrollTop = true) {
  _stopTutYtPing();
  _setTutOverlayPlaying(false, true);
  const idx = state.tutorials.findIndex((c) => c.id === id);
  if (idx < 0) return;
  const ch = state.tutorials[idx];
  state.activeTutId = ch.id;
  state.tutSnippets = [];

  el("tut-group-badge").textContent = ch.group || "Python Tutorial";
  el("tut-title").textContent = ch.title || "";
  el("tut-subtitle").textContent = ch.subtitle || "";
  const fmtTut = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code class="tut-ic">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  const analogyCard = el("tut-analogy-card");
  if (ch.simple_analogy) {
    analogyCard.classList.remove("hidden");
    el("tut-analogy-text").innerHTML = fmtTut(ch.simple_analogy);
  } else {
    analogyCard.classList.add("hidden");
  }

  if (!state.tutVideoLang) { try { const sl = localStorage.getItem("pirank_tut_lang_v1"); state.tutVideoLang = (sl === "hi" || sl === "te") ? sl : "en"; } catch (_) { state.tutVideoLang = "en"; } }
  const secs = ch.sections || [];
  let html = _buildTutVideoCardHtml(ch);
  if (secs.length > 1) {
    html += `<div class="tut-toc"><span class="tut-toc-lbl">In this guide</span><div class="tut-toc-links">`;
    secs.forEach((sec, si) => {
      if (sec.heading) {
        html += `<a class="tut-toc-link" href="#tut-sec-${si}" onclick="event.preventDefault(); el('tut-sec-${si}')?.scrollIntoView({behavior:'smooth',block:'start'});">${esc(sec.heading)}</a>`;
      }
    });
    html += `</div></div>`;
  }
  secs.forEach((sec, si) => {
    html += `<article class="tut-sec-card" id="tut-sec-${si}">`;
    if (sec.heading) html += `<h2 class="tut-sec-h2">${fmtTut(sec.heading)}</h2>`;
    if (sec.text) html += `<p class="tut-sec-p">${fmtTut(sec.text)}</p>`;
    if (sec.bullets && sec.bullets.length) {
      html += `<ul class="tut-bullets">${sec.bullets.map((b) => `<li>${fmtTut(b)}</li>`).join("")}</ul>`;
    }
    if (sec.table && sec.table.headers) {
      html += `<div class="tut-tbl-wrap"><table class="tut-tbl"><thead><tr>${sec.table.headers.map((h) => `<th>${fmtTut(h)}</th>`).join("")}</tr></thead><tbody>`;
      const hdrs = sec.table.headers || [];
      html += (sec.table.rows || []).map((r) => `<tr>${r.map((cell, ci) => `<td data-label="${esc(hdrs[ci] || "")}">${fmtTut(cell)}</td>`).join("")}</tr>`).join("");
      html += `</tbody></table></div>`;
    }
    if (sec.note) html += `<div class="tut-note"><strong>Note:</strong> ${fmtTut(sec.note)}</div>`;
    if (sec.code) {
      const sIdx = state.tutSnippets.length;
      state.tutSnippets.push(sec.code);
      html += `
        <div class="tut-code-card">
          <div class="tut-code-bar">
            <span>${state.tutTrack === "java" ? "Java Example" : "Python Example"}</span>
            <div class="tut-code-actions">
              <button type="button" class="tut-mini-btn" id="tut-copy-${Number(sIdx)}" data-tut-copy="${Number(sIdx)}">Copy</button>
              <button type="button" class="tut-mini-btn run" id="tut-run-${Number(sIdx)}" data-tut-run="${Number(sIdx)}">Run &#9654;</button>
            </div>
          </div>
          <pre class="tut-code-pre">${esc(sec.code)}</pre>
          <div class="tut-out-box ${sec.output ? "" : "hidden"}" id="tut-out-${sIdx}">
            <div class="tut-out-lbl">${sec.output ? "Sample Output" : "Output"}</div>
            <div id="tut-out-txt-${sIdx}">${esc(sec.output || "")}</div>
          </div>
        </div>`;
    }
    html += `</article>`;
  });
  const _tutBox = el("tut-sections");
  _tutBox.innerHTML = html;
  if (!_tutBox.dataset.delegated) {
    _tutBox.dataset.delegated = "1";
    _tutBox.addEventListener("click", (ev) => {
      const copyBtn = ev.target && ev.target.closest ? ev.target.closest("[data-tut-copy]") : null;
      if (copyBtn) { copyTutCode(Number(copyBtn.getAttribute("data-tut-copy"))); return; }
      const runBtn = ev.target && ev.target.closest ? ev.target.closest("[data-tut-run]") : null;
      if (runBtn) { runTutExample(Number(runBtn.getAttribute("data-tut-run"))); return; }
      const csToggle = ev.target && ev.target.closest ? ev.target.closest("[data-tut-cs-toggle]") : null;
      if (csToggle) {
        toggleCustomSelect(csToggle);
        const w = csToggle.closest(".cs-wrap");
        csToggle.setAttribute("aria-expanded", w && w.classList.contains("open") ? "true" : "false");
        return;
      }
      const vOpt = ev.target && ev.target.closest ? ev.target.closest("[data-tut-vlang]") : null;
      if (vOpt) { setTutVideoLang(vOpt.getAttribute("data-tut-vlang")); return; }
      const playBtn = ev.target && ev.target.closest ? ev.target.closest("[data-tut-play]") : null;
      if (playBtn) { playTutVideo(playBtn.getAttribute("data-tut-play")); }
    });
    const _swapYtThumb = (img) => {
      if (img && img.tagName === "IMG" && img.dataset && img.dataset.tutFb && img.src !== img.dataset.tutFb) {
        const fb = img.dataset.tutFb;
        img.dataset.tutFb = "";
        if (/^https:\/\/i\.ytimg\.com\/vi\/[A-Za-z0-9_-]{11}\/hqdefault\.jpg$/.test(fb)) {
          img.src = fb;
        }
      }
    };
    _tutBox.addEventListener("error", (ev) => _swapYtThumb(ev.target), true);
    _tutBox.addEventListener("load", (ev) => {
      const img = ev.target;
      if (img && img.tagName === "IMG" && img.dataset && img.dataset.tutFb && img.naturalWidth > 0 && img.naturalWidth <= 120) {
        _swapYtThumb(img);
      }
    }, true);
  }

  const hasPrev = idx > 0;
  const hasNext = idx < state.tutorials.length - 1;
  if (el("tut-prev-bot")) el("tut-prev-bot").disabled = !hasPrev;
  if (el("tut-next-bot")) el("tut-next-bot").disabled = !hasNext;
  if (el("tut-progress-lbl")) el("tut-progress-lbl").textContent = `${idx + 1} of ${state.tutorials.length}`;

  renderTutorialSidebar();
  const activeBtn = el("tut-sidebar-list")?.querySelector(".tut-sub-btn.active");
  if (activeBtn && window.innerWidth <= 900) {
    activeBtn.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  }
  if (scrollTop) window.scrollTo({ top: 0, behavior: "smooth" });
}

function goTutorialDelta(delta) {
  const idx = state.tutorials.findIndex((c) => c.id === state.activeTutId);
  if (idx < 0) return;
  const next = idx + delta;
  if (next >= 0 && next < state.tutorials.length) {
    selectTutorialChapter(state.tutorials[next].id, true);
  }
}

function copyTutCode(idx) {
  const code = state.tutSnippets[idx] || "";
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(code).catch(() => {});
  }
  const btn = el(`tut-copy-${idx}`);
  if (btn) {
    btn.textContent = "Copied!";
    setTimeout(() => { btn.textContent = "Copy"; }, 1200);
  }
}

async function runTutExample(idx) {
  const code = state.tutSnippets[idx] || "";
  const outBox = el(`tut-out-${idx}`);
  const outTxt = el(`tut-out-txt-${idx}`);
  const runBtn = el(`tut-run-${idx}`);
  if (!outBox || !outTxt) return;
  outBox.classList.remove("hidden");
  const isJava = state.tutTrack === "java";
  outBox.querySelector(".tut-out-lbl").textContent = isJava ? "Live Java Output (JDK 22)" : "Live Python Output";
  outTxt.textContent = "Running...";
  if (runBtn) runBtn.disabled = true;
  try {
    if (isJava) {
      let runCodeJava = code;
      if (!/\bstatic\s+void\s+main\s*\(/.test(runCodeJava)) {
        runCodeJava = `class Main {\n  public static void main(String[] args) {\n${runCodeJava}\n  }\n}`;
      }
      const r = await apiWithRetry("/api/multi/run", {
        method: "POST",
        body: JSON.stringify({ language: "java", code: runCodeJava, stdin: "" }),
      });
      if (!r.ok || r.compiler_error || r.stderr) {
        outTxt.textContent = r.compiler_error || r.stderr || "Execution error";
        outTxt.className = "tut-out-err";
      } else {
        outTxt.textContent = r.stdout || "(no output)";
        outTxt.className = "tut-out-ok";
      }
    } else {
      const res = await apiWithRetry("/api/tutorial/run", {
        method: "POST",
        body: JSON.stringify({ code, stdin: "" }),
      });
      const r = res.result || {};
      if (!r.ok || r.stderr) {
        outTxt.textContent = r.stderr || r.error_type || "Execution error";
        outTxt.className = "tut-out-err";
      } else {
        outTxt.textContent = r.stdout || "(no output)";
        outTxt.className = "tut-out-ok";
      }
    }
  } catch (err) {
    outTxt.textContent = err.message;
    outTxt.className = "tut-out-err";
  } finally {
    setTimeout(() => { if (runBtn) runBtn.disabled = false; }, 900);
  }
}

// ==================== UI SPOTLIGHT & NUMBER ROLL-UP EFFECTS ====================
document.addEventListener("pointermove", (e) => {
  const card = e.target.closest?.(".preset-card, .mock-card, .kpi-box");
  if (!card) return;
  const r = card.getBoundingClientRect();
  card.style.setProperty("--mx", `${(e.clientX - r.left).toFixed(1)}px`);
  card.style.setProperty("--my", `${(e.clientY - r.top).toFixed(1)}px`);
}, { passive: true });

function animateKpiNumbers(containerSelector = "#results-kpis .kpi-val") {
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  document.querySelectorAll(containerSelector).forEach((elNode) => {
    const raw = (elNode.textContent || "").trim();
    const m = raw.match(/^(\d+(?:\.\d+)?)(.*)$/);
    if (!m) return;
    const target = parseFloat(m[1]);
    const suffix = m[2] || "";
    const isFloat = m[1].includes(".");
    if (!isFinite(target) || target === 0) return;
    const dur = 460;
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      const cur = target * eased;
      elNode.textContent = (isFloat ? cur.toFixed(1) : Math.round(cur)) + suffix;
      if (p < 1) requestAnimationFrame(step);
      else elNode.textContent = raw;
    };
    requestAnimationFrame(step);
  });
}

// ==================== UI SCROLL REVEAL & READING PROGRESS ====================
let _appleObserver = null;
function observeUiReveals(selector) {
  if (typeof IntersectionObserver === "undefined") return;
  if (!_appleObserver) {
    _appleObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.remove("ui-reveal-pending");
          entry.target.classList.add("ui-reveal-in");
          _appleObserver.unobserve(entry.target);
        }
      }
    }, { threshold: 0.05, rootMargin: "0px 0px -16px 0px" });
  }
  const vh = window.innerHeight || 800;
  document.querySelectorAll(selector).forEach((node) => {
    const rect = node.getBoundingClientRect();
    if (rect.top > vh * 0.96) {
      node.classList.add("ui-reveal-pending");
      _appleObserver.observe(node);
    } else {
      node.classList.remove("ui-reveal-pending");
      node.classList.add("ui-reveal-in");
    }
  });
}

function updateTutReadProgress() {
  const bar = el("tut-read-progress");
  const fill = el("tut-read-fill");
  if (!bar || !fill || state.activeView !== "tutorials") return;
  const doc = document.documentElement;
  const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
  const ratio = Math.min(1, Math.max(0, window.scrollY / maxScroll));
  fill.style.transform = `scaleX(${ratio.toFixed(3)})`;
}

window.addEventListener("scroll", () => {
  if (state.activeView === "tutorials") updateTutReadProgress();
}, { passive: true });

// ==================== CODING STREAK, MILESTONE BADGES (10/50/100D) & DAILY CALENDAR ====================
function _getIstTodayIso(st) {
  if (st && st.today_ist) return st.today_ist;
  const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
  return nowIst.toISOString().slice(0, 10);
}

function _istTimeUntilMidnight() {
  const istMs = Date.now() + 5.5 * 3600 * 1000;
  const istNow = new Date(istMs);
  const secsPassed = istNow.getUTCHours() * 3600 + istNow.getUTCMinutes() * 60 + istNow.getUTCSeconds();
  const secsLeft = Math.max(0, 86400 - secsPassed);
  return { hours: Math.floor(secsLeft / 3600), minutes: Math.floor((secsLeft % 3600) / 60), totalHours: secsLeft / 3600 };
}

function renderHeaderStreak() {
  const pill = el("nav-streak");
  const valEl = el("nav-streak-val");
  if (!pill || !valEl || !state.user) return;
  const st = state.user.streak || {};
  const cur = Number(st.current_streak || 0);
  const doneToday = Boolean(st.submitted_today);
  const left = _istTimeUntilMidnight();
  const atRisk = cur >= 1 && !doneToday;

  valEl.textContent = `${cur}d`;
  pill.classList.toggle("active-today", doneToday);
  pill.classList.toggle("expiring-soon", atRisk && left.totalHours <= 8);
  pill.title = doneToday
    ? `Active Today · ${cur}-day coding streak (Best: ${st.longest_streak || cur}d)`
    : (atRisk
        ? `Your ${cur}-day streak expires in ${left.hours}h ${left.minutes}m (midnight IST) · Submit code today!`
        : `Current Streak: ${cur}d · Submit code today to start your streak`);

  if (atRisk && !state.user.is_guest) {
    const todayIso = _getIstTodayIso(st);
    const warnStamp = `${state.user.id || "u"}:${todayIso}`;
    let alreadyWarned = false;
    try { alreadyWarned = localStorage.getItem("pirank_streak_warn_date") === warnStamp; } catch (_) {}
    if (!alreadyWarned) {
      try { localStorage.setItem("pirank_streak_warn_date", warnStamp); } catch (_) {}
      const title = `Your ${cur}-day streak expires in ${left.hours}h ${left.minutes}m`;
      const sub = "Solve any Python problem before midnight IST to keep your streak alive.";
      if (typeof showSurpassedToast === "function") {
        showSurpassedToast([], null, 0, title, sub);
      } else if (typeof pushNotification === "function") {
        pushNotification({ title, body: sub, kind: "info" });
      }
    }
  }
}

function _lbStreakBadgesHtml(r) {
  const cur = Number(r.current_streak || 0);
  const best = Number(r.longest_streak || 0);
  if (cur > 0) {
    return `<span class="lb-streak-pill" style="display:inline-flex;align-items:center;gap:3px;" title="${cur}-day coding streak${best > cur ? ` (Best: ${best}d)` : ""}"><svg viewBox="0 0 16 16" fill="currentColor" style="width:11px;height:11px;" aria-hidden="true"><path d="M8.6 1.2c.2 1.8-.8 3-1.8 4.1-.9.9-1.5 1.7-1.5 3 0 1.6 1.2 2.7 2.7 2.7 1.6 0 2.7-1.2 2.7-2.9 0-1.3-.6-2.5-1.5-3.6-.1 1-.6 1.7-1.2 2.2.2-.9-.1-1.9-.9-2.8.4-.7.6-1.6.5-2.7z M8 15c-3.1 0-5.2-2.1-5.2-5 0-2.1 1.2-3.8 2.6-5.2 1.2-1.2 2-2.2 2.2-3.9.1-.5.7-.7 1.1-.3 2 2 4.5 4.8 4.5 8.6 0 3.3-2.3 5.8-5.2 5.8z"/></svg>${cur}d</span>`;
  }
  if (best >= 100) return `<span class="lb-milestone m100" title="100-Day Streak Badge">100d</span>`;
  if (best >= 50) return `<span class="lb-milestone m50" title="50-Day Streak Badge">50d</span>`;
  if (best >= 10) return `<span class="lb-milestone m10" title="10-Day Streak Badge">10d</span>`;
  return "";
}

function _badgeMedallionSvg(days) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="10" r="6"/><path d="M8.5 14.8L7 21l5-2.5L17 21l-1.5-6.2"/></svg>`;
}

function renderStreakPanel(targetId, st, compact = false) {
  const box = el(targetId);
  if (!box) return;
  const s = st || { current_streak: 0, longest_streak: 0, total_active_days: 0, submitted_today: false, active_dates: [], badges: {} };
  const cur = Number(s.current_streak || 0);
  const best = Number(s.longest_streak || 0);
  const totalDays = Number(s.total_active_days || 0);
  const todayIso = _getIstTodayIso(s);
  const activeSet = new Set(Array.isArray(s.active_dates) ? s.active_dates : []);
  const badges = [
    { days: 10, key: "d10", title: "10 Days", cls: "tier-10", earned: Boolean((s.badges && s.badges.d10) || best >= 10) },
    { days: 50, key: "d50", title: "50 Days", cls: "tier-50", earned: Boolean((s.badges && s.badges.d50) || best >= 50) },
    { days: 100, key: "d100", title: "100 Days", cls: "tier-100", earned: Boolean((s.badges && s.badges.d100) || best >= 100) },
  ];

  const cells = [];
  const endDt = new Date(`${todayIso}T00:00:00Z`);
  for (let i = 99; i >= 0; i--) {
    const dt = new Date(endDt.getTime() - i * 86400000);
    const iso = dt.toISOString().slice(0, 10);
    const marked = activeSet.has(iso);
    const isToday = iso === todayIso;
    cells.push(`<span class="sc-cell ${marked ? "marked" : ""} ${isToday ? "today" : ""}" title="${iso}: ${marked ? "Code submitted ✓" : "No code submitted"}"></span>`);
  }

  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="streak-head">
      <div>
        <h3 style="margin:0;">Daily Coding Streak</h3>
        <div class="muted" style="font-size:12.5px;margin-top:2px;">Submit code daily to keep your streak alive and unlock 10, 50 &amp; 100-day badges.</div>
      </div>
      <span class="streak-today-tag ${s.submitted_today ? "ok" : ""}">
        ${s.submitted_today ? "Today Marked ✓" : "Submit Code Today"}
      </span>
    </div>

    <div class="streak-stats-row">
      <div class="ss-item"><span class="ss-val">${cur}</span><span class="ss-lbl">Current Streak</span></div>
      <div class="ss-item"><span class="ss-val">${best}</span><span class="ss-lbl">Longest Streak</span></div>
      <div class="ss-item"><span class="ss-val">${totalDays}</span><span class="ss-lbl">Active Days</span></div>
    </div>

    <div class="streak-badges-grid">
      ${badges.map((b) => {
        const pct = Math.min(100, Math.round((Math.min(best, b.days) / b.days) * 100));
        return `
          <div class="streak-badge-item ${b.cls} ${b.earned ? "earned" : "locked"}">
            <div class="sbi-top">
              <span class="sbi-icon">${_badgeMedallionSvg(b.days)}</span>
              <span class="sbi-state">${b.earned ? "Earned ✓" : `${Math.min(best, b.days)}/${b.days}d`}</span>
            </div>
            <div class="sbi-title">${b.title}</div>
            <div class="bar-bg" style="margin-top:6px;"><div class="bar-fill" style="width:${pct}%"></div></div>
          </div>`;
      }).join("")}
    </div>

    <div class="streak-cal-wrap">
      <div class="sc-meta">
        <span>Last 100 Days</span>
        <span class="sc-legend"><span>Less</span><span class="sc-cell"></span><span class="sc-cell marked"></span><span>Submitted</span></span>
      </div>
      <div class="streak-cal-grid ${compact ? "compact" : ""}">
        ${cells.join("")}
      </div>
    </div>
  `;
}

// ==================== SEPARATE MOCK RESULT WINDOW & RESULTS ANALYSIS ====================
function _buildMockSuggestionAndQuote(res) {
  const total = Number(res.total_score || 0);
  const maxS = Number(res.max_score || 50) || 50;
  const pct = Math.round((total / maxS) * 100);
  const pyMcq = Number(res.python_mcq_score ?? res.mcq_score ?? 0);
  const hasPseudo = res.has_pseudo !== undefined ? Boolean(res.has_pseudo) : (Array.isArray(res.pseudo_review) && res.pseudo_review.length > 0);
  const pseudoS = Number(res.pseudo_score ?? 0);
  const codeS = Number(res.coding_score || 0);

  const quotesHigh = [
    "“Excellence is not an act, but a habit of tracing every line cleanly.”",
    "“Clean logic beats rushed typing. You thought like a Python engineer.”",
  ];
  const quotesMid = [
    "“Every bug or wrong trace you inspect today saves ten marks in the real Sem 1 exam.”",
    "“Consistency compounds: master your Collections, Arrays, Functions & Loops step by step.”",
  ];
  const quotesLow = [
    "“Every expert programmer once struggled with loops and dry runs — review each mistake and rise stronger.”",
    "“Do not fear wrong test cases; every single mistake shows you the exact concept to lock in next.”",
  ];

  let quote = quotesMid[total % quotesMid.length];
  if (pct >= 80) quote = quotesHigh[total % quotesHigh.length];
  else if (pct < 50) quote = quotesLow[total % quotesLow.length];

  const tips = [];
  if (res.status && res.status !== "Completed") {
    tips.push("Stay inside the fullscreen exam tab during the test so your score is not reset.");
  }
  const pyMax = hasPseudo ? 20 : 20;
  if (pyMcq < pyMax * 0.7) tips.push("Review Lists, Tuples, Sets, Dictionaries & Functions in the Python Guide to boost Section A MCQs.");
  if (hasPseudo && pseudoS < 7) tips.push("Dry-run loops and recursive calls with a small trace table on paper before selecting answers in Section B.");
  if (codeS < (hasPseudo ? 14 : 20)) tips.push("Practice loop conditions, array indexing, and function edge cases with Run Sample before final submission.");
  if (!tips.length) tips.push("Outstanding accuracy across every section! Try the next Hard Sem 1 Mock Exam to lock in exam speed.");

  return { quote, tip: tips.join(" ") };
}

function renderResultsMockAnalysis(res) {
  const kpiEl = el("results-mock-kpis");
  const quoteEl = el("results-mock-quote");
  const tblEl = el("results-mock-table");
  if (!kpiEl || !tblEl) return;
  const attempts = res.mock_attempts || [];
  const completed = attempts.filter((a) => a.status === "Completed");
  const best = completed.reduce((mx, a) => Math.max(mx, Number(a.total_score || 0)), 0);
  const avg = completed.length ? Math.round(completed.reduce((s, a) => s + Number(a.total_score || 0), 0) / completed.length) : 0;
  const mockPts = Number(res.mock_score || 0);

  kpiEl.innerHTML = `
    <div class="kpi-box"><div class="kpi-label">Completed Mocks</div><div class="kpi-val">${completed.length}</div><div class="muted">${attempts.length} total attempts</div></div>
    <div class="kpi-box"><div class="kpi-label">Best Mock Score</div><div class="kpi-val">${best}/100</div><div class="muted">20 MCQ + 20 Pseudo + 60 Code</div></div>
    <div class="kpi-box"><div class="kpi-label">Average Score</div><div class="kpi-val">${avg}/100</div><div class="muted">${completed.length ? Math.round((avg / 100) * 100) : 0}% accuracy</div></div>
    <div class="kpi-box"><div class="kpi-label">Mock Arena Points</div><div class="kpi-val">${mockPts}</div><div class="muted">Best score per exam</div></div>
  `;

  if (quoteEl) {
    if (attempts.length) {
      const latest = attempts[0];
      const sg = _buildMockSuggestionAndQuote({
        total_score: latest.total_score,
        max_score: latest.max_score || 50,
        python_mcq_score: Math.min(20, latest.mcq_score || 0),
        pseudo_score: Math.max(0, (latest.mcq_score || 0) - 20),
        has_pseudo: true,
        coding_score: latest.coding_score || 0,
        status: latest.status,
      });
      quoteEl.classList.remove("hidden");
      quoteEl.innerHTML = `<div class="mq-quote">${esc(sg.quote)}</div><div class="mq-tip"><strong>Suggestion:</strong> ${esc(sg.tip)}</div>`;
    } else {
      quoteEl.classList.add("hidden");
    }
  }

  tblEl.innerHTML = attempts.length
    ? `<div class="table-scroll"><table class="data-tbl"><tr><th>Exam</th><th>Level</th><th>MCQ + Pseudo</th><th>Coding</th><th>Total</th><th>Status</th><th>Analysis</th></tr>${attempts.map((a) => `<tr><td><strong>${esc(a.mock_title || a.mock_id)}</strong></td><td><span class="tag">${esc(a.difficulty || "")}</span></td><td>${a.mcq_score}/40</td><td>${a.coding_score}/60</td><td><strong>${a.total_score}/100</strong></td><td>${esc(a.status)}</td><td><button type="button" class="btn btn-secondary btn-sm-top" onclick="openStoredMockAnalysis(${Number(a.id)})">View Mistakes</button></td></tr>`).join("")}</table></div>`
    : `<p class="muted" style="margin:0;">Take a Sem 1 Mock Exam to unlock question-by-question mistake analysis and study suggestions here.</p>`;
}

async function openStoredMockAnalysis(attemptId) {
  const modal = el("mock-review-modal");
  if (modal) {
    el("mrm-title").textContent = "Loading Mock Analysis...";
    el("mrm-subtitle").textContent = "Decrypting your submission record";
    el("mrm-score-strip").innerHTML = "";
    el("mrm-quote-box").innerHTML = "";
    el("mrm-tabs").innerHTML = "";
    el("mrm-body").innerHTML = `<div class="muted" style="padding:18px;text-align:center;">Loading...</div>`;
    modal.classList.remove("hidden");
  }
  try {
    const data = await api(`/api/mocks/attempt/${Number(attemptId)}`);
    openMockReviewModal(data);
  } catch (err) {
    if (el("mrm-body")) el("mrm-body").innerHTML = `<pre class="err-pre">${esc(err.message)}</pre>`;
  }
}

function openMockReviewModal(res) {
  state.mockReviewData = res;
  const modal = el("mock-review-modal");
  if (!modal) return;

  const pyMcq = Number(res.python_mcq_score ?? res.mcq_score ?? 0);
  const hasPseudo = res.has_pseudo !== undefined ? Boolean(res.has_pseudo) : (Array.isArray(res.pseudo_review) && res.pseudo_review.length > 0);
  const pseudoS = hasPseudo ? Number(res.pseudo_score ?? 0) : null;
  const codeS = Number(res.coding_score || 0);
  const totalS = Number(res.total_score || 0);

  el("mrm-title").textContent = res.title || res.mock_id || "Mock Exam Result";
  el("mrm-subtitle").textContent = `${res.status || "Completed"}${res.submitted_at ? " · " + res.submitted_at : ""}`;

  el("mrm-score-strip").innerHTML = `
    <div class="mrm-stat"><small>Total Score</small><strong>${totalS} / ${res.max_score || 100}</strong></div>
    <div class="mrm-stat"><small>Python MCQs</small><strong>${pyMcq} / 20</strong></div>
    <div class="mrm-stat"><small>Pseudocode</small><strong>${hasPseudo ? `${pseudoS} / ${(res.pseudo_review || []).length || 20}` : "—"}</strong></div>
    <div class="mrm-stat"><small>Coding</small><strong>${codeS} / ${(res.max_score || 100) === 100 ? 60 : (hasPseudo ? 20 : 30)}</strong></div>
  `;

  const sg = _buildMockSuggestionAndQuote({ ...res, has_pseudo: hasPseudo, python_mcq_score: pyMcq, pseudo_score: pseudoS || 0 });
  el("mrm-quote-box").innerHTML = `<div class="mq-quote">${esc(sg.quote)}</div><div class="mq-tip"><strong>Study Suggestion:</strong> ${esc(sg.tip)}</div>`;

  const mcqs = res.mcq_review || [];
  const pseudos = res.pseudo_review || [];
  const codings = res.coding_review || [];
  const isBestOf5 = res.coding_policy === "best_of_5" || codings.length === 8; const isBestOf2 = res.coding_policy === "best_of_2";
  const fullBest2 = (isBestOf5 && codings.filter((c) => c.accepted).length >= 5) || (isBestOf2 && codings.filter((c) => c.accepted).length >= 2);
  const codingWrongCount = fullBest2 ? 0 : codings.filter((c) => !c.accepted).length;
  const wrongCount = mcqs.filter((x) => !x.is_correct).length + pseudos.filter((x) => !x.is_correct).length + codingWrongCount;

  state.mockReviewTab = wrongCount > 0 ? "mistakes" : "mcq";
  el("mrm-tabs").innerHTML = `
    <button type="button" class="ms-tab ${state.mockReviewTab === "mistakes" ? "active" : ""}" data-mrm-tab="mistakes" onclick="switchMockReviewTab('mistakes')">Mistakes (${wrongCount})</button>
    <button type="button" class="ms-tab ${state.mockReviewTab === "mcq" ? "active" : ""}" data-mrm-tab="mcq" onclick="switchMockReviewTab('mcq')">MCQs (${mcqs.length})</button>
    ${hasPseudo ? `<button type="button" class="ms-tab ${state.mockReviewTab === "pseudo" ? "active" : ""}" data-mrm-tab="pseudo" onclick="switchMockReviewTab('pseudo')">Pseudocode (${pseudos.length})</button>` : ""}
    <button type="button" class="ms-tab ${state.mockReviewTab === "coding" ? "active" : ""}" data-mrm-tab="coding" onclick="switchMockReviewTab('coding')">Coding (${codings.length})</button>
  `;
  renderMockReviewBody();
  modal.classList.remove("hidden");
}

function closeMockReviewModal() {
  el("mock-review-modal")?.classList.add("hidden");
}

function switchMockReviewTab(tab) {
  state.mockReviewTab = tab;
  document.querySelectorAll("#mrm-tabs .ms-tab").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-mrm-tab") === tab);
  });
  renderMockReviewBody();
}

function _renderReviewObjCard(d, label) {
  const opts = d.options || null;
  const yourTxt = d.chosen ? (opts && opts[d.chosen] ? `${d.chosen}) ${opts[d.chosen]}` : d.chosen) : "Not Answered / Skipped";
  const corrTxt = opts && opts[d.correct_ans] ? `${d.correct_ans}) ${opts[d.correct_ans]}` : d.correct_ans;
  return `
    <div class="res-card ${d.is_correct ? "res-ok" : "res-bad"}">
      <div class="mcq-qhead"><span>${esc(label)} · ${esc(d.topic || "")}</span><strong>${d.is_correct ? "Correct (+1)" : "Mistake (0)"}</strong></div>
      <div class="mcq-qtext">${formatQuestionHtml(d.q)}</div>
      <div class="mrm-ans-row">
        <span class="${d.is_correct ? "mrm-pill-ok" : "mrm-pill-bad"}">Your Answer: ${esc(yourTxt)}</span>
        <span class="mrm-pill-ok">Correct Answer: ${esc(corrTxt)}</span>
      </div>
      ${d.explanation ? `<div class="muted" style="font-size:12px;">${esc(d.explanation)}</div>` : ""}
    </div>`;
}

function _renderReviewCodeCard(cr, idx, fullBest2 = false) {
  const optExempt = fullBest2 && !cr.accepted;
  return `
    <div class="res-card ${cr.accepted || optExempt ? "res-ok" : "res-bad"}">
      <div class="mcq-qhead"><span>Coding Q${idx + 1} · ${esc(cr.id)}</span><strong>${cr.marks_earned}/${cr.marks_max} Marks</strong></div>
      <div style="font-weight:600;font-size:14px;margin-bottom:4px;">${esc(cr.title)}</div>
      <div class="mrm-ans-row">
        <span class="${cr.accepted || optExempt ? "mrm-pill-ok" : "mrm-pill-bad"}">Test Cases Passed: ${cr.passed} / ${cr.total}</span>
        <span class="tag">${cr.accepted ? "Accepted" : (optExempt ? "Optional (Best 5 Counted)" : "Needs Fix / Incomplete")}</span>
      </div>
    </div>`;
}

function renderMockReviewBody() {
  const body = el("mrm-body");
  const res = state.mockReviewData;
  if (!body || !res) return;
  const tab = state.mockReviewTab;
  const mcqs = res.mcq_review || [];
  const pseudos = res.pseudo_review || [];
  const codings = res.coding_review || [];

  if (tab === "mistakes") {
    const wrongMcq = mcqs.map((d, i) => ({ d, i })).filter((x) => !x.d.is_correct);
    const wrongPseudo = pseudos.map((d, i) => ({ d, i })).filter((x) => !x.d.is_correct);
    const isBestOf5 = res.coding_policy === "best_of_5" || codings.length === 8; const isBestOf2 = res.coding_policy === "best_of_2";
    const fullBest2 = (isBestOf5 && codings.filter((c) => c.accepted).length >= 5) || (isBestOf2 && codings.filter((c) => c.accepted).length >= 2);
    const wrongCode = fullBest2 ? [] : codings.map((c, i) => ({ c, i })).filter((x) => !x.c.accepted);
    if (!wrongMcq.length && !wrongPseudo.length && !wrongCode.length) {
      body.innerHTML = `<div class="res-card res-ok" style="text-align:center;padding:24px;"><strong>Flawless Exam — 0 Mistakes!</strong><div class="muted" style="margin-top:4px;">Every MCQ, Pseudocode, and Coding problem passed cleanly.</div></div>`;
      return;
    }
    body.innerHTML =
      wrongMcq.map((x) => _renderReviewObjCard(x.d, `MCQ ${x.i + 1}`)).join("") +
      wrongPseudo.map((x) => _renderReviewObjCard(x.d, `Pseudocode ${x.i + 1}`)).join("") +
      wrongCode.map((x) => _renderReviewCodeCard(x.c, x.i)).join("");
    return;
  }

  if (tab === "mcq") {
    body.innerHTML = mcqs.length ? mcqs.map((d, i) => _renderReviewObjCard(d, `MCQ ${i + 1}`)).join("") : `<p class="muted">No MCQ details saved for this attempt.</p>`;
    return;
  }
  if (tab === "pseudo") {
    body.innerHTML = pseudos.length ? pseudos.map((d, i) => _renderReviewObjCard(d, `Pseudocode ${i + 1}`)).join("") : `<p class="muted">No Pseudocode details in this attempt.</p>`;
    return;
  }
  const isBestOf5 = res.coding_policy === "best_of_5" || codings.length === 8; const isBestOf2 = res.coding_policy === "best_of_2";
  const fullBest2 = (isBestOf5 && codings.filter((c) => c.accepted).length >= 5) || (isBestOf2 && codings.filter((c) => c.accepted).length >= 2);
  body.innerHTML = codings.length ? codings.map((c, i) => _renderReviewCodeCard(c, i, fullBest2)).join("") : `<p class="muted">No Coding details saved for this attempt.</p>`;
}

// ==================== FACULTY PORTAL ====================
let _facLiveTimer = null;
let _facLiveOn = true;

function _syncFacultyNav() {
  const btn = el("nav-faculty-btn"); if (el("sd-faculty-btn")) el("sd-faculty-btn").classList.toggle("hidden", !(state.user && state.user.role === "faculty"));
  if (btn) btn.classList.toggle("hidden", !(state.user && state.user.role === "faculty"));
}

function toggleFacultyLive() {
  _facLiveOn = !_facLiveOn;
  if (el("fac-live-btn")) el("fac-live-btn").textContent = `Auto-Refresh: ${_facLiveOn ? "ON" : "OFF"}`;
  if (_facLiveOn && state.activeView === "faculty") loadFacultyDashboard();
}

function _renderFacultyDashboard(exams, results) {
  if (el("fac-exams-list")) {
    el("fac-exams-list").innerHTML = exams.length
      ? exams.map((e) => `<div style="padding:8px 0;border-bottom:1px solid var(--border);"><strong>${esc(e.id)}</strong> · ${esc(e.title)} <span class="muted">(${esc(e.subtitle || "")} · ${e.duration_min}m)</span></div>`).join("")
      : `<p class="muted">No faculty exams uploaded yet.</p>`;
  }
  if (el("fac-results-table")) {
    el("fac-results-table").innerHTML = results.length
      ? `<table class="lb-table"><thead><tr><th>Exam</th><th>Roll No</th><th>Name</th><th>Year</th><th>Score</th><th>Status</th><th>Time</th></tr></thead><tbody>${results.map((r) => `<tr><td>${esc(r.mock_id)}</td><td>${esc(r.roll_number)}</td><td>${esc(r.name)}</td><td>${esc(r.year)}</td><td><strong>${r.score}/${r.max_score}</strong></td><td>${esc(r.status)}</td><td>${new Date(r.submitted_at * 1000).toLocaleTimeString()}</td></tr>`).join("")}</tbody></table>`
      : `<p class="muted">No student submissions yet. Live results will appear here automatically.</p>`;
  }
}
async function loadFacultyDashboard() {
  if (!state.user || state.user.role !== "faculty") return;
  if (_facExamsCache.length || _facResultsCache.length) {
    _renderFacultyDashboard(_facExamsCache, _facResultsCache);
    if (state._facFetchedAt && (Date.now() - state._facFetchedAt) < 15000) return;
  }
  try {
    const [exRes, resData] = await Promise.all([api("/api/faculty/exams"), api("/api/faculty/results")]);
    _facExamsCache = exRes.exams || [];
    _facResultsCache = resData.results || [];
    state._facFetchedAt = Date.now();
    if (state.activeView === "faculty") _renderFacultyDashboard(_facExamsCache, _facResultsCache);
  } catch (err) {
    if (el("fac-upload-status")) el("fac-upload-status").textContent = err.message || "Failed to load faculty data.";
  }
}

async function uploadFacultyExam() {
  const inp = el("fac-exam-file");
  const statusEl = el("fac-upload-status");
  if (!inp || !inp.files || !inp.files[0]) {
    if (statusEl) statusEl.textContent = "Please select an exam document (.docx, .txt, .md, .py, .json) first.";
    return;
  }
  const file = inp.files[0];
  if (statusEl) statusEl.textContent = "Converting document to exam...";
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error("File must be 5 MB or smaller.");
        const rf = (el("fac-roll-from")?.value || "").trim();
    const rt = (el("fac-roll-to")?.value || "").trim();
    let r;
    if (file.size > 3.5 * 1024 * 1024 && typeof CompressionStream !== "undefined") {
      const ab = await file.arrayBuffer();
      const cs = new Blob([ab]).stream().pipeThrough(new CompressionStream("gzip"));
      const gzBytes = new Uint8Array(await new Response(cs).arrayBuffer());
      let bin = "";
      for (let i = 0; i < gzBytes.length; i += 8192) {
        bin += String.fromCharCode.apply(null, gzBytes.subarray(i, i + 8192));
      }
      r = await fetch("/api/faculty/upload-exam", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1" },
        body: JSON.stringify({ filename: file.name, gzip_b64: btoa(bin), roll_from: rf, roll_to: rt }),
      });
    } else {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("roll_from", rf);
      fd.append("roll_to", rt);
      r = await fetch("/api/faculty/upload-exam", { method: "POST", body: fd, credentials: "same-origin", headers: { "X-PyRank-CSRF": "1" } });
    }
    const rawTxt = await r.text().catch(() => "");
    let data = {};
    try { data = rawTxt ? JSON.parse(rawTxt) : {}; } catch (_) { data = {}; }
    if (!r.ok) throw new Error(data.error || `Upload failed (${r.status})`);
    if (statusEl) statusEl.textContent = `Published ${data.exam.id}: ${data.exam.title} (${data.exam.subtitle})`;
    inp.value = "";
    await loadFacultyDashboard();
  } catch (err) {
    if (statusEl) statusEl.textContent = "Error: " + (err.message || "Upload failed");
  }
}

setInterval(() => {
  if (_facLiveOn && state.user && state.user.role === "faculty" && state.activeView === "faculty" && document.visibilityState === "visible") {
    loadFacultyDashboard();
  }
}, 5000);
function _renderSignupTurnstile() {
  const wrap = el("turnstile-signup-wrap");
  if (!wrap) return;
  ensureTurnstileReady().then((key) => {
    if (!key) return;
    if (window.turnstile && !wrap.dataset.rendered) {
      try {
        window.__suTurnstileToken = "";
        window.__suTsWidget = window.turnstile.render("#turnstile-signup-wrap", {
          sitekey: key,
          action: "signup",
          theme: document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light",
          callback: (tok) => { window.__suTurnstileToken = tok || ""; },
          "expired-callback": () => { window.__suTurnstileToken = ""; },
        });
        wrap.dataset.rendered = "1";
      } catch (_) {}
    } else if (!window.turnstile && !wrap.dataset.rendered) {
      setTimeout(_renderSignupTurnstile, 250);
    }
  }).catch(() => {});
}
function _renderFacTurnstile() {
  const wrap = el("fac-turnstile-wrap");
  if (!wrap) return;
  ensureTurnstileReady().then((key) => {
    if (!key) return;
    wrap.classList.remove("hidden");
    if (window.turnstile && !wrap.dataset.rendered) {
      try {
        window.__facTurnstileToken = "";
        window.__facTsWidget = window.turnstile.render("#fac-turnstile-wrap", {
          sitekey: key,
          action: "login",
          appearance: "always",
          callback: (tok) => { window.__facTurnstileToken = tok; },
          "expired-callback": () => { window.__facTurnstileToken = ""; },
        });
        wrap.dataset.rendered = "1";
      } catch (_) {}
    } else if (!window.turnstile && !wrap.dataset.rendered) {
      setTimeout(_renderFacTurnstile, 250);
    }
  });
}
function _isFacultyAuthRoute() {
  return location.pathname === "/faculty" || location.pathname === "/faculty-login";
}

function _isSignupRoute() {
  return (location.pathname || "").replace(/\/+$/, "").toLowerCase() === "/signup";
}

function _showAuthRouteScreen() {
  if (_pwResetToken) {
    openPwResetLinkPanel(_pwResetToken);
    return;
  }
  if (_isFacultyAuthRoute()) {
    el("signup-screen")?.classList.add("hidden");
    openFacultyLoginPage(false);
  } else if (_isSignupRoute()) {
    openSignupPage(false);
  } else {
    el("signup-screen")?.classList.add("hidden");
    if (location.pathname !== "/login") {
      try { history.replaceState({ authRoute: "student" }, "", "/login"); } catch (_) {}
    }
    closeFacultyLoginPage(false);
  }
}

async function openSignupPage(push = true) {
  if (push && !_isSignupRoute()) {
    try { history.pushState({ authRoute: "signup" }, "", "/signup"); } catch (_) {}
  }
  el("app-shell")?.classList.add("hidden");
  el("auth-screen")?.classList.add("hidden");
  el("faculty-auth-screen")?.classList.add("hidden");
  el("signup-screen")?.classList.remove("hidden");
  el("su-error")?.classList.add("hidden");
  document.title = "Sign Up — Pi Rank";
  if (typeof _renderSignupTurnstile === "function") _renderSignupTurnstile();
  try {
    const r = await fetch("/api/auth/signup-context", { credentials: "same-origin" });
    const ctx = await r.json().catch(() => ({}));
    const pre = ctx && ctx.google_verified ? ctx.prefill : null;
    const emailInp = el("su-email");
    const nameInp = el("su-fullname");
    if (pre && pre.email) {
      if (emailInp) { emailInp.value = pre.email; emailInp.readOnly = true; }
      if (nameInp && !nameInp.value) nameInp.value = pre.full_name || "";
      el("su-google-btn-wrap")?.classList.add("hidden");
      const pill = el("su-google-pill");
      if (pill) {
        if (el("su-google-email")) el("su-google-email").textContent = pre.email;
        if (el("su-google-name")) el("su-google-name").textContent = (pre.full_name || "Google Account") + " · Verified";
        const av = el("su-google-avatar");
        if (av) {
          if (pre.avatar_url) { av.src = pre.avatar_url; av.classList.remove("hidden"); }
          else av.classList.add("hidden");
        }
        pill.classList.remove("hidden");
      }
      if (el("su-mode-badge")) { el("su-mode-badge").textContent = "Google Verified"; el("su-mode-badge").classList.remove("hidden"); }
    } else {
      if (emailInp) emailInp.readOnly = false;
      el("su-google-btn-wrap")?.classList.remove("hidden");
      el("su-google-pill")?.classList.add("hidden");
      if (el("su-mode-badge")) { el("su-mode-badge").textContent = ""; el("su-mode-badge").classList.add("hidden"); }
    }
  } catch (_) {}
}

function closeSignupPage(push = true) {
  el("signup-screen")?.classList.add("hidden");
  el("auth-screen")?.classList.remove("hidden");
  switchAuthTab("login");
  if (push) {
    try { history.pushState({ authRoute: "student" }, "", "/login"); } catch (_) {}
  }
}

async function handleSignupSubmit(e) {
  e.preventDefault();
  const errEl = el("su-error");
  if (errEl) { errEl.classList.add("hidden"); errEl.textContent = ""; }
  const btn = el("btn-signup-submit");
  if (btn) { btn.disabled = true; btn.textContent = "Creating your account..."; }
  try {
    if (el("su-age-consent") && !el("su-age-consent").checked) {
      throw new Error("Please confirm you are at least 13 years old (with parental permission if under 18) and agree to the Terms & Privacy Policy.");
    }
    const _suTs = (window.turnstile && window.__suTsWidget !== undefined ? window.turnstile.getResponse(window.__suTsWidget) : "") || window.__suTurnstileToken || "";
    const payload = {
      full_name: (el("su-fullname")?.value || "").trim(),
      email: (el("su-email")?.value || "").trim(),
      password: el("su-password")?.value || "",
      college: (el("su-college")?.value || "").trim(),
      year: el("su-year")?.value || "1st Year",
      course: normalizePirankCourse((el("su-course")?.value || "").trim()),
      headline: (el("su-headline")?.value || "").trim(),
      linkedin_url: (el("su-linkedin")?.value || "").trim(),
      github_url: (el("su-github")?.value || "").trim(),
      age_consent: !!(el("su-age-consent")?.checked),
      marketing_optin: !!(el("su-marketing-optin")?.checked),
      cf_turnstile_response: _suTs,
    };
    const r = await fetch("/api/auth/signup", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1" },
      body: JSON.stringify(payload),
    });
    const data = await r.json().catch(() => ({}));
    window.__suTurnstileToken = "";
    if (window.turnstile && window.__suTsWidget !== undefined) { try { window.turnstile.reset(window.__suTsWidget); } catch (_) {} }
    if (!r.ok) {
      throw new Error(data.error || "Could not create account.");
    }
    if (data && data.activation_required) {
      if (btn) { btn.disabled = false; btn.textContent = "Create Account →"; }
      window._pendingActivationEmail = (data.email || payload.email || "").trim().toLowerCase();
      const showGate = () => {
        el("signup-screen")?.classList.add("hidden");
        el("auth-screen")?.classList.add("hidden");
        el("app-shell")?.classList.add("hidden");
        const emNode = el("pr-act-email");
        if (emNode) emNode.textContent = window._pendingActivationEmail || "your email";
        const stNode = el("pr-act-status");
        if (stNode) {
          if (data.email_sent === false) {
            stNode.style.color = "#dc2626";
            stNode.textContent = data.message || "Could not send activation email right now. Please tap Resend Activation Email.";
            stNode.classList.remove("hidden");
          } else {
            stNode.classList.add("hidden");
          }
        }
        el("pr-activate-screen")?.classList.remove("hidden");
      };
      if (typeof window.showPiRankPOverlay === "function") {
        window.showPiRankPOverlay("Almost there", "Sending activation link", false);
        setTimeout(() => { window.hidePiRankPOverlay(0); showGate(); }, 950);
      } else {
        showGate();
      }
      return;
    }
    if (!data.user) {
      throw new Error(data.error || "Could not create account.");
    }
    state.token = data.token;
    try { localStorage.removeItem("py_token"); } catch (_) {}
    try {
      sessionStorage.setItem("pyrank_boot_v1", JSON.stringify({
        user: data.user, topics: data.topics || [], problems: data.problems || [], daily: data.daily || null, ts: Date.now()
      }));
    } catch (_) {}
    if (typeof window.showPiRankPOverlay === "function") window.showPiRankPOverlay("Welcome to Pi Rank", "Opening your workspace", true);
    el("signup-screen")?.classList.add("hidden");
    await bootstrapApp(data);
    if (typeof window.hidePiRankPOverlay === "function") window.hidePiRankPOverlay(1350);
  } catch (err) {
    if (errEl) { errEl.textContent = err.message || "Signup failed."; errEl.classList.remove("hidden"); }
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = "Create Account &amp; Enter Arena &rarr;"; }
  }
}

async function saveProfileDetails(e) {
  e.preventDefault();
  const fb = el("prof-edit-fb");
  const btn = el("btn-prof-edit-save");
  if (fb) { fb.classList.add("hidden"); fb.className = "feedback-ok hidden"; }
  if (btn) { btn.disabled = true; btn.textContent = "Saving..."; }
  try {
    const payload = {
      full_name: (el("prof-edit-name")?.value || "").trim(),
      college: (el("prof-edit-college")?.value || "").trim(),
      year: el("prof-edit-year")?.value || "1st Year",
      course: normalizePirankCourse((el("prof-edit-course")?.value || "").trim()),
      headline: (el("prof-edit-headline")?.value || "").trim(),
      linkedin_url: (el("prof-edit-linkedin")?.value || "").trim(),
      github_url: (el("prof-edit-github")?.value || "").trim(),
      relationship_status: el("prof-edit-relationship")?.value || "",
      account_type: el("prof-edit-account-type")?.value || "professional",
    };
    const res = await api("/api/profile/update", { method: "POST", body: JSON.stringify(payload) });
    if (res && res.user) {
      const prevAvatar = state.user?.avatar_data || "";
      state.user = { ...state.user, ...res.user };
      if (!state.user.avatar_data && prevAvatar) state.user.avatar_data = prevAvatar;
      applyUserToHeader(state.user);
      renderProfileView();
      state._lbStale = true;
      try {
        const bc = JSON.parse(sessionStorage.getItem("pyrank_boot_v1") || "null");
        if (bc) { bc.user = state.user; sessionStorage.setItem("pyrank_boot_v1", JSON.stringify(bc)); }
      } catch (_) {}
    }
    if (fb) { fb.textContent = "Profile details updated successfully!"; fb.className = "feedback-ok"; }
  } catch (err) {
    if (fb) { fb.textContent = err.message || "Could not update profile."; fb.className = "feedback-err"; }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Save Profile Changes"; }
  }
}

function openFacultyLoginPage(push = true) {
  if (push && !_isFacultyAuthRoute()) {
    try { history.pushState({ authRoute: "faculty" }, "", "/faculty"); } catch (_) {}
  }
  if (el("auth-screen")) el("auth-screen").classList.add("hidden");
  if (el("faculty-auth-screen")) el("faculty-auth-screen").classList.remove("hidden");
  if (el("fac-login-error")) el("fac-login-error").classList.add("hidden");
  _renderFacTurnstile();
}

function closeFacultyLoginPage(push = true) {
  if (push && location.pathname !== "/login") {
    try { history.pushState({ authRoute: "student" }, "", "/login"); } catch (_) {}
  }
  if (el("faculty-auth-screen")) el("faculty-auth-screen").classList.add("hidden");
  if (el("auth-screen")) el("auth-screen").classList.remove("hidden");
}

window.addEventListener("popstate", () => {
  if (!state.user) {
    _showAuthRouteScreen();
  } else {
    const _v = _initialViewFromPath();
    navigate(_v, false);
    if (_v === "prepare") {
      if (state.prepLang === "python" || state.prepLang === "java") selectPrepareLanguage(state.prepLang);
      else showPrepareLangStage();
    }
  }
});

function setFacAuthLoading(on, title = "Signing in", sub = "Verifying faculty credentials") {
  const scr = el("faculty-auth-screen");
  const box = el("fac-auth-loading");
  if (!box) return;
  if (on) {
    if (el("fac-auth-load-title")) el("fac-auth-load-title").textContent = title;
    if (el("fac-auth-load-sub")) el("fac-auth-load-sub").textContent = sub;
    scr && scr.classList.add("authenticating");
    box.classList.remove("hidden");
  } else {
    scr && scr.classList.remove("authenticating");
    box.classList.add("hidden");
  }
}
async function handleFacultyLogin(e) {
  e.preventDefault();
  const errEl = el("fac-login-error");
  if (errEl) errEl.classList.add("hidden");
  const identifier = (el("fac-login-id")?.value || "").trim();
  const password = el("fac-login-pw")?.value || "";
  setFacAuthLoading(true, "Signing in", "Verifying faculty credentials");
  try {
    const res = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ identifier, password, cf_turnstile_response: ((window.turnstile && window.__facTsWidget !== undefined) ? window.turnstile.getResponse(window.__facTsWidget) : "") || window.__facTurnstileToken || "" }),
    });
    if (!res.user || res.user.role !== "faculty") {
      throw new Error("This login is restricted to faculty accounts.");
    }
    state.user = res.user;
    if (res.token) {
      state.token = res.token;
      try { localStorage.removeItem("py_token"); } catch (_) {}
    }
    try { sessionStorage.removeItem("pyrank_boot_v1"); localStorage.removeItem("pyrank_boot_v1"); } catch (_) {}
    if (el("faculty-auth-screen")) el("faculty-auth-screen").classList.add("hidden");
    _syncFacultyNav();
    window.__facTurnstileToken = ""; if (window.turnstile && window.__facTsWidget !== undefined) { try { window.turnstile.reset(window.__facTsWidget); } catch (_) {} }
    setFacAuthLoading(true, "Welcome, " + (res.user.full_name || "Faculty"), "Opening faculty workspace");
    await bootstrapApp(res);
    setFacAuthLoading(false);
    _syncFacultyNav();
    navigate("faculty");
  } catch (err) {
    setFacAuthLoading(false);
    if (errEl) {
      errEl.textContent = err.message || "Faculty sign in failed."; if (err.status !== 403 && window.turnstile && window.__facTsWidget !== undefined) { try { window.turnstile.reset(window.__facTsWidget); window.__facTurnstileToken = ""; } catch (_) {} }
      errEl.classList.remove("hidden");
    }
  }
}
let _studentExamsCache = [];
function _renderStudentExamsGrid(grid, list) {
  if (!list.length) {
    grid.innerHTML = `<div class="card-panel"><p class="muted">No faculty exams assigned to your roll number yet.</p></div>`;
    return;
  }
  grid.innerHTML = list.map((ex) => `
      <div class="mock-card">
        <div>
          <div class="mock-top">
            <span class="badge">${esc(ex.id)}</span>
            <span class="muted" style="font-size:12px;">${ex.duration_min} mins · Camera &amp; Mic Required</span>
          </div>
          <h3>${esc(ex.title)}</h3>
          <div class="muted" style="font-size:12px;margin-top:4px;">${esc(ex.subtitle || "")}</div>
          ${(ex.roll_from || ex.roll_to) ? `<div class="muted" style="font-size:11.5px;margin-top:4px;">Roll Range: ${esc(ex.roll_from || "Start")} &rarr; ${esc(ex.roll_to || "End")}</div>` : ""}
        </div>
        <div class="mock-actions">
          <button type="button" class="btn btn-primary btn-sm-top" style="flex:1;" data-id="${esc(ex.id)}" onclick="startProctoredFacultyExam(this.dataset.id)">Start Exam (Camera &amp; Mic)</button>
        </div>
      </div>
    `).join("");
}
async function loadStudentExams() {
  const grid = el("student-exams-grid");
  const errEl = el("student-exam-error");
  if (errEl) errEl.classList.add("hidden");
  if (!grid) return;
  let hasCached = _studentExamsCache.length > 0 || (state._examsFetchedAt || 0) > 0;
  if (!hasCached) {
    try {
      const ce = JSON.parse(sessionStorage.getItem("pyrank_exams_v1") || "null");
      if (ce && Array.isArray(ce.exams)) {
        _studentExamsCache = ce.exams;
        state._examsFetchedAt = ce.ts || 0;
        hasCached = true;
      }
    } catch (_) {}
  }
  if (hasCached) {
    _renderStudentExamsGrid(grid, _studentExamsCache);
    if (state._examsFetchedAt && (Date.now() - state._examsFetchedAt) < 30000) return;
  } else {
    grid.innerHTML = `<div class="judge-empty">Loading assigned exams...</div>`;
  }
  try {
    const res = await api("/api/student/exams");
    _studentExamsCache = res.exams || [];
    state._examsFetchedAt = Date.now();
    try { sessionStorage.setItem("pyrank_exams_v1", JSON.stringify({ exams: _studentExamsCache, ts: state._examsFetchedAt })); } catch (_) {}
    if (state.activeView === "assessments") _renderStudentExamsGrid(grid, _studentExamsCache);
  } catch (err) {
    if (!hasCached) grid.innerHTML = "";
    if (!hasCached && errEl) { errEl.textContent = err.message || "Failed to load exams."; errEl.classList.remove("hidden"); }
  }
}

async function startProctoredFacultyExam(examId) {
  const errEl = el("student-exam-error");
  if (errEl) errEl.classList.add("hidden");
  const ex = _studentExamsCache.find((x) => x.id === examId);
  if (!ex) return;
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Camera & Microphone API unavailable (requires HTTPS).");
    }
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    if (!stream.getVideoTracks().length || !stream.getAudioTracks().length) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error("Both Camera and Microphone must be enabled to start this exam.");
    }
    state._activeFacultyStream = stream;
    state.mockPaper = { ...ex, mock_id: ex.id, is_faculty_exam: true, mcqs: ex.mcqs || [], pseudocode: ex.pseudocode || [], coding: ex.coding || [] };
    state.mockMcqAnswers = {};
    state.mockPseudoAnswers = {};
    state.mockCodingMap = {};
    state.mockPaper.coding.forEach((c) => { state.mockCodingMap[c.id] = "# start cooking here\n"; });
    state.mockActiveCodeIdx = 0;
    state.mockActive = true;
    state.mockSubmitting = false;
    state.mockSecLeft = (Number(ex.duration_min) || 45) * 60;
    if (state.mockTimerHandle) clearInterval(state.mockTimerHandle);
    updateExamTimerLabel();
    state.mockTimerHandle = setInterval(() => {
      if (!state.mockActive) return;
      state.mockSecLeft -= 1;
      updateExamTimerLabel();
      if (state.mockSecLeft <= 0) {
        clearInterval(state.mockTimerHandle);
        state.mockTimerHandle = null;
        submitActiveMock("Completed");
      }
    }, 1000);
    navigate("mock");
    if (el("mock-exams-pane")) el("mock-exams-pane").classList.add("hidden");
    if (el("mock-exam-arena")) el("mock-exam-arena").classList.remove("hidden");
    if (el("me-title")) el("me-title").textContent = ex.title;
    if (el("esec-mcq")) el("esec-mcq").textContent = `Section A: ${state.mockPaper.mcqs.length} MCQs`;
    if (el("esec-pseudo")) el("esec-pseudo").textContent = `Section B: ${state.mockPaper.pseudocode.length} Pseudocode`;
    if (el("esec-code")) el("esec-code").textContent = `Section C: ${state.mockPaper.coding.length} Coding Qs`;
    renderMockExamMcqs();
    renderMockExamPseudos();
    if (state.mockPaper.coding.length) {
      renderMockExamCodingTabs();
      openExamCodingIdx(0);
    } else if (el("exam-code-pills")) {
      el("exam-code-pills").innerHTML = `<span class="muted">No coding questions in this assessment.</span>`;
    }
    updateExamProgress();
    const firstSec = state.mockPaper.mcqs.length ? "mcq" : (state.mockPaper.pseudocode.length ? "pseudo" : "code");
    switchExamSection(firstSec);
  } catch (err) {
    if (errEl) {
      errEl.textContent = "Camera & Microphone access required: " + (err.message || "Permission denied.");
      errEl.classList.remove("hidden");
    }
  }
}
async function createFacultyExamManual() {
  const title = (el("fac-man-title")?.value || "").trim() || "Faculty Programming Exam";
  const dur = parseInt(el("fac-man-dur")?.value || "45", 10) || 45;
  const roll_from = (el("fac-man-from")?.value || "").trim();
  const roll_to = (el("fac-man-to")?.value || "").trim();
  const body = (el("fac-man-body")?.value || "").trim();
  const statusEl = el("fac-man-status");
  if (!body) {
    if (statusEl) statusEl.textContent = "Please enter at least one question.";
    return;
  }
  if (statusEl) statusEl.textContent = "Creating & publishing exam...";
  try {
    const content = `Title: ${title}\nDuration: ${dur}\n${body}`;
    const res = await api("/api/faculty/upload-exam", {
      method: "POST",
      body: JSON.stringify({ filename: title + ".txt", content, roll_from, roll_to }),
    });
    if (statusEl) statusEl.textContent = `Published ${res.exam.id}: ${res.exam.title} (${res.exam.subtitle})`;
    if (el("fac-man-body")) el("fac-man-body").value = "";
    await loadFacultyDashboard();
  } catch (err) {
    if (statusEl) statusEl.textContent = "Error: " + (err.message || "Failed to create exam.");
  }
}
// ==================== FACULTY STUDIO ENHANCED CONTROLS ====================
let _facPreviewExam = null;

function switchFacultyTab(tab) {
  ["author", "published", "results"].forEach((t) => {
    el(`ftab-${t}`)?.classList.toggle("active", t === tab);
    el(`fpane-${t}`)?.classList.toggle("hidden", t !== tab);
  });
  if (tab === "published" || tab === "results") loadFacultyDashboard();
}

function handleFacultyFileSelect(file) {
  if (!file) return;
  if (el("fac-file-label")) {
    el("fac-file-label").textContent = `${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB)`;
  }
}

function handleFacultyFileDrop(ev) {
  ev.preventDefault();
  el("fac-dropzone")?.classList.remove("drag-over");
  const file = ev.dataTransfer?.files?.[0];
  const inp = el("fac-exam-file");
  if (file && inp) {
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      inp.files = dt.files;
    } catch (_) {}
    handleFacultyFileSelect(file);
  }
}

function _renderFacultyBlueprintPreview(ex) {
  _facPreviewExam = ex;
  const card = el("fac-preview-card");
  if (!card) return;
  if (el("fac-prev-title")) el("fac-prev-title").textContent = `${ex.title} (${ex.exam_type || "Assessment"})`;
  if (el("fac-prev-meta")) {
    const rr = (ex.roll_from || ex.roll_to) ? ` · Roll Range: ${ex.roll_from || "Start"} → ${ex.roll_to || "End"}` : " · All Students";
    el("fac-prev-meta").textContent = `${ex.subtitle || ""} · ${ex.duration_min} mins${rr}`;
  }
  const parts = [];
  (ex.mcqs || []).forEach((q, i) => {
    const opts = q.options || {};
    parts.push(`
      <div class="fac-prev-q">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <strong>MCQ ${i + 1}</strong>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <label style="font-size:11.5px;color:var(--muted);">Marks: <input type="number" min="1" max="50" value="${q.marks || 1}" class="fac-select" style="width:54px;padding:2px 6px;font-size:12px;" onchange="setPreviewMarks('mcqs', ${i}, this.value)" /></label>
            <span class="tag tag-solved">Answer: ${esc(q.ans)}</span>
            <select class="fac-select" style="padding:3px 8px;font-size:12px;" onchange="setPreviewAnswer('mcqs', ${i}, this.value)">
              ${["A","B","C","D"].map((k) => `<option value="${k}" ${q.ans === k ? "selected" : ""}>Key: ${k}</option>`).join("")}
            </select>
          </div>
        </div>
        <div>${formatQuestionHtml(q.q)}</div>
        <div class="fac-prev-opts">
          ${["A","B","C","D"].map((k) => `<div class="fac-prev-opt ${q.ans === k ? "correct" : ""}"><strong>${k})</strong> ${esc(opts[k] || "")}</div>`).join("")}
        </div>
        ${q.explanation ? `<div class="muted" style="font-size:11.5px;margin-top:6px;">${esc(q.explanation)}</div>` : ""}
      </div>`);
  });
  (ex.pseudocode || []).forEach((q, i) => {
    const opts = q.options || {};
    parts.push(`
      <div class="fac-prev-q">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <strong>Pseudocode ${i + 1}</strong>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <label style="font-size:11.5px;color:var(--muted);">Marks: <input type="number" min="1" max="50" value="${q.marks || 1}" class="fac-select" style="width:54px;padding:2px 6px;font-size:12px;" onchange="setPreviewMarks('pseudocode', ${i}, this.value)" /></label>
            <span class="tag tag-solved">Answer: ${esc(q.ans)}</span>
            <select class="fac-select" style="padding:3px 8px;font-size:12px;" onchange="setPreviewAnswer('pseudocode', ${i}, this.value)">
              ${["A","B","C","D"].map((k) => `<option value="${k}" ${q.ans === k ? "selected" : ""}>Key: ${k}</option>`).join("")}
            </select>
          </div>
        </div>
        <div>${formatQuestionHtml(q.q)}</div>
        <div class="fac-prev-opts">
          ${["A","B","C","D"].map((k) => `<div class="fac-prev-opt ${q.ans === k ? "correct" : ""}"><strong>${k})</strong> ${esc(opts[k] || "")}</div>`).join("")}
        </div>
      </div>`);
  });
  (ex.coding || []).forEach((c, i) => {
    const s0 = (c.samples || [])[0] || { stdin: "", expected: "" };
    parts.push(`
      <div class="fac-prev-q">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
          <strong>Coding Q${i + 1}: ${esc(c.title)}</strong>
          <label style="font-size:11.5px;color:var(--muted);">Marks: <input type="number" min="1" max="100" value="${c.exam_marks || 10}" class="fac-select" style="width:58px;padding:2px 6px;font-size:12px;" onchange="setPreviewMarks('coding', ${i}, this.value)" /></label>
        </div>
        <div style="white-space:pre-wrap;font-size:13px;">${esc(c.prompt || "")}</div>
        <div class="fac-prev-opts" style="margin-top:8px;">
          <div class="fac-prev-opt"><strong>Sample Input:</strong> ${esc(s0.stdin || "(none)")}</div>
          <div class="fac-prev-opt correct"><strong>Expected Output:</strong> ${esc(s0.expected || "(auto/custom)")}</div>
        </div>
      </div>`);
  });
  if (el("fac-prev-body")) el("fac-prev-body").innerHTML = parts.join("") || `<p class="muted">No questions extracted.</p>`;
  card.classList.remove("hidden");
  card.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function setPreviewAnswer(secKey, idx, newAns) {
  if (!_facPreviewExam || !_facPreviewExam[secKey] || !_facPreviewExam[secKey][idx]) return;
  _facPreviewExam[secKey][idx].ans = newAns;
  _renderFacultyBlueprintPreview(_facPreviewExam);
}

function setPreviewMarks(secKey, idx, rawVal) {
  if (!_facPreviewExam || !_facPreviewExam[secKey] || !_facPreviewExam[secKey][idx]) return;
  const val = Math.max(1, Math.min(100, parseInt(rawVal || "1", 10) || 1));
  if (secKey === "coding") _facPreviewExam[secKey][idx].exam_marks = val;
  else _facPreviewExam[secKey][idx].marks = val;
  const mSum = (_facPreviewExam.mcqs || []).reduce((a, q) => a + (parseInt(q.marks, 10) || 1), 0);
  const pSum = (_facPreviewExam.pseudocode || []).reduce((a, q) => a + (parseInt(q.marks, 10) || 1), 0);
  const cSum = (_facPreviewExam.coding || []).reduce((a, c) => a + (parseInt(c.exam_marks, 10) || 10), 0);
  _facPreviewExam.total_marks = mSum + pSum + cSum;
  _facPreviewExam.subtitle = `${_facPreviewExam.exam_type || "Assessment"} · ${(_facPreviewExam.mcqs || []).length} MCQ · ${(_facPreviewExam.pseudocode || []).length} Pseudo · ${(_facPreviewExam.coding || []).length} Code · ${_facPreviewExam.total_marks} Marks`;
  _renderFacultyBlueprintPreview(_facPreviewExam);
}

async function previewFacultyDocument() {
  const inp = el("fac-exam-file");
  const statusEl = el("fac-upload-status");
  if (!inp || !inp.files || !inp.files[0]) {
    if (statusEl) statusEl.textContent = "Please choose a document first.";
    return;
  }
  const file = inp.files[0];
  if (statusEl) statusEl.textContent = "Analyzing document & auto-verifying answers...";
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error("File must be 5 MB or smaller.");
        const fd = new FormData();
    fd.append("file", file);
    fd.append("roll_from", (el("fac-roll-from")?.value || "").trim());
    fd.append("roll_to", (el("fac-roll-to")?.value || "").trim());
    const r = await fetch("/api/faculty/preview-exam", {
      method: "POST",
      body: fd,
      credentials: "same-origin",
      headers: { "X-PyRank-CSRF": "1" },
    });
    const rawTxt = await r.text().catch(() => "");
    let data = {};
    try { data = rawTxt ? JSON.parse(rawTxt) : {}; } catch (_) {}
    if (!r.ok) throw new Error(data.error || `Preview failed (${r.status})`);
    if (statusEl) statusEl.textContent = `Parsed ${data.exam.exam_type}: ${data.exam.mcqs.length} MCQ, ${data.exam.pseudocode.length} Pseudo, ${data.exam.coding.length} Code. Review below & click Publish.`;
    _renderFacultyBlueprintPreview(data.exam);
  } catch (err) {
    if (statusEl) statusEl.textContent = "Error: " + (err.message || "Preview failed");
  }
}

async function previewFacultyManual() {
  const title = (el("fac-man-title")?.value || "").trim() || "Faculty Python Assessment";
  const dur = parseInt(el("fac-man-dur")?.value || "45", 10) || 45;
  const roll_from = (el("fac-man-from")?.value || "").trim();
  const roll_to = (el("fac-man-to")?.value || "").trim();
  const body = (el("fac-man-body")?.value || "").trim();
  const statusEl = el("fac-man-status");
  if (!body) {
    if (statusEl) statusEl.textContent = "Please enter questions first.";
    return;
  }
  if (statusEl) statusEl.textContent = "Parsing blueprint & verifying answers...";
  try {
    const content = `Title: ${title}\nDuration: ${dur}\n${body}`;
    const res = await api("/api/faculty/preview-exam", {
      method: "POST",
      body: JSON.stringify({ filename: title + ".txt", content, roll_from, roll_to }),
    });
    if (statusEl) statusEl.textContent = `Blueprint ready (${res.exam.subtitle}). Review below & click Publish.`;
    _renderFacultyBlueprintPreview(res.exam);
  } catch (err) {
    if (statusEl) statusEl.textContent = "Error: " + (err.message || "Preview failed");
  }
}

async function publishPreviewedFacultyExam() {
  if (!_facPreviewExam) return;
  try {
    const res = await api("/api/faculty/publish-exam", {
      method: "POST",
      body: JSON.stringify({ exam: _facPreviewExam }),
    });
    el("fac-preview-card")?.classList.add("hidden");
    _facPreviewExam = null;
    if (el("fac-upload-status")) el("fac-upload-status").textContent = `Published ${res.exam.id} to Student Assessments!`;
    if (el("fac-man-status")) el("fac-man-status").textContent = `Published ${res.exam.id} to Student Assessments!`;
    await loadFacultyDashboard();
    switchFacultyTab("published");
  } catch (err) {
    showSurpassedToast([], null, 0, "Publish Error", err.message || "Could not publish assessment.");
  }
}

async function toggleFacultyExamStatus(examId) {
  try {
    await api(`/api/faculty/exams/${encodeURIComponent(examId)}/toggle`, { method: "POST", body: "{}" });
    await loadFacultyDashboard();
  } catch (err) {
    showSurpassedToast([], null, 0, "Update Failed", err.message || "Could not toggle status.");
  }
}

async function deleteFacultyExamById(examId) {
  if (!confirm(`Delete assessment ${examId}?`)) return;
  try {
    await api(`/api/faculty/exams/${encodeURIComponent(examId)}`, { method: "DELETE" });
    await loadFacultyDashboard();
  } catch (err) {
    showSurpassedToast([], null, 0, "Delete Failed", err.message || "Could not delete assessment.");
  }
}

function renderFacultyResultsTable() {
  const filterId = el("fac-res-filter")?.value || "";
  const rows = filterId ? _facResultsCache.filter((r) => r.mock_id === filterId) : _facResultsCache;
  if (!el("fac-results-table")) return;
  el("fac-results-table").innerHTML = rows.length
    ? `<table class="data-tbl"><thead><tr><th>Exam</th><th>Roll No</th><th>Name</th><th>Year</th><th>Score</th><th>Status</th><th>Time</th></tr></thead><tbody>${rows.map((r) => `<tr><td><strong>${esc(r.mock_id)}</strong></td><td>${esc(r.roll_number)}</td><td>${esc(r.name)}</td><td>${esc(r.year)}</td><td><strong>${r.score}/${r.max_score}</strong></td><td><span class="tag tag-solved">${esc(r.status)}</span></td><td class="muted">${new Date(r.submitted_at * 1000).toLocaleTimeString()}</td></tr>`).join("")}</tbody></table>`
    : `<p class="muted">No student submissions yet. Live results will appear here automatically as students submit.</p>`;
}

function exportFacultyResultsCsv() {
  const filterId = el("fac-res-filter")?.value || "";
  const rows = filterId ? _facResultsCache.filter((r) => r.mock_id === filterId) : _facResultsCache;
  if (!rows.length) {
    showSurpassedToast([], null, 0, "No Results", "No student submissions to export yet.");
    return;
  }
  const csv = ["Exam,Roll No,Name,Year,Score,Max Score,Status,Submitted At"]
    .concat(rows.map((r) => [r.mock_id, r.roll_number, `"${String(r.name || "").replace(/"/g, '""')}"`, r.year, r.score, r.max_score, r.status, new Date(r.submitted_at * 1000).toISOString()].join(",")))
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `pirank-results-${filterId || "all"}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function openGoogle2faPanel() {
  el("app-shell")?.classList.add("hidden");
  el("signup-screen")?.classList.add("hidden");
  el("faculty-auth-screen")?.classList.add("hidden");
  el("auth-screen")?.classList.remove("hidden");
  el("login-form")?.classList.add("hidden");
  el("password-form")?.classList.add("hidden");
  el("google-2fa-panel")?.classList.remove("hidden");
  el("g2fa-err")?.classList.add("hidden");
  el("g2fa-ok")?.classList.add("hidden");
  try {
    const r = await fetch("/api/auth/2fa/status", { credentials: "same-origin" });
    const d = await r.json().catch(() => ({}));
    if (!d || !d.active) {
      cancelGoogle2fa();
      return;
    }
    if (el("g2fa-email")) el("g2fa-email").textContent = d.masked_email || "your email";
    el("g2fa-code")?.focus();
  } catch (_) {}
}

function cancelGoogle2fa() {
  el("google-2fa-panel")?.classList.add("hidden");
  switchAuthTab("login");
  try { history.replaceState(null, "", "/login"); } catch (_) {}
}

async function submitGoogle2fa(e) {
  e.preventDefault();
  const errEl = el("g2fa-err");
  const okEl = el("g2fa-ok");
  const btn = el("btn-g2fa-verify");
  if (errEl) errEl.classList.add("hidden");
  if (okEl) okEl.classList.add("hidden");
  if (btn) { btn.disabled = true; btn.textContent = "Verifying..."; }
  try {
    const code = (el("g2fa-code")?.value || "").trim();
    const r = await fetch("/api/auth/2fa/verify", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1" },
      body: JSON.stringify({ code }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.user) throw new Error(data.error || "Invalid verification code.");
    state.token = data.token;
    try { localStorage.removeItem("py_token"); } catch (_) {}
    try {
      sessionStorage.setItem("pyrank_boot_v1", JSON.stringify({
        user: data.user, topics: data.topics || [], problems: data.problems || [], daily: data.daily || null, ts: Date.now()
      }));
    } catch (_) {}
    el("google-2fa-panel")?.classList.add("hidden");
    try { history.replaceState(null, "", "/problems"); } catch (_) {}
    await bootstrapApp(data);
  } catch (err) {
    if (errEl) { errEl.textContent = err.message || "Verification failed."; errEl.classList.remove("hidden"); }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Verify & Sign In"; }
  }
}

async function resendGoogle2fa() {
  const errEl = el("g2fa-err");
  const okEl = el("g2fa-ok");
  if (errEl) errEl.classList.add("hidden");
  if (okEl) okEl.classList.add("hidden");
  try {
    const r = await fetch("/api/auth/2fa/resend", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1" },
      body: JSON.stringify({}),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "Could not resend code.");
    if (okEl) { okEl.textContent = "A fresh 6-digit code was sent to " + (d.masked_email || "your email") + "."; okEl.classList.remove("hidden"); }
  } catch (err) {
    if (errEl) { errEl.textContent = err.message || "Resend failed."; errEl.classList.remove("hidden"); }
  }
}


async function toggleMfaSetting(enabled) {
  const fb = el("sec-mfa-fb");
  const badge = el("sec-mfa-badge");
  if (fb) fb.classList.add("hidden");
  try {
    const res = await api("/api/security/mfa", { method: "POST", body: JSON.stringify({ enabled: !!enabled }) });
    const val = res && typeof res.mfa_enabled === "boolean" ? res.mfa_enabled : !!enabled;
    if (state.user) state.user.mfa_enabled = val;
    [badge, el("sec-mfa-row-badge")].forEach((b) => {
      if (b) { b.textContent = val ? "Enabled" : "Disabled"; b.classList.toggle("tag-solved", val); }
    });
    if (el("prof-mfa-summary")) el("prof-mfa-summary").textContent = val ? "Email 2FA active on Google Sign-In" : "Email 2FA is off (opt-in)";
    if (fb) {
      fb.textContent = val ? "Two-Factor Authentication enabled for Google Sign-In." : "Two-Factor Authentication turned off.";
      fb.className = "feedback-ok";
    }
  } catch (err) {
    if (el("sec-mfa-switch")) el("sec-mfa-switch").checked = !enabled;
    if (fb) { fb.textContent = err.message || "Could not update MFA setting."; fb.className = "feedback-err"; }
  }
}


// ==================== PUBLIC PROFILE MODAL, FRIENDS & LIVE 1V1 CODING DUELS ====================
let _activePublicProfile = null;
let _activeDuel = null;
let _activeDuelProbIdx = 0;
let _duelCodeDrafts = {};
let _duelPollTimer = null;

function _build100DayHeatmapHtml(activeDates) {
  const set = new Set((activeDates || []).map(String));
  const cells = [];
  const today = new Date();
  for (let i = 99; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86400000);
    const iso = d.toISOString().slice(0, 10);
    const on = set.has(iso);
    cells.push(`<div class="hm-cell ${on ? "active" : ""}" title="${iso}${on ? " — Active coding day" : ""}"></div>`);
  }
  return `<div class="heatmap-100">${cells.join("")}</div>`;
}

function closePublicProfile() {
  el("public-profile-modal")?.classList.add("hidden");
}

const _publicProfileCache = {};
let _publicProfileReqSeq = 0;

async function openPublicProfile(targetId) {
  const modal = el("public-profile-modal");
  const body = el("public-profile-body");
  if (!modal || !body) return;
  const tid = String(targetId || "").trim();
  const reqSeq = ++_publicProfileReqSeq;
  modal.classList.remove("hidden");

  // 1) Instant 0ms render from in-memory profile cache (60s TTL)
  const cached = _publicProfileCache[tid];
  if (cached && (Date.now() - cached.ts) < 60000) {
    _activePublicProfile = cached.profile;
    renderPublicProfileModal(cached.profile);
    return;
  }

  // 2) Instant 0ms render from state.leaderboardRows (never show previous user's profile or loading text)
  const lbList = Array.isArray(state.leaderboardRows) ? state.leaderboardRows : [];
  const lbRow = lbList.find((r) => String(r.id) === tid || String(r.roll_no || "").toUpperCase() === tid.toUpperCase());
  if (lbRow) {
    const quickProf = {
      id: String(lbRow.id),
      full_name: lbRow.full_name || lbRow.name || "Coder",
      rank: lbRow.rank || 0,
      rank_badge: lbRow.rank_badge || "Coder",
      total_points: Number(lbRow.total_points || 0),
      solved_count: Number(lbRow.solved_count || 0),
      coding_score: Number(lbRow.coding_score || 0),
      mcq_score: Number(lbRow.mcq_score || 0),
      mock_score: Number(lbRow.mock_score || 0),
      topics345_best_accuracy: Number(lbRow.best_mcq_accuracy || 0),
      avatar_data: lbRow.avatar_data || "",
      year: lbRow.year || "",
      branch: "",
      college: "Mohan Babu University",
      streak: { current: 0, best: 0, total_active_days: 0, active_dates: [] },
      friend_status: String(state.user && state.user.id) === String(lbRow.id) ? "self" : "none",
    };
    _activePublicProfile = quickProf;
    renderPublicProfileModal(quickProf);
  } else {
    body.innerHTML = "";
  }

  // 3) Silently hydrate full streak, heatmap & friend status in background (guarded by reqSeq)
  try {
    const res = await api(`/api/profile/public/${encodeURIComponent(tid)}`);
    _publicProfileCache[tid] = { ts: Date.now(), profile: res.profile };
    if (reqSeq !== _publicProfileReqSeq || modal.classList.contains("hidden")) return;
    _activePublicProfile = res.profile;
    renderPublicProfileModal(res.profile);
  } catch (err) {
    if (reqSeq !== _publicProfileReqSeq) return;
    if (!lbRow) body.innerHTML = `<div class="feedback-err">${esc(err.message || "Could not load profile.")}</div>`;
  }
}

function _relStatusIconHtml(status, size = 24) {
  const s = String(status || "").trim();
  const sz = Math.max(16, Math.min(36, Number(size) || 24));
  if (s === "Single") {
    return `<img class="rel-status-ico rel-single rel-ico-light" src="/icons/rel-single.png?v=2" alt="Single" title="Single" width="${sz}" height="${sz}" decoding="async"><img class="rel-status-ico rel-single rel-ico-dark" src="/icons/rel-single-dark.png?v=1" alt="Single" title="Single" width="${sz}" height="${sz}" decoding="async">`;
  }
  if (s === "Committed") {
    return `<img class="rel-status-ico rel-committed" src="/icons/rel-committed.png?v=1" alt="Committed" title="Committed" width="${sz}" height="${sz}" decoding="async">`;
  }
  return "";
}

function renderPublicProfileModal(p) {
  const body = el("public-profile-body");
  if (!body || !p) return;
  const st = p.streak || {};
  const badges = _buildEarnedBadgesList({
    total_points: p.total_points || 0,
    solved_count: p.solved_count || 0,
    coding_score: p.coding_score || 0,
    mcq_score: p.mcq_score || 0,
    mock_score: p.mock_score || 0,
    rank: p.rank || 0,
    topics345_best_accuracy: p.topics345_best_accuracy || 0,
    streak: { current: st.current || 0, best: st.best || 0 },
  }).filter((b) => b.earned);

  const totalBar = Math.max(1, (p.coding_score || 0) + (p.mcq_score || 0) + (p.mock_score || 0));
  const cPct = Math.round(((p.coding_score || 0) / totalBar) * 100);
  const mPct = Math.round(((p.mcq_score || 0) / totalBar) * 100);
  const kPct = Math.max(0, 100 - cPct - mPct);

  const av = (p.avatar_data || "").trim();
  const initial = (p.full_name || "C").trim().charAt(0).toUpperCase();
  const avHtml = av.startsWith("data:image/") || av.startsWith("http")
    ? `<img src="${esc(av)}" alt="" style="width:54px;height:54px;border-radius:16px;object-fit:cover;">`
    : `<div class="avatar-preview-wrap" style="width:54px;height:54px;font-size:20px;">${esc(initial)}</div>`;

  let friendBtnHtml = "";
  if (p.friend_status === "none") {
    friendBtnHtml = `<button type="button" class="btn btn-primary btn-sm-top" data-uid="${esc(p.id)}" data-uname="${esc(p.full_name)}" onclick="sendFriendReq(this.dataset.uid,this.dataset.uname,this)">+ Add Friend</button>`;
  } else if (p.friend_status === "outgoing") {
    friendBtnHtml = `<button type="button" class="btn btn-secondary btn-sm-top" data-id="${esc(p.id)}" onclick="removeFriendReq(this.dataset.id)">Request Sent (Cancel)</button>`;
  } else if (p.friend_status === "incoming") {
    friendBtnHtml = `<button type="button" class="btn btn-primary btn-sm-top" data-id="${esc(p.id)}" onclick="acceptFriendReq(this.dataset.id)">Accept Friend Request</button>`;
  } else if (p.friend_status === "friends") {
    friendBtnHtml = `<span class="tag tag-solved">✓ Friends</span> <button type="button" class="btn btn-secondary btn-sm-top" data-id="${esc(p.id)}" onclick="removeFriendReq(this.dataset.id)">Unfriend</button>`;
  }

  const duelBtnHtml = p.friend_status !== "self"
    ? `<button type="button" class="btn btn-primary btn-sm-top" data-uid="${esc(p.id)}" data-uname="${esc(p.full_name)}" onclick="challengeUserToDuel(this.dataset.uid,this.dataset.uname)">Challenge to 1v1 Duel</button>`
    : "";

  const normLi = (u) => {
    const raw = String(u || "").trim();
    if (!raw) return "";
    const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    return /^https?:\/\/([a-z0-9-]+\.)?linkedin\.com\/[A-Za-z0-9\-_/%?=&.]+$/i.test(withProto) ? withProto : "";
  };
  const normGh = (u) => {
    const raw = String(u || "").trim();
    if (!raw) return "";
    const withProto = raw.startsWith("@")
      ? `https://github.com/${raw.slice(1)}`
      : (/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(raw) ? `https://github.com/${raw}` : (/^https?:\/\//i.test(raw) ? raw : `https://${raw}`));
    return /^https?:\/\/(www\.)?github\.com\/[A-Za-z0-9\-_./]+$/i.test(withProto) ? withProto : "";
  };
  const liUrl = normLi(p.linkedin_url);
  const ghUrl = normGh(p.github_url);
  const yearLabel = p.year ? (/year|postgraduate|working|self-learner/i.test(String(p.year)) ? String(p.year) : `Year ${p.year}`) : "";
  const courseLabel = canonicalCourseOrEmpty(p.course || "") || String(p.course || "").trim();
  const collegeLabel = String(p.college || "").trim();

  const metaChips = [
    collegeLabel ? `<span class="cp-meta-chip"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-4h6v4"/></svg>${esc(collegeLabel)}</span>` : "",
    courseLabel ? `<span class="cp-meta-chip"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg>${esc(courseLabel)}${yearLabel ? ` &middot; ${esc(yearLabel)}` : ""}</span>` : (yearLabel ? `<span class="cp-meta-chip">${esc(yearLabel)}</span>` : ""),
    liUrl ? `<a href="${esc(liUrl)}" target="_blank" rel="noopener noreferrer" class="cp-social-icon cp-li-icon" title="LinkedIn" aria-label="LinkedIn"><svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z"/></svg></a>` : "",
    ghUrl ? `<a href="${esc(ghUrl)}" target="_blank" rel="noopener noreferrer" class="cp-social-icon cp-gh-icon" title="GitHub" aria-label="GitHub"><svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M12 2A10 10 0 0 0 2 12c0 4.42 2.87 8.17 6.84 9.5.5.08.66-.23.66-.5v-1.69c-2.77.6-3.36-1.34-3.36-1.34-.46-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.87 1.52 2.34 1.07 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.92 0-1.11.38-2 1.03-2.71-.1-.25-.45-1.29.1-2.64 0 0 .84-.27 2.75 1.02.79-.22 1.65-.33 2.5-.33.85 0 1.71.11 2.5.33 1.91-1.29 2.75-1.02 2.75-1.02.55 1.35.2 2.39.1 2.64.65.71 1.03 1.6 1.03 2.71 0 3.82-2.34 4.66-4.57 4.91.36.31.69.92.69 1.85V21c0 .27.16.59.67.5C19.14 20.16 22 16.42 22 12A10 10 0 0 0 12 2z"/></svg></a>` : "",
  ].filter(Boolean).join("");

  body.innerHTML = `
    <div style="display:flex;align-items:flex-start;gap:14px;flex-wrap:wrap;margin-bottom:14px;">
      ${avHtml}
      <div style="min-width:0;flex:1;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong style="font-size:18px;">${esc(p.full_name)}</strong>${_relStatusIconHtml(p.relationship_status, 24)}
          <span class="tag tag-solved">#${p.rank} · ${esc(p.rank_badge)}</span>
        </div>
        ${p.headline ? `<div class="muted" style="font-size:12.5px;margin-top:3px;">${esc(p.headline)}</div>` : ""}
        ${metaChips ? `<div class="cp-meta-chips">${metaChips}</div>` : ""}
      </div>
    </div>

    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:16px;">
      ${friendBtnHtml}
      ${duelBtnHtml}
    </div>

    <div class="kpi-grid" style="margin-bottom:16px;">
      <div class="kpi-box"><div class="kpi-label">Total Score</div><div class="kpi-val">${p.total_points}</div></div>
      <div class="kpi-box"><div class="kpi-label">Solved</div><div class="kpi-val">${p.solved_count}</div></div>
      <div class="kpi-box"><div class="kpi-label">Current Streak</div><div class="kpi-val">${st.current || 0}d</div></div>
      <div class="kpi-box"><div class="kpi-label">Best Streak</div><div class="kpi-val">${st.best || 0}d</div></div>
    </div>

    <div style="margin-bottom:16px;">
      <div style="display:flex;justify-content:space-between;font-size:12.5px;font-weight:600;">
        <span>Score Breakdown</span>
        <span class="muted">Coding ${p.coding_score} · MCQ ${p.mcq_score} · Mock ${p.mock_score}</span>
      </div>
      <div class="score-bar-track">
        <div class="score-seg-code" style="width:${cPct}%;"></div>
        <div class="score-seg-mcq" style="width:${mPct}%;"></div>
        <div class="score-seg-mock" style="width:${kPct}%;"></div>
      </div>
    </div>

    <div style="margin-bottom:16px;">
      <div style="display:flex;justify-content:space-between;font-size:12.5px;font-weight:600;">
        <span>100-Day Activity Graph</span>
        <span class="muted">${st.total_active_days || 0} active days</span>
      </div>
      ${_build100DayHeatmapHtml(st.active_dates)}
    </div>

    <div>
      <div style="font-size:12.5px;font-weight:600;">Earned Badges (${badges.length})</div>
      ${badges.length
        ? `<div class="pub-badges-mini">${badges.map((b) => {
            const svg = (window.PiRankBadges && window.PiRankBadges.renderBadgeSVG(b.id, "pub")) || "";
            const url = `/credential/${encodeURIComponent(b.id)}/${encodeURIComponent(p.id)}`;
            return `<a class="pub-badge-chip pub-badge-svg-chip" href="${url}" target="_blank" rel="noopener noreferrer" title="View verified credential"><span class="pub-badge-mini-svg" data-pub-bid="${b.id}">${svg}</span><span>${esc(b.name || b.title)}</span></a>`;
          }).join("")}</div>`
        : '<div class="muted" style="font-size:12.5px;margin-top:4px;">No badges unlocked yet.</div>'}
    </div>
  `;
  if (window.PiRankBadges && window.PiRankBadges.animateBadgeElement) {
    body.querySelectorAll(".pub-badge-mini-svg[data-pub-bid]").forEach((node, idx) => {
      window.PiRankBadges.animateBadgeElement(node, node.dataset.pubBid, "card", Math.min(idx * 55, 400));
    });
  }
}

function _knownFriendsStorageKey() {
  const uid = state.user && state.user.id ? String(state.user.id) : "";
  return uid ? `pyrank_known_friends_v1_${uid}` : "";
}

function _checkNewlyAcceptedFriends(friends) {
  const key = _knownFriendsStorageKey();
  if (!key || !Array.isArray(friends)) return;
  const curIds = friends.map((f) => String(f.id));
  let stored = null;
  try {
    const raw = localStorage.getItem(key);
    if (raw) stored = JSON.parse(raw);
  } catch (_) {}
  if (!Array.isArray(stored)) {
    try { localStorage.setItem(key, JSON.stringify(curIds)); } catch (_) {}
    return;
  }
  const seen = new Set(stored.map(String));
  const brandNew = friends.filter((f) => !seen.has(String(f.id)));
  if (brandNew.length) {
    try { localStorage.setItem(key, JSON.stringify(Array.from(new Set([...stored, ...curIds])))); } catch (_) {}
    const first = brandNew[0];
    showSurpassedToast([], null, 0, "New Friend!", `You and ${first.full_name} are friends now — start a private encrypted chat.`);
  }
}

async function sendFriendReq(targetId, targetName, btnEl) {
  const prevText = btnEl ? btnEl.textContent : "";
  // Instant 0ms UI feedback -> "Req Sent"
  if (btnEl) {
    btnEl.textContent = "Req Sent";
    btnEl.disabled = true;
    btnEl.classList.remove("btn-primary");
    btnEl.classList.add("btn-secondary");
  }
  try {
    const res = await api("/api/friends/request", { method: "POST", body: JSON.stringify({ target_id: targetId, target_name: targetName }) });
    if (_activePublicProfile && String(_activePublicProfile.id) === String(targetId)) {
      _activePublicProfile.friend_status = res.friend_status;
      renderPublicProfileModal(_activePublicProfile);
    }
    state.friendIdsLoaded = false;
    _quickAddCache = _quickAddCache.filter((u) => String(u.id) !== String(targetId));
    if (res.friend_status === "friends") {
      _markKnownFriendLocal(targetId);
      // Mutual auto-accept! Notify immediately
      showSurpassedToast([], null, 0, "New Friend!", `You and ${targetName || "this coder"} are friends now!`);
      _incomingReqsCache = _incomingReqsCache.filter((r) => String(r.from_id) !== String(targetId));
    } else if (!_outgoingReqsCache.some((r) => String(r.to_id) === String(targetId))) {
      _outgoingReqsCache.unshift({ to_id: String(targetId), to_name: targetName || String(targetId) });
    }
    _renderRequestsPanel();
    if (state.activeView === "duels") loadDuelsView();
  } catch (err) {
    if (btnEl) {
      btnEl.textContent = prevText || "+ Add";
      btnEl.disabled = false;
      btnEl.classList.add("btn-primary");
      btnEl.classList.remove("btn-secondary");
    }
    alert(err.message || "Could not send friend request.");
  }
}

const _friendActionBusy = new Set();

function _markKnownFriendLocal(fid) {
  const key = _knownFriendsStorageKey();
  if (!key) return;
  try {
    const cur = JSON.parse(localStorage.getItem(key) || "[]");
    const arr = Array.isArray(cur) ? cur.map(String) : [];
    if (!arr.includes(String(fid))) {
      arr.push(String(fid));
      localStorage.setItem(key, JSON.stringify(arr));
    }
  } catch (_) {}
}

async function acceptFriendReq(requesterId) {
  const rid = String(requesterId || "").trim();
  if (!rid || _friendActionBusy.has("acc:" + rid)) return;
  _friendActionBusy.add("acc:" + rid);
  const reqObj = _incomingReqsCache.find((r) => String(r.from_id) === rid);
  const friendName = (reqObj && reqObj.from_name) || (_activePublicProfile && String(_activePublicProfile.id) === rid ? _activePublicProfile.full_name : "your new friend");
  const prevIncoming = _incomingReqsCache.slice();
  const prevFriends = _friendsCache.slice();
  // Mark known immediately so background pulse never fires a duplicate "friends now" toast
  _markKnownFriendLocal(rid);
  // Instant 0ms optimistic UI removal + friend list update
  _incomingReqsCache = _incomingReqsCache.filter((r) => String(r.from_id) !== rid);
  if (!_friendsCache.some((f) => String(f.id) === rid)) {
    _friendsCache = [{
      id: rid,
      full_name: friendName,
      avatar_data: (reqObj && reqObj.avatar_data) || "",
      rank: (reqObj && reqObj.rank) || 0,
      total_points: (reqObj && reqObj.total_points) || 0,
      online: true,
      status_label: "Active now",
    }, ..._friendsCache];
    if (typeof _renderFriendsList === "function") _renderFriendsList(_friendsCache);
  }
  _renderRequestsPanel();
  _updateFriendsNotifDot(_friendsCache, _incomingReqsCache);
  if (_activePublicProfile && String(_activePublicProfile.id) === rid) {
    _activePublicProfile.friend_status = "friends";
    renderPublicProfileModal(_activePublicProfile);
  }
  try {
    await api("/api/friends/accept", { method: "POST", body: JSON.stringify({ requester_id: requesterId }) });
    trackGA("friend_added", { method: "accept" });
    if (typeof pushNotification === "function") {
      pushNotification({ title: "New Friend", body: `You and ${friendName} are friends now.`, kind: "friend" });
    } else {
      showSurpassedToast([], null, 0, "New Friend!", `You and ${friendName} are friends now.`);
    }
    state.friendIdsLoaded = false;
    _socialPulseRev = "";
  } catch (err) {
    _incomingReqsCache = prevIncoming;
    _friendsCache = prevFriends;
    if (typeof _renderFriendsList === "function") _renderFriendsList(_friendsCache);
    _renderRequestsPanel();
    _updateFriendsNotifDot(_friendsCache, _incomingReqsCache);
    alert(err.message || "Could not accept request.");
  } finally {
    _friendActionBusy.delete("acc:" + rid);
  }
}

async function removeFriendReq(targetId) {
  const tid = String(targetId || "").trim();
  if (!tid || _friendActionBusy.has("rem:" + tid)) return;
  _friendActionBusy.add("rem:" + tid);
  const prevIncoming = _incomingReqsCache.slice();
  const prevOutgoing = _outgoingReqsCache.slice();
  const prevFriends = _friendsCache.slice();
  // Instant 0ms optimistic removal from incoming, outgoing, and friends lists
  _incomingReqsCache = _incomingReqsCache.filter((r) => String(r.from_id) !== tid);
  _outgoingReqsCache = _outgoingReqsCache.filter((r) => String(r.to_id) !== tid);
  _friendsCache = _friendsCache.filter((f) => String(f.id) !== tid);
  if (typeof _renderFriendsList === "function") _renderFriendsList(_friendsCache);
  _renderRequestsPanel();
  _updateFriendsNotifDot(_friendsCache, _incomingReqsCache);
  if (_activePublicProfile && String(_activePublicProfile.id) === tid) {
    _activePublicProfile.friend_status = "none";
    renderPublicProfileModal(_activePublicProfile);
  }
  try {
    await api("/api/friends/remove", { method: "POST", body: JSON.stringify({ target_id: targetId }) });
    state.friendIdsLoaded = false;
    _socialPulseRev = "";
  } catch (err) {
    _incomingReqsCache = prevIncoming;
    _outgoingReqsCache = prevOutgoing;
    _friendsCache = prevFriends;
    if (typeof _renderFriendsList === "function") _renderFriendsList(_friendsCache);
    _renderRequestsPanel();
    _updateFriendsNotifDot(_friendsCache, _incomingReqsCache);
    alert(err.message || "Could not update friend status.");
  } finally {
    _friendActionBusy.delete("rem:" + tid);
  }
}

async function challengeUserToDuel(opponentId, opponentName) {
  closePublicProfile();
  navigate("duels");
  try {
    const res = await api("/api/duels/create", {
      method: "POST",
      body: JSON.stringify({ opponent_id: opponentId, opponent_name: opponentName, difficulty: "Any", count: 3 }),
    });
    if (res.duel) openDuelArena(res.duel, res.my_id);
  } catch (err) {
    alert(err.message || "Could not start duel.");
  }
}

let _friendsCache = [];
let _activeChatFriend = null;
let _chatPollTimer = null;
let _searchDebounce = null;
let _presenceTimer = null;

function _ensurePresenceHeartbeat() {
  if (_presenceTimer) return;
  _presenceTimer = setInterval(() => {
    if (state.user && state.activeView === "duels" && document.visibilityState === "visible") {
      api("/api/presence/ping", { method: "POST" }).catch(() => {});
    }
  }, 120000);
}

function _frAvatarHtml(userObj, sizeCls = "") {
  const av = String((userObj && userObj.avatar_data) || "").trim();
  const initial = String((userObj && userObj.full_name) || "F").trim().charAt(0).toUpperCase();
  const inner = (av.startsWith("data:image/") || av.startsWith("http"))
    ? `<img class="fr-av-img" src="${esc(av)}" alt="">`
    : `<div class="fr-av-fallback">${esc(initial)}</div>`;
  const dot = userObj && userObj.online ? '<span class="fr-online-dot" title="Coding now"></span>' : "";
  return `<div class="fr-av-wrap ${sizeCls}">${inner}${dot}</div>`;
}

function _frStreakBadgeHtml(fst) {
  if (!fst) return "";
  const st = Number(fst.streak || 0);
  if (fst.state === "active") {
    return `<span class="fr-streak-pill" title="Both coded today! Shared streak">${st > 0 ? st : 1}&#x1F525;</span>`;
  }
  if (fst.state === "waiting_friend") {
    return `<span class="fr-streak-pill waiting" title="Waiting for friend to code today">${st > 0 ? st + " " : ""}&#x23F3;</span>`;
  }
  if (fst.state === "your_turn") {
    return `<span class="fr-streak-pill waiting" title="Your friend coded today — solve 1 problem!">${st > 0 ? st + " " : ""}&#x23F3;</span>`;
  }
  if (st > 0) {
    return `<span class="fr-streak-pill">${st}&#x1F525;</span>`;
  }
  return "";
}

function _fmtMsgTime(ts) {
  if (!ts) return "";
  try {
    return new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch (_) {
    return "";
  }
}

function switchFriendsTab(tab) {
  const isDuels = tab === "duels";
  el("fr-seg-tabs")?.classList.toggle("is-duels", isDuels);
  el("fr-tab-chats")?.classList.toggle("active", !isDuels);
  el("fr-tab-duels")?.classList.toggle("active", isDuels);
  const cPane = el("friends-chats-pane");
  const dPane = el("friends-duels-pane");
  if (cPane) cPane.classList.toggle("hidden", isDuels);
  if (dPane) dPane.classList.toggle("hidden", !isDuels);
  if (isDuels) {
    stopFriendChatPolling();
  } else if (_activeChatFriend) {
    startFriendChatPolling();
  }
}


let _incomingReqsCache = [];
let _outgoingReqsCache = [];
let _quickAddCache = [];
let _knownNotifReqIds = null;
let _knownNotifMsgTs = null;

function _reqAvHtml(name, av) {
  const s = String(av || "").trim();
  const init = String(name || "C").trim().charAt(0).toUpperCase();
  return (s.startsWith("data:image/") || s.startsWith("http"))
    ? `<span class="fr-req-av"><img src="${esc(s)}" alt=""></span>`
    : `<span class="fr-req-av">${esc(init)}</span>`;
}

function _renderRequestsPanel() {
  const badge = el("fr-req-badge");
  const totalIn = _incomingReqsCache.length;
  if (badge) {
    badge.textContent = String(totalIn);
    badge.classList.toggle("hidden", totalIn === 0);
  }
  const panel = el("fr-requests-panel");
  if (!panel) return;

  const inHtml = _incomingReqsCache.length
    ? `<div class="fr-req-head"><span>Added Me (${_incomingReqsCache.length})</span></div>` +
      _incomingReqsCache.map((r) => `
        <div class="fr-req-row">
          <div class="fr-req-user">
            ${_reqAvHtml(r.from_name, r.avatar_data)}
            <div style="min-width:0;">
              <div class="fr-req-name">${esc(r.from_name || r.from_id)}</div>
              <div class="fr-req-sub">${r.rank ? `#${r.rank} · ${r.total_points || 0} pts` : "Wants to connect"}</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            <button type="button" class="btn btn-primary btn-sm-top" style="padding:5px 12px;font-size:12px;" data-id="${esc(r.from_id)}" onclick="acceptFriendReq(this.dataset.id)">+ Accept</button>
            <button type="button" class="fr-req-x" data-id="${esc(r.from_id)}" onclick="removeFriendReq(this.dataset.id)" title="Ignore" aria-label="Ignore">&times;</button>
          </div>
        </div>`).join("")
    : "";

  const outHtml = _outgoingReqsCache.length
    ? `<div class="fr-req-head" style="${inHtml ? "margin-top:16px;" : ""}color:var(--muted);"><span>Sent Requests (${_outgoingReqsCache.length})</span></div>` +
      _outgoingReqsCache.map((r) => `
        <div class="fr-req-row">
          <div class="fr-req-user">
            ${_reqAvHtml(r.to_name, r.avatar_data)}
            <div style="min-width:0;">
              <div class="fr-req-name">${esc(r.to_name || r.to_id)}</div>
              <div class="fr-req-sub">${r.rank ? `#${r.rank} · ${r.total_points || 0} pts` : "Pending acceptance"}</div>
            </div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm-top" style="padding:5px 11px;font-size:11.5px;flex-shrink:0;" data-id="${esc(r.to_id)}" onclick="removeFriendReq(this.dataset.id)">Cancel</button>
        </div>`).join("")
    : "";

  const qaHtml = _quickAddCache.length
    ? `<div class="fr-req-head" style="${(inHtml || outHtml) ? "margin-top:18px;" : ""}color:var(--muted);"><span>Quick Add</span></div>` +
      _quickAddCache.map((u) => `
        <div class="fr-req-row">
          <div class="fr-req-user">
            ${_reqAvHtml(u.full_name, u.avatar_data)}
            <div style="min-width:0;">
              <div class="fr-req-name">${esc(u.full_name)}</div>
              <div class="fr-req-sub">#${u.rank || "-"} · ${u.total_points || 0} pts</div>
            </div>
          </div>
          <button type="button" class="btn btn-primary btn-sm-top" style="padding:5px 12px;font-size:12px;flex-shrink:0;" data-uid="${esc(u.id)}" data-uname="${esc(u.full_name)}" onclick="sendFriendReq(this.dataset.uid,this.dataset.uname,this)">+ Add</button>
        </div>`).join("")
    : "";

  const emptyNote = (!inHtml && !outHtml && !qaHtml)
    ? '<div class="muted" style="font-size:13px;text-align:center;padding:24px 8px;">No pending requests right now.</div>'
    : "";

  panel.innerHTML = `
    <div class="fr-req-sheet-head">
      <div style="display:flex;align-items:center;gap:10px;">
        <button type="button" class="fr-req-back" onclick="closeFriendsRequestsPanel()" aria-label="Back">&larr;</button>
        <strong style="font-size:16px;letter-spacing:-0.02em;">Add Friends</strong>
      </div>
      <button type="button" class="fr-req-close" onclick="closeFriendsRequestsPanel()" aria-label="Close">&times;</button>
    </div>
    <div class="fr-req-sheet-body">${inHtml}${outHtml}${qaHtml}${emptyNote}</div>`;
}

function closeFriendsRequestsPanel() {
  el("fr-requests-panel")?.classList.add("hidden");
}

async function toggleFriendsRequestsPanel() {
  const panel = el("fr-requests-panel");
  if (!panel) return;
  const willOpen = panel.classList.contains("hidden");
  _renderRequestsPanel();
  panel.classList.toggle("hidden", !willOpen);
  if (willOpen) {
    try {
      const fData = await api("/api/friends?fresh=1");
      _friendsCache = fData.friends || [];
      _incomingReqsCache = fData.incoming || [];
      _outgoingReqsCache = fData.outgoing || [];
      _quickAddCache = fData.quick_add || [];
      _renderRequestsPanel();
      _updateFriendsNotifDot(_friendsCache, _incomingReqsCache);
    } catch (_) {}
  }
}

function onFriendSearchFocus() {
  const inp = el("fr-search-input");
  const q = String(inp?.value || "").trim();
  if (q) {
    onFriendSearchInput(q);
    return;
  }
  const box = el("fr-discover-box");
  if (!box) return;
  const rows = [];
  _incomingReqsCache.forEach((r) => {
    rows.push(`<div class="fr-disc-row"><div style="min-width:0;flex:1;"><div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(r.from_name || r.from_id)}</div><div class="muted" style="font-size:11px;">Incoming friend request</div></div><button type="button" class="btn btn-primary btn-sm-top" style="padding:4px 10px;font-size:11.5px;" data-id="${esc(r.from_id)}" onclick="acceptFriendReq(this.dataset.id)">Accept</button></div>`);
  });
  _outgoingReqsCache.forEach((r) => {
    rows.push(`<div class="fr-disc-row"><div style="min-width:0;flex:1;"><div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(r.to_name || r.to_id)}</div><div class="muted" style="font-size:11px;">Request sent</div></div><button type="button" class="btn btn-secondary btn-sm-top" style="padding:4px 9px;font-size:11.5px;" data-id="${esc(r.to_id)}" onclick="removeFriendReq(this.dataset.id)">Cancel</button></div>`);
  });
  if (rows.length) {
    box.classList.remove("hidden");
    box.innerHTML = rows.join("");
  }
}

document.addEventListener("click", (e) => {
  const panel = el("fr-requests-panel");
  const btn = el("fr-requests-btn");
  if (!e.target || !e.target.isConnected) return;
  if (panel && !panel.classList.contains("hidden") && !panel.contains(e.target) && (!btn || !btn.contains(e.target))) {
    panel.classList.add("hidden");
  }
});

function onFriendSearchInput(val) {
  if (_searchDebounce) clearTimeout(_searchDebounce);
  const q = String(val || "").trim();
  const box = el("fr-discover-box");
  if (!q) {
    if (_incomingReqsCache.length || _outgoingReqsCache.length) { onFriendSearchFocus(); return; }
    if (box) { box.classList.add("hidden"); box.innerHTML = ""; }
    return;
  }
  _searchDebounce = setTimeout(async () => {
    try {
      const res = await api(`/api/friends/discover?q=${encodeURIComponent(q)}`);
      const items = res.results || [];
      if (!box) return;
      box.classList.remove("hidden");
      if (!items.length) {
        box.innerHTML = '<div class="muted" style="font-size:12.5px;padding:10px;text-align:center;">No learners found.</div>';
        return;
      }
      box.innerHTML = items.map((u) => {
        let actBtn = "";
        if (u.friend_status === "friends") actBtn = '<span class="tag tag-solved" style="font-size:11px;">Friends</span>';
        else if (u.friend_status === "outgoing") actBtn = `<button type="button" class="btn btn-secondary btn-sm-top" style="padding:4px 9px;font-size:11.5px;" data-id="${esc(u.id)}" onclick="removeFriendReq(this.dataset.id)">Requested</button>`;
        else if (u.friend_status === "incoming") actBtn = `<button type="button" class="btn btn-primary btn-sm-top" style="padding:4px 10px;font-size:11.5px;" data-id="${esc(u.id)}" onclick="acceptFriendReq(this.dataset.id)">Accept</button>`;
        else actBtn = `<button type="button" class="btn btn-primary btn-sm-top" style="padding:4px 10px;font-size:11.5px;" data-uid="${esc(u.id)}" data-uname="${esc(u.full_name)}" onclick="sendFriendReq(this.dataset.uid,this.dataset.uname,this)">+ Add</button>`;
        return `<div class="fr-disc-row"><div style="min-width:0;flex:1;"><div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(u.full_name)}</div><div class="muted" style="font-size:11.5px;">#${u.rank || "-"} · ${u.total_points} pts</div></div>${actBtn}</div>`;
      }).join("");
    } catch (_) {}
  }, 220);
}


let _lastChatRenderSig = "";
let _friendsNotifTimer = null;

function _chatSeenKey(friendId) {
  const meId = state.user && state.user.id ? String(state.user.id) : "0";
  return `pyrank_chat_seen_${meId}_${friendId}`;
}

function _getChatSeenTs(friendId) {
  try { return Number(localStorage.getItem(_chatSeenKey(friendId)) || 0); } catch (_) { return 0; }
}

function _markChatSeen(friendId, ts) {
  try {
    const val = Math.max(Number(ts || 0), _getChatSeenTs(friendId));
    if (val > 0) localStorage.setItem(_chatSeenKey(friendId), String(val));
  } catch (_) {}
}

function _isFriendUnread(f) {
  if (!f || !f.last_message || f.last_message.is_me) return false;
  const ts = Number(f.last_message.ts || 0);
  return ts > _getChatSeenTs(f.id);
}

function _updateFriendsNotifDot(friends, incoming) {
  const hasUnread = (friends || []).some(_isFriendUnread) || ((incoming || []).length > 0);
  ["nav-friends-dot", "mbn-friends-dot"].forEach((id) => {
    const d = el(id);
    if (d) d.classList.toggle("hidden", !hasUnread);
  });
}

let _socialPulseRev = "";
let _socialPulseBusy = false;
function startFriendsNotifPolling() {
  if (_friendsNotifTimer) return;
  const scheduleNext = () => {
    const delay = (state.activeView === "duels") ? 3500 : 14000;
    _friendsNotifTimer = setTimeout(tick, delay);
  };
  const tick = async () => {
    _friendsNotifTimer = null;
    if (!state.user || state.isGuest || state.user.is_guest) { scheduleNext(); return; }
    if (document.visibilityState !== "visible" || _socialPulseBusy) { scheduleNext(); return; }
    _socialPulseBusy = true;
    try {
      const qs = _socialPulseRev ? `?rev=${encodeURIComponent(_socialPulseRev)}` : "";
      const pulse = await api(`/api/social/pulse${qs}`);
      if (pulse && !pulse.unchanged) {
        _socialPulseRev = String(pulse.rev || "");
        const incoming = pulse.incoming || [];
        const outgoing = pulse.outgoing || [];
        const friendIds = pulse.friend_ids || [];
        const prevFriendCount = (state.friendIds && state.friendIds.size) || _friendsCache.length;
        _incomingReqsCache = incoming;
        _outgoingReqsCache = outgoing;
        if (Array.isArray(friendIds)) _cacheFriendIds(friendIds);
        _renderRequestsPanel();

        const curReqIds = new Set(incoming.map((r) => String(r.from_id)));
        const latestTs = Number(pulse.latest_msg_ts || 0);
        const latestFrom = String(pulse.latest_msg_from || "");
        const isFirst = (_knownNotifReqIds === null);

        if (!isFirst) {
          const freshReq = incoming.find((r) => !_knownNotifReqIds.has(String(r.from_id)));
          if (freshReq) {
            if (typeof pushNotification === "function") {
              pushNotification({
                title: "New Friend Request",
                body: `${freshReq.from_name || "A coder"} sent you a friend request — open Friends to accept.`,
                kind: "friend",
              });
            }
          }
          const inThatChat = state.activeView === "duels" && _activeChatFriend && String(_activeChatFriend.id) === latestFrom;
          if (!inThatChat && latestTs > (_knownNotifMsgTs || 0) && latestFrom) {
            if (typeof pushNotification === "function") {
              pushNotification({
                title: `Message from ${pulse.latest_msg_from_name || "Friend"}`,
                body: pulse.latest_msg_preview || "Sent you a message.",
                kind: "chat",
              });
            }
          }
        }
        _knownNotifReqIds = curReqIds;
        if (latestTs > (_knownNotifMsgTs || 0)) _knownNotifMsgTs = latestTs;

        // Live-refresh full friends sidebar whenever friends/requests/messages change (no page reload!)
        const friendsChanged = friendIds.length !== prevFriendCount;
        if (state.activeView === "duels" || friendsChanged || isFirst) {
          api("/api/friends?fresh=1").then((fData) => {
            _saveFriendsToStorage(fData);
            if (Array.isArray(fData.friend_ids)) _cacheFriendIds(fData.friend_ids);
            _friendsCache = fData.friends || [];
            _incomingReqsCache = fData.incoming || [];
            _outgoingReqsCache = fData.outgoing || [];
            _quickAddCache = fData.quick_add || [];
            if (typeof _renderFriendsList === "function") _renderFriendsList(_friendsCache);
            _renderRequestsPanel();
            _updateFriendsNotifDot(_friendsCache, _incomingReqsCache);
            _checkNewlyAcceptedFriends(_friendsCache);
          }).catch(() => {});
        } else {
          _updateFriendsNotifDot(_friendsCache, incoming);
        }
      }
    } catch (_) {
    } finally {
      _socialPulseBusy = false;
      scheduleNext();
    }
  };
  _friendsNotifTimer = setTimeout(tick, 1200);
  if (!window._prSocialVisBound) {
    window._prSocialVisBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && state.user && !state.isGuest) {
        if (_friendsNotifTimer) { clearTimeout(_friendsNotifTimer); _friendsNotifTimer = null; }
        tick();
      }
    });
  }
}


function _friendsCacheKey() {
  const uid = state.user && state.user.id ? String(state.user.id) : "";
  return uid ? `pyrank_friends_v1_${uid}` : "";
}

function _hydrateFriendsFromStorage() {
  if (_friendsCache.length) return true;
  const k = _friendsCacheKey();
  if (!k) return false;
  try {
    const raw = JSON.parse(localStorage.getItem(k) || "null");
    if (raw && Array.isArray(raw.friends)) {
      _friendsCache = raw.friends;
      _incomingReqsCache = raw.incoming || [];
      _outgoingReqsCache = raw.outgoing || [];
      _quickAddCache = raw.quick_add || [];
      return true;
    }
  } catch (_) {}
  return false;
}

function _saveFriendsToStorage(fData) {
  const k = _friendsCacheKey();
  if (!k || !fData) return;
  try {
    localStorage.setItem(k, JSON.stringify({
      friends: fData.friends || [],
      incoming: fData.incoming || [],
      outgoing: fData.outgoing || [],
      quick_add: fData.quick_add || [],
    }));
  } catch (_) {}
}

function _renderFriendsSidebar(friends, incoming, nudges) {
  if (el("friends-count-pill")) el("friends-count-pill").textContent = String((friends || []).length);
  const nb = el("friends-nudge-banner");
  if (nb) {
    if ((nudges || []).length) {
      const first = nudges[0];
      nb.classList.remove("hidden");
      nb.innerHTML = `<span>&#x23F3; <strong>${esc(first.from_name)}</strong> coded today and nudged you — solve 1 problem before midnight IST to keep your shared streak alive!</span><button type="button" class="btn btn-primary btn-sm-top" onclick="navigate('prepare')">Solve Now</button>`;
    } else {
      nb.classList.add("hidden");
    }
  }
  const incBox = el("friends-incoming-box");
  if (incBox) {
    if ((incoming || []).length) {
      incBox.classList.remove("hidden");
      incBox.innerHTML = `<div class="fr-req-head"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg><span>Friend Requests (${incoming.length})</span></div>` +
        incoming.map((r) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 0;"><strong style="font-size:13px;">${esc(r.from_name)}</strong><div style="display:flex;gap:5px;"><button type="button" class="btn btn-primary btn-sm-top" style="padding:3px 9px;font-size:11.5px;" data-id="${esc(r.from_id)}" onclick="acceptFriendReq(this.dataset.id)">Accept</button><button type="button" class="btn btn-secondary btn-sm-top" style="padding:3px 9px;font-size:11.5px;" data-id="${esc(r.from_id)}" onclick="removeFriendReq(this.dataset.id)">Decline</button></div></div>`).join("");
    } else {
      incBox.classList.add("hidden");
    }
  }
  const fBox = el("friends-list-box");
  if (fBox) {
    const renderRow = (f) => {
      const isActive = _activeChatFriend && String(_activeChatFriend.id) === String(f.id);
      const lm = f.last_message;
      const unread = !isActive && _isFriendUnread(f);
      const sub = f.blocked_by_me ? "Blocked" : (lm ? `${lm.is_me ? "You: " : ""}${lm.text}` : (f.status_label || `Rank #${f.rank || "-"} · ${f.total_points} pts`));
      return `<button type="button" class="fr-row ${isActive ? "active" : ""}" data-fid="${esc(f.id)}" data-id="${esc(f.id)}" onclick="openFriendChat(this.dataset.id)">${_frAvatarHtml(f)}<div class="fr-row-meta"><div class="fr-row-top"><span class="fr-row-name">${esc(f.full_name)}</span>${_frStreakBadgeHtml(f.friend_streak)}</div><div class="fr-row-sub" style="${unread ? "color:var(--ink);font-weight:600;" : ""}">${esc(sub)}</div></div>${unread ? '<span class="fr-unread-dot" aria-label="Unread message"></span>' : ""}</button>`;
    };
    const mainFriends = (friends || []).filter((f) => !f.archived);
    const archFriends = (friends || []).filter((f) => f.archived);
    const archBtn = archFriends.length
      ? `<button type="button" class="fr-arch-toggle" onclick="toggleArchivedFolder()"><span>Archived (${archFriends.length})</span><span>${state._showArchivedChats ? "▲" : "▼"}</span></button>` +
        (state._showArchivedChats ? archFriends.map(renderRow).join("") : "")
      : "";
    fBox.innerHTML = (friends || []).length
      ? (archBtn + mainFriends.map(renderRow).join(""))
      : '<div class="muted" style="font-size:13px;padding:18px 14px;text-align:center;">No friends yet. Search above or click any learner on the Leaderboard!</div>';
  }
  const fMenu = el("duel-friend-menu");
  if (fMenu) {
    const curVal = el("duel-friend-select")?.value || "";
    fMenu.innerHTML = `<button type="button" class="cs-option ${curVal === "" ? "active" : ""}" data-value="" data-name="" onclick="pickCustomOption(this)">Open Room (Share Code)</button>` +
      (friends || []).map((f) => `<button type="button" class="cs-option ${String(curVal) === String(f.id) ? "active" : ""}" data-value="${esc(f.id)}" data-name="${esc(f.full_name)}" onclick="pickCustomOption(this)">${esc(f.full_name)} (#${f.rank || "-"} &middot; ${f.total_points} pts)</button>`).join("");
  }
}

async function loadDuelsView() {
  _ensurePresenceHeartbeat();
  startFriendsNotifPolling();
  api("/api/presence/ping", { method: "POST" }).catch(() => {});
  if (_activeDuel && !el("duel-arena-panel")?.classList.contains("hidden")) {
    switchFriendsTab("duels");
    return;
  }
  // 0ms Instant Friends List from memory / localStorage cache (zero waiting!)
  if (_hydrateFriendsFromStorage()) {
    _renderFriendsSidebar(_friendsCache, _incomingReqsCache, []);
    _renderRequestsPanel();
  }
  const _renderDuelsList = (duels) => {
    const dBox = el("duels-list-box");
    if (!dBox) return;
    dBox.innerHTML = duels.length
      ? duels.map((d) => {
          const pArr = Object.values(d.players || {});
          const p1 = pArr[0] || { name: "Player 1", score: 0 };
          const p2 = pArr[1] || { name: "Open Slot", score: 0 };
          const stTag = d.status === "finished" ? `<span class="tag tag-solved">Winner: ${esc(d.winner_name || "Done")}</span>` : `<span class="tag tag-mid2">${esc(d.status === "waiting" ? "Waiting" : "Live")}</span>`;
          return `<div class="cp-match-row"><div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;"><code>${esc(d.code)}</code><strong>${esc(p1.name)}</strong><span class="cp-score-pill">${p1.score || 0} &ndash; ${p2.score || 0}</span><strong>${esc(p2.name)}</strong>${stTag}<span class="muted" style="font-size:12px;">${esc(d.difficulty)} &middot; ${(d.problem_ids || []).length}Q</span></div><div style="display:flex;align-items:center;gap:6px;"><button type="button" class="btn btn-primary btn-sm-top" data-id="${esc(d.id)}" onclick="enterDuelRoom(this.dataset.id)">${d.status === "finished" ? "Result" : "Enter Arena &rarr;"}</button>${(d.status !== "active" || ((p1.score || 0) === 0 && (p2.score || 0) === 0)) ? `<button type="button" class="btn btn-secondary btn-sm-top" data-id="${esc(d.id)}" onclick="deleteDuelMatch(this.dataset.id)" title="Remove match">Remove</button>` : ""}</div></div>`;
        }).join("")
      : '<p class="muted" style="font-size:13px;margin:0;">No matches yet. Create one above or click Compete in a friend&rsquo;s chat!</p>';
  };
  if (_duelsCache.length) _renderDuelsList(_duelsCache);

  // Fetch friends & duels independently with deduplication & SWR freshness
  if (!_friendsInFlight && (!state._friendsFetchedAt || (Date.now() - state._friendsFetchedAt) > 12000)) {
    _friendsInFlight = api("/api/friends").then((fData) => {
      _saveFriendsToStorage(fData);
      state.friendIds = new Set((fData.friend_ids || []).map(String));
      state.friendIdsLoaded = true;
      state._friendsFetchedAt = Date.now();
      const friends = fData.friends || [];
      const incoming = fData.incoming || [];
      const outgoing = fData.outgoing || [];
      const nudges = fData.incoming_nudges || [];
      _friendsCache = friends;
      _incomingReqsCache = incoming;
      _outgoingReqsCache = outgoing;
      _quickAddCache = fData.quick_add || [];
      _renderRequestsPanel();
      _updateFriendsNotifDot(friends, incoming);
      _checkNewlyAcceptedFriends(friends);
      _renderFriendsSidebar(friends, incoming, nudges);
      if (_activeChatFriend) {
        const updated = friends.find((f) => String(f.id) === String(_activeChatFriend.id));
        if (updated) {
          _activeChatFriend = updated;
          _renderChatHeader(updated);
        }
      }
    }).catch((err) => {
      if (!_friendsCache.length && el("friends-list-box")) {
        el("friends-list-box").innerHTML = `<div class="feedback-err" style="margin:12px;">${esc(err.message || "Could not load friends.")}</div>`;
      }
    }).finally(() => { _friendsInFlight = null; });
  }

  if (!_duelsInFlight && (!state._duelsFetchedAt || (Date.now() - state._duelsFetchedAt) > 15000)) {
    _duelsInFlight = api("/api/duels").then((dData) => {
      _duelsCache = dData.duels || [];
      state._duelsFetchedAt = Date.now();
      _renderDuelsList(_duelsCache);
    }).catch(() => {}).finally(() => { _duelsInFlight = null; });
  }
}

function _renderChatHeader(f) {
  if (!f) return;
  if (el("fr-chat-avatar-wrap")) el("fr-chat-avatar-wrap").innerHTML = _frAvatarHtml(f).replace(/^<div[^>]*>|<\/div>$/g, "");
  const chatNameEl = el("fr-chat-name");
  if (chatNameEl) {
    chatNameEl.textContent = f.full_name || "Friend";
    chatNameEl.style.cursor = "pointer";
    chatNameEl.title = "View Profile";
    chatNameEl.onclick = () => openPublicProfile(f.id);
  }
  const chatAvEl = el("fr-chat-avatar-wrap");
  if (chatAvEl) {
    chatAvEl.style.cursor = "pointer";
    chatAvEl.title = "View Profile";
    chatAvEl.onclick = () => openPublicProfile(f.id);
  }
  const stEl = el("fr-chat-status");
  if (stEl) {
    stEl.textContent = f.status_label || (f.online ? "Coding now" : "Offline");
    stEl.classList.toggle("online", !!f.online);
  }
  const sb = el("fr-chat-streak-badge");
  const fst = f.friend_streak || {};
  if (sb) {
    const html = _frStreakBadgeHtml(fst);
    if (html) {
      sb.classList.remove("hidden");
      sb.innerHTML = html.replace(/^<span[^>]*>|<\/span>$/g, "");
    } else {
      sb.classList.add("hidden");
      sb.innerHTML = "";
    }
  }
  const nudgeBtn = el("fr-chat-nudge-btn");
  if (nudgeBtn) {
    const showNudge = fst.state === "waiting_friend";
    nudgeBtn.classList.toggle("hidden", !showNudge);
    nudgeBtn.disabled = !!fst.nudged_today;
    nudgeBtn.title = fst.nudged_today ? "Nudged" : "Nudge";
    nudgeBtn.setAttribute("aria-label", fst.nudged_today ? "Nudged" : "Nudge");
    nudgeBtn.classList.toggle("is-nudged", !!fst.nudged_today);
  }
}

const _friendChatCache = Object.create(null);
const _chatLastSeenByFriend = Object.create(null);
let _chatSwitchSeq = 0;

function _renderFriendChatThread(f, msgs, scrollBottom, nearBottom) {
  const box = el("fr-chat-messages");
  if (!box || !f) return;
  const fAv = (f.avatar_data || "").trim();
  const fInit = (f.full_name || "F").trim().charAt(0).toUpperCase();
  const avBubble = fAv.startsWith("data:image/") || fAv.startsWith("http")
    ? `<span class="fr-msg-av"><img src="${esc(fAv)}" alt=""></span>`
    : `<span class="fr-msg-av">${esc(fInit)}</span>`;
  box.innerHTML = msgs.length
    ? msgs.map((m) => {
        if (m.unsent) {
          return `<div class="fr-msg-row ${m.is_me ? "me" : "them"}">${m.is_me ? "" : avBubble}<div class="fr-msg ${m.is_me ? "me" : "them"} unsent"><div>Message unsent</div></div></div>`;
        }
        return `<div class="fr-msg-row ${m.is_me ? "me" : "them"}" data-mid="${esc(m.id)}">${m.is_me ? "" : avBubble}<div class="fr-msg ${m.is_me ? "me" : "them"}" data-mid="${esc(m.id)}" data-isme="${m.is_me ? "1" : "0"}" onclick="toggleMsgActions(this, this.dataset.mid, this.dataset.isme === '1')"><div>${esc(m.text)}</div><div class="fr-msg-time">${esc(_fmtMsgTime(m.ts))}</div></div></div>`;
      }).join("")
    : `<div class="muted" style="text-align:center;padding:32px 12px;font-size:13px;">No messages yet. Say hi!</div>`;
  if (scrollBottom || nearBottom) {
    box.scrollTop = box.scrollHeight;
  }
}

function openFriendChat(friendId) {
  const f = _friendsCache.find((x) => String(x.id) === String(friendId));
  if (!f) return;
  const fid = String(f.id);
  const mySeq = ++_chatSwitchSeq;
  _activeChatFriend = f;
  _lastChatRenderSig = "";
  if (f.last_message && f.last_message.ts) _markChatSeen(f.id, f.last_message.ts);
  el("friends-chats-pane")?.classList.add("chat-open");
  el("fr-chat-empty")?.classList.add("hidden");
  el("fr-chat-active")?.classList.remove("hidden");
  document.querySelectorAll(".fr-row").forEach((r) => {
    const isMeRow = String(r.dataset.fid || "") === fid;
    r.classList.toggle("active", isMeRow);
    if (isMeRow) r.querySelector(".fr-unread-dot")?.remove();
  });
  _updateFriendsNotifDot(_friendsCache, []);
  _renderChatHeader(f);

  // Immediately clear previous user's messages — render cached thread instantly (0ms) or show lightweight loader
  const box = el("fr-chat-messages");
  const cached = _friendChatCache[fid];
  if (cached && Array.isArray(cached.messages)) {
    f.blocked_by_me = !!cached.blocked_by_me;
    f.blocked_by_them = !!cached.blocked_by_them;
    f.archived = !!cached.archived;
    _syncChatBlockedUI(f);
    const lastMsg = cached.messages.length ? cached.messages[cached.messages.length - 1] : null;
    _lastChatRenderSig = `${fid}:${cached.messages.length}:${lastMsg ? Number(lastMsg.ts || 0) : 0}`;
    _renderFriendChatThread(f, cached.messages, true, true);
  } else if (box) {
    box.innerHTML = `<div class="muted" style="text-align:center;padding:36px 12px;font-size:13px;">Loading messages&hellip;</div>`;
  }

  _fetchChatMessages(f.id, !cached, mySeq);
  startFriendChatPolling();
  setTimeout(() => el("fr-chat-input")?.focus(), 80);
}

function closeFriendChatMobile() {
  el("friends-chats-pane")?.classList.remove("chat-open");
}

function stopFriendChatPolling() {
  if (_chatPollTimer) { clearInterval(_chatPollTimer); _chatPollTimer = null; }
  if (typeof _sbRtLeave === "function") _sbRtLeave("chat");
}

let _chatPollBusy = false;
function startFriendChatPolling() {
  stopFriendChatPolling();
  let intervalMs = 900;
  if (typeof _sbRtJoinChat === "function" && _activeChatFriend && state.user) {
    _sbRtJoinChat(state.user.id, _activeChatFriend.id, async () => {
      if (!_activeChatFriend || state.activeView !== "duels" || _chatPollBusy) return;
      _chatPollBusy = true;
      try { await _fetchChatMessages(_activeChatFriend.id, false, _chatSwitchSeq); } finally { _chatPollBusy = false; }
    });
    if (_sbRtState.connected) intervalMs = 20000;
  }
  _chatPollTimer = setInterval(async () => {
    if (!_activeChatFriend || state.activeView !== "duels") { stopFriendChatPolling(); return; }
    if (document.visibilityState !== "visible" || _chatPollBusy) return;
    _chatPollBusy = true;
    try { await _fetchChatMessages(_activeChatFriend.id, false, _chatSwitchSeq); } finally { _chatPollBusy = false; }
  }, intervalMs);
}

function _syncSidebarFriendRow(friendId, opts) {
  const row = document.querySelector(`.fr-row[data-fid="${CSS.escape(String(friendId))}"]`);
  if (!row) return;
  if (opts && typeof opts.preview === "string") {
    const sub = row.querySelector(".fr-row-sub");
    if (sub) sub.textContent = opts.preview;
  }
  if (opts && typeof opts.online === "boolean") {
    const avWrap = row.querySelector(".fr-av-wrap");
    if (avWrap) {
      let dot = avWrap.querySelector(".fr-online-dot");
      if (opts.online && !dot) {
        avWrap.insertAdjacentHTML("beforeend", '<span class="fr-online-dot" title="Coding now"></span>');
      } else if (!opts.online && dot) {
        dot.remove();
      }
    }
  }
}

async function _fetchChatMessages(friendId, scrollBottom, reqSeq) {
  const fid = String(friendId);
  try {
    const cached = !scrollBottom ? _friendChatCache[fid] : null;
    const cMsgs = cached && Array.isArray(cached.messages) ? cached.messages : null;
    const cLastTs = cMsgs && cMsgs.length ? Number(cMsgs[cMsgs.length - 1].ts || 0) : -1;
    const qs = (cMsgs && cLastTs >= 0) ? `?since_ts=${cLastTs}&count=${cMsgs.length}` : "";
    const res = await api(`/api/chat/${encodeURIComponent(friendId)}${qs}`);
    if (res && res.unchanged) {
      if (reqSeq !== undefined && reqSeq !== _chatSwitchSeq) return;
      if (!_activeChatFriend || String(_activeChatFriend.id) !== fid) return;
      if (res.presence) {
        _activeChatFriend.online = res.presence.online;
        _activeChatFriend.status_label = res.presence.status_label;
        _syncSidebarFriendRow(friendId, { online: !!res.presence.online });
        _renderChatHeader(_activeChatFriend);
      }
      return;
    }
    const msgs = res.messages || [];
    // Always cache response for instant switching later
    _friendChatCache[fid] = {
      messages: msgs,
      blocked_by_me: !!res.blocked_by_me,
      blocked_by_them: !!res.blocked_by_them,
      archived: !!res.archived,
      presence: res.presence || null,
      friend_streak: res.friend_streak || null,
    };
    // Discard stale responses if user already switched to another friend
    if (reqSeq !== undefined && reqSeq !== _chatSwitchSeq) return;
    if (!_activeChatFriend || String(_activeChatFriend.id) !== fid) return;

    if (res.presence) {
      _activeChatFriend.online = res.presence.online;
      _activeChatFriend.status_label = res.presence.status_label;
      _syncSidebarFriendRow(friendId, { online: !!res.presence.online });
    }
    if (res.friend_streak) _activeChatFriend.friend_streak = res.friend_streak;
    _renderChatHeader(_activeChatFriend);

    const box = el("fr-chat-messages");
    if (!box) return;
    const nearBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 80;
    const lastIn = [...msgs].reverse().find((m) => m && !m.is_me && m.id);
    const prevSeenIn = _chatLastSeenByFriend[fid];
    if (lastIn && prevSeenIn && prevSeenIn !== lastIn.id) {
      _playNotificationSound();
      hideChatTypingIndicator();
    }
    if (lastIn) _chatLastSeenByFriend[fid] = lastIn.id;

    const lastMsg = msgs.length ? msgs[msgs.length - 1] : null;
    const lastTs = lastMsg ? Number(lastMsg.ts || 0) : 0;
    if (lastMsg) {
      const prevTxt = `${lastMsg.is_me ? "You: " : ""}${String(lastMsg.text || "").slice(0, 42)}`;
      _activeChatFriend.last_message = { text: lastMsg.text, ts: lastTs, is_me: lastMsg.is_me };
      _syncSidebarFriendRow(friendId, { preview: prevTxt });
    }
    if (lastTs > 0) {
      _markChatSeen(friendId, lastTs);
      _updateFriendsNotifDot(_friendsCache, _incomingReqsCache);
    }
    _activeChatFriend.blocked_by_me = !!res.blocked_by_me;
    _activeChatFriend.blocked_by_them = !!res.blocked_by_them;
    _activeChatFriend.archived = !!res.archived;
    _syncChatBlockedUI(_activeChatFriend);

    const sig = `${fid}:${msgs.length}:${lastTs}`;
    if (!scrollBottom && sig === _lastChatRenderSig) return;
    _lastChatRenderSig = sig;
    _renderFriendChatThread(_activeChatFriend, msgs, scrollBottom, nearBottom);
  } catch (_) {}
}

function _playNotificationSound() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!window._tgAudioCtx) window._tgAudioCtx = new Ctx();
    const ctx = window._tgAudioCtx;
    const fire = () => {
      const t = ctx.currentTime;
      // Soft warm marimba/pop incoming chime (G5 -> C6)
      [[783.99, 0.0, 0.16, 0.18], [1046.50, 0.09, 0.22, 0.34]].forEach(([hz, off, vol, dur]) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "sine";
        o.frequency.setValueAtTime(hz, t + off);
        g.gain.setValueAtTime(0.001, t + off);
        g.gain.linearRampToValueAtTime(vol, t + off + 0.009);
        g.gain.exponentialRampToValueAtTime(0.0005, t + off + dur);
        o.connect(g); g.connect(ctx.destination);
        o.start(t + off); o.stop(t + off + dur + 0.02);
      });
    };
    if (ctx.state === "suspended") ctx.resume().then(fire).catch(() => {});
    else fire();
  } catch (_) {}
}

document.addEventListener("pointerdown", () => {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx && !window._tgAudioCtx) window._tgAudioCtx = new Ctx();
    if (window._tgAudioCtx && window._tgAudioCtx.state === "suspended") window._tgAudioCtx.resume().catch(() => {});
  } catch (_) {}
}, { once: true });

function _playTelegramSendSound() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!window._tgAudioCtx) window._tgAudioCtx = new Ctx();
    const ctx = window._tgAudioCtx;
    const fire = () => {
      const t = ctx.currentTime;
      // Tight, silky Telegram "swish" air breath
      const len = Math.floor(ctx.sampleRate * 0.055);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const env = Math.sin((i / len) * Math.PI);
        d[i] = (Math.random() * 2 - 1) * env;
      }
      const n = ctx.createBufferSource(); n.buffer = buf;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 1.4;
      bp.frequency.setValueAtTime(1800, t);
      bp.frequency.exponentialRampToValueAtTime(4200, t + 0.05);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, t);
      ng.gain.linearRampToValueAtTime(0.11, t + 0.014);
      ng.gain.exponentialRampToValueAtTime(0.0005, t + 0.052);
      n.connect(bp); bp.connect(ng); ng.connect(ctx.destination);
      n.start(t); n.stop(t + 0.056);

      // Minimal crisp Telegram water-drop "pip" (660 Hz -> 1046.5 Hz C6)
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(660, t + 0.012);
      o.frequency.exponentialRampToValueAtTime(1046.5, t + 0.054);
      g.gain.setValueAtTime(0.001, t + 0.012);
      g.gain.linearRampToValueAtTime(0.20, t + 0.020);
      g.gain.exponentialRampToValueAtTime(0.0004, t + 0.072);
      o.connect(g); g.connect(ctx.destination);
      o.start(t + 0.012); o.stop(t + 0.076);
    };
    if (ctx.state === "suspended") ctx.resume().then(fire).catch(() => {});
    else fire();
  } catch (_) {}
}

function showChatTypingIndicator() {
  const box = el("fr-chat-messages");
  if (!box || box.querySelector("#fr-typing-row")) return;
  box.insertAdjacentHTML("beforeend", '<div class="fr-typing-row" id="fr-typing-row"><div class="fr-typing-bubble" aria-label="Typing"><span></span><span></span><span></span></div></div>');
  box.scrollTop = box.scrollHeight;
}
function hideChatTypingIndicator() {
  const row = document.getElementById("fr-typing-row");
  if (row) row.remove();
}
window.showChatTypingIndicator = showChatTypingIndicator;
window.hideChatTypingIndicator = hideChatTypingIndicator;

async function sendFriendChatMsg(e) {
  e.preventDefault();
  if (!_activeChatFriend) return;
  if (_activeChatFriend.blocked_by_me || _activeChatFriend.blocked_by_them) {
    showSurpassedToast([], null, 0, "Blocked", "Unblock this user to resume messaging.");
    return;
  }
  const inp = el("fr-chat-input");
  const text = (inp?.value || "").trim();
  if (!text) return;
  const fid = _activeChatFriend.id;
  inp.value = "";

  _playTelegramSendSound();

  // Telegram paper-plane swoop animation
  const sendBtn = el("fr-chat-send-btn");
  if (sendBtn) {
    sendBtn.classList.remove("swoop");
    void sendBtn.offsetWidth;
    sendBtn.classList.add("swoop");
  }

  // Telegram elastic spring fly-up bubble
  const box = el("fr-chat-messages");
  const tmpId = "tmp_" + Date.now();
  if (box) {
    box.insertAdjacentHTML("beforeend", `<div class="fr-msg-row me tg-fly" data-mid="${tmpId}"><div class="fr-msg me"><div>${esc(text)}</div><div class="fr-msg-time">${esc(_fmtMsgTime(Math.floor(Date.now() / 1000)))}</div></div></div>`);
    box.scrollTop = box.scrollHeight;
  }
  _syncSidebarFriendRow(fid, { preview: `You: ${text.slice(0, 42)}` });
  try {
    const res = await api(`/api/chat/${encodeURIComponent(fid)}`, {
      method: "POST",
      body: JSON.stringify({ text }),
    });
    if (res && res.message && res.message.id) {
      const row = box?.querySelector(`[data-mid="${tmpId}"]`);
      if (row) {
        row.dataset.mid = res.message.id;
        const msgEl = row.querySelector(".fr-msg");
        if (msgEl) { msgEl.dataset.mid = String(res.message.id); msgEl.dataset.isme = "1"; msgEl.setAttribute("onclick", "toggleMsgActions(this, this.dataset.mid, this.dataset.isme === '1')"); }
      }
      _lastChatRenderSig = `${fid}:sent:${res.message.ts}`;
      if (location.hostname === "127.0.0.1" || location.hostname === "localhost") { setTimeout(showChatTypingIndicator, 220); setTimeout(hideChatTypingIndicator, 1300); }
    } else {
      _fetchChatMessages(fid, true);
    }
  } catch (err) {
    box?.querySelector(`[data-mid="${tmpId}"]`)?.remove();
    showSurpassedToast([], null, 0, "Could not send", err.message || "Message failed to send.");
  }
}

function toggleArchivedFolder() {
  state._showArchivedChats = !state._showArchivedChats;
  loadDuelsView();
}

function _syncChatBlockedUI(f) {
  const bar = el("fr-chat-blocked-bar");
  const form = el("fr-composer-form");
  if (!bar || !form || !f) return;
  if (f.blocked_by_me) {
    bar.classList.remove("hidden");
    bar.innerHTML = `<span>You blocked <strong>${esc(f.full_name)}</strong>.</span><button type="button" class="btn btn-secondary btn-sm-top" onclick="toggleBlockActiveChat()">Unblock</button>`;
    form.classList.add("hidden");
  } else if (f.blocked_by_them) {
    bar.classList.remove("hidden");
    bar.innerHTML = `<span>You cannot message this user right now.</span>`;
    form.classList.add("hidden");
  } else {
    bar.classList.add("hidden");
    form.classList.remove("hidden");
  }
}

function toggleMsgActions(msgEl, msgId, isMe) {
  if (!msgEl || !msgId || msgId.startsWith("tmp_")) return;
  const existing = msgEl.querySelector(".fr-msg-actions");
  document.querySelectorAll(".fr-msg-actions").forEach((n) => n.remove());
  if (existing) return;
  const html = `<div class="fr-msg-actions" onclick="event.stopPropagation()">${isMe ? `<button type="button" class="fr-msg-act-btn danger" data-mid="${esc(msgId)}" onclick="deleteChatMsg(this.dataset.mid,'everyone')">Unsend for Everyone</button>` : ""}<button type="button" class="fr-msg-act-btn" data-mid="${esc(msgId)}" onclick="deleteChatMsg(this.dataset.mid,'me')">Delete for Me</button></div>`;
  msgEl.insertAdjacentHTML("beforeend", html);
}

async function deleteChatMsg(msgId, mode) {
  if (!_activeChatFriend) return;
  const fid = _activeChatFriend.id;
  try {
    const res = await api(`/api/chat/${encodeURIComponent(fid)}/delete`, {
      method: "POST",
      body: JSON.stringify({ msg_id: msgId, mode }),
    });
    if (res.ok) {
      _lastChatRenderSig = "";
      _fetchChatMessages(fid, false);
    }
  } catch (err) {
    showSurpassedToast([], null, 0, "Error", err.message || "Could not delete message.");
  }
}

function toggleChatOptionsMenu(e) {
  if (e) e.stopPropagation();
  const menu = el("fr-chat-menu");
  if (!menu || !_activeChatFriend) return;
  const f = _activeChatFriend;
  menu.innerHTML = `
    <button type="button" class="fr-chat-menu-item" onclick="toggleArchiveActiveChat()">${f.archived ? "Unarchive Chat" : "Archive Chat"}</button>
    <button type="button" class="fr-chat-menu-item" onclick="clearActiveChat()">Clear Chat (For Me)</button>
    <button type="button" class="fr-chat-menu-item danger" onclick="toggleBlockActiveChat()">${f.blocked_by_me ? "Unblock User" : "Block User"}</button>
    <button type="button" class="fr-chat-menu-item danger" onclick="unfriendActiveChat()">Unfriend</button>
  `;
  menu.classList.toggle("hidden");
}

document.addEventListener("click", (e) => {
  const m = el("fr-chat-menu");
  const b = el("fr-chat-more-btn");
  if (m && !m.classList.contains("hidden") && !m.contains(e.target) && (!b || !b.contains(e.target))) {
    m.classList.add("hidden");
  }
});

async function toggleArchiveActiveChat() {
  if (!_activeChatFriend) return;
  el("fr-chat-menu")?.classList.add("hidden");
  const res = await api(`/api/chat/${encodeURIComponent(_activeChatFriend.id)}/archive`, { method: "POST" });
  _activeChatFriend.archived = !!res.archived;
  showSurpassedToast([], null, 0, res.archived ? "Archived" : "Unarchived", res.archived ? "Chat moved to Archived." : "Chat restored to main list.");
  loadDuelsView();
}

async function clearActiveChat() {
  if (!_activeChatFriend) return;
  el("fr-chat-menu")?.classList.add("hidden");
  await api(`/api/chat/${encodeURIComponent(_activeChatFriend.id)}/clear`, { method: "POST" });
  _lastChatRenderSig = "";
  _fetchChatMessages(_activeChatFriend.id, true);
  loadDuelsView();
}

async function toggleBlockActiveChat() {
  if (!_activeChatFriend) return;
  el("fr-chat-menu")?.classList.add("hidden");
  const isBlocked = !!_activeChatFriend.blocked_by_me;
  const ep = isBlocked ? "/api/friends/unblock" : "/api/friends/block";
  await api(ep, { method: "POST", body: JSON.stringify({ target_id: _activeChatFriend.id }) });
  _activeChatFriend.blocked_by_me = !isBlocked;
  _syncChatBlockedUI(_activeChatFriend);
  showSurpassedToast([], null, 0, isBlocked ? "Unblocked" : "Blocked", isBlocked ? `${_activeChatFriend.full_name} has been unblocked.` : `${_activeChatFriend.full_name} has been blocked.`);
  loadDuelsView();
}

async function unfriendActiveChat() {
  if (!_activeChatFriend) return;
  el("fr-chat-menu")?.classList.add("hidden");
  const fid = _activeChatFriend.id;
  await removeFriendReq(fid);
  _activeChatFriend = null;
  el("fr-chat-active")?.classList.add("hidden");
  el("fr-chat-empty")?.classList.remove("hidden");
  el("friends-chats-pane")?.classList.remove("chat-open");
}

async function nudgeActiveFriend() {
  if (!_activeChatFriend) return;
  try {
    const res = await api("/api/friends/nudge", {
      method: "POST",
      body: JSON.stringify({ target_id: _activeChatFriend.id }),
    });
    if (res.ok) {
      _activeChatFriend.friend_streak = { ...(_activeChatFriend.friend_streak || {}), nudged_today: true };
      _renderChatHeader(_activeChatFriend);
    }
  } catch (err) {
    alert(err.message || "Could not send nudge.");
  }
}

function duelActiveFriend() {
  if (!_activeChatFriend) return;
  switchFriendsTab("duels");
  challengeUserToDuel(_activeChatFriend.id, _activeChatFriend.full_name);
}

let _activeCompeteRoom = null;
let _cpRoomPollTimer = null;
let _cpArenaTimerIv = null;
let _cpLastKnownDuelStatus = "";
let _cpLastKnownOppScore = 0;

async function loadCompeteStats() {
  try {
    const res = await api("/api/compete/stats");
    const st = (res && res.stats) || {};
    if (el("cp-stat-rating")) el("cp-stat-rating").textContent = String(st.rating || 1000);
    if (el("cp-stat-wins")) el("cp-stat-wins").textContent = String(st.wins || 0);
    if (el("cp-stat-rate")) el("cp-stat-rate").textContent = `${st.win_rate || 0}%`;
    if (el("cp-stat-streak")) el("cp-stat-streak").textContent = String(st.streak || 0);
    if (el("cp-my-meta")) el("cp-my-meta").textContent = `${st.rating || 1000} rating · ${st.wins || 0}W`;
  } catch (_) {}
}

async function createDuelRoom() {
  const sel = el("duel-friend-select");
  const oppId = sel ? sel.value : "";
  const oppName = sel ? (sel.dataset.name || "") : "";
  const difficulty = el("duel-diff-select")?.value || "Any";
  const count = Number(el("duel-count-select")?.value || 3);
  try {
    const res = await api("/api/duels/create", {
      method: "POST",
      body: JSON.stringify({ opponent_id: oppId, opponent_name: oppName, difficulty, count }),
    });
    if (res.duel) {
      pushNotification({
        title: "1v1 Match Created",
        body: oppName ? `Challenged ${oppName} · Code ${res.duel.code}` : `Open room ${res.duel.code} ready — share with a rival!`,
        kind: "compete",
      });
      openDuelArena(res.duel, res.my_id);
    }
  } catch (err) {
    pushNotification({ title: "Could not create match", body: err.message || "Try again.", kind: "compete" });
  }
}

async function joinDuelByCode() {
  const code = (el("duel-join-code")?.value || "").trim().toUpperCase();
  const fb = el("duel-join-fb");
  if (fb) fb.classList.add("hidden");
  if (!code) return;
  try {
    if (code.startsWith("#PR4") || code.startsWith("PR4") || code.startsWith("#PR6") || code.startsWith("PR6")) {
      const res = await api("/api/compete/rooms/join", { method: "POST", body: JSON.stringify({ code }) });
      if (res.room) {
        _activeCompeteRoom = res.room;
        const mode = res.room.mode === "room6" ? "room6" : "room4";
        pushNotification({ title: "Joined Compete Room", body: `Entered ${res.room.code} (${mode === "room6" ? "6-Player" : "4 vs 4"})`, kind: "compete" });
        if (res.room.status === "active") openRoomArena(res.room, res.my_id);
        else { switchCompeteMode(mode); _renderActiveCpRoom(mode); _startCpRoomPolling(); }
      }
      return;
    }
    const res = await api("/api/duels/join", { method: "POST", body: JSON.stringify({ code }) });
    if (res.duel) {
      pushNotification({ title: "Joined 1v1 Match", body: `Entered duel ${res.duel.code}. Good luck!`, kind: "compete" });
      openDuelArena(res.duel, res.my_id);
    }
  } catch (err) {
    if (fb) { fb.textContent = err.message || "Room not found."; fb.classList.remove("hidden"); }
  }
}

async function enterDuelRoom(duelId) {
  try {
    const res = await api(`/api/duels/${encodeURIComponent(duelId)}`);
    if (res.duel) openDuelArena(res.duel, res.my_id);
  } catch (err) {
    pushNotification({ title: "Could not open duel", body: err.message || "Try again.", kind: "compete" });
  }
}

function _startArenaElapsedTimer(startedAtSec) {
  if (_cpArenaTimerIv) { clearInterval(_cpArenaTimerIv); _cpArenaTimerIv = null; }
  const startTs = Number(startedAtSec || 0) * 1000 || Date.now();
  const tick = () => {
    const tEl = el("duel-arena-timer");
    if (!tEl) return;
    const elapsed = Math.max(0, Math.floor((Date.now() - startTs) / 1000));
    tEl.textContent = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;
  };
  tick();
  _cpArenaTimerIv = setInterval(tick, 1000);
}

function openDuelArena(duel, myId) {
  _activeDuel = duel;
  _activeDuel._isRoom = false;
  _activeDuel._myId = String(myId || (state.user && state.user.id) || "");
  _activeDuelProbIdx = 0;
  _duelCodeDrafts = {};
  _cpLastKnownDuelStatus = duel.status || "";
  const opp = Object.values(duel.players || {}).find((p) => String(p.id) !== _activeDuel._myId);
  _cpLastKnownOppScore = opp ? Number(opp.score || 0) : 0;
  el("duels-lobby-wrap")?.classList.add("hidden");
  el("duel-arena-panel")?.classList.remove("hidden");
  el("duel-eval-output")?.classList.add("hidden");
  _startArenaElapsedTimer(duel.started_at || duel.created_at);
  renderDuelArena(true);
  startDuelPolling();
}

function openRoomArena(room, myId) {
  _stopCpRoomPolling();
  _activeCompeteRoom = room;
  _activeDuel = room;
  _activeDuel._isRoom = true;
  _activeDuel._myId = String(myId || (state.user && state.user.id) || "");
  _activeDuelProbIdx = 0;
  _duelCodeDrafts = {};
  _cpLastKnownDuelStatus = room.status || "";
  el("duels-lobby-wrap")?.classList.add("hidden");
  el("duel-arena-panel")?.classList.remove("hidden");
  el("duel-eval-output")?.classList.add("hidden");
  _startArenaElapsedTimer(room.started_at || room.created_at);
  renderDuelArena(true);
  startDuelPolling();
}

function leaveDuelArena() {
  stopDuelPolling();
  if (_cpArenaTimerIv) { clearInterval(_cpArenaTimerIv); _cpArenaTimerIv = null; }
  _activeDuel = null;
  el("duel-arena-panel")?.classList.add("hidden");
  el("duels-lobby-wrap")?.classList.remove("hidden");
  loadCompeteStats();
  if (typeof loadDuelsView === "function") loadDuelsView();
}

let _duelPollInFlight = false;
let _duelPollAbort = null;
let _cpMyPingMs = 0;
let _cpLivePings = {};
let _cpNetDisconnected = false;

function _pingLevel(ms, online = true) {
  if (!online || !ms) return 0;
  if (ms <= 75) return 4;
  if (ms <= 160) return 3;
  if (ms <= 320) return 2;
  return 1;
}

function _updateArenaNetHud(pingsMap = null) {
  if (pingsMap && typeof pingsMap === "object") _cpLivePings = pingsMap;
  const d = _activeDuel;
  if (!d) return;
  const myId = String(d._myId || "");
  const myBars = el("cp-arena-my-bars");
  const myPingEl = el("cp-arena-my-ping");
  if (myBars) myBars.setAttribute("data-level", String(_pingLevel(_cpMyPingMs, !_cpNetDisconnected)));
  if (myPingEl) myPingEl.textContent = _cpMyPingMs ? `${_cpMyPingMs} ms` : "-- ms";

  const opp = Object.values(d.players || {}).find((pl) => String(pl.id) !== myId);
  const oppLbl = el("cp-arena-opp-lbl");
  const oppPingEl = el("cp-arena-opp-ping");
  const oppBars = el("cp-arena-opp-bars");
  if (oppLbl) oppLbl.textContent = opp ? opp.name : (d._isRoom ? "Room" : "Waiting...");
  const oppInfo = opp ? _cpLivePings[String(opp.id)] : null;
  const oppOnline = Boolean(oppInfo && oppInfo.online);
  const oppMs = oppInfo ? Number(oppInfo.ping_ms || 0) : 0;
  if (oppBars) oppBars.setAttribute("data-level", String(opp && opp.is_bot ? 4 : _pingLevel(oppMs, oppOnline)));
  if (oppPingEl) oppPingEl.textContent = opp && opp.is_bot ? "18 ms" : (oppOnline && oppMs ? `${oppMs} ms` : (opp ? "Syncing" : "-- ms"));

  const netWarn = el("cp-arena-net-warn");
  if (netWarn) netWarn.classList.toggle("hidden", !_cpNetDisconnected);
}

async function _measureCompetePing() {
  const t0 = performance.now();
  try {
    const res = await fetch("/api/compete/ping", { credentials: "same-origin", cache: "no-store" });
    if (res.ok) _cpMyPingMs = Math.max(1, Math.round(performance.now() - t0));
  } catch (_) {}
  _updateArenaNetHud();
}

function stopDuelPolling() {
  if (typeof _sbRtLeave === "function") _sbRtLeave("duel");
  if (_duelPollTimer) { clearTimeout(_duelPollTimer); _duelPollTimer = null; }
  if (_duelPollAbort) { try { _duelPollAbort.abort(); } catch (_) {} _duelPollAbort = null; }
  _duelPollInFlight = false;
}

function _scheduleNextDuelPoll() {
  if (_duelPollTimer) { clearTimeout(_duelPollTimer); _duelPollTimer = null; }
  if (!_activeDuel || state.activeView !== "duels" || _activeDuel.status === "finished") return;
  if (document.hidden) return;
  const rtLive = typeof _sbRtState !== "undefined" && _sbRtState.connected;
  const intervalMs = rtLive ? 15000 : (_activeDuel.status === "active" ? 1200 : 2400);
  _duelPollTimer = setTimeout(_runDuelPollTick, intervalMs);
}

async function _runDuelPollTick() {
  if (!_activeDuel || state.activeView !== "duels") { stopDuelPolling(); return; }
  if (document.hidden || _duelPollInFlight) { _scheduleNextDuelPoll(); return; }
  _duelPollInFlight = true;
  const ctrl = new AbortController();
  _duelPollAbort = ctrl;
  const t0 = performance.now();
  try {
    const isRoom = Boolean(_activeDuel._isRoom);
    const curRev = Number(_activeDuel.rev || 1);
    const qs = `?rev=${curRev}${_cpMyPingMs ? `&ping_ms=${_cpMyPingMs}` : ""}`;
    const url = isRoom
      ? `/api/compete/rooms/${encodeURIComponent(_activeDuel.id)}${qs}`
      : `/api/duels/${encodeURIComponent(_activeDuel.id)}${qs}`;
    const res = await api(url, { signal: ctrl.signal });
    _cpMyPingMs = Math.max(1, Math.round(performance.now() - t0));
    if (_cpNetDisconnected) {
      _cpNetDisconnected = false;
      pushNotification({ title: "Connection Restored", body: `Re-synced arena (${_cpMyPingMs} ms).`, kind: "compete" });
    }
    if (res && res.unchanged) {
      _updateArenaNetHud(res.pings || null);
      return;
    }
    const nextObj = isRoom ? res.room : res.duel;
    if (nextObj) {
      nextObj._myId = _activeDuel._myId;
      nextObj._isRoom = isRoom;
      if (!isRoom) {
        if (_cpLastKnownDuelStatus === "waiting" && nextObj.status === "active") {
          pushNotification({ title: "Opponent Joined!", body: `${nextObj.opponent_name || "Rival"} entered duel ${nextObj.code}. Match is live!`, kind: "compete" });
        }
        const opp = Object.values(nextObj.players || {}).find((p) => String(p.id) !== nextObj._myId);
        const oppScore = opp ? Number(opp.score || 0) : 0;
        if (opp && oppScore > _cpLastKnownOppScore) {
          pushNotification({ title: `${opp.name} solved a problem!`, body: `Score is now ${oppScore}/${(nextObj.problems || []).length} in ${nextObj.code}`, kind: "compete" });
          _cpLastKnownOppScore = oppScore;
        }
      }
      if (_cpLastKnownDuelStatus !== "finished" && nextObj.status === "finished") {
        const winLabel = isRoom ? (nextObj.winner_label || "Match Complete") : (nextObj.winner_name || "Match Complete");
        pushNotification({
          title: isRoom ? "Room Match Finished" : (String(nextObj.winner_id) === nextObj._myId ? "Victory! You Won the Duel" : "Duel Complete"),
          body: `Winner: ${winLabel}${nextObj.rating_delta ? ` (±${nextObj.rating_delta} rating)` : ""}`,
          kind: "compete",
        });
        loadCompeteStats();
        _maybeFireCompeteVictory(nextObj, _cpMyPingMs);
      }
      _cpLastKnownDuelStatus = nextObj.status || "";
      _activeDuel = nextObj;
      renderDuelArena(false);
      _updateArenaNetHud(res.pings || null);
      if (_activeDuel.status === "finished") {
        stopDuelPolling();
        if (_cpArenaTimerIv) { clearInterval(_cpArenaTimerIv); _cpArenaTimerIv = null; }
      }
    }
  } catch (err) {
    if (!err || err.name !== "AbortError") {
      _cpNetDisconnected = true;
      _updateArenaNetHud();
    }
  } finally {
    _duelPollInFlight = false;
    _duelPollAbort = null;
    _scheduleNextDuelPoll();
  }
}

function _maybeFireCompeteVictory(matchObj, netMs = 0) {
  if (!matchObj || matchObj.status !== "finished" || typeof window.triggerCompeteVictory !== "function") return;
  const myId = String(matchObj._myId || (state.user && state.user.id) || "");
  const isRoom = Boolean(matchObj._isRoom);
  const mePlayer = (matchObj.players || {})[myId] || {};
  let iWon = false;
  let modeLabel = "1v1 Arena";
  let oppName = "";
  if (isRoom) {
    if (matchObj.mode === "room4") {
      modeLabel = "4 vs 4 Squad";
      iWon = Boolean(matchObj.winner_team && mePlayer.team === matchObj.winner_team);
    } else {
      modeLabel = "6-Player Arena";
      iWon = Boolean(matchObj.winner_label && matchObj.winner_label === mePlayer.name);
    }
  } else {
    iWon = String(matchObj.winner_id || "") === myId;
    const opp = Object.values(matchObj.players || {}).find((p) => String(p.id) !== myId);
    oppName = opp ? opp.name : "";
  }
  if (!iWon) return;
  const totalP = (matchObj.problems || []).length;
  const solvedN = Math.max(0, Number(mePlayer.score || 0));
  const scoreText = totalP ? `${solvedN}/${totalP}` : "";
  window.triggerCompeteVictory({
    matchId: String(matchObj.id || ""),
    solvedCount: solvedN,
    totalCount: totalP,
    scoreText,
    ratingDelta: Number(matchObj.rating_delta || 0),
    modeLabel,
    winnerName: (mePlayer.name || (state.user && state.user.full_name) || ""),
    netMs: Number(netMs || _cpMyPingMs || 0),
  });
}

function startDuelPolling() {
  if (typeof _sbRtJoinDuel === "function" && _activeDuel && _activeDuel.id) {
    _sbRtJoinDuel(_activeDuel.id, Boolean(_activeDuel._isRoom), () => {
      if (_activeDuel && state.activeView === "duels") _runDuelPollTick();
    });
  }
  stopDuelPolling();
  _cpNetDisconnected = false;
  _measureCompetePing();
  _scheduleNextDuelPoll();
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && _activeDuel && state.activeView === "duels" && _activeDuel.status !== "finished") {
    _runDuelPollTick();
  }
});

function copyArenaCode(btn) {
  const code = _activeDuel ? String(_activeDuel.code || "") : "";
  if (!code) return;
  try { navigator.clipboard.writeText(code); } catch (_) {}
  if (btn) { const prev = btn.textContent; btn.textContent = "Copied"; setTimeout(() => { btn.textContent = prev; }, 1200); }
}

async function forfeitActiveDuel() {
  if (!_activeDuel || _activeDuel._isRoom || _activeDuel.status === "finished") return;
  if (!confirm("Forfeit this 1v1 match? Your opponent will be awarded the win.")) return;
  try {
    const res = await api(`/api/duels/${encodeURIComponent(_activeDuel.id)}/forfeit`, { method: "POST", body: "{}" });
    if (res.duel) {
      res.duel._myId = _activeDuel._myId;
      res.duel._isRoom = false;
      _activeDuel = res.duel;
      renderDuelArena(false);
      stopDuelPolling();
      loadCompeteStats();
      pushNotification({ title: "Match Forfeited", body: `Ended duel ${res.duel.code}.`, kind: "compete" });
    }
  } catch (err) {
    pushNotification({ title: "Forfeit failed", body: err.message || "Try again.", kind: "compete" });
  }
}

function selectDuelProblem(idx) {
  if (!_activeDuel) return;
  const probs = _activeDuel.problems || [];
  const curP = probs[_activeDuelProbIdx];
  if (curP && el("duel-code-editor")) _duelCodeDrafts[curP.id] = el("duel-code-editor").value;
  _activeDuelProbIdx = idx;
  el("duel-eval-output")?.classList.add("hidden");
  renderDuelArena(true);
}

function renderDuelArena(resetEditor) {
  const d = _activeDuel;
  if (!d) return;
  const isRoom = Boolean(d._isRoom);
  if (el("duel-arena-code")) el("duel-arena-code").textContent = `${d.code}`;
  if (el("duel-arena-status")) {
    el("duel-arena-status").textContent =
      d.status === "waiting" ? "Waiting for rival" :
      d.status === "finished" ? "Finished" :
      isRoom ? (d.mode === "room4" ? "4v4 Live" : "6P Live") :
      d.is_practice ? "Practice Live" : "1v1 Live";
  }
  el("btn-duel-forfeit")?.classList.toggle("hidden", isRoom || d.status === "finished");

  const probs = d.problems || [];
  const pArr = Object.values(d.players || {});
  if (el("duel-vs-scores")) {
    if (isRoom && d.mode === "room4") {
      const scA = pArr.filter((p) => p.team === "A").reduce((s, p) => s + Number(p.score || 0), 0);
      const scB = pArr.filter((p) => p.team === "B").reduce((s, p) => s + Number(p.score || 0), 0);
      el("duel-vs-scores").innerHTML = `<span>Team Cyan: <strong style="color:#0284c7;">${scA}</strong></span><span class="muted">vs</span><span>Team Indigo: <strong style="color:#4f46e5;">${scB}</strong></span>`;
    } else if (isRoom) {
      const ranked = [...pArr].sort((a, b) => (b.score || 0) - (a.score || 0) || (a.total_ms || 0) - (b.total_ms || 0)).slice(0, 4);
      el("duel-vs-scores").innerHTML = ranked.map((pl, i) => `<span>#${i + 1} ${esc(pl.name)}: <strong style="color:var(--accent);">${pl.score || 0}/${probs.length}</strong></span>`).join('<span class="muted">·</span>');
    } else {
      el("duel-vs-scores").innerHTML = pArr.map((pl) => `<span>${esc(pl.name)}: <strong style="color:var(--accent);">${pl.score || 0}/${probs.length}</strong></span>`).join('<span class="muted">vs</span>');
    }
  }
  const winBan = el("duel-winner-banner");
  if (winBan) {
    const wName = isRoom ? d.winner_label : d.winner_name;
    if (d.status === "finished" && wName) {
      winBan.textContent = `Match Complete! Winner: ${wName}${d.rating_delta ? ` (±${d.rating_delta} rating)` : ""}`;
      winBan.classList.remove("hidden");
    } else winBan.classList.add("hidden");
  }

  const mePlayer = (d.players || {})[d._myId] || { solved: {} };
  const tabsEl = el("duel-prob-tabs");
  if (tabsEl) {
    tabsEl.innerHTML = probs.map((pr, idx) => {
      const done = Boolean((mePlayer.solved || {})[pr.id]);
      return `<button type="button" class="acct-tab ${idx === _activeDuelProbIdx ? "active" : ""}" onclick="selectDuelProblem(${idx})">Q${idx + 1}: ${esc(pr.title.slice(0, 22))}${done ? " ✓" : ""}</button>`;
    }).join("");
  }

  const pr = probs[_activeDuelProbIdx];
  if (pr && resetEditor) {
    const stmtEl = el("duel-prob-statement");
    if (stmtEl) {
      stmtEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
          <h3 style="margin:0;">${esc(pr.title)}</h3>
          <span class="tag">${esc(pr.difficulty)}</span>
        </div>
        <div style="font-size:13.5px;line-height:1.65;white-space:pre-wrap;margin-bottom:14px;">${esc(pr.statement)}</div>
        ${pr.input_format ? `<div style="font-size:12.5px;margin-bottom:8px;"><strong>Input:</strong> ${esc(pr.input_format)}</div>` : ""}
        ${pr.output_format ? `<div style="font-size:12.5px;margin-bottom:10px;"><strong>Output:</strong> ${esc(pr.output_format)}</div>` : ""}
        ${pr.sample_input ? `<div style="font-size:12px;font-weight:700;margin-top:8px;">Sample Input</div><pre class="duel-output">${esc(pr.sample_input)}</pre>` : ""}
        ${pr.sample_output ? `<div style="font-size:12px;font-weight:700;margin-top:8px;">Sample Output</div><pre class="duel-output">${esc(pr.sample_output)}</pre>` : ""}
      `;
    }
    const ed = el("duel-code-editor");
    if (ed) ed.value = _duelCodeDrafts[pr.id] !== undefined ? _duelCodeDrafts[pr.id] : (pr.starter_code || "# write your Python solution here\n");
  }
}

async function submitDuelCode() {
  if (!_activeDuel) return;
  const isRoom = Boolean(_activeDuel._isRoom);
  const probs = _activeDuel.problems || [];
  const pr = probs[_activeDuelProbIdx];
  if (!pr) return;
  const code = el("duel-code-editor")?.value || "";
  const out = el("duel-eval-output");
  if (!code.trim()) {
    if (out) { out.classList.remove("hidden"); out.textContent = "Write your Python solution before submitting."; }
    return;
  }
  _duelCodeDrafts[pr.id] = code;
  const btn = el("btn-duel-submit");
  if (btn) { btn.disabled = true; btn.textContent = "Submitting..."; }
  const t0 = performance.now();
  try {
    const endpoint = isRoom
      ? `/api/compete/rooms/${encodeURIComponent(_activeDuel.id)}/submit`
      : `/api/duels/${encodeURIComponent(_activeDuel.id)}/submit`;
    const res = await api(endpoint, { method: "POST", body: JSON.stringify({ problem_id: pr.id, code }) });
    const totalRttMs = Math.max(1, Math.round(performance.now() - t0));
    const ev = res.eval || {};
    const judgeMs = Number(ev.runtime_ms || 0);
    const netMs = Math.max(1, totalRttMs - judgeMs);
    _cpMyPingMs = netMs;
    const nextObj = isRoom ? res.room : res.duel;
    if (nextObj) {
      nextObj._myId = _activeDuel._myId;
      nextObj._isRoom = isRoom;
      _activeDuel = nextObj;
      renderDuelArena(false);
      _updateArenaNetHud();
    }
    if (out) {
      out.classList.remove("hidden");
      out.textContent = ev.accepted
        ? `ACCEPTED! Passed ${ev.passed_count || 0}/${ev.total_count || 0} tests · Net ${netMs} ms · Judge ${judgeMs} ms`
        : `${ev.status || "Wrong Answer"} — Passed ${ev.passed_count || 0}/${ev.total_count || 0} tests (Net ${netMs} ms).\n${ev.message || ev.error || ""}`;
    }
    if (ev.accepted) {
      pushNotification({
        title: `Accepted: ${pr.title}`,
        body: `Net ${netMs} ms · Judge ${judgeMs} ms in ${_activeDuel.code}`,
        kind: "compete",
      });
      if (_activeDuel.status === "finished") { loadCompeteStats(); _maybeFireCompeteVictory(_activeDuel, netMs); }
    }
  } catch (err) {
    if (out) { out.classList.remove("hidden"); out.textContent = err.message || "Submission failed."; }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Submit"; }
  }
}

window.copyArenaCode = copyArenaCode;
window.forfeitActiveDuel = forfeitActiveDuel;
window.loadCompeteStats = loadCompeteStats;

function updateMbnSlider(instant = false) {
  const nav = el("mobile-bottom-nav");
  const ind = el("mbn-slide-indicator");
  if (!nav || !ind) return;
  const active = nav.querySelector(".mbn-btn.active");
  if (!active || !active.offsetWidth) {
    ind.style.opacity = "0";
    return;
  }
  if (instant) ind.style.transition = "none";
  ind.style.opacity = "1";
  ind.style.width = `${Math.max(24, active.offsetWidth - 8)}px`;
  ind.style.transform = `translateX(${active.offsetLeft + 4}px)`;
  if (instant) {
    void ind.offsetWidth;
    ind.style.transition = "";
  }
}

function updateNavSlider(instant = false) {
  const nav = el("desktop-nav-links");
  const ind = el("nav-slide-indicator");
  if (!nav || !ind) return;
  const active = nav.querySelector(".nav-btn.active:not(.hidden)");
  if (!active || nav.offsetParent === null) {
    ind.style.opacity = "0";
    return;
  }
  nav.classList.add("has-slider");
  const x = active.offsetLeft;
  const w = active.offsetWidth;
  if (instant) {
    const prev = ind.style.transition;
    ind.style.transition = "none";
    ind.style.transform = `translateX(${x}px)`;
    ind.style.width = `${w}px`;
    ind.style.opacity = "1";
    void ind.offsetWidth;
    ind.style.transition = prev || "";
  } else {
    ind.style.transform = `translateX(${x}px)`;
    ind.style.width = `${w}px`;
    ind.style.opacity = "1";
  }
}
window.addEventListener("resize", () => { updateNavSlider(true); updateMbnSlider(true); updateLbTabSlider(true); });


async function deleteDuelMatch(duelId) {
  try {
    const res = await api(`/api/duels/${encodeURIComponent(duelId)}/delete`, { method: "POST" });
    if (res && res.ok) {
      if (_activeDuel && String(_activeDuel.id) === String(duelId)) leaveDuelArena();
      else loadDuelsView();
    }
  } catch (err) {
    alert(err.message || "Could not remove match.");
  }
}


// ==================== FREE FIRE RANK-UP BADGE CELEBRATION ====================
const _ffBadgeQueue = [];
let _ffBadgeShowing = false;
let _ffCheckTimer = null;

let _ffAudioCtx = null;
function _getBadgeAudioCtx() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!_ffAudioCtx || _ffAudioCtx.state === "closed") _ffAudioCtx = new AudioCtx();
  if (_ffAudioCtx.state === "suspended") {
    try { _ffAudioCtx.resume(); } catch (_) {}
  }
  return _ffAudioCtx;
}
["pointerdown", "touchstart", "keydown"].forEach((evName) => {
  window.addEventListener(evName, () => {
    try { _getBadgeAudioCtx(); } catch (_) {}
  }, { once: true, passive: true });
});

function _playRankUpFanfare(badge, isFirst) {
  try {
    const ctx = _getBadgeAudioCtx();
    if (!ctx) return;
    const run = () => _scheduleBadgeSound(ctx, badge, isFirst);
    if (ctx.state === "suspended") {
      ctx.resume().then(run).catch(() => {});
    } else {
      run();
    }
  } catch (_) {}
}

function _scheduleBadgeSound(ctx, badge, isFirst) {
  try {
    const now = ctx.currentTime;
    const id = (badge && badge.id) || "syntax-forger";
    const peakOffset = isFirst ? 2.32 : 0.34;
    const noteStepMult = isFirst ? 2.15 : 1.0; // Slow, grand epic pacing on first-time earn
    const sustainMult = isFirst ? 2.2 : 1.0;

    // 20 unique badge sound signatures: [wave, harmonicWave, riserStart, riserEnd, impactHz, chord[], stepSec, metallicPingHz]
    const RECIPES = {
      "syntax-forger":       ["triangle", "sine",     110, 340, 155, [261.63, 392.00, 523.25, 659.25], 0.075, 1567.98],
      "algorithm-crafter":   ["sine",     "triangle", 140, 460, 130, [293.66, 440.00, 587.33, 739.99, 880.00], 0.07, 1760.00],
      "runtime-optimizer":   ["sine",     "sine",     180, 720, 165, [329.63, 493.88, 659.25, 830.61, 1318.51], 0.06, 2637.02],
      "systems-architect":   ["triangle", "sine",     120, 500, 115, [369.99, 554.37, 739.99, 932.33, 1108.73], 0.075, 2217.46],
      "kernel-sovereign":    ["sawtooth", "triangle",  85, 540,  90, [261.63, 392.00, 523.25, 659.25, 783.99, 1046.50], 0.085, 2093.00],
      "pythonic-core":       ["sine",     "triangle", 130, 400, 135, [261.63, 329.63, 392.00, 523.25, 659.25], 0.08, 1318.51],
      "bytecode-specialist": ["square",   "triangle", 160, 680, 160, [440.00, 554.37, 659.25, 880.00, 1108.73], 0.05, 1760.00],
      "cpython-virtuoso":    ["sine",     "sine",     150, 600, 105, [246.94, 369.99, 493.88, 622.25, 739.99, 987.77], 0.08, 1975.53],
      "streak-3":            ["triangle", "sine",     160, 440, 175, [392.00, 493.88, 587.33, 783.99], 0.07, 1567.98],
      "streak-7":            ["sawtooth", "sine",     190, 780, 185, [440.00, 659.25, 880.00, 1174.66], 0.055, 2349.32],
      "streak-25":           ["triangle", "sine",     130, 520, 120, [349.23, 440.00, 523.25, 698.46, 880.00], 0.075, 1760.00],
      "streak-50":           ["sawtooth", "triangle", 100, 640,  98, [293.66, 440.00, 587.33, 880.00, 1174.66], 0.08, 2349.32],
      "streak-100":          ["sine",     "triangle",  92, 720,  88, [261.63, 392.00, 523.25, 783.99, 1046.50, 1318.51], 0.085, 2637.02],
      "dsa-architect":       ["triangle", "sine",     150, 470, 145, [329.63, 415.30, 493.88, 659.25, 830.61], 0.068, 1661.22],
      "query-engine":        ["triangle", "sine",     105, 350, 112, [220.00, 329.63, 440.00, 554.37, 659.25], 0.085, 1318.51],
      "neural-systems":      ["sine",     "triangle", 140, 620, 115, [311.13, 466.16, 622.25, 783.99, 932.33], 0.075, 1864.66],
      "fullstack-compiler":  ["sine",     "triangle", 145, 490, 140, [293.66, 369.99, 440.00, 587.33, 739.99], 0.07, 1479.98],
      "o1-speedrunner":      ["sawtooth", "sine",     220, 980, 190, [523.25, 659.25, 783.99, 1046.50, 1318.51], 0.042, 2637.02],
      "edge-case-debugger":  ["sine",     "triangle", 180, 550, 155, [587.33, 587.33, 880.00, 1174.66], 0.09, 2349.32],
      "code-vanguard":       ["triangle", "sine",     110, 660,  98, [349.23, 523.25, 698.46, 880.00, 1046.50, 1396.91], 0.08, 2793.83],
    };
    const [wave, harmWave, rStart, rEnd, impHz, notes, baseStep, pingHz] = RECIPES[id] || RECIPES["syntax-forger"];
    const step = baseStep * noteStepMult;

    const master = ctx.createGain();
    master.gain.setValueAtTime(1.0, now);
    master.connect(ctx.destination);

    // 1) Slow epic charge-up swell + deep cinematic sub-drone on first-time earn
    if (isFirst) {
      const drone = ctx.createOscillator();
      const droneG = ctx.createGain();
      drone.type = "sine";
      drone.frequency.setValueAtTime(notes[0] * 0.25, now + 0.02);
      droneG.gain.setValueAtTime(0.001, now + 0.02);
      droneG.gain.linearRampToValueAtTime(0.18, now + peakOffset * 0.75);
      droneG.gain.exponentialRampToValueAtTime(0.001, now + peakOffset + 2.4);
      drone.connect(droneG).connect(master);
      drone.start(now + 0.02);
      drone.stop(now + peakOffset + 2.45);
    }

    const riser = ctx.createOscillator();
    const riserFilt = ctx.createBiquadFilter();
    const riserGain = ctx.createGain();
    riser.type = "sine";
    riser.frequency.setValueAtTime(rStart, now + 0.02);
    riser.frequency.exponentialRampToValueAtTime(rEnd, now + peakOffset);
    riserFilt.type = "lowpass";
    riserFilt.frequency.setValueAtTime(280, now + 0.02);
    riserFilt.frequency.exponentialRampToValueAtTime(2800, now + peakOffset);
    riserGain.gain.setValueAtTime(0.001, now + 0.02);
    riserGain.gain.exponentialRampToValueAtTime(0.18, now + peakOffset - 0.03);
    riserGain.gain.exponentialRampToValueAtTime(0.001, now + peakOffset + 0.22);
    riser.connect(riserFilt).connect(riserGain).connect(master);
    riser.start(now + 0.02);
    riser.stop(now + peakOffset + 0.25);

    // 2) Heavy cinematic lock-in boom
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = "triangle";
    sub.frequency.setValueAtTime(impHz, now + peakOffset);
    sub.frequency.exponentialRampToValueAtTime(32, now + peakOffset + (isFirst ? 0.85 : 0.42));
    subGain.gain.setValueAtTime(0.001, now + peakOffset);
    subGain.gain.linearRampToValueAtTime(isFirst ? 0.52 : 0.42, now + peakOffset + 0.035);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + peakOffset + (isFirst ? 0.92 : 0.46));
    sub.connect(subGain).connect(master);
    sub.start(now + peakOffset);
    sub.stop(now + peakOffset + (isFirst ? 0.98 : 0.5));

    // 3) Slow, lush layered harmonic fanfare
    notes.forEach((freq, idx) => {
      const t = now + peakOffset + 0.07 + idx * step;
      const baseVol = wave === "sawtooth" || wave === "square" ? 0.14 : 0.26;
      const layers = [
        [wave, freq, baseVol, 0.85 * sustainMult],
        [harmWave, freq * 1.5, 0.10, 0.72 * sustainMult],
      ];
      if (isFirst) layers.push(["sine", freq * 0.5, 0.14, 1.15 * sustainMult]);
      layers.forEach(([w, f, vol, dur]) => {
        const osc = ctx.createOscillator();
        const filt = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = w;
        osc.frequency.setValueAtTime(f, t);
        filt.type = "lowpass";
        filt.frequency.setValueAtTime(w === "sawtooth" || w === "square" ? 2100 : 5200, t);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(vol, t + (isFirst ? 0.06 : 0.02));
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        osc.connect(filt).connect(g).connect(master);
        osc.start(t);
        osc.stop(t + dur + 0.06);
      });
    });

    // 4) Shimmering slow crystalline crest bell
    const pingT = now + peakOffset + 0.12 + notes.length * step;
    const pingDur = isFirst ? 2.1 : 1.15;
    const ping = ctx.createOscillator();
    const pingG = ctx.createGain();
    ping.type = "sine";
    ping.frequency.setValueAtTime(pingHz, pingT);
    pingG.gain.setValueAtTime(0.001, pingT);
    pingG.gain.linearRampToValueAtTime(0.18, pingT + (isFirst ? 0.05 : 0.015));
    pingG.gain.exponentialRampToValueAtTime(0.001, pingT + pingDur);
    ping.connect(pingG).connect(master);
    ping.start(pingT);
    ping.stop(pingT + pingDur + 0.06);
  } catch (_) {}
}

function _ensureBadgeUnlockOverlay() {
  let ov = document.getElementById("badge-unlock-overlay");
  if (!ov) {
    ov = document.createElement("div");
    ov.id = "badge-unlock-overlay";
    ov.setAttribute("role", "dialog");
    ov.setAttribute("aria-modal", "true");
    document.body.appendChild(ov);
    ov.addEventListener("click", (e) => {
      if (e.target === ov) _nextBadgeCelebration();
    });
  }
  return ov;
}

function _renderNextBadgeCelebration() {
  if (!_ffBadgeQueue.length) {
    _stopBadgeVfxCanvas();
    _ffBadgeShowing = false;
    const ov = document.getElementById("badge-unlock-overlay");
    if (ov) ov.classList.remove("open");
    return;
  }
  _ffBadgeShowing = true;
  const item = _ffBadgeQueue.shift();
  const b = item.badge;
  const isFirst = !!item.firstTime;
  const remaining = _ffBadgeQueue.length;
  const u = state.user || {};
  const publicId = String(u.id || "CODER").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 16);
  const now = new Date();
  const certId = `${b.code || "PRK"}-${publicId}`;
  const credUrl = `https://pirank.online/credential/${encodeURIComponent(b.id)}/${encodeURIComponent(publicId)}`;
  const addUrl =
    "https://www.linkedin.com/profile/add?startTask=CERTIFICATION_NAME" +
    `&name=${encodeURIComponent(`Pi Rank — ${b.name} (Programming)`)}` +
    `&organizationName=${encodeURIComponent("Pi Rank")}` +
    `&issueYear=${now.getFullYear()}&issueMonth=${now.getMonth() + 1}` +
    `&certUrl=${encodeURIComponent(credUrl)}` +
    `&certId=${encodeURIComponent(certId)}`;

  const sparks = Array.from({ length: 14 }, (_, i) => {
    const ang = Math.round((360 / 14) * i + (i % 2 ? 8 : -5));
    const dist = 105 + (i % 3) * 28;
    return `<span class="ff-spark" style="--ang:${ang}deg;--dist:${dist}px;"></span>`;
  }).join("");

  const svgHtml = (window.PiRankBadges && window.PiRankBadges.renderBadgeSVG(b.id, "ff")) || "";
  const ov = _ensureBadgeUnlockOverlay();
  ov.style.setProperty("--ff-accent", b.accent || "#2997ff");
  ov.innerHTML = `
    <canvas id="ff-vfx-canvas"></canvas>
    <div class="ff-stage" style="--ff-accent:${b.accent || "#2997ff"};">
      <div class="ff-top-congrats">
        <div class="ff-congrats-kicker">CONGRATULATIONS</div>
        <div class="ff-congrats-line">You earned <strong>${esc(b.name)}</strong></div>
      </div>
      <div class="ff-emblem-arena">
        <div class="ff-rays"></div>
        <div class="ff-shockwave s1"></div>
        <div class="ff-shockwave s2"></div>
        <div class="ff-sparks">${sparks}</div>
        <div class="ff-badge-wrap">
          ${svgHtml}
          <div class="ff-sheen"></div>
        </div>
      </div>
      <div class="ff-eyebrow">${isFirst ? (remaining > 0 ? `NEW BADGE UNLOCKED · +${remaining} MORE` : "NEW BADGE UNLOCKED") : "VERIFIED CREDENTIAL"}</div>
      <h2 class="ff-title">${esc(b.name)}</h2>
      <div class="ff-meta">${esc(b.code)} · ${esc((window.PiRankBadges && window.PiRankBadges.getDynamicRarity) ? window.PiRankBadges.getDynamicRarity(b.id).rarity : b.rarity)} · ${esc((window.PiRankBadges && window.PiRankBadges.getDynamicRarity) ? window.PiRankBadges.getDynamicRarity(b.id).label : b.tier)}</div>
      <p class="ff-desc">${esc(b.req || b.subtitle)}</p>
      <div class="ff-actions">
        <a class="ff-btn-ghost" href="${addUrl}" target="_blank" rel="noopener noreferrer">Add to LinkedIn</a>
        <a class="ff-btn-ghost" href="${credUrl}" target="_blank" rel="noopener noreferrer">View Credential &nearr;</a>
        <button type="button" class="ff-btn-primary" id="ff-next-btn">${remaining > 0 ? `Next Badge (${remaining} left) &rarr;` : "Continue"}</button>
      </div>
    </div>
  `;
  const stage = ov.querySelector(".ff-stage");
  ov.classList.add("open");
  _playRankUpFanfare(b, isFirst);
  void stage.offsetWidth;
  requestAnimationFrame(() => {
    _startBadgeVfxCanvas(document.getElementById("ff-vfx-canvas"), b, isFirst);
    try {
      const badgeWrap = stage.querySelector(".ff-badge-wrap");
      const rays = stage.querySelector(".ff-rays");
      const s1 = stage.querySelector(".ff-shockwave.s1");
      const s2 = stage.querySelector(".ff-shockwave.s2");
      const sheen = stage.querySelector(".ff-sheen");
      const sparksEls = stage.querySelectorAll(".ff-spark");
      const kickerEl = stage.querySelector(".ff-congrats-kicker");
      const congratsLineEl = stage.querySelector(".ff-congrats-line");
      const eyebrow = stage.querySelector(".ff-eyebrow");
      const titleEl = stage.querySelector(".ff-title");
      const metaEl = stage.querySelector(".ff-meta");
      const descEl = stage.querySelector(".ff-desc");
      const actionsEl = stage.querySelector(".ff-actions");

      if (rays) {
        rays.animate([
          { transform: "translate(-50%, -50%) rotate(0deg) scale(0.4)", opacity: 0 },
          { transform: "translate(-50%, -50%) rotate(45deg) scale(1.08)", opacity: 1, offset: 0.12 },
          { transform: "translate(-50%, -50%) rotate(360deg) scale(1)", opacity: 0.9 }
        ], { duration: 12000, iterations: Infinity, easing: "linear" });
      }
      if (badgeWrap && window.PiRankBadges && window.PiRankBadges.animateBadgeElement) {
        window.PiRankBadges.animateBadgeElement(badgeWrap, b.id, isFirst ? "first_unlock" : "celebration", 0);
      }
      stage.animate([
        { transform: "translate3d(0,0,0)" },
        { transform: "translate3d(-7px,5px,0)" },
        { transform: "translate3d(7px,-5px,0)" },
        { transform: "translate3d(-5px,-3px,0)" },
        { transform: "translate3d(4px,3px,0)" },
        { transform: "translate3d(0,0,0)" }
      ], { duration: 420, delay: isFirst ? 2350 : 380, easing: "ease-out" });

      if (s1) {
        s1.animate([
          { opacity: 0.95, transform: "translate(-50%, -50%) scale(0.22)", borderWidth: "6px" },
          { opacity: 0, transform: "translate(-50%, -50%) scale(2.65)", borderWidth: "1px" }
        ], { duration: 1150, delay: isFirst ? 2320 : 360, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "both" });
      }
      if (s2) {
        s2.animate([
          { opacity: 0.75, transform: "translate(-50%, -50%) scale(0.22)", borderWidth: "4px" },
          { opacity: 0, transform: "translate(-50%, -50%) scale(2.9)", borderWidth: "1px" }
        ], { duration: 1300, delay: isFirst ? 2520 : 520, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "both" });
      }
      if (sheen) {
        sheen.animate([
          { transform: "translateX(-150%) skewX(-22deg)", opacity: 0 },
          { transform: "translateX(40%) skewX(-22deg)", opacity: 0.9, offset: 0.4 },
          { transform: "translateX(260%) skewX(-22deg)", opacity: 0 }
        ], { duration: 960, delay: isFirst ? 2620 : 580, easing: "ease-out", fill: "both" });
      }
      sparksEls.forEach((sp, i) => {
        const ang = Math.round((360 / sparksEls.length) * i + (i % 2 ? 9 : -6));
        const dist = 110 + (i % 3) * 30;
        sp.animate([
          { opacity: 1, transform: `translate(-50%, -50%) rotate(${ang}deg) translateY(0px) scale(1.2)` },
          { opacity: 0, transform: `translate(-50%, -50%) rotate(${ang}deg) translateY(-${dist}px) scale(0.15)` }
        ], { duration: 1200, delay: (isFirst ? 2360 : 380) + (i % 4) * 45, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "both" });
      });
      if (kickerEl) {
        kickerEl.animate([
          { opacity: 0, transform: "translateY(-14px) scale(0.92)", letterSpacing: "0.34em" },
          { opacity: 1, transform: "translateY(0) scale(1)", letterSpacing: "0.22em" }
        ], { duration: 760, delay: isFirst ? 900 : 120, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" });
      }
      if (congratsLineEl) {
        congratsLineEl.animate([
          { opacity: 0, transform: "translateY(-12px) scale(0.94)", filter: "blur(6px)" },
          { opacity: 1, transform: "translateY(0) scale(1)", filter: "blur(0px)" }
        ], { duration: 840, delay: isFirst ? 1280 : 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" });
      }
      [
        [eyebrow, isFirst ? 2550 : 520],
        [titleEl, isFirst ? 2720 : 620],
        [metaEl, isFirst ? 2860 : 700],
        [descEl, isFirst ? 2980 : 780],
        [actionsEl, isFirst ? 3140 : 860]
      ].forEach(([node, d]) => {
        if (!node) return;
        node.animate([
          { opacity: 0, transform: "translateY(18px) scale(0.96)" },
          { opacity: 1, transform: "translateY(0) scale(1)" }
        ], { duration: 640, delay: d, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "both" });
      });
    } catch (_) {
      stage.classList.add("impact");
    }
  });
  const nextBtn = document.getElementById("ff-next-btn");
  if (nextBtn) nextBtn.addEventListener("click", _nextBadgeCelebration);
}

function _nextBadgeCelebration() {
  const ov = document.getElementById("badge-unlock-overlay");
  if (ov && !_ffBadgeQueue.length) {
    _stopBadgeVfxCanvas();
    ov.classList.remove("open");
    _ffBadgeShowing = false;
    return;
  }
  _renderNextBadgeCelebration();
}

function trackGA(eventName, params) {
  try {
    if (typeof window.gtag === "function") {
      window.gtag("event", eventName, params || {});
    }
  } catch (_) {}
}
function enqueueBadgeCelebrations(badges, isFirstTime = true) {
  if (!Array.isArray(badges) || !badges.length) return;
  if (isFirstTime) { badges.forEach((b) => trackGA("badge_earned", { badge_id: b.id || "", badge_name: b.title || b.name || b.id || "" })); }
  badges.forEach((b) => _ffBadgeQueue.push({ badge: b, firstTime: !!isFirstTime }));
  if (!_ffBadgeShowing) _renderNextBadgeCelebration();
}

window.replayBadgeUnlock = function (badgeId) {
  if (!window.PiRankBadges) return;
  const b = window.PiRankBadges.resolveBadge(badgeId);
  if (b) enqueueBadgeCelebrations([b], false);
};

function _seenBadgesStorageKey() {
  const uid = state.user && state.user.id ? String(state.user.id) : "";
  return uid ? `pyrank_seen_badges_v2_${uid}` : "";
}

function checkBadgesAgainstResults(res, allowCelebrate) {
  if (!res || !window.PiRankBadges || !state.user) return;
  const key = _seenBadgesStorageKey();
  if (!key) return;
  const evaluated = _buildEarnedBadgesList(res);
  const earnedNow = evaluated.filter((b) => b.earned);
  const earnedIds = earnedNow.map((b) => b.id);
  let stored = null;
  try {
    const raw = localStorage.getItem(key);
    if (raw) stored = JSON.parse(raw);
  } catch (_) {}

  if (!Array.isArray(stored)) {
    // First seed: remember already-earned badges without spamming old ones
    try { localStorage.setItem(key, JSON.stringify(earnedIds)); } catch (_) {}
    return;
  }

  const seenSet = new Set(stored);
  const newlyEarned = earnedNow.filter((b) => !seenSet.has(b.id));
  if (newlyEarned.length) {
    const merged = Array.from(new Set([...stored, ...earnedIds]));
    try { localStorage.setItem(key, JSON.stringify(merged)); } catch (_) {}
    if (allowCelebrate) enqueueBadgeCelebrations(newlyEarned);
  }
}

function scheduleBadgeUnlockCheck(allowCelebrate = false) {
  if (!state.user || !window.PiRankBadges) return;
  clearTimeout(_ffCheckTimer);
  _ffCheckTimer = setTimeout(async () => {
    try {
      const res = await api("/api/results");
      state.resultsData = res;
      state._resultsStale = false;
      state._resultsFetchedAt = Date.now();
      checkBadgesAgainstResults(res, Boolean(allowCelebrate));
    } catch (_) {}
  }, 650);
}



let _ffVfxRaf = null;
function _stopBadgeVfxCanvas() {
  if (_ffVfxRaf) {
    cancelAnimationFrame(_ffVfxRaf);
    _ffVfxRaf = null;
  }
}

function _startBadgeVfxCanvas(canvas, badge, isFirst) {
  const detMs = isFirst ? 2320 : 380;
  _stopBadgeVfxCanvas();
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = window.innerWidth;
  const H = window.innerHeight;
  canvas.width = Math.floor(W * dpr);
  canvas.height = Math.floor(H * dpr);
  ctx.scale(dpr, dpr);

  const cx = W / 2;
  const cy = H / 2 - 36;
  const accent = (badge && badge.accent) || "#2997ff";
  const cat = (badge && badge.category) || "ranks";
  const startTs = performance.now();
  let detonated = false;

  const palettes = {
    ranks: [accent, "#ffffff", "#fde047", "#38bdf8"],
    python: [accent, "#34d399", "#00d2ff", "#ffffff"],
    streaks: [accent, "#fb923c", "#fde047", "#ffffff"],
    core: [accent, "#818cf8", "#38bdf8", "#f0abfc"],
    community: [accent, "#fbbf24", "#f43f5e", "#ffffff"],
  };
  const pal = palettes[cat] || palettes.ranks;
  const glyphs = ["def", "0x", "λ", "py", "{}", "1", "0", "=>", "O(1)"];

  // Phase 1: 3D Z-depth sparkles emerging slowly from deep in the back toward the viewer
  const imploders = Array.from({ length: 78 }, (_, i) => ({
    x: (Math.random() - 0.5) * 680,
    y: (Math.random() - 0.5) * 520,
    z: 220 + Math.random() * 980,
    vz: 3.2 + Math.random() * 4.8,
    size: 1.6 + Math.random() * 2.6,
    col: pal[i % pal.length],
    star: i % 3 === 0,
  }));

  // Phase 2: Explosion & ambient particles
  const bursts = [];
  const rings = [];
  const bolts = [];

  function spawnDetonation() {
    rings.push({ r: 24, maxR: Math.max(W, H) * 0.52, alpha: 0.95, lw: 6, col: accent, speed: 14 });
    rings.push({ r: 10, maxR: Math.max(W, H) * 0.64, alpha: 0.7, lw: 3, col: "#ffffff", speed: 10 });
    rings.push({ r: 4, maxR: Math.max(W, H) * 0.42, alpha: 0.8, lw: 4, col: pal[2], speed: 18 });

    const count = 96;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = cat === "community" ? (8 + Math.random() * 18) : (3.5 + Math.random() * 13);
      bursts.push({
        x: cx, y: cy,
        vx: cat === "community" ? (Math.cos(a) * spd * 1.9) : Math.cos(a) * spd,
        vy: cat === "streaks" ? (Math.sin(a) * spd - 3.5) : Math.sin(a) * spd,
        size: 2 + Math.random() * 4.2,
        col: pal[i % pal.length],
        alpha: 1,
        decay: 0.008 + Math.random() * 0.012,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.18,
        glyph: cat === "python" && i % 3 === 0 ? glyphs[i % glyphs.length] : null,
        shard: cat === "ranks" || cat === "community",
      });
    }

    // Lightning bolts for ranks / streaks / core
    if (cat === "ranks" || cat === "streaks" || cat === "core") {
      for (let b = 0; b < 7; b++) {
        const ang = (Math.PI * 2 * b) / 7 + (Math.random() - 0.5) * 0.4;
        const pts = [{ x: cx, y: cy }];
        let px = cx, py = cy;
        for (let s = 1; s <= 7; s++) {
          const step = 36 + Math.random() * 26;
          const jitter = (Math.random() - 0.5) * 0.55;
          px += Math.cos(ang + jitter) * step;
          py += Math.sin(ang + jitter) * step;
          pts.push({ x: px, y: py });
        }
        bolts.push({ pts, alpha: 1, col: b % 2 ? "#ffffff" : accent });
      }
    }
  }

  // Ambient floating embers/nodes after detonation
  const ambient = Array.from({ length: 34 }, (_, i) => ({
    x: Math.random() * W,
    y: Math.random() * H,
    vx: (Math.random() - 0.5) * 0.65,
    vy: cat === "streaks" ? -(0.6 + Math.random() * 1.4) : (Math.random() - 0.5) * 0.65,
    r: 1.5 + Math.random() * 2.5,
    col: pal[i % pal.length],
    a: 0.25 + Math.random() * 0.5,
  }));

  function frame(now) {
    const t = now - startTs;
    ctx.clearRect(0, 0, W, H);

    // Phase 1: 3D sparkles emerging slowly forward from deep in the back (0..2400ms)
    if (t < detMs + 120) {
      const focal = 340;
      imploders.forEach((p) => {
        p.z -= p.vz;
        if (p.z < 24) p.z = 920 + Math.random() * 260;
        const scale = focal / p.z;
        const sx = cx + p.x * scale;
        const sy = cy + p.y * scale;
        const sr = Math.max(0.8, p.size * scale * 1.45);
        const alpha = Math.min(0.95, Math.max(0.08, (1 - p.z / 1180) * 1.15));
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.col;
        if (p.star && sr > 1.8) {
          ctx.beginPath();
          ctx.moveTo(sx, sy - sr * 2.1);
          ctx.lineTo(sx + sr * 0.55, sy - sr * 0.55);
          ctx.lineTo(sx + sr * 2.1, sy);
          ctx.lineTo(sx + sr * 0.55, sy + sr * 0.55);
          ctx.lineTo(sx, sy + sr * 2.1);
          ctx.lineTo(sx - sr * 0.55, sy + sr * 0.55);
          ctx.lineTo(sx - sr * 2.1, sy);
          ctx.lineTo(sx - sr * 0.55, sy - sr * 0.55);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(sx, sy, sr, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      });
      ctx.globalAlpha = 1;
    }

    if (t >= detMs && !detonated) {
      detonated = true;
      spawnDetonation();
    }

    // Detonation screen flash (2320..2740ms)
    if (t >= detMs && t < detMs + 420) {
      const fp = 1 - (t - detMs) / 420;
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.48);
      grad.addColorStop(0, `rgba(255,255,255,${(fp * 0.55).toFixed(3)})`);
      grad.addColorStop(0.35, accent);
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalAlpha = fp * 0.6;
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }

    // Shockwave rings
    for (let i = rings.length - 1; i >= 0; i--) {
      const rg = rings[i];
      rg.r += rg.speed;
      rg.speed *= 0.96;
      rg.alpha *= 0.93;
      if (rg.alpha < 0.02 || rg.r > rg.maxR) { rings.splice(i, 1); continue; }
      ctx.beginPath();
      ctx.arc(cx, cy, rg.r, 0, Math.PI * 2);
      ctx.strokeStyle = rg.col;
      ctx.lineWidth = rg.lw;
      ctx.globalAlpha = rg.alpha;
      ctx.stroke();
    }

    // Lightning bolts
    for (let i = bolts.length - 1; i >= 0; i--) {
      const bl = bolts[i];
      bl.alpha *= 0.87;
      if (bl.alpha < 0.03) { bolts.splice(i, 1); continue; }
      ctx.beginPath();
      ctx.moveTo(bl.pts[0].x, bl.pts[0].y);
      for (let k = 1; k < bl.pts.length; k++) ctx.lineTo(bl.pts[k].x, bl.pts[k].y);
      ctx.strokeStyle = bl.col;
      ctx.lineWidth = 2.2;
      ctx.globalAlpha = bl.alpha;
      ctx.stroke();
    }

    // Burst particles
    for (let i = bursts.length - 1; i >= 0; i--) {
      const pt = bursts[i];
      pt.x += pt.vx;
      pt.y += pt.vy;
      pt.vx *= 0.97;
      pt.vy = pt.vy * 0.97 + (cat === "streaks" ? -0.05 : 0.06);
      pt.rot += pt.vrot;
      pt.alpha -= pt.decay;
      if (pt.alpha <= 0.01) { bursts.splice(i, 1); continue; }
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.alpha);
      ctx.translate(pt.x, pt.y);
      ctx.rotate(pt.rot);
      ctx.fillStyle = pt.col;
      if (pt.glyph) {
        ctx.font = "700 12px Consolas, Menlo, monospace";
        ctx.fillText(pt.glyph, 0, 0);
      } else if (pt.shard) {
        ctx.fillRect(-pt.size, -pt.size * 0.45, pt.size * 2, pt.size * 0.9);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, pt.size * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Ambient floating aura + neural lines for core track
    if (detonated) {
      ctx.globalAlpha = 1;
      for (let i = 0; i < ambient.length; i++) {
        const a = ambient[i];
        a.x += a.vx;
        a.y += a.vy;
        if (a.y < -10) a.y = H + 10;
        if (a.y > H + 10) a.y = -10;
        if (a.x < -10) a.x = W + 10;
        if (a.x > W + 10) a.x = -10;
        ctx.beginPath();
        ctx.arc(a.x, a.y, a.r, 0, Math.PI * 2);
        ctx.fillStyle = a.col;
        ctx.globalAlpha = a.a;
        ctx.fill();
        if (cat === "core") {
          for (let j = i + 1; j < ambient.length; j++) {
            const b2 = ambient[j];
            const dist = Math.hypot(a.x - b2.x, a.y - b2.y);
            if (dist < 115) {
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b2.x, b2.y);
              ctx.strokeStyle = accent;
              ctx.lineWidth = 0.8;
              ctx.globalAlpha = (1 - dist / 115) * 0.28;
              ctx.stroke();
            }
          }
        }
      }
    }

    ctx.globalAlpha = 1;
    _ffVfxRaf = requestAnimationFrame(frame);
  }
  _ffVfxRaf = requestAnimationFrame(frame);
}

window.playAllEarnedBadges = function () {
  if (!state.resultsData || !window.PiRankBadges) {
    showToast("Loading your earned badges…");
    return;
  }
  const earned = _buildEarnedBadgesList(state.resultsData).filter((b) => b.earned);
  if (!earned.length) {
    showToast("Solve your first problem to unlock your first badge!");
    return;
  }
  enqueueBadgeCelebrations(earned);
};

/* Typewriter placeholder for the chat message bar (#fr-chat-input) — once per day */
(function initChatInputTypewriter() {
  const PHRASES = [
    "Want to duel 1v1?",
    "Ask about a Python problem...",
    "Share your cleanest solution...",
    "Stuck on a loop or recursion?",
    "Keep the coding streak alive...",
    "Challenge to a quick race...",
    "Drop a hint or debug together..."
  ];
  const today = new Date().toISOString().slice(0, 10);
  const KEY = "pirank_chat_tw_date";

  try {
    if (localStorage.getItem(KEY) === today) return;
  } catch (e) {}

  let started = false;
  let cIdx = 0;
  const word = PHRASES[Math.floor(Math.random() * PHRASES.length)];

  function waitForChatAndRun() {
    const inp = document.getElementById("fr-chat-input");
    if (!inp || inp.offsetParent === null) {
      setTimeout(waitForChatAndRun, 600);
      return;
    }
    if (started) return;
    started = true;
    try { localStorage.setItem(KEY, today); } catch (e) {}

    if (inp.value.length > 0) return;

    function typeNext() {
      if (!inp || inp.value.length > 0) return;
      cIdx++;
      inp.setAttribute("placeholder", word.slice(0, cIdx) + (cIdx < word.length ? "|" : ""));
      if (cIdx < word.length) {
        setTimeout(typeNext, 55 + Math.floor(Math.random() * 28));
      }
    }

    inp.setAttribute("placeholder", "");
    setTimeout(typeNext, 250);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", waitForChatAndRun);
  } else {
    waitForChatAndRun();
  }
})();
document.addEventListener("click", (ev) => {
  const rb = ev.target && ev.target.closest ? ev.target.closest("[data-mcq-retry]") : null;
  if (!rb) return;
  const act = rb.getAttribute("data-mcq-retry");
  if (act === "refreshRandomSet" && typeof refreshRandomSet === "function") refreshRandomSet();
  else if (act === "retryCurrentMcqQuiz" && typeof retryCurrentMcqQuiz === "function") retryCurrentMcqQuiz();
});
async function submitPiRankNewsletter(ev, formEl) {
  ev.preventDefault();
  if (!formEl) return;
  const emailInp = formEl.querySelector('input[name="email"]');
  const consentInp = formEl.querySelector('input[name="consent"]');
  const btn = formEl.querySelector('button[type="submit"]');
  const msg = formEl.querySelector('.pr-nl-msg');
  const email = (emailInp && emailInp.value || "").trim();
  const consent = !!(consentInp && consentInp.checked);
  if (msg) { msg.textContent = ""; msg.style.color = ""; }
  if (!consent) {
    if (msg) { msg.textContent = "Please tick the consent box to subscribe."; msg.style.color = "#dc2626"; }
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = "..."; }
  try {
    const r = await fetch("/api/newsletter/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1" },
      body: JSON.stringify({ email, consent })
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok) {
      if (msg) { msg.textContent = d.message || "Check your inbox to confirm your subscription."; msg.style.color = "#059669"; }
      formEl.reset();
    } else {
      if (msg) { msg.textContent = d.error || "Could not subscribe right now."; msg.style.color = "#dc2626"; }
    }
  } catch (_) {
    if (msg) { msg.textContent = "Network error. Please try again."; msg.style.color = "#dc2626"; }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Join"; }
  }
}
window.submitPiRankNewsletter = submitPiRankNewsletter;
/* Typewriter placeholder for Sign In input (#login-identifier) */
(function initLoginIdentifierTypewriter() {
  const GMAIL_NAMES = [
    "aarav.sharma@gmail.com",
    "diya.nair@gmail.com",
    "rohan.mehta@gmail.com",
    "kavya.iyer@gmail.com",
    "vivaan.reddy@gmail.com"
  ];
  function getSamples() {
    const gmail = GMAIL_NAMES[Math.floor(Math.random() * GMAIL_NAMES.length)];
    return ["00000A000000", gmail, "00000A000000@mbu.asia"];
  }
  let pool = getSamples();
  let pIdx = Math.floor(Math.random() * pool.length);
  let cIdx = 0;
  let deleting = false;

  function step() {
    const inp = document.getElementById("login-identifier");
    if (!inp || inp.offsetParent === null || inp.value.length > 0) {
      setTimeout(step, 500);
      return;
    }
    const word = pool[pIdx];
    if (!deleting) {
      cIdx++;
      inp.setAttribute("placeholder", word.slice(0, cIdx) + (cIdx < word.length ? "|" : ""));
      if (cIdx >= word.length) {
        deleting = true;
        setTimeout(step, 1600);
        return;
      }
      setTimeout(step, 55 + Math.floor(Math.random() * 28));
    } else {
      cIdx--;
      inp.setAttribute("placeholder", word.slice(0, Math.max(0, cIdx)));
      if (cIdx <= 0) {
        deleting = false;
        pool = getSamples();
        let next = Math.floor(Math.random() * pool.length);
        if (next === pIdx && pool.length > 1) next = (pIdx + 1) % pool.length;
        pIdx = next;
        setTimeout(step, 350);
        return;
      }
      setTimeout(step, 28);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(step, 400));
  } else {
    setTimeout(step, 400);
  }
})();
/* Random typewriter tagline on Sign Up page (#su-type-tagline) */
(function initSignupTaglineTypewriter() {
  const TAGLINES = [
    "Start your coding journey now.",
    "Code with clarity.",
    "Write. Run. Get graded live.",
    "Show up daily. Own your Streak.",
    "Find your rival. Duel 1v1.",
    "Build habits that ship real code."
  ];
  let idx = Math.floor(Math.random() * TAGLINES.length);
  let cIdx = 0;
  let deleting = false;

  function step() {
    const node = document.getElementById("su-type-tagline");
    if (!node || node.offsetParent === null) {
      setTimeout(step, 500);
      return;
    }
    const line = TAGLINES[idx];
    if (!deleting) {
      cIdx++;
      node.textContent = line.slice(0, cIdx) + (cIdx < line.length ? "|" : "");
      if (cIdx >= line.length) {
        deleting = true;
        setTimeout(step, 2200);
        return;
      }
      setTimeout(step, 52 + Math.floor(Math.random() * 28));
    } else {
      cIdx--;
      node.textContent = line.slice(0, Math.max(0, cIdx)) + "|";
      if (cIdx <= 0) {
        deleting = false;
        let next = Math.floor(Math.random() * TAGLINES.length);
        if (next === idx && TAGLINES.length > 1) next = (idx + 1) % TAGLINES.length;
        idx = next;
        setTimeout(step, 360);
        return;
      }
      setTimeout(step, 26);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(step, 400));
  } else {
    setTimeout(step, 400);
  }
})();

/* Progressive multi-card Sign Up navigation */
function goSignupStep(step) {
  const target = Number(step);
  const e1 = el("su-step-err-1");
  const e2 = el("su-step-err-2");
  if (e1) { e1.classList.add("hidden"); e1.textContent = ""; }
  if (e2) { e2.classList.add("hidden"); e2.textContent = ""; }

  if (target >= 2) {
    const fn = (el("su-fullname")?.value || "").trim();
    const em = (el("su-email")?.value || "").trim();
    if (!fn || fn.length < 2) {
      if (e1) { e1.textContent = "Please enter your full name."; e1.classList.remove("hidden"); }
      el("su-fullname")?.focus();
      return;
    }
    if (!em || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) {
      if (e1) { e1.textContent = "Please enter a valid email address."; e1.classList.remove("hidden"); }
      el("su-email")?.focus();
      return;
    }
  }
  if (target >= 3) {
    const col = (el("su-college")?.value || "").trim();
    const crs = (el("su-course")?.value || "").trim();
    if (!col) {
      if (e2) { e2.textContent = "Please enter your college or university."; e2.classList.remove("hidden"); }
      el("su-college")?.focus();
      return;
    }
    if (!crs) {
      if (e2) { e2.textContent = "Please enter your course or branch."; e2.classList.remove("hidden"); }
      el("su-course")?.focus();
      return;
    }
  }

  document.querySelectorAll("#signup-form .su-step-card").forEach((card) => {
    const n = Number(card.getAttribute("data-su-step"));
    const on = n === target;
    card.classList.toggle("hidden", !on);
    card.classList.toggle("active", on);
  });
  document.querySelectorAll("#su-steps-bar .su-step-pill").forEach((pill) => {
    const n = Number(pill.getAttribute("data-step-dot"));
    pill.classList.toggle("active", n === target);
    pill.classList.toggle("done", n < target);
  });

  // Hide Google button after step 1 to keep subsequent cards clean and focused
  const gWrap = el("su-google-btn-wrap");
  if (gWrap) gWrap.classList.toggle("hidden", target > 1);

  if (target === 2) el("su-college")?.focus();
  if (target === 3) el("su-password")?.focus();
}
window.goSignupStep = goSignupStep;


async function resendActivationEmail() {
  const email = (window._pendingActivationEmail || el("su-email")?.value || "").trim().toLowerCase();
  const btn = el("btn-act-resend");
  const st = el("pr-act-status");
  if (st) { st.classList.add("hidden"); st.textContent = ""; }
  if (!email) {
    if (st) { st.textContent = "Missing email address. Please sign up again."; st.classList.remove("hidden"); }
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = "Sending..."; }
  try {
    const r = await fetch("/api/auth/resend-activation", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1" },
      body: JSON.stringify({ email })
    });
    const d = await r.json().catch(() => ({}));
    if (st) {
      st.style.color = r.ok ? "#059669" : "#dc2626";
      st.style.background = r.ok ? "rgba(5,150,105,0.1)" : "";
      st.style.borderColor = r.ok ? "rgba(5,150,105,0.35)" : "";
      st.textContent = d.message || d.error || (r.ok ? "Activation email re-sent!" : "Could not resend right now.");
      st.classList.remove("hidden");
    }
  } catch (_) {
    if (st) { st.textContent = "Network error. Please try again."; st.classList.remove("hidden"); }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Resend Activation Email"; }
  }
}
function closeActivateScreenToSignIn() {
  el("pr-activate-screen")?.classList.add("hidden");
  closeSignupPage(true);
}
window.resendActivationEmail = resendActivationEmail;
window.closeActivateScreenToSignIn = closeActivateScreenToSignIn;


/* Play Welcome to Pi Rank P animation automatically after clicking email activation link */
(function handleActivatedLanding() {
  try {
    if (window.location.search.indexOf("activated=1") === -1) return;
    const params = new URLSearchParams(window.location.search);
    const wName = (params.get("name") || "").trim().slice(0, 32);
    if (window.history && window.history.replaceState) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
    const run = () => {
      if (typeof window.showPiRankPOverlay === "function") {
        const heading = wName ? ("Welcome to Pi Rank, " + wName) : "Welcome to Pi Rank";
        window.showPiRankPOverlay(heading, "Account activated — opening your workspace", true);
        window.hidePiRankPOverlay(3200);
      }
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => setTimeout(run, 150));
    } else {
      setTimeout(run, 150);
    }
  } catch (_) {}
})();


function openDeleteAccountModal() {
  const m = el("pr-delete-modal");
  const msg = el("pr-del-msg");
  const wrap = el("pr-del-otp-wrap");
  const inp = el("pr-del-otp-input");
  const cBtn = el("btn-del-confirm");
  if (msg) { msg.classList.add("hidden"); msg.textContent = ""; }
  if (wrap) wrap.classList.add("hidden");
  if (inp) inp.value = "";
  if (cBtn) { cBtn.disabled = true; cBtn.style.opacity = "0.6"; }
  if (m) m.classList.remove("hidden");
}
function closeDeleteAccountModal() {
  el("pr-delete-modal")?.classList.add("hidden");
}
async function sendDeleteAccountOtp() {
  const btn = el("btn-del-send-otp");
  const msg = el("pr-del-msg");
  if (msg) { msg.classList.add("hidden"); msg.textContent = ""; }
  if (btn) { btn.disabled = true; btn.textContent = "Sending OTP..."; }
  try {
        const r = await fetch("/api/profile/delete-account/send-otp", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1" },
      body: "{}",
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (msg) { msg.style.color = "#dc2626"; msg.textContent = d.error || "Could not send OTP."; msg.classList.remove("hidden"); }
      return;
    }
    el("pr-del-otp-wrap")?.classList.remove("hidden");
    el("pr-del-otp-input")?.focus();
    const cBtn = el("btn-del-confirm");
    if (cBtn) { cBtn.disabled = false; cBtn.style.opacity = "1"; }
    if (msg) {
      msg.style.color = "#059669";
      msg.style.background = "rgba(5,150,105,0.1)";
      msg.style.borderColor = "rgba(5,150,105,0.35)";
      msg.textContent = "Verification OTP sent to " + (d.masked_email || "your email") + ". Enter it below.";
      msg.classList.remove("hidden");
    }
  } catch (_) {
    if (msg) { msg.textContent = "Network error while sending OTP."; msg.classList.remove("hidden"); }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Resend OTP"; }
  }
}
async function confirmDeleteAccountWithOtp() {
  const otp = (el("pr-del-otp-input")?.value || "").trim();
  const msg = el("pr-del-msg");
  const btn = el("btn-del-confirm");
  if (!/^\d{6}$/.test(otp)) {
    if (msg) { msg.style.color = "#dc2626"; msg.textContent = "Please enter the 6-digit OTP."; msg.classList.remove("hidden"); }
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = "Deleting..."; }
  try {
        const r = await fetch("/api/profile/delete-account", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-PyRank-CSRF": "1" },
      body: JSON.stringify({ otp }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (msg) { msg.style.color = "#dc2626"; msg.textContent = d.error || "Invalid OTP."; msg.classList.remove("hidden"); }
      return;
    }
    try {
      localStorage.removeItem("py_token");
      sessionStorage.removeItem("pyrank_boot_v1"); localStorage.removeItem("pyrank_boot_v1");
      localStorage.removeItem("pyrank_results_v1");
      localStorage.removeItem("pyrank_lb_v1");
    } catch (_) {}
    state.user = null;
    state.token = null;
    window.location.href = "/signup";
  } catch (_) {
    if (msg) { msg.textContent = "Network error while deleting account."; msg.classList.remove("hidden"); }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Verify & Delete"; }
  }
}
window.openDeleteAccountModal = openDeleteAccountModal;
window.closeDeleteAccountModal = closeDeleteAccountModal;
window.sendDeleteAccountOtp = sendDeleteAccountOtp;
window.confirmDeleteAccountWithOtp = confirmDeleteAccountWithOtp;


/* Local Compete Modes: Random 1v1 (8 Ball Pool / Ludo / Carrom), 4 vs 4, 6-Player Room */
const _CP_MOCK_POOL = [
  { id: "m1", name: "Aarav Verma", init: "AV", pts: 1720, wins: 34, streak: 21, online: true, bg: "#27272a" },
  { id: "m2", name: "Diya Nair", init: "DN", pts: 1645, wins: 29, streak: 18, online: true, bg: "#3f3f46" },
  { id: "m3", name: "Rohan Mehta", init: "RM", pts: 1890, wins: 41, streak: 30, online: true, bg: "#18181b" },
  { id: "m4", name: "Kavya Iyer", init: "KI", pts: 1510, wins: 22, streak: 12, online: true, bg: "#52525b" },
  { id: "m5", name: "Vivaan Sharma", init: "VS", pts: 2140, wins: 52, streak: 42, online: true, bg: "#334155" },
  { id: "m6", name: "Ananya Rao", init: "AR", pts: 1695, wins: 27, streak: 15, online: true, bg: "#1e293b" }
];
let _cpScoreA = 3, _cpScoreB = 3, _cpPickedR6 = null, _cpMatching = false;

let _cpMmPollTimer = null;
let _cpMmFallbackTimer = null;

function switchCompeteMode(mode) {
  document.querySelectorAll("#cp-mode-bar .cp-mode-pill").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-cpmode") === mode);
  });
  const hero = document.querySelector("#duels-lobby-wrap .cp-hero-grid");
  if (hero) hero.classList.toggle("hidden", mode !== "friend");
  el("cp-random-panel")?.classList.toggle("hidden", mode !== "random");
  el("cp-room4-panel")?.classList.toggle("hidden", mode !== "room4");
  el("cp-room6-panel")?.classList.toggle("hidden", mode !== "room6");
  loadCompeteStats();
  if (mode === "random") _renderCpQueue();
  if (mode === "room4" || mode === "room6") _renderActiveCpRoom(mode);
}

function _renderCpQueue() {
  const meName = (state.user && state.user.full_name) || "You";
  if (el("cp-my-name")) el("cp-my-name").textContent = meName;
  if (el("cp-my-av")) el("cp-my-av").innerHTML = `${esc(meName.charAt(0).toUpperCase())}<span class="lb-online-white-dot"></span>`;
}

function _stopMatchmakeTimers() {
  if (_cpMmPollTimer) { clearInterval(_cpMmPollTimer); _cpMmPollTimer = null; }
  if (_cpMmFallbackTimer) { clearTimeout(_cpMmFallbackTimer); _cpMmFallbackTimer = null; }
  _cpMatching = false;
  el("cp-rival-ring")?.classList.remove("searching");
  el("cp-vs-badge")?.classList.remove("spin");
  el("cp-btn-cancel-mm")?.classList.add("hidden");
  const btn = el("cp-btn-find");
  if (btn) { btn.disabled = false; btn.textContent = "Find Match"; }
}

async function startRandomCompeteMatch() {
  if (_cpMatching) return;
  _cpMatching = true;
  const diff = el("cp-mm-diff")?.value || "Any";
  const btn = el("cp-btn-find");
  const status = el("cp-vs-status");
  const bar = el("cp-match-bar");
  const msg = el("cp-match-msg");
  const cdEl = el("cp-match-cd");

  if (btn) { btn.disabled = true; btn.textContent = "Searching..."; }
  el("cp-btn-cancel-mm")?.classList.remove("hidden");
  el("cp-btn-practice-rival")?.classList.add("hidden");
  el("cp-rival-ring")?.classList.add("searching");
  el("cp-vs-badge")?.classList.add("spin");
  if (status) status.textContent = "Searching";
  bar?.classList.remove("hidden");
  if (msg) msg.textContent = "Searching queue...";
  if (cdEl) cdEl.textContent = "";

  try {
    const res = await api("/api/compete/matchmake", {
      method: "POST",
      body: JSON.stringify({ difficulty: diff, count: 3 }),
    });
    if (res.status === "matched" && res.duel) {
      _stopMatchmakeTimers();
      if (status) status.textContent = "Matched";
      pushNotification({ title: "Live Rival Matched!", body: `Paired in ${res.duel.code} (${diff}). Opening Arena!`, kind: "compete" });
      openDuelArena(res.duel, res.my_id);
      return;
    }
    _cpMmFallbackTimer = setTimeout(() => {
      if (_cpMatching) {
        el("cp-btn-practice-rival")?.classList.remove("hidden");
        if (msg) msg.textContent = "Waiting for another player to join...";
      }
    }, 4000);

    _cpMmPollTimer = setInterval(async () => {
      if (!_cpMatching) { _stopMatchmakeTimers(); return; }
      if (document.visibilityState !== "visible") return;
      try {
        const st = await api("/api/compete/matchmake/status");
        if (st.status === "matched" && st.duel) {
          _stopMatchmakeTimers();
          if (status) status.textContent = "Matched";
          pushNotification({ title: "Live Rival Matched!", body: `Opponent found! Opening ${st.duel.code}.`, kind: "compete" });
          openDuelArena(st.duel, st.my_id);
        }
      } catch (_) {}
    }, 2000);
  } catch (err) {
    _stopMatchmakeTimers();
    if (msg) msg.textContent = err.message || "Matchmaking failed.";
  }
}

async function cancelRandomCompeteMatch() {
  _stopMatchmakeTimers();
  el("cp-btn-practice-rival")?.classList.add("hidden");
  el("cp-match-bar")?.classList.add("hidden");
  if (el("cp-vs-status")) el("cp-vs-status").textContent = "Ready";
  try { await api("/api/compete/matchmake/cancel", { method: "POST", body: "{}" }); } catch (_) {}
}

async function startPracticeRivalMatch() {
  _stopMatchmakeTimers();
  const diff = el("cp-mm-diff")?.value || "Any";
  try {
    const res = await api("/api/compete/matchmake", {
      method: "POST",
      body: JSON.stringify({ difficulty: diff, count: 3, practice_fallback: true, rival_name: "Pi Rank Pacer" }),
    });
    if (res.duel) {
      pushNotification({ title: "Practice Match Started", body: `Server-judged ${diff} arena (${res.duel.code}) vs Pi Rank Pacer.`, kind: "compete" });
      openDuelArena(res.duel, res.my_id);
    }
  } catch (err) {
    pushNotification({ title: "Could not start match", body: err.message || "Try again.", kind: "compete" });
  }
}

function _stopCpRoomPolling() {
  if (_cpRoomPollTimer) { clearInterval(_cpRoomPollTimer); _cpRoomPollTimer = null; }
}

function _startCpRoomPolling() {
  _stopCpRoomPolling();
  _cpRoomPollTimer = setInterval(async () => {
    if (!_activeCompeteRoom || state.activeView !== "duels") { _stopCpRoomPolling(); return; }
    if (document.visibilityState !== "visible") return;
    try {
      const res = await api(`/api/compete/rooms/${encodeURIComponent(_activeCompeteRoom.id)}`);
      if (res.room) {
        _activeCompeteRoom = res.room;
        if (res.room.status === "active") {
          pushNotification({ title: "Room Match Started!", body: `Host launched ${res.room.code}. Entering live arena!`, kind: "compete" });
          openRoomArena(res.room, res.my_id);
          return;
        }
        _renderActiveCpRoom(res.room.mode);
      }
    } catch (_) {}
  }, 3000);
}

function _renderActiveCpRoom(requestedMode = null) {
  const myId = String((state.user && state.user.id) || "");
  const r = _activeCompeteRoom;
  const mode = requestedMode || (r ? r.mode : "room4");

  if (mode === "room4") {
    const hasRoom = Boolean(r && r.mode === "room4");
    if (el("cp-r4-code")) { el("cp-r4-code").textContent = hasRoom ? r.code : ""; el("cp-r4-code").classList.toggle("hidden", !hasRoom); }
    el("cp-r4-copy-btn")?.classList.toggle("hidden", !hasRoom);
    el("cp-r4-actions")?.classList.toggle("hidden", !hasRoom);
    el("cp-r4-start-btn")?.classList.toggle("hidden", !(hasRoom && String(r.host_id) === myId));

    const players = hasRoom ? Object.values(r.players || {}) : [];
    const teamA = players.filter((p) => p.team === "A");
    const teamB = players.filter((p) => p.team === "B");
    const scA = teamA.reduce((s, p) => s + Number(p.score || 0), 0);
    const scB = teamB.reduce((s, p) => s + Number(p.score || 0), 0);
    const fill = el("cp-tug-fill");
    if (fill) fill.style.width = `${Math.round(((scA + 1) / Math.max(2, scA + scB + 2)) * 100)}%`;

    const renderSquad = (lbl, sc, list) => {
      const rows = list.length
        ? list.map((m) => `<div class="cp-slot"><span style="display:inline-flex;align-items:center;gap:9px;"><span style="position:relative;display:inline-flex;width:28px;height:28px;border-radius:999px;background:var(--primary);color:var(--surface);font-size:11px;font-weight:800;align-items:center;justify-content:center;">${esc((m.name || "C").charAt(0).toUpperCase())}<span class="lb-online-white-dot" style="width:7px;height:7px;"></span></span>${esc(m.name)}${String(m.id) === String(r?.host_id) ? " (Host)" : ""}</span><span style="font-size:11px;color:#22c55e;font-weight:700;">${m.score || 0} solved</span></div>`).join("")
        : `<div class="muted" style="font-size:12px;padding:12px 4px;">No players yet</div>`;
      return `<div class="cp-squad"><div style="display:flex;justify-content:space-between;font-weight:700;color:var(--ink);"><span>${esc(lbl)} (${list.length}/4)</span><span>${sc} pts</span></div>${rows}</div>`;
    };
    const grid = el("cp-squad-grid");
    if (grid) grid.innerHTML = renderSquad("Team Cyan", scA, teamA) + renderSquad("Team Indigo", scB, teamB);
  } else {
    const hasRoom = Boolean(r && r.mode === "room6");
    if (el("cp-r6-code")) { el("cp-r6-code").textContent = hasRoom ? r.code : ""; el("cp-r6-code").classList.toggle("hidden", !hasRoom); }
    if (el("cp-r6-status")) el("cp-r6-status").textContent = hasRoom ? `${Object.keys(r.players || {}).length}/6 coders ready` : "Create or join with a code";
    el("cp-r6-copy-btn")?.classList.toggle("hidden", !hasRoom);
    el("cp-r6-actions")?.classList.toggle("hidden", !hasRoom);
    el("cp-r6-start-btn")?.classList.toggle("hidden", !(hasRoom && String(r.host_id) === myId));

    const grid = el("cp-room6-grid");
    if (!grid) return;
    const members = hasRoom ? Object.values(r.players || {}) : [];
    if (!members.length) {
      grid.innerHTML = `<div class="muted" style="grid-column:1/-1;font-size:13px;padding:18px;text-align:center;">Create a room or enter a code to join.</div>`;
      return;
    }
    grid.innerHTML = members.map((m) => `<div class="cp-r6-card">
      <span style="position:relative;display:inline-flex;width:42px;height:42px;border-radius:999px;background:var(--primary);color:var(--surface);font-size:15px;font-weight:800;align-items:center;justify-content:center;">${esc((m.name || "C").charAt(0).toUpperCase())}<span class="lb-online-white-dot"></span></span>
      <strong style="font-size:13.5px;">${esc(m.name)}</strong>
      <span class="muted" style="font-size:11.5px;">${String(m.id) === String(r.host_id) ? "Room Host" : "Ready"}</span>
    </div>`).join("");
  }
}

async function createCpRoom(kind) {
  const mode = kind === "6" ? "room6" : "room4";
  const fb = el(kind === "6" ? "cp-r6-fb" : "cp-r4-fb");
  if (fb) fb.classList.add("hidden");
  try {
    const res = await api("/api/compete/rooms/create", { method: "POST", body: JSON.stringify({ mode, difficulty: "Any", count: 3 }) });
    if (res.room) {
      _activeCompeteRoom = res.room;
      _renderActiveCpRoom(mode);
      _startCpRoomPolling();
      pushNotification({ title: `${mode === "room6" ? "6-Player" : "4 vs 4"} Room Created`, body: `Share code ${res.room.code} with friends to join!`, kind: "compete" });
    }
  } catch (err) {
    if (fb) { fb.textContent = err.message || "Could not create room."; fb.classList.remove("hidden"); }
  }
}

async function joinCpRoom(kind) {
  const inp = el(kind === "6" ? "cp-r6-join" : "cp-r4-join");
  const fb = el(kind === "6" ? "cp-r6-fb" : "cp-r4-fb");
  if (fb) fb.classList.add("hidden");
  const code = (inp?.value || "").trim().toUpperCase();
  if (!code) return;
  try {
    const res = await api("/api/compete/rooms/join", { method: "POST", body: JSON.stringify({ code }) });
    if (res.room) {
      _activeCompeteRoom = res.room;
      if (inp) inp.value = "";
      pushNotification({ title: "Joined Compete Room", body: `You joined ${res.room.code}!`, kind: "compete" });
      if (res.room.status === "active") openRoomArena(res.room, res.my_id);
      else { _renderActiveCpRoom(res.room.mode); _startCpRoomPolling(); }
    }
  } catch (err) {
    if (fb) { fb.textContent = err.message || "Could not join room."; fb.classList.remove("hidden"); }
  }
}

async function switchCpRoomTeam(team) {
  if (!_activeCompeteRoom) return;
  const fb = el("cp-r4-fb");
  if (fb) fb.classList.add("hidden");
  try {
    const res = await api(`/api/compete/rooms/${encodeURIComponent(_activeCompeteRoom.id)}/switch-team`, { method: "POST", body: JSON.stringify({ team }) });
    if (res.room) { _activeCompeteRoom = res.room; _renderActiveCpRoom("room4"); }
  } catch (err) {
    if (fb) { fb.textContent = err.message || "Could not switch team."; fb.classList.remove("hidden"); }
  }
}

async function startActiveCpRoom() {
  if (!_activeCompeteRoom) return;
  const fb = el(_activeCompeteRoom.mode === "room6" ? "cp-r6-fb" : "cp-r4-fb");
  if (fb) fb.classList.add("hidden");
  try {
    const res = await api(`/api/compete/rooms/${encodeURIComponent(_activeCompeteRoom.id)}/start`, { method: "POST", body: "{}" });
    if (res.room) {
      pushNotification({ title: "Compete Room Live!", body: `Match ${res.room.code} is underway — solve fast!`, kind: "compete" });
      openRoomArena(res.room, res.my_id);
    }
  } catch (err) {
    if (fb) { fb.textContent = err.message || "Could not start room."; fb.classList.remove("hidden"); }
  }
}

async function leaveActiveCpRoom() {
  if (!_activeCompeteRoom) return;
  const rid = _activeCompeteRoom.id;
  const mode = _activeCompeteRoom.mode;
  _stopCpRoomPolling();
  _activeCompeteRoom = null;
  _renderActiveCpRoom(mode);
  try { await api(`/api/compete/rooms/${encodeURIComponent(rid)}/leave`, { method: "POST", body: "{}" }); } catch (_) {}
}

function copyCpCode(id, btn) {
  const txt = (el(id)?.textContent || "").trim();
  if (!txt) return;
  try { navigator.clipboard.writeText(txt); } catch (_) {}
  if (btn) { const prev = btn.textContent; btn.textContent = "Copied"; setTimeout(() => { btn.textContent = prev; }, 1200); }
}

window.switchCompeteMode = switchCompeteMode;
window.startRandomCompeteMatch = startRandomCompeteMatch;
window.cancelRandomCompeteMatch = cancelRandomCompeteMatch;
window.startPracticeRivalMatch = startPracticeRivalMatch;
window.createCpRoom = createCpRoom;
window.joinCpRoom = joinCpRoom;
window.switchCpRoomTeam = switchCpRoomTeam;
window.startActiveCpRoom = startActiveCpRoom;
window.leaveActiveCpRoom = leaveActiveCpRoom;
window.copyCpCode = copyCpCode;


// Searchable College (PM Vidyalaxmi-eligible accredited institutions) & Course/Branch (Python across B.Tech, Degree, PG, Diploma)
const PIRANK_COURSES = [
  { group: "B.Tech / B.E.", items: [
    "B.Tech CSE (Computer Science & Engineering)",
    "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
    "B.Tech CSE – Data Science",
    "B.Tech CSE – Cyber Security",
    "B.Tech CSE – Internet of Things (IoT)",
    "B.Tech CSE – Cloud Computing",
    "B.Tech CSE – Software Engineering",
    "B.Tech CSE – Blockchain Technology",
    "B.Tech CSE – Big Data Analytics",
    "B.Tech Information Technology (IT)",
    "B.Tech Artificial Intelligence (AI)",
    "B.Tech Artificial Intelligence & Data Science (AI & DS)",
    "B.Tech Computer Science & Business Systems (CSBS)",
    "B.Tech Computer Science & Design (CSD)",
    "B.Tech Electronics & Communication Engineering (ECE)",
    "B.Tech ECE – Embedded Systems / IoT",
    "B.Tech Electrical & Electronics Engineering (EEE)",
    "B.Tech Electrical Engineering (EE)",
    "B.Tech Electronics & Instrumentation Engineering (EIE)",
    "B.Tech Mechanical Engineering (ME)",
    "B.Tech Mechatronics Engineering",
    "B.Tech Robotics & Automation",
    "B.Tech Civil Engineering",
    "B.Tech Chemical Engineering",
    "B.Tech Biotechnology",
    "B.Tech Bioinformatics",
    "B.Tech Biomedical Engineering",
    "B.Tech Aerospace / Aeronautical Engineering",
    "B.Tech Agricultural Engineering",
    "B.Tech Industrial & Production Engineering",
    "B.Tech Petroleum Engineering",
    "B.Tech Metallurgy & Materials Science",
    "B.Tech Mining Engineering",
    "B.Tech Automobile Engineering",
    "B.Tech Computational Engineering / Mathematics & Computing",
    "B.E. Computer Science & Engineering",
    "B.E. Information Science & Engineering (ISE)",
    "B.E. Electronics & Communication Engineering",
    "B.E. Electrical & Electronics Engineering",
    "B.E. Mechanical Engineering",
  ]},
  { group: "Degree (B.Sc / BCA / BBA / B.Com)", items: [
    "BCA (Bachelor of Computer Applications)",
    "BCA – AI & Data Science",
    "BCA – Cloud & Cyber Security",
    "B.Sc Computer Science",
    "B.Sc Data Science",
    "B.Sc Artificial Intelligence & Machine Learning",
    "B.Sc Information Technology (IT)",
    "B.Sc Mathematics",
    "B.Sc Statistics",
    "B.Sc Physics",
    "B.Sc Electronics",
    "B.Sc Bioinformatics",
    "B.Sc Biotechnology",
    "B.Sc Computational Sciences",
    "B.Sc Cyber Security & Digital Forensics",
    "B.Sc Economics (with Analytics)",
    "BBA – Business Analytics",
    "BBA – Computer Applications / IT",
    "B.Com – Computer Applications",
    "B.Com – Data Analytics / FinTech",
  ]},
  { group: "Postgraduate (M.Tech / MCA / M.Sc / MBA)", items: [
    "MCA (Master of Computer Applications)",
    "M.Tech Computer Science & Engineering",
    "M.Tech Artificial Intelligence & Machine Learning",
    "M.Tech Data Science & Analytics",
    "M.Tech Cyber Security",
    "M.Tech Information Technology",
    "M.Tech Electronics & Communication (VLSI / Embedded)",
    "M.Tech Robotics & Automation",
    "M.Tech Bioinformatics / Computational Biology",
    "M.Sc Computer Science",
    "M.Sc Data Science",
    "M.Sc Artificial Intelligence",
    "M.Sc Information Technology",
    "M.Sc Mathematics / Applied Mathematics",
    "M.Sc Statistics",
    "M.Sc Physics / Computational Physics",
    "M.Sc Bioinformatics",
    "MBA – Business Analytics / Data Science",
    "MBA – Information Systems / IT",
  ]},
  { group: "Diploma & Integrated", items: [
    "Diploma in Computer Science & Engineering",
    "Diploma in Information Technology",
    "Diploma in AI & Machine Learning",
    "Diploma in Electronics & Communication Engineering",
    "Diploma in Electrical & Electronics Engineering",
    "Diploma in Data Science",
    "Integrated M.Tech CSE / AI & DS",
    "Integrated M.Sc Computer Science / Data Science",
    "Integrated M.Sc Mathematics & Computing",
    "Self-Taught / Independent Learner",
  ]},
];


const PIRANK_COURSE_ALIASES = {
  aiml: "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
  "ai&ml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
  "ai/ml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
  "ai ml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
  "ai & ml": "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
  cseaiml: "B.Tech CSE – AI & ML (Artificial Intelligence & Machine Learning)",
  aids: "B.Tech Artificial Intelligence & Data Science (AI & DS)",
  "ai&ds": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
  "ai/ds": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
  "ai ds": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
  "ai & ds": "B.Tech Artificial Intelligence & Data Science (AI & DS)",
  cseaids: "B.Tech Artificial Intelligence & Data Science (AI & DS)",
  cseds: "B.Tech CSE – Data Science",
  cse: "B.Tech CSE (Computer Science & Engineering)",
  cs: "B.Tech CSE (Computer Science & Engineering)",
  csbs: "B.Tech Computer Science & Business Systems (CSBS)",
  csd: "B.Tech Computer Science & Design (CSD)",
  iot: "B.Tech CSE – Internet of Things (IoT)",
  it: "B.Tech Information Technology (IT)",
  ece: "B.Tech Electronics & Communication Engineering (ECE)",
  eee: "B.Tech Electrical & Electronics Engineering (EEE)",
  ee: "B.Tech Electrical Engineering (EE)",
  me: "B.Tech Mechanical Engineering (ME)",
  mech: "B.Tech Mechanical Engineering (ME)",
  ce: "B.Tech Civil Engineering",
  civil: "B.Tech Civil Engineering",
  ai: "B.Tech Artificial Intelligence (AI)",
  bca: "BCA (Bachelor of Computer Applications)",
  mca: "MCA (Master of Computer Applications)",
  bsccs: "B.Sc Computer Science",
  bscds: "B.Sc Data Science",
};


const _PIRANK_CANON_SET = new Set(PIRANK_COURSES.flatMap((g) => g.items));
function canonicalCourseOrEmpty(raw) {
  const s = String(raw || "").trim();
  return _PIRANK_CANON_SET.has(s) ? s : "";
}

function normalizePirankCourse(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const low = s.toLowerCase().replace(/[_–—]+/g, " ").replace(/\s+/g, " ").trim();
  const compact = low.replace(/[^a-z0-9]+/g, "");
  if (PIRANK_COURSE_ALIASES[low]) return PIRANK_COURSE_ALIASES[low];
  if (PIRANK_COURSE_ALIASES[compact]) return PIRANK_COURSE_ALIASES[compact];
  if (compact.includes("aiml") || (low.includes("artificial") && low.includes("machine"))) {
    return PIRANK_COURSE_ALIASES.aiml;
  }
  if (compact.includes("aids") || (low.includes("artificial") && low.includes("data"))) {
    return PIRANK_COURSE_ALIASES.aids;
  }
  return s;
}

let _pirankCollegesCache = null;
let _pirankCollegesPromise = null;
async function loadPirankColleges() {
  if (_pirankCollegesCache) return _pirankCollegesCache;
  if (!_pirankCollegesPromise) {
    _pirankCollegesPromise = fetch("/colleges.json")
      .then((r) => (r.ok ? r.json() : []))
      .then((arr) => {
        _pirankCollegesCache = Array.isArray(arr) ? arr : [];
        return _pirankCollegesCache;
      })
      .catch(() => {
        _pirankCollegesCache = [];
        return _pirankCollegesCache;
      });
  }
  return _pirankCollegesPromise;
}

function initSearchableDropdowns() {
  const wraps = document.querySelectorAll(".ac-wrap[data-ac]");
  if (!wraps.length) return;

  const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  wraps.forEach((wrap) => {
    if (wrap.dataset.acBound === "1") return;
    wrap.dataset.acBound = "1";
    const kind = wrap.dataset.ac;
    const input = wrap.querySelector("input");
    const menu = wrap.querySelector(".ac-menu");
    if (!input || !menu) return;

    let activeIdx = -1;

    const closeMenu = () => {
      wrap.classList.remove("open");
      activeIdx = -1;
    };

    const setVal = (val) => {
      input.value = val;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      closeMenu();
    };

    const renderOptions = async () => {
      const q = (input.value || "").trim().toLowerCase();
      let html = "";
      let exactMatch = false;

      if (kind === "course") {
        let total = 0;
        for (const cat of PIRANK_COURSES) {
          const mappedQ = normalizePirankCourse(q).toLowerCase();
          const qCompact = q.replace(/[^a-z0-9]+/g, "");
          const hits = q
            ? cat.items.filter((it) => {
                const itLo = it.toLowerCase();
                return itLo.includes(q) || cat.group.toLowerCase().includes(q) || (mappedQ && mappedQ !== q && itLo === mappedQ) || (qCompact.length >= 2 && itLo.replace(/[^a-z0-9]+/g, "").includes(qCompact));
              })
            : cat.items;
          if (!hits.length) continue;
          html += `<div class="ac-group">${esc(cat.group)}</div>`;
          for (const item of hits) {
            if (item.toLowerCase() === q) exactMatch = true;
            html += `<button type="button" class="ac-option" role="option" data-val="${esc(item)}">${esc(item)}</button>`;
            total++;
          }
        }
        if (total === 0 && !q) html = `<div class="ac-empty">Start typing your branch or degree...</div>`;
      } else if (kind === "college") {
        if (!_pirankCollegesCache) {
          menu.innerHTML = `<div class="ac-empty">Loading institutions...</div>`;
          wrap.classList.add("open");
        }
        const list = await loadPirankColleges();
        let hits = [];
        if (!q) {
          hits = list.slice(0, 40);
        } else {
          const starts = [];
          const contains = [];
          for (let i = 0; i < list.length; i++) {
            const it = list[i];
            const lo = it.toLowerCase();
            const idx = lo.indexOf(q);
            if (idx === 0) {
              starts.push(it);
              if (starts.length >= 45) break;
            } else if (idx > 0 && contains.length < 45) {
              contains.push(it);
            }
          }
          hits = starts.concat(contains).slice(0, 45);
        }
        if (hits.length) {
          if (q) html += `<div class="ac-group">Matching Institutions</div>`;
          for (const item of hits) {
            if (item.toLowerCase() === q) exactMatch = true;
            html += `<button type="button" class="ac-option" role="option" data-val="${esc(item)}">${esc(item)}</button>`;
          }
        }
      }

      if (q && !exactMatch) {
        const raw = (input.value || "").trim();
        html += `<button type="button" class="ac-option ac-custom" role="option" data-val="${esc(raw)}">Use &ldquo;${esc(raw)}&rdquo;</button>`;
      }
      if (!html) {
        html = `<div class="ac-empty">No matches found. Keep typing to use your own.</div>`;
      }
      menu.innerHTML = html;
      activeIdx = -1;
      wrap.classList.add("open");

      menu.querySelectorAll(".ac-option").forEach((btn) => {
        btn.addEventListener("mousedown", (e) => {
          e.preventDefault();
          setVal(btn.dataset.val || "");
        });
      });
    };

    input.addEventListener("focus", () => {
      document.querySelectorAll(".ac-wrap.open").forEach((w) => {
        if (w !== wrap) w.classList.remove("open");
      });
      renderOptions();
    });

    input.addEventListener("input", () => {
      renderOptions();
    });

    input.addEventListener("keydown", (e) => {
      const opts = Array.from(menu.querySelectorAll(".ac-option"));
      if (e.key === "ArrowDown") {
        if (!wrap.classList.contains("open")) { renderOptions(); return; }
        e.preventDefault();
        activeIdx = opts.length ? (activeIdx + 1) % opts.length : -1;
        opts.forEach((o, i) => o.classList.toggle("active", i === activeIdx));
        opts[activeIdx]?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "ArrowUp") {
        if (!wrap.classList.contains("open")) return;
        e.preventDefault();
        activeIdx = opts.length ? (activeIdx - 1 + opts.length) % opts.length : -1;
        opts.forEach((o, i) => o.classList.toggle("active", i === activeIdx));
        opts[activeIdx]?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter" && wrap.classList.contains("open") && activeIdx >= 0 && opts[activeIdx]) {
        e.preventDefault();
        setVal(opts[activeIdx].dataset.val || "");
      } else if (e.key === "Escape") {
        closeMenu();
      }
    });

    input.addEventListener("blur", () => {
      if (kind === "course" && input.value.trim()) {
        const mapped = normalizePirankCourse(input.value);
        if (mapped && mapped !== input.value.trim()) {
          input.value = mapped;
        }
      }
      setTimeout(closeMenu, 140);
    });
  });
}

document.addEventListener("click", (e) => {
  if (!e.target.closest?.(".ac-wrap")) {
    document.querySelectorAll(".ac-wrap.open").forEach((w) => w.classList.remove("open"));
  }
});

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initSearchableDropdowns);
} else {
  initSearchableDropdowns();
}


// ==================== CODING REELS FEED ====================
const CODING_REELS = [
  {
    id: "reel-1",
    topic: "Python Gotcha",
    title: "Mutable Default Argument Trap",
    code: "def add_item(x, items=[]):\n    items.append(x)\n    return items\n\nprint(add_item(1))\nprint(add_item(2))",
    output: "[1]\n[1, 2]",
    why: "Default list [] is created ONCE when the function is defined, not on each call. Always use items=None!",
    likes: 142
  },
  {
    id: "reel-2",
    topic: "List Slicing",
    title: "Reverse Any String or List in O(n)",
    code: "s = 'pirank'\nprint(s[::-1])\nprint([1, 2, 3, 4][::-2])",
    output: "knarip\n[4, 2]",
    why: "Slice syntax [start:stop:step] with negative step walks backwards cleanly.",
    likes: 98
  },
  {
    id: "reel-3",
    topic: "Interview Classic",
    title: "Swap Two Variables Without Temp",
    code: "a, b = 10, 25\na, b = b, a\nprint(a, b)",
    output: "25 10",
    why: "Python evaluates the right-hand tuple (b, a) first, then unpacks it into (a, b).",
    likes: 176
  },
  {
    id: "reel-4",
    topic: "Dict Trick",
    title: "Safe Frequency Counter with .get()",
    code: "counts = {}\nfor ch in 'banana':\n    counts[ch] = counts.get(ch, 0) + 1\nprint(counts)",
    output: "{'b': 1, 'a': 3, 'n': 2}",
    why: "dict.get(key, 0) avoids KeyError when a key is seen for the first time.",
    likes: 121
  },
  {
    id: "reel-5",
    topic: "OOP",
    title: "Why super().__init__() Matters",
    code: "class Person:\n    def __init__(self, name):\n        self.name = name\n\nclass Coder(Person):\n    def __init__(self, name, lang):\n        super().__init__(name)\n        self.lang = lang\n\nc = Coder('Asha', 'Python')\nprint(c.name, c.lang)",
    output: "Asha Python",
    why: "super().__init__() initializes parent attributes cleanly without hardcoding the parent class name.",
    likes: 89
  }
];
const _likedReels = new Set();

function loadReelsView() {
  const feed = el("reels-feed");
  if (!feed || feed.dataset.rendered === "1") return;
  feed.dataset.rendered = "1";
  feed.innerHTML = CODING_REELS.map((r, idx) => `
    <article class="reel-card" data-reel-id="${esc(r.id)}">
      <div>
        <div class="reel-head">
          <span class="reel-topic">${esc(r.topic)}</span>
          <span class="muted" style="font-size:12px;">#${idx + 1} / ${CODING_REELS.length} · Scroll ↓</span>
        </div>
        <h3 class="reel-title">${esc(r.title)}</h3>
        <pre class="reel-code">${esc(r.code)}</pre>
        <div id="reel-ans-${esc(r.id)}" class="reel-answer hidden">
          <div><strong>Output:</strong> <code>${esc(r.output)}</code></div>
          <div style="margin-top:4px;">${esc(r.why)}</div>
        </div>
      </div>
      <div class="reel-footer">
        <div class="reel-actions">
          <button type="button" class="reel-btn" data-rid="${esc(r.id)}" onclick="toggleReelLike(this.dataset.rid, this)">♥ <span>${r.likes}</span></button>
          <button type="button" class="reel-btn" onclick="toggleReelAnswer('${esc(r.id)}', this)">Reveal Output</button>
        </div>
        <button type="button" class="btn btn-primary btn-sm-top" onclick="navigate('practice')">Practice →</button>
      </div>
    </article>
  `).join("");
}

function toggleReelAnswer(id, btn) {
  const box = el("reel-ans-" + id);
  if (!box) return;
  const hidden = box.classList.toggle("hidden");
  if (btn) btn.textContent = hidden ? "Reveal Output" : "Hide Output";
}

function toggleReelLike(id, btn) {
  const r = CODING_REELS.find((x) => x.id === id);
  if (!r || !btn) return;
  const sp = btn.querySelector("span");
  if (_likedReels.has(id)) {
    _likedReels.delete(id);
    r.likes = Math.max(0, r.likes - 1);
    btn.classList.remove("liked");
  } else {
    _likedReels.add(id);
    r.likes += 1;
    btn.classList.add("liked");
  }
  if (sp) sp.textContent = String(r.likes);
}

function setAccountTypeToggle(mode) {
  const val = mode === "personal" ? "personal" : "professional";
  if (el("prof-edit-account-type")) el("prof-edit-account-type").value = val;
  const wrap = el("prof-acct-toggle");
  if (wrap) {
    wrap.dataset.mode = val;
    wrap.querySelectorAll(".acct-type-opt").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.val === val);
    });
  }
}


// ==================== GUEST ID, BADGE GATE & PROGRESS CLAIM ====================
function _getOrCreateGuestId() {
  try {
    let gid = (localStorage.getItem("py_guest_id") || "").trim().toUpperCase();
    if (/^G-[A-F0-9]{8,16}$/.test(gid)) return gid;
    const arr = new Uint8Array(6);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(arr);
    else for (let i = 0; i < 6; i++) arr[i] = Math.floor(Math.random() * 256);
    gid = "G-" + Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    localStorage.setItem("py_guest_id", gid);
    return gid;
  } catch (_) {
    return "G-GUEST0000001";
  }
}

let _guestClaiming = false;
async function _claimGuestProgressIfAny() {
  if (_guestClaiming || state.isGuest || !state.user) return;
  let solvedArr = [];
  try {
    const raw = JSON.parse(localStorage.getItem("py_guest_solved") || "[]");
    if (Array.isArray(raw)) solvedArr = raw.map(String).filter(Boolean);
  } catch (_) {}
  if (!solvedArr.length) return;
  _guestClaiming = true;
  try {
    const gid = _getOrCreateGuestId();
    const res = await api("/api/guest/claim-progress", {
      method: "POST",
      body: JSON.stringify({ guest_id: gid, solved_ids: solvedArr }),
    });
    try {
      localStorage.removeItem("py_guest_solved");
      localStorage.removeItem("py_guest_badges");
    } catch (_) {}
    if (res && res.claimed_count > 0) {
      if (typeof res.total_points === "number" && res.total_points > 0) {
        state.user.total_points = res.total_points;
        if (el("nav-points")) el("nav-points").textContent = `${res.total_points} pts`;
      }
      if (typeof showSurpassedToast === "function") {
        showSurpassedToast([], null, 0, "Guest Progress Claimed!", `Saved ${res.claimed_count} solved problem(s) from ${gid} to your account.`);
      }
      if (typeof loadPrepareData === "function") loadPrepareData();
    }
  } catch (_) {
  } finally {
    _guestClaiming = false;
  }
}

function recordGuestSolve(problemId) {
  if (!state.isGuest || !problemId) return;
  if (!state.guestSolvedIds) state.guestSolvedIds = new Set();
  state.guestSolvedIds.add(String(problemId));
  try { localStorage.setItem("py_guest_solved", JSON.stringify([...state.guestSolvedIds])); } catch (_) {}
  const cnt = state.guestSolvedIds.size;
  const milestones = [
    { n: 5, id: "starter-5", title: "Starter 5 Badge" },
    { n: 10, id: "consistent-10", title: "Consistent 10 Badge" },
    { n: 15, id: "rising-coder", title: "Rising Coder 15 Badge" },
  ];
  const hit = milestones.find((m) => m.n === cnt);
  if (hit) {
    let seenB = [];
    try { seenB = JSON.parse(localStorage.getItem("py_guest_badges") || "[]"); } catch (_) { seenB = []; }
    if (!Array.isArray(seenB)) seenB = [];
    if (!seenB.includes(hit.id)) {
      seenB.push(hit.id);
      try { localStorage.setItem("py_guest_badges", JSON.stringify(seenB)); } catch (_) {}
      const gid = _getOrCreateGuestId();
      const tEl = el("guest-badge-title");
      const pillEl = document.querySelector("#guest-badge-modal .pill-badge");
      const descEl = document.querySelector("#guest-badge-modal p.muted");
      if (pillEl) pillEl.textContent = `Badge Earned · Guest ${gid}`;
      if (tEl) tEl.textContent = `You Unlocked the ${hit.title}!`;
      if (descEl) descEl.textContent = `Your ${cnt} solved problem(s) are safely tracked under Guest ID ${gid}. Sign in or sign up now to claim this badge & keep all your progress!`;
      el("guest-badge-modal")?.classList.remove("hidden");
    }
  }
}

function openGuestSignIn() {
  closeUserMenu();
  closeSideDrawer();
  el("guest-badge-modal")?.classList.add("hidden");
  el("app-shell")?.classList.add("hidden");
  el("signup-screen")?.classList.add("hidden");
  el("faculty-auth-screen")?.classList.add("hidden");
  el("auth-screen")?.classList.remove("hidden");
  if (typeof switchAuthTab === "function") switchAuthTab("login");
  try { history.pushState({ authRoute: "student" }, "", "/login"); } catch (_) {}
  if (typeof initTurnstileIfEnabled === "function") initTurnstileIfEnabled();
}

function openGuestSignUp() {
  closeUserMenu();
  closeSideDrawer();
  el("guest-badge-modal")?.classList.add("hidden");
  openSignupPage(true);
}

function closeGuestBadgeAndSignIn() {
  openGuestSignIn();
}


// ==================== GLOBAL CHAT ====================
let _gcTimer = null;
function _syncGlobalChatViewport() {
  const panel = el("global-chat-panel");
  if (!panel || panel.classList.contains("hidden")) return;
  const vv = window.visualViewport;
  if (vv) {
    panel.style.setProperty("--gc-vv-height", `${Math.round(vv.height)}px`);
    panel.style.setProperty("--gc-vv-top", `${Math.max(0, Math.round(vv.offsetTop))}px`);
  } else {
    panel.style.removeProperty("--gc-vv-height");
    panel.style.removeProperty("--gc-vv-top");
  }
  if (document.activeElement === el("gc-input")) {
    const box = el("gc-messages");
    if (box) box.scrollTop = box.scrollHeight;
  }
}
if (typeof window !== "undefined" && window.visualViewport) {
  window.visualViewport.addEventListener("resize", _syncGlobalChatViewport);
  window.visualViewport.addEventListener("scroll", _syncGlobalChatViewport);
}
function toggleGlobalChat(force) {
  const panel = el("global-chat-panel");
  if (!panel) return;
  const open = typeof force === "boolean" ? force : panel.classList.contains("hidden");
  panel.classList.toggle("hidden", !open);
  const isGuest = !!(state.isGuest || state.user?.is_guest || state.user?.role === "guest");
  const lockEl = el("gc-guest-lock");
  const msgsEl = el("gc-messages");
  const typingEl = el("gc-typing-bar");
  const formEl = panel.querySelector(".gc-form");
  if (lockEl) lockEl.classList.toggle("hidden", !isGuest);
  if (msgsEl) msgsEl.classList.toggle("hidden", isGuest);
  if (formEl) formEl.classList.toggle("hidden", isGuest);
  if (isGuest && typingEl) typingEl.classList.add("hidden");
  if (open) {
    _syncGlobalChatViewport();
    if (isGuest) {
      if (_gcTimer) { clearInterval(_gcTimer); _gcTimer = null; }
      return;
    }
    loadGlobalChat(true);
    if (_gcTimer) clearInterval(_gcTimer);
    _gcTimer = setInterval(() => {
      if (document.visibilityState === "visible" && !panel.classList.contains("hidden") && !state.isGuest) {
        loadGlobalChat(false);
      }
    }, 1200);
  } else if (_gcTimer) {
    clearInterval(_gcTimer);
    _gcTimer = null;
  }
}

let _gcLastSig = "";
let _gcLastId = "";
let _gcLastCount = -1;
let _gcBusy = false;
async function loadGlobalChat(scrollBottom, forceRender) {
  if (state.isGuest || state.user?.is_guest || state.user?.role === "guest") return;
  if (_gcBusy && !forceRender && !scrollBottom) return;
  _gcBusy = true;
  try {
    const qs = (!forceRender && _gcLastId) ? `?since_id=${encodeURIComponent(_gcLastId)}&count=${_gcLastCount}` : "";
    const d = await api(`/api/global-chat${qs}`);
    const box = el("gc-messages");
    if (!box) return;
    if (d && d.unchanged && !forceRender) {
      const tBar = el("gc-typing-bar");
      if (tBar) {
        const tc = Number(d.typing_count || 0);
        if (tc > 0) {
          const nextTxt = tc === 1 ? "1 coder typing..." : `${tc} coders typing...`;
          if (tBar.textContent !== nextTxt) tBar.textContent = nextTxt;
          tBar.classList.remove("hidden");
        } else {
          tBar.classList.add("hidden");
        }
      }
      if (scrollBottom) box.scrollTop = box.scrollHeight;
      return;
    }
    const tBar = el("gc-typing-bar");
    if (tBar) {
      const tc = Number(d.typing_count || 0);
      if (tc > 0) {
        const nextTxt = tc === 1 ? "1 coder typing..." : `${tc} coders typing...`;
        if (tBar.textContent !== nextTxt) tBar.textContent = nextTxt;
        tBar.classList.remove("hidden");
      } else {
        tBar.classList.add("hidden");
      }
    }
    const myId = String(state.user?.id || "");
    const hiddenMsgs = _gcGetSet("py_gc_hidden_msgs");
    const blockedUsers = _gcGetSet("py_gc_blocked_users");
    const msgs = (d.messages || []).filter((m) => !hiddenMsgs.has(String(m.id)) && !blockedUsers.has(String(m.user_id)));
    const sig = msgs.map((m) => `${m.id}:${(m.text || "").length}`).join("|");
    if (!forceRender && sig === _gcLastSig) {
      if (scrollBottom) box.scrollTop = box.scrollHeight;
      return;
    }
    const nearBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 60;
    _gcLastSig = sig;
    box.innerHTML = msgs.length
      ? msgs.map((m) => {
          const isMe = myId && String(m.user_id) === myId;
          const actions = isMe
            ? `<button type="button" class="gc-act-btn" data-mid="${esc(m.id)}" onclick="deleteGlobalMsg(this.dataset.mid)" title="Delete">Delete</button>`
            : `<button type="button" class="gc-act-btn" data-mid="${esc(m.id)}" onclick="hideGlobalMsg(this.dataset.mid)" title="Hide message">Hide</button><button type="button" class="gc-act-btn" data-uid="${esc(m.user_id)}" data-uname="${esc(m.name)}" onclick="blockGlobalUser(this.dataset.uid, this.dataset.uname)" title="Block user">Block</button>`;
          return `<div class="gc-msg"><div class="gc-msg-head"><div style="display:flex;align-items:center;gap:6px;min-width:0;"><button type="button" class="gc-msg-name" data-uid="${esc(m.user_id)}" onclick="openPublicProfile(this.dataset.uid)">${esc(m.name)}</button>${m.badge ? `<span class="gc-rare-badge">${esc(m.badge)}</span>` : ""}</div><div class="gc-msg-acts">${actions}</div></div><div>${esc(m.text)}</div></div>`;
        }).join("")
      : '<div class="muted" style="text-align:center;padding:24px 8px;">No messages yet. Say hi!</div>';
    _gcLastId = String(d.last_id || (msgs.length ? msgs[msgs.length - 1].id : ""));
    _gcLastCount = Array.isArray(d.messages) ? d.messages.length : msgs.length;
    if (scrollBottom || nearBottom) box.scrollTop = box.scrollHeight;
  } catch (_) {
  } finally {
    _gcBusy = false;
  }
}

async function sendGlobalChat(ev) {
  ev.preventDefault();
  if (state.isGuest || state.user?.is_guest || state.user?.role === "guest") { toggleGlobalChat(true); return; }
  const inp = el("gc-input");
  if (!inp) return;
  const text = inp.value.trim();
  if (!text) return;
  inp.value = "";
  // Instant 0ms optimistic bubble so the sender sees it immediately
  const box = el("gc-messages");
  const myName = (state.user && (state.user.full_name || state.user.name || state.user.roll_no)) || "You";
  const tmpEl = document.createElement("div");
  tmpEl.className = "gc-msg";
  tmpEl.innerHTML = `<div class="gc-msg-head"><div style="display:flex;align-items:center;gap:6px;min-width:0;"><span class="gc-msg-name">${esc(myName)}</span></div></div><div>${esc(text)}</div>`;
  if (box) {
    if (box.querySelector(".muted")) box.innerHTML = "";
    box.appendChild(tmpEl);
    box.scrollTop = box.scrollHeight;
  }
  try {
    await api("/api/global-chat", { method: "POST", body: JSON.stringify({ text }) });
    _gcLastId = "";
    await loadGlobalChat(true, true);
  } catch (err) {
    tmpEl.remove();
    alert(err.message || "Please sign in to send messages in Global Chat.");
  }
}

let _gcTypingLast = 0;
function notifyGlobalTyping() {
  const now = Date.now();
  if (now - _gcTypingLast < 2200) return;
  _gcTypingLast = now;
  api("/api/global-chat/typing", { method: "POST" }).catch(() => {});
}

function _gcGetSet(key) {
  try { return new Set(JSON.parse(localStorage.getItem(key) || "[]")); } catch (_) { return new Set(); }
}
function _gcSaveSet(key, setObj) {
  try { localStorage.setItem(key, JSON.stringify([...setObj])); } catch (_) {}
}
async function deleteGlobalMsg(id) {
  try {
    await api("/api/global-chat/delete", { method: "POST", body: JSON.stringify({ id }) });
    _gcLastSig = ""; await loadGlobalChat(false, true);
  } catch (err) {
    alert(err.message || "Could not delete message.");
  }
}
function hideGlobalMsg(id) {
  const s = _gcGetSet("py_gc_hidden_msgs");
  s.add(String(id));
  _gcSaveSet("py_gc_hidden_msgs", s);
  _gcLastSig = ""; loadGlobalChat(false, true);
}
async function blockGlobalUser(uid, name) {
  const s = _gcGetSet("py_gc_blocked_users");
  s.add(String(uid));
  _gcSaveSet("py_gc_blocked_users", s);
  api("/api/friends/block", { method: "POST", body: JSON.stringify({ target_id: uid }) }).catch(() => {});
  _gcLastSig = ""; loadGlobalChat(false, true);
}


// ==================== CLEAN NOTIFICATION CENTER (FROSTED GLASS DEPTH) ====================
const _NOTIF_STORAGE = "pirank_notifications_v1";

const _NOTIF_ICON_SVGS = {
  friend: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>',
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  rank: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3l2.6 5.4 6 .8-4.3 4.2 1 6L12 16.6 6.7 19.4l1-6-4.3-4.2 6-.8Z" fill="#f59e0b" stroke="#d97706" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  compete: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
};

function _getStoredNotifications() {
  try {
    const raw = localStorage.getItem(_NOTIF_STORAGE);
    const arr = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(arr)) return [];
    // Filter out any legacy seasonal/holiday gift notifications cleanly
    return arr.filter((n) => n && n.kind !== "gift" && !n.giftId && !String(n.title || "").startsWith("Santa delivered")).slice(0, 40);
  } catch (_) {
    return [];
  }
}

function _saveStoredNotifications(arr) {
  try {
    localStorage.setItem(_NOTIF_STORAGE, JSON.stringify((arr || []).slice(0, 40)));
  } catch (_) {}
}

function _formatNotifAgo(ts) {
  const diff = Math.max(0, Math.floor((Date.now() - (Number(ts) || Date.now())) / 1000));
  if (diff < 45) return "Just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

function _updateNotifDot() {
  const dot = el("notif-unread-dot");
  if (!dot) return;
  const items = _getStoredNotifications();
  const hasUnread = items.some((n) => !n.read);
  dot.classList.toggle("hidden", !hasUnread);
}

function _ringNotifBell() {
  const btn = el("btn-notif-bell");
  if (!btn) return;
  btn.classList.remove("ringing");
  void btn.offsetWidth;
  btn.classList.add("ringing");
  setTimeout(() => btn.classList.remove("ringing"), 760);
}

function _showLiveNotifToast({ title, body = "", kind = "info" } = {}) {
  const stack = el("notif-live-stack");
  if (!stack) return;
  const card = document.createElement("div");
  card.className = "notif-live-toast";
  card.setAttribute("role", "status");
  const ico = document.createElement("div");
  ico.className = "notif-item-ico";
  ico.innerHTML = _NOTIF_ICON_SVGS[kind] || _NOTIF_ICON_SVGS.info;
  const bd = document.createElement("div");
  bd.className = "notif-item-body";
  const top = document.createElement("div");
  top.className = "notif-item-top";
  const ttl = document.createElement("div");
  ttl.className = "notif-item-title";
  ttl.textContent = title;
  const tm = document.createElement("span");
  tm.className = "notif-item-time";
  tm.textContent = "Now";
  top.appendChild(ttl);
  top.appendChild(tm);
  bd.appendChild(top);
  if (body) {
    const sub = document.createElement("div");
    sub.className = "notif-item-sub";
    sub.textContent = body;
    bd.appendChild(sub);
  }
  card.appendChild(ico);
  card.appendChild(bd);
  card.addEventListener("click", () => {
    card.remove();
    if (kind === "friend" || kind === "chat") navigate("duels");
    else toggleNotifMenu(null, true);
  });
  stack.prepend(card);
  while (stack.children.length > 3) stack.lastElementChild?.remove();
  setTimeout(() => { card.classList.add("leaving"); setTimeout(() => card.remove(), 220); }, 4200);
}

function pushNotification({ title, body = "", kind = "info", silent = false } = {}) {
  const cleanTitle = String(title || "").trim();
  if (!cleanTitle) return;
  const items = _getStoredNotifications();
  const now = Date.now();
  if (items.some((it) => it.title === cleanTitle && it.body === String(body || "") && (now - (it.ts || 0)) < (kind === "friend" ? 15000 : 3000))) return;
  const dd = el("notif-dropdown");
  const isOpen = !!(dd && dd.classList.contains("open"));
  const entry = {
    id: `${now}_${Math.random().toString(36).slice(2, 7)}`,
    title: cleanTitle.slice(0, 120),
    body: String(body || "").slice(0, 220),
    kind: kind || "info",
    ts: now,
    read: isOpen,
  };
  items.unshift(entry);
  _saveStoredNotifications(items);
  _updateNotifDot();
  _ringNotifBell();
  if (isOpen) renderNotifCenter();
  else if (!silent) _showLiveNotifToast(entry);
}

function renderNotifCenter() {
  const listEl = el("notif-list");
  if (!listEl) return;
  const items = _getStoredNotifications();
  listEl.textContent = "";
  if (!items.length) {
    const emp = document.createElement("div");
    emp.className = "notif-empty";
    emp.textContent = "You're all caught up! Friend requests, messages, duels, and badge unlocks will appear here.";
    listEl.appendChild(emp);
    return;
  }
  items.forEach((n, idx) => {
    const row = document.createElement("div");
    row.className = `notif-item${n.read ? "" : " unread"}`;
    row.style.setProperty("--ni-delay", `${Math.min(idx, 10) * 45}ms`);

    const ico = document.createElement("div");
    ico.className = "notif-item-ico";
    ico.innerHTML = _NOTIF_ICON_SVGS[n.kind] || _NOTIF_ICON_SVGS.info;

    const body = document.createElement("div");
    body.className = "notif-item-body";

    const top = document.createElement("div");
    top.className = "notif-item-top";
    const titleEl = document.createElement("div");
    titleEl.className = "notif-item-title";
    titleEl.textContent = n.title;
    const timeEl = document.createElement("span");
    timeEl.className = "notif-item-time";
    timeEl.textContent = _formatNotifAgo(n.ts);
    top.appendChild(titleEl);
    top.appendChild(timeEl);
    body.appendChild(top);

    if (n.body) {
      const subEl = document.createElement("div");
      subEl.className = "notif-item-sub";
      subEl.textContent = n.body;
      body.appendChild(subEl);
    }

    row.appendChild(ico);
    row.appendChild(body);
    if (!n.read) {
      const dot = document.createElement("span");
      dot.className = "notif-item-dot";
      dot.setAttribute("aria-hidden", "true");
      row.appendChild(dot);
    }
    if (n.kind === "friend" || n.kind === "chat") {
      row.style.cursor = "pointer";
      row.addEventListener("click", () => {
        closeNotifMenu();
        navigate("duels");
      });
    }
    listEl.appendChild(row);
  });
}

function _positionNotifDropdown() {
  const dd = el("notif-dropdown");
  const btn = el("btn-notif-bell");
  if (!dd || !btn) return;
  if (window.innerWidth <= 768) {
    dd.style.top = "";
    dd.style.right = "";
    return;
  }
  const r = btn.getBoundingClientRect();
  dd.style.top = `${Math.round(r.bottom + 10)}px`;
  dd.style.right = `${Math.max(12, Math.round(window.innerWidth - r.right))}px`;
}

function toggleNotifMenu(ev, forceOpen = null) {
  if (ev) ev.stopPropagation();
  closeAllCustomSelects();
  closeUserMenu();
  const wrap = el("notif-menu-wrap");
  const dd = el("notif-dropdown");
  const bg = el("notif-backdrop");
  if (!wrap || !dd) return;
  const open = forceOpen === true ? true : !dd.classList.contains("open");
  wrap.classList.toggle("open", open);
  dd.classList.toggle("open", open);
  if (bg) bg.classList.toggle("open", open);
  const btn = el("btn-notif-bell");
  if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    _positionNotifDropdown();
    renderNotifCenter();
    const items = _getStoredNotifications();
    if (items.some((n) => !n.read)) {
      items.forEach((n) => { n.read = true; });
      _saveStoredNotifications(items);
      _updateNotifDot();
    }
  }
}

function closeNotifMenu() {
  const wrap = el("notif-menu-wrap");
  const dd = el("notif-dropdown");
  const bg = el("notif-backdrop");
  if (wrap) wrap.classList.remove("open");
  if (dd) dd.classList.remove("open");
  if (bg) bg.classList.remove("open");
  const btn = el("btn-notif-bell");
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function markAllNotificationsRead() {
  const items = _getStoredNotifications();
  items.forEach((n) => { n.read = true; });
  _saveStoredNotifications(items);
  _updateNotifDot();
  renderNotifCenter();
}

function clearAllNotifications() {
  _saveStoredNotifications([]);
  _updateNotifDot();
  renderNotifCenter();
}

if (typeof showToast !== "function") {
  window.showToast = function showToast(msg, sub = "") {
    if (typeof showSurpassedToast === "function") {
      showSurpassedToast([], null, 0, String(msg || ""), String(sub || ""));
    }
  };
}

// Initialize Notification Bell unread dot on load + clean legacy holiday storage
(function initNotifBellOnBoot() {
  try { localStorage.removeItem("pirank_xmas_gifts_2026"); localStorage.removeItem("pirank_xmas_gift_2026"); } catch (_) {}
  _updateNotifDot();
  const schedulePrefetch = window.requestIdleCallback || ((fn) => setTimeout(fn, 1400));
  schedulePrefetch(() => {
    if (state && state.user && !state.user.is_guest && !state._lbFetchedAt) {
      loadLeaderboard(true).catch(() => {});
    }
  });
})();


// ==================== FEATURE WALKTHROUGH (NAVBAR + MENU BAR + LOOPED ARROWS) ====================
const _PR_TOUR_STEPS = [
  {
    sel: '#desktop-nav-links .nav-btn[data-view="prepare"]',
    mobSel: '#prepare-lang-stage',
    drawer: false,
    title: "Practice",
    desc: "Pick a path: Python, Java, DSA (5,100+ problems), or MCQs.",
  },
  {
    sel: '#btn-nav-workspace',
    mobSel: '#side-drawer .sd-item[data-view="workspace"]',
    drawer: false,
    mobDrawer: true,
    title: "Workspace",
    desc: "Code and run Python, Java, C, C++, and JavaScript right in your browser.",
  },
  {
    sel: '#desktop-nav-links .nav-btn[data-view="duels"]',
    mobSel: '#side-drawer .sd-item[data-view="duels"]',
    drawer: false,
    mobDrawer: true,
    title: "Arena",
    desc: "Play live coding duels or message friends in real time.",
  },
  {
    sel: '#desktop-nav-links .nav-btn[data-view="leaderboard"]',
    mobSel: '#side-drawer .sd-item[data-view="leaderboard"]',
    drawer: false,
    mobDrawer: true,
    title: "Leaderboard",
    desc: "Check live rankings. Sign in to earn points across every language.",
  },
  {
    sel: '#desktop-nav-links .nav-btn[data-view="mock"]',
    mobSel: '#side-drawer .sd-item[data-view="mock"]',
    drawer: false,
    mobDrawer: true,
    title: "Mocks",
    desc: "Take timed Mock Exams or join faculty Class Tests.",
  },
  {
    sel: '#desktop-nav-links .nav-btn[data-view="tutorials"]',
    mobSel: '#side-drawer .sd-item[data-view="tutorials"]',
    drawer: false,
    mobDrawer: true,
    title: "Learn",
    desc: "Structured Python & Java guides with English, Hindi, and Telugu videos.",
  },
];

function _setTourDrawer(open) {
  window._prTourDrawerForced = !!open;
  const drawer = el("side-drawer");
  const backdrop = el("side-drawer-backdrop");
  const btn = el("btn-left-menu");
  if (!drawer) return;
  drawer.classList.toggle("open", !!open);
  drawer.setAttribute("aria-hidden", open ? "false" : "true");
  if (backdrop) backdrop.classList.toggle("hidden", !open);
  if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function _pickVisibleTourTarget(step) {
  const trySel = (s) => {
    if (!s) return null;
    const node = document.querySelector(s);
    if (!node) return null;
    const r = node.getBoundingClientRect();
    return (r.width > 0 && r.height > 0) ? node : null;
  };
  return trySel(step.sel) || trySel(step.mobSel) || document.querySelector(".topbar");
}

function startPiRankTour() {
  if (document.getElementById("pr-tour-backdrop")) return;
  let idx = 0;
  const bd = document.createElement("div");
  bd.id = "pr-tour-backdrop";
  bd.className = "pr-tour-backdrop";
  const ring = document.createElement("div");
  ring.className = "pr-tour-ring";
  const arrow = document.createElement("div");
  arrow.className = "pr-tour-arrow";
  const card = document.createElement("div");
  card.className = "pr-tour-card";

  function cleanup() {
    try { localStorage.setItem("pyrank_tour_v1", "1"); } catch (_) {}
    _setTourDrawer(false);
    bd.remove(); ring.remove(); arrow.remove(); card.remove();
    window.removeEventListener("resize", renderStep);
  }

  function positionStep() {
    const step = _PR_TOUR_STEPS[idx];
    const tgt = _pickVisibleTourTarget(step);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let rect = tgt ? tgt.getBoundingClientRect() : { left: vw / 2 - 40, top: 60, width: 80, height: 32, right: vw / 2 + 40, bottom: 92 };
    const pad = 4;
    ring.style.left = Math.max(4, rect.left - pad) + "px";
    ring.style.top = Math.max(4, rect.top - pad) + "px";
    ring.style.width = Math.max(24, rect.width + pad * 2) + "px";
    ring.style.height = Math.max(20, rect.height + pad * 2) + "px";

    const isDrawerStep = Boolean(step.drawer || (step.mobDrawer && vw <= 768));
    const cardW = Math.min(268, vw - 24);
    const cx = rect.left + rect.width / 2;

    if (isDrawerStep && vw > 540) {
      // Place card to the right of the open menu drawer with looped arrow pointing left into the menu item
      const cardLeft = Math.min(vw - cardW - 14, rect.right + 56);
      const cardTop = Math.max(16, Math.min(vh - 165, rect.top - 22));
      card.style.left = cardLeft + "px";
      card.style.top = cardTop + "px";
      arrow.style.left = Math.max(8, rect.right + 4) + "px";
      arrow.style.top = Math.max(8, rect.top - 10) + "px";
      arrow.innerHTML = '<svg width="50" height="44" viewBox="0 0 50 44" fill="none"><path class="pr-tour-draw" d="M46 30 C 38 40, 22 38, 22 24 C 22 12, 34 12, 32 22 C 30 30, 16 26, 6 20" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="120" stroke-dashoffset="120"/><path d="M12 16 L4 19.5 L9.5 26.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    } else {
      const placeAbove = rect.bottom + 190 > vh && rect.top > 190;
      const cardLeft = Math.max(12, Math.min(vw - cardW - 12, cx - cardW / 2));
      const cardTop = placeAbove ? Math.max(12, rect.top - 180) : Math.min(vh - 165, rect.bottom + 44);
      card.style.left = cardLeft + "px";
      card.style.top = cardTop + "px";
      const ax = Math.max(10, Math.min(vw - 58, cx - 25));
      const ay = placeAbove ? Math.max(6, rect.top - 46) : Math.min(vh - 50, rect.bottom + 2);
      arrow.style.left = ax + "px";
      arrow.style.top = ay + "px";
      arrow.innerHTML = placeAbove
        ? '<svg width="50" height="44" viewBox="0 0 50 44" fill="none"><path class="pr-tour-draw" d="M12 4 C 26 4, 34 16, 22 22 C 12 26, 12 12, 22 12 C 30 12, 28 28, 25 39" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="120" stroke-dashoffset="120"/><path d="M19 33 L25 40.5 L31 33.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        : '<svg width="50" height="44" viewBox="0 0 50 44" fill="none"><path class="pr-tour-draw" d="M38 40 C 24 40, 16 28, 28 22 C 38 18, 38 32, 28 32 C 20 32, 22 16, 25 5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="120" stroke-dashoffset="120"/><path d="M19 11 L25 3.5 L31 10.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    }

    card.innerHTML = `
      <div class="pr-tour-step">${idx + 1} / ${_PR_TOUR_STEPS.length}</div>
      <h4 class="pr-tour-title">${esc(step.title)}</h4>
      <p class="pr-tour-desc">${esc(step.desc)}</p>
      <div class="pr-tour-foot">
        <button type="button" class="btn btn-secondary btn-sm-top" id="pr-tour-skip" style="padding:4px 10px;font-size:11.5px;">Skip</button>
        <div class="pr-tour-btns">
          ${idx > 0 ? '<button type="button" class="btn btn-secondary btn-sm-top" id="pr-tour-prev" style="padding:4px 10px;font-size:11.5px;">Back</button>' : ''}
          <button type="button" class="btn btn-primary btn-sm-top" id="pr-tour-next" style="padding:4px 12px;font-size:11.5px;">${idx === _PR_TOUR_STEPS.length - 1 ? "Done" : "Next →"}</button>
        </div>
      </div>`;

    card.querySelector("#pr-tour-skip").onclick = cleanup;
    const prevBtn = card.querySelector("#pr-tour-prev");
    if (prevBtn) prevBtn.onclick = () => { idx = Math.max(0, idx - 1); renderStep(); };
    card.querySelector("#pr-tour-next").onclick = () => {
      if (idx >= _PR_TOUR_STEPS.length - 1) cleanup();
      else { idx++; renderStep(); }
    };
  }

  function renderStep() {
    const step = _PR_TOUR_STEPS[idx];
    const wantDrawer = Boolean(step.drawer || (step.mobDrawer && window.innerWidth <= 768));
    _setTourDrawer(wantDrawer);
    if (wantDrawer) {
      setTimeout(positionStep, 220);
    } else {
      positionStep();
    }
  }

  bd.onclick = cleanup;
  document.body.append(bd, ring, arrow, card);
  window.addEventListener("resize", renderStep, { passive: true });
  renderStep();
}

function maybeStartPiRankTour() {
  const forceTour = (window.location.search || "").indexOf("tour=1") !== -1;
  if (!forceTour) {
    if (!state.isGuest) return;
    if (state.activeView !== "prepare") return;
  }
  startPiRankTour();
}
window.startPiRankTour = startPiRankTour;

// pr-escape-drawer: always allow closing mobile menu bar & tour with Escape
document.addEventListener("keydown", function (ev) {
  if (ev.key === "Escape") {
    const tSkip = document.getElementById("pr-tour-skip");
    if (tSkip) tSkip.click();
    if (typeof closeSideDrawer === "function") closeSideDrawer();
  }
});

// Keep mobile chat snugly flush above the virtual keyboard (zero blank gap, name always visible)
(function _bindMobileChatVisualViewport() {
  let _rafId = 0;
  const syncVV = () => {
    const view = el("view-duels");
    if (!view) return;
    const chatOpen = !!el("friends-chats-pane")?.classList.contains("chat-open");
    if (window.innerWidth > 860 || view.classList.contains("hidden") || !chatOpen) {
      view.classList.remove("kb-open");
      view.style.removeProperty("--chat-vv-h");
      view.style.removeProperty("--chat-vv-top");
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    // Detect whether software keyboard is currently open (visual height noticeably smaller than screen/inner height)
    const inputFocused = document.activeElement === el("fr-chat-input");
    const isKbOpen = (window.innerHeight - vv.height > 120) || (inputFocused && (screen.height - vv.height > 180));
    view.classList.toggle("kb-open", isKbOpen);
    if (isKbOpen) {
      view.style.setProperty("--chat-vv-h", Math.round(vv.height) + "px");
      view.style.setProperty("--chat-vv-top", Math.round(vv.offsetTop) + "px");
    } else {
      view.style.removeProperty("--chat-vv-h");
      view.style.removeProperty("--chat-vv-top");
    }
  };
  const scheduleSync = () => {
    if (_rafId) cancelAnimationFrame(_rafId);
    _rafId = requestAnimationFrame(syncVV);
  };
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", scheduleSync);
    window.visualViewport.addEventListener("scroll", scheduleSync);
  }
  window.addEventListener("resize", scheduleSync);
  window.addEventListener("orientationchange", () => setTimeout(syncVV, 200));
  document.addEventListener("focusin", (e) => {
    if (e.target && e.target.id === "fr-chat-input" && window.innerWidth <= 860) {
      [40, 140, 280, 460].forEach((ms) => setTimeout(() => {
        if (window.scrollY !== 0) window.scrollTo(0, 0);
        syncVV();
        const msgs = el("fr-chat-messages");
        if (msgs) msgs.scrollTop = msgs.scrollHeight;
      }, ms));
    }
  });
  document.addEventListener("focusout", (e) => {
    if (e.target && e.target.id === "fr-chat-input" && window.innerWidth <= 860) {
      [60, 200, 380].forEach((ms) => setTimeout(syncVV, ms));
    }
  });
  window._syncMobileChatViewport = syncVV;
})();

// ==================== PYTHON WORKSPACE (VS CODE LAYOUT) ====================
const _WS_DEFAULT_CODE = `# Pi Rank Workspace — type Python, Java, C, C++ or JS (auto-detected)

def add(a, b):
    return a + b

x = 10
y = 20
total = add(x, y)
print("Total:", total)
`;
const _WS_SESSION_KEY = "pyrank_ws_session_v1";
const _wsState = {
  inited: false,
  busy: false,
  filename: "main.py",
  dirty: false,
  pyVer: "Python 3",
  terminals: [],
  activeTermId: 0,
  termSeq: 0,
  dbg: null,
  runSession: null, // { code, term, inputs, prompt, active }
};

const _WS_PAIRS = { "(": ")", "[": "]", "{": "}", '"': '"', "'": "'" };
const _WS_CLOSERS = new Set([")", "]", "}", '"', "'"]);

function _wsPersistSession() {
  const ed = el("ws-code-editor");
  if (!ed) return;
  try {
    sessionStorage.setItem(_WS_SESSION_KEY, JSON.stringify({
      filename: _wsState.filename,
      lang: _wsState.lang || "python",
      code: ed.value,
      dirty: !!_wsState.dirty,
    }));
  } catch (_) {}
  el("ws-dirty-dot")?.classList.toggle("hidden", !_wsState.dirty);
}

function _wsRunWorker(payload, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    if (typeof Worker === "undefined") return reject(new Error("Web Workers unavailable"));
    const id = ++_pyJobId;
    const worker = _getPyWorker();
    const timer = setTimeout(() => {
      _pyPending.delete(id);
      if (_pyWorker) { _pyWorker.terminate(); _pyWorker = null; }
      resolve({ ok: false, stdout: "", stderr: "Time Limit Exceeded (15s) — possible infinite loop.", error_type: "TimeoutError", runtime_ms: timeoutMs });
    }, timeoutMs);
    _pyPending.set(id, { resolve, reject, timer });
    worker.postMessage({ id, ...payload });
  });
}

function _wsSyncEditor() {
  const ed = el("ws-code-editor"), gutter = el("ws-editor-gutter");
  if (!ed) return;
  const lines = (ed.value || "").split("\n").length;
  if (gutter) gutter.textContent = Array.from({ length: Math.max(1, lines) }, (_, i) => i + 1).join("\n");
  if (typeof syncCodeHighlight === "function") syncCodeHighlight(ed, "ws-code-hl");
  _wsPositionDebugLine();
}

function _wsPositionDebugLine() {
  const bar = el("ws-debug-line-hl"), ed = el("ws-code-editor");
  if (!bar || !ed || !_wsState.dbg || !_wsState.dbg.steps.length) { bar?.classList.add("hidden"); return; }
  const st = _wsState.dbg.steps[_wsState.dbg.idx];
  if (!st || !st.line) { bar.classList.add("hidden"); return; }
  bar.style.top = (12 + (st.line - 1) * 22 - ed.scrollTop) + "px";
  bar.classList.remove("hidden");
}

function _wsEnsureTerminal(showPanel = true) {
  if (!_wsState.terminals.length) {
    const id = ++_wsState.termSeq;
    _wsState.terminals.push({ id, name: `Terminal ${id}`, entries: [] });
    _wsState.activeTermId = id;
  }
  if (showPanel) el("ws-terminal-panel")?.classList.remove("hidden");
  _wsRenderTermTabs();
  _wsRenderTermOutput();
  return _wsState.terminals.find((t) => t.id === _wsState.activeTermId) || _wsState.terminals[0];
}

function _wsRenderTermTabs() {
  const box = el("ws-term-tabs");
  if (!box) return;
  box.innerHTML = "";
  _wsState.terminals.forEach((term) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ws-term-tab" + (term.id === _wsState.activeTermId ? " active" : "");
    btn.textContent = term.name;
    btn.addEventListener("click", () => wsSelectTerminal(term.id));
    box.appendChild(btn);
  });
}

function _wsRenderTermOutput() {
  const out = el("ws-term-out");
  if (!out) return;
  out.innerHTML = "";
  const term = _wsState.terminals.find((t) => t.id === _wsState.activeTermId);
  const waitingForThis = _wsState.runSession && _wsState.runSession.active && _wsState.runSession.term === term;
  if (!term || (!term.entries.length && !waitingForThis)) {
    const d = document.createElement("div");
    d.className = "ws-t-muted";
    d.textContent = "Ready. Run a file to see output here.";
    out.appendChild(d);
    return;
  }
  term.entries.forEach((entry) => {
    const d = document.createElement("div");
    d.className = entry.cls;
    d.textContent = entry.text;
    out.appendChild(d);
  });

  if (waitingForThis) {
    const row = document.createElement("div");
    row.className = "ws-t-input-row";
    if (_wsState.runSession.prompt) {
      const pSpan = document.createElement("span");
      pSpan.className = "ws-t-prompt";
      pSpan.textContent = _wsState.runSession.prompt;
      row.appendChild(pSpan);
    }
    const wrap = document.createElement("span");
    wrap.className = "ws-inline-stdin-wrap";
    const inp = document.createElement("input");
    inp.type = "text";
    inp.id = "ws-inline-stdin";
    inp.className = "ws-inline-stdin";
    inp.autocomplete = "off";
    inp.autocapitalize = "off";
    inp.spellcheck = false;
    const mirror = document.createElement("span");
    mirror.className = "ws-inline-stdin-mirror";
    const txtNode = document.createTextNode("");
    const cursor = document.createElement("span");
    cursor.className = "ws-term-cursor";
    mirror.appendChild(txtNode);
    mirror.appendChild(cursor);
    inp.addEventListener("input", () => { txtNode.nodeValue = inp.value; });
    inp.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        const val = inp.value;
        inp.disabled = true;
        _wsSubmitInlineInput(val);
      } else if (ev.ctrlKey && ev.key.toLowerCase() === "c") {
        ev.preventDefault();
        _wsCancelInteractiveRun();
      }
    });
    wrap.appendChild(inp);
    wrap.appendChild(mirror);
    row.appendChild(wrap);
    out.appendChild(row);
    out.scrollTop = out.scrollHeight;
    setTimeout(() => { try { inp.focus(); } catch (_) {} }, 10);
    return;
  }

  out.scrollTop = out.scrollHeight;
}

function _wsCancelInteractiveRun() {
  if (!_wsState.runSession) return;
  const term = _wsState.runSession.term;
  _wsState.runSession.active = false;
  _wsState.runSession = null;
  _wsState.busy = false;
  if (el("ws-btn-run")) el("ws-btn-run").disabled = false;
  term.entries.push({ cls: "ws-t-muted", text: "^C" });
  term.entries.push({ cls: "ws-t-fail", text: "[Terminated by user]" });
  if (el("ws-run-status")) el("ws-run-status").textContent = "Stopped";
  _wsRenderTermOutput();
}

function _wsSubmitInlineInput(val) {
  const rs = _wsState.runSession;
  if (!rs || !rs.active) return;
  rs.inputs.push(val);
  rs.active = false;
  if (rs.multiLang) {
    _wsRunMultiLang(rs.multiLang, rs.code, rs.term, rs.inputs);
    return;
  }
  _wsExecuteInteractiveStep();
}

async function _wsExecuteInteractiveStep() {
  const rs = _wsState.runSession;
  if (!rs) return;
  const { code, term, inputs } = rs;
  _wsState.busy = true;
  if (el("ws-btn-run")) el("ws-btn-run").disabled = true;
  if (el("ws-run-status")) el("ws-run-status").textContent = "Running...";
  try {
    const res = await _wsRunWorker({ action: "script", code, inputs }, 15000);
    if (_wsState.runSession !== rs) return;
    if (res.py_version) {
      _wsState.pyVer = "Python " + res.py_version;
      if (el("ws-py-ver")) el("ws-py-ver").textContent = _wsState.pyVer;
    }
    term.entries = [{ cls: "ws-t-cmd", text: `$ python3 ${_wsState.filename}` }];
    if (res.stdout) term.entries.push({ cls: "ws-t-out", text: res.stdout.replace(/\n$/, "") });

    if (res.needs_input) {
      rs.prompt = res.prompt || "";
      rs.active = true;
      _wsState.busy = false;
      if (el("ws-run-status")) el("ws-run-status").textContent = "Waiting for input";
      _wsRenderTermOutput();
      return;
    }

    if (res.stderr) term.entries.push({ cls: "ws-t-err", text: res.stderr.replace(/\n$/, "") });
    if (!res.stdout && !res.stderr && res.ok) term.entries.push({ cls: "ws-t-muted", text: "(no output)" });
    const ms = res.runtime_ms || 0;
    term.entries.push({ cls: res.ok ? "ws-t-ok" : "ws-t-fail", text: `[Process exited with code ${res.ok ? 0 : 1} · ${ms} ms]` });
    if (el("ws-run-status")) el("ws-run-status").textContent = res.ok ? `${ms} ms` : "Error";
    _wsState.runSession = null;
  } catch (err) {
    term.entries.push({ cls: "ws-t-err", text: (err && err.message) || "Execution error" });
    term.entries.push({ cls: "ws-t-fail", text: "[Process exited with code 1]" });
    if (el("ws-run-status")) el("ws-run-status").textContent = "Error";
    _wsState.runSession = null;
  } finally {
    _wsState.busy = false;
    if (el("ws-btn-run")) el("ws-btn-run").disabled = false;
    _wsRenderTermOutput();
  }
}

function wsNewTerminal() {
  const id = ++_wsState.termSeq;
  _wsState.terminals.push({ id, name: `Terminal ${id}`, entries: [] });
  _wsState.activeTermId = id;
  el("ws-terminal-panel")?.classList.remove("hidden");
  _wsRenderTermTabs();
  _wsRenderTermOutput();
}
function wsSelectTerminal(id) { _wsState.activeTermId = id; _wsRenderTermTabs(); _wsRenderTermOutput(); }
function wsKillTerminal() {
  if (_wsState.runSession && _wsState.runSession.term?.id === _wsState.activeTermId) _wsState.runSession = null;
  if (!_wsState.terminals.length) { wsHideTerminal(); return; }
  _wsState.terminals = _wsState.terminals.filter((t) => t.id !== _wsState.activeTermId);
  if (!_wsState.terminals.length) {
    wsHideTerminal();
    _wsRenderTermTabs();
    _wsRenderTermOutput();
    if (el("ws-run-status")) el("ws-run-status").textContent = "Ready";
  } else {
    _wsState.activeTermId = _wsState.terminals[_wsState.terminals.length - 1].id;
    _wsRenderTermTabs();
    _wsRenderTermOutput();
  }
}
function wsHideTerminal() { el("ws-terminal-panel")?.classList.add("hidden"); }
function wsToggleTerminal() {
  const panel = el("ws-terminal-panel");
  if (!panel) return;
  if (panel.classList.contains("hidden")) _wsEnsureTerminal(true);
  else panel.classList.add("hidden");
}
function wsToggleMoreMenu(ev) {
  ev && ev.stopPropagation();
  const menu = el("ws-more-menu"), btn = el("ws-btn-more");
  if (!menu) return;
  const open = menu.classList.toggle("hidden") === false;
  if (btn) btn.setAttribute("aria-expanded", String(open));
}
function wsCloseMoreMenu() {
  el("ws-more-menu")?.classList.add("hidden");
  el("ws-btn-more")?.setAttribute("aria-expanded", "false");
}
function wsToggleFullscreen() {
  const shell = el("ws-shell");
  if (!shell) return;
  const on = shell.classList.toggle("ws-fullscreen");
  el("ws-ico-fs-enter")?.classList.toggle("hidden", on);
  el("ws-ico-fs-exit")?.classList.toggle("hidden", !on);
  _wsSyncEditor();
}

function initWorkspaceView() {
  const ed = el("ws-code-editor");
  if (!ed) return;
  if (!_wsState.inited) {
    _wsState.inited = true;
    try { localStorage.removeItem("pyrank_ws_code_v1"); } catch (_) {}
    try {
      const s = JSON.parse(sessionStorage.getItem(_WS_SESSION_KEY) || "null");
      if (s && typeof s.code === "string") {
        ed.value = s.code;
        _wsState.filename = s.filename || "main.py";
        _wsState.dirty = !!s.dirty;
        if (el("ws-filename")) el("ws-filename").textContent = _wsState.filename;
        const _extM = String(_wsState.filename).match(/\.(py|java|c|cpp|js)$/i);
        const _extMap = { py: "python", java: "java", c: "c", cpp: "cpp", js: "js" };
        const _det = (typeof _detectCodeLang === "function" ? _detectCodeLang(s.code) : null)
          || (_extM ? _extMap[_extM[1].toLowerCase()] : null)
          || (s.lang && typeof IDE_LANGS !== "undefined" && IDE_LANGS[s.lang] ? s.lang : "python");
        if (_det && _det !== "python" && typeof wsSetLanguage === "function") {
          const _origName = _wsState.filename;
          if (!_wsState.buffers) _wsState.buffers = {};
          _wsState.buffers[_det] = s.code;
          wsSetLanguage(_det, true);
          _wsState.filename = _origName;
          if (el("ws-filename")) el("ws-filename").textContent = _wsState.filename;
          ed.value = s.code;
        }
      } else {
        ed.value = _WS_DEFAULT_CODE;
        _wsState.dirty = false;
      }
    } catch (_) {
      ed.value = _WS_DEFAULT_CODE;
      _wsState.dirty = false;
    }
    el("ws-dirty-dot")?.classList.toggle("hidden", !_wsState.dirty);
    el("ws-term-out")?.addEventListener("click", () => {
      const inl = el("ws-inline-stdin");
      if (inl && !inl.disabled) inl.focus();
    });
    ed.addEventListener("input", () => {
      if (_wsState.dbg) wsDebugStop();
      _wsSyncEditor();
      _wsState.dirty = true;
      _wsPersistSession();
    });
    ed.addEventListener("scroll", () => {
      const hl = el("ws-code-hl"), g = el("ws-editor-gutter");
      if (hl) { hl.scrollTop = ed.scrollTop; hl.scrollLeft = ed.scrollLeft; }
      if (g) g.scrollTop = ed.scrollTop;
      _wsPositionDebugLine();
    });
    ed.addEventListener("keydown", (e) => {
      if (e.key === "F5" && e.ctrlKey) { e.preventDefault(); wsRunScript(); return; }
      if (e.key === "F5") { e.preventDefault(); wsStartDebug(); return; }
      if (e.key === "F10" && _wsState.dbg) { e.preventDefault(); wsDebugStep(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); wsRunScript(); return; }

      const s = ed.selectionStart, end = ed.selectionEnd;
      const val = ed.value;

      // Smart overtype closing bracket/quote
      if (!e.ctrlKey && !e.metaKey && !e.altKey && _WS_CLOSERS.has(e.key) && s === end && val[s] === e.key) {
        e.preventDefault();
        ed.selectionStart = ed.selectionEnd = s + 1;
        return;
      }
      // VS Code auto-closing pairs & wrap selection: (), [], {}, "", ''
      if (!e.ctrlKey && !e.metaKey && !e.altKey && Object.prototype.hasOwnProperty.call(_WS_PAIRS, e.key)) {
        const close = _WS_PAIRS[e.key];
        e.preventDefault();
        const sel = val.slice(s, end);
        ed.value = val.slice(0, s) + e.key + sel + close + val.slice(end);
        if (sel.length) {
          ed.selectionStart = s + 1;
          ed.selectionEnd = end + 1;
        } else {
          ed.selectionStart = ed.selectionEnd = s + 1;
        }
        _wsSyncEditor();
        _wsState.dirty = true;
        _wsPersistSession();
        return;
      }
      // Smart Backspace: delete empty pair together
      if (e.key === "Backspace" && s === end && s > 0 && _WS_PAIRS[val[s - 1]] === val[s]) {
        e.preventDefault();
        ed.value = val.slice(0, s - 1) + val.slice(s + 1);
        ed.selectionStart = ed.selectionEnd = s - 1;
        _wsSyncEditor();
        _wsState.dirty = true;
        _wsPersistSession();
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        ed.value = val.slice(0, s) + "    " + val.slice(end);
        ed.selectionStart = ed.selectionEnd = s + 4;
        _wsSyncEditor();
        _wsState.dirty = true;
        _wsPersistSession();
        return;
      }
      if (e.key === "Enter") {
        const lineStart = val.lastIndexOf("\n", s - 1) + 1;
        const curLine = val.slice(lineStart, s);
        let indent = (curLine.match(/^\s*/) || [""])[0];
        // Expand between matching pair (), [], {}
        if (s === end && s > 0 && _WS_PAIRS[val[s - 1]] === val[s] && (val[s - 1] === "{" || val[s - 1] === "[" || val[s - 1] === "(")) {
          e.preventDefault();
          const inner = indent + "    ";
          ed.value = val.slice(0, s) + "\n" + inner + "\n" + indent + val.slice(end);
          ed.selectionStart = ed.selectionEnd = s + 1 + inner.length;
          _wsSyncEditor();
          _wsState.dirty = true;
          _wsPersistSession();
          return;
        }
        if (curLine.trimEnd().endsWith(":")) indent += "    ";
        if (indent) {
          e.preventDefault();
          ed.value = val.slice(0, s) + "\n" + indent + val.slice(end);
          ed.selectionStart = ed.selectionEnd = s + 1 + indent.length;
          _wsSyncEditor();
          _wsState.dirty = true;
          _wsPersistSession();
        }
      }
    });
    document.addEventListener("click", (ev) => {
      if (!ev.target || !ev.target.closest || !ev.target.closest(".ws-menu-wrap")) wsCloseMoreMenu();
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        wsCloseMoreMenu();
        const shell = el("ws-shell");
        if (shell && shell.classList.contains("ws-fullscreen")) wsToggleFullscreen();
      }
    });
    _wsRunWorker({ action: "repl_reset" }, 25000).then((r) => {
      if (r && r.py_version) {
        _wsState.pyVer = "Python " + r.py_version;
        if (el("ws-py-ver")) el("ws-py-ver").textContent = _wsState.pyVer;
      }
    }).catch(() => {});
  }
  _wsSyncEditor();
}

function wsInsertSnippet(txt) {
  const ed = el("ws-code-editor");
  if (!ed) return;
  const s = ed.selectionStart, end = ed.selectionEnd;
  ed.value = ed.value.slice(0, s) + txt + ed.value.slice(end);
  const caret = txt.endsWith("()") || txt.endsWith("[]") || txt.endsWith("{}") || txt.endsWith('""') ? s + txt.length - 1 : s + txt.length;
  ed.focus();
  ed.selectionStart = ed.selectionEnd = caret;
  _wsSyncEditor();
  _wsState.dirty = true;
  _wsPersistSession();
}

async function wsRunScript() {
  if (_wsState.busy) return;
  if (_wsState.dbg) wsDebugStop();
  const ed = el("ws-code-editor");
  if (!ed) return;
  const term = _wsEnsureTerminal(true);
  if (!_wsState._manualLang && typeof _detectCodeLang === "function") {
    const _rDet = _detectCodeLang(ed.value || "");
    if (_rDet && _rDet !== (_wsState.lang || "python") && typeof wsSetLanguage === "function") {
      const _curCode = ed.value || "";
      const _curFile = _wsState.filename;
      if (!_wsState.buffers) _wsState.buffers = {};
      _wsState.buffers[_rDet] = _curCode;
      wsSetLanguage(_rDet, true);
      if (_rDet === "java") {
        const _mc = _curCode.match(/\bpublic\s+class\s+([A-Za-z_]\w*)/);
        if (_mc && _mc[1]) _wsState.filename = _mc[1] + ".java";
      } else if (_curFile && _curFile.endsWith(IDE_LANGS[_rDet]?.ext || "")) {
        _wsState.filename = _curFile;
      }
      if (el("ws-filename")) el("ws-filename").textContent = _wsState.filename;
      ed.value = _curCode;
      if (typeof _wsSyncEditor === "function") _wsSyncEditor();
    }
  }
  const wLang = _wsState.lang || "python";
  if (wLang !== "python") {
    await _wsRunMultiLang(wLang, ed.value || "", term);
    return;
  }
  _wsState.runSession = { code: ed.value || "", term, inputs: [], prompt: "", active: false };
  term.entries = [{ cls: "ws-t-cmd", text: `$ python3 ${_wsState.filename}` }];
  _wsRenderTermOutput();
  await _wsExecuteInteractiveStep();
}

async function wsStartDebug() {
  if (_wsState.busy) return;
  const ed = el("ws-code-editor");
  if (!ed) return;
  const code = ed.value || "";
  _wsState.busy = true;
  if (el("ws-run-status")) el("ws-run-status").textContent = "Tracing...";
  const term = _wsEnsureTerminal(true);
  term.entries = [{ cls: "ws-t-cmd", text: `$ debug ${_wsState.filename}` }];
  _wsRenderTermOutput();
  try {
    const res = await _wsRunWorker({ action: "debug_trace", code, stdin: "" }, 15000);
    if (res.py_version) { _wsState.pyVer = "Python " + res.py_version; if (el("ws-py-ver")) el("ws-py-ver").textContent = _wsState.pyVer; }
    const steps = Array.isArray(res.steps) ? res.steps : [];
    if (!steps.length) {
      if (res.stderr) term.entries.push({ cls: "ws-t-err", text: res.stderr.replace(/\n$/, "") });
      else term.entries.push({ cls: "ws-t-muted", text: "(no executable lines)" });
      if (el("ws-run-status")) el("ws-run-status").textContent = res.ok ? "Done" : "Error";
      _wsRenderTermOutput();
      return;
    }
    _wsState.dbg = { steps, idx: 0, ok: !!res.ok, stdout: res.stdout || "", stderr: res.stderr || "", runtime_ms: res.runtime_ms || 0, truncated: !!res.truncated };
    el("ws-debug-bar")?.classList.remove("hidden");
    el("ws-debug-vars")?.classList.remove("hidden");
    _wsRenderDebugStep();
  } catch (err) {
    term.entries.push({ cls: "ws-t-err", text: (err && err.message) || "Debug error" });
    _wsRenderTermOutput();
  } finally {
    _wsState.busy = false;
  }
}

function _wsRenderDebugStep() {
  const dbg = _wsState.dbg;
  if (!dbg) return;
  const st = dbg.steps[dbg.idx], ed = el("ws-code-editor");
  if (el("ws-dbg-status")) el("ws-dbg-status").textContent = `Step ${dbg.idx + 1} / ${dbg.steps.length} · Line ${st.line}${dbg.truncated ? " (capped)" : ""}`;
  if (el("ws-run-status")) el("ws-run-status").textContent = `Paused :${st.line}`;
  if (ed) {
    const targetTop = Math.max(0, (st.line - 4) * 22);
    ed.scrollTop = targetTop;
    const hl = el("ws-code-hl"), g = el("ws-editor-gutter");
    if (hl) hl.scrollTop = targetTop;
    if (g) g.scrollTop = targetTop;
  }
  _wsPositionDebugLine();
  const vBox = el("ws-debug-vars");
  if (vBox) {
    vBox.innerHTML = "";
    const keys = Object.keys(st.locals || {});
    if (!keys.length) {
      const m = document.createElement("span");
      m.className = "ws-t-muted";
      m.textContent = "No local variables yet";
      vBox.appendChild(m);
    } else {
      keys.forEach((k) => {
        const chip = document.createElement("span");
        chip.className = "ws-var-chip";
        const nm = document.createElement("span");
        nm.textContent = `${k} = `;
        chip.appendChild(nm);
        chip.appendChild(document.createTextNode(String(st.locals[k])));
        vBox.appendChild(chip);
      });
    }
  }
  const term = _wsEnsureTerminal(true);
  term.entries = [{ cls: "ws-t-cmd", text: `$ debug ${_wsState.filename}  [line ${st.line}]` }];
  if (st.stdout) term.entries.push({ cls: "ws-t-out", text: st.stdout.replace(/\n$/, "") });
  _wsRenderTermOutput();
}

function wsDebugStep() {
  if (!_wsState.dbg) return;
  if (_wsState.dbg.idx < _wsState.dbg.steps.length - 1) { _wsState.dbg.idx++; _wsRenderDebugStep(); }
  else wsDebugContinue();
}
function wsDebugPrev() { if (_wsState.dbg && _wsState.dbg.idx > 0) { _wsState.dbg.idx--; _wsRenderDebugStep(); } }
function wsDebugContinue() {
  const dbg = _wsState.dbg;
  if (!dbg) return;
  const term = _wsEnsureTerminal(true);
  term.entries = [{ cls: "ws-t-cmd", text: `$ debug ${_wsState.filename}` }];
  if (dbg.stdout) term.entries.push({ cls: "ws-t-out", text: dbg.stdout.replace(/\n$/, "") });
  if (dbg.stderr) term.entries.push({ cls: "ws-t-err", text: dbg.stderr.replace(/\n$/, "") });
  if (!dbg.stdout && !dbg.stderr && dbg.ok) term.entries.push({ cls: "ws-t-muted", text: "(no output)" });
  term.entries.push({ cls: dbg.ok ? "ws-t-ok" : "ws-t-fail", text: `[Debug finished · code ${dbg.ok ? 0 : 1} · ${dbg.runtime_ms} ms]` });
  wsDebugStop(false);
  _wsRenderTermOutput();
  if (el("ws-run-status")) el("ws-run-status").textContent = dbg.ok ? `${dbg.runtime_ms} ms` : "Error";
}
function wsDebugStop(resetStatus = true) {
  _wsState.dbg = null;
  el("ws-debug-bar")?.classList.add("hidden");
  el("ws-debug-vars")?.classList.add("hidden");
  el("ws-debug-line-hl")?.classList.add("hidden");
  if (resetStatus && el("ws-run-status")) el("ws-run-status").textContent = "Ready";
}
function wsClearTerminal() {
  if (_wsState.runSession) _wsState.runSession = null;
  const term = _wsState.terminals.find((t) => t.id === _wsState.activeTermId);
  if (term) term.entries = [];
  _wsRenderTermOutput();
  if (el("ws-run-status")) el("ws-run-status").textContent = "Ready";
}
function _wsActiveLangCfg() {
  const lang = (_wsState && _wsState.lang && typeof IDE_LANGS !== "undefined" && IDE_LANGS[_wsState.lang]) ? _wsState.lang : "python";
  return (typeof IDE_LANGS !== "undefined" && IDE_LANGS[lang]) || { label: "Python 3", short: "PY", file: "main.py", ext: ".py" };
}
function wsNewFile() {
  if (_wsState.dbg) wsDebugStop();
  const ed = el("ws-code-editor");
  if (!ed) return;
  const cfg = _wsActiveLangCfg();
  _wsState.filename = cfg.ext === ".java" ? "Main.java" : `untitled${cfg.ext || ".py"}`;
  if (el("ws-filename")) el("ws-filename").textContent = _wsState.filename;
  ed.value = "";
  if (_wsState.buffers) _wsState.buffers[_wsState.lang || "python"] = "";
  _wsSyncEditor();
  _wsState.dirty = false;
  _wsPersistSession();
  ed.focus();
}
function _wsSafeFilename(name) {
  const cfg = _wsActiveLangCfg();
  const fallback = cfg.file || "main.py";
  let clean = String(name || fallback).replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "").slice(0, 60);
  if (!clean) clean = fallback;
  if (!/\.(py|java|c|cpp|js|txt)$/i.test(clean)) clean += (cfg.ext || ".py");
  return clean;
}
function _wsShowNotice(msg, isErr = false) {
  const term = _wsEnsureTerminal(true);
  term.entries.push({ cls: isErr ? "ws-t-err" : "ws-t-muted", text: msg });
  _wsRenderTermOutput();
  if (el("ws-run-status")) el("ws-run-status").textContent = isErr ? "Blocked" : "Saved";
}
function wsHandleOpenFile(ev) {
  const file = ev.target && ev.target.files ? ev.target.files[0] : null;
  ev.target.value = "";
  if (!file) return;
  const rawName = String(file.name || "");
  if (!/\.(py|java|c|cpp|js|txt)$/i.test(rawName)) { _wsShowNotice("Blocked: only .py, .java, .c, .cpp, .js, or .txt files are allowed in Workspace.", true); return; }
  if (file.size > 200 * 1024) { _wsShowNotice("Blocked: file exceeds 200 KB Workspace safety limit.", true); return; }
  const reader = new FileReader();
  reader.onload = () => {
    const content = String(reader.result || "");
    if (content.includes("\u0000")) { _wsShowNotice("Blocked: binary files are not allowed in Workspace.", true); return; }
    if (content.length > 50000) { _wsShowNotice("Blocked: file exceeds 50,000 character safety limit.", true); return; }
    if (_wsState.dbg) wsDebugStop();
    const ed = el("ws-code-editor");
    if (!ed) return;
    const extMatch = rawName.match(/\.(py|java|c|cpp|js)$/i);
    if (extMatch && typeof wsSetLanguage === "function") {
      const extMap = { py: "python", java: "java", c: "c", cpp: "cpp", js: "js" };
      const targetLang = extMap[extMatch[1].toLowerCase()];
      if (targetLang && targetLang !== _wsState.lang) {
        if (!_wsState.buffers) _wsState.buffers = {};
        _wsState.buffers[targetLang] = content;
        wsSetLanguage(targetLang);
      }
    }
    _wsState.filename = _wsSafeFilename(rawName);
    if (el("ws-filename")) el("ws-filename").textContent = _wsState.filename;
    ed.value = content;
    if (_wsState.buffers) _wsState.buffers[_wsState.lang || "python"] = content;
    _wsSyncEditor();
    _wsState.dirty = false;
    _wsPersistSession();
  };
  reader.readAsText(file);
}
async function wsDownloadFile() {
  const ed = el("ws-code-editor");
  if (!ed) return;
  const cfg = _wsActiveLangCfg();
  const safeName = _wsSafeFilename(_wsState.filename || cfg.file || "main.py");
  const code = String(ed.value || "");
  if (typeof window.showSaveFilePicker === "function") {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: safeName,
        types: [
          { description: "Source Code", accept: { "text/plain": [cfg.ext || ".py", ".py", ".java", ".c", ".cpp", ".js"] } },
          { description: "Text File", accept: { "text/plain": [".txt"] } },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(code);
      await writable.close();
      _wsState.filename = _wsSafeFilename(handle.name || safeName);
      if (el("ws-filename")) el("ws-filename").textContent = _wsState.filename;
      _wsState.dirty = false;
      _wsPersistSession();
      if (el("ws-run-status")) el("ws-run-status").textContent = "Saved";
      return;
    } catch (err) {
      if (err && err.name === "AbortError") return;
    }
  }
  const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  _wsState.dirty = false;
  _wsPersistSession();
  if (el("ws-run-status")) el("ws-run-status").textContent = "Saved";
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ==================== MULTI-LANGUAGE IDE & APPLE-STYLE TUTORIALS MEGA-MENU ====================
const IDE_LANGS = {
  python: {
    label: "Python 3",
    short: "PY",
    file: "main.py",
    solveFile: "solution.py",
    ext: ".py",
    runCmd: (f) => `$ python3 ${f}`,
    starter: "# Write your Python 3 solution here\n",
    wsStarter: '# Write Python code here and click Run (or press F5 to debug)\nprint("Hello, Pi Rank!")\n',
  },
  java: {
    label: "Java 22",
    short: "JV",
    file: "Main.java",
    solveFile: "Main.java",
    ext: ".java",
    runCmd: (f) => `$ javac ${f} && java Main`,
    starter: `import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        // Write your Java solution here\n    }\n}\n`,
    wsStarter: `public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello from Java 22!");\n    }\n}\n`,
  },
  c: {
    label: "C (GCC 13)",
    short: "C",
    file: "main.c",
    solveFile: "main.c",
    ext: ".c",
    runCmd: (f) => `$ gcc ${f} -o out && ./out`,
    starter: `#include <stdio.h>\n\nint main(void) {\n    // Write your C solution here\n    return 0;\n}\n`,
    wsStarter: `#include <stdio.h>\n\nint main(void) {\n    printf("Hello from C!\\n");\n    return 0;\n}\n`,
  },
  cpp: {
    label: "C++ (GCC 13)",
    short: "C++",
    file: "main.cpp",
    solveFile: "main.cpp",
    ext: ".cpp",
    runCmd: (f) => `$ g++ -std=c++20 ${f} -o out && ./out`,
    starter: `#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    // Write your C++ solution here\n    return 0;\n}\n`,
    wsStarter: `#include <iostream>\nusing namespace std;\n\nint main() {\n    cout << "Hello from C++!" << endl;\n    return 0;\n}\n`,
  },
  js: {
    label: "JavaScript (Node 20)",
    short: "JS",
    file: "main.js",
    solveFile: "main.js",
    ext: ".js",
    runCmd: (f) => `$ node ${f}`,
    starter: `const fs = require("fs");\nconst input = fs.readFileSync(0, "utf8").trim();\n// Write your JavaScript solution here\n`,
    wsStarter: `console.log("Hello from Node.js 20!");\n`,
  },
};

function _solveDraftKeyFor(lang) {
  if (!state.user || !state.currentProblem) return null;
  const base = `pypractice_${state.user.roll_no}_${state.currentProblem.id}`;
  return lang === "python" ? base : `${base}_${lang}`;
}

function setSolveLanguage(lang, isAuto = false) {
  if (!isAuto) state._manualSolveLang = true;
  if (!IDE_LANGS[lang]) lang = "python";
  const prevLang = state.solveLang || "python";
  const ed = el("code-editor");
  if (ed && state.currentProblem && state.user) {
    const prevKey = _solveDraftKeyFor(prevLang);
    if (prevKey) { try { localStorage.setItem(prevKey, ed.value); } catch (_) {} }
  }
  state.solveLang = lang;
  const cfg = IDE_LANGS[lang];
  if (el("solve-lang-label")) el("solve-lang-label").textContent = cfg.label;
  if (el("solve-filename")) el("solve-filename").textContent = cfg.solveFile;
  document.querySelectorAll('[data-ide-lang-wrap="solve"] .cs-option').forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-lang") === lang);
  });
  document.querySelector('[data-ide-lang-wrap="solve"]')?.classList.remove("open");
  if (ed && state.currentProblem && !isAuto) {
    const nextKey = _solveDraftKeyFor(lang);
    const saved = nextKey ? localStorage.getItem(nextKey) : null;
    const isDsa = _isDsaPid(String(state.currentProblem.id));
    const isJavaOnly = String(state.currentProblem.id).startsWith("JAVA-") || String(state.currentProblem.id).startsWith("JD-");
    ed.value = saved !== null
      ? saved
      : (isDsa
          ? (lang === "java" ? (state.currentProblem.starter_java || cfg.starter) : (lang === "python" ? (state.currentProblem.starter_python || cfg.starter) : cfg.starter))
          : (isJavaOnly && lang === "java"
              ? (state.currentProblem.starter_code || cfg.starter)
              : (lang === "python" ? (state.currentProblem.starter_code || cfg.starter) : cfg.starter)));
    if (typeof updateGutter === "function") updateGutter();
    if (typeof _resetEdHist === "function") _resetEdHist(ed.value);
  }
  if (state.currentProblem && typeof _isDsaPid === "function" && _isDsaPid(String(state.currentProblem.id))) {
    state.currentProblem.solved = _getDsaSolvedSet(lang).has(state.currentProblem.id);
    if (typeof updateSolveHeaderAndSolutionLock === "function") updateSolveHeaderAndSolutionLock();
  }
  if (typeof toggleSolveTerminal === "function") toggleSolveTerminal(false);
  const jOut = el("judge-output");
  if (jOut && (!isAuto || jOut.querySelector(".judge-empty"))) {
    jOut.innerHTML = `<div class="judge-empty"><strong>${esc(cfg.label)}</strong> &middot; <code>${esc(cfg.runCmd(cfg.solveFile))}</code><br><span style="opacity:.78;">Ready — click Run to test samples or Submit to grade all test cases.</span></div>`;
  }
}

async function runMultiLanguageSolve(lang, code, isCustom, customStdin, isSubmit = false) {
  const cfg = IDE_LANGS[lang] || IDE_LANGS.java;
  const drawer = el("judge-output");
  drawer.innerHTML = `<div class="judge-empty">Compiling &amp; running ${esc(cfg.label)}...</div>`;
  _setJudgeBusy(true, isSubmit ? "submit" : "run");
  try {
    if (isCustom) {
      const r = await apiWithRetry("/api/multi/run", {
        method: "POST",
        body: JSON.stringify({ language: lang, code, stdin: customStdin || "" }),
      });
      drawer.innerHTML = `
        <div class="judge-banner ${r.ok ? "jb-pass" : "jb-fail"}">
          <span>${r.ok ? `${esc(cfg.label)} Finished` : (r.compiler_error ? "Compile Error" : "Runtime Error")}</span>
          <span>${Number(r.elapsed_ms) || 0} ms</span>
        </div>
        <div class="tc-detail" style="grid-template-columns:1fr 1fr;">
          <div class="tc-box"><small>Input</small><pre>${esc(customStdin || "(none)")}</pre></div>
          <div class="tc-box"><small>Output</small><pre>${esc(r.stdout || "(empty)")}</pre></div>
        </div>
        ${r.compiler_error ? `<pre class="err-pre">${esc(r.compiler_error)}</pre>` : ""}
        ${r.stderr ? `<pre class="err-pre">${esc(r.stderr)}</pre>` : ""}
      `;
      return;
    }
    const samples = state.currentProblem.sample_tests || state.currentProblem.samples || [];
    const results = [];
    let passed = 0;
    for (let i = 0; i < samples.length; i++) {
      const st = samples[i];
      const inp = st.stdin ?? st.input ?? "";
      const exp = String(st.expected ?? st.output ?? "").trim();
      const r = await apiWithRetry("/api/multi/run", {
        method: "POST",
        body: JSON.stringify({ language: lang, code, stdin: inp }),
      });
      const got = String(r.stdout || "").trim();
      const ok = r.ok && got === exp;
      if (ok) passed++;
      results.push({ index: i + 1, ok, input: inp, expected: exp, actual: got, stderr: r.compiler_error || r.stderr || "", ms: r.elapsed_ms || 0 });
      if (r.compiler_error) break;
    }
    const allOk = samples.length > 0 && passed === samples.length;
    const rows = results.map((t) => `
      <div class="tc-detail" style="grid-template-columns:1fr 1fr 1fr;margin-top:8px;">
        <div class="tc-box"><small>Sample #${t.index} Input</small><pre>${esc(t.input || "(none)")}</pre></div>
        <div class="tc-box"><small>Expected</small><pre>${esc(t.expected || "(empty)")}</pre></div>
        <div class="tc-box"><small>Output (${t.ok ? "PASS" : "FAIL"} · ${t.ms}ms)</small><pre>${esc(t.actual || "(empty)")}</pre></div>
      </div>
      ${t.stderr ? `<pre class="err-pre">${esc(t.stderr)}</pre>` : ""}
    `).join("");
    drawer.innerHTML = `
      <div class="judge-banner ${allOk ? "jb-pass" : "jb-fail"}">
        <span>${allOk ? `All ${passed}/${samples.length} Sample Tests Passed` : `${passed}/${samples.length} Sample Tests Passed`}</span>
        <span>${esc(cfg.label)}</span>
      </div>
      ${rows}
      
    `;
  } catch (err) {
    drawer.innerHTML = `<pre class="err-pre">${esc(err.message || "Runner error")}</pre>`;
  } finally {
    setTimeout(() => _setJudgeBusy(false), 150);
  }
}

function wsSetLanguage(lang, isAuto = false) {
  if (!isAuto) _wsState._manualLang = true;
  if (!IDE_LANGS[lang]) lang = "python";
  if (_wsState.dbg) wsDebugStop();
  if (!_wsState.buffers) _wsState.buffers = {};
  const ed = el("ws-code-editor");
  const prevLang = _wsState.lang || "python";
  if (ed) _wsState.buffers[prevLang] = ed.value || "";
  _wsState.lang = lang;
  const cfg = IDE_LANGS[lang];
  _wsState.filename = cfg.file;
  if (el("ws-filename")) el("ws-filename").textContent = cfg.file;
  if (el("ws-lang-label")) el("ws-lang-label").textContent = cfg.label;
  if (el("ws-py-ver")) el("ws-py-ver").textContent = cfg.label;
  const dot = el("ws-lang-dot");
  if (dot) {
    dot.textContent = cfg.short;
    dot.className = "ws-py-dot" + (lang !== "python" ? ` lang-${lang}` : "");
  }
  document.querySelectorAll('[data-ide-lang-wrap="ws"] .cs-option').forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-lang") === lang);
  });
  document.querySelector('[data-ide-lang-wrap="ws"]')?.classList.remove("open");
  if (ed) {
    ed.value = _wsState.buffers[lang] !== undefined ? _wsState.buffers[lang] : cfg.wsStarter;
    _wsSyncEditor();
  }
  _wsPersistSession();
}

function _wsMultiNeedsInput(lang, code) {
  const s = String(code || "");
  if (lang === "java") return /\b(Scanner|BufferedReader|System\.in|Console)\b/.test(s) && /\.(next|readLine|read)\s*\(/.test(s);
  if (lang === "c") return /\b(scanf|getchar|fgets|gets)\s*\(/.test(s);
  if (lang === "cpp") return /\b(cin\s*>>|getline\s*\(\s*cin|scanf|getchar)\b/.test(s);
  if (lang === "js") return /readFileSync\s*\(\s*0\b|process\.stdin|readline/.test(s);
  return false;
}

function _wsMultiInputCount(lang, code) {
  const s = String(code || "");
  if (lang === "java") return Math.max(1, (s.match(/\.next(?:Int|Long|Double|Float|Short|Byte|Boolean|Line)?\s*\(/g) || []).length);
  if (lang === "c") return Math.max(1, (s.match(/\bscanf\s*\(/g) || []).length);
  if (lang === "cpp") return Math.max(1, (s.match(/\bcin\s*>>/g) || []).length);
  return 1;
}

function _wsMultiExtractPrompt(code, stepIdx) {
  const s = String(code || "");
  const matches = Array.from(s.matchAll(/(?:System\.out\.print(?:ln)?|printf|cout\s*<<)\s*\(?\s*"([^"\n]{1,64})"/g));
  if (matches[stepIdx]) return matches[stepIdx][1];
  return "stdin> ";
}

function _wsRunJsInWorker(code, stdinText) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    if (typeof Worker !== "function" || typeof Blob !== "function") {
      resolve(null);
      return;
    }
    const wSrc = `
      self.fetch = () => { throw new Error("Network blocked in sandbox."); };
      self.XMLHttpRequest = function() { throw new Error("Network blocked in sandbox."); };
      self.importScripts = () => { throw new Error("importScripts blocked in sandbox."); };
      self.onmessage = (ev) => {
        const out = [];
        const err = [];
        const fmt = (a) => {
          if (typeof a === "string") return a;
          try { return JSON.stringify(a); } catch (_) { return String(a); }
        };
        const fakeConsole = {
          log: (...a) => out.push(a.map(fmt).join(" ")),
          info: (...a) => out.push(a.map(fmt).join(" ")),
          warn: (...a) => err.push(a.map(fmt).join(" ")),
          error: (...a) => err.push(a.map(fmt).join(" ")),
        };
        const stdin = String(ev.data.stdin || "");
        const fakeRequire = (m) => {
          if (m === "fs") return { readFileSync: (fd) => (fd === 0 ? stdin : "") };
          throw new Error("Module '" + m + "' is not available in browser sandbox.");
        };
        try {
          const fn = new Function("console", "require", String(ev.data.code || ""));
          fn(fakeConsole, fakeRequire);
          self.postMessage({ ok: true, stdout: out.join("\n"), stderr: err.join("\n"), exit_code: 0 });
        } catch (e) {
          self.postMessage({ ok: false, stdout: out.join("\n"), stderr: (e && e.stack ? String(e.stack).split("\n").slice(0, 4).join("\n") : String(e)), exit_code: 1 });
        }
      };
    `;
    let url = "";
    let worker = null;
    let done = false;
    const finish = (res) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (worker) { try { worker.terminate(); } catch (_) {} }
      if (url) { try { URL.revokeObjectURL(url); } catch (_) {} }
      if (res) res.elapsed_ms = Math.max(1, Math.round(performance.now() - t0));
      resolve(res);
    };
    const timer = setTimeout(() => finish({ ok: false, stdout: "", stderr: "Time limit exceeded (2000 ms).", exit_code: 1 }), 2000);
    try {
      url = URL.createObjectURL(new Blob([wSrc], { type: "application/javascript" }));
      worker = new Worker(url);
      worker.onmessage = (e) => finish(e.data || { ok: false, stdout: "", stderr: "Worker error", exit_code: 1 });
      worker.onerror = () => finish(null);
      worker.postMessage({ code, stdin: stdinText || "" });
    } catch (_) {
      finish(null);
    }
  });
}

async function _wsRunMultiLang(lang, code, term, inputs = []) {
  const cfg = IDE_LANGS[lang] || IDE_LANGS.java;
  const cmd = cfg.runCmd(_wsState.filename || cfg.file);
  const needsIn = _wsMultiNeedsInput(lang, code);

  // Prompt inline inside the terminal BEFORE hitting remote compiler (zero wasted 12s EOF crash!)
  if (needsIn && inputs.length === 0) {
    term.entries = [{ cls: "ws-t-cmd", text: cmd }];
    _wsState.runSession = {
      code, term, inputs: [],
      prompt: _wsMultiExtractPrompt(code, 0),
      active: true,
      multiLang: lang,
    };
    _wsState.busy = false;
    if (el("ws-run-status")) el("ws-run-status").textContent = "Waiting for input";
    _wsRenderTermOutput();
    return;
  }

  _wsState.busy = true;
  if (el("ws-run-status")) el("ws-run-status").textContent = `Running ${cfg.short}...`;
  term.entries = [
    { cls: "ws-t-cmd", text: cmd },
    ...(inputs.length ? [{ cls: "ws-t-muted", text: `> stdin: ${inputs.join(" | ")}` }] : []),
    { cls: "ws-t-muted", text: lang === "js" ? "Executing instantly in browser sandbox..." : `Compiling & executing in ${cfg.label} sandbox...` },
  ];
  _wsRenderTermOutput();
  try {
    const stdinText = inputs.length ? inputs.join("\n") + "\n" : "";
    let r = null;
    if (lang === "js") {
      r = await _wsRunJsInWorker(code, stdinText);
    }
    if (!r) {
      r = await apiWithRetry("/api/multi/run", {
        method: "POST",
        body: JSON.stringify({ language: lang, code, stdin: stdinText }),
      });
    }
    const eofHit = (lang === "java" && /NoSuchElementException/.test(r.stderr || ""));
    if (eofHit && inputs.length < 10) {
      const outLines = (r.stdout || "").replace(/\n$/, "");
      term.entries = [{ cls: "ws-t-cmd", text: cmd }];
      if (outLines) term.entries.push({ cls: "ws-t-out", text: outLines });
      _wsState.runSession = {
        code, term, inputs,
        prompt: _wsMultiExtractPrompt(code, inputs.length),
        active: true,
        multiLang: lang,
      };
      _wsState.busy = false;
      if (el("ws-run-status")) el("ws-run-status").textContent = "Waiting for input";
      _wsRenderTermOutput();
      return;
    }
    term.entries = [{ cls: "ws-t-cmd", text: cmd }];
    if (r.stdout) term.entries.push({ cls: "ws-t-out", text: r.stdout.replace(/\n$/, "") });
    if (r.compiler_error) term.entries.push({ cls: "ws-t-err", text: r.compiler_error.replace(/\n$/, "") });
    if (r.stderr) term.entries.push({ cls: "ws-t-err", text: r.stderr.replace(/\n$/, "") });
    term.entries.push({ cls: r.ok ? "ws-t-muted" : "ws-t-err", text: `[Process exited with code ${r.exit_code} · ${r.elapsed_ms || 0} ms]` });
    if (el("ws-run-status")) el("ws-run-status").textContent = r.ok ? "Done" : "Error";
    _wsState.runSession = null;
  } catch (err) {
    term.entries.push({ cls: "ws-t-err", text: (err && err.message) || "Runner error" });
    if (el("ws-run-status")) el("ws-run-status").textContent = "Error";
    _wsState.runSession = null;
  } finally {
    _wsState.busy = false;
    _wsRenderTermOutput();
  }
}

// Apple.com-style Tutorials Mega-Dropdown
(function _initTutMegaMenu() {
  const menu = el("tut-mega-menu");
  const navBtn = document.querySelector('#desktop-nav-links .nav-btn[data-view="tutorials"]');
  if (!menu || !navBtn) return;
  let closeTimer = null;
  const positionMega = () => {
    const r = navBtn.getBoundingClientRect();
    const cx = Math.round(r.left + r.width / 2);
    const clamped = Math.max(72, Math.min(window.innerWidth - 72, cx));
    menu.style.left = `${clamped}px`;
    menu.style.top = `${Math.round(r.bottom + 6)}px`;
  };
  const openMega = () => {
    if (window.innerWidth <= 860) return;
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    el("dsa-mega-menu")?.classList.add("hidden"); el("dsa-mega-backdrop")?.classList.add("hidden");
    positionMega();
    menu.classList.remove("hidden");
  };
  const closeMega = (delay = 0) => {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    if (delay > 0) {
      closeTimer = setTimeout(() => {
        menu.classList.add("hidden");
        closeTimer = null;
      }, delay);
    } else {
      menu.classList.add("hidden");
    }
  };
  window.addEventListener("resize", () => { if (!menu.classList.contains("hidden")) positionMega(); });
  navBtn.addEventListener("pointerenter", openMega);
  navBtn.addEventListener("pointerleave", () => closeMega(220));
  navBtn.addEventListener("click", () => closeMega(0));
  menu.addEventListener("pointerenter", openMega);
  menu.addEventListener("pointerleave", () => closeMega(160));
  document.addEventListener("pointerdown", (e) => {
    if (!menu.classList.contains("hidden") && !menu.contains(e.target) && !navBtn.contains(e.target)) {
      closeMega(0);
    }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMega(0); });
  menu.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-mega-lang]");
    if (!btn) return;
    const lang = btn.getAttribute("data-mega-lang");
    closeMega(0);
    state.tutTrack = lang === "java" ? "java" : "python";
    try { const lp = `/learn/${state.tutTrack}`; if (location.pathname !== lp) history.pushState({ view: "tutorials", tutTrack: state.tutTrack }, "", lp); } catch (_) {}
    if (state.activeView !== "tutorials") {
      state.activeTutId = null;
      navigate("tutorials");
    } else {
      switchTutorialTrack(state.tutTrack, null);
    }
  });
  document.addEventListener("click", (e) => {
    const sw = e.target.closest("[data-tut-track]");
    if (sw) switchTutorialTrack(sw.getAttribute("data-tut-track"));
  });
})();


// ==================== SUPABASE PRO: REALTIME BROADCAST (NATIVE WS, ZERO DEPS) ====================
const _sbRtState = {
  ws: null,
  cfg: null,
  cfgPromise: null,
  connected: false,
  hbTimer: null,
  ref: 1,
  subs: {}, // key -> { topic, event, handler }
};

async function _sbRtLoadCfg() {
  if (_sbRtState.cfg !== null) return _sbRtState.cfg;
  if (!_sbRtState.cfgPromise) {
    _sbRtState.cfgPromise = fetch("/api/config", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : {}))
      .then((d) => { _sbRtState.cfg = d || {}; return _sbRtState.cfg; })
      .catch(() => { _sbRtState.cfg = {}; return _sbRtState.cfg; });
  }
  return _sbRtState.cfgPromise;
}

function _sbRtSend(msg) {
  if (_sbRtState.ws && _sbRtState.ws.readyState === WebSocket.OPEN) {
    _sbRtState.ws.send(JSON.stringify(msg));
  }
}

function _sbRtJoinTopic(topic) {
  _sbRtSend({
    topic: `realtime:${topic}`,
    event: "phx_join",
    payload: { config: { broadcast: { self: false, ack: false } } },
    ref: String(_sbRtState.ref++),
  });
}

async function _sbRtEnsureConn() {
  const cfg = await _sbRtLoadCfg();
  if (!cfg || !cfg.realtime_enabled || !cfg.supabase_url || !cfg.supabase_anon_key) return false;
  if (_sbRtState.ws && (_sbRtState.ws.readyState === WebSocket.OPEN || _sbRtState.ws.readyState === WebSocket.CONNECTING)) {
    return _sbRtState.connected;
  }
  try {
    const wsUrl = cfg.supabase_url.replace(/^http/i, "ws").replace(/\/$/, "")
      + `/realtime/v1/websocket?apikey=${encodeURIComponent(cfg.supabase_anon_key)}&vsn=1.0.0`;
    const ws = new WebSocket(wsUrl);
    _sbRtState.ws = ws;
    ws.onopen = () => {
      _sbRtState.connected = true;
      Object.values(_sbRtState.subs).forEach((s) => _sbRtJoinTopic(s.topic));
      if (_sbRtState.hbTimer) clearInterval(_sbRtState.hbTimer);
      _sbRtState.hbTimer = setInterval(() => {
        _sbRtSend({ topic: "phoenix", event: "heartbeat", payload: {}, ref: String(_sbRtState.ref++) });
      }, 25000);
      // Relax active polling loop immediately once Realtime is connected (do NOT leave topic!)
      if (_activeChatFriend && state.activeView === "duels" && _chatPollTimer) {
        clearInterval(_chatPollTimer);
        _chatPollTimer = setInterval(async () => {
          if (!_activeChatFriend || state.activeView !== "duels") { stopFriendChatPolling(); return; }
          if (document.visibilityState !== "visible" || _chatPollBusy) return;
          _chatPollBusy = true;
          try { await _fetchChatMessages(_activeChatFriend.id, false, _chatSwitchSeq); } finally { _chatPollBusy = false; }
        }, 20000);
      }
    };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if (!msg || msg.event !== "broadcast" || !msg.topic) return;
      const innerEvent = msg.payload && msg.payload.event;
      Object.values(_sbRtState.subs).forEach((s) => {
        if (`realtime:${s.topic}` === msg.topic && (!s.event || s.event === innerEvent)) {
          try { s.handler(msg.payload); } catch (_) {}
        }
      });
    };
    ws.onclose = ws.onerror = () => {
      _sbRtState.connected = false;
      _sbRtState.ws = null;
      if (_sbRtState.hbTimer) { clearInterval(_sbRtState.hbTimer); _sbRtState.hbTimer = null; }
      // Gracefully restore snappy HTTP polling while disconnected
      if (_activeChatFriend && state.activeView === "duels" && _chatPollTimer) {
        clearInterval(_chatPollTimer);
        _chatPollTimer = setInterval(async () => {
          if (!_activeChatFriend || state.activeView !== "duels") { stopFriendChatPolling(); return; }
          if (document.visibilityState !== "visible" || _chatPollBusy) return;
          _chatPollBusy = true;
          try { await _fetchChatMessages(_activeChatFriend.id, false, _chatSwitchSeq); } finally { _chatPollBusy = false; }
        }, 900);
      }
    };
    return false;
  } catch (_) {
    return false;
  }
}

function _sbRtLeave(key) {
  const cur = _sbRtState.subs[key];
  if (!cur) return;
  delete _sbRtState.subs[key];
  _sbRtSend({ topic: `realtime:${cur.topic}`, event: "phx_leave", payload: {}, ref: String(_sbRtState.ref++) });
}

async function _sbRtHashPair(a, b) {
  const pair = [String(a), String(b)].sort().join(":");
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pair));
  return Array.from(new Uint8Array(buf)).map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

async function _sbRtJoinChat(myId, friendId, handler) {
  if (!window.crypto || !crypto.subtle) return;
  const hash = await _sbRtHashPair(myId, friendId);
  const topic = `chat:${hash}`;
  _sbRtState.subs.chat = { topic, event: "chat_msg", handler };
  await _sbRtEnsureConn();
  if (_sbRtState.connected) _sbRtJoinTopic(topic);
}

async function _sbRtJoinDuel(id, isRoom, handler) {
  const topic = `${isRoom ? "compete" : "duel"}:${id}`;
  _sbRtState.subs.duel = { topic, event: isRoom ? "room_update" : "duel_update", handler };
  await _sbRtEnsureConn();
  if (_sbRtState.connected) _sbRtJoinTopic(topic);
}


// ==================== SMART AUTO-LANGUAGE DETECTION (ZERO FALSE FLIPS) ====================
function _detectCodeLang(raw) {
  const s = String(raw || "").trim();
  if (s.length < 10) return null;
  const sc = { java: 0, cpp: 0, c: 0, js: 0, python: 0 };

  // Java (high-confidence markers)
  if (/\bimport\s+java\./.test(s)) sc.java += 6;
  if (/\bpublic\s+static\s+void\s+main\s*\(/.test(s)) sc.java += 8;
  if (/\bSystem\.out\.print/.test(s)) sc.java += 6;
  if (/\bScanner\s+\w+\s*=\s*new\s+Scanner\b/.test(s)) sc.java += 6;
  if (/\b(?:public\s+)?(?:final\s+|abstract\s+)?class\s+[A-Z]\w*\s*(?:extends\s+\w+\s*)?(?:implements\s+[\w,\s]+\s*)?\{/.test(s)) sc.java += 4;
  if (/\bString\[\]\s+\w+/.test(s)) sc.java += 4;

  // C++ (checked cleanly against C)
  if (/#include\s*<(?:iostream|bits\/stdc\+\+\.h|vector|algorithm|map|set|string|queue|stack)>/.test(s)) sc.cpp += 8;
  if (/\busing\s+namespace\s+std\s*;/.test(s)) sc.cpp += 6;
  if (/\b(?:std::)?(?:cout\s*<<|cin\s*>>|endl\b)/.test(s)) sc.cpp += 6;
  if (/\b(?:std::)?vector\s*</.test(s)) sc.cpp += 5;

  // C
  if (/#include\s*<(?:stdio|stdlib|string|math|stdbool|ctype)\.h>/.test(s)) sc.c += 7;
  if (/\b(?:printf|scanf)\s*\(/.test(s) && sc.cpp === 0 && sc.java === 0) sc.c += 5;
  if (/\bint\s+main\s*\(/.test(s) && sc.cpp === 0) sc.c += 4;

  // JavaScript
  if (/\bconsole\.(?:log|error|warn|info)\s*\(/.test(s)) sc.js += 7;
  if (/\b(?:const|let)\s+\w+\s*=/.test(s) && !/\bdef\s+/.test(s)) sc.js += 4;
  if (/\bfunction\s+\w*\s*\([^)]*\)\s*\{/.test(s)) sc.js += 5;
  if (/=>\s*(?:\{|[\w(\[])/.test(s)) sc.js += 4;
  if (/\brequire\s*\(\s*["']/.test(s) || /\bprocess\.stdin\b/.test(s)) sc.js += 6;

  // Python (only strong when no C/Java/JS braces/includes)
  const hasBraces = /[{}]\s*$|;\s*$/m.test(s);
  if (/^\s*def\s+\w+\s*\([^)]*\)\s*:/m.test(s)) sc.python += 7;
  if (/^\s*elif\b/m.test(s)) sc.python += 6;
  if (/\bfor\s+\w+\s+in\s+range\s*\(/.test(s)) sc.python += 6;
  if (/\bprint\s*\(/.test(s) && !hasBraces && sc.c === 0 && sc.java === 0 && sc.js === 0) sc.python += 4;
  if (/\binput\s*\(/.test(s) && !hasBraces && sc.java === 0 && sc.js === 0) sc.python += 4;
  if (/^\s*(?:from\s+\w+\s+import|import\s+(?:sys|math|collections|re|json)\b)/m.test(s)) sc.python += 5;

  // Tie-break: C++ beats C when any C++ marker is present
  if (sc.cpp > 0) sc.c = 0;

  const ranked = Object.entries(sc).sort((a, b) => b[1] - a[1]);
  const [bestLang, bestScore] = ranked[0];
  const secondScore = ranked[1][1];
  if (bestScore >= 5 && bestScore - secondScore >= 2) return bestLang;
  return null;
}

(function _initAutoLangDetect() {
  const bindAuto = (editorId, getCur, applyFn, isManual, clearManual) => {
    let t = null;
    document.addEventListener("input", (ev) => {
      if (!ev.target || ev.target.id !== editorId) return;
      const val = ev.target.value || "";
      if (!val.trim()) { clearManual(); return; }
      if (isManual()) return;
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        const det = _detectCodeLang(val);
        if (det && det !== getCur()) applyFn(det, val);
      }, 380);
    });
    // Also detect instantly on paste even after empty/manual switch
    document.addEventListener("paste", (ev) => {
      if (!ev.target || ev.target.id !== editorId) return;
      setTimeout(() => {
        const val = ev.target.value || "";
        const det = _detectCodeLang(val);
        if (det && det !== getCur()) {
          clearManual();
          applyFn(det, val);
        }
      }, 40);
    });
  };

  bindAuto(
    "ws-code-editor",
    () => _wsState.lang || "python",
    (det, code) => {
      const ed = el("ws-code-editor");
      if (!ed) return;
      _wsState.buffers[det] = code;
      wsSetLanguage(det, true);
      // Match Java public class name cleanly for tab label (e.g. EvenOdd.java)
      if (det === "java") {
        const m = code.match(/\bpublic\s+class\s+([A-Za-z_]\w*)/);
        if (m && m[1]) {
          _wsState.filename = m[1] + ".java";
          if (el("ws-filename")) el("ws-filename").textContent = _wsState.filename;
        }
      }
      ed.value = code;
      if (typeof _wsSyncEditor === "function") _wsSyncEditor();
      if (el("ws-run-status")) el("ws-run-status").textContent = `Detected ${IDE_LANGS[det]?.label || det}`;
    },
    () => !!_wsState._manualLang,
    () => { _wsState._manualLang = false; }
  );

  bindAuto(
    "code-editor",
    () => state.solveLang || "python",
    (det, code) => {
      const ed = el("code-editor");
      if (!ed) return;
      state.solveLang = det;
      const cfg = IDE_LANGS[det];
      if (!cfg) return;
      if (el("solve-lang-label")) el("solve-lang-label").textContent = cfg.label;
      if (el("solve-filename")) el("solve-filename").textContent = cfg.solveFile;
      document.querySelectorAll('[data-ide-lang-wrap="solve"] .cs-option').forEach((b) => {
        b.classList.toggle("active", b.getAttribute("data-lang") === det);
      });
      if (typeof updateGutter === "function") updateGutter();
    },
    () => !!state._manualSolveLang,
    () => { state._manualSolveLang = false; }
  );
})();

// ==================== DSA (PYTHON DSA / JAVA DSA / COURSE) & INTERVIEW PREP ====================
let _dsaData = null;
let _dsaPromise = null;
let _dsaGuides = null;
let _dsaGuidesPromise = null;

state.dsaLang = state.dsaLang || "python";
state.dsaLangFilter = state.dsaLangFilter || "all";
state.dsaTab = state.dsaTab || "problems";
state.dsaTier = state.dsaTier || "all";
state.dsaDiffFilter = state.dsaDiffFilter || "all";
state.dsaSearch = state.dsaSearch || "";
state.dsaModId = state.dsaModId || "fundamentals";

state.ivLang = state.ivLang || "python";
state.ivTab = state.ivTab || "checklist";
state.ivTopicId = state.ivTopicId || "arrays";
state.ivSearch = state.ivSearch || "";
state.ivFilter = state.ivFilter || "all";
state.ivTier = state.ivTier || "all";

const _DSA_LANG_LIST = ["python", "java", "c", "cpp", "js"];
const _DSA_LANG_LABELS = { python: "Python", java: "Java", c: "C", cpp: "C++", js: "JavaScript" };
function _normDsaLang(lang) {
  const l = String(lang || "python").toLowerCase();
  if (l === "javascript") return "js";
  return _DSA_LANG_LIST.includes(l) ? l : "python";
}
function _dsaSolvedKey(lang) {
  const l = _normDsaLang(lang);
  if (l === "python") return "pirank_dsa_py_solved_v1";
  if (l === "java") return "pirank_dsa_java_solved_v1";
  return `pirank_dsa_${l}_solved_v1`;
}
function _getDsaSolvedSet(lang) {
  try {
    const arr = JSON.parse(localStorage.getItem(_dsaSolvedKey(lang)) || "[]");
    return new Set(Array.isArray(arr) ? arr : []);
  } catch (_) {
    return new Set();
  }
}
function _getDsaSolvedForFilter(langFilter) {
  const f = String(langFilter || "all").toLowerCase();
  if (f === "all") {
    const out = new Set();
    for (const l of _DSA_LANG_LIST) {
      for (const id of _getDsaSolvedSet(l)) out.add(id);
    }
    return out;
  }
  return _getDsaSolvedSet(f);
}
function _markDsaSolved(pid, lang) {
  const l = _normDsaLang(lang);
  const s = _getDsaSolvedSet(l);
  s.add(pid);
  try { localStorage.setItem(_dsaSolvedKey(l), JSON.stringify(Array.from(s))); } catch (_) {}
}
let _dsaSolvedSyncedUid = null;
let _dsaSolvedSyncPromise = null;
async function _syncDsaSolvedFromServer(force = false) {
  const uid = (state.user && !state.isGuest && state.user.id) ? String(state.user.id) : null;
  if (!uid) {
    _dsaSolvedSyncedUid = null;
    return false;
  }
  if (!force && _dsaSolvedSyncedUid === uid) return true;
  if (_dsaSolvedSyncPromise) return _dsaSolvedSyncPromise;
  _dsaSolvedSyncPromise = (async () => {
    try {
      const r = await api("/api/dsa/solved");
      if (!r || r.guest || !r.by_lang || typeof r.by_lang !== "object") return false;
      for (const l of _DSA_LANG_LIST) {
        const list = Array.isArray(r.by_lang[l]) ? Array.from(new Set(r.by_lang[l])) : [];
        try { localStorage.setItem(_dsaSolvedKey(l), JSON.stringify(list)); } catch (_) {}
      }
      _dsaSolvedSyncedUid = uid;
      if (state.activeView === "dsa" || state.activeView === "dsa-python" || state.activeView === "dsa-java") {
        renderDsaSidebar(false);
        renderDsaMain();
      }
      if (state.currentProblem && _isDsaPid(String(state.currentProblem.id))) {
        const activeL = _normDsaLang(state.solveLang || "python");
        state.currentProblem.solved = _getDsaSolvedSet(activeL).has(state.currentProblem.id);
        if (typeof updateSolveHeaderAndSolutionLock === "function") updateSolveHeaderAndSolutionLock();
      }
      return true;
    } catch (_) {
      return false;
    } finally {
      _dsaSolvedSyncPromise = null;
    }
  })();
  return _dsaSolvedSyncPromise;
}

function _loadIvState() {
  try {
    const d = JSON.parse(localStorage.getItem("pirank_interview_checklist_v1") || localStorage.getItem("pirank_tuf_state_v1") || "{}");
    return d && typeof d === "object" ? d : {};
  } catch (_) {
    return {};
  }
}
function _saveIvState(st) {
  try { localStorage.setItem("pirank_interview_checklist_v1", JSON.stringify(st)); } catch (_) {}
}
function _ivEntry(st, id) {
  if (!st[id]) st[id] = { done: false, rev: 0, revisit: false };
  return st[id];
}
function toggleIvDone(id) {
  const st = _loadIvState();
  const e = _ivEntry(st, id);
  e.done = !e.done;
  _saveIvState(st);
  renderIvSidebar();
  renderIvMain();
}
function stepIvRev(id, delta) {
  const st = _loadIvState();
  const e = _ivEntry(st, id);
  e.rev = Math.max(0, Number(e.rev || 0) + delta);
  _saveIvState(st);
  renderIvMain();
}
function toggleIvRevisit(id) {
  const st = _loadIvState();
  const e = _ivEntry(st, id);
  e.revisit = !e.revisit;
  _saveIvState(st);
  renderIvMain();
}
function setIvFilter(f) {
  state.ivFilter = f || "all";
  renderIvMain();
}

function _isDsaPid(pid) {
  const s = String(pid || "");
  return s.startsWith("DSA-") || s.startsWith("PR-");
}
let _dsaBankManifest = null, _dsaBankManifestPromise = null;
const _dsaBankCache = {};
const _dsaBankPromises = {};
let _dsaSearchIdx = null, _dsaSearchIdxPromise = null;

const _DSA_CACHE_VER = "20261229dsa109";
function _dsaSSGet(key) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    return obj && obj.v === _DSA_CACHE_VER ? obj.d : null;
  } catch (_) { return null; }
}
function _dsaSSSet(key, data) {
  try { sessionStorage.setItem(key, JSON.stringify({ v: _DSA_CACHE_VER, d: data })); } catch (_) {}
}
function _dsaSkeletonTableHtml() {
  const rows = Array.from({ length: 8 }, (_, i) => `
    <tr>
      <td><div class="dsa-skel-bar" style="width:18px;height:18px;border-radius:999px;"></div></td>
      <td><div class="dsa-skel-bar" style="width:${46 + (i % 4) * 10}%;"></div></td>
      <td><div class="dsa-skel-bar" style="width:54px;"></div></td>
      <td><div class="dsa-skel-bar" style="width:86px;"></div></td>
      <td style="text-align:right;"><div class="dsa-skel-bar" style="width:56px;height:26px;margin-left:auto;border-radius:8px;"></div></td>
    </tr>`).join("");
  return `<div class="dsa-prob-table-wrap"><table class="dsa-prob-table"><thead><tr><th>Status</th><th># ID &amp; Title</th><th>Difficulty</th><th>Pattern</th><th style="text-align:right;">Action</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
function prefetchDsa() {
  _ensureDsaSheet();
  _ensureDsaBankManifest();
  _ensureDsaBankModule(state.dsaModId || "fundamentals");
}
async function _ensureDsaSheet() {
  if (_dsaData) return _dsaData;
  const cached = _dsaSSGet("pirank_dsa_sheet");
  if (cached) { _dsaData = cached; return _dsaData; }
  if (!_dsaPromise) {
    _dsaPromise = fetch("/dsa-sheet.json?v=" + _DSA_CACHE_VER, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : { modules: [], problems: [], interview_checklist: [] }))
      .then((d) => { _dsaData = d || { modules: [], problems: [], interview_checklist: [] }; _dsaSSSet("pirank_dsa_sheet", _dsaData); return _dsaData; })
      .catch(() => { _dsaData = { modules: [], problems: [], interview_checklist: [] }; return _dsaData; });
  }
  return _dsaPromise;
}
async function _ensureDsaBankManifest() {
  if (_dsaBankManifest) return _dsaBankManifest;
  const cached = _dsaSSGet("pirank_dsa_man");
  if (cached) { _dsaBankManifest = cached; return _dsaBankManifest; }
  if (!_dsaBankManifestPromise) {
    _dsaBankManifestPromise = fetch("/dsa-bank/manifest.json?v=" + _DSA_CACHE_VER, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { _dsaBankManifest = d || { total_problems: 0, modules: [] }; _dsaSSSet("pirank_dsa_man", _dsaBankManifest); return _dsaBankManifest; })
      .catch(() => { _dsaBankManifest = { total_problems: 0, modules: [] }; return _dsaBankManifest; });
  }
  return _dsaBankManifestPromise;
}
async function _ensureDsaBankModule(modId) {
  if (_dsaBankCache[modId]) return _dsaBankCache[modId];
  const cached = _dsaSSGet("pirank_dsa_mod_" + modId);
  if (cached) { _dsaBankCache[modId] = cached; return _dsaBankCache[modId]; }
  if (!_dsaBankPromises[modId]) {
    _dsaBankPromises[modId] = fetch(`/dsa-bank/${encodeURIComponent(modId)}.json?v=${_DSA_CACHE_VER}`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : { problems: [] }))
      .then((d) => { _dsaBankCache[modId] = Array.isArray(d?.problems) ? d.problems : []; _dsaSSSet("pirank_dsa_mod_" + modId, _dsaBankCache[modId]); return _dsaBankCache[modId]; })
      .catch(() => { _dsaBankCache[modId] = []; return _dsaBankCache[modId]; });
  }
  return _dsaBankPromises[modId];
}
async function _ensureDsaSearchIndex() {
  if (_dsaSearchIdx) return _dsaSearchIdx;
  if (!_dsaSearchIdxPromise) {
    _dsaSearchIdxPromise = fetch("/dsa-bank/search-index.json", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => { _dsaSearchIdx = Array.isArray(d) ? d : []; return _dsaSearchIdx; })
      .catch(() => { _dsaSearchIdx = []; return _dsaSearchIdx; });
  }
  return _dsaSearchIdxPromise;
}
async function _findDsaProblemById(pid) {
  if (String(pid).startsWith("DSA-")) {
    await _ensureDsaSheet();
    const hit = (_dsaData?.problems || []).find((p) => p.id === pid);
    if (hit) return hit;
  }
  for (const modId of Object.keys(_dsaBankCache)) {
    const hit = _dsaBankCache[modId].find((p) => p.id === pid);
    if (hit) return hit;
  }
  const idx = await _ensureDsaSearchIndex();
  const row = idx.find((r) => r[0] === pid);
  if (row) {
    const list = await _ensureDsaBankModule(row[1]);
    return list.find((p) => p.id === pid) || null;
  }
  return null;
}
async function _ensureDsaGuides() {
  if (_dsaGuides) return _dsaGuides;
  if (!_dsaGuidesPromise) {
    _dsaGuidesPromise = fetch("/dsa-guides.json", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : {}))
      .then((d) => { _dsaGuides = d || {}; return _dsaGuides; })
      .catch(() => { _dsaGuides = {}; return _dsaGuides; });
  }
  return _dsaGuidesPromise;
}

// ---------- DSA VIEW (Option A: Collapsible Rail + 4,056+ Problem Table) ----------
async function loadDsaView() {
  const stage = el("dsa-stage");
  const targetMod = state.dsaModId || "fundamentals";
  _syncDsaControls();
  _syncDsaSolvedFromServer(false);
  if (_dsaData && _dsaBankCache[targetMod]) {
    renderDsaSidebar(false);
    renderDsaMain();
    return;
  }
  if (stage) stage.innerHTML = _dsaSkeletonTableHtml();
  const pSheet = _ensureDsaSheet();
  const pMan = _ensureDsaBankManifest();
  const pMod = _ensureDsaBankModule(targetMod);
  await Promise.all([pSheet, pMan]);
  if (!state.dsaModId && _dsaData?.modules?.length) state.dsaModId = _dsaData.modules[0].id;
  renderDsaSidebar(true);
  await pMod;
  if (state.dsaModId && !_dsaBankCache[state.dsaModId]) await _ensureDsaBankModule(state.dsaModId);
  _syncDsaControls();
  renderDsaSidebar(false);
  renderDsaMain();
}
function toggleDsaRail() {
  state.dsaRailCollapsed = false;
  const root = el("dsa-shell-root");
  if (root) root.classList.toggle("rail-collapsed", state.dsaRailCollapsed);
  const exp = el("dsa-rail-expand-btn");
  if (exp) exp.classList.toggle("hidden", !state.dsaRailCollapsed);
}
function _syncDsaControls() {
  if (el("dsa-sb-title")) el("dsa-sb-title").textContent = "DSA";
  document.querySelectorAll(".dsa-lang-btn:not(.iv-lang-btn)").forEach((b) => {
    const on = b.getAttribute("data-dsa-lang") === state.dsaLang;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  let activeModeBtn = null;
  document.querySelectorAll(".dsa-mode-tab:not(.iv-mode-tab)").forEach((b) => {
    const on = b.getAttribute("data-dsa-tab") === state.dsaTab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
    if (on) activeModeBtn = b;
  });
  const slider = el("dsa-mode-slider");
  if (slider && activeModeBtn) {
    requestAnimationFrame(() => {
      slider.style.width = `${activeModeBtn.offsetWidth}px`;
      slider.style.transform = `translateX(${activeModeBtn.offsetLeft}px)`;
    });
  }
  document.querySelectorAll(".dsa-tier-pill").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-dsa-tier") === state.dsaTier);
  });
  const root = el("dsa-shell-root");
  if (root) root.classList.toggle("rail-collapsed", !!state.dsaRailCollapsed);
  const exp = el("dsa-rail-expand-btn");
  if (exp) exp.classList.toggle("hidden", !state.dsaRailCollapsed);
}
function selectDsaLang(lang) {
  state.dsaLang = lang === "java" ? "java" : "python";
  _syncDsaControls();
  renderDsaSidebar();
  renderDsaMain();
}
function selectDsaTab(tab) {
  state.dsaTab = tab === "course" ? "course" : "problems";
  _syncDsaControls();
  renderDsaMain();
}
function setDsaLangFilter(lang) {
  const f = String(lang || "all").toLowerCase();
  state.dsaLangFilter = _DSA_LANG_LIST.includes(f) ? f : "all";
  if (f === "python" || f === "java") state.dsaLang = f;
  state.dsaPage = 1;
  _syncDsaControls();
  renderDsaSidebar();
  renderDsaMain();
}
function setDsaDiffFilter(d) {
  state.dsaDiffFilter = ["easy", "medium", "hard"].includes(d) ? d : "all";
  state.dsaPage = 1;
  renderDsaMain();
}
function setDsaStatusFilter(s) {
  state.dsaStatusFilter = ["todo", "solved"].includes(s) ? s : "all";
  state.dsaPage = 1;
  renderDsaMain();
}
function _getDsaExp() {
  if (!state.dsaExp) {
    const saved = localStorage.getItem("pirank_dsa_exp");
    state.dsaExp = ["basic", "intermediate", "expert"].includes(saved) ? saved : "";
  }
  return state.dsaExp || "basic";
}
function setDsaExp(level, dismissPrompt = true) {
  const lv = ["basic", "intermediate", "expert"].includes(level) ? level : "basic";
  state.dsaExp = lv;
  state.dsaExpPicked = true;
  localStorage.setItem("pirank_dsa_exp", lv);
  if (dismissPrompt) state.dsaExpPromptDismissed = true;
  state.dsaPage = 1;
  renderDsaMain();
}
function _orderDsaRowsByExp(rows, exp) {
  const easy = rows.filter((r) => r.difficulty.toLowerCase() === "easy");
  const med = rows.filter((r) => r.difficulty.toLowerCase() === "medium");
  const hard = rows.filter((r) => r.difficulty.toLowerCase() === "hard");
  if (exp === "expert") {
    return [...hard, ...med, ...easy];
  }
  if (exp === "intermediate") {
    const out = [];
    const maxLen = Math.max(easy.length, med.length, hard.length);
    for (let i = 0; i < maxLen; i++) {
      if (i < med.length) out.push(med[i]);
      if (i < easy.length) out.push(easy[i]);
      if (i < hard.length) out.push(hard[i]);
    }
    return out;
  }
  return [...easy, ...med, ...hard];
}
function setDsaPage(page) {
  state.dsaPage = Math.max(1, Number(page) || 1);
  renderDsaMain();
  const c = el("dsa-content"); if (c && c.scrollTo) c.scrollTo({ top: 0, behavior: "smooth" }); else window.scrollTo({ top: 0, behavior: "smooth" });
}
let _dsaSearchTimer = null;
function openDsaSearch(btn) {
  const pill = btn ? btn.closest(".dsa-search-pill") : el("dsa-search-pill");
  if (!pill) return;
  pill.classList.add("open");
  const inp = pill.querySelector(".dsa-table-search");
  if (inp) setTimeout(() => inp.focus(), 20);
}
function onDsaSearchBlur(inp) {
  if (!inp || inp.value.trim()) return;
  inp.closest(".dsa-search-pill")?.classList.remove("open");
}
function onDsaSearchKey(e, inp) {
  if (e.key === "Escape") {
    inp.value = "";
    state.dsaSearch = "";
    inp.blur();
    inp.closest(".dsa-search-pill")?.classList.remove("open");
    renderDsaMain();
  }
}
function onDsaTableSearch(val) {
  state.dsaSearch = String(val || "").trim().toLowerCase();
  state.dsaPage = 1;
  clearTimeout(_dsaSearchTimer);
  _dsaSearchTimer = setTimeout(async () => {
    if (state.dsaSearch) await _ensureDsaSearchIndex();
    const wasFocused = document.activeElement && document.activeElement.id === "dsa-table-search";
    const pos = wasFocused ? document.activeElement.selectionStart : null;
    renderDsaMain();
    if (wasFocused) {
      const fresh = el("dsa-table-search");
      if (fresh) {
        fresh.focus();
        if (typeof pos === "number") try { fresh.setSelectionRange(pos, pos); } catch (_) {}
      }
    }
  }, 140);
}
function filterDsaTier(tier) {
  state.dsaTier = ["basic", "moderate", "advanced"].includes(tier) ? tier : "all";
  _syncDsaControls();
  const vis = _getFilteredDsaModules();
  if (vis.length && !vis.some((m) => m.id === state.dsaModId)) selectDsaModule(vis[0].id);
  else { renderDsaSidebar(); renderDsaMain(); }
}
async function selectDsaModule(modId) {
  state.dsaModId = modId;
  state.dsaPage = 1;
  try { const dp = `/dsa/${encodeURIComponent(modId)}`; if (location.pathname !== dp) history.pushState({ view: "dsa", dsaModId: modId }, "", dp); } catch (_) {}
  try { const _mt = (_dsaData?.modules || []).find((m) => m.id === modId); if (_mt?.title) document.title = `${_mt.title} DSA Problems (Python, Java, C++) | Pi Rank`; } catch (_) {}
  renderDsaSidebar();
  if (!_dsaBankCache[modId] && state.dsaTab !== "course") {
    const st = el("dsa-stage");
    if (st) st.innerHTML = _dsaSkeletonTableHtml();
  }
  await _ensureDsaBankModule(modId);
  renderDsaMain();
  const c = el("dsa-content"); if (c && c.scrollTo) c.scrollTo({ top: 0, behavior: "smooth" }); else window.scrollTo({ top: 0, behavior: "smooth" });
}
function _getFilteredDsaModules() {
  const mods = _dsaData?.modules || [];
  return mods.filter((m) => state.dsaTier === "all" || m.tier === state.dsaTier);
}
function renderDsaSidebar(animateTopics = false) {
  const nav = el("dsa-sidebar-list");
  if (!nav) return;
  const curated = _dsaData?.problems || [];
  const manifestMods = _dsaBankManifest?.modules || [];
  const manMap = new Map(manifestMods.map((m) => [m.id, m]));
  const solved = _getDsaSolvedForFilter(state.dsaLangFilter);
  const totalBank = (_dsaBankManifest?.total_problems || 0) + curated.length;
  const totalDone = solved.size;
  const pct = totalBank ? Math.round((totalDone / totalBank) * 100) : 0;
  if (el("dsa-overall-progress")) el("dsa-overall-progress").textContent = `${totalDone.toLocaleString()} / ${totalBank.toLocaleString()} solved · 26 Modules`;
  if (el("dsa-prog-ring")) el("dsa-prog-ring").style.strokeDashoffset = String(Math.max(0, 100 - pct));

  const filtered = _getFilteredDsaModules();
  if (!filtered.length) {
    nav.innerHTML = `<div class="muted" style="padding:12px 10px;font-size:12.5px;">No matching modules.</div>`;
    return;
  }
  const tierLabels = { basic: "Basic DSA (1–9)", moderate: "Moderate DSA (10–18)", advanced: "Advanced DSA (19–26)" };
  if (animateTopics) {
    nav.classList.remove("dsa-sb-anim");
    void nav.offsetWidth;
    nav.classList.add("dsa-sb-anim");
  } else {
    nav.classList.remove("dsa-sb-anim");
  }
  let lastTier = "";
  let tIdx = 0;
  const parts = [];
  for (const m of filtered) {
    if (m.tier !== lastTier) {
      lastTier = m.tier;
      parts.push(`<div class="dsa-sb-group-lbl tier-${esc(m.tier)}" style="animation-delay:${Math.min(tIdx++ * 28, 750)}ms;">${esc(tierLabels[m.tier] || m.tier)}</div>`);
    }
    const curM = curated.filter((p) => p.module_id === m.id);
    const bankCount = manMap.get(m.id)?.count || 0;
    const modTotal = curM.length + bankCount;
    const bankCached = _dsaBankCache[m.id] || [];
    const md = curM.filter((p) => solved.has(p.id)).length + bankCached.filter((p) => solved.has(p.id)).length;
    parts.push(`<button type="button" class="dsa-sb-item ${m.id === state.dsaModId ? "active" : ""}" style="animation-delay:${Math.min(tIdx++ * 28, 750)}ms;" onpointerenter="_ensureDsaBankModule('${esc(m.id)}')" onclick="selectDsaModule('${esc(m.id)}')">
      <span>${m.num}. ${esc(m.title)}</span>
      <span class="dsa-sb-cnt ${modTotal && md === modTotal ? "done" : ""}">${md}/${modTotal}</span>
    </button>`);
  }
  nav.innerHTML = parts.join("");
}
function goDsaDelta(delta) {
  const vis = _getFilteredDsaModules();
  if (!vis.length) return;
  const idx = vis.findIndex((m) => m.id === state.dsaModId);
  selectDsaModule(vis[Math.max(0, Math.min(vis.length - 1, (idx === -1 ? 0 : idx) + delta))].id);
}
function playDsaVideo(btn, vidId, title) {
  if (!btn || !_tutValidYtId(vidId)) return;
  const ifr = document.createElement("iframe");
  ifr.src = `https://www.youtube.com/embed/${encodeURIComponent(vidId)}?autoplay=1&rel=0&fs=1`;
  ifr.title = String(title || "DSA Video");
  ifr.setAttribute("allow", "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen");
  ifr.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
  ifr.allowFullscreen = true;
  ifr.className = "tut-video-iframe";
  btn.replaceWith(ifr);
}
function openDsaProblem(pid, langOverride) {
  const lf = state.dsaLangFilter;
  const fallback = (lf && lf !== "all") ? _normDsaLang(lf) : (state.dsaLang === "java" ? "java" : "python");
  openProblem(pid, langOverride || fallback);
}
function _dsaReplayAnim(node) {
  if (!node) return;
  node.classList.remove("dsa-stage-enter");
  void node.offsetWidth;
  node.classList.add("dsa-stage-enter");
}
function renderDsaMain() {
  const stage = el("dsa-stage");
  if (!stage) return;
  _dsaReplayAnim(stage);
  const mods = _dsaData?.modules || [];
  if (!mods.length) return;
  const mod = mods.find((m) => m.id === state.dsaModId) || mods[0];
  state.dsaModId = mod.id;

  const curated = (_dsaData?.problems || []).filter((p) => p.module_id === mod.id);
  const bankProbs = _dsaBankCache[mod.id] || [];
  const allModProbs = [...curated, ...bankProbs];
  const solved = _getDsaSolvedForFilter(state.dsaLangFilter);
  const lf = state.dsaLangFilter || "all";
  const lang = state.dsaLang === "java" ? "java" : "python";
  const langName = lang === "java" ? "Java" : "Python";
  const tierName = mod.tier === "basic" ? "Basic DSA" : (mod.tier === "moderate" ? "Moderate DSA" : "Advanced DSA");
  const vis = _getFilteredDsaModules();
  const vIdx = vis.findIndex((m) => m.id === mod.id);

  const modSolved = allModProbs.filter((p) => solved.has(p.id)).length;
  const modTotal = allModProbs.length || 156;
  const modPct = modTotal ? Math.round((modSolved / modTotal) * 100) : 0;

  if (el("dsa-crumb")) el("dsa-crumb").textContent = `${tierName} · Module ${String(mod.num).padStart(2, "0")}`;
  if (el("dsa-title")) el("dsa-title").textContent = `${mod.num}. ${mod.title}`;
  if (el("dsa-subtitle")) el("dsa-subtitle").textContent = mod.subtitle;
  if (el("dsa-mod-prog-ring")) el("dsa-mod-prog-ring").style.strokeDashoffset = String(Math.max(0, 100 - modPct));
  if (el("dsa-mod-prog-lbl")) el("dsa-mod-prog-lbl").textContent = `${modSolved} / ${modTotal} solved (${modPct}%)`;
  if (el("dsa-step-lbl")) el("dsa-step-lbl").textContent = `${vIdx >= 0 ? vIdx + 1 : mod.num} of ${vis.length || mods.length}`;
  if (el("dsa-prev-btn")) el("dsa-prev-btn").disabled = vIdx <= 0;
  if (el("dsa-next-btn")) el("dsa-next-btn").disabled = vIdx >= vis.length - 1;

  if (state.dsaTab !== "course") {
    const df = state.dsaDiffFilter || "all";
    const sf = state.dsaStatusFilter || "all";
    const q = (state.dsaSearch || "").trim().toLowerCase();

    let sourceRows;
    if (q && Array.isArray(_dsaSearchIdx) && _dsaSearchIdx.length) {
      sourceRows = _dsaSearchIdx
        .filter((r) => `${r[0]} ${r[2]} ${r[4]} ${r[1]}`.toLowerCase().includes(q))
        .map((r) => ({ id: r[0], title: r[2], difficulty: r[3], pattern: r[4], acceptance: r[5], done: solved.has(r[0]) }));
    } else {
      sourceRows = allModProbs.map((p, idx) => ({
        id: p.id,
        title: p.title,
        difficulty: String(p.difficulty || "Easy"),
        pattern: p.pattern || p.source || "Algorithm",
        acceptance: p.acceptance || `${(58 - (idx % 18) * 1.4).toFixed(1)}%`,
        done: solved.has(p.id),
      })).filter((r) => !q || `${r.id} ${r.title} ${r.pattern}`.toLowerCase().includes(q));
    }

    const exp = _getDsaExp();
    const expSaved = Boolean(localStorage.getItem("pirank_dsa_exp")) || state.dsaExpPicked;
    const orderedRows = _orderDsaRowsByExp(sourceRows, exp);
    const filteredRows = orderedRows.filter((r) => {
      const dl = r.difficulty.toLowerCase();
      if (df !== "all" && dl !== df) return false;
      if (sf === "todo" && r.done) return false;
      if (sf === "solved" && !r.done) return false;
      return true;
    });

    const bottomNav = document.querySelector("#dsa-content .tut-bottom-nav");
    if (bottomNav) bottomNav.classList.add("hidden");
    const pageRows = filteredRows;

    const rowsHtml = pageRows.map((r, rIdx) => {
      const dCls = r.difficulty.toLowerCase();
      const numCode = r.id.startsWith("PR-") ? `#${r.id.slice(3)}` : r.id;
      return `<tr style="animation-delay:${Math.min(rIdx * 18, 280)}ms;">
        <td><span class="dsa-status-dot ${r.done ? "done" : ""}" aria-label="${r.done ? "Solved" : "Todo"}">${r.done ? "✓" : ""}</span></td>
        <td><div class="dsa-title-cell"><span class="dsa-td-num">${esc(numCode)}</span><span class="dsa-td-title" onclick="openDsaProblem('${esc(r.id)}')">${esc(r.title)}</span></div></td>
        <td><span class="dsa-badge ${esc(dCls)}">${esc(r.difficulty)}</span></td>
        <td><span class="dsa-pattern-chip">${esc(r.pattern)}</span></td>
        <td style="text-align:right;"><button type="button" class="btn ${r.done ? "btn-secondary" : "btn-primary"} btn-sm-top" onclick="openDsaProblem('${esc(r.id)}')">${r.done ? "Review" : "Solve"}</button></td>
      </tr>`;
    }).join("");

    const expLabels = {
      basic: "Step-by-Step · Smallest Warmups → Easy → Medium → Hard",
      intermediate: "Mixed Practice · Balanced Easy, Medium & Hard rotation",
      expert: "FAANG / MANGO Gauntlet · Hard & High-Signal Problems First"
    };
    stage.innerHTML = `
      <div class="dsa-table-toolbar">
        <div class="dsa-search-pill ${state.dsaSearch ? "open" : ""}" id="dsa-search-pill" onclick="if(!this.classList.contains('open')) openDsaSearch(this);">
          <button type="button" class="dsa-search-icon-btn" onclick="event.stopPropagation(); openDsaSearch(this);" aria-label="Open problem search">
            <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="9" cy="9" r="6"/><line x1="13.5" y1="13.5" x2="17" y2="17"/></svg>
          </button>
          <input type="search" id="dsa-table-search" class="dsa-table-search" value="${esc(state.dsaSearch || "")}" placeholder="Search #ID, title, or pattern..." aria-label="Search problems" oninput="onDsaTableSearch(this.value)" onblur="onDsaSearchBlur(this)" onkeydown="onDsaSearchKey(event, this)">
        </div>
        <div class="dsa-table-filters">
          <div class="cs-wrap" title="${esc(expLabels[exp] || "")}">
            <button type="button" class="cs-trigger" onclick="toggleCustomSelect(this)">
              <span class="cs-label">${exp === "expert" ? "Expert" : (exp === "intermediate" ? "Intermediate" : "Beginner")}</span>
              <svg class="cs-arrow" viewBox="0 0 16 16" fill="none"><path d="M4.5 6.5l3.5 3.5 3.5-3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
            <div class="cs-menu">
              <button type="button" class="cs-option ${exp === "basic" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaExp('basic');">Beginner (Step-by-Step)</button>
              <button type="button" class="cs-option ${exp === "intermediate" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaExp('intermediate');">Intermediate (Mixed)</button>
              <button type="button" class="cs-option ${exp === "expert" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaExp('expert');">Expert (FAANG / MANGO)</button>
            </div>
          </div>
          <div class="cs-wrap" title="Filter solved status by programming language">
            <button type="button" class="cs-trigger" onclick="toggleCustomSelect(this)">
              <span class="cs-label">${lf === "all" ? "Language" : esc(_DSA_LANG_LABELS[lf] || lf)}</span>
              <svg class="cs-arrow" viewBox="0 0 16 16" fill="none"><path d="M4.5 6.5l3.5 3.5 3.5-3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
            <div class="cs-menu">
              <button type="button" class="cs-option ${lf === "all" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaLangFilter('all');">All Languages</button>
              <button type="button" class="cs-option ${lf === "python" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaLangFilter('python');">Python</button>
              <button type="button" class="cs-option ${lf === "java" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaLangFilter('java');">Java</button>
              <button type="button" class="cs-option ${lf === "c" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaLangFilter('c');">C</button>
              <button type="button" class="cs-option ${lf === "cpp" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaLangFilter('cpp');">C++</button>
              <button type="button" class="cs-option ${lf === "js" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaLangFilter('js');">JavaScript</button>
            </div>
          </div>
          <div class="cs-wrap">
            <button type="button" class="cs-trigger" onclick="toggleCustomSelect(this)">
              <span class="cs-label">${df === "all" ? "Difficulty" : (df.charAt(0).toUpperCase() + df.slice(1))}</span>
              <svg class="cs-arrow" viewBox="0 0 16 16" fill="none"><path d="M4.5 6.5l3.5 3.5 3.5-3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
            <div class="cs-menu">
              <button type="button" class="cs-option ${df === "all" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaDiffFilter('all');">All Levels</button>
              <button type="button" class="cs-option ${df === "easy" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaDiffFilter('easy');">Easy</button>
              <button type="button" class="cs-option ${df === "medium" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaDiffFilter('medium');">Medium</button>
              <button type="button" class="cs-option ${df === "hard" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaDiffFilter('hard');">Hard</button>
            </div>
          </div>
          <div class="cs-wrap">
            <button type="button" class="cs-trigger" onclick="toggleCustomSelect(this)">
              <span class="cs-label">${sf === "todo" ? "Todo" : (sf === "solved" ? "Solved" : "Status")}</span>
              <svg class="cs-arrow" viewBox="0 0 16 16" fill="none"><path d="M4.5 6.5l3.5 3.5 3.5-3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
            <div class="cs-menu">
              <button type="button" class="cs-option ${sf === "all" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaStatusFilter('all');">All Status</button>
              <button type="button" class="cs-option ${sf === "todo" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaStatusFilter('todo');">Todo</button>
              <button type="button" class="cs-option ${sf === "solved" ? "active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); setDsaStatusFilter('solved');">Solved</button>
            </div>
          </div>
        </div>
      </div>
      <div class="dsa-prob-table-wrap">
        <table class="dsa-prob-table">
          <thead>
            <tr>
              <th>Status</th>
              <th># ID &amp; Title</th>
              <th>Difficulty</th>
              
              <th>Pattern</th>
              <th style="text-align:right;">Action</th>
            </tr>
          </thead>
          <tbody>${rowsHtml || `<tr><td colspan="5" class="muted" style="padding:24px;text-align:center;">No problems match this filter.</td></tr>`}</tbody>
        </table>
      </div>
      <div class="dsa-pager" style="justify-content:flex-end;">
        <span class="dsa-pager-info">${filteredRows.length.toLocaleString()} problems</span>
      </div>`;
    return;
  }

  const bottomNav = document.querySelector("#dsa-content .tut-bottom-nav");
  if (bottomNav) bottomNav.classList.remove("hidden");
  const howHtml = (mod.how_it_works || []).map((s) => `<li>${esc(s)}</li>`).join("");
  const notesHtml = (mod.notes || []).map((s) => `<li>${esc(s)}</li>`).join("");
  const whenHtml = (mod.when_to_use || []).map((s) => `<li>${esc(s)}</li>`).join("");
  const patHtml = (mod.key_patterns || []).map((s) => `<span class="guide-chip">${esc(s)}</span>`).join("");
  const errHtml = (mod.common_mistakes || []).map((s) => `<li>${esc(s)}</li>`).join("");
  const synList = (lang === "java" ? ((mod.syntax_explain && mod.syntax_explain.java) || mod.java_syntax) : ((mod.syntax_explain && mod.syntax_explain.python) || mod.python_syntax)) || [];
  const synHtml = synList.map((s) => `<li>${esc(s)}</li>`).join("");
  const codeTxt = (lang === "java" ? ((mod.code && mod.code.java) || mod.java_code) : ((mod.code && mod.code.python) || mod.python_code)) || "";
  const vid = mod.video || {};

  const vLangs = mod.video_langs && typeof mod.video_langs === "object" ? mod.video_langs : (vid.id ? { en: vid } : {});
  const validKeys = ["en", "hi", "te"].filter((k) => vLangs[k] && _tutValidYtId(vLangs[k].id));
  const curVLang = validKeys.includes(state.tutVideoLang) ? state.tutVideoLang : (validKeys.includes("en") ? "en" : (validKeys[0] || "en"));
  const activeVid = vLangs[curVLang] || vid;
  const vLabels = { en: "English", hi: "Hindi", te: "Telugu" };
  const videoCardHtml = validKeys.length && activeVid && activeVid.id ? `
    <section class="tut-video-card" aria-label="Video Lecture">
      <div class="tut-video-stage">
        <div class="tut-video-frame" data-yt-id="${esc(activeVid.id)}">
          <button type="button" class="tut-video-facade" onclick="playDsaVideo(this, '${esc(activeVid.id)}', '${esc(activeVid.title || mod.title)}');" aria-label="Play video lecture: ${esc(activeVid.title || mod.title)}">
            <img src="https://i.ytimg.com/vi/${esc(activeVid.id)}/hqdefault.jpg" alt="${esc(activeVid.title || mod.title)}" loading="lazy" decoding="async">
            <span class="tut-play-btn" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>
            </span>
          </button>
        </div>
        <div class="tut-vlang-overlay">
          <div class="cs-wrap tut-vlang-cs">
            <button type="button" class="cs-trigger tut-vlang-trigger" onclick="toggleCustomSelect(this)" aria-haspopup="listbox" aria-label="Lecture language">
              <span class="cs-label">${vLabels[curVLang] || "English"}</span>
              <svg class="cs-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
            </button>
            <div class="cs-menu">
              ${validKeys.map((lk) => `<button type="button" class="cs-option${lk === curVLang ? " active" : ""}" onclick="this.closest('.cs-wrap')?.classList.remove('open'); state.tutVideoLang='${lk}'; try{localStorage.setItem('pirank_tut_lang_v1','${lk}');}catch(_){} renderDsaMain();">${vLabels[lk]}</button>`).join("")}
            </div>
          </div>
        </div>
      </div>
      <div class="tut-video-foot">
        <div class="tut-video-meta">
          <span class="tut-video-title">${esc(activeVid.title || mod.title)}</span>
          <span class="tut-video-source">Source: <a href="https://www.youtube.com/watch?v=${encodeURIComponent(activeVid.id)}" target="_blank" rel="noopener noreferrer">${esc(activeVid.channel || "YouTube")}</a></span>
        </div>
      </div>
    </section>` : "";

  stage.innerHTML = `
    ${videoCardHtml}
    <div class="dsa-card dsa-note-hero">
      <div class="dsa-card-lbl">Overview</div>
      <p class="dsa-card-text">${esc(mod.analogy || mod.beginner_intro || mod.subtitle)}</p>
      <div class="dsa-cx-row">
        <span class="dsa-cx-pill">Time: ${esc((mod.complexity && mod.complexity.time) || mod.time_complexity || "O(n)")}</span>
        <span class="dsa-cx-pill">Space: ${esc((mod.complexity && mod.complexity.space) || mod.space_complexity || "O(1)")}</span>
      </div>
    </div>
    ${(whenHtml || howHtml) ? `<div class="dsa-notes-grid">
      ${whenHtml ? `<div class="dsa-card"><div class="dsa-card-lbl">When To Use</div><ul class="dsa-list">${whenHtml}</ul></div>` : ""}
      ${howHtml ? `<div class="dsa-card"><div class="dsa-card-lbl">How It Works</div><ol class="dsa-list">${howHtml}</ol></div>` : ""}
    </div>` : ""}
    ${mod.dry_run ? `<div class="dsa-card">
      <div class="dsa-card-lbl">Step-by-Step Trace</div>
      <pre class="dsa-trace-pre">${esc(mod.dry_run)}</pre>
    </div>` : ""}
    <div class="dsa-card">
      <div class="dsa-card-lbl">${esc(langName)} Template &amp; Syntax</div>
      <pre class="dsa-code-pre">${esc(codeTxt)}</pre>
      <ul class="dsa-list">${synHtml}</ul>
    </div>
    ${patHtml ? `<div class="dsa-card">
      <div class="dsa-card-lbl">Key Patterns</div>
      <div class="guide-chip-row">${patHtml}</div>
    </div>` : ""}
    <div class="dsa-notes-grid">
      <div class="dsa-card">
        <div class="dsa-card-lbl">Key Takeaways</div>
        <ul class="dsa-list">${notesHtml}</ul>
      </div>
      ${errHtml ? `<div class="dsa-card dsa-card-warn">
        <div class="dsa-card-lbl">Common Mistakes</div>
        <ul class="dsa-list">${errHtml}</ul>
      </div>` : ""}
    </div>
    <div class="dsa-inline-cta">
      <button type="button" class="btn btn-primary" onclick="selectDsaTab('problems')">Open ${modTotal} ${esc(mod.title)} Problems &rarr;</button>
    </div>`;
}

async function loadInterviewView() {
  const stage = el("iv-stage");
  if (!_dsaData && stage) stage.innerHTML = `<div class="dsa-card"><p class="dsa-card-text">Loading Interview Prep...</p></div>`;
  await _ensureDsaSheet();
  if (state.ivTab === "pbc" || state.ivTab === "sbc") await _ensureDsaGuides();
  _syncIvControls();
  renderIvSidebar();
  renderIvMain();
}
function _syncIvControls() {
  document.querySelectorAll(".iv-lang-btn").forEach((b) => {
    const on = b.getAttribute("data-iv-lang") === state.ivLang;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  document.querySelectorAll(".iv-mode-tab").forEach((b) => {
    const on = b.getAttribute("data-iv-tab") === state.ivTab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  document.querySelectorAll(".iv-tier-pill").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-iv-tier") === state.ivTier);
  });
}
function filterIvTier(tier) {
  state.ivTier = ["basic", "moderate", "advanced"].includes(tier) ? tier : "all";
  _syncIvControls();
  const vis = _getFilteredIvTopics();
  if (vis.length && !vis.some((t) => t.id === state.ivTopicId)) state.ivTopicId = vis[0].id;
  renderIvSidebar();
  renderIvMain();
}
function selectIvLang(lang) {
  state.ivLang = lang === "java" ? "java" : "python";
  _syncIvControls();
  renderIvMain();
}
async function selectIvTab(tab) {
  state.ivTab = ["checklist", "pbc", "sbc"].includes(tab) ? tab : "checklist";
  if (state.ivTab === "pbc" || state.ivTab === "sbc") await _ensureDsaGuides();
  _syncIvControls();
  renderIvSidebar();
  renderIvMain();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function onIvSearchInput(val) {
  state.ivSearch = String(val || "").trim().toLowerCase();
  renderIvSidebar();
  if (state.ivTab === "checklist") renderIvMain();
}
function selectIvTopic(tid) {
  state.ivTopicId = tid;
  state.ivTab = "checklist";
  _syncIvControls();
  renderIvSidebar();
  renderIvMain();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function _getFilteredIvTopics() {
  const topics = _dsaData?.interview_checklist || _dsaData?.tuf_checklist || [];
  const q = state.ivSearch;
  return topics.filter((t) => {
    if (state.ivTier !== "all" && t.tier !== state.ivTier) return false;
    if (!q) return true;
    return t.title.toLowerCase().includes(q) || (t.sections || []).some((s) => s.name.toLowerCase().includes(q) || s.items.some((it) => it.name.toLowerCase().includes(q)));
  });
}
function renderIvSidebar() {
  const nav = el("iv-sidebar-list");
  if (!nav) return;
  const all = _dsaData?.interview_checklist || _dsaData?.tuf_checklist || [];
  const st = _loadIvState();
  let total = 0, done = 0;
  for (const t of all) for (const s of t.sections || []) for (const it of s.items || []) { total++; if (st[it.id]?.done) done++; }
  if (el("iv-overall-progress")) el("iv-overall-progress").textContent = `${done} / ${total} completed`;
  if (el("iv-prog-fill")) el("iv-prog-fill").style.width = `${total ? Math.round((done / total) * 100) : 0}%`;

  const vis = _getFilteredIvTopics();
  if (!vis.length) {
    nav.innerHTML = `<div class="muted" style="padding:12px 10px;font-size:12.5px;">No matching topics.</div>`;
    return;
  }
  const ivTierLbls = { basic: "Basic DSA · Easy", moderate: "Moderate DSA · Medium", advanced: "Advanced DSA · Hard" };
  let lastIvTier = "";
  const parts = [];
  for (const t of vis) {
    if (t.tier !== lastIvTier) {
      lastIvTier = t.tier;
      parts.push(`<div class="dsa-sb-group-lbl">${esc(ivTierLbls[t.tier] || t.tier)}</div>`);
    }
    let md = 0, mt = 0;
    for (const s of t.sections || []) for (const it of s.items || []) { mt++; if (st[it.id]?.done) md++; }
    parts.push(`<button type="button" class="dsa-sb-item ${state.ivTab === "checklist" && t.id === state.ivTopicId ? "active" : ""}" onclick="selectIvTopic('${esc(t.id)}')">
      <span>${esc(t.title)}</span>
      <span class="dsa-sb-cnt ${mt && md === mt ? "done" : ""}">${md}/${mt}</span>
    </button>`);
  }
  nav.innerHTML = parts.join("");
}
function goIvDelta(delta) {
  const vis = _getFilteredIvTopics();
  if (!vis.length) return;
  const idx = vis.findIndex((t) => t.id === state.ivTopicId);
  selectIvTopic(vis[Math.max(0, Math.min(vis.length - 1, (idx === -1 ? 0 : idx) + delta))].id);
}
function renderIvMain() {
  const stage = el("iv-stage");
  if (!stage) return;
  _dsaReplayAnim(stage);
  const bnav = el("iv-bottom-nav");
  if (state.ivTab === "pbc") {
    if (bnav) bnav.classList.add("hidden");
    const g = _dsaGuides?.pbc;
    if (!g) { stage.innerHTML = `<div class="dsa-card"><p class="dsa-card-text">Loading Product-Based Guide...</p></div>`; return; }
    if (el("iv-crumb")) el("iv-crumb").textContent = "Interview Prep · Product-Based Guide";
    if (el("iv-title")) el("iv-title").textContent = g.title;
    if (el("iv-subtitle")) el("iv-subtitle").textContent = g.subtitle;
    const compHtml = (g.companies || []).map((c) => `
      <div class="dsa-card"><div class="dsa-card-lbl">${esc(c.tier)}</div>
        <p class="dsa-card-text" style="font-size:13px;color:var(--muted);margin-bottom:6px;">${esc(c.focus)}</p>
        <div class="guide-chip-grid">${c.list.map((n) => `<span class="guide-chip">${esc(n)}</span>`).join("")}</div>
      </div>`).join("");
    const secHtml = (g.sections || []).map((sec) => `
      <div class="dsa-card"><div class="dsa-card-lbl">${esc(sec.title)}</div>
        <div class="guide-2col">${(sec.blocks || []).map((b) => `<div><strong style="display:block;font-size:13.5px;margin-bottom:6px;">${esc(b.heading)}</strong><ul class="dsa-list" style="font-size:13px;">${b.items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`).join("")}</div>
      </div>`).join("");
    const tlHtml = (g.timelines || []).map((t) => `
      <div class="dsa-card"><div class="dsa-card-lbl">${esc(t.name)}</div>
        <div class="tuf-table-wrap" style="margin-bottom:0;"><table class="tuf-table">
          <thead><tr><th>Timeline</th><th>Focus</th><th>Topics</th></tr></thead>
          <tbody>${t.rows.map((r) => `<tr><td><strong>${esc(r[0])}</strong></td><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join("")}</tbody>
        </table></div>
      </div>`).join("");
    stage.innerHTML = compHtml + secHtml + tlHtml;
    return;
  }
  if (state.ivTab === "sbc") {
    if (bnav) bnav.classList.add("hidden");
    const g = _dsaGuides?.sbc;
    if (!g) { stage.innerHTML = `<div class="dsa-card"><p class="dsa-card-text">Loading Service-Based Guide...</p></div>`; return; }
    if (el("iv-crumb")) el("iv-crumb").textContent = "Interview Prep · Service-Based Guide";
    if (el("iv-title")) el("iv-title").textContent = g.title;
    if (el("iv-subtitle")) el("iv-subtitle").textContent = g.subtitle;
    stage.innerHTML = `
      <div class="dsa-card"><div class="dsa-card-lbl">Company-Wise Hiring Breakdown</div>
        <div class="tuf-table-wrap" style="margin-bottom:0;"><table class="tuf-table">
          <thead><tr><th>Company</th><th>CTC (INR/yr)</th><th>Selection Process</th><th>Key Notes</th></tr></thead>
          <tbody>${(g.companies || []).map((c) => `<tr><td><strong>${esc(c.company)}</strong></td><td>${esc(c.ctc)}</td><td>${esc(c.process)}</td><td>${esc(c.tip)}</td></tr>`).join("")}</tbody>
        </table></div>
      </div>
      <div class="guide-2col">
        <div class="dsa-card"><div class="dsa-card-lbl">Must-Practice SQL Queries</div><ul class="dsa-list" style="font-size:13px;">${(g.must_sql || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>
        <div class="dsa-card"><div class="dsa-card-lbl">Aptitude &amp; Logical Reasoning</div><ul class="dsa-list" style="font-size:13px;">${(g.aptitude || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>
      </div>
      <div class="dsa-card"><div class="dsa-card-lbl">90-Day Preparation Timeline</div>
        <div class="tuf-table-wrap" style="margin-bottom:0;"><table class="tuf-table">
          <thead><tr><th>Week</th><th>Phase</th><th>Plan</th></tr></thead>
          <tbody>${(g.timeline_90 || []).map((r) => `<tr><td><strong>${esc(r[0])}</strong></td><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join("")}</tbody>
        </table></div>
      </div>`;
    return;
  }

  if (bnav) bnav.classList.remove("hidden");
  const all = _dsaData?.interview_checklist || _dsaData?.tuf_checklist || [];
  if (!all.length) return;
  const topic = all.find((t) => t.id === state.ivTopicId) || all[0];
  state.ivTopicId = topic.id;
  const st = _loadIvState();
  const solved = _getDsaSolvedSet(state.ivLang);
  const vis = _getFilteredIvTopics();
  const vIdx = vis.findIndex((t) => t.id === topic.id);

  const _tLbl = topic.tier === "basic" ? "Basic DSA (Easy)" : (topic.tier === "moderate" ? "Moderate DSA (Medium)" : "Advanced DSA (Hard)");
  if (el("iv-crumb")) el("iv-crumb").textContent = `${_tLbl} · Topic ${vIdx >= 0 ? vIdx + 1 : 1} of ${vis.length}`;
  if (el("iv-title")) el("iv-title").textContent = topic.title;
  if (el("iv-subtitle")) el("iv-subtitle").textContent = "Track Completed, Revision Count & Revisit — click Solve on linked problems to practice directly in Pi Rank.";
  if (el("iv-step-lbl")) el("iv-step-lbl").textContent = `${vIdx >= 0 ? vIdx + 1 : 1} of ${vis.length}`;
  if (el("iv-prev-btn")) el("iv-prev-btn").disabled = vIdx <= 0;
  if (el("iv-next-btn")) el("iv-next-btn").disabled = vIdx >= vis.length - 1;

  const q = state.ivSearch;
  const f = state.ivFilter;
  let rowsHtml = "";
  for (const sec of topic.sections || []) {
    const items = (sec.items || []).filter((it) => {
      const e = st[it.id] || {};
      if (f === "revisit" && !e.revisit) return false;
      if (f === "pending" && e.done) return false;
      if (f === "done" && !e.done) return false;
      if (q && !`${topic.title} ${sec.name} ${it.name}`.toLowerCase().includes(q)) return false;
      return true;
    });
    if (!items.length) continue;
    rowsHtml += `<tr class="tuf-sub-row"><td colspan="4">${esc(sec.name)}</td></tr>`;
    for (const it of items) {
      const e = st[it.id] || { done: false, rev: 0, revisit: false };
      const solveBtn = it.problem_id
        ? `<button type="button" class="tuf-solve-btn" onclick="openDsaProblem('${esc(it.problem_id)}', '${esc(state.ivLang)}')">${solved.has(it.problem_id) ? "Solved ✓" : "Solve"}</button>`
        : "";
      rowsHtml += `<tr class="tuf-row ${e.done ? "done" : ""}">
        <td><div class="tuf-prob-cell"><span class="tuf-prob-name">${esc(it.name)} <span class="dsa-badge ${esc(String(it.difficulty || "medium").toLowerCase())}" style="margin-left:6px;vertical-align:middle;">${esc(it.difficulty || "Medium")}</span></span>${solveBtn}</div></td>
        <td class="center"><button type="button" class="tuf-check ${e.done ? "on" : ""}" onclick="toggleIvDone('${esc(it.id)}')" aria-label="Mark completed">${e.done ? "✓" : ""}</button></td>
        <td class="center"><span class="tuf-rev-wrap"><button type="button" class="tuf-rev-btn" onclick="stepIvRev('${esc(it.id)}',-1)" aria-label="Decrease revision">−</button><span>${Number(e.rev || 0)}</span><button type="button" class="tuf-rev-btn" onclick="stepIvRev('${esc(it.id)}',1)" aria-label="Increase revision">+</button></span></td>
        <td class="center"><button type="button" class="tuf-star ${e.revisit ? "on" : ""}" onclick="toggleIvRevisit('${esc(it.id)}')" aria-label="Mark revisit">${e.revisit ? "★" : "☆"}</button></td>
      </tr>`;
    }
  }
  stage.innerHTML = `
    <div class="tuf-filter-row">
      <button type="button" class="tuf-filter-pill ${f === "all" ? "active" : ""}" onclick="setIvFilter('all')">All</button>
      <button type="button" class="tuf-filter-pill ${f === "pending" ? "active" : ""}" onclick="setIvFilter('pending')">Pending</button>
      <button type="button" class="tuf-filter-pill ${f === "done" ? "active" : ""}" onclick="setIvFilter('done')">Completed</button>
      <button type="button" class="tuf-filter-pill ${f === "revisit" ? "active" : ""}" onclick="setIvFilter('revisit')">Revisit ★</button>
    </div>
    <div class="tuf-table-wrap">
      <table class="tuf-table">
        <thead><tr><th>Problem Name</th><th class="center">Completed</th><th class="center">Revision Count</th><th class="center">Revisit</th></tr></thead>
        <tbody>${rowsHtml || `<tr><td colspan="4" class="center muted" style="padding:20px;">No problems match this filter.</td></tr>`}</tbody>
      </table>
    </div>`;
}

// ---------- FULL-WIDTH APPLE.COM-STYLE DSA MEGA MENU ----------

// ---------- EDITOR UNDO / REDO HISTORY STACK ----------
const _edHist = { stack: [], idx: -1, last: "", timer: null, applying: false };
function _resetEdHist(val) { clearTimeout(_edHist.timer); _edHist.stack = [val || ""]; _edHist.idx = 0; _edHist.last = val || ""; _syncUndoRedoBtns(); }
function _syncUndoRedoBtns() {
  const u = el("btn-editor-undo"), r = el("btn-editor-redo");
  if (u) u.disabled = _edHist.idx <= 0;
  if (r) r.disabled = _edHist.idx < 0 || _edHist.idx >= _edHist.stack.length - 1;
}
function _pushEdHist(val) {
  if (_edHist.applying) return;
  if (_edHist.idx >= 0 && _edHist.stack[_edHist.idx] === val) return;
  _edHist.stack = _edHist.stack.slice(0, _edHist.idx + 1);
  _edHist.stack.push(val);
  if (_edHist.stack.length > 80) _edHist.stack.shift();
  _edHist.idx = _edHist.stack.length - 1;
  _edHist.last = val;
  _syncUndoRedoBtns();
}
function editorUndo() {
  const ed = el("code-editor");
  if (!ed) return;
  clearTimeout(_edHist.timer);
  if (ed.value !== _edHist.stack[_edHist.idx]) _pushEdHist(ed.value);
  if (_edHist.idx <= 0) return;
  _edHist.idx--;
  _edHist.applying = true;
  ed.value = _edHist.stack[_edHist.idx];
  _edHist.last = ed.value;
  if (typeof updateGutter === "function") updateGutter();
  ed.focus();
  _edHist.applying = false;
  _syncUndoRedoBtns();
  const k = typeof _solveDraftKeyFor === "function" ? _solveDraftKeyFor(state.solveLang || "python") : null;
  if (k) try { localStorage.setItem(k, ed.value); } catch (_) {}
}
function editorRedo() {
  const ed = el("code-editor");
  if (!ed || _edHist.idx >= _edHist.stack.length - 1) return;
  clearTimeout(_edHist.timer);
  _edHist.idx++;
  _edHist.applying = true;
  ed.value = _edHist.stack[_edHist.idx];
  _edHist.last = ed.value;
  if (typeof updateGutter === "function") updateGutter();
  ed.focus();
  _edHist.applying = false;
  _syncUndoRedoBtns();
  const k = typeof _solveDraftKeyFor === "function" ? _solveDraftKeyFor(state.solveLang || "python") : null;
  if (k) try { localStorage.setItem(k, ed.value); } catch (_) {}
}
(function _bindEditorUndoRedo() {
  const wire = () => {
    const ed = el("code-editor");
    if (!ed || ed._undoWired) return;
    ed._undoWired = true;
    _pushEdHist(ed.value || "");
    ed.addEventListener("input", () => {
      if (_edHist.applying) return;
      const cur = ed.value || "";
      const droppedBig = _edHist.last.length - cur.length >= 10;
      clearTimeout(_edHist.timer);
      if (droppedBig) {
        _pushEdHist(_edHist.last);
        _pushEdHist(cur);
      } else {
        _edHist.timer = setTimeout(() => _pushEdHist(cur), 240);
      }
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();

/* ===== 2026-12-29: 4-TAB REDESIGN HELPERS ===== */
function openTopChat() {
  navigate("duels");
  if (typeof switchFriendsTab === "function") switchFriendsTab("chats");
}
function setMockPracticeMode() {}
function launchGuestWarmup() {
  if (typeof selectPrepareLanguage === "function") selectPrepareLanguage("python");
  setTimeout(() => {
    const first = (state.problems || []).find((pr) => String(pr.difficulty || "").toLowerCase() === "easy") || (state.problems || [])[0];
    if (first && typeof openProblem === "function") openProblem(first.id, "python");
  }, 180);
}

function toggleSolveTerminal(forceOpen) {
  const card = el("solve-editor-card") || document.querySelector("#view-solve .editor-card");
  if (!card) return;
  if (typeof forceOpen === "boolean") card.classList.toggle("solve-term-hidden", !forceOpen);
  else card.classList.toggle("solve-term-hidden");
}
