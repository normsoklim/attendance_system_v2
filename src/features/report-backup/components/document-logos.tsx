// src/features/report-backup/components/document-logos.tsx
// High-resolution vector logos for PDF and Microsoft productivity tools
// (Word, Excel, PowerPoint). Rendered inline as SVG so they stay razor-sharp
// at any size, work offline, and never break on external hotlinks.

"use client";

import { useId } from "react";
import type { ReportFileKind } from "@/shared/report-backup";

export function PdfLogo({ size = 44 }: { size?: number }) {
  const gradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Document page */}
      <path
        d="M12 5C10.3431 5 9 6.34315 9 8V40C9 41.6569 10.3431 43 12 43H36C37.6569 43 39 41.6569 39 40V15.5L28.5 5H12Z"
        fill="#FFF5F5"
        stroke="#E53E3E"
        strokeWidth="1.6"
      />
      {/* Folded corner */}
      <path
        d="M28.5 5V13.5C28.5 14.6046 29.3954 15.5 30.5 15.5H39L28.5 5Z"
        fill="#FEB2B2"
      />
      {/* Subtle document lines */}
      <rect x="14.5" y="13" width="10" height="2" rx="1" fill="#FCA5A5" />
      <rect x="14.5" y="17.5" width="19" height="2" rx="1" fill="#FECACA" />
      <rect x="14.5" y="36" width="15" height="2" rx="1" fill="#FECACA" />
      {/* Bold red PDF ribbon */}
      <rect x="4" y="21.5" width="40" height="12.5" rx="3.2" fill={`url(#${gradId})`} />
      <text
        x="24"
        y="30.6"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="9.8"
        fontWeight="800"
        fontFamily="Inter, system-ui, -apple-system, sans-serif"
        letterSpacing="0.06em"
      >
        PDF
      </text>
      <defs>
        <linearGradient id={gradId} x1="4" y1="21.5" x2="44" y2="34" gradientUnits="userSpaceOnUse">
          <stop stopColor="#DC2626" />
          <stop offset="1" stopColor="#B91C1C" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function WordLogo({ size = 44 }: { size?: number }) {
  const gradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Layered Microsoft Word Fluent sheets */}
      <rect x="15" y="6" width="27" height="9.5" rx="2.5" fill="#41A5EE" />
      <rect x="15" y="15" width="27" height="9.5" fill="#2B7CD3" />
      <rect x="15" y="24" width="27" height="9.5" fill="#185ABD" />
      <path d="M15 33H42V39.5C42 40.8807 40.8807 42 39.5 42H17.5C16.1193 42 15 40.8807 15 39.5V33Z" fill="#103F91" />
      {/* Subtle page lines on right */}
      <rect x="27.5" y="10" width="10.5" height="1.8" rx="0.9" fill="rgba(255,255,255,0.45)" />
      <rect x="27.5" y="18.8" width="10.5" height="1.8" rx="0.9" fill="rgba(255,255,255,0.4)" />
      <rect x="27.5" y="27.8" width="10.5" height="1.8" rx="0.9" fill="rgba(255,255,255,0.35)" />
      <rect x="27.5" y="36.2" width="8" height="1.8" rx="0.9" fill="rgba(255,255,255,0.3)" />
      {/* Front W badge */}
      <rect x="5" y="12.5" width="22" height="23" rx="4" fill={`url(#${gradId})`} />
      <path
        d="M9.6 18.2H12.2L14 26.8L16 18.2H18.1L20.1 26.8L21.9 18.2H24.4L21.5 30.2H19.1L17 22.1L15 30.2H12.5L9.6 18.2Z"
        fill="#FFFFFF"
      />
      <defs>
        <linearGradient id={gradId} x1="5" y1="12.5" x2="27" y2="35.5" gradientUnits="userSpaceOnUse">
          <stop stopColor="#2B7CD3" />
          <stop offset="1" stopColor="#185ABD" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function ExcelLogo({ size = 44 }: { size?: number }) {
  const gradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Layered Microsoft Excel Fluent grid */}
      <path d="M15 8.5C15 7.11929 16.1193 6 17.5 6H29V15.5H15V8.5Z" fill="#21A366" />
      <path d="M29 6H39.5C40.8807 6 42 7.11929 42 8.5V15.5H29V6Z" fill="#33C481" />
      <rect x="15" y="15.5" width="14" height="9" fill="#107C41" />
      <rect x="29" y="15.5" width="13" height="9" fill="#21A366" />
      <rect x="15" y="24.5" width="14" height="9" fill="#185C37" />
      <rect x="29" y="24.5" width="13" height="9" fill="#107C41" />
      <path d="M15 33.5H42V39.5C42 40.8807 40.8807 42 39.5 42H17.5C16.1193 42 15 40.8807 15 39.5V33.5Z" fill="#0E4F2C" />
      {/* Front X badge */}
      <rect x="5" y="12.5" width="22" height="23" rx="4" fill={`url(#${gradId})`} />
      <path
        d="M11 18H14L16.1 22.3L18.2 18H21.1L17.7 24L21.3 30.2H18.3L16 25.7L13.7 30.2H10.8L14.4 24L11 18Z"
        fill="#FFFFFF"
      />
      <defs>
        <linearGradient id={gradId} x1="5" y1="12.5" x2="27" y2="35.5" gradientUnits="userSpaceOnUse">
          <stop stopColor="#21A366" />
          <stop offset="1" stopColor="#107C41" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function PowerPointLogo({ size = 44 }: { size?: number }) {
  const gradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Layered Microsoft PowerPoint Fluent disc */}
      <circle cx="26.5" cy="24" r="17" fill="#D24726" />
      <path d="M26.5 7C35.8888 7 43.5 14.6112 43.5 24H26.5V7Z" fill="#FF8F6B" />
      <path d="M26.5 7C17.1112 7 9.5 14.6112 9.5 24H26.5V7Z" fill="#ED6C47" />
      <path d="M26.5 24H43.5C43.5 33.3888 35.8888 41 26.5 41V24Z" fill="#C43E1C" />
      {/* Front P badge */}
      <rect x="5" y="12.5" width="22" height="23" rx="4" fill={`url(#${gradId})`} />
      <path
        d="M12.2 18H16.8C19.5 18 21.2 19.45 21.2 21.95C21.2 24.45 19.5 25.95 16.7 25.95H14.8V30.2H12.2V18ZM14.8 20.1V23.85H16.5C17.85 23.85 18.6 23.15 18.6 21.95C18.6 20.75 17.85 20.1 16.5 20.1H14.8Z"
        fill="#FFFFFF"
      />
      <defs>
        <linearGradient id={gradId} x1="5" y1="12.5" x2="27" y2="35.5" gradientUnits="userSpaceOnUse">
          <stop stopColor="#E0532C" />
          <stop offset="1" stopColor="#B73215" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function DocumentToolLogo({
  kind,
  size = 44,
}: {
  kind: ReportFileKind;
  size?: number;
}) {
  switch (kind) {
    case "pdf":
      return <PdfLogo size={size} />;
    case "word":
      return <WordLogo size={size} />;
    case "excel":
      return <ExcelLogo size={size} />;
    case "powerpoint":
      return <PowerPointLogo size={size} />;
  }
}
