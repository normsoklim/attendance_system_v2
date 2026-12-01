import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ANN Associates Attendance",
    short_name: "ANN Attendance",
    description: "Staff attendance tracking for ANN & Associates.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0f1e1a",
    icons: [
      {
        src: "/loading-logo.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
