"""Apply the reviewed Render Postgres schema migrations with immutable checksums."""

from __future__ import annotations

import hashlib
import os
import re
import sys
from pathlib import Path

import psycopg


ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "database" / "migrations"
def migration_body(text: str) -> str:
    """Remove the SQL Editor transaction wrapper so psycopg owns rollback."""
    body = re.sub(r"^\s*begin\s*;", "", text, count=1, flags=re.IGNORECASE)
    body = re.sub(r";\s*commit\s*;\s*$", ";", body, count=1, flags=re.IGNORECASE)
    return body


def main() -> int:
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        print("Set DATABASE_URL to the managed target Postgres database.", file=sys.stderr)
        return 2

    try:
        with psycopg.connect(database_url, autocommit=True) as db:
            # Refuse the Supabase source project by its auth schema marker.
            is_supabase = db.execute(
                "select exists (select 1 from information_schema.tables "
                "where table_schema='auth' and table_name='users')"
            ).fetchone()[0]
            if is_supabase:
                print("Refusing to apply Render migrations to a database with auth.users.", file=sys.stderr)
                return 2

            db.execute("create schema if not exists database_internal")
            db.execute(
                "create table if not exists database_internal.migrations "
                "(name text primary key, sha256 text not null, applied_at timestamptz not null default now())"
            )

            for path in sorted(MIGRATIONS.glob("*.sql")):
                text = path.read_text(encoding="utf-8")
                digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
                prior = db.execute(
                    "select sha256 from database_internal.migrations where name=%s",
                    (path.name,),
                ).fetchone()
                if prior:
                    if prior[0] != digest:
                        raise RuntimeError(f"Applied migration changed: {path.name}")
                    continue

                with db.transaction():
                    db.execute(migration_body(text), prepare=False)
                    db.execute(
                        "insert into database_internal.migrations(name,sha256) values(%s,%s)",
                        (path.name, digest),
                    )
                print(f"Applied {path.name}")
    except RuntimeError as exc:
        print(f"Migration failed: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:
        # Driver errors can contain server detail; show only a safe SQLSTATE.
        code = getattr(exc, "sqlstate", None)
        suffix = f" (SQLSTATE {code})" if code else ""
        print(f"Migration failed: database operation error{suffix}.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
