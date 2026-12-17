#!/usr/bin/env python3
"""
BLANKO® (BLANKO CLUB KZ) — Full-Stack E-Commerce Server
Zero-dependency Python 3 + SQLite server with transactional orders,
server-side price/availability validation, PBKDF2 + HMAC-SHA256 admin auth,
multipart image uploads, and live KZT/USD exchange-rate support.
"""

import base64
import email.parser
import email.policy
import hashlib
import hmac
import http.cookies
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DIR = os.path.join(BASE_DIR, "public")
UPLOADS_DIR = os.path.join(PUBLIC_DIR, "uploads")
DB_PATH = os.environ.get("BLANKO_DB_PATH", os.path.join(BASE_DIR, "blanko.db"))
DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
try:
    import psycopg2
    import psycopg2.extras
except ImportError:
    psycopg2 = None
SECRET_FILE = os.path.join(BASE_DIR, ".secret_key")

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8080"))

ADMIN_DEFAULT_USER = os.environ.get("ADMIN_USERNAME", "admin")
ADMIN_DEFAULT_PASS = os.environ.get("ADMIN_PASSWORD", "BlankoAdmin2026!")

DEFAULT_PACKAGING_OPTIONS = [
    {"code": "standard", "name_ru": "Стандарт", "name_kz": "Стандарт", "name_en": "Standard", "price_kzt": 0, "image_url": "", "in_stock": True},
    {"code": "bag", "name_ru": "Фирменный пакет", "name_kz": "Фирмалық пакет", "name_en": "Branded Bag", "price_kzt": 1500, "image_url": "/uploads/pkg-bag.jpg", "in_stock": True},
    {"code": "box_bag", "name_ru": "Коробка + пакет BLANKO®", "name_kz": "Қорап + пакет BLANKO®", "name_en": "Box + Bag BLANKO®", "price_kzt": 3500, "image_url": "/uploads/pkg-box-bag.jpg", "in_stock": True},
]


def get_packaging_options(settings: dict[str, str]) -> list[dict]:
    raw = settings.get("packaging_options", "")
    if raw:
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list) and len(parsed) > 0:
                return parsed
        except Exception:
            pass
    return [dict(x) for x in DEFAULT_PACKAGING_OPTIONS]


DEFAULT_LOOKBOOK_ITEMS = [
    {"url": "/uploads/hero-editorial.jpg", "label": "01 · ALMATY ARCHIVE", "href": "/shop"},
    {"url": "/uploads/travis-hoodie.jpg", "label": "02 · HEAVYWEIGHT FLEECE", "href": "/shop"},
    {"url": "/uploads/drake-calendar.jpg", "label": "03 · PRINT & OBJECTS", "href": "/shop"},
    {"url": "/uploads/kanye-tee.jpg", "label": "04 · SOUND & CULTURE", "href": "/shop"},
]

DEFAULT_SIZE_GUIDE_ROWS = [
    {"size": "S", "chest": "58", "length": "69", "sleeve": "60", "fit": "165–173 / 55–65"},
    {"size": "M", "chest": "61", "length": "72", "sleeve": "62", "fit": "172–180 / 65–75"},
    {"size": "L", "chest": "64", "length": "75", "sleeve": "64", "fit": "178–186 / 75–88"},
    {"size": "XL", "chest": "67", "length": "78", "sleeve": "66", "fit": "184–195 / 86–102"},
]


def get_lookbook_items(settings: dict[str, str]) -> list[dict]:
    raw = settings.get("lookbook_items", "")
    if raw:
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list) and len(parsed) > 0:
                return parsed
        except Exception:
            pass
    return [dict(x) for x in DEFAULT_LOOKBOOK_ITEMS]


def get_size_guide_rows(settings: dict[str, str]) -> list[dict]:
    raw = settings.get("size_guide_rows", "")
    if raw:
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list) and len(parsed) > 0:
                return parsed
        except Exception:
            pass
    return [dict(x) for x in DEFAULT_SIZE_GUIDE_ROWS]

PACKAGING_LABELS_RU = {
    "standard": "Стандартная упаковка",
    "bag": "Фирменный пакет BLANKO®",
    "box_bag": "Коробка + пакет BLANKO®",
}


def normalize_packaging(val: str) -> str:
    v = (val or "").strip().lower()
    return v if v in PACKAGING_LABELS_RU else "standard"

ORDER_STATUSES = [
    "NEW",
    "PENDING PAYMENT",
    "PAID",
    "PROCESSING",
    "SHIPPED",
    "COMPLETED",
    "CANCELLED",
]

# Simple in-memory IP rate limiter for spam protection
_RATE_LIMIT_BUCKETS: dict[str, list[float]] = {}


def get_session_secret() -> bytes:
    env_secret = os.environ.get("SESSION_SECRET")
    if env_secret:
        return env_secret.encode("utf-8")
    if os.path.exists(SECRET_FILE):
        with open(SECRET_FILE, "rb") as f:
            return f.read().strip()
    key = secrets.token_hex(32).encode("utf-8")
    with open(SECRET_FILE, "wb") as f:
        f.write(key)
    os.chmod(SECRET_FILE, 0o600)
    return key


SESSION_SECRET = get_session_secret()


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def hash_password(password: str, salt: str | None = None) -> tuple[str, str]:
    if salt is None:
        salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 200_000)
    return dk.hex(), salt


def verify_password(password: str, expected_hash: str, salt: str) -> bool:
    dk, _ = hash_password(password, salt)
    return hmac.compare_digest(dk, expected_hash)


