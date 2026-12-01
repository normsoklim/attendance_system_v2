"use client";

import { useLanguage } from "@/app/lib/language-context";

type AuthMode = "login" | "register";

/**
 * "Sign in with Google" button.
 *
 * Links to the start route (GET /api/v1/auth/google), which redirects the
 * browser to Google's consent screen and, after authorisation, back to the
 * callback route that signs the user in (see googleAuth.ts).
 *
 * The button renders only when Google Sign-In is configured
 * (NEXT_PUBLIC_GOOGLE_CLIENT_ID present), so the feature stays hidden otherwise.
 */
export default function GoogleLoginButton({
  className,
  mode = "login",
  role = "",
}: { className?: string; mode?: AuthMode; role?: "" | "staff" | "intern" }) {
  const { t } = useLanguage();
  const configured = Boolean(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID);
  if (!configured) return null;

  const buttonText = mode === "register" ? t("login.signUpWithGoogle") : t("login.signInWithGoogle");

  // Carry the chosen self-registration role (if any) into the OAuth start route
  // so a brand-new Google user is created with that role.
  const href = role ? `/api/v1/auth/google?role=${role}` : "/api/v1/auth/google";

  return (
    <a
      href={href}
      className={className}
      style={{
        minHeight: "2.75rem",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "0.5rem",
        width: "100%",
        borderRadius: "12px",
        border: "1.5px solid #e2e8f0",
        background: "#ffffff",
        color: "#1f2937",
        fontSize: "0.95rem",
        fontWeight: 700,
        cursor: "pointer",
        textDecoration: "none",
        transition: "all 150ms ease",
        boxShadow: "0 1px 2px rgba(0, 0, 0, 0.06)",
      }}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 18 18"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path
          fill="#4285F4"
          d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.71-1.57 2.68-3.89 2.68-6.62z"
        />
        <path
          fill="#34A853"
          d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.81.54-1.85.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"
        />
        <path
          fill="#FBBC05"
          d="M3.97 10.72a5.41 5.41 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z"
        />
        <path
          fill="#EA4335"
          d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"
        />
      </svg>
      {buttonText}
    </a>
  );
}