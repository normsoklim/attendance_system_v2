// src/features/staff/components/staffPage.tsx

"use client";

import { useEffect, useMemo, useState, useRef } from "react";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { getStaffInitials, getAbsenceCountingStartDate, computeAbsentDates, computeLateEarlyDays, minutesFromTime, WORK_RULES } from "@/server/modules/attendance/utils/attendanceData";
import { useSession } from "@/app/lib/session-context";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import type { AttendanceSnapshot, EmployeeType, EmploymentStatus, StaffMember, WorkSchedule } from "@/shared/types";
import { staffKeys } from "../staff.keys";
import { useStaff } from "../hooks/use-staff";
import { dialog } from "@/components/common/dialog-manager";
import { Trash2, Edit2, X, LayoutGrid, List, Search, Send, Users, Camera, ChevronLeft, ChevronRight, UserRound, MoreHorizontal } from "lucide-react";
import { createPortal } from "react-dom";
import { formatDateDisplay } from "@/lib/format/dates";
import GlobalLoading from "@/components/layout/global-loading";
import { DataTable } from "@/components/common/DataTable";

type Translate = (key: TranslationKey) => string;

function isInternStaff(staff: { employeeType?: EmployeeType | null; appRole?: string | null; role?: string | null }): boolean {
  return staff.employeeType === "intern" || staff.appRole === "intern" || staff.role === "Internship";
}

function staffRoleText(staff: StaffMember, t: Translate): string {
  if (isInternStaff(staff)) return t("staff.internship");
  return staff.role || t("staff.staffRole");
}

/** Plain-text summary of how the used permission total is composed. */
function permissionBreakdownText(staff: StaffMember, t: Translate): string {
  if (staff.permissionExempt) return t("staff.notCounted");
  const b = staff.permissionBreakdown;
  if (!b) return "";
  return `${t("staff.breakdownApproved")} ${b.approved} · ${t("staff.breakdownRejected")} ${b.rejected} · ${t("staff.absent")} ${b.absent}`;
}

/** Small muted line showing the approved / rejected / absent breakdown. */
function PermissionBreakdown({ staff, t }: { staff: StaffMember; t: Translate }) {
  const text = permissionBreakdownText(staff, t);
  if (!text) return null;
  return <span className="staff-perm-breakdown">{text}</span>;
}

/**
 * Single "More" (⋯) trigger that manages a staff member. Hovering it drops
 * down a menu with every row action (Edit / Send QR / Remove); click or tap
 * toggles it for touch, and focus opens it for keyboard users. The menu is
 * portalled to <body> with fixed positioning so the table's horizontal
 * scroll wrapper never clips it.
 */
