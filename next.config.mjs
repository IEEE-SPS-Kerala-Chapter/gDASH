/** @type {import('next').NextConfig} */
const nextConfig = {
  // The emailed ID cards (lib/email/id-card-image.tsx) and the team report
  // PDFs (lib/team-report.ts) are drawn on the server from these files,
  // which serverless functions don't get by default.
  outputFileTracingIncludes: {
    "/**": [
      "./lib/email/fonts/*.ttf",
      "./public/gignite-logo.png",
      "./public/gadgeon-logo.png",
      "./public/ieee_sps_kc_logo.png",
      "./public/fisat-sb-logo.png",
    ],
  },
  // The alerts service worker must never be served from a stale cache, and
  // may only run scripts from this site.
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
