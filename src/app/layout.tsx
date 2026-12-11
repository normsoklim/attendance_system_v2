import type { Metadata } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";
import "./rumduol-background.css";
import Providers from "./providers";

// Request header set by src/proxy.ts carrying the per-request CSP nonce.
const CSP_NONCE_HEADER = "x-csp-nonce";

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

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Nonce generated per-request by the proxy middleware. The inline bootstrap
  // script below must carry it to satisfy the nonce-based CSP `script-src`.
  const nonce = (await headers()).get(CSP_NONCE_HEADER) ?? undefined;

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("attendance-theme");if(t!=="light"&&t!=="dark"){t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";}var r=document.documentElement;r.setAttribute("data-theme",t);r.style.colorScheme=t;var a=localStorage.getItem("attendance-accent");if(a==="green"||a==="blue"||a==="purple"||a==="rose"||a==="orange"||a==="teal"){r.setAttribute("data-accent",a);}else{r.setAttribute("data-accent","green");}var c=localStorage.getItem("attendance-custom-accent");if(c&&/^#[0-9a-fA-F]{6}$/.test(c)){var n=c.replace("#","");var R=parseInt(n.slice(0,2),16),G=parseInt(n.slice(2,4),16),B=parseInt(n.slice(4,6),16);var cl=function(v){return Math.max(0,Math.min(255,Math.round(v)));};var hx=function(v){return cl(v).toString(16).padStart(2,"0");};var dk=function(f){return "#"+hx(R*f)+hx(G*f)+hx(B*f);};var lt=function(f){var k=f-1;return "#"+hx(R+(255-R)*k)+hx(G+(255-G)*k)+hx(B+(255-B)*k);};r.style.setProperty("--company",c);r.style.setProperty("--company-dark",dk(0.82));r.style.setProperty("--company-light",lt(1.18));r.style.setProperty("--company-glow","rgba("+R+","+G+","+B+",0.15)");r.style.setProperty("--company-subtle","rgba("+R+","+G+","+B+",0.06)");}var b=localStorage.getItem("attendance-background");if(b==="mint"||b==="slate"||b==="sand"||b==="lavender"||b==="rose"||b==="rumduol"||b==="shield"){r.setAttribute("data-background",b);}else{r.setAttribute("data-background","mint");}var cb=localStorage.getItem("attendance-custom-background");if(cb&&/^#[0-9a-fA-F]{6}$/.test(cb)){r.style.setProperty("--app-bg",cb);r.setAttribute("data-custom-background","true");}var bo=localStorage.getItem("attendance-background-opacity");if(bo!==null){var bon=Number(bo);if(isFinite(bon)&&bon>=0&&bon<=100){r.style.setProperty("--bg-pattern-opacity",String(bon/100));}}var l=localStorage.getItem("attendance-language");if(l==="en"||l==="km"){r.setAttribute("lang",l);}}catch(e){}})();`,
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
