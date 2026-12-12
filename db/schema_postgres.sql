-- BLANKO® (BLANKO CLUB KZ) — PostgreSQL Production Schema

CREATE TABLE IF NOT EXISTS admin_users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(80) UNIQUE NOT NULL,
    email VARCHAR(160) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    role VARCHAR(32) NOT NULL DEFAULT 'admin',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
    id SERIAL PRIMARY KEY,
    slug VARCHAR(120) UNIQUE NOT NULL,
    name_ru VARCHAR(120) NOT NULL,
    name_en VARCHAR(120) NOT NULL,
    image_url TEXT DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
    id SERIAL PRIMARY KEY,
    slug VARCHAR(160) UNIQUE NOT NULL,
    name_ru VARCHAR(200) NOT NULL,
    name_en VARCHAR(200) NOT NULL,
    artist VARCHAR(120) NOT NULL DEFAULT '',
    product_type_ru VARCHAR(120) NOT NULL DEFAULT '',
    product_type_en VARCHAR(120) NOT NULL DEFAULT '',
    description_ru TEXT NOT NULL DEFAULT '',
    description_en TEXT NOT NULL DEFAULT '',
    price_kzt INTEGER NOT NULL CHECK (price_kzt >= 0),
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    images_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_published BOOLEAN NOT NULL DEFAULT TRUE,
    is_featured BOOLEAN NOT NULL DEFAULT FALSE,
    is_sold_out BOOLEAN NOT NULL DEFAULT FALSE,
    allow_purchase BOOLEAN NOT NULL DEFAULT TRUE,
    is_preorder BOOLEAN NOT NULL DEFAULT FALSE,
    preorder_release_date VARCHAR(60) DEFAULT '',
    preorder_conditions_ru TEXT DEFAULT '',
    preorder_conditions_en TEXT DEFAULT '',
    sizes VARCHAR(120) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customers (
    id SERIAL PRIMARY KEY,
    full_name VARCHAR(120) NOT NULL,
    phone VARCHAR(40) NOT NULL,
    instagram VARCHAR(80) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
    id SERIAL PRIMARY KEY,
    order_number VARCHAR(32) UNIQUE NOT NULL,
    customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
    customer_name VARCHAR(120) NOT NULL,
    customer_phone VARCHAR(40) NOT NULL,
    customer_instagram VARCHAR(80) NOT NULL,
    delivery_method VARCHAR(30) NOT NULL,
    delivery_address TEXT NOT NULL DEFAULT '',
    customer_comment TEXT NOT NULL DEFAULT '',
    subtotal_kzt INTEGER NOT NULL,
    delivery_fee_kzt INTEGER NOT NULL DEFAULT 0,
    delivery_negotiated BOOLEAN NOT NULL DEFAULT TRUE,
    total_kzt INTEGER NOT NULL,
    exchange_rate_kzt_per_usd NUMERIC(10, 2) NOT NULL,
    total_usd_approx NUMERIC(10, 2) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'NEW',
    internal_notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_items (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    product_name_ru VARCHAR(200) NOT NULL,
    product_name_en VARCHAR(200) NOT NULL,
    artist VARCHAR(120) NOT NULL DEFAULT '',
    unit_price_kzt INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity >= 1),
    line_total_kzt INTEGER NOT NULL,
    selected_size VARCHAR(32) NOT NULL DEFAULT '',
    is_preorder BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS store_settings (
    key VARCHAR(100) PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS contact_messages (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    contact VARCHAR(120) NOT NULL,
    message TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
