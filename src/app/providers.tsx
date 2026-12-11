"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import {
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { SessionProvider } from "@/app/lib/session-context";
import { ThemeProvider } from "@/app/lib/theme-context";
import { LanguageProvider } from "@/app/lib/language-context";
import { DialogHost } from "@/components/common/dialog-manager";
import RumduolBackground from "@/components/effects/RumduolBackground";
import ShieldBackground from "@/components/effects/ShieldBackground";

export default function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5 * 60 * 1000,
            gcTime: 30 * 60 * 1000,
            refetchOnWindowFocus: false,
            refetchOnReconnect: true,
            retry: 1,
          },
        },
      })
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <RumduolBackground />
        <ShieldBackground />
        <LanguageProvider>
          <SessionProvider>{children}</SessionProvider>
        </LanguageProvider>
        <DialogHost />
      </ThemeProvider>
    </QueryClientProvider>
  );
}
