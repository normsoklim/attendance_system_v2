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
    <div className="system-loader-inline" aria-busy="true">
      <Image
        className="system-loader-mark compact"
        src="/loading-logo.png"
        alt=""
        width={68}
        height={68}
        priority
      />
      <p className="system-loader-sub">{message ?? t("shell.loading")}</p>
    </div>
  );
}
