import type { NextConfig } from "next";

// Content-Security-Policy is set per request with a nonce in src/proxy.ts.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  // Camera for same-origin QR scanning and evidence capture in the field app; nothing else.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Workspace packages ship TypeScript sources (just-in-time packages).
  transpilePackages: [
    "@ghostrelay/domain",
    "@ghostrelay/contracts",
    "@ghostrelay/trust",
    "@ghostrelay/kernel",
    "@ghostrelay/relaynet",
    "@ghostrelay/trustvault",
    "@ghostrelay/fieldops",
    "@ghostrelay/twinforge",
    "@ghostrelay/flowengine",
    "@ghostrelay/mind",
    "@ghostrelay/timemachine",
    "@ghostrelay/knowledge",
    "@ghostrelay/blackout",
  ],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