def sign_token(payload: dict) -> str:
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    import base64
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(SESSION_SECRET, b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def verify_token(token: str) -> dict | None:
    if not token or "." not in token:
        return None
    try:
        b64, sig = token.rsplit(".", 1)
        expected = hmac.new(SESSION_SECRET, b64.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        import base64
        padded = b64 + "=" * (-len(b64) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
        if data.get("exp", 0) < time.time():
            return None
        return data
    except Exception:
        return None


def slugify(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9\s-]", "", text.lower()).strip()
    s = re.sub(r"[\s_-]+", "-", s)
    return s or f"item-{secrets.token_hex(3)}"


def sanitize_text(val: str, max_len: int = 2000) -> str:
    if not isinstance(val, str):
        return ""
    return val.strip()[:max_len]


def check_rate_limit(ip: str, bucket: str, max_reqs: int = 10, window_sec: int = 60) -> bool:
    key = f"{bucket}:{ip}"
    now = time.time()
    timestamps = [t for t in _RATE_LIMIT_BUCKETS.get(key, []) if now - t < window_sec]
    if len(timestamps) >= max_reqs:
        _RATE_LIMIT_BUCKETS[key] = timestamps
        return False
    timestamps.append(now)
    _RATE_LIMIT_BUCKETS[key] = timestamps
    return True


class PgCursorWrapper:
    def __init__(self, cur, lastrowid=None):
        self._cur = cur
        self.lastrowid = lastrowid

    def fetchone(self):
        return self._cur.fetchone()

    def fetchall(self):
        return self._cur.fetchall()


class PgConnWrapper:
    def __init__(self, pg_conn):
        self._conn = pg_conn
        self._conn.autocommit = True

    def _translate_sql(self, sql: str) -> str:
        s = sql.strip()
        up = s.upper()
        if up.startswith("BEGIN IMMEDIATE") or up == "BEGIN":
            return "BEGIN"
        if up.startswith("INSERT OR IGNORE INTO STORE_SETTINGS"):
            s = re.sub(r"INSERT\s+OR\s+IGNORE\s+INTO", "INSERT INTO", s, flags=re.IGNORECASE)
            s = s.rstrip(";") + " ON CONFLICT (key) DO NOTHING"
        elif up.startswith("INSERT OR REPLACE INTO STORE_SETTINGS"):
            s = re.sub(r"INSERT\s+OR\s+REPLACE\s+INTO", "INSERT INTO", s, flags=re.IGNORECASE)
            s = s.rstrip(";") + " ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at"
        elif up.startswith("INSERT OR REPLACE INTO MEDIA_FILES"):
            s = re.sub(r"INSERT\s+OR\s+REPLACE\s+INTO", "INSERT INTO", s, flags=re.IGNORECASE)
            s = s.rstrip(";") + " ON CONFLICT (filename) DO UPDATE SET content_type = EXCLUDED.content_type, data_b64 = EXCLUDED.data_b64, created_at = EXCLUDED.created_at"
        return s.replace("?", "%s")

    def execute(self, sql: str, params=()):
        s = self._translate_sql(sql)
        up = s.strip().upper()
        if up == "BEGIN":
            self._conn.autocommit = False
            cur = self._conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
            return PgCursorWrapper(cur)
        if up in ("COMMIT", "ROLLBACK"):
            if up == "COMMIT":
                self._conn.commit()
            else:
                self._conn.rollback()
            self._conn.autocommit = True
            cur = self._conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
            return PgCursorWrapper(cur)

        cur = self._conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        lastrowid = None
        needs_returning = (
            up.startswith("INSERT INTO ")
            and "ON CONFLICT" not in up
            and "RETURNING " not in up
            and not up.startswith("INSERT INTO STORE_SETTINGS")
            and not up.startswith("INSERT INTO MEDIA_FILES")
        )
        if needs_returning:
            s_ret = s.rstrip(";") + " RETURNING id"
            cur.execute(s_ret, tuple(params))
            row = cur.fetchone()
            if row and "id" in row:
                lastrowid = row["id"]
        else:
            cur.execute(s, tuple(params))
        return PgCursorWrapper(cur, lastrowid=lastrowid)

    def executescript(self, script: str):
        cur = self._conn.cursor()
        for stmt in script.split(";"):
            st = stmt.strip()
            if st:
                cur.execute(st)

    def close(self):
        self._conn.close()


def is_postgres() -> bool:
    return bool(DATABASE_URL and psycopg2 is not None and DATABASE_URL.startswith(("postgres://", "postgresql://")))


def get_db():
    if is_postgres():
        pg = psycopg2.connect(DATABASE_URL)
        return PgConnWrapper(pg)
    conn = sqlite3.connect(DB_PATH, timeout=15.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


def init_db() -> None:
    os.makedirs(UPLOADS_DIR, exist_ok=True)
    conn = get_db()
    try:
        ddl = """
            CREATE TABLE IF NOT EXISTS admin_users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                salt TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'admin',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS categories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                slug TEXT UNIQUE NOT NULL,
                name_ru TEXT NOT NULL,
                name_en TEXT NOT NULL,
                image_url TEXT DEFAULT '',
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS products (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                slug TEXT UNIQUE NOT NULL,
                name_ru TEXT NOT NULL,
                name_en TEXT NOT NULL,
                artist TEXT NOT NULL DEFAULT '',
                product_type_ru TEXT NOT NULL DEFAULT '',
                product_type_en TEXT NOT NULL DEFAULT '',
                description_ru TEXT NOT NULL DEFAULT '',
                description_en TEXT NOT NULL DEFAULT '',
                price_kzt INTEGER NOT NULL,
                category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
                images_json TEXT NOT NULL DEFAULT '[]',
                is_published INTEGER NOT NULL DEFAULT 1,
                is_featured INTEGER NOT NULL DEFAULT 0,
                is_sold_out INTEGER NOT NULL DEFAULT 0,
                allow_purchase INTEGER NOT NULL DEFAULT 1,
                is_preorder INTEGER NOT NULL DEFAULT 0,
                preorder_release_date TEXT DEFAULT '',
                preorder_conditions_ru TEXT DEFAULT '',
                preorder_conditions_en TEXT DEFAULT '',
                sizes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS customers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                full_name TEXT NOT NULL,
                phone TEXT NOT NULL,
                instagram TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS orders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                order_number TEXT UNIQUE NOT NULL,
                customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
                customer_name TEXT NOT NULL,
                customer_phone TEXT NOT NULL,
                customer_instagram TEXT NOT NULL,
                delivery_method TEXT NOT NULL,
                delivery_address TEXT NOT NULL DEFAULT '',
                customer_comment TEXT NOT NULL DEFAULT '',
                subtotal_kzt INTEGER NOT NULL,
                delivery_fee_kzt INTEGER NOT NULL DEFAULT 0,
                delivery_negotiated INTEGER NOT NULL DEFAULT 1,
                total_kzt INTEGER NOT NULL,
                exchange_rate_kzt_per_usd REAL NOT NULL,
                total_usd_approx REAL NOT NULL,
                status TEXT NOT NULL DEFAULT 'NEW',
                internal_notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS order_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
                product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
                product_name_ru TEXT NOT NULL,
                product_name_en TEXT NOT NULL,
                artist TEXT NOT NULL DEFAULT '',
                unit_price_kzt INTEGER NOT NULL,
                quantity INTEGER NOT NULL,
                line_total_kzt INTEGER NOT NULL,
                selected_size TEXT NOT NULL DEFAULT '',
                selected_packaging TEXT NOT NULL DEFAULT '',
                is_preorder INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS store_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS contact_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                contact TEXT NOT NULL,
                message TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS media_files (
                filename TEXT PRIMARY KEY,
                content_type TEXT NOT NULL,
                data_b64 TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        if is_postgres():
            ddl = ddl.replace("INTEGER PRIMARY KEY AUTOINCREMENT", "SERIAL PRIMARY KEY")
        conn.executescript(ddl)

        for col_sql in [
            "ALTER TABLE products ADD COLUMN sizes TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE order_items ADD COLUMN selected_size TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE order_items ADD COLUMN selected_packaging TEXT NOT NULL DEFAULT ''",
        ]:
            try:
                conn.execute(col_sql)
            except Exception:
                pass

        # Seed default admin if empty
        row = conn.execute("SELECT COUNT(*) AS c FROM admin_users").fetchone()
        if row["c"] == 0:
            pw_hash, salt = hash_password(ADMIN_DEFAULT_PASS)
            conn.execute(
                "INSERT INTO admin_users (username, email, password_hash, salt, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (ADMIN_DEFAULT_USER, "admin@blankoclubkz.com", pw_hash, salt, "owner", utc_now_iso()),
            )

        # Seed default settings if empty
        default_settings = {
            "store_name": "BLANKO®",
            "instagram_username": "blankoclubkz",
            "contact_email": "concierge@blankoclubkz.com",
            "contact_phone": "+7 (700) 000-00-00",
            "contact_address_ru": "Алматы, Казахстан · Только доставка (самовывоза нет)",
            "contact_address_en": "Almaty, Kazakhstan · Delivery only (no pickup)",
            "exchange_rate_source": "https://open.er-api.com/v6/latest/USD",
            "exchange_rate_auto": "1",
            "exchange_rate_manual_kzt": "495.0",
            "exchange_rate_current_kzt": "495.0",
            "exchange_rate_updated_at": utc_now_iso(),
            "courier_fee_kzt": "0",
            "courier_negotiated": "1",
            "default_language": "ru",
            "hero_headline_ru": "МУЗЫКА — ЭТО КУЛЬТУРА.",
            "hero_headline_en": "MUSIC IS CULTURE.",
            "hero_subheadline_ru": "ДОБРО ПОЖАЛОВАТЬ В BLANKO CLUB.",
            "hero_subheadline_en": "WELCOME TO BLANKO CLUB.",
            "hero_image_url": "/uploads/hero-editorial.jpg",
            "promo_banner_active": "1",
            "promo_banner_ru": "НОВЫЙ ДРОП · АРХИВНЫЕ КАЛЕНДАРИ И ЛИМИТИРОВАННЫЙ МЕРЧ · АЛМАТЫ",
            "promo_banner_kz": "ЖАҢА ДРОП · АРХИВТІК КҮНТІЗБЕЛЕР МЕН ЛИМИТТЕЛГЕН МЕРЧ · АЛМАТЫ",
            "promo_banner_en": "NEW DROP · ARCHIVAL CALENDARS & LIMITED MERCH · ALMATY",
            "homepage_about_ru": "BLANKO® — независимый культурный проект из Алматы на стыке мировой музыкальной сцены, коллекционного мерча и эстетики современной моды.",
            "homepage_about_en": "BLANKO® is an independent Almaty-based cultural house at the intersection of global music, collectible merchandise, and contemporary fashion.",
            "featured_product_ids": "[1, 2, 3, 4]",
            "bg_music_enabled": "1",
            "bg_music_title": "BLANKO® — Late Night Slide",
            "bg_music_url": "/uploads/blanko-theme.mp3",
            "calendar_audio_enabled": "1",
            "calendar_audio_url": "",
            "packaging_options": json.dumps(DEFAULT_PACKAGING_OPTIONS, ensure_ascii=False),
            "lookbook_items": json.dumps(DEFAULT_LOOKBOOK_ITEMS, ensure_ascii=False),
            "size_guide_rows": json.dumps(DEFAULT_SIZE_GUIDE_ROWS, ensure_ascii=False),
            "telegram_bot_token": os.environ.get("TELEGRAM_BOT_TOKEN", ""),
            "telegram_chat_id": os.environ.get("TELEGRAM_CHAT_ID", ""),
        }
        now = utc_now_iso()
        for k, v in default_settings.items():
            conn.execute(
                "INSERT OR IGNORE INTO store_settings (key, value, updated_at) VALUES (?, ?, ?)",
                (k, v, now),
            )

        seed_flag = conn.execute("SELECT value FROM store_settings WHERE key = 'initial_seed_done'").fetchone()
        already_seeded = bool(seed_flag and seed_flag["value"] == "1")

        # Seed categories if empty and never seeded before
        cat_count = conn.execute("SELECT COUNT(*) AS c FROM categories").fetchone()["c"]
        if cat_count == 0 and not already_seeded:
            cats = [
                ("calendars", "Календари", "Calendars", "/uploads/drake-calendar.jpg", 1),
                ("apparel", "Одежда", "Apparel", "/uploads/travis-hoodie.jpg", 2),
                ("posters", "Постеры", "Posters", "/uploads/archival-poster.jpg", 3),
                ("collectibles", "Коллекционное", "Collectibles", "/uploads/weeknd-vinyl.jpg", 4),
                ("accessories", "Аксессуары", "Accessories", "/uploads/blanko-carabiner.jpg", 5),
            ]
            for slug, n_ru, n_en, img, order in cats:
                conn.execute(
                    "INSERT INTO categories (slug, name_ru, name_en, image_url, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (slug, n_ru, n_en, img, order, now),
                )

        # Seed products if empty and never seeded before
        prod_count = conn.execute("SELECT COUNT(*) AS c FROM products").fetchone()["c"]
        if prod_count == 0 and not already_seeded:
            cat_map = {r["slug"]: r["id"] for r in conn.execute("SELECT id, slug FROM categories").fetchall()}
            products = [
                (
                    "drake-archival-calendar",
                    "Архивный настенный календарь Drake",
                    "Drake Archival Wall Calendar",
                    "Drake",
                    "Настенный календарь",
                    "Wall Calendar",
                    "Лимитированный монохромный настенный календарь формата A3 на плотной матовой дизайнерской бумаге 300 г/м² с металлической спиралью. Кураторская подборка кадров.",
                    "Limited-edition monochrome A3 wall calendar printed on 300gsm matte archival stock with matte black spiral binding. Curated editorial frames.",
                    10000,
                    cat_map.get("calendars"),
                    json.dumps(["/uploads/drake-calendar.jpg"]),
                    1, 1, 0, 1, 0, "", "", "",
                ),
                (
                    "travis-scott-utopia-heavy-hoodie",
                    "Худи Travis Scott Heavyweight Boxy",
                    "Travis Scott Heavyweight Boxy Hoodie",
                    "Travis Scott",
                    "Худи оверсайз",
                    "Heavyweight Hoodie",
                    "Утяжелённое худи свободного кроя из 100% органического хлопка 520 г/м² в цвете washed obsidian с тональной вышивкой.",
                    "520gsm 100% organic cotton boxy-fit heavyweight hoodie in washed obsidian with tonal embroidery.",
                    48000,
                    cat_map.get("apparel"),
                    json.dumps(["/uploads/travis-hoodie.jpg"]),
                    1, 1, 0, 1, 1, "2027-01-20",
                    "Предзаказ: отправка и выдача в Алматы после поступления партии. Оплата согласуется с менеджером в Instagram Direct.",
                    "Pre-order: dispatch and Almaty pickup upon batch arrival. Payment coordinated via Instagram Direct.",
                ),
                (
                    "kanye-west-archival-tee",
                    "Футболка Kanye West Distressed Archival",
                    "Kanye West Distressed Archival Tee",
                    "Kanye West",
                    "Футболка",
                    "Archival T-Shirt",
                    "Плотная футболка 320 г/м² с эффектом винтажной варки, заниженной линией плеча и монохромным принтом.",
                    "320gsm enzyme-washed boxy t-shirt with dropped shoulders and monochrome screen print.",
                    26000,
                    cat_map.get("apparel"),
                    json.dumps(["/uploads/kanye-tee.jpg"]),
                    1, 1, 0, 1, 0, "", "", "",
                ),
                (
                    "the-weeknd-after-hours-vinyl-set",
                    "Коллекционный сет The Weeknd Vinyl & Print",
                    "The Weeknd Limited Vinyl & Print Set",
                    "The Weeknd",
                    "Винил и арт-принт",
                    "Vinyl & Art Print",
                    "Коллекционное издание на 180-граммовом матовом чёрном виниле в комплекте с номерным архитектурным арт-принтом.",
                    "Collector's 180g matte black vinyl pressing paired with a numbered architectural monochrome art print.",
                    39000,
                    cat_map.get("collectibles"),
                    json.dumps(["/uploads/weeknd-vinyl.jpg"]),
                    1, 1, 0, 1, 1, "2027-02-05",
                    "Предзаказ лимитированного тиража. Бронирование подтверждается после связи в @blankoclubkz.",
                    "Limited-run pre-order. Allocation is confirmed after contacting @blankoclubkz.",
                ),
                (
                    "blanko-gunmetal-carabiner",
                    "Карабин-брелок BLANKO® Sculptural Metal",
                    "BLANKO® Sculptural Metal Carabiner",
                    "BLANKO®",
                    "Аксессуар",
                    "Hardware Accessory",
                    "Тяжёлый фрезерованный карабин из матового оружейного сплава с кожаным ярлыком ручной работы.",
                    "Heavyweight CNC-milled gunmetal alloy carabiner with hand-finished matte black leather tag.",
                    18500,
                    cat_map.get("accessories"),
                    json.dumps(["/uploads/blanko-carabiner.jpg"]),
                    1, 0, 0, 1, 0, "", "", "",
                ),
                (
                    "archival-concert-poster-framed",
                    "Постер в алюминиевой раме Archival Live",
                    "Archival Live Framed Concert Poster",
                    "Miles Davis / Archive",
                    "Постер в раме",
                    "Framed Poster",
                    "Музейная монохромная печать на архивной бумаге Hahnemühle в матовой чёрной алюминиевой раме 50×70 см.",
                    "Museum-grade monochrome print on Hahnemühle archival paper housed in a 50×70 cm matte black aluminum frame.",
                    32000,
                    cat_map.get("posters"),
                    json.dumps(["/uploads/archival-poster.jpg"]),
                    1, 0, 0, 1, 0, "", "", "",
                ),
            ]
            for p in products:
                conn.execute(
                    """
                    INSERT INTO products (
                        slug, name_ru, name_en, artist, product_type_ru, product_type_en,
                        description_ru, description_en, price_kzt, category_id, images_json,
                        is_published, is_featured, is_sold_out, allow_purchase, is_preorder,
                        preorder_release_date, preorder_conditions_ru, preorder_conditions_en,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (*p, now, now),
                )

        conn.execute("UPDATE products SET sizes = 'S, M, L, XL' WHERE slug IN ('travis-scott-utopia-heavy-hoodie', 'kanye-west-archival-tee') AND sizes = ''")

        conn.execute(
            "INSERT OR IGNORE INTO store_settings (key, value, updated_at) VALUES (?, ?, ?)",
            ("initial_seed_done", "1", now),
        )
    finally:
        conn.close()


def get_settings_dict(conn: sqlite3.Connection) -> dict[str, str]:
    rows = conn.execute("SELECT key, value FROM store_settings").fetchall()
    return {r["key"]: r["value"] for r in rows}


def get_effective_rate(settings: dict[str, str]) -> float:
    try:
        rate = float(settings.get("exchange_rate_current_kzt") or settings.get("exchange_rate_manual_kzt") or 495.0)
        return rate if rate > 0 else 495.0
    except Exception:
        return 495.0


def refresh_exchange_rate(conn: sqlite3.Connection) -> dict:
    settings = get_settings_dict(conn)
    source = settings.get("exchange_rate_source", "https://open.er-api.com/v6/latest/USD")
    fallback = float(settings.get("exchange_rate_manual_kzt") or 495.0)
    try:
        req = urllib.request.Request(source, headers={"User-Agent": "BLANKO-Store/1.0"})
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        rates = data.get("rates") or data.get("conversion_rates") or {}
        kzt = rates.get("KZT")
        if kzt and float(kzt) > 0:
            rate = round(float(kzt), 2)
            now = utc_now_iso()
            conn.execute(
                "INSERT OR REPLACE INTO store_settings (key, value, updated_at) VALUES (?, ?, ?)",
                ("exchange_rate_current_kzt", str(rate), now),
            )
            conn.execute(
                "INSERT OR REPLACE INTO store_settings (key, value, updated_at) VALUES (?, ?, ?)",
                ("exchange_rate_updated_at", now, now),
            )
            return {"ok": True, "rate": rate, "updated_at": now, "source": source, "used_fallback": False}
    except Exception as exc:
        return {
            "ok": False,
            "rate": get_effective_rate(settings),
            "fallback_rate": fallback,
            "updated_at": settings.get("exchange_rate_updated_at", utc_now_iso()),
            "used_fallback": True,
            "error": str(exc),
        }
    return {
        "ok": False,
        "rate": fallback,
        "updated_at": settings.get("exchange_rate_updated_at", utc_now_iso()),
        "used_fallback": True,
        "error": "KZT rate missing in API response",
    }


def row_to_product(row: sqlite3.Row, rate: float) -> dict:
    d = dict(row)
    try:
        d["images"] = json.loads(d.pop("images_json", "[]"))
    except Exception:
        d["images"] = []
    d["price_usd_approx"] = round(d["price_kzt"] / rate, 2) if rate > 0 else 0.0
    d["is_published"] = bool(d["is_published"])
    d["is_featured"] = bool(d["is_featured"])
    d["is_sold_out"] = bool(d["is_sold_out"])
    d["allow_purchase"] = bool(d["allow_purchase"])
    d["is_preorder"] = bool(d["is_preorder"])
    raw_sizes = (d.get("sizes") or "").strip()
    d["sizes_list"] = [s.strip() for s in raw_sizes.split(",") if s.strip()]
    return d


PACKAGING_LABELS_EN = {
    "standard": "Standard Packaging",
    "bag": "Branded Bag BLANKO®",
    "box_bag": "Box + Bag BLANKO®",
}


def format_instagram_message(order: dict, items: list[dict], lang: str = "ru") -> str:
    lines_items = []
    for it in items:
        pkg_map = PACKAGING_LABELS_RU if lang == "ru" else PACKAGING_LABELS_EN
        pkg_lbl = pkg_map.get(it.get("selected_packaging", ""), "")
        opts = ", ".join([x for x in [it.get("selected_size", ""), pkg_lbl] if x])
        sz = f" [{opts}]" if opts else ""
        name = (it["product_name_ru"] if lang == "ru" else it["product_name_en"]) + sz
        if lang == "ru":
            lines_items.append(f"{name} × {it['quantity']} ({it['line_total_kzt']:,} KZT)".replace(",", " "))
        else:
            lines_items.append(f"{name} Quantity: {it['quantity']} ({it['line_total_kzt']:,} KZT)")
    products_str = "; ".join(lines_items)
    total_str = f"{order['total_kzt']:,} KZT".replace(",", " ") if lang == "ru" else f"{order['total_kzt']:,} KZT"
    if lang == "ru":
        delivery_label = "Курьерская доставка (Алматы)" if order["delivery_method"] == "courier" else "Самовывоз по договорённости"
        addr_line = f"\nАдрес: {order['delivery_address']}" if order["delivery_address"] else ""
        return (
            f"Здравствуйте, BLANKO! Я оформил(а) заказ.\n"
            f"Заказ: #{order['order_number']}\n"
            f"Товары: {products_str}\n"
            f"Итого: {total_str}\n"
            f"Доставка: {delivery_label}{addr_line}\n"
            f"Имя: {order['customer_name']} | Телефон: {order['customer_phone']} | Instagram: @{order['customer_instagram'].lstrip('@')}\n"
            f"Пожалуйста, свяжитесь со мной по оплате и доставке."
        )
    delivery_label = "Courier delivery in Almaty" if order["delivery_method"] == "courier" else "Pickup by arrangement"
    addr_line = f"\nAddress: {order['delivery_address']}" if order["delivery_address"] else ""
    return (
        f"Hello BLANKO! I placed an order.\n"
        f"Order: #{order['order_number']}\n"
        f"Product: {products_str}\n"
        f"Total: {total_str}\n"
        f"Delivery: {delivery_label}{addr_line}\n"
        f"My name: {order['customer_name']} Phone: {order['customer_phone']} Instagram: @{order['customer_instagram'].lstrip('@')}\n"
        f"Please contact me about payment and delivery."
    )



def send_telegram_order_alert(settings: dict[str, str], order: dict, items: list[dict]) -> None:
    token = (settings.get("telegram_bot_token") or "").strip()
    chat_id = (settings.get("telegram_chat_id") or "").strip()
    if not token or not chat_id:
        return
    lines = [f"🖤 НОВЫЙ ЗАКАЗ #{order['order_number']}"]
    for it in items:
        pkg_lbl = PACKAGING_LABELS_RU.get(it.get("selected_packaging", ""), "")
        opts = ", ".join([x for x in [it.get("selected_size", ""), pkg_lbl] if x])
        sz = f" ({opts})" if opts else ""
        lines.append(f"• {it['product_name_ru']}{sz} × {it['quantity']} — {it['line_total_kzt']} KZT")
    lines.append(f"Итого: {order['total_kzt']} KZT (≈ ${order['total_usd_approx']})")
    lines.append(f"Клиент: {order['customer_name']}")
    lines.append(f"Тел: {order['customer_phone']} | IG: @{order['customer_instagram']}")
    if order.get("delivery_address"):
        lines.append(f"Адрес: {order['delivery_address']}")
    if order.get("customer_comment"):
        lines.append(f"Комментарий: {order['customer_comment']}")
    text = "\n".join(lines)
    def _post():
        try:
            payload = json.dumps({"chat_id": chat_id, "text": text}).encode("utf-8")
            req = urllib.request.Request(
                f"https://api.telegram.org/bot{token}/sendMessage",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            urllib.request.urlopen(req, timeout=5).read()
        except Exception:
            pass
    threading.Thread(target=_post, daemon=True).start()


def send_telegram_contact_alert(settings: dict[str, str], name: str, contact: str, message: str) -> None:
    token = (settings.get("telegram_bot_token") or "").strip()
    chat_id = (settings.get("telegram_chat_id") or "").strip()
    if not token or not chat_id:
        return
    text = f"📩 НОВОЕ СООБЩЕНИЕ / ЖАЛОБА\nОт: {name}\nКонтакт: {contact}\nТекст: {message}"
    def _post():
        try:
            payload = json.dumps({"chat_id": chat_id, "text": text}).encode("utf-8")
            req = urllib.request.Request(
                f"https://api.telegram.org/bot{token}/sendMessage",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            urllib.request.urlopen(req, timeout=5).read()
        except Exception:
            pass
    threading.Thread(target=_post, daemon=True).start()


class BlankoHandler(BaseHTTPRequestHandler):
    server_version = "BLANKO/1.0"

    def log_message(self, format: str, *args) -> None:
        # Clean concise logging
        sys.stderr.write(f"[{utc_now_iso()}] {self.client_address[0]} - {format % args}\n")

    def send_json(self, status: int, data: dict | list, headers: dict | None = None) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        if headers:
            for k, v in headers.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 2_000_000:
                return None
            raw = self.rfile.read(length)
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return None

    def get_admin_session(self) -> dict | None:
        cookie_header = self.headers.get("Cookie", "")
        if not cookie_header:
            return None
        c = http.cookies.SimpleCookie()
        try:
            c.load(cookie_header)
        except Exception:
            return None
        morsel = c.get("blanko_admin_session")
        if not morsel:
            return None
        return verify_token(morsel.value)

    def require_admin(self) -> dict | None:
        sess = self.get_admin_session()
        if not sess:
            self.send_json(401, {"error": "Unauthorized"})
            return None
        return sess

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path.startswith("/api/"):
            self.handle_api_get(path, qs)
            return

        # Serve static files from public/
        rel = path.lstrip("/")
        if rel:
            candidate = os.path.normpath(os.path.join(PUBLIC_DIR, rel))
            if candidate.startswith(PUBLIC_DIR) and os.path.isfile(candidate):
                self.serve_file(candidate)
                return
            if rel.startswith("uploads/"):
                fname = os.path.basename(rel)
                conn = get_db()
                try:
                    row = conn.execute("SELECT content_type, data_b64 FROM media_files WHERE filename = ?", (fname,)).fetchone()
                    if row:
                        raw_bytes = base64.b64decode(row["data_b64"])
                        try:
                            os.makedirs(UPLOADS_DIR, exist_ok=True)
                            with open(os.path.join(UPLOADS_DIR, fname), "wb") as f:
                                f.write(raw_bytes)
                        except Exception:
                            pass
                        self.serve_bytes(raw_bytes, row["content_type"], is_upload=True)
                        return
                finally:
                    conn.close()

        # SPA fallback to index.html for all 9 client-side routes
        index_path = os.path.join(PUBLIC_DIR, "index.html")
        if os.path.isfile(index_path):
            self.serve_file(index_path)
        else:
            self.send_error(404, "Not Found")

    def serve_file(self, filepath: str) -> None:
        ctype, _ = mimetypes.guess_type(filepath)
        if not ctype:
            ctype = "application/octet-stream"
        with open(filepath, "rb") as f:
            content = f.read()
        self.serve_bytes(content, ctype, is_upload=("/uploads/" in filepath))

    def serve_bytes(self, content: bytes, ctype: str, is_upload: bool = False) -> None:
        total = len(content)
        range_hdr = self.headers.get("Range")
        if range_hdr and range_hdr.startswith("bytes="):
            try:
                spec = range_hdr[6:].split(",")[0].strip()
                start_s, end_s = spec.split("-", 1)
                start = int(start_s) if start_s else 0
                end = int(end_s) if end_s else total - 1
                if start < 0 or end >= total or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{total}")
                    self.end_headers()
                    return
                chunk = content[start:end + 1]
                self.send_response(206)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Range", f"bytes {start}-{end}/{total}")
                self.send_header("Content-Length", str(len(chunk)))
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("Cache-Control", "public, max-age=86400" if is_upload else "no-cache")
                self.end_headers()
                self.wfile.write(chunk)
                return
            except Exception:
                pass
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(total))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "public, max-age=86400" if is_upload else "no-cache")
        self.end_headers()
        self.wfile.write(content)

    def handle_api_get(self, path: str, qs: dict) -> None:
        conn = get_db()
        try:
            # 1. Storefront public bootstrap
            if path == "/api/storefront":
                settings = get_settings_dict(conn)
                rate = get_effective_rate(settings)
                cats = [
                    dict(r)
                    for r in conn.execute(
                        "SELECT id, slug, name_ru, name_en, image_url, sort_order FROM categories ORDER BY sort_order ASC, id ASC"
                    ).fetchall()
                ]
                prod_rows = conn.execute(
                    """
                    SELECT p.*, c.slug AS category_slug, c.name_ru AS category_name_ru, c.name_en AS category_name_en
                    FROM products p
                    LEFT JOIN categories c ON p.category_id = c.id
                    WHERE p.is_published = 1
                    ORDER BY p.is_featured DESC, p.id DESC
                    """
                ).fetchall()
                products = [row_to_product(r, rate) for r in prod_rows]
                featured_ids = []
                try:
                    featured_ids = json.loads(settings.get("featured_product_ids", "[]"))
                except Exception:
                    featured_ids = []
                featured = [p for p in products if p["id"] in featured_ids] or [p for p in products if p["is_featured"]]
                latest = products[:4]

                public_settings = {
                    k: settings.get(k, "")
                    for k in [
                        "store_name", "instagram_username", "contact_email", "contact_phone",
                        "contact_address_ru", "contact_address_en", "courier_fee_kzt", "courier_negotiated",
                        "default_language", "hero_headline_ru", "hero_headline_en",
                        "hero_subheadline_ru", "hero_subheadline_en", "hero_image_url",
                        "promo_banner_active", "promo_banner_ru", "promo_banner_kz", "promo_banner_en",
                        "homepage_about_ru", "homepage_about_en", "exchange_rate_updated_at",
                        "bg_music_enabled", "bg_music_title", "bg_music_url", "calendar_audio_enabled", "calendar_audio_url",
                    ]
                }
                public_settings["exchange_rate_kzt_per_usd"] = rate
                public_settings["packaging_options"] = get_packaging_options(settings)
                public_settings["lookbook_items"] = get_lookbook_items(settings)
                public_settings["size_guide_rows"] = get_size_guide_rows(settings)
                self.send_json(200, {
                    "settings": public_settings,
                    "categories": cats,
                    "featured_products": featured[:8],
                    "latest_drops": latest,
                    "artists": sorted(list({p["artist"] for p in products if p["artist"]})),
                })
                return

            # 2. Catalog products
            if path == "/api/products":
                settings = get_settings_dict(conn)
                rate = get_effective_rate(settings)
                where = ["p.is_published = 1"]
                params: list = []

                cat_slug = (qs.get("category") or [""])[0].strip()
                if cat_slug and cat_slug != "all":
                    where.append("c.slug = ?")
                    params.append(cat_slug)

                artist = (qs.get("artist") or [""])[0].strip()
                if artist and artist != "all":
                    where.append("LOWER(p.artist) = LOWER(?)")
                    params.append(artist)

                preorder = (qs.get("preorder") or [""])[0].strip()
                if preorder == "1":
                    where.append("p.is_preorder = 1")

                q = (qs.get("q") or [""])[0].strip()
                if q:
                    like = f"%{q}%"
                    where.append("(LOWER(p.name_ru) LIKE LOWER(?) OR LOWER(p.name_en) LIKE LOWER(?) OR LOWER(p.artist) LIKE LOWER(?) OR LOWER(p.description_ru) LIKE LOWER(?) OR LOWER(p.description_en) LIKE LOWER(?))")
                    params.extend([like, like, like, like, like])

                sort = (qs.get("sort") or ["newest"])[0]
                order_by = "p.id DESC"
                if sort == "price_asc":
                    order_by = "p.price_kzt ASC"
                elif sort == "price_desc":
                    order_by = "p.price_kzt DESC"
                elif sort == "name":
                    order_by = "p.name_en ASC"

                sql = f"""
                    SELECT p.*, c.slug AS category_slug, c.name_ru AS category_name_ru, c.name_en AS category_name_en
                    FROM products p
                    LEFT JOIN categories c ON p.category_id = c.id
                    WHERE {' AND '.join(where)}
                    ORDER BY {order_by}
                """
                rows = conn.execute(sql, params).fetchall()
                self.send_json(200, {
                    "products": [row_to_product(r, rate) for r in rows],
                    "exchange_rate_kzt_per_usd": rate,
                    "exchange_rate_updated_at": settings.get("exchange_rate_updated_at", ""),
                })
                return

            # 3. Single product by slug
            if path.startswith("/api/products/"):
                slug = urllib.parse.unquote(path[len("/api/products/"):]).strip("/")
                settings = get_settings_dict(conn)
                rate = get_effective_rate(settings)
                row = conn.execute(
                    """
                    SELECT p.*, c.slug AS category_slug, c.name_ru AS category_name_ru, c.name_en AS category_name_en
                    FROM products p
                    LEFT JOIN categories c ON p.category_id = c.id
                    WHERE p.slug = ? AND p.is_published = 1
                    """,
                    (slug,),
                ).fetchone()
                if not row:
                    self.send_json(404, {"error": "Product not found"})
                    return
                product = row_to_product(row, rate)
                rel_rows = conn.execute(
                    """
                    SELECT p.*, c.slug AS category_slug, c.name_ru AS category_name_ru, c.name_en AS category_name_en
                    FROM products p
                    LEFT JOIN categories c ON p.category_id = c.id
                    WHERE p.is_published = 1 AND p.id != ?
                    ORDER BY (p.artist = ?) DESC, p.id DESC
                    LIMIT 4
                    """,
                    (product["id"], product["artist"]),
                ).fetchall()
                self.send_json(200, {
                    "product": product,
                    "related": [row_to_product(r, rate) for r in rel_rows],
                    "exchange_rate_kzt_per_usd": rate,
                    "exchange_rate_updated_at": settings.get("exchange_rate_updated_at", ""),
                })
                return

            # 4. Public order confirmation lookup by order_number
            if path.startswith("/api/orders/"):
                order_num = urllib.parse.unquote(path[len("/api/orders/"):]).strip("/").lstrip("#").upper()
                order_row = conn.execute("SELECT * FROM orders WHERE order_number = ?", (order_num,)).fetchone()
                if not order_row:
                    self.send_json(404, {"error": "Order not found"})
                    return
                items = [
                    dict(r)
                    for r in conn.execute("SELECT * FROM order_items WHERE order_id = ?", (order_row["id"],)).fetchall()
                ]
                order = dict(order_row)
                order.pop("internal_notes", None)
                order["items"] = items
                order["instagram_message_ru"] = format_instagram_message(order, items, "ru")
                order["instagram_message_en"] = format_instagram_message(order, items, "en")
                self.send_json(200, {"order": order})
                return

            # 5. Admin endpoints
            if path == "/api/admin/me":
                sess = self.require_admin()
                if not sess:
                    return
                self.send_json(200, {"user": {"username": sess["sub"], "role": sess.get("role", "admin")}})
                return

            if path == "/api/admin/dashboard":
                if not self.require_admin():
                    return
                total_orders = conn.execute("SELECT COUNT(*) AS c FROM orders").fetchone()["c"]
                new_orders = conn.execute("SELECT COUNT(*) AS c FROM orders WHERE status = 'NEW'").fetchone()["c"]
                paid_orders = conn.execute(
                    "SELECT COUNT(*) AS c FROM orders WHERE status IN ('PAID', 'PROCESSING', 'SHIPPED', 'COMPLETED')"
                ).fetchone()["c"]
                total_sales = conn.execute(
                    "SELECT COALESCE(SUM(total_kzt), 0) AS s FROM orders WHERE status IN ('PAID', 'PROCESSING', 'SHIPPED', 'COMPLETED')"
                ).fetchone()["s"]
                all_pipeline = conn.execute(
                    "SELECT COALESCE(SUM(total_kzt), 0) AS s FROM orders WHERE status != 'CANCELLED'"
                ).fetchone()["s"]
                recent = [
                    dict(r)
                    for r in conn.execute(
                        "SELECT id, order_number, customer_name, customer_instagram, total_kzt, status, created_at FROM orders ORDER BY id DESC LIMIT 8"
                    ).fetchall()
                ]
                self.send_json(200, {
                    "metrics": {
                        "total_orders": total_orders,
                        "new_orders": new_orders,
                        "paid_orders": paid_orders,
                        "total_sales_kzt": total_sales,
                        "pipeline_kzt": all_pipeline,
                    },
                    "recent_orders": recent,
                })
                return

            if path == "/api/admin/products":
                if not self.require_admin():
                    return
                settings = get_settings_dict(conn)
                rate = get_effective_rate(settings)
                rows = conn.execute(
                    """
                    SELECT p.*, c.slug AS category_slug, c.name_ru AS category_name_ru, c.name_en AS category_name_en
                    FROM products p
                    LEFT JOIN categories c ON p.category_id = c.id
                    ORDER BY p.id DESC
                    """
                ).fetchall()
                self.send_json(200, {"products": [row_to_product(r, rate) for r in rows]})
                return

            if path == "/api/admin/categories":
                if not self.require_admin():
                    return
                rows = conn.execute(
                    """
                    SELECT c.*, COUNT(p.id) AS product_count
                    FROM categories c
                    LEFT JOIN products p ON p.category_id = c.id
                    GROUP BY c.id
                    ORDER BY c.sort_order ASC, c.id ASC
                    """
                ).fetchall()
                self.send_json(200, {"categories": [dict(r) for r in rows]})
                return

            if path == "/api/admin/orders":
                if not self.require_admin():
                    return
                where = ["1=1"]
                params: list = []
                q = (qs.get("q") or [""])[0].strip()
                if q:
                    like = f"%{q}%"
                    where.append("(LOWER(order_number) LIKE LOWER(?) OR LOWER(customer_name) LIKE LOWER(?) OR LOWER(customer_phone) LIKE LOWER(?) OR LOWER(customer_instagram) LIKE LOWER(?))")
                    params.extend([like, like, like, like])
                status = (qs.get("status") or [""])[0].strip()
                if status and status != "ALL":
                    where.append("status = ?")
                    params.append(status)
                rows = conn.execute(
                    f"SELECT * FROM orders WHERE {' AND '.join(where)} ORDER BY id DESC",
                    params,
                ).fetchall()
                orders = []
                for r in rows:
                    o = dict(r)
                    o["items"] = [
                        dict(ir)
                        for ir in conn.execute("SELECT * FROM order_items WHERE order_id = ?", (o["id"],)).fetchall()
                    ]
                    orders.append(o)
                self.send_json(200, {"orders": orders, "statuses": ORDER_STATUSES})
                return

            if path == "/api/admin/settings":
                if not self.require_admin():
                    return
                self.send_json(200, {"settings": get_settings_dict(conn)})
                return

            if path == "/api/admin/messages":
                if not self.require_admin():
                    return
                msgs = [
                    dict(r)
                    for r in conn.execute("SELECT * FROM contact_messages ORDER BY id DESC").fetchall()
                ]
                self.send_json(200, {"messages": msgs})
                return

            self.send_json(404, {"error": "API endpoint not found"})
        finally:
            conn.close()

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/admin/upload":
            self.handle_upload()
            return

        body = self.read_json_body()
        if body is None:
            self.send_json(400, {"error": "Invalid JSON body"})
            return

        conn = get_db()
        try:
            # 1. Server-side cart validation
            if path == "/api/cart/validate":
                items_in = body.get("items") or []
                settings = get_settings_dict(conn)
                rate = get_effective_rate(settings)
                validated = []
                errors = []
                subtotal_kzt = 0

                for entry in items_in:
                    pid = int(entry.get("product_id", 0))
                    qty = max(1, min(99, int(entry.get("quantity", 1))))
                    sel_size = sanitize_text(entry.get("selected_size", ""), 30)
                    sel_pkg = normalize_packaging(entry.get("selected_packaging", ""))
                    row = conn.execute("SELECT * FROM products WHERE id = ? AND is_published = 1", (pid,)).fetchone()
                    if not row:
                        errors.append({"product_id": pid, "reason": "unavailable"})
                        continue
                    prod = row_to_product(row, rate)
                    if prod["is_sold_out"] or not prod["allow_purchase"]:
                        errors.append({"product_id": pid, "reason": "sold_out"})
                        continue
                    pkg_map = {x["code"]: x for x in get_packaging_options(settings)}
                    pkg_opt = pkg_map.get(sel_pkg, pkg_map.get("standard", {"price_kzt": 0, "in_stock": True}))
                    if not pkg_opt.get("in_stock", True):
                        errors.append({"product_id": pid, "reason": "packaging_sold_out"})
                        continue
                    pkg_fee = max(0, int(pkg_opt.get("price_kzt") or 0))
                    eff_unit_kzt = prod["price_kzt"] + pkg_fee
                    line_total = eff_unit_kzt * qty
                    subtotal_kzt += line_total
                    validated.append({
                        "product_id": prod["id"],
                        "slug": prod["slug"],
                        "name_ru": prod["name_ru"],
                        "name_en": prod["name_en"],
                        "artist": prod["artist"],
                        "image": prod["images"][0] if prod["images"] else "",
                        "unit_price_kzt": eff_unit_kzt,
                        "unit_price_usd_approx": round(eff_unit_kzt / rate, 2) if rate > 0 else 0.0,
                        "packaging_fee_kzt": pkg_fee,
                        "quantity": qty,
                        "selected_size": sel_size,
                        "selected_packaging": sel_pkg,
                        "line_total_kzt": line_total,
                        "is_preorder": prod["is_preorder"],
                        "preorder_release_date": prod["preorder_release_date"],
                    })

                courier_fee = int(float(settings.get("courier_fee_kzt") or 0))
                courier_negotiated = settings.get("courier_negotiated", "1") == "1"
                self.send_json(200, {
                    "items": validated,
                    "errors": errors,
                    "subtotal_kzt": subtotal_kzt,
                    "subtotal_usd_approx": round(subtotal_kzt / rate, 2) if rate > 0 else 0.0,
                    "courier_fee_kzt": courier_fee,
                    "courier_negotiated": courier_negotiated,
                    "exchange_rate_kzt_per_usd": rate,
                    "exchange_rate_updated_at": settings.get("exchange_rate_updated_at", ""),
                })
                return

            # 2. Transactional Order Creation
            if path == "/api/orders":
                ip = self.client_address[0]
                if not check_rate_limit(ip, "orders", max_reqs=12, window_sec=60):
                    self.send_json(429, {"error": "Too many requests. Please wait a moment."})
                    return

                # Honeypot spam check
                if sanitize_text(body.get("website_url", ""), 100):
                    self.send_json(400, {"error": "Invalid submission"})
                    return

                full_name = sanitize_text(body.get("full_name", ""), 120)
                phone = sanitize_text(body.get("phone", ""), 40)
                instagram = sanitize_text(body.get("instagram", ""), 80).lstrip("@")
                delivery_method = sanitize_text(body.get("delivery_method", ""), 30)
                delivery_address = sanitize_text(body.get("delivery_address", ""), 300)
                customer_comment = sanitize_text(body.get("customer_comment", ""), 600)
                lang = "en" if body.get("lang") == "en" else "ru"
                items_in = body.get("items") or []

                if len(full_name) < 2:
                    self.send_json(400, {"error": "Full name is required", "field": "full_name"})
                    return
                if len(re.sub(r"\D", "", phone)) < 7:
                    self.send_json(400, {"error": "Valid phone number is required", "field": "phone"})
                    return
                if len(instagram) < 2:
                    self.send_json(400, {"error": "Instagram username is required", "field": "instagram"})
                    return
                if delivery_method != "courier":
                    self.send_json(400, {"error": "Invalid delivery method", "field": "delivery_method"})
                    return
                if delivery_method == "courier" and len(delivery_address) < 5:
                    self.send_json(400, {"error": "Delivery address is required for courier delivery", "field": "delivery_address"})
                    return
                if not items_in:
                    self.send_json(400, {"error": "Cart is empty"})
                    return

                settings = get_settings_dict(conn)
                rate = get_effective_rate(settings)
                courier_fee = int(float(settings.get("courier_fee_kzt") or 0))
                courier_negotiated = settings.get("courier_negotiated", "1") == "1"

                # Begin atomic DB transaction
                conn.execute("BEGIN IMMEDIATE")
                try:
                    subtotal_kzt = 0
                    verified_items = []
                    for entry in items_in:
                        pid = int(entry.get("product_id", 0))
                        qty = int(entry.get("quantity", 0))
                        sel_size = sanitize_text(entry.get("selected_size", ""), 30)
                        sel_pkg = normalize_packaging(entry.get("selected_packaging", ""))
                        if qty < 1 or qty > 99:
                            raise ValueError("Invalid quantity")
                        row = conn.execute("SELECT * FROM products WHERE id = ? AND is_published = 1", (pid,)).fetchone()
                        if not row:
                            raise ValueError(f"Product {pid} is unavailable")
                        if row["is_sold_out"] or not row["allow_purchase"]:
                            raise ValueError(f"Product '{row['name_en']}' is sold out or unavailable for purchase")

                        pkg_map = {x["code"]: x for x in get_packaging_options(settings)}
                        pkg_opt = pkg_map.get(sel_pkg, pkg_map.get("standard", {"price_kzt": 0, "in_stock": True}))
                        if not pkg_opt.get("in_stock", True):
                            raise ValueError("Selected packaging is sold out")
                        pkg_fee = max(0, int(pkg_opt.get("price_kzt") or 0))
                        unit_price = int(row["price_kzt"]) + pkg_fee
                        line_total = unit_price * qty
                        subtotal_kzt += line_total
                        verified_items.append({
                            "product_id": row["id"],
                            "product_name_ru": row["name_ru"],
                            "product_name_en": row["name_en"],
                            "artist": row["artist"],
                            "unit_price_kzt": unit_price,
                            "quantity": qty,
                            "selected_size": sel_size,
                            "selected_packaging": sel_pkg,
                            "line_total_kzt": line_total,
                            "is_preorder": int(row["is_preorder"]),
                        })

                    delivery_fee_kzt = courier_fee if (delivery_method == "courier" and not courier_negotiated) else 0
                    delivery_negotiated = 1 if (delivery_method == "courier" and courier_negotiated) else 0
                    total_kzt = subtotal_kzt + delivery_fee_kzt
                    total_usd_approx = round(total_kzt / rate, 2) if rate > 0 else 0.0
                    now = utc_now_iso()

                    cur = conn.execute(
                        "INSERT INTO customers (full_name, phone, instagram, created_at) VALUES (?, ?, ?, ?)",
                        (full_name, phone, instagram, now),
                    )
                    customer_id = cur.lastrowid

                    next_seq = (conn.execute("SELECT COALESCE(MAX(id), 0) + 1 AS n FROM orders").fetchone()["n"])
                    order_number = f"BLK-{next_seq:04d}"

                    cur = conn.execute(
                        """
                        INSERT INTO orders (
                            order_number, customer_id, customer_name, customer_phone, customer_instagram,
                            delivery_method, delivery_address, customer_comment,
                            subtotal_kzt, delivery_fee_kzt, delivery_negotiated, total_kzt,
                            exchange_rate_kzt_per_usd, total_usd_approx, status, internal_notes,
                            created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW', '', ?, ?)
                        """,
                        (
                            order_number, customer_id, full_name, phone, instagram,
                            delivery_method, delivery_address, customer_comment,
                            subtotal_kzt, delivery_fee_kzt, delivery_negotiated, total_kzt,
                            rate, total_usd_approx, now, now,
                        ),
                    )
                    order_id = cur.lastrowid

                    for it in verified_items:
                        conn.execute(
                            """
                            INSERT INTO order_items (
                                order_id, product_id, product_name_ru, product_name_en,
                                artist, unit_price_kzt, quantity, line_total_kzt, selected_size, selected_packaging, is_preorder
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                order_id, it["product_id"], it["product_name_ru"], it["product_name_en"],
                                it["artist"], it["unit_price_kzt"], it["quantity"], it["line_total_kzt"], it.get("selected_size", ""), it.get("selected_packaging", "standard"), it["is_preorder"],
                            ),
                        )

                    conn.execute("COMMIT")
                except Exception as exc:
                    conn.execute("ROLLBACK")
                    self.send_json(400, {"error": str(exc)})
                    return

                order_row = dict(conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone())
                order_row.pop("internal_notes", None)
                order_row["items"] = verified_items
                order_row["instagram_message_ru"] = format_instagram_message(order_row, verified_items, "ru")
                order_row["instagram_message_en"] = format_instagram_message(order_row, verified_items, "en")
                send_telegram_order_alert(settings, order_row, verified_items)
                self.send_json(201, {"order": order_row, "preferred_lang": lang})
                return

            # 3. Contact form submission
            if path == "/api/contact":
                ip = self.client_address[0]
                if not check_rate_limit(ip, "contact", max_reqs=6, window_sec=60):
                    self.send_json(429, {"error": "Too many messages. Please wait."})
                    return
                if sanitize_text(body.get("website_url", ""), 100):
                    self.send_json(400, {"error": "Invalid submission"})
                    return
                name = sanitize_text(body.get("name", ""), 120)
                contact = sanitize_text(body.get("contact", ""), 120)
                message = sanitize_text(body.get("message", ""), 1500)
                if len(name) < 2 or len(contact) < 3 or len(message) < 5:
                    self.send_json(400, {"error": "Please complete all fields"})
                    return
                conn.execute(
                    "INSERT INTO contact_messages (name, contact, message, created_at) VALUES (?, ?, ?, ?)",
                    (name, contact, message, utc_now_iso()),
                )
                send_telegram_contact_alert(get_settings_dict(conn), name, contact, message)
                self.send_json(201, {"ok": True})
                return

            # 4. Admin Login / Logout
            if path == "/api/admin/login":
                ip = self.client_address[0]
                if not check_rate_limit(ip, "admin_login", max_reqs=10, window_sec=300):
                    self.send_json(429, {"error": "Too many login attempts"})
                    return
                username = sanitize_text(body.get("username", ""), 80)
                password = body.get("password", "")
                user = conn.execute(
                    "SELECT * FROM admin_users WHERE username = ? OR email = ?",
                    (username, username),
                ).fetchone()
                if not user or not verify_password(password, user["password_hash"], user["salt"]):
                    self.send_json(401, {"error": "Invalid credentials"})
                    return
                token = sign_token({
                    "sub": user["username"],
                    "role": user["role"],
                    "exp": int(time.time()) + 86400 * 7,
                })
                cookie = f"blanko_admin_session={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800"
                self.send_json(200, {"user": {"username": user["username"], "role": user["role"]}}, {"Set-Cookie": cookie})
                return

            if path == "/api/admin/logout":
                cookie = "blanko_admin_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
                self.send_json(200, {"ok": True}, {"Set-Cookie": cookie})
                return

            # 4b. Admin Create Manual Order (for direct Instagram DM orders)
            if path == "/api/admin/orders":
                if not self.require_admin():
                    return
                cust_name = sanitize_text(body.get("customer_name", ""), 120)
                cust_phone = sanitize_text(body.get("customer_phone", ""), 40)
                cust_ig = sanitize_text(body.get("customer_instagram", ""), 60).lstrip("@")
                delivery_addr = sanitize_text(body.get("delivery_address", ""), 300)
                comment = sanitize_text(body.get("customer_comment", ""), 500)
                status = body.get("status", "NEW")
                if status not in ORDER_STATUSES:
                    status = "NEW"
                if len(cust_name) < 2 or not cust_ig:
                    self.send_json(400, {"error": "Customer name and Instagram are required"})
                    return

                pid = int(body.get("product_id") or 0)
                qty = max(1, min(99, int(body.get("quantity") or 1)))
                sel_size = sanitize_text(body.get("selected_size", ""), 30)
                sel_pkg = normalize_packaging(body.get("selected_packaging", ""))
                custom_name = sanitize_text(body.get("custom_item_name", ""), 160)
                custom_price = max(0, int(body.get("custom_price_kzt") or 0))

                settings = get_settings_dict(conn)
                rate = get_effective_rate(settings)
                if pid > 0:
                    prod_row = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
                    if not prod_row:
                        self.send_json(404, {"error": "Product not found"})
                        return
                    prod = row_to_product(prod_row, rate)
                    p_name_ru, p_name_en, artist = prod["name_ru"], prod["name_en"], prod["artist"]
                    pkg_map = {x["code"]: x for x in get_packaging_options(settings)}
                    pkg_opt = pkg_map.get(sel_pkg, {"price_kzt": 0})
                    unit_kzt = prod["price_kzt"] + max(0, int(pkg_opt.get("price_kzt") or 0))
                    is_pre = 1 if prod["is_preorder"] else 0
                elif custom_name and custom_price > 0:
                    p_name_ru, p_name_en, artist = custom_name, custom_name, "BLANKO®"
                    unit_kzt = custom_price
                    is_pre = 0
                    pid = None
                else:
                    self.send_json(400, {"error": "Select a product or provide custom item name & price"})
                    return

                line_total = unit_kzt * qty
                fee_kzt = int(settings.get("courier_fee_kzt") or 0)
                neg = 1 if settings.get("courier_negotiated", "1") == "1" else 0
                total_kzt = line_total + (0 if neg else fee_kzt)
                total_usd = round(total_kzt / rate, 2)
                now = utc_now_iso()

                conn.execute("BEGIN IMMEDIATE")
                try:
                    c_cur = conn.execute(
                        "INSERT INTO customers (full_name, phone, instagram, created_at) VALUES (?, ?, ?, ?)",
                        (cust_name, cust_phone or "-", cust_ig, now),
                    )
                    cust_id = c_cur.lastrowid
                    max_row = conn.execute("SELECT COALESCE(MAX(id), 0) AS m FROM orders").fetchone()
                    next_num = int(max_row["m"]) + 1
                    order_number = f"BLK-{next_num:04d}"
                    if conn.execute("SELECT id FROM orders WHERE order_number = ?", (order_number,)).fetchone():
                        order_number = f"BLK-{next_num:04d}-{secrets.token_hex(2).upper()}"
                    o_cur = conn.execute(
                        """
                        INSERT INTO orders (
                            order_number, customer_id, customer_name, customer_phone, customer_instagram,
                            delivery_method, delivery_address, customer_comment,
                            subtotal_kzt, delivery_fee_kzt, delivery_negotiated, total_kzt,
                            exchange_rate_kzt_per_usd, total_usd_approx, status, internal_notes,
                            created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, 'courier', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Manual Instagram DM order', ?, ?)
                        """,
                        (
                            order_number, cust_id, cust_name, cust_phone or "-", cust_ig,
                            delivery_addr, comment,
                            line_total, 0 if neg else fee_kzt, neg, total_kzt,
                            rate, total_usd, status, now, now,
                        ),
                    )
                    order_id = o_cur.lastrowid
                    conn.execute(
                        """
                        INSERT INTO order_items (
                            order_id, product_id, product_name_ru, product_name_en, artist,
                            unit_price_kzt, quantity, line_total_kzt, selected_size, selected_packaging, is_preorder
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (order_id, pid, p_name_ru, p_name_en, artist, unit_kzt, qty, line_total, sel_size, sel_pkg, is_pre),
                    )
                    conn.execute("COMMIT")
                except Exception:
                    conn.execute("ROLLBACK")
                    raise

                self.send_json(201, {"ok": True, "order_number": order_number})
                return

            # 5. Admin Create Product
            if path == "/api/admin/products":
                if not self.require_admin():
                    return
                name_ru = sanitize_text(body.get("name_ru", ""), 200)
                name_en = sanitize_text(body.get("name_en", ""), 200)
                if not name_ru or not name_en:
                    self.send_json(400, {"error": "Product name in RU and EN is required"})
                    return
                slug = sanitize_text(body.get("slug", ""), 160) or slugify(name_en)
                if conn.execute("SELECT id FROM products WHERE slug = ?", (slug,)).fetchone():
                    slug = f"{slug}-{secrets.token_hex(2)}"
                price_kzt = max(0, int(body.get("price_kzt", 0)))
                images = body.get("images") or []
                if isinstance(images, str):
                    images = [u.strip() for u in images.split(",") if u.strip()]
                cat_id = body.get("category_id")
                cat_id = int(cat_id) if cat_id else None
                now = utc_now_iso()
                cur = conn.execute(
                    """
                    INSERT INTO products (
                        slug, name_ru, name_en, artist, product_type_ru, product_type_en,
                        description_ru, description_en, price_kzt, category_id, images_json,
                        is_published, is_featured, is_sold_out, allow_purchase, is_preorder,
                        preorder_release_date, preorder_conditions_ru, preorder_conditions_en, sizes,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        slug, name_ru, name_en,
                        sanitize_text(body.get("artist", ""), 120),
                        sanitize_text(body.get("product_type_ru", ""), 120),
                        sanitize_text(body.get("product_type_en", ""), 120),
                        sanitize_text(body.get("description_ru", ""), 3000),
                        sanitize_text(body.get("description_en", ""), 3000),
                        price_kzt, cat_id, json.dumps(images),
                        1 if body.get("is_published", True) else 0,
                        1 if body.get("is_featured", False) else 0,
                        1 if body.get("is_sold_out", False) else 0,
                        1 if body.get("allow_purchase", True) else 0,
                        1 if body.get("is_preorder", False) else 0,
                        sanitize_text(body.get("preorder_release_date", ""), 60),
                        sanitize_text(body.get("preorder_conditions_ru", ""), 1000),
                        sanitize_text(body.get("preorder_conditions_en", ""), 1000),
                        sanitize_text(body.get("sizes", ""), 120),
                        now, now,
                    ),
                )
                self.send_json(201, {"id": cur.lastrowid, "slug": slug})
                return

            # 6. Admin Create Category
            if path == "/api/admin/categories":
                if not self.require_admin():
                    return
                name_ru = sanitize_text(body.get("name_ru", ""), 100)
                name_en = sanitize_text(body.get("name_en", ""), 100)
                if not name_ru or not name_en:
                    self.send_json(400, {"error": "Category name in RU and EN is required"})
                    return
                slug = sanitize_text(body.get("slug", ""), 100) or slugify(name_en)
                if conn.execute("SELECT id FROM categories WHERE slug = ?", (slug,)).fetchone():
                    slug = f"{slug}-{secrets.token_hex(2)}"
                cur = conn.execute(
                    "INSERT INTO categories (slug, name_ru, name_en, image_url, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (slug, name_ru, name_en, sanitize_text(body.get("image_url", ""), 500), int(body.get("sort_order", 0)), utc_now_iso()),
                )
                self.send_json(201, {"id": cur.lastrowid, "slug": slug})
                return

            # 7. Admin Refresh Currency
            if path == "/api/admin/currency/refresh":
                if not self.require_admin():
                    return
                result = refresh_exchange_rate(conn)
                self.send_json(200, result)
                return

            self.send_json(404, {"error": "API endpoint not found"})
        finally:
            conn.close()

    def do_PUT(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        body = self.read_json_body()
        if body is None:
            self.send_json(400, {"error": "Invalid JSON body"})
            return

        if not self.require_admin():
            return

        conn = get_db()
        try:
            # Update product
            if path.startswith("/api/admin/products/"):
                pid = int(path[len("/api/admin/products/"):].strip("/"))
                existing = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
                if not existing:
                    self.send_json(404, {"error": "Product not found"})
                    return
                images = body.get("images")
                if images is None:
                    images_json = existing["images_json"]
                elif isinstance(images, str):
                    images_json = json.dumps([u.strip() for u in images.split(",") if u.strip()])
                else:
                    images_json = json.dumps(images)
                cat_id = body.get("category_id")
                cat_id = int(cat_id) if cat_id else None
                conn.execute(
                    """
                    UPDATE products SET
                        name_ru = ?, name_en = ?, artist = ?, product_type_ru = ?, product_type_en = ?,
                        description_ru = ?, description_en = ?, price_kzt = ?, category_id = ?, images_json = ?,
                        is_published = ?, is_featured = ?, is_sold_out = ?, allow_purchase = ?, is_preorder = ?,
                        preorder_release_date = ?, preorder_conditions_ru = ?, preorder_conditions_en = ?, sizes = ?,
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        sanitize_text(body.get("name_ru", existing["name_ru"]), 200),
                        sanitize_text(body.get("name_en", existing["name_en"]), 200),
                        sanitize_text(body.get("artist", existing["artist"]), 120),
                        sanitize_text(body.get("product_type_ru", existing["product_type_ru"]), 120),
                        sanitize_text(body.get("product_type_en", existing["product_type_en"]), 120),
                        sanitize_text(body.get("description_ru", existing["description_ru"]), 3000),
                        sanitize_text(body.get("description_en", existing["description_en"]), 3000),
                        max(0, int(body.get("price_kzt", existing["price_kzt"]))),
                        cat_id, images_json,
                        1 if body.get("is_published", bool(existing["is_published"])) else 0,
                        1 if body.get("is_featured", bool(existing["is_featured"])) else 0,
                        1 if body.get("is_sold_out", bool(existing["is_sold_out"])) else 0,
                        1 if body.get("allow_purchase", bool(existing["allow_purchase"])) else 0,
                        1 if body.get("is_preorder", bool(existing["is_preorder"])) else 0,
                        sanitize_text(body.get("preorder_release_date", existing["preorder_release_date"]), 60),
                        sanitize_text(body.get("preorder_conditions_ru", existing["preorder_conditions_ru"]), 1000),
                        sanitize_text(body.get("preorder_conditions_en", existing["preorder_conditions_en"]), 1000),
                        sanitize_text(body.get("sizes", existing["sizes"]), 120),
                        utc_now_iso(), pid,
                    ),
                )
                self.send_json(200, {"ok": True})
                return

            # Update category
            if path.startswith("/api/admin/categories/"):
                cid = int(path[len("/api/admin/categories/"):].strip("/"))
                existing = conn.execute("SELECT * FROM categories WHERE id = ?", (cid,)).fetchone()
                if not existing:
                    self.send_json(404, {"error": "Category not found"})
                    return
                conn.execute(
                    "UPDATE categories SET name_ru = ?, name_en = ?, image_url = ?, sort_order = ? WHERE id = ?",
                    (
                        sanitize_text(body.get("name_ru", existing["name_ru"]), 100),
                        sanitize_text(body.get("name_en", existing["name_en"]), 100),
                        sanitize_text(body.get("image_url", existing["image_url"]), 500),
                        int(body.get("sort_order", existing["sort_order"])),
                        cid,
                    ),
                )
                self.send_json(200, {"ok": True})
                return

            # Update order status & internal notes
            if path.startswith("/api/admin/orders/"):
                oid = int(path[len("/api/admin/orders/"):].strip("/"))
                existing = conn.execute("SELECT * FROM orders WHERE id = ?", (oid,)).fetchone()
                if not existing:
                    self.send_json(404, {"error": "Order not found"})
                    return
                status = body.get("status", existing["status"])
                if status not in ORDER_STATUSES:
                    self.send_json(400, {"error": "Invalid order status"})
                    return
                notes = sanitize_text(body.get("internal_notes", existing["internal_notes"]), 2000)
                conn.execute(
                    "UPDATE orders SET status = ?, internal_notes = ?, updated_at = ? WHERE id = ?",
                    (status, notes, utc_now_iso(), oid),
                )
                self.send_json(200, {"ok": True})
                return

            # Update settings
            if path == "/api/admin/settings":
                now = utc_now_iso()
                allowed_keys = {
                    "store_name", "instagram_username", "contact_email", "contact_phone",
                    "contact_address_ru", "contact_address_en", "exchange_rate_source",
                    "exchange_rate_auto", "exchange_rate_manual_kzt", "exchange_rate_current_kzt",
                    "courier_fee_kzt", "courier_negotiated", "default_language",
                    "hero_headline_ru", "hero_headline_en", "hero_subheadline_ru", "hero_subheadline_en",
                    "hero_image_url", "promo_banner_active", "promo_banner_ru", "promo_banner_kz", "promo_banner_en",
                    "homepage_about_ru", "homepage_about_en", "featured_product_ids", "telegram_bot_token", "telegram_chat_id", "bg_music_enabled", "bg_music_title", "bg_music_url", "calendar_audio_enabled", "calendar_audio_url", "packaging_options", "lookbook_items", "size_guide_rows",
                }
                for k, v in body.items():
                    if k in allowed_keys:
                        val_str = json.dumps(v) if isinstance(v, (list, dict)) else str(v)
                        conn.execute(
                            "INSERT OR REPLACE INTO store_settings (key, value, updated_at) VALUES (?, ?, ?)",
                            (k, val_str, now),
                        )
                self.send_json(200, {"ok": True})
                return

            self.send_json(404, {"error": "API endpoint not found"})
        finally:
            conn.close()

    def do_DELETE(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if not self.require_admin():
            return

        conn = get_db()
        try:
            if path.startswith("/api/admin/products/"):
                pid = int(path[len("/api/admin/products/"):].strip("/"))
                conn.execute("DELETE FROM products WHERE id = ?", (pid,))
                self.send_json(200, {"ok": True})
                return

            if path.startswith("/api/admin/categories/"):
                cid = int(path[len("/api/admin/categories/"):].strip("/"))
                conn.execute("DELETE FROM categories WHERE id = ?", (cid,))
                self.send_json(200, {"ok": True})
                return

            if path.startswith("/api/admin/orders/"):
                oid = int(path[len("/api/admin/orders/"):].strip("/"))
                conn.execute("DELETE FROM orders WHERE id = ?", (oid,))
                self.send_json(200, {"ok": True})
                return

            if path.startswith("/api/admin/messages/"):
                mid = int(path[len("/api/admin/messages/"):].strip("/"))
                conn.execute("DELETE FROM contact_messages WHERE id = ?", (mid,))
                self.send_json(200, {"ok": True})
                return

            self.send_json(404, {"error": "API endpoint not found"})
        finally:
            conn.close()

    def handle_upload(self) -> None:
        if not self.require_admin():
            return
        content_type = self.headers.get("Content-Type", "")
        if "multipart/form-data" not in content_type:
            self.send_json(400, {"error": "Expected multipart/form-data"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 36_000_000:
                self.send_json(400, {"error": "File too large (max 35MB)"})
                return
            raw_body = self.rfile.read(length)
            header_bytes = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8")
            msg = email.parser.BytesParser(policy=email.policy.default).parsebytes(header_bytes + raw_body)
            for part in msg.iter_parts():
                filename = part.get_filename()
                if not filename:
                    continue
                ext = os.path.splitext(filename)[1].lower()
                if ext not in (".jpg", ".jpeg", ".png", ".webp", ".mp4", ".webm", ".mov", ".mp3", ".wav", ".m4a", ".ogg"):
                    self.send_json(400, {"error": "Allowed formats: JPG, PNG, WEBP, MP4, WEBM, MOV, MP3, WAV, M4A, OGG"})
                    return
                safe_name = f"upload-{int(time.time())}-{secrets.token_hex(4)}{ext}"
                out_path = os.path.join(UPLOADS_DIR, safe_name)
                payload = part.get_payload(decode=True)
                os.makedirs(UPLOADS_DIR, exist_ok=True)
                with open(out_path, "wb") as f:
                    f.write(payload)
                guessed_ct, _ = mimetypes.guess_type(safe_name)
                if not guessed_ct:
                    guessed_ct = "application/octet-stream"
                conn = get_db()
                try:
                    conn.execute(
                        "INSERT OR REPLACE INTO media_files (filename, content_type, data_b64, created_at) VALUES (?, ?, ?, ?)",
                        (safe_name, guessed_ct, base64.b64encode(payload).decode("ascii"), utc_now_iso()),
                    )
                finally:
                    conn.close()
                self.send_json(201, {"url": f"/uploads/{safe_name}"})
                return
            self.send_json(400, {"error": "No file field found"})
        except Exception as exc:
            self.send_json(500, {"error": f"Upload failed: {exc}"})


def main() -> None:
    init_db()
    server = ThreadingHTTPServer((HOST, PORT), BlankoHandler)
    print(f"BLANKO® e-commerce server running on http://{HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
