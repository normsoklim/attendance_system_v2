"use client";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import LoginPage from "@/features/auth/components/loginPage";
import { useSession } from "@/app/lib/session-context";

function HomeContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { login } = useSession();

  const callbackUrl = searchParams.get("callbackUrl") || "/dashboard";

  function onLogin(
    user: Parameters<typeof login>[0],
    snapshot?: Parameters<typeof login>[1],
    remember?: Parameters<typeof login>[2]
  ) {
    login(user, snapshot, remember);
    router.replace(callbackUrl);
  }

  // Root route always shows the login / register page first
  return <LoginPage onLogin={onLogin} />;
}

export default function Home() {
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
      <HomeContent />
    </Suspense>
  );
}
