# Whittaker Geo deployment

This branch moves the Next.js application and the existing calculation engine to Render, with Neon PostgreSQL for accounts, saved projects, and private files. The existing public host is `https://whittakergeo.com`. Deploy this branch separately before moving the domain.

## Provision the replacement

1. Create a Neon project with an empty database. Keep a direct TLS connection string for migrations. The Render services use `DATABASE_URL` from their private environment settings. Use a TLS-verified connection to the database. Install the migration dependencies from `worker/requirements.txt`.
2. Apply the target schema with `python database/migrate_schema.py`, using the new database URL. The migration runner rejects the Supabase source. Use a disposable database for fixture testing and a separate empty database for the final copy.
3. Use `render.yaml` to stage the Node web service and Docker HTTP calculation engine. Deploy the same reviewed commit to both. Both use the same Neon database. Set the same random `CALC_ENGINE_SECRET` on the two services and set `CALC_ENGINE_URL` on the web service to the engine’s HTTPS origin. Preserve the existing live engine during staging.
4. Set `APP_URL` to the staging web service's HTTPS origin for tests. Set `AUTH_SESSION_SECRET` to at least 32 random bytes and use distinct staging and production values. Keep all secrets in Render's private environment settings. Use the same values across web instances within each environment.
5. In the existing Google Cloud OAuth web client, add the new authorized redirect URI for the staging origin and `https://whittakergeo.com/auth/google/callback` for production. Retain the old Supabase callback during migration. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` directly in Render. Check the Google OAuth publishing status so intended users can sign in.
6. Add `auth.whittakergeo.com` in Resend and verify it using the DNS records shown there. Add records only for the sending subdomain and leave the existing mail records alone. Turn off link and open tracking for this sender. Add a domain-scoped sending key as `RESEND_API_KEY` in Render and set `AUTH_EMAIL_FROM` to `Whittaker Geo <signin@auth.whittakergeo.com>`. Test with an address that can receive mail outside the sender account.

Free Render services can take time to wake up. Saved exports already run on demand through the HTTP engine, so the separate background worker can remain off. Keep `BILLING_ENABLED=false` unless Stripe has been configured and approved. Enable `SAVED_RUNS_ENABLED` after the engine and export workflow pass staging checks.

## Copy and verify existing records

1. On the migration workstation, supply `SUPABASE_DATABASE_URL` for the original project and `TARGET_DATABASE_URL` for the empty Neon destination. Keep these out of logs, source control, and shell history. Use the private, read-only source connection during inventory when available.
2. Run `python database/migrate_data.py` without `--apply` for the source/target inventory. Review ownership mismatches and account recovery exceptions before copying. The copy retains UUIDs, Google subject IDs, verified email records, saved inputs, results, jobs, model versions, review records, administrator roles, and subscription history. If the inventory flags account recovery cases, verify them privately before supplying `--recovery-reviewed`.
3. Freeze writes on the old web app, including new sign-ins/sign-ups and Stripe webhook writes. Stop any worker writing to the old database, drain in-flight evaluation and preparation jobs, and let pending Stripe webhook deliveries retry. Keep the public site in maintenance until the final verification completes.
4. Run `python database/migrate_data.py --apply --freeze-confirmed` into the empty target. Set `DATABASE_URL` to that target and provide the original `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` only to the workstation running the file transfer. Run `python scripts/migrate_private_storage.py`, then run it with `--apply`. Keep source writes frozen throughout both copies. Confirm all private file checksums and account/data digests match before changing traffic.
5. Test with existing Google and email accounts against an isolated staging copy first. Confirm they receive the same account UUID, see their expected calculations and immutable run history, and can download their own exports. Confirm another account receives 404 for a known project or export it does not own. Verify session revocation, single-use email links, and the approved model's baseline and saved XLSX workflow.

Sessions and pending links from the old service are not imported. Users sign in again with their existing account. If a legacy account cannot be matched safely, keep its records attached to its original UUID and verify the account before resolving the match.

## Switch the domain

Add the custom domain to the new Render service and follow the Render verification instructions for Cloudflare DNS. Record the current Worker custom-domain mapping and DNS settings so they can be restored. Keep the old app isolated from writes while switching traffic. With `APP_URL=https://whittakergeo.com`, verify HTTPS, the Google callback, email-link delivery, project lists and export downloads on the public domain. Keep the original database and files as a rollback snapshot. If the cutover fails before accepting target writes, restore the previous domain mapping and reopen source writes. After target writes begin, freeze the new app and reconcile those writes before any rollback to avoid discarding user changes.

The branch does not use the old Cloudflare automatic deploy workflow or legacy engine deploy-hook secrets. Configure any new Render deploy hooks only after the new services pass acceptance.

## Model releases and billing

The private workbook, manifests, and numerical approval records stay outside Git. See [model runtime and review](MODEL_RUNTIME.md) for the release process, including the previously accepted Excel parity limitation. The registration script uses the destination `DATABASE_URL`, verifies the workbook checksum, and registers an immutable candidate. A deployment does not approve a workbook release or advance the active model.

After applying migration `009`, grant the verified owner calculation access by setting `public.app_administrators.calculation_access` to `true` on their existing administrator account. Use the account UUID in the destination database. The grant lasts while that verified account holds the administrator role and does not create a billing subscription.

Stripe retains its existing customer and event IDs. Before enabling checkout, verify webhook signatures, review the tested CAD prices, and test checkout, cancellation, expiry, and post-expiry downloads. Production Stripe events use `https://whittakergeo.com/api/billing/webhook`.

## References

- [Render custom domains](https://render.com/docs/custom-domains) and [Cloudflare DNS setup](https://render.com/docs/configure-cloudflare-dns)
- [Google web OAuth client setup](https://developers.google.com/identity/protocols/oauth2/web-server)
- [Resend domain verification](https://resend.com/docs/dashboard/domains/introduction)
