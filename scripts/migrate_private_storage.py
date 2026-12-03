"""Copy private XLSX objects from Supabase Storage into PostgreSQL.

Dry-run is the default. Use --apply only after source writes are frozen and the
destination schema has been migrated. Credentials are read from environment
variables and never printed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from pathlib import Path
from urllib.parse import quote

import psycopg
import requests

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from worker.private_storage import (
    PRIVATE_FILE_CONTENT_TYPE,
    PRIVATE_FILE_MAX_BYTES,
    get_private_file,
    put_private_file,
)

PAGE_SIZE = 100
BUCKETS = ("model-templates", "calculation-exports")


class MigrationError(Exception):
    pass


def _credentials() -> tuple[str, dict[str, str]]:
    base = os.environ["SUPABASE_URL"].rstrip("/")
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    headers = {"apikey": key}
    if not key.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {key}"
    return base, headers


def _check_name(name: object) -> str:
    if (
        not isinstance(name, str)
        or not name
        or name in {".", ".."}
        or "/" in name
        or "\\" in name
        or "\x00" in name
    ):
        raise MigrationError("Source inventory contains an invalid object name.")
    return name


def list_bucket(base: str, headers: dict[str, str], bucket: str) -> list[dict[str, object]]:
    """Return object keys and source metadata, recursing through folders."""
    files: list[dict[str, object]] = []

    def walk(prefix: str) -> None:
        offset = 0
        while True:
            url = f"{base}/storage/v1/object/list/{quote(bucket, safe='')}"
            try:
                response = requests.post(
                    url,
                    headers={**headers, "Content-Type": "application/json"},
                    json={"prefix": prefix, "limit": PAGE_SIZE, "offset": offset, "sortBy": {"column": "name", "order": "asc"}},
                    timeout=60,
                )
                response.raise_for_status()
                page = response.json()
            except Exception as exc:
                raise MigrationError("Could not enumerate private source storage.") from exc
            if not isinstance(page, list):
                raise MigrationError("Source storage returned an invalid inventory.")
            for item in page:
                if not isinstance(item, dict):
                    raise MigrationError("Source storage returned an invalid inventory entry.")
                name = _check_name(item.get("name"))
                metadata = item.get("metadata")
                if item.get("id") is None and metadata is None:
                    walk(f"{prefix}{name}/")
                    continue
                key = f"{prefix}{name}"
                if len(key.encode("utf-8")) > 1024:
                    raise MigrationError("Source storage contains an overlong object key.")
                size = None
                if isinstance(metadata, dict) and metadata.get("size") is not None:
                    try:
                        size = int(metadata["size"])
                    except (TypeError, ValueError) as exc:
                        raise MigrationError("Source storage contains invalid size metadata.") from exc
                files.append({"key": key, "size": size})
            if len(page) < PAGE_SIZE:
                break
            offset += PAGE_SIZE

    walk("")
    files.sort(key=lambda row: str(row["key"]))
    return files


def download_file(base: str, headers: dict[str, str], bucket: str, item: dict[str, object]) -> bytes:
    key = str(item["key"])
    escaped_key = "/".join(quote(part, safe="") for part in key.split("/"))
    url = f"{base}/storage/v1/object/authenticated/{quote(bucket, safe='')}/{escaped_key}"
    try:
        with requests.get(url, headers=headers, stream=True, timeout=60) as response:
            response.raise_for_status()
            header_size = response.headers.get("Content-Length")
            if header_size and int(header_size) > PRIVATE_FILE_MAX_BYTES:
                raise MigrationError("A source object exceeds the allowed size.")
            body = bytearray()
            for chunk in response.iter_content(1024 * 1024):
                if not chunk:
                    continue
                body.extend(chunk)
                if len(body) > PRIVATE_FILE_MAX_BYTES:
                    raise MigrationError("A source object exceeds the allowed size.")
    except MigrationError:
        raise
    except Exception as exc:
        raise MigrationError("Could not download a private source object.") from exc
    if not body:
        raise MigrationError("A private source object is empty.")
    expected_size = item.get("size")
    if expected_size is not None and expected_size != len(body):
        raise MigrationError("A source object size did not match its inventory metadata.")
    return bytes(body)


def referenced_objects(db, selected_buckets: set[str]) -> tuple[dict[tuple[str, str], set[str]], dict[str, int]]:
    """Read migrated row references whose backing objects must be present."""
    refs: dict[tuple[str, str], set[str]] = {}
    counts = {
        "approved_templates": 0,
        "successful_run_exports": 0,
        "uploaded_source_files": 0,
        "preparation_runtime_files": 0,
        "preparation_exports": 0,
    }

    def add(group: str, bucket: str, key: object, digest: object = None) -> None:
        if bucket not in selected_buckets or key is None:
            return
        if not isinstance(key, str) or not key or "\x00" in key or len(key.encode("utf-8")) > 1024:
            raise MigrationError("Migrated records contain an invalid private object reference.")
        hashes = refs.setdefault((bucket, key), set())
        if digest is not None:
            if not isinstance(digest, str) or len(digest) != 64 or any(ch not in "0123456789abcdef" for ch in digest.lower()):
                raise MigrationError("Migrated records contain an invalid private object checksum.")
            hashes.add(digest.lower())
        counts[group] += 1

    try:
        for key, sha in db.execute(
            "select template_path,template_sha256 from public.calculator_versions where approved=true"
        ).fetchall():
            add("approved_templates", "model-templates", key, sha)
        for key in db.execute(
            "select export_path from public.runs where status='succeeded' and export_path is not null"
        ).fetchall():
            add("successful_run_exports", "calculation-exports", key[0])
        for key, sha in db.execute(
            "select storage_path,sha256 from public.model_uploads"
        ).fetchall():
            add("uploaded_source_files", "model-templates", key, sha)
        for key, sha in db.execute(
            "select runtime_path,runtime_sha256 from public.model_preparations where runtime_path is not null"
        ).fetchall():
            add("preparation_runtime_files", "model-templates", key, sha)
        for key in db.execute(
            "select export_path from public.model_preparations where export_path is not null"
        ).fetchall():
            add("preparation_exports", "calculation-exports", key[0])
    except Exception as exc:
        raise MigrationError("Could not validate migrated private object references.") from exc
    if any(len(hashes) > 1 for hashes in refs.values()):
        raise MigrationError("Migrated records disagree on a private object checksum.")
    return refs, counts


def run(apply: bool, selected_buckets: list[str]) -> dict[str, object]:
    base, headers = _credentials()
    inventory = [(bucket, item) for bucket in selected_buckets for item in list_bucket(base, headers, bucket)]
    inventory_keys = {(bucket, str(item["key"])) for bucket, item in inventory}
    total_bytes = 0
    added = 0
    already_present = 0
    manifest = hashlib.sha256()

    with psycopg.connect(os.environ["DATABASE_URL"]) as db:
        references, reference_counts = referenced_objects(db, set(selected_buckets))
        if any(key not in inventory_keys for key in references):
            raise MigrationError("A migrated record references a missing source object.")
        for bucket, item in inventory:
            key = str(item["key"])
            body = download_file(base, headers, bucket, item)
            sha = hashlib.sha256(body).hexdigest()
            expected = references.get((bucket, key), set())
            if expected and sha not in expected:
                raise MigrationError("A source object checksum did not match its migrated record.")
            total_bytes += len(body)
            manifest.update(f"{bucket}\0{key}\0{len(body)}\0{sha}\n".encode("utf-8"))

            existing = get_private_file(db, bucket, key)
            if existing is not None:
                if existing["size_bytes"] != len(body) or existing["sha256"] != sha or existing["body"] != body:
                    raise MigrationError("A destination key exists with bytes that differ from the source.")
                already_present += 1
                continue

            if apply:
                try:
                    with db.transaction():
                        stored = put_private_file(
                            db,
                            bucket,
                            key,
                            body,
                            content_type=PRIVATE_FILE_CONTENT_TYPE,
                            expected_sha256=sha,
                        )
                    if stored["size_bytes"] != len(body) or stored["sha256"] != sha:
                        raise MigrationError("Destination metadata did not match the source checksum.")
                    verified = get_private_file(db, bucket, key)
                    if verified is None or verified["body"] != body:
                        raise MigrationError("Destination bytes failed read-back verification.")
                except MigrationError:
                    raise
                except Exception as exc:
                    raise MigrationError("Could not insert a private destination object.") from exc
            added += 1

    return {
        "mode": "apply" if apply else "dry-run",
        "objects": len(inventory),
        "new_objects": added,
        "already_verified": already_present,
        "total_bytes": total_bytes,
        "manifest_sha256": manifest.hexdigest(),
        "referenced_objects": reference_counts,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="write missing objects to PostgreSQL")
    parser.add_argument("--bucket", action="append", choices=BUCKETS, help="limit to a bucket; repeatable")
    args = parser.parse_args()
    try:
        summary = run(args.apply, args.bucket or list(BUCKETS))
        print(json.dumps(summary, sort_keys=True))
    except Exception as exc:
        # Avoid printing request bodies, source paths, SQL, or credentials.
        error = exc if isinstance(exc, MigrationError) else MigrationError("Private storage migration failed.")
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
