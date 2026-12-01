// src/features/profile/components/profilePage.tsx

"use client";

import { Camera, Edit2, Save, X } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { EmployeeType, EmploymentStatus, SessionUser, UserProfile } from "@/shared/types";
import { getRoleLabel } from "@/app/lib/rbac";
import { useLanguage } from "@/app/lib/language-context";
import TelegramConnectCard from "./TelegramConnectCard";

const WORK_ROLE_OPTIONS = [
  { value: "Staff", labelKey: "staff.staffRole" },
  { value: "Admin", labelKey: "staff.admin" },
  { value: "Manager", labelKey: "staff.manager" },
  { value: "Supervisor", labelKey: "staff.supervisor" },
  { value: "Super Admin", labelKey: "staff.superAdmin" },
  { value: "Internship", labelKey: "staff.internship" },
] as const;

const STATUS_OPTIONS: { value: EmploymentStatus; color: string; label: string }[] = [
  { value: "active", color: "#228822", label: "Active" },
  { value: "on_leave", color: "#d97706", label: "On Leave" },
  { value: "suspended", color: "#ca8a04", label: "Suspended" },
  { value: "resigned", color: "#dc2626", label: "Resigned" },
  { value: "terminated", color: "#991b1b", label: "Terminated" },
  { value: "retired", color: "#475569", label: "Retired" },
];

function statusLabel(status?: string | null): string {
  return STATUS_OPTIONS.find((option) => option.value === status)?.label ?? "Active";
}

function statusColor(status?: string | null): string {
  return STATUS_OPTIONS.find((option) => option.value === status)?.color ?? "#228822";
}

