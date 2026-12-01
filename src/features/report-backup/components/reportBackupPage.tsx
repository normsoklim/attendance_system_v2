// src/features/report-backup/components/reportBackupPage.tsx
// One page for interns and admins:
//   Interns: "My Reports" + "Backup"
//   Admins:  "Intern Reports" (tracking, day by day) + "Backup"

"use client";

import { useState } from "react";
import { ClipboardList, DatabaseBackup } from "lucide-react";
import { useLanguage } from "@/app/lib/language-context";
import type { SessionUser } from "@/shared/types";
import { isReportAdmin } from "@/shared/report-backup";
import AdminReportsPanel from "./admin-reports-panel";
import BackupPanel from "./backup-panel";
import MyReportsPanel from "./my-reports-panel";
import "./report-backup.css";

type Tab = "reports" | "backup";

export default function ReportBackupPage({ currentUser }: { currentUser: SessionUser }) {
  const { t } = useLanguage();
  const isAdmin = isReportAdmin(currentUser.role);
  const [tab, setTab] = useState<Tab>("reports");

  return (
    <section className="attendance-page rb-page">
      <header className="att-header">
        <div className="att-header-content">
          <div className="att-header-badge">
            <ClipboardList size={16} />
            <span>{t("rb.badge")}</span>
          </div>
          <h1 className="att-header-title">{t("rb.title")}</h1>
          <p className="att-header-sub">{t(isAdmin ? "rb.subAdmin" : "rb.subIntern")}</p>
        </div>
      </header>

      <div className="att-card rb-tabs-card">
        <div className="att-tabs" role="tablist" aria-label={t("rb.title")}>
          <button
            type="button"
            role="tab"
            id="rb-tab-reports"
            aria-selected={tab === "reports"}
            aria-controls="rb-panel-reports"
            className={`att-tab ${tab === "reports" ? "active" : ""}`}
            onClick={() => setTab("reports")}
          >
            <ClipboardList size={15} />
            {t(isAdmin ? "rb.tabTracking" : "rb.tabReports")}
          </button>
          <button
            type="button"
            role="tab"
            id="rb-tab-backup"
            aria-selected={tab === "backup"}
            aria-controls="rb-panel-backup"
            className={`att-tab ${tab === "backup" ? "active" : ""}`}
            onClick={() => setTab("backup")}
          >
            <DatabaseBackup size={15} />
            {t("rb.tabBackup")}
          </button>
        </div>
      </div>

      {tab === "reports" ? (
        <div role="tabpanel" id="rb-panel-reports" aria-labelledby="rb-tab-reports">
          {isAdmin ? <AdminReportsPanel /> : <MyReportsPanel />}
        </div>
      ) : (
        <div role="tabpanel" id="rb-panel-backup" aria-labelledby="rb-tab-backup">
          <BackupPanel isAdmin={isAdmin} userId={currentUser.id} />
        </div>
      )}
    </section>
  );
}
