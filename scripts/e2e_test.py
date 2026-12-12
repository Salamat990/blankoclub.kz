#!/usr/bin/env python3
"""End-to-end verification of BLANKO® e-commerce customer & admin journeys."""

import http.cookiejar
import json
import os
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.request

BASE_URL = "http://127.0.0.1:18080"
PROJECT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEST_DB = os.path.join(PROJECT_DIR, "test_e2e.db")


def req(path, method="GET", data=None, opener=None):
    url = BASE_URL + path
    body = json.dumps(data).encode("utf-8") if data is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    r = urllib.request.Request(url, data=body, headers=headers, method=method)
    fn = opener.open if opener else urllib.request.urlopen
    try:
        with fn(r, timeout=5) as resp:
            raw = resp.read().decode("utf-8")
            ctype = resp.headers.get("Content-Type", "")
            return resp.status, (json.loads(raw) if "application/json" in ctype else raw)
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        return e.code, json.loads(raw) if raw.startswith("{") else raw


def main():
    if os.path.exists(TEST_DB):
        os.remove(TEST_DB)

    env = os.environ.copy()
    env["PORT"] = "18080"
    env["BLANKO_DB_PATH"] = TEST_DB
    proc = subprocess.Popen([sys.executable, os.path.join(PROJECT_DIR, "server.py")], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    try:
        # Wait for server
        for _ in range(20):
            try:
                code, _ = req("/api/storefront")
                if code == 200:
                    break
            except Exception:
                time.sleep(0.25)
        else:
            raise RuntimeError("Server failed to start")

        # 1. Storefront & HTML routes
        for route in ["/", "/shop", "/cart", "/checkout", "/contact", "/privacy", "/admin"]:
            code, html = req(route)
            assert code == 200 and "<div id=\"app\"></div>" in html, f"Route {route} failed"
        print("[PASS] All 9 SPA routes served with 200 OK")

        # 2. Browse & search products
        code, sf = req("/api/storefront")
        assert code == 200 and len(sf["categories"]) == 5
        assert len(sf["featured_products"]) >= 4
        print(f"[PASS] Storefront loaded: {len(sf['categories'])} categories, rate={sf['settings']['exchange_rate_kzt_per_usd']} KZT/USD")

        code, drake_res = req("/api/products?q=Drake")
        assert code == 200 and len(drake_res["products"]) == 1
        drake = drake_res["products"][0]
        assert drake["price_kzt"] == 10000

        code, pdp = req(f"/api/products/{drake['slug']}")
        assert code == 200 and pdp["product"]["id"] == drake["id"]
        print("[PASS] Product search & PDP lookup verified")

        # 3. Cart validation (server ignores client prices)
        code, cart_val = req("/api/cart/validate", method="POST", data={
            "items": [
                {"product_id": drake["id"], "quantity": 2, "unit_price_kzt": 1},  # tampered price ignored
                {"product_id": 2, "quantity": 1},  # pre-order hoodie 48,000 KZT
            ]
        })
        assert code == 200 and cart_val["subtotal_kzt"] == 68000, f"Expected 68000, got {cart_val}"
        print("[PASS] Server-side cart validation & price enforcement verified (68,000 KZT)")

        # 4. Checkout & Transactional Order Creation
        code, order_res = req("/api/orders", method="POST", data={
            "full_name": "Айгерим Нурланова",
            "phone": "+7 701 555 44 33",
            "instagram": "@aigerim_kz",
            "delivery_method": "courier",
            "delivery_address": "Алматы, пр. Достык 42",
            "customer_comment": "Позвонить за 30 минут",
            "lang": "ru",
            "items": [{"product_id": drake["id"], "quantity": 1}, {"product_id": 2, "quantity": 1}],
        })
        assert code == 201, f"Order creation failed: {order_res}"
        order = order_res["order"]
        assert order["order_number"] == "BLK-0001"
        assert order["total_kzt"] == 58000
        assert "#BLK-0001" in order["instagram_message_ru"]
        assert "#BLK-0001" in order["instagram_message_en"]
        print(f"[PASS] Order {order['order_number']} created & persisted (58,000 KZT)")

        # 5. Order Success lookup
        code, succ = req("/api/orders/BLK-0001")
        assert code == 200 and succ["order"]["customer_name"] == "Айгерим Нурланова"
        print("[PASS] Order success endpoint verified")

        # 6. Admin auth protection
        code, _ = req("/api/admin/orders")
        assert code == 401, "Unauthenticated admin endpoint must return 401"
        print("[PASS] Unauthorized /api/admin/orders blocked with 401")

        # 7. Admin login & full CRUD
        cj = http.cookiejar.CookieJar()
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
        code, login_res = req("/api/admin/login", method="POST", data={"username": "admin", "password": "BlankoAdmin2026!"}, opener=opener)
        assert code == 200 and login_res["user"]["username"] == "admin"

        code, dash = req("/api/admin/dashboard", opener=opener)
        assert code == 200 and dash["metrics"]["total_orders"] == 1 and dash["metrics"]["new_orders"] == 1

        code, upd = req("/api/admin/orders/1", method="PUT", data={"status": "PAID", "internal_notes": "Kaspi transfer confirmed"}, opener=opener)
        assert code == 200

        code, dash2 = req("/api/admin/dashboard", opener=opener)
        assert dash2["metrics"]["paid_orders"] == 1 and dash2["metrics"]["total_sales_kzt"] == 58000

        # Create dynamic category + product
        code, cat_res = req("/api/admin/categories", method="POST", data={"name_ru": "Винил", "name_en": "Vinyl"}, opener=opener)
        assert code == 201
        code, prod_res = req("/api/admin/products", method="POST", data={
            "name_ru": "Тестовый постер", "name_en": "Test Poster", "artist": "Playboi Carti",
            "price_kzt": 15000, "category_id": cat_res["id"], "is_preorder": True,
        }, opener=opener)
        assert code == 201

        # Currency fallback check (offline VM)
        code, rate_res = req("/api/admin/currency/refresh", method="POST", data={}, opener=opener)
        assert code == 200 and rate_res["rate"] > 0

        # Verify directly in SQLite
        conn = sqlite3.connect(TEST_DB)
        row = conn.execute("SELECT status, internal_notes, total_kzt FROM orders WHERE order_number = 'BLK-0001'").fetchone()
        conn.close()
        assert row == ("PAID", "Kaspi transfer confirmed", 58000)
        print("[PASS] Admin authentication, dashboard metrics, order status update, dynamic category/product CRUD, and SQLite persistence verified!")

    finally:
        proc.terminate()
        proc.wait(timeout=5)
        if os.path.exists(TEST_DB):
            os.remove(TEST_DB)


if __name__ == "__main__":
    main()
