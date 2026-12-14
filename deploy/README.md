# Production server provisioning

Versioned, idempotent provisioning for the production VPS (fresh Ubuntu 24.04).
Everything the host needs beyond the base image lives under `deploy/` so the
server can be rebuilt from scratch and re-converged at any time.

## Prerequisites

- A fresh Ubuntu 24.04 host (e.g. an OVH VPS reinstall).
- SSH access as the bootstrap user (`ubuntu`), with the public key injected at
  reinstall time. The bootstrap account has passwordless sudo.
- A clone of this repository on the host.
- Your SSH public key(s) in a local file (one per line).

## Run

```bash
git clone https://github.com/NaferJ/luisardito-shop-backend.git
cd luisardito-shop-backend
sudo ./deploy/provision-server.sh --authorized-keys /path/to/your_keys.pub
```

Options:

- `--admin-user NAME` — admin account to create (default `naferj`).
- `--bootstrap-user NAME` — bootstrap user kept in sshd `AllowUsers` so your
  session survives provisioning (default `ubuntu`).
- `--authorized-keys FILE` — required on first run; must contain at least one
  valid SSH public key.
- `--lock-bootstrap-user NAME` — separate invocation that runs only the
  bootstrap-lock stage (see below).

The script is safe to re-run: every stage applies its configuration and then
verifies it, printing `[stage] <name> OK`. A second run changes nothing.

## What it does

1. **base** — UTC timezone, full package upgrade, unattended security upgrades
   (reboot window 09:30 UTC), fail2ban, ufw, nginx, Docker CE prerequisites.
2. **admin-user** — creates the admin account (sudo + docker groups,
   NOPASSWD sudo, key-only `authorized_keys`).
3. **sshd** — hardening drop-in in `/etc/ssh/sshd_config.d/` (pubkey only, no
   root login, `AllowUsers` = admin + bootstrap user).
4. **fail2ban** — sshd jail (5 retries / 10 min / 1 h ban).
5. **journald** — 500 MB log cap.
6. **swap** — 2 GB `/swapfile`, `vm.swappiness=10`.
7. **docker** — official Docker CE repo, json-file log rotation, live-restore.
8. **firewall** — ufw default-deny; SSH open; 80/443 restricted to Cloudflare
   IP ranges; DOCKER-USER rules in `/etc/ufw/after{,6}.rules` so published
   container ports are unreachable directly; weekly Cloudflare range refresh.
9. **platform** — `~/platform`, `~/apps`, `ingress-net` network, clones this
   repo into `~/apps/luisardito-shop-backend`.
10. **nginx** — versioned `nginx.conf`, TLS params, site configs. Site configs
    are only enabled once the Cloudflare Origin certificate exists.
11. **docker-cleanup** — daily 04:30 UTC image/build-cache prune (no volumes).
12. **beszel** — loopback-only monitoring hub + agent skeleton.
13. **umami** — self-hosted analytics (Postgres-backed) on loopback 3011,
    weekly pg_dump backups, dashboard at `stats.naferj.com`.

## Manual steps after provisioning

These cannot be automated (they need secrets or a browser):

1. **Cloudflare Origin CA certificate** — generate it in the Cloudflare
   dashboard (SSL/TLS → Origin Server) for `luisardito.com` +
   `*.luisardito.com`, then install:

   ```bash
   sudo install -d -m 0755 /etc/ssl/cloudflare
   sudo install -m 0644 origin.pem /etc/ssl/cloudflare/origin.pem
   sudo install -m 0600 origin.key /etc/ssl/cloudflare/origin.key   # root:root
   ```

   Re-run `sudo ./deploy/provision-server.sh --authorized-keys <file>` to
   enable the site configs (or they stay disabled and nginx serves only the
   catch-all vhost).

2. **Cloudflare Origin CA certificate for naferj.com** — a separate cert for
   the naferj.com zone covering `naferj.com` + `*.naferj.com` (the portfolio
   and `stats.naferj.com` vhosts). Install it under its own directory:

   ```bash
   sudo install -d -m 0755 /etc/ssl/cloudflare/naferj.com
   sudo install -m 0644 origin.pem /etc/ssl/cloudflare/naferj.com/origin.pem
   sudo install -m 0600 origin.key /etc/ssl/cloudflare/naferj.com/origin.key   # root:root
   ```

   Re-run provisioning to enable the naferj.com site configs.

3. **Lock the bootstrap account** — after confirming SSH access as the admin
   user works:

   ```bash
   sudo ./deploy/provision-server.sh --admin-user naferj \
     --lock-bootstrap-user ubuntu
   ```

   This removes the bootstrap user's `authorized_keys` and locks its password;
   the account itself is kept.

4. **Beszel agent credentials** — the hub runs on `127.0.0.1:8090` (reach it
   via SSH tunnel). In the hub UI: create a token under Settings → Tokens,
   then add the system with Host / IP `/beszel_socket/beszel.sock`. Copy the
   public key shown into `KEY=` and the token into `TOKEN=` in
   `~/platform/beszel/.env`, then re-run provisioning (or
   `docker compose --project-directory ~/platform/beszel up -d`).

5. **Umami first login** — the dashboard is at `https://stats.naferj.com`
   (provisioning generated `APP_SECRET`/`POSTGRES_PASSWORD` in
   `~/platform/umami/.env` on first run). Back that `.env` up to the password
   manager, then log in with the default `admin`/`umami` credentials and
   change the password immediately.

## Loopback port registry

Every Docker-published port on the host binds to `127.0.0.1` only; nginx is
the sole public entrypoint (80/443 restricted to Cloudflare ranges).

