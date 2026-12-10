# Run ScanVista on a VPS (cloud stage)

Same Docker images as the laptop, plus Caddy for automatic HTTPS and an off-site backup copy.

## What you need
- A VPS: Ubuntu 24.04, 2 vCPU, 4 GB RAM, 80 GB disk, in Mumbai or Singapore (Hetzner, DigitalOcean,
  AWS Lightsail …, roughly ₹500–1,000/month). **This is a paid service: agree on it before ordering.**
- A domain name; create an **A record** `scanvista.example.com → <VPS IP>`.
- Optional, for off-site backups: a Backblaze B2 / S3 bucket (also paid, usually a few rupees per GB).

## Install
```bash
# as root on the VPS
apt update && apt -y upgrade
curl -fsSL https://get.docker.com | sh
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw enable

git clone <your repo> /opt/scanvista && cd /opt/scanvista
cp .env.example .env && nano .env
```
Set in `.env`:
```
APP_URL=https://scanvista.example.com
DOMAIN=scanvista.example.com
APP_BIND=127.0.0.1                  # only Caddy can reach the app
BETTER_AUTH_SECRET=<long random>    # openssl rand -base64 32
POSTGRES_PASSWORD=<strong>
ADMIN_EMAIL=... ADMIN_PASSWORD=... ORG_NAME=...
SEED_DEMO_DEVICE=false
BACKUP_KEEP_DAILY=14
BACKUP_KEEP_WEEKLY=8
RCLONE_REMOTE=                      # set after the next step, e.g. b2crypt:scanvista-backups
```
Start:
```bash
docker compose --profile cloud up -d --build
docker compose --profile cloud logs -f app      # migrations, "created organisation ... and admin ..."
```
Open `https://scanvista.example.com`; Caddy gets the certificate on the first request.

## Off-site backups (encrypted)
```bash
docker compose --profile cloud run --rm --entrypoint rclone offsite config
```
Create a remote for the bucket (e.g. `b2`), then a **crypt** remote on top of it (e.g. `b2crypt`, remote
`b2:my-bucket/scanvista`, and a password you keep safely elsewhere). Put `RCLONE_REMOTE=b2crypt:` in `.env`, then
`docker compose --profile cloud up -d offsite`. After every nightly backup the `backups` folder is mirrored there
(14 daily + 8 weekly). Check with `docker compose --profile cloud logs offsite`.

Test a restore now and then (see [deploy-local-windows.md](deploy-local-windows.md#backups); same commands
with `--profile cloud`).

## Monitoring
Add a free UptimeRobot (or similar) HTTP check on `https://scanvista.example.com/api/health` (expects 200 and
`"status":"ok"`).

## Updating
```bash
cd /opt/scanvista && git pull
docker compose --profile cloud up -d --build     # migrations run on start
```

## Connect loggers
In the app: create the site and device, then an API key; in each laptop's `logger_config.json` set
`"platform_url": "https://scanvista.example.com"` and the key. See [logger-setup.md](logger-setup.md).
Moving from a laptop install: [migrate-local-to-cloud.md](migrate-local-to-cloud.md).
