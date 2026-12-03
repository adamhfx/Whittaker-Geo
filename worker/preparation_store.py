"""Server-only model preparation records and private PostgreSQL file access."""
from __future__ import annotations

import hashlib
import os
from datetime import datetime, timezone
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .private_storage import (
    PRIVATE_FILE_CONTENT_TYPE,
    PrivateStorageError,
    get_private_file,
    put_private_file,
)


class PreparationStoreError(RuntimeError):
    pass


class _FinishNotPublished(Exception):
    pass


class PreparationStore:
    _TABLE_COLUMNS = {
        "app_administrators": {"user_id"},
        "model_uploads": {"id"},
        "model_preparations": {"upload_id"},
        "calculator_versions": {"calculator_id", "version"},
    }

    def __init__(self, database_url: str | None = None, *, connect=psycopg.connect):
        self.database_url = database_url or os.environ.get("DATABASE_URL", "")
        if not self.database_url:
            raise PreparationStoreError("The PostgreSQL database is not configured.")
        self._connect = connect

    def _row(self, conn, table: str, **where) -> dict | None:
        allowed = self._TABLE_COLUMNS.get(table)
        if allowed is None or not where or any(key not in allowed for key in where):
            raise PreparationStoreError("The private model query is invalid.")
        clauses = " and ".join(f"{column}=%s" for column in where)
        rows = conn.execute(
            f"select * from public.{table} where {clauses} limit 2",
            tuple(where.values()),
        ).fetchmany(2)
        if len(rows) > 1:
            raise PreparationStoreError("A private model record is ambiguous.")
        return rows[0] if rows else None

    def job(self, upload_id: str, actor_id: str, token: str | None = None) -> tuple[dict, dict]:
        with self._connect(self.database_url, row_factory=dict_row) as conn:
            admin = conn.execute(
                "select user_id from public.app_administrators where user_id=%s",
                (actor_id,),
            ).fetchone()
            if not admin:
                raise PreparationStoreError("Administrator access is required.")
            upload = self._row(conn, "model_uploads", id=upload_id)
            preparation = self._row(conn, "model_preparations", upload_id=upload_id)
            if not upload or not preparation:
                raise PreparationStoreError("The preparation is unavailable.")
            expected = f"admin-uploads/{upload['calculator_id']}/{upload_id}.xlsx"
            if upload.get("storage_path") != expected:
                raise PreparationStoreError("The submitted workbook identity is invalid.")
            if token is not None:
                if (
                    str(preparation.get("lease_token")) != token
                    or preparation.get("state") not in {"working", "validating"}
                    or upload.get("status") != "review_required"
                ):
                    raise PreparationStoreError("The preparation lease is no longer current.")
                deadline = preparation.get("lease_until")
                if isinstance(deadline, datetime) and deadline.tzinfo is None:
                    deadline = deadline.replace(tzinfo=timezone.utc)
                if not isinstance(deadline, datetime) or deadline <= datetime.now(timezone.utc):
                    raise PreparationStoreError("The preparation lease has expired.")
        return upload, preparation

    def model(self, calculator_id: str, version: str) -> dict:
        with self._connect(self.database_url, row_factory=dict_row) as conn:
            row = self._row(conn, "calculator_versions", calculator_id=calculator_id, version=version)
        if not row:
            raise PreparationStoreError("The base model is unavailable.")
        return row

    def download(self, bucket: str, path: str, target: Path, digest: str) -> None:
        if (
            not isinstance(path, str)
            or ".." in path.split("/")
            or not isinstance(digest, str)
            or len(digest) != 64
        ):
            raise PreparationStoreError("Private workbook identity is invalid.")
        try:
            with self._connect(self.database_url) as conn:
                stored = get_private_file(conn, bucket, path)
        except PrivateStorageError:
            raise PreparationStoreError("The private workbook could not be verified.") from None
        if stored is None or stored["sha256"] != digest.lower():
            raise PreparationStoreError("The private workbook checksum did not match.")
        target.write_bytes(stored["body"])

    @staticmethod
    def _put_or_verify(conn, bucket: str, path: str, content: bytes) -> None:
        expected = hashlib.sha256(content).hexdigest()
        try:
            put_private_file(
                conn,
                bucket,
                path,
                content,
                content_type=PRIVATE_FILE_CONTENT_TYPE,
                expected_sha256=expected,
            )
        except PrivateStorageError as error:
            if error.code != "KEY_EXISTS":
                raise PreparationStoreError("The private artifact could not be stored.") from None
            existing = get_private_file(conn, bucket, path)
            if existing is None or existing["sha256"] != expected or existing["body"] != content:
                raise PreparationStoreError("The private artifact key already contains different bytes.") from None

    def upload(self, bucket: str, path: str, content: bytes) -> None:
        try:
            with self._connect(self.database_url) as conn:
                with conn.transaction():
                    self._put_or_verify(conn, bucket, path, content)
        except (PrivateStorageError, psycopg.Error):
            raise PreparationStoreError("The private artifact could not be stored.") from None

    def finish(
        self,
        upload_id: str,
        actor_id: str,
        token: str,
        outcome: str,
        data: dict,
        *,
        private_file: tuple[str, str, bytes] | None = None,
    ) -> bool:
        try:
            with self._connect(self.database_url) as conn:
                with conn.transaction():
                    if private_file is not None:
                        bucket, path, content = private_file
                        self._put_or_verify(conn, bucket, path, content)
                    row = conn.execute(
                        "select public.finish_model_preparation(%s,%s,%s,%s,%s)",
                        (upload_id, actor_id, token, outcome, Jsonb(data)),
                    ).fetchone()
                    published = bool(row and row[0])
                    if private_file is not None and not published:
                        raise _FinishNotPublished()
                    return published
        except _FinishNotPublished:
            return False
        except (PrivateStorageError, psycopg.Error):
            raise PreparationStoreError("Preparation publication could not be confirmed.") from None
