import type { Metadata } from "next";
import { connection } from "next/server";
import { SessionProvider } from "@/lib/session";
import "./globals.css";

export const metadata: Metadata = {
  title: "GhostRelay Command Center",
  description: "Local-first Autonomous Resilience OS. Operational monitoring and control.",
};

// Nonce CSP (src/proxy.ts) needs every page rendered per request, so the nonce reaches Next.js scripts.
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <SessionProvider>{children}</SessionProvider>
      </body>
    </html>
  );
}
