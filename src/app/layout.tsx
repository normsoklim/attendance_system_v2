import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";
import Providers from "./providers";
import { SpeedInsights } from "@vercel/speed-insights/next";

// Base URL used to build absolute URLs for Open Graph / Twitter card images.
// Must be an absolute URL (with protocol) so social crawlers can resolve it.
const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://attendancesystemv2.vercel.app";

// Relative path to the image used for social previews (lives in /public).
const ogImage = "/Law_Firm_Logo.png";

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: "ANN Attendance",
  description: "Staff attendance tracking for ANN & Associates Law Firm.",
  applicationName: "ANN Attendance",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "ANN Attendance",
    statusBarStyle: "default",
  },
  icons: {
    icon: "/loading-logo.png",
    apple: "/loading-logo.png",
  },
  openGraph: {
    type: "website",
    siteName: "ANN Attendance",
    title: "ANN Attendance",
    description: "Staff attendance tracking for ANN & Associates Law Firm.",
    url: appUrl,
    images: [
      {
        url: ogImage,
        width: 1200,
        height: 630,
        alt: "ANN Attendance",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "ANN Attendance",
    description: "Staff attendance tracking for ANN & Associates Law Firm.",
    images: [ogImage],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("attendance-theme");if(t!=="light"&&t!=="dark"){t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";}var r=document.documentElement;r.setAttribute("data-theme",t);r.style.colorScheme=t;var l=localStorage.getItem("attendance-language");if(l==="en"||l==="km"){r.setAttribute("lang",l);}}catch(e){}})();`,
          }}
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@100..900&family=Kumtumruy+Pro:wght@400;700&family=Noto+Sans+Khmer:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body suppressHydrationWarning>
        <Providers>{children}</Providers>
        <SpeedInsights />
      </body>
    </html>
  );
}
