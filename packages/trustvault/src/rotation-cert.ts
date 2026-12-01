/**
 * Key rotation certificate: both the outgoing and the incoming device key sign the same statement, proving the
 * holder controls both keys. The statement binds workspace, actor and a random nonce so it cannot be replayed into
 * another workspace or reused for another actor.
 */
import {
  b64uDecode,
  b64uEncode,
  canonicalJson,
  concatBytes,
  utf8,
  verifyEd25519,
  type CanonicalValue,
  type Signer,
} from "@ghostrelay/kernel/core";
import { TAGS } from "./spec";

export interface RotationStatement {
  ws: string;
  oldDevice: string;
  newDevice: string;
  actor: string;
  nonce: string;
}

export function rotationMessage(s: RotationStatement): Uint8Array {
  return concatBytes(TAGS.rotation, utf8(canonicalJson(s as unknown as CanonicalValue)));
}

export interface RotationCertificate {
  oldDevice: string;
  newDevice: string;
  actor: string;
  nonce: string;
  oldSig: string;
  newSig: string;
}

export async function signRotation(
  ws: string,
  oldSigner: Signer,
  newSigner: Signer,
  actor: string,
  nonce: string,
): Promise<RotationCertificate> {
  if (oldSigner.deviceId === newSigner.deviceId) throw new Error("rotation needs a new key");
  const msg = rotationMessage({
    ws,
    oldDevice: oldSigner.deviceId,
    newDevice: newSigner.deviceId,
    actor,
    nonce,
  });
  return {
    oldDevice: oldSigner.deviceId,
    newDevice: newSigner.deviceId,
    actor,
    nonce,
    oldSig: b64uEncode(await oldSigner.sign(msg)),
    newSig: b64uEncode(await newSigner.sign(msg)),
  };
}

function text(v: CanonicalValue | undefined): string {
  return typeof v === "string" ? v : "";
}

/** Verifies both signatures over the statement for workspace `ws`. Never throws. */
export function verifyRotationCertificate(
  p: Readonly<Record<string, CanonicalValue>>,
  ws: string,
): boolean {
  const oldDevice = text(p["oldDevice"]);
  const newDevice = text(p["newDevice"]);
  if (oldDevice === newDevice) return false;
  const msg = rotationMessage({
    ws,
    oldDevice,
    newDevice,
    actor: text(p["actor"]),
    nonce: text(p["nonce"]),
  });
  try {
    return (
      verifyEd25519(b64uDecode(oldDevice), msg, b64uDecode(text(p["oldSig"]))) &&
      verifyEd25519(b64uDecode(newDevice), msg, b64uDecode(text(p["newSig"])))
    );
  } catch {
    return false;
  }
}
