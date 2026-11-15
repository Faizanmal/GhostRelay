"""Thin, typed wrappers over the `cryptography` library. No custom primitives (AGENTS.md rule 4).

Suite: Ed25519 signatures, SHA-256, AES-256-GCM key wrapping, HMAC-SHA256, CSPRNG tokens.
All signatures use a domain-separation tag so a signature for one purpose is never valid for another.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
from typing import Any

from cryptography.exceptions import InvalidSignature, InvalidTag
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.serialization import (
    Encoding,
    NoEncryption,
    PrivateFormat,
    PublicFormat,
)

TAG_GRANT = b"ghostrelay/grant/v1\x00"
TAG_REVOCATIONS = b"ghostrelay/revocations/v1\x00"
TAG_ENROLL = b"ghostrelay/enroll/v1\x00"
TAG_AUDIT = b"ghostrelay/audit/v1\x00"
TAG_REQUEST = "ghostrelay/req/v1"
TAG_WSKEY_AAD = b"ghostrelay/wskey/v1|"


class CryptoError(ValueError):
    """Raised for malformed key material or encodings. Never includes secret values."""


def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def b64u_decode(text: str) -> bytes:
    if not isinstance(text, str) or len(text) > 8192:
        msg = "invalid base64url"
        raise CryptoError(msg)
    try:
        data = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
    except (ValueError, TypeError) as exc:
        msg = "invalid base64url"
        raise CryptoError(msg) from exc
    # Strict: rejects characters outside the alphabet (which the stdlib silently drops) and
    # non-zero trailing bits, so each byte string has exactly one accepted encoding.
    if b64u(data) != text:
        msg = "non-canonical base64url"
        raise CryptoError(msg)
    return data


def sha256(data: bytes) -> bytes:
    return hashlib.sha256(data).digest()


def random_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def hmac_sha256(key: bytes, message: bytes) -> bytes:
    return hmac.new(key, message, hashlib.sha256).digest()


def constant_time_equal(a: bytes | str, b: bytes | str) -> bool:
    left = a.encode() if isinstance(a, str) else a
    right = b.encode() if isinstance(b, str) else b
    return hmac.compare_digest(left, right)


def canonical_json(value: Any) -> bytes:
    """Deterministic JSON for signing (ADR 0006): sorted keys, no whitespace, no floats."""
    _reject_floats(value)
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode(
        "utf-8"
    )


def _reject_floats(value: Any) -> None:
    if isinstance(value, float):
        msg = "floats are not allowed in signed data"
        raise CryptoError(msg)
    if isinstance(value, dict):
        for k, v in value.items():
            if not isinstance(k, str):
                msg = "object keys must be strings"
                raise CryptoError(msg)
            _reject_floats(v)
    elif isinstance(value, list | tuple):
        for item in value:
            _reject_floats(item)


# ------------------------------------------------------------------ Ed25519


def generate_signing_key() -> tuple[bytes, bytes]:
    """Return (private_key_raw32, public_key_raw32)."""
    key = Ed25519PrivateKey.generate()
    private = key.private_bytes(Encoding.Raw, PrivateFormat.Raw, NoEncryption())
    public = key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
    return private, public


def public_from_private(private_raw: bytes) -> bytes:
    return (
        Ed25519PrivateKey.from_private_bytes(private_raw)
        .public_key()
        .public_bytes(Encoding.Raw, PublicFormat.Raw)
    )


def sign(private_raw: bytes, tag: bytes, message: bytes) -> bytes:
    return Ed25519PrivateKey.from_private_bytes(private_raw).sign(tag + message)


def verify(public_raw: bytes, tag: bytes, message: bytes, signature: bytes) -> bool:
    if len(public_raw) != 32 or len(signature) != 64:
        return False
    try:
        Ed25519PublicKey.from_public_bytes(public_raw).verify(signature, tag + message)
    except InvalidSignature, ValueError:
        return False
    return True


def validate_public_key(public_raw: bytes) -> None:
    if len(public_raw) != 32:
        msg = "Ed25519 public key must be 32 bytes"
        raise CryptoError(msg)
    try:
        Ed25519PublicKey.from_public_bytes(public_raw)
    except ValueError as exc:
        msg = "invalid Ed25519 public key"
        raise CryptoError(msg) from exc


# ------------------------------------------------------------------ key wrapping


def wrap_private_key(
    kek: bytes, private_raw: bytes, aad_parts: tuple[str, ...]
) -> tuple[bytes, bytes]:
    """AES-256-GCM encrypt a private key. Returns (nonce, ciphertext). AAD binds owner identifiers."""
    nonce = secrets.token_bytes(12)
    aad = TAG_WSKEY_AAD + "|".join(aad_parts).encode()
    return nonce, AESGCM(kek).encrypt(nonce, private_raw, aad)


def unwrap_private_key(
    kek: bytes, nonce: bytes, ciphertext: bytes, aad_parts: tuple[str, ...]
) -> bytes:
    aad = TAG_WSKEY_AAD + "|".join(aad_parts).encode()
    try:
        return AESGCM(kek).decrypt(nonce, ciphertext, aad)
    except InvalidTag as exc:
        msg = "workspace key could not be decrypted (wrong KEK or tampered ciphertext)"
        raise CryptoError(msg) from exc


def short_authentication_string(public_key: bytes, challenge: bytes) -> str:
    """6-digit SAS shown on both screens during enrollment (compare out of band)."""
    digest = sha256(b"ghostrelay/sas/v1\x00" + public_key + challenge)
    number = int.from_bytes(digest[:4], "big") % 1_000_000
    return f"{number:06d}"
