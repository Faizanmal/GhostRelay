import { b64uEncode, softwareSigner } from "@ghostrelay/kernel/core";
import { describe, expect, it } from "vitest";
import { inspectDevices } from "./devices";
import {
  generateSeed,
  openKeyfile,
  redactSecrets,
  replaceDevice,
  rewrapKeyfile,
  rotateDeviceKey,
  sealKeyfile,
} from "./keys";
import { signRotation } from "./rotation-cert";
import { ANCHORS, TEST_COST, WS, incident, open, signer, sync, workspace } from "./test-support";

const PASS = "a long enough passphrase";

describe("keyfiles", () => {
  it("seal and open round-trip to the same device id", () => {
    const seed = generateSeed();
    const expected = softwareSigner(seed).deviceId;
    const file = sealKeyfile(seed, PASS, { ws: WS, actor: "fran", cost: TEST_COST });
    expect(file.kid).toBe(expected);
    expect(JSON.stringify(file)).not.toContain(b64uEncode(seed));
    expect(openKeyfile(file, PASS).signer.deviceId).toBe(expected);
  });

  it("rejects a wrong passphrase, a swapped key id and short passphrases without leaking secrets", () => {
    const seed = generateSeed();
    const file = sealKeyfile(seed, PASS, { ws: WS, actor: "fran", cost: TEST_COST });
    let message = "";
    try {
      openKeyfile(file, "the wrong passphrase");
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toBe("wrong passphrase or modified keyfile");
    expect(message).not.toContain(PASS);
    expect(() => openKeyfile({ ...file, kid: signer(5).deviceId }, PASS)).toThrow(
      /modified keyfile/,
    );
    expect(() => openKeyfile({ ...file, actor: "mallory" }, PASS)).toThrow(/modified keyfile/);
    expect(() => sealKeyfile(seed, "short", { ws: WS, actor: "fran", cost: TEST_COST })).toThrow(
      /12/,
    );
    expect(() => openKeyfile({ nonsense: true }, PASS)).toThrow(/not a device keyfile/);
  });

  it("re-wraps under a new passphrase", () => {
    const seed = generateSeed();
    const file = sealKeyfile(seed, PASS, { ws: WS, actor: "fran", cost: TEST_COST });
    const next = rewrapKeyfile(file, PASS, "another long passphrase");
    expect(openKeyfile(next, "another long passphrase").signer.deviceId).toBe(file.kid);
    expect(() => openKeyfile(next, PASS)).toThrow();
  });

  it("redacts secret fields in log lines", () => {
    expect(redactSecrets('{"passphrase":"hunter2hunter2","kid":"abc"}')).toBe(
      '{"passphrase":"[REDACTED]","kid":"abc"}',
    );
    expect(redactSecrets("seed=00ff00ff token: abc.def")).toBe(
      'seed="[REDACTED]" token: "[REDACTED]"',
    );
  });
});

describe("key rotation and device replacement", () => {
  it("rotates a member key: the new key works, the old key is cut off", async () => {
    const old = signer(2);
    const next = signer(3);
    const k = await workspace([{ signer: old, actor: "fran", roles: ["field"] }]);
    const r = await rotateDeviceKey({
      admin: k,
      oldSigner: old,
      newSigner: next,
      actor: "fran",
      label: "new tablet",
    });
    expect(r.roles).toEqual(["field"]);
    expect([...k.memberRoles(next.deviceId, "fran")]).toEqual(["field"]);
    expect(k.memberRoles(old.deviceId, "fran").size).toBe(0);

    const fresh = await open(next, "fran");
    await sync(k, fresh);
    const signed = await incident(fresh, "inc-new", "Signed with the rotated key");
    await sync(fresh, k);
    expect(k.eventStatus(signed.id)).toBe("VALID");

    // The old device learns about its removal and cannot append afterwards.
    const stale = await open(old, "fran");
    await sync(k, stale);
    await expect(incident(stale, "inc-old", "after rotation")).rejects.toThrow();

    const devices = inspectDevices(k, ANCHORS);
    expect(devices.find((d) => d.kid === old.deviceId)).toMatchObject({
      status: "removed",
      rotatedTo: next.deviceId,
    });
    expect(devices.find((d) => d.kid === next.deviceId)).toMatchObject({
      status: "admitted",
      rotatedFrom: old.deviceId,
    });
  });

  it("rejects a rotation certificate that the new key did not sign", async () => {
    const old = signer(2);
    const k = await workspace([{ signer: old, actor: "fran", roles: ["field"] }]);
    const cert = await signRotation(WS, old, signer(3), "fran", "0".repeat(32));
    const forged = { ...cert, newDevice: signer(4).deviceId };
    await expect(
      k.append({
        type: "trust.key.rotated",
        aggregate: { type: "workspace", id: WS },
        payload: forged,
      }),
    ).rejects.toThrow();
    // A certificate for another workspace does not verify here either.
    const elsewhere = await signRotation("ws-other", old, signer(3), "fran", "1".repeat(32));
    await expect(
      k.append({
        type: "trust.key.rotated",
        aggregate: { type: "workspace", id: WS },
        payload: { ...elsewhere },
      }),
    ).rejects.toThrow();
  });

  it("replaces a lost device: removal first, then the replacement is admitted", async () => {
    const lost = signer(2);
    const k = await workspace([{ signer: lost, actor: "fran", roles: ["field", "operator"] }]);
    const replacement = signer(6);
    await replaceDevice({
      admin: k,
      lostDevice: lost.deviceId,
      replacement,
      actor: "fran",
      roles: ["field"],
      reason: "lost",
      label: "replacement",
    });
    expect(k.memberRoles(lost.deviceId, "fran").size).toBe(0);
    expect([...k.memberRoles(replacement.deviceId, "fran")]).toEqual(["field"]);
  });
});
