// src/features/notifications/components/NotificationBell.tsx

"use client";

import { Bell, Check, CheckCircle2, Clock, FilePenLine, Eye, XCircle } from "lucide-react";
import { useState, useRef, useEffect, useMemo } from "react";
import type { AttendanceSnapshot, SessionUser } from "@/shared/types";
import { LEAVE_TYPE_LABELS } from "@/shared/types";
import { playSound } from "@/features/attendance/utils/sounds";
import { buildScanNotifications } from "@/features/notifications/utils/attendance-notifications";
import type { PageType } from "@/shared/types";

type NotificationItem = {
  id: string;
  type:
    | "attendance-late"
    | "attendance-checkin"
    | "attendance-checkout"
    | "permission-request"
    | "permission-approved"
    | "permission-rejected"
    | "permission-submitted"
    | "correction-request"
    | "correction-approved"
    | "correction-rejected"
    | "correction-submitted";
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  staffName?: string;
  targetPage?: PageType;
};

const NOTIFICATION_READ_KEY = "ann-notifications-read";

function getNotificationsFromStorage(): string[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(NOTIFICATION_READ_KEY) || "[]");
  } catch {
    return [];
  }
}

function markNotificationRead(id: string) {
  const read = getNotificationsFromStorage();
  if (!read.includes(id)) {
    read.push(id);
    localStorage.setItem(NOTIFICATION_READ_KEY, JSON.stringify(read));
  }
}

