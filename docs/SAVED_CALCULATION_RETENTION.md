# Saved calculation deletion and retention

Migration 010 and the restricted daily cleanup connection are enabled in the
live application. The scheduler uses a dedicated login with the permissions
below, stored only as an encrypted Actions secret. Existing account preferences
remain unchanged; automatic deletion is off until an account owner opts in.
The [initial verification run](https://github.com/adamhfx/Whittaker-Geo/actions/runs/53054351611)
completed successfully without deleting data.

Saved calculations remain in an account until its owner deletes them by
default. The account settings page also offers an opt-in period in days,
months, or years. The age starts at the calculation's most recent save, so
editing and saving it restarts the period. Supported periods are 1–36,500 days,
1–1,200 months, or 1–100 years.

When an owner confirms a period that already has expired calculations, those
calculations are removed immediately. Later expirations are processed by the
daily cleanup. Deletion removes the saved calculation, its immutable run
history, its queued jobs, and export files that are directly referenced by an
owned run and have the expected account/run path. Unreferenced or malformed
private files are left untouched.

## Enable unattended cleanup

Apply `database/migrations/010_saved_calculation_retention.sql` after the
existing database migrations. The scheduled workflow uses GitHub Actions so it
does not depend on the free Render web service staying awake. After migration,
configure both of these in the repository's Actions settings:

- Repository variable `CALCULATION_RETENTION_CLEANUP_ENABLED` set to `true`.
- Secret `RETENTION_DATABASE_URL` containing the PostgreSQL connection string
  for a dedicated restricted login in the database with the migration applied.

The cleanup login needs CONNECT on the database, USAGE on `public`,
SELECT of only `user_id` and `enabled` on `public.calculation_retention`, and
EXECUTE on `public.cleanup_expired_calculations(uuid)`. It needs no direct access
to calculations, runs, jobs, private files, account details, or inner deletion
functions. Keep role administration, schema creation and RLS bypass disabled.
Use a verified TLS connection and store the connection only in the encrypted
Actions secret. The command requires this dedicated connection and does not
fall back to the application's broader `DATABASE_URL`.

The workflow runs from `main` daily at 05:17 UTC; manual dispatch from other
branches is skipped. It does not run while the variable is
disabled; if enabled without the secret, the run fails visibly so the schedule
cannot appear healthy while doing no cleanup. Cleanup is account-scoped and
processes each account in its own transaction. Because the run is daily, a
calculation may remain for up to about one additional day after its selected
age.

To run the same cleanup manually from a trusted environment with the database
connection available:

```sh
RETENTION_DATABASE_URL='postgresql://…' pnpm cleanup:calculations
```

The command reports aggregate counts only and does not print account IDs or
saved calculation contents.
