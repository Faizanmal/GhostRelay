"""Generate cross-language test vectors for packages/trust (deterministic keys, fixed times).

Run: uv run python scripts/gen_trust_vectors.py ../../packages/trust/test-vectors/trust-v1.json
The TypeScript verifier must accept the valid vectors and reject the invalid ones byte-for-byte.
"""

from __future__ import annotations

import json
import sys
import uuid
from pathlib import Path

from ghostrelay_api.identity import crypto
from ghostrelay_api.identity.devices import enrollment_message, request_signing_string

WS = "6f1c2c1e-6a43-4c55-9a51-2f4f7d8b9a10"
KID = "0b9e6a1c-3e7d-4c2a-8f61-5d4b3a2c1e00"
DEV = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d"
ENROLLMENT = "1d2e3f40-5a6b-4c7d-8e9f-0a1b2c3d4e5f"
WS_PRIV = bytes(range(32))
DEV_PRIV = bytes(range(32, 64))


def main(out: Path) -> None:
    ws_pub = crypto.public_from_private(WS_PRIV)
    dev_pub = crypto.public_from_private(DEV_PRIV)
    payload = {
        "v": 1,
        "typ": "offline-grant",
        "jti": "5c4b3a29-1807-46f5-a4e3-d2c1b0a9f8e7",
        "iss": WS,
        "kid": KID,
        "sub": "7e6d5c4b-3a29-4180-9f6e-5d4c3b2a1908",
        "dev": DEV,
        "dpk": crypto.b64u(dev_pub),
        "caps": [
            "sync:replicate",
            "tasks:read",
            "tasks:write@3f2e1d0c-b9a8-4776-8655-443322110000",
            "workspace:read",
        ],
        "iat": 1_800_000_000,
        "nbf": 1_800_000_000,
        "exp": 1_800_086_400,
        "rev": 3,
    }
    body = crypto.canonical_json(payload)
    grant = f"grv1.{crypto.b64u(body)}.{crypto.b64u(crypto.sign(WS_PRIV, crypto.TAG_GRANT, body))}"
    revocations = {
        "v": 1,
        "typ": "revocation-list",
        "iss": WS,
        "kid": KID,
        "epoch": 4,
        "iat": 1_800_000_500,
        "grants": [payload["jti"]],
        "devices": [],
    }
    rbody = crypto.canonical_json(revocations)
    rl = f"rlv1.{crypto.b64u(rbody)}.{crypto.b64u(crypto.sign(WS_PRIV, crypto.TAG_REVOCATIONS, rbody))}"
    tampered = json.loads(body)
    tampered["caps"].append("members:manage")
    tbody = crypto.canonical_json(tampered)
    forged = f"grv1.{crypto.b64u(tbody)}.{grant.split('.')[2]}"
    challenge = bytes(range(64, 96))
    enroll = crypto.TAG_ENROLL + enrollment_message(
        uuid.UUID(WS), uuid.UUID(ENROLLMENT), challenge, dev_pub
    )
    request = request_signing_string(
        "POST",
        "/v1/device/grants?x=1",
        b'{"ttl_seconds":600}',
        "1800000000",
        "AAAAAAAAAAAAAAAAAAAAAA",
        DEV,
    )
    vectors = {
        "workspace_id": WS,
        "keys": {KID: crypto.b64u(ws_pub)},
        "device_private_seed": crypto.b64u(DEV_PRIV),
        "device_public_key": crypto.b64u(dev_pub),
        "grant": {"token": grant, "payload": payload, "canonical": body.decode()},
        "grant_tampered": forged,
        "revocation_list": {"token": rl, "payload": revocations},
        "enrollment": {
            "challenge": crypto.b64u(challenge),
            "enrollment_id": ENROLLMENT,
            "message": crypto.b64u(enroll),
            "sas": crypto.short_authentication_string(dev_pub, challenge),
        },
        "request_signing": {
            "method": "POST",
            "path": "/v1/device/grants?x=1",
            "body": '{"ttl_seconds":600}',
            "timestamp": "1800000000",
            "nonce": "AAAAAAAAAAAAAAAAAAAAAA",
            "device_id": DEV,
            "string": request.decode(),
            "signature": crypto.b64u(crypto.sign(DEV_PRIV, b"", request)),
        },
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(vectors, indent=2, sort_keys=True) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
