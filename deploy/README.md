# One-host testnet deployment

These are templates, not a running service. Use a single always-on Linux VM with systemd,
Node 24 LTS at `/usr/bin/node`, a dedicated local persistent disk, and one HTTPS proxy.
For boxd, use a separately attached disk rather than the disposable release directory.
Do not use an ephemeral filesystem, a network share or multiple replicas. The background
scanner needs outbound HTTPS to Stellar testnet even when nobody has the app open.

## Before opening access

1. Obtain approval for the host, ongoing costs, hostname and publication. Disable auto-suspend
   and auto-hibernate. Do not set an automatic deletion deadline. Mount the data disk at
   `/var/lib/matchline` and verify it is a mount point after reboot. The units require it.
2. Create an unprivileged `matchline` user and group. Give that user private writable storage
   at `/var/lib/matchline` and `/var/backups/matchline` (mode `0700`). Keep backups on a
   separate filesystem from the database. Do not make either directory web-accessible.
3. Transfer only a reviewed `git archive` of the committed release, **not the working directory**.
   Extract under a new versioned directory in `/opt/matchline`, run
   `npm ci --omit=dev --ignore-scripts` there, and point `/opt/matchline/current` at that
   release. Keep code read-only to the service. Never upload developer databases, `.local`,
   private handoff files, wallet configuration or credentials.
4. Set `/etc/matchline.env` to the following values with the actual bare HTTPS origin.
   Do not include a trailing slash, path, `export`, seed or wallet configuration.

   ```dotenv
   APP_ORIGIN=https://invoices.example.org
   PORT=4175
   DATABASE_PATH=/var/lib/matchline/merchants.sqlite
   ```

5. From the release directory as `matchline`, export `DATABASE_PATH` exactly as above.
   On **first installation only**, run `npm run db -- init`. It refuses to overwrite a file.
   On every release run `npm run db -- check`. A missing or invalid database prevents
   hosted startup; investigate the mount rather than initializing a replacement.
6. Install the three unit files in `/etc/systemd/system`. Run `systemd-analyze verify`
   on the installed units, reload systemd, then enable and start `matchline.service` and
   `matchline-backup.timer`. Verify the next timer run and test one snapshot manually.
   Check `curl -fsS -H 'Host: invoices.example.org' http://127.0.0.1:4175/healthz` on the host.
   This checks HTTP and database readability, **not** Stellar finality or disk capacity.
7. Terminate TLS at the proxy. Preserve the original `Host` and `Origin`, redirect HTTP to
   HTTPS, disable caching and redact checkout paths, cookies and request bodies from logs.
   Forward only to the loopback listener. With boxd, confirm default proxy reachability to
   loopback and the forwarded host before sharing the URL. Do not publish a raw port.
   The app ignores forwarded IP headers; a proxy shares the 60 sign-in attempts/minute
   network budget. Apply per-client limits at the edge.
8. Verify `/healthz` over HTTPS and the public landing page. With approved test accounts,
   confirm a secure session survives a restart, a checkout URL uses the correct host, and
   another browser sees only its invoice. Use fictitious data. No wallet, signing or
   transaction is required to inspect existing receipts. New ledger writes require approval.

## Backups and recovery

`npm run db -- backup /var/backups/matchline` takes a consistent online snapshot with
SQLite's backup API. It expires sessions **in the copy only**, checks integrity and foreign
keys, then publishes a unique file without overwriting existing files. The snapshot contains
confidential customer data, checkout tokens and password verifiers. Restrict access and
transfer it to encrypted off-host storage. The timer makes local copies only; configure
off-host retention and monitor free space, timer failures and snapshot age before launch.
There is no automatic deletion. A daily snapshot alone can lose up to a day of work.

Practice recovery with an isolated copy. Check it with `DATABASE_PATH=/absolute/path/to/copy.sqlite
npm run db -- check`. For an approved recovery, stop the service, preserve the old database
and any sidecars, and put the verified snapshot at a **new** private file path on the mounted
disk. Set `DATABASE_PATH` to that path, restart and check readiness, workspace totals and
receipts. Sign in again. Compare the recovery point with the last issued invoices; any
invoice created after the snapshot must be investigated separately. RPC replay cannot
reconstruct missing clients, checkout links or invoice mappings. If testnet history has
expired or reset, do not clear checkpoints or present stale totals as confirmed.
