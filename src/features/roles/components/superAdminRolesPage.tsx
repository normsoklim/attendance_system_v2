// src/features/roles/components/superAdminRolesPage.tsx
// Superadmin role management: clean user list + modal-based role assignment

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import GlobalLoading from "@/components/layout/global-loading";
import {
  ShieldCheck,
  UserCog,
  Search,
  AlertCircle,
  Trash2,
  X,
  RefreshCw,
} from "lucide-react";
import { dialog } from "@/components/common/dialog-manager";
import type { UserRole } from "@/shared/types";
import { getRoleLabel, creatableRoles } from "@/app/lib/rbac";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import { formatDateDisplay } from "@/lib/format/dates";

type RoleOption = { value: UserRole; label: string };

type RoleFromApi = RoleOption & {
  name: string;
  description?: string | null;
};

const ALL_ROLES: RoleOption[] = [
  { value: "super_admin", label: "Super Admin" },
  { value: "boss", label: "Boss" },
  { value: "admin", label: "Admin" },
  { value: "hr", label: "HR" },
  { value: "staff", label: "Staff" },
  { value: "intern", label: "Intern" },
  { value: "not_yet_role", label: "Not yet role" },
];

const MANAGEABLE_ROLES: UserRole[] = ["super_admin", "boss", "admin"];

// Only these roles may be deleted from the User Management page. Higher
// privilege roles (Boss, HR, Super Admin) are protected.
const DELETABLE_ROLES: UserRole[] = ["staff", "intern", "not_yet_role"];

// Map a role value to its translation key so the UI label follows the
// active language while the underlying value stays stable for the API.
const ROLE_LABEL_KEYS: Partial<Record<UserRole, TranslationKey>> = {
  super_admin: "sroles.superAdmin",
  boss: "sroles.boss",
  admin: "sroles.admin",
  hr: "sroles.hr",
  staff: "sroles.staff",
  intern: "sroles.intern",
  not_yet_role: "sroles.notYet",
};

function translateRole(value: UserRole, fallback: string | undefined, t: (key: TranslationKey) => string): string {
  const key = ROLE_LABEL_KEYS[value];
  if (key) return t(key);
  return fallback || t("sroles.staff");
}

function formatJoinedDate(value: string) {
  return formatDateDisplay(value);
}

interface SuperAdminUser {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  role: UserRole;
  roleLabel: string;
  position: string;
  department: string;
  photoUrl?: string;
  createdAt: string;
}

