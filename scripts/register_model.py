"""Register a private, immutable calculator candidate through Supabase REST.

Registration never approves a version or changes the active calculator pointer.
Approval and activation are separate, reviewed administrator actions.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from worker.private_storage import PrivateStorageError, get_private_file, put_private_file

DEFAULT_VERSION = "2.0.0-candidate.1"
MAX_TEMPLATE_BYTES = 20 * 1024 * 1024
IDENTIFIER = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$")


class RegistrationError(Exception):
    """A safe-to-display registration failure."""


def _canonical(value: object) -> str:
    try:
        return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    except (TypeError, ValueError):
        raise RegistrationError("manifest is not valid canonical JSON") from None


def _validate(manifest: object, template: bytes) -> tuple[dict, str, str]:
    if not isinstance(manifest, dict):
        raise RegistrationError("manifest must be a JSON object")
    calculator_id, version = manifest.get("id"), manifest.get("version")
    if not isinstance(calculator_id, str) or not IDENTIFIER.fullmatch(calculator_id):
        raise RegistrationError("manifest calculator identity is invalid")
    if not isinstance(version, str) or not IDENTIFIER.fullmatch(version):
        raise RegistrationError("manifest version is invalid")
    for key in ("name", "description"):
        if not isinstance(manifest.get(key), str) or not manifest[key].strip():
            raise RegistrationError(f"manifest {key} is required")
    digest = hashlib.sha256(template).hexdigest()
    if len(template) > MAX_TEMPLATE_BYTES:
        raise RegistrationError("template exceeds the private storage size limit")
    if manifest.get("runtimeSha256") != digest:
        raise RegistrationError("template checksum does not match manifest")
    _canonical(manifest)
    return manifest, calculator_id, digest


def _verify_version(row: dict, manifest: dict, template_path: str, digest: str) -> None:
    if (
        row.get("calculator_id") != manifest["id"]
        or row.get("version") != manifest["version"]
        or _canonical(row.get("manifest")) != _canonical(manifest)
        or row.get("template_path") != template_path
        or row.get("template_sha256") != digest
        or not isinstance(row.get("approved"), bool)
    ):
        raise RegistrationError("version already exists with different immutable content")


def register_candidate(
    manifest: object,
    template: bytes,
    database_url: str | None = None,
    *,
    connect_factory=psycopg.connect,
) -> str:
    manifest, calculator_id, digest = _validate(manifest, template)
    database_url = database_url or os.environ.get("DATABASE_URL", "")
    if not database_url:
        raise RegistrationError("DATABASE_URL is required")
    template_path = f"{calculator_id}/{manifest['version']}/{digest}.xlsx"

    try:
        with connect_factory(database_url, row_factory=dict_row) as conn:
            with conn.transaction():
                calculators = conn.execute(
                    "select id from public.calculators where id=%s limit 2",
                    (calculator_id,),
                ).fetchall()
                if len(calculators) != 1:
                    raise RegistrationError("target calculator does not exist uniquely; registration will not create or activate it")

                existing = conn.execute(
                    """select calculator_id,version,manifest,template_path,template_sha256,approved
                         from public.calculator_versions
                        where calculator_id=%s and version=%s limit 2""",
                    (calculator_id, manifest["version"]),
                ).fetchall()
                if len(existing) > 1:
                    raise RegistrationError("version identity is ambiguous in PostgreSQL")
                if existing:
                    _verify_version(existing[0], manifest, template_path, digest)
                    stored = get_private_file(conn, "model-templates", template_path)
                    if stored is None or stored["sha256"] != digest or stored["body"] != template:
                        raise RegistrationError("private template path already contains different or unavailable content")
                    return "verified"

                stored = get_private_file(conn, "model-templates", template_path)
                if stored is not None:
                    if stored["sha256"] != digest or stored["body"] != template:
                        raise RegistrationError("private template path already contains different content")
                else:
                    put_private_file(
                        conn,
                        "model-templates",
                        template_path,
                        template,
                        expected_sha256=digest,
                    )
                conn.execute(
                    """insert into public.calculator_versions
                         (calculator_id,version,manifest,template_path,template_sha256,approved,approved_at)
                       values(%s,%s,%s,%s,%s,false,null)""",
                    (calculator_id, manifest["version"], Jsonb(manifest), template_path, digest),
                )
                registered = conn.execute(
                    """select calculator_id,version,manifest,template_path,template_sha256,approved
                         from public.calculator_versions
                        where calculator_id=%s and version=%s""",
                    (calculator_id, manifest["version"]),
                ).fetchone()
                if registered is None:
                    raise RegistrationError("candidate registration could not be verified")
                _verify_version(registered, manifest, template_path, digest)
                return "registered"
    except RegistrationError:
        raise
    except (psycopg.Error, PrivateStorageError):
        raise RegistrationError("PostgreSQL candidate registration failed; verify database configuration") from None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Register an unapproved private calculator candidate.")
    parser.add_argument("--manifest", type=Path, default=ROOT / "models" / "state-rent" / f"{DEFAULT_VERSION}.json")
    parser.add_argument("--template", type=Path, default=ROOT / "private" / "models" / "state-rent" / f"{DEFAULT_VERSION}.xlsx")
    args = parser.parse_args(argv)
    try:
        manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
        template = args.template.read_bytes()
        result = register_candidate(manifest, template)
    except (OSError, json.JSONDecodeError) as error:
        print(f"Could not read candidate files: {error.__class__.__name__}.", file=sys.stderr)
        return 1
    except RegistrationError as error:
        print(str(error), file=sys.stderr)
        return 1
    print(f"Private candidate {result}. Approval and activation remain separate administrator actions.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
