import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

// Content-Security-Policy is set per request with a nonce in src/proxy.ts.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  // Camera for same-origin QR scanning and evidence capture in the field app; nothing else.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
];

// Set only when building the Docker image (infra/docker/web.Dockerfile). Local runs, CI and the E2E suite keep the
// regular `next start` output. The tracing root is the monorepo root so workspace packages are included.
const standalone = process.env["GR_BUILD_STANDALONE"] === "1";
const nextConfig: NextConfig = {
  ...(standalone
    ? {
        output: "standalone" as const,
        outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
      }
    : {}),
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
