// src/features/roles/components/adminRolesPage.tsx

"use client";

import { BarChart3, Search, ShieldCheck, UserCog } from "lucide-react";
import { useMemo, useState } from "react";
import { dialog } from "@/components/common/dialog-manager";
import { getStaffInitials } from "@/server/modules/attendance/utils/attendanceData";
import type { AttendanceSnapshot, SessionUser, StaffMember } from "@/shared/types";
import { getRoleLabel } from "@/app/lib/rbac";

type AdminAction = "set-admin" | "remove-admin";

function roleLabel(staff: StaffMember) {
  return getRoleLabel(staff.appRole || "staff");
}

function performanceSummary(staff: StaffMember, snapshot: AttendanceSnapshot) {
  const records = snapshot.records.filter((record) => record.staffId === staff.id);
  const present = records.filter((record) => !!record.checkIn).length;
  const late = records.filter((record) => record.status === "late").length;
  const early = records.filter((record) => record.status === "early_leave" || record.note === "Early check out" || record.note.includes("out-Early")).length;
  const absent = records.filter((record) => record.status === "absent").length;
  const points = Math.max(0, present * 10 - late * 2 - early * 3 - absent * 5);

  return { present, late, early, absent, points };
}

export default function AdminRolesPage({
  snapshot,
  currentUser,
  onRefresh,
}: {
  snapshot: AttendanceSnapshot;
  currentUser: SessionUser | null;
  onRefresh: () => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [selectedStaffId, setSelectedStaffId] = useState("");
  const [selectedAction, setSelectedAction] = useState<AdminAction>("set-admin");
  const [busy, setBusy] = useState(false);

  const admins = useMemo(
    () => snapshot.staff.filter((staff) => staff.appRole === "hr"),
    [snapshot.staff]
  );

  const assignableStaff = useMemo(
    () => snapshot.staff.filter((member) => member.id !== currentUser?.id),
    [currentUser?.id, snapshot.staff]
  );

  const selectedStaff = useMemo(
    () => assignableStaff.find((staff) => staff.id === selectedStaffId) || null,
    [assignableStaff, selectedStaffId]
  );

  const visibleStaff = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return assignableStaff;
    return assignableStaff.filter((member) =>
      [member.name, member.role, roleLabel(member), member.department, member.phone, member.email]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term))
    );
  }, [assignableStaff, search]);

  if (currentUser?.role !== "boss" && currentUser?.role !== "super_admin") {
    return (
      <section>
        <div className="empty-state">
          <p className="muted">Only Boss or Super Admin can manage admins.</p>
        </div>
      </section>
    );
  }

  async function setAdmin() {
    if (!selectedStaff) {
      await dialog.show({
        icon: "warning",
        title: "Select Staff",
        text: "Please choose one staff member first.",
        confirmButtonColor: "var(--company)",
      });
      return;
    }

    const isPromoting = selectedAction === "set-admin";
    const result = await dialog.show({
      icon: "question",
      title: isPromoting ? "Set Admin?" : "Remove Admin?",
      html: `<strong>${selectedStaff.name}</strong> will ${isPromoting ? "get" : "lose"} Admin access.`,
      showCancelButton: true,
      confirmButtonColor: isPromoting ? "var(--company)" : "#b7791f",
      cancelButtonColor: "#6b7280",
      confirmButtonText: isPromoting ? "Set Admin" : "Remove Admin",
    });

    if (!result.isConfirmed) return;

    setBusy(true);
    try {
      const response = await fetch("/api/admin/roles", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actorId: currentUser.id,
          targetUserId: selectedStaff.id,
          role: isPromoting ? "hr" : "staff",
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.message || "Could not update admin role.");
      }
      await onRefresh();
      setSelectedStaffId("");
      setSelectedAction("set-admin");
      await dialog.show({
        icon: "success",
        title: "Updated",
        text: payload.message || "Admin role updated.",
        confirmButtonColor: "var(--company)",
        timer: 1800,
        timerProgressBar: true,
      });
    } catch (error) {
      await dialog.show({
        icon: "error",
        title: "Update Failed",
        text: error instanceof Error ? error.message : "Could not update admin role.",
        confirmButtonColor: "var(--company)",
      });
    } finally {
      setBusy(false);
    }
  }

  const selectedStats = selectedStaff ? performanceSummary(selectedStaff, snapshot) : null;

  return (
    <section>
      <header className="page-header">
        <div>
          <p className="eyebrow">Super admin</p>
          <h1 className="page-title">Admins</h1>
          <p className="page-subtitle">Select staff, then set or remove Admin access.</p>
        </div>
        <div className="metric-chip">
          <span className="metric-value" style={{ color: "var(--company)" }}>
            <ShieldCheck size={20} />
            {admins.length}
          </span>
          <p className="muted">Active admins</p>
        </div>
      </header>

      <div className="card" style={{ marginBottom: "1rem", display: "grid", gap: "0.85rem" }}>
        <div className="form-row">
          <div className="field" style={{ flex: 2 }}>
            <label htmlFor="admin-staff">Staff</label>
            <select
              id="admin-staff"
              value={selectedStaffId}
              onChange={(event) => {
                const staff = assignableStaff.find((item) => item.id === event.target.value);
                setSelectedStaffId(event.target.value);
                setSelectedAction(staff?.appRole === "hr" ? "remove-admin" : "set-admin");
              }}
            >
              <option value="">Select staff...</option>
              {assignableStaff.map((staff) => {
                const stats = performanceSummary(staff, snapshot);
                return (
                  <option key={staff.id} value={staff.id}>
                    {staff.name} - {roleLabel(staff)} - {stats.points} pts
                  </option>
                );
              })}
            </select>
          </div>

          <div className="field" style={{ flex: 1 }}>
            <label htmlFor="admin-action">Action</label>
            <select
              id="admin-action"
              value={selectedAction}
              onChange={(event) => setSelectedAction(event.target.value as AdminAction)}
              disabled={!selectedStaff}
            >
              <option value="set-admin">Set as Admin</option>
              <option value="remove-admin">Remove Admin</option>
            </select>
          </div>
        </div>

        {selectedStaff && selectedStats && (
          <div className="compact-note">
            <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
              <span className="avatar" style={{ flexShrink: 0 }}>{getStaffInitials(selectedStaff.name)}</span>
              <div style={{ minWidth: 180 }}>
                <p className="item-title" style={{ margin: 0 }}>{selectedStaff.name}</p>
                <p className="muted" style={{ margin: "0.1rem 0 0" }}>{selectedStaff.role || roleLabel(selectedStaff)} - {selectedStaff.department}</p>
              </div>
              <span className="pill present"><BarChart3 size={13} /> {selectedStats.points} pts</span>
              <span className="pill">Present {selectedStats.present}</span>
              <span className="pill">Late {selectedStats.late}</span>
              <span className="pill">Early {selectedStats.early}</span>
              <span className="pill">Absent {selectedStats.absent}</span>
            </div>
          </div>
        )}

        <button className="btn" type="button" onClick={setAdmin} disabled={busy || !selectedStaff}>
          <UserCog size={18} />
          {busy ? "Saving..." : selectedAction === "set-admin" ? "Set Selected Staff as Admin" : "Remove Admin From Selected Staff"}
        </button>
      </div>

      <div className="card" style={{ marginBottom: "1rem" }}>
        <div className="field">
          <label htmlFor="admin-search">Search staff performance</label>
          <div style={{ position: "relative" }}>
            <Search size={17} style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--muted)" }} />
            <input
              id="admin-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name, role, department, phone"
              style={{ paddingLeft: "2.35rem" }}
            />
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gap: "0.75rem" }}>
        {visibleStaff.map((staff) => {
          const isAdmin = staff.appRole === "hr";
          const stats = performanceSummary(staff, snapshot);
          return (
            <article className="card" key={staff.id} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: "0.75rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", minWidth: 0 }}>
                <span className="avatar" style={{ flexShrink: 0 }}>{getStaffInitials(staff.name)}</span>
                <div style={{ minWidth: 0 }}>
                  <p className="item-title" style={{ margin: 0 }}>{staff.name}</p>
                  <p className="muted" style={{ margin: "0.15rem 0 0" }}>{staff.role || roleLabel(staff)} - {staff.department}</p>
                </div>
              </div>
              <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
                <span className={`pill ${isAdmin ? "success" : ""}`}>{roleLabel(staff)}</span>
                <span className="pill present"><BarChart3 size={13} /> {stats.points} pts</span>
                <span className="pill">Present {stats.present}</span>
                <span className="pill">Late {stats.late}</span>
                <span className="pill">Early {stats.early}</span>
                <span className="pill">Absent {stats.absent}</span>
              </div>
            </article>
          );
        })}
      </div>

      {visibleStaff.length === 0 && (
        <div className="empty-state">
          <p className="muted">No staff found.</p>
        </div>
      )}
    </section>
  );
}
