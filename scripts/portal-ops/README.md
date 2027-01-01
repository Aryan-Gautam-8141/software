# Portal Ops Scripts (reference copies — read before running)

Imported 2026-12-30 from `devrana778410-arch/vandetrack-portal@5844f37` during the
portal → software transfer (see `docs/07-PORTAL-TO-SOFTWARE-INTEGRATION.md`).

These scripts were written for the portal's **single-container Docker + SQLite** deployment
(`/opt/vandetrack-portal`, `/opt/vandetrack.env`, volume `vandetrack_data`, ports
3000/5023/8501/8505/8600-8605/8611/8787/8800/9031-9032/9999). This repo deploys via
`infra/docker-compose.yml` (Postgres/Traccar/Caddy) instead.

**Do not run these verbatim against this repo's stack.** Adapt the concepts:

- `deploy-with-rollback.sh` → health-gated deploy: build candidate while live runs,
  back up data, swap, verify `/api/health`, auto-rollback on failure.
- `vps-health-watchdog.sh` + `install-health-watchdog.sh` → watchdog that alerts/restarts
  when health endpoints or GPS listeners go silent.
- `setup-https-caddy.sh` → reference for Caddy HTTPS wiring (this repo: `infra/Caddyfile`).
- `fix-ubuntu-vnc-tty1.sh` → one-time Ubuntu 24.04 KVM fix for the QEMU/noVNC
  `iterate_tty_write` console freeze. Safe to run as-is on that exact VPS image; reboot required.

Secrets must stay outside git (`/opt/*.env`, `chmod 600`) — same rule as this repo's `.env.example`.
