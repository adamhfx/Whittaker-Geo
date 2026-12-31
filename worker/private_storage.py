"""Private workbook/export storage backed by the shared PostgreSQL database."""
from __future__ import annotations

from collections.abc import Mapping
import hashlib
from pathlib import Path
from typing import Any

PRIVATE_FILE_MAX_BYTES = 20 * 1024 * 1024
PRIVATE_FILE_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
PRIVATE_FILE_BUCKETS = {"model-templates", "calculation-exports"}


class PrivateStorageError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _validate(bucket: str, key: str) -> None:
    if bucket not in PRIVATE_FILE_BUCKETS:
        raise PrivateStorageError("INVALID_BUCKET", "Unsupported private file bucket.")
    if not key or "\x00" in key or len(key.encode("utf-8")) > 1024:
        raise PrivateStorageError("INVALID_KEY", "Invalid private file key.")


def _metadata(row: tuple[Any, ...] | Mapping[str, Any]) -> dict[str, Any]:
    if isinstance(row, Mapping):
        bucket, key, content_type, size_bytes, sha256 = (
            row["bucket"], row["object_key"], row["content_type"], row["size_bytes"], row["sha256"]
        )
    else:
        bucket, key, content_type, size_bytes, sha256 = row[:5]
    _validate(bucket, key)
    if (
        content_type != PRIVATE_FILE_CONTENT_TYPE
        or not isinstance(size_bytes, int)
        or not 1 <= size_bytes <= PRIVATE_FILE_MAX_BYTES
        or not isinstance(sha256, str)
        or len(sha256) != 64
        or any(ch not in "0123456789abcdef" for ch in sha256)
    ):
        raise PrivateStorageError("CORRUPT_METADATA", "Stored file metadata is invalid.")
    return {"bucket": bucket, "key": key, "content_type": content_type, "size_bytes": size_bytes, "sha256": sha256}


def _read_source(source: bytes | bytearray | memoryview | str | Path) -> bytes:
    if isinstance(source, (str, Path)):
        path = Path(source)
        try:
            if path.stat().st_size > PRIVATE_FILE_MAX_BYTES:
                raise PrivateStorageError("FILE_TOO_LARGE", "Private file exceeds the size limit.")
            with path.open("rb") as file:
                body = file.read(PRIVATE_FILE_MAX_BYTES + 1)
        except OSError as exc:
            raise PrivateStorageError("FILE_READ_FAILED", "Could not read private file.") from exc
    else:
        body = bytes(source)
    if not body or len(body) > PRIVATE_FILE_MAX_BYTES:
        raise PrivateStorageError("INVALID_SIZE", "Private file size is outside the allowed limit.")
    return body


def head_private_file(conn, bucket: str, key: str) -> dict[str, Any] | None:
    """Read metadata only; never fetches the BYTEA payload."""
    _validate(bucket, key)
    row = conn.execute(
        """select bucket, object_key, content_type, size_bytes, sha256
             from public.private_files where bucket=%s and object_key=%s""",
        (bucket, key),
    ).fetchone()
    return _metadata(row) if row else None


def get_private_file(conn, bucket: str, key: str) -> dict[str, Any] | None:
    """Fetch one keyed file and verify both its stored size and SHA-256."""
    _validate(bucket, key)
    row = conn.execute(
        """select bucket, object_key, content_type, size_bytes, sha256, body
             from public.private_files where bucket=%s and object_key=%s""",
        (bucket, key),
    ).fetchone()
    if not row:
        return None
    info = _metadata(row)
    body = bytes(row["body"] if isinstance(row, Mapping) else row[5])
    if len(body) != info["size_bytes"] or hashlib.sha256(body).hexdigest() != info["sha256"]:
        raise PrivateStorageError("CHECKSUM_MISMATCH", "Stored file checksum verification failed.")
    return {**info, "body": body}


def put_private_file(
    conn,
    bucket: str,
    key: str,
    source: bytes | bytearray | memoryview | str | Path,
    *,
    content_type: str = PRIVATE_FILE_CONTENT_TYPE,
    expected_sha256: str | None = None,
) -> dict[str, Any]:
    """Insert an immutable file. A duplicate bucket/key is always an error."""
    _validate(bucket, key)
    if content_type != PRIVATE_FILE_CONTENT_TYPE:
        raise PrivateStorageError("INVALID_CONTENT_TYPE", "Unsupported private file content type.")
    body = _read_source(source)
    sha256 = hashlib.sha256(body).hexdigest()
    if expected_sha256 is not None and expected_sha256.lower() != sha256:
        raise PrivateStorageError("CHECKSUM_MISMATCH", "Private file checksum does not match.")
    row = conn.execute(
        """insert into public.private_files
             (bucket, object_key, body, content_type, size_bytes, sha256)
           values (%s, %s, %s, %s, %s, %s)
           on conflict (bucket, object_key) do nothing
           returning bucket, object_key, content_type, size_bytes, sha256""",
        (bucket, key, body, content_type, len(body), sha256),
    ).fetchone()
    if not row:
        raise PrivateStorageError("KEY_EXISTS", "Private file key already exists.")
    return _metadata(row)
