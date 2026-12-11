"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LockKeyhole,
  Mail,
  MailCheck,
  ShieldCheck,
  X,
} from "lucide-react";
import Starfield from "@/components/effects/Starfield";
import { LanguageToggleButton } from "@/components/layout/language-toggle";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import "./forgot-password.css";

type Step = "email" | "otp" | "password" | "success";

const STEP_ORDER: Step[] = ["email", "otp", "password", "success"];

const STEP_META: { id: Step; labelKey: TranslationKey; descKey: TranslationKey }[] = [
  { id: "email", labelKey: "forgot.stepEmail", descKey: "forgot.stepEmailDesc" },
  { id: "otp", labelKey: "forgot.stepOtp", descKey: "forgot.stepOtpDesc" },
  { id: "password", labelKey: "forgot.stepPassword", descKey: "forgot.stepPasswordDesc" },
];

const STEP_COPY: Record<Step, { titleKey: TranslationKey; subKey: TranslationKey }> = {
  email: { titleKey: "forgot.emailTitle", subKey: "forgot.emailSub" },
  otp: { titleKey: "forgot.otpTitle", subKey: "forgot.otpSub" },
  password: { titleKey: "forgot.newPasswordTitle", subKey: "forgot.newPasswordSub" },
  success: { titleKey: "forgot.successTitle", subKey: "forgot.successText" },
};

// Strong password policy regex (shared with backend)
const STRONG_PASSWORD_REGEX =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]).{8,}$/;

