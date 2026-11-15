/**
 * Asset QR identification. The code carries only identifiers (no secrets, no data): scanning it opens the
 * asset's local record. Rendering and pixel decoding are done by the app (RelayNet's qrMatrix/decodeQrPixels).
 */
import { IdentifierSchema } from "@ghostrelay/kernel/core";

export const ASSET_QR_PREFIX = "GRASSET1";

export function assetQrPayload(workspaceId: string, assetId: string): string {
  return `${ASSET_QR_PREFIX}|${workspaceId}|${assetId}`;
}

export type AssetQrResult =
  | { ok: true; workspaceId: string; assetId: string }
  | { ok: false; reason: "not-an-asset-code" | "other-workspace"; workspaceId?: string };

export function parseAssetQr(text: string, expectedWorkspace?: string): AssetQrResult {
  const parts = text.trim().split("|");
  if (parts.length !== 3 || parts[0] !== ASSET_QR_PREFIX)
    return { ok: false, reason: "not-an-asset-code" };
  const [, workspaceId = "", assetId = ""] = parts;
  if (
    !IdentifierSchema.safeParse(workspaceId).success ||
    !IdentifierSchema.safeParse(assetId).success
  )
    return { ok: false, reason: "not-an-asset-code" };
  if (expectedWorkspace !== undefined && workspaceId !== expectedWorkspace)
    return { ok: false, reason: "other-workspace", workspaceId };
  return { ok: true, workspaceId, assetId };
}
