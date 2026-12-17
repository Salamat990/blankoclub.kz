(function () {
  const I18N = window.BLANKO_I18N;

  function initialPath() {
    const p = window.location.pathname || "/";
    if (p === "/srcdoc" || p.endsWith(".html")) return "/";
    return p + (window.location.search || "");
  }

  const state = {
    currentPath: initialPath(),
    lang: localStorage.getItem("blanko_lang") || "ru",
    cart: loadCart(),
    storefront: null,
    mobileMenuOpen: false,
    adminUser: null,
    adminTab: "dashboard",
    adminData: {
      dashboard: null,
      products: [],
      categories: [],
      orders: [],
      settings: null,
    },
    editingProductId: null,
    editingCategoryId: null,
  };

  function loadCart() {
    try {
      const raw = localStorage.getItem("blanko_cart");
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveCart() {
    localStorage.setItem("blanko_cart", JSON.stringify(state.cart));
    updateCartBadge();
  }

  function t(key) {
    return (I18N[state.lang] && I18N[state.lang][key]) || I18N.en[key] || key;
  }

  function esc(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtKZT(n) {
    const num = Math.round(Number(n) || 0);
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " KZT";
  }

  function fmtUSD(n) {
    const num = Number(n) || 0;
    return "≈ $" + num.toFixed(2) + " USD";
  }

  function toast(msg, isError = false) {
    const root = document.getElementById("toast-root");
    const el = document.createElement("div");
    el.className = "toast" + (isError ? " error" : "");
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3200);
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: "same-origin",
      headers: opts.body instanceof FormData ? {} : { "Content-Type": "application/json", ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function getLoc() {
    return new URL(state.currentPath || "/", "http://localhost");
  }

  function navigate(path) {
    if (state.currentPath === path) {
      renderRoute();
      return;
    }
    state.currentPath = path;
    try {
      window.history.pushState({}, "", path);
    } catch {}
    state.mobileMenuOpen = false;
    window.scrollTo({ top: 0, behavior: "instant" });
    renderRoute();
  }

  function setLang(lang) {
    state.lang = ["ru", "kz", "en"].includes(lang) ? lang : "ru";
    localStorage.setItem("blanko_lang", state.lang);
    document.documentElement.lang = state.lang;
    renderRoute();
  }

  function cartCount() {
    return state.cart.reduce((sum, it) => sum + (Number(it.quantity) || 0), 0);
  }

  function updateCartBadge() {
    const el = document.getElementById("header-cart-count");
    if (el) el.textContent = String(cartCount());
  }

  function getPackagingOptions() {
    const raw = state.storefront && state.storefront.settings && state.storefront.settings.packaging_options;
    if (Array.isArray(raw) && raw.length) return raw;
    if (typeof raw === "string" && raw.trim()) {
      try { const p = JSON.parse(raw); if (Array.isArray(p) && p.length) return p; } catch (_) {}
    }
    return [
      { code: "standard", name_ru: "Стандарт", name_kz: "Стандарт", name_en: "Standard", price_kzt: 0, image_url: "", in_stock: true },
      { code: "bag", name_ru: "Фирменный пакет", name_kz: "Фирмалық пакет", name_en: "Branded Bag", price_kzt: 1500, image_url: "/uploads/pkg-bag.jpg", in_stock: true },
      { code: "box_bag", name_ru: "Коробка + пакет BLANKO®", name_kz: "Қорап + пакет BLANKO®", name_en: "Box + Bag BLANKO®", price_kzt: 3500, image_url: "/uploads/pkg-box-bag.jpg", in_stock: true },
    ];
  }

  function isVideoUrl(u) {
    return /\.(mp4|webm|mov)(\?|$)/i.test(String(u || ""));
  }

  function getLookbookItems() {
    const raw = state.storefront && state.storefront.settings && state.storefront.settings.lookbook_items;
    if (Array.isArray(raw) && raw.length) return raw;
    if (typeof raw === "string" && raw.trim()) {
      try { const p = JSON.parse(raw); if (Array.isArray(p) && p.length) return p; } catch (_) {}
    }
    return [
      { url: "/uploads/hero-editorial.jpg", label: "01 · ALMATY ARCHIVE", href: "/shop" },
      { url: "/uploads/travis-hoodie.jpg", label: "02 · HEAVYWEIGHT FLEECE", href: "/shop" },
      { url: "/uploads/drake-calendar.jpg", label: "03 · PRINT & OBJECTS", href: "/shop" },
      { url: "/uploads/kanye-tee.jpg", label: "04 · SOUND & CULTURE", href: "/shop" },
    ];
  }

  function getSizeGuideRows() {
    const raw = state.storefront && state.storefront.settings && state.storefront.settings.size_guide_rows;
    if (Array.isArray(raw) && raw.length) return raw;
    if (typeof raw === "string" && raw.trim()) {
      try { const p = JSON.parse(raw); if (Array.isArray(p) && p.length) return p; } catch (_) {}
    }
    return [
      { size: "S", chest: "58", length: "69", sleeve: "60", fit: "165–173 / 55–65" },
      { size: "M", chest: "61", length: "72", sleeve: "62", fit: "172–180 / 65–75" },
      { size: "L", chest: "64", length: "75", sleeve: "64", fit: "178–186 / 75–88" },
      { size: "XL", chest: "67", length: "78", sleeve: "66", fit: "184–195 / 86–102" },
    ];
  }

  function pkgLabel(code) {
    const opts = getPackagingOptions();
    const opt = opts.find((x) => x.code === code) || opts[0];
    if (!opt) return t("pkg_standard");
    const nm = state.lang === "kz" ? (opt.name_kz || opt.name_ru) : state.lang === "en" ? (opt.name_en || opt.name_ru) : opt.name_ru;
    const fee = Number(opt.price_kzt || 0);
    return fee > 0 ? `${nm} (+${fmtKZT(fee)})` : nm;
  }

  function addToCart(product, qty = 1, selectedSize = "", selectedPackaging = "standard") {
    if (!product.allow_purchase || product.is_sold_out) {
      toast(t("badge_unavailable"), true);
      return;
    }
    const sz = selectedSize || ((product.sizes_list && product.sizes_list[0]) || "");
    const pkg = selectedPackaging || "standard";
    const existing = state.cart.find((c) => c.product_id === product.id && (c.selected_size || "") === sz && (c.selected_packaging || "standard") === pkg);
    if (existing) {
      existing.quantity = Math.min(99, existing.quantity + qty);
    } else {
      state.cart.push({ product_id: product.id, quantity: Math.max(1, Math.min(99, qty)), selected_size: sz, selected_packaging: pkg });
    }
    saveCart();
    toast(t("pdp_added"));
  }

  function renderHeader() {
    const s = (state.storefront && state.storefront.settings) || {};
    const path = getLoc().pathname;
    const promoActive = s.promo_banner_active === "1";
    const promoText = state.lang === "kz" ? (s.promo_banner_kz || s.promo_banner_ru) : state.lang === "en" ? s.promo_banner_en : s.promo_banner_ru;

    const igHandle = (s.instagram_username || "blankoclubkz").replace(/^@/, "");
return `
      ${promoActive && promoText ? `<div class="promo-bar">${esc(promoText)}</div>` : ""}
      <div class="top-utility-bar">
        <div class="container top-utility-inner">
          <div class="lang-switch" role="group" aria-label="Language switcher">
            <button type="button" class="lang-btn ${state.lang === "ru" ? "active" : ""}" data-lang="ru">RU</button>
            <button type="button" class="lang-btn ${state.lang === "kz" ? "active" : ""}" data-lang="kz">KZ</button>
            <button type="button" class="lang-btn ${state.lang === "en" ? "active" : ""}" data-lang="en">EN</button>
          </div>
          <span>ALMATY · @${esc(igHandle)}</span>
        </div>
      </div>
      <header class="site-header">
        <div class="container header-inner">
          <a href="/" data-nav="/" class="brand-logo">${esc(s.store_name || "BLANKO®")}</a>
          <nav class="nav-links" aria-label="Main navigation">
            <a href="/" data-nav="/" class="nav-link ${path === "/" ? "active" : ""}">${t("nav_home")}</a>
            <a href="/shop" data-nav="/shop" class="nav-link ${path.startsWith("/shop") ? "active" : ""}">${t("nav_shop")}</a>
            <a href="/contact" data-nav="/contact" class="nav-link ${path === "/contact" ? "active" : ""}">${t("nav_contact")}</a>
            <a href="/privacy" data-nav="/privacy" class="nav-link ${path === "/privacy" ? "active" : ""}">${t("nav_privacy")}</a>
            
          </nav>
          <div class="header-actions">
            <a href="/cart" data-nav="/cart" class="cart-btn">
              <span>${t("nav_cart")}</span>
              <span>(<span id="header-cart-count">${cartCount()}</span>)</span>
            </a>
            <button type="button" class="mobile-menu-btn" id="mobile-menu-toggle">${t("nav_menu")}</button>
          </div>
        </div>
        <div class="mobile-drawer ${state.mobileMenuOpen ? "open" : ""}" id="mobile-drawer">
          <a href="/" data-nav="/" class="nav-link">${t("nav_home")}</a>
          <a href="/shop" data-nav="/shop" class="nav-link">${t("nav_shop")}</a>
          <a href="/contact" data-nav="/contact" class="nav-link">${t("nav_contact")}</a>
          <a href="/privacy" data-nav="/privacy" class="nav-link">${t("nav_privacy")}</a>
          
        </div>
      </header>
    `;
  }

  function renderFooter() {
    const s = (state.storefront && state.storefront.settings) || {};
    const ig = (s.instagram_username || "blankoclubkz").replace(/^@/, "");
    return `
      <footer class="site-footer">
        <div class="container">
          <div class="footer-grid">
            <div>
              <div class="brand-logo" style="margin-bottom:14px">${esc(s.store_name || "BLANKO®")}</div>
              <p style="color:var(--text-sec);font-size:13px;max-width:340px">${t("footer_tagline")}</p>
              <p style="color:var(--text-sec);font-size:12px;margin-top:12px">${esc(state.lang === "ru" ? s.contact_address_ru : s.contact_address_en)}</p>
              ${s.contact_phone ? `<p style="color:var(--text-sec);font-size:12px;margin-top:6px">${esc(s.contact_phone)}</p>` : ""}
            </div>
            <div>
              <div class="footer-heading">${t("footer_nav")}</div>
              <div class="footer-list">
                <a href="/" data-nav="/">${t("nav_home")}</a>
                <a href="/shop" data-nav="/shop">${t("nav_shop")}</a>
                <a href="/cart" data-nav="/cart">${t("nav_cart")}</a>
              </div>
            </div>
            <div>
              <div class="footer-heading">${t("footer_info")}</div>
              <div class="footer-list">
                <a href="/contact" data-nav="/contact">${t("nav_contact")}</a>
                <a href="/privacy" data-nav="/privacy">${t("nav_privacy")}</a>
                
              </div>
            </div>
            <div>
              <div class="footer-heading">${t("footer_social")}</div>
              <div class="footer-list">
                <a href="https://instagram.com/${esc(ig)}" target="_blank" rel="noopener noreferrer">Instagram @${esc(ig)}</a>
                <span style="color:var(--text-sec)">${esc(s.contact_email || "concierge@blankoclubkz.com")}</span>
                <span style="color:var(--text-sec)">blankoclubkz.com</span>
              </div>
            </div>
          </div>
          <div class="footer-bottom">
            <span>© 2026 BLANKO® (BLANKO CLUB KZ). ${t("footer_rights")}</span>
            <span>${t("approx_usd_note")}</span>
          </div>
        </div>
      </footer>
    `;
  }

  function renderProductCard(p) {
    const name = state.lang === "ru" ? p.name_ru : p.name_en;
    const img = (p.images && p.images[0]) || "/uploads/hero-editorial.jpg";
    const canBuy = p.allow_purchase && !p.is_sold_out;
    return `
      <div class="product-card">
        <a href="/product/${esc(p.slug)}" data-nav="/product/${esc(p.slug)}" class="product-media" style="display:block">
          <img class="product-img-primary" src="${esc(img)}" alt="${esc(name)}" loading="lazy" />
          ${p.images && p.images.length > 1 ? `<img class="product-img-secondary" src="${esc(p.images[1])}" alt="${esc(name)}" loading="lazy" />` : ""}
          ${p.is_sold_out ? `<div class="soldout-overlay"><span>SOLD OUT</span></div>` : ""}
          <div class="badge-row">
            ${!p.is_sold_out && p.is_preorder ? `<span class="badge badge-solid">${t("badge_preorder")}</span>` : ""}
            ${!p.is_sold_out && !p.is_preorder && !p.allow_purchase ? `<span class="badge">${t("badge_unavailable")}</span>` : ""}
          </div>
        </a>
        <div class="product-info">
          <div class="product-artist">${esc(p.artist || "BLANKO®")}</div>
          <a href="/product/${esc(p.slug)}" data-nav="/product/${esc(p.slug)}" class="product-name">${esc(name)}</a>
          <div class="product-price-row">
            <span class="price-kzt">${fmtKZT(p.price_kzt)}</span>
            <span class="price-usd">${fmtUSD(p.price_usd_approx)}</span>
          </div>
          <div style="margin-top:12px;display:flex;gap:8px">
            <button type="button" class="btn ${p.is_sold_out ? "btn-outline" : "btn-primary"} btn-sm quick-add-btn" data-pid="${p.id}" style="flex:1" ${canBuy ? "" : "disabled"}>
              ${p.is_sold_out ? t("badge_sold_out") : t("pdp_add_to_cart")}
            </button>
          </div>
        </div>
      </div>
    `;
  }


  function ensureAudioPlayer() {
    const s = (state.storefront && state.storefront.settings) || {};
    if (s.bg_music_enabled === "0" || !s.bg_music_url) return "";
    if (!window.__blankoAudio) {
      window.__blankoAudio = new Audio();
      window.__blankoAudio.loop = true;
      window.__blankoAudio.volume = 0.55;
      window.__blankoAudioPlaying = false;
    }
    if (window.__blankoAudioSrc !== s.bg_music_url) {
      window.__blankoAudioSrc = s.bg_music_url;
      try { window.__blankoAudio.pause(); } catch (_) {}
      window.__blankoAudioPlaying = false;
      window.__blankoAudio.src = s.bg_music_url;
      try { window.__blankoAudio.load(); } catch (_) {}
    }
    const playing = !!window.__blankoAudioPlaying;
    return `
      <div class="music-player ${playing ? "is-playing" : ""}" id="blanko-music-player">
        <button type="button" class="music-toggle-btn ${playing ? "playing" : ""}" id="music-toggle-btn" aria-label="Toggle music">
          ${playing ? "❚❚" : "▶"}
        </button>
        <div class="music-eq" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
        <span class="music-title">${esc(s.bg_music_title || "BLANKO® SOUND")}</span>
      </div>
    `;
  }

  function initScrollReveals() {
    const targets = Array.from(document.querySelectorAll(".product-card, .cat-card, .editorial-block, .section-header, .summary-card"));
    if (!targets.length) return;
    targets.forEach((el, idx) => {
      el.classList.add("reveal-item");
      el.style.transitionDelay = `${(idx % 4) * 70}ms`;
    });
    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-revealed");
            io.unobserve(entry.target);
          }
        });
      }, { threshold: 0.08, rootMargin: "0px 0px -24px 0px" });
      targets.forEach((el) => io.observe(el));
      setTimeout(() => {
        targets.forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.top < window.innerHeight + 80) el.classList.add("is-revealed");
        });
      }, 120);
    } else {
      targets.forEach((el) => el.classList.add("is-revealed"));
    }
  }

  function initDesktopCursorAndParallax() {
    if (window.__blankoMotionBound) return;
    window.__blankoMotionBound = true;
    const cursor = document.getElementById("blanko-cursor");
    if (cursor && window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      let cx = -100, cy = -100, tx = -100, ty = -100;
      document.addEventListener("mousemove", (e) => {
        tx = e.clientX;
        ty = e.clientY;
        cursor.classList.add("is-visible");
        const target = e.target;
        const isCard = target && target.closest(".product-card, .cat-card");
        const isLink = target && target.closest("a, button, select, input");
        cursor.classList.toggle("is-card", Boolean(isCard));
        cursor.classList.toggle("is-link", Boolean(!isCard && isLink));
      });
      document.addEventListener("mouseleave", () => cursor.classList.remove("is-visible"));
      (function loop() {
        cx += (tx - cx) * 0.22;
        cy += (ty - cy) * 0.22;
        cursor.style.left = cx + "px";
        cursor.style.top = cy + "px";
        requestAnimationFrame(loop);
      })();
    }
    window.addEventListener("scroll", () => {
      const heroMedia = document.querySelector(".hero-media");
      if (heroMedia && window.scrollY < window.innerHeight) {
        heroMedia.style.transform = `translateY(${Math.round(window.scrollY * 0.14)}px)`;
      }
    }, { passive: true });
  }

  function renderShell(mainHtml) {
    document.getElementById("app").innerHTML = `
      ${renderHeader()}
      <main>${mainHtml}</main>
      ${renderFooter()}
      ${ensureAudioPlayer()}
    `;
    bindGlobalEvents();
  }

  function bindGlobalEvents() {
    if (window.__blankoGlobalBound) return;
    let logoClicks = 0;
    let logoTimer = null;
    document.addEventListener("keydown", (e) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        navigate("/admin");
      }
    });

    window.__blankoGlobalBound = true;
    document.addEventListener("click", (e) => {
      if (e.target.closest(".brand-logo")) {
        logoClicks += 1;
        clearTimeout(logoTimer);
        logoTimer = setTimeout(() => { logoClicks = 0; }, 1600);
        if (logoClicks >= 5) {
          e.preventDefault();
          logoClicks = 0;
          navigate("/admin");
          return;
        }
      }
      const navEl = e.target.closest("[data-nav]");
      if (navEl && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        navigate(navEl.getAttribute("data-nav"));
        return;
      }
      const langBtn = e.target.closest("[data-lang]");
      if (langBtn) {
        setLang(langBtn.getAttribute("data-lang"));
        return;
      }
      if (e.target.closest("#music-toggle-btn")) {
        const audio = window.__blankoAudio;
        const btn = document.getElementById("music-toggle-btn");
        const playerEl = document.getElementById("blanko-music-player");
        if (audio) {
          if (audio.paused) {
            audio.play().then(() => {
              window.__blankoAudioPlaying = true;
              if (btn) { btn.classList.add("playing"); btn.textContent = "❚❚"; }
            }).catch(() => toast("Click again to play audio", true));
          } else {
            audio.pause();
            window.__blankoAudioPlaying = false;
            if (btn) { btn.classList.remove("playing"); btn.textContent = "▶"; }
          }
        }
        return;
      }
      if (e.target.closest("#mobile-menu-toggle")) {
        state.mobileMenuOpen = !state.mobileMenuOpen;
        const dr = document.getElementById("mobile-drawer");
        if (dr) dr.classList.toggle("open", state.mobileMenuOpen);
        return;
      }
      const addBtn = e.target.closest(".quick-add-btn");
      if (addBtn) {
        const pid = Number(addBtn.getAttribute("data-pid"));
        const allProds = [
          ...((state.storefront && state.storefront.featured_products) || []),
          ...((state.storefront && state.storefront.latest_drops) || []),
        ];
        const prod = allProds.find((x) => x.id === pid);
        if (prod) {
          addToCart(prod, 1);
        } else {
          api("/api/products").then((res) => {
            const p = (res.products || []).find((x) => x.id === pid);
            if (p) addToCart(p, 1);
          });
        }
      }
    });
  }

  // 1. HOME PAGE

  const BLANKO_CAL_PAGES = [
    { type: "cover", code: "00", short: "COVER" },
    { month: "JANUARY", short: "JAN", days: 31, offset: 4, lyric: "You pretend to see life clearly, yearly" },
    { month: "FEBRUARY", short: "FEB", days: 28, offset: 0, lyric: "Put the evil eye and the pride aside / For the fantasy of gettin' married, very scary" },
    { month: "MARCH", short: "MAR", days: 31, offset: 0, lyric: "Got you already second guessin' titles" },
    { month: "APRIL", short: "APR", days: 30, offset: 3, lyric: "Spring is here and just like a spring you start to spiral" },
    { month: "MAY", short: "MAY", days: 31, offset: 5, lyric: "May brings some warmer days / Poolside gettin' very tan" },
    { month: "JUNE", short: "JUN", days: 30, offset: 1, lyric: "Movin' ice cold, goin' back and forth with a married man" },
    { month: "JULY", short: "JUL", days: 31, offset: 3, lyric: "That's when I found out you lied" },
    { month: "AUGUST", short: "AUG", days: 31, offset: 6, lyric: "It was 'Baby this', 'Baby that'..." },
    { month: "SEPTEMBER", short: "SEP", days: 30, offset: 2, lyric: "We fallin' off, and I'm still the man you tryna win over" },
    { month: "OCTOBER", short: "OCT", days: 31, offset: 4, goldDay: 24, lyric: "October is all about me, 'cause your turn should've been over" },
    { month: "NOVEMBER", short: "NOV", days: 30, offset: 0, lyric: "Got you moodboardin' for next year and you're single" },
    { month: "DECEMBER", short: "DEC", days: 31, offset: 2, lyric: "The gift givin' month and now you wanna rekindle" },
  ];

  function renderCalPageHTML(idx) {
    const item = BLANKO_CAL_PAGES[idx] || BLANKO_CAL_PAGES[0];
    if (item.type === "cover") {
      return `
        <div class="cal-page">
          <div style="display:flex;justify-content:flex-end">
            <span style="font-size:clamp(18px,2.6vw,24px);font-weight:700;letter-spacing:0.12em">2027</span>
          </div>
          <div style="margin:auto;display:flex;flex-direction:column;align-items:center">
            <svg width="110" height="110" viewBox="0 0 120 120" fill="none" aria-hidden="true">
              <path d="M32 18 L43 40 M72 18 L63 40" stroke="#e5e5e5" stroke-width="5" stroke-linecap="round"/>
              <ellipse cx="48" cy="54" rx="18" ry="16" fill="#dcdcdc"/>
              <ellipse cx="41" cy="53" rx="4.2" ry="6" fill="#C92A2A"/>
              <ellipse cx="55" cy="52" rx="4.2" ry="6" fill="#C92A2A"/>
              <path d="M62 59 Q88 55 96 67 Q94 79 68 78 Q58 76 62 59Z" fill="#dcdcdc"/>
              <path d="M66 78 L63 106 M77 78 L75 104 M88 77 L88 103 M95 72 L97 98" stroke="#dcdcdc" stroke-width="5" stroke-linecap="round"/>
            </svg>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:12px">
            <div style="font-family:Georgia,serif;font-style:italic;font-size:clamp(10px,1.3vw,13px);color:#9e9e9e;line-height:1.4">
              “jealousy is just love and hate at the same time”<br><span style="font-style:normal;color:#777">-drake</span>
            </div>
            <div class="cal-foot" style="text-align:right">b l a n k o .</div>
          </div>
        </div>
      `;
    }
    const cells = [];
    for (let i = 0; i < item.offset; i++) cells.push(`<span></span>`);
    for (let d = 1; d <= item.days; d++) {
      const col = (item.offset + d - 1) % 7;
      const isWknd = col >= 5;
      const isGold = item.goldDay === d;
      cells.push(`<span class="${isGold ? "gold-day" : isWknd ? "wknd" : ""}">${d}</span>`);
    }
    return `
      <div class="cal-page">
        <div class="cal-month-head">
          <div>
            <div class="cal-month-name">${item.month}</div>
            <div class="cal-lyric">${item.lyric.replace(" / ", "<br>")}</div>
          </div>
          <span style="font-size:11px;letter-spacing:0.18em;color:#555">2027</span>
        </div>
        <div class="cal-grid-wrap">
          <div class="cal-weekdays">
            <span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span>
          </div>
          <div class="cal-days">${cells.join("")}</div>
        </div>
        <div class="cal-foot">b l a n k o .</div>
      </div>
    `;
  }

  function playPaperFlipSound() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = window.__blankoPaperCtx || (window.__blankoPaperCtx = new Ctx());
      if (ctx.state === "suspended") ctx.resume();
      const len = Math.floor(ctx.sampleRate * 0.14);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const env = Math.sin((i / len) * Math.PI);
        data[i] = (Math.random() * 2 - 1) * env * 0.08;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 1400;
      src.connect(filter);
      filter.connect(ctx.destination);
      src.start();
    } catch (_) {}
  }

  function wireHomeCalendar() {
    const stage = document.getElementById("cal-stage");
    const book = document.getElementById("cal-book");
    const baseLayer = document.getElementById("cal-base-layer");
    const leafLayer = document.getElementById("cal-leaf-layer");
    const prevBtn = document.getElementById("cal-prev");
    const nextBtn = document.getElementById("cal-next");
    const pills = document.querySelectorAll(".cal-pill");
    if (!stage || !book || !baseLayer || !leafLayer) return;

    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) stage.classList.add("in-focus");
      });
    }, { threshold: 0.25 });
    io.observe(stage);

    let cur = 0;
    let flipping = false;

    function syncPills() {
      pills.forEach((p, idx) => {
        const active = idx === cur;
        p.classList.toggle("active", active);
        if (active && p.scrollIntoView) {
          try { p.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" }); } catch (_) {}
        }
      });
    }

    let flipTimer = null;
    function flipTo(targetIdx, dir) {
      if (targetIdx === cur && !flipping) return;
      if (flipTimer) { clearTimeout(flipTimer); flipTimer = null; }
      const oldIdx = cur;
      cur = (targetIdx + BLANKO_CAL_PAGES.length) % BLANKO_CAL_PAGES.length;
      flipping = true;
      syncPills();
      playPaperFlipSound();

      leafLayer.className = "cal-flip-leaf";
      if (dir === "next") {
        leafLayer.innerHTML = renderCalPageHTML(oldIdx);
        baseLayer.innerHTML = renderCalPageHTML(cur);
        void leafLayer.offsetWidth;
        leafLayer.className = "cal-flip-leaf flip-next";
      } else {
        baseLayer.innerHTML = renderCalPageHTML(oldIdx);
        leafLayer.innerHTML = renderCalPageHTML(cur);
        void leafLayer.offsetWidth;
        leafLayer.className = "cal-flip-leaf flip-prev";
      }
      flipTimer = setTimeout(() => {
        baseLayer.innerHTML = renderCalPageHTML(cur);
        leafLayer.innerHTML = "";
        leafLayer.className = "cal-flip-leaf";
        flipping = false;
        flipTimer = null;
      }, 370);
    }

    let touchStartX = 0;
    let touchStartY = 0;
    let lastSwipeAt = 0;

    book.addEventListener("touchstart", (e) => {
      if (!e.touches || !e.touches[0]) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }, { passive: true });

    book.addEventListener("touchend", (e) => {
      if (!e.changedTouches || !e.changedTouches[0]) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy)) {
        lastSwipeAt = Date.now();
        if (dx < 0) flipTo(cur + 1, "next");
        else flipTo(cur - 1, "prev");
      }
    }, { passive: true });

    book.addEventListener("click", (e) => {
      if (Date.now() - lastSwipeAt < 350) return;
      const rect = book.getBoundingClientRect();
      if (e.clientX - rect.left < rect.width * 0.35) flipTo(cur - 1, "prev");
      else flipTo(cur + 1, "next");
    });
    const calAudioBtn = document.getElementById("cal-audio-btn");
    const calAudioUrl = (state.storefront && state.storefront.settings && state.storefront.settings.calendar_audio_url) || "";
    if (calAudioBtn && calAudioUrl) {
      if (!window.__blankoCalAudio) {
        window.__blankoCalAudio = new Audio();
        window.__blankoCalAudio.loop = true;
        window.__blankoCalAudio.volume = 0.72;
      }
      if (window.__blankoCalAudioSrc !== calAudioUrl) {
        window.__blankoCalAudioSrc = calAudioUrl;
        window.__blankoCalAudio.src = calAudioUrl;
      }
      const syncCalAudioBtn = () => {
        const playing = !window.__blankoCalAudio.paused;
        calAudioBtn.textContent = playing ? "❚❚ PAUSE" : "♪ SLIME YOU OUT";
        calAudioBtn.classList.toggle("btn-primary", playing);
        calAudioBtn.classList.toggle("btn-outline", !playing);
      };
      syncCalAudioBtn();
      calAudioBtn.addEventListener("click", async () => {
        try {
          if (window.__blankoCalAudio.paused) {
            if (window.__blankoAudio && !window.__blankoAudio.paused) {
              window.__resumeBgAfterCal = true;
              window.__blankoAudio.pause();
            } else {
              window.__resumeBgAfterCal = false;
            }
            await window.__blankoCalAudio.play();
          } else {
            window.__blankoCalAudio.pause();
            if (window.__resumeBgAfterCal && window.__blankoAudio) {
              window.__resumeBgAfterCal = false;
              try { await window.__blankoAudio.play(); } catch (_) {}
            }
          }
          syncCalAudioBtn();
        } catch (_) {}
      });
    }
    if (prevBtn) prevBtn.addEventListener("click", () => flipTo(cur - 1, "prev"));
    if (nextBtn) nextBtn.addEventListener("click", () => flipTo(cur + 1, "next"));
    pills.forEach((p) => {
      p.addEventListener("click", () => {
        const tIdx = Number(p.getAttribute("data-cal-idx"));
        flipTo(tIdx, tIdx >= cur ? "next" : "prev");
      });
    });
  }

  async function renderHome() {
    const sf = state.storefront;
    const s = sf.settings;
    const headline = state.lang === "ru" ? s.hero_headline_ru : s.hero_headline_en;
    const subheadline = state.lang === "ru" ? s.hero_subheadline_ru : s.hero_subheadline_en;
    const about = state.lang === "ru" ? s.homepage_about_ru : s.homepage_about_en;
    const ig = (s.instagram_username || "blankoclubkz").replace(/^@/, "");
    const artists = sf.artists && sf.artists.length ? sf.artists : ["Drake", "Travis Scott", "Kanye West", "The Weeknd"];

    renderShell(`
      <section class="hero">
        <img class="hero-bg" src="${esc(s.hero_image_url || "/uploads/hero-editorial.jpg")}" alt="BLANKO® Editorial" />
        <div class="hero-overlay"></div>
        <div class="container hero-content">
          <div class="hero-kicker">BLANKO CLUB KZ · ALMATY</div>
          <h1 class="hero-title">${esc(headline)}</h1>
          <p class="hero-subtitle">${esc(subheadline)}</p>
          <div style="display:flex;gap:14px;flex-wrap:wrap">
            <a href="/shop" data-nav="/shop" class="btn btn-primary">${t("explore_shop")}</a>
            <a href="https://instagram.com/${esc(ig)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline">@${esc(ig)}</a>
          </div>
        </div>
      </section>

      <div class="editorial-ticker" aria-hidden="true">
        <div class="editorial-ticker-track">
          <span>BLANKO® ALMATY</span><span>·</span>
          <span>MUSIC IS CULTURE</span><span>·</span>
          <span>ARCHIVAL MERCH &amp; VINYL</span><span>·</span>
          <span>DELIVERY ONLY</span><span>·</span>
          <span>BLANKO® ALMATY</span><span>·</span>
          <span>MUSIC IS CULTURE</span><span>·</span>
          <span>ARCHIVAL MERCH &amp; VINYL</span><span>·</span>
          <span>DELIVERY ONLY</span><span>·</span>
          <span>BLANKO® ALMATY</span><span>·</span>
          <span>MUSIC IS CULTURE</span><span>·</span>
          <span>ARCHIVAL MERCH &amp; VINYL</span><span>·</span>
          <span>DELIVERY ONLY</span><span>·</span>
        </div>
      </div>

      <section class="section">
        <div class="container">
          <div class="section-header">
            <div>
              <div class="section-label">${t("featured_label")}</div>
              <h2 class="section-title">${t("featured_title")}</h2>
            </div>
            <a href="/shop" data-nav="/shop" class="btn btn-outline btn-sm">${t("view_all")}</a>
          </div>
          <div class="product-grid">
            ${sf.featured_products.map(renderProductCard).join("")}
          </div>
        </div>
      </section>

      <section class="section">
        <div class="container">
          <div class="section-header">
            <div>
              <div class="section-label">${t("artists_label")}</div>
              <h2 class="section-title">${t("artists_title")}</h2>
            </div>
          </div>
          <div class="artist-grid">
            ${artists.slice(0, 4).map((artist) => `
              <a href="/shop?artist=${encodeURIComponent(artist)}" data-nav="/shop?artist=${encodeURIComponent(artist)}" class="artist-cell">
                <span class="artist-cell-sub">COLLECTION</span>
                <span class="artist-cell-title">${esc(artist)}</span>
              </a>
            `).join("")}
          </div>
        </div>
      </section>

      <section class="section">
        <div class="container">
          <div class="section-header">
            <div>
              <div class="section-label">${t("latest_label")}</div>
              <h2 class="section-title">${t("latest_title")}</h2>
            </div>
            <a href="/shop" data-nav="/shop" class="btn btn-outline btn-sm">${t("view_all")}</a>
          </div>
          <div class="product-grid">
            ${sf.latest_drops.map(renderProductCard).join("")}
          </div>
        </div>
      </section>

      <section class="section">
        <div class="container">
          <div class="section-header">
            <div>
              <div class="section-label">${t("cal_label")}</div>
              <h2 class="section-title">${t("cal_title")}</h2>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              ${s.calendar_audio_enabled !== "0" && s.calendar_audio_url ? `<button type="button" class="btn btn-outline btn-sm" id="cal-audio-btn">♪ SLIME YOU OUT</button>` : ""}
              <a href="/shop?q=calendar" data-nav="/shop?q=calendar" class="btn btn-outline btn-sm">${t("cal_cta")}</a>
            </div>
          </div>
          <div class="cal-showcase-wrap">
            <div class="cal-stage" id="cal-stage">
              <div class="cal-spiral-bar">
                ${Array.from({ length: 18 }).map(() => `<span class="cal-ring"></span>`).join("")}
              </div>
              <div class="cal-book" id="cal-book">
                <div id="cal-base-layer" class="cal-base-layer">${renderCalPageHTML(0)}</div>
                <div id="cal-leaf-layer" class="cal-flip-leaf"></div>
              </div>
            </div>
            <div class="cal-controls">
              <button type="button" class="btn btn-outline btn-sm" id="cal-prev">←</button>
              <div class="cal-pills">
                ${BLANKO_CAL_PAGES.map((pg, idx) => `<button type="button" class="cal-pill ${idx === 0 ? "active" : ""}" data-cal-idx="${idx}">${idx === 0 ? t("cal_cover") : pg.short}</button>`).join("")}
              </div>
              <button type="button" class="btn btn-outline btn-sm" id="cal-next">→</button>
            </div>
            <div style="margin-top:10px;font-size:12px;color:var(--text-sec);text-align:center">${t("cal_hint")}</div>
          </div>
        </div>
      </section>

      <section class="section">
        <div class="container">
          <div class="section-header">
            <div>
              <div class="section-label">${t("lookbook_label")}</div>
              <h2 class="section-title">${t("lookbook_title")}</h2>
            </div>
            <a href="/shop" data-nav="/shop" class="btn btn-outline btn-sm">${t("view_all")}</a>
          </div>
          <div class="lookbook-grid">
            ${getLookbookItems().map((item) => {
              const mediaUrl = item.url || item.img || "/uploads/hero-editorial.jpg";
              const href = item.href || "/shop";
              const label = item.label || "";
              const mediaEl = isVideoUrl(mediaUrl)
                ? `<video src="${esc(mediaUrl)}" autoplay muted loop playsinline></video>`
                : `<img src="${esc(mediaUrl)}" alt="${esc(label)}" loading="lazy" />`;
              return `
                <a href="${esc(href)}" data-nav="${esc(href)}" class="lookbook-card">
                  ${mediaEl}
                  <div class="lookbook-caption">${esc(label)}</div>
                </a>
              `;
            }).join("")}
          </div>
        </div>
      </section>

      <section class="section">
        <div class="container" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:40px;align-items:center">
          <div>
            <div class="section-label">${t("contact_label")}</div>
            <h2 class="section-title" style="margin-bottom:18px">${t("contact_title")}</h2>
            <p style="color:var(--text-sec);max-width:520px">${esc(about)}</p>
          </div>
          <div style="display:flex;gap:14px;flex-wrap:wrap;justify-content:flex-start">
            <a href="https://instagram.com/${esc(ig)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary">${t("open_instagram")}</a>
            <a href="/contact" data-nav="/contact" class="btn btn-outline">${t("nav_contact")}</a>
          </div>
        </div>
      </section>
    `);
    wireHomeCalendar();
  }

  // 2. SHOP PAGE
  async function renderShop() {
    const sf = state.storefront;
    const params = getLoc().searchParams;
    const current = {
      q: params.get("q") || "",
      category: params.get("category") || "all",
      artist: params.get("artist") || "all",
      sort: params.get("sort") || "newest",
      preorder: params.get("preorder") || "",
    };

    const query = new URLSearchParams();
    if (current.q) query.set("q", current.q);
    if (current.category !== "all") query.set("category", current.category);
    if (current.artist !== "all") query.set("artist", current.artist);
    if (current.sort) query.set("sort", current.sort);
    if (current.preorder === "1") query.set("preorder", "1");

    const data = await api(`/api/products?${query.toString()}`);

    renderShell(`
      <section class="section">
        <div class="container">
          <div class="section-header">
            <div>
              <div class="section-label">${t("shop_label")}</div>
              <h1 class="section-title">${t("shop_title")}</h1>
            </div>
            <div style="font-size:12px;color:var(--text-sec)">
              1 USD ≈ ${esc(data.exchange_rate_kzt_per_usd)} KZT · ${t("approx_usd_note")}
            </div>
          </div>

          <div class="filters-bar">
            <input type="search" id="shop-search" class="input" placeholder="${esc(t("search_placeholder"))}" value="${esc(current.q)}" />
            <select id="shop-category" class="select">
              <option value="all">${t("all_categories")}</option>
              ${sf.categories.map((c) => `
                <option value="${esc(c.slug)}" ${current.category === c.slug ? "selected" : ""}>
                  ${esc(state.lang === "ru" ? c.name_ru : c.name_en)}
                </option>
              `).join("")}
            </select>
            <select id="shop-artist" class="select">
              <option value="all">${t("all_artists")}</option>
              ${(sf.artists || []).map((a) => `
                <option value="${esc(a)}" ${current.artist.toLowerCase() === a.toLowerCase() ? "selected" : ""}>${esc(a)}</option>
              `).join("")}
            </select>
            <select id="shop-sort" class="select">
              <option value="newest" ${current.sort === "newest" ? "selected" : ""}>${t("sort_newest")}</option>
              <option value="price_asc" ${current.sort === "price_asc" ? "selected" : ""}>${t("sort_price_asc")}</option>
              <option value="price_desc" ${current.sort === "price_desc" ? "selected" : ""}>${t("sort_price_desc")}</option>
              <option value="name" ${current.sort === "name" ? "selected" : ""}>${t("sort_name")}</option>
            </select>
          </div>

          <div style="margin-bottom:28px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
            <label style="display:inline-flex;align-items:center;gap:8px;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:var(--text-sec);cursor:pointer">
              <input type="checkbox" id="shop-preorder" ${current.preorder === "1" ? "checked" : ""} />
              <span>${t("only_preorder")}</span>
            </label>
            <span style="font-size:12px;color:var(--text-sec)">${data.products.length}</span>
          </div>

          ${data.products.length === 0 ? `
            <div class="summary-card" style="text-align:center;padding:64px 24px">
              <p style="color:var(--text-sec);margin-bottom:20px">${t("no_products")}</p>
              <button type="button" class="btn btn-outline" id="reset-shop-btn">${t("reset_filters")}</button>
            </div>
          ` : `
            <div class="product-grid">
              ${data.products.map(renderProductCard).join("")}
            </div>
          `}
        </div>
      </section>
    `);

    function applyFilters() {
      const next = new URLSearchParams();
      const qv = document.getElementById("shop-search").value.trim();
      const cv = document.getElementById("shop-category").value;
      const av = document.getElementById("shop-artist").value;
      const sv = document.getElementById("shop-sort").value;
      const pv = document.getElementById("shop-preorder").checked;
      if (qv) next.set("q", qv);
      if (cv && cv !== "all") next.set("category", cv);
      if (av && av !== "all") next.set("artist", av);
      if (sv && sv !== "newest") next.set("sort", sv);
      if (pv) next.set("preorder", "1");
      const qs = next.toString();
      navigate("/shop" + (qs ? "?" + qs : ""));
    }

    let searchTimer = null;
    document.getElementById("shop-search").addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(applyFilters, 320);
    });
    document.getElementById("shop-category").addEventListener("change", applyFilters);
    document.getElementById("shop-artist").addEventListener("change", applyFilters);
    document.getElementById("shop-sort").addEventListener("change", applyFilters);
    document.getElementById("shop-preorder").addEventListener("change", applyFilters);
    const resetBtn = document.getElementById("reset-shop-btn");
    if (resetBtn) resetBtn.addEventListener("click", () => navigate("/shop"));
  }

  // 3. PRODUCT DETAILS PAGE
  async function renderProduct(slug) {
    let data;
    try {
      data = await api(`/api/products/${encodeURIComponent(slug)}`);
    } catch {
      renderShell(`
        <section class="section"><div class="container" style="text-align:center;padding:80px 0">
          <h1 class="section-title">404</h1>
          <p style="color:var(--text-sec);margin:16px 0 28px">${t("no_products")}</p>
          <a href="/shop" data-nav="/shop" class="btn btn-primary">${t("back_to_shop")}</a>
        </div></section>
      `);
      return;
    }

    const p = data.product;
    const name = state.lang === "ru" ? p.name_ru : p.name_en;
    const desc = state.lang === "ru" ? p.description_ru : p.description_en;
    const ptype = state.lang === "ru" ? p.product_type_ru : p.product_type_en;
    const preCond = state.lang === "ru" ? p.preorder_conditions_ru : p.preorder_conditions_en;
    const imgs = p.images && p.images.length ? p.images : ["/uploads/hero-editorial.jpg"];
    const canBuy = p.allow_purchase && !p.is_sold_out;

    const statusBadge = p.is_sold_out
      ? `<span class="badge" style="color:#E02424;border-color:#E02424">SOLD OUT</span>`
      : p.is_preorder
      ? `<span class="badge badge-solid">${t("badge_preorder")}</span>`
      : p.allow_purchase
      ? `<span class="badge">${t("badge_in_stock")}</span>`
      : `<span class="badge">${t("badge_unavailable")}</span>`;

    renderShell(`
      <section class="section">
        <div class="container">
          <div style="margin-bottom:24px">
            <a href="/shop" data-nav="/shop" class="nav-link">${t("back_to_shop")}</a>
          </div>
          <div class="pdp-grid">
            <div class="pdp-gallery" style="position:relative">
              ${p.is_sold_out ? `<div class="soldout-overlay"><span>SOLD OUT</span></div>` : ""}
              <img id="pdp-main-img" class="pdp-main-img" src="${esc(imgs[0])}" alt="${esc(name)}" />
              ${imgs.length > 1 ? `
                <div class="pdp-thumbs">
                  ${imgs.map((u, idx) => `<img src="${esc(u)}" class="pdp-thumb ${idx === 0 ? "active" : ""}" data-img="${esc(u)}" alt="" />`).join("")}
                </div>
              ` : ""}
            </div>

            <div class="pdp-panel">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:12px">
                <span class="product-artist">${esc(p.artist || "BLANKO®")}</span>
                ${statusBadge}
              </div>
              <h1 class="pdp-title">${esc(name)}</h1>

              <div class="pdp-price-box">
                <div class="pdp-price-kzt">${fmtKZT(p.price_kzt)}</div>
                <div class="pdp-price-usd">${fmtUSD(p.price_usd_approx)} · ${t("approx_usd_note")}</div>
              </div>

              <p style="color:var(--text-sec);margin-bottom:24px;line-height:1.7">${esc(desc)}</p>

              <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:24px;font-size:13px">
                <div style="border:1px solid var(--border);padding:12px">
                  <div class="field-label">${t("pdp_type")}</div>
                  <div style="margin-top:4px">${esc(ptype || "—")}</div>
                </div>
                <div style="border:1px solid var(--border);padding:12px">
                  <div class="field-label">${t("pdp_availability")}</div>
                  <div style="margin-top:4px">${p.is_sold_out ? t("badge_sold_out") : p.is_preorder ? t("badge_preorder") : p.allow_purchase ? t("badge_in_stock") : t("badge_unavailable")}</div>
                </div>
              </div>

              ${p.sizes_list && p.sizes_list.length ? `
                <div class="pdp-size-head">
                  <div class="field-label">${t("pdp_size")}</div>
                  <button type="button" class="size-guide-trigger" id="pdp-size-guide-btn">${t("pdp_size_guide")}</button>
                </div>
                <div class="size-grid" id="pdp-size-grid">
                  ${p.sizes_list.map((sz, i) => `<button type="button" class="size-btn ${i === 0 ? "active" : ""}" data-size="${esc(sz)}">${esc(sz)}</button>`).join("")}
                </div>
              ` : ""}
              <div class="field-label" style="margin-bottom:8px">${t("pkg_label")}</div>
              <div class="pkg-grid" id="pdp-pkg-grid">
                ${getPackagingOptions().map((opt, idx) => {
                  const nm = state.lang === "kz" ? (opt.name_kz || opt.name_ru) : state.lang === "en" ? (opt.name_en || opt.name_ru) : opt.name_ru;
                  const fee = Number(opt.price_kzt || 0);
                  const inStk = opt.in_stock !== false;
                  return `
                    <button type="button" class="pkg-card-btn ${idx === 0 && inStk ? "active" : ""} ${!inStk ? "is-sold-out" : ""}" data-pkg="${esc(opt.code)}" data-fee="${fee}" ${!inStk ? "disabled" : ""}>
                      <div class="pkg-thumb">${opt.image_url ? `<img src="${esc(opt.image_url)}" alt="${esc(nm)}" />` : "—"}</div>
                      <div class="pkg-info">
                        <div class="pkg-name">${esc(nm)}</div>
                        <div class="pkg-price">${fee > 0 ? `+${fmtKZT(fee)}` : "0 ₸"}</div>
                      </div>
                      ${!inStk ? `<span class="pkg-soldout-tag">SOLD OUT</span>` : ""}
                    </button>
                  `;
                }).join("")}
              </div>

              <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
                <div class="qty-box">
                  <button type="button" class="qty-btn" id="pdp-qty-minus">−</button>
                  <span class="qty-val" id="pdp-qty-val">1</span>
                  <button type="button" class="qty-btn" id="pdp-qty-plus">+</button>
                </div>
                <button type="button" class="btn ${p.is_sold_out ? "btn-outline" : "btn-primary"}" style="flex:1;min-width:200px" id="pdp-add-btn" ${canBuy ? "" : "disabled"}>
                  ${p.is_sold_out ? t("badge_sold_out") : t("pdp_add_to_cart")}
                </button>
              </div>

              ${p.is_preorder ? `
                <div class="info-box" style="border-color:var(--text-main)">
                  <strong>${t("pdp_preorder_title")}</strong>
                  ${p.preorder_release_date ? `<div style="color:var(--text-main);margin-bottom:6px">${t("pdp_preorder_release")} ${esc(p.preorder_release_date)}</div>` : ""}
                  <div>${esc(preCond || t("pdp_preorder_default"))}</div>
                </div>
              ` : ""}

              <details class="pdp-accordion" open>
                <summary>${t("pdp_delivery_title")}</summary>
                <div class="pdp-accordion-body">${t("pdp_delivery_body")}</div>
              </details>
              <details class="pdp-accordion">
                <summary>${t("pdp_care_title")}</summary>
                <div class="pdp-accordion-body">${t("pdp_care_body")}</div>
              </details>

              ${(data.related || []).filter((r) => r.allow_purchase && !r.is_sold_out).slice(0, 2).length ? `
                <div class="pair-with-box">
                  <div class="field-label">${t("pdp_pair_title")}</div>
                  <div class="pair-with-list">
                    ${(data.related || []).filter((r) => r.allow_purchase && !r.is_sold_out).slice(0, 2).map((r) => {
                      const rName = state.lang === "ru" ? r.name_ru : r.name_en;
                      const rImg = (r.images && r.images[0]) || "/uploads/hero-editorial.jpg";
                      return `
                        <div class="pair-with-item">
                          <a href="/product/${esc(r.slug)}" data-nav="/product/${esc(r.slug)}"><img src="${esc(rImg)}" alt="${esc(rName)}" /></a>
                          <div class="pair-with-meta">
                            <a href="/product/${esc(r.slug)}" data-nav="/product/${esc(r.slug)}" class="pair-with-name">${esc(rName)}</a>
                            <div class="pair-with-price">${fmtKZT(r.price_kzt)}</div>
                          </div>
                          <button type="button" class="btn btn-outline btn-sm pair-add-btn" data-pid="${r.id}">${t("pdp_pair_add")}</button>
                        </div>
                      `;
                    }).join("")}
                  </div>
                </div>
              ` : ""}
            </div>
          </div>

          ${data.related && data.related.length ? `
            <div style="margin-top:80px">
              <div class="section-header">
                <h2 class="section-title">${t("pdp_related")}</h2>
              </div>
              <div class="product-grid">
                ${data.related.map(renderProductCard).join("")}
              </div>
            </div>
          ` : ""}
        </div>
      </section>
    `);

    let qty = 1;
    let selectedSize = (p.sizes_list && p.sizes_list[0]) || "";
    let selectedPackaging = (getPackagingOptions().find((x) => x.in_stock !== false) || { code: "standard" }).code;
    document.querySelectorAll("#pdp-pkg-grid .pkg-card-btn").forEach((pb) => {
      pb.addEventListener("click", () => {
        if (pb.disabled) return;
        selectedPackaging = pb.getAttribute("data-pkg") || "standard";
        const fee = Number(pb.getAttribute("data-fee") || 0);
        document.querySelectorAll("#pdp-pkg-grid .pkg-card-btn").forEach((x) => x.classList.remove("active"));
        pb.classList.add("active");
        const priceEl = document.getElementById("pdp-price-display");
        if (priceEl) {
          const newKzt = p.price_kzt + fee;
          const rate = (state.storefront && state.storefront.settings && state.storefront.settings.exchange_rate_kzt_per_usd) || 495;
          priceEl.innerHTML = `${fmtKZT(newKzt)} <span style="color:var(--text-sec);font-size:15px">(${fmtUSD(newKzt / rate)})</span>`;
        }
      });
    });
    document.querySelectorAll("#pdp-size-grid .size-btn").forEach((sb) => {
      sb.addEventListener("click", () => {
        selectedSize = sb.getAttribute("data-size");
        document.querySelectorAll("#pdp-size-grid .size-btn").forEach((x) => x.classList.remove("active"));
        sb.classList.add("active");
      });
    });
    const qtyEl = document.getElementById("pdp-qty-val");
    const sgBtn = document.getElementById("pdp-size-guide-btn");
    if (sgBtn) {
      sgBtn.addEventListener("click", () => {
        const modal = document.createElement("div");
        modal.className = "modal-backdrop";
        modal.innerHTML = `
          <div class="modal" style="max-width:560px">
            <div class="modal-head">
              <strong>${t("size_guide_title")}</strong>
              <button type="button" class="btn btn-outline btn-sm" id="sg-close">×</button>
            </div>
            <p style="font-size:12px;color:var(--text-sec);margin-bottom:14px">${t("size_guide_sub")}</p>
            <table style="width:100%;border-collapse:collapse;font-size:13px">
              <thead>
                <tr style="border-bottom:1px solid var(--border);text-align:left;color:var(--text-sec)">
                  <th style="padding:8px 6px">${t("sg_col_size")}</th>
                  <th style="padding:8px 6px">${t("sg_col_chest")}</th>
                  <th style="padding:8px 6px">${t("sg_col_length")}</th>
                  <th style="padding:8px 6px">${t("sg_col_sleeve")}</th>
                  <th style="padding:8px 6px">${t("sg_col_fit")}</th>
                </tr>
              </thead>
              <tbody>
                ${getSizeGuideRows().map((r, i, arr) => `
                  <tr ${i < arr.length - 1 ? 'style="border-bottom:1px solid var(--border)"' : ""}>
                    <td style="padding:8px 6px"><strong>${esc(r.size || "")}</strong></td>
                    <td>${esc(r.chest || "")}</td>
                    <td>${esc(r.length || "")}</td>
                    <td>${esc(r.sleeve || "")}</td>
                    <td>${esc(r.fit || "")}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        `;
        document.body.appendChild(modal);
        modal.querySelector("#sg-close").addEventListener("click", () => modal.remove());
        modal.addEventListener("click", (ev) => { if (ev.target === modal) modal.remove(); });
      });
    }
    document.querySelectorAll(".pair-add-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const pid = Number(btn.getAttribute("data-pid"));
        const rel = (data.related || []).find((x) => x.id === pid);
        if (!rel) return;
        const sz = (rel.sizes_list && rel.sizes_list[0]) || "";
        addToCart(rel, 1, sz, "standard");
        toast(t("added_to_cart"));
      });
    });
    document.getElementById("pdp-qty-minus").addEventListener("click", () => {
      qty = Math.max(1, qty - 1);
      qtyEl.textContent = String(qty);
    });
    document.getElementById("pdp-qty-plus").addEventListener("click", () => {
      qty = Math.min(99, qty + 1);
      qtyEl.textContent = String(qty);
    });
    document.getElementById("pdp-add-btn").addEventListener("click", () => addToCart(p, qty, selectedSize, selectedPackaging));
    document.querySelectorAll(".pdp-thumb").forEach((th) => {
      th.addEventListener("click", () => {
        document.getElementById("pdp-main-img").src = th.getAttribute("data-img");
        document.querySelectorAll(".pdp-thumb").forEach((x) => x.classList.remove("active"));
        th.classList.add("active");
      });
    });
  }

  // 4. CART PAGE
  async function renderCart() {
    if (state.cart.length === 0) {
      renderShell(`
        <section class="section"><div class="container">
          <h1 class="section-title" style="margin-bottom:32px">${t("cart_title")}</h1>
          <div class="summary-card" style="text-align:center;padding:64px 24px">
            <p style="color:var(--text-sec);margin-bottom:24px">${t("cart_empty")}</p>
            <a href="/shop" data-nav="/shop" class="btn btn-primary">${t("cart_continue")}</a>
          </div>
        </div></section>
      `);
      return;
    }

    const validated = await api("/api/cart/validate", {
      method: "POST",
      body: JSON.stringify({ items: state.cart }),
    });

    // Sync local cart with server-verified available items
    state.cart = validated.items.map((it) => ({ product_id: it.product_id, quantity: it.quantity, selected_size: it.selected_size || "", selected_packaging: it.selected_packaging || "standard" }));
    saveCart();

    if (validated.items.length === 0) {
      renderCart();
      return;
    }

    renderShell(`
      <section class="section">
        <div class="container">
          <h1 class="section-title" style="margin-bottom:32px">${t("cart_title")}</h1>
          <div class="two-col">
            <div>
              ${validated.items.map((it) => `
                <div class="cart-item" data-pid="${it.product_id}" data-size="${esc(it.selected_size || "")}">
                  <img src="${esc(it.image || "/uploads/hero-editorial.jpg")}" alt="" />
                  <div>
                    <div class="product-artist">${esc(it.artist)}</div>
                    <a href="/product/${esc(it.slug)}" data-nav="/product/${esc(it.slug)}" style="font-size:16px;font-weight:500">
                      ${esc(state.lang === "ru" ? it.name_ru : it.name_en)} ${it.selected_size ? `<span class="badge" style="margin-left:6px">${esc(it.selected_size)}</span>` : ""} <span class="badge" style="margin-left:6px">${esc(pkgLabel(it.selected_packaging))}</span>
                    </a>
                    ${it.is_preorder ? `<div style="margin-top:6px"><span class="badge badge-solid">${t("badge_preorder")}</span></div>` : ""}
                    <div style="color:var(--text-sec);font-size:13px;margin-top:6px">${fmtKZT(it.unit_price_kzt)} · ${fmtUSD(it.unit_price_usd_approx)}</div>
                  </div>
                  <div class="cart-item-actions" style="display:flex;flex-direction:column;align-items:flex-end;gap:10px">
                    <div class="qty-box">
                      <button type="button" class="qty-btn cart-minus" data-pid="${it.product_id}" data-size="${esc(it.selected_size || "")}" data-pkg="${esc(it.selected_packaging || "standard")}">−</button>
                      <span class="qty-val">${it.quantity}</span>
                      <button type="button" class="qty-btn cart-plus" data-pid="${it.product_id}" data-size="${esc(it.selected_size || "")}" data-pkg="${esc(it.selected_packaging || "standard")}">+</button>
                    </div>
                    <div style="font-weight:500">${fmtKZT(it.line_total_kzt)}</div>
                    <button type="button" class="nav-link cart-remove" data-pid="${it.product_id}" data-size="${esc(it.selected_size || "")}" data-pkg="${esc(it.selected_packaging || "standard")}" style="font-size:11px">${t("cart_remove")}</button>
                  </div>
                </div>
              `).join("")}
            </div>

            <div class="summary-card">
              <div class="summary-row">
                <span style="color:var(--text-sec)">${t("cart_subtotal")}</span>
                <span>${fmtKZT(validated.subtotal_kzt)}</span>
              </div>
              <div class="summary-row">
                <span style="color:var(--text-sec)">${t("cart_delivery")}</span>
                <span style="color:var(--text-sec);text-align:right">
                  ${validated.courier_negotiated ? t("cart_delivery_negotiated") : fmtKZT(validated.courier_fee_kzt)}
                </span>
              </div>
              <div class="summary-row summary-total">
                <span>${t("cart_total")}</span>
                <span>${fmtKZT(validated.subtotal_kzt)}</span>
              </div>
              <div style="font-size:12px;color:var(--text-sec);margin-bottom:22px">
                ${fmtUSD(validated.subtotal_usd_approx)} · ${t("cart_server_checked")}
              </div>
              <a href="/checkout" data-nav="/checkout" class="btn btn-primary" style="width:100%;margin-bottom:10px">${t("cart_checkout")}</a>
              <a href="/shop" data-nav="/shop" class="btn btn-outline" style="width:100%">${t("cart_continue")}</a>
            </div>
          </div>
        </div>
      </section>
    `);

    document.querySelectorAll(".cart-minus").forEach((b) => {
      b.addEventListener("click", () => {
        const pid = Number(b.getAttribute("data-pid"));
        const sz = b.getAttribute("data-size") || "";
        const pk = b.getAttribute("data-pkg") || "standard";
        const item = state.cart.find((c) => c.product_id === pid && (c.selected_size || "") === sz && (c.selected_packaging || "standard") === pk);
        if (item && item.quantity > 1) {
          item.quantity -= 1;
          saveCart();
          renderCart();
        }
      });
    });
    document.querySelectorAll(".cart-plus").forEach((b) => {
      b.addEventListener("click", () => {
        const pid = Number(b.getAttribute("data-pid"));
        const sz = b.getAttribute("data-size") || "";
        const pk = b.getAttribute("data-pkg") || "standard";
        const item = state.cart.find((c) => c.product_id === pid && (c.selected_size || "") === sz && (c.selected_packaging || "standard") === pk);
        if (item) {
          item.quantity = Math.min(99, item.quantity + 1);
          saveCart();
          renderCart();
        }
      });
    });
    document.querySelectorAll(".cart-remove").forEach((b) => {
      b.addEventListener("click", () => {
        const pid = Number(b.getAttribute("data-pid"));
        const sz = b.getAttribute("data-size") || "";
        const pk = b.getAttribute("data-pkg") || "standard";
        state.cart = state.cart.filter((c) => !(c.product_id === pid && (c.selected_size || "") === sz && (c.selected_packaging || "standard") === pk));
        saveCart();
        renderCart();
      });
    });
  }

  // 5. CHECKOUT PAGE
  async function renderCheckout() {
    if (state.cart.length === 0) {
      navigate("/cart");
      return;
    }

    const validated = await api("/api/cart/validate", {
      method: "POST",
      body: JSON.stringify({ items: state.cart }),
    });
    if (!validated.items.length) {
      navigate("/cart");
      return;
    }

    renderShell(`
      <section class="section">
        <div class="container">
          <h1 class="section-title" style="margin-bottom:10px">${t("checkout_title")}</h1>
          <p style="color:var(--text-sec);max-width:680px;margin-bottom:36px">${t("checkout_subtitle")}</p>

          <div class="two-col">
            <form id="checkout-form" class="summary-card" style="background:var(--bg-main)">
              <input type="text" name="website_url" class="honeypot" tabindex="-1" autocomplete="off" />

              <div class="field-group">
                <label class="field-label" for="co-name">${t("field_full_name")}</label>
                <input id="co-name" class="input" type="text" required minlength="2" placeholder="Алихан Сериков / Alikhan Serikov" />
              </div>

              <div class="field-group">
                <label class="field-label" for="co-phone">${t("field_phone")}</label>
                <input id="co-phone" class="input" type="tel" required placeholder="+7 700 123 45 67" />
              </div>

              <div class="field-group">
                <label class="field-label" for="co-ig">${t("field_instagram")}</label>
                <input id="co-ig" class="input" type="text" required placeholder="@username" />
              </div>

              <div class="field-group">
                <label class="field-label" for="co-delivery">${t("field_delivery_method")}</label>
                <select id="co-delivery" class="select">
                  <option value="courier">${t("delivery_courier")}</option>
                </select>
                <div style="font-size:12px;color:var(--text-sec);margin-top:4px">${t("delivery_only_note")}</div>
              </div>

              <div class="field-group" id="co-address-wrap">
                <label class="field-label" for="co-address">${t("field_address")}</label>
                <input id="co-address" class="input" type="text" placeholder="Алматы, ул. Панфилова 100, кв. 12" />
              </div>

              <div class="field-group">
                <label class="field-label" for="co-comment">${t("field_comment")}</label>
                <textarea id="co-comment" class="textarea"></textarea>
              </div>

              <div id="co-error" style="color:#fff;border:1px solid #fff;padding:12px;margin-bottom:16px;display:none;font-size:13px"></div>

              <button type="submit" id="co-submit" class="btn btn-primary" style="width:100%">${t("submit_order")}</button>
            </form>

            <div class="summary-card">
              <div class="field-label" style="margin-bottom:16px">${t("success_summary")}</div>
              ${validated.items.map((it) => `
                <div class="summary-row" style="border-bottom:1px solid var(--border)">
                  <div>
                    <div>${esc(state.lang === "ru" ? it.name_ru : it.name_en)}${it.selected_size ? ` (${esc(it.selected_size)})` : ""} · ${esc(pkgLabel(it.selected_packaging))} × ${it.quantity}</div>
                    ${it.is_preorder ? `<span class="badge" style="margin-top:4px;display:inline-block">${t("badge_preorder")}</span>` : ""}
                  </div>
                  <span style="white-space:nowrap">${fmtKZT(it.line_total_kzt)}</span>
                </div>
              `).join("")}

              <div class="summary-row">
                <span style="color:var(--text-sec)">${t("cart_subtotal")}</span>
                <span>${fmtKZT(validated.subtotal_kzt)}</span>
              </div>
              <div class="summary-row">
                <span style="color:var(--text-sec)">${t("cart_delivery")}</span>
                <span id="co-delivery-fee-display" style="color:var(--text-sec)">
                  ${validated.courier_negotiated ? t("cart_delivery_negotiated") : fmtKZT(validated.courier_fee_kzt)}
                </span>
              </div>
              <div class="summary-row summary-total">
                <span>${t("cart_total")}</span>
                <span id="co-total-display">
                  ${fmtKZT(validated.subtotal_kzt + (validated.courier_negotiated ? 0 : validated.courier_fee_kzt))}
                </span>
              </div>
              <div style="font-size:12px;color:var(--text-sec)">
                ${fmtUSD(validated.subtotal_usd_approx)} · 1 USD ≈ ${esc(validated.exchange_rate_kzt_per_usd)} KZT
              </div>
            </div>
          </div>
        </div>
      </section>
    `);

    const deliverySel = document.getElementById("co-delivery");
    const addrWrap = document.getElementById("co-address-wrap");
    const feeDisp = document.getElementById("co-delivery-fee-display");
    const totDisp = document.getElementById("co-total-display");

    deliverySel.addEventListener("change", () => {
      const isCourier = deliverySel.value === "courier";
      addrWrap.style.display = isCourier ? "flex" : "none";
      const fee = isCourier && !validated.courier_negotiated ? validated.courier_fee_kzt : 0;
      feeDisp.textContent = isCourier
        ? (validated.courier_negotiated ? t("cart_delivery_negotiated") : fmtKZT(fee))
        : t("delivery_pickup");
      totDisp.textContent = fmtKZT(validated.subtotal_kzt + fee);
    });

    document.getElementById("checkout-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("co-error");
      const btn = document.getElementById("co-submit");
      errBox.style.display = "none";
      btn.disabled = true;
      btn.textContent = t("submitting");

      try {
        const res = await api("/api/orders", {
          method: "POST",
          body: JSON.stringify({
            full_name: document.getElementById("co-name").value,
            phone: document.getElementById("co-phone").value,
            instagram: document.getElementById("co-ig").value,
            delivery_method: deliverySel.value,
            delivery_address: deliverySel.value === "courier" ? document.getElementById("co-address").value : "",
            customer_comment: document.getElementById("co-comment").value,
            website_url: document.querySelector("[name='website_url']").value,
            lang: state.lang,
            items: state.cart,
          }),
        });
        state.cart = [];
        saveCart();
        navigate(`/order-success/${encodeURIComponent(res.order.order_number)}`);
      } catch (err) {
        errBox.textContent = err.message || t("err_required");
        errBox.style.display = "block";
        btn.disabled = false;
        btn.textContent = t("submit_order");
      }
    });
  }

  // 6. ORDER SUCCESS PAGE
  async function renderOrderSuccess(orderNumber) {
    let data;
    try {
      data = await api(`/api/orders/${encodeURIComponent(orderNumber)}`);
    } catch {
      renderShell(`<section class="section"><div class="container"><h1>Order not found</h1></div></section>`);
      return;
    }
    const o = data.order;
    const s = (state.storefront && state.storefront.settings) || {};
    const ig = (s.instagram_username || "blankoclubkz").replace(/^@/, "");
    const igMsg = state.lang === "ru" ? o.instagram_message_ru : o.instagram_message_en;

    renderShell(`
      <section class="section">
        <div class="container" style="max-width:860px">
          <div class="section-label">${t("success_label")}</div>
          <h1 class="section-title" style="margin-bottom:14px">${t("success_title")}</h1>
          <div style="font-size:20px;margin-bottom:22px;letter-spacing:0.08em">
            ${t("success_number")}: <strong>#${esc(o.order_number)}</strong>
          </div>

          <div class="info-box" style="margin-top:0;margin-bottom:28px;border-color:var(--text-main);color:var(--text-main)">
            ${t("success_notice")}
          </div>

          <div class="field-label">Instagram Direct Message</div>
          <div class="order-msg-box" id="ig-summary-text">${esc(igMsg)}</div>

          <div style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:40px">
            <button type="button" class="btn btn-primary" id="copy-ig-btn">${t("success_copy")}</button>
            <a href="https://ig.me/m/${esc(ig)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline">${t("success_open_ig")}</a>
          </div>

          <div class="summary-card">
            <div class="field-label" style="margin-bottom:14px">${t("success_summary")}</div>
            ${o.items.map((it) => `
              <div class="summary-row" style="border-bottom:1px solid var(--border)">
                <span>${esc(state.lang === "ru" ? it.product_name_ru : it.product_name_en)}${it.selected_size ? ` (${esc(it.selected_size)})` : ""}${it.selected_packaging ? ` · ${esc(pkgLabel(it.selected_packaging))}` : ""} × ${it.quantity}</span>
                <span>${fmtKZT(it.line_total_kzt)}</span>
              </div>
            `).join("")}
            <div class="summary-row summary-total">
              <span>${t("cart_total")}</span>
              <span>${fmtKZT(o.total_kzt)} (${fmtUSD(o.total_usd_approx)})</span>
            </div>
          </div>
        </div>
      </section>
    `);

    document.getElementById("copy-ig-btn").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(igMsg);
        toast(t("success_copied"));
      } catch {
        toast(t("success_copied"));
      }
    });
  }

  // 7. CONTACT PAGE
  function renderContact() {
    const s = (state.storefront && state.storefront.settings) || {};
    const ig = (s.instagram_username || "blankoclubkz").replace(/^@/, "");
    renderShell(`
      <section class="section">
        <div class="container">
          <div class="section-label">BLANKO® · ALMATY</div>
          <h1 class="section-title" style="margin-bottom:36px">${t("contact_page_title")}</h1>
          <div class="two-col">
            <form id="contact-form" class="summary-card" style="background:var(--bg-main)">
              <div class="field-label" style="margin-bottom:18px">${t("contact_form_title")}</div>
              <input type="text" name="website_url" class="honeypot" tabindex="-1" autocomplete="off" />
              <div class="field-group">
                <label class="field-label" for="cf-name">${t("contact_name")}</label>
                <input id="cf-name" class="input" type="text" required />
              </div>
              <div class="field-group">
                <label class="field-label" for="cf-contact">${t("contact_info")}</label>
                <input id="cf-contact" class="input" type="text" required />
              </div>
              <div class="field-group">
                <label class="field-label" for="cf-msg">${t("contact_msg")}</label>
                <textarea id="cf-msg" class="textarea" required></textarea>
              </div>
              <button type="submit" class="btn btn-primary">${t("contact_send")}</button>
            </form>
            <div class="summary-card">
              <div class="field-label" style="margin-bottom:14px">BLANKO CLUB KZ</div>
              <p style="margin-bottom:12px">${esc(state.lang === "ru" ? s.contact_address_ru : s.contact_address_en)}</p>
              <p style="color:var(--text-sec);margin-bottom:8px">Email: ${esc(s.contact_email || "concierge@blankoclubkz.com")}</p>
              <p style="color:var(--text-sec);margin-bottom:20px">Phone: ${esc(s.contact_phone || "")}</p>
              <a href="https://instagram.com/${esc(ig)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline" style="width:100%">@${esc(ig)}</a>
            </div>
          </div>
        </div>
      </section>
    `);

    document.getElementById("contact-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/contact", {
          method: "POST",
          body: JSON.stringify({
            name: document.getElementById("cf-name").value,
            contact: document.getElementById("cf-contact").value,
            message: document.getElementById("cf-msg").value,
            website_url: document.querySelector("[name='website_url']").value,
          }),
        });
        toast(t("contact_sent"));
        e.target.reset();
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  // 8. PRIVACY POLICY PAGE
  function renderPrivacy() {
    renderShell(`
      <section class="section">
        <div class="container" style="max-width:820px">
          <div class="section-label">BLANKO® · KAZAKHSTAN</div>
          <h1 class="section-title" style="margin-bottom:32px">${t("privacy_title")}</h1>
          <div class="privacy-prose" style="display:flex;flex-direction:column;gap:16px;color:var(--text-sec);line-height:1.75">
            ${t("privacy_body")}
          </div>
        </div>
      </section>
    `);
  }

  // 9. ADMIN PANEL
  async function renderAdmin() {
    try {
      const me = await api("/api/admin/me");
      state.adminUser = me.user;
    } catch {
      state.adminUser = null;
    }

    if (!state.adminUser) {
      renderShell(`
        <section class="section">
          <div class="container" style="max-width:460px">
            <div class="section-label">BLANKO® ADMIN</div>
            <h1 class="section-title" style="margin-bottom:28px;font-size:32px">${t("admin_login_title")}</h1>
            <form id="admin-login-form" class="summary-card">
              <div class="field-group">
                <label class="field-label" for="al-user">${t("admin_username")}</label>
                <input id="al-user" class="input" type="text" required autocomplete="username" />
              </div>
              <div class="field-group">
                <label class="field-label" for="al-pass">${t("admin_password")}</label>
                <input id="al-pass" class="input" type="password" required autocomplete="current-password" />
              </div>
              <div id="al-err" style="color:#fff;border:1px solid #fff;padding:10px;margin-bottom:14px;display:none;font-size:13px"></div>
              <button type="submit" class="btn btn-primary" style="width:100%">${t("admin_login_btn")}</button>
            </form>
          </div>
        </section>
      `);
      document.getElementById("admin-login-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          await api("/api/admin/login", {
            method: "POST",
            body: JSON.stringify({
              username: document.getElementById("al-user").value,
              password: document.getElementById("al-pass").value,
            }),
          });
          renderAdmin();
        } catch (err) {
          const errEl = document.getElementById("al-err");
          errEl.textContent = err.message;
          errEl.style.display = "block";
        }
      });
      return;
    }

    // Load admin datasets in parallel
    const [dash, prods, cats, orders, sets, msgs] = await Promise.all([
      api("/api/admin/dashboard"),
      api("/api/admin/products"),
      api("/api/admin/categories"),
      api("/api/admin/orders"),
      api("/api/admin/settings"),
      api("/api/admin/messages"),
    ]);
    state.adminData = {
      dashboard: dash,
      products: prods.products,
      categories: cats.categories,
      orders: orders.orders,
      statuses: orders.statuses,
      settings: sets.settings,
      messages: msgs.messages || [],
    };

    renderAdminView();
  }

  function renderAdminView() {
    const tab = state.adminTab;
    let bodyHtml = "";

    if (tab === "dashboard") {
      const m = state.adminData.dashboard.metrics;
      const rec = state.adminData.dashboard.recent_orders;
      bodyHtml = `
        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">${t("kpi_total_orders")}</div><div class="kpi-value">${m.total_orders}</div></div>
          <div class="kpi-card"><div class="kpi-label">${t("kpi_new_orders")}</div><div class="kpi-value">${m.new_orders}</div></div>
          <div class="kpi-card"><div class="kpi-label">${t("kpi_paid_orders")}</div><div class="kpi-value">${m.paid_orders}</div></div>
          <div class="kpi-card"><div class="kpi-label">${t("kpi_total_sales")}</div><div class="kpi-value">${fmtKZT(m.total_sales_kzt)}</div></div>
        </div>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead><tr><th>Order</th><th>Customer</th><th>Instagram</th><th>Total</th><th>Status</th><th>Date</th><th>Actions</th></tr></thead>
            <tbody>
              ${rec.map((o) => `
                <tr>
                  <td><strong>#${esc(o.order_number)}</strong></td>
                  <td>${esc(o.customer_name)}</td>
                  <td>@${esc(o.customer_instagram)}</td>
                  <td>${fmtKZT(o.total_kzt)}</td>
                  <td><span class="badge">${esc(o.status)}</span></td>
                  <td style="color:var(--text-sec)">${esc(o.created_at.slice(0, 16).replace("T", " "))}</td>
                  <td style="display:flex;gap:6px;flex-wrap:wrap">
                    ${o.status !== "PAID" ? `<button type="button" class="btn btn-primary btn-sm ord-quick-paid-btn" data-id="${o.id}">Paid</button>` : ""}
                    <button type="button" class="btn btn-outline btn-sm ord-del-btn" data-id="${o.id}">Delete</button>
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `;
    } else if (tab === "products") {
      const editing = state.adminData.products.find((p) => p.id === state.editingProductId) || null;
      bodyHtml = `
        <div class="two-col">
          <div class="data-table-wrap">
            <table class="data-table">
              <thead><tr><th>Product</th><th>Artist</th><th>Price</th><th>Flags</th><th>Actions</th></tr></thead>
              <tbody>
                ${state.adminData.products.map((p) => `
                  <tr>
                    <td>
                      <strong>${esc(state.lang === "ru" ? p.name_ru : p.name_en)}</strong>
                      <div style="color:var(--text-sec);font-size:11px">${esc(state.lang === "ru" ? p.category_name_ru : p.category_name_en)}</div>
                    </td>
                    <td>${esc(p.artist)}</td>
                    <td>${fmtKZT(p.price_kzt)}</td>
                    <td>
                      ${p.is_published ? `<span class="badge">LIVE</span>` : `<span class="badge">HIDDEN</span>`}
                      ${p.is_preorder ? `<span class="badge badge-solid">PRE-ORDER</span>` : ""}
                      ${p.is_sold_out ? `<span class="badge">SOLD OUT</span>` : ""}
                    </td>
                    <td style="display:flex;gap:6px;flex-wrap:wrap">
                      <button type="button" class="btn btn-outline btn-sm prod-edit-btn" data-id="${p.id}">Edit</button>
                      <button type="button" class="btn btn-outline btn-sm prod-del-btn" data-id="${p.id}">Del</button>
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>

          <form id="admin-prod-form" class="summary-card">
            <div class="field-label" style="margin-bottom:14px">${editing ? `Edit #${editing.id}` : "Create Product"}</div>
            <div class="field-group"><label class="field-label">Name (RU) *</label><input id="pf-name-ru" class="input" required value="${esc(editing ? editing.name_ru : "")}" /></div>
            <div class="field-group"><label class="field-label">Name (EN) *</label><input id="pf-name-en" class="input" required value="${esc(editing ? editing.name_en : "")}" /></div>
            <div class="field-group"><label class="field-label">Sizes (e.g. S, M, L, XL)</label><input id="pf-sizes" class="input" placeholder="S, M, L, XL" value="${esc(editing ? (editing.sizes || "") : "")}" /></div>
            <div class="field-group"><label class="field-label">Artist</label><input id="pf-artist" class="input" value="${esc(editing ? editing.artist : "")}" /></div>
            <div class="field-group">
              <label class="field-label">Category</label>
              <select id="pf-cat" class="select">
                <option value="">—</option>
                ${state.adminData.categories.map((c) => `<option value="${c.id}" ${editing && editing.category_id === c.id ? "selected" : ""}>${esc(c.name_ru)} / ${esc(c.name_en)}</option>`).join("")}
              </select>
            </div>
            <div class="field-group"><label class="field-label">Price (KZT) *</label><input id="pf-price" class="input" type="number" min="0" required value="${esc(editing ? editing.price_kzt : "10000")}" /></div>
            <div class="field-group"><label class="field-label">Type (RU / EN)</label>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                <input id="pf-type-ru" class="input" placeholder="RU" value="${esc(editing ? editing.product_type_ru : "")}" />
                <input id="pf-type-en" class="input" placeholder="EN" value="${esc(editing ? editing.product_type_en : "")}" />
              </div>
            </div>
            <div class="field-group"><label class="field-label">Description (RU)</label><textarea id="pf-desc-ru" class="textarea">${esc(editing ? editing.description_ru : "")}</textarea></div>
            <div class="field-group"><label class="field-label">Description (EN)</label><textarea id="pf-desc-en" class="textarea">${esc(editing ? editing.description_en : "")}</textarea></div>
            <div class="field-group">
              <label class="field-label">Image URLs (comma-separated) or Multi-Upload (2–5 photos)</label>
              <input id="pf-images" class="input" value="${esc(editing ? (editing.images || []).join(", ") : "/uploads/hero-editorial.jpg")}" />
              <input id="pf-upload" type="file" accept=".jpg,.jpeg,.png,.webp" multiple style="margin-top:6px;font-size:12px" />
              <div id="pf-img-previews" class="admin-img-previews"></div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px;font-size:12px">
              <label><input type="checkbox" id="pf-pub" ${!editing || editing.is_published ? "checked" : ""} /> Published</label>
              <label><input type="checkbox" id="pf-feat" ${editing && editing.is_featured ? "checked" : ""} /> Featured</label>
              <label><input type="checkbox" id="pf-sold" ${editing && editing.is_sold_out ? "checked" : ""} /> Sold Out</label>
              <label><input type="checkbox" id="pf-allow" ${!editing || editing.allow_purchase ? "checked" : ""} /> Allow Purchase</label>
              <label><input type="checkbox" id="pf-pre" ${editing && editing.is_preorder ? "checked" : ""} /> Pre-order</label>
            </div>
            <div class="field-group"><label class="field-label">Pre-order Release Date</label><input id="pf-pre-date" class="input" placeholder="YYYY-MM-DD" value="${esc(editing ? editing.preorder_release_date : "")}" /></div>
            <div class="field-group"><label class="field-label">Pre-order Conditions (RU)</label><input id="pf-pre-ru" class="input" value="${esc(editing ? editing.preorder_conditions_ru : "")}" /></div>
            <div class="field-group"><label class="field-label">Pre-order Conditions (EN)</label><input id="pf-pre-en" class="input" value="${esc(editing ? editing.preorder_conditions_en : "")}" /></div>
            <div style="display:flex;gap:8px">
              <button type="submit" class="btn btn-primary" style="flex:1">${editing ? "Save Changes" : "Create Product"}</button>
              ${editing ? `<button type="button" id="pf-cancel" class="btn btn-outline">Cancel</button>` : ""}
            </div>
          </form>
        </div>
      `;
    } else if (tab === "orders") {
      const prodOpts = (state.adminData.products || []).map((p) => `<option value="${p.id}">${esc(p.name_ru)} — ${fmtKZT(p.price_kzt)}</option>`).join("");
      bodyHtml = `
        <div style="display:flex;gap:12px;margin-bottom:20px;flex-wrap:wrap;align-items:center;justify-content:space-between">
          <input id="ord-search" class="input" style="max-width:320px" placeholder="Search #BLK-, name, phone, @ig..." />
          <button type="button" id="toggle-manual-order-btn" class="btn btn-primary btn-sm">+ Manual Order (Instagram DM)</button>
        </div>
        <form id="admin-manual-order-form" class="summary-card" style="display:none;margin-bottom:24px">
          <div class="section-label" style="margin-bottom:12px">Add Direct Instagram Order</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px">
            <div class="field-group"><label class="field-label">Product</label><select id="mo-prod" class="select">${prodOpts}</select></div>
            <div class="field-group"><label class="field-label">Size (e.g. L)</label><input id="mo-size" class="input" placeholder="L" /></div>
            <div class="field-group"><label class="field-label">Packaging</label><select id="mo-pkg" class="select"><option value="standard">Standard</option><option value="bag">Branded Bag BLANKO®</option><option value="box_bag">Branded Box + Bag BLANKO®</option></select></div>
            <div class="field-group"><label class="field-label">Qty</label><input id="mo-qty" class="input" type="number" min="1" value="1" /></div>
            <div class="field-group"><label class="field-label">Status</label><select id="mo-status" class="select">${state.adminData.statuses.map((st) => `<option value="${st}">${st}</option>`).join("")}</select></div>
            <div class="field-group"><label class="field-label">Customer Name *</label><input id="mo-name" class="input" required /></div>
            <div class="field-group"><label class="field-label">Phone</label><input id="mo-phone" class="input" placeholder="+7..." /></div>
            <div class="field-group"><label class="field-label">Instagram *</label><input id="mo-ig" class="input" required placeholder="@username" /></div>
            <div class="field-group"><label class="field-label">Delivery Address</label><input id="mo-addr" class="input" placeholder="Алматы..." /></div>
          </div>
          <button type="submit" class="btn btn-primary btn-sm">Create Order</button>
        </form>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Total (Stored)</th><th>Status & Notes</th></tr></thead>
            <tbody>
              ${state.adminData.orders.map((o) => `
                <tr class="admin-order-row" data-search="${esc((o.order_number + " " + o.customer_name + " " + o.customer_phone + " " + o.customer_instagram).toLowerCase())}">
                  <td>
                    <strong>#${esc(o.order_number)}</strong>
                    <div style="font-size:11px;color:var(--text-sec)">${esc(o.created_at.slice(0, 16).replace("T", " "))}</div>
                  </td>
                  <td>
                    <div>${esc(o.customer_name)}</div>
                    <div style="font-size:12px;color:var(--text-sec)">${esc(o.customer_phone)} · @${esc(o.customer_instagram)}</div>
                    <div style="font-size:12px;color:var(--text-sec)">${esc(o.delivery_method)} ${o.delivery_address ? "— " + esc(o.delivery_address) : ""}</div>
                    ${o.customer_comment ? `<div style="font-size:12px;margin-top:4px">“${esc(o.customer_comment)}”</div>` : ""}
                  </td>
                  <td>
                    ${(o.items || []).map((it) => `<div>${esc(it.product_name_en)} × ${it.quantity} (${fmtKZT(it.line_total_kzt)})</div>`).join("")}
                  </td>
                  <td>
                    <strong>${fmtKZT(o.total_kzt)}</strong>
                    <div style="font-size:11px;color:var(--text-sec)">${fmtUSD(o.total_usd_approx)} @ ${esc(o.exchange_rate_kzt_per_usd)}</div>
                  </td>
                  <td style="min-width:240px">
                    <select class="select ord-status-sel" data-id="${o.id}" style="margin-bottom:8px;padding:8px">
                      ${state.adminData.statuses.map((st) => `<option value="${st}" ${o.status === st ? "selected" : ""}>${st}</option>`).join("")}
                    </select>
                    <input class="input ord-notes-inp" data-id="${o.id}" placeholder="Internal notes..." value="${esc(o.internal_notes || "")}" style="padding:8px;margin-bottom:6px" />
                    <div style="display:flex;gap:6px"><button type="button" class="btn btn-outline btn-sm ord-save-btn" data-id="${o.id}">Update</button><button type="button" class="btn btn-outline btn-sm ord-del-btn" data-id="${o.id}">Delete</button></div>
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `;
    } else if (tab === "categories") {
      const editingCat = state.adminData.categories.find((c) => c.id === state.editingCategoryId) || null;
      bodyHtml = `
        <div class="two-col">
          <div class="data-table-wrap">
            <table class="data-table">
              <thead><tr><th>RU</th><th>EN</th><th>Slug</th><th>Products</th><th>Actions</th></tr></thead>
              <tbody>
                ${state.adminData.categories.map((c) => `
                  <tr>
                    <td>${esc(c.name_ru)}</td>
                    <td>${esc(c.name_en)}</td>
                    <td style="color:var(--text-sec)">${esc(c.slug)}</td>
                    <td>${c.product_count}</td>
                    <td style="display:flex;gap:6px">
                      <button type="button" class="btn btn-outline btn-sm cat-edit-btn" data-id="${c.id}">Edit</button>
                      <button type="button" class="btn btn-outline btn-sm cat-del-btn" data-id="${c.id}">Del</button>
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
          <form id="admin-cat-form" class="summary-card">
            <div class="field-label" style="margin-bottom:14px">${editingCat ? "Edit Category" : "Create Category"}</div>
            <div class="field-group"><label class="field-label">Name (RU) *</label><input id="cf-ru" class="input" required value="${esc(editingCat ? editingCat.name_ru : "")}" /></div>
            <div class="field-group"><label class="field-label">Name (EN) *</label><input id="cf-en" class="input" required value="${esc(editingCat ? editingCat.name_en : "")}" /></div>
            <div class="field-group"><label class="field-label">Image URL</label><input id="cf-img" class="input" value="${esc(editingCat ? editingCat.image_url : "")}" /></div>
            <div class="field-group"><label class="field-label">Sort Order</label><input id="cf-sort" class="input" type="number" value="${esc(editingCat ? editingCat.sort_order : "0")}" /></div>
            <div style="display:flex;gap:8px">
              <button type="submit" class="btn btn-primary" style="flex:1">${editingCat ? "Save" : "Create"}</button>
              ${editingCat ? `<button type="button" id="cf-cancel" class="btn btn-outline">Cancel</button>` : ""}
            </div>
          </form>
        </div>
      `;
    } else if (tab === "settings") {
      const s = state.adminData.settings;
      bodyHtml = `
        <form id="admin-settings-form" class="summary-card" style="max-width:760px">
          <div class="field-group"><label class="field-label">Store Name</label><input id="st-name" class="input" value="${esc(s.store_name)}" /></div>
          <div class="field-group"><label class="field-label">Instagram Username</label><input id="st-ig" class="input" value="${esc(s.instagram_username)}" /></div>
          <div class="field-group"><label class="field-label">Contact Email</label><input id="st-email" class="input" value="${esc(s.contact_email)}" /></div>
          <div class="field-group"><label class="field-label">Contact Phone</label><input id="st-phone" class="input" value="${esc(s.contact_phone)}" /></div>
          <div class="field-group"><label class="field-label">Exchange Rate Source URL</label><input id="st-rate-src" class="input" value="${esc(s.exchange_rate_source)}" /></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <div class="field-group"><label class="field-label">Manual Fallback Rate (KZT/USD)</label><input id="st-rate-man" class="input" type="number" step="0.01" value="${esc(s.exchange_rate_manual_kzt)}" /></div>
            <div class="field-group"><label class="field-label">Current Active Rate (KZT/USD)</label><input id="st-rate-cur" class="input" type="number" step="0.01" value="${esc(s.exchange_rate_current_kzt)}" /></div>
          </div>
          <div style="margin-bottom:18px;display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <button type="button" id="refresh-rate-btn" class="btn btn-outline btn-sm">Refresh Exchange Rate Now</button>
            <span style="font-size:12px;color:var(--text-sec)">${t("rate_updated")}: ${esc(s.exchange_rate_updated_at)}</span>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
            <div class="field-group"><label class="field-label">Courier Delivery Fee (KZT)</label><input id="st-fee" class="input" type="number" value="${esc(s.courier_fee_kzt)}" /></div>
            <div class="field-group"><label class="field-label">Courier Negotiated (1 = yes, 0 = fixed)</label><input id="st-neg" class="input" value="${esc(s.courier_negotiated)}" /></div>
          </div>
          <div class="field-group"><label class="field-label">Background Music Enabled (1 / 0)</label><input id="st-mus-en" class="input" value="${esc(s.bg_music_enabled || "1")}" /></div>
          <div class="field-group"><label class="field-label">Music Track Title</label><input id="st-mus-title" class="input" value="${esc(s.bg_music_title || "")}" /></div>
          <div class="field-group"><label class="field-label">Music File URL or Upload (MP3/WAV/M4A)</label><input id="st-mus-url" class="input" value="${esc(s.bg_music_url || "")}" /><input id="st-mus-upload" type="file" accept=".mp3,.wav,.m4a,.ogg" style="margin-top:6px;font-size:12px" /></div>
          <div class="field-group"><label class="field-label">Calendar Audio Enabled (1 / 0)</label><input id="st-cal-mus-en" class="input" value="${esc(s.calendar_audio_enabled || "1")}" /></div>
          <div class="field-group"><label class="field-label">Calendar Audio File URL or Upload (Slime You Out snippet, MP3/WAV/M4A)</label><input id="st-cal-mus-url" class="input" placeholder="/uploads/..." value="${esc(s.calendar_audio_url || "")}" /><input id="st-cal-mus-upload" type="file" accept=".mp3,.wav,.m4a,.ogg" style="margin-top:6px;font-size:12px" /></div>
          <div class="field-group"><label class="field-label">Telegram Bot Token (for new order alerts)</label><input id="st-tg-tok" class="input" type="password" placeholder="123456:ABC..." value="${esc(s.telegram_bot_token || "")}" /></div>
          <div class="field-group"><label class="field-label">Telegram Chat ID</label><input id="st-tg-chat" class="input" placeholder="123456789" value="${esc(s.telegram_chat_id || "")}" /></div>

          <div style="margin:24px 0 14px;padding-top:18px;border-top:1px solid var(--border)">
            <div class="section-label" style="margin-bottom:10px">Packaging Options (Box & Bag · Price / Photo / Sold Out)</div>
            <div id="admin-pkg-list" style="display:grid;gap:12px">
              ${(() => {
                let pkgs = [];
                try { pkgs = typeof s.packaging_options === "string" ? JSON.parse(s.packaging_options) : (s.packaging_options || []); } catch (_) {}
                if (!pkgs.length) pkgs = getPackagingOptions();
                return pkgs.map((pk, idx) => `
                  <div class="pkg-admin-row" data-code="${esc(pk.code)}" style="border:1px solid var(--border);padding:12px;display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;align-items:end">
                    <div><label class="field-label">Name (RU)</label><input class="input pkg-ad-ru" value="${esc(pk.name_ru || "")}" /></div>
                    <div><label class="field-label">Price (KZT)</label><input class="input pkg-ad-price" type="number" min="0" value="${Number(pk.price_kzt || 0)}" /></div>
                    <div><label class="field-label">Status</label><select class="select pkg-ad-stock"><option value="1" ${pk.in_stock !== false ? "selected" : ""}>В наличии (In Stock)</option><option value="0" ${pk.in_stock === false ? "selected" : ""}>SOLD OUT</option></select></div>
                    <div><label class="field-label">Photo URL</label><input class="input pkg-ad-img" value="${esc(pk.image_url || "")}" /><input type="file" accept=".jpg,.jpeg,.png,.webp" class="pkg-ad-upload" data-idx="${idx}" style="margin-top:4px;font-size:11px" /></div>
                  </div>
                `).join("");
              })()}
            </div>
          </div>
          <div class="field-group" style="border-top:1px solid var(--border);padding-top:18px;margin-top:18px">
            <label class="field-label">Archive Lookbook (4 карточки — фото или видео MP4/WEBM/MOV)</label>
            <div style="display:grid;gap:10px;margin-top:8px">
              ${(() => {
                let lbs = [];
                try { lbs = typeof s.lookbook_items === "string" ? JSON.parse(s.lookbook_items) : (s.lookbook_items || []); } catch (_) {}
                if (!lbs.length) lbs = getLookbookItems();
                return lbs.map((lb, idx) => `
                  <div class="lb-admin-row" style="border:1px solid var(--border);padding:12px;display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;align-items:end">
                    <div><label class="field-label">Подпись #${idx + 1}</label><input class="input lb-ad-label" value="${esc(lb.label || "")}" /></div>
                    <div><label class="field-label">Ссылка (/shop или /product/...)</label><input class="input lb-ad-href" value="${esc(lb.href || "/shop")}" /></div>
                    <div><label class="field-label">Фото / Видео URL</label><input class="input lb-ad-url" value="${esc(lb.url || lb.img || "")}" /><input type="file" accept=".jpg,.jpeg,.png,.webp,.mp4,.webm,.mov" class="lb-ad-upload" style="margin-top:4px;font-size:11px" /></div>
                  </div>
                `).join("");
              })()}
            </div>
          </div>
          <div class="field-group" style="border-top:1px solid var(--border);padding-top:18px;margin-top:18px">
            <label class="field-label">Size Guide (Таблица размеров S / M / L / XL)</label>
            <div style="display:grid;gap:8px;margin-top:8px">
              ${(() => {
                let sgs = [];
                try { sgs = typeof s.size_guide_rows === "string" ? JSON.parse(s.size_guide_rows) : (s.size_guide_rows || []); } catch (_) {}
                if (!sgs.length) sgs = getSizeGuideRows();
                return sgs.map((sg) => `
                  <div class="sg-admin-row" style="border:1px solid var(--border);padding:10px;display:grid;grid-template-columns:70px repeat(4,1fr);gap:8px;align-items:end">
                    <div><label class="field-label">Size</label><input class="input sg-ad-size" value="${esc(sg.size || "")}" /></div>
                    <div><label class="field-label">Грудь</label><input class="input sg-ad-chest" value="${esc(sg.chest || "")}" /></div>
                    <div><label class="field-label">Длина</label><input class="input sg-ad-length" value="${esc(sg.length || "")}" /></div>
                    <div><label class="field-label">Рукав</label><input class="input sg-ad-sleeve" value="${esc(sg.sleeve || "")}" /></div>
                    <div><label class="field-label">Рост/Вес</label><input class="input sg-ad-fit" value="${esc(sg.fit || "")}" /></div>
                  </div>
                `).join("");
              })()}
            </div>
          </div>

          <button type="submit" class="btn btn-primary">Save Settings</button>
        </form>
      `;
    } else if (tab === "messages") {
      const msgs = state.adminData.messages || [];
      bodyHtml = `
        <div class="data-table-wrap">
          <table class="data-table">
            <thead><tr><th>Name</th><th>Contact</th><th>Message</th><th>Date</th><th></th></tr></thead>
            <tbody>
              ${msgs.length ? msgs.map((m) => `
                <tr>
                  <td><strong>${esc(m.name)}</strong></td>
                  <td>${esc(m.contact)}</td>
                  <td style="max-width:420px;white-space:normal">${esc(m.message)}</td>
                  <td style="color:var(--text-sec);white-space:nowrap">${esc((m.created_at || "").slice(0, 16).replace("T", " "))}</td>
                  <td><button type="button" class="btn btn-outline btn-sm msg-del-btn" data-id="${m.id}">Delete</button></td>
                </tr>
              `).join("") : `<tr><td colspan="5" style="color:var(--text-sec);padding:24px;text-align:center">No messages yet</td></tr>`}
            </tbody>
          </table>
        </div>
      `;
    } else if (tab === "homepage") {
      const s = state.adminData.settings;
      bodyHtml = `
        <form id="admin-home-form" class="summary-card" style="max-width:760px">
          <div class="field-group"><label class="field-label">Hero Headline (RU)</label><input id="hp-h-ru" class="input" value="${esc(s.hero_headline_ru)}" /></div>
          <div class="field-group"><label class="field-label">Hero Headline (EN)</label><input id="hp-h-en" class="input" value="${esc(s.hero_headline_en)}" /></div>
          <div class="field-group"><label class="field-label">Hero Subheadline (RU)</label><input id="hp-sh-ru" class="input" value="${esc(s.hero_subheadline_ru)}" /></div>
          <div class="field-group"><label class="field-label">Hero Subheadline (EN)</label><input id="hp-sh-en" class="input" value="${esc(s.hero_subheadline_en)}" /></div>
          <div class="field-group"><label class="field-label">Hero Image URL</label><input id="hp-img" class="input" value="${esc(s.hero_image_url)}" /></div>
          <div class="field-group"><label class="field-label">Promo Banner Active (1 / 0)</label><input id="hp-pa" class="input" value="${esc(s.promo_banner_active)}" /></div>
          <div class="field-group"><label class="field-label">Promo Banner (RU)</label><input id="hp-p-ru" class="input" value="${esc(s.promo_banner_ru)}" /></div>
          <div class="field-group"><label class="field-label">Promo Banner (KZ)</label><input id="hp-p-kz" class="input" value="${esc(s.promo_banner_kz || "")}" /></div>
          <div class="field-group"><label class="field-label">Promo Banner (EN)</label><input id="hp-p-en" class="input" value="${esc(s.promo_banner_en)}" /></div>
          <div class="field-group"><label class="field-label">Featured Product IDs (JSON array)</label><input id="hp-feat" class="input" value="${esc(s.featured_product_ids)}" /></div>
          <div class="field-group"><label class="field-label">Homepage About (RU)</label><textarea id="hp-ab-ru" class="textarea">${esc(s.homepage_about_ru)}</textarea></div>
          <div class="field-group"><label class="field-label">Homepage About (EN)</label><textarea id="hp-ab-en" class="textarea">${esc(s.homepage_about_en)}</textarea></div>
          <button type="submit" class="btn btn-primary">Save Homepage</button>
        </form>
      `;
    }

    renderShell(`
      <section class="admin-shell">
        <div class="container">
          <div class="section-header" style="margin-bottom:24px">
            <div>
              <div class="section-label">BLANKO® ADMIN · ${esc(state.adminUser.username)}</div>
              <h1 class="section-title" style="font-size:34px">Control Panel</h1>
            </div>
            <button type="button" id="admin-logout-btn" class="btn btn-outline btn-sm">${t("admin_logout")}</button>
          </div>

          <div class="admin-tabs">
            ${["dashboard", "products", "orders", "messages", "categories", "settings", "homepage"].map((tb) => `
              <button type="button" class="admin-tab ${tab === tb ? "active" : ""}" data-tab="${tb}">${t("admin_tab_" + tb)}${tb === "messages" && (state.adminData.messages || []).length ? ` (${state.adminData.messages.length})` : ""}</button>
            `).join("")}
          </div>

          ${bodyHtml}
        </div>
      </section>
    `);

    bindAdminEvents();
  }

  function bindAdminEvents() {
    document.querySelectorAll(".admin-tab").forEach((b) => {
      b.addEventListener("click", () => {
        state.adminTab = b.getAttribute("data-tab");
        renderAdminView();
      });
    });

    document.getElementById("admin-logout-btn").addEventListener("click", async () => {
      await api("/api/admin/logout", { method: "POST", body: "{}" });
      state.adminUser = null;
      renderAdmin();
    });

    // Products events
    const pf = document.getElementById("admin-prod-form");
    if (pf) {
      const pfImagesInp = document.getElementById("pf-images");
      const pfPrevBox = document.getElementById("pf-img-previews");
      function renderPfPreviews() {
        if (!pfImagesInp || !pfPrevBox) return;
        const urls = pfImagesInp.value.split(",").map((s) => s.trim()).filter(Boolean);
        pfPrevBox.innerHTML = urls.map((u, idx) => `
          <div class="admin-img-thumb">
            <img src="${esc(u)}" alt="" />
            <div class="admin-img-actions">
              ${idx > 0 ? `<button type="button" data-up="${idx}" title="Make main">↑</button>` : `<span style="font-size:9px;color:#999">MAIN</span>`}
              <button type="button" data-del="${idx}" title="Remove">×</button>
            </div>
          </div>
        `).join("");
        pfPrevBox.querySelectorAll("[data-up]").forEach((b) => {
          b.addEventListener("click", () => {
            const i = Number(b.getAttribute("data-up"));
            const arr = pfImagesInp.value.split(",").map((s) => s.trim()).filter(Boolean);
            const [picked] = arr.splice(i, 1);
            arr.unshift(picked);
            pfImagesInp.value = arr.join(", ");
            renderPfPreviews();
          });
        });
        pfPrevBox.querySelectorAll("[data-del]").forEach((b) => {
          b.addEventListener("click", () => {
            const i = Number(b.getAttribute("data-del"));
            const arr = pfImagesInp.value.split(",").map((s) => s.trim()).filter(Boolean);
            arr.splice(i, 1);
            pfImagesInp.value = arr.join(", ");
            renderPfPreviews();
          });
        });
      }
      renderPfPreviews();
      if (pfImagesInp) pfImagesInp.addEventListener("input", renderPfPreviews);

      const uploadInp = document.getElementById("pf-upload");
      if (uploadInp) {
        uploadInp.addEventListener("change", async () => {
          const files = Array.from(uploadInp.files || []);
          if (!files.length) return;
          let curList = pfImagesInp.value.split(",").map((s) => s.trim()).filter(Boolean);
          if (curList.length === 1 && curList[0] === "/uploads/hero-editorial.jpg") {
            curList = [];
          }
          try {
            for (const fileObj of files) {
              const fd = new FormData();
              fd.append("file", fileObj);
              const res = await api("/api/admin/upload", { method: "POST", body: fd });
              curList.push(res.url);
            }
            pfImagesInp.value = curList.join(", ");
            renderPfPreviews();
            toast(`${files.length} photo(s) uploaded`);
          } catch (err) {
            toast(err.message, true);
          } finally {
            uploadInp.value = "";
          }
        });
      }

      pf.addEventListener("submit", async (e) => {
        e.preventDefault();
        const payload = {
          name_ru: document.getElementById("pf-name-ru").value,
          name_en: document.getElementById("pf-name-en").value,
          sizes: document.getElementById("pf-sizes").value,
          artist: document.getElementById("pf-artist").value,
          category_id: document.getElementById("pf-cat").value || null,
          price_kzt: Number(document.getElementById("pf-price").value),
          product_type_ru: document.getElementById("pf-type-ru").value,
          product_type_en: document.getElementById("pf-type-en").value,
          description_ru: document.getElementById("pf-desc-ru").value,
          description_en: document.getElementById("pf-desc-en").value,
          images: document.getElementById("pf-images").value,
          is_published: document.getElementById("pf-pub").checked,
          is_featured: document.getElementById("pf-feat").checked,
          is_sold_out: document.getElementById("pf-sold").checked,
          allow_purchase: document.getElementById("pf-allow").checked,
          is_preorder: document.getElementById("pf-pre").checked,
          preorder_release_date: document.getElementById("pf-pre-date").value,
          preorder_conditions_ru: document.getElementById("pf-pre-ru").value,
          preorder_conditions_en: document.getElementById("pf-pre-en").value,
        };
        if (state.editingProductId) {
          await api(`/api/admin/products/${state.editingProductId}`, { method: "PUT", body: JSON.stringify(payload) });
          state.editingProductId = null;
        } else {
          await api("/api/admin/products", { method: "POST", body: JSON.stringify(payload) });
        }
        await refreshStorefront();
        renderAdmin();
      });

      const cancelBtn = document.getElementById("pf-cancel");
      if (cancelBtn) cancelBtn.addEventListener("click", () => { state.editingProductId = null; renderAdminView(); });

      document.querySelectorAll(".prod-edit-btn").forEach((b) => {
        b.addEventListener("click", () => { state.editingProductId = Number(b.getAttribute("data-id")); renderAdminView(); });
      });
      document.querySelectorAll(".prod-del-btn").forEach((b) => {
        b.addEventListener("click", async () => {
          await api(`/api/admin/products/${b.getAttribute("data-id")}`, { method: "DELETE" });
          await refreshStorefront();
          renderAdmin();
        });
      });
    }

    // Orders events
    const toggleMoBtn = document.getElementById("toggle-manual-order-btn");
    const moForm = document.getElementById("admin-manual-order-form");
    if (toggleMoBtn && moForm) {
      toggleMoBtn.addEventListener("click", () => {
        moForm.style.display = moForm.style.display === "none" ? "block" : "none";
      });
      moForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          const res = await api("/api/admin/orders", {
            method: "POST",
            body: JSON.stringify({
              product_id: Number(document.getElementById("mo-prod").value),
              selected_size: document.getElementById("mo-size").value,
              selected_packaging: document.getElementById("mo-pkg").value,
              quantity: Number(document.getElementById("mo-qty").value || 1),
              status: document.getElementById("mo-status").value,
              customer_name: document.getElementById("mo-name").value,
              customer_phone: document.getElementById("mo-phone").value,
              customer_instagram: document.getElementById("mo-ig").value,
              delivery_address: document.getElementById("mo-addr").value,
            }),
          });
          toast("Order created: #" + res.order_number);
          renderAdmin();
        } catch (err) { toast(err.message, true); }
      });
    }
    const ordSearch = document.getElementById("ord-search");
    if (ordSearch) {
      ordSearch.addEventListener("input", () => {
        const q = ordSearch.value.trim().toLowerCase();
        document.querySelectorAll(".admin-order-row").forEach((row) => {
          row.style.display = row.getAttribute("data-search").includes(q) ? "" : "none";
        });
      });
    }
    document.querySelectorAll(".ord-save-btn").forEach((b) => {
      b.addEventListener("click", async () => {
        const oid = b.getAttribute("data-id");
        const status = document.querySelector(`.ord-status-sel[data-id="${oid}"]`).value;
        const notes = document.querySelector(`.ord-notes-inp[data-id="${oid}"]`).value;
        await api(`/api/admin/orders/${oid}`, { method: "PUT", body: JSON.stringify({ status, internal_notes: notes }) });
        toast("Order updated");
        renderAdmin();
      });
    });
    document.querySelectorAll(".ord-quick-paid-btn").forEach((b) => {
      b.addEventListener("click", async () => {
        const oid = b.getAttribute("data-id");
        await api(`/api/admin/orders/${oid}`, { method: "PUT", body: JSON.stringify({ status: "PAID" }) });
        toast("Marked as PAID");
        renderAdmin();
      });
    });
    document.querySelectorAll(".ord-del-btn").forEach((b) => {
      b.addEventListener("click", async () => {
        const oid = b.getAttribute("data-id");
        await api(`/api/admin/orders/${oid}`, { method: "DELETE" });
        toast("Order deleted");
        renderAdmin();
      });
    });

    // Categories events
    const cf = document.getElementById("admin-cat-form");
    if (cf) {
      cf.addEventListener("submit", async (e) => {
        e.preventDefault();
        const payload = {
          name_ru: document.getElementById("cf-ru").value,
          name_en: document.getElementById("cf-en").value,
          image_url: document.getElementById("cf-img").value,
          sort_order: Number(document.getElementById("cf-sort").value || 0),
        };
        if (state.editingCategoryId) {
          await api(`/api/admin/categories/${state.editingCategoryId}`, { method: "PUT", body: JSON.stringify(payload) });
          state.editingCategoryId = null;
        } else {
          await api("/api/admin/categories", { method: "POST", body: JSON.stringify(payload) });
        }
        await refreshStorefront();
        renderAdmin();
      });
      const cCancel = document.getElementById("cf-cancel");
      if (cCancel) cCancel.addEventListener("click", () => { state.editingCategoryId = null; renderAdminView(); });
      document.querySelectorAll(".cat-edit-btn").forEach((b) => {
        b.addEventListener("click", () => { state.editingCategoryId = Number(b.getAttribute("data-id")); renderAdminView(); });
      });
      document.querySelectorAll(".cat-del-btn").forEach((b) => {
        b.addEventListener("click", async () => {
          await api(`/api/admin/categories/${b.getAttribute("data-id")}`, { method: "DELETE" });
          await refreshStorefront();
          renderAdmin();
        });
      });
    }

    document.querySelectorAll(".msg-del-btn").forEach((b) => {
      b.addEventListener("click", async () => {
        await api(`/api/admin/messages/${b.getAttribute("data-id")}`, { method: "DELETE" });
        renderAdmin();
      });
    });

    // Settings events
    const sfForm = document.getElementById("admin-settings-form");
    if (sfForm) {
      document.querySelectorAll(".lb-ad-upload").forEach((inp) => {
        inp.addEventListener("change", async () => {
          if (!inp.files[0]) return;
          const fd = new FormData();
          fd.append("file", inp.files[0]);
          try {
            const res = await api("/api/admin/upload", { method: "POST", body: fd });
            inp.closest(".lb-admin-row").querySelector(".lb-ad-url").value = res.url;
            toast("Lookbook media uploaded");
          } catch (err) { toast(err.message, true); }
        });
      });
      document.querySelectorAll(".pkg-ad-upload").forEach((inp) => {
        inp.addEventListener("change", async () => {
          if (!inp.files[0]) return;
          const fd = new FormData();
          fd.append("file", inp.files[0]);
          try {
            const res = await api("/api/admin/upload", { method: "POST", body: fd });
            inp.closest(".pkg-admin-row").querySelector(".pkg-ad-img").value = res.url;
            toast("Packaging photo uploaded");
          } catch (err) { toast(err.message, true); }
        });
      });
      const calMusUp = document.getElementById("st-cal-mus-upload");
      if (calMusUp) {
        calMusUp.addEventListener("change", async () => {
          if (!calMusUp.files[0]) return;
          const fd = new FormData();
          fd.append("file", calMusUp.files[0]);
          try {
            const res = await api("/api/admin/upload", { method: "POST", body: fd });
            document.getElementById("st-cal-mus-url").value = res.url;
            document.getElementById("st-cal-mus-en").value = "1";
            toast("Calendar audio uploaded — click Save Settings");
          } catch (err) { toast(err.message, true); }
        });
      }
      const musUp = document.getElementById("st-mus-upload");
      if (musUp) {
        musUp.addEventListener("change", async () => {
          if (!musUp.files[0]) return;
          const fileObj = musUp.files[0];
          const fd = new FormData();
          fd.append("file", fileObj);
          try {
            const res = await api("/api/admin/upload", { method: "POST", body: fd });
            const urlInp = document.getElementById("st-mus-url");
            const titleInp = document.getElementById("st-mus-title");
            const enInp = document.getElementById("st-mus-en");
            urlInp.value = res.url;
            enInp.value = "1";
            if (!titleInp.value.trim() || titleInp.value.trim() === "BLANKO® — Late Night Slide") {
              titleInp.value = fileObj.name.replace(/\.[^.]+$/, "");
            }
            await api("/api/admin/settings", {
              method: "PUT",
              body: JSON.stringify({
                bg_music_enabled: "1",
                bg_music_title: titleInp.value,
                bg_music_url: res.url,
              }),
            });
            await refreshStorefront();
            toast("Audio uploaded & saved");
            renderAdmin();
          } catch (err) { toast(err.message, true); }
        });
      }
      document.getElementById("refresh-rate-btn").addEventListener("click", async () => {
        const res = await api("/api/admin/currency/refresh", { method: "POST", body: "{}" });
        toast(res.ok ? `Rate updated: ${res.rate}` : `Fallback active: ${res.rate}`);
        await refreshStorefront();
        renderAdmin();
      });
      sfForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        await api("/api/admin/settings", {
          method: "PUT",
          body: JSON.stringify({
            store_name: document.getElementById("st-name").value,
            instagram_username: document.getElementById("st-ig").value,
            contact_email: document.getElementById("st-email").value,
            contact_phone: document.getElementById("st-phone").value,
            exchange_rate_source: document.getElementById("st-rate-src").value,
            exchange_rate_manual_kzt: document.getElementById("st-rate-man").value,
            exchange_rate_current_kzt: document.getElementById("st-rate-cur").value,
            courier_fee_kzt: document.getElementById("st-fee").value,
            courier_negotiated: document.getElementById("st-neg").value,
            bg_music_enabled: document.getElementById("st-mus-en").value,
            bg_music_title: document.getElementById("st-mus-title").value,
            bg_music_url: document.getElementById("st-mus-url").value,
            calendar_audio_enabled: document.getElementById("st-cal-mus-en").value,
            calendar_audio_url: document.getElementById("st-cal-mus-url").value,
            telegram_bot_token: document.getElementById("st-tg-tok").value,
            telegram_chat_id: document.getElementById("st-tg-chat").value,
            packaging_options: Array.from(document.querySelectorAll(".pkg-admin-row")).map((row) => {
              const code = row.getAttribute("data-code");
              const existing = getPackagingOptions().find((x) => x.code === code) || { code };
              const ruVal = row.querySelector(".pkg-ad-ru").value.trim() || existing.name_ru;
              return {
                ...existing,
                code,
                name_ru: ruVal,
                price_kzt: Math.max(0, Number(row.querySelector(".pkg-ad-price").value || 0)),
                in_stock: row.querySelector(".pkg-ad-stock").value === "1",
                image_url: row.querySelector(".pkg-ad-img").value.trim(),
              };
            }),
            lookbook_items: Array.from(document.querySelectorAll(".lb-admin-row")).map((row) => ({
              label: row.querySelector(".lb-ad-label").value.trim(),
              href: row.querySelector(".lb-ad-href").value.trim() || "/shop",
              url: row.querySelector(".lb-ad-url").value.trim(),
            })),
            size_guide_rows: Array.from(document.querySelectorAll(".sg-admin-row")).map((row) => ({
              size: row.querySelector(".sg-ad-size").value.trim(),
              chest: row.querySelector(".sg-ad-chest").value.trim(),
              length: row.querySelector(".sg-ad-length").value.trim(),
              sleeve: row.querySelector(".sg-ad-sleeve").value.trim(),
              fit: row.querySelector(".sg-ad-fit").value.trim(),
            })),
          }),
        });
        toast("Settings saved");
        await refreshStorefront();
        renderAdmin();
      });
    }

    // Homepage editor events
    const hpForm = document.getElementById("admin-home-form");
    if (hpForm) {
      hpForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        await api("/api/admin/settings", {
          method: "PUT",
          body: JSON.stringify({
            hero_headline_ru: document.getElementById("hp-h-ru").value,
            hero_headline_en: document.getElementById("hp-h-en").value,
            hero_subheadline_ru: document.getElementById("hp-sh-ru").value,
            hero_subheadline_en: document.getElementById("hp-sh-en").value,
            hero_image_url: document.getElementById("hp-img").value,
            promo_banner_active: document.getElementById("hp-pa").value,
            promo_banner_ru: document.getElementById("hp-p-ru").value,
            promo_banner_kz: document.getElementById("hp-p-kz").value,
            promo_banner_en: document.getElementById("hp-p-en").value,
            featured_product_ids: document.getElementById("hp-feat").value,
            homepage_about_ru: document.getElementById("hp-ab-ru").value,
            homepage_about_en: document.getElementById("hp-ab-en").value,
          }),
        });
        toast("Homepage updated");
        await refreshStorefront();
        renderAdmin();
      });
    }
  }

  async function refreshStorefront() {
    state.storefront = await api("/api/storefront");
  }

  async function renderRoute() {
    if (!state.storefront) {
      await refreshStorefront();
    }
    const path = getLoc().pathname;
    if (path === "/" || path === "") return renderHome();
    if (path === "/shop") return renderShop();
    if (path.startsWith("/product/")) return renderProduct(decodeURIComponent(path.slice("/product/".length)));
    if (path === "/cart") return renderCart();
    if (path === "/checkout") return renderCheckout();
    if (path.startsWith("/order-success/")) return renderOrderSuccess(decodeURIComponent(path.slice("/order-success/".length)));
    if (path === "/contact") return renderContact();
    if (path === "/privacy") return renderPrivacy();
    if (path.startsWith("/admin")) return renderAdmin();
    return renderHome();
  }

  window.addEventListener("popstate", () => { state.currentPath = initialPath(); renderRoute(); });
  document.documentElement.lang = state.lang;
  renderRoute();
})();