export default function ForgotPasswordPage() {
  const router = useRouter();
  const { t } = useLanguage();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [resetToken, setResetToken] = useState("");
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [loading, setLoading] = useState(false);

  function setMsg(text: string, bad: boolean) {
    setMessage(text ? { text, bad } : null);
  }

  const passwordRules = [
    { label: t("forgot.ruleLength"), ok: newPassword.length >= 8 },
    { label: t("forgot.ruleUpper"), ok: /[A-Z]/.test(newPassword) },
    { label: t("forgot.ruleLower"), ok: /[a-z]/.test(newPassword) },
    { label: t("forgot.ruleNumber"), ok: /\d/.test(newPassword) },
    { label: t("forgot.ruleSpecial"), ok: /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(newPassword) },
  ];
  const rulesPassed = passwordRules.filter((r) => r.ok).length;
  const strengthLabel =
    rulesPassed === 0
      ? t("forgot.strengthTooWeak")
      : rulesPassed <= 2
        ? t("forgot.strengthWeak")
        : rulesPassed === 4
          ? t("forgot.strengthGood")
          : t("forgot.strengthStrong");
  const passwordsMatch = newPassword === confirmPassword;
  const currentStepIndex = STEP_ORDER.indexOf(step);

  async function handleSendOtp(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMsg("", false);
    const emailTrim = email.trim();
    if (!emailTrim) {
      setMsg(t("login.errEmailRequired"), true);
      setLoading(false);
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrim)) {
      setMsg(t("login.errEmailInvalid"), true);
      setLoading(false);
      return;
    }
    try {
      const response = await fetch("/api/v1/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "forgot-password", email: emailTrim }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setMsg(payload.message || t("forgot.failedSend"), true);
        setLoading(false);
        return;
      }
      setStep("otp");
      setMsg(t("forgot.codeSent"), false);
    } catch {
      setMsg(t("login.errNetwork"), true);
    } finally {
      setLoading(false);
    }
  }
  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMsg("", false);
    const otpTrim = otp.trim();
    if (!otpTrim) {
      setMsg(t("login.errOtpRequired"), true);
      setLoading(false);
      return;
    }
    if (!/^\d{6}$/.test(otpTrim)) {
      setMsg(t("forgot.errOtpInvalid"), true);
      setLoading(false);
      return;
    }
    try {
      const response = await fetch("/api/v1/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify-otp", email: email.trim(), otp: otpTrim }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setMsg(payload.message || t("forgot.failedVerify"), true);
        setLoading(false);
        return;
      }
      setResetToken(payload.resetToken || "");
      setStep("password");
      setMsg(t("forgot.codeVerified"), false);
    } catch {
      setMsg(t("login.errNetwork"), true);
    } finally {
      setLoading(false);
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMsg("", false);
    const pwd = newPassword.trim();
    const confirm = confirmPassword.trim();
    if (!pwd || !confirm) {
      setMsg(t("forgot.errFillBoth"), true);
      setLoading(false);
      return;
    }
    if (!STRONG_PASSWORD_REGEX.test(pwd)) {
      setMsg(t("login.errPasswordStrong"), true);
      setLoading(false);
      return;
    }
    if (pwd !== confirm) {
      setMsg(t("login.errConfirmMismatch"), true);
      setLoading(false);
      return;
    }
    try {
      const response = await fetch("/api/v1/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset-password", resetToken, newPassword: pwd }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setMsg(payload.message || t("forgot.failedReset"), true);
        setLoading(false);
        return;
      }
      setStep("success");
      setMsg(t("forgot.resetSuccess"), false);
    } catch {
      setMsg(t("login.errNetwork"), true);
    } finally {
      setLoading(false);
    }
  }

  function goBack() {
    if (step === "otp") {
      setStep("email");
      setMsg("", false);
    } else if (step === "password") {
      setStep("otp");
      setMsg("", false);
    } else {
      router.replace("/login");
    }
  }

  const copy = STEP_COPY[step];
  const isError = Boolean(message?.bad);
  return (
    <main className="login-shell">
      <Starfield />
      <section className="login-panel forgot-panel" aria-label={t("forgot.panelLabel")}>
        {/* Brand panel */}
        <div className="login-brand forgot-brand">
          <div className="forgot-brand-top">
            <div className="forgot-brand-head">
              <Image
                src="/Law_Firm_Logo.png"
                alt={t("forgot.logoAlt")}
                width={320}
                height={66}
                className="forgot-logo"
                priority
              />
              <LanguageToggleButton />
            </div>
            <div>
              <p className="forgot-eyebrow">{t("forgot.eyebrow")}</p>
              <h1 className="forgot-brand-title">{t("forgot.brandTitle")}</h1>
              <p className="forgot-brand-sub">{t("forgot.brandSub")}</p>
            </div>
            <ol className="forgot-steps" aria-label={t("forgot.progressLabel")}>
              {STEP_META.map((meta, index) => {
                const state =
                  step === "success" || index < currentStepIndex
                    ? "is-done"
                    : index === currentStepIndex
                      ? "is-active"
                      : "";
                return (
                  <li key={meta.id} className={`forgot-step ${state}`} aria-current={state === "is-active" ? "step" : undefined}>
                    <span className="forgot-step-dot" aria-hidden="true">
                      {state === "is-done" ? <Check size={14} strokeWidth={3} /> : index + 1}
                    </span>
                    <span className="forgot-step-copy">
                      <span className="forgot-step-label">{t(meta.labelKey)}</span>
                      <span className="forgot-step-desc">{t(meta.descKey)}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
          <div className="forgot-brand-note">
            <ShieldCheck size={18} />
            <p>{t("forgot.securityNote")}</p>
          </div>
        </div>

        {/* Form panel */}
        <div className="forgot-form-wrap">
          {step !== "success" && (
            <button type="button" className="forgot-back" onClick={goBack}>
              <ArrowLeft size={16} />
              {step === "email" ? t("login.backToLogin") : t("forgot.back")}
            </button>
          )}

          {step !== "success" ? (
            <>
              <div className="forgot-form-head">
                <h2 className="forgot-form-title">{t(copy.titleKey)}</h2>
                <p className="forgot-form-sub">
                  {step === "otp" && email.trim()
                    ? t("forgot.otpSub").replace("{email}", email.trim())
                    : t(copy.subKey)}
                </p>
              </div>
              {step === "email" && (
                <form className="forgot-form" onSubmit={handleSendOtp} noValidate>
                  <div className="forgot-field">
                    <label htmlFor="forgot-email" className="forgot-field-label">
                      {t("login.email")} <span className="forgot-required">*</span>
                    </label>
                    <div className="forgot-input-wrap">
                      <span className="forgot-input-icon" aria-hidden="true"><Mail size={18} /></span>
                      <input
                        id="forgot-email"
                        className={`forgot-input${isError ? " is-error" : ""}`}
                        type="email"
                        value={email}
                        onChange={(e) => { setEmail(e.target.value); if (message?.bad) setMsg("", false); }}
                        autoComplete="email"
                        placeholder="you@example.com"
                        autoFocus
                        aria-invalid={isError || undefined}
                        aria-describedby="forgot-email-hint"
                      />
                    </div>
                    <p id="forgot-email-hint" className="forgot-hint">
                      {t("forgot.emailHint")}
                    </p>
                  </div>
                  <button className="btn forgot-submit" type="submit" disabled={loading}>
                    {loading ? <span className="forgot-spinner" aria-hidden="true" /> : <MailCheck size={18} />}
                    {loading ? t("forgot.sendingCode") : t("forgot.sendCode")}
                    {!loading && <ArrowRight size={18} />}
                  </button>
                </form>
              )}

              {step === "otp" && (
                <form className="forgot-form" onSubmit={handleVerifyOtp} noValidate>
                  <div className="forgot-field">
                    <label htmlFor="forgot-otp" className="forgot-field-label">
                      {t("login.verificationCode")} <span className="forgot-required">*</span>
                    </label>
                    <div className="forgot-input-wrap">
                      <input
                        id="forgot-otp"
                        className={`forgot-input forgot-input--otp${isError ? " is-error" : ""}`}
                        type="text"
                        inputMode="numeric"
                        value={otp}
                        onChange={(e) => { setOtp(e.target.value.replace(/\D/g, "").slice(0, 6)); if (message?.bad) setMsg("", false); }}
                        autoComplete="one-time-code"
                        placeholder="000000"
                        maxLength={6}
                        autoFocus
                        aria-invalid={isError || undefined}
                        aria-describedby="forgot-otp-hint"
                      />
                    </div>
                    <p id="forgot-otp-hint" className="forgot-hint">
                      {t("forgot.otpHint")}
                    </p>
                  </div>
                  <button className="btn forgot-submit" type="submit" disabled={loading}>
                    {loading ? <span className="forgot-spinner" aria-hidden="true" /> : <KeyRound size={18} />}
                    {loading ? t("forgot.verifying") : t("forgot.verifyCode")}
                    {!loading && <ArrowRight size={18} />}
                  </button>
                  <p className="forgot-resend">
                    {t("forgot.didntReceive")}
                    <button type="button" className="forgot-text-action" onClick={handleSendOtp} disabled={loading}>
                      {t("login.resendCode")}
                    </button>
                  </p>
                </form>
              )}
              {step === "password" && (
                <form className="forgot-form" onSubmit={handleResetPassword} noValidate>
                  <div className="forgot-field">
                    <label htmlFor="forgot-new-password" className="forgot-field-label">
                      {t("forgot.newPasswordLabel")} <span className="forgot-required">*</span>
                    </label>
                    <div className="forgot-input-wrap">
                      <span className="forgot-input-icon" aria-hidden="true"><Lock size={18} /></span>
                      <input
                        id="forgot-new-password"
                        className={`forgot-input${isError ? " is-error" : ""}`}
                        type={showNewPassword ? "text" : "password"}
                        value={newPassword}
                        onChange={(e) => { setNewPassword(e.target.value); if (message?.bad) setMsg("", false); }}
                        autoComplete="new-password"
                        placeholder={t("forgot.phNewPassword")}
                        autoFocus
                        aria-invalid={isError || undefined}
                        aria-describedby="forgot-password-rules"
                      />
                      <button
                        type="button"
                        className="forgot-eye"
                        onClick={() => setShowNewPassword(!showNewPassword)}
                        aria-label={showNewPassword ? t("forgot.hideNewPassword") : t("forgot.showNewPassword")}
                        tabIndex={-1}
                      >
                        {showNewPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                  </div>

                  <div className="forgot-strength" id="forgot-password-rules">
                    <div className="forgot-strength-bar" aria-hidden="true">
                      {[0, 1, 2, 3].map((i) => (
                        <span key={i} className={rulesPassed > i ? "is-on" : ""} />
                      ))}
                    </div>
                    <p className="forgot-strength-label">
                      {t("forgot.strength")}: <strong>{newPassword ? strengthLabel : "—"}</strong>
                    </p>
                    <ul className="forgot-rules">
                      {passwordRules.map((rule) => (
                        <li key={rule.label} className={`forgot-rule${rule.ok ? " is-ok" : ""}`}>
                          {rule.ok ? <Check size={14} strokeWidth={3} /> : <X size={14} />}
                          {rule.label}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="forgot-field">
                    <label htmlFor="forgot-confirm-password" className="forgot-field-label">
                      {t("forgot.confirmLabel")} <span className="forgot-required">*</span>
                    </label>
                    <div className="forgot-input-wrap">
                      <span className="forgot-input-icon" aria-hidden="true"><LockKeyhole size={18} /></span>
                      <input
                        id="forgot-confirm-password"
                        className={`forgot-input${confirmPassword && !passwordsMatch ? " is-error" : ""}`}
                        type={showConfirmPassword ? "text" : "password"}
                        value={confirmPassword}
                        onChange={(e) => { setConfirmPassword(e.target.value); if (message?.bad) setMsg("", false); }}
                        autoComplete="new-password"
                        placeholder={t("forgot.phConfirm")}
                        aria-invalid={confirmPassword && !passwordsMatch ? true : undefined}
                        aria-describedby="forgot-match"
                      />
                      <button
                        type="button"
                        className="forgot-eye"
                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                        aria-label={showConfirmPassword ? t("forgot.hideConfirmPassword") : t("forgot.showConfirmPassword")}
                        tabIndex={-1}
                      >
                        {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                      </button>
                    </div>
                    {confirmPassword && (
                      <p id="forgot-match" className={`forgot-match ${passwordsMatch ? "is-ok" : "is-bad"}`} role="status">
                        {passwordsMatch ? <Check size={15} strokeWidth={3} /> : <X size={15} />}
                        {passwordsMatch ? t("forgot.matchOk") : t("forgot.matchBad")}
                      </p>
                    )}
                  </div>

                  <button
                    className="btn forgot-submit"
                    type="submit"
                    disabled={loading || !newPassword || !confirmPassword || !passwordsMatch || rulesPassed < passwordRules.length}
                  >
                    {loading ? <span className="forgot-spinner" aria-hidden="true" /> : <Lock size={18} />}
                    {loading ? t("forgot.resetting") : t("forgot.resetPassword")}
                  </button>
                </form>
              )}
              {message && (
                <div className={`forgot-alert${message.bad ? " is-bad" : ""}`} role={message.bad ? "alert" : "status"}>
                  {message.bad ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
                  <span>{message.text}</span>
                </div>
              )}

              <div className="forgot-footer">
                <button
                  type="button"
                  className="forgot-text-action"
                  onClick={() => router.replace("/login")}
                >
                  <ArrowLeft size={16} />
                  {t("login.backToLogin")}
                </button>
              </div>
            </>
          ) : (
            <div className="forgot-success">
              <div className="forgot-success-icon" aria-hidden="true">
                <CheckCircle2 size={38} />
              </div>
              <h2 className="forgot-success-title">{t("forgot.successTitle")}</h2>
              <p className="forgot-success-text">{t("forgot.successText")}</p>
              <button
                type="button"
                className="btn forgot-submit"
                onClick={() => router.replace("/login")}
              >
                {t("forgot.goToLogin")}
                <ArrowRight size={18} />
              </button>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
