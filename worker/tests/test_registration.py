from __future__ import annotations

from copy import deepcopy
import hashlib
import unittest

from scripts.register_model import RegistrationError, register_candidate


TEMPLATE = b"private workbook bytes"
CHECKSUM = hashlib.sha256(TEMPLATE).hexdigest()
MANIFEST = {
    "id": "state-rent",
    "version": "2.0.0-candidate.1",
    "name": "Resource-to-Value Economic Model",
    "description": "A reviewed model candidate.",
    "runtimeSha256": CHECKSUM,
    "fields": [{"id": "state-rent@2.0.0-candidate.1:ui!k8"}],
}
CALCULATOR = {"id": "state-rent", "current_version": "1.0.0-candidate.1"}


class _Result:
    def __init__(self, rows=()):
        self.rows = list(rows)
    def fetchone(self):
        return self.rows[0] if self.rows else None
    def fetchall(self):
        return list(self.rows)


class _Transaction:
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False


class FakeDatabase:
    def __init__(self, *, calculators=None, versions=None, files=None):
        self.calculators = deepcopy(calculators if calculators is not None else [CALCULATOR])
        self.versions = deepcopy(versions or {})
        self.files = deepcopy(files or {})
        self.sql = []
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False
    def transaction(self):
        return _Transaction()
    def execute(self, sql, params=()):
        compact = " ".join(sql.lower().split())
        self.sql.append((compact, params))
        if compact.startswith("select id from public.calculators"):
            return _Result([{"id": row["id"]} for row in self.calculators if row["id"] == params[0]])
        if compact.startswith("select calculator_id,version,manifest,template_path,template_sha256,approved"):
            key = (params[0], params[1])
            row = self.versions.get(key)
            return _Result([deepcopy(row)] if row else [])
        if compact.startswith("select bucket, object_key, content_type, size_bytes, sha256, body"):
            row = self.files.get((params[0], params[1]))
            return _Result([tuple(row)] if row else [])
        if compact.startswith("insert into public.private_files"):
            bucket, key, body, content_type, size_bytes, sha256 = params
            file_key = (bucket, key)
            if file_key in self.files:
                return _Result()
            row = [bucket, key, content_type, size_bytes, sha256, body]
            self.files[file_key] = row
            return _Result([tuple(row[:5])])
        if compact.startswith("insert into public.calculator_versions"):
            calculator_id, version, manifest, path, sha = params
            payload = getattr(manifest, "obj", manifest)
            self.versions[(calculator_id, version)] = {
                "calculator_id": calculator_id,
                "version": version,
                "manifest": deepcopy(payload),
                "template_path": path,
                "template_sha256": sha,
                "approved": False,
            }
            return _Result()
        raise AssertionError(f"Unexpected SQL: {compact}")


def connect_to(db):
    return lambda _url, **_kwargs: db


class RegistrationTests(unittest.TestCase):
    def test_registers_candidate_and_file_in_one_transaction_without_activating_it(self):
        db = FakeDatabase()
        result = register_candidate(MANIFEST, TEMPLATE, "postgresql://test", connect_factory=connect_to(db))
        path = f"state-rent/{MANIFEST['version']}/{CHECKSUM}.xlsx"
        version = db.versions[(MANIFEST["id"], MANIFEST["version"])]
        self.assertEqual(result, "registered")
        self.assertEqual(db.calculators, [CALCULATOR])
        self.assertIs(version["approved"], False)
        self.assertEqual(version["manifest"], MANIFEST)
        self.assertEqual(db.files[("model-templates", path)][5], TEMPLATE)

    def test_idempotent_rerun_verifies_matching_immutable_version_and_file(self):
        path = f"state-rent/{MANIFEST['version']}/{CHECKSUM}.xlsx"
        existing = {
            "calculator_id": MANIFEST["id"],
            "version": MANIFEST["version"],
            "manifest": MANIFEST,
            "template_path": path,
            "template_sha256": CHECKSUM,
            "approved": True,
        }
        file = ["model-templates", path, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", len(TEMPLATE), CHECKSUM, TEMPLATE]
        db = FakeDatabase(versions={(MANIFEST["id"], MANIFEST["version"]): existing}, files={("model-templates", path): file})
        self.assertEqual(register_candidate(MANIFEST, TEMPLATE, "postgresql://test", connect_factory=connect_to(db)), "verified")
        self.assertIs(db.versions[(MANIFEST["id"], MANIFEST["version"])]["approved"], True)

    def test_same_checksum_with_changed_manifest_fails_before_writing(self):
        path = f"state-rent/{MANIFEST['version']}/{CHECKSUM}.xlsx"
        existing = {
            "calculator_id": MANIFEST["id"],
            "version": MANIFEST["version"],
            "manifest": {**MANIFEST, "description": "Different mappings or presentation."},
            "template_path": path,
            "template_sha256": CHECKSUM,
            "approved": False,
        }
        db = FakeDatabase(versions={(MANIFEST["id"], MANIFEST["version"]): existing})
        with self.assertRaisesRegex(RegistrationError, "different immutable content"):
            register_candidate(MANIFEST, TEMPLATE, "postgresql://test", connect_factory=connect_to(db))
        self.assertEqual(db.files, {})

    def test_checksum_mismatch_fails_before_database_access(self):
        invalid_manifest = {**MANIFEST, "runtimeSha256": "0" * 64}
        db = FakeDatabase()
        with self.assertRaisesRegex(RegistrationError, "checksum does not match"):
            register_candidate(invalid_manifest, TEMPLATE, "postgresql://test", connect_factory=connect_to(db))
        self.assertEqual(db.sql, [])

    def test_unknown_calculator_is_not_created_or_uploaded(self):
        db = FakeDatabase(calculators=[])
        with self.assertRaisesRegex(RegistrationError, "target calculator does not exist"):
            register_candidate(MANIFEST, TEMPLATE, "postgresql://test", connect_factory=connect_to(db))
        self.assertEqual(db.versions, {})
        self.assertEqual(db.files, {})


if __name__ == "__main__":
    unittest.main()
