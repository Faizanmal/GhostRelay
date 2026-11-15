"""Tenant-scoped object storage. Every key is `ws/<workspaceId>/<category>/<name>` and is built here.

Callers never pass raw keys from clients. Keys read back from clients (e.g. a stored reference) are
validated with `own_key` before use, so a reference into another tenant's prefix is rejected.
"""

from __future__ import annotations

import re
import uuid
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from types_boto3_s3 import S3Client

CATEGORIES = frozenset({"attachments", "evidence", "exports", "models"})
_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$")
_SHA256 = re.compile(r"^[0-9a-f]{64}$")


class TenantStorageError(ValueError):
    pass


class TenantObjectStore:
    def __init__(self, client: S3Client, bucket: str, workspace_id: uuid.UUID) -> None:
        self._client = client
        self._bucket = bucket
        self.workspace_id = workspace_id
        self.prefix = f"ws/{workspace_id}/"

    def key_for(self, category: str, name: str) -> str:
        if category not in CATEGORIES:
            raise TenantStorageError("unknown storage category")
        if not _NAME.fullmatch(name) or ".." in name:
            raise TenantStorageError("invalid object name")
        return f"{self.prefix}{category}/{name}"

    def content_key(self, category: str, sha256_hex: str) -> str:
        if not _SHA256.fullmatch(sha256_hex):
            raise TenantStorageError("content address must be a lowercase SHA-256 hex digest")
        return self.key_for(category, sha256_hex)

    def own_key(self, key: str) -> str:
        if not key.startswith(self.prefix) or ".." in key or "//" in key[len(self.prefix) :]:
            raise TenantStorageError("object key is outside this workspace")
        rest = key[len(self.prefix) :]
        category, _, name = rest.partition("/")
        return self.key_for(category, name)

    def put(
        self, category: str, name: str, data: bytes, content_type: str = "application/octet-stream"
    ) -> str:
        key = self.key_for(category, name)
        self._client.put_object(
            Bucket=self._bucket,
            Key=key,
            Body=data,
            ContentType=content_type,
            Metadata={"workspace-id": str(self.workspace_id)},
        )
        return key

    def get(self, key: str) -> bytes:
        response = self._client.get_object(Bucket=self._bucket, Key=self.own_key(key))
        body: Any = response["Body"]
        return bytes(body.read())

    def list(self, category: str) -> list[str]:
        if category not in CATEGORIES:
            raise TenantStorageError("unknown storage category")
        response = self._client.list_objects_v2(
            Bucket=self._bucket, Prefix=f"{self.prefix}{category}/"
        )
        return [obj["Key"] for obj in response.get("Contents", [])]

    def presign_put(self, category: str, sha256_hex: str, *, expires_seconds: int = 300) -> str:
        key = self.content_key(category, sha256_hex)
        return str(
            self._client.generate_presigned_url(
                "put_object",
                Params={"Bucket": self._bucket, "Key": key},
                ExpiresIn=min(expires_seconds, 900),
            )
        )

    def presign_get(self, key: str, *, expires_seconds: int = 300) -> str:
        return str(
            self._client.generate_presigned_url(
                "get_object",
                Params={"Bucket": self._bucket, "Key": self.own_key(key)},
                ExpiresIn=min(expires_seconds, 900),
            )
        )