function StaffActionsMenu({
  staff,
  t,
  sendingQr,
  deleting,
  onEdit,
  onSendQr,
  onRemove,
}: {
  staff: StaffMember;
  t: Translate;
  sendingQr: boolean;
  deleting: boolean;
  onEdit: () => void;
  onSendQr: () => void;
  onRemove: () => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const justOpenedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const justOpenedRef = useRef(false);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const cancelClose = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = setTimeout(() => setOpen(false), 180);
  };

  const openMenu = () => {
    cancelClose();
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const menuWidth = 272;
      const menuHeight = 168;
      const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
      // Flip above the trigger when there is no room below (e.g. last rows).
      const top = rect.bottom + 6 + menuHeight > window.innerHeight
        ? Math.max(8, rect.top - menuHeight - 6)
        : rect.bottom + 6;
      setPos({ top, left });
    }
    // Marks the click that belongs to this same hover/tap so the trigger's
    // onClick does not immediately toggle the menu shut again.
    justOpenedRef.current = true;
    if (justOpenedTimerRef.current) clearTimeout(justOpenedTimerRef.current);
    justOpenedTimerRef.current = setTimeout(() => {
      justOpenedRef.current = false;
    }, 500);
    setOpen(true);
  };

  const closeMenu = () => {
    cancelClose();
    setOpen(false);
  };

  // Close on scroll / resize / Escape while open — the fixed position would
  // otherwise drift away from its trigger.
  useEffect(() => {
    if (!open) return;
    const onScroll = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => () => {
    cancelClose();
    if (justOpenedTimerRef.current) clearTimeout(justOpenedTimerRef.current);
  }, []);

  const runAction = (action: () => void) => () => {
    closeMenu();
    action();
  };

  const menu = open ? (
    <div
      ref={menuRef}
      className="staff-actions-dropdown"
      role="menu"
      aria-label={`${t("staff.moreActions")} ${staff.name}`}
      style={{ top: pos.top, left: pos.left }}
      onMouseEnter={cancelClose}
      onMouseLeave={scheduleClose}
    >
      <button
        type="button"
        role="menuitem"
        className="staff-actions-item staff-actions-item--edit"
        onClick={runAction(onEdit)}
      >
        <Edit2 size={15} aria-hidden="true" />
        <span>{t("staff.thEdit")}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className={`staff-actions-item ${staff.telegramConnected ? "staff-actions-item--telegram" : staff.email ? "staff-actions-item--mail" : "staff-actions-item--muted"}`}
        onClick={runAction(onSendQr)}
        disabled={sendingQr}
        title={staff.telegramConnected || staff.email ? t("staff.sendQr") : t("staff.sendQrNoChannel")}
      >
        <Send size={15} aria-hidden="true" />
        <span>{sendingQr ? t("staff.sendQrSending") : t("staff.sendQr")}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="staff-actions-item staff-actions-item--danger"
        onClick={runAction(onRemove)}
        disabled={deleting}
      >
        {deleting ? (
          <>
            <span className="staff-btn-spinner" aria-hidden="true" />
            <span>{t("staff.removing")}</span>
          </>
        ) : (
          <>
            <Trash2 size={15} aria-hidden="true" />
            <span>{t("staff.thRemove")}</span>
          </>
        )}
      </button>
    </div>
  ) : null;

  return (
    <span
      className="staff-actions-menu"
      onMouseEnter={openMenu}
      onMouseLeave={scheduleClose}
      onFocus={openMenu}
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null;
        if (!next || (!e.currentTarget.contains(next) && !menuRef.current?.contains(next))) {
          scheduleClose();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="staff-icon-btn staff-actions-trigger"
        title={t("staff.moreActions")}
        aria-label={`${t("staff.moreActions")} ${staff.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          // Touch taps fire mouseenter first; ignore the click that belongs
          // to that same tap so the menu stays open, toggle on later taps.
          if (open && !justOpenedRef.current) closeMenu();
          else if (!open) openMenu();
        }}
      >
        <MoreHorizontal size={18} aria-hidden="true" />
      </button>
      {menu && typeof document !== "undefined" ? createPortal(menu, document.body) : null}
    </span>
  );
}

const EMPLOYMENT_STATUSES: { value: EmploymentStatus; labelKey: TranslationKey; color: string }[] = [
  { value: "active", labelKey: "staff.statusActive", color: "#228822" },
  { value: "on_leave", labelKey: "staff.statusOnLeave", color: "#d97706" },
  { value: "suspended", labelKey: "staff.statusSuspended", color: "#ca8a04" },
  { value: "resigned", labelKey: "staff.statusResigned", color: "#dc2626" },
  { value: "terminated", labelKey: "staff.statusTerminated", color: "#991b1b" },
  { value: "retired", labelKey: "staff.statusRetired", color: "#475569" },
];

const EMPLOYMENT_STATUS_VALUES = EMPLOYMENT_STATUSES.map((s) => s.value);

const EMPLOYEE_TYPES: { value: EmployeeType; labelKey: TranslationKey }[] = [
  { value: "regular", labelKey: "staff.regular" },
  { value: "probation", labelKey: "staff.probation" },
  { value: "intern", labelKey: "staff.intern" },
];

const INTERN_SCHEDULES: { value: WorkSchedule; labelKey: TranslationKey }[] = [
  { value: "NORMAL", labelKey: "staff.scheduleFullDay" },
  { value: "MORNING_SHIFT", labelKey: "staff.scheduleMorning" },
  { value: "AFTERNOON_SHIFT", labelKey: "staff.scheduleAfternoon" },
];

function normalizeEmploymentStatus(value?: string | null): EmploymentStatus {
  return EMPLOYMENT_STATUS_VALUES.includes(value as EmploymentStatus)
    ? (value as EmploymentStatus)
    : "active";
}

function normalizeWorkSchedule(value?: string | null): WorkSchedule {
  return value === "MORNING_SHIFT" ||
    value === "AFTERNOON_SHIFT" ||
    value === "EARLY" ||
    value === "NORMAL"
    ? value
    : "NORMAL";
}

function statusColor(status?: string | null): string {
  return EMPLOYMENT_STATUSES.find((s) => s.value === normalizeEmploymentStatus(status))?.color ?? "#228822";
}

function statusPillClass(status?: string | null): string {
  return `status-${normalizeEmploymentStatus(status).replace(/_/g, "-")}`;
}

function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function todayIso() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

function phnomPenhTime24() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date()).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {} as Record<string, string>);
}

function getMonthOptions() {
  const monthSet = new Set<string>();
  const now = new Date();
  const currentYear = now.getFullYear();
  for (let m = 1; m <= 12; m++) {
    monthSet.add(`${currentYear}-${String(m).padStart(2, "0")}`);
  }
  const prevYear = currentYear - 1;
  for (let m = 1; m <= 12; m++) {
    monthSet.add(`${prevYear}-${String(m).padStart(2, "0")}`);
  }
  return Array.from(monthSet)
    .sort((a, b) => b.localeCompare(a))
    .map((value) => {
      const [year, month] = value.split("-").map(Number);
      const d = new Date(year, month - 1, 1);
      const label = d.toLocaleString("en-US", { month: "long", year: "numeric" });
      return { value, label };
    });
}

/** Every employee gets the same fixed annual permission allowance. */
const ANNUAL_PERMISSION_DAYS = 18;

function calcPermissionAllowance(t: Translate) {
  return {
    total: ANNUAL_PERMISSION_DAYS,
    period: "year" as const,
    label: `${ANNUAL_PERMISSION_DAYS} ${t("staff.daysPerYear")}`,
    manual: 0,
  };
}

function isEarlyCheckout(record: AttendanceSnapshot["records"][number]) {
  // An approved attendance correction (or a manual status change) can set the
  // status to "early_leave" without an early endOut timestamp, so honour the
  // status first — otherwise the Early count in the detail view misses it.
  if (record.status === "early_leave") return true;
  if (!record.checkOut) return false;
  if (record.note === "Early check out" || record.note?.includes("out-Early")) return true;
  return minutesFromTime(record.checkOut) < minutesFromTime(WORK_RULES.end);
}

/** Formats an ISO timestamp as a short 24h HH:MM string. */
function formatTime(iso?: string | null): string {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Phnom_Penh",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

/* ── Profile Edit Modal ────────────────────────────────────── */
function ProfileEditModal({
  staff,
  actorUserId,
  canChangeStatus,
  restrictToCore,
  onClose,
  onSaved,
}: {
  staff: StaffMember;
  actorUserId?: string;
  canChangeStatus?: boolean;
  /** Super admin may only edit start date, end date, department and status. */
  restrictToCore?: boolean;
  onClose: () => void;
  onSaved: (updated: StaffMember) => void;
}) {
  const { t } = useLanguage();
  const fileRef = useRef<HTMLInputElement>(null);
  const [photoPreview, setPhotoPreview] = useState(staff.photoUrl || "");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  // True when the user clicked "Remove" on an existing photo. Without this
  // flag the save sent no photo field at all and the server kept the old
  // photoUrl, so the removed photo silently came back after saving.
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [departmentsLoading, setDepartmentsLoading] = useState(true);
  const [departmentsError, setDepartmentsError] = useState(false);
  const [form, setForm] = useState({
    email: staff.email || "",
    phone: staff.phone || "",
    gender: staff.gender || "",
    dateOfBirth: staff.dateOfBirth || "",
    address: staff.address || "",
    employeeType: (staff.employeeType || "regular") as EmployeeType,
    workSchedule: normalizeWorkSchedule(staff.workSchedule),
    employmentStatus: normalizeEmploymentStatus(staff.employmentStatus),
    role: isInternStaff(staff) ? "Internship" : (staff.role || "Staff"),
    startDate: staff.startDate || "",
    endDate: staff.endDate || "",
    departmentId: staff.departmentId || "",
  });

  useEffect(() => {
    let active = true;
    setDepartmentsLoading(true);
    setDepartmentsError(false);
    fetch("/api/v1/departments", { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to load departments");
        return res.json();
      })
      .then((data) => {
        if (!active) return;
        const list: { id: string; name: string }[] = Array.isArray(data.departments)
          ? data.departments
          : [];
        setDepartments(list);
        // Pre-select the current department. Prefer the stored id, but fall back
        // to matching by name when the id is missing (stale/partial staff data).
        setForm((prev) => {
          if (prev.departmentId) return prev;
          const match = list.find((d) => d.name === staff.department);
          return match ? { ...prev, departmentId: match.id } : prev;
        });
      })
      .catch(() => {
        if (active) setDepartmentsError(true);
      })
      .finally(() => {
        if (active) setDepartmentsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [staff.department]);

  function handlePhotoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoFile(file);
    setPhotoRemoved(false);
    const reader = new FileReader();
    reader.onload = () => setPhotoPreview(reader.result as string);
    reader.readAsDataURL(file);
  }

  async function handleSave() {
    if (form.startDate && form.endDate && form.endDate < form.startDate) {
      void dialog.show({
        icon: "error",
        title: t("staff.invalidValue"),
        text: t("staff.invalidDateRange"),
        confirmButtonColor: "#086444",
      });
      return;
    }
    setSaving(true);
    try {
      const fd = new FormData();
      fd.append("staffId", staff.id);
      fd.append("actorUserId", actorUserId || "");
      // Privileged roles editing another user may only change core fields:
      // status, dates, department, employee type and the intern schedule.
      if (restrictToCore) {
        fd.append("employmentStatus", form.employmentStatus);
        fd.append("startDate", form.startDate);
        fd.append("endDate", form.endDate);
        fd.append("departmentId", form.departmentId);
        fd.append("employeeType", form.employeeType);
        fd.append(
          "workSchedule",
          form.employeeType === "intern" ? form.workSchedule : "NORMAL",
        );
      } else {
        if (photoFile) fd.append("photo", photoFile);
        else if (photoRemoved) fd.append("removePhoto", "1");
        fd.append("email", form.email);
        fd.append("phone", form.phone);
        fd.append("gender", form.gender);
        fd.append("dateOfBirth", form.dateOfBirth);
        fd.append("address", form.address);
        fd.append("role", form.role);
        fd.append("employeeType", form.employeeType);
        fd.append(
          "workSchedule",
          form.employeeType === "intern" ? form.workSchedule : "NORMAL",
        );
        fd.append("employmentStatus", form.employmentStatus);
        fd.append("startDate", form.startDate);
        fd.append("endDate", form.endDate);
        fd.append("departmentId", form.departmentId);
      }
      const res = await fetch("/api/v1/staff-profile", { method: "PATCH", body: fd });
      const data = await res.json().catch(() => ({}) as { staff?: StaffMember; error?: string });
      if (!res.ok) throw new Error(data.error || "Failed to save");
      onSaved(data.staff as StaffMember);
      onClose();
    } catch (err) {
      console.error(err);
      void dialog.show({
        icon: "error",
        title: t("staff.saveFailed"),
        text: err instanceof Error && err.message ? err.message : t("staff.saveFailedText"),
        confirmButtonColor: "#086444",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="staff-modal" role="dialog" aria-modal="true" aria-label={t("staff.signContract")}>
      <button type="button" className="staff-modal-backdrop" onClick={() => !saving && onClose()} aria-label={t("staff.close")} />
      <div className="staff-dialog staff-dialog--edit">
        <div className="staff-dialog-header">
          <span className="staff-dialog-icon" aria-hidden="true"><UserRound size={20} /></span>
          <div className="staff-dialog-header-text">
            <h2 className="staff-dialog-title">{t("staff.signContract")}</h2>
            <p className="staff-dialog-sub">{staff.name}{staff.department ? ` · ${staff.department}` : ""}</p>
          </div>
          <button type="button" className="staff-dialog-close" onClick={onClose} disabled={saving} aria-label={t("staff.close")}>
            <X size={18} />
          </button>
        </div>
        <div className="staff-dialog-body">

        {/* Photo Upload */}
        {!restrictToCore && <div className="staff-photo-row">
          <div className="staff-photo-box" onClick={() => fileRef.current?.click()}>
            {photoPreview ? (
              <img src={photoPreview} alt="Profile" className="staff-photo-img" />
            ) : (
              <Camera size={22} aria-hidden="true" />
            )}
          </div>
          <div className="staff-photo-actions">
            <div className="staff-photo-buttons">
              <button
                type="button"
                className="staff-btn staff-btn--ghost staff-btn--sm"
                onClick={() => fileRef.current?.click()}
              >
                {photoPreview ? t("staff.changePhoto") : t("staff.uploadPhoto")}
              </button>
              {photoPreview && (
                <button
                  type="button"
                  className="staff-photo-remove"
                  onClick={() => { setPhotoPreview(""); setPhotoFile(null); setPhotoRemoved(true); }}
                >
                  {t("staff.remove")}
                </button>
              )}
            </div>
            <p className="staff-field-hint">{t("staff.photoHint")}</p>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={handlePhotoChange}
          />
        </div>}

        {/* Detail Fields */}
        <div className="staff-dialog-fields">
          {!restrictToCore && <>
          <div className="field">
            <label>{t("staff.email")}</label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="staff@company.com"
            />
          </div>
          <div className="field">
            <label>{t("staff.phone")}</label>
            <input
              type="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="012 345 678"
            />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
            <div className="field">
              <label>{t("staff.gender")}</label>
              <select
                value={form.gender}
                onChange={(e) => setForm({ ...form, gender: e.target.value })}
              >
                <option value="">{t("staff.select")}</option>
                <option value="male">{t("staff.male")}</option>
                <option value="female">{t("staff.female")}</option>
                <option value="other">{t("staff.other")}</option>
              </select>
            </div>
            <div className="field">
              <label>{t("staff.dateOfBirth")}</label>
              <input
                type="date"
                value={form.dateOfBirth}
                onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
              />
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
            <div className="field">
              <label>{t("staff.workRole")}</label>
              <input value={form.role} disabled readOnly />
            </div>
          </div>
          </>}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
            <div className="field">
              <label>{t("staff.employeeType")}</label>
              <select
                value={form.employeeType}
                onChange={(e) => {
                  const employeeType = e.target.value as EmployeeType;
                  setForm((prev) => ({
                    ...prev,
                    employeeType,
                    workSchedule: employeeType === "intern" ? prev.workSchedule : "NORMAL",
                  }));
                }}
              >
                {EMPLOYEE_TYPES.map((option) => (
                  <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
                ))}
              </select>
            </div>
            {form.employeeType === "intern" && (
              <div className="field">
                <label>{t("staff.internSchedule")}</label>
                <select
                  value={form.workSchedule}
                  onChange={(e) => setForm({ ...form, workSchedule: e.target.value as WorkSchedule })}
                >
                  {INTERN_SCHEDULES.map((option) => (
                    <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
          {form.employeeType === "intern" && (
            <p className="staff-field-hint" style={{ margin: 0 }}>{t("staff.scheduleHint")}</p>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.75rem" }}>
            <div className="field">
              <label>{t("staff.startDate")}</label>
              <input
                type="date"
                value={form.startDate}
                onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              />
            </div>
            <div className="field">
              <label>{t("staff.endDate")}</label>
              <input
                type="date"
                value={form.endDate}
                min={form.startDate || undefined}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
              />
            </div>
          </div>
          <div className="field">
            <label>{t("staff.employmentStatusLabel")}</label>
            <select
              value={form.employmentStatus}
              onChange={(e) => setForm({ ...form, employmentStatus: e.target.value as EmploymentStatus })}
              disabled={!canChangeStatus}
              style={{ color: statusColor(form.employmentStatus), fontWeight: 700 }}
            >
              {EMPLOYMENT_STATUSES.map((option) => (
                <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>{t("staff.department")}</label>
            <select
              value={form.departmentId}
              onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
              disabled={departmentsLoading}
            >
              <option value="">{t("staff.noDepartment")}</option>
              {departments.map((dept) => (
                <option key={dept.id} value={dept.id}>{dept.name}</option>
              ))}
            </select>
            {departmentsError && (
              <p style={{ margin: "0.25rem 0 0", fontSize: "0.7rem", color: "var(--danger)" }}>
                {t("staff.departmentLoadFailed")}
              </p>
            )}
          </div>
          {!restrictToCore && <div className="field">
            <label>{t("staff.address")}</label>
            <textarea
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              placeholder={t("staff.homeAddress")}
              rows={2}
              style={{ resize: "vertical" }}
            />
          </div>}
        </div>

        </div>
        <div className="staff-dialog-footer">
          <button type="button" className="staff-btn staff-btn--ghost" onClick={onClose} disabled={saving}>
            {t("staff.cancel")}
          </button>
          <button type="button" className="staff-btn staff-btn--primary" onClick={handleSave} disabled={saving}>
            {saving && <span className="staff-btn-spinner" aria-hidden="true" />}
            {saving ? t("staff.saving") : t("staff.saveProfile")}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Compute attendance stats for a staff member in a given month ── */

/**
 * Pre-indexed lookup tables so the staff list never re-scans every record for
 * every row on every render. Built once per snapshot change and shared by both
 * the grid and the list views.
 */
type StaffStatsContext = {
  recordsByStaff: Map<string, AttendanceSnapshot["records"]>;
  absenceStartByStaff: Map<string, string>;
};

function buildStaffStatsContext(snapshot: AttendanceSnapshot): StaffStatsContext {
  const recordsByStaff = new Map<string, AttendanceSnapshot["records"]>();
  for (const record of snapshot.records) {
    const bucket = recordsByStaff.get(record.staffId);
    if (bucket) bucket.push(record);
    else recordsByStaff.set(record.staffId, [record]);
  }

  // Earliest recorded date per staff (absence counting starts here). Computed
  // once from the grouped records instead of re-filtering all records per day.
  const absenceStartByStaff = new Map<string, string>();
  for (const [staffId, records] of recordsByStaff) {
    let earliest: string | undefined;
    for (const record of records) {
      if (record.date && (!earliest || record.date < earliest)) earliest = record.date;
    }
    if (earliest) absenceStartByStaff.set(staffId, earliest);
  }

  return { recordsByStaff, absenceStartByStaff };
}

/** Distinct dates that appear anywhere in the system for a given month/year. */
function systemDaysForPeriod(records: AttendanceSnapshot["records"], period: string): Set<string> {
  const days = new Set<string>();
  for (const record of records) {
    if (record.date?.startsWith(period)) days.add(record.date);
  }
  return days;
}

function computeStaffMonthStats(
  staff: StaffMember,
  snapshot: AttendanceSnapshot,
  selectedMonth: string,
  todayStr: string,
  isPastCutoffToday: boolean,
  t: Translate,
  ctx?: StaffStatsContext,
  systemDays?: Set<string>,
) {
  const employeeType = staff.employeeType || "regular";
  const joinDate = staff.joinDate || new Date().toISOString().slice(0, 10);
  const scopedRecords = ctx?.recordsByStaff.get(staff.id) ?? snapshot.records.filter((r) => r.staffId === staff.id);
  const allRecords = scopedRecords.filter((r) => r.date?.startsWith(selectedMonth));

  const presentRecords = allRecords.filter((r) => !!r.checkIn);
  const lateRecords = allRecords.filter((r) =>
    r.status === "late" || r.note?.startsWith("Late") || r.note?.startsWith("in-Late")
  );
  const earlyRecords = allRecords.filter(isEarlyCheckout);
  const joinEventRecords = allRecords.filter((r) => r.status === "joined_event");

  const totalSystemDaysInMonth = systemDays
    ?? new Set(snapshot.records.filter((r) => r.date?.startsWith(selectedMonth)).map((r) => r.date));

  // Absence counting start: use the pre-indexed value, falling back to a fresh
  // computation for staff without a context entry.
  const absenceStart = ctx?.absenceStartByStaff.get(staff.id)
    || getAbsenceCountingStartDate(staff, snapshot.records);

  // Shared with the server's permission balance so the "Absent" column and the
  // permission deduction always show the same number.
  const absentDates = computeAbsentDates({
    staffId: staff.id,
    joinDate,
    records: snapshot.records,
    permissions: snapshot.permissions ?? [],
    corrections: snapshot.corrections ?? [],
    period: selectedMonth,
    todayStr,
    isPastCutoffToday,
    scopedRecords,
    systemDays: totalSystemDaysInMonth,
    absenceStart,
  });

  const present = presentRecords.length;
  const late = lateRecords.length;
  const early = earlyRecords.length;
  const joinEvent = joinEventRecords.length;
  const totalAbsentDays = absentDates.length;
  // Weighted late/early (0.5 per flagged session, 1 if both) — display only.
  const lateEarly = computeLateEarlyDays(allRecords);
  const isIntern = isInternStaff(staff);
  const allowance = calcPermissionAllowance(t);
  const used = staff.permissionUsedDays ?? 0;
  const remaining = Math.max(0, allowance.total - used);
  const usedPercent = allowance.total > 0 ? Math.min(100, Math.round((used / allowance.total) * 100)) : 0;

  // Per-status record lists used to populate the list-view dropdowns.
  const presentOptions = presentRecords.map((r) => ({
    date: r.date,
    label: `${formatDateDisplay(r.date)} · ${t("att.checkIn")} ${formatTime(r.checkIn)}`,
  }));
  const lateOptions = lateRecords.map((r) => ({
    date: r.date,
    label: `${formatDateDisplay(r.date)} · ${r.note || formatTime(r.checkIn)}`,
  }));
  const absentOptions = absentDates.map((date) => ({ date, label: formatDateDisplay(date) }));
  const earlyOptions = earlyRecords.map((r) => ({
    date: r.date,
    label: `${formatDateDisplay(r.date)} · ${t("att.checkOut")} ${formatTime(r.checkOut)}`,
  }));
  const joinEventOptions = joinEventRecords.map((r) => ({
    date: r.date,
    label: r.note || r.date,
  }));

  return {
    present, late, early, joinEvent, totalAbsentDays, lateEarly,
    presentOptions, lateOptions, absentOptions, earlyOptions, joinEventOptions,
    allowance, used, remaining, usedPercent, employeeType, isIntern, joinDate,
  };
}

function StaffDetailModal({
  staff,
  stats,
  onClose,
}: {
  staff: StaffMember;
  stats: ReturnType<typeof computeStaffMonthStats>;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const schedule = normalizeWorkSchedule(staff.workSchedule);
  const scheduleLabelKey =
    schedule === "MORNING_SHIFT"
      ? "staff.scheduleMorning"
      : schedule === "AFTERNOON_SHIFT"
        ? "staff.scheduleAfternoon"
        : "staff.scheduleFullDay";
  const details = [
    [t("staff.name"), staff.name],
    [t("staff.department"), staff.department],
    [t("staff.role"), staffRoleText(staff, t)],
    [t("staff.employmentStatusLabel"), t(EMPLOYMENT_STATUSES.find((s) => s.value === normalizeEmploymentStatus(staff.employmentStatus))?.labelKey ?? "staff.statusActive")],
    [t("staff.employeeType"), t(EMPLOYEE_TYPES.find((type) => type.value === (staff.employeeType || "regular"))?.labelKey ?? "staff.regular")],
    [t("staff.joinedSince"), formatDateDisplay(stats.joinDate)],
    [t("staff.startDate"), formatDateDisplay(staff.startDate)],
    [t("staff.endDate"), formatDateDisplay(staff.endDate)],
    [t("staff.email"), staff.email || "-"],
    [t("staff.phone"), staff.phone || "-"],
    [t("staff.gender"), staff.gender || "-"],
    [t("staff.dateOfBirth"), formatDateDisplay(staff.dateOfBirth)],
    [t("staff.address"), staff.address || "-"],
    ...(staff.employeeType === "intern"
      ? [[t("staff.internSchedule"), t(scheduleLabelKey)] as [string, string]]
      : []),
  ];

  return (
    <div className="staff-modal" role="dialog" aria-modal="true" aria-label={staff.name}>
      <button type="button" className="staff-modal-backdrop" onClick={onClose} aria-label={t("staff.close")} />
      <div className="staff-dialog staff-dialog--detail">
        <div className="staff-dialog-header">
          <div className="staff-detail-head-id">
            {staff.photoUrl ? (
              <Image src={staff.photoUrl} alt={staff.name} width={48} height={48} className="staff-detail-avatar-img" />
            ) : (
              <span className="avatar staff-detail-avatar">{getStaffInitials(staff.name)}</span>
            )}
            <div className="staff-dialog-header-text">
              <h2 className="staff-dialog-title staff-detail-name">{staff.name}</h2>
              <p className="staff-dialog-sub">{staff.department}</p>
            </div>
          </div>
          <button type="button" className="staff-dialog-close" onClick={onClose} aria-label={t("staff.closeDetails")} title={t("staff.close")}>
            <X size={18} />
          </button>
        </div>
        <div className="staff-dialog-body">

        <div className="staff-detail-stats">
          {[
            { label: t("staff.present"), value: stats.present, color: "var(--law)" },
            { label: t("staff.late"), value: stats.late, color: "var(--warning)" },
            { label: t("staff.absent"), value: stats.totalAbsentDays, color: "var(--danger, #c81e1e)" },
            { label: t("staff.early"), value: stats.early, color: "var(--company)" },
            { label: t("staff.joinEvent"), value: stats.joinEvent, color: "#0891b2" },
            { label: t("staff.lateEarly"), value: stats.lateEarly, color: "#d97706" },
          ].map(({ label, value, color }) => (
            <div key={label} style={{ padding: "0.55rem 0.35rem", background: "var(--surface-2)", borderRadius: 8 }}>
              <p style={{ margin: 0, fontWeight: 800, color }}>{value}</p>
              <p className="muted" style={{ margin: "0.15rem 0 0", fontSize: "0.68rem" }}>{label}</p>
            </div>
          ))}
        </div>

        <div className="staff-detail-grid">
          {details.map(([label, value]) => (
            <div key={label} style={{ padding: "0.65rem 0.75rem", background: "var(--surface-2)", borderRadius: 8, minWidth: 0 }}>
              <p className="muted" style={{ margin: 0, fontSize: "0.68rem", fontWeight: 700, textTransform: "uppercase" }}>{label}</p>
              <p style={{ margin: "0.2rem 0 0", fontWeight: 600, overflowWrap: "anywhere" }}>{value}</p>
            </div>
          ))}
          <div style={{ padding: "0.65rem 0.75rem", background: "var(--surface-2)", borderRadius: 8, gridColumn: "1 / -1" }}>
            <p className="muted" style={{ margin: 0, fontSize: "0.68rem", fontWeight: 700, textTransform: "uppercase" }}>{t("staff.permissionDaysLabel")}</p>
            <p style={{ margin: "0.2rem 0 0", fontWeight: 700, color: stats.remaining === 0 ? "var(--academy)" : "var(--law)" }}>
              {stats.remaining} {t("staff.left")} / {stats.allowance.total}
            </p>
            <p className="muted" style={{ margin: "0.15rem 0 0", fontSize: "0.75rem" }}>{stats.used} {t("staff.used")} · {stats.allowance.label}</p>
            <PermissionBreakdown staff={staff} t={t} />
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}

/* ── Main Staff Page ──────────────────────────────────────── */
type StaffTab = "all" | "staff" | "internship";
type StaffViewMode = "grid" | "list";
type AttendanceStatusKey = "present" | "late" | "absent" | "early" | "join_event";

type StaffStats = ReturnType<typeof computeStaffMonthStats>;

function attendanceCount(stats: StaffStats, status: AttendanceStatusKey) {
  if (status === "present") return stats.present;
  if (status === "late") return stats.late;
  if (status === "absent") return stats.totalAbsentDays;
  if (status === "join_event") return stats.joinEvent;
  return stats.early;
}

const ATTENDANCE_STATUS_OPTIONS: { value: AttendanceStatusKey; labelKey: TranslationKey; pill: string }[] = [
  { value: "present", labelKey: "staff.thPresent", pill: "present" },
  { value: "late", labelKey: "staff.thLate", pill: "late" },
  { value: "absent", labelKey: "staff.thAbsent", pill: "absent" },
  { value: "early", labelKey: "staff.thEarly", pill: "early" },
  { value: "join_event", labelKey: "staff.thJoinEvent", pill: "joined-event" },
];

export default function StaffPage() {
  const { t } = useLanguage();
  const { currentUser, snapshot, refresh } = useSession();
  const searchParams = useSearchParams();
  const searchParam = searchParams.get("search") || "";
  const [selectedMonth, setSelectedMonth] = useState(currentMonth());
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [detailStaff, setDetailStaff] = useState<StaffMember | null>(null);
  const [activeTab, setActiveTab] = useState<StaffTab>("all");
  const [viewMode, setViewMode] = useState<StaffViewMode>("list");
  const [staffSearch, setStaffSearch] = useState(searchParam);
  const [savingStatusId, setSavingStatusId] = useState<string | null>(null);
  const [sendingQrId, setSendingQrId] = useState<string | null>(null);
  const [deletingStaffId, setDeletingStaffId] = useState<string | null>(null);
  const [staffPage, setStaffPage] = useState(1);

  const queryClient = useQueryClient();
  const { data: staffData, isLoading: staffIsLoading } = useStaff();

  // Track initial load via sessionStorage so the loader only shows on the
  // very first visit, matching the profile page behaviour. Subsequent
  // navigations away and back render immediately from React Query cache.
  const hasInitialLoaded = useRef(
    typeof window !== "undefined" &&
      sessionStorage.getItem("staff-loaded") === "true"
  );
  const canSeeStaffLoader = ["super_admin", "admin", "boss", "hr"].includes(currentUser?.role ?? "");
  // NOTE: do not gate the initial value on canSeeStaffLoader — currentUser is
  // still null on the first render (session is restored from localStorage in
  // an effect), so the loader would never show on the first visit. The
  // loader UI itself only renders inside the canViewAllStaff section below.
  const [showLoader, setShowLoader] = useState(!hasInitialLoaded.current);

  useEffect(() => {
    if (!canSeeStaffLoader) return;
    if (!staffIsLoading && !hasInitialLoaded.current) {
      hasInitialLoaded.current = true;
      if (typeof window !== "undefined") {
        sessionStorage.setItem("staff-loaded", "true");
      }
      setShowLoader(false);
    }
  }, [staffIsLoading, canSeeStaffLoader]);

  // Refresh the cached attendance snapshot once on mount so the latest approved
  // corrections (which mutate the underlying Attendance rows) are reflected in
  // the early / late counts shown on the cards and in the "view detail" modal.
  // Without this the page reads a stale localStorage snapshot from before the
  // correction was approved, so the corrected early/late status is not counted.
  const hasRefreshedSnapshot = useRef(false);
  useEffect(() => {
    if (hasRefreshedSnapshot.current) return;
    hasRefreshedSnapshot.current = true;
    void refresh({ scope: "full" });
  }, [refresh]);

  // Keep the page search in sync when a staff member is opened from the topbar search.
  useEffect(() => {
    if (searchParam) setStaffSearch(searchParam);
  }, [searchParam]);

  // Derive the staff list from React Query cache, falling back to snapshot.
  // Memoised so the stats index below is not rebuilt on every render.
  const staffList: StaffMember[] = useMemo(
    () => staffData ?? snapshot?.staff ?? [],
    [staffData, snapshot],
  );

  // Separate the current user's card from the rest
  const myStaffCard = staffList.find((s) => s.id === currentUser?.staffId) || null;
  const canViewAllStaff = currentUser?.role === "boss" || currentUser?.role === "hr" || currentUser?.role === "super_admin" || currentUser?.role === "admin";
  // HR, boss, admin and super_admin may change employment status.
  const canChangeStatus = currentUser?.role === "boss" || currentUser?.role === "admin" || currentUser?.role === "hr" || currentUser?.role === "super_admin";
  const allOtherStaff = canViewAllStaff
    ? staffList.filter((s) => s.id !== currentUser?.staffId)
    : [];

  // Filter by tab
  const tabbedOtherStaff = activeTab === "all"
    ? allOtherStaff
    : activeTab === "staff"
      ? allOtherStaff.filter((s) => !isInternStaff(s))
      : allOtherStaff.filter((s) => isInternStaff(s));
  const staffSearchTerm = staffSearch.trim().toLowerCase();
  const otherStaff = staffSearchTerm
    ? tabbedOtherStaff.filter((staff) => [
        staff.name,
        staff.role,
        staff.department,
        staff.phone,
        staff.email,
        staff.cardId,
      ].filter(Boolean).some((value) => String(value).toLowerCase().includes(staffSearchTerm)))
    : tabbedOtherStaff;

  const monthOptions = getMonthOptions();
  const todayStr = todayIso();
  const parts = phnomPenhTime24();
  const currentHour = parseInt(parts.hour, 10);
  const isPastCutoffToday = currentHour >= 13;

  // Single-pass stats index. Built once per data change and shared by the grid
  // and the list so neither view re-scans every attendance record per row.
  const statsContext = useMemo(() => buildStaffStatsContext(snapshot), [snapshot]);
  const monthSystemDays = useMemo(
    () => systemDaysForPeriod(snapshot.records, selectedMonth),
    [snapshot, selectedMonth],
  );
  const monthStatsById = useMemo(() => {
    const map = new Map<string, StaffStats>();
    for (const staff of staffList) {
      map.set(staff.id, computeStaffMonthStats(staff, snapshot, selectedMonth, todayStr, isPastCutoffToday, t, statsContext, monthSystemDays));
    }
    return map;
  }, [staffList, snapshot, selectedMonth, todayStr, isPastCutoffToday, t, statsContext, monthSystemDays]);

  const otherStaffRows = otherStaff.map((staff) => ({
    staff,
    stats: monthStatsById.get(staff.id) ?? computeStaffMonthStats(staff, snapshot, selectedMonth, todayStr, isPastCutoffToday, t, statsContext, monthSystemDays),
  }));

  // Pagination for the staff list (10 per page), shared by grid and list views.
  const STAFF_PAGE_SIZE = 10;
  const staffTotalPages = Math.max(1, Math.ceil(otherStaffRows.length / STAFF_PAGE_SIZE));
  const staffPageClamped = Math.min(staffPage, staffTotalPages);
  const paginatedStaffRows = otherStaffRows.slice(
    (staffPageClamped - 1) * STAFF_PAGE_SIZE,
    staffPageClamped * STAFF_PAGE_SIZE
  );

  useEffect(() => {
    setStaffPage(1);
  }, [activeTab, staffSearch]);

  function handleProfileSaved(updated: StaffMember) {
    queryClient.setQueryData(staffKeys.list(), (prev: StaffMember[] | undefined) =>
      prev ? prev.map((s) => (s.id === updated.id ? { ...s, ...updated } : s)) : prev
    );
  }

  async function changeEmploymentStatus(staff: StaffMember, nextStatus: EmploymentStatus) {
    if (!canChangeStatus) return;
    const current = normalizeEmploymentStatus(staff.employmentStatus);
    if (current === nextStatus) return;
    setSavingStatusId(staff.id);
    try {
      const res = await fetch("/api/v1/staff-profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId: staff.id,
          actorUserId: currentUser?.id,
          employmentStatus: nextStatus,
        }),
      });
      const data = await res.json().catch(() => ({}) as { staff?: StaffMember; error?: string });
      if (!res.ok) throw new Error(data.error || "Failed to save");
      queryClient.setQueryData(staffKeys.list(), (prev: StaffMember[] | undefined) =>
        prev
          ? prev.map((s) =>
              s.id === staff.id
                ? { ...s, employmentStatus: nextStatus, ...(data.staff ?? {}) }
                : s
            )
          : prev
      );
      void dialog.show({ icon: "success", title: t("staff.updated"), text: t("staff.statusUpdated"), confirmButtonColor: "#086444", timer: 1500, timerProgressBar: true });
    } catch (err) {
      console.error(err);
      void dialog.show({ icon: "error", title: t("staff.savePermFailed"), text: err instanceof Error ? err.message : t("staff.statusSaveFailed"), confirmButtonColor: "#086444" });
    } finally {
      setSavingStatusId(null);
    }
  }

  async function handleDeleteStaff(staff: StaffMember) {
    const result = await dialog.show({
      title: t("staff.removeTitle"),
      html: `${t("staff.removeQuestion")} <strong>${staff.name}</strong>?<br/><span style="color:#6b7280;font-size:0.85rem">${t("staff.removeHint")}</span>`,
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#dc2626",
      cancelButtonColor: "#6b7280",
      confirmButtonText: t("staff.yesRemove"),
      cancelButtonText: t("staff.cancel"),
    });

    if (!result.isConfirmed) return;

    // Show a loading dialog while the remove request is in flight (the
    // actions menu has already closed, so the button spinner is not visible).
    dialog.show({
      title: t("staff.removing"),
      text: t("staff.removingText"),
      icon: "loading",
      showCancelButton: false,
      showCloseButton: false,
      allowOutsideClick: false,
    });

    setDeletingStaffId(staff.id);
    try {
      // The DELETE handler requires actorUserId to authorize the caller;
      // omitting it made every Remove attempt fail with 400.
      const actorId = encodeURIComponent(currentUser?.id ?? "");
      const res = await fetch(`/api/v1/staff-profile?staffId=${staff.id}&actorUserId=${actorId}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}) as { error?: string });
      if (!res.ok) throw new Error(data.error || "Failed to remove");
      queryClient.setQueryData(staffKeys.list(), (prev: StaffMember[] | undefined) =>
        prev ? prev.filter((s) => s.id !== staff.id) : prev
      );
      dialog.close();
      void dialog.show({
        icon: "success",
        title: t("staff.removed"),
        text: `${staff.name} ${t("staff.removedText")}`,
        confirmButtonColor: "#086444",
      });
    } catch (err) {
      dialog.close();
      console.error(err);
      void dialog.show({
        icon: "error",
        title: t("staff.removeFailed"),
        text: err instanceof Error && err.message ? err.message : t("staff.removeFailedText"),
        confirmButtonColor: "#086444",
      });
    } finally {
      setDeletingStaffId(null);
    }
  }

  /**
   * Push an attendance QR code to the employee's own Telegram chat. The admin /
   * HR / boss / super admin first chooses whether to send the Check-In or the
   * Check-Out QR. Only enabled for an employee with an active Telegram
   * connection; the server re-checks the actor role and connection.
   */
  async function sendQrToTelegram(staff: StaffMember) {
    if (!canViewAllStaff) return;
    if (!staff.telegramConnected && !staff.email) {
      void dialog.show({
        icon: "warning",
        title: t("staff.sendQrNoChannel"),
        text: t("staff.sendQrNoChannel"),
        confirmButtonColor: "#086444",
      });
      return;
    }

    // Ask which QR to send: confirm = Check-In, deny = Check-Out.
    const choice = await dialog.show({
      icon: "info",
      title: t("staff.sendQrChooseTitle"),
      text: t("staff.sendQrChooseText"),
      showCancelButton: true,
      showDenyButton: true,
      confirmButtonText: t("staff.sendQrCheckIn"),
      denyButtonText: t("staff.sendQrCheckOut"),
      cancelButtonText: t("staff.cancel"),
      confirmButtonColor: "#2563eb",
      denyButtonColor: "#0088cc",
      cancelButtonColor: "#6b7280",
    });
    if (!choice.isConfirmed && !choice.isDenied) return; // cancelled
    const category = choice.isConfirmed ? "check-in" : "check-out";

    setSendingQrId(staff.id);
    try {
      const res = await fetch("/api/v1/attendance/send-qr-telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ staffId: staff.id, category }),
      });
      const data = (await res.json().catch(() => ({})) as { error?: string });
      if (!res.ok) throw new Error(data.error || t("staff.sendQrFailedText"));
      void dialog.show({
        icon: "success",
        title: t("staff.sendQrTitle"),
        text: t("staff.sendQrText"),
        confirmButtonColor: "#086444",
        timer: 1800,
        timerProgressBar: true,
      });
    } catch (err) {
      void dialog.show({
        icon: "error",
        title: t("staff.sendQrFailed"),
        text: err instanceof Error && err.message ? err.message : t("staff.sendQrFailedText"),
        confirmButtonColor: "#086444",
      });
    } finally {
      setSendingQrId(null);
    }
  }

  // Header row shared by the loading state and the populated staff table so the
  // columns stay identical while the staff list is still being fetched.
  const staffTableHeader = (
      <tr>
        <th>{t("staff.thStaff")}</th>
        <th>{t("staff.thRole")}</th>
        <th>{t("staff.department")}</th>
        <th>{t("staff.employmentStatusLabel")}</th>
        <th>{t("staff.thJoined")}</th>
        <th>{t("staff.startDate")}</th>
        <th>{t("staff.endDate")}</th>
        {ATTENDANCE_STATUS_OPTIONS.map((o) => (
          <th key={o.value}>{t(o.labelKey)}</th>
        ))}
        <th>{t("staff.thPermission")}</th>
        <th className="data-table__actions">{t("staff.actions")}</th>
      </tr>
  );

  return (
    <section className="dashboard-page staff-page">
      <header className="page-header">
        <div className="dashboard-header-copy">
          <p className="eyebrow">{t("staff.eyebrow")}</p>
          <h1 className="page-title">{currentUser?.role === "staff" || currentUser?.role === "intern" ? t("staff.myProfile") : t("staff.title")}</h1>
          <p className="page-subtitle">
            <Users size={14} aria-hidden="true" />
            {t("staff.subtitle")}
          </p>
        </div>
        {canViewAllStaff && (
          <div className="dashboard-header-meta">
            <div className="metric-chip">
              <span className="metric-value">{staffList.length}</span>
              <p className="muted">{t("staff.all")}</p>
            </div>
            <label className="staff-month-filter" htmlFor="month-filter">
              <span>{t("staff.month")}</span>
              <select
                id="month-filter"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
              >
                {monthOptions.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </label>
          </div>
        )}
      </header>

      {/* ── Current user's own card (Staff / Intern only) – always at the top ── */}
      {myStaffCard && (currentUser?.role === "staff" || currentUser?.role === "intern") && (() => {
        const staff = myStaffCard;
        const stats = monthStatsById.get(staff.id) ?? computeStaffMonthStats(staff, snapshot, selectedMonth, todayStr, isPastCutoffToday, t, statsContext, monthSystemDays);

        return (
          <article className="card staff-profile-card" key={staff.id}>
            {/* Profile Block */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flex: 1, minWidth: 0 }}>
                {staff.photoUrl ? (
                  <img src={staff.photoUrl} alt={staff.name} style={{ width: 96, height: 96, borderRadius: 20, objectFit: "cover", flexShrink: 0, border: "2px solid var(--line-light)" }} />
                ) : (
                  <span className="avatar" style={{ width: "96px", height: "96px", fontSize: "1.6rem", flexShrink: 0, borderRadius: 20 }}>{getStaffInitials(staff.name)}</span>
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                   <p style={{ margin: 0, fontSize: "0.7rem", fontWeight: 700, color: "var(--company)", textTransform: "uppercase", letterSpacing: "0.05em" }}>{t("staff.yourProfile")}</p>
                  <p className="item-title" style={{ fontSize: "1rem", margin: "2px 0 0" }}>{staff.name}</p>
                  <p className="muted" style={{ fontSize: "0.78rem", margin: "2px 0 0" }}>{staff.department || "-"}</p>
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "0.35rem", flexShrink: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap", justifyContent: "flex-end" }}>
                  <span className={`pill ${statusPillClass(staff.employmentStatus)}`} style={{ fontSize: "0.75rem", display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                    <span style={{ width: 7, height: 7, borderRadius: "50%", background: statusColor(staff.employmentStatus), display: "inline-block" }} />
                    {t(EMPLOYMENT_STATUSES.find((s) => s.value === normalizeEmploymentStatus(staff.employmentStatus))?.labelKey ?? "staff.statusActive")}
                  </span>
                </div>
                <button
                  onClick={() => setEditingStaff(staff)}
                  style={{
                    fontSize: "0.75rem", fontWeight: 600, color: "#fff",
                    background: "var(--company)", border: "none", borderRadius: 8,
                    padding: "0.35rem 0.75rem", cursor: "pointer",
                  }}
                >
                   {t("staff.editProfile")}
                </button>
              </div>
            </div>

            {/* Position / Role / Joined Info */}
            <div className="staff-info-grid" style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "0.5rem" }}>
              <div className="staff-info-tile" style={{ padding: "0.5rem 0.65rem", background: "var(--surface)", borderRadius: "10px", border: "1px solid var(--border)" }}>
                <p style={{ margin: 0, fontSize: "0.65rem", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>{t("staff.role")}</p>
                <p style={{ margin: "2px 0 0", fontSize: "0.85rem", fontWeight: 600, color: "var(--ink)" }}>{staffRoleText(staff, t)}</p>
              </div>
              <div className="staff-info-tile" style={{ padding: "0.5rem 0.65rem", background: "var(--surface)", borderRadius: "10px", border: "1px solid var(--border)" }}>
                <p style={{ margin: 0, fontSize: "0.65rem", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>{t("staff.joinedSince")}</p>
                <p style={{ margin: "2px 0 0", fontSize: "0.85rem", fontWeight: 600, color: "var(--ink)" }}>{formatDateDisplay(stats.joinDate)}</p>
              </div>
              <div className="staff-info-tile" style={{ padding: "0.5rem 0.65rem", background: "var(--surface)", borderRadius: "10px", border: "1px solid var(--border)" }}>
                <p style={{ margin: 0, fontSize: "0.65rem", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>{t("staff.startDate")}</p>
                <p style={{ margin: "2px 0 0", fontSize: "0.85rem", fontWeight: 600, color: "var(--ink)" }}>{formatDateDisplay(staff.startDate)}</p>
              </div>
              <div className="staff-info-tile" style={{ padding: "0.5rem 0.65rem", background: "var(--surface)", borderRadius: "10px", border: "1px solid var(--border)" }}>
                <p style={{ margin: 0, fontSize: "0.65rem", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>{t("staff.endDate")}</p>
                <p style={{ margin: "2px 0 0", fontSize: "0.85rem", fontWeight: 600, color: "var(--ink)" }}>{formatDateDisplay(staff.endDate)}</p>
              </div>
            </div>

            {(staff.email || staff.phone || staff.gender || staff.address) && (
              <div style={{ display: "grid", gap: "0.3rem", padding: "0.65rem 0.75rem", borderRadius: 10, background: "var(--surface-2)", fontSize: "0.78rem" }}>
                {staff.email && <p style={{ margin: 0 }}><strong>{t("staff.email")}:</strong> {staff.email}</p>}
                {staff.phone && <p style={{ margin: 0 }}><strong>{t("staff.phone")}:</strong> {staff.phone}</p>}
                {staff.gender && <p style={{ margin: 0 }}><strong>{t("staff.gender")}:</strong> {staff.gender}</p>}
                {staff.dateOfBirth && <p style={{ margin: 0 }}><strong>{t("staff.dob")}:</strong> {formatDateDisplay(staff.dateOfBirth)}</p>}
                {staff.address && <p style={{ margin: 0 }}><strong>{t("staff.address")}:</strong> {staff.address}</p>}
              </div>
            )}

            {/* Attendance Stats Grid */}
            <div className="staff-stat-grid" style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: "0.4rem", textAlign: "center" }}>
              {[
                 { label: t("staff.present"), value: stats.present, color: "var(--law)" },
                 { label: t("staff.late"), value: stats.late, color: "var(--warning)" },
                 { label: t("staff.absent"), value: stats.totalAbsentDays, color: "var(--danger, #c81e1e)" },
                 { label: t("staff.earlyOut"), value: stats.early, color: "var(--company)" },
                 { label: t("staff.joinEvent"), value: stats.joinEvent, color: "#0891b2" },
                 { label: t("staff.lateEarly"), value: stats.lateEarly, color: "#d97706" },
              ].map(({ label, value, color }) => (
                <div className="staff-stat-tile" key={label} style={{ padding: "0.5rem 0.25rem", background: "var(--surface)", borderRadius: "8px", border: "1px solid var(--border)" }}>
                  <p style={{ fontSize: "1.25rem", fontWeight: 700, color, margin: "2px 0" }}>{value}</p>
                  <p className="muted" style={{ fontSize: "0.7rem", margin: 0, lineHeight: 1.2 }}>{label}</p>
                </div>
              ))}
            </div>

            {/* Permission Allowance Bar */}
            <div className="staff-perm" style={{ padding: "0.75rem", background: "var(--surface)", borderRadius: "8px", border: "1px solid var(--border)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.4rem", gap: "0.5rem" }}>
                <p style={{ fontWeight: 600, fontSize: "0.85rem", margin: 0 }}>{t("staff.permissionDays")}</p>
                <span style={{ fontSize: "0.85rem", color: stats.remaining === 0 ? "var(--academy)" : "var(--law)", fontWeight: 700, whiteSpace: "nowrap" }}>
                  {stats.remaining} {t("staff.left")} / {stats.allowance.total}
                </span>
              </div>
              <div style={{ height: "7px", background: "var(--border)", borderRadius: "4px" }}>
                <div style={{ width: `${stats.usedPercent}%`, height: "100%", borderRadius: "4px", background: stats.usedPercent >= 100 ? "var(--academy)" : stats.usedPercent >= 70 ? "var(--warning)" : "var(--law)", transition: "width 0.3s ease" }} />
              </div>
              <p className="muted" style={{ fontSize: "0.75rem", marginTop: "0.3rem" }}>
                {stats.used} {t("staff.used")} · {stats.allowance.label}
              </p>
              <PermissionBreakdown staff={staff} t={t} />
            </div>
          </article>
        );
      })()}

      {/* ── Other staff: Tabs + Grid ── */}
      {canViewAllStaff && (allOtherStaff.length > 0 || showLoader) && (
        <>
          <div className="card dashboard-records-card staff-records-card">
            <div className="card-header staff-records-head">
              <div className="card-title-section">
                <h2 className="section-title">{t("staff.title")}</h2>
                <p className="muted">
                  {otherStaffRows.length} {t("staff.all")}
                </p>
              </div>
              <div className="staff-records-tools">
                <div className="staff-search">
                  <Search size={16} aria-hidden="true" />
                  <input
                    id="staff-search"
                    type="search"
                    value={staffSearch}
                    onChange={(event) => setStaffSearch(event.target.value)}
                    placeholder={t("staff.search")}
                    aria-label={t("staff.search")}
                  />
                  {staffSearch && (
                    <button type="button" className="staff-search-clear" onClick={() => setStaffSearch("")} aria-label={t("staff.close")}>
                      <X size={14} />
                    </button>
                  )}
                </div>
                <div className="staff-view-toggle" role="group" aria-label={t("staff.listView")}>
                  <button
                    className={`staff-view-btn ${viewMode === "grid" ? "is-active" : ""}`}
                    type="button"
                    onClick={() => setViewMode("grid")}
                    aria-label={t("staff.gridView")}
                    title={t("staff.gridView")}
                    aria-pressed={viewMode === "grid"}
                  >
                    <LayoutGrid size={16} />
                  </button>
                  <button
                    className={`staff-view-btn ${viewMode === "list" ? "is-active" : ""}`}
                    type="button"
                    onClick={() => setViewMode("list")}
                    aria-label={t("staff.listView")}
                    title={t("staff.listView")}
                    aria-pressed={viewMode === "list"}
                  >
                    <List size={16} />
                  </button>
                </div>
              </div>
            </div>

            <div className="staff-tabs" role="tablist" aria-label={t("staff.title")}>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "all"}
                className={`staff-tab ${activeTab === "all" ? "is-active" : ""}`}
                onClick={() => setActiveTab("all")}
              >
                {t("staff.all")} ({allOtherStaff.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "staff"}
                className={`staff-tab ${activeTab === "staff" ? "is-active" : ""}`}
                onClick={() => setActiveTab("staff")}
              >
                {t("staff.staffTab")} ({allOtherStaff.filter((s) => !isInternStaff(s)).length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "internship"}
                className={`staff-tab ${activeTab === "internship" ? "is-active" : ""}`}
                onClick={() => setActiveTab("internship")}
              >
                {t("staff.interns")} ({allOtherStaff.filter((s) => isInternStaff(s)).length})
              </button>
            </div>

          {showLoader ? (
            viewMode === "grid" ? (
              <div className="staff-state">
                <GlobalLoading loading message={t("staff.loading")} />
              </div>
            ) : (
              <DataTable header={staffTableHeader} minWidth="960px" wrapClassName="staff-table-wrap" className="staff-table">
                <tr>
                  <td colSpan={14}>
                    <div className="staff-table-loader">
                      <GlobalLoading loading message={t("staff.loading")} />
                    </div>
                  </td>
                </tr>
              </DataTable>
            )
          ) : otherStaffRows.length === 0 ? (
            <div className="staff-state">
              <span className="staff-state-icon" aria-hidden="true"><Users size={22} /></span>
              <p className="staff-state-title">{t("staff.noMatch")}</p>
            </div>
          ) : viewMode === "grid" ? (
          <div className="staff-grid">
          {paginatedStaffRows.map(({ staff, stats }) => {
            return (
              <article className="staff-grid-card" key={staff.id}>

                {/* Profile Block */}
                <div style={{ display: "flex", alignItems: "flex-start", gap: "0.75rem" }}>
                  {/* Photo or Initials */}
                  {staff.photoUrl ? (
                    <img
                      src={staff.photoUrl}
                      alt={staff.name}
                      style={{
                        width: 96, height: 96, borderRadius: 20, objectFit: "cover",
                        flexShrink: 0, border: "2px solid var(--line-light)",
                      }}
                    />
                  ) : (
                    <span className="avatar" style={{ width: "96px", height: "96px", fontSize: "1.6rem", flexShrink: 0, borderRadius: 20 }}>
                      {getStaffInitials(staff.name)}
                    </span>
                  )}
                  <div
                    style={{ flex: 1, minWidth: 0, cursor: "pointer" }}
                    onClick={() => setDetailStaff(staff)}
                    title={t("staff.viewDetails")}
                    role="button"
                  >
                    <p className="item-title" style={{ fontSize: "1rem", margin: 0 }}>{staff.name}</p>
                    <p className="muted" style={{ fontSize: "0.78rem", margin: "2px 0 0" }}>{staff.department || "-"}</p>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "0.35rem" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap", justifyContent: "flex-end" }}>
                      <span className={`pill ${statusPillClass(staff.employmentStatus)}`} style={{ flexShrink: 0, fontSize: "0.75rem", display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
                        <span style={{ width: 7, height: 7, borderRadius: "50%", background: statusColor(staff.employmentStatus), display: "inline-block" }} />
                        {t(EMPLOYMENT_STATUSES.find((s) => s.value === normalizeEmploymentStatus(staff.employmentStatus))?.labelKey ?? "staff.statusActive")}
                      </span>
                    </div>
                    <StaffActionsMenu
                      staff={staff}
                      t={t}
                      sendingQr={sendingQrId === staff.id}
                      deleting={deletingStaffId === staff.id}
                      onEdit={() => setEditingStaff(staff)}
                      onSendQr={() => void sendQrToTelegram(staff)}
                      onRemove={() => void handleDeleteStaff(staff)}
                    />
                  </div>
                </div>

                {/* Role / Position / Joined Info */}
            <div className="staff-my-info-grid" style={{ display: "grid", gap: "0.5rem" }}>
                  <div className="staff-info-tile" style={{ padding: "0.5rem 0.65rem", background: "var(--surface)", borderRadius: "10px", border: "1px solid var(--border)" }}>
                    <p style={{ margin: 0, fontSize: "0.65rem", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>{t("staff.role")}</p>
                    <p style={{ margin: "2px 0 0", fontSize: "0.85rem", fontWeight: 600, color: "var(--ink)" }}>{staffRoleText(staff, t)}</p>
                  </div>
                  <div className="staff-info-tile" style={{ padding: "0.5rem 0.65rem", background: "var(--surface)", borderRadius: "10px", border: "1px solid var(--border)" }}>
                    <p style={{ margin: 0, fontSize: "0.65rem", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>{t("staff.joinedSince")}</p>
                    <p style={{ margin: "2px 0 0", fontSize: "0.85rem", fontWeight: 600, color: "var(--ink)" }}>{formatDateDisplay(stats.joinDate)}</p>
                  </div>
                  <div className="staff-info-tile" style={{ padding: "0.5rem 0.65rem", background: "var(--surface)", borderRadius: "10px", border: "1px solid var(--border)" }}>
                    <p style={{ margin: 0, fontSize: "0.65rem", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>{t("staff.startDate")}</p>
                    <p style={{ margin: "2px 0 0", fontSize: "0.85rem", fontWeight: 600, color: "var(--ink)" }}>{formatDateDisplay(staff.startDate)}</p>
                  </div>
                  <div className="staff-info-tile" style={{ padding: "0.5rem 0.65rem", background: "var(--surface)", borderRadius: "10px", border: "1px solid var(--border)" }}>
                    <p style={{ margin: 0, fontSize: "0.65rem", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>{t("staff.endDate")}</p>
                    <p style={{ margin: "2px 0 0", fontSize: "0.85rem", fontWeight: 600, color: "var(--ink)" }}>{formatDateDisplay(staff.endDate)}</p>
                  </div>
                  <div className="staff-info-tile" style={{ padding: "0.5rem 0.65rem", background: "var(--surface)", borderRadius: "10px", border: "1px solid var(--border)" }}>
                    <p style={{ margin: 0, fontSize: "0.65rem", fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>{t("staff.employmentStatusLabel")}</p>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", marginTop: 2 }}>
                      <span style={{ width: 8, height: 8, borderRadius: "50%", background: statusColor(staff.employmentStatus), flexShrink: 0 }} />
                      <select
                        value={normalizeEmploymentStatus(staff.employmentStatus)}
                        onChange={(e) => void changeEmploymentStatus(staff, e.target.value as EmploymentStatus)}
                        disabled={savingStatusId === staff.id || !canChangeStatus}
                        title={t("staff.employmentStatusLabel")}
                        style={{
                          border: "none", background: "transparent", padding: 0, margin: 0,
                          fontSize: "0.85rem", fontWeight: 700, cursor: canChangeStatus ? "pointer" : "default",
                          color: statusColor(staff.employmentStatus), outline: "none",
                        }}
                      >
                        {EMPLOYMENT_STATUSES.map((option) => (
                          <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {/* Profile Details (if any extra info exists) */}
                {(staff.email || staff.phone || staff.gender || staff.address) && (
                  <div style={{
                    display: "grid", gap: "0.3rem",
                    padding: "0.65rem 0.75rem", borderRadius: 10,
                    background: "var(--surface-2)", fontSize: "0.78rem",
                  }}>
                    {staff.email && <p style={{ margin: 0 }}><strong>{t("staff.email")}:</strong> {staff.email}</p>}
                    {staff.phone && <p style={{ margin: 0 }}><strong>{t("staff.phone")}:</strong> {staff.phone}</p>}
                    {staff.gender && <p style={{ margin: 0 }}><strong>{t("staff.gender")}:</strong> {staff.gender}</p>}
                    {staff.dateOfBirth && <p style={{ margin: 0 }}><strong>{t("staff.dob")}:</strong> {formatDateDisplay(staff.dateOfBirth)}</p>}
                    {staff.address && <p style={{ margin: 0 }}><strong>{t("staff.address")}:</strong> {staff.address}</p>}
                  </div>
                )}

                {/* Attendance Stats Grid */}
            <div className="staff-my-stats-grid" style={{ display: "grid", gap: "0.4rem", textAlign: "center" }}>
                  {[
                    { label: t("staff.present"), value: stats.present, color: "var(--law)" },
                    { label: t("staff.late"), value: stats.late, color: "var(--warning)" },
                    { label: t("staff.absent"), value: stats.totalAbsentDays, color: "var(--danger, #c81e1e)" },
                    { label: t("staff.early"), value: stats.early, color: "var(--company)" },
                    { label: t("staff.joinEvent"), value: stats.joinEvent, color: "#0891b2" },
                    { label: t("staff.lateEarly"), value: stats.lateEarly, color: "#d97706" },
                  ].map(({ label, value, color }) => (
                    <div className="staff-stat-tile" key={label} style={{ padding: "0.5rem 0.25rem", background: "var(--surface)", borderRadius: "8px", border: "1px solid var(--border)" }}>
                      <p style={{ fontSize: "1.25rem", fontWeight: 700, color, margin: 0 }}>{value}</p>
                      <p className="muted" style={{ fontSize: "0.7rem", margin: "2px 0 0", lineHeight: 1.2 }}>{label}</p>
                    </div>
                  ))}
                </div>

                {/* Permission Allowance Bar */}
                <div className="staff-perm" style={{ padding: "0.75rem", background: "var(--surface)", borderRadius: "8px", border: "1px solid var(--border)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.4rem", gap: "0.5rem" }}>
                    <p style={{ fontWeight: 600, fontSize: "0.85rem", margin: 0 }}>{t("staff.permissionDays")}</p>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                      <span style={{ fontSize: "0.85rem", color: stats.remaining === 0 ? "var(--academy)" : "var(--law)", fontWeight: 700, whiteSpace: "nowrap" }}>
                        {stats.remaining} {t("staff.left")} / {stats.allowance.total}
                      </span>
                    </div>
                  </div>
                  <div style={{ height: "7px", background: "var(--border)", borderRadius: "4px" }}>
                    <div style={{
                      width: `${stats.usedPercent}%`, height: "100%", borderRadius: "4px",
                      background: stats.usedPercent >= 100 ? "var(--academy)" : stats.usedPercent >= 70 ? "var(--warning)" : "var(--law)",
                      transition: "width 0.3s ease",
                    }} />
                  </div>
                  <p className="muted" style={{ fontSize: "0.75rem", marginTop: "0.3rem" }}>
                    {stats.used} {t("staff.used")} · {stats.allowance.label}
                  </p>
                  <PermissionBreakdown staff={staff} t={t} />
                </div>

              </article>
            );
          })}
        </div>
          ) : (
            <>
            <div className="staff-desktop-table">
              <DataTable header={staffTableHeader} minWidth="960px" wrapClassName="staff-table-wrap" className="staff-table">
                    {paginatedStaffRows.map(({ staff, stats }) => {
                      return (
                        <tr key={staff.id}>
                          <td>
                            <div
                              className="staff-line"
                              style={{ cursor: "pointer" }}
                              onClick={() => setDetailStaff(staff)}
                              title={t("staff.viewDetails")}
                              role="button"
                            >
                              {staff.photoUrl ? (
                                <Image
                                  src={staff.photoUrl}
                                  alt={staff.name}
                                  width={44}
                                  height={44}
                                  style={{ width: 44, height: 44, borderRadius: 10, objectFit: "cover", flexShrink: 0 }}
                                />
                              ) : (
                                <span className="avatar">{getStaffInitials(staff.name)}</span>
                              )}
                              <div style={{ minWidth: 0 }}>
                                <p className="item-title" style={{ margin: 0, maxWidth: "13rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{staff.name}</p>
                              </div>
                            </div>
                          </td>
                          <td>{staffRoleText(staff, t)}</td>
                          <td>{staff.department || "-"}</td>
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", whiteSpace: "nowrap" }}>
                              <span style={{ width: 8, height: 8, borderRadius: "50%", background: statusColor(staff.employmentStatus), flexShrink: 0 }} />
                              <select
                                value={normalizeEmploymentStatus(staff.employmentStatus)}
                                onChange={(e) => void changeEmploymentStatus(staff, e.target.value as EmploymentStatus)}
                                disabled={savingStatusId === staff.id || !canChangeStatus}
                                title={t("staff.employmentStatusLabel")}
                                style={{
                                  border: "none", background: "transparent", padding: 0, margin: 0,
                                  fontSize: "0.85rem", fontWeight: 700, cursor: canChangeStatus ? "pointer" : "default",
                                  color: statusColor(staff.employmentStatus), outline: "none",
                                }}
                              >
                                {EMPLOYMENT_STATUSES.map((option) => (
                                  <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
                                ))}
                              </select>
                            </div>
                          </td>
                          <td>{formatDateDisplay(stats.joinDate)}</td>
                          <td>{formatDateDisplay(staff.startDate)}</td>
                          <td>{formatDateDisplay(staff.endDate)}</td>
                          {ATTENDANCE_STATUS_OPTIONS.map((o) => (
                            <td key={o.value}>
                              <span
                                className={`pill ${o.pill}`}
                                title={`${attendanceCount(stats, o.value)} ${t(o.labelKey)}`}
                              >
                                {attendanceCount(stats, o.value)}
                              </span>
                            </td>
                          ))}
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", whiteSpace: "nowrap" }}>
                              <span style={{ color: stats.remaining === 0 ? "var(--academy)" : "var(--law)", fontWeight: 700 }} title={permissionBreakdownText(staff, t)}>
                                {stats.remaining} {t("staff.left")} / {stats.allowance.total}
                              </span>
                            </div>
                          </td>
                          <td className="data-table__actions">
                            <StaffActionsMenu
                              staff={staff}
                              t={t}
                              sendingQr={sendingQrId === staff.id}
                              deleting={deletingStaffId === staff.id}
                              onEdit={() => setEditingStaff(staff)}
                              onSendQr={() => void sendQrToTelegram(staff)}
                              onRemove={() => void handleDeleteStaff(staff)}
                            />
                          </td>
                        </tr>
                      );
                    })}
              </DataTable>
            </div>

            {/* Mobile card list — replaces the wide table on phones */}
            <div className="staff-mobile-list">
              {paginatedStaffRows.map(({ staff, stats }) => (
                <article className="staff-mobile-card" key={staff.id}>
                  <div className="staff-mobile-head">
                    <div
                      className="staff-line"
                      style={{ cursor: "pointer" }}
                      onClick={() => setDetailStaff(staff)}
                      title={t("staff.viewDetails")}
                      role="button"
                    >
                      {staff.photoUrl ? (
                        <Image
                          src={staff.photoUrl}
                          alt={staff.name}
                          width={44}
                          height={44}
                          style={{ width: 44, height: 44, borderRadius: 10, objectFit: "cover", flexShrink: 0 }}
                        />
                      ) : (
                        <span className="avatar">{getStaffInitials(staff.name)}</span>
                      )}
                      <div style={{ minWidth: 0 }}>
                        <p className="item-title" style={{ margin: 0 }}>{staff.name}</p>
                        <p className="muted" style={{ margin: "2px 0 0", fontSize: "0.75rem" }}>{staff.department || "-"}</p>
                      </div>
                    </div>
                    <span className={`pill ${statusPillClass(staff.employmentStatus)}`} style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem", flexShrink: 0 }}>
                      <span style={{ width: 7, height: 7, borderRadius: "50%", background: statusColor(staff.employmentStatus), display: "inline-block" }} />
                      {t(EMPLOYMENT_STATUSES.find((s) => s.value === normalizeEmploymentStatus(staff.employmentStatus))?.labelKey ?? "staff.statusActive")}
                    </span>
                  </div>

                  <div className="staff-mobile-meta">
                    <div><span className="staff-mobile-label">{t("staff.thRole")}</span><span className="staff-mobile-value">{staffRoleText(staff, t)}</span></div>
                    <div><span className="staff-mobile-label">{t("staff.thJoined")}</span><span className="staff-mobile-value">{formatDateDisplay(stats.joinDate)}</span></div>
                    <div><span className="staff-mobile-label">{t("staff.startDate")}</span><span className="staff-mobile-value">{formatDateDisplay(staff.startDate)}</span></div>
                    <div><span className="staff-mobile-label">{t("staff.endDate")}</span><span className="staff-mobile-value">{formatDateDisplay(staff.endDate)}</span></div>
                  </div>

                  <div className="staff-mobile-stats">
                    {ATTENDANCE_STATUS_OPTIONS.map((o) => (
                      <div key={o.value} className="staff-mobile-stat">
                        <span className={`pill ${o.pill}`}>{attendanceCount(stats, o.value)}</span>
                        <span className="staff-mobile-label">{t(o.labelKey)}</span>
                      </div>
                    ))}
                    <div className="staff-mobile-stat">
                      <span style={{ color: stats.remaining === 0 ? "var(--academy)" : "var(--law)", fontWeight: 700 }} title={permissionBreakdownText(staff, t)}>
                        {stats.remaining}/{stats.allowance.total}
                      </span>
                      <span className="staff-mobile-label">{t("staff.thPermission")}</span>
                    </div>
                  </div>

                  <div className="staff-mobile-actions">
                    <StaffActionsMenu
                      staff={staff}
                      t={t}
                      sendingQr={sendingQrId === staff.id}
                      deleting={deletingStaffId === staff.id}
                      onEdit={() => setEditingStaff(staff)}
                      onSendQr={() => void sendQrToTelegram(staff)}
                      onRemove={() => void handleDeleteStaff(staff)}
                    />
                  </div>
                </article>
              ))}
            </div>
            </>
          )}

          {staffTotalPages > 1 && (
            <div className="perm-pagination staff-pagination">
              <button
                type="button"
                className="perm-page-btn"
                onClick={() => setStaffPage((page) => Math.max(1, page - 1))}
                disabled={staffPageClamped === 1}
                aria-label={t("hist.previousPage")}
                title={t("hist.previousPage")}
              >
                <ChevronLeft size={16} />
              </button>
              <span className="perm-page-status">
                {t("dash.page")} <strong>{staffPageClamped}</strong> {t("dash.of")} {staffTotalPages}
              </span>
              <button
                type="button"
                className="perm-page-btn"
                onClick={() => setStaffPage((page) => Math.min(staffTotalPages, page + 1))}
                disabled={staffPageClamped === staffTotalPages}
                aria-label={t("hist.nextPage")}
                title={t("hist.nextPage")}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
          </div>
        </>
      )}

      {/* Profile Edit Modal */}
      {editingStaff && (
        <ProfileEditModal
          staff={editingStaff}
          actorUserId={currentUser?.id}
          canChangeStatus={canChangeStatus}
          // Match the server rule: privileged roles are restricted to core
          // fields only when editing *another* user; editing their own
          // profile keeps the full form (the server allows it, the old
          // client check hid email/phone/photo/address for self-edits too).
          restrictToCore={
            (currentUser?.role === "super_admin" || currentUser?.role === "admin" || currentUser?.role === "boss" || currentUser?.role === "hr") &&
            editingStaff.id !== currentUser?.id
          }
          onClose={() => setEditingStaff(null)}
          onSaved={handleProfileSaved}
        />
      )}
      {detailStaff && (
        <StaffDetailModal
          staff={detailStaff}
          stats={monthStatsById.get(detailStaff.id) ?? computeStaffMonthStats(detailStaff, snapshot, selectedMonth, todayStr, isPastCutoffToday, t, statsContext, monthSystemDays)}
          onClose={() => setDetailStaff(null)}
        />
      )}
    </section>
  );
}
