"use client";

import Image from "next/image";
import { useLanguage } from "@/app/lib/language-context";

type GlobalLoadingProps = {
  loading: boolean;
  message?: string;
};

export default function GlobalLoading({
  loading,
  message,
}: GlobalLoadingProps) {
  const { t } = useLanguage();
  if (!loading) return null;

  return (
    <div
      className="system-loader-inline"
      aria-busy="true"
      role="status"
      aria-live="polite"
    >
      <div className="system-loader-visual" aria-hidden="true">
        <span className="system-loader-halo" />
        <span className="system-loader-ring system-loader-ring--outer" />
        <span className="system-loader-ring system-loader-ring--inner" />
        <div className="system-loader-mark">
          <Image
            src="/loading-logo.png"
            alt=""
            width={76}
            height={76}
            priority
          />
        </div>
        <span className="system-loader-dot" />
      </div>
      <div className="system-loader-copy">
        <p className="system-loader-sub">{message ?? t("shell.loading")}</p>
        <span className="system-loader-bar">
          <span className="system-loader-bar-fill" />
        </span>
      </div>
    </div>
  );
}
