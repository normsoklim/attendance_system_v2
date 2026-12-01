// src/features/report-backup/hooks/use-report-list.ts
// Loads reports for the current filters. Keeps showing the previous result
// while a new one loads, and exposes `reload()` for after-save refreshes.

import { useCallback, useEffect, useState } from "react";
import type { ReportsResponse } from "@/shared/report-backup";
import { fetchReports, type ReportListParams } from "../api/report-backup.client";

type Result = { key: string; data?: ReportsResponse; error?: unknown };

export function useReportList(params: ReportListParams, enabled = true) {
  const { days, userId, category, status } = params;
  const [token, setToken] = useState(0);
  const [result, setResult] = useState<Result | null>(null);

  const key = `${days}|${userId ?? ""}|${category ?? ""}|${status ?? ""}|${token}`;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    fetchReports({ days, userId, category, status })
      .then((data) => {
        if (!cancelled) setResult({ key, data });
      })
      .catch((error: unknown) => {
        if (!cancelled) setResult({ key, error });
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, key, days, userId, category, status]);

  const reload = useCallback(() => setToken((value) => value + 1), []);
  const loading = enabled && result?.key !== key;

  return {
    data: result?.data,
    error: loading ? undefined : result?.error,
    loading,
    reload,
  };
}
