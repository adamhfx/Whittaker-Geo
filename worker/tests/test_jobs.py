import hashlib
import os

import pytest

jobs = pytest.importorskip("worker.jobs")
from worker.private_storage import PrivateStorageError, get_private_file, head_private_file, put_private_file


class _Cursor:
    rowcount = 1
    def fetchone(self):
        from datetime import datetime, timezone, timedelta
        return ("running", "token", datetime.now(timezone.utc) + timedelta(minutes=5))


class _Tx:
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False


class _Conn:
    def __init__(self):
        self.sql = []
    def transaction(self):
        return _Tx()
    def execute(self, sql, params=None):
        self.sql.append((sql, params))
        return _Cursor()


class _StorageResult:
    def __init__(self, row):
        self.row = row
    def fetchone(self):
        return self.row


class _StorageConn:
    def __init__(self, mapping_rows=False):
        self.files = {}
        self.mapping_rows = mapping_rows

    def _result(self, row):
        if row is not None and self.mapping_rows:
            row = dict(zip(("bucket", "object_key", "content_type", "size_bytes", "sha256", "body"), row))
        return _StorageResult(row)

    def execute(self, sql, params):
        if sql.lstrip().startswith("insert into public.private_files"):
            bucket, key, body, content_type, size, sha = params
            if (bucket, key) in self.files:
                return self._result(None)
            self.files[(bucket, key)] = [bucket, key, content_type, size, sha, body]
            return self._result(tuple(self.files[(bucket, key)][:5]))
        bucket, key = params
        row = self.files.get((bucket, key))
        if row is None:
            return self._result(None)
        if "body" in sql:
            return self._result(tuple(row))
        return self._result(tuple(row[:5]))


@pytest.mark.parametrize("mapping_rows", [False, True])
def test_private_storage_insert_is_immutable_and_reads_verify_hash_and_size(mapping_rows):
    conn = _StorageConn(mapping_rows)
    content = b"private workbook"
    digest = hashlib.sha256(content).hexdigest()
    metadata = put_private_file(conn, "model-templates", "model/v1/file.xlsx", content, expected_sha256=digest)
    assert metadata["sha256"] == digest and metadata["size_bytes"] == len(content)
    assert head_private_file(conn, "model-templates", "model/v1/file.xlsx")["sha256"] == digest
    assert get_private_file(conn, "model-templates", "model/v1/file.xlsx")["body"] == content
    with pytest.raises(PrivateStorageError, match="already exists"):
        put_private_file(conn, "model-templates", "model/v1/file.xlsx", b"different")
    conn.files[("model-templates", "model/v1/file.xlsx")][5] = b"tampered"
    with pytest.raises(PrivateStorageError, match="checksum"):
        get_private_file(conn, "model-templates", "model/v1/file.xlsx")


def test_fenced_publish_writes_result_and_requires_current_token():
    conn = _Conn()
    job = {"run_id": "run", "job_id": "job", "lease_token": "token"}
    result = {"metrics": {"contractorNpv10": 123}}
    assert jobs._fenced(conn, job, "succeeded", export_path="u/r/token.xlsx", result=result)
    sql, params = conn.sql[1]
    assert "lease_token=%s" in sql and "lease_until > now()" in sql
    assert params[3] == '{"metrics": {"contractorNpv10": 123}}'
