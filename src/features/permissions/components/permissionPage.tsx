// src/features/permissions/components/permissionPage.tsx

"use client";

import { Check, ChevronDown, ChevronUp, Send, X, Upload, FileText, Mail } from "lucide-react";
import type { AttendanceSnapshot, LeaveType, PermissionStatus, SessionUser } from "@/shared/types";
import { LEAVE_TYPE_LABELS } from "@/shared/types";
import React, { useRef, useState } from "react";
import { playSound } from "@/features/attendance/utils/sounds";
import { dialog } from "@/components/common/dialog-manager";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";

const DAY_OPTIONS = [0.5, 1, 1.5, 2, 3, 4, 5];

function isImageFile(url: string) {
  return /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(url.split("?")[0]);
}

export default function PermissionPage({
  snapshot,
  onRefresh,
  currentUser,
  mode = "default",
}: {
  snapshot: AttendanceSnapshot;
  onRefresh: () => Promise<void>;
  currentUser: SessionUser | null;
  mode?: "default" | "review" | "request";
}) {
  const isBoss = currentUser?.role === "boss";
  const isHR   = currentUser?.role === "hr";
  const isSuperAdmin = currentUser?.role === "super_admin";
  const ownStaffId = currentUser?.staffId || "";
  const { t } = useLanguage();

  const [staffId] = useState(ownStaffId || snapshot.staff[0]?.id || "");
  const [leaveType,  setLeaveType]  = useState<LeaveType>("annual");
  const [days,       setDays]       = useState<number>(1);
  const [fromDate,   setFromDate]   = useState(new Date().toISOString().slice(0, 10));
  const [toDate,     setToDate]     = useState("");
  const [returnDate, setReturnDate] = useState("");
  const [requesterEmail, setRequesterEmail] = useState(currentUser?.email || snapshot.staff.find((s) => s.id === ownStaffId)?.email || "");
  const [reason,     setReason]     = useState("");
  const [message,    setMessage]    = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [sickDocument, setSickDocument] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [requestPage, setRequestPage] = useState(1);
  const sickDocRef = useRef<HTMLInputElement>(null);

  // Superadmin / boss / HR can review ALL staff requests. Everyone else only
  // sees the requests they created themselves.
  const canReviewAll = isBoss || isHR || isSuperAdmin;
  const visibleRequests = canReviewAll
    ? snapshot.permissions
    : snapshot.permissions.filter((r) => r.staffId === ownStaffId);

  // Pagination for the request lists (10 per page).
  const REQUEST_PAGE_SIZE = 10;
  const requestTotalPages = Math.max(1, Math.ceil(visibleRequests.length / REQUEST_PAGE_SIZE));
  const requestPageClamped = Math.min(requestPage, requestTotalPages);
  const paginatedRequests = visibleRequests.slice(
    (requestPageClamped - 1) * REQUEST_PAGE_SIZE,
    requestPageClamped * REQUEST_PAGE_SIZE
  );

  React.useEffect(() => {
    setRequestPage(1);
  }, [visibleRequests.length]);

  async function readApiPayload(response: Response) {
    const text = await response.text();
    if (!text) return {};
    try {
      return JSON.parse(text) as { message?: string; snapshot?: AttendanceSnapshot };
    } catch {
      return { message: text };
    }
  }

  function showValidationAlert(message: string) {
    setMessage(message);
    void dialog.show({
      icon: "warning",
      title: t("perm.missingInfo"),
      text: message,
      confirmButtonColor: "#086444",
    });
  }

  function isValidEmail(value: string) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  function validatePermissionForm() {
    if (!ownStaffId) return t("perm.errStaff");
    if (!leaveType) return t("perm.errLeaveType");
    if (!DAY_OPTIONS.includes(days)) return t("perm.errDays");
    if (!fromDate) return t("perm.errFromDate");
    if (toDate && toDate < fromDate) return t("perm.errToDate");
    if (returnDate && returnDate < fromDate) return t("perm.errReturnDate");
    if (returnDate && toDate && returnDate < toDate) return t("perm.errReturnBeforeTo");
    if (requesterEmail.trim() && !isValidEmail(requesterEmail.trim())) return t("perm.errEmail");
    if (!reason.trim()) return t("perm.errReason");
    if (reason.trim().length < 3) return t("perm.errReasonMin");
    if (leaveType === "sick" && !sickDocument) return t("perm.errSickDoc");
    if (sickDocument && sickDocument.size > 5 * 1024 * 1024) return t("perm.errFileSize");
    return "";
  }

  async function submitPermission() {
    const validationMessage = validatePermissionForm();
    if (validationMessage) {
      showValidationAlert(validationMessage);
      return;
    }

    setSubmitting(true);
    setMessage("");
    const fd = new FormData();
    fd.append("staffId", ownStaffId);
    fd.append("days", String(days));
    fd.append("fromDate", fromDate);
    const submittedToDate = toDate || returnDate;
    if (submittedToDate) fd.append("toDate", submittedToDate);
    if (returnDate) fd.append("returnDate", returnDate);
    fd.append("leaveType", leaveType);
    fd.append("reason", reason);
    if (requesterEmail.trim()) fd.append("requesterEmail", requesterEmail.trim());
    if (sickDocument) fd.append("document", sickDocument);

    try {
      const response = await fetch("/api/v1/permissions", {
        method: "POST",
        body: fd,
      });
      const payload = await readApiPayload(response);
      if (!response.ok) {
        playSound("permission-rejected");
        setMessage(payload.message || t("perm.requestFailedText"));
        void dialog.show({
          icon: "error",
          title: t("perm.requestFailed"),
          text: payload.message || t("perm.requestFailedText"),
          confirmButtonColor: "#086444",
        });
        return;
      }
      playSound("permission-request");
      setReason("");
      setToDate("");
      setReturnDate("");
      setSickDocument(null);
      if (sickDocRef.current) sickDocRef.current.value = "";
      setMessage(t("perm.permissionSent"));
      void dialog.show({
        icon: "success",
        title: t("perm.requestSent"),
        text: t("perm.requestSentText"),
        confirmButtonColor: "#086444",
      });
      await onRefresh();
    } catch (err) {
      playSound("permission-rejected");
      const errorMessage = err instanceof Error ? err.message : t("perm.requestFailedText");
      setMessage(errorMessage);
      void dialog.show({
        icon: "error",
        title: t("perm.requestFailed"),
        text: errorMessage,
        confirmButtonColor: "#086444",
      });
    } finally {
      setSubmitting(false);
    }
  }

  function getEmailUrl(
    request: AttendanceSnapshot["permissions"][number],
    status: PermissionStatus,
    managerComment: string,
  ) {
    const staff = snapshot.staff.find((s) => s.id === request.staffId);
    const decision = status === "approved" ? t("perm.emailApproved") : status === "rejected" ? t("perm.emailRejected") : t("perm.emailUpdated");
    const subject = `${t("perm.emailSubjectPrefix")} ${decision}`;
    const body = [
      `${t("perm.emailHello")} ${staff?.name || "there"},`,
      "",
      `${t("perm.emailRequestLine")} (${leaveTypeLabel(request.leaveType)}) ${request.fromDate} → ${request.toDate || request.fromDate} — ${decision}.`,
      managerComment.trim() ? `${t("perm.commentLabel")} ${managerComment.trim()}` : "",
      "",
      `${t("perm.emailReviewedBy")} ${currentUser?.name || "HR/Boss"}`,
    ].filter(Boolean).join("\n");
    const to = encodeURIComponent(request.requesterEmail || "");
    const encodedSubject = encodeURIComponent(subject);
    const encodedBody = encodeURIComponent(body);
    return `https://mail.google.com/mail/?view=cm&fs=1&to=${to}&su=${encodedSubject}&body=${encodedBody}`;
  }

  function openProfileImage(staff?: AttendanceSnapshot["staff"][number]) {
    if (!staff?.photoUrl) return;
    void dialog.show({
      title: staff.name,
      imageUrl: staff.photoUrl,
      imageAlt: staff.name,
      width: "min(92vw, 720px)",
      confirmButtonColor: "#086444",
    });
  }

  function openDocument(url: string) {
    if (isImageFile(url)) {
      void dialog.show({
        title: t("perm.hospitalDocument"),
        imageUrl: url,
        imageAlt: t("perm.hospitalDocument"),
        width: "min(92vw, 800px)",
        confirmButtonColor: "#086444",
      });
      return;
    }

    void dialog
      .show({
        title: t("perm.hospitalDocument"),
        html: `<iframe src="${url}" style="width:100%;height:70vh;border:0;border-radius:10px"></iframe>`,
        width: "min(94vw, 900px)",
        showCancelButton: true,
        confirmButtonText: t("perm.openNewTab"),
        cancelButtonText: t("perm.close"),
        confirmButtonColor: "#086444",
      })
      .then((result) => {
        if (result.isConfirmed) window.open(url, "_blank", "noopener,noreferrer");
      });
  }

  async function askToOpenEmail(
    request: AttendanceSnapshot["permissions"][number],
    status: PermissionStatus,
    managerComment: string,
  ) {
    if (!request.requesterEmail) {
      setMessage(t("perm.updatedNoEmail"));
      return;
    }

    const result = await dialog.show({
      icon: "success",
      title: t("perm.permissionUpdated"),
      text: `${t("perm.openEmailDraft")} ${request.requesterEmail}?`,
      showCancelButton: true,
      confirmButtonText: "Gmail",
      cancelButtonText: t("perm.skip"),
      confirmButtonColor: "#086444",
    });

    if (result.isConfirmed) {
      window.open(getEmailUrl(request, status, managerComment), "_blank", "noopener,noreferrer");
    }
  }

  async function updatePermission(id: string, status: PermissionStatus) {
    const targetRequest = visibleRequests.find((request) => request.id === id);
    const existingComment = targetRequest?.managerComment || "";

    let commentValue = existingComment;
    const commentResult = await dialog.show({
      title: status === "approved" ? t("perm.approveTitle") : t("perm.rejectTitle"),
      showCancelButton: true,
      confirmButtonText: status === "approved" ? t("perm.approve") : t("perm.reject"),
      cancelButtonText: t("att.cancel"),
      confirmButtonColor: status === "approved" ? "#086444" : "#991b1b",
      children: React.createElement(
        "div",
        { style: { textAlign: "left" } },
        React.createElement(
          "label",
          {
            htmlFor: "perm-manager-comment",
            style: {
              display: "block",
              marginBottom: "0.4rem",
              fontSize: "0.8rem",
              fontWeight: 600,
              color: "var(--muted)",
            },
          },
          t("perm.commentLabel")
        ),
        React.createElement("textarea", {
          id: "perm-manager-comment",
          defaultValue: existingComment,
          placeholder: t("perm.commentPlaceholder"),
          rows: 4,
          onInput: (event: React.FormEvent<HTMLTextAreaElement>) => {
            commentValue = event.currentTarget.value;
          },
          style: {
            width: "100%",
            padding: "0.65rem 0.85rem",
            border: "1.5px solid var(--line)",
            borderRadius: "12px",
            background: "var(--surface)",
            color: "var(--ink)",
            fontSize: "0.88rem",
            resize: "vertical",
            boxSizing: "border-box",
            fontFamily: "inherit",
          },
        })
      ),
    });
    if (!commentResult.isConfirmed) return;
    const managerComment = commentValue;

    const response = await fetch("/api/v1/permissions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id,
        status,
        actorRole: currentUser?.role,
        actorName: currentUser?.name,
        managerComment,
      }),
    });
    const payload = await readApiPayload(response);
    if (!response.ok) {
      playSound("permission-rejected");
      setMessage(payload.message || t("perm.updateFailed"));
      void dialog.show({
        icon: "error",
        title: t("perm.updateFailed"),
        text: payload.message || t("perm.updateFailed"),
        confirmButtonColor: "#086444",
      });
      return;
    }
    playSound(status === "approved" ? "permission-approved" : "permission-rejected");
    setExpandedId(null);
    await onRefresh();
    if (targetRequest) await askToOpenEmail(targetRequest, status, managerComment);
  }

  function leaveTypeLabel(lt?: LeaveType) {
    if (!lt) return "";
    const keyByLeaveType: Record<LeaveType, TranslationKey> = {
      annual: "perm.leaveAnnual",
      sick: "perm.leaveSick",
      maternity: "perm.leaveMaternity",
      unpaid: "perm.leaveUnpaid",
      special: "perm.leaveSpecial",
    };
    return t(keyByLeaveType[lt]);
  }

  function isNewPermission(request: { readAt?: string; status: string }) {
    return request.status === "pending" && !request.readAt;
  }

  function statusLabel(status: string) {
    return status === "pending" ? t("corr.pending")
      : status === "approved" ? t("corr.approved")
        : status === "rejected" ? t("corr.rejected")
          : status;
  }

  async function markPermissionsAsRead(ids: string[]) {
    if (ids.length === 0) return;
    await fetch("/api/v1/permissions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "mark-read", ids }),
    });
    await onRefresh();
  }

  function renderStaffLine(
    staff: AttendanceSnapshot["staff"][number] | undefined,
    request: AttendanceSnapshot["permissions"][number],
    isExpanded: boolean,
  ) {
    return (
      <div className="staff-line" style={{ gap: "0.4rem" }}>
        {staff?.photoUrl ? (
          <button
            type="button"
            className="table-avatar-button"
            title={`${t("perm.viewPhoto")} ${staff.name}`}
            onClick={(e) => { e.stopPropagation(); openProfileImage(staff); }}
          >
            <img className="avatar-photo" src={staff.photoUrl} alt={staff.name} />
          </button>
        ) : (
          <span className="avatar">{staff?.name ? staff.name.charAt(0).toUpperCase() : "?"}</span>
        )}
        <span>{staff?.name || t("perm.unknown")}</span>
        {isNewPermission(request) && <span className="badge-new pulse">{t("perm.new")}</span>}
        {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </div>
    );
  }

  function renderRequestDetails(
    request: AttendanceSnapshot["permissions"][number],
    staff: AttendanceSnapshot["staff"][number] | undefined,
    compact = false,
  ) {
    return (
      <>
        {!compact && <p className="item-title">{t("perm.reasonFrom")} {staff?.name}</p>}
        {compact && <p style={{ fontSize: "0.78rem", color: "var(--muted)", marginBottom: "0.2rem" }}>{t("perm.reason")}:</p>}
        <p style={{ color: request.status === "approved" ? "var(--law)" : request.status === "rejected" ? "var(--academy)" : "var(--warning)", fontWeight: 500, fontSize: "0.85rem", marginTop: compact ? 0 : "0.3rem" }}>
          {request.reason}
        </p>
        <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", marginTop: "0.3rem", alignItems: "center" }}>
          {request.requesterEmail && <p className="muted" style={{ fontSize: "0.72rem" }}><Mail size={12} style={{ verticalAlign: "text-bottom" }} /> {request.requesterEmail}</p>}
          {request.returnDate && <p className="muted" style={{ fontSize: "0.72rem" }}>{t("perm.returnDate")} {request.returnDate}</p>}
          {request.documentUrl && (
            <button type="button" className="btn secondary" style={{ padding: "0.25rem 0.55rem", fontSize: "0.72rem", minHeight: "auto" }} onClick={(e) => { e.stopPropagation(); openDocument(request.documentUrl!); }}>
              <FileText size={13} /> {t("perm.viewDocument")}
            </button>
          )}
          <p className="muted" style={{ fontSize: "0.72rem" }}>{t("perm.submitted")}: {new Date(request.createdAt).toLocaleString("en-US", { timeZone: "Asia/Phnom_Penh" })}</p>
        </div>
      </>
    );
  }

  function renderLeaveForm({ submitLabel, onSubmit, disabled }: { submitLabel: string; onSubmit: () => void; disabled: boolean }) {
    return (
      <div className="perm-form">
        <div className="field">
          <label>{t("perm.requestingFor")}</label>
          <p className="perm-form-person">
            <span className="perm-form-person-avatar">
              {snapshot.staff.find((s) => s.id === ownStaffId)?.name?.charAt(0).toUpperCase() || currentUser?.name?.charAt(0).toUpperCase() || "?"}
            </span>
            {snapshot.staff.find((s) => s.id === ownStaffId)?.name || currentUser?.name}
          </p>
        </div>
        <div className="field">
          <label htmlFor="perm-leave-type">{t("perm.typeOfLeave")}</label>
          <select id="perm-leave-type" value={leaveType} onChange={(e) => setLeaveType(e.target.value as LeaveType)}>
            {(Object.keys(LEAVE_TYPE_LABELS) as LeaveType[]).map((key) => (
              <option key={key} value={key}>{leaveTypeLabel(key)}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="perm-email">{t("perm.emailReply")}</label>
          <input
            id="perm-email"
            type="email"
            value={requesterEmail}
            onChange={(e) => setRequesterEmail(e.target.value)}
            placeholder="name@example.com"
          />
        </div>
        <div className="form-row">
          <div className="field" style={{ flex: "1" }}>
            <label htmlFor="perm-days">{t("perm.days")}</label>
            <select id="perm-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {DAY_OPTIONS.map((d) => (
                <option key={d} value={d}>{d === 0.5 ? `0.5 ${t("perm.day")}` : `${d} ${t("perm.daysPlural")}`}</option>
              ))}
            </select>
          </div>
          <div className="field" style={{ flex: "2" }}>
            <label htmlFor="perm-from-date">{t("perm.fromDate")}</label>
            <input id="perm-from-date" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </div>
        </div>
        <div className="form-row">
          <div className="field" style={{ flex: "1" }}>
            <label htmlFor="perm-to-date">{t("perm.toDate")}</label>
            <input id="perm-to-date" type="date" value={toDate} min={fromDate} onChange={(e) => setToDate(e.target.value)} />
          </div>
          <div className="field" style={{ flex: "1" }}>
            <label htmlFor="perm-return-date">{t("perm.returnDateField")}</label>
            <input id="perm-return-date" type="date" value={returnDate} min={fromDate} onChange={(e) => setReturnDate(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="perm-reason">{t("perm.reason")}</label>
          <textarea id="perm-reason" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("perm.reasonPlaceholder")} />
        </div>

        {/* Sick Leave Document Upload */}
        {leaveType === "sick" && (
          <div className="field">
            <label>{t("perm.hospitalDoc")}</label>
            <div
              onClick={() => sickDocRef.current?.click()}
              className={`perm-upload${sickDocument ? " has-file" : ""}`}
            >
              {sickDocument ? (
                <div className="perm-upload-file">
                  <FileText size={18} color="var(--company)" />
                  <span className="perm-upload-file-name">{sickDocument.name}</span>
                  <button
                    type="button"
                    className="perm-upload-remove"
                    onClick={(e) => { e.stopPropagation(); setSickDocument(null); }}
                  >
                    {t("perm.remove")}
                  </button>
                </div>
              ) : (
                <div>
                  <Upload size={24} className="perm-upload-icon" />
                  <p className="perm-upload-text">{t("perm.clickUpload")}</p>
                  <p className="perm-upload-hint">{t("perm.uploadHint")}</p>
                </div>
              )}
            </div>
            <input
              ref={sickDocRef}
              type="file"
              accept="image/*,.pdf"
              style={{ display: "none" }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file && file.size <= 5 * 1024 * 1024) {
                  setSickDocument(file);
                } else if (file) {
                  showValidationAlert(t("perm.errFileSize"));
                  e.target.value = "";
                }
              }}
            />
          </div>
        )}

        <button className="btn perm-form-submit" onClick={onSubmit} disabled={submitting || disabled}>
          <Send size={18} /> {submitting ? t("perm.sending") : submitLabel}
        </button>
      </div>
    );
  }

  function renderPagination() {
    return (
      <div className="perm-pagination">
        <button
          type="button"
          className="perm-page-btn"
          onClick={() => setRequestPage((page) => Math.max(1, page - 1))}
          disabled={requestPageClamped === 1}
          aria-label={t("hist.previousPage")}
          title={t("hist.previousPage")}
        >
          ←
        </button>
        <span className="perm-page-status">
          {t("dash.page")} <strong>{requestPageClamped}</strong> {t("dash.of")} {requestTotalPages}
        </span>
        <button
          type="button"
          className="perm-page-btn"
          onClick={() => setRequestPage((page) => Math.min(requestTotalPages, page + 1))}
          disabled={requestPageClamped === requestTotalPages}
          aria-label={t("hist.nextPage")}
          title={t("hist.nextPage")}
        >
          →
        </button>
      </div>
    );
  }

  // ── Boss / Super Admin view: review ALL staff requests ────────────────────
  if (isBoss || isSuperAdmin) {
    return (
      <section className="perm-page">
        <header className="page-header">
          <div>
            <p className="eyebrow">{t("perm.eyebrow")}</p>
            <h1 className="page-title">{t("perm.bossTitle")}</h1>
            <p className="page-subtitle">{t("perm.bossSub")}</p>
          </div>
        </header>
        <div className="card">
          <h2 className="section-title">{t("perm.allRequests")}</h2>
          {visibleRequests.length === 0 ? (
            <div className="empty-state">{t("perm.noRequests")}</div>
          ) : (
            <>
              <div className="table-wrap desktop-only">
                <table className="data-table">
                  <thead><tr><th>{t("perm.staff")}</th><th>{t("perm.leaveType")}</th><th>{t("perm.days")}</th><th>{t("perm.from")}</th><th>{t("perm.to")}</th><th>{t("perm.status")}</th><th>{t("perm.action")}</th></tr></thead>
                  <tbody>
                    {paginatedRequests.map((request) => {
                      const staff = snapshot.staff.find((s) => s.id === request.staffId);
                      const isExpanded = expandedId === request.id;
                      return (
                        <React.Fragment key={request.id}>
                          <tr style={{ cursor: "pointer" }} onClick={() => { const next = isExpanded ? null : request.id; setExpandedId(next); if (next && isNewPermission(request)) markPermissionsAsRead([request.id]); }}>
                            <td>{renderStaffLine(staff, request, isExpanded)}</td>
                            <td style={{ fontSize: "0.78rem" }}>{leaveTypeLabel(request.leaveType)}</td>
                            <td>{request.days}</td><td>{request.fromDate}</td><td>{request.toDate || ""}</td>
                            <td><span className={`pill ${request.status}`}>{statusLabel(request.status)}</span></td>
                            <td><div className="toolbar" onClick={(e) => e.stopPropagation()}>
                              <button className="btn secondary" onClick={() => updatePermission(request.id, "approved")} style={{ padding: "0.3rem 0.6rem" }}><Check size={16} /></button>
                              <button className="btn danger" onClick={() => updatePermission(request.id, "rejected")} style={{ padding: "0.3rem 0.6rem" }}><X size={16} /></button>
                            </div></td>
                          </tr>
                          {isExpanded && (<tr><td colSpan={7} style={{ padding: "0.4rem 0.6rem" }}><div className="card" style={{ padding: "0.85rem", background: "var(--surface-2)", boxShadow: "none" }}>{renderRequestDetails(request, staff)}</div></td></tr>)}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="mobile-list mobile-only">
                {paginatedRequests.map((request) => {
                  const staff = snapshot.staff.find((s) => s.id === request.staffId);
                  const isExpanded = expandedId === request.id;
                  return (
                    <div key={request.id} className="mobile-item" onClick={() => { const next = isExpanded ? null : request.id; setExpandedId(next); if (next && isNewPermission(request)) markPermissionsAsRead([request.id]); }}>
                      <div className="mobile-row"><div style={{ fontWeight: 600 }}>{renderStaffLine(staff, request, isExpanded)}</div><span className={`pill ${request.status}`}>{statusLabel(request.status)}</span></div>
                      <div className="mobile-row" style={{ fontSize: "0.85rem", color: "var(--muted)" }}><span><strong>{t("perm.type")}:</strong> {leaveTypeLabel(request.leaveType)}</span><span><strong>{t("perm.duration")}:</strong> {request.days} {request.days > 1 ? t("perm.daysPlural") : t("perm.day")}</span></div>
                      <div className="mobile-row" style={{ fontSize: "0.82rem", color: "var(--muted)" }}><span><strong>{t("perm.from")}:</strong> {request.fromDate}</span><span><strong>{t("perm.to")}:</strong> {request.toDate || ""}</span></div>
                      <div className="muted" style={{ fontSize: "0.7rem", marginTop: "0.1rem" }}>{t("perm.submitted")}: {new Date(request.createdAt).toLocaleString("en-US", { timeZone: "Asia/Phnom_Penh", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</div>
                      {isExpanded && (<div className="card" style={{ marginTop: "0.75rem", padding: "0.75rem", background: "var(--surface-2)", boxShadow: "none" }}>{renderRequestDetails(request, staff, true)}</div>)}
                      <div className="toolbar" style={{ marginTop: "0.75rem", display: "flex", gap: "0.5rem" }} onClick={(e) => e.stopPropagation()}>
                        <button className="btn secondary" style={{ flex: 1, justifyContent: "center" }} onClick={() => updatePermission(request.id, "approved")}><Check size={16} /> {t("perm.approve")}</button>
                        <button className="btn danger" style={{ flex: 1, justifyContent: "center" }} onClick={() => updatePermission(request.id, "rejected")}><X size={16} /> {t("perm.reject")}</button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {renderPagination()}
            </>
          )}
          {message && <div className="alert-box bad" style={{ marginTop: "0.8rem" }}>{message}</div>}
        </div>
        <div className="card" style={{ marginTop: "1rem" }}>
          <h2 className="section-title">{t("perm.myRequestTitle")}</h2>
          {renderLeaveForm({ submitLabel: t("perm.sendRequest"), onSubmit: submitPermission, disabled: false })}
        </div>
      </section>
    );
  }

  // ── HR view: approve/reject + submit own request ─────────────────────────
  if (isHR) {
    const isRequestPage = mode === "request";

    return (
      <section className="perm-page">
        <header className="page-header">
          <div>
            <p className="eyebrow">{t("perm.eyebrow")}</p>
            <h1 className="page-title">{isRequestPage ? t("perm.myRequestTitle") : t("perm.hrTitle")}</h1>
            <p className="page-subtitle">
              {isRequestPage ? t("perm.myRequestSub") : t("perm.approvalSub")}
            </p>
          </div>
        </header>
        <div className={isRequestPage ? "perm-single" : "perm-full"}>
          {/* Left: approve/reject all requests */}
          {!isRequestPage && <div className="card">
            <h2 className="section-title">{t("perm.allStaffRequests")}</h2>
            {visibleRequests.length === 0 ? (
              <div className="empty-state">{t("perm.noRequests")}</div>
            ) : (
              <>
                <div className="table-wrap desktop-only">
                  <table className="data-table">
                    <thead><tr><th>{t("perm.staff")}</th><th>{t("perm.leaveType")}</th><th>{t("perm.days")}</th><th>{t("perm.from")}</th><th>{t("perm.to")}</th><th>{t("perm.status")}</th><th>{t("perm.action")}</th></tr></thead>
                    <tbody>
                      {paginatedRequests.map((request) => {
                        const staff = snapshot.staff.find((s) => s.id === request.staffId);
                        const isExpanded = expandedId === request.id;
                        return (
                          <React.Fragment key={request.id}>
                            <tr style={{ cursor: "pointer" }} onClick={() => { const next = isExpanded ? null : request.id; setExpandedId(next); if (next && isNewPermission(request)) markPermissionsAsRead([request.id]); }}>
                              <td>{renderStaffLine(staff, request, isExpanded)}</td>
                              <td style={{ fontSize: "0.78rem" }}>{leaveTypeLabel(request.leaveType)}</td>
                              <td>{request.days}</td><td>{request.fromDate}</td><td>{request.toDate || ""}</td>
                              <td><span className={`pill ${request.status}`}>{statusLabel(request.status)}</span></td>
                              <td><div className="toolbar" onClick={(e) => e.stopPropagation()}>
                                <button className="btn secondary" onClick={() => updatePermission(request.id, "approved")} style={{ padding: "0.3rem 0.6rem" }}><Check size={16} /></button>
                                <button className="btn danger" onClick={() => updatePermission(request.id, "rejected")} style={{ padding: "0.3rem 0.6rem" }}><X size={16} /></button>
                              </div></td>
                            </tr>
                            {isExpanded && (<tr><td colSpan={7} style={{ padding: "0.4rem 0.6rem" }}><div className="card" style={{ padding: "0.85rem", background: "var(--surface-2)", boxShadow: "none" }}>{renderRequestDetails(request, staff)}</div></td></tr>)}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="mobile-list mobile-only">
                  {paginatedRequests.map((request) => {
                    const staff = snapshot.staff.find((s) => s.id === request.staffId);
                    const isExpanded = expandedId === request.id;
                    return (
                      <div key={request.id} className="mobile-item" onClick={() => { const next = isExpanded ? null : request.id; setExpandedId(next); if (next && isNewPermission(request)) markPermissionsAsRead([request.id]); }}>
                        <div className="mobile-row"><div style={{ fontWeight: 600 }}>{renderStaffLine(staff, request, isExpanded)}</div><span className={`pill ${request.status}`}>{statusLabel(request.status)}</span></div>
                      <div className="mobile-row" style={{ fontSize: "0.85rem", color: "var(--muted)" }}><span><strong>{t("perm.type")}:</strong> {leaveTypeLabel(request.leaveType)}</span><span><strong>{t("perm.duration")}:</strong> {request.days} {request.days > 1 ? t("perm.daysPlural") : t("perm.day")}</span></div>
                      <div className="mobile-row" style={{ fontSize: "0.82rem", color: "var(--muted)" }}><span><strong>{t("perm.from")}:</strong> {request.fromDate}</span><span><strong>{t("perm.to")}:</strong> {request.toDate || ""}</span></div>
                      <div className="muted" style={{ fontSize: "0.7rem", marginTop: "0.1rem" }}>{t("perm.submitted")}: {new Date(request.createdAt).toLocaleString("en-US", { timeZone: "Asia/Phnom_Penh", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</div>
                        {isExpanded && (<div className="card" style={{ marginTop: "0.75rem", padding: "0.75rem", background: "var(--surface-2)", boxShadow: "none" }}>{renderRequestDetails(request, staff, true)}</div>)}
                        <div className="toolbar" style={{ marginTop: "0.75rem", display: "flex", gap: "0.5rem" }} onClick={(e) => e.stopPropagation()}>
                        <button className="btn secondary" style={{ flex: 1, justifyContent: "center" }} onClick={() => updatePermission(request.id, "approved")}><Check size={16} /> {t("perm.approve")}</button>
                        <button className="btn danger" style={{ flex: 1, justifyContent: "center" }} onClick={() => updatePermission(request.id, "rejected")}><X size={16} /> {t("perm.reject")}</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {renderPagination()}
              </>
            )}
            </div>}

          {/* Right: HR submits their own permission */}
          {isRequestPage && <div className="card">
            <h2 className="section-title">{t("perm.myRequestTitle")}</h2>
            {renderLeaveForm({ submitLabel: t("perm.sendRequest"), onSubmit: submitPermission, disabled: false })}
            {message && <div className="alert-box" style={{ marginTop: "0.5rem" }}>{message}</div>}
          </div>}
        </div>
      </section>
    );
  }

  // ── Staff view ────────────────────────────────────────────────────────────
  return (
    <section className="perm-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">{t("perm.eyebrow")}</p>
          <h1 className="page-title">{t("perm.askTitle")}</h1>
          <p className="page-subtitle">{t("perm.askSub")}</p>
        </div>
      </header>
      <div className="perm-grid">
        <div className="card">
          <h2 className="section-title">{t("perm.newRequest")}</h2>
          <div className="field">
            <label htmlFor="perm-staff">{t("perm.staff")}</label>
            <select id="perm-staff" value={staffId} disabled>
              {snapshot.staff.map((s) => (<option key={s.id} value={s.id}>{s.name}</option>))}
            </select>
          </div>
          {renderLeaveForm({ submitLabel: t("perm.sendRequest"), onSubmit: submitPermission, disabled: false })}
          {message && <div className="alert-box" style={{ marginTop: "0.5rem" }}>{message}</div>}
        </div>
        <div className="card">
          <h2 className="section-title">{t("perm.myRequests")}</h2>
          {visibleRequests.length === 0 ? (
            <div className="my-req-empty">
              <span className="my-req-empty-icon"><FileText size={22} /></span>
              <p>{t("perm.noRequestsYet")}</p>
            </div>
          ) : (
            <div className="my-req-list">
              {paginatedRequests.map((request) => (
                <article key={request.id} className={`my-req-card my-req-card--${request.status}`}>
                  <div className="my-req-head">
                    <span className="my-req-type">{leaveTypeLabel(request.leaveType)}</span>
                    <span className={`pill ${request.status}`}>{statusLabel(request.status)}</span>
                  </div>
                  <div className="my-req-meta">
                    <span className="my-req-chip">
                      <span className="my-req-chip-label">{t("perm.from")}</span>
                      {request.fromDate}
                    </span>
                    {(request.toDate || request.returnDate) && (
                      <span className="my-req-chip">
                        <span className="my-req-chip-label">{request.toDate ? t("perm.to") : t("perm.return")}</span>
                        {request.toDate || request.returnDate}
                      </span>
                    )}
                    <span className="my-req-chip">
                      <span className="my-req-chip-label">{t("perm.duration")}</span>
                      {request.days} {request.days > 1 ? t("perm.daysPlural") : t("perm.day")}
                    </span>
                  </div>
                  <p className="my-req-reason">{request.reason}</p>
                  {request.managerComment && (
                    <div className="my-req-comment">
                      <span className="my-req-comment-label">{t("perm.managerCommentLabel")}</span>
                      {request.managerComment}
                    </div>
                  )}
                  <p className="my-req-submitted">
                    {t("perm.submitted")}: {new Date(request.createdAt).toLocaleString("en-US", { timeZone: "Asia/Phnom_Penh", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </p>
                </article>
              ))}
            </div>
          )}
          {renderPagination()}
        </div>
      </div>
    </section>
  );
}
