"use client";

import { useEffect } from "react";
import { dialog } from "@/components/common/dialog-manager";

export default function BossLateAlertWatcher({ isBoss }: { isBoss: boolean }) {
  useEffect(() => {
    if (!isBoss) return;
    const alerts: string[] = JSON.parse(
      window.sessionStorage.getItem("ann-boss-late-alerts") || "[]"
    );
    if (alerts.length === 0) return;
    window.sessionStorage.removeItem("ann-boss-late-alerts");
    const list = alerts
      .map((a) => `<li style="margin:0.3rem 0;text-align:left;">${a}</li>`)
      .join("");
    void dialog.show({
      icon: "warning",
      title: `${alerts.length} Late Check-in${alerts.length > 1 ? "s" : ""}`,
      html: `<ul style="padding-left:1.2rem;">${list}</ul>`,
      confirmButtonColor: "var(--company)",
    });
  }, [isBoss]);

  return null;
}
