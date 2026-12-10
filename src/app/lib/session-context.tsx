"use client";

import {
  createContext,
  useContext,
  useRef,
  useState,
  useCallback,
  useEffect,
  type ReactNode,
} from "react";
import type { SessionUser, AttendanceSnapshot } from "@/shared/types";
import {
  readStoredSession,
  writeStoredSession,
  clearStoredSession,
  readCachedSnapshot,
  writeCachedSnapshot,
  clearCachedSnapshot,
  type SnapshotScope,
} from "@/app/lib/session";

type SessionContextValue = {
  currentUser: SessionUser | null;
  snapshot: AttendanceSnapshot | null;
  snapshotScope: SnapshotScope;
  loading: boolean;
  loadError: string;
  sessionInitialized: boolean;
  login: (user: SessionUser, snapshot?: AttendanceSnapshot, remember?: boolean) => void;
  logout: () => void;
  refresh: (opts?: {
    showLoader?: boolean;
    scope?: SnapshotScope;
  }) => Promise<void>;
  updateSessionUser: (user: SessionUser) => void;
  setSnapshot: (snapshot: AttendanceSnapshot | null) => void;
  setSnapshotScope: (scope: SnapshotScope) => void;
  setLoading: (loading: boolean) => void;
  setLoadError: (message: string) => void;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({
  children,
}: {
  children: ReactNode;
}) {
  // Initialize as null on both server and client to avoid hydration mismatch.
  // Session is read from localStorage in the useEffect below (client only).
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(null);
  const [snapshot, setSnapshotState] = useState<AttendanceSnapshot | null>(null);
  const [snapshotScope, setSnapshotScopeState] = useState<SnapshotScope>("startup");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [sessionInitialized, setSessionInitialized] = useState(false);
  // Ref mirror of snapshotScope so refresh() can read the latest scope (and
  // guard against stale responses) without changing identity on every scope flip.
  const snapshotScopeRef = useRef<SnapshotScope>("startup");
  useEffect(() => {
    snapshotScopeRef.current = snapshotScope;
  }, [snapshotScope]);

  // Read stored session from localStorage on client mount.
  // Set initialized once the read completes so child layouts can distinguish
  // "still loading session" from "no session" and avoid premature redirects.
  useEffect(() => {
    const user = readStoredSession();
    setCurrentUser(user);
    const cached = readCachedSnapshot();
    if (cached) {
      setSnapshotState(cached.snapshot);
      setSnapshotScopeState(cached.scope);
    }
    setSessionInitialized(true);
  }, []);

  const login = useCallback(
    (user: SessionUser, nextSnapshot?: AttendanceSnapshot, remember?: boolean) => {
      // Activate the global loading overlay so the dashboard shell shows a
      // loader while transitioning into the app after a successful login.
      setLoading(true);
      setCurrentUser(user);
      if (nextSnapshot) {
        snapshotScopeRef.current = "full";
        setSnapshotState(nextSnapshot);
        setSnapshotScopeState("full");
        writeCachedSnapshot(nextSnapshot, "full");
      }
      // Persist the session; `remember` keeps the user signed in for 30 days.
      writeStoredSession(user, remember);
    },
    []
  );

  const logout = useCallback(() => {
    snapshotScopeRef.current = "startup";
    setCurrentUser(null);
    setSnapshotState(null);
    setSnapshotScopeState("startup");
    setLoadError("");
    clearStoredSession();
  }, []);

  // Counts overlapping showLoader refreshes so the global loader stays up until
  // the last one finishes, and silent refreshes never clear it early.
  const loaderRefreshCount = useRef(0);
  // In-flight fetch per scope: concurrent callers (navigation + year filter +
  // periodic refresh) share one request instead of firing duplicate large
  // payloads. The map entry is removed as soon as the fetch settles.
  const inFlightRefreshes = useRef(new Map<SnapshotScope, Promise<void>>());

  const refresh = useCallback(
    async ({ showLoader = false, scope = snapshotScopeRef.current } = {}) => {
      const existing = inFlightRefreshes.current.get(scope);
      if (existing) {
        // Share the in-flight fetch. If this caller asked for the loader, keep
        // it up until that fetch settles (counted like a normal loader refresh).
        if (!showLoader) {
          await existing;
          return;
        }
        loaderRefreshCount.current += 1;
        setLoading(true);
        try {
          await existing;
        } finally {
          loaderRefreshCount.current = Math.max(0, loaderRefreshCount.current - 1);
          if (loaderRefreshCount.current === 0) setLoading(false);
        }
        return;
      }

      const request = (async () => {
        if (showLoader) {
          loaderRefreshCount.current += 1;
          setLoading(true);
          setLoadError("");
        }
        try {
          const response = await fetch(
            `/api/v1/attendance?scope=${scope}`,
            { cache: "no-store" }
          );
          const text = await response.text();
          const data = text ? JSON.parse(text) : null;
          if (!response.ok) {
            throw new Error(data?.message || "Could not load attendance data.");
          }
          // Discard a stale "startup" (current-month-only) response if a full
          // snapshot has already landed — applying it would downgrade the scope
          // and silently lose the history the year report depends on.
          if (scope === "startup" && snapshotScopeRef.current === "full") return;
          const nextSnapshot = data as AttendanceSnapshot;
          snapshotScopeRef.current = scope;
          setSnapshotState(nextSnapshot);
          setSnapshotScopeState(scope);
          writeCachedSnapshot(nextSnapshot, scope);
          setLoadError("");
        } catch (error) {
          // Silent background refreshes keep showing the data already on screen;
          // only loader refreshes surface an error (the layout shows the error
          // screen only when there is no snapshot to fall back on).
          if (showLoader) {
            setLoadError(
              error instanceof Error ? error.message : "Could not load attendance data."
            );
          }
        } finally {
          if (showLoader) {
            loaderRefreshCount.current = Math.max(0, loaderRefreshCount.current - 1);
            if (loaderRefreshCount.current === 0) setLoading(false);
          }
        }
      })();

      inFlightRefreshes.current.set(scope, request);
      try {
        await request;
      } finally {
        if (inFlightRefreshes.current.get(scope) === request) {
          inFlightRefreshes.current.delete(scope);
        }
      }
    },
    []
  );

  const updateSessionUser = useCallback((user: SessionUser) => {
    setCurrentUser(user);
    setSnapshotState((currentSnapshot) => {
      if (!currentSnapshot) return currentSnapshot;
      const nextSnapshot = {
        ...currentSnapshot,
        staff: currentSnapshot.staff.map((staff) =>
          staff.id === user.id
            ? {
                ...staff,
                name: user.name || staff.name,
                email: user.email || staff.email,
                phone: user.phone || staff.phone,
                photoUrl: user.photoUrl || staff.photoUrl,
              }
            : staff
        ),
      };
      writeCachedSnapshot(nextSnapshot, snapshotScope);
      return nextSnapshot;
    });
    writeStoredSession(user);
  }, [snapshotScope]);

  // Refresh session on focus/click while logged in
  useEffect(() => {
    if (!currentUser) return;
    const refreshSession = () => {
      writeStoredSession(currentUser);
    };
    refreshSession();
    window.addEventListener("focus", refreshSession);
    window.addEventListener("click", refreshSession);
    return () => {
      window.removeEventListener("focus", refreshSession);
      window.removeEventListener("click", refreshSession);
    };
  }, [currentUser]);

  // Re-fetch profile when user changes
  useEffect(() => {
    if (!currentUser) return;
    let cancelled = false;

    fetch(`/api/v1/profiles?userId=${currentUser.id}`, { cache: "no-store" })
      .then((response) => {
        if (response.status === 404) {
          if (!cancelled) {
            setCurrentUser(null);
            clearStoredSession();
          }
          return null;
        }
        return response.ok ? response.json() : null;
      })
      .then((payload) => {
        if (cancelled || !payload?.profile) return;
        const profileUser: SessionUser = {
          ...currentUser,
          name: payload.profile.name || currentUser.name,
          role: payload.profile.role || currentUser.role,
          email: payload.profile.email || currentUser.email,
          phone: payload.profile.phone || currentUser.phone,
          photoUrl: payload.profile.photoUrl || currentUser.photoUrl,
        };

        if (
          profileUser.name !== currentUser.name ||
          profileUser.role !== currentUser.role ||
          profileUser.email !== currentUser.email ||
          profileUser.phone !== currentUser.phone ||
          profileUser.photoUrl !== currentUser.photoUrl
        ) {
          setCurrentUser(profileUser);
          writeStoredSession(profileUser);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [currentUser]);

  const value: SessionContextValue = {
    currentUser,
    snapshot,
    snapshotScope,
    loading,
    loadError,
    sessionInitialized,
    login,
    logout,
    refresh,
    updateSessionUser,
    setSnapshot: setSnapshotState,
    setSnapshotScope: setSnapshotScopeState,
    setLoading,
    setLoadError,
  };

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error("useSession must be used within a SessionProvider");
  }
  return ctx;
}
