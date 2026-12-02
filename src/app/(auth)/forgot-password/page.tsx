"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle, Eye, EyeOff } from "lucide-react";

type Step = "email" | "otp" | "password" | "success";

export default function ForgotPasswordPage() {
  const router = useRouter();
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

  // Strong password policy regex (shared with backend)
  const STRONG_PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]).{8,}$/;

  function setMsg(text: string, bad: boolean) {
    setMessage({ text, bad });
  }

  async function handleSendOtp(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setMsg("", false);

    const emailTrim = email.trim();
    if (!emailTrim) {
      setMsg("Email is required.", true);
      setLoading(false);
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrim)) {
      setMsg("Enter a valid email address.", true);
      setLoading(false);
      return;
    }

    try {
      const response = await fetch("/api/v1/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "forgot-password",
          email: emailTrim,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setMsg(payload.message || "Failed to send reset code.", true);
        setLoading(false);
        return;
      }
      setStep("otp");
      setMsg("A reset code has been sent to your email.", false);
    } catch {
      setMsg("Network error. Please try again.", true);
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
      setMsg("OTP code is required.", true);
      setLoading(false);
      return;
    }
    if (!/^\d{6}$/.test(otpTrim)) {
      setMsg("Please enter a valid 6-digit code.", true);
      setLoading(false);
      return;
    }

    try {
      const response = await fetch("/api/v1/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify-otp",
          email: email.trim(),
          otp: otpTrim,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setMsg(payload.message || "Invalid or expired code.", true);
        setLoading(false);
        return;
      }
      setResetToken(payload.resetToken || "");
      setStep("password");
      setMsg("Code verified. Please enter your new password.", false);
    } catch {
      setMsg("Network error. Please try again.", true);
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
      setMsg("Please fill in both password fields.", true);
      setLoading(false);
      return;
    }
    if (!STRONG_PASSWORD_REGEX.test(pwd)) {
      setMsg("Password must be at least 8 characters with uppercase, lowercase, number, and special character.", true);
      setLoading(false);
      return;
    }
    if (pwd !== confirm) {
      setMsg("Passwords do not match.", true);
      setLoading(false);
      return;
    }

    try {
      const response = await fetch("/api/v1/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reset-password",
          resetToken,
          newPassword: pwd,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setMsg(payload.message || "Failed to reset password.", true);
        setLoading(false);
        return;
      }
      setStep("success");
      setMsg("Password reset successfully!", false);
    } catch {
      setMsg("Network error. Please try again.", true);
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

  return (
    <main className="login-shell">
      <section className="login-panel">
        <div
          className="login-brand"
          style={{
            flexDirection: "column",
            alignItems: "center",
            textAlign: "center",
            gap: "1rem",
          }}
        >
          <h1 className="page-title" style={{ fontSize: "1.2rem" }}>
            Forgot Password
          </h1>
          <p className="page-subtitle">
            Reset your password using a one-time code sent to your email.
          </p>
        </div>

        <form className="login-form" noValidate>
          {/* Step 1: Email input */}
          {step === "email" && (
            <>
              <div className="field">
                <label htmlFor="forgot-email">
                  Email Address <span style={{ color: "var(--academy)" }}>*</span>
                </label>
                <input
                  id="forgot-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  placeholder="you@example.com"
                  style={{ borderColor: message?.bad ? "var(--academy)" : undefined }}
                />
              </div>
              <button
                className="btn"
                type="submit"
                onClick={handleSendOtp}
                disabled={loading}
              >
                {loading ? "Sending..." : "Send Reset Code"}
              </button>
            </>
          )}

          {/* Step 2: OTP input */}
          {step === "otp" && (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "1rem" }}>
                <button
                  type="button"
                  onClick={goBack}
                  style={{
                    background: "none", border: "none", color: "var(--muted)",
                    cursor: "pointer", fontSize: "0.85rem", display: "flex", alignItems: "center", gap: "0.25rem",
                  }}
                >
                  <ArrowLeft size={16} /> Back
                </button>
              </div>
              <div className="field">
                <label htmlFor="forgot-otp">
                  Verification Code <span style={{ color: "var(--academy)" }}>*</span>
                </label>
                <input
                  id="forgot-otp"
                  type="text"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  autoComplete="one-time-code"
                  placeholder="000000"
                  maxLength={6}
                  style={{ borderColor: message?.bad ? "var(--academy)" : undefined }}
                />
                <p style={{ fontSize: "0.78rem", color: "var(--muted)", marginTop: "0.2rem" }}>
                  Check your email for the 6-digit code
                </p>
              </div>
              <button
                className="btn"
                type="submit"
                onClick={handleVerifyOtp}
                disabled={loading}
              >
                {loading ? "Verifying..." : "Verify Code"}
              </button>
            </>
          )}

          {/* Step 3: New password input */}
          {step === "password" && (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "1rem" }}>
                <button
                  type="button"
                  onClick={goBack}
                  style={{
                    background: "none", border: "none", color: "var(--muted)",
                    cursor: "pointer", fontSize: "0.85rem", display: "flex", alignItems: "center", gap: "0.25rem",
                  }}
                >
                  <ArrowLeft size={16} /> Back
                </button>
              </div>
              <div className="field">
                <label htmlFor="forgot-new-password">
                  New Password <span style={{ color: "var(--academy)" }}>*</span>
                </label>
                <div style={{ position: "relative" }}>
                  <input
                    id="forgot-new-password"
                    type={showNewPassword ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder="••••••••"
                    style={{
                      borderColor: message?.bad ? "var(--academy)" : undefined,
                      paddingRight: "2.5rem",
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    style={{
                      position: "absolute",
                      right: "0.5rem",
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
                    }}
                    tabIndex={-1}
                  >
                    {showNewPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
              <div className="field" style={{ marginTop: "0.6rem" }}>
                <label htmlFor="forgot-confirm-password">
                  Confirm Password <span style={{ color: "var(--academy)" }}>*</span>
                </label>
                <div style={{ position: "relative" }}>
                  <input
                    id="forgot-confirm-password"
                    type={showConfirmPassword ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder="••••••••"
                    style={{
                      borderColor: message?.bad ? "var(--academy)" : undefined,
                      paddingRight: "2.5rem",
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    style={{
                      position: "absolute",
                      right: "0.5rem",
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
                    }}
                    tabIndex={-1}
                  >
                    {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
              {newPassword && confirmPassword && (
                <p style={{
                  fontSize: "0.78rem", marginTop: "0.3rem",
                  color: newPassword === confirmPassword ? "var(--success)" : "var(--danger)",
                  fontWeight: 500,
                }}>
                  {newPassword === confirmPassword ? "Passwords match" : "Passwords do not match"}
                </p>
              )}
              <button
                className="btn"
                type="submit"
                onClick={handleResetPassword}
                disabled={loading || !newPassword || !confirmPassword || newPassword !== confirmPassword}
              >
                {loading ? "Resetting..." : "Reset Password"}
              </button>
            </>
          )}

          {/* Step 4: Success */}
          {step === "success" && (
            <>
              <div style={{ textAlign: "center", padding: "2rem 0" }}>
                <div style={{
                  width: 60, height: 60, borderRadius: "50%",
                  background: "var(--success)", display: "flex", alignItems: "center",
                  justifyContent: "center", margin: "0 auto 1rem",
                }}>
                  <CheckCircle size={32} style={{ color: "#fff" }} />
                </div>
                <h2 style={{ color: "var(--text)", margin: "0 0 0.5rem" }}>Password Reset Successful</h2>
                <p style={{ color: "var(--muted)", fontSize: "0.9rem" }}>
                  Your password has been reset. You can now login with your new password.
                </p>
                <button
                  type="button"
                  onClick={() => router.replace("/login")}
                  className="btn"
                  style={{ marginTop: "1.5rem", width: "auto" }}
                >
                  Go to Login
                </button>
              </div>
            </>
          )}

          {message && (
            <div className={`alert-box ${message.bad ? "bad" : ""}`} style={{ marginTop: "1rem" }}>
              {message.text}
            </div>
          )}
        </form>

        {step !== "success" && (
          <div style={{ marginTop: "1.25rem", textAlign: "center" }}>
            <button
              type="button"
              onClick={() => router.replace("/login")}
              style={{
                background: "none",
                border: "none",
                color: "var(--muted)",
                cursor: "pointer",
                fontSize: "0.85rem",
                display: "inline-flex",
                alignItems: "center",
                gap: "0.25rem",
                padding: "0.25rem",
              }}
            >
              <ArrowLeft size={16} /> Back to Login
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
