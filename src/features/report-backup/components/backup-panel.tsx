// src/features/report-backup/components/backup-panel.tsx
// Create a privacy-safe backup and save it onto this device.
//   Laptop / computer -> Downloads folder (automatic download)
//   Phone / tablet    -> Files app (share sheet "Save to Files")

"use client";

import { useState } from "react";
import {
  CalendarDays,
  ClipboardList,
  Download,
  FileText,
  FolderArchive,
  Laptop,
  ShieldCheck,
  Smartphone,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";
import {
  BACKUP_PERIOD_OPTIONS,
  UNDATED_BACKUP_SCOPES,
  type BackupFormat,
  type BackupScope,
} from "@/shared/report-backup";
import { requestBackup } from "../api/report-backup.client";
import { useReportList } from "../hooks/use-report-list";
import { describeError } from "../utils/labels";
import { formatDateTime } from "../utils/dates";
import {
  detectDeviceKind,
  downloadFile,
  formatBytes,
  saveToDeviceFiles,
  type DeviceKind,
} from "../utils/save-to-device";

type ScopeOption = {
  id: BackupScope;
  icon: LucideIcon;
  title: TranslationKey;
  description: TranslationKey;
};

const INTERN_SCOPES: ScopeOption[] = [
  { id: "my-reports", icon: FileText, title: "rb.scope.my-reports", description: "rb.scope.my-reports.desc" },
];

const ADMIN_SCOPES: ScopeOption[] = [
  { id: "intern-reports", icon: ClipboardList, title: "rb.scope.intern-reports", description: "rb.scope.intern-reports.desc" },
  { id: "attendance", icon: CalendarDays, title: "rb.scope.attendance", description: "rb.scope.attendance.desc" },
  { id: "leave", icon: UserRound, title: "rb.scope.leave", description: "rb.scope.leave.desc" },
  { id: "staff-directory", icon: Users, title: "rb.scope.staff-directory", description: "rb.scope.staff-directory.desc" },
  { id: "full", icon: FolderArchive, title: "rb.scope.full", description: "rb.scope.full.desc" },
];

type Prepared = {
  file: File;
  recordCount: number;
  status: "ready" | "saved" | "shared";
};

// Mirrors BACKUP_EXCLUDED_DATA (server) with translated labels.
const EXCLUDED_KEYS: TranslationKey[] = [
  "rb.excl.password",
  "rb.excl.face",
  "rb.excl.qr",
  "rb.excl.gps",
  "rb.excl.contact",
  "rb.excl.attachments",
  "rb.excl.ids",
];

type LastBackup = { at: string; filename: string };

const lastBackupKey = (userId: string) => `ann-last-backup:${userId}`;

function readLastBackup(userId: string): LastBackup | null {
  try {
    const raw = window.localStorage.getItem(lastBackupKey(userId));
    return raw ? (JSON.parse(raw) as LastBackup) : null;
  } catch {
    return null;
  }
}

export default function BackupPanel({
  isAdmin,
  userId,
}: {
  isAdmin: boolean;
  userId: string;
}) {
  const { t, language } = useLanguage();
  const locale = language === "km" ? "km" : "en-US";

  const scopes = isAdmin ? ADMIN_SCOPES : INTERN_SCOPES;
  const [scope, setScope] = useState<BackupScope>(scopes[0].id);
  const [format, setFormat] = useState<BackupFormat>("json");
  const [days, setDays] = useState<number>(30);
  const [internId, setInternId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [device] = useState<DeviceKind>(() => detectDeviceKind());
  const [lastBackup, setLastBackup] = useState<LastBackup | null>(() => readLastBackup(userId));

  // Intern names for the optional "one intern only" filter (admins only).
  const internList = useReportList({ days: 30 }, isAdmin && scope === "intern-reports");
  const interns = internList.data?.interns ?? [];

  const dated = !UNDATED_BACKUP_SCOPES.includes(scope);
  const csvAllowed = scope !== "full";
  const effectiveFormat: BackupFormat = csvAllowed ? format : "json";

  function remember(filename: string) {
    const entry: LastBackup = { at: new Date().toISOString(), filename };
    setLastBackup(entry);
    try {
      window.localStorage.setItem(lastBackupKey(userId), JSON.stringify(entry));
    } catch {
      // Storage may be unavailable (private mode); the backup itself is unaffected.
    }
  }

  async function handleCreate() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    setPrepared(null);

    try {
      const result = await requestBackup({
        scope,
        format: effectiveFormat,
        days,
        userId: scope === "intern-reports" && internId ? internId : undefined,
      });
      const file = new File([result.blob], result.filename, {
        type: result.blob.type || "application/octet-stream",
      });

      if (device === "desktop") {
        downloadFile(file);
        remember(file.name);
        setPrepared({ file, recordCount: result.recordCount, status: "saved" });
      } else {
        // On phones and tablets the share sheet needs a fresh tap, so the user
        // confirms with the "Save to Files" button below.
        setPrepared({ file, recordCount: result.recordCount, status: "ready" });
      }
    } catch (err) {
      setError(describeError(err, t));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveToFiles() {
    if (!prepared) return;
    setMessage("");
    const outcome = await saveToDeviceFiles(prepared.file);
    if (outcome === "cancelled") {
      setMessage(t("rb.backup.cancelled"));
      return;
    }
    remember(prepared.file.name);
    setPrepared({ ...prepared, status: outcome === "shared" ? "shared" : "saved" });
  }

  return (
    <div className="rb-grid">
      <section className="att-card rb-card" aria-labelledby="rb-backup-title">
        <div className="att-card-header">
          <h2 className="att-card-title" id="rb-backup-title">
            <Download size={18} />
            {t("rb.backup.title")}
          </h2>
        </div>
        <p className="rb-muted">{t("rb.backup.sub")}</p>

        <fieldset className="rb-fieldset">
          <legend className="rb-legend">{t("rb.backup.scope")}</legend>
          <div className="rb-scope-list">
            {scopes.map((option) => {
              const Icon = option.icon;
              return (
                <label className="rb-scope" key={option.id}>
                  <input
                    type="radio"
                    name="backup-scope"
                    value={option.id}
                    checked={scope === option.id}
                    onChange={() => {
                      setScope(option.id);
                      setPrepared(null);
                      setMessage("");
                    }}
                  />
                  <span className="rb-scope-icon" aria-hidden="true">
                    <Icon size={18} />
                  </span>
                  <span className="rb-scope-copy">
                    <strong>{t(option.title)}</strong>
                    <span>{t(option.description)}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="rb-form-row">
          {dated && (
            <div className="field">
              <label htmlFor="rb-backup-days">{t("rb.backup.period")}</label>
              <select
                id="rb-backup-days"
                value={days}
                onChange={(event) => setDays(Number(event.target.value))}
              >
                {BACKUP_PERIOD_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {t(
                      option === 30
                        ? "rb.backup.period30"
                        : option === 90
                          ? "rb.backup.period90"
                          : "rb.backup.period365",
                    )}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <label htmlFor="rb-backup-format">{t("rb.backup.format")}</label>
            <select
              id="rb-backup-format"
              value={effectiveFormat}
              onChange={(event) => setFormat(event.target.value as BackupFormat)}
            >
              <option value="json">{t("rb.backup.formatJson")}</option>
              <option value="csv" disabled={!csvAllowed}>
                {t("rb.backup.formatCsv")}
              </option>
            </select>
          </div>
          {isAdmin && scope === "intern-reports" && (
            <div className="field">
              <label htmlFor="rb-backup-intern">{t("rb.admin.intern")}</label>
              <select
                id="rb-backup-intern"
                value={internId}
                onChange={(event) => setInternId(event.target.value)}
              >
                <option value="">{t("rb.admin.allInterns")}</option>
                {interns.map((intern) => (
                  <option key={intern.userId} value={intern.userId}>
                    {intern.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className={`rb-device rb-device--${device}`}>
          {device === "mobile" ? <Smartphone size={16} /> : <Laptop size={16} />}
          <span>{t(device === "mobile" ? "rb.backup.deviceMobile" : "rb.backup.deviceDesktop")}</span>
        </div>

        {error && (
          <div className="rb-notice rb-notice--error" role="alert">
            {error}
          </div>
        )}

        <div className="rb-actions">
          <button className="btn" type="button" onClick={handleCreate} disabled={busy}>
            <Download size={16} />
            {busy ? t("rb.backup.creating") : t("rb.backup.create")}
          </button>
        </div>

        {prepared && (
          <div className="rb-result" role="status">
            <div className="rb-result-head">
              <FileText size={18} />
              <div>
                <strong>{prepared.file.name}</strong>
                <span>
                  {prepared.recordCount} {t("rb.backup.records")} · {formatBytes(prepared.file.size)}
                </span>
              </div>
            </div>

            {prepared.status === "saved" && (
              <p className="rb-result-ok">
                {t(device === "mobile" ? "rb.backup.savedMobile" : "rb.backup.savedDesktop")}
              </p>
            )}
            {prepared.status === "shared" && <p className="rb-result-ok">{t("rb.backup.savedMobile")}</p>}

            {device === "mobile" && prepared.status === "ready" && (
              <div className="rb-actions">
                <button className="btn" type="button" onClick={handleSaveToFiles}>
                  <FolderArchive size={16} />
                  {t("rb.backup.saveToFiles")}
                </button>
              </div>
            )}
            {prepared.status !== "ready" && (
              <button
                type="button"
                className="rb-link-btn"
                onClick={() => (device === "mobile" ? handleSaveToFiles() : downloadFile(prepared.file))}
              >
                {t(device === "mobile" ? "rb.backup.saveAgain" : "rb.backup.downloadAgain")}
              </button>
            )}
            {message && <p className="rb-muted">{message}</p>}
          </div>
        )}

        <p className="rb-muted rb-last">
          {t("rb.backup.lastBackup")}:{" "}
          <strong>
            {lastBackup ? `${formatDateTime(lastBackup.at, locale)} · ${lastBackup.filename}` : t("rb.backup.never")}
          </strong>
        </p>
      </section>

      <aside className="att-card rb-card rb-privacy" aria-labelledby="rb-privacy-title">
        <div className="att-card-header">
          <h2 className="att-card-title" id="rb-privacy-title">
            <ShieldCheck size={18} />
            {t("rb.backup.privacyTitle")}
          </h2>
        </div>
        <p className="rb-muted">{t("rb.backup.privacyBody")}</p>
        <ul className="rb-privacy-list">
          {EXCLUDED_KEYS.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ul>
        <p className="rb-hint">
          <ShieldCheck size={14} />
          <span>{t("rb.backup.storeSafely")}</span>
        </p>
      </aside>
    </div>
  );
}
