"""Dry-run-first migration of Supabase auth/application rows to Render Postgres.

The source connection is always read-only. Applying data requires --apply and
--freeze-confirmed, and one transaction either copies and verifies every row or
rolls back. Storage object bytes are handled by the storage migration helper.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import sys
import unicodedata
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any, Callable, Iterator
from uuid import UUID

import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb


ROOT = Path(__file__).resolve().parents[1]
BATCH_SIZE = 500


@dataclass(frozen=True)
class TableSpec:
    source_schema: str
    source_table: str
    target_schema: str
    target_table: str
    columns: tuple[str, ...]
    key: tuple[str, ...]
    jsonb_columns: tuple[str, ...] = ()
    transform: Callable[[dict[str, Any]], dict[str, Any]] | None = None

    @property
    def name(self) -> str:
        return f"{self.target_schema}.{self.target_table}"


def normalize_user(source: dict[str, Any]) -> dict[str, Any]:
    metadata = source.get("raw_user_meta_data")
    metadata = metadata if isinstance(metadata, dict) else {}
    email = source.get("email")
    normalized = (
        unicodedata.normalize("NFKC", email.strip()).lower()
        if isinstance(email, str) and email.strip()
        else None
    )

    def first_text(*keys: str) -> str | None:
        for key in keys:
            value = metadata.get(key)
            if isinstance(value, str) and value.strip():
                return value
        return None

    return {
        "id": source["id"],
        "email": email,
        "email_normalized": normalized,
        "email_verified_at": source.get("email_confirmed_at"),
        "name": first_text("full_name", "name"),
        "avatar_url": first_text("avatar_url", "picture"),
        "created_at": source["created_at"],
        "updated_at": source.get("updated_at"),
        "last_sign_in_at": source.get("last_sign_in_at"),
        "phone": source.get("phone"),
        "phone_verified_at": source.get("phone_confirmed_at"),
        "banned_until": source.get("banned_until"),
        "deleted_at": source.get("deleted_at"),
        "is_anonymous": bool(source.get("is_anonymous", False)),
        "is_sso_user": bool(source.get("is_sso_user", False)),
        "raw_user_meta_data": source.get("raw_user_meta_data"),
        "raw_app_meta_data": source.get("raw_app_meta_data"),
    }


def normalize_identity(source: dict[str, Any]) -> dict[str, Any]:
    identity_data = source.get("identity_data")
    identity_data = identity_data if isinstance(identity_data, dict) else {}
    verified = identity_data.get("email_verified")
    return {
        "id": source["id"],
        "provider": source["provider"],
        # Supabase provider_id is the stable Google `sub` for Google identities.
        "subject": source["provider_id"],
        "user_id": source["user_id"],
        "email": identity_data.get("email") if isinstance(identity_data.get("email"), str) else None,
        "email_verified": verified is True or (isinstance(verified, str) and verified.lower() == "true"),
        "identity_data": source.get("identity_data"),
        "created_at": source["created_at"],
        "updated_at": source.get("updated_at"),
    }


SPECS: tuple[TableSpec, ...] = (
    TableSpec(
        "auth", "users", "auth", "app_users",
        ("id", "email", "email_normalized", "email_verified_at", "name", "avatar_url", "created_at", "updated_at", "last_sign_in_at", "phone", "phone_verified_at", "banned_until", "deleted_at", "is_anonymous", "is_sso_user", "raw_user_meta_data", "raw_app_meta_data"),
        ("id",), ("raw_user_meta_data", "raw_app_meta_data"), normalize_user,
    ),
    TableSpec(
        "auth", "identities", "auth", "auth_identities",
        ("id", "provider", "subject", "user_id", "email", "email_verified", "identity_data", "created_at", "updated_at"),
        ("id",), ("identity_data",), normalize_identity,
    ),
    TableSpec("public", "calculators", "public", "calculators", ("id", "name", "description", "current_version", "created_at"), ("id",)),
    TableSpec("public", "calculator_versions", "public", "calculator_versions", ("calculator_id", "version", "manifest", "template_path", "template_sha256", "approved", "approved_at", "created_at"), ("calculator_id", "version"), ("manifest",)),
    TableSpec("public", "subscriptions", "public", "subscriptions", ("user_id", "stripe_customer_id", "stripe_subscription_id", "status", "paid_until", "cancel_at_period_end", "interval", "updated_at", "event_created"), ("user_id",)),
    TableSpec("public", "calculations", "public", "calculations", ("id", "user_id", "calculator_id", "calculator_version", "name", "inputs", "revision", "created_at", "updated_at"), ("id",), ("inputs",)),
    TableSpec("public", "runs", "public", "runs", ("id", "calculation_id", "user_id", "calculator_id", "calculator_version", "inputs", "calculation_revision", "idempotency_key", "status", "result", "export_path", "error_code", "created_at", "started_at", "finished_at"), ("id",), ("inputs", "result")),
    TableSpec("public", "jobs", "public", "jobs", ("id", "run_id", "state", "attempts", "worker_id", "lease_token", "lease_until", "available_at", "created_at"), ("id",)),
    TableSpec("public", "billing_events", "public", "billing_events", ("id", "event_created", "processed_at"), ("id",)),
    TableSpec("public", "checkout_requests", "public", "checkout_requests", ("user_id", "request_key", "interval", "url", "expires_at", "lease_until", "created_at"), ("user_id",)),
    TableSpec("public", "app_administrators", "public", "app_administrators", ("user_id", "created_at"), ("user_id",)),
    TableSpec("public", "model_uploads", "public", "model_uploads", ("id", "calculator_id", "version", "base_version", "storage_path", "sha256", "file_name", "notes", "status", "validation", "uploaded_by", "created_at"), ("id",), ("validation",)),
    TableSpec("public", "model_preparations", "public", "model_preparations", ("upload_id", "revision", "state", "phase", "candidate_version", "mapping", "mapping_report", "manifest", "runtime_path", "runtime_sha256", "baseline_result", "scenarios", "scenario_index", "validations", "export_path", "review_hash", "error", "lease_token", "lease_until", "attempts", "approved_by", "approved_at", "approval_notes", "updated_at"), ("upload_id",), ("mapping", "mapping_report", "manifest", "baseline_result", "scenarios", "validations")),
)

TARGET_ONLY_EMPTY_TABLES = (("auth", "auth_email_tokens"), ("auth", "auth_sessions"))
TARGET_STORAGE_TABLES = (("public", "private_files"),)


def quote_table(schema: str, table: str) -> sql.Composed:
    return sql.SQL("{}.{}").format(sql.Identifier(schema), sql.Identifier(table))


def ensure_source_table(source: psycopg.Connection, spec: TableSpec) -> set[str]:
    rows = source.execute(
        "select column_name from information_schema.columns "
        "where table_schema=%s and table_name=%s",
        (spec.source_schema, spec.source_table),
    ).fetchall()
    found = {row["column_name"] for row in rows}
    if not found:
        raise RuntimeError(f"Source table is missing: {spec.source_schema}.{spec.source_table}")
    required = {"id"} if spec.source_table in {"users", "identities"} else set(spec.columns)
    if spec.source_table == "identities":
        required = {"id", "provider", "provider_id", "user_id", "identity_data", "created_at"}
    if spec.source_table == "users":
        required = {"id", "created_at"}
    missing = sorted(required - found)
    if missing:
        raise RuntimeError(
            f"Source table {spec.source_schema}.{spec.source_table} is missing required columns: {', '.join(missing)}"
        )
    return found


def source_rows(source: psycopg.Connection, spec: TableSpec) -> Iterator[dict[str, Any]]:
    found = ensure_source_table(source, spec)
    if spec.source_table == "users":
        selected = tuple(
            name for name in (
                "id", "email", "email_confirmed_at", "created_at", "updated_at", "last_sign_in_at",
                "phone", "phone_confirmed_at", "banned_until", "deleted_at", "is_anonymous", "is_sso_user",
                "raw_user_meta_data", "raw_app_meta_data",
            ) if name in found
        )
    elif spec.source_table == "identities":
        selected = tuple(
            name for name in ("id", "provider", "provider_id", "user_id", "identity_data", "created_at", "updated_at")
            if name in found
        )
    else:
        selected = spec.columns

    query = sql.SQL("select {} from {} order by {}").format(
        sql.SQL(",").join(sql.Identifier(name) for name in selected),
        quote_table(spec.source_schema, spec.source_table),
        sql.SQL(",").join(sql.Identifier(name) for name in spec.key),
    )
    with source.cursor(name=f"source_{spec.source_table}", row_factory=dict_row) as cursor:
        cursor.execute(query)
        while True:
            batch = cursor.fetchmany(BATCH_SIZE)
            if not batch:
                break
            for raw in batch:
                yield spec.transform(raw) if spec.transform else raw


def target_rows(target: psycopg.Connection, spec: TableSpec) -> Iterator[dict[str, Any]]:
    query = sql.SQL("select {} from {} order by {}").format(
        sql.SQL(",").join(sql.Identifier(name) for name in spec.columns),
        quote_table(spec.target_schema, spec.target_table),
        sql.SQL(",").join(sql.Identifier(name) for name in spec.key),
    )
    with target.cursor(name=f"target_{spec.target_table}", row_factory=dict_row) as cursor:
        cursor.execute(query)
        while True:
            batch = cursor.fetchmany(BATCH_SIZE)
            if not batch:
                break
            yield from batch


def stable_value(value: Any) -> Any:
    if isinstance(value, dict):
        return {str(key): stable_value(value[key]) for key in sorted(value, key=str)}
    if isinstance(value, (list, tuple)):
        return [stable_value(item) for item in value]
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return {"$decimal": str(value)}
    if isinstance(value, bytes):
        return {"$bytes": base64.b64encode(value).decode("ascii")}
    if isinstance(value, float) and value != value:
        return {"$float": "nan"}
    return value


def digest_rows(rows: Iterator[dict[str, Any]], columns: tuple[str, ...]) -> tuple[int, str]:
    digest = hashlib.sha256()
    count = 0
    for row in rows:
        normalized = {column: stable_value(row.get(column)) for column in columns}
        encoded = json.dumps(normalized, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        digest.update(len(encoded).to_bytes(8, "big"))
        digest.update(encoded)
        count += 1
    return count, digest.hexdigest()


def table_count(db: psycopg.Connection, schema: str, table: str) -> int:
    return db.execute(sql.SQL("select count(*) as count from {}").format(quote_table(schema, table))).fetchone()["count"]


def insert_rows(target: psycopg.Connection, spec: TableSpec, rows: Iterator[dict[str, Any]]) -> int:
    query = sql.SQL("insert into {} ({}) values ({})").format(
        quote_table(spec.target_schema, spec.target_table),
        sql.SQL(",").join(sql.Identifier(name) for name in spec.columns),
        sql.SQL(",").join(sql.Placeholder() for _ in spec.columns),
    )
    batch: list[tuple[Any, ...]] = []
    total = 0
    with target.cursor() as cursor:
        for row in rows:
            values = []
            for name in spec.columns:
                value = row.get(name)
                if name in spec.jsonb_columns and value is not None:
                    value = Jsonb(value)
                values.append(value)
            batch.append(tuple(values))
            if len(batch) >= BATCH_SIZE:
                cursor.executemany(query, batch)
                total += len(batch)
                batch.clear()
        if batch:
            cursor.executemany(query, batch)
            total += len(batch)
    return total


def ownership_violations(db: psycopg.Connection, source: bool) -> dict[str, int]:
    auth_user_table = "auth.users" if source else "auth.app_users"
    checks = {
        "runs_owned_by_calculation_owner": """
          select count(*) from public.runs r
          join public.calculations c on c.id=r.calculation_id
          where r.user_id<>c.user_id
        """,
        "calculations_without_user": f"""
          select count(*) from public.calculations c
          left join {auth_user_table} u on u.id=c.user_id where u.id is null
        """,
        "runs_without_user": f"""
          select count(*) from public.runs r
          left join {auth_user_table} u on u.id=r.user_id where u.id is null
        """,
        "subscriptions_without_user": f"""
          select count(*) from public.subscriptions s
          left join {auth_user_table} u on u.id=s.user_id where u.id is null
        """,
        "checkout_leases_without_user": f"""
          select count(*) from public.checkout_requests c
          left join {auth_user_table} u on u.id=c.user_id where u.id is null
        """,
        "administrators_without_user": f"""
          select count(*) from public.app_administrators a
          left join {auth_user_table} u on u.id=a.user_id where u.id is null
        """,
        "uploads_without_owner": f"""
          select count(*) from public.model_uploads m
          left join {auth_user_table} u on u.id=m.uploaded_by where u.id is null
        """,
        "preparations_without_approver": f"""
          select count(*) from public.model_preparations p
          left join {auth_user_table} u on u.id=p.approved_by
          where p.approved_by is not null and u.id is null
        """,
        "identities_without_user": f"""
          select count(*) from auth.identities i
          left join auth.users u on u.id=i.user_id where u.id is null
        """ if source else """
          select count(*) from auth.auth_identities i
          left join auth.app_users u on u.id=i.user_id where u.id is null
        """,
    }
    return {name: db.execute(query).fetchone()["count"] for name, query in checks.items()}


def assert_clean_ownership(db: psycopg.Connection, source: bool) -> None:
    violations = ownership_violations(db, source)
    bad = {name: count for name, count in violations.items() if count}
    if bad:
        summary = ", ".join(f"{name}={count}" for name, count in bad.items())
        raise RuntimeError(f"Ownership validation failed: {summary}")


def recovery_issues(db: psycopg.Connection, source: bool) -> dict[str, int]:
    if source:
        source_columns = {
            row["column_name"] for row in db.execute(
                "select column_name from information_schema.columns where table_schema='auth' and table_name='users'"
            ).fetchall()
        }
        banned_column = "u.banned_until" if "banned_until" in source_columns else "null::timestamptz"
        deleted_column = "u.deleted_at" if "deleted_at" in source_columns else "null::timestamptz"
        anonymous_column = "coalesce(u.is_anonymous,false)" if "is_anonymous" in source_columns else "false"
        sso_column = "coalesce(u.is_sso_user,false)" if "is_sso_user" in source_columns else "false"
        users = """
          select u.id,
            case when nullif(u.email,'') is null then null else lower(normalize(btrim(u.email), NFKC)) end as email_normalized,
            u.email_confirmed_at as email_verified_at,
            {banned_column} as banned_until,
            {deleted_column} as deleted_at,
            {anonymous_column} as is_anonymous,
            {sso_column} as is_sso_user,
            exists(select 1 from auth.identities i where i.user_id=u.id and i.provider='google'
              and nullif(i.provider_id,'') is not null) as has_google_subject
          from auth.users u
        """.format(
            banned_column=banned_column,
            deleted_column=deleted_column,
            anonymous_column=anonymous_column,
            sso_column=sso_column,
        )
    else:
        users = """
          select u.id,u.email_normalized,u.email_verified_at,u.banned_until,u.deleted_at,u.is_anonymous,u.is_sso_user,
            exists(select 1 from auth.auth_identities i where i.user_id=u.id and i.provider='google'
              and nullif(i.subject,'') is not null) as has_google_subject
          from auth.app_users u
        """
    saved_missing = db.execute(f"""
      with users as ({users}), saved_owners as (
        select user_id from public.calculations
        union select user_id from public.runs
        union select user_id from public.subscriptions
        union select user_id from public.checkout_requests
      )
      select count(*) as count from saved_owners s join users u on u.id=s.user_id
      where not u.has_google_subject and (u.email_verified_at is null or u.email_normalized is null)
    """).fetchone()["count"]
    google_unverified = db.execute(f"""
      with users as ({users}), saved_owners as (
        select user_id from public.calculations
        union select user_id from public.runs
        union select user_id from public.subscriptions
        union select user_id from public.checkout_requests
      )
      select count(*) as count from saved_owners s join users u on u.id=s.user_id
      where u.has_google_subject and (u.email_verified_at is null or u.email_normalized is null)
    """).fetchone()["count"]
    ambiguous = db.execute(f"""
      with users as ({users}), ambiguous_emails as (
        select email_normalized from users where email_normalized is not null
        group by email_normalized having count(distinct id)>1
      ), affected as (
        select u.email_normalized,u.id from users u join ambiguous_emails a using(email_normalized)
        where not u.has_google_subject
      )
      select count(distinct email_normalized) as groups,count(distinct id) as accounts from affected
    """).fetchone()
    states = db.execute(f"""
      with users as ({users}), saved_owners as (
        select user_id from public.calculations
        union select user_id from public.runs
        union select user_id from public.subscriptions
        union select user_id from public.checkout_requests
      )
      select
        count(*) filter (where u.banned_until>now()) as actively_banned,
        count(*) filter (where u.deleted_at is not null) as deleted,
        count(*) filter (where u.is_anonymous) as anonymous,
        count(*) filter (where u.is_sso_user) as sso
      from saved_owners s join users u on u.id=s.user_id
    """).fetchone()
    return {
        "saved_owners_without_google_or_verified_email": int(saved_missing),
        "saved_owners_google_subject_without_verified_email": int(google_unverified),
        "ambiguous_normalized_email_groups_without_google_subject": int(ambiguous["groups"]),
        "ambiguous_normalized_email_accounts_without_google_subject": int(ambiguous["accounts"]),
        "actively_banned_saved_owners": int(states["actively_banned"]),
        "deleted_saved_owners": int(states["deleted"]),
        "anonymous_saved_owners": int(states["anonymous"]),
        "sso_saved_owners": int(states["sso"]),
    }


def compare_all(source: psycopg.Connection, target: psycopg.Connection) -> tuple[dict[str, tuple[int, int, bool]], bool]:
    results: dict[str, tuple[int, int, bool]] = {}
    matches = True
    for spec in SPECS:
        source_count, source_digest = digest_rows(source_rows(source, spec), spec.columns)
        target_count, target_digest = digest_rows(target_rows(target, spec), spec.columns)
        same = source_count == target_count and source_digest == target_digest
        results[spec.name] = (source_count, target_count, same)
        matches = matches and same
    return results, matches


def assert_empty_target(target: psycopg.Connection) -> None:
    not_empty = []
    for spec in SPECS:
        count = table_count(target, spec.target_schema, spec.target_table)
        if count:
            not_empty.append(f"{spec.name}={count}")
    for schema, table in TARGET_ONLY_EMPTY_TABLES:
        count = table_count(target, schema, table)
        if count:
            not_empty.append(f"{schema}.{table}={count}")
    for schema, table in TARGET_STORAGE_TABLES:
        count = table_count(target, schema, table)
        if count:
            not_empty.append(f"{schema}.{table}={count}")
    if not_empty:
        raise RuntimeError("Apply requires an empty target database: " + ", ".join(not_empty))


def validate_schema(target: psycopg.Connection) -> None:
    for spec in SPECS:
        columns = {
            row["column_name"] for row in target.execute(
                "select column_name from information_schema.columns where table_schema=%s and table_name=%s",
                (spec.target_schema, spec.target_table),
            ).fetchall()
        }
        missing = sorted(set(spec.columns) - columns)
        if missing:
            raise RuntimeError(f"Target schema is not ready for {spec.name}; missing columns: {', '.join(missing)}")
    for schema, table in TARGET_ONLY_EMPTY_TABLES:
        exists = target.execute(
            "select exists (select 1 from information_schema.tables where table_schema=%s and table_name=%s)",
            (schema, table),
        ).fetchone()["exists"]
        if not exists:
            raise RuntimeError(f"Target schema is missing {schema}.{table}; apply database migrations first.")
    for schema, table in TARGET_STORAGE_TABLES:
        exists = target.execute(
            "select exists (select 1 from information_schema.tables where table_schema=%s and table_name=%s)",
            (schema, table),
        ).fetchone()["exists"]
        if not exists:
            raise RuntimeError(f"Target schema is missing {schema}.{table}; apply database migrations first.")


def same_database(source: psycopg.Connection, target: psycopg.Connection) -> bool:
    source_info = source.info
    target_info = target.info
    return (
        source_info.dbname == target_info.dbname
        and source_info.host == target_info.host
        and source_info.port == target_info.port
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--apply", action="store_true",
        help="copy rows; requires --freeze-confirmed and an empty target database",
    )
    parser.add_argument(
        "--freeze-confirmed", action="store_true",
        help="confirm old web writes, workers, Stripe webhooks and checkout creation are all paused",
    )
    parser.add_argument(
        "--recovery-reviewed", action="store_true",
        help="confirm aggregate account-recovery findings were reviewed with manual support",
    )
    args = parser.parse_args()

    source_url = os.environ.get("SUPABASE_DATABASE_URL")
    target_url = os.environ.get("TARGET_DATABASE_URL")
    missing = [name for name, value in (("SUPABASE_DATABASE_URL", source_url), ("TARGET_DATABASE_URL", target_url)) if not value]
    if missing:
        print("Set " + " and ".join(missing) + "; connection values are never printed.", file=sys.stderr)
        return 2
    if args.apply and not args.freeze_confirmed:
        print(
            "Apply blocked: confirm that web writes, workers, Stripe webhooks and checkout creation are frozen with --freeze-confirmed.",
            file=sys.stderr,
        )
        return 2
    if source_url == target_url:
        print("Source and target must be different databases.", file=sys.stderr)
        return 2

    try:
        with psycopg.connect(source_url, row_factory=dict_row, prepare_threshold=None) as source:
            source.execute("set transaction isolation level repeatable read, read only")
            with psycopg.connect(target_url, row_factory=dict_row, prepare_threshold=None) as target:
                if same_database(source, target):
                    raise RuntimeError("Source and target resolve to the same database.")
                if not args.apply:
                    target.execute("set transaction isolation level repeatable read, read only")
                validate_schema(target)
                assert_clean_ownership(source, source=True)
                source_recovery = recovery_issues(source, source=True)
                if args.apply:
                    assert_empty_target(target)
                    if any(source_recovery.values()) and not args.recovery_reviewed:
                        raise RuntimeError(
                            "Account-recovery review required before apply; rerun with --recovery-reviewed after manual support."
                        )
                    copied: dict[str, int] = {}
                    for spec in SPECS:
                        copied[spec.name] = insert_rows(target, spec, source_rows(source, spec))
                    target.execute("set constraints all immediate")
                    assert_clean_ownership(target, source=False)
                    target_recovery = recovery_issues(target, source=False)
                    if target_recovery != source_recovery:
                        raise RuntimeError("Post-copy account-recovery aggregate mismatch.")
                    results, matches = compare_all(source, target)
                    if not matches:
                        failed = [name for name, (_, _, same) in results.items() if not same]
                        raise RuntimeError("Post-copy digest mismatch: " + ", ".join(failed))
                    target.commit()
                    for spec in SPECS:
                        src_count, dst_count, _ = results[spec.name]
                        print(f"verified {spec.name}: {src_count} -> {dst_count} rows")
                    for issue, count in source_recovery.items():
                        print(f"account recovery {issue}: {count}")
                    print("Data migration committed and verified. Storage object bytes are handled separately.")
                else:
                    assert_clean_ownership(target, source=False)
                    results, matches = compare_all(source, target)
                    for name, (src_count, dst_count, same) in results.items():
                        state = "match" if same else ("ready" if dst_count == 0 else "mismatch")
                        print(f"{state} {name}: source={src_count} target={dst_count}")
                    empty_target = all(dst_count == 0 for _, dst_count, _ in results.values()) and all(
                        table_count(target, schema, table) == 0 for schema, table in TARGET_ONLY_EMPTY_TABLES
                    )
                    if empty_target:
                        print("Dry-run complete: target is empty; source ownership checks passed.")
                    elif matches:
                        print("Dry-run complete: imported application rows match source counts and digests.")
                    else:
                        print("Dry-run found differences. No data was written.", file=sys.stderr)
                        return 1
                    for issue, count in source_recovery.items():
                        print(f"account recovery {issue}: {count}")
                    if any(source_recovery.values()):
                        print("Account-recovery review is required before apply; no identifiers or emails were printed.")
                    print("Stripe event IDs and checkout leases are included; storage object bytes are handled separately.")
    except RuntimeError as exc:
        print(f"Data migration failed: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:
        # Driver errors can contain SQL detail or a row value; print no raw text.
        code = getattr(exc, "sqlstate", None)
        suffix = f" (SQLSTATE {code})" if code else ""
        print(f"Data migration failed: database operation error{suffix}.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