export default function ProfilePage({
  currentUser,
  onProfileSaved,
}: {
  currentUser: SessionUser;
  onProfileSaved: (user: SessionUser) => void;
}) {
  const { t } = useLanguage();
  const defaultEmployeeType: EmployeeType = currentUser.role === "intern" ? "intern" : "regular";

  const hasInitialLoaded = useRef(
    typeof window !== "undefined" &&
      sessionStorage.getItem(`profile-loaded-${currentUser.id}`) === "true"
  );

  // Initialize profile with currentUser data if already loaded, so content
  // renders immediately on remount without crashing on null profile.
  const fallbackProfile: UserProfile = {
    userId: currentUser.id,
    name: currentUser.name,
    role: currentUser.role,
    email: currentUser.email,
    phone: currentUser.phone,
    photoUrl: currentUser.photoUrl,
    employeeType: defaultEmployeeType,
    employmentStatus: "active",
  };

  const initialProfile: UserProfile | null = hasInitialLoaded.current ? fallbackProfile : null;

  const [profile, setProfile] = useState<UserProfile | null>(initialProfile);
  const [savedProfile, setSavedProfile] = useState<UserProfile | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const roleLabel = getRoleLabel(profile?.role ?? currentUser.role);
  // HR, boss, admin and super_admin can change employment status.
  const canChangeStatus =
    currentUser.role === "boss" ||
    currentUser.role === "admin" ||
    currentUser.role === "hr" ||
    currentUser.role === "super_admin";

  const currentPosition = profile?.position ?? "";
  const standardWorkRoleValues = WORK_ROLE_OPTIONS.map((option) => option.value as string);
  const workRoleOptions = [
    ...(currentPosition && !standardWorkRoleValues.includes(currentPosition)
      ? [{ value: currentPosition, label: currentPosition }]
      : []),
    ...WORK_ROLE_OPTIONS.map((option) => ({ value: option.value as string, label: t(option.labelKey) })),
  ];

  useEffect(() => {
    fetch(`/api/v1/profiles?userId=${currentUser.id}`, { cache: "no-store" })
      .then(async (response) => {
        const text = await response.text();
        const payload = text ? JSON.parse(text) : {};
        if (!response.ok) {
          throw new Error(payload.message || t("profile.loadFailed"));
        }
        return payload;
      })
      .then((payload) => {
        const nextProfile: UserProfile = payload.profile || {
          userId: currentUser.id,
          name: currentUser.name,
          role: currentUser.role,
          email: currentUser.email,
          phone: currentUser.phone,
          photoUrl: currentUser.photoUrl,
          employeeType: defaultEmployeeType,
          employmentStatus: "active",
        };
        setProfile(nextProfile);
        setSavedProfile(nextProfile);
        setPreview(payload.profile?.photoUrl || currentUser.photoUrl || "");
        hasInitialLoaded.current = true;
        if (typeof window !== "undefined") {
          sessionStorage.setItem(`profile-loaded-${currentUser.id}`, "true");
        }
      })
      .catch((error) => {
        const fallbackProfile: UserProfile = {
          userId: currentUser.id,
          name: currentUser.name,
          role: currentUser.role,
          email: currentUser.email,
          phone: currentUser.phone,
          photoUrl: currentUser.photoUrl,
          employeeType: defaultEmployeeType,
          employmentStatus: "active",
        };
        setProfile(fallbackProfile);
        setSavedProfile(fallbackProfile);
        setMessage(error instanceof Error ? error.message : t("profile.loadFailed"));
        hasInitialLoaded.current = true;
        if (typeof window !== "undefined") {
          sessionStorage.setItem(`profile-loaded-${currentUser.id}`, "true");
        }
      });
  }, [currentUser, defaultEmployeeType]);

  if (!hasInitialLoaded.current) {
    return (
      <div className="system-loader-inline" aria-busy="true">
        <Image className="system-loader-mark compact" src="/loading-logo.png" alt="" width={68} height={68} />
        <p className="system-loader-sub">{t("profile.loading")}</p>
      </div>
    );
  }

  function updateField<K extends keyof UserProfile>(key: K, value: UserProfile[K]) {
    setProfile((prev) => prev ? { ...prev, [key]: value } : prev);
  }

  async function saveProfile() {
    if (!profile) return;
    setSaving(true);
    setMessage("");
    const fd = new FormData();
    fd.append("userId", currentUser.id);
    fd.append("name", profile.name || currentUser.name);
    fd.append("email", profile.email || "");
    fd.append("phone", profile.phone || "");
    fd.append("gender", profile.gender || "");
    fd.append("dateOfBirth", profile.dateOfBirth || "");
    fd.append("address", profile.address || "");
    fd.append("position", profile.position || "");
    fd.append("employeeType", profile.employeeType || "regular");
    fd.append("employmentStatus", profile.employmentStatus || "active");
    fd.append("bio", profile.bio || "");
    if (photo) fd.append("photo", photo);

    try {
      const response = await fetch("/api/v1/profiles", { method: "PATCH", body: fd });
      const text = await response.text();
      let payload: { message?: string; profile?: UserProfile; user?: SessionUser } = {};

      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        payload = { message: t("profile.invalidResponse") };
      }

      if (!response.ok) {
        setMessage(payload.message || t("profile.saveFailed"));
        return;
      }
      if (!payload.profile || !payload.user) {
        setMessage(t("profile.incompleteData"));
        return;
      }
      setProfile(payload.profile);
      setSavedProfile(payload.profile);
      setPreview(payload.profile.photoUrl || "");
      setPhoto(null);
      onProfileSaved({ ...currentUser, ...payload.user });
      setMessage(t("profile.saved"));
      setEditing(false);
    } catch {
      setMessage(t("profile.networkError"));
    } finally {
      setSaving(false);
    }
  }

  function cancelEdit() {
    if (savedProfile) {
      setProfile(savedProfile);
      setPreview(savedProfile.photoUrl || currentUser.photoUrl || "");
    }
    setPhoto(null);
    setMessage("");
    setEditing(false);
    if (fileRef.current) fileRef.current.value = "";
  }

  const isIntern =
    currentUser.role === "intern" ||
    profile?.role === "intern" ||
    profile?.employeeType === "intern" ||
    profile?.position === "Internship";

  const detailItems = [
    { label: t("profile.displayName"), value: profile.name || currentUser.name },
    { label: t("profile.role"), value: roleLabel },
    { label: t("profile.workRole"), value: isIntern ? t("profile.internship") : (profile.position || roleLabel) },
    { label: t("profile.employmentStatus"), value: statusLabel(profile.employmentStatus) },
    { label: t("profile.email"), value: profile.email || currentUser.email || "-" },
    { label: t("profile.phone"), value: profile.phone || currentUser.phone || "-" },
    { label: t("profile.gender"), value: profile.gender || "-" },
    { label: t("profile.dateOfBirth"), value: profile.dateOfBirth || "-" },
    { label: t("profile.address"), value: profile.address || "-" },
  ];

  return (
    <section className="profile-page">
      <header className="page-header profile-page-header">
        <div>
          <p className="eyebrow">{t("profile.eyebrow")}</p>
          <h1 className="page-title">{t("profile.title")}</h1>
          <p className="page-subtitle">{t("profile.subtitle")}</p>
        </div>
      </header>

      <div className="card profile-card" style={{ display: "grid", gap: "1rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={() => editing && fileRef.current?.click()}
            style={{
              width: 96,
              height: 96,
              borderRadius: 20,
              overflow: "hidden",
              background: "var(--soft)",
              border: "2px solid var(--line-light)",
              display: "grid",
              placeItems: "center",
              color: "var(--company)",
              fontWeight: 800,
              fontSize: "1.6rem",
              position: "relative",
            }}
            title={editing ? t("profile.uploadPhoto") : t("profile.profileImage")}
          >
            {preview ? (
              <Image src={preview} alt={profile.name} width={96} height={96} style={{ width: "100%", height: "100%", borderRadius: "inherit", objectFit: "cover" }} />
            ) : (
              currentUser.name.charAt(0).toUpperCase()
            )}
            {editing && (
              <span style={{ position: "absolute", right: 6, bottom: 6, display: "grid", placeItems: "center", width: 28, height: 28, borderRadius: 8, background: "rgba(8,100,68,0.9)", color: "#fff" }}>
                <Camera size={15} />
              </span>
            )}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              const maxSize = 10 * 1024 * 1024; // 10MB
              if (file.size > maxSize) {
                setMessage(t("profile.photoTooLarge"));
                if (fileRef.current) fileRef.current.value = "";
                return;
              }
              setPhoto(file);
              setPreview(URL.createObjectURL(file));
            }}
          />
          <div>
            <p className="item-title" style={{ fontSize: "1.05rem" }}>{profile.name}</p>
            <p className="muted">{isIntern ? t("profile.intern") : (profile.position || roleLabel)}</p>
          </div>
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.35rem",
                padding: "0.3rem 0.7rem",
                borderRadius: 999,
                fontSize: "0.78rem",
                fontWeight: 700,
                color: statusColor(profile.employmentStatus),
                background: "var(--surface-2)",
                border: `1px solid ${statusColor(profile.employmentStatus)}`,
              }}
            >
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: statusColor(profile.employmentStatus) }} />
              {statusLabel(profile.employmentStatus)}
            </span>
            {editing ? (
              <button className="btn secondary" type="button" onClick={cancelEdit}>
                <X size={16} /> {t("profile.cancel")}
              </button>
            ) : (
              <button className="btn" type="button" onClick={() => { setEditing(true); setMessage(""); }}>
                <Edit2 size={16} /> {t("profile.edit")}
              </button>
            )}
          </div>
        </div>

        {editing ? (
          <>
            <div className="form-row">
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor="profile-name">{t("profile.displayName")}</label>
                <input id="profile-name" value={profile.name || ""} onChange={(event) => updateField("name", event.target.value)} />
              </div>
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor="profile-position">{t("profile.workRole")}</label>
                <select
                  id="profile-position"
                  value={profile.position || ""}
                  onChange={(event) => updateField("position", event.target.value)}
                >
                  {workRoleOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="field">
              <label htmlFor="profile-employment-status">{t("profile.employmentStatus")}</label>
              <select
                id="profile-employment-status"
                value={profile.employmentStatus || "active"}
                onChange={(event) => updateField("employmentStatus", event.target.value as EmploymentStatus)}
                disabled={!canChangeStatus}
                style={{ color: statusColor(profile.employmentStatus), fontWeight: 700 }}
              >
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>

            <div className="form-row">
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor="profile-email">{t("profile.email")}</label>
                <input id="profile-email" type="email" value={profile.email || ""} onChange={(event) => updateField("email", event.target.value)} />
              </div>
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor="profile-phone">{t("profile.phone")}</label>
                <input id="profile-phone" type="tel" value={profile.phone || ""} onChange={(event) => updateField("phone", event.target.value)} />
              </div>
            </div>

            <div className="form-row">
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor="profile-gender">{t("profile.gender")}</label>
                <select id="profile-gender" value={profile.gender || ""} onChange={(event) => updateField("gender", event.target.value)}>
                  <option value="">{t("profile.select")}</option>
                  <option value="female">{t("profile.female")}</option>
                  <option value="male">{t("profile.male")}</option>
                  <option value="other">{t("profile.other")}</option>
                </select>
              </div>
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor="profile-dob">{t("profile.dateOfBirth")}</label>
                <input id="profile-dob" type="date" value={profile.dateOfBirth || ""} onChange={(event) => updateField("dateOfBirth", event.target.value)} />
              </div>
            </div>

            <div className="field">
              <label htmlFor="profile-address">{t("profile.address")}</label>
              <input id="profile-address" value={profile.address || ""} onChange={(event) => updateField("address", event.target.value)} />
            </div>

            <div className="field">
              <label htmlFor="profile-bio">{t("profile.information")}</label>
              <textarea id="profile-bio" rows={4} value={profile.bio || ""} onChange={(event) => updateField("bio", event.target.value)} placeholder={t("profile.bioPlaceholder")} />
            </div>

            <button className="btn" type="button" onClick={saveProfile} disabled={saving} style={{ justifyContent: "center" }}>
              <Save size={18} /> {saving ? t("profile.saving") : t("profile.saveProfile")}
            </button>
          </>
        ) : (
          <>
            <div className="profile-detail-grid">
              {detailItems.map((item) => (
                <div className="profile-detail-item" key={item.label}>
                  <span>{item.label}</span>
                  <strong>{item.value}</strong>
                </div>
              ))}
            </div>
            <div className="profile-detail-item wide">
              <span>{t("profile.information")}</span>
              <strong>{profile.bio || t("profile.noInfo")}</strong>
            </div>
          </>
        )}
        {message && <div className="alert-box">{message}</div>}
      </div>

      <TelegramConnectCard />
    </section>
  );
}
