// src/features/auth/components/resetPasswordPage.tsx

"use client";

import { KeyRound, ChevronDown, ChevronUp, Check } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { getStaffInitials } from "@/server/modules/attendance/utils/attendanceData";
import type { AttendanceSnapshot, SessionUser } from "@/shared/types";

export default function ResetPasswordPage({
  snapshot,
  currentUser,
}: {
  snapshot: AttendanceSnapshot;
  currentUser: SessionUser | null;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [search, setSearch] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  if (currentUser?.role !== "boss" && currentUser?.role !== "hr") {
    return (
      <section>
        <div className="empty-state">
          <p className="muted">Only boss or HR can reset staff passwords.</p>
        </div>
      </section>
    );
  }

  function toggleStaff(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function selectAll() {
    const filtered = snapshot.staff
      .filter((s) => s.name.toLowerCase().includes(search.toLowerCase()))
      .map((s) => s.id);
    setSelectedIds((prev) => {
      const allSelected = filtered.every((id) => prev.includes(id));
      if (allSelected) {
        return prev.filter((id) => !filtered.includes(id));
      }
      return [...new Set([...prev, ...filtered])];
    });
  }

  async function handleReset() {
    if (selectedIds.length === 0) {
      setMessage({ text: "Please select at least one staff member.", bad: true });
      return;
    }
    if (!newPassword.trim() || newPassword.trim().length < 6) {
      setMessage({ text: "Password must be at least 6 characters.", bad: true });
      return;
    }
    if (newPassword !== confirm) {
      setMessage({ text: "Passwords do not match.", bad: true });
      return;
    }

    setBusy(true);
    setMessage(null);

    try {
      const response = await fetch("/api/admin/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actorId: currentUser?.id,
          targetUserIds: selectedIds,
          newPassword: newPassword.trim(),
        }),
      });
      const payload = await response.json();
      setMessage({
        text: payload.message || (response.ok ? "Password reset!" : "Failed."),
        bad: !response.ok,
      });
      if (response.ok) {
        setNewPassword("");
        setConfirm("");
        setSelectedIds([]);
      }
    } finally {
      setBusy(false);
    }
  }

  const filteredStaff = snapshot.staff.filter(
    (s) =>
      s.name.toLowerCase().includes(search.toLowerCase())
  );

  const allVisibleSelected = filteredStaff.length > 0 && filteredStaff.every((s) => selectedIds.includes(s.id));
  const someSelected = selectedIds.length > 0;

  const selectedStaffNames = snapshot.staff
    .filter((s) => selectedIds.includes(s.id))
    .map((s) => s.name);

  return (
    <section>
      <header className="page-header">
        <div>
          <p className="eyebrow">Admin tools</p>
          <h1 className="page-title">Reset Password</h1>
          <p className="page-subtitle">Boss or HR can reset any staff members password.</p>
        </div>
        <div className="metric-chip">
          <span className="metric-value" style={{ color: "var(--company)" }}>
            <KeyRound size={20} />
          </span>
          <p className="muted">Boss / HR</p>
        </div>
      </header>

      <div style={{
        display: "grid",
        gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
        gap: "0.8rem",
      }} className="responsive-2col">

        {/* Staff picker with checkbox dropdown */}
        <div className="card">
          <h2 className="section-title">Select Staff</h2>

          <div ref={dropdownRef} style={{ position: "relative", marginBottom: "0.6rem" }}>
            {/* Dropdown trigger */}
            <button
              onClick={() => setDropdownOpen(!dropdownOpen)}
              style={{
                display: "flex", alignItems: "center", justifyContent: "space-between",
                width: "100%", padding: "0.65rem 0.75rem", borderRadius: "8px",
                border: dropdownOpen ? "2px solid var(--company)" : "1px solid var(--line)",
                background: "var(--surface-2)", cursor: "pointer", textAlign: "left",
                transition: "all 160ms ease",
              }}
            >
              <span style={{ fontSize: "0.88rem", color: someSelected ? "var(--text)" : "var(--muted)" }}>
                {someSelected
                  ? `${selectedIds.length} staff selected`
                  : "Choose staff members..."}
              </span>
              {dropdownOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
            </button>

            {/* Dropdown panel */}
            {dropdownOpen && (
              <div style={{
                position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0,
                background: "var(--surface)", border: "1px solid var(--line)",
                borderRadius: "10px", boxShadow: "0 8px 24px rgba(0,0,0,0.15)",
                zIndex: 50, maxHeight: "320px", overflow: "hidden",
                display: "flex", flexDirection: "column",
              }}>
                {/* Search input */}
                <div style={{ padding: "0.5rem", borderBottom: "1px solid var(--line)" }}>
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search staff..."
                    style={{
                      width: "100%", padding: "0.45rem 0.6rem", borderRadius: "6px",
                      border: "1px solid var(--line)", background: "var(--surface-2)",
                      fontSize: "0.82rem", outline: "none", boxSizing: "border-box",
                    }}
                  />
                </div>

                {/* Select All */}
                <button
                  onClick={selectAll}
                  style={{
                    display: "flex", alignItems: "center", gap: "0.6rem",
                    padding: "0.55rem 0.75rem", borderBottom: "1px solid var(--line)",
                    background: "var(--surface-2)", border: "none",
                    cursor: "pointer", width: "100%", textAlign: "left",
                    fontWeight: 600, fontSize: "0.82rem",
                  }}
                >
                  <span style={{
                    width: 20, height: 20, borderRadius: 4, flexShrink: 0,
                    border: allVisibleSelected ? "none" : "2px solid var(--line)",
                    background: allVisibleSelected ? "var(--company)" : "transparent",
                    display: "flex", alignItems: "center", justifyContent: "center",
                  }}>
                    {allVisibleSelected && <Check size={14} color="#fff" />}
                  </span>
                  {allVisibleSelected ? "Deselect All" : "Select All"}
                </button>

                {/* Staff list */}
                <div style={{ overflowY: "auto", flex: 1 }}>
                  {filteredStaff.length === 0 && (
                    <p style={{ padding: "0.75rem", textAlign: "center", color: "var(--muted)", fontSize: "0.82rem" }}>
                      No staff found
                    </p>
                  )}
                  {filteredStaff.map((staff) => {
                    const checked = selectedIds.includes(staff.id);
                    return (
                      <button
                        key={staff.id}
                        onClick={() => toggleStaff(staff.id)}
                        style={{
                          display: "flex", alignItems: "center", gap: "0.65rem",
                          padding: "0.55rem 0.75rem", border: "none",
                          background: checked ? "var(--soft)" : "transparent",
                          cursor: "pointer", width: "100%", textAlign: "left",
                          transition: "background 120ms ease",
                        }}
                      >
                        {/* Custom checkbox */}
                        <span style={{
                          width: 20, height: 20, borderRadius: 4, flexShrink: 0,
                          border: checked ? "none" : "2px solid var(--line)",
                          background: checked ? "var(--company)" : "transparent",
                          display: "flex", alignItems: "center", justifyContent: "center",
                          transition: "all 120ms ease",
                        }}>
                          {checked && <Check size={14} color="#fff" />}
                        </span>

                        <span className="avatar" style={{ flexShrink: 0, width: 30, height: 30, fontSize: "0.7rem" }}>
                          {getStaffInitials(staff.name)}
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <p className="item-title" style={{ margin: 0, fontSize: "0.85rem" }}>{staff.name}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Selected staff chips */}
          {someSelected && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
              {selectedStaffNames.map((name) => (
                <span key={name} style={{
                  display: "inline-flex", alignItems: "center", gap: "0.3rem",
                  padding: "0.25rem 0.55rem", borderRadius: "20px",
                  background: "var(--soft)", fontSize: "0.75rem", fontWeight: 500,
                  color: "var(--company)",
                }}>
                  {name}
                  <button
                    onClick={() => {
                      const staff = snapshot.staff.find((s) => s.name === name);
                      if (staff) toggleStaff(staff.id);
                    }}
                    style={{
                      background: "none", border: "none", cursor: "pointer",
                      padding: 0, fontSize: "0.85rem", color: "var(--company)",
                      lineHeight: 1,
                    }}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Reset form */}
        <div className="card">
          <h2 className="section-title">New Password</h2>

          {selectedStaffNames.length > 0 && (
            <div className="compact-note" style={{ marginBottom: "0.8rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
                <KeyRound size={16} style={{ color: "var(--company)", flexShrink: 0 }} />
                <div>
                  <p className="item-title" style={{ margin: 0 }}>
                    {selectedStaffNames.length === 1
                      ? selectedStaffNames[0]
                      : `${selectedStaffNames.length} staff members`}
                  </p>
                  <p className="muted" style={{ margin: 0, fontSize: "0.78rem" }}>
                    {selectedStaffNames.length > 1 ? selectedStaffNames.join(", ") : ""}
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className="field">
            <label>New Password</label>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Min 6 characters"
            />
          </div>

          <div className="field" style={{ marginTop: "0.6rem" }}>
            <label>Confirm Password</label>
            <input
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Re-enter password"
            />
          </div>

          {/* Password match indicator */}
          {newPassword && confirm && (
            <p style={{
              fontSize: "0.78rem", marginTop: "0.3rem",
              color: newPassword === confirm ? "var(--success)" : "var(--danger)",
              fontWeight: 500,
            }}>
              {newPassword === confirm ? "Passwords match" : "Passwords do not match"}
            </p>
          )}

          <button
            className="btn"
            style={{ marginTop: "0.8rem", width: "100%" }}
            onClick={handleReset}
            disabled={busy || selectedIds.length === 0 || !newPassword || !confirm || newPassword !== confirm}
          >
            <KeyRound size={18} />
            {busy
              ? "Resetting..."
              : selectedIds.length === 0
                ? "Reset Password"
                : `Reset Password for ${selectedIds.length === 1 ? selectedStaffNames[0] : `${selectedIds.length} staff`}`}
          </button>

          {message && (
            <div className={`alert-box ${message.bad ? "bad" : ""}`} style={{ marginTop: "0.6rem" }}>
              {message.text}
            </div>
          )}
        </div>
      </div>

      <style>{`
        @media (max-width: 640px) {
          .responsive-2col {
            grid-template-columns: 1fr !important;
          }
        }
      `}</style>
    </section>
  );
}
