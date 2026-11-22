import type { MetadataRoute } from "next";
import { getAppSurface } from "@/lib/app-surface";

// Lets staff install gdash on their phone's home screen (needed for push
// alerts on iPhone). The participant site keeps its own name and start page.
export default function manifest(): MetadataRoute.Manifest {
  const staff = getAppSurface() !== "public";
  return {
    name: staff ? "gdash — gIGNITE staff" : "gIGNITE",
    short_name: staff ? "gdash" : "gIGNITE",
    description: staff ? "gIGNITE operations for organisers and volunteers." : "gIGNITE hackathon registration.",
    start_url: staff ? "/dashboard/ops/my-shift" : "/",
    scope: "/",
    display: "standalone",
    background_color: "#120b1f",
    theme_color: "#120b1f",
    icons: [
      { src: "/icons/gdash-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/gdash-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
