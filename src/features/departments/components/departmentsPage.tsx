// src/features/departments/components/departmentsPage.tsx
// Department CRUD screen (Super Admin / Admin / HR only).

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { Building2, Pencil, Plus, Search, Trash2, Users, X, AlertTriangle } from "lucide-react";
import { useLanguage } from "@/app/lib/language-context";
import type { UserRole } from "@/shared/types";

type Department = {
  id: string;
  name: string;
  description?: string | null;
  sortOrder?: number;
  memberCount?: number;
};

type EditorState = {
  mode: "create" | "edit";
  id?: string;
  name: string;
  description: string;
  sortOrder: string;
};

const EMPTY_EDITOR: EditorState = {
  mode: "create",
  name: "",
  description: "",
  sortOrder: "0",
};

export default function DepartmentsPage({ role }: { role: UserRole }) {
  const { t } = useLanguage();
  const canManage = role === "super_admin" || role === "admin" || role === "hr";

  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<Department | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/v1/departments", { credentials: "include", cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load departments");
      const data = await res.json();
      setDepartments(Array.isArray(data.departments) ? data.departments : []);
    } catch {
      setLoadError(t("dept.couldNotSave"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return departments;
    return departments.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        (d.description || "").toLowerCase().includes(q),
    );
  }, [departments, search]);

  function openCreate() {
    setFormError(null);
    setEditor({ ...EMPTY_EDITOR });
  }

  function openEdit(dept: Department) {
    setFormError(null);
    setEditor({
      mode: "edit",
      id: dept.id,
      name: dept.name,
      description: dept.description || "",
      sortOrder: String(dept.sortOrder ?? 0),
    });
  }

  async function handleSave() {
    if (!editor) return;
    const name = editor.name.trim();
    if (!name) {
      setFormError(t("dept.nameRequiredText"));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        name,
        description: editor.description.trim(),
        sortOrder: Number(editor.sortOrder) || 0,
      };
      const isEdit = editor.mode === "edit";
      const res = await fetch("/api/v1/departments", {
        method: isEdit ? "PATCH" : "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isEdit ? { id: editor.id, ...payload } : payload),
      });
      if (!res.ok) {
        if (res.status === 409) {
          setFormError(t("dept.nameExistsText"));
        } else {
          setFormError(t(isEdit ? "dept.updateFailed" : "dept.createFailed"));
        }
        return;
      }
      setEditor(null);
      await load();
    } catch {
      setFormError(t("dept.couldNotSave"));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/v1/departments?id=${encodeURIComponent(deleteTarget.id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        setDeleteTarget(null);
        setLoadError(t("dept.couldNotDelete"));
        return;
      }
      setDeleteTarget(null);
      await load();
    } catch {
      setDeleteTarget(null);
      setLoadError(t("dept.couldNotDelete"));
    } finally {
      setDeleting(false);
    }
  }

  if (!canManage) {
    return (
      <section className="dashboard-page dept-page">
        <header className="page-header">
          <div className="dashboard-header-copy">
            <p className="eyebrow">{t("dept.eyebrow")}</p>
            <h1 className="page-title">{t("dept.title")}</h1>
            <p className="page-subtitle">{t("dept.onlyAdmin")}</p>
          </div>
        </header>
      </section>
    );
  }

  return (
    <section className="dashboard-page dept-page">
      <header className="page-header">
        <div className="dashboard-header-copy">
          <p className="eyebrow">{t("dept.eyebrow")}</p>
          <h1 className="page-title">{t("dept.title")}</h1>
          <p className="page-subtitle">
            <Building2 size={14} aria-hidden="true" />
            {t("dept.subtitle")}
          </p>
        </div>
        <div className="dashboard-header-meta">
          <div className="metric-chip">
            <span className="metric-value">{departments.length}</span>
            <p className="muted">{t("dept.total")}</p>
          </div>
          <button type="button" className="btn" onClick={openCreate}>
            <Plus size={16} /> {t("dept.add")}
          </button>
        </div>
      </header>

      <div className="card dashboard-records-card dept-records-card">
        <div className="card-header dept-records-head">
          <div className="card-title-section">
            <h2 className="section-title">{t("dept.title")}</h2>
            <p className="muted">
              {filtered.length} {t("dept.total")}
            </p>
          </div>
          <div className="dept-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="text"
              placeholder={t("dept.searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label={t("dept.searchPlaceholder")}
            />
            {search && (
              <button
                type="button"
                className="dept-search-clear"
                onClick={() => setSearch("")}
                aria-label={t("dept.close")}
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="system-loader-inline" aria-busy="true">
            <Image className="system-loader-mark compact" src="/loading-logo.png" alt="" width={68} height={68} />
            <p className="system-loader-sub">{t("dept.loading")}</p>
          </div>
        ) : loadError ? (
          <div className="dept-state" style={{ padding: "2.5rem 1rem" }}>
            <p className="alert-inline">{loadError}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="dept-state" style={{ padding: "2.75rem 1rem" }}>
            <span className="dept-state-icon" aria-hidden="true">
              <Building2 size={22} />
            </span>
            <p className="dept-state-title">
              {search ? t("dept.noMatch") : t("dept.noDepartments")}
            </p>
          </div>
        ) : (
          <>
          <div className="table-wrap dept-table-wrap dept-desktop-only">
            <table className="data-table dept-table">
              <thead>
                <tr>
                  <th>{t("dept.name")}</th>
                  <th>{t("dept.description")}</th>
                  <th>{t("dept.sortOrder")}</th>
                  <th>{t("dept.members")}</th>
                  <th className="dept-actions-col">{t("dept.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((dept) => (
                  <tr key={dept.id}>
                    <td>
                      <div className="staff-line dept-name-cell">
                        <span className="avatar dept-avatar">
                          <Building2 size={16} />
                        </span>
                        <div className="staff-line-meta">
                          <p className="item-title">{dept.name}</p>
                        </div>
                      </div>
                    </td>
                    <td className="dept-desc-cell">{dept.description || "—"}</td>
                    <td>
                      <span className="dept-order-badge">{dept.sortOrder ?? 0}</span>
                    </td>
                    <td>
                      {typeof dept.memberCount === "number" ? (
                        <span className="pill pending dept-member-pill">
                          <Users size={13} /> {dept.memberCount}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      <div className="dept-row-actions">
                        <button
                          type="button"
                          className="dept-icon-btn"
                          onClick={() => openEdit(dept)}
                          aria-label={t("dept.edit")}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="dept-icon-btn dept-icon-btn--danger"
                          onClick={() => setDeleteTarget(dept)}
                          aria-label={t("dept.deleteTitle")}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="dept-mobile-list">
            {filtered.map((dept) => (
              <article key={dept.id} className="dept-mobile-card">
                <div className="dept-mobile-top">
                  <span className="avatar dept-avatar">
                    <Building2 size={16} />
                  </span>
                  <div className="dept-mobile-head">
                    <p className="dept-mobile-name">{dept.name}</p>
                    {dept.description ? (
                      <p className="dept-mobile-desc">{dept.description}</p>
                    ) : null}
                  </div>
                </div>
                <div className="dept-mobile-meta">
                  <span className="dept-order-badge">{t("dept.sortOrder")}: {dept.sortOrder ?? 0}</span>
                  {typeof dept.memberCount === "number" ? (
                    <span className="pill pending dept-member-pill">
                      <Users size={13} /> {dept.memberCount}
                    </span>
                  ) : null}
                </div>
                <div className="dept-mobile-actions">
                  <button
                    type="button"
                    className="dept-btn dept-btn--ghost"
                    onClick={() => openEdit(dept)}
                  >
                    <Pencil size={14} /> {t("dept.edit")}
                  </button>
                  <button
                    type="button"
                    className="dept-btn dept-btn--danger-ghost"
                    onClick={() => setDeleteTarget(dept)}
                  >
                    <Trash2 size={14} /> {t("dept.deleteTitle")}
                  </button>
                </div>
              </article>
            ))}
          </div>
          </>
        )}
      </div>

      {editor && (
        <div
          className="dept-modal"
          role="dialog"
          aria-modal="true"
          aria-label={t(editor.mode === "edit" ? "dept.edit" : "dept.add")}
        >
          <button
            type="button"
            className="dept-modal-backdrop"
            onClick={() => !saving && setEditor(null)}
            aria-label={t("dept.close")}
          />
          <div className="dept-dialog">
            <div className="dept-dialog-header">
              <span className="dept-dialog-icon" aria-hidden="true">
                <Building2 size={20} />
              </span>
              <div className="dept-dialog-header-text">
                <h2 className="dept-dialog-title">
                  {t(editor.mode === "edit" ? "dept.edit" : "dept.add")}
                </h2>
                <p className="dept-dialog-sub">{t("dept.subtitle")}</p>
              </div>
              <button
                type="button"
                className="dept-dialog-close"
                onClick={() => setEditor(null)}
                disabled={saving}
                aria-label={t("dept.close")}
              >
                <X size={18} />
              </button>
            </div>

            <div className="dept-dialog-body">
              <label className="dept-field">
                <span className="dept-field-label">{t("dept.name")}</span>
                <input
                  type="text"
                  className="dept-input"
                  placeholder={t("dept.namePlaceholder")}
                  value={editor.name}
                  onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                />
              </label>
              <label className="dept-field">
                <span className="dept-field-label">{t("dept.description")}</span>
                <input
                  type="text"
                  className="dept-input"
                  placeholder={t("dept.descriptionPlaceholder")}
                  value={editor.description}
                  onChange={(e) => setEditor({ ...editor, description: e.target.value })}
                />
              </label>
              <label className="dept-field">
                <span className="dept-field-label">{t("dept.sortOrder")}</span>
                <input
                  type="number"
                  className="dept-input"
                  value={editor.sortOrder}
                  onChange={(e) => setEditor({ ...editor, sortOrder: e.target.value })}
                />
                <span className="dept-field-hint">{t("dept.sortOrderHint")}</span>
              </label>
              {formError && (
                <p className="dept-form-error">
                  <AlertTriangle size={15} aria-hidden="true" /> {formError}
                </p>
              )}
            </div>

            <div className="dept-dialog-footer">
              <button
                type="button"
                className="dept-btn dept-btn--ghost"
                onClick={() => setEditor(null)}
                disabled={saving}
              >
                {t("dept.cancel")}
              </button>
              <button
                type="button"
                className="dept-btn dept-btn--primary"
                onClick={handleSave}
                disabled={saving}
              >
                {saving && <span className="dept-btn-spinner" aria-hidden="true" />}
                {saving ? t("dept.saving") : t("dept.save")}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div
          className="dept-modal"
          role="dialog"
          aria-modal="true"
          aria-label={t("dept.deleteTitle")}
        >
          <button
            type="button"
            className="dept-modal-backdrop"
            onClick={() => !deleting && setDeleteTarget(null)}
            aria-label={t("dept.close")}
          />
          <div className="dept-dialog dept-dialog--confirm">
            <div className="dept-dialog-header">
              <span className="dept-dialog-icon dept-dialog-icon--danger" aria-hidden="true">
                <Trash2 size={20} />
              </span>
              <div className="dept-dialog-header-text">
                <h2 className="dept-dialog-title">{t("dept.deleteTitle")}</h2>
              </div>
              <button
                type="button"
                className="dept-dialog-close"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                aria-label={t("dept.close")}
              >
                <X size={18} />
              </button>
            </div>

            <div className="dept-dialog-body">
              <p className="dept-confirm-text">
                {t("dept.deleteText")} <strong>{deleteTarget.name}</strong>?
              </p>
              <p className="dept-confirm-hint">{t("dept.deleteHint")}</p>
            </div>

            <div className="dept-dialog-footer">
              <button
                type="button"
                className="dept-btn dept-btn--ghost"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
              >
                {t("dept.cancel")}
              </button>
              <button
                type="button"
                className="dept-btn dept-btn--danger"
                onClick={handleDelete}
                disabled={deleting}
              >
                {deleting && <span className="dept-btn-spinner" aria-hidden="true" />}
                {deleting ? t("dept.deleting") : t("dept.yesDelete")}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}