function markAllNotificationsRead(ids: string[]) {
  const read = getNotificationsFromStorage();
  const newRead = [...new Set([...read, ...ids])];
  localStorage.setItem(NOTIFICATION_READ_KEY, JSON.stringify(newRead));
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  const diffHr = Math.floor(diffMs / 3600000);
  const diffDay = Math.floor(diffMs / 86400000);

  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHr < 24) return `${diffHr}h ago`;
  if (diffDay === 1) return "Yesterday";
  if (diffDay < 7) return `${diffDay}d ago`;

  return date.toLocaleDateString("en-US", {
    timeZone: "Asia/Phnom_Penh",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getNotificationIcon(type: NotificationItem["type"]) {
  switch (type) {
    case "attendance-late":
      return <Clock size={16} />;
    case "attendance-checkin":
      return <CheckCircle2 size={16} />;
    case "attendance-checkout":
      return <CheckCircle2 size={16} />;
    case "permission-request":
    case "correction-request":
    case "correction-submitted":
      return <FilePenLine size={16} />;
    case "permission-approved":
    case "correction-approved":
      return <Check size={16} />;
    case "permission-rejected":
    case "correction-rejected":
      return <XCircle size={16} />;
    case "permission-submitted":
      return <FilePenLine size={16} />;
    default:
      return <Bell size={16} />;
  }
}

function getNotificationColor(type: NotificationItem["type"]): string {
  switch (type) {
    case "attendance-late":
    case "permission-request":
    case "correction-request":
      return "#d97706";
    case "attendance-checkin":
    case "permission-approved":
    case "correction-approved":
      return "#059669";
    case "attendance-checkout":
      return "#2563eb";
    case "permission-rejected":
    case "correction-rejected":
      return "#dc2626";
    case "permission-submitted":
    case "correction-submitted":
      return "#8b5cf6";
    default:
      return "#6b7280";
  }
}

function leaveTypeLabel(leaveType?: string) {
  if (!leaveType) return "leave";
  return LEAVE_TYPE_LABELS[leaveType as keyof typeof LEAVE_TYPE_LABELS] || leaveType;
}

export default function NotificationBell({
  snapshot,
  currentUser,
  onNavigate,
}: {
  snapshot: AttendanceSnapshot;
  currentUser: SessionUser | null;
  onNavigate?: (page: PageType) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [hasNewSound, setHasNewSound] = useState(false);
  const [tick, setTick] = useState(0);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const prevUnreadRef = useRef(0);

  const isBoss = currentUser?.role === "boss";
  const isHR = currentUser?.role === "hr";
  const isPrivileged = isBoss || isHR || currentUser?.role === "super_admin";
  // Everyone else who is linked to a staff profile sees only their own activity.
  const isRegularUser = !isPrivileged && !!currentUser?.staffId;
  const ownStaffId = currentUser?.staffId || "";

  const notifications = useMemo(() => {
    if (!snapshot || !currentUser) return [];

    const items: NotificationItem[] = [];
    const readIds = getNotificationsFromStorage();
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Phnom_Penh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    if (isPrivileged) {
      // Boss/HR sees ALL permission requests and ALL attendance
      snapshot.permissions.forEach((perm) => {
        const staff = snapshot.staff.find((s) => s.id === perm.staffId);
        const staffName = staff?.name || "Unknown Staff";

        if (perm.status === "pending" && !perm.readAt) {
          items.push({
            id: `perm-${perm.id}`,
            type: "permission-request",
            title: "Permission Request",
            message: `${staffName} requests ${leaveTypeLabel(perm.leaveType)} (${perm.days} day${perm.days > 1 ? "s" : ""})`,
            timestamp: perm.createdAt,
            read: readIds.includes(`perm-${perm.id}`),
            staffName,
            targetPage: "permissions",
          });
        } else if (perm.status === "approved" && perm.reviewedAt) {
          items.push({
            id: `perm-approved-${perm.id}`,
            type: "permission-approved",
            title: "Permission Approved",
            message: `${staffName}'s ${leaveTypeLabel(perm.leaveType)} was approved`,
            timestamp: perm.reviewedAt,
            read: readIds.includes(`perm-approved-${perm.id}`),
            staffName,
            targetPage: "permissions",
          });
        } else if (perm.status === "rejected" && perm.reviewedAt) {
          items.push({
            id: `perm-rejected-${perm.id}`,
            type: "permission-rejected",
            title: "Permission Rejected",
            message: `${staffName}'s ${leaveTypeLabel(perm.leaveType)} was rejected`,
            timestamp: perm.reviewedAt,
            read: readIds.includes(`perm-rejected-${perm.id}`),
            staffName,
            targetPage: "permissions",
          });
        }
      });

      (snapshot.corrections || []).forEach((correction) => {
        if (correction.status !== "pending") return;
        const staff = snapshot.staff.find((s) => s.id === correction.staffId);
        const staffName = staff?.name || "Unknown Staff";
        const timeText = [
          correction.requestedCheckIn ? `in ${correction.requestedCheckIn}` : "",
          correction.requestedCheckOut ? `out ${correction.requestedCheckOut}` : "",
        ].filter(Boolean).join(" / ");

        items.push({
          id: `correction-${correction.id}`,
          type: "correction-request",
          title: "Attendance Correction",
          message: `${staffName} requests ${timeText || "a time correction"} for ${correction.date}`,
          timestamp: correction.createdAt,
          read: readIds.includes(`correction-${correction.id}`),
          staffName,
          targetPage: "attendance-correction",
        });
      });

      // Attendance for all staff — one notification per recorded scan.
      snapshot.records.forEach((record) => {
        if (record.date !== today) return;
        const staff = snapshot.staff.find((s) => s.id === record.staffId);
        const staffName = staff?.name || "Unknown Staff";

        items.push(
          ...buildScanNotifications({
            record,
            staffName,
            idPrefix: `att-${record.staffId}`,
            readIds,
            targetPage: "attendance",
            subject: staffName,
          }),
        );
      });
    }

    if (isRegularUser && ownStaffId) {
      // Staff/Intern sees ONLY their own notifications
      // Own permission request statuses
      snapshot.permissions
        .filter((perm) => perm.staffId === ownStaffId)
        .forEach((perm) => {
          const staff = snapshot.staff.find((s) => s.id === perm.staffId);
          const staffName = staff?.name || currentUser?.name || "You";

          if (perm.status === "pending") {
            items.push({
              id: `my-perm-pending-${perm.id}`,
              type: "permission-submitted",
              title: "Permission Pending",
              message: `Your ${leaveTypeLabel(perm.leaveType)} request is pending approval`,
              timestamp: perm.createdAt,
              read: readIds.includes(`my-perm-pending-${perm.id}`),
              staffName,
              targetPage: "permissions",
            });
          } else if (perm.status === "approved" && perm.reviewedAt) {
            items.push({
              id: `my-perm-approved-${perm.id}`,
              type: "permission-approved",
              title: "Leave Approved!",
              message: `Your ${leaveTypeLabel(perm.leaveType)} has been approved by ${perm.reviewedBy || "management"}`,
              timestamp: perm.reviewedAt,
              read: readIds.includes(`my-perm-approved-${perm.id}`),
              staffName,
              targetPage: "permissions",
            });
          } else if (perm.status === "rejected" && perm.reviewedAt) {
            items.push({
              id: `my-perm-rejected-${perm.id}`,
              type: "permission-rejected",
              title: "Leave Rejected",
              message: `Your ${leaveTypeLabel(perm.leaveType)} was rejected. ${perm.managerComment ? `Reason: ${perm.managerComment}` : ""}`,
              timestamp: perm.reviewedAt,
              read: readIds.includes(`my-perm-rejected-${perm.id}`),
              staffName,
              targetPage: "permissions",
            });
          }
        });

      (snapshot.corrections || [])
        .filter((correction) => correction.staffId === ownStaffId)
        .forEach((correction) => {
          if (correction.status === "pending") {
            items.push({
              id: `my-correction-pending-${correction.id}`,
              type: "correction-submitted",
              title: "Correction Pending",
              message: `Your attendance correction for ${correction.date} is waiting for review`,
              timestamp: correction.createdAt,
              read: readIds.includes(`my-correction-pending-${correction.id}`),
              staffName: currentUser?.name || "You",
              targetPage: "attendance-correction",
            });
          } else if (correction.status === "approved" && correction.reviewedAt) {
            items.push({
              id: `my-correction-approved-${correction.id}`,
              type: "correction-approved",
              title: "Correction Approved",
              message: `Your attendance correction for ${correction.date} was approved`,
              timestamp: correction.reviewedAt,
              read: readIds.includes(`my-correction-approved-${correction.id}`),
              staffName: currentUser?.name || "You",
              targetPage: "attendance-correction",
            });
          } else if (correction.status === "rejected" && correction.reviewedAt) {
            items.push({
              id: `my-correction-rejected-${correction.id}`,
              type: "correction-rejected",
              title: "Correction Rejected",
              message: `Your attendance correction for ${correction.date} was rejected. ${correction.managerComment ? `Reason: ${correction.managerComment}` : ""}`,
              timestamp: correction.reviewedAt,
              read: readIds.includes(`my-correction-rejected-${correction.id}`),
              staffName: currentUser?.name || "You",
              targetPage: "attendance-correction",
            });
          }
        });

      // Own attendance for today — one notification per recorded scan.
      snapshot.records
        .filter((record) => record.staffId === ownStaffId && record.date === today)
        .forEach((record) => {
          items.push(
            ...buildScanNotifications({
              record,
              staffName: currentUser?.name || "You",
              idPrefix: "my-att",
              readIds,
              targetPage: "attendance",
              subject: "You",
            }),
          );
        });
    }

    // Sort by timestamp descending
    items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, currentUser, isPrivileged, isRegularUser, ownStaffId, tick]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  // Sound alert when new unread notifications arrive. The previous count is
  // always recorded so the very first load (and every later change) is compared
  // correctly instead of silently swallowing the first new notification.
  useEffect(() => {
    const previous = prevUnreadRef.current;
    prevUnreadRef.current = unreadCount;

    if (unreadCount > previous && previous > 0) {
      playSound("permission-request");
      setHasNewSound(true);
      const timer = setTimeout(() => setHasNewSound(false), 3000);
      return () => clearTimeout(timer);
    }
  }, [unreadCount]);

  // Re-derive when the tab regains focus. The bell reads from the snapshot the
  // layout refreshes every 30s, so a quick focus check keeps the badge fresh
  // after a scan without waiting for the next interval tick.
  useEffect(() => {
    if (!currentUser) return;

    const onFocus = () => {
      // Touch state so the memo re-runs and re-reads localStorage read-ids.
      setTick((t) => t + 1);
    };

    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [currentUser]);

  // Close on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClick);
      return () => document.removeEventListener("mousedown", handleClick);
    }
  }, [isOpen]);

  // Close on escape
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setIsOpen(false);
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, []);

  const MAX_VISIBLE = 30;
  const displayNotifications = notifications.slice(0, MAX_VISIBLE);

  function handleToggle() {
    setIsOpen((v) => !v);
  }

  function handleMarkAllRead() {
    const allIds = notifications.map((n) => n.id);
    markAllNotificationsRead(allIds);
    setTick((t) => t + 1);
  }

  function handleMarkRead(id: string) {
    markNotificationRead(id);
    setTick((t) => t + 1);
  }

  function handleNotificationClick(notif: NotificationItem) {
    markNotificationRead(notif.id);
    setTick((t) => t + 1);
    if (onNavigate && notif.targetPage) {
      onNavigate(notif.targetPage);
      setIsOpen(false);
    }
  }

  return (
    <div className="notification-bell-wrapper" ref={dropdownRef}>
      <button
        className={`notification-bell-btn ${hasNewSound ? "shake" : ""}`}
        onClick={handleToggle}
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ""}`}
      >
        <Bell size={20} />
        {unreadCount > 0 && (
          <span className="notification-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>
        )}
      </button>

      {isOpen && (
        <div className="notification-dropdown">
          <div className="notification-dropdown-header">
            <h3 className="notification-dropdown-title">Notifications</h3>
            {unreadCount > 0 && (
              <button className="notification-mark-all" onClick={handleMarkAllRead}>
                <Eye size={14} />
                Mark all read
              </button>
            )}
          </div>

          <div className="notification-list">
            {displayNotifications.length === 0 ? (
              <div className="notification-empty">
                <Bell size={32} style={{ color: "var(--muted-light)", opacity: 0.5 }} />
                <p>No notifications yet</p>
              </div>
            ) : (
              displayNotifications.map((notif) => (
                <div
                  key={notif.id}
                  className={`notification-item ${!notif.read ? "unread" : ""}`}
                  onClick={() => handleNotificationClick(notif)}
                >
                  <div
                    className="notification-icon"
                    style={{ background: `${getNotificationColor(notif.type)}15`, color: getNotificationColor(notif.type) }}
                  >
                    {getNotificationIcon(notif.type)}
                  </div>
                  <div className="notification-content">
                    <p className="notification-title">{notif.title}</p>
                    <p className="notification-message">{notif.message}</p>
                    <p className="notification-time">{formatTimestamp(notif.timestamp)}</p>
                  </div>
                  {!notif.read && (
                    <button
                      className="notification-read-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleMarkRead(notif.id);
                      }}
                      title="Mark as read"
                    >
                      <Eye size={13} />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          {notifications.length > MAX_VISIBLE && (
            <div className="notification-footer">
              <span style={{ fontSize: "0.75rem", color: "var(--muted)" }}>
                Showing {MAX_VISIBLE} of {notifications.length}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