| Port | Service                                             | Published by                                                        |
| ---- | --------------------------------------------------- | ------------------------------------------------------------------- |
| 3001 | luisardito-shop-backend API                         | `docker-compose.prod.yml` (`api`)                                   |
| 3002 | luisardito-shop-frontend                            | luisardito-shop-frontend repo deploy (`~/apps/luisardito-frontend`) |
| 3307 | MySQL 8.0 (loopback only, for SSH-tunnel DB access) | `docker-compose.prod.yml` (`db`)                                    |
| 8090 | Beszel hub                                          | `deploy/platform/beszel/compose.yml`                                |
| 3010 | naferj-portfolio                                    | naferj-portfolio repo deploy (`~/apps/naferj-portfolio`)            |
| 3011 | Umami analytics                                     | `deploy/platform/umami/compose.yml`                                 |

Redis publishes no port in production (compose network only). The dev-only
ports in `docker-compose.override.yml` (3307/6379/3001) are for local
development and do not apply on the VPS.

## Cloudflare range refresh

`/usr/local/sbin/update-cloudflare-ranges` runs weekly via
`update-cloudflare-ranges.timer`. To run it manually:

```bash
sudo systemctl start update-cloudflare-ranges.service
journalctl -u update-cloudflare-ranges.service -n 50
```

It fetches Cloudflare's published v4/v6 ranges, reconciles the ufw 80/443
rules (comment `cloudflare`), and rewrites
`/etc/nginx/conf.d/cloudflare-realip.conf`. It validates the lists before
applying anything: fewer than 10 v4 or 5 v6 CIDRs aborts without changes.

## Deploys

Production deploys are driven by `.github/workflows/prod-cd.yml`, which SSHes
in as the admin user and runs `docker compose` in `~/apps/luisardito-shop-backend`.
The `workflow_dispatch` `stage` input supports `data-only` (writes `.env`,
starts only `db` + `redis`) for the rebuild window below.

## Rebuild window

Operational runbook for the production rebuild. Everything here was rehearsed
on throwaway VMs; follow the order, do not improvise. Estimated window: 60-90
minutes of downtime.

### Before the window (days ahead, no downtime)

1. **Full dump verified.** Take a full database dump and verify the restore
   into a local MySQL 8.4 container. Routine backups include
   `kick_webhook_events` so webhook idempotency keys survive a restore. Row
   counts per table must match production exactly, and migrations must be a
   no-op (36 entries in `SequelizeMeta`). Store the `.sql.gz` locally, never
   commit it. Record the sha256.
2. **Cloudflare Origin CA certificate.** In the Cloudflare dashboard
   (SSL/TLS -> Origin Server -> Create Certificate), generate a cert for the
   zone's hostnames, 15-year validity. Store `origin.pem` / `origin.key`
   locally next to the dump. The edge SSL mode stays "Full (strict)"; HTTP
   already 301s to HTTPS at the edge, so nothing else changes there.
3. **Secrets inventory.** Confirm every value the CD workflow writes into the
   production `.env` exists in GitHub secrets (see `prod-cd.yml`). Rotate
   anything that may have leaked from the compromised disk: JWT secret, DB
   passwords, Kick client secret, Discord token, Cloudinary keys. Rotation of
   Kick/Discord/Cloudinary happens in their dashboards before the window.
4. **Beszel enrollment.** Have the hub's agent KEY and TOKEN ready to paste
   into `platform/beszel/.env` after provisioning.
5. **This branch merged.** The rebuild runs from `main`.

### The window (downtime starts)

1. Announce downtime in the community channels.
2. **Final dump.** Take one last full dump and confirm its sha256 size is
   plausible. This is the copy you will restore.
3. **Reinstall the VPS** from the OVH panel: Ubuntu 24.04, inject your SSH
   public key for the bootstrap user `ubuntu`. Confirm with the user before
   clicking reinstall — this is the point of no return.
4. SSH in as `ubuntu`, clone this repo, run provisioning:
   ```bash
   sudo ./deploy/provision-server.sh --authorized-keys ~/.ssh/authorized_keys
   ```
   All 13 stages must print `[stage] <name> OK`.
5. Install the Origin cert:
   ```bash
   sudo install -m 0644 origin.pem /etc/ssl/cloudflare/origin.pem
   sudo install -m 0600 origin.key /etc/ssl/cloudflare/origin.key
   ```
   Re-run the provisioning script so the nginx TLS sites activate, then
   `sudo nginx -t && sudo systemctl reload nginx`.
6. Verify the firewall from outside before continuing: direct-to-IP HTTP/HTTPS
   must time out (only Cloudflare ranges may connect), SSH must work.
7. Confirm you can log in as the admin user in a **new** session, then lock
   the bootstrap account:
   ```bash
   sudo ./deploy/provision-server.sh --lock-bootstrap-user ubuntu
   ```
8. **Restore the data** using the CD workflow's `stage: data-only` dispatch:
   copy the dump to the host, restore into the fresh MySQL 8.4 volume, run
   migrations. Verify table row counts against the pre-window record.
9. **Bring up the stack** with the normal `prod-cd.yml` deploy (full stage).
   Verify through Cloudflare: HTTPS 200 on the site, `/api/` responses,
   webhook ingestion flowing.
10. Fill in `platform/beszel/.env` (KEY and TOKEN), re-run provisioning so
    the agent starts, confirm the host appears in the Beszel hub.

### Abort criteria

If step 4 fails in a way the rehearsal never produced, or step 8's row counts
mismatch, stop. The worst case is a second reinstall — the data is safe in
the verified local dumps, and downtime is the only cost.

### After the window

- Rotate any remaining credentials that existed on the old disk.
- Confirm unattended-upgrades, fail2ban, the cleanup timer, and the
  Cloudflare ranges timer are all active.
- Post the outcome and timings to the rebuild tracking issue.
