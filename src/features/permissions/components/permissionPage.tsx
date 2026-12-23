// src/features/permissions/components/permissionPage.tsx

"use client";

import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ClipboardList, Inbox, Search, Send, X, Upload, FileText, Mail } from "lucide-react";
import type { AttendanceSnapshot, LeaveType, PermissionStatus, SessionUser } from "@/shared/types";
import { LEAVE_TYPE_LABELS } from "@/shared/types";
import React, { useRef, useState } from "react";
import { playSound } from "@/features/attendance/utils/sounds";
import { dialog } from "@/components/common/dialog-manager";
import { DataTable } from "@/components/common/DataTable";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import { formatDateDisplay, formatDateTimeDisplay } from "@/lib/format/dates";
import { isSafeHttpUrl, escapeAttribute } from "@/shared/security/safe-url";

const DAY_OPTIONS = [0.5, 1, 1.5, 2, 3, 4, 5];

function isImageFile(url: string) {
  return /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(url.split("?")[0]);
}

// Add (or subtract) a number of calendar days to a `YYYY-MM-DD` string and
// return the resulting date in the same format. Returns "" for empty input.
// All math is done in UTC so the result never drifts by a day due to the
// viewer's local timezone (e.g. UTC+7 in Bangkok).
function addDays(dateStr: string, amount: number) {
  if (!dateStr) return "";
  const [year, month, day] = dateStr.split("-").map(Number);
  if (!year || !month || !day) return "";
  const d = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(d.getTime())) return "";
  d.setUTCDate(d.getUTCDate() + amount);
  return d.toISOString().slice(0, 10);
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
  const isHR = currentUser?.role === "hr";
  const isAdmin = currentUser?.role === "admin";
  const isSuperAdmin = currentUser?.role === "super_admin";
  const ownStaffId = currentUser?.staffId || "";
  const { t } = useLanguage();

  const [leaveType,  setLeaveType]  = useState<LeaveType>("annual");
  const [days,       setDays]       = useState<number>(1);
  const [fromDate,   setFromDate]   = useState(new Date().toISOString().slice(0, 10));
  const [toDate,     setToDate]     = useState("");
  const [returnDate, setReturnDate] = useState("");
  // For a half-day (0.5) request the employee must pick which half they are off.
  const [halfDaySession, setHalfDaySession] = useState<"" | "morning" | "afternoon">("");
  const [requesterEmail, setRequesterEmail] = useState(currentUser?.email || snapshot.staff.find((s) => s.id === ownStaffId)?.email || "");
  const [reason,     setReason]     = useState("");
  const [message,    setMessage]    = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [sickDocument, setSickDocument] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // The request currently being approved/rejected (after the confirm dialog),
  // so its row button can show a spinner and all review buttons are disabled
  // while the PATCH is in flight.
  const [reviewingPermission, setReviewingPermission] = useState<{ id: string; status: PermissionStatus } | null>(null);
  const reviewingRef = useRef(false);
  const [requestPage, setRequestPage] = useState(1);
  const [requestQuery, setRequestQuery] = useState("");
  const [myRequestPage, setMyRequestPage] = useState(1);
  const [myRequestQuery, setMyRequestQuery] = useState("");
  const sickDocRef = useRef<HTMLInputElement>(null);
  // A leave with a half-day fraction (0.5, 1.5, ...) ends on a half day, so the
  // employee must choose which half of the final day they are off.
  const isHalfDay = days % 1 !== 0;

  // Boss, HR, admin and super admin can review ALL staff requests. Everyone else
  // only sees and submits the requests they created themselves.
  const canReviewAll = isBoss || isHR || isAdmin || isSuperAdmin;
  const baseRequests = canReviewAll
    ? snapshot.permissions
    : snapshot.permissions.filter((r) => r.staffId === ownStaffId);
  const requestQueryLower = requestQuery.trim().toLowerCase();
  const visibleRequests = requestQueryLower
    ? baseRequests.filter((request) => {
        const staff = snapshot.staff.find((s) => s.id === request.staffId);
        return [
          staff?.name,
          request.reason,
          leaveTypeLabel(request.leaveType),
          statusLabel(request.status),
          formatDateDisplay(request.fromDate),
          formatDateDisplay(request.toDate),
        ]
          .join(" ")
          .toLowerCase()
          .includes(requestQueryLower);
      })
    : baseRequests;

  // Own request history for reviewers (boss / HR / admin / super admin), so
  // they can track their own submitted requests just like a regular user.
  const ownRequests = snapshot.permissions.filter((r) => r.staffId === ownStaffId);
  const myRequestQueryLower = myRequestQuery.trim().toLowerCase();
  const myVisibleRequests = myRequestQueryLower
    ? ownRequests.filter((request) => {
        const staff = snapshot.staff.find((s) => s.id === request.staffId);
        return [
          staff?.name,
          request.reason,
          leaveTypeLabel(request.leaveType),
          statusLabel(request.status),
          formatDateDisplay(request.fromDate),
          formatDateDisplay(request.toDate),
        ]
          .join(" ")
          .toLowerCase()
          .includes(myRequestQueryLower);
      })
    : ownRequests;

  // Pagination for the request lists (10 per page).
  const REQUEST_PAGE_SIZE = 10;
  const requestTotalPages = Math.max(1, Math.ceil(visibleRequests.length / REQUEST_PAGE_SIZE));
  const requestPageClamped = Math.min(requestPage, requestTotalPages);
  const paginatedRequests = visibleRequests.slice(
    (requestPageClamped - 1) * REQUEST_PAGE_SIZE,
    requestPageClamped * REQUEST_PAGE_SIZE
  );
  const myRequestTotalPages = Math.max(1, Math.ceil(myVisibleRequests.length / REQUEST_PAGE_SIZE));
  const myRequestPageClamped = Math.min(myRequestPage, myRequestTotalPages);
  const paginatedMyRequests = myVisibleRequests.slice(
    (myRequestPageClamped - 1) * REQUEST_PAGE_SIZE,
    myRequestPageClamped * REQUEST_PAGE_SIZE
  );

  // Header summary counts (display only — derived from the same list the
  // table/cards already render, so the numbers always match the workflow).
  const pendingCount = baseRequests.filter((r) => r.status === "pending").length;
  const approvedCount = baseRequests.filter((r) => r.status === "approved").length;
  const rejectedCount = baseRequests.filter((r) => r.status === "rejected").length;

  function toggleRequestExpansion(request: AttendanceSnapshot["permissions"][number]) {
    const next = expandedId === request.id ? null : request.id;
    setExpandedId(next);
    if (next && isNewPermission(request)) markPermissionsAsRead([request.id]);
  }

  function handleRowKeyDown(
    event: React.KeyboardEvent,
    request: AttendanceSnapshot["permissions"][number],
  ) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleRequestExpansion(request);
    }
  }

  React.useEffect(() => {
    setRequestPage(1);
  }, [visibleRequests.length]);

  React.useEffect(() => {
    setMyRequestPage(1);
  }, [myVisibleRequests.length]);

  // Auto-calculate the "to date" (and the return date) from the chosen
  // "from date" and number of days. A half day (0.5) still occupies a single
  // calendar day, so we round the span up: e.g. 1.5 days -> 2 calendar days.
  // The return date is the first working day after the leave ends.
  React.useEffect(() => {
    if (!fromDate) {
      setToDate("");
      setReturnDate("");
      return;
    }
    const spanDays = Math.max(0, Math.ceil(days) - 1);
    const computedToDate = addDays(fromDate, spanDays);
    setToDate(computedToDate);
    if (isHalfDay) {
      // The final day is a half day:
      //   Morning off   -> employee returns in the afternoon (same day).
      //   Afternoon off -> employee returns the next morning (next day).
      setReturnDate(halfDaySession === "afternoon" ? addDays(computedToDate, 1) : computedToDate);
    } else {
      // Full-day leave returns the day after the leave ends.
      setReturnDate(addDays(computedToDate, 1));
    }
  }, [fromDate, days, halfDaySession, isHalfDay]);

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
    if (isHalfDay && !halfDaySession) return t("perm.errHalfDaySession");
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
    // Persist the chosen half-day session so approvers can see it. The reason
    // is the only free-text field the API stores, so we annotate it for 0.5d.
    const sessionLabel = halfDaySession === "morning" ? t("perm.morning") : halfDaySession === "afternoon" ? t("perm.afternoon") : "";
    const finalReason = isHalfDay && sessionLabel ? `${reason} (${sessionLabel})` : reason;
    fd.append("reason", finalReason);
    if (isHalfDay && halfDaySession) fd.append("halfDaySession", halfDaySession);
    if (requesterEmail.trim()) fd.append("requesterEmail", requesterEmail.trim());
    if (sickDocument) fd.append("document", sickDocument);

    // Show a loading dialog while the permission request is in flight.
    void dialog.show({
      icon: "loading",
      title: t("perm.sending"),
      showCloseButton: false,
      allowOutsideClick: false,
    });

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
      setHalfDaySession("");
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
      `${t("perm.emailRequestLine")} (${leaveTypeLabel(request.leaveType)}) ${formatDateDisplay(request.fromDate)} → ${formatDateDisplay(request.toDate || request.fromDate)} — ${decision}.`,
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
    // Never render an untrusted URL. Only http(s) documents are allowed.
    if (!isSafeHttpUrl(url)) {
      void dialog.show({
        icon: "error",
        title: t("perm.hospitalDocument"),
        text: t("perm.invalidDocumentUrl"),
        confirmButtonColor: "#086444",
      });
      return;
    }

    const fileName = url.split("/").pop() || t("perm.viewDocument");
    const isImage = isImageFile(url);
    const isPdf = isPdfFile(url);

    // Always preview the document in a dialog first, then offer to open in a new tab.
    if (isImage) {
      void dialog.show({
        title: t("perm.hospitalDocument"),
        imageUrl: url,
        imageAlt: t("perm.hospitalDocument"),
        width: "min(92vw, 800px)",
        showCancelButton: true,
        confirmButtonText: t("perm.openNewTab"),
        cancelButtonText: t("perm.close"),
        confirmButtonColor: "#086444",
      }).then((result) => {
        if (result.isConfirmed) window.open(url, "_blank", "noopener,noreferrer");
      });
      return;
    }

    if (isPdf) {
      // Cloudinary may block PDF delivery via /image/upload/ (401 ACL failure).
      // Rewrite the URL to use /raw/upload/ so the PDF can be previewed inline
      // inside an iframe dialog, with an option to open in a new tab.
      const documentUrl = url.replace(/\/image\/upload\//, "/raw/upload/");
      const safeSrc = escapeAttribute(documentUrl);
      void dialog
        .show({
          title: t("perm.hospitalDocument"),
          html: `<iframe src="${safeSrc}" style="width:100%;height:70vh;border:0;border-radius:10px"></iframe>`,
          width: "min(94vw, 900px)",
          showCancelButton: true,
          confirmButtonText: t("perm.openNewTab"),
          cancelButtonText: t("perm.close"),
          confirmButtonColor: "#086444",
        })
        .then((result) => {
          if (result.isConfirmed) window.open(documentUrl, "_blank", "noopener,noreferrer");
        });
      return;
    }

    // Other non-image documents: preview in a dialog first, then open in a new tab.
    void dialog.show({
      title: t("perm.hospitalDocument"),
      html: `
        <div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; padding:1rem; max-width:600px;">
          <div style="display:flex; align-items:center; gap:0.75rem; margin-bottom:1rem;">
            <FileText size={24} style="color:var(--company)" />
            <div>
              <div style="font-weight:600; color:var(--ink)">${escapeAttribute(fileName)}</div>
              <div style="font-size:0.8rem; color:var(--muted)">${escapeAttribute(url)}</div>
            </div>
          </div>
          <p style="font-size:0.85rem; color:var(--muted); margin:0 0 1rem 0;">
            ${t("perm.documentPreviewNote")}
          </p>
        </div>
      `,
      width: "min(92vw, 640px)",
      showCancelButton: true,
      confirmButtonText: t("perm.openNewTab"),
      cancelButtonText: t("perm.close"),
      confirmButtonColor: "#086444",
    }).then((result) => {
      if (result.isConfirmed) window.open(url, "_blank", "noopener,noreferrer");
    });
  }

  function isPdfFile(url: string) {
    return /\.pdf$/i.test(url.split("?")[0]);
  }

  async function askToOpenEmail(
    request: AttendanceSnapshot["permissions"][number],
    status: PermissionStatus,
    managerComment: string,
  ) {
    if (!request.requesterEmail) {
      setMessage(t("perm.updatedNoEmail"));
      // Replace the loading dialog with the success confirmation.
      await dialog.show({
        icon: "success",
        title: t("perm.permissionUpdated"),
        text: t("perm.updatedNoEmail"),
        confirmButtonColor: "#086444",
      });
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
    // Synchronous lock so a rapid double-click cannot open two review dialogs.
    if (reviewingRef.current) return;
    reviewingRef.current = true;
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
    if (!commentResult.isConfirmed) {
      reviewingRef.current = false;
      return;
    }
    const managerComment = commentValue;

    setReviewingPermission({ id, status });
    // Show a loading dialog while the approve/reject request is in flight.
    // It is replaced by the success confirmation (askToOpenEmail) or the
    // error dialog below once the server responds.
    void dialog.show({
      icon: "loading",
      title: t("perm.updating"),
      showCloseButton: false,
      allowOutsideClick: false,
    });

    try {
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
      try {
        await onRefresh();
      } catch {
        // A refresh failure must not hide the success confirmation.
      }
      if (targetRequest) {
        if (!targetRequest.requesterEmail) {
          await dialog.show({
            icon: "success",
            title: t("perm.permissionUpdated"),
            text: t("perm.updatedNoEmail"),
            confirmButtonColor: "#086444",
          });
        } else {
          window.open(getEmailUrl(targetRequest, status, managerComment), "_blank", "noopener,noreferrer");
        }
      } else {
        // Replace the loading dialog with the success confirmation.
        await dialog.show({
          icon: "success",
          title: t("perm.permissionUpdated"),
          confirmButtonColor: "#086444",
        });
      }
    } catch (err) {
      playSound("permission-rejected");
      const errorMessage = err instanceof Error ? err.message : t("perm.updateFailed");
      setMessage(errorMessage);
      void dialog.show({
        icon: "error",
        title: t("perm.updateFailed"),
        text: errorMessage,
        confirmButtonColor: "#086444",
      });
    } finally {
      reviewingRef.current = false;
      setReviewingPermission(null);
    }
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
        <span className="perm-staff-name">{staff?.name || t("perm.unknown")}</span>
        {isNewPermission(request) && <span className="badge-new pulse">{t("perm.new")}</span>}
        {isExpanded ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
      </div>
    );
  }

  function renderRequestDetails(
    request: AttendanceSnapshot["permissions"][number],
    staff: AttendanceSnapshot["staff"][number] | undefined,
  ) {
    const durationLabel = `${request.days} ${request.days > 1 ? t("perm.daysPlural") : t("perm.day")}`;
    return (
      <div className="perm-detail">
        <div className="perm-detail-head">
          <div className="perm-detail-person">
            {staff?.photoUrl ? (
              <img className="avatar-photo" src={staff.photoUrl} alt={staff.name} />
            ) : (
              <span className="avatar">{staff?.name ? staff.name.charAt(0).toUpperCase() : "?"}</span>
            )}
            <div className="perm-detail-person-copy">
              <p className="perm-detail-name">{staff?.name || t("perm.unknown")}</p>
              {(staff?.email || request.requesterEmail) && (
                <p className="perm-detail-sub">{staff?.email || request.requesterEmail}</p>
              )}
            </div>
          </div>
          <span className={`pill ${request.status}`}>{statusLabel(request.status)}</span>
        </div>

        <dl className="perm-detail-grid">
          <div>
            <dt>{t("perm.leaveType")}</dt>
            <dd>{leaveTypeLabel(request.leaveType)}</dd>
          </div>
          <div>
            <dt>{t("perm.duration")}</dt>
            <dd>{durationLabel}</dd>
          </div>
          <div>
            <dt>{t("perm.from")}</dt>
            <dd>{formatDateDisplay(request.fromDate)}</dd>
          </div>
          <div>
            <dt>{t("perm.to")}</dt>
            <dd>{formatDateDisplay(request.toDate || request.fromDate)}</dd>
          </div>
          {request.returnDate && (
            <div>
              <dt>{t("perm.returnDateField")}</dt>
              <dd>{formatDateDisplay(request.returnDate)}</dd>
            </div>
          )}
          <div>
            <dt>{t("perm.submitted")}</dt>
            <dd>{formatDateTimeDisplay(request.createdAt)}</dd>
          </div>
          {request.requesterEmail && (
            <div className="perm-detail-wide">
              <dt>{t("perm.emailReply")}</dt>
              <dd>
                <a
                  className="perm-detail-email"
                  href={`mailto:${request.requesterEmail}`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <Mail size={14} /> {request.requesterEmail}
                </a>
              </dd>
            </div>
          )}
          {request.reviewedBy && (
            <div>
              <dt>{t("activity.reviewedBy")}</dt>
              <dd>{request.reviewedBy}</dd>
            </div>
          )}
          {request.reviewedAt && (
            <div>
              <dt>{t("corr.reviewedAt")}</dt>
              <dd>{formatDateTimeDisplay(request.reviewedAt)}</dd>
            </div>
          )}
        </dl>

        <div className="perm-detail-block">
          <span className="perm-detail-label">{t("perm.reason")}</span>
          <p className="perm-detail-text">{request.reason}</p>
        </div>

        {request.managerComment && (
          <div className="perm-detail-block perm-detail-block--comment">
            <span className="perm-detail-label">{t("perm.managerComment")}</span>
            <p className="perm-detail-text">{request.managerComment}</p>
          </div>
        )}

        {request.documentUrl && (
          <button
            type="button"
            className="btn secondary perm-detail-doc"
            onClick={(e) => { e.stopPropagation(); openDocument(request.documentUrl!); }}
          >
            <FileText size={15} /> {t("perm.viewDocument")}
          </button>
        )}
      </div>
    );
  }

  function renderLeaveForm({ submitLabel, onSubmit, disabled }: { submitLabel: string; onSubmit: () => void; disabled: boolean }) {
    return (
      <div className="perm-form">
        <div className="field perm-field--person">
          <label>{t("perm.requestingFor")}</label>
          <p className="perm-form-person">
            <span className="perm-form-person-avatar">
              {snapshot.staff.find((s) => s.id === ownStaffId)?.name?.charAt(0).toUpperCase() || currentUser?.name?.charAt(0).toUpperCase() || "?"}
            </span>
            {snapshot.staff.find((s) => s.id === ownStaffId)?.name || currentUser?.name}
          </p>
        </div>
        <div className="field perm-field--leave-type">
          <label htmlFor="perm-leave-type">{t("perm.typeOfLeave")}</label>
          <div className="perm-select-wrap">
            <select id="perm-leave-type" value={leaveType} onChange={(e) => setLeaveType(e.target.value as LeaveType)}>
              {(Object.keys(LEAVE_TYPE_LABELS) as LeaveType[]).map((key) => (
                <option key={key} value={key}>{leaveTypeLabel(key)}</option>
              ))}
            </select>
            <ChevronDown size={16} className="perm-select-chevron" aria-hidden="true" />
          </div>
        </div>
        <div className="field perm-field--email">
          <label htmlFor="perm-email">{t("perm.emailReply")}</label>
          <input
            id="perm-email"
            type="email"
            autoComplete="email"
            inputMode="email"
            aria-describedby="perm-email-hint"
            value={requesterEmail}
            onChange={(e) => setRequesterEmail(e.target.value)}
            placeholder="name@example.com"
          />
          <p className="perm-field-hint" id="perm-email-hint">{t("perm.emailHint")}</p>
        </div>
        <div className="perm-form-row perm-form-row--wide perm-field--dates">
          <div className="field">
            <label htmlFor="perm-days">{t("perm.days")}</label>
            <div className="perm-select-wrap">
              <select id="perm-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {DAY_OPTIONS.map((d) => (
                  <option key={d} value={d}>{d === 0.5 ? `0.5 ${t("perm.day")}` : `${d} ${t("perm.daysPlural")}`}</option>
                ))}
              </select>
              <ChevronDown size={16} className="perm-select-chevron" aria-hidden="true" />
            </div>
          </div>
          <div className="field">
            <label htmlFor="perm-from-date">{t("perm.fromDate")}</label>
            <input id="perm-from-date" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </div>
        </div>
        <div className="perm-readonly perm-field--readonly">
          <div className="perm-readonly-head"><CalendarDays size={14} aria-hidden="true" /> {t("perm.autoCalculated")}</div>
          <div className="perm-form-row">
            <div className="field">
              <label htmlFor="perm-to-date">{t("perm.toDate")}</label>
              <input
                id="perm-to-date"
                type="date"
                value={toDate}
                min={fromDate}
                readOnly
                title={t("perm.autoCalculated")}
              />
            </div>
            <div className="field">
              <label htmlFor="perm-return-date">{t("perm.returnDateField")}</label>
              <input
                id="perm-return-date"
                type="date"
                value={returnDate}
                min={toDate || fromDate}
                readOnly
                title={t("perm.autoCalculated")}
              />
            </div>
          </div>
        </div>
        {isHalfDay && (
          <div className="field perm-field--halfday">
            <span className="perm-field-label" id="perm-half-day-label">{t("perm.halfDaySession")} <span className="perm-required" aria-hidden="true">*</span></span>
            <div className="perm-seg" role="group" aria-labelledby="perm-half-day-label">
              {(["morning", "afternoon"] as const).map((session) => (
                <button
                  key={session}
                  type="button"
                  className={`perm-seg-btn${halfDaySession === session ? " is-active" : ""}`}
                  aria-pressed={halfDaySession === session}
                  onClick={() => setHalfDaySession(session)}
                >
                  {session === "morning" ? t("perm.morning") : t("perm.afternoon")}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="field perm-field--reason">
          <label htmlFor="perm-reason">{t("perm.reason")} <span className="perm-required" aria-hidden="true">*</span></label>
          <textarea id="perm-reason" rows={4} required aria-required="true" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("perm.reasonPlaceholder")} />
        </div>

        {/* Sick Leave Document Upload */}
        {leaveType === "sick" && (
          <div className="field perm-field--upload">
            <label>{t("perm.hospitalDoc")}</label>
            <div
              onClick={() => sickDocRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  sickDocRef.current?.click();
                }
              }}
              role="button"
              tabIndex={0}
              aria-label={t("perm.clickUpload")}
              className={`perm-upload${sickDocument ? " has-file" : ""}`}
            >
              {sickDocument ? (
                <div className="perm-upload-file">
                  <FileText size={18} color="var(--company)" />
                  <span className="perm-upload-file-name">{sickDocument.name}</span>
                  <button
                    type="button"
                    className="perm-upload-remove"
                    aria-label={`${t("perm.remove")} ${sickDocument.name}`}
                    onClick={(e) => { e.stopPropagation(); setSickDocument(null); if (sickDocRef.current) sickDocRef.current.value = ""; }}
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
              accept="image/*,.pdf,.doc,.docx,.xls,.xlsx"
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

        <button type="button" className="btn perm-form-submit" onClick={onSubmit} disabled={submitting || disabled}>
          {submitting && <span className="dept-btn-spinner" aria-hidden="true" />}
          <Send size={18} /> {submitting ? t("perm.sending") : submitLabel}
        </button>
      </div>
    );
  }

  function renderSummaryChips() {
    const chips: Array<{ label: string; value: number; statusClass: string }> = [
      { label: t("perm.totalRequests"), value: baseRequests.length, statusClass: "total" },
      { label: statusLabel("pending"), value: pendingCount, statusClass: "pending" },
      { label: statusLabel("approved"), value: approvedCount, statusClass: "approved" },
      { label: statusLabel("rejected"), value: rejectedCount, statusClass: "rejected" },
    ];
    return (
      <div className="perm-summary" aria-label={t("perm.status")}>
        {chips.map((chip) => (
          <span key={chip.statusClass} className={`perm-summary-chip perm-summary-chip--${chip.statusClass}`}>
            <span className="perm-summary-dot" aria-hidden="true" />
            <span className="perm-summary-label">{chip.label}</span>
            <strong className="perm-summary-value">{chip.value}</strong>
          </span>
        ))}
      </div>
    );
  }

  function renderCardHead({
    icon,
    title,
    subtitle,
    count,
  }: {
    icon: React.ReactNode;
    title: string;
    subtitle?: string;
    count?: number;
  }) {
    return (
      <div className="perm-card-head">
        <span className="perm-head-icon" aria-hidden="true">{icon}</span>
        <div className="perm-head-copy">
          <h2 className="section-title perm-head-title">{title}</h2>
          {subtitle && <p className="perm-head-sub">{subtitle}</p>}
        </div>
        {typeof count === "number" && (
          <span className="perm-count-badge" aria-label={`${title}: ${count}`}>{count}</span>
        )}
      </div>
    );
  }

  function renderRequestSearch(
    query: string = requestQuery,
    setQuery: (value: string) => void = setRequestQuery,
  ) {
    return (
      <div className="dept-search perm-search">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("activity.searchPlaceholder")}
          aria-label={t("activity.searchPlaceholder")}
        />
        {query && (
          <button
            type="button"
            className="dept-search-clear"
            onClick={() => setQuery("")}
            aria-label={t("activity.searchClear")}
          >
            <X size={14} />
          </button>
        )}
      </div>
    );
  }

  function renderPagination(
    page: number = requestPageClamped,
    totalPages: number = requestTotalPages,
    setPage: React.Dispatch<React.SetStateAction<number>> = setRequestPage,
  ) {
    return (
      <div className="perm-pagination">
        <button
          type="button"
          className="perm-page-btn"
          onClick={() => setPage((current) => Math.max(1, current - 1))}
          disabled={page === 1}
          aria-label={t("hist.previousPage")}
          title={t("hist.previousPage")}
        >
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <span className="perm-page-status" aria-live="polite">
          {t("dash.page")} <strong>{page}</strong> {t("dash.of")} {totalPages}
        </span>
        <button
          type="button"
          className="perm-page-btn"
          onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
          disabled={page === totalPages}
          aria-label={t("hist.nextPage")}
          title={t("hist.nextPage")}
        >
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
    );
  }

  function renderMyRequestList(requests: AttendanceSnapshot["permissions"]) {
    return (
      <div className="my-req-list">
        {requests.map((request) => (
          <article key={request.id} className={`my-req-card my-req-card--${request.status}`}>
            <div className="my-req-head">
              <span className="my-req-type">{leaveTypeLabel(request.leaveType)}</span>
              <span className={`pill ${request.status}`}>{statusLabel(request.status)}</span>
            </div>
            <div className="my-req-meta">
              <span className="my-req-chip">
                <span className="my-req-chip-label">{t("perm.from")}</span>
                {formatDateDisplay(request.fromDate)}
              </span>
              {(request.toDate || request.returnDate) && (
                <span className="my-req-chip">
                  <span className="my-req-chip-label">{request.toDate ? t("perm.to") : t("perm.return")}</span>
                  {formatDateDisplay(request.toDate || request.returnDate)}
                </span>
              )}
              {request.toDate && request.returnDate && (
                <span className="my-req-chip">
                  <span className="my-req-chip-label">{t("perm.return")}</span>
                  {formatDateDisplay(request.returnDate)}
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
              {t("perm.submitted")}: {formatDateTimeDisplay(request.createdAt)}
            </p>
          </article>
        ))}
      </div>
    );
  }

  // ── Boss / HR / Admin / Super Admin view: review ALL + submit own request ──
  if (canReviewAll) {
    return (
      <section className="perm-page perm-page--review">
        <header className="page-header perm-header">
          <div className="perm-header-copy">
            <p className="eyebrow">{t("perm.eyebrow")}</p>
            <h1 className="page-title">{t("perm.bossTitle")}</h1>
            <p className="page-subtitle">{t("perm.bossSub")}</p>
          </div>
          {renderSummaryChips()}
        </header>
        <div className="card perm-card">
          {renderCardHead({
            icon: <Inbox size={20} />,
            title: t("perm.allRequests"),
            subtitle: t("perm.approvalSub"),
            count: visibleRequests.length,
          })}
          {renderRequestSearch()}
          {visibleRequests.length === 0 ? (
            <div className="perm-empty">
              <span className="perm-empty-icon" aria-hidden="true"><Inbox size={22} /></span>
              <p>{t("perm.noRequests")}</p>
            </div>
          ) : (
            <>
              <DataTable
                wrapClassName="desktop-only"
                header={(<tr><th>{t("perm.staff")}</th><th>{t("perm.leaveType")}</th><th>{t("perm.days")}</th><th>{t("perm.from")}</th><th>{t("perm.to")}</th><th>{t("perm.status")}</th><th>{t("perm.action")}</th></tr>)}
              >
                    {paginatedRequests.map((request) => {
                      const staff = snapshot.staff.find((s) => s.id === request.staffId);
                      const isExpanded = expandedId === request.id;
                      return (
                        <React.Fragment key={request.id}>
                          <tr
                            className={`perm-row${isExpanded ? " is-expanded" : ""}${isNewPermission(request) ? " is-new" : ""}`}
                            tabIndex={0}
                            aria-expanded={isExpanded}
                            onClick={() => toggleRequestExpansion(request)}
                            onKeyDown={(e) => handleRowKeyDown(e, request)}
                          >
                            <td>{renderStaffLine(staff, request, isExpanded)}</td>
                            <td style={{ fontSize: "0.78rem" }}>{leaveTypeLabel(request.leaveType)}</td>
                            <td>{request.days}</td><td>{formatDateDisplay(request.fromDate)}</td><td>{formatDateDisplay(request.toDate)}</td>
                            <td><span className={`pill ${request.status}`}>{statusLabel(request.status)}</span></td>
                            <td><div className="toolbar perm-row-actions" onClick={(e) => e.stopPropagation()}>
                              {request.status === "pending" && (
                                <>
                                  <button type="button" className="btn perm-approve-btn" title={t("perm.approve")} aria-label={`${t("perm.approve")}: ${staff?.name || t("perm.unknown")}`} disabled={reviewingPermission !== null} aria-busy={reviewingPermission?.id === request.id && reviewingPermission?.status === "approved"} onClick={() => updatePermission(request.id, "approved")}>{reviewingPermission?.id === request.id && reviewingPermission?.status === "approved" ? <span className="dept-btn-spinner" aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}</button>
                                  <button type="button" className="btn perm-reject-btn" title={t("perm.reject")} aria-label={`${t("perm.reject")}: ${staff?.name || t("perm.unknown")}`} disabled={reviewingPermission !== null} aria-busy={reviewingPermission?.id === request.id && reviewingPermission?.status === "rejected"} onClick={() => updatePermission(request.id, "rejected")}>{reviewingPermission?.id === request.id && reviewingPermission?.status === "rejected" ? <span className="dept-btn-spinner" aria-hidden="true" /> : <X size={16} aria-hidden="true" />}</button>
                                </>
                              )}
                            </div></td>
                          </tr>
                          {isExpanded && (<tr><td colSpan={7} className="perm-detail-cell"><div className="perm-detail-wrap">{renderRequestDetails(request, staff)}</div></td></tr>)}
                        </React.Fragment>
                      );
                    })}
              </DataTable>
              <div className="mobile-list mobile-only">
                {paginatedRequests.map((request) => {
                  const staff = snapshot.staff.find((s) => s.id === request.staffId);
                  const isExpanded = expandedId === request.id;
                  return (
                    <div
                      key={request.id}
                      className={`mobile-item perm-mobile-item${isExpanded ? " is-expanded" : ""}`}
                      tabIndex={0}
                      aria-expanded={isExpanded}
                      onClick={() => toggleRequestExpansion(request)}
                      onKeyDown={(e) => handleRowKeyDown(e, request)}
                    >
                      <div className="mobile-row"><div style={{ fontWeight: 600 }}>{renderStaffLine(staff, request, isExpanded)}</div><span className={`pill ${request.status}`}>{statusLabel(request.status)}</span></div>
                      <div className="mobile-row" style={{ fontSize: "0.85rem", color: "var(--muted)" }}><span><strong>{t("perm.type")}:</strong> {leaveTypeLabel(request.leaveType)}</span><span><strong>{t("perm.duration")}:</strong> {request.days} {request.days > 1 ? t("perm.daysPlural") : t("perm.day")}</span></div>
                      <div className="mobile-row" style={{ fontSize: "0.82rem", color: "var(--muted)" }}><span><strong>{t("perm.from")}:</strong> {formatDateDisplay(request.fromDate)}</span><span><strong>{t("perm.to")}:</strong> {formatDateDisplay(request.toDate)}</span></div>
                      <div className="muted" style={{ fontSize: "0.7rem", marginTop: "0.1rem" }}>{t("perm.submitted")}: {formatDateTimeDisplay(request.createdAt)}</div>
                      {isExpanded && (<div className="perm-detail-wrap perm-detail-wrap--mobile">{renderRequestDetails(request, staff)}</div>)}
                      <div className="toolbar perm-mobile-actions" onClick={(e) => e.stopPropagation()}>
                        {request.status === "pending" && (
                          <>
                            <button type="button" className="btn perm-approve-btn perm-mobile-action-btn" aria-label={`${t("perm.approve")}: ${staff?.name || t("perm.unknown")}`} disabled={reviewingPermission !== null} aria-busy={reviewingPermission?.id === request.id && reviewingPermission?.status === "approved"} onClick={() => updatePermission(request.id, "approved")}>{reviewingPermission?.id === request.id && reviewingPermission?.status === "approved" ? <span className="dept-btn-spinner" aria-hidden="true" /> : <Check size={16} aria-hidden="true" />} {reviewingPermission?.id === request.id && reviewingPermission?.status === "approved" ? t("perm.updating") : t("perm.approve")}</button>
                            <button type="button" className="btn perm-reject-btn perm-mobile-action-btn" aria-label={`${t("perm.reject")}: ${staff?.name || t("perm.unknown")}`} disabled={reviewingPermission !== null} aria-busy={reviewingPermission?.id === request.id && reviewingPermission?.status === "rejected"} onClick={() => updatePermission(request.id, "rejected")}>{reviewingPermission?.id === request.id && reviewingPermission?.status === "rejected" ? <span className="dept-btn-spinner" aria-hidden="true" /> : <X size={16} aria-hidden="true" />} {reviewingPermission?.id === request.id && reviewingPermission?.status === "rejected" ? t("perm.updating") : t("perm.reject")}</button>
                          </>
                        )}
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
        <div className="card perm-card perm-form-card">
          {renderCardHead({
            icon: <FileText size={20} />,
            title: t("perm.myRequestTitle"),
            subtitle: t("perm.myRequestSub"),
          })}
          {renderLeaveForm({ submitLabel: t("perm.sendRequest"), onSubmit: submitPermission, disabled: false })}
        </div>
        <div className="card perm-card">
          {renderCardHead({
            icon: <ClipboardList size={20} />,
            title: t("perm.myRequests"),
            count: myVisibleRequests.length,
          })}
          {renderRequestSearch(myRequestQuery, setMyRequestQuery)}
          {myVisibleRequests.length === 0 ? (
            <div className="my-req-empty">
              <span className="my-req-empty-icon"><FileText size={22} /></span>
              <p>{t("perm.noRequestsYet")}</p>
            </div>
          ) : (
            renderMyRequestList(paginatedMyRequests)
          )}
          {renderPagination(myRequestPageClamped, myRequestTotalPages, setMyRequestPage)}
        </div>
      </section>
    );
  }

  // ── Staff / HR / Admin / Super Admin view: submit own request ─────────────
  return (
    <section className="perm-page perm-page--staff">
      <header className="page-header perm-header">
        <div className="perm-header-copy">
          <p className="eyebrow">{t("perm.eyebrow")}</p>
          <h1 className="page-title">{t("perm.askTitle")}</h1>
          <p className="page-subtitle">{t("perm.askSub")}</p>
        </div>
        {renderSummaryChips()}
      </header>
      <div className="perm-grid">
        <div className="card perm-card perm-form-card">
          {renderCardHead({
            icon: <FileText size={20} />,
            title: t("perm.newRequest"),
            subtitle: t("perm.myRequestSub"),
          })}
          {renderLeaveForm({ submitLabel: t("perm.sendRequest"), onSubmit: submitPermission, disabled: false })}
          {message && <div className="alert-box perm-alert" role="status">{message}</div>}
        </div>
        <div className="card perm-card">
          {renderCardHead({
            icon: <ClipboardList size={20} />,
            title: t("perm.myRequests"),
            count: visibleRequests.length,
          })}
          {renderRequestSearch()}
          {visibleRequests.length === 0 ? (
            <div className="my-req-empty">
              <span className="my-req-empty-icon"><FileText size={22} /></span>
              <p>{t("perm.noRequestsYet")}</p>
            </div>
          ) : (
            renderMyRequestList(paginatedRequests)
          )}
          {renderPagination()}
        </div>
      </div>
    </section>
  );
}
