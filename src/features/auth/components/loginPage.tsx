"use client";

import { LogIn, Eye, EyeOff, UserPlus, ScanFace, X } from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";
import type { AttendanceSnapshot, SessionUser } from "@/shared/types";
import { useLanguage } from "@/app/lib/language-context";
import { LanguageToggleButton } from "@/components/layout/language-toggle";
import { REMEMBER_KEY } from "@/app/lib/session";
import Starfield from "@/components/effects/Starfield";
import FaceLogin from "./FaceLogin";
import TelegramLoginButton from "./TelegramLoginButton";
import GoogleLoginButton from "./GoogleLoginButton";
import FaceLoginIcon from "./FaceLoginIcon";
import { FACE_FEATURES_ENABLED } from "@/config/features";

type FieldErrors = {
  fullName?: string;
  email?: string;
  phone?: string;
  password?: string;
  confirmPassword?: string;
};

type AuthMode = "login" | "register";
type LoginMethod = "password" | "face";
// Self-registration role choice. Empty string means "not yet role" (default).
type RegisterRole = "" | "staff" | "intern";

export default function LoginPage({
  onLogin,
}: {
  onLogin: (
    user: SessionUser,
    snapshot?: AttendanceSnapshot,
    remember?: boolean
  ) => void;
}) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [registerRole, setRegisterRole] = useState<RegisterRole>("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [mode, setMode] = useState<AuthMode>("login");
  const [loginMethod, setLoginMethod] = useState<LoginMethod>("password");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  // Email verification step shown after a successful registration.
  const [showVerification, setShowVerification] = useState(false);
  const [verifyEmail, setVerifyEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [resendLoading, setResendLoading] = useState(false);
  const { t } = useLanguage();

  // Prefill the identifier from the last "Remember me" session, if any.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("ann-attendance-session");
      if (!raw) return;
      const stored = JSON.parse(raw) as { user?: SessionUser };
      const saved = stored.user;
      if (!saved) return;
      if (saved.email) {
        setFullName(saved.email);
      } else if (saved.username) {
        setFullName(saved.username);
      }
      setRemember(window.localStorage.getItem(REMEMBER_KEY) === "1");
    } catch {
      // Ignore malformed cached session.
    }
  }, []);

  // Surface any error returned by the Telegram / Google login callback redirect.
  // Only predefined error codes are mapped to messages — arbitrary URL values
  // are never reflected into the page (prevents Reflected XSS). Unknown codes
  // (e.g. legacy human-sentence values from older callback versions) fall back
  // to a generic message so a failed social login is never silently ignored.
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const rawCode = params.get("telegramError") || params.get("googleError");
      if (!rawCode) return;
      const ERROR_MESSAGES: Record<string, string> = {
        invalid_credentials: "Invalid email or password.",
        session_expired: "Your session has expired.",
        unauthorized: "You are not authorized.",
        email_not_verified: "Please verify your email before logging in.",
        not_configured: "Social sign-in is not configured. Please sign in with your password.",
        verification_failed: "Telegram sign-in could not be verified. Please try again.",
        login_failed: "Telegram sign-in failed. Please try again.",
        account_blocked: "This account is no longer active. Please contact your administrator.",
      };
      setMessage(ERROR_MESSAGES[rawCode] || t("login.failedLogin"));
      // Strip the error params so a refresh doesn't re-show the stale error.
      params.delete("telegramError");
      params.delete("googleError");
      const cleanSearch = params.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ""}`,
      );
    } catch {
      // Ignore malformed URL.
    }
    // `t` is stable enough for this one-shot read on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Strong password policy regex (shared with backend)
  // Built with RegExp constructor to avoid JSX parsing issues with `<>` in the char class.
  const STRONG_PASSWORD_REGEX = new RegExp(
    `^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*[!@#$%^&*()_+\\-=\\[\\]{};':"\\\\|,.<>\\/?]).{8,}$`,
  );
  // Cambodian phone format: 09X XXX XXX or +855 9X XXX XXX
  const PHONE_REGEX = /^(\+855|0)[1-9]\d{7,8}$/;
  function cleanPhone(p: string) { return p.replace(/\s/g, ""); }

  // Format phone input as user types: 096 xxx xxx or +855 96 xxx xxx
  function formatPhoneInput(value: string): string {
    const cleaned = value.replace(/\s/g, "");
    // Handle +855 prefix
    if (cleaned.startsWith("+855")) {
      const rest = cleaned.slice(4);
      if (rest.length <= 2) return `+855 ${rest}`;
      if (rest.length <= 5) return `+855 ${rest.slice(0, 2)} ${rest.slice(2)}`;
      if (rest.length <= 8) return `+855 ${rest.slice(0, 2)} ${rest.slice(2, 5)} ${rest.slice(5)}`;
      return `+855 ${rest.slice(0, 2)} ${rest.slice(2, 5)} ${rest.slice(5, 8)}`;
    }
    // Handle 0 prefix (local format)
    if (cleaned.startsWith("0")) {
      const rest = cleaned.slice(1);
      if (rest.length <= 2) return `0${rest}`;
      if (rest.length <= 5) return `0${rest.slice(0, 2)} ${rest.slice(2)}`;
      if (rest.length <= 8) return `0${rest.slice(0, 2)} ${rest.slice(2, 5)} ${rest.slice(5)}`;
      return `0${rest.slice(0, 2)} ${rest.slice(2, 5)} ${rest.slice(5, 8)}`;
    }
    // If user starts typing without prefix, assume local format
    if (cleaned.length <= 2) return cleaned;
    if (cleaned.length <= 5) return `${cleaned.slice(0, 2)} ${cleaned.slice(2)}`;
    if (cleaned.length <= 8) return `${cleaned.slice(0, 2)} ${cleaned.slice(2, 5)} ${cleaned.slice(5)}`;
    return `${cleaned.slice(0, 2)} ${cleaned.slice(2, 5)} ${cleaned.slice(5, 8)}`;
  }

  function validate(): boolean {
    const newErrors: FieldErrors = {};

    // For login: single field accepts full name or email
    if (mode === "login") {
      if (!fullName.trim()) {
        newErrors.fullName = t("login.errFullNameRequired");
      }
    } else {
      // Register: fullName required
      if (!fullName.trim()) {
        newErrors.fullName = t("login.errFullNameRequiredRegister");
      } else if (fullName.trim().length < 2) {
        newErrors.fullName = t("login.errFullNameMin");
      } else if (!/^[\p{L}\s]+$/u.test(fullName.trim())) {
        newErrors.fullName = t("login.errFullNameLetters");
      }

      // Register: email required
      if (!email.trim()) {
        newErrors.email = t("login.errEmailRequired");
      } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        newErrors.email = t("login.errEmailInvalid");
      }
    }

    // Phone is required on registration only
    if (mode === "register" && !phone.trim()) {
      newErrors.phone = t("login.errPhoneRequired");
    } else if (mode === "register" && phone.trim() && !PHONE_REGEX.test(cleanPhone(phone))) {
      newErrors.phone = t("login.errPhoneInvalid");
    }

    if (!password.trim()) {
      newErrors.password = t("login.errPasswordRequired");
    } else if (!STRONG_PASSWORD_REGEX.test(password)) {
      newErrors.password = t("login.errPasswordStrong");
    }

    if (mode === "register") {
      if (!confirmPassword.trim()) {
        newErrors.confirmPassword = t("login.errConfirmRequired");
      } else if (password !== confirmPassword) {
        newErrors.confirmPassword = t("login.errConfirmMismatch");
      }
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }

  async function submitLogin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");

    if (!validate()) return;

    setLoading(true);
    try {
      const trimmed = fullName.trim();
      const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);

      const response = await fetch("/api/v1/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: mode,
          fullName: mode === "register" ? fullName.trim() : (isEmail ? "" : trimmed),
          email: mode === "register" ? (email.trim() || undefined) : (isEmail ? trimmed : undefined),
          phone: mode === "register" ? (phone.trim() || undefined) : undefined,
          // Role chosen during self-registration ("staff" | "intern"); empty -> not yet role.
          role: mode === "register" ? (registerRole || undefined) : undefined,
          password,
          confirmPassword: mode === "register" ? confirmPassword : undefined,
          remember: mode === "login" ? remember : undefined,
        }),
      });

      const text = await response.text();
      let payload: {
        message?: string;
        user?: SessionUser;
        snapshot?: AttendanceSnapshot;
        requiresVerification?: boolean;
        email?: string;
        verificationSent?: boolean;
      } = {};

      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        payload = { message: t("login.errServerResponse") };
      }

      // Registration now requires email verification before a session exists.
      if (mode === "register" && (response.ok || response.status === 201) && payload.requiresVerification) {
        setVerifyEmail(payload.email || email.trim());
        setOtp("");
        setShowVerification(true);
        setMessage(
          payload.verificationSent
            ? t("login.verifyCodeSent")
            : t("login.verifyCodeNotSent")
        );
        return;
      }

      // Login blocked because the email is not yet verified.
      if (payload.requiresVerification) {
        setVerifyEmail(payload.email || (isEmail ? trimmed : ""));
        setOtp("");
        setShowVerification(true);
        setMessage(payload.message || t("login.verifyCodeSent"));
        return;
      }

      if (!response.ok || !payload.user) {
        setMessage(
          payload.message ||
            (mode === "register" ? t("login.failedRegister") : t("login.failedLogin"))
        );
        return;
      }

      onLogin(payload.user, payload.snapshot, mode === "login" ? remember : undefined);
    } catch {
      setMessage(t("login.errNetwork"));
    } finally {
      setLoading(false);
    }
  }

  // Verify the email OTP and complete registration/login.
  async function submitVerification(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");

    if (!otp.trim()) {
      setMessage(t("login.errOtpRequired"));
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/v1/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify-email",
          email: verifyEmail.trim(),
          otp: otp.trim(),
          remember,
        }),
      });

      const text = await response.text();
      let payload: { message?: string; user?: SessionUser; snapshot?: AttendanceSnapshot } = {};
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        payload = { message: t("login.errServerResponse") };
      }

      if (!response.ok || !payload.user) {
        setMessage(payload.message || t("login.failedVerify"));
        return;
      }

      onLogin(payload.user, payload.snapshot, remember);
    } catch {
      setMessage(t("login.errNetwork"));
    } finally {
      setLoading(false);
    }
  }

  // Resend the verification code to the pending email address.
  async function resendVerification() {
    setMessage("");
    setResendLoading(true);
    try {
      const response = await fetch("/api/v1/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "resend-verification", email: verifyEmail.trim() }),
      });
      const text = await response.text();
      let payload: { message?: string } = {};
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        payload = { message: t("login.errServerResponse") };
      }
      setMessage(payload.message || t("login.verifyCodeResent"));
    } catch {
      setMessage(t("login.errNetwork"));
    } finally {
      setResendLoading(false);
    }
  }

  // Return from the verification step back to the login form.
  function cancelVerification() {
    setShowVerification(false);
    setOtp("");
    setMessage("");
    setMode("login");
  }

  // Handle face login success
  const handleFaceLoginSuccess = (redirectTo: string) => {
    if (typeof window !== "undefined") {
      window.location.href = redirectTo;
    }
  };

  // Switch back to password login
  const handleFaceLoginCancel = () => {
    setLoginMethod("password");
  };

  const brandStyles = {
    container: {
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      textAlign: "center",
      gap: "1rem",
    } as React.CSSProperties,
    image: {
      width: "100%",
      maxWidth: "260px",
      height: "auto",
      objectFit: "contain",
    } as React.CSSProperties,
    title: {
      fontSize: "1.25rem",
      fontWeight: 800,
      letterSpacing: "-0.02em",
      margin: 0,
      color: "#ffffff",
    } as React.CSSProperties,
    subtitle: {
      margin: 0,
      fontSize: "0.9rem",
      fontWeight: 500,
      color: "rgba(255, 255, 255, 0.85)",
      lineHeight: 1.6,
      letterSpacing: "0.01em",
    } as React.CSSProperties,
  };

  const fieldLabel = (required: boolean) => ({
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    fontSize: "0.78rem",
    fontWeight: 600,
    letterSpacing: "0.02em",
    color: "var(--ink-soft)",
    marginBottom: "0.35rem",
    marginTop: required ? "0.55rem" : "0",
  } as React.CSSProperties);

  const requiredStar = {
    color: "var(--academy)",
    fontSize: "0.78rem",
    fontWeight: 700,
    marginLeft: "0.15rem",
  } as React.CSSProperties;

  const inputBase = {
    width: "100%",
    minWidth: 0,
    border: "1.5px solid var(--line)",
    borderRadius: "12px",
    background: "var(--surface)",
    color: "var(--ink)",
    padding: "0.75rem 1rem",
    outline: "none",
    fontSize: "0.92rem",
    transition: "border-color 150ms ease, box-shadow 150ms ease, background 150ms ease",
  } as React.CSSProperties;

  const errorText = {
    color: "var(--academy)",
    fontSize: "0.78rem",
    marginTop: "0.35rem",
    lineHeight: 1.45,
  } as React.CSSProperties;

  const toggleContainer = {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "0.25rem",
    padding: "0.25rem",
    borderRadius: "12px",
    background: "var(--surface-2)",
    marginBottom: "1.25rem",
  } as React.CSSProperties;

  const toggleButton = (active: boolean) => ({
    minHeight: "2.5rem",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.5rem",
    borderRadius: "10px",
    border: "none",
    background: active ? "var(--company)" : "transparent",
    color: active ? "#ffffff" : "var(--muted)",
    fontSize: "0.85rem",
    fontWeight: 600,
    cursor: "pointer",
    transition: "background 150ms ease, color 150ms ease, box-shadow 150ms ease",
  } as React.CSSProperties);

  const primaryButton = (disabled: boolean) => ({
    minHeight: "2.85rem",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "0.5rem",
    width: "100%",
    borderRadius: "12px",
    border: "none",
    background: disabled ? "var(--line)" : "linear-gradient(135deg, #086444, #0a8a5a)",
    color: "#ffffff",
    fontSize: "0.95rem",
    fontWeight: 700,
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.55 : 1,
    transition: "transform 150ms ease, box-shadow 150ms ease, filter 150ms ease",
    boxShadow: disabled ? "none" : "0 4px 14px rgba(8, 100, 68, 0.3)",
  } as React.CSSProperties);

  const linkButton = {
    background: "none",
    border: "none",
    color: "var(--company)",
    cursor: "pointer",
    fontSize: "0.85rem",
    textDecoration: "none",
    padding: "0.5rem 0",
    fontWeight: 600,
    transition: "color 150ms ease",
  } as React.CSSProperties;

  const alertBox = (kind: "good" | "bad") => ({
    borderRadius: "12px",
    marginTop: "0.85rem",
    padding: "0.9rem 1rem",
    background: kind === "good" ? "var(--success-bg)" : "var(--danger-bg)",
    color: kind === "good" ? "var(--success)" : "var(--danger)",
    fontWeight: 500,
    fontSize: "0.88rem",
    border: kind === "good" ? "1px solid rgba(5, 150, 105, 0.3)" : "1px solid rgba(220, 38, 38, 0.3)",
  } as React.CSSProperties);

  const noteCard = {
    display: "grid",
    gap: "0.25rem",
    borderRadius: "14px",
    background: "var(--surface-2)",
    padding: "0.9rem 1rem",
    boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
    border: "1px solid var(--line-light)",
  } as React.CSSProperties;

  const noteTitle = {
    margin: 0,
    color: "var(--ink)",
    fontSize: "0.88rem",
    fontWeight: 600,
  } as React.CSSProperties;

  const noteText = {
    margin: 0,
    color: "var(--muted)",
    fontSize: "0.82rem",
    lineHeight: 1.55,
  } as React.CSSProperties;

  // Show face login component when selected.
  // Hidden by default (FACE_FEATURES_ENABLED=false) — kept, not deleted.
  // Set NEXT_PUBLIC_FACE_FEATURES_ENABLED=true to show it again.
  if (FACE_FEATURES_ENABLED && loginMethod === "face" && mode === "login") {
    return (
      <main className="login-shell">
        <Starfield />
        <section className="login-panel">
          <div className="login-brand" style={brandStyles.container}>
            <div style={{ alignSelf: "flex-end" }}>
              <LanguageToggleButton />
            </div>
            <Image
              src="/Law_Firm_Logo.png"
              alt="ANN & Associates Law Firm"
              width={320}
              height={66}
              style={brandStyles.image}
              priority
            />
            <div>
              <h1 style={brandStyles.title}>{t("login.brandTitle")}</h1>
              <p style={{ ...brandStyles.subtitle, fontSize: "0.9rem", fontWeight: 500 }}>{t("login.faceSubtitle")}</p>
            </div>
          </div>

          <div
            className="face-scan-modal"
            role="dialog"
            aria-modal="true"
            aria-label={t("login.scanFaceTitle")}
          >
            <button
              type="button"
              className="face-scan-backdrop"
              onClick={handleFaceLoginCancel}
              aria-label="Close face scan"
            />
            <div className="face-scan-dialog">
              <div className="face-scan-header">
                <div className="face-scan-header-icon">
                  <ScanFace size={24} />
                </div>
                <div className="face-scan-header-text">
                  <h2 className="face-scan-header-title">{t("login.scanFaceTitle")}</h2>
                  <p className="face-scan-header-sub">{t("login.secureFaceLogin")}</p>
                </div>
                <button
                  type="button"
                  onClick={handleFaceLoginCancel}
                  aria-label="Close face scan"
                  className="face-scan-close"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="face-scan-body">
                <FaceLogin
                  onSuccess={handleFaceLoginSuccess}
                  onCancel={handleFaceLoginCancel}
                />
              </div>
            </div>
          </div>
        </section>
      </main>
    );
  }

  // Email verification step (after registration or blocked login).
  if (showVerification) {
    return (
      <main className="login-shell">
        <Starfield />
        <section className="login-panel">
          <div className="login-brand" style={brandStyles.container}>
            <div style={{ alignSelf: "flex-end" }}>
              <LanguageToggleButton />
            </div>
            <Image
              src="/Law_Firm_Logo.png"
              alt="ANN & Associates Law Firm"
              width={320}
              height={66}
              style={brandStyles.image}
              priority
            />
            <div>
              <h1 style={brandStyles.title}>{t("login.verifyTitle")}</h1>
              <p style={{ ...brandStyles.subtitle, fontSize: "0.9rem", fontWeight: 500 }}>{t("login.verifySubtitle")}</p>
            </div>
          </div>

          <form className="login-form-inner" onSubmit={submitVerification} noValidate>
            <div className="field">
              <label htmlFor="verify-email" style={fieldLabel(false)}>
                {t("login.email")}
              </label>
              <input
                id="verify-email"
                type="email"
                value={verifyEmail}
                readOnly
                style={{ ...inputBase, background: "var(--surface-2)", color: "var(--muted)" }}
              />
            </div>

            <div className="field">
              <label htmlFor="verify-otp" style={fieldLabel(true)}>
                {t("login.verificationCode")} <span style={requiredStar}>*</span>
              </label>
              <input
                id="verify-otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={otp}
                onChange={(e) => {
                  setOtp(e.target.value);
                  setMessage("");
                }}
                placeholder={t("login.phVerificationCode")}
                style={{
                  ...inputBase,
                  letterSpacing: "0.35em",
                  textAlign: "center",
                  fontSize: "1.15rem",
                  fontWeight: 600,
                  borderColor: errors.fullName ? "var(--academy)" : undefined,
                }}
              />
            </div>

            <button className="btn" type="submit" disabled={loading} style={primaryButton(loading)}>
              {loading ? t("login.verifying") : t("login.verifyButton")}
            </button>

            {message && <div style={alertBox("bad")}>{message}</div>}

            <div style={{ marginTop: "1rem", textAlign: "center" }}>
              <button
                type="button"
                onClick={resendVerification}
                disabled={resendLoading}
                style={{ ...linkButton, opacity: resendLoading ? 0.6 : 1 }}
              >
                {resendLoading ? t("login.resending") : t("login.resendCode")}
              </button>
            </div>
            <div style={{ marginTop: "0.5rem", textAlign: "center" }}>
              <button type="button" onClick={cancelVerification} style={linkButton}>
                {t("login.backToLogin")}
              </button>
            </div>
          </form>
        </section>
      </main>
    );
  }

  return (
      <main className="login-shell">
        <Starfield />
        <section className="login-panel">
        <div className="login-brand" style={brandStyles.container}>
          <div style={{ alignSelf: "flex-end" }}>
            <LanguageToggleButton />
          </div>
          <Image
            src="/Law_Firm_Logo.png"
            alt="ANN & Associates Law Firm"
            width={320}
            height={66}
            style={brandStyles.image}
            priority
          />
          <div>
            <h1 style={brandStyles.title}>{t("login.brandTitle")}</h1>
            <p style={{ ...brandStyles.subtitle, fontSize: "0.9rem", fontWeight: 500 }}>
              {mode === "register"
                ? t("login.subtitleRegister")
                : t("login.subtitleLogin")}
            </p>
          </div>
        </div>

        <div className="login-form">
          {/* Login method toggle for login mode — hidden by default with face features */}
          {FACE_FEATURES_ENABLED && mode === "login" && (
            <div style={toggleContainer}>
              <button
                type="button"
                onClick={() => setLoginMethod("password")}
                className={loginMethod === "password" ? "btn" : "btn secondary"}
                style={toggleButton(loginMethod === "password")}
              >
                <LogIn size={16} style={{ marginRight: "0.5rem" }} />
                {t("login.methodPassword")}
              </button>
              <button
                type="button"
                onClick={() => setLoginMethod("face")}
                className={loginMethod === "face" ? "btn" : "btn secondary"}
                style={toggleButton(loginMethod === "face")}
              >
                <UserPlus size={16} style={{ marginRight: "0.5rem" }} />
                {t("login.methodFace")}
              </button>
            </div>
          )}

          <form className="login-form-inner" onSubmit={submitLogin} noValidate>
            {/* Mode toggle (login / register) */}
            <div style={toggleContainer}>
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setMessage("");
                  setErrors({});
                  setConfirmPassword("");
                }}
                className={mode === "login" ? "btn" : "btn secondary"}
                style={toggleButton(mode === "login")}
              >
                <LogIn size={16} />
                {t("login.tabSignIn")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setMessage("");
                  setErrors({});
                  setConfirmPassword("");
                }}
                className={mode === "register" ? "btn" : "btn secondary"}
                style={toggleButton(mode === "register")}
              >
                <UserPlus size={16} />
                {t("login.tabCreateAccount")}
              </button>
            </div>

            {/* Full Name or Email */}
            <div className="field">
              <label htmlFor="login-fullname" style={fieldLabel(true)}>
                {mode === "login" ? t("login.fullNameOrEmail") : t("login.fullName")}
                <span style={requiredStar}>*</span>
              </label>
              <input
                id="login-fullname"
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  setErrors((prev) => ({ ...prev, fullName: undefined }));
                }}
                autoComplete={mode === "login" ? "username" : "name"}
                placeholder={mode === "login" ? t("login.phFullNameOrEmail") : t("login.phFullName")}
                style={{
                  ...inputBase,
                  borderColor: errors.fullName ? "var(--academy)" : undefined,
                }}
              />
              {errors.fullName && (
                <p style={errorText}>{errors.fullName}</p>
              )}
            </div>

            {mode === "register" && (
              <div className="field">
                <label htmlFor="register-email" style={fieldLabel(true)}>
                  {t("login.email")} <span style={requiredStar}>*</span>
                </label>
                <input
                  id="register-email"
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setErrors((prev) => ({ ...prev, email: undefined }));
                  }}
                  autoComplete="email"
                  placeholder="you@example.com"
                  style={{
                    ...inputBase,
                    borderColor: errors.email ? "var(--academy)" : undefined,
                  }}
                />
                {errors.email && (
                  <p style={errorText}>{errors.email}</p>
                )}
              </div>
            )}

            {/* Password */}
            <div className="field">
              <label htmlFor="login-password" style={fieldLabel(true)}>
                {t("login.password")} <span style={requiredStar}>*</span>
              </label>
              <div style={{ position: "relative" }}>
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  placeholder={password ? "" : t("login.phPassword")}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setErrors((prev) => ({ ...prev, password: undefined }));
                  }}
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  style={{
                    ...inputBase,
                    borderColor: errors.password ? "var(--academy)" : undefined,
                    paddingRight: "2.75rem",
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  style={{
                    position: "absolute",
                    right: "0.6rem",
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                    color: "var(--muted)",
                    padding: "0.25rem",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    lineHeight: 0,
                  }}
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {errors.password && (
                <p style={errorText}>{errors.password}</p>
              )}
            </div>

            {mode === "login" && (
              <label
                htmlFor="login-remember"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.5rem",
                  fontSize: "0.85rem",
                  fontWeight: 500,
                  color: "var(--ink-soft)",
                  cursor: "pointer",
                  userSelect: "none",
                }}
              >
                <input
                  id="login-remember"
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  style={{
                    width: "1.1rem",
                    height: "1.1rem",
                    accentColor: "var(--company)",
                    cursor: "pointer",
                    marginTop: "0.8rem",
                    marginBottom: "0.8rem",
                    flexShrink: 0,
                  }}
                />
                {t("login.rememberMe")}
              </label>
            )}

            {mode === "register" && (
              <>
                <div className="field">
                  <label htmlFor="register-confirm-password" style={fieldLabel(true)}>
                    {t("login.confirmPassword")} <span style={requiredStar}>*</span>
                  </label>
                  <input
                    id="register-confirm-password"
                    type={showPassword ? "text" : "password"}
                    value={confirmPassword}
                    placeholder={password ? "" : t("login.phConfirmPassword")}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      setErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                    }}
                    autoComplete="new-password"
                    style={{
                      ...inputBase,
                      borderColor: errors.confirmPassword ? "var(--academy)" : undefined,
                    }}
                  />
                  {errors.confirmPassword && (
                    <p style={errorText}>{errors.confirmPassword}</p>
                  )}
                </div>
                {/* Phone (registration only) */}
                <div className="field">
                  <label htmlFor="register-phone" style={fieldLabel(true)}>
                    {t("login.phoneNumber")} <span style={requiredStar}>*</span>
                  </label>
                  <input
                    id="register-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => {
                      const formatted = formatPhoneInput(e.target.value);
                      setPhone(formatted);
                      setErrors((prev) => ({ ...prev, phone: undefined }));
                    }}
                    onBlur={(e) => {
                      // Validate on blur and show error if invalid
                      const cleaned = cleanPhone(e.target.value);
                      if (cleaned && !PHONE_REGEX.test(cleaned)) {
                        setErrors((prev) => ({ ...prev, phone: t("login.errPhoneInvalid") }));
                      }
                    }}
                    autoComplete="tel"
                    placeholder="096 xxx xxx"
                    style={{
                      ...inputBase,
                      borderColor: errors.phone ? "var(--academy)" : undefined,
                    }}
                    maxLength={14}
                    inputMode="tel"
                  />
                  {errors.phone && (
                    <p style={errorText}>{errors.phone}</p>
                  )}
                  <p style={{ ...noteText, marginTop: "0.35rem", fontSize: "0.75rem" }}>
                    {t("login.phoneFormatHint")}
                  </p>
                </div>
                {/* Role (registration only) — optional; defaults to Not yet role */}
                <div className="field">
                  <label htmlFor="register-role" style={fieldLabel(false)}>
                    {t("login.roleLabel")}
                  </label>
                  <select
                    id="register-role"
                    value={registerRole}
                    onChange={(e) => setRegisterRole(e.target.value as RegisterRole)}
                    style={{
                      ...inputBase,
                      cursor: "pointer",
                    }}
                  >
                    <option value="">{t("login.roleDefault")}</option>
                    <option value="staff">{t("login.roleStaff")}</option>
                    <option value="intern">{t("login.roleIntern")}</option>
                  </select>
                  <p style={{ ...noteText, marginTop: "0.35rem", fontSize: "0.75rem" }}>
                    {t("login.roleHint")}
                  </p>
                </div>
              </>
            )}

            <button className="btn" type="submit" disabled={loading} style={primaryButton(loading)}>
              {loading && <span className="dept-btn-spinner" aria-hidden="true" />}
              {mode === "login" ? <LogIn size={18} /> : <UserPlus size={18} />}
              {loading
                ? (mode === "register" ? t("login.creatingAccount") : t("login.signingIn"))
                : (mode === "register" ? t("login.tabCreateAccount") : t("login.tabSignIn"))}
            </button>

            {message && <div style={alertBox("bad")}>{message}</div>}

            {mode === "login" && (
              <div style={{ marginTop: "1rem", textAlign: "center" }}>
                <button
                  type="button"
                  onClick={() => {
                    if (typeof window !== "undefined") {
                      window.location.href = "/forgot-password";
                    }
                  }}
                  style={linkButton}
                >
                  {t("login.forgotPassword")}
                </button>
              </div>
            )}
          </form>

          <div style={{ marginTop: "1.25rem" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.85rem",
                color: "var(--muted-light)",
                fontSize: "0.72rem",
                fontWeight: 700,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                margin: "0 0 1rem",
              }}
            >
              <span style={{ flex: 1, height: "1px", background: "var(--line)" }} />
              {t("login.orDivider")}
              <span style={{ flex: 1, height: "1px", background: "var(--line)" }} />
            </div>
            <TelegramLoginButton mode={mode} role={registerRole} />
            <div style={{ marginTop: "0.85rem" }}>
              <GoogleLoginButton mode={mode} role={registerRole} />
            </div>
          </div>

          <div style={noteCard}>
            <p style={noteTitle}>{t("login.accountRulesTitle")}</p>
            <p style={noteText}>
              {t("login.accountRulesText")}
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}

