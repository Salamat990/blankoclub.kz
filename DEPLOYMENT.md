# BLANKO® (`blankoclubkz.com`) — Deployment & Operations Guide

> **Status note**: The domain `blankoclubkz.com` is configured in application templates only and is **not** purchased or connected automatically. Follow the steps below to deploy to production.

## 1. Local / Quick Start
```bash
cd blankoclubkz
export ADMIN_USERNAME="admin"
export ADMIN_PASSWORD="YourStrongPassword123!"
export SESSION_SECRET="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
python3 server.py
```
Open `http://localhost:8080` (Storefront) and `http://localhost:8080/admin` (Admin Panel).

## 2. Hosting & Production Mode
- Deploy using Docker (`docker build -t blanko . && docker run -d -p 8080:8080 --env-file .env -v blanko_data:/app/public/uploads blanko`) on any VPS (DigitalOcean, Hetzner, AWS EC2, Timeweb) or PaaS (Railway, Render, Fly.io).
- Place **Nginx** or **Caddy** in front of port `8080` for automatic Let's Encrypt HTTPS (`https://blankoclubkz.com`) and `Strict-Transport-Security`.

## 3. Connecting `blankoclubkz.com`
1. Purchase/manage `blankoclubkz.com` at your domain registrar.
2. Add DNS records pointing to your server IP:
   - `A` record: `@` -> `<YOUR_SERVER_IP>`
   - `CNAME` record: `www` -> `blankoclubkz.com`
3. Configure your reverse proxy (Caddy/Nginx) for `blankoclubkz.com` and `www.blankoclubkz.com` -> `127.0.0.1:8080`.

## 4. Database & Image Storage
- For single-node deployments, SQLite (`blanko.db` in WAL mode) is pre-configured and transactional. Back up `blanko.db` daily.
- For managed PostgreSQL, apply `db/schema_postgres.sql` (`psql "$DATABASE_URL" -f db/schema_postgres.sql`).
- Mount `/app/public/uploads` to persistent disk storage or configure Cloudflare R2 / AWS S3 (`S3_ENDPOINT`, `S3_BUCKET`, keys in `.env`) for media assets.

## 5. Creating the First Administrator Account
- Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` in `.env` **before** starting the server for the first time.
- The server hashes the password with PBKDF2-HMAC-SHA256 (200,000 iterations) and seeds the `admin_users` table automatically on first boot.


## 0. Бесплатный запуск на Render.com (Free Tier)
1. Создайте бесплатный репозиторий на **GitHub** и загрузите туда файлы из папки `blankoclubkz` (включая `render.yaml` и `Dockerfile`).
2. Зарегистрируйтесь на **render.com** через GitHub.
3. Нажмите **New + → Blueprint** и выберите ваш репозиторий с `render.yaml`.
4. Укажите `ADMIN_PASSWORD` (ваш надёжный пароль администратора) и при желании `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`.
5. Нажмите **Apply** — через ~2 минуты вы получите бесплатный рабочий адрес вида `https://blankoclubkz.onrender.com`.
