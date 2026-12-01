"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import LoginPage from "@/features/auth/components/loginPage";
import { useSession } from "@/app/lib/session-context";

function LoginRouteContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { currentUser, login } = useSession();

  const callbackUrl = searchParams.get("callbackUrl") || "/dashboard";

  // If already logged in, redirect back to the original page (or dashboard)
  useEffect(() => {
    if (currentUser) {
      router.replace(callbackUrl);
    }
  }, [currentUser, router, callbackUrl]);

  function onLogin(
    user: Parameters<typeof login>[0],
    snapshot?: Parameters<typeof login>[1],
    remember?: Parameters<typeof login>[2]
  ) {
    login(user, snapshot, remember);
    router.replace(callbackUrl);
  }

  if (currentUser) {
    return null; // redirecting via useEffect
  }

  return <LoginPage onLogin={onLogin} />;
}

export default function LoginRoute() {
  // `useSearchParams` requires a Suspense boundary when the route is
  // statically prerendered, otherwise the production build fails with
  // "useSearchParams() should be wrapped in a suspense boundary".
  return (
    <Suspense
      fallback={
        <main className="system-loader-shell" style={{ background: "#ffffff" }}>
          <p className="system-loader-sub">Loading…</p>
        </main>
      }
    >
      <LoginRouteContent />
    </Suspense>
  );
}
