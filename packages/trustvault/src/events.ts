/**
 * TrustVault event catalog (docs/api/events-catalog.md, section "TrustVault v1"). Registered alongside the kernel's
 * WORKSPACE_EVENTS by hosts that use TrustVault. Payloads are float-free.
 */
import { IdentifierSchema, type EventDefinition, type Role } from "@ghostrelay/kernel/core";
import { z } from "zod";
import { verifyRotationCertificate } from "./rotation-cert";

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const kid = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const sig = z.string().regex(/^[A-Za-z0-9_-]{86}$/);
const MANAGERS: readonly Role[] = ["owner", "admin"];
const CUSTODIANS: readonly Role[] = ["owner", "admin", "operator", "field", "auditor"];
const RESPONDERS: readonly Role[] = ["owner", "admin", "operator", "auditor"];

export const CUSTODY_ACTIONS = [
  "collected",
  "stored",
  "transferred",
  "received",
  "sealed",
  "exported",
  "verified",
] as const;
export type CustodyAction = (typeof CUSTODY_ACTIONS)[number];

export const ALERT_KINDS = [
  "revoked-device-activity",
  "equivocation",
  "quarantined-events",
  "evidence-mismatch",
  "evidence-missing",
  "custody-break",
  "unknown-trust-signer",
  "checkpoint-rollback",
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const ALERT_SEVERITIES = ["info", "warning", "critical"] as const;

const def = (d: EventDefinition) => d;

/**
 * Event definitions for one workspace. A factory because `trust.key.rotated` verifies a certificate bound to the
 * workspace id, and the kernel's `allow` hook receives only the payload.
 */
export function trustVaultEvents(workspaceId: string): EventDefinition[] {
  return [
    def({
      type: "trust.key.rotated",
      aggregate: "workspace",
      current: 1,
      schemas: {
        1: z
          .object({
            oldDevice: kid,
            newDevice: kid,
            actor: IdentifierSchema,
            nonce: z.string().regex(/^[0-9a-f]{32}$/),
            oldSig: sig,
            newSig: sig,
          })
          .strict(),
      },
      roles: MANAGERS,
      // Proof of possession of both keys; checked by every replica (pure function of the payload).
      allow: (p) => verifyRotationCertificate(p, workspaceId),
    }),
    def({
      type: "evidence.custody.recorded",
      aggregate: "evidence_item",
      current: 1,
      schemas: {
        1: z
          .object({
            sha256: hex64,
            action: z.enum(CUSTODY_ACTIONS),
            from: IdentifierSchema.nullable(),
            to: IdentifierSchema.nullable(),
            location: z.string().max(200),
            manifestId: hex64.nullable(),
            note: z.string().max(500),
          })
          .strict(),
      },
      roles: CUSTODIANS,
    }),
    def({
      type: "evidence.manifest.recorded",
      aggregate: "evidence_manifest",
      current: 1,
      schemas: {
        1: z
          .object({
            manifestId: hex64,
            subject: z.object({ type: z.string().min(1).max(40), id: IdentifierSchema }).strict(),
            items: z.number().int().min(0).max(500),
            events: z.number().int().min(0).max(20_000),
            root: hex64,
          })
          .strict(),
      },
      roles: CUSTODIANS,
    }),
    def({
      type: "security.alert.raised",
      aggregate: "security_alert",
      current: 1,
      schemas: {
        1: z
          .object({
            kind: z.enum(ALERT_KINDS),
            severity: z.enum(ALERT_SEVERITIES),
            subject: z.string().min(1).max(200),
            summary: z.string().min(1).max(500),
            evidence: z.array(z.string().min(1).max(200)).max(50),
          })
          .strict(),
      },
      roles: CUSTODIANS,
    }),
    def({
      type: "security.alert.acknowledged",
      aggregate: "security_alert",
      current: 1,
      schemas: {
        1: z
          .object({
            resolution: z.enum(["investigating", "resolved", "false-positive"]),
            note: z.string().max(500),
          })
          .strict(),
      },
      roles: RESPONDERS,
    }),
  ];
}