export default function SuperAdminRolesPage({
  currentUser,
  onRefresh,
}: {
  currentUser: { id: string; role: string } | null;
  onRefresh: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const [users, setUsers] = useState<SuperAdminUser[]>([]);
  const [roles, setRoles] = useState<RoleFromApi[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [modalUserId, setModalUserId] = useState("");
  const [modalRole, setModalRole] = useState<UserRole>("staff");
  const [modalBusy, setModalBusy] = useState(false);

  // Per-row delete state
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Auto-refresh the user list on a timer.
  const [autoRefresh, setAutoRefresh] = useState(true);
  // Timestamp of the last successful load and a flag for background refreshes.
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const canManageUsers = !!currentUser && MANAGEABLE_ROLES.includes(currentUser.role as UserRole);
  const actorRole = (currentUser?.role as UserRole | undefined) ?? "staff";

  const assignableRoles = useMemo<RoleOption[]>(() => {
    if (!canManageUsers) return [];
    return creatableRoles(actorRole).map((r) => {
      // Prefer the label coming from the Role table (including NOT_YET_ROLE),
      // and fall back to the local labels if the API omitted it. Known roles
      // are translated to the active language.
      const fromDatabase = roles.find((role) => role.value === r);
      const fallback = ALL_ROLES.find((o) => o.value === r);
      return {
        value: r,
        label: translateRole(r, fromDatabase?.label || fallback?.label || r, t),
      };
    });
  }, [canManageUsers, actorRole, roles, t]);

  const visibleUsers = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return users;
    return users.filter((u) =>
      [u.name, u.email, u.phone, u.roleLabel, u.department, u.position]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(term))
    );
  }, [users, search]);

  // Pagination for the user list (10 per page).
  const USER_PAGE_SIZE = 10;
  const [userPage, setUserPage] = useState(1);
  const userTotalPages = Math.max(1, Math.ceil(visibleUsers.length / USER_PAGE_SIZE));
  const userPageClamped = Math.min(userPage, userTotalPages);
  const paginatedUsers = visibleUsers.slice(
    (userPageClamped - 1) * USER_PAGE_SIZE,
    userPageClamped * USER_PAGE_SIZE
  );

  useEffect(() => {
    setUserPage(1);
  }, [visibleUsers.length]);

  const modalUser = useMemo(
    () => users.find((u) => u.id === modalUserId) || null,
    [users, modalUserId]
  );

  useEffect(() => {
    if (!canManageUsers) return;
    loadUsers();
  }, [canManageUsers, onRefresh]);

  // Keep the latest loadUsers in a ref so the interval always calls fresh code
  // without resetting on every render.
  const loadUsersRef = useRef(loadUsers);
  loadUsersRef.current = loadUsers;

  useEffect(() => {
    if (!canManageUsers || !autoRefresh) return;
    const id = setInterval(() => {
      loadUsersRef.current();
    }, 30000);
    return () => clearInterval(id);
  }, [canManageUsers, autoRefresh]);

  async function loadUsers() {
    // Only show the full-page loader on the very first load; background
    // auto-refreshes update the table silently via the refreshing flag.
    if (users.length === 0) setLoading(true);
    setRefreshing(true);
    try {
      const res = await fetch(
        `/api/v1/super-admin/roles?actorId=${currentUser!.id}`,
        { cache: "no-store" }
      );
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload.error || t("sroles.loadFailed"));
      }
      const data = await res.json();
      setUsers(data.users || []);
      setRoles(data.roles || []);
      setLastUpdated(new Date());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("sroles.loadFailed"));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  async function handleModalAssign() {
    if (!modalUser) return;
    if (modalUser.id === currentUser!.id && modalRole !== "super_admin") {
      await dialog.show({
        icon: "error",
        title: t("sroles.cannotDemote"),
        text: t("sroles.cannotDemoteText"),
        confirmButtonColor: "var(--company)",
      });
      return;
    }

    setModalBusy(true);
    try {
      const res = await fetch("/api/v1/super-admin/roles", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actorId: currentUser!.id,
          targetUserId: modalUser.id,
          role: modalRole,
        }),
      });
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload.error || t("sroles.couldNotAssign"));
      }
      await loadUsers();
      await onRefresh();
      setToast({ type: "success", message: payload.message || t("sroles.roleUpdated") });
      closeModal();
    } catch (err) {
      setToast({ type: "error", message: err instanceof Error ? err.message : t("sroles.assignFailed") });
    } finally {
      setModalBusy(false);
    }
  }

  function openModal(user?: SuperAdminUser) {
    setModalUserId(user?.id || "");
    setModalRole(user?.role || "staff");
    setModalOpen(true);
    setToast(null);
  }

  function closeModal() {
    setModalOpen(false);
    setModalUserId("");
    setModalRole("staff");
  }

  function handleModalUserChange(userId: string) {
    setModalUserId(userId);
    const selectedUser = users.find((user) => user.id === userId);
    setModalRole(selectedUser?.role || "staff");
  }

  async function handleDeleteUser(user: SuperAdminUser) {
    const result = await dialog.show({
      icon: "warning",
      title: t("sroles.deleteTitle"),
      text: `${t("sroles.deleteText")} ${user.name}?`,
      showCancelButton: true,
      confirmButtonText: t("sroles.delete"),
      cancelButtonText: t("sroles.cancel"),
      confirmButtonColor: "var(--danger)",
    });
    if (!result.isConfirmed) return;

    setDeletingId(user.id);
    try {
      const res = await fetch(
        `/api/v1/super-admin/roles?actorId=${currentUser!.id}&targetUserId=${user.id}`,
        { method: "DELETE" }
      );
      const payload = await res.json();
      if (!res.ok) {
        throw new Error(payload.error || t("sroles.deleteFailed"));
      }
      await loadUsers();
      await onRefresh();
      setToast({ type: "success", message: payload.message || t("sroles.deleteSuccess") });
    } catch (err) {
      setToast({ type: "error", message: err instanceof Error ? err.message : t("sroles.deleteFailed") });
    } finally {
      setDeletingId(null);
    }
  }

  const roleColor = (role: UserRole) => {
    switch (role) {
      case "super_admin": return "var(--company)";
      case "boss": return "var(--law)";
      case "hr": return "var(--company-dark)";
      case "staff": return "var(--muted)";
      case "intern": return "var(--muted-light)";
      case "not_yet_role": return "var(--warning)";
      default: return "var(--muted)";
    }
  };

  if (!canManageUsers) {
    return (
      <section className="empty-state" style={{ minHeight: "60vh" }}>
        <AlertCircle size={44} style={{ color: "var(--danger)", marginBottom: "1rem" }} />
        <p className="muted" style={{ fontSize: "0.95rem" }}>
          {t("sroles.onlySuper")}
        </p>
      </section>
    );
  }

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
      {/* Toast */}
      {toast && (
        <div
          className="card"
          style={{
            background: toast.type === "success" ? "#ecfdf5" : "#fef2f2",
            border: `1px solid ${toast.type === "success" ? "#bbf7d0" : "#fecaca"}`,
            color: toast.type === "success" ? "#065f46" : "#991b1b",
            display: "flex",
            alignItems: "center",
            gap: "0.75rem",
            padding: "0.85rem 1rem",
            borderRadius: "12px",
            animation: "fadeInUp 0.35s ease-out",
          }}
        >
          {toast.type === "success" ? (
            <UserCog size={16} style={{ color: "var(--company)" }} />
          ) : (
            <AlertCircle size={16} style={{ color: "var(--danger)" }} />
          )}
          <span style={{ fontSize: "0.85rem", fontWeight: "500" }}>{toast.message}</span>
          <button
            onClick={() => setToast(null)}
            style={{
              marginLeft: "auto",
              background: "none",
              border: "none",
              color: "inherit",
              opacity: 0.6,
              cursor: "pointer",
              padding: 0,
            }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Header */}
      <header className="page-header">
        <div>
          <p className="eyebrow">{t("sroles.eyebrow")}</p>
          <h1 className="page-title">{t("sroles.title")}</h1>
          <p className="page-subtitle">{t("sroles.subtitle")}</p>
        </div>
        <div className="metric-chip">
          <span className="metric-value" style={{ color: "#ffffff" }}>
            <ShieldCheck size={18} />
            {users.length}
          </span>
          <p className="muted" style={{ color: "rgba(255,255,255,0.7)" }}>{t("sroles.totalUsers")}</p>
        </div>
      </header>

      {error && (
        <div className="card" style={{ background: "#fef2f2", border: "1px solid #fecaca" }}>
          <p style={{ margin: 0, color: "#dc2626", fontSize: "0.85rem" }}>{error}</p>
        </div>
      )}

      {/* Toolbar: search + assign role button */}
      <div className="card" style={{ padding: "1rem 1.25rem", display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
        <div className="dept-search" style={{ flex: "1 1 16rem", minWidth: "12rem", maxWidth: "340px" }}>
          <Search size={16} />
          <input
            type="search"
            placeholder={t("sroles.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={t("sroles.searchPlaceholder")}
          />
          {search && (
            <button
              type="button"
              className="dept-search-clear"
              onClick={() => setSearch("")}
              aria-label={t("sroles.searchClear")}
            >
              <X size={14} />
            </button>
          )}
        </div>
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.75rem",
            marginLeft: "auto",
            whiteSpace: "nowrap",
            flexWrap: "wrap",
          }}
        >
          {lastUpdated && (
            <span style={{ fontSize: "0.75rem", color: "var(--muted)" }}>
              {t("sroles.lastUpdated")}: {lastUpdated.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
            </span>
          )}
          <button
            type="button"
            onClick={() => loadUsers()}
            disabled={refreshing}
            title={t("sroles.refreshNow")}
            aria-label={t("sroles.refreshNow")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "0.4rem",
              padding: "0.5rem 0.85rem",
              borderRadius: "10px",
              border: "1px solid var(--line)",
              background: "var(--surface)",
              color: "var(--company)",
              fontSize: "0.82rem",
              fontWeight: 600,
              cursor: refreshing ? "wait" : "pointer",
              opacity: refreshing ? 0.7 : 1,
            }}
          >
            <RefreshCw size={14} className={refreshing ? "spinning" : undefined} />
            {refreshing ? t("sroles.refreshing") : t("sroles.refreshNow")}
          </button>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.5rem",
              fontSize: "0.82rem",
              fontWeight: 600,
              color: "var(--muted)",
              cursor: "pointer",
              userSelect: "none",
            }}
          >
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              style={{ width: "16px", height: "16px", cursor: "pointer", accentColor: "var(--company)" }}
            />
            {t("sroles.autoRefresh")}
          </label>
        </div>
      </div>

      {/* User list table (read-only display) — desktop */}
      <div className="table-wrap um-desktop-table">
        <table className="data-table">
          <thead>
            <tr>
              <th style={{ width: "52px" }}>{t("sroles.thUser")}</th>
              <th>{t("sroles.thName")}</th>
              <th style={{ minWidth: "150px" }}>{t("sroles.thContact")}</th>
              <th style={{ minWidth: "140px" }}>{t("sroles.thDeptPos")}</th>
              <th style={{ minWidth: "130px" }}>{t("sroles.thRole")}</th>
              <th style={{ width: "90px" }}>{t("sroles.thAction")}</th>
            </tr>
          </thead>
          <tbody>
            {paginatedUsers.map((user) => {
              const isCurrentUser = user.id === currentUser!.id;
              return (
                <tr
                  key={user.id}
                  className="user-management-row"
                  tabIndex={0}
                  onClick={() => openModal(user)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      openModal(user);
                    }
                  }}
                  title={`${t("sroles.viewDetails")} ${user.name}`}
                >
                  <td>
                    <span className="avatar" style={{ width: "2rem", height: "2rem", fontSize: "0.7rem" }}>
                      {user.name.charAt(0).toUpperCase()}
                    </span>
                  </td>
                  <td>
                    <p className="item-title" style={{ margin: 0 }}>{user.name}</p>
                    {isCurrentUser && (
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "0.3rem",
                          marginTop: "0.2rem",
                          fontSize: "0.68rem",
                          fontWeight: "600",
                          color: "var(--company)",
                        }}
                      >
                        <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "var(--company)", display: "inline-block" }} />
                        {t("sroles.you")}
                      </span>
                    )}
                  </td>
                  <td>
                    <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--ink)", fontWeight: "500" }}>
                      {user.email || "-"}
                    </p>
                    <p style={{ margin: "0.15rem 0 0", fontSize: "0.75rem", color: "var(--muted)" }}>
                      {user.phone || "-"}
                    </p>
                  </td>
                  <td>
                    <p style={{ margin: 0, fontSize: "0.85rem", color: "var(--ink)", fontWeight: "500" }}>
                      {user.department}
                    </p>
                    <p style={{ margin: "0.15rem 0 0", fontSize: "0.75rem", color: "var(--muted)" }}>
                      {user.position || "-"}
                    </p>
                  </td>
                  <td>
                    <span
                      className="pill"
                      style={{
                        background: "rgba(8, 100, 68, 0.1)",
                        color: roleColor(user.role),
                        border: `1px solid ${roleColor(user.role)}33`,
                        fontSize: "0.7rem",
                        padding: "0.25rem 0.65rem",
                      }}
                    >
                      {translateRole(user.role, user.roleLabel || getRoleLabel(user.role), t)}
                    </span>
                  </td>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          openModal(user);
                        }}
                        title={t("sroles.viewDetails")}
                        aria-label={`${t("sroles.viewDetails")} ${user.name}`}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          width: "30px",
                          height: "30px",
                          borderRadius: "8px",
                          border: "1px solid var(--line)",
                          background: "var(--surface)",
                          color: "var(--company)",
                          cursor: "pointer",
                        }}
                      >
                        <UserCog size={15} />
                      </button>
                      {DELETABLE_ROLES.includes(user.role) && !isCurrentUser && (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            handleDeleteUser(user);
                          }}
                          disabled={deletingId === user.id}
                          title={t("sroles.deleteUser")}
                          aria-label={`${t("sroles.deleteUser")} ${user.name}`}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            width: "30px",
                            height: "30px",
                            borderRadius: "8px",
                            border: "1px solid var(--line)",
                            background: "var(--surface)",
                            color: "var(--danger)",
                            cursor: deletingId === user.id ? "wait" : "pointer",
                            opacity: deletingId === user.id ? 0.6 : 1,
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {visibleUsers.length === 0 && (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", padding: "2rem", color: "var(--muted)" }}>
                  {loading ? (
                    <GlobalLoading loading message={t("sroles.loading")} />
                  ) : (
                    t("sroles.noUsers")
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* User list — mobile card layout */}
      <div className="um-mobile-list">
        {paginatedUsers.map((user) => {
          const isCurrentUser = user.id === currentUser!.id;
          return (
            <article
              key={user.id}
              className="um-mobile-card"
              tabIndex={0}
              onClick={() => openModal(user)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  openModal(user);
                }
              }}
              title={`${t("sroles.viewDetails")} ${user.name}`}
            >
              <div className="um-mobile-head">
                <span className="avatar" style={{ width: "2.4rem", height: "2.4rem", fontSize: "0.85rem", flexShrink: 0 }}>
                  {user.name.charAt(0).toUpperCase()}
                </span>
                <div className="um-mobile-head-copy">
                  <p className="item-title" style={{ margin: 0 }}>{user.name}</p>
                  <span
                    className="pill"
                    style={{
                      marginTop: "0.25rem",
                      background: "rgba(8, 100, 68, 0.1)",
                      color: roleColor(user.role),
                      border: `1px solid ${roleColor(user.role)}33`,
                      fontSize: "0.68rem",
                      padding: "0.2rem 0.6rem",
                    }}
                  >
                    {translateRole(user.role, user.roleLabel || getRoleLabel(user.role), t)}
                  </span>
                  {isCurrentUser && (
                    <span style={{ marginLeft: "0.4rem", fontSize: "0.68rem", fontWeight: 600, color: "var(--company)" }}>
                      {t("sroles.you")}
                    </span>
                  )}
                </div>
              </div>

              <div className="um-mobile-meta">
                <div><span className="um-mobile-label">{t("sroles.thContact")}</span><span className="um-mobile-value">{user.email || "-"}</span><span className="um-mobile-sub">{user.phone || "-"}</span></div>
                <div><span className="um-mobile-label">{t("sroles.thDeptPos")}</span><span className="um-mobile-value">{user.department}</span><span className="um-mobile-sub">{user.position || "-"}</span></div>
              </div>

              <div className="um-mobile-actions">
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    openModal(user);
                  }}
                  title={t("sroles.viewDetails")}
                  aria-label={`${t("sroles.viewDetails")} ${user.name}`}
                >
                  <UserCog size={16} />
                </button>
                {DELETABLE_ROLES.includes(user.role) && !isCurrentUser && (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleDeleteUser(user);
                    }}
                    disabled={deletingId === user.id}
                    title={t("sroles.deleteUser")}
                    aria-label={`${t("sroles.deleteUser")} ${user.name}`}
                    style={{ color: "var(--danger)", opacity: deletingId === user.id ? 0.6 : 1 }}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            </article>
          );
        })}
        {visibleUsers.length === 0 && (
          <div className="card" style={{ textAlign: "center", padding: "2rem", color: "var(--muted)" }}>
            {loading ? <GlobalLoading loading message={t("sroles.loading")} /> : t("sroles.noUsers")}
          </div>
        )}
      </div>

      {/* Pagination */}
      {visibleUsers.length > 0 && (
        <div className="perm-pagination">
          <button
            type="button"
            className="perm-page-btn"
            onClick={() => setUserPage((page) => Math.max(1, page - 1))}
            disabled={userPageClamped === 1}
            aria-label={t("hist.previousPage")}
            title={t("hist.previousPage")}
          >
            ←
          </button>
          <span className="perm-page-status">
            {t("dash.page")} <strong>{userPageClamped}</strong> {t("dash.of")} {userTotalPages}
          </span>
          <button
            type="button"
            className="perm-page-btn"
            onClick={() => setUserPage((page) => Math.min(userTotalPages, page + 1))}
            disabled={userPageClamped === userTotalPages}
            aria-label={t("hist.nextPage")}
            title={t("hist.nextPage")}
          >
            →
          </button>
        </div>
      )}

      {/* User details / assign role modal */}
      {modalOpen && (
        <>
          <div
            className="logout-dialog-backdrop"
            onClick={closeModal}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 600,
              background: "rgba(6, 23, 18, 0.4)",
              backdropFilter: "blur(4px)",
            }}
          />
          <div
            className="logout-dialog"
            style={{
              position: "fixed",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              zIndex: 610,
              width: "min(520px, 92vw)",
              maxHeight: "90vh",
              overflowY: "auto",
              background: "var(--surface)",
              borderRadius: "16px",
              boxShadow: "0 20px 50px rgba(0, 0, 0, 0.25)",
              border: "1px solid var(--line)",
              animation: "dialogIn 0.2s cubic-bezier(0.16, 1, 0.3, 1)",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div style={{ padding: "1.5rem", display: "flex", flexDirection: "column", gap: "1rem" }}>
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "1rem" }}>
                <div style={{ minWidth: 0 }}>
                  <h3 style={{ margin: 0, fontSize: "1.1rem", fontWeight: "700", color: "var(--ink)" }}>
                    {modalUser ? t("sroles.userDetails") : t("sroles.assignRole")}
                  </h3>
                  <p style={{ margin: "0.25rem 0 0", color: "var(--muted)", fontSize: "0.84rem" }}>
                    {modalUser
                      ? t("sroles.userDetailsSub")
                      : t("sroles.assignRoleSub")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeModal}
                  aria-label={t("sroles.closeDialog")}
                  style={{
                    width: "28px",
                    height: "28px",
                    display: "grid",
                    placeItems: "center",
                    borderRadius: "8px",
                    background: "var(--surface-2)",
                    border: "none",
                    color: "var(--muted)",
                    cursor: "pointer",
                    flexShrink: 0,
                  }}
                >
                  <X size={16} />
                </button>
              </div>

              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="user-management-user">{t("sroles.userLabel")}</label>
                <select
                  id="user-management-user"
                  value={modalUserId}
                  onChange={(e) => handleModalUserChange(e.target.value)}
                  disabled={modalBusy}
                  style={{
                    width: "100%",
                    minWidth: 0,
                    fontSize: "0.88rem",
                    padding: "0.65rem 0.85rem",
                    border: "1.5px solid #e2e8f0",
                    borderRadius: "12px",
                    background: "var(--surface)",
                    color: "var(--ink)",
                    outline: "none",
                    opacity: modalBusy ? 0.6 : 1,
                  }}
                >
                  <option value="">{t("sroles.selectUser")}</option>
                  {visibleUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({translateRole(u.role, u.roleLabel || getRoleLabel(u.role), t)})
                    </option>
                  ))}
                </select>
              </div>

              {modalUser && (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.85rem",
                    padding: "0.9rem",
                    background: "var(--surface-2)",
                    border: "1px solid var(--line)",
                    borderRadius: "12px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", minWidth: 0 }}>
                    {modalUser.photoUrl ? (
                      <img
                        src={modalUser.photoUrl}
                        alt={modalUser.name}
                        style={{
                          width: "48px",
                          height: "48px",
                          borderRadius: "12px",
                          objectFit: "cover",
                          flexShrink: 0,
                        }}
                      />
                    ) : (
                      <span
                        className="avatar"
                        style={{ width: "48px", height: "48px", borderRadius: "12px", fontSize: "1rem", flexShrink: 0 }}
                      >
                        {modalUser.name.charAt(0).toUpperCase()}
                      </span>
                    )}
                    <div style={{ minWidth: 0 }}>
                      <p style={{ margin: 0, fontSize: "0.92rem", fontWeight: "700", color: "var(--ink)", overflowWrap: "anywhere" }}>
                        {modalUser.name}
                      </p>
                      <p style={{ margin: "0.15rem 0 0", fontSize: "0.76rem", color: "var(--muted)", overflowWrap: "anywhere" }}>
                        {modalUser.department || "-"} · {modalUser.position || t("sroles.noPosition")}
                      </p>
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "0.6rem 0.9rem" }}>
                    {[
                      { label: t("sroles.email"), value: modalUser.email || "-" },
                      { label: t("sroles.phone"), value: modalUser.phone || "-" },
                      { label: t("sroles.department"), value: modalUser.department || "-" },
                      { label: t("sroles.position"), value: modalUser.position || "-" },
                      { label: t("sroles.currentRole"), value: translateRole(modalUser.role, modalUser.roleLabel || getRoleLabel(modalUser.role), t) },
                      { label: t("sroles.joined"), value: formatJoinedDate(modalUser.createdAt) },
                    ].map(({ label, value }) => (
                      <div key={label} style={{ minWidth: 0 }}>
                        <p
                          style={{
                            margin: 0,
                            fontSize: "0.66rem",
                            fontWeight: "700",
                            color: "var(--muted)",
                            textTransform: "uppercase",
                            letterSpacing: "0.04em",
                          }}
                        >
                          {label}
                        </p>
                        <p
                          style={{
                            margin: "0.15rem 0 0",
                            fontSize: "0.82rem",
                            fontWeight: "600",
                            color: "var(--ink)",
                            overflowWrap: "anywhere",
                          }}
                        >
                          {value}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="user-management-role">{t("sroles.assignedRole")}</label>
                <select
                  id="user-management-role"
                  value={modalRole}
                  onChange={(e) => setModalRole(e.target.value as UserRole)}
                  disabled={modalBusy || !modalUser}
                  style={{
                    width: "100%",
                    minWidth: 0,
                    fontSize: "0.88rem",
                    padding: "0.65rem 0.85rem",
                    border: "1.5px solid #e2e8f0",
                    borderRadius: "12px",
                    background: "var(--surface)",
                    color: "var(--ink)",
                    outline: "none",
                    opacity: modalBusy || !modalUser ? 0.6 : 1,
                  }}
                >
                  {assignableRoles.map((role) => (
                    <option key={role.value} value={role.value}>
                      {role.label}
                    </option>
                  ))}
                </select>
              </div>

              {modalRole === "not_yet_role" && (
                <p style={{ margin: 0, fontSize: "0.77rem", color: "var(--warning)" }}>
                  {t("sroles.notYetWarning")}
                </p>
              )}

              <div style={{ display: "flex", gap: "0.75rem", marginTop: "0.5rem" }}>
                {modalUser &&
                  DELETABLE_ROLES.includes(modalUser.role) &&
                  modalUser.id !== currentUser!.id && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = modalUser;
                        closeModal();
                        if (target) handleDeleteUser(target);
                      }}
                      disabled={modalBusy}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "0.4rem",
                        padding: "0.7rem 1rem",
                        borderRadius: "10px",
                        background: "transparent",
                        color: "var(--danger)",
                        border: "1px solid var(--danger)",
                        fontSize: "0.85rem",
                        fontWeight: "600",
                        cursor: "pointer",
                        marginRight: "auto",
                      }}
                    >
                      <Trash2 size={15} />
                      {t("sroles.delete")}
                    </button>
                  )}
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={modalBusy}
                  style={{
                    flex: 1,
                    padding: "0.7rem 1.25rem",
                    borderRadius: "10px",
                    background: "var(--surface-2)",
                    color: "var(--muted)",
                    border: "1px solid var(--line)",
                    fontSize: "0.85rem",
                    fontWeight: "600",
                    cursor: "pointer",
                  }}
                >
                  {t("sroles.cancel")}
                </button>
                <button
                  className="btn"
                  type="button"
                  onClick={handleModalAssign}
                  disabled={
                    modalBusy ||
                    !modalUser ||
                    !assignableRoles.some((r) => r.value === modalRole) ||
                    modalRole === modalUser.role
                  }
                  style={{ flex: 1 }}
                >
                  {modalBusy
                    ? t("sroles.saving")
                    : modalUser && modalRole === modalUser.role
                      ? t("sroles.roleUnchanged")
                      : t("sroles.updateRole")}
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      <style>{`
        .user-management-row {
          cursor: pointer;
          transition: background 0.15s ease;
        }
        .user-management-row:hover > td {
          background: var(--surface-2);
        }
        .user-management-row:focus-visible {
          outline: 2px solid var(--company);
          outline-offset: -2px;
        }
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .spinning {
          animation: spin 0.8s linear infinite;
        }
        @keyframes dialogIn {
          from { opacity: 0; transform: translate(-50%, -48%) scale(0.96); }
          to { opacity: 1; transform: translate(-50%, -50%) scale(1); }
        }
      `}</style>
    </section>
  );
}
