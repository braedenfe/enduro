/* ============================================================
   Enduro — Shopify Storefront Cart
   Drop-in cart for the static site. No build step, no dependencies.
   ============================================================ */
(function () {
  'use strict';

  const SHOP_DOMAIN      = 'xerhmr-re.myshopify.com';
  const STOREFRONT_TOKEN = '637eb21c2c085b6e9a1ab3cfad9b6464';
  const API_VERSION      = '2026-04';

  const PRODUCTS = {
    'merino-short-mens':   '15871280546161',
    'o-merino-short-mens': '15979936186737',
    'merino-short-womens': '15871281135985',
    'cotton-short-mens':   '15871285887345',
    'o-cotton-short-mens': '15979935007089',
    'cotton-short-womens': '15876964417905',
    'cotton-long-run-tee': '15871282184561',
    'wool-long-run-tee':   '15871256396145',
    'organic-tote':        '15876958191985',
    'merino-long-run-sock':'15974934675825',
    'merino-micro-short':  '15905028702577',
    'merino-bandeau':      '15904981254513',
    'o-tee':               '15947967398257',
    'enduro-tee':          '15948280660337',
    'organic-cotton-dad-cap': '16031761924465',
    'gift-with-purchase':  '15906560278897'
  };

  const CREDS_READY  = !SHOP_DOMAIN.includes('YOUR-STORE') && !STOREFRONT_TOKEN.includes('YOUR_');
  const HAS_PRODUCTS = Object.values(PRODUCTS).some(v => /^\d+$/.test(v));
  if (!CREDS_READY || !HAS_PRODUCTS) return;

  const ENDPOINT = 'https://' + SHOP_DOMAIN + '/api/' + API_VERSION + '/graphql.json';
  /* Buyer country drives Shopify Markets pricing. Read synchronously so the
     first cart call already carries it. */
  let BUYER_CC = 'AU';
  try {
    const _c = JSON.parse(localStorage.getItem('ec_ship_zone') || 'null');
    if (_c && _c.cc) BUYER_CC = String(_c.cc).toUpperCase();
  } catch (e) {}
  /* a cart is locked to the currency it was created in, so key it by country */
  const CART_KEY = 'enduro_cart_id_' + BUYER_CC;
  try {
    const _old = localStorage.getItem('enduro_cart_id');
    if (_old && !localStorage.getItem(CART_KEY) && BUYER_CC === 'AU') {
      localStorage.setItem(CART_KEY, _old);     /* migrate the pre-existing AUD cart */
    }
    if (_old) localStorage.removeItem('enduro_cart_id');
  } catch (e) {}
  /* one formatter for every price on the site. narrow symbols, so AUD reads
     as "$" and a US visitor sees "$" for USD. cents only when there are some. */
  const money = (a, c) => fmtMoney(a, c);
  const gid = (id) => 'gid://shopify/Product/' + id;

  /* ---------- Free gift promotion (modular) ----------
     To change the offer, edit THRESHOLD or productKey only. */
  const GIFT = {
    enabled:       true,
    threshold:     200,               // qualifying AUD subtotal (excludes shipping & the gift line)
    productKey:    'organic-tote',    // standard gift (BXGY discount zeroes it at checkout)
    bundleSafeKey: 'gift-with-purchase', // $0 product used when a bundle is in the cart (BXGY can't see bundles)
    displayValue:  20,                // struck-through value shown in the cart drawer
    label:         'Enduro Tote',
    /* offered only to these countries (visitor country from the IP lookup).
       Elsewhere import duties and postage weight cost more than the tote is worth. */
    onlyCountries: ['AU', 'NZ']
  };
  /* visitor country from the IP lookup, cached by the shipping zone code below */
  const visitorCC = () => {
    try { const c = JSON.parse(localStorage.getItem('ec_ship_zone') || 'null'); return c && c.cc ? String(c.cc).toUpperCase() : null; }
    catch (e) { return null; }
  };
  /* ---------- Visitor journey (saved onto the order at checkout) ----------
     Counts visits, pages and products viewed in localStorage on this device,
     and keeps the first and latest referrer, UTM tags and ad click IDs. */
  const JOURNEY_KEY = 'ec_journey';
  const journey = (function () {
    let j;
    try { j = JSON.parse(localStorage.getItem(JOURNEY_KEY) || 'null'); } catch (e) { j = null; }
    const now = Date.now();
    if (!j || !j.first) j = { first: now, last: 0, visits: 0, pages: 0, sessPages: 0, products: [] };
    const newSession = !j.last || now - j.last > 30 * 60 * 1000;
    let ref = '';
    try { ref = document.referrer && new URL(document.referrer).host !== location.host ? document.referrer : ''; } catch (e) {}
    const q = new URLSearchParams(location.search);
    const utm = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term']
      .map(k => q.get(k) ? k.slice(4) + '=' + q.get(k) : '').filter(Boolean).join(' | ');
    const click = q.get('gclid') || q.get('gbraid') || q.get('wbraid') ? 'Google Ads'
      : q.get('fbclid') ? 'Meta' : q.get('msclkid') ? 'Microsoft Ads' : q.get('ttclid') ? 'TikTok' : '';
    if (newSession) {
      j.visits += 1; j.sessPages = 0;
      j.lastRef = ref || 'direct'; j.lastLanding = location.pathname;
      j.lastUtm = utm; j.lastClick = click;
      if (j.visits === 1) { j.firstRef = j.lastRef; j.firstLanding = j.lastLanding; j.firstUtm = utm; j.firstClick = click; }
    } else {
      if (utm) j.lastUtm = utm;
      if (click) j.lastClick = click;
    }
    j.pages += 1; j.sessPages += 1; j.last = now;
    const save = () => { try { localStorage.setItem(JOURNEY_KEY, JSON.stringify(j)); } catch (e) {} };
    const noteProduct = () => {
      const h = document.querySelector('h1');
      let raw = document.title.split('|')[0];
      if (h) { const c = h.cloneNode(true); c.querySelectorAll('.p-meta').forEach(e => e.remove()); raw = c.textContent; }
      const name = raw.replace(/\s+/g, ' ').trim().replace(/\.$/, '');
      if (name) { j.products = j.products.filter(p => p !== name); j.products.push(name); j.products = j.products.slice(-12); save(); }
    };
    save();
    if (/\/pages\/product-/.test(location.pathname)) {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', noteProduct); else noteProduct();
    }
    return j;
  })();
  const journeyAttrs = () => {
    const j = journey, cut = (s) => String(s || '').slice(0, 250);
    /* calendar days in the visitor's own time zone, so yesterday evening to this morning reads 1 */
    const dayStart = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
    const days = Math.round((dayStart(Date.now()) - dayStart(j.first)) / 864e5);
    const ua = navigator.userAgent || '';
    const device = /iPad|Tablet/i.test(ua) ? 'Tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'Mobile' : 'Desktop';
    const a = [
      ['Referrer (first visit)', j.firstRef], ['Landing (first visit)', j.firstLanding],
      ['Referrer (this visit)', j.lastRef], ['Landing (this visit)', j.lastLanding],
      ['UTM (first visit)', j.firstUtm], ['UTM (this visit)', j.lastUtm],
      ['Ad click', j.lastClick || j.firstClick || 'None'],
      ['Visit number', String(j.visits)],
      ['Days to purchase', days === 0 ? 'Same day' : String(days)],
      ['Pages viewed (this visit)', String(j.sessPages)], ['Pages viewed (all visits)', String(j.pages)],
      ['Products viewed', j.products.join(', ')], ['Device', device]
    ];
    return a.filter(x => x[1]).map(x => ({ key: x[0], value: cut(x[1]) }));
  };
  /* spend-$300 free socks: Australia and New Zealand only (duties elsewhere).
     The Shopify discount is limited to those two markets to match. */
  const SPEND_SOCK_COUNTRIES = ['AU', 'NZ'];
  const spendSockBlocked = () => { const cc = visitorCC(); return !!cc && SPEND_SOCK_COUNTRIES.indexOf(cc) === -1; };
  const giftBlockedHere = () => { const cc = visitorCC(); return !!cc && (GIFT.onlyCountries || []).indexOf(cc) === -1; };
  /* ---------- Spend milestone: free pair of socks ----------
     Spend the threshold (AUD, after discounts) and the cart offers a free pair,
     size chosen by the customer. A Shopify automatic discount ("Spend $300,
     free socks") makes it $0 at checkout. Stacks with buy 2 get 1. */
  const SPEND_SOCK = {
    enabled:   true,
    threshold: 300,
    key:       'merino-long-run-sock',
    label:     'pair of Merino Long Run Socks'
  };
  /* ---------- Free shipping milestone (modular) ----------
     Shown on the same progress bar as the gift. Edit threshold only. */
  const SHIPPING = {
    enabled:   true,
    threshold: 150,                   // qualifying AUD subtotal for free standard AUS shipping
    label:     'free standard AUS shipping'
  };
  /* ---------- Free express milestone ----------
     Once standard is free, the bar moves on to free express. Thresholds come
     from SHIP_ZONES below, so each zone gets its own. */
  const EXPRESS = {
    enabled:   true,
    threshold: 200,                   // AUD, replaced by the visitor's zone
    label:     'free express shipping'
  };

  /* ---------- Shipping zone by IP ----------
     Shows the visitor the rates that actually apply to them. The lookup is a
     hint only: Shopify calculates the real rate at checkout, and the full table
     stays one tap away on the shipping page. Falls back to Australia. */
  const SHIP_ZONES = {
    au:   { name: 'Australia',     std: { fee: 10, free: 150, days: '3\u20135' }, exp: { fee: 15, free: 200, days: '1\u20132' } },
    nz:   { name: 'New Zealand',   std: { fee: 15, free: 200, days: '3\u20135' }, exp: { fee: 30, free: 350, days: '1\u20132' } },
    us:   { name: 'the United States', std: { fee: 35, free: 400, days: '5\u20138' }, exp: { fee: 70, free: 600, days: '3\u20135' } },
    intl: { name: 'your country',  std: { fee: 15, free: 250, days: '5\u20138' }, exp: { fee: 30, free: 500, days: '3\u20135' } },
    /* not a separate zone in the rate lists: EU visitors see the intl lines with this threshold */
    eu:   { name: 'the European Union', std: { fee: 10, free: 300, days: '5\u20138' }, exp: { fee: 30, free: 500, days: '3\u20135' } },
    gb:   { name: 'the United Kingdom', std: { fee: 20, free: 350, days: '5\u20138' }, exp: { fee: 30, free: 500, days: '3\u20135' } },
    /* Germany: duties and VAT collected at checkout (Shopify Germany market), shipped
       sender-pays via Australia Post and Zonos. Rates include handling for Zonos fees. */
    de:   { name: 'Germany', std: { fee: 30, free: 450, days: '5\u20138' }, exp: { fee: 45, free: 650, days: '3\u20135' } }
  };
  /* New year: free express upgrade for Australian orders (Express priced the same
     as Standard) until EXPRESS_UPGRADE_UNTIL, Sydney time. The Shopify Australia
     market Express rate is set to match and must be reverted to $15 / free over $200 after. */
  const EXPRESS_UPGRADE_UNTIL = '2027-01-10';
  const sydneyToday = (function () {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
    catch (e) { return new Date().toISOString().slice(0, 10); }
  })();
  const expressUpgradeOn = sydneyToday <= EXPRESS_UPGRADE_UNTIL;
  if (expressUpgradeOn) { SHIP_ZONES.au.exp.fee = 10; SHIP_ZONES.au.exp.free = 150; }
  /* countries in the Shopify GLOBAL zone. anything not listed falls back to the
     full table, so we never quote a rate for somewhere we do not ship. */
  const SHIP_EU = ['AT','BE','BG','HR','CY','CZ','DE','DK','EE','FI','FR','GR','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE'];
  const SHIP_GLOBAL = ['US','GB','CA','NZ','SG','HK','JP','KR','TW','MY','TH','PH','ID','VN'].concat(SHIP_EU);
  /* countries we do not ship to right now (shown a note instead of rates) */
  /* Australia Post no longer offers receiver-pays duties to these countries, so the
     sender would have to prepay VAT and duty. Paused 18 Dec 2026 until duties are
     collected at checkout. To resume: empty this list and add the countries back
     to the Shopify EU market. */
  const SHIP_PAUSED = [];
  const PAUSED_NAMES = {};
  const isEU = (cc) => SHIP_EU.indexOf(String(cc || '').toUpperCase()) > -1;

  function shipZoneFor(cc) {
    if (!cc) return null;
    cc = String(cc).toUpperCase();
    if (cc === 'AU') return 'au';
    if (cc === 'NZ') return 'nz';
    if (cc === 'US') return 'us';
    if (SHIP_PAUSED.indexOf(cc) > -1) return 'paused';
    return SHIP_GLOBAL.indexOf(cc) > -1 ? 'intl' : null;
  }

  /* Milestones are defined in AUD. Recompute them from that base whenever the
     zone or the exchange rate changes, so the two async lookups cannot fight. */
  let SHIP_BASE_AUD = SHIPPING.threshold;
  let EXP_BASE_AUD = EXPRESS.threshold;
  const GIFT_BASE_AUD = GIFT.threshold;
  const GIFT_VALUE_AUD = GIFT.displayValue || 20;
  const SPEND_SOCK_BASE_AUD = SPEND_SOCK.threshold;
  function recalcThresholds() {
    const fx = window.__ecFx;
    const r = (fx && fx.rate) ? fx.rate : 1;
    const up5 = function (n) { return r === 1 ? n : Math.ceil((n * r) / 5) * 5; };
    SHIPPING.threshold = up5(SHIP_BASE_AUD);
    EXPRESS.threshold = up5(EXP_BASE_AUD);
    GIFT.threshold = up5(GIFT_BASE_AUD);
    SPEND_SOCK.threshold = up5(SPEND_SOCK_BASE_AUD);
    GIFT.displayValue = r === 1 ? GIFT_VALUE_AUD : Math.ceil(GIFT_VALUE_AUD * r);
    if (typeof updateGiftBar === 'function' && typeof current !== 'undefined' && current) {
      try { updateGiftBar(current); } catch (e) {}
    }
  }

  function applyShipZone(zone, countryName) {
    if (zone === 'paused') {
      document.querySelectorAll('.atc-note').forEach(function (p) {
        if (p.textContent.indexOf('Free AUS shipping') > -1) p.style.display = 'none';
      });
      const notes = document.querySelectorAll('.atc-note');
      const last = notes.length ? notes[notes.length - 1] : null;
      if (last && !document.querySelector('.atc-paused')) {
        const d = document.createElement('p');
        d.className = 'atc-note atc-paused';
        d.textContent = 'We are not currently shipping to ' + (PAUSED_NAMES[visitorCC()] || 'your country') + '.';
        last.parentNode.insertBefore(d, last.nextSibling);
      }
      return;
    }
    /* the EU sits in the intl zone but has its own free shipping threshold */
    const deHere = zone === 'intl' && visitorCC() === 'DE';
    const gbHere = zone === 'intl' && visitorCC() === 'GB';
    const euHere = zone === 'intl' && isEU(visitorCC()) && !deHere;
    const z = deHere ? SHIP_ZONES.de : euHere ? SHIP_ZONES.eu : gbHere ? SHIP_ZONES.gb : SHIP_ZONES[zone];
    if (!z) return;
    /* outside AU, NZ and the US (where duties are paid at checkout) the customer
       may be charged import duties or VAT on delivery, so say so up front */
    if (zone === 'intl') {
      if (!deHere) document.documentElement.classList.add('ec-intl');
      const notes = document.querySelectorAll('.atc-note:not(.atc-duty)');
      const note = notes.length ? notes[notes.length - 1] : null;
      if (note && !document.querySelector('.atc-duty')) {
        const d = document.createElement('p');
        d.className = 'atc-note atc-duty';
        d.style.cssText = 'opacity:.75';
        /* the EU charges import VAT on every parcel, plus a carrier handling fee */
        d.textContent = deHere
          ? 'Import duties and VAT are calculated at checkout, with nothing to pay on delivery.'
          : isEU(visitorCC())
          ? 'Orders to the European Union are charged import VAT and a carrier handling fee on delivery, payable by the recipient.'
          : 'Import duties and taxes may apply on delivery and are payable by the recipient.';
        note.parentNode.insertBefore(d, note.nextSibling);
      }
    }
    if (giftBlockedHere()) {
      document.querySelectorAll('.p-gift').forEach(function (el) { el.hidden = true; el.style.display = 'none'; });
      document.querySelectorAll('.atc-note .t').forEach(function (t) {
        if (/^Complimentary on orders/.test(t.textContent)) { const n = t.closest('.atc-note'); if (n) n.style.display = 'none'; }
      });
    }
    /* AUD is the home currency and is written "$". outside Australia, until
       local prices arrive, write AUD in full so a US or Canadian visitor does
       not read it as their own dollar. */
    const foreign = zone !== 'au';
    const amt = function (n) { return foreign ? 'AUD ' + n : '$' + n; };
    /* 1. the rate list: show this zone only, with a line saying which */
    const lists = document.querySelectorAll('.acc-content ul');
    lists.forEach(function (ul) {
      const tagged = ul.querySelectorAll('li[data-zone]');
      if (!tagged.length) return;
      tagged.forEach(function (li) {
        li.hidden = li.dataset.zone !== zone;
        if (!li.hidden && zone === 'au' && expressUpgradeOn && !li.dataset.euDone && /Express/.test(li.textContent)) {
          li.innerHTML = li.innerHTML.replace('$15, free over $200', '$10, free over $150 (free upgrade until 24 December)');
          li.dataset.euDone = '1';
        }
        if (!li.hidden && deHere && !li.dataset.euDone) {
          li.innerHTML = li.innerHTML.replace('$15, free over $250', '$30, free over $450').replace('$30, free over $500', '$45, free over $650');
          li.dataset.euDone = '1';
        }
        if (!li.hidden && euHere && !li.dataset.euDone) {
          li.innerHTML = li.innerHTML.replace('$15, free over $250', '$10, free over $300');
          li.dataset.euDone = '1';
        }
        if (!li.hidden && gbHere && !li.dataset.euDone) {
          li.innerHTML = li.innerHTML.replace('$15, free over $250', '$20, free over $350');
          li.dataset.euDone = '1';
        }
        if (!li.hidden && foreign && !li.dataset.fxDone) li.innerHTML = li.innerHTML.replace(/\$(\d+)/g, 'AUD $1');
      });
      const note = ul.parentNode.querySelector('.ship-zone-note');
      if (note) {
        note.textContent = 'Showing rates for ' + (countryName || z.name) +
          (foreign && !window.__ecFxDone ? '. Shown in Australian dollars. Checkout converts to your local currency.' : '.');
        note.hidden = false;
      }
    });
    /* 2. the line under the add button */
    document.querySelectorAll('.atc-note').forEach(function (p) {
      if (p.textContent.indexOf('Free AUS shipping') > -1) {
        (p.querySelector('.t') || p).textContent = 'Free standard shipping over ' + amt(z.std.free) + ' \u00b7 30 day free returns';
      }
    });
    /* 3. say it next to the price, which is where the misreading happens */
    if (foreign && !window.__ecFxDone) {
      /* card prices too, in case this market has no local pricing */
      document.querySelectorAll('.pcard-price, .rel-price, .rcard-price').forEach(function (el) {
        el.textContent = el.textContent.replace(/^\$(\d+)/, 'AUD $1');
      });
      [window.__ecProducts, window.__ecQA].forEach(function (map) {
        if (!map) return;
        Object.keys(map).forEach(function (k) {
          if (map[k] && typeof map[k].price === 'string') map[k].price = map[k].price.replace(/^\$(\d+)/, 'AUD $1');
        });
      });
      document.querySelectorAll('.p-price').forEach(function (el) {
        if (el.parentNode.querySelector('.aud-note')) return;
        const n = document.createElement('span');
        n.className = 'aud-note';
        n.textContent = 'AUD';
        n.style.cssText = 'font-family:var(--cond);font-size:0.7rem;letter-spacing:0.16em;' +
          'text-transform:uppercase;color:rgba(14,21,18,0.5);margin-left:8px;vertical-align:middle';
        el.appendChild(n);
      });
    }
    if (window.__ecFx) applyShipCurrency();
    /* 3. the cart drawer progress bar counts toward their threshold */
    SHIP_BASE_AUD = z.std.free;
    EXP_BASE_AUD = z.exp.free;
    SHIPPING.label = 'free standard shipping';
    recalcThresholds();
    /* redraw the progress bar if the cart is already on screen */
    if (typeof updateGiftBar === 'function' && typeof current !== 'undefined' && current) {
      try { updateGiftBar(current); } catch (e) {}
    }
  }

  (function () {
    const KEY = 'ec_ship_zone';
    try {
      const c = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (c && Date.now() - c.at < 864e5 && c.zone) { applyShipZone(c.zone, c.country); return; }
    } catch (e) {}
    const use = function (g) {
      const cc = g && (g.country_code || g.countryCode || g.country);
      const zone = shipZoneFor(cc);
      if (!zone) return;                       /* unknown or unserved: leave the full table */
      const country = (g && g.country && String(g.country).length > 2) ? g.country : null;
      try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), zone: zone, country: country, cc: cc })); } catch (e) {}
      applyShipZone(zone, country);
    };
    fetch('https://ipwho.is/').then(function (r) { return r.json(); }).then(use)
      .catch(function () {
        fetch('https://ipapi.co/json/').then(function (r) { return r.json(); }).then(use).catch(function () {});
      });
  })();
  /* ---------- Bundle: Micro Short + Bandeau (modular) ----------
     When one of each is in the cart, the pair is swapped for the
     matching bundle variant so the set discount applies. */
  const BUNDLE = {
    enabled:   true,
    productId: '15905319354737',
    partShort: 'merino-micro-short',  // option name containing 'micro short' holds this size
    partBand:  'merino-bandeau'       // the plain 'Size' option holds this size
  };

  /* ---------- Afterpay on-site messaging ----------
     Cart placement ID comes from Business Hub > On-Site Messaging >
     Implementation guide > section 3 (Cart page). */
  const AFTERPAY = {
    enabled:     true,
    mpid:        '8d553645-40c0-4122-97f9-9c8e90287c7d',
    cartPlacement: 'c283ee40-6e80-4d5e-937c-621c419202d9',
    currency:    'AUD',
    locale:      'en_AU'
  };

  const GIFT_ATTR = '_enduro_gift';
  /* customer can decline the tote; remembered for this cart only */
  const GIFT_NO_KEY = 'enduro_gift_declined';
  const giftDeclined = () => { try { const c = localStorage.getItem(CART_KEY); return !!c && localStorage.getItem(GIFT_NO_KEY) === c; } catch (e) { return false; } };
  const setGiftDeclined = (on) => { try { if (on) localStorage.setItem(GIFT_NO_KEY, localStorage.getItem(CART_KEY) || ''); else localStorage.removeItem(GIFT_NO_KEY); } catch (e) {} };
  const giftProductGid = () =>
    (GIFT.enabled && !giftBlockedHere() && PRODUCTS[GIFT.productKey]) ? gid(PRODUCTS[GIFT.productKey]) : null;
  // a line counts as "the gift" only if WE tagged it, so a tote the customer buys is unaffected
  const isGiftLine = (node) =>
    !!(node.attributes && node.attributes.some(a => a.key === GIFT_ATTR && a.value === '1'));
  /* ---------- Affiliate and partner links ----------
     enduroapparel.com.au/friends/john10  redirects (vercel.json) to /?ref=john10
     enduroapparel.com.au/partners/acme15 redirects to /?partner=acme15
     Affiliate codes start EF_ (EF_JOHN10, earn commission); partner codes start
     EP_ (EP_ACME15, a brand offering our discount, no commission). Links may
     leave the prefix off. The code is remembered for 30 days, applied to the
     cart as a discount code, and the order is tagged "Affiliate: <code>".
     The code in the link is the Shopify discount code. */
  const REF_KEY = 'ec_ref', REF_DAYS = 30;
  (function () {
    try {
      const u = new URL(window.location.href);
      const isPartner = u.searchParams.has('partner');
      const raw = u.searchParams.get(isPartner ? 'partner' : 'ref');
      if (!raw) return;
      let code = raw.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 40);
      if (code && !/^E[FP]_/.test(code)) code = (isPartner ? 'EP_' : 'EF_') + code;
      if (/^E[FP]_[A-Z0-9]+$/.test(code)) localStorage.setItem(REF_KEY, JSON.stringify({ code: code, at: Date.now() }));
      u.searchParams.delete('ref'); u.searchParams.delete('partner');   /* keep the address bar clean */
      history.replaceState(history.state, '', u.pathname + (u.search || '') + u.hash);
    } catch (e) {}
  })();
  const getRef = () => {
    try {
      const r = JSON.parse(localStorage.getItem(REF_KEY) || 'null');
      if (r && r.code && Date.now() - r.at < REF_DAYS * 864e5) return r;
      localStorage.removeItem(REF_KEY);
    } catch (e) {}
    return null;
  };
  const setRef = (r) => { try { r ? localStorage.setItem(REF_KEY, JSON.stringify(r)) : localStorage.removeItem(REF_KEY); } catch (e) {} };

  /* ---------- Dispatch timing shown on each cart line ----------
     Keep in step with the product pages and the shop quick-add (SHIP_TIME in
     shop.html). Shorts ship within 4 weeks; anything not listed is a
     pre-order shipping within 2 weeks. */
  const SHIP_TIME = {
    'merino-short-mens':      'In stock \u00b7 ships in 1\u20132 business days',
    'o-merino-short-mens':    'In stock \u00b7 ships in 1\u20132 business days',
    'merino-short-womens':   'Ships within 4 weeks',
    'cotton-short-mens':      'In stock \u00b7 ships in 1\u20132 business days',
    'o-cotton-short-mens':    'In stock \u00b7 ships in 1\u20132 business days',
    'cotton-short-womens':   'Ships within 4 weeks',
    'organic-tote':           'In stock \u00b7 ships in 1\u20132 business days',
    'merino-long-run-sock':   'In stock \u00b7 ships in 1\u20132 business days',
    'o-tee':                  'In stock \u00b7 ships in 1\u20132 business days',
    'enduro-tee':             'In stock \u00b7 ships in 1\u20132 business days',
    'merino-bandeau':         'In stock \u00b7 ships in 1\u20132 business days',
    'merino-micro-short':     'In stock \u00b7 ships in 1\u20132 business days',
    'cotton-long-run-tee':    'In stock \u00b7 ships in 1\u20132 business days'
  };
  const SHIP_TIME_DEFAULT = 'Ships within 2 weeks';
  /* ---------- pre-order sizes ----------
     A size set to keep selling at zero in Shopify (inventory policy CONTINUE)
     with no stock left shows as a pre-order. The note below is shown on the
     size, under the add to cart button, on the cart line and at checkout. */
  const PREORDER_ATTR = 'Pre-order';
  const PREORDER_NOTE = {
    'merino-short-mens':   'Expected to ship March 2027',
    'o-merino-short-mens': 'Expected to ship March 2027'
  };
  const PREORDER_NOTE_DEFAULT = 'Ships as soon as stock arrives';
  const preNote = (key) => PREORDER_NOTE[key] || PREORDER_NOTE_DEFAULT;
  const preAttrs = (key, v) => (v && v.preorder) ? [{ key: PREORDER_ATTR, value: preNote(key) }] : null;
  window.EC_SHIP_TIME = SHIP_TIME;
  const keyOfProduct = (productGid) => {
    const id = String(productGid || '').split('/').pop();
    if (typeof BUNDLE !== 'undefined' && BUNDLE.productId === id) return 'merino-micro-short';
    return Object.keys(PRODUCTS).find(k => PRODUCTS[k] === id) || null;
  };
  const shipLine = (productGid, node) => {
    const pre = node && node.attributes && node.attributes.find(a => a.key === PREORDER_ATTR);
    if (pre) return '<div class="ship">Pre-order \u00b7 ' + pre.value + '</div>';
    const k = keyOfProduct(productGid);
    return '<div class="ship">' + ((k && SHIP_TIME[k]) || SHIP_TIME_DEFAULT) + '</div>';
  };

  /* ---------- Socks: buy 2, the third pair is free ----------
     The free pairs sit on their own tagged line, added and removed by the site
     as the paid quantity changes. A Shopify automatic Buy X Get Y discount
     (buy 2, get 1 at 100% off) makes them free at checkout. */
  const SOCK_OFFER = { enabled: true, key: 'merino-long-run-sock', buy: 2 };
  const SOCK_ATTR = '_enduro_free_sock';
  const SPEND_SOCK_ATTR = '_enduro_spend_sock';
  const isSpendSock = (node) =>
    !!(node.attributes && node.attributes.some(a => a.key === SPEND_SOCK_ATTR && a.value === '1'));
  let spendSockOff = false;
  try { spendSockOff = sessionStorage.getItem('ec_spend_sock_off') === '1'; } catch (e) {}
  const isFreeSock = (node) =>
    !!(node.attributes && node.attributes.some(a => a.key === SOCK_ATTR && a.value === '1'));
  /* if Shopify is not discounting the free pairs, stop adding them for this
     visit rather than let a "free" pair be charged at checkout */
  let sockOfferOff = false;
  try { sockOfferOff = sessionStorage.getItem('ec_sock_off') === '1'; } catch (e) {}

  // list price of what the customer chose to buy (gift and free pairs excluded)
  const qualifyingSubtotal = (cart) =>
    cart.lines.edges.reduce((sum, { node }) =>
      (isGiftLine(node) || isFreeSock(node) || isSpendSock(node)) ? sum : sum + parseFloat(node.merchandise.price.amount) * node.quantity, 0);

  /* what the customer actually pays for non-gift items, after automatic
     discounts such as the free third pair of socks. Milestones use this, so the
     site never promises a tote or free shipping that checkout will not give. */
  const paidSubtotal = (cart) => {
    let t = cart.lines.edges.reduce((sum, { node }) => {
      if (isGiftLine(node) || isSpendSock(node)) return sum;
      const paid = node.cost && node.cost.totalAmount ? parseFloat(node.cost.totalAmount.amount)
        : parseFloat(node.merchandise.price.amount) * node.quantity;
      return sum + paid;
    }, 0);
    (cart.discountAllocations || []).forEach(d => { t -= parseFloat(d.discountedAmount.amount); });
    return Math.max(0, t);
  };

  const giftVariantIds = {};
  async function resolveGiftVariant(key) {
    key = key || GIFT.productKey;
    if (giftVariantIds[key]) return giftVariantIds[key];
    const list = await resolveVariants(key);
    if (!list || !list.length) return null;
    giftVariantIds[key] = (list.find(v => v.available && v.priceNum === 0) || list.find(v => v.available) || list[0]).id;
    return giftVariantIds[key];
  }
  // which gift product should this cart carry?
  function desiredGiftKey(cart) {
    const bs = GIFT.bundleSafeKey;
    if (bs && PRODUCTS[bs] && /^\d+$/.test(PRODUCTS[bs]) && typeof BUNDLE !== 'undefined' && BUNDLE.productId) {
      const bGid = gid(BUNDLE.productId);
      const hasBundle = cart.lines.edges.some(({ node }) => node.merchandise.product.id === bGid);
      if (hasBundle) return bs;
    }
    return GIFT.productKey;
  }

  async function gql(query, variables) {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type':'application/json', 'X-Shopify-Storefront-Access-Token': STOREFRONT_TOKEN },
      body: JSON.stringify({ query, variables })
    });
    const json = await res.json();
    if (json.errors) throw new Error(JSON.stringify(json.errors));
    return json.data;
  }

  /* ---------- Local currency pricing ----------
     Shopify Markets converts at checkout for AU, NZ, US, GB and the EU. This
     asks the Storefront API for the same converted price and puts it on the
     page, so what the customer reads matches what they are charged. Falls back
     silently to the AUD prices already in the markup. */
  const PRICE_MARKETS = {
    AU:'AU', NZ:'NZ', US:'US', GB:'GB'
  };
  /* EU visitors are priced in the Shopify EU market (resumed 16 Dec 2026) */
  SHIP_EU.forEach(function (cc) { if (SHIP_PAUSED.indexOf(cc) === -1) PRICE_MARKETS[cc] = cc; });

  /* list prices in AUD, used only to derive the exchange rate Shopify is using */
  const AUD_BASE = {
    'merino-short-mens': 150, 'o-merino-short-mens': 150, 'merino-short-womens': 150,
    'cotton-short-mens': 110, 'o-cotton-short-mens': 110, 'cotton-short-womens': 100,
    'cotton-long-run-tee': 100, 'wool-long-run-tee': 120, 'organic-tote': 20,
    'merino-long-run-sock': 30, 'merino-micro-short': 90, 'merino-bandeau': 80,
    'o-tee': 120, 'enduro-tee': 120, 'organic-cotton-dad-cap': 60
  };

  /* Shipping fees and thresholds are set in AUD and converted by Shopify at
     checkout. We convert for display using the same rate, rounding fees and
     thresholds UP so the customer is never short of a threshold they were shown
     or charged more than the fee they read. */
  function applyShipCurrency() {
    const fx = window.__ecFx;
    if (!fx || !fx.rate) return;
    const up5 = function (n) { return Math.ceil((n * fx.rate) / 5) * 5; };
    const up1 = function (n) { return Math.ceil(n * fx.rate); };
    document.querySelectorAll('li[data-zone]').forEach(function (li) {
      if (li.hidden || li.dataset.fxDone) return;
      const z = SHIP_ZONES[li.dataset.zone];
      if (!z) return;
      const kind = li.textContent.indexOf('Express') > -1 ? 'exp' : 'std';
      const r = z[kind];
      const name = li.textContent.split('\u2014')[0].trim();
      li.textContent = name + ' \u2014 ' + fmtMoney(up1(r.fee), fx.currency) +
        ', free over ' + fmtMoney(up5(r.free), fx.currency) + ' \u00b7 ' + r.days + ' days';
      li.dataset.fxDone = '1';
    });
    document.querySelectorAll('.atc-note').forEach(function (p) {
      if (p.dataset.fxDone) return;               /* already converted, never convert twice */
      const m = p.textContent.match(/Free standard shipping over (?:\$|AUD )(\d+)/);
      if (!m) return;
      (p.querySelector('.t') || p).textContent = 'Free standard shipping over ' + fmtMoney(up5(parseInt(m[1], 10)), fx.currency) +
        ' \u00b7 30 day free returns';
      p.dataset.fxDone = '1';
    });
  }

  const CUR_SYMBOL = { AUD:'$', USD:'$', NZD:'$', GBP:'\u00a3', EUR:'\u20ac', CAD:'$' };
  function fmtMoney(amount, currency) {
    currency = currency || 'AUD';
    let n = parseFloat(amount) || 0;
    const whole = Math.abs(n - Math.round(n)) < 0.005;
    if (whole) n = Math.round(n);
    const d = whole ? 0 : 2;
    try {
      return new Intl.NumberFormat('en-AU', {
        style: 'currency', currency: currency, currencyDisplay: 'narrowSymbol',
        minimumFractionDigits: d, maximumFractionDigits: d
      }).format(n);
    } catch (e) {}
    return (CUR_SYMBOL[currency] || (currency + ' ')) + n.toFixed(d);
  }

  async function localPrices(country) {
    const keys = Object.keys(PRODUCTS).filter(function (k) { return k !== 'gift-with-purchase'; });
    const ids = keys.map(function (k) { return 'gid://shopify/Product/' + PRODUCTS[k]; });
    const data = await gql(
      'query P($ids:[ID!]!, $c: CountryCode!) @inContext(country: $c) {' +
      '  nodes(ids: $ids) { ... on Product { id priceRange { minVariantPrice { amount currencyCode } } } }' +
      '}', { ids: ids, c: country });
    const out = {};
    (data.nodes || []).forEach(function (n, i) {
      if (!n || !n.priceRange) return;
      out[keys[i]] = n.priceRange.minVariantPrice;
    });
    return out;
  }

  function applyLocalPrices(prices) {
    const keys = Object.keys(prices);
    if (!keys.length) return;
    const cur = prices[keys[0]].currencyCode;
    if (cur === 'AUD') return;                 /* nothing to change for Australia */

    keys.forEach(function (key) {
      const p = prices[key];
      const text = fmtMoney(p.amount, p.currencyCode);

      /* shop grid cards */
      document.querySelectorAll('.pcard[data-product="' + key + '"] .pcard-price')
        .forEach(function (el) { el.textContent = text; });

      /* related product cards, on every page */
      document.querySelectorAll('a[href*="product-' + key + '.html"] .rel-price')
        .forEach(function (el) { el.textContent = text; });

      /* the product page itself */
      if (typeof PAGE !== 'undefined' && PAGE && PAGE.key === key) {
        document.querySelectorAll('.p-price').forEach(function (el) {
          const note = el.querySelector('.aud-note');
          el.textContent = text;
          if (note) el.appendChild(note);
        });
      }

      /* home page rail */
      document.querySelectorAll('.rcard[data-product="' + key + '"] .rcard-price')
        .forEach(function (el) { el.textContent = text; });

      /* the quick-add drawers and search read from these */
      if (window.__ecProducts && window.__ecProducts[key]) window.__ecProducts[key].price = text;
      if (window.__ecQA && window.__ecQA[key]) window.__ecQA[key].price = text;
      (window.__ecLocal = window.__ecLocal || {})[key] = text;
      (window.__ecLocalNum = window.__ecLocalNum || {})[key] = parseFloat(p.amount);
    });

    /* derive the rate from Shopify's own numbers, averaged across the range so
       per-product rounding does not skew it */
    let sum = 0, n = 0;
    keys.forEach(function (k) {
      const aud = AUD_BASE[k];
      if (aud) { sum += parseFloat(prices[k].amount) / aud; n++; }
    });
    if (n) {
      const rate = sum / n;
      window.__ecFx = { rate: rate, currency: cur };
      /* the progress bar compares against a cart priced in this currency */
      recalcThresholds();
      applyShipCurrency();
    }
    /* the AUD hint is wrong once prices are converted */
    window.__ecFxDone = true;
    document.querySelectorAll('.aud-note').forEach(function (n) { n.remove(); });
    /* Afterpay is an Australian account priced in AUD */
    document.querySelectorAll('square-placement, .ap-msg').forEach(function (el) { el.style.display = 'none'; });
    /* shipping is now shown in their currency too */
    document.querySelectorAll('.ship-zone-note').forEach(function (n) {
      n.textContent = n.textContent.replace(' Shown in Australian dollars. Checkout converts to your local currency.', '');
    });
  }

  (function () {
    const KEY = 'ec_fx';
    const run = function (country) {
      const market = PRICE_MARKETS[String(country || '').toUpperCase()];
      if (!market || market === 'AU') return;
      localPrices(market).then(applyLocalPrices).catch(function () {});
    };
    try {
      const c = JSON.parse(localStorage.getItem('ec_ship_zone') || 'null');
      if (c && c.cc) { run(c.cc); return; }
    } catch (e) {}
    const use = function (g) {
      const cc = g && (g.country_code || g.countryCode);
      if (cc) run(cc);
    };
    fetch('https://ipwho.is/').then(function (r) { return r.json(); }).then(use)
      .catch(function () {
        fetch('https://ipapi.co/json/').then(function (r) { return r.json(); }).then(use).catch(function () {});
      });
  })();

  /* ---------- resolve size -> variant (cached) ---------- */
  const variantCache = {};
  /* every product's sizes in one request, fetched quietly after the page loads,
     so the first add does not wait on a lookup */
  const shapeVariants = (edges) => edges.map(({ node }) => {
    const opt = (n) => { const o = node.selectedOptions.find(x => x.name.toLowerCase() === n); return o ? o.value.toLowerCase() : null; };
    return { id: node.id, available: node.availableForSale, preorder: !!(node.availableForSale && node.currentlyNotInStock), priceNum: parseFloat(node.price.amount), size: opt('size'), color: opt('color') };
  });
  let prefetching = null;
  function prefetchVariants() {
    if (prefetching) return prefetching;
    const keys = Object.keys(PRODUCTS).filter(k => /^\d+$/.test(PRODUCTS[k]) && !variantCache[k]);
    if (!keys.length) return Promise.resolve();
    prefetching = gql(
      `query($ids:[ID!]!){ nodes(ids:$ids){ ... on Product { id variants(first:100){ edges{ node{
        id availableForSale currentlyNotInStock price { amount } selectedOptions{ name value } } } } } } }`,
      { ids: keys.map(k => gid(PRODUCTS[k])) })
      .then(d => { (d.nodes || []).forEach((n, i) => { if (n && n.variants) variantCache[keys[i]] = shapeVariants(n.variants.edges); }); })
      .catch(() => {});
    return prefetching;
  }
  (function () {
    const go = () => prefetchVariants();
    if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 2000 }); else setTimeout(go, 600);
  })();

  /* ---------- live sold-out sizes for stock-held products ----------
     Products that stop selling at zero in Shopify show a size as sold out once
     Shopify reports it unavailable. Pre-order products keep selling at zero,
     so they never trip this. Add a product key here when it moves to stock. */
  const STOCK_HELD = ['merino-long-run-sock', 'o-tee', 'enduro-tee', 'merino-bandeau', 'merino-micro-short', 'cotton-short-mens', 'o-cotton-short-mens', 'merino-short-mens', 'o-merino-short-mens', 'cotton-long-run-tee'];
  (function () {
    if (typeof PAGE === 'undefined' || !PAGE || STOCK_HELD.indexOf(PAGE.key) < 0) return;
    const colourEl = document.getElementById('sel-colour');
    const apply = (list) => {
      const colour = colourEl ? colourEl.textContent.trim() : null;
      const btns = Array.from(document.querySelectorAll('.size-btn'));
      let open = 0;
      btns.forEach(btn => {
        const v = pickVariant(list, btn.textContent.trim(), colour);
        btn.classList.remove('pre-order');
        if (v && v.available && v.preorder) {
          btn.classList.remove('sold-out'); btn.removeAttribute('aria-disabled');
          btn.classList.add('pre-order'); btn.title = 'Pre-order \u00b7 ' + preNote(PAGE.key);
          btn.setAttribute('aria-label', btn.textContent.trim() + ', pre-order. ' + preNote(PAGE.key));
          open++; return;
        }
        if (v && !v.available) {
          btn.classList.add('sold-out'); btn.classList.remove('active');
          btn.setAttribute('aria-label', btn.textContent.trim() + ', sold out. Tap to be notified when it is back'); btn.title = 'Sold out';
        } else {
          btn.classList.remove('sold-out'); btn.removeAttribute('aria-disabled'); btn.removeAttribute('aria-label');
          if (btn.title === 'Sold out') btn.title = '';
          open++;
        }
      });
      const atc = document.querySelector('.atc');
      if (!atc) return;
      if (!atc.dataset.label) atc.dataset.label = atc.innerHTML;
      if (btns.length && !open) { atc.textContent = 'Sold out'; atc.disabled = true; }
      else if (atc.textContent === 'Sold out') { atc.innerHTML = atc.dataset.label; atc.disabled = false; }
      preLabel();
    };
    /* the add to cart button and a short note follow the chosen size */
    const preLabel = () => {
      const atc = document.querySelector('.atc');
      if (!atc || atc.disabled) return;
      if (!atc.dataset.label) atc.dataset.label = atc.innerHTML;
      let note = document.getElementById('pre-note');
      if (!note) {
        note = document.createElement('p'); note.id = 'pre-note'; note.hidden = true;
        note.style.cssText = 'margin:10px 0 0;font-size:0.8rem;font-weight:300;color:rgba(14,21,18,0.65);text-align:center';
        atc.insertAdjacentElement('afterend', note);
      }
      const sel = document.querySelector('.size-btn.active');
      /* the stock line under the button follows the size too */
      const stockT = Array.from(document.querySelectorAll('.atc-note .t')).find(t => /in stock|pre-order/i.test(t.dataset.label || t.textContent));
      if (stockT && !stockT.dataset.label) stockT.dataset.label = stockT.innerHTML;
      if (stockT) stockT.innerHTML = (sel && sel.classList.contains('pre-order')) ? 'Pre-order &middot; ' + preNote(PAGE.key) : stockT.dataset.label;
      if (sel && sel.classList.contains('pre-order')) {
        atc.innerHTML = atc.dataset.label.replace(/Add to cart/i, 'Pre-order');
        note.textContent = 'Size ' + sel.textContent.trim() + ' is on pre-order. ' + preNote(PAGE.key) + '. Paid today, shipped as soon as it lands.';
        note.hidden = false;
      } else {
        if (/Pre-order/.test(atc.innerHTML)) atc.innerHTML = atc.dataset.label;
        note.hidden = true;
      }
    };
    document.addEventListener('click', (e) => { if (e.target.closest('.size-btn')) setTimeout(preLabel, 0); });
    if (!document.getElementById('pre-order-css')) {
      const st = document.createElement('style'); st.id = 'pre-order-css';
      st.textContent = '.size-btn.pre-order{border-style:dashed}.size-btn.pre-order::after{content:"Pre-order";display:block;font-size:0.55rem;letter-spacing:0.12em;text-transform:uppercase;opacity:0.7;margin-top:2px}';
      document.head.appendChild(st);
    }
    resolveVariants(PAGE.key).then(list => {
      if (!list) return;
      apply(list);
      /* tees come in two colours, so recheck sizes whenever the colour changes */
      if (colourEl && 'MutationObserver' in window) {
        new MutationObserver(() => apply(list)).observe(colourEl, { childList: true, characterData: true, subtree: true });
      }
    }).catch(() => {});
  })();

  /* ---------- back in stock on every stock-held product page ----------
     The Bandeau and Micro Short pages carry their own panel (#bis). Every other
     stock-held page gets the same panel added here: tapping a sold-out size
     opens it, and the email creates a Klaviyo back-in-stock subscription for
     that exact variant. The live "Back in stock (brand)" flow (WZ5qK8) emails
     once Shopify shows the variant available again. If the variant lookup
     fails, a "Back in Stock Requested" event is logged so no request is lost. */
  /* Optional mailing list tick box for every back in stock panel (#bis), the
     hand-built ones on the Bandeau and Micro Short pages and the one added
     below. Unticked by default; when ticked, the email also joins the main
     "Email List" (TavxE9), which starts the welcome series. */
  function enhanceBIS(panel) {
    if (!panel || panel.querySelector('.bis-opt')) return;
    if (!document.getElementById('bis-opt-css')) {
      const st = document.createElement('style'); st.id = 'bis-opt-css';
      st.textContent =
        '.bis-opt{display:flex;align-items:flex-start;gap:9px;margin-top:11px;font-size:0.8rem;line-height:1.4;color:rgba(14,21,18,0.6);cursor:pointer}' +
        '.bis-opt input{flex:none;width:16px;height:16px;margin:1px 0 0;accent-color:var(--forest,#1F3D35);cursor:pointer}';
      document.head.appendChild(st);
    }
    const p = panel.querySelector('.bis-p');
    if (p) p.textContent = 'Leave your email and we’ll let you know the moment it’s back.';
    const lab = document.createElement('label'); lab.className = 'bis-opt';
    lab.innerHTML = '<input type="checkbox"><span>Also send me new releases and early access</span>';
    const msg = panel.querySelector('.bis-msg');
    if (msg) msg.insertAdjacentElement('beforebegin', lab); else panel.appendChild(lab);
    const box = lab.querySelector('input');
    const email = panel.querySelector('input[type="email"]');
    const btn = panel.querySelector('.bis-row button, button');
    let sent = '';
    const join = () => {
      const e = ((email && email.value) || '').trim().toLowerCase();
      if (!box.checked || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || e === sent) return;
      sent = e;
      fetch('https://a.klaviyo.com/client/subscriptions/?company_id=VMZvez', {
        method: 'POST',
        headers: { 'Content-Type': 'application/vnd.api+json', 'revision': '2025-10-15' },
        body: JSON.stringify({ data: { type: 'subscription',
          attributes: { custom_source: 'Back in stock form', profile: { data: { type: 'profile', attributes: { email: e } } } },
          relationships: { list: { data: { type: 'list', id: 'TavxE9' } } } } })
      }).catch(() => { sent = ''; });
    };
    /* capture phase, so this reads the email before the panel's own handler clears it */
    if (btn) btn.addEventListener('click', join, true);
    if (email) email.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') join(); }, true);
  }

  (function () {
    if (typeof PAGE === 'undefined' || !PAGE || STOCK_HELD.indexOf(PAGE.key) < 0) return;
    if (document.getElementById('bis')) { enhanceBIS(document.getElementById('bis')); return; }
    const row = document.getElementById('size-row') || document.querySelector('.size-row');
    if (!row) return;
    const css = document.createElement('style');
    css.textContent =
      '.size-btn.sold-out{cursor:pointer}' +
      '.size-btn.sold-out.asking{border-color:var(--ink);color:var(--ink)}' +
      '.bis{margin-top:12px;padding:14px;border:1px solid var(--line-dark);border-radius:14px;background:rgba(14,21,18,0.02)}' +
      '.bis[hidden]{display:none}' +
      '.bis-h{font-family:var(--cond);font-size:0.74rem;letter-spacing:0.18em;text-transform:uppercase;color:var(--ink);margin:0 0 4px}' +
      '.bis-p{font-size:0.82rem;color:rgba(14,21,18,0.6);margin:0 0 12px;line-height:1.45}' +
      '.bis-row{display:flex;gap:8px;flex-wrap:wrap}' +
      '.bis-row input{flex:1 1 190px;min-width:0;padding:11px 14px;border-radius:99px;border:1px solid var(--line-dark);background:#fff;font-family:var(--sans);font-size:16px;color:var(--ink)}' +
      '.bis-row button{padding:11px 20px;border-radius:99px;border:1px solid var(--forest);background:var(--forest);color:var(--bone);font-family:var(--cond);font-size:0.76rem;letter-spacing:0.18em;text-transform:uppercase;cursor:pointer}' +
      '.bis-row button:disabled{opacity:0.6;cursor:default}' +
      '.bis-msg{margin-top:9px;font-size:0.82rem;color:rgba(14,21,18,0.6)}' +
      '.bis-msg.err{color:#8C2E2E}';
    document.head.appendChild(css);

    const panel = document.createElement('div');
    panel.className = 'bis'; panel.id = 'bis'; panel.hidden = true;
    panel.innerHTML = '<p class="bis-h"></p>' +
      '<p class="bis-p">Leave your email and we\u2019ll let you know the moment it\u2019s back. No other messages.</p>' +
      '<div class="bis-row"><input type="email" placeholder="you@example.com" autocomplete="email" inputmode="email" aria-label="Email address">' +
      '<button type="button">Notify me</button></div><p class="bis-msg" role="status"></p>';
    row.insertAdjacentElement('afterend', panel);
    enhanceBIS(panel);
    const head = panel.querySelector('.bis-h'), input = panel.querySelector('input');
    const btn = panel.querySelector('button'), msg = panel.querySelector('.bis-msg');

    const close = () => { panel.hidden = true; row.querySelectorAll('.asking').forEach(b => b.classList.remove('asking')); };
    const open = (b) => {
      const size = b.textContent.trim();
      /* asking about a sold-out size clears any earlier pick, so the add to
         cart button and the size label never disagree with the panel */
      row.querySelectorAll('.size-btn.active').forEach(x => x.classList.remove('active'));
      const lbl = document.getElementById('sel-size'); if (lbl) lbl.innerHTML = '&mdash;';
      close();
      b.classList.add('asking');
      panel.dataset.size = size;
      head.textContent = 'Size ' + size + ' \u00b7 Sold out';
      msg.textContent = ''; msg.classList.remove('err');
      btn.disabled = false; btn.textContent = 'Notify me';
      panel.hidden = false;
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    row.addEventListener('click', (e) => {
      const b = e.target.closest('.size-btn');
      if (!b) return;
      if (b.classList.contains('sold-out')) open(b); else close();
    });

    const KL = 'https://a.klaviyo.com/client/', CO = '?company_id=VMZvez';
    const post = (path, body) => fetch(KL + path + CO, {
      method: 'POST',
      headers: { 'Content-Type': 'application/vnd.api+json', 'revision': '2025-10-15' },
      body: JSON.stringify(body)
    }).then(res => { if (!(res.ok || res.status === 202)) throw new Error('kl ' + res.status); });

    const submit = async () => {
      const email = (input.value || '').trim();
      const size = panel.dataset.size;
      const colour = ((document.getElementById('sel-colour') || {}).textContent || '').trim();
      msg.classList.remove('err');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.textContent = 'Please enter a valid email address.'; msg.classList.add('err'); return; }
      btn.disabled = true; btn.textContent = 'Sending\u2026';
      const profile = { data: { type: 'profile', attributes: { email: email } } };
      try {
        try {
          const list = await resolveVariants(PAGE.key);
          const v = list && pickVariant(list, size, colour);
          if (!v) throw new Error('no variant');
          await post('back-in-stock-subscriptions/', { data: { type: 'back-in-stock-subscription',
            attributes: { channels: ['EMAIL'], profile: profile },
            relationships: { variant: { data: { type: 'catalog-variant', id: '$shopify:::$default:::' + String(v.id).split('/').pop() } } } } });
        } catch (e) {
          await post('events/', { data: { type: 'event', attributes: {
            properties: { ProductName: PAGE.klName, ProductKey: PAGE.key, Size: size, Colour: colour, URL: location.href },
            metric: { data: { type: 'metric', attributes: { name: 'Back in Stock Requested' } } },
            profile: profile } } });
        }
        msg.textContent = 'Thanks. We\u2019ll email you when size ' + size + ' is back.';
        btn.textContent = 'Done'; input.value = '';
      } catch (e) {
        msg.textContent = 'Something went wrong. Please try again.'; msg.classList.add('err');
        btn.disabled = false; btn.textContent = 'Notify me';
      }
    };
    btn.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  })();

  async function resolveVariants(key) {
    if (variantCache[key]) return variantCache[key];
    if (prefetching) { await prefetching; if (variantCache[key]) return variantCache[key]; }
    const id = PRODUCTS[key];
    if (!id || !/^\d+$/.test(id)) return null;
    const d = await gql(
      `query($id:ID!){ product(id:$id){ title variants(first:100){ edges{ node{
        id availableForSale currentlyNotInStock price { amount } selectedOptions{ name value } } } } } }`,
      { id: gid(id) });
    if (!d.product) { console.warn('[enduro-cart] product not found / not published to Headless:', key); return null; }
    const list = d.product.variants.edges.map(({ node }) => {
      /* match option names loosely ("Size", "Accessory size", "Colour"), so a renamed option in Shopify can't send every order to the first variant */
      const opt = (n) => {
        const words = n === 'color' ? ['color', 'colour'] : [n];
        const o = node.selectedOptions.find(x => words.some(w => x.name.toLowerCase().indexOf(w) > -1));
        return o ? o.value.toLowerCase() : null;
      };
      return { id: node.id, available: node.availableForSale, preorder: !!(node.availableForSale && node.currentlyNotInStock), priceNum: parseFloat(node.price.amount), size: opt('size'), color: opt('color') };
    });
    variantCache[key] = list;
    return list;
  }

  function pickVariant(list, size, colorName) {
    const s = (size || '').toLowerCase();
    const c = (colorName || '').toLowerCase();
    return list.find(v => {
      if (v.size && v.size !== s) return false;
      if (c && v.color && !(c.indexOf(v.color) > -1 || v.color.indexOf(c) > -1)) return false;
      return true;
    });
  }

  /* ---------- Cart API ---------- */
  const CART = `id checkoutUrl totalQuantity
    attributes { key value }
    cost { subtotalAmount { amount currencyCode } totalAmount { amount currencyCode } }
    discountCodes { code applicable }
    discountAllocations { discountedAmount { amount currencyCode } }
    lines(first:50){ edges { node { id quantity attributes { key value }
      cost { subtotalAmount { amount currencyCode } totalAmount { amount currencyCode } }
      discountAllocations { discountedAmount { amount currencyCode } }
      merchandise { ... on ProductVariant {
        id title price { amount currencyCode }
        product { id title featuredImage { url thumb: url(transform: { maxWidth: 208, maxHeight: 260, crop: CENTER }) altText } } } } } } }`;

  /* every cart call runs in the buyer's market, so Shopify prices the cart in
     their currency rather than AUD */
  const createCart = (line) => gql(
    `mutation($lines:[CartLineInput!],$cc:CountryCode!) @inContext(country:$cc){cartCreate(input:{lines:$lines,buyerIdentity:{countryCode:$cc}}){cart{${CART}} userErrors{message}}}`,
    { lines:[line], cc: BUYER_CC }).then(d => d.cartCreate.cart);
  const addLine = (cartId, line) => gql(
    `mutation($cartId:ID!,$lines:[CartLineInput!]!,$cc:CountryCode!) @inContext(country:$cc){cartLinesAdd(cartId:$cartId,lines:$lines){cart{${CART}} userErrors{message}}}`,
    { cartId, lines:[line], cc: BUYER_CC }).then(d => d.cartLinesAdd.cart);
  const getCart = (id) => gql(
    `query($id:ID!,$cc:CountryCode!) @inContext(country:$cc){cart(id:$id){${CART}}}`,
    { id, cc: BUYER_CC }).then(d => d.cart);
  const removeLine = (cartId, lineId) => gql(
    `mutation($cartId:ID!,$lineIds:[ID!]!,$cc:CountryCode!) @inContext(country:$cc){cartLinesRemove(cartId:$cartId,lineIds:$lineIds){cart{${CART}} userErrors{message}}}`,
    { cartId, lineIds:[lineId], cc: BUYER_CC }).then(d => d.cartLinesRemove.cart);
  const updateLine = (cartId, lineId, quantity) => gql(
    `mutation($cartId:ID!,$lines:[CartLineUpdateInput!]!,$cc:CountryCode!) @inContext(country:$cc){cartLinesUpdate(cartId:$cartId,lines:$lines){cart{${CART}} userErrors{message}}}`,
    { cartId, lines:[{ id: lineId, quantity }], cc: BUYER_CC }).then(d => d.cartLinesUpdate.cart);
  /* cartAttributesUpdate replaces every cart attribute, so merge with what is there */
  const mergeAttrs = (cart, add) => {
    const keep = ((cart && cart.attributes) || []).filter(a => !add.some(b => b.key === a.key));
    return keep.map(a => ({ key: a.key, value: a.value })).concat(add);
  };
  const updateAttrs = (cartId, attributes) => gql(
    `mutation($cartId:ID!,$attributes:[AttributeInput!]!,$cc:CountryCode!) @inContext(country:$cc){cartAttributesUpdate(cartId:$cartId,attributes:$attributes){cart{${CART}} userErrors{message}}}`,
    { cartId, attributes, cc: BUYER_CC }).then(d => d.cartAttributesUpdate.cart);
  const updateCodes = (cartId, codes) => gql(
    `mutation($cartId:ID!,$codes:[String!]!,$cc:CountryCode!) @inContext(country:$cc){cartDiscountCodesUpdate(cartId:$cartId,discountCodes:$codes){cart{${CART}} userErrors{message}}}`,
    { cartId, codes, cc: BUYER_CC }).then(d => d.cartDiscountCodesUpdate.cart);

  async function addToCartFlow(variantId, attrs) {
    const newLine = attrs ? { merchandiseId: variantId, quantity: 1, attributes: attrs } : { merchandiseId: variantId, quantity: 1 };
    const cartId = localStorage.getItem(CART_KEY);
    let cart;
    if (cartId) {
      try {
        // check if variant already in cart — if so, increment quantity.
        // the cart on screen is current, so only re-read it if we have none
        const existing = (current && current.id === cartId) ? current : await getCart(cartId);
        if (existing) {
          const existingLine = existing.lines.edges.find(({ node }) =>
            node.merchandise.id === variantId && !isGiftLine(node) && !isFreeSock(node) && !isSpendSock(node));
          if (existingLine) {
            cart = await updateLine(cartId, existingLine.node.id, existingLine.node.quantity + 1);
          } else {
            cart = await addLine(cartId, newLine);
          }
        }
      } catch (e) { cart = null; }
    }
    if (!cart) { cart = await createCart(newLine); }
    localStorage.setItem(CART_KEY, cart.id);
    return cart;
  }

  /* ---------- Klaviyo helper ---------- */
  function klTrack(event, props) {
    window.klaviyo = window.klaviyo || [];
    window.klaviyo.push(['track', event, props]);
  }

  /* ---------- GA4 helper ---------- */
  function ga(event, params) {
    if (typeof window.gtag !== 'function') return;
    window.gtag('event', event, params);
  }
  function gaItems(cart) {
    if (!cart || !cart.lines) return [];
    return cart.lines.edges.map(function (e) {
      const n = e.node, m = n.merchandise;
      return {
        item_id: (m.sku || m.id || '').split('/').pop(),
        item_name: m.product ? m.product.title : '',
        item_variant: m.title || '',
        price: Number(m.price && m.price.amount) || 0,
        quantity: n.quantity
      };
    });
  }

  /* ---------- UI: drawer + nav link ---------- */
  const css = `
    #ec-link{cursor:pointer}
    #ec-overlay{position:fixed;inset:0;overscroll-behavior:contain;touch-action:none;background:rgba(14,21,18,.45);opacity:0;pointer-events:none;transition:opacity .3s;z-index:500}
    #ec-overlay.open{opacity:1;pointer-events:auto}
    #ec-drawer{position:fixed;top:0;right:0;height:100dvh;overscroll-behavior:contain;width:min(420px,100vw);background:#FAFAF8;transform:translateX(100%);transition:transform .35s cubic-bezier(.2,.7,.2,1);z-index:501;display:flex;flex-direction:column;font-family:'DM Sans',sans-serif;color:#0E1512}
    #ec-drawer.open{transform:translateX(0)}
    .ec-head{position:relative;display:flex;justify-content:space-between;align-items:center;padding:22px 24px;border-bottom:1px solid rgba(14,21,18,.1)}
    /* a hairline that runs while the cart is updating */
    .ec-head::after{content:"";position:absolute;left:0;bottom:-1px;height:1px;width:30%;background:#1F3D35;opacity:0;transform:translateX(-100%)}
    @keyframes ecBump{0%{transform:scale(1)}40%{transform:scale(1.35)}100%{transform:scale(1)}}
    .nav-cart-count.ec-bump{animation:ecBump .45s cubic-bezier(.2,.7,.2,1)}
    #ec-added{position:fixed;left:50%;bottom:calc(24px + env(safe-area-inset-bottom));z-index:520;transform:translate(-50%,16px);opacity:0;pointer-events:none;
      display:flex;align-items:center;gap:14px;border:none;border-radius:99px;background:#1F3D35;color:#F5F2EC;padding:12px 22px;cursor:pointer;
      font-family:'DM Sans',sans-serif;font-size:.85rem;letter-spacing:.02em;transition:opacity .3s,transform .3s cubic-bezier(.2,.7,.2,1);box-shadow:0 10px 26px rgba(14,21,18,.18)}
    #ec-added span{font-family:'Barlow Condensed',sans-serif;font-size:.74rem;letter-spacing:.18em;text-transform:uppercase;border-bottom:1px solid rgba(245,242,236,.5);padding-bottom:1px}
    #ec-added.on{opacity:1;transform:translate(-50%,0);pointer-events:auto}
    /* sits above the sticky add bar on product pages */
    body:has(#ec-sticky.show) #ec-added{bottom:calc(92px + env(safe-area-inset-bottom))}
    #ec-drawer.busy .ec-head::after{opacity:1;animation:ecBusy 1s cubic-bezier(.4,0,.2,1) infinite}
    @keyframes ecBusy{0%{transform:translateX(-100%)}100%{transform:translateX(340%)}}
    .ec-head h3{font-family:'Cormorant Garamond',serif;font-weight:600;font-size:1.3rem;color:#0E1512}
    .ec-x{background:none;border:none;font-size:1.35rem;color:#0E1512;line-height:1;padding:4px;cursor:pointer}
    .ec-lines{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:8px 24px}
    .ec-line{position:relative;overflow:hidden;border-bottom:1px solid rgba(14,21,18,.08)}
    .ec-slide{position:relative;z-index:1;display:flex;gap:12px;padding:14px 0;align-items:flex-start;background:#FAFAF8;touch-action:pan-y;transition:transform .28s cubic-bezier(.2,.7,.2,1)}
    .ec-line.dragging .ec-slide{transition:none}
    .ec-del{position:absolute;top:12px;right:0;bottom:12px;width:88px;border:none;border-radius:4px;background:#1F3D35;color:#F5F2EC;cursor:pointer;
      font-family:'Barlow Condensed',sans-serif;font-size:.74rem;letter-spacing:.18em;text-transform:uppercase}
    @media (hover:hover) and (pointer:fine){.ec-del{display:none}}
    .ec-line img,.ec-line .ph{width:52px;height:65px;object-fit:cover;border-radius:3px;background:#EAE6DE;flex:0 0 auto}
    .ec-info{flex:1;min-width:0}
    .ec-right{flex:0 0 auto;display:flex;flex-direction:column;align-items:flex-end;text-align:right}
    .ec-right .p{margin-top:0;white-space:nowrap}
    .ec-line .t{font-size:.9rem;color:#0E1512;line-height:1.3}
    .ec-line .s{font-family:'Barlow Condensed',sans-serif;letter-spacing:.1em;text-transform:uppercase;font-size:.74rem;color:rgba(14,21,18,.5);margin-top:2px}
    .ec-line .p{font-size:.88rem;margin-top:6px;color:#0E1512}
    .ec-line .ship{font-size:.76rem;color:rgba(14,21,18,.5);margin-top:3px}
    .ec-code-toggle{display:block;background:none;border:none;padding:0;margin:0 0 14px;cursor:pointer;font-family:'DM Sans',sans-serif;font-size:.8rem;color:rgba(14,21,18,.55);border-bottom:1px solid rgba(14,21,18,.2);transition:color .2s,border-color .2s}
    .ec-code-toggle:hover{color:#0E1512;border-color:#0E1512}
    .ec-suggest{padding:18px 0 4px}
    .ec-suggest .sg-h{font-family:'Barlow Condensed',sans-serif;font-size:.72rem;letter-spacing:.16em;text-transform:uppercase;color:rgba(14,21,18,.5);margin-bottom:4px}
    .ec-suggest .sg-row{display:flex;gap:12px;align-items:center;padding:10px 0}
    .ec-suggest .sg-row + .sg-row{border-top:1px solid rgba(14,21,18,.06)}
    .ec-suggest img{width:40px;height:50px;object-fit:cover;border-radius:3px;background:#EAE6DE;display:block}
    .ec-suggest .sg-n{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;font-size:.84rem;line-height:1.3}
    .ec-suggest .sg-n a{color:#0E1512;text-decoration:none}
    .ec-suggest .sg-n span{color:rgba(14,21,18,.5);font-size:.8rem}
    .ec-suggest .sg-a{display:flex;gap:6px;flex:0 0 auto}
    .ec-suggest .sg-a button{border:1px solid rgba(14,21,18,.2);background:none;border-radius:99px;padding:5px 11px;cursor:pointer;font-family:'Barlow Condensed',sans-serif;font-size:.7rem;letter-spacing:.14em;text-transform:uppercase;color:#0E1512}
    .ec-suggest .sg-a button:hover{border-color:#1F3D35;color:#1F3D35}
    .ec-suggest .sg-a button:disabled{opacity:.5}
    .ec-empty-go{display:inline-block;margin-top:18px;font-family:'Barlow Condensed',sans-serif;font-size:.8rem;letter-spacing:.18em;text-transform:uppercase;color:#1F3D35;border-bottom:1px solid rgba(31,61,53,.4);padding-bottom:3px;text-decoration:none}
    .ec-empty-picks{display:flex;gap:12px;margin:30px -24px 0;text-align:left;overflow-x:auto;scroll-snap-type:x mandatory;
      padding:0 24px 6px;scroll-padding-left:24px;scrollbar-width:none;-webkit-overflow-scrolling:touch;overscroll-behavior-x:contain}
    .ec-empty-picks::-webkit-scrollbar{display:none}
    .ec-empty-picks a{flex:0 0 36%;scroll-snap-align:start;text-decoration:none;color:#0E1512}
    .ec-empty-picks img{width:100%;aspect-ratio:4/5;object-fit:cover;border-radius:4px;background:#EAE6DE;display:block}
    .ec-empty-picks .n{font-size:.76rem;margin-top:7px;line-height:1.3}
    .ec-empty-picks .pr{font-size:.74rem;color:rgba(14,21,18,.5);margin-top:2px}
    .ec-line .p s{color:rgba(14,21,18,.4);font-weight:300;margin-right:6px}
    .ec-line .dtag{display:inline-block;font-family:'Barlow Condensed',sans-serif;font-size:.68rem;letter-spacing:.14em;text-transform:uppercase;color:#1F3D35;background:rgba(31,61,53,.08);border-radius:99px;padding:3px 9px;margin-top:7px}
    .ec-row{display:flex;justify-content:space-between;font-size:.9rem;margin-bottom:8px;color:rgba(14,21,18,.75)}
    .ec-row.disc span:last-child{color:#1F3D35;font-weight:500}
    .ec-total{display:flex;justify-content:space-between;font-size:1rem;font-weight:500;margin:2px 0 14px;color:#0E1512}
    .ec-qty{display:inline-flex;align-items:center;gap:6px;margin-top:10px}
    .ec-qty button{display:inline-flex;align-items:center;justify-content:center;padding:0;width:24px;height:24px;border:1px solid rgba(14,21,18,.2);border-radius:50%;background:none;font-size:1rem;line-height:1;cursor:pointer;color:#0E1512}
    .ec-qty span{font-size:.88rem;min-width:16px;text-align:center;color:#0E1512;font-weight:500}
    .ec-rm{background:none;border:none;font-size:.72rem;letter-spacing:.06em;text-transform:uppercase;color:rgba(14,21,18,.45);text-decoration:underline;margin-top:6px}
    .ec-gift-no{display:block;padding:0;cursor:pointer}
    .ec-gift-back{padding:12px 24px 4px;font-family:'DM Sans',sans-serif;font-size:.8rem;color:rgba(14,21,18,.6)}
    .ec-gift-back .ec-rm{margin:0 0 0 4px;padding:0;cursor:pointer}
    .ec-foot{padding:20px 24px;border-top:1px solid rgba(14,21,18,.1);color:#0E1512}
    .ec-code{display:flex;gap:8px;margin-bottom:12px}
    .ec-code input{flex:1;border:1px solid rgba(14,21,18,.18);border-radius:99px;padding:11px 16px;font-family:'DM Sans',sans-serif;font-size:.85rem;background:#fff;min-width:0;outline:none;text-transform:uppercase}
    .ec-code input:focus{border-color:#1F3D35}
    .ec-code input::placeholder{text-transform:none;color:rgba(14,21,18,.4)}
    .ec-code button{border:none;border-radius:99px;background:#0E1512;color:#F5F2EC;font-family:'Barlow Condensed',sans-serif;font-size:.78rem;letter-spacing:.18em;text-transform:uppercase;padding:0 18px;cursor:pointer}
    .ec-code button:disabled{opacity:.5}
    .ec-code-msg{font-size:.78rem;color:#8C3B2E;margin:-4px 0 10px}
    .ec-code-msg:empty{display:none}
    .ec-chip{display:inline-flex;align-items:center;gap:6px;font-family:'Barlow Condensed',sans-serif;font-size:.76rem;letter-spacing:.14em;text-transform:uppercase;color:#1F3D35;background:rgba(31,61,53,.08);border-radius:99px;padding:6px 8px 6px 13px;margin-bottom:12px}
    .ec-chip button{display:inline-flex;align-items:center;background:none;border:none;color:#1F3D35;font-size:1rem;line-height:1;padding:0 4px;cursor:pointer}
    .ec-sub{display:flex;justify-content:space-between;font-size:.95rem;margin-bottom:5px;color:#0E1512}
    .ec-co{display:block;width:100%;text-align:center;padding:16px;border:none;border-radius:99px;background:#1F3D35;color:#F5F2EC;font-family:'Barlow Condensed',sans-serif;font-size:.88rem;font-weight:500;letter-spacing:.24em;text-transform:uppercase}
    .ec-duty{display:none;margin:6px 0 0;text-align:center;font-family:'Barlow Condensed',sans-serif;font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:rgba(14,21,18,.5)}
    html.ec-intl .ec-duty{display:block}
    .ec-assure{display:flex;align-items:center;justify-content:center;gap:6px;margin:12px 0 0;text-align:center;font-family:'Barlow Condensed',sans-serif;font-size:.72rem;letter-spacing:.16em;text-transform:uppercase;color:rgba(14,21,18,.5)}
    .ec-empty{padding:60px 24px;text-align:center;color:rgba(14,21,18,.5);font-size:.92rem}
    .ec-spend{margin:2px 0 14px;padding:13px 15px;background:rgba(31,61,53,.06);border-radius:4px;display:flex;align-items:center;gap:12px;font-family:'DM Sans',sans-serif}
    .ec-spend span{flex:1;font-size:.83rem;line-height:1.4;color:#0E1512}
    .ec-spend-sizes{display:flex;gap:6px;flex:0 0 auto}
    .ec-spend-sizes button{min-width:36px;height:32px;border:1px solid rgba(14,21,18,.25);border-radius:99px;background:#fff;font-family:'Barlow Condensed',sans-serif;font-size:.8rem;letter-spacing:.12em;color:#0E1512;cursor:pointer}
    .ec-spend-sizes button:hover{border-color:#1F3D35;background:#1F3D35;color:#F5F2EC}
    .ec-spend-sizes button:disabled{opacity:.35;cursor:default;text-decoration:line-through;background:#fff;color:#0E1512}
    .ec-spend-change{margin-top:4px;padding:0;border:none;background:none;font-family:'Barlow Condensed',sans-serif;font-size:.7rem;letter-spacing:.14em;text-transform:uppercase;color:#1F3D35;border-bottom:1px solid rgba(31,61,53,.4);cursor:pointer}
    .ec-gift{padding:18px 24px 16px;border-bottom:1px solid rgba(14,21,18,.1);background:#FAFAF8}
    .ec-gift-msg{display:flex;align-items:center;gap:7px;font-family:'DM Sans',sans-serif;font-size:.82rem;line-height:1.4;color:#0E1512;margin-bottom:11px}
    .ec-gift-msg .amt{font-weight:600}
    .ec-gift-check{flex:0 0 auto;width:15px;height:15px;color:#071e04;opacity:0;transform:scale(.6);transition:opacity .45s ease,transform .45s cubic-bezier(.2,.7,.2,1)}
    .ec-gift.qualified .ec-gift-check{opacity:1;transform:scale(1)}
    #ec-afterpay{margin:0 0 16px;min-height:0;color:#0E1512}
    #ec-afterpay square-placement{color:#0E1512}
    #ec-afterpay:empty{margin:0 0 9px}
    #ec-afterpay square-placement{display:block}
    .ec-gift-track{position:relative;height:4px;border-radius:99px;background:rgba(7,30,4,.12)}
    .ec-gift-fill{height:100%;width:0;border-radius:99px;background:#071e04;transition:width .6s cubic-bezier(.4,0,.1,1)}
    .ec-gift-dot{position:absolute;top:50%;width:3px;height:8px;background:#FAFAF8;transform:translate(-50%,-50%)}
    .ec-gift-labels{position:relative;height:14px;margin-top:8px;font-family:'Barlow Condensed',sans-serif;font-size:.7rem;letter-spacing:.14em;text-transform:uppercase;line-height:14px;color:rgba(14,21,18,.42)}
    .ec-gift-labels span{position:absolute;top:0;white-space:nowrap;transition:color .45s}
    .ec-gift-labels span.done{color:#0E1512}
    #ec-sticky{position:fixed;left:0;right:0;bottom:0;z-index:490;display:none;align-items:center;gap:14px;padding:12px 20px calc(12px + env(safe-area-inset-bottom));background:rgba(250,250,248,.96);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);border-top:1px solid rgba(14,21,18,.1);transform:translateY(110%);transition:transform .35s cubic-bezier(.2,.7,.2,1);font-family:'DM Sans',sans-serif}
    #ec-sticky.show{transform:translateY(0)}
    @media(max-width:920px){#ec-sticky{display:flex}}
    .ec-sticky-info{flex:1;min-width:0}
    .ec-sticky-name{font-size:.9rem;color:#0E1512;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .ec-sticky-sub{font-family:'Barlow Condensed',sans-serif;font-size:.76rem;letter-spacing:.12em;text-transform:uppercase;color:rgba(14,21,18,.55);margin-top:1px}
    .ec-sticky-btn{flex:0 0 auto;border:none;border-radius:99px;background:#1F3D35;color:#F5F2EC;font-family:'Barlow Condensed',sans-serif;font-size:.84rem;font-weight:500;letter-spacing:.2em;text-transform:uppercase;padding:14px 26px;cursor:pointer}
    .ec-sticky-btn:disabled{opacity:.6}`;
  const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);

  const overlay = document.createElement('div'); overlay.id = 'ec-overlay';
  const drawer = document.createElement('aside'); drawer.id = 'ec-drawer';
  drawer.innerHTML = `<div class="ec-head"><h3>Cart</h3><button class="ec-x" aria-label="Close"><svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="display:block" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button></div>
    <div class="ec-gift" id="ec-gift" style="display:none">
      <div class="ec-gift-msg" id="ec-gift-msg"></div>
      <div class="ec-gift-track"><div class="ec-gift-fill" id="ec-gift-fill"></div></div>
    </div>
    <div class="ec-lines" id="ec-lines"></div>
    <div class="ec-foot" id="ec-foot" style="display:none">
      <button class="ec-code-toggle" id="ec-code-toggle" type="button">Have a code?</button>
      <div class="ec-code" id="ec-code-row" style="display:none">
        <input id="ec-code-input" type="text" placeholder="Discount code" autocomplete="off">
        <button id="ec-code-apply" type="button">Apply</button>
      </div>
      <div class="ec-code-msg" id="ec-code-msg"></div>
      <div id="ec-chips"></div>
      <div class="ec-sub"><span>Subtotal</span><span id="ec-sub"></span></div>
      <div id="ec-afterpay"></div>
      <div class="ec-row disc" id="ec-disc-row" style="display:none"><span>Discount</span><span id="ec-disc"></span></div>
      <div class="ec-total" id="ec-total-row" style="display:none"><span>Total</span><span id="ec-total"></span></div>
      <button class="ec-co" id="ec-co">Checkout</button>
      <p class="ec-assure"><svg class="ec-ic" width="1.15em" height="1.15em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>30 day free returns</p><p class="ec-duty">Import duties and taxes may apply on delivery</p></div>`;
  document.body.appendChild(overlay); document.body.appendChild(drawer);

  let _scrollY = 0;
  const lockPage = (on) => {
    if (on) {
      _scrollY = window.scrollY || window.pageYOffset || 0;
      /* compensate for the scrollbar so the page doesn't jump sideways on desktop */
      const sbw = window.innerWidth - document.documentElement.clientWidth;
      if (sbw > 0) document.body.style.paddingRight = sbw + 'px';
      document.body.style.position = 'fixed';
      document.body.style.top = -_scrollY + 'px';
      document.body.style.left = '0';
      document.body.style.right = '0';
      document.body.style.width = '100%';
    } else {
      document.body.style.paddingRight = '';
      document.body.style.position = '';
      document.body.style.top = '';
      document.body.style.left = '';
      document.body.style.right = '';
      document.body.style.width = '';
      window.scrollTo(0, _scrollY);
    }
  };
  const setBusy = (on) => drawer.classList.toggle('busy', !!on);
  /* adding no longer opens the cart: the basket count steps up with a small
     pulse, and a short note confirms it. Inside the open cart, nothing extra. */
  function addedNotice() {
    document.querySelectorAll('.nav-cart-count').forEach(function (b) {
      b.classList.remove('ec-bump'); void b.offsetWidth; b.classList.add('ec-bump');
    });
    if (drawer.classList.contains('open')) return;
    let t = document.getElementById('ec-added');
    if (!t) {
      t = document.createElement('button');
      t.id = 'ec-added'; t.type = 'button';
      t.innerHTML = 'Added to cart<span>View</span>';
      t.addEventListener('click', function () { t.classList.remove('on'); openDrawer(); });
      document.body.appendChild(t);
    }
    clearTimeout(t._h);
    requestAnimationFrame(function () { t.classList.add('on'); });
    t._h = setTimeout(function () { t.classList.remove('on'); }, 2600);
  }
  const openDrawer = (adding) => {
    overlay.classList.add('open'); drawer.classList.add('open'); lockPage(true);
    if (!current) {
      if (adding) {
        document.getElementById('ec-lines').innerHTML = '<div class="ec-empty">Adding to your cart\u2026</div>';
        document.getElementById('ec-foot').style.display = 'none';
        const g = document.getElementById('ec-gift'); if (g) g.style.display = 'none';
      } else render(null);
      return;
    }
    ga('view_cart', {
      currency: 'AUD',
      value: qualifyingSubtotal(current),
      items: gaItems(current)
    });
  };
  const closeDrawer = () => { overlay.classList.remove('open'); drawer.classList.remove('open'); lockPage(false); };
  // expose a global so the nav cart icon can open the cart (named distinctly to avoid the shop page's quick-view openDrawer)
  window.ecOpenCart = openDrawer;

  /* numeric Shopify variant id for a size, used by back in stock sign-ups */
  window.ecVariantId = async function (key, size, colourName) {
    try {
      const list = await resolveVariants(key);
      const v = list && pickVariant(list, size, colourName);
      return v ? String(v.id).split('/').pop() : null;
    } catch (e) { return null; }
  };
  overlay.addEventListener('click', closeDrawer);
  drawer.querySelector('.ec-x').addEventListener('click', closeDrawer);

  let current = null;
  /* ---------- gift reconciliation (auto add / remove, once per order) ---------- */
  async function reconcileGift(cart) {
    if (GIFT.enabled && cart && giftBlockedHere()) {
      const blocked = cart.lines.edges.find(({ node }) => isGiftLine(node));
      const cid = localStorage.getItem(CART_KEY);
      if (blocked && cid) { try { return await removeLine(cid, blocked.node.id); } catch (e) {} }
      return cart;
    }
    if (!GIFT.enabled || !cart || !giftProductGid()) return cart;
    const cartId = localStorage.getItem(CART_KEY);
    if (!cartId) return cart;
    try {
      const sub = paidSubtotal(cart);
      const giftLine = cart.lines.edges.find(({ node }) => isGiftLine(node));
      if (sub >= GIFT.threshold && giftDeclined()) {
        if (giftLine) return await removeLine(cartId, giftLine.node.id);
      } else if (sub >= GIFT.threshold) {
        const key = desiredGiftKey(cart);
        const wantGid = gid(PRODUCTS[key]);
        if (!giftLine) {
          const vid = await resolveGiftVariant(key);
          if (vid) return await addLine(cartId, { merchandiseId: vid, quantity: 1, attributes: [{ key: GIFT_ATTR, value: '1' }] });
        } else if (giftLine.node.merchandise.product.id !== wantGid) {
          // bundle presence changed: swap the gift for the right type
          const vid = await resolveGiftVariant(key);
          let c = await removeLine(cartId, giftLine.node.id);
          if (vid) c = await addLine(cartId, { merchandiseId: vid, quantity: 1, attributes: [{ key: GIFT_ATTR, value: '1' }] });
          return c;
        } else if (giftLine.node.quantity !== 1) {
          return await updateLine(cartId, giftLine.node.id, 1); // enforce single gift
        }
      } else if (giftLine) {
        return await removeLine(cartId, giftLine.node.id);
      }
    } catch (e) { /* gift add/remove failed (e.g. tote not on Headless) — fail soft */ }
    return cart;
  }

  /* ---------- Bundle reconcile ---------- */
  let bundleVariants = null;
  async function resolveBundleVariants() {
    if (bundleVariants) return bundleVariants;
    const d = await gql(
      `query($id:ID!){ product(id:$id){ variants(first:100){ edges{ node{
        id availableForSale selectedOptions{ name value } } } } } }`,
      { id: gid(BUNDLE.productId) });
    if (!d.product) { console.warn('[enduro-cart] bundle product not found / not published to Headless'); return null; }
    bundleVariants = d.product.variants.edges.map(({ node }) => {
      let shortSize = null, bandSize = null;
      node.selectedOptions.forEach(o => {
        if (o.name.toLowerCase().indexOf('micro short') > -1) shortSize = o.value.toLowerCase();
        else bandSize = o.value.toLowerCase();
      });
      return { id: node.id, available: node.availableForSale, shortSize: shortSize, bandSize: bandSize };
    });
    return bundleVariants;
  }

  async function reconcileBundle(cart) {
    if (!BUNDLE.enabled || !cart || !PRODUCTS[BUNDLE.partShort] || !PRODUCTS[BUNDLE.partBand]) return cart;
    try {
      const shortGid = gid(PRODUCTS[BUNDLE.partShort]);
      const bandGid  = gid(PRODUCTS[BUNDLE.partBand]);
      const shortLine = cart.lines.edges.find(({ node }) => node.merchandise.product.id === shortGid);
      const bandLine  = cart.lines.edges.find(({ node }) => node.merchandise.product.id === bandGid);
      if (!shortLine || !bandLine) return cart;
      const list = await resolveBundleVariants();
      if (!list) return cart;
      const sSize = (shortLine.node.merchandise.title || '').toLowerCase();
      const bSize = (bandLine.node.merchandise.title || '').toLowerCase();
      const v = list.find(x => x.shortSize === sSize && x.bandSize === bSize);
      if (!v || !v.available) {
        if (v && !v.available) console.warn('[enduro-cart] bundle variant unavailable (check inventory / continue-selling):', sSize, bSize);
        return cart;
      }
      const qty = Math.min(shortLine.node.quantity, bandLine.node.quantity);
      let c = cart;
      c = (shortLine.node.quantity - qty) > 0
        ? await updateLine(c.id, shortLine.node.id, shortLine.node.quantity - qty)
        : await removeLine(c.id, shortLine.node.id);
      c = (bandLine.node.quantity - qty) > 0
        ? await updateLine(c.id, bandLine.node.id, bandLine.node.quantity - qty)
        : await removeLine(c.id, bandLine.node.id);
      const exist = c.lines.edges.find(({ node }) => node.merchandise.id === v.id);
      c = exist
        ? await updateLine(c.id, exist.node.id, exist.node.quantity + qty)
        : await addLine(c.id, { merchandiseId: v.id, quantity: qty });
      // repeat in case other size combinations of the pair remain
      return await reconcileBundle(c);
    } catch (e) { return cart; /* fail soft: parts stay as separate lines */ }
  }

  /* reconcile gift state, then paint */
  /* keep one free-pair line at floor(paid pairs / 2), in the size most bought */
  async function reconcileSocks(cart) {
    if (!SOCK_OFFER.enabled || !cart || !PRODUCTS[SOCK_OFFER.key]) return cart;
    const cartId = localStorage.getItem(CART_KEY);
    if (!cartId) return cart;
    const sockGid = gid(PRODUCTS[SOCK_OFFER.key]);
    try {
      const sockLines = cart.lines.edges.map(e => e.node).filter(n => n.merchandise.product.id === sockGid);
      const paid = sockLines.filter(n => !isFreeSock(n) && !isSpendSock(n));
      const spendQty = sockLines.filter(isSpendSock).reduce((t, n) => t + n.quantity, 0);
      const free = sockLines.filter(n => isFreeSock(n));
      const paidQty = paid.reduce((t, n) => t + n.quantity, 0);
      const want = sockOfferOff ? 0 : Math.floor(paidQty / SOCK_OFFER.buy);
      let bySize = {}, pick = null;
      paid.forEach(n => {
        bySize[n.merchandise.id] = (bySize[n.merchandise.id] || 0) + n.quantity;
        if (!pick || bySize[n.merchandise.id] >= bySize[pick]) pick = n.merchandise.id;
      });
      let c = cart;
      if (want === 0) {
        for (const n of free) c = await removeLine(cartId, n.id);
        return c;
      }
      const keep = free.length === 1 && free[0].merchandise.id === pick ? free[0] : null;
      if (!keep) {
        for (const n of free) c = await removeLine(cartId, n.id);
        c = await addLine(cartId, { merchandiseId: pick, quantity: want, attributes: [{ key: SOCK_ATTR, value: '1' }] });
      } else if (keep.quantity !== want) {
        c = await updateLine(cartId, keep.id, want);
      }
      /* check Shopify actually made them free */
      const unit = parseFloat(paid[0].merchandise.price.amount);
      const disc = c.lines.edges.reduce((t, { node }) =>
        node.merchandise.product.id !== sockGid ? t :
          t + (node.discountAllocations || []).reduce((u, d) => u + parseFloat(d.discountedAmount.amount), 0), 0);
      if (disc < (want + spendQty) * unit - 0.01) {
        sockOfferOff = true;
        try { sessionStorage.setItem('ec_sock_off', '1'); } catch (e) {}
        for (const { node } of c.lines.edges.filter(({ node }) => isFreeSock(node))) c = await removeLine(cartId, node.id);
      }
      return c;
    } catch (e) { return cart; }   /* fail soft, like the gift */
  }

  /* put the affiliate's code on the cart once, and note them on the order */
  async function reconcileRef(cart) {
    const ref = getRef();
    if (!ref || !cart || !cart.totalQuantity) return cart;
    const cartId = localStorage.getItem(CART_KEY);
    if (!cartId || ref.done === cartId) return cart;
    try {
      let c = cart;
      const codes = (c.discountCodes || []).filter(x => x.applicable).map(x => x.code);
      /* a code the customer already entered themselves takes precedence */
      if (!codes.length) {
        c = await updateCodes(cartId, [ref.code]);
        const dc = (c.discountCodes || []).find(x => x.code.toUpperCase() === ref.code);
        if (!dc || !dc.applicable) c = await updateCodes(cartId, []);   /* not a live code: drop it quietly */
      }
      c = await updateAttrs(cartId, mergeAttrs(c, [{ key: 'Affiliate', value: ref.code }]));
      ref.done = cartId; setRef(ref);   /* once per cart, so a removed code stays removed */
      return c;
    } catch (e) { return cart; }
  }

  /* keep at most one free spend pair, only while the cart qualifies, and only
     if Shopify actually makes it free */
  async function reconcileSpendSock(cart) {
    if (!SPEND_SOCK.enabled || !cart || !PRODUCTS[SPEND_SOCK.key]) return cart;
    const cartId = localStorage.getItem(CART_KEY);
    if (!cartId) return cart;
    const mine = cart.lines.edges.map(e => e.node).filter(isSpendSock);
    if (!mine.length) return cart;
    let c = cart;
    try {
      if (spendSockOff || spendSockBlocked() || paidSubtotal(cart) < SPEND_SOCK.threshold) {
        for (const n of mine) c = await removeLine(cartId, n.id);
        return c;
      }
      for (const n of mine.slice(1)) c = await removeLine(cartId, n.id);
      if (mine[0].quantity !== 1) c = await updateLine(cartId, mine[0].id, 1);
      const sockGid = gid(PRODUCTS[SPEND_SOCK.key]);
      const sl = c.lines.edges.map(e => e.node).filter(n => n.merchandise.product.id === sockGid);
      const unit = parseFloat(sl[0].merchandise.price.amount);
      const freeQty = sl.filter(n => isFreeSock(n) || isSpendSock(n)).reduce((t, n) => t + n.quantity, 0);
      const disc = sl.reduce((t, n) => t + (n.discountAllocations || []).reduce((u, d) => u + parseFloat(d.discountedAmount.amount), 0), 0);
      if (disc < freeQty * unit - 0.01) {
        spendSockOff = true;
        try { sessionStorage.setItem('ec_spend_sock_off', '1'); } catch (e) {}
        for (const { node } of c.lines.edges.filter(({ node }) => isSpendSock(node))) c = await removeLine(cartId, node.id);
      }
      return c;
    } catch (e) { return cart; }
  }
  async function addSpendSock(size) {
    const cid = localStorage.getItem(CART_KEY);
    if (!cid) return;
    const list = await resolveVariants(SPEND_SOCK.key);
    const v = list && pickVariant(list.filter(x => x.priceNum > 0), size);
    if (!v || !v.available) { if (window.showToast) showToast('That size is sold out'); return; }
    setBusy(true);
    try { await refresh(await addLine(cid, { merchandiseId: v.id, quantity: 1, attributes: [{ key: SPEND_SOCK_ATTR, value: '1' }] })); }
    catch (e) {}
    finally { setBusy(false); }
  }
  /* the chooser: shows once the cart qualifies and no free pair is in it yet */
  function drawSpendSock(cart) {
    const lines = document.getElementById('ec-lines');
    const old = document.getElementById('ec-spend-sock'); if (old) old.remove();
    if (!SPEND_SOCK.enabled || spendSockOff || spendSockBlocked() || !lines || !cart || !cart.totalQuantity || !PRODUCTS[SPEND_SOCK.key]) return;
    if (cart.lines.edges.some(({ node }) => isSpendSock(node))) return;
    if (paidSubtotal(cart) < SPEND_SOCK.threshold) return;
    const el = document.createElement('div');
    el.id = 'ec-spend-sock'; el.className = 'ec-spend';
    el.innerHTML = '<span>You\u2019ve unlocked a free ' + SPEND_SOCK.label + '. Choose your size.</span>' +
      '<div class="ec-spend-sizes"><button type="button" data-size="M">M</button><button type="button" data-size="L">L</button></div>';
    resolveVariants(SPEND_SOCK.key).then(list => {
      if (!list) return;
      el.querySelectorAll('button').forEach(b => {
        const v = pickVariant(list.filter(x => x.priceNum > 0), b.dataset.size);
        if (!v || !v.available) { b.disabled = true; b.title = 'Sold out'; }
      });
    }).catch(() => {});
    el.querySelectorAll('button').forEach(b => b.addEventListener('click', () => addSpendSock(b.dataset.size)));
    lines.prepend(el);
  }

  async function refresh(cart) {
    const bundled = await reconcileBundle(cart);
    const socked0 = await reconcileSocks(bundled);
    const socked = await reconcileSpendSock(socked0);
    const gifted = await reconcileGift(socked);
    const updated = await reconcileRef(gifted);
    render(updated);
    return updated;
  }

  function updateGiftBar(cart) {
    const box = document.getElementById('ec-gift');
    if (!box) return;
    const giftOn = GIFT.enabled && !!giftProductGid();
    const shipOn = SHIPPING.enabled;
    const expOn = shipOn && EXPRESS.enabled && EXPRESS.threshold > SHIPPING.threshold;
    if (!giftOn && !shipOn) { box.style.display = 'none'; return; }
    const cur = (cart.cost.subtotalAmount && cart.cost.subtotalAmount.currencyCode) || 'AUD';
    const sub = paidSubtotal(cart);
    const giftDone = giftOn && sub >= GIFT.threshold;
    const shipDone = shipOn && sub >= SHIPPING.threshold;
    const expDone = expOn && sub >= EXPRESS.threshold;

    /* which two milestones the bar spans right now. stage one runs from the
       tote to free standard shipping; once standard is free it moves on to
       free express */
    let mid = null, end, labA = null, labB, doneA = false, doneB;
    if (expOn && shipDone) {
      mid = SHIPPING.threshold; end = EXPRESS.threshold;
      labA = 'Standard ' + money(SHIPPING.threshold, cur); doneA = true;
      labB = 'Express ' + money(EXPRESS.threshold, cur); doneB = expDone;
    } else if (shipOn) {
      end = SHIPPING.threshold;
      if (giftOn && GIFT.threshold < SHIPPING.threshold) {
        mid = GIFT.threshold; labA = 'Tote ' + money(GIFT.threshold, cur); doneA = giftDone;
      }
      labB = 'Free shipping ' + money(SHIPPING.threshold, cur); doneB = shipDone;
    } else {
      end = GIFT.threshold;
      labB = 'Tote ' + money(GIFT.threshold, cur); doneB = giftDone;
    }

    box.style.display = 'block';
    const fill = document.getElementById('ec-gift-fill');
    if (fill) fill.style.width = Math.max(0, Math.min(100, (sub / end) * 100)) + '%';
    const track = box.querySelector('.ec-gift-track');
    if (track) {
      let dot = document.getElementById('ec-gift-dot');
      let labs = document.getElementById('ec-gift-labels');
      if (mid !== null) {
        if (!dot) {
          dot = document.createElement('div');
          dot.id = 'ec-gift-dot'; dot.className = 'ec-gift-dot';
          track.appendChild(dot);
        }
        dot.style.left = ((mid / end) * 100) + '%';
        dot.classList.toggle('passed', sub >= mid);
        /* name each stage under the bar: the first under the first segment,
           the second at the end of the track */
        if (!labs) {
          labs = document.createElement('div');
          labs.id = 'ec-gift-labels'; labs.className = 'ec-gift-labels';
          labs.innerHTML = '<span id="ec-lab-gift" style="left:0"></span><span id="ec-lab-ship" style="right:0"></span>';
          track.parentNode.insertBefore(labs, track.nextSibling);
        }
        const la = document.getElementById('ec-lab-gift'), lb = document.getElementById('ec-lab-ship');
        la.textContent = labA; lb.textContent = labB;
        la.classList.toggle('done', doneA);
        lb.classList.toggle('done', doneB);
      } else {
        if (dot) dot.remove();
        if (labs) labs.remove();
      }
    }

    const check = '<svg class="ec-gift-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
    const msg = document.getElementById('ec-gift-msg');
    const amt = function (n) { return '<span class="amt">' + money(n, cur) + '</span>'; };
    const say = function (t) { msg.innerHTML = check + '<span>' + t + '</span>'; };
    box.classList.toggle('qualified', giftDone || shipDone);
    if (giftOn && !giftDone && (!shipOn || GIFT.threshold < SHIPPING.threshold)) {
      say('Spend ' + amt(GIFT.threshold - sub) + ' more to receive a complimentary ' + GIFT.label + '.');
    } else if (shipOn && !shipDone) {
      say((giftDone && !giftDeclined() ? GIFT.label + ' unlocked. ' : '') + 'Spend ' + amt(SHIPPING.threshold - sub) +
        ' more for ' + SHIPPING.label + '.');
    } else if (expOn && !expDone) {
      say('Free standard shipping unlocked. Spend ' + amt(EXPRESS.threshold - sub) + ' more for ' + EXPRESS.label + '.');
    } else if (shipOn && SPEND_SOCK.enabled && !spendSockOff && !spendSockBlocked() && sub < SPEND_SOCK.threshold) {
      say('Free express shipping unlocked. Spend ' + amt(SPEND_SOCK.threshold - sub) + ' more for a free ' + SPEND_SOCK.label + '.');
    } else if (shipOn) {
      const ship = expOn ? EXPRESS.label : SHIPPING.label;
      const sockDone = SPEND_SOCK.enabled && !spendSockOff && !spendSockBlocked() && sub >= SPEND_SOCK.threshold;
      const extras = [];
      if (giftDone && !giftDeclined()) extras.push('a complimentary ' + GIFT.label);
      if (sockDone) extras.push('a free pair of socks');
      say('You\u2019ve qualified for ' + ship + (extras.length ? (extras.length > 1 ? ', ' + extras[0] + ' and ' + extras[1] : ' and ' + extras[0]) : '') + '.');
    } else {
      say('You\u2019ve qualified for a complimentary ' + GIFT.label + '.');
    }
  }

  function render(cart) {
    current = cart;
    const link = document.getElementById('ec-link');
    if (link) link.textContent = 'Cart (' + (cart && cart.totalQuantity || 0) + ')';
    // update nav cart count badge(s) across the site
    const qty = (cart && cart.totalQuantity) || 0;
    document.querySelectorAll('.nav-cart-count').forEach(function(b){
      b.textContent = qty;
      b.style.display = qty > 0 ? 'flex' : 'flex';
    });
    const lines = document.getElementById('ec-lines');
    const foot = document.getElementById('ec-foot');
    if (!cart || cart.totalQuantity === 0) {
      lines.innerHTML = '<div class="ec-empty">Your cart is empty.' +
        (window.__ecEmptyExtra ? window.__ecEmptyExtra() : '') + '</div>'; foot.style.display = 'none';
      const gEmpty = document.getElementById('ec-gift'); if (gEmpty) gEmpty.style.display = 'none';
      return;
    }
    lines.innerHTML = cart.lines.edges.map(({ node }) => {
      const v = node.merchandise, img = v.product.featuredImage;
      const cur = v.price.currencyCode;
      const pic = img ? `<img src="${img.thumb || img.url}" alt="${(img.altText||'').replace(/"/g,'&quot;')}" loading="eager" decoding="async" onerror="if(this.dataset.r!=='1'&&this.src!=='${img.url}'){this.dataset.r='1';this.src='${img.url}'}else{this.replaceWith(Object.assign(document.createElement('div'),{className:'ph'}))}">` : '<div class="ph"></div>';
      /* name and details on the left; price and quantity in a right-hand column */
      const row = (info, right, removable) => removable
        ? `<div class="ec-line ec-sw"><button class="ec-del" type="button" data-line="${node.id}" tabindex="-1">Remove</button><div class="ec-slide">${pic}<div class="ec-info">${info}</div><div class="ec-right">${right}</div></div></div>`
        : `<div class="ec-line"><div class="ec-slide">${pic}<div class="ec-info">${info}</div><div class="ec-right">${right}</div></div></div>`;
      if (isGiftLine(node)) {
        return row(`<div class="t">${v.product.title}</div><div class="s">Gift</div><div class="ship">Ships with your order</div><button class="ec-rm ec-gift-no" type="button" data-line="${node.id}">No thanks</button>`,
          `<div class="p"><s>${money(GIFT.displayValue || v.price.amount, cur)}</s>${money(0, cur)}</div>`);
      }
      if (isSpendSock(node)) {
        return row(`<div class="t">${v.product.title}</div><div class="s">${v.title} &middot; Free over ${money(SPEND_SOCK.threshold, cur)}</div>${shipLine(v.product.id)}` +
            `<button class="ec-spend-change" type="button" data-line="${node.id}">Change size</button>`,
          `<div class="p"><s>${money(v.price.amount, cur)}</s>${money(0, cur)}</div>`);
      }
      if (isFreeSock(node)) {
        const n = node.quantity;
        return row(`<div class="t">${v.product.title}</div><div class="s">${v.title} &middot; ${n > 1 ? n + ' free pairs' : 'Free pair'}</div>${shipLine(v.product.id)}`,
          `<div class="p"><s>${money(parseFloat(v.price.amount) * n, cur)}</s>${money(0, cur)}</div>`);
      }
      /* paid socks next to free pairs show their own price; the free pairs carry the saving */
      const sockGidR = PRODUCTS[SOCK_OFFER.key] ? gid(PRODUCTS[SOCK_OFFER.key]) : null;
      const hasFreeSock = v.product.id === sockGidR && cart.lines.edges.some(e => isFreeSock(e.node) || isSpendSock(e.node));
      const sub = node.cost ? parseFloat(node.cost.subtotalAmount.amount) : v.price.amount * node.quantity;
      const tot = hasFreeSock ? sub : (node.cost ? parseFloat(node.cost.totalAmount.amount) : sub);
      const price = tot < sub ? '<s>' + money(sub, cur) + '</s>' + money(tot, cur) : money(sub, cur);
      return row(`<div class="t">${v.product.title}</div><div class="s">${v.title}</div>${shipLine(v.product.id, node)}` +
          (tot < sub ? '<span class="dtag">Discount applied</span>' : ''),
        `<div class="p">${price}</div>
        <div class="ec-qty">
          <button data-line="${node.id}" data-qty="${node.quantity - 1}" aria-label="Remove one"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/></svg></button>
          <span>${node.quantity}</span>
          <button data-line="${node.id}" data-qty="${node.quantity + 1}" aria-label="Add one"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M12 5v14"/></svg></button>
        </div>`, true);
    }).join('');
    if (GIFT.enabled && giftDeclined() && paidSubtotal(cart) >= GIFT.threshold && !cart.lines.edges.some(({ node }) => isGiftLine(node))) {
      lines.insertAdjacentHTML('beforeend', '<div class="ec-gift-back">Complimentary ' + GIFT.label + ' removed. <button class="ec-rm" type="button" id="ec-gift-yes">Add it back</button></div>');
    }
    const footCur = (cart.cost.subtotalAmount && cart.cost.subtotalAmount.currencyCode) || 'AUD';
    document.getElementById('ec-sub').textContent = money(qualifyingSubtotal(cart), footCur);
    updateAfterpay(cart);
    /* discount + total rows (shown only when a discount is active) */
    let savings = 0;
    cart.lines.edges.forEach(({ node }) => {
      if (isGiftLine(node)) return; // gift is presented as Complimentary, not as a discount
      (node.discountAllocations || []).forEach(d => { savings += parseFloat(d.discountedAmount.amount); });
    });
    /* free pairs are shown as Complimentary too, wherever Shopify allocated the saving */
    cart.lines.edges.forEach(({ node }) => {
      if (isFreeSock(node) || isSpendSock(node)) savings -= parseFloat(node.merchandise.price.amount) * node.quantity;
    });
    savings = Math.max(0, savings);
    (cart.discountAllocations || []).forEach(d => { savings += parseFloat(d.discountedAmount.amount); });
    const discRow = document.getElementById('ec-disc-row');
    const totalRow = document.getElementById('ec-total-row');
    if (savings > 0 && cart.cost.totalAmount) {
      let total = parseFloat(cart.cost.totalAmount.amount);
      const gl = cart.lines.edges.find(({ node }) => isGiftLine(node));
      if (gl && gl.node.cost) {
        const giftPaid = parseFloat(gl.node.cost.totalAmount.amount);
        if (giftPaid > 0) total -= giftPaid; // gift is complimentary; keep drawer consistent
      }
      document.getElementById('ec-disc').textContent = '\u2212' + money(savings, footCur);
      document.getElementById('ec-total').textContent = money(total, footCur);
      discRow.style.display = 'flex';
      totalRow.style.display = 'flex';
    } else {
      discRow.style.display = 'none';
      totalRow.style.display = 'none';
    }
    /* discount code chips */
    const chips = document.getElementById('ec-chips');
    const appliedCodes = (cart.discountCodes || []).filter(c => c.applicable);
    chips.innerHTML = appliedCodes.map(c =>
      '<span class="ec-chip">' + c.code + '<button data-code="' + c.code + '" aria-label="Remove discount code"><svg width="0.85em" height="0.85em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="display:block" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button></span>'
    ).join('');
    chips.querySelectorAll('button').forEach(b => b.addEventListener('click', async () => {
      const cid = localStorage.getItem(CART_KEY);
      const remain = appliedCodes.filter(c => c.code !== b.dataset.code).map(c => c.code);
      try {
        document.getElementById('ec-code-msg').textContent = '';
        render(await updateCodes(cid, remain));
      } catch (e) {}
    }));
    /* the code field stays tucked away until asked for */
    document.getElementById('ec-code-row').style.display = (!appliedCodes.length && codeOpen) ? 'flex' : 'none';
    document.getElementById('ec-code-toggle').style.display = (!appliedCodes.length && !codeOpen) ? 'block' : 'none';
    foot.style.display = 'block';
    /* the total they will pay for their items, on the button itself */
    (function () {
      let t = cart.cost.totalAmount ? parseFloat(cart.cost.totalAmount.amount) : qualifyingSubtotal(cart);
      const gl = cart.lines.edges.find(({ node }) => isGiftLine(node));
      if (gl && gl.node.cost) t -= Math.max(0, parseFloat(gl.node.cost.totalAmount.amount));
      document.getElementById('ec-co').textContent = 'Checkout \u00b7 ' + money(Math.max(0, t), footCur);
    })();
    updateGiftBar(cart);
    drawSpendSock(cart);
    lines.querySelectorAll('.ec-spend-change').forEach(b => b.addEventListener('click', async () => {
      const cid = localStorage.getItem(CART_KEY);
      b.disabled = true; setBusy(true);
      try { await refresh(await removeLine(cid, b.dataset.line)); } catch (e) {}
      finally { setBusy(false); }
    }));
    lines.querySelectorAll('.ec-gift-no').forEach(b => b.addEventListener('click', async () => {
      const cid = localStorage.getItem(CART_KEY);
      setGiftDeclined(true); b.disabled = true; setBusy(true);
      try { await refresh(await removeLine(cid, b.dataset.line)); } catch (e) {}
      finally { setBusy(false); }
    }));
    const yes = document.getElementById('ec-gift-yes');
    if (yes) yes.addEventListener('click', async () => {
      setGiftDeclined(false); yes.disabled = true; setBusy(true);
      try { await refresh(await reconcileGift(current)); } catch (e) {}
      finally { setBusy(false); }
    });
    lines.querySelectorAll('.ec-del').forEach(b => b.addEventListener('click', async () => {
      const cid = localStorage.getItem(CART_KEY);
      b.disabled = true; setBusy(true);
      try { await refresh(await removeLine(cid, b.dataset.line)); } catch (e) {}
      finally { setBusy(false); }
    }));
    lines.querySelectorAll('.ec-qty button').forEach(b => b.addEventListener('click', async () => {
      const lineId = b.dataset.line, qty = parseInt(b.dataset.qty);
      const cid = localStorage.getItem(CART_KEY);
      try {
        if (qty < 1) { await refresh(await removeLine(cid, lineId)); }
        else { await refresh(await updateLine(cid, lineId, qty)); }
      } catch (e) {}
    }));
  }

  /* ---------- swipe a cart line left to reveal Remove (touch screens) ---------- */
  (function () {
    const lines = document.getElementById('ec-lines');
    const W = 88 + 16;   /* panel width plus a clear gap */
    let row = null, x0 = 0, y0 = 0, base = 0, dx = 0, mode = null;
    const slideOf = r => r.querySelector('.ec-slide');
    const closeAll = (except) => lines.querySelectorAll('.ec-sw.open').forEach(r => {
      if (r === except) return; r.classList.remove('open'); slideOf(r).style.transform = '';
    });
    lines.addEventListener('touchstart', e => {
      const r = e.target.closest('.ec-sw');
      if (!r || e.target.closest('.ec-del')) { if (!r) closeAll(); return; }
      row = r; mode = null; dx = 0;
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
      base = r.classList.contains('open') ? -W : 0;
    }, { passive: true });
    lines.addEventListener('touchmove', e => {
      if (!row) return;
      const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
      if (!mode) {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
        mode = Math.abs(mx) > Math.abs(my) ? 'h' : 'v';   /* vertical stays a scroll */
        if (mode === 'h') { closeAll(row); row.classList.add('dragging'); }
      }
      if (mode !== 'h') return;
      dx = Math.max(-W - 24, Math.min(0, base + mx));
      slideOf(row).style.transform = 'translateX(' + dx + 'px)';
    }, { passive: true });
    lines.addEventListener('touchend', () => {
      if (!row) return;
      if (mode === 'h') {
        row.classList.remove('dragging');
        const open = dx < -W / 2;
        row.classList.toggle('open', open);
        slideOf(row).style.transform = open ? 'translateX(' + (-W) + 'px)' : '';
      } else if (!mode && row.classList.contains('open')) {
        /* a tap on an open row closes it, and does nothing else */
        row.classList.remove('open'); slideOf(row).style.transform = '';
        swallow = true; setTimeout(() => { swallow = false; }, 400);
      }
      row = null; mode = null;
    });
    let swallow = false;
    lines.addEventListener('click', e => {
      if (swallow) { e.preventDefault(); e.stopPropagation(); swallow = false; }
    }, true);
  })();

  /* ---------- discount codes ---------- */
  var codeOpen = false;
  document.getElementById('ec-code-toggle').addEventListener('click', () => {
    codeOpen = true;
    document.getElementById('ec-code-toggle').style.display = 'none';
    document.getElementById('ec-code-row').style.display = 'flex';
    document.getElementById('ec-code-input').focus();
  });
  async function applyCode() {
    const input = document.getElementById('ec-code-input');
    const msg = document.getElementById('ec-code-msg');
    const btn = document.getElementById('ec-code-apply');
    const code = input.value.trim();
    const cartId = localStorage.getItem(CART_KEY);
    if (!code || !cartId || !current) return;
    btn.disabled = true; msg.textContent = '';
    try {
      let cart = await updateCodes(cartId, [code]);
      const dc = (cart.discountCodes || []).find(c => c.code.toLowerCase() === code.toLowerCase());
      if (!dc || !dc.applicable) {
        cart = await updateCodes(cartId, []);
        msg.textContent = 'That code isn\u2019t valid or doesn\u2019t apply to this cart.';
      } else {
        input.value = '';
        codeOpen = false;
      }
      render(cart);
    } catch (e) {
      msg.textContent = 'Something went wrong. Please try again.';
    } finally { btn.disabled = false; }
  }
  document.getElementById('ec-code-apply').addEventListener('click', applyCode);
  document.getElementById('ec-code-input').addEventListener('keydown', function(e){ if (e.key === 'Enter') { e.preventDefault(); applyCode(); } });

  document.getElementById('ec-co').addEventListener('click', () => {
    if (!current) return;
    const items = current.lines.edges.map(({ node }) => {
      const v = node.merchandise;
      return { ProductName: v.product.title, ProductID: v.id, Quantity: node.quantity, ItemPrice: parseFloat(v.price.amount) };
    });
    ga('begin_checkout', {
      currency: (current && current.cost && current.cost.subtotalAmount && current.cost.subtotalAmount.currencyCode) || 'AUD',
      value: qualifyingSubtotal(current),
      items: gaItems(current)
    });
    klTrack('Started Checkout', {
      $value: parseFloat(current.cost.subtotalAmount.amount),
      ItemNames: items.map(i => i.ProductName),
      Items: items
    });
    /* save the traffic source onto the order, then go to checkout (never wait more than 1.5s) */
    const go = (c) => { window.location.href = window.enduroSource ? window.enduroSource.decorate(c.checkoutUrl) : c.checkoutUrl; };
    const cartId = localStorage.getItem(CART_KEY);
    const srcAttrs = (window.enduroSource && window.enduroSource.attrs ? window.enduroSource.attrs() : [])
      .concat((function () { try { return journeyAttrs(); } catch (e) { return []; } })());
    if (!cartId || !srcAttrs.length) return go(current);
    let left = false;
    const leave = () => { if (!left) { left = true; go(current); } };
    const timer = setTimeout(leave, 1500);
    updateAttrs(cartId, mergeAttrs(current, srcAttrs))
      .then(c => { if (c) current = c; })
      .catch(() => {})
      .finally(() => { clearTimeout(timer); leave(); });
  });

  const navList = document.querySelector('.nav-links');
  if (navList) {
    const li = document.createElement('li');
    li.innerHTML = '<a id="ec-link">Cart (0)</a>';
    li.querySelector('a').addEventListener('click', openDrawer);
    navList.appendChild(li);
  }

  /* ---------- size state for quick add: 'in', 'preorder' or 'soldout' ---------- */
  window.ecVariantState = async function (key, size, colourName) {
    try {
      const list = await resolveVariants(key);
      const sellable = list ? list.filter(x => !(x.priceNum === 0)) : list;
      const v = sellable && (sellable.length === 1 ? sellable[0] : pickVariant(sellable, size, colourName || null));
      if (!v) return null;
      return { state: !v.available ? 'soldout' : (v.preorder ? 'preorder' : 'in'), note: preNote(key) };
    } catch (e) { return null; }
  };

  /* ---------- quick add from a product card (shop page) ---------- */
  window.ecQuickAdd = async function (key, size, colourName) {
    if (!PRODUCTS[key] || !/^\d+$/.test(PRODUCTS[key])) {
      if (window.showToast) showToast('That option isn\u2019t available yet');
      return false;
    }
    try {
      const list = await resolveVariants(key);
      const sellable = list ? list.filter(x => !(x.priceNum === 0)) : list;
      const v = (sellable && sellable.length === 1)
        ? sellable[0]
        : (sellable && pickVariant(sellable, size, colourName || null));
      if (!v) { if (window.showToast) showToast('That option isn\u2019t available'); return false; }
      const cart = await addToCartFlow(v.id, preAttrs(key, v));
      render(cart);
      addedNotice();
      refresh(cart).catch(() => {});
      const justAdded = cart.lines.edges.find(({ node }) => node.merchandise.id === v.id);
      const m = justAdded && justAdded.merchandise;
      if (window.adTrack) window.adTrack('add_to_cart', {
        key: key,
        name: m ? m.product.title : key,
        value: m ? parseFloat(m.price.amount) : undefined,
        currency: m && m.price.currencyCode ? m.price.currencyCode : 'AUD'
      });
      klTrack('Added to Cart', {
        $value: parseFloat(cart.cost.subtotalAmount.amount),
        AddedItemProductName: m ? m.product.title : key,
        AddedItemProductID: key,
        AddedItemQuantity: 1,
        AddedItemSize: size || undefined,
        AddedItemImageURL: m && m.product.featuredImage ? m.product.featuredImage.url : undefined,
        CheckoutURL: cart.checkoutUrl,
        ItemNames: cart.lines.edges.map(({ node }) => node.merchandise.product.title),
        Items: cart.lines.edges.map(({ node }) => {
          const mm = node.merchandise;
          return {
            ProductID: mm.product.title,
            ProductName: mm.product.title,
            Quantity: node.quantity,
            ItemPrice: parseFloat(mm.price.amount),
            RowTotal: parseFloat(mm.price.amount) * node.quantity,
            ImageURL: mm.product.featuredImage ? mm.product.featuredImage.url : undefined
          };
        })
      });
      ga('add_to_cart', {
        currency: (cart && cart.cost && cart.cost.subtotalAmount && cart.cost.subtotalAmount.currencyCode) || 'AUD',
        value: Number(cart && cart.cost && cart.cost.subtotalAmount && cart.cost.subtotalAmount.amount) || 0,
        items: gaItems(cart)
      });
      return true;
    } catch (e) {
      setBusy(false); render(current);   /* put the drawer back as it was */
      if (window.showToast) showToast('Something went wrong. Please try again.');
      return false;
    }
  };

  /* ---------- override addToCart() ---------- */
  const _origAddToCart = window.addToCart;
  window.addToCart = async function () {
    const sizeEl = document.querySelector('.size-btn.active');
    if (!sizeEl) { if (window.showToast) showToast('Please select a size'); return; }
    const size = sizeEl.textContent.trim();
    const key = (typeof PAGE !== 'undefined' && PAGE.key) || '';

    if (!PRODUCTS[key] || !/^\d+$/.test(PRODUCTS[key])) {
      if (typeof _origAddToCart === 'function') return _origAddToCart();
      if (window.showToast) showToast('That size isn\u2019t available yet'); return;
    }

    const btn = document.querySelector('.atc'); const label = btn && btn.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'Adding\u2026'; }
    try {
      const list = await resolveVariants(key);
      const colorEl = document.getElementById('sel-colour');
      const colorName = colorEl ? colorEl.textContent.trim() : null;
      const sellable = list ? list.filter(x => !(x.priceNum === 0)) : list; // $0 variants are gift-only
      const v = (sellable && sellable.length === 1) ? sellable[0] : (sellable && pickVariant(sellable, size, colorName));
      if (!v) { if (window.showToast) showToast('That option isn\u2019t available'); return; }
      const cart = await addToCartFlow(v.id, preAttrs(key, v));
      render(cart);
      addedNotice();
      if (btn) btn.dataset.ok = '1';
      refresh(cart).catch(() => {});
      const pageUrl = window.location.href.split('?')[0];
      const justAdded = cart.lines.edges.find(({ node }) => node.merchandise.id === v.id);
      const m = justAdded && justAdded.merchandise;
      const addedImg = m && m.product.featuredImage ? m.product.featuredImage.url : undefined;
      if (window.adTrack) window.adTrack('add_to_cart', {
        key: key,
        name: m ? m.product.title : key,
        value: m ? parseFloat(m.price.amount) : undefined,
        currency: m && m.price.currencyCode ? m.price.currencyCode : 'AUD'
      });
      klTrack('Added to Cart', {
        $value: parseFloat(cart.cost.subtotalAmount.amount),
        AddedItemProductName: m ? m.product.title : ((typeof PAGE !== 'undefined' && PAGE.klName) || key),
        AddedItemProductID: key,
        AddedItemSize: size,
        AddedItemImageURL: addedImg,
        AddedItemURL: pageUrl,
        CheckoutURL: cart.checkoutUrl,
        ItemNames: cart.lines.edges.map(({ node }) => node.merchandise.product.title),
        Items: cart.lines.edges.map(({ node }) => {
          const mm = node.merchandise;
          return {
            ProductID: mm.product.title,
            ProductName: mm.product.title,
            Quantity: node.quantity,
            ItemPrice: parseFloat(mm.price.amount),
            RowTotal: parseFloat(mm.price.amount) * node.quantity,
            ProductURL: pageUrl,
            ImageURL: mm.product.featuredImage ? mm.product.featuredImage.url : undefined
          };
        })
      });
      ga('add_to_cart', {
        currency: (cart && cart.cost && cart.cost.subtotalAmount && cart.cost.subtotalAmount.currencyCode) || 'AUD',
        value: Number(cart && cart.cost && cart.cost.subtotalAmount && cart.cost.subtotalAmount.amount) || 0,
        items: gaItems(cart)
      });
    } catch (e) {
      setBusy(false); render(current);   /* put the drawer back as it was */
      if (window.showToast) showToast('Something went wrong. Please try again.');
    } finally {
      if (btn) {
        btn.disabled = false;
        if (btn.dataset.ok === '1') {
          delete btn.dataset.ok;
          btn.textContent = 'Added';
          setTimeout(function () { btn.textContent = label; }, 1400);
        } else btn.textContent = label;
      }
    }
  };

  /* product name from the H1, excluding the fabric/weight suffix */
  function productName(fallback) {
    const el = document.querySelector('.p-name');
    if (!el) return fallback || '';
    const c = el.cloneNode(true);
    const meta = c.querySelector('.p-meta');
    if (meta) meta.remove();
    return c.textContent.replace(/\s+/g, ' ').trim() || (fallback || '');
  }

  /* ---------- Sticky mobile add-to-cart (product pages only) ---------- */
  (function () {
    const mainBtn = document.querySelector('.atc');
    if (!mainBtn || !('IntersectionObserver' in window)) return;
    const priceEl = document.querySelector('.p-price');
    /* read the price live, without the AUD hint, so the bar follows local pricing */
    const priceNow = function () {
      if (!priceEl) return '';
      const c = priceEl.cloneNode(true);
      c.querySelectorAll('.aud-note').forEach(function (n) { n.remove(); });
      return c.textContent.trim();
    };
    const sizeNow = function () {
      const s = document.querySelector('.size-btn.active');
      return s ? ' \u00B7 Size ' + s.textContent.trim() : '';
    };
    const priceTxt = priceNow();
    const bar = document.createElement('div'); bar.id = 'ec-sticky';
    bar.innerHTML = '<div class="ec-sticky-info">' +
      '<div class="ec-sticky-name">' + productName('Add to cart') + '</div>' +
      '<div class="ec-sticky-sub" id="ec-sticky-sub">' + priceTxt + '</div></div>' +
      '<button class="ec-sticky-btn" id="ec-sticky-btn">' + (mainBtn.textContent.trim() || 'Add to cart') + '</button>';
    document.body.appendChild(bar);
    const btn = document.getElementById('ec-sticky-btn');
    btn.addEventListener('click', function () {
      if (mainBtn.disabled) return;
      if (!document.querySelector('.size-btn.active')) {
        const row = document.getElementById('size-row');
        if (row) row.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (window.showToast) showToast('Please select a size');
        return;
      }
      window.addToCart();
    });
    /* reflect the chosen size next to the price */
    document.addEventListener('click', function (e) {
      if (!e.target.closest || !e.target.closest('.size-btn')) return;
      setTimeout(function () {
        const sub = document.getElementById('ec-sticky-sub');
        if (sub) sub.textContent = priceNow() + sizeNow();
      }, 0);
    });
    /* when local prices land, the bar follows. writes go to the bar, never to
       the price element being observed */
    if (priceEl) new MutationObserver(function () {
      const sub = document.getElementById('ec-sticky-sub');
      const t = priceNow() + sizeNow();
      if (sub && sub.textContent !== t) sub.textContent = t;
    }).observe(priceEl, { childList: true, characterData: true, subtree: true });
    /* mirror the main button's label and busy state */
    new MutationObserver(function () {
      btn.disabled = mainBtn.disabled;
      const t = mainBtn.textContent.trim();
      if (t && btn.textContent !== t) btn.textContent = t;
    }).observe(mainBtn, { attributes: true, childList: true, characterData: true, subtree: true });
    /* show whenever the panel button is out of view, and step aside once the
       footer arrives so its links (Privacy, Terms) can be reached */
    let btnVisible = true, footVisible = false;
    const sync = function () { bar.classList.toggle('show', !btnVisible && !footVisible); };
    const io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.target === mainBtn) btnVisible = e.isIntersecting;
        else footVisible = e.isIntersecting;
      });
      sync();
    }, { threshold: 0 });
    io.observe(mainBtn);
    const foot = document.querySelector('footer');
    if (foot) io.observe(foot);
  })();

  /* ============================================================
     UX enhancements (site-wide, injected — no page markup edits)
     1. Page fade transitions    2. Product gallery zoom
     3. Related-section reveal   4. Recently viewed strip
     5. Fit finder modal         6. Shop conditions selector
     ============================================================ */
  (function () {
    const REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const uxCss = `
      #ec-fade{position:fixed;inset:0;background:#F5F2EC;opacity:0;pointer-events:none;transition:opacity .18s ease;z-index:9999}
      #ec-fade.on{opacity:1;pointer-events:auto}
      #g-main.ec-zoomable #g-img{cursor:zoom-in}
      #g-main.ec-zoomed #g-img{cursor:zoom-out}
      #g-main #g-img{transition:transform .3s ease}
      #g-main.ec-zoomed #g-img{transition:transform .25s ease}
      .ec-rev{opacity:0;transform:translateY(24px);transition:opacity .7s ease,transform .7s cubic-bezier(.2,.7,.2,1)}
      .ec-rev.in{opacity:1;transform:none}
      #ec-recent{max-width:1380px;margin:0 auto;padding:0 32px clamp(72px,10vh,120px)}
      #ec-recent h2{font-family:'Cormorant Garamond',serif;font-weight:500;font-size:clamp(1.9rem,4vw,3rem);letter-spacing:-0.01em;margin-bottom:28px;color:#0E1512}
      #ec-recent h2 .em{font-style:italic;color:#1F3D35}
      @media(max-width:760px){#ec-recent{padding-left:20px;padding-right:20px}}
      #ec-fit-btn{margin-left:14px}
      #ec-fit-ov{position:fixed;inset:0;background:rgba(14,21,18,.45);opacity:0;pointer-events:none;transition:opacity .3s;z-index:600;display:flex;align-items:center;justify-content:center;padding:20px}
      #ec-fit-ov.open{opacity:1;pointer-events:auto}
      #ec-fit{background:#F5F2EC;border-radius:4px;max-width:380px;width:100%;padding:30px 28px;font-family:'DM Sans',sans-serif;transform:translateY(14px);transition:transform .3s cubic-bezier(.2,.7,.2,1)}
      #ec-fit-ov.open #ec-fit{transform:none}
      #ec-fit h3{font-family:'Cormorant Garamond',serif;font-weight:600;font-size:1.5rem;color:#0E1512;margin:0 0 4px}
      #ec-fit .sub{font-size:.84rem;color:rgba(14,21,18,.6);margin:0 0 18px}
      .ec-fit-row{display:flex;gap:10px;margin-bottom:12px}
      .ec-fit-field{flex:1}
      .ec-fit-field label{display:block;font-family:'Barlow Condensed',sans-serif;font-size:.72rem;letter-spacing:.16em;text-transform:uppercase;color:rgba(14,21,18,.55);margin-bottom:6px}
      .ec-fit-field input,.ec-fit-field select{width:100%;border:1px solid rgba(14,21,18,.18);border-radius:99px;padding:11px 16px;font-family:'DM Sans',sans-serif;font-size:.9rem;background:#fff;outline:none;box-sizing:border-box;-webkit-appearance:none;appearance:none}.ec-fit-field select{background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%230E1512' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 12px center;background-size:20px;padding-right:38px}
      .ec-fit-field input:focus{border-color:#1F3D35}
      #ec-fit-go{display:block;width:100%;border:none;border-radius:99px;background:#1F3D35;color:#F5F2EC;font-family:'Barlow Condensed',sans-serif;font-size:.84rem;letter-spacing:.2em;text-transform:uppercase;padding:14px;cursor:pointer;margin-top:4px}
      #ec-fit-res{font-size:.95rem;color:#0E1512;margin:16px 0 0;min-height:1.2em}
      #ec-fit-res .sz{font-weight:600}
      #ec-fit-sel{display:none;width:100%;border:1px solid #1F3D35;border-radius:99px;background:transparent;color:#1F3D35;font-family:'Barlow Condensed',sans-serif;font-size:.8rem;letter-spacing:.18em;text-transform:uppercase;padding:12px;cursor:pointer;margin-top:12px}
      #ec-fit .note{font-size:.76rem;color:rgba(14,21,18,.5);margin:14px 0 0}
      #ec-fit-x{float:right;background:none;border:none;font-size:1.3rem;color:#0E1512;line-height:1;cursor:pointer;padding:0}`;
    const st = document.createElement('style'); st.textContent = uxCss; document.head.appendChild(st);

    /* ---------- 1. page fade transitions ---------- */
    if (!REDUCED) {
      const ov = document.createElement('div'); ov.id = 'ec-fade';
      document.body.appendChild(ov);
      document.addEventListener('click', function (e) {
        const a = e.target.closest && e.target.closest('a[href]');
        if (!a) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.defaultPrevented) return;
        if (a.target && a.target !== '_self') return;
        if (a.hasAttribute('download')) return;
        const href = a.getAttribute('href');
        if (!href || href.charAt(0) === '#' || href.indexOf('mailto:') === 0 || href.indexOf('tel:') === 0) return;
        let url; try { url = new URL(href, location.href); } catch (err) { return; }
        if (url.origin !== location.origin) return;
        if (url.pathname === location.pathname && url.hash) return;
        e.preventDefault();
        ov.classList.add('on');
        setTimeout(function () { location.href = url.href; }, 190);
      });
      window.addEventListener('pageshow', function () { ov.classList.remove('on'); });
    }

    /* ---------- 2. product gallery zoom ---------- */
    (function () {
      const wrap = document.getElementById('g-main');
      const img = document.getElementById('g-img');
      if (!wrap || !img) return;
      wrap.classList.add('ec-zoomable');
      let zoomed = false;
      const Z = 2.2;
      function setOrigin(x, y) {
        const r = wrap.getBoundingClientRect();
        const px = Math.max(0, Math.min(100, (x - r.left) / r.width * 100));
        const py = Math.max(0, Math.min(100, (y - r.top) / r.height * 100));
        img.style.transformOrigin = px + '% ' + py + '%';
      }
      function zoomOff() {
        if (!zoomed) return;
        zoomed = false; wrap.classList.remove('ec-zoomed'); img.style.transform = '';
      }
      img.addEventListener('click', function (e) {
        if (zoomed) { zoomOff(); return; }
        zoomed = true; wrap.classList.add('ec-zoomed');
        setOrigin(e.clientX, e.clientY);
        img.style.transform = 'scale(' + Z + ')';
      });
      wrap.addEventListener('mousemove', function (e) { if (zoomed) setOrigin(e.clientX, e.clientY); });
      wrap.addEventListener('touchmove', function (e) {
        if (zoomed) { setOrigin(e.touches[0].clientX, e.touches[0].clientY); e.preventDefault(); }
      }, { passive: false });
      /* while zoomed, swallow touchend before the gallery swipe handler sees it */
      document.addEventListener('touchend', function (e) { if (zoomed) e.stopPropagation(); }, true);
      /* leaving the image (nav arrows / colour change) exits zoom */
      new MutationObserver(zoomOff).observe(img, { attributes: true, attributeFilter: ['src'] });
    })();

    /* ---------- 4. recently viewed (built before reveal so it animates too) ---------- */
    (function () {
      const KEY = 'enduro_recent';
      let list = [];
      try { list = JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) {}
      if (typeof PAGE === 'undefined' || !PAGE.key || !document.querySelector('.atc')) return;
      const priceEl = document.querySelector('.p-price');
      const gimg = document.getElementById('g-img');
      const entry = {
        key: PAGE.key,
        name: productName(PAGE.klName || ''),
        price: priceEl ? priceEl.textContent.trim() : '',
        img: gimg ? new URL(gimg.getAttribute('src'), location.href).href : '',
        url: location.pathname
      };
      list = [entry].concat(list.filter(function (i) { return i.key !== entry.key; })).slice(0, 9);
      try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) {}
      const others = list.filter(function (i) { return i.key !== PAGE.key && i.img; }).slice(0, 3);
      const rel = document.getElementById('related');
      if (!others.length || !rel) return;
      const sec = document.createElement('section');
      sec.id = 'ec-recent'; sec.setAttribute('aria-label', 'Recently viewed');
      sec.innerHTML = '<h2>Recently <span class="em">viewed.</span></h2><div class="rel-grid">' +
        others.map(function (i) {
          return '<a class="rel-card" href="' + i.url + '"><div class="rel-img"><img src="' + i.img +
            '" alt="' + i.name + '" loading="lazy"></div><div class="rel-info"><div><div class="rel-name">' +
            i.name + '</div></div><span class="rel-price">' + i.price + '</span></div></a>';
        }).join('') + '</div>';
      rel.after(sec);
    })();

    /* ---------- 3. reveal below-the-fold cards on product pages ---------- */
    if (!REDUCED && 'IntersectionObserver' in window) {
      const targets = document.querySelectorAll('#related h2, #related .rel-card, #ec-recent h2, #ec-recent .rel-card');
      if (targets.length) {
        const io = new IntersectionObserver(function (entries) {
          entries.forEach(function (en) {
            if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
          });
        }, { threshold: 0.12 });
        targets.forEach(function (t, i) {
          t.classList.add('ec-rev');
          t.style.transitionDelay = (i % 4) * 70 + 'ms';
          io.observe(t);
        });
      }
    }

    /* ---------- 5. fit finder modal ---------- */
    (function () {
      const guideBtn = document.querySelector('.size-guide');
      const sizeBtns = document.querySelectorAll('.size-btn');
      if (!guideBtn || !sizeBtns.length) return;
      const ORDER = ['XS', 'S', 'M', 'L', 'XL'];
      /* socks are sized off the foot, so the finder asks for a shoe size.
         Ranges mirror the Size & Fit panel: M US 5-8, L US 9-12. */
      const FOOTWEAR = { 'merino-long-run-sock': [
        { size: 'M', us: [5, 8] },
        { size: 'L', us: [9, 12] }
      ] };
      const shoe = FOOTWEAR[(PAGE && PAGE.key) || ''];
      const btn = document.createElement('button');
      btn.className = 'size-guide'; btn.id = 'ec-fit-btn'; btn.type = 'button';
      btn.textContent = 'Find my size';
      guideBtn.after(btn);
      const ov = document.createElement('div'); ov.id = 'ec-fit-ov';
      ov.innerHTML = '<div id="ec-fit" role="dialog" aria-label="Find your size">' +
        '<button id="ec-fit-x" aria-label="Close"><svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="display:block" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>' +
        '<h3>Find your size</h3>' +
        (shoe
          ? '<p class="sub">Enter your usual shoe size.</p>' +
            '<div class="ec-fit-row">' +
            '<div class="ec-fit-field"><label for="ec-fit-region">Region</label>' +
            '<select id="ec-fit-region"><option value="us">US</option><option value="au">AU / UK</option><option value="eu">EU</option></select></div>' +
            '<div class="ec-fit-field"><label for="ec-fit-shoe">Shoe size</label><input id="ec-fit-shoe" type="number" inputmode="decimal" step="0.5" min="1" max="50" placeholder="9"></div></div>'
          : '<p class="sub">Enter your height and weight for a suggested fit.</p>' +
            '<div class="ec-fit-row">' +
            '<div class="ec-fit-field"><label for="ec-fit-h">Height (cm)</label><input id="ec-fit-h" type="number" inputmode="numeric" min="120" max="230" placeholder="178"></div>' +
            '<div class="ec-fit-field"><label for="ec-fit-w">Weight (kg)</label><input id="ec-fit-w" type="number" inputmode="numeric" min="35" max="180" placeholder="76"></div></div>') +
        '<button id="ec-fit-go" type="button">Suggest my size</button>' +
        '<p id="ec-fit-res"></p>' +
        '<button id="ec-fit-sel" type="button"></button>' +
        '<p class="note">' + (shoe
          ? 'A guide only. Between sizes? Size up for a roomier feel, down for a more compressive one.'
          : 'A guide only. Between sizes? We suggest sizing up for a relaxed fit.') + '</p></div>';
      document.body.appendChild(ov);
      const open = function () { ov.classList.add('open'); };
      const close = function () { ov.classList.remove('open'); };
      btn.addEventListener('click', open);
      ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
      document.getElementById('ec-fit-x').addEventListener('click', close);
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
      function isWomens() {
        const k = (PAGE && PAGE.key) || '';
        if (k.indexOf('womens') > -1 || k === 'merino-micro-short' || k === 'merino-bandeau') return true;
        const g = document.getElementById('sel-gender');
        return !!(g && g.textContent.indexOf('Women') === 0);
      }
      function band(v, arr) { for (let i = 0; i < arr.length; i++) { if (v < arr[i]) return i; } return arr.length; }
      /* AU/UK men's runs ~1 below US; EU is roughly US + 32.5 for men's.
         A guide only, which the note under the result makes clear. */
      function toUS(v, region) {
        if (region === 'au') return v + 1;
        if (region === 'eu') return v - 32.5;
        return v;
      }
      function suggestFromShoe() {
        const res = document.getElementById('ec-fit-res');
        const sel = document.getElementById('ec-fit-sel');
        const region = document.getElementById('ec-fit-region').value;
        const raw = parseFloat(document.getElementById('ec-fit-shoe').value);
        sel.style.display = 'none';
        if (!raw) { res.textContent = 'Please enter your shoe size.'; return; }
        const us = toUS(raw, region);
        let pick = null;
        shoe.forEach(function (r) { if (us >= r.us[0] && us <= r.us[1]) pick = r.size; });
        if (!pick) {
          /* outside the range: fall to the nearest band rather than saying nothing */
          const first = shoe[0], last = shoe[shoe.length - 1];
          if (us < first.us[0]) { pick = first.size; res.innerHTML = 'That is below our smallest size. The closest is <span class="sz">' + pick + '</span>.'; }
          else { pick = last.size; res.innerHTML = 'That is above our largest size. The closest is <span class="sz">' + pick + '</span>.'; }
        } else {
          res.innerHTML = 'We suggest size <span class="sz">' + pick + '</span>.';
        }
        const target = Array.prototype.find.call(document.querySelectorAll('.size-btn'), function (x) {
          return x.textContent.trim() === pick && !x.classList.contains('sold-out');
        });
        if (target) {
          sel.textContent = 'Select ' + pick;
          sel.style.display = 'block';
          sel.onclick = function () { target.click(); close(); };
        }
      }
      document.getElementById('ec-fit-go').addEventListener('click', function () {
        if (shoe) { suggestFromShoe(); return; }
        const h = parseFloat(document.getElementById('ec-fit-h').value);
        const w = parseFloat(document.getElementById('ec-fit-w').value);
        const res = document.getElementById('ec-fit-res');
        const sel = document.getElementById('ec-fit-sel');
        sel.style.display = 'none';
        if (!h || !w || h < 120 || h > 230 || w < 35 || w > 180) {
          res.textContent = 'Please enter a valid height and weight.'; return;
        }
        const women = isWomens();
        const H = women ? [160, 166, 172, 178] : [168, 174, 181, 188];
        const W = women ? [50, 58, 66, 75] : [60, 70, 80, 92];
        const b = Math.max(band(h, H), band(w, W)); /* 0..4 in XS..XL space */
        /* map to the sizes this product actually offers */
        const avail = Array.prototype.map.call(document.querySelectorAll('.size-btn'), function (x) { return x.textContent.trim(); });
        let pick = ORDER[b];
        if (avail.indexOf(pick) === -1) {
          let best = null, bestD = 99;
          avail.forEach(function (s) {
            const d = Math.abs(ORDER.indexOf(s) - b) - (ORDER.indexOf(s) > b ? 0.25 : 0); /* prefer sizing up on ties */
            if (ORDER.indexOf(s) > -1 && d < bestD) { bestD = d; best = s; }
          });
          pick = best || avail[0];
        }
        res.innerHTML = 'We suggest size <span class="sz">' + pick + '</span>.';
        const target = Array.prototype.find.call(document.querySelectorAll('.size-btn'), function (x) {
          return x.textContent.trim() === pick && !x.classList.contains('sold-out');
        });
        if (target) {
          sel.textContent = 'Select ' + pick;
          sel.style.display = 'block';
          sel.onclick = function () { target.click(); close(); };
        }
      });
    })();
  })();

  /* ============================================================
     UX module 2 — conversion + brand texture
     ============================================================ */
  (function () {
    const REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const inPages = location.pathname.indexOf('/pages/') > -1;
    const base = inPages ? '' : 'pages/';
    const root = inPages ? '../' : '';

    const CATALOGUE = [
      /* HIDDEN-AT-LAUNCH */ //{ key:'wool-long-run-tee',   name:'Merino Long Run Tee',    fibre:'Merino',        price:'$120', file:'product-wool-long-run-tee.html',   img:'assets/images/products/wool-long-run-tee/wool-long-run-tee-white-front-flat.jpg' },
      { key:'cotton-long-run-tee', name:'FTLR CottonLite\u2122 Tee',          fibre:'100% cotton',   price:'$100', file:'product-cotton-long-run-tee.html', img:'assets/images/products/cotton-long-run-tee/cotton-long-run-tee-white-front-flat.jpg' },
      { key:'o-tee',               name:'MerinoLite\u2122 \u00d8 Tee',                  fibre:'Merino',        price:'$120', file:'product-o-tee.html',               img:'assets/images/products/o-tee/o-tee-white-front-flat.jpg' },
      { key:'enduro-tee',          name:'MerinoLite\u2122 Enduro Tee',             fibre:'Merino',        price:'$120', file:'product-enduro-tee.html',          img:'assets/images/products/enduro-tee/enduro-tee-white-front-flat.jpg' },
      { key:'merino-short-mens',   name:'FTLR Merino Lined Short 5\u2033', fibre:'Merino', price:'$160', file:'product-merino-short-mens.html',   img:'assets/images/products/merino-short-mens/merino-short-mens-front-flat.jpg' },
{ key:'o-merino-short-mens',   name:'\u00d8 Merino Lined Short 5\u2033', fibre:'Merino', price:'$160', file:'product-o-merino-short-mens.html',   img:'assets/images/products/o-merino-short-mens/o-merino-short-mens-black-front-flat.jpg' },
      /* HIDDEN-AT-LAUNCH */ //{ key:'merino-short-womens', name:'Merino Long Run Short 3\u2033', fibre:'Merino', price:'$150', file:'product-merino-short-womens.html', img:'assets/images/products/merino-short-womens/merino-short-womens-front-flat.jpg' },
      { key:'cotton-short-mens',   name:'FTLR CottonLite\u2122 Short 5\u2033', fibre:'Organic cotton',price:'$110',file:'product-cotton-short-mens.html',   img:'assets/images/products/cotton-short-mens/cotton-short-mens-black-front-flat.jpg' },
      { key:'o-cotton-short-mens', name:'\u00d8 CottonLite\u2122 Short 5\u2033', fibre:'Organic cotton',price:'$110',file:'product-o-cotton-short-mens.html', img:'assets/images/products/o-cotton-short-mens/o-cotton-short-mens-black-front-flat.jpg' },
      /* HIDDEN-AT-LAUNCH */ //{ key:'cotton-short-womens', name:'Essential Short 3\u2033', fibre:'Organic cotton',price:'$100',file:'product-cotton-short-womens.html', img:'assets/images/products/cotton-short-womens/cotton-short-womens-front-flat.jpg' },
      { key:'merino-micro-short',  name:'Merino Micro Short',     fibre:'Merino',        price:'$100', file:'product-merino-micro-short.html',  img:'assets/images/products/merino-micro-short/merino-micro-short-black-front-flat.jpg' },
      { key:'merino-bandeau',      name:'Merino Bandeau',         fibre:'Merino',        price:'$90',  file:'product-merino-bandeau.html',      img:'assets/images/products/merino-bandeau/merino-bandeau-black-front-flat.jpg' },
      { key:'organic-tote',        name:'Organic Tote',           fibre:'Organic cotton',price:'$20',  file:'product-organic-tote.html',        img:'assets/images/products/organic-tote/organic-tote-front.jpg' },
{ key:'merino-long-run-sock',        name:'Merino Long Run Sock',           fibre:'95% merino',price:'$30',  file:'product-merino-long-run-sock.html',        img:'assets/images/products/merino-long-run-sock/merino-long-run-sock-natural-white-front-model.jpg' },
      { key:'organic-cotton-dad-cap', name:'Organic Cotton Dad Cap', fibre:'Organic cotton',price:'$65',  file:'product-organic-cotton-dad-cap.html', img:'assets/images/products/organic-cotton-dad-cap/organic-cotton-dad-cap-black-front.jpg' }
    ];

    const css2 = `
      #ec-o{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:84px;height:auto;opacity:0;transition:opacity .16s ease;z-index:10000;pointer-events:none}
      #ec-fade.on #ec-o{opacity:1}
      #ec-o path{fill:#1F3D35;animation:ecOpulse 1.15s ease-in-out infinite}
      @keyframes ecOpulse{0%,100%{opacity:.32}50%{opacity:1}}
      .ec-nudge{margin:2px 0 14px;padding:13px 15px;background:rgba(31,61,53,.06);border-radius:4px;display:flex;align-items:center;gap:12px}
      .ec-nudge span{flex:1;font-size:.83rem;line-height:1.4;color:#0E1512}
      .ec-nudge a{flex:0 0 auto;font-family:'Barlow Condensed',sans-serif;font-size:.74rem;letter-spacing:.16em;text-transform:uppercase;color:#1F3D35;border-bottom:1px solid rgba(31,61,53,.4);padding-bottom:2px;text-decoration:none;cursor:pointer}
      #ec-search-ov{position:fixed;inset:0;background:rgba(14,21,18,.5);opacity:0;pointer-events:none;transition:opacity .25s;z-index:700;padding:14vh 20px 20px;display:flex;justify-content:center}
      #ec-search-ov.open{opacity:1;pointer-events:auto}
      #ec-search{width:100%;max-width:520px;background:#F5F2EC;border-radius:4px;overflow:hidden;font-family:'DM Sans',sans-serif;height:max-content;transform:translateY(12px);transition:transform .25s cubic-bezier(.2,.7,.2,1)}
      #ec-search-ov.open #ec-search{transform:none}
      #ec-search-in{width:100%;border:none;border-bottom:1px solid rgba(14,21,18,.1);padding:20px 22px;font-family:'DM Sans',sans-serif;font-size:1rem;background:#fff;outline:none;box-sizing:border-box}
      #ec-search-res{max-height:46vh;overflow-y:auto}
      .ec-sr{display:flex;align-items:center;gap:13px;padding:11px 22px;text-decoration:none;border-bottom:1px solid rgba(14,21,18,.06)}
      .ec-sr:last-child{border-bottom:none}
      .ec-sr.sel{background:rgba(31,61,53,.07)}
      .ec-sr img{width:44px;height:55px;object-fit:contain;background:#fff;border-radius:2px;flex:0 0 auto}
      .ec-sr-n{font-size:.9rem;color:#0E1512}
      .ec-sr-f{font-family:'Barlow Condensed',sans-serif;font-size:.72rem;letter-spacing:.13em;text-transform:uppercase;color:rgba(14,21,18,.5);margin-top:2px}
      .ec-sr-p{margin-left:auto;font-size:.86rem;color:#0E1512}
      .ec-sr-empty{padding:26px 22px;font-size:.88rem;color:rgba(14,21,18,.5)}
      .ec-sr-hint{padding:10px 22px;font-family:'Barlow Condensed',sans-serif;font-size:.7rem;letter-spacing:.14em;text-transform:uppercase;color:rgba(14,21,18,.38);border-top:1px solid rgba(14,21,18,.07)}
      .ec-gsm{margin:16px 0 0}
      .ec-gsm-lab{font-family:'Barlow Condensed',sans-serif;font-size:.72rem;letter-spacing:.16em;text-transform:uppercase;color:rgba(14,21,18,.55)}
      .care-item{position:relative}
      .care-item[data-tip]{cursor:help}
      .care-item[data-tip]:hover::after,.care-item[data-tip]:focus-visible::after{content:attr(data-tip);position:absolute;bottom:calc(100% + 7px);left:0;background:#0E1512;color:#F5F2EC;font-family:'DM Sans',sans-serif;font-size:.75rem;line-height:1.4;padding:8px 11px;border-radius:3px;width:max-content;max-width:250px;z-index:20;pointer-events:none}
      #ec-prog{position:fixed;top:0;left:0;height:2px;width:0;background:#1F3D35;z-index:480;transition:width .1s linear}
      #ec-share:not(.size-guide){background:none;border:none;font-family:'Barlow Condensed',sans-serif;font-size:.74rem;letter-spacing:.16em;text-transform:uppercase;color:rgba(14,21,18,.5);text-decoration:underline;cursor:pointer;padding:0;margin-top:12px}#ec-share.size-guide{margin-left:14px;background:none;cursor:pointer}`;
    const st2 = document.createElement('style'); st2.textContent = css2; document.head.appendChild(st2);


    /* ---------- Ø loader inside the page fade ---------- */
    (function () {
      const fade = document.getElementById('ec-fade');
      if (!fade || REDUCED) return;
      fade.innerHTML = '<svg id="ec-o" viewBox="0 0 100 61.28" aria-hidden="true">' +
        '<path fill-rule="evenodd" d="M82.55,0.00 L99.89,0.00 L85.86,10.44 L87.71,11.90 L89.39,13.80 L90.57,15.99 L91.13,18.07 L91.30,21.27 L91.08,23.29 L90.40,26.15 L89.28,29.24 L87.09,33.50 L84.90,36.70 L81.93,40.12 L78.56,43.21 L74.41,46.24 L70.26,48.65 L65.66,50.79 L60.83,52.53 L56.34,53.76 L52.86,54.49 L48.93,55.11 L43.88,55.61 L40.63,55.78 L35.07,55.78 L30.30,55.50 L25.65,54.94 L17.23,61.22 L0.06,61.22 L13.69,51.07 L13.64,50.84 L12.29,49.89 L10.83,48.43 L9.88,47.08 L9.20,45.74 L8.81,44.67 L8.36,42.37 L8.31,40.07 L8.42,38.72 L8.87,36.25 L9.43,34.23 L10.44,31.59 L11.50,29.41 L14.14,25.25 L17.45,21.32 L21.16,17.90 L23.34,16.22 L26.21,14.31 L28.73,12.85 L31.65,11.39 L35.24,9.88 L37.93,8.92 L41.36,7.91 L46.02,6.85 L50.11,6.17 L54.88,5.67 L59.20,5.44 L64.31,5.44 L69.53,5.72 L74.19,6.23 L82.49,0.06 Z M56.45,15.99 L59.65,16.05 L60.66,16.22 L60.49,16.39 L34.40,35.63 L35.30,33.28 L36.87,30.19 L38.83,27.16 L41.19,24.24 L43.38,22.05 L44.56,21.04 L45.96,19.98 L48.37,18.46 L50.34,17.51 L52.53,16.72 L54.66,16.22 L56.40,16.05 Z M65.10,25.81 L65.21,25.76 L64.70,27.10 L63.47,29.74 L62.18,31.99 L60.77,34.06 L58.31,37.09 L56.40,39.00 L53.93,41.02 L51.68,42.48 L49.72,43.49 L46.80,44.56 L44.84,45.01 L42.99,45.23 L40.40,45.23 L39.11,45.06 L65.04,25.87 Z"/></svg>';
    })();

    /* the drawer helpers (nudges, suggestion) redraw when the cart lines change.
       Changes made by another helper are not cart changes, so they are ignored;
       otherwise two helpers would redraw each other forever. */
    const HELPER_IDS = /^ec-(nudge|sock-nudge|suggest)$/;
    const onlyHelpers = function (recs) {
      return recs.every(function (r) {
        return Array.prototype.concat.apply([], [Array.from(r.addedNodes), Array.from(r.removedNodes)])
          .every(function (n) { return n.id && HELPER_IDS.test(n.id); });
      });
    };

    /* ---------- bundle nudge in the drawer ---------- */
    (function () {
      const lines = document.getElementById('ec-lines');
      if (!lines || typeof BUNDLE === 'undefined' || !BUNDLE.enabled) return;
      const PAIR = {
        'merino-micro-short': { partner:'merino-bandeau', label:'Merino Bandeau', file:'product-merino-bandeau.html' },
        'merino-bandeau':     { partner:'merino-micro-short', label:'Merino Micro Short', file:'product-merino-micro-short.html' }
      };
      let syncing = false;
      const obs = new MutationObserver(function (recs) {
        if (syncing || onlyHelpers(recs)) return;              /* our own edits must not retrigger this */
        syncing = true;
        obs.disconnect();
        try { drawNudge(); } finally {
          obs.observe(lines, { childList: true });
          syncing = false;
        }
      });
      function drawNudge() {
        const old = document.getElementById('ec-nudge'); if (old) old.remove();
        if (!current || !current.lines) return;
        const have = {};
        current.lines.edges.forEach(function (e) {
          Object.keys(PAIR).forEach(function (k) {
            if (PRODUCTS[k] && e.node.merchandise.product.id === gid(PRODUCTS[k])) have[k] = true;
          });
        });
        const keys = Object.keys(PAIR).filter(function (k) { return have[k]; });
        if (keys.length !== 1) return;
        const p = PAIR[keys[0]];
        const el = document.createElement('div');
        el.id = 'ec-nudge'; el.className = 'ec-nudge';
        el.innerHTML = '<span>Add the ' + p.label + ' to complete the set and the pair price applies.</span>' +
          '<a href="' + base + p.file + '">View</a>';
        lines.prepend(el);
      }
      obs.observe(lines, { childList: true });
    })();

    /* ---------- buy 2 socks, get the third free: nudge for the free pair ---------- */
    (function () {
      const lines = document.getElementById('ec-lines');
      const SOCK = 'merino-long-run-sock';
      if (!lines || !PRODUCTS[SOCK]) return;
      let syncing = false;
      const obs = new MutationObserver(function (recs) {
        if (syncing || onlyHelpers(recs)) return;              /* our own edits must not retrigger this */
        syncing = true;
        obs.disconnect();
        try { draw(); } finally {
          obs.observe(lines, { childList: true });
          syncing = false;
        }
      });
      function draw() {
        const old = document.getElementById('ec-sock-nudge'); if (old) old.remove();
        if (!current || !current.lines) return;
        const sockGid = gid(PRODUCTS[SOCK]);
        if (sockOfferOff) return;
        let qty = 0, size = null;
        current.lines.edges.forEach(function (e) {
          if (isGiftLine(e.node) || isFreeSock(e.node) || isSpendSock(e.node) || e.node.merchandise.product.id !== sockGid) return;
          qty += e.node.quantity;
          size = e.node.merchandise.title;   /* add the next pair in the size they chose */
        });
        if (qty % SOCK_OFFER.buy !== 1) return;
        const el = document.createElement('div');
        el.id = 'ec-sock-nudge'; el.className = 'ec-nudge';
        el.innerHTML = '<span>Add another pair of socks and a third pair is on us.</span><a role="button" tabindex="0">Add</a>';
        const go = function (e) {
          e.preventDefault();
          if (typeof window.ecQuickAdd === 'function') window.ecQuickAdd(SOCK, size);
        };
        el.querySelector('a').addEventListener('click', go);
        el.querySelector('a').addEventListener('keydown', function (e) { if (e.key === 'Enter') go(e); });
        lines.prepend(el);
      }
      obs.observe(lines, { childList: true });
    })();

    /* ---------- one considered suggestion, only when it unlocks something ----------
       If the next milestone (the tote, then free standard shipping) is within
       reach, offer the single piece that gets them there. Never a carousel. */
    /* ---------- "Add to your order": two accessories, shown until shipping is free ----------
       Quiet rows under the items, not a carousel. The progress bar already says
       what the order needs, so these rows make no claims of their own. */
    const SUGGEST_ON = true;
    (function () {
      const lines = document.getElementById('ec-lines');
      if (!lines || !SUGGEST_ON) return;
      const PICKS = [
        { key: 'organic-cotton-dad-cap', sizes: null },
        { key: 'merino-long-run-sock',   sizes: ['M', 'L'] }
      ];
      let syncing = false;
      const obs = new MutationObserver(function (recs) {
        if (syncing || onlyHelpers(recs)) return;
        syncing = true;
        obs.disconnect();
        try { draw(); } finally {
          obs.observe(lines, { childList: true });
          syncing = false;
        }
      });
      function draw() {
        const old = document.getElementById('ec-suggest'); if (old) old.remove();
        if (!current || !current.lines || !current.lines.edges.length) return;
        if (SHIPPING.enabled && paidSubtotal(current) >= SHIPPING.threshold) return;
        const inCart = {};
        current.lines.edges.forEach(function (e) { const k = keyOfProduct(e.node.merchandise.product.id); if (k) inCart[k] = true; });
        /* one piece only: the cheapest that takes the order to free shipping,
           or failing that the cheapest available */
        const priceOf = function (k) {
          if (window.__ecLocalNum && window.__ecLocalNum[k]) return window.__ecLocalNum[k];
          const c = CATALOGUE.find(function (p) { return p.key === k; });
          const fx = window.__ecFx;
          return c ? parseFloat(String(c.price).replace(/[^0-9.]/g, '')) * (fx && fx.rate ? fx.rate : 1) : 0;
        };
        const gap = SHIPPING.threshold - paidSubtotal(current);
        const avail = PICKS.filter(function (o) { return PRODUCTS[o.key] && !inCart[o.key]; })
          .sort(function (a, b) { return priceOf(a.key) - priceOf(b.key); });
        if (!avail.length) return;
        const show = [avail.find(function (o) { return priceOf(o.key) >= gap; }) || avail[0]];
        const el = document.createElement('div');
        el.id = 'ec-suggest'; el.className = 'ec-suggest';
        el.innerHTML = '<div class="sg-h">Pairs well with</div>' + show.map(function (o) {
          const c = CATALOGUE.find(function (p) { return p.key === o.key; });
          if (!c) return '';
          const pr = (window.__ecLocal && window.__ecLocal[o.key]) || c.price;
          return '<div class="sg-row" data-key="' + o.key + '">' +
            '<a href="' + base + c.file + '"><img src="' + root + c.img + '" alt=""></a>' +
            '<div class="sg-n"><a href="' + base + c.file + '">' + c.name + '</a><span>' + pr + '</span></div>' +
            '<div class="sg-a"><button type="button" class="sg-add">Add</button></div></div>';
        }).join('');
        /* every row shows the same Add button. Sized pieces reveal their sizes
           in its place, and the chosen size goes straight in. */
        el.querySelectorAll('.sg-row').forEach(function (r) {
          const o = PICKS.find(function (x) { return x.key === r.dataset.key; });
          const box = r.querySelector('.sg-a');
          const add = function (size) {
            box.querySelectorAll('button').forEach(function (x) { x.disabled = true; });
            if (typeof window.ecQuickAdd === 'function') window.ecQuickAdd(o.key, size);
          };
          r.querySelector('.sg-add').addEventListener('click', function () {
            if (!o.sizes) { add(null); return; }
            box.innerHTML = o.sizes.map(function (z) {
              return '<button type="button" data-size="' + z + '" aria-label="Add size ' + z + '">' + z + '</button>';
            }).join('');
            box.querySelectorAll('button').forEach(function (b) {
              b.addEventListener('click', function () { add(b.dataset.size); });
            });
          });
        });
        lines.appendChild(el);
      }
      obs.observe(lines, { childList: true });
    })();

    /* ---------- empty cart: somewhere to go next ---------- */
    window.__ecEmptyExtra = function () {
      return '<br><a class="ec-empty-go" href="' + root + 'shop.html">Shop the collection</a>';
    };


    /* ---------- search overlay ---------- */
    (function () {
      const ov = document.createElement('div'); ov.id = 'ec-search-ov';
      ov.innerHTML = '<div id="ec-search" role="dialog" aria-label="Search products">' +
        '<input id="ec-search-in" type="search" placeholder="Search products\u2026" autocomplete="off">' +
        '<div id="ec-search-res"></div>' +
        '<div class="ec-sr-hint">Enter to open &middot; Esc to close</div></div>';
      document.body.appendChild(ov);
      const input = document.getElementById('ec-search-in');
      const res = document.getElementById('ec-search-res');
      let sel = 0, shown = [];
      function paint(q) {
        const t = q.trim().toLowerCase();
        shown = !t ? CATALOGUE.slice(0, 5) : CATALOGUE.filter(function (p) {
          return (p.name + ' ' + p.fibre + ' ' + p.key).toLowerCase().indexOf(t) > -1;
        });
        sel = 0;
        if (!shown.length) { res.innerHTML = '<div class="ec-sr-empty">Nothing matched that.</div>'; return; }
        res.innerHTML = shown.map(function (p, i) {
          return '<a class="ec-sr' + (i === 0 ? ' sel' : '') + '" href="' + base + p.file + '">' +
            '<img src="' + root + p.img + '" alt="" loading="lazy">' +
            '<div><div class="ec-sr-n">' + p.name + '</div><div class="ec-sr-f">' + p.fibre + '</div></div>' +
            '<span class="ec-sr-p">' + ((window.__ecLocal && window.__ecLocal[p.key]) || p.price) + '</span></a>';
        }).join('');
      }
      function mark() {
        res.querySelectorAll('.ec-sr').forEach(function (a, i) { a.classList.toggle('sel', i === sel); });
      }
      const open = function () { ov.classList.add('open'); input.value = ''; paint(''); setTimeout(function () { input.focus(); }, 60); };
      const close = function () { ov.classList.remove('open'); };
      window.ecOpenSearch = open;
      ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
      input.addEventListener('input', function () { paint(input.value); });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, shown.length - 1); mark(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); mark(); }
        else if (e.key === 'Enter' && shown[sel]) { location.href = base + shown[sel].file; }
      });
      /* ---------- keyboard shortcuts ---------- */
      document.addEventListener('keydown', function (e) {
        const tag = (e.target.tagName || '').toLowerCase();
        const typing = tag === 'input' || tag === 'textarea' || e.target.isContentEditable;
        if (e.key === 'Escape') { close(); return; }
        if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.key === '/') { e.preventDefault(); open(); }
        else if (e.key === 'c' || e.key === 'C') { if (window.ecOpenCart) { e.preventDefault(); window.ecOpenCart(); } }
      });
    })();

    /* ---------- returning cart nudge ---------- */
    (function () {
      if (sessionStorage.getItem('enduro_seen')) return;
      sessionStorage.setItem('enduro_seen', '1');
      if (!localStorage.getItem(CART_KEY)) return;
      setTimeout(function () {
        if (!current || !current.totalQuantity) return;
        if (window.showToast) showToast('Your cart is waiting. ' + current.totalQuantity + ' item' + (current.totalQuantity > 1 ? 's' : '') + ' saved.');
      }, 1800);
    })();

    /* ---------- fabric weight scale (product pages) ---------- */
    (function () {
      const line = document.querySelector('.p-fabric-line');
      if (!line || typeof PAGE === 'undefined') return;
      if (line.hasAttribute('data-gsm-inline')) return; /* page prints the weight in the title line */
      const GSM = { 'merino-micro-short':210, 'merino-bandeau':210, 'wool-long-run-tee':170, 'o-tee':170, 'enduro-tee':170,
                    'cotton-long-run-tee':90, 'merino-short-mens':250, 'merino-short-womens':250 };
      const g = GSM[PAGE.key];
      if (!g) return;
      const box = document.createElement('div');
      box.className = 'ec-gsm';
      box.innerHTML = '<div class="ec-gsm-lab">Fabric weight &middot; ' + g + ' gsm</div>';
      const tag = document.querySelector('.p-tagline');
      if (tag) tag.after(box); else line.after(box);
    })();

    /* ---------- care icon tooltips ---------- */
    (function () {
      const TIPS = [
        ['machine wash', 'Warm machine wash up to 40\u00B0C. Wool is more resilient than most assume, but a gentle cycle preserves the handle.'],
        ['detergent', 'A Woolmark-approved detergent protects the fibre. Bleach breaks down the protein structure of wool.'],
        ['tumble', 'Warm tumble dry, cool iron. Reshaping while damp keeps the panel lines true.'],
        ['cold', 'Cold machine wash preserves the cotton fibre and keeps colour from fading.'],
        ['dry', 'Line dry where you can. It uses no energy and is kinder to natural fibre.'],
        ['iron', 'Cool iron only. High heat flattens the surface texture of the knit.']
      ];
      document.querySelectorAll('.care-item').forEach(function (it) {
        const t = (it.textContent || '').toLowerCase();
        for (let i = 0; i < TIPS.length; i++) {
          if (t.indexOf(TIPS[i][0]) > -1) { it.setAttribute('data-tip', TIPS[i][1]); it.setAttribute('tabindex', '0'); return; }
        }
      });
    })();

    /* ---------- journal reading progress ---------- */
    (function () {
      const doc = document.querySelector('.doc-body');
      if (!doc) return;
      const bar = document.createElement('div'); bar.id = 'ec-prog';
      document.body.appendChild(bar);
      const upd = function () {
        const r = doc.getBoundingClientRect();
        const total = r.height - window.innerHeight;
        const done = Math.min(1, Math.max(0, -r.top / (total > 0 ? total : 1)));
        bar.style.width = (done * 100) + '%';
      };
      addEventListener('scroll', upd, { passive: true });
      addEventListener('resize', upd);
      upd();
    })();

    /* ---------- share (product pages, where supported) ---------- */
    (function () {
      if (!navigator.share) return;
      /* sit beside Size guide / Find my size, not adrift between the notes
         under the button; fall back to the last note if the links are absent */
      const fit = document.getElementById('ec-fit-btn');
      const guide = document.querySelector('.size-guide');
      const notes = document.querySelectorAll('.atc-note');
      const anchor = fit || guide || (notes.length ? notes[notes.length - 1] : null);
      if (!anchor) return;
      const b = document.createElement('button');
      b.id = 'ec-share'; b.type = 'button'; b.textContent = 'Share this';
      if (fit || guide) b.className = 'size-guide';
      anchor.after(b);
      b.addEventListener('click', function () {
        navigator.share({
          title: productName('Enduro') + ' \u00B7 Enduro',
          url: location.href.split('?')[0]
        }).catch(function () {});
      });
    })();
  })();

  /* ---------- Afterpay cart placement ---------- */
  function updateAfterpay(cart) {
    const host = document.getElementById('ec-afterpay');
    if (!host) return;
    if (!AFTERPAY.enabled) { host.innerHTML = ''; return; }
    const cur = cart.cost && cart.cost.subtotalAmount && cart.cost.subtotalAmount.currencyCode;
    if (cur && cur !== 'AUD') { host.innerHTML = ''; return; }
    const amt = qualifyingSubtotal(cart);
    if (!amt) { host.innerHTML = ''; return; }
    const skus = cart.lines.edges.map(e => e.node.merchandise.product.title).join(',');
    let el = host.querySelector('square-placement');
    if (!el) {
      el = document.createElement('square-placement');
      el.setAttribute('data-mpid', AFTERPAY.mpid);
      el.setAttribute('data-placement-id', AFTERPAY.cartPlacement);
      el.setAttribute('data-page-type', 'cart');
      el.setAttribute('data-currency', AFTERPAY.currency);
      el.setAttribute('data-consumer-locale', AFTERPAY.locale);
      el.setAttribute('data-is-eligible', 'true');
      host.appendChild(el);
    }
    el.setAttribute('data-amount', amt.toFixed(2));
    el.setAttribute('data-item-skus', skus);
  }

  /* ---------- restore existing cart on load ---------- */
  (async function () {
    const id = localStorage.getItem(CART_KEY);
    if (!id) return;
    try { const cart = await getCart(id); if (cart) refresh(cart); else localStorage.removeItem(CART_KEY); }
    catch (e) { localStorage.removeItem(CART_KEY); }
  })();
  /* ---------- Christmas delivery banner (shop and product pages) ----------
     A thin glass strip fixed under the header with messages scrolling right to left.
     The messages follow the Sydney date, so the wording changes on its own:
       to 17 Dec   standard and Express order-by dates
       18-21 Dec   Express only
       22-26 Dec   orders may arrive after Christmas
       from 27 Dec the strip no longer shows
     Order-by dates sit a few days ahead of Australia Post's metro cut-offs
     from NSW (Parcel Post Mon 21 Dec, WA Fri 18, NT Wed 16; Express Wed 23 Dec,
     WA and NT Tue 22) to allow for the
     1-2 business day dispatch. Edit XMAS below to change them. */
  (function () {
    const path = location.pathname;
    if (!/\/pages\/product-|\/shop(\.html)?\/?$/.test(path)) return;
    const XMAS = { standard: '2026-12-17', express: '2026-12-21', late: '2026-12-26' };
    const NEW_YEAR_UNTIL = '2027-01-10';   /* new year free express upgrade banner, 27 Dec to 10 Jan */
    let today;
    try { today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
    catch (e) { today = new Date().toISOString().slice(0, 10); }
    const RETURNS = 'Christmas orders \u00b7 Returns and exchanges until 31 January';
    const XMAS_EVE = '2026-12-24';   /* extended window covers orders placed up to this date */
    let msgs;
    if (today <= XMAS.standard) msgs = [
      'Christmas delivery \u00b7 Order by 17 December',
      'Express Post \u00b7 Order by 21 December',
      RETURNS,
      'Free AUS shipping over $150'];
    else if (today <= XMAS.express) msgs = [
      'Christmas delivery \u00b7 Express only, order by 21 December',
      'Free express upgrade on all Australian orders until 24 December',
      RETURNS];
    else if (today <= XMAS.late) msgs = [
      'Orders placed now may arrive after Christmas',
      today <= XMAS_EVE ? RETURNS : '30 day free returns',
      'Free AUS shipping over $150'];
    else if (today <= NEW_YEAR_UNTIL) msgs = [
      'New year, new me \u00b7 Free express upgrade on all Australian orders until 10 January'];
    else return;
    /* until 24 Dec the banner shows only the free express upgrade */
    if (today <= '2026-12-24') msgs = ['Free express upgrade on all Australian orders until 24 December'];
    /* state cut-offs, each shown only until its date passes */
    if (today <= '2026-12-15') msgs.push('Western Australia \u00b7 Order by 15 December');
    if (today <= '2026-12-14') msgs.push('Northern Territory \u00b7 Order by 14 December');

    const nav = document.getElementById('nav');
    const css = document.createElement('style');
    css.textContent =
      '.ec-ann{position:fixed;left:0;right:0;z-index:99;height:34px;display:flex;align-items:center;overflow:hidden;' +
        'background:linear-gradient(180deg,rgba(255,255,255,0.42),rgba(245,242,236,0.22));' +
        '-webkit-backdrop-filter:blur(18px) saturate(180%);backdrop-filter:blur(18px) saturate(180%);' +
        'border-bottom:1px solid rgba(255,255,255,0.55);' +
        'box-shadow:inset 0 1px 0 rgba(255,255,255,0.7),inset 0 -1px 0 rgba(14,21,18,0.05),0 6px 18px rgba(14,21,18,0.06);' +
        '-webkit-mask-image:linear-gradient(90deg,transparent,#000 6%,#000 94%,transparent);mask-image:linear-gradient(90deg,transparent,#000 6%,#000 94%,transparent)}' +
      '.ec-ann-track{display:flex;flex:none;white-space:nowrap;will-change:transform;animation:ec-ann-run var(--ec-ann-dur,60s) linear infinite}' +
      '.ec-ann:hover .ec-ann-track{animation-play-state:paused}' +
      '.ec-ann-i{display:inline-flex;align-items:center;font-family:var(--cond,sans-serif);font-size:0.72rem;letter-spacing:0.18em;text-transform:uppercase;color:var(--ink,#0E1512)}' +
      '.ec-ann-i::after{content:"";width:4px;height:4px;border-radius:50%;background:currentColor;opacity:0.35;margin:0 34px}' +
      '@keyframes ec-ann-run{from{transform:translateX(0)}to{transform:translateX(-50%)}}' +
      '.ec-ann-sp{height:34px}' +
      '@media(max-width:600px){.ec-ann{height:30px}.ec-ann-sp{height:30px}.ec-ann-i{font-size:0.66rem;letter-spacing:0.14em}.ec-ann-i::after{margin:0 24px}}' +
      '@media(prefers-reduced-motion:reduce){.ec-ann-track{animation:none}.ec-ann{justify-content:center}}';
    document.head.appendChild(css);

    const bar = document.createElement('div');
    bar.className = 'ec-ann'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Delivery information');
    const track = document.createElement('div'); track.className = 'ec-ann-track';
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const addSet = (hidden) => msgs.forEach(m => {
      const it = document.createElement('span'); it.className = 'ec-ann-i'; it.textContent = m;
      if (hidden) it.setAttribute('aria-hidden', 'true');
      track.appendChild(it);
    });
    if (reduce) { const it = document.createElement('span'); it.className = 'ec-ann-i'; it.textContent = msgs[0]; track.appendChild(it); }
    else { addSet(false); addSet(true); }   /* two copies so the loop is seamless */
    bar.appendChild(track);
    /* the header is fixed, so a spacer in the page flow keeps the strip from covering content */
    const sp = document.createElement('div'); sp.className = 'ec-ann-sp'; sp.setAttribute('aria-hidden', 'true');
    if (nav && nav.parentNode) { nav.insertAdjacentElement('afterend', bar); bar.insertAdjacentElement('afterend', sp); }
    else { document.body.prepend(sp); document.body.prepend(bar); }

    const place = () => { bar.style.top = (nav ? Math.max(0, nav.getBoundingClientRect().bottom) : 0) + 'px'; };
    place();
    window.addEventListener('resize', place, { passive: true });
    window.addEventListener('scroll', place, { passive: true });
    if (nav && 'ResizeObserver' in window) new ResizeObserver(place).observe(nav);

    /* steady reading pace (about 45px a second) whatever the screen width; the
       set of messages is repeated until it is wider than the screen */
    const pace = () => {
      if (reduce) return;
      while (track.scrollWidth / 2 < window.innerWidth && track.children.length < 40) { addSet(true); addSet(true); }
      track.style.setProperty('--ec-ann-dur', Math.max(20, Math.round(track.scrollWidth / 2 / 45)) + 's');
    };
    pace();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(pace);
  })();
})();
