// Brigade Loco · Merch — la app.
// Apartados (menú de abajo): Saldu (vender), Agenda (conciertos), Stocka (stock y productos),
// Finantzak (resumen de caja) y Gehiago (fans y ajustes).
// Los datos viven en Store (store.js); los textos en i18n.js.
"use strict";

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------
const COL = {
  products: "produktuak",
  stock: "stocka",
  sales: "salmentak",
  concerts: "kontzertuak",
  settings: "ezarpenak",
};
const SETTINGS_ID = "orokorra";
const METHODS = ["cash", "card", "bizum"];
const METHOD_KEY = { cash: "pay.cash", card: "pay.card", bizum: "pay.bizum" };
const SIZE_ORDER = ["XS", "S", "M", "L", "XL", "XXL", "XXXL", "Bakarra"];
const ONE_SIZE = "Bakarra";
const DEFAULT_SETTINGS = { aktiboa: null, moduak: { cash: true, card: true, bizum: true }, baxua: 3, sumup: {} };

const state = {
  tab: "sales",
  stockView: "stock", // "stock" | "products"
  search: "",
  sellCat: null, // carpeta abierta en Vender (null = ver las carpetas)
  onlyLow: false,
  summaryConcert: null, // null = el actual
  cart: [], // { pid, size, qty }
  products: [],
  stock: new Map(),
  sales: [],
  concerts: [],
  settings: { ...DEFAULT_SETTINGS },
  confirm: null, // id de lo que se está confirmando (anular venta, borrar…)
};

let stockCache = null; // Map "pid|talla" -> unidades disponibles

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const $ = (sel, root = document) => root.querySelector(sel);

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function money(cents) {
  const n = (Number(cents) || 0) / 100;
  return n.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " \u20AC";
}

function moneyShort(cents) {
  const n = (Number(cents) || 0) / 100;
  return n.toLocaleString("es-ES", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 }) + " \u20AC";
}

// "20,5" / "20.50" / "15" -> céntimos
function parseMoney(text) {
  const s = String(text ?? "").trim().replace(/\s|€/g, "").replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

function initials(name) {
  return String(name || "?").replace(/brigade\s*loco/i, "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim()
    .split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "BL";
}

function sortSizes(sizes) {
  return [...sizes].sort((a, b) => {
    const ia = SIZE_ORDER.indexOf(a), ib = SIZE_ORDER.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

function sizeLabel(size) { return size === ONE_SIZE ? t("prod.oneSize") : size; }

function fmtDate(iso) {
  if (!iso) return "";
  const [y, m, d] = String(iso).split("-").map(Number);
  if (!y) return String(iso);
  // A mano: muchos móviles no traen los meses en euskera. Ej.: «2026ko abe. 12».
  const months = ["urt.", "ots.", "mar.", "api.", "mai.", "eka.", "uzt.", "abu.", "ira.", "urr.", "aza.", "abe."];
  return `${y}ko ${months[m - 1] || ""} ${d || ""}`.trim();
}

function fmtTime(ms) {
  const d = new Date(ms);
  return d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
}

function fmtDateTime(ms) {
  const d = new Date(ms);
  return d.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit" }) + " " + fmtTime(ms);
}

function today() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

let toastTimer = null;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

function photoHtml(p) {
  const url = p && Store.photoUrl(p.argazkia);
  return url
    ? `<div class="photo"><img src="${esc(url)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph',textContent:'${esc(initials(p.izena))}'}))"></div>`
    : `<div class="photo"><span class="ph">${esc(initials(p && p.izena))}</span></div>`;
}

// ---------------------------------------------------------------------------
// Datos derivados
// ---------------------------------------------------------------------------
function productById(id) { return state.products.find((p) => p.id === id); }
function concertById(id) { return state.concerts.find((c) => c.id === id); }
function activeConcert() { return concertById(state.settings.aktiboa) || null; }

// Carpetas de productos: ropa, accesorios y discos (CD/LP).
const CATEGORIES = ["arropa", "osagarriak", "diskoak"];

// La carpeta guardada en el producto; si no tiene, se deduce del nombre y las tallas.
function productCat(p) {
  if (p && CATEGORIES.includes(p.mota)) return p.mota;
  if (/\b(cd|lp|vinilo|vinyl|biniloa|binilo|diskoa|disco)\b/i.test(String(p && p.izena))) return "diskoak";
  const sizes = (p && p.tallak) || [];
  return sizes.length && sizes.every((s) => s === ONE_SIZE) ? "osagarriak" : "arropa";
}

function sortedProducts() {
  return [...state.products].sort((a, b) =>
    CATEGORIES.indexOf(productCat(a)) - CATEGORIES.indexOf(productCat(b))
    || (a.ordena ?? 0) - (b.ordena ?? 0) || String(a.izena).localeCompare(String(b.izena)));
}

function catHeader(cat) { return `<h3 class="cat-title">${esc(t("cat." + cat))}</h3>`; }

// Stock disponible = unidades contadas en el último ajuste − lo vendido después (sin contar anuladas).
function computeStock() {
  const map = new Map();
  for (const p of state.products) {
    const st = state.stock.get(p.id);
    for (const size of p.tallak || []) {
      const base = st && st.tallak && st.tallak[size];
      map.set(p.id + "|" + size, { n: base ? Number(base.n) || 0 : 0, at: base ? Number(base.at) || 0 : 0 });
    }
  }
  for (const s of state.sales) {
    if (s.ezeztatua) continue;
    for (const l of s.lerroak || []) {
      const e = map.get(l.p + "|" + l.talla);
      if (e && Number(s.at) > e.at) e.n -= Number(l.kop) || 0;
    }
  }
  const out = new Map();
  map.forEach((v, k) => out.set(k, v.n));
  return out;
}

function stockOf(pid, size) {
  if (!stockCache) stockCache = computeStock();
  return stockCache.get(pid + "|" + size) ?? 0;
}

function isLow(n) { return n <= (Number(state.settings.baxua) || 0); }

function cartQty(pid, size) {
  const l = state.cart.find((c) => c.pid === pid && c.size === size);
  return l ? l.qty : 0;
}

function cartTotal() {
  return state.cart.reduce((sum, l) => {
    const p = productById(l.pid);
    return sum + (p ? (Number(p.prezioa) || 0) * l.qty : 0);
  }, 0);
}

function cartUnits() { return state.cart.reduce((s, l) => s + l.qty, 0); }

function enabledMethods() { return METHODS.filter((m) => state.settings.moduak && state.settings.moduak[m] !== false); }

// ---------------------------------------------------------------------------
// Escritura
// ---------------------------------------------------------------------------
function guardWrite() {
  if (!Store.canWrite) { toast(t("common.readonly")); return false; }
  return true;
}

function saveSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  Store.set(COL.settings, SETTINGS_ID, { ...state.settings });
}

// Fija las unidades de una talla a partir de ahora.
function setStock(pid, size, n) {
  const entry = { n: Math.max(0, Math.round(Number(n) || 0)), at: Date.now() };
  const existing = state.stock.get(pid);
  if (existing && !existing._pending) {
    Store.update(COL.stock, pid, { tallak: { [size]: entry } });
  } else {
    const tallak = { ...((existing && existing.tallak) || {}), [size]: entry };
    Store.set(COL.stock, pid, { tallak });
  }
}

function saveProduct(p) {
  const { id, _pending, ...data } = p;
  Store.set(COL.products, id, data);
}

// ---------------------------------------------------------------------------
// Pintado
// ---------------------------------------------------------------------------
let renderQueued = false;
function render() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    // No repintamos mientras alguien escribe en un campo de la página.
    const ae = document.activeElement;
    if (ae && $("#main").contains(ae) && ae.matches("input, select, textarea")) {
      ae.addEventListener("blur", render, { once: true });
      renderChrome();
      return;
    }
    stockCache = null;
    renderChrome();
    renderMain();
    refreshConcertSheet();
  });
}

function renderChrome() {
  document.querySelectorAll("[data-t]").forEach((el) => { el.textContent = t(el.dataset.t); });
  document.querySelectorAll(".tabbar button").forEach((b) => {
    if (b.dataset.tab === state.tab) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });

  const c = activeConcert();
  const chip = $("#concertChip");
  chip.textContent = c ? c.izena : t("concert.none");
  chip.classList.toggle("none", !c);
  chip.title = c ? fmtDate(c.data) : t("concert.choose");

  const st = Store.status;
  const sync = $("#sync");
  let cls = "", txt = t("sync.ok");
  if (Store.mode === "local") { cls = "local"; txt = t("sync.local"); }
  else if (st.loading) { cls = "loading"; txt = st.slow ? t("sync.slow") : t("sync.loading"); }
  else if (st.offline) { cls = "offline"; txt = st.pending ? t("sync.offline") + " · " + t("sync.pending", { n: st.pending }) : t("sync.offline"); }
  else if (st.pending) { cls = "pending"; txt = t("sync.pending", { n: st.pending }); }
  sync.className = "sync " + cls;
  sync.textContent = txt;

  renderCart();
}

function renderMain() {
  const main = $("#main");
  if (state.tab === "sales") main.innerHTML = viewSell();
  else if (state.tab === "agenda") main.innerHTML = viewAgenda();
  else if (state.tab === "stock") main.innerHTML = state.stockView === "products" ? viewProducts() : viewStock();
  else if (state.tab === "finance") main.innerHTML = viewFinance();
  else main.innerHTML = viewMore();
}

function stockSwitch() {
  return `<div class="seg" role="group">
    <button type="button" data-act="stockView" data-view="stock" aria-pressed="${state.stockView === "stock"}">${esc(t("stock.title"))}</button>
    <button type="button" data-act="stockView" data-view="products" aria-pressed="${state.stockView === "products"}">${esc(t("prod.title"))}</button>
  </div>`;
}

// Apartado todavía sin hacer: se ve, pero avisa de que llegará más adelante.
function soonPanel(titleKey, textKey) {
  return `<section class="panel soon"><div class="row spread"><h3>${esc(t(titleKey))}</h3><span class="pill">${esc(t("soon.pill"))}</span></div>
    <p class="small muted">${esc(t(textKey))}</p></section>`;
}

// ---------- Vender ----------
function viewSell() {
  const products = sortedProducts();
  let html = "";
  if (!activeConcert()) {
    html += `<div class="notice warn row spread"><span>${esc(t("concert.choose"))}</span>
      <button class="btn small secondary" type="button" data-act="go" data-tab="agenda">${esc(t("tab.agenda"))}</button></div>`;
  }
  if (!products.length) {
    return html + `<div class="empty"><p>${esc(t("sell.noProducts"))}</p>
      <button class="btn" type="button" data-act="loadCatalog">${esc(t("set.catalog"))}</button>
      <button class="btn secondary" type="button" data-act="go" data-tab="products">${esc(t("sell.goProducts"))}</button></div>`;
  }
  html += `<input type="search" id="search" placeholder="${esc(t("sell.search"))}" value="${esc(state.search)}" autocomplete="off">`;
  html += `<div id="sellGrid">${sellContent()}</div>`;
  return html;
}

// Sin buscar: primero las carpetas; dentro de una carpeta, sus productos. Al buscar, todo.
function sellContent() {
  const searching = state.search.trim() !== "";
  if (!searching && !state.sellCat) {
    return `<div class="folders">${CATEGORIES.map((cat) => {
      const items = sortedProducts().filter((p) => productCat(p) === cat);
      const cover = items.find((p) => Store.photoUrl(p.argazkia)) || items[0];
      const inCart = state.cart.filter((l) => items.some((p) => p.id === l.pid)).reduce((n, l) => n + l.qty, 0);
      return `<button type="button" class="folder" data-act="openCat" data-cat="${cat}">
        ${photoHtml(cover || { izena: t("cat." + cat) })}
        <span class="folder-body"><b>${esc(t("cat." + cat))}</b>
        <small>${esc(t("cat.count", { n: items.length }))}${inCart ? " · " + esc(t("sell.items", { n: inCart })) : ""}</small></span>
      </button>`;
    }).join("")}</div>`;
  }
  let head = "";
  if (!searching) {
    head = `<div class="row folder-head"><button class="btn small secondary" type="button" data-act="openCat" data-cat="">‹ ${esc(t("cat.back"))}</button>
      <h3 class="cat-title">${esc(t("cat." + state.sellCat))}</h3></div>`;
  }
  return head + `<div class="grid">${sellCards()}</div>`;
}

function sellCards() {
  const q = state.search.trim().toLowerCase();
  return sortedProducts()
    .filter((p) => (q ? String(p.izena).toLowerCase().includes(q) : !state.sellCat || productCat(p) === state.sellCat))
    .map((p) => {
      const sizes = sortSizes(p.tallak || []).map((size) => {
        const n = stockOf(p.id, size) - cartQty(p.id, size);
        const inCart = cartQty(p.id, size) > 0;
        const cls = ["size", n <= 0 ? "out" : isLow(n) ? "low" : "", inCart ? "incart" : ""].join(" ");
        return `<button type="button" class="${cls}" data-act="add" data-pid="${esc(p.id)}" data-size="${esc(size)}"
          aria-label="${esc(p.izena)} ${esc(sizeLabel(size))}">
          <b>${esc(sizeLabel(size))}</b><small>${esc(Math.max(0, n))}</small></button>`;
      }).join("");
      return `<article class="card">${photoHtml(p)}
        <div class="body"><div class="title"><b>${esc(p.izena)}</b><span class="price">${esc(moneyShort(p.prezioa))}</span></div>
        <div class="sizes">${sizes}</div></div></article>`;
    }).join("") || `<p class="muted">—</p>`;
}

// Barra del carrito: siempre visible al vender, con el número de prendas y el total.
// Al tocarla se abre el carrito, donde se quita cada producto por separado.
function renderCart() {
  const bar = $("#cartbar");
  const show = state.tab === "sales" && state.cart.length > 0;
  document.body.classList.toggle("has-cart", show);
  if (!show) { bar.hidden = true; bar.innerHTML = ""; return; }
  bar.hidden = false;
  bar.innerHTML = `<div class="wrap cart-sum">
    <button class="cart-open" type="button" data-act="openCart" aria-label="${esc(t("cart.open"))}">
      <span class="cart-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18l-2 11H5L3 6Zm4 14a1.5 1.5 0 1 0 0 .01M17 20a1.5 1.5 0 1 0 0 .01M3 6 2 3"/></svg>
        <span class="badge">${cartUnits()}</span></span>
      <span class="cart-label"><b>${esc(t("cart.title"))}</b><small>${esc(t("cart.see"))}</small></span>
    </button>
    <span class="total">${esc(money(cartTotal()))}</span>
    <button class="btn dark" type="button" data-act="openPay">${esc(t("sell.charge"))}</button>
  </div>`;
}

let cartSheetOpen = false;

function sheetCart() {
  const lines = state.cart.map((l, i) => {
    const p = productById(l.pid);
    return `<div class="cart-item">${photoHtml(p)}
      <div class="cart-item-body"><b>${esc(p ? p.izena : "?")}</b>
        <span class="small muted">${esc(sizeLabel(l.size))} · ${esc(moneyShort(p ? p.prezioa : 0))}</span>
        <span class="row"><span class="qty"><button type="button" data-act="qty" data-i="${i}" data-d="-1" aria-label="−">−</button><span>${l.qty}</span>
          <button type="button" data-act="qty" data-i="${i}" data-d="1" aria-label="+">+</button></span>
          <span class="amount">${esc(money((p ? p.prezioa : 0) * l.qty))}</span></span></div>
      <button class="btn small danger" type="button" data-act="removeLine" data-i="${i}" aria-label="${esc(t("cart.remove"))} ${esc(p ? p.izena : "")} ${esc(sizeLabel(l.size))}">${esc(t("cart.remove"))}</button>
    </div>`;
  }).join("");
  return `<h2 id="sheetTitle">${esc(t("cart.title"))} · ${esc(t("sell.items", { n: cartUnits() }))}</h2>
    <div class="cart-items">${lines}</div>
    <div class="cart-sum"><span class="muted">${esc(t("sell.total"))}</span><span class="total">${esc(money(cartTotal()))}</span></div>
    <div class="row"><button class="btn secondary grow" type="button" data-act="closeSheet">${esc(t("cart.keepSelling"))}</button>
      <button class="btn dark grow" type="button" data-act="openPay">${esc(t("sell.charge"))}</button></div>
    ${state.confirm === "clearCart"
      ? `<div class="confirm"><span>${esc(t("cart.clearAsk"))}</span>
         <button class="btn small danger" type="button" data-act="clearCart">${esc(t("sell.clear"))}</button>
         <button class="btn small secondary" type="button" data-act="noClear">${esc(t("common.cancel"))}</button></div>`
      : `<button class="btn small secondary" type="button" data-act="askClear">${esc(t("cart.clearAll"))}</button>`}`;
}

function openCart() {
  if (!state.cart.length) return;
  cartSheetOpen = true;
  openSheet(sheetCart());
}

// Después de cambiar el carrito: repinta la barra y, si está abierto, el carrito.
function cartChanged() {
  if (cartSheetOpen) {
    if (state.cart.length) $("#sheetBody").innerHTML = sheetCart();
    else closeSheet();
  }
  render();
}

// ---------- Cobro ----------
const pay = { method: null, received: "" };

function openPay() {
  if (!state.cart.length) return;
  const methods = enabledMethods();
  if (!methods.length) { toast(t("sell.noMethods")); return; }
  if (!methods.includes(pay.method)) pay.method = methods[0];
  pay.received = "";
  cartSheetOpen = false;
  openSheet(sheetPay());
}

function sheetPay() {
  const total = cartTotal();
  const methods = enabledMethods();
  let extra = "";
  if (pay.method === "cash") {
    const rec = parseMoney(pay.received);
    const notes = [500, 1000, 2000, 5000, 10000].filter((v) => v >= total).slice(0, 3);
    const quick = [total, ...notes].slice(0, 4);
    let box = "";
    if (rec != null) {
      const diff = rec - total;
      box = diff >= 0
        ? `<div class="change-box ok"><span>${esc(t("pay.change"))}</span><b>${esc(money(diff))}</b></div>`
        : `<div class="change-box missing"><span>${esc(t("pay.missing"))}</span><b>${esc(money(-diff))}</b></div>`;
    }
    extra = `<div class="field"><label for="received">${esc(t("pay.received"))}</label>
      <input type="text" inputmode="decimal" id="received" value="${esc(pay.received)}" placeholder="0,00" autocomplete="off"></div>
      <div class="quick">${quick.map((v) => `<button type="button" data-act="quickCash" data-v="${v}">${esc(moneyShort(v))}</button>`).join("")}</div>
      <div id="changeBox">${box}</div>`;
  } else if (pay.method === "card") {
    extra = `<p class="notice">${esc(t("pay.cardHelp"))}</p>`;
  } else if (pay.method === "bizum") {
    extra = `<p class="notice">${esc(t("pay.bizumHelp"))}</p>`;
  }
  return `<h2 id="sheetTitle">${esc(t("pay.title"))}</h2>
    <div class="big-amount">${esc(money(total))}</div>
    <div class="methods" role="group">${methods.map((m) =>
      `<button type="button" data-act="payMethod" data-m="${m}" aria-pressed="${pay.method === m}">${esc(t(METHOD_KEY[m]))}</button>`).join("")}</div>
    ${extra}
    <div class="row"><button class="btn secondary grow" type="button" data-act="closeSheet">${esc(t("pay.cancel"))}</button>
    <button class="btn grow" type="button" data-act="confirmPay">${esc(t("pay.done"))}</button></div>`;
}

function updateChangeBox() {
  const box = $("#changeBox");
  if (!box) return;
  const rec = parseMoney(pay.received);
  const total = cartTotal();
  if (rec == null) { box.innerHTML = ""; return; }
  const diff = rec - total;
  box.innerHTML = diff >= 0
    ? `<div class="change-box ok"><span>${esc(t("pay.change"))}</span><b>${esc(money(diff))}</b></div>`
    : `<div class="change-box missing"><span>${esc(t("pay.missing"))}</span><b>${esc(money(-diff))}</b></div>`;
}

function confirmPay() {
  if (!guardWrite()) return;
  const lines = state.cart.map((l) => {
    const p = productById(l.pid);
    return { p: l.pid, izena: p ? p.izena : "?", talla: l.size, kop: l.qty, prezioa: p ? Number(p.prezioa) || 0 : 0 };
  });
  const total = lines.reduce((s, l) => s + l.prezioa * l.kop, 0);
  const sale = {
    at: Date.now(),
    kontzertua: state.settings.aktiboa || null,
    lerroak: lines,
    guztira: total,
    modua: pay.method,
    ezeztatua: false,
  };
  if (pay.method === "cash") {
    const rec = parseMoney(pay.received);
    if (rec != null) sale.jasotakoa = rec;
  }
  // Aviso si alguna talla se queda en negativo (el stock puede estar mal contado: no bloqueamos la venta).
  const warn = lines.find((l) => stockOf(l.p, l.talla) - l.kop < 0);
  Store.set(COL.sales, Store.newId(), sale);
  state.cart = [];
  closeSheet();
  toast(warn ? t("pay.stockWarn", { name: warn.izena, size: sizeLabel(warn.talla) }) : t("pay.saved", { total: money(total) }));
  render();
}

// ---------- Resumen ----------
function viewSummary() {
  const sel = state.summaryConcert ?? state.settings.aktiboa ?? "all";
  const concerts = [...state.concerts].sort((a, b) => String(b.data).localeCompare(String(a.data)));
  const options = [`<option value="all" ${sel === "all" ? "selected" : ""}>${esc(t("sum.all"))}</option>`]
    .concat(concerts.map((c) => `<option value="${esc(c.id)}" ${sel === c.id ? "selected" : ""}>${esc(c.izena)} · ${esc(fmtDate(c.data))}</option>`))
    .concat([`<option value="none" ${sel === "none" ? "selected" : ""}>${esc(t("sum.noConcert"))}</option>`]);

  const sales = state.sales
    .filter((s) => sel === "all" || (sel === "none" ? !s.kontzertua || !concertById(s.kontzertua) : s.kontzertua === sel))
    .sort((a, b) => b.at - a.at);
  const valid = sales.filter((s) => !s.ezeztatua);
  const total = valid.reduce((s, x) => s + (Number(x.guztira) || 0), 0);
  const units = valid.reduce((s, x) => s + (x.lerroak || []).reduce((u, l) => u + (Number(l.kop) || 0), 0), 0);
  const byMethod = Object.fromEntries(METHODS.map((m) => [m, 0]));
  valid.forEach((s) => { byMethod[s.modua] = (byMethod[s.modua] || 0) + (Number(s.guztira) || 0); });

  const top = new Map();
  valid.forEach((s) => (s.lerroak || []).forEach((l) => {
    const k = l.izena;
    top.set(k, (top.get(k) || 0) + (Number(l.kop) || 0));
  }));
  const topList = [...top.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const topMax = topList.length ? topList[0][1] : 1;

  let html = `<div class="field"><label for="sumConcert">${esc(t("sum.concert"))}</label><select id="sumConcert">${options.join("")}</select></div>`;
  html += `<div class="kpis">
    <div class="kpi main"><small>${esc(t("sum.total"))}</small><b>${esc(money(total))}</b></div>
    <div class="kpi"><small>${esc(t("sum.count"))}</small><b>${valid.length}</b></div>
    <div class="kpi"><small>${esc(t("sum.units"))}</small><b>${units}</b></div>
  </div>`;
  html += `<section class="panel"><h3>${esc(t("sum.byMethod"))}</h3><div class="kpis">${METHODS.map((m) =>
    `<div class="kpi"><small>${esc(t(METHOD_KEY[m]))}</small><b>${esc(money(byMethod[m]))}</b></div>`).join("")}</div></section>`;

  // Comparar con SumUp (solo para un concierto concreto)
  if (sel !== "all" && sel !== "none") {
    const app = state.settings.sumup && state.settings.sumup[sel];
    let result = "";
    if (app != null) {
      const diff = app - byMethod.card;
      result = diff === 0 ? `<span class="pill">${esc(t("sum.sumupOk"))}</span>`
        : `<span class="pill bad">${esc(t("sum.sumupDiff", { diff: (diff > 0 ? "+" : "−") + money(Math.abs(diff)) }))}</span>`;
    }
    html += `<section class="panel"><h3>${esc(t("sum.sumupTitle"))}</h3>
      <p class="muted small">${esc(t("sum.sumupHelp"))}</p>
      <div class="row"><div class="field grow"><label for="sumupInput">${esc(t("sum.sumupApp"))}</label>
      <input type="text" inputmode="decimal" id="sumupInput" data-concert="${esc(sel)}" value="${app != null ? esc((app / 100).toFixed(2).replace(".", ",")) : ""}" placeholder="0,00"></div>
      <div>${result}</div></div></section>`;
  }

  if (topList.length) {
    html += `<section class="panel"><h3>${esc(t("sum.top"))}</h3><div class="list">${topList.map(([name, n]) =>
      `<div class="list-item"><span>${esc(name)}</span><span class="amount">${n}</span>
       <div class="bar" style="grid-column:1/-1"><i style="width:${Math.round((n / topMax) * 100)}%"></i></div></div>`).join("")}</div></section>`;
  }

  html += `<section class="panel"><h3>${esc(t("sum.list"))}</h3>`;
  if (!sales.length) html += `<p class="muted">${esc(t("sum.none"))}</p>`;
  else {
    html += `<div class="list">${sales.map((s) => {
      const items = (s.lerroak || []).map((l) => `${l.kop}× ${esc(l.izena)} (${esc(sizeLabel(l.talla))})`).join(", ");
      const tags = [
        `<span class="pill">${esc(t(METHOD_KEY[s.modua] || "pay.cash"))}</span>`,
        s.ezeztatua ? `<span class="pill bad">${esc(t("sum.cancelled"))}</span>` : "",
        s._pending ? `<span class="pill warn">${esc(t("sum.pending"))}</span>` : "",
      ].join(" ");
      const confirming = state.confirm === "sale:" + s.id;
      return `<div class="list-item ${s.ezeztatua ? "cancelled" : ""}">
        <div><div class="small muted">${esc(fmtDateTime(s.at))} ${tags}</div><div>${items}</div></div>
        <div class="amount">${esc(money(s.guztira))}
          ${s.ezeztatua ? "" : `<div><button class="btn small danger" type="button" data-act="askCancel" data-id="${esc(s.id)}">${esc(t("sum.cancel"))}</button></div>`}</div>
        ${confirming ? `<div class="confirm"><span>${esc(t("sum.cancelAsk"))}</span>
          <button class="btn small danger" type="button" data-act="doCancel" data-id="${esc(s.id)}">${esc(t("sum.cancelYes"))}</button>
          <button class="btn small secondary" type="button" data-act="noConfirm">${esc(t("common.cancel"))}</button></div>` : ""}
      </div>`;
    }).join("")}</div>`;
  }
  html += `</section>`;
  return html;
}

function cancelSale(id) {
  if (!guardWrite()) return;
  const s = state.sales.find((x) => x.id === id);
  if (!s || s.ezeztatua) return;
  // Si el stock se volvió a contar después de esta venta, devolvemos las prendas a mano.
  for (const l of s.lerroak || []) {
    const st = state.stock.get(l.p);
    const base = st && st.tallak && st.tallak[l.talla];
    if (base && Number(base.at) >= Number(s.at) && productById(l.p)) {
      setStock(l.p, l.talla, stockOf(l.p, l.talla) + (Number(l.kop) || 0));
      stockCache = null;
    }
  }
  Store.update(COL.sales, id, { ezeztatua: true, ezeztatuAt: Date.now() });
  state.confirm = null;
}

// ---------- Stock ----------
function viewStock() {
  const products = sortedProducts();
  let units = 0, value = 0, lowCount = 0;
  products.forEach((p) => (p.tallak || []).forEach((size) => {
    const n = Math.max(0, stockOf(p.id, size));
    units += n;
    value += n * (Number(p.prezioa) || 0);
    if (isLow(stockOf(p.id, size))) lowCount++;
  }));
  let html = stockSwitch() + `
    <div class="kpis">
      <div class="kpi main"><small>${esc(t("stock.value"))}</small><b>${esc(money(value))}</b></div>
      <div class="kpi"><small>${esc(t("stock.units"))}</small><b>${units}</b></div>
      <div class="kpi"><small>${esc(t("stock.low"))}</small><b style="color:var(--warn)">${lowCount}</b></div>
    </div>`;
  if (!products.length) return html + `<div class="empty"><p>${esc(t("stock.none"))}</p>
    <button class="btn" type="button" data-act="go" data-tab="products">${esc(t("sell.goProducts"))}</button></div>`;
  html += `<label class="check"><input type="checkbox" id="onlyLow" ${state.onlyLow ? "checked" : ""}> ${esc(t("stock.onlyLow"))}</label>`;
  let lastCat = null;
  const items = products.map((p) => {
    const sizes = sortSizes(p.tallak || []).filter((s) => !state.onlyLow || isLow(stockOf(p.id, s)));
    if (!sizes.length) return "";
    const cat = productCat(p);
    const header = cat !== lastCat ? catHeader(cat) : "";
    lastCat = cat;
    return header + `<section class="panel stock-item">${photoHtml(p)}
      <div><div class="row spread"><b>${esc(p.izena)}</b><span class="muted small">${esc(moneyShort(p.prezioa))}</span></div>
      <div class="stock-sizes">${sizes.map((size) => {
        const n = stockOf(p.id, size);
        return `<div class="stock-size ${isLow(n) ? "low" : ""}"><b>${esc(sizeLabel(size))}</b>
          <span class="qty"><button type="button" data-act="stockStep" data-pid="${esc(p.id)}" data-size="${esc(size)}" data-d="-1" aria-label="−">−</button></span>
          <input type="number" inputmode="numeric" min="0" value="${n}" data-stock-pid="${esc(p.id)}" data-stock-size="${esc(size)}" aria-label="${esc(p.izena)} ${esc(sizeLabel(size))}">
          <span class="qty"><button type="button" data-act="stockStep" data-pid="${esc(p.id)}" data-size="${esc(size)}" data-d="1" aria-label="+">+</button></span>
        </div>`;
      }).join("")}</div></div></section>`;
  }).join("");
  html += items || `<p class="muted">${esc(t("stock.allGood"))}</p>`;
  return html;
}

// ---------- Productos ----------
function viewProducts() {
  const products = sortedProducts();
  let html = stockSwitch() + `<div class="row spread"><h2>${esc(t("prod.title"))}</h2>
    <button class="btn" type="button" data-act="newProduct">+ ${esc(t("prod.new"))}</button></div>`;
  if (!products.length) {
    return html + `<div class="empty"><p>${esc(t("prod.none"))}</p>
      <button class="btn" type="button" data-act="loadCatalog">${esc(t("set.catalog"))}</button>
      <p class="small">${esc(t("prod.importHint"))}</p>
      <button class="btn secondary" type="button" data-act="go" data-tab="more">${esc(t("tab.more"))}</button></div>`;
  }
  html += CATEGORIES.map((cat) => {
    const items = products.filter((p) => productCat(p) === cat);
    if (!items.length) return "";
    return catHeader(cat) + `<section class="panel"><div class="list">${items.map((p) => `
    <div class="prod-row">${photoHtml(p)}
      <div><b>${esc(p.izena)}</b><div class="small muted">${esc(moneyShort(p.prezioa))} · ${sortSizes(p.tallak || []).map((s) => esc(sizeLabel(s))).join(" · ")}</div></div>
      <button class="btn small secondary" type="button" data-act="editProduct" data-id="${esc(p.id)}">${esc(t("prod.edit").split(" ")[0])}</button>
    </div>`).join("")}</div></section>`;
  }).join("");
  return html;
}

let editing = null; // copia del producto que se edita

function openProduct(id) {
  const p = id ? productById(id) : null;
  editing = p
    ? { id: p.id, izena: p.izena, prezioa: p.prezioa, tallak: [...(p.tallak || [])], argazkia: p.argazkia || null, ordena: p.ordena ?? 0, mota: productCat(p), isNew: false, confirmDelete: false }
    : { id: Store.newId(), izena: "", prezioa: 1500, tallak: ["XS", "S", "M", "L", "XL", "XXL"], argazkia: null, ordena: Date.now(), mota: state.sellCat || "arropa", isNew: true, confirmDelete: false };
  openSheet(sheetProduct());
}

function sheetProduct() {
  const e = editing;
  const sizes = [...SIZE_ORDER, ...e.tallak.filter((s) => !SIZE_ORDER.includes(s))];
  const canPhoto = Store.canUploadPhotos();
  return `<h2 id="sheetTitle">${esc(e.isNew ? t("prod.new") : t("prod.edit"))}</h2>
    <div class="photo-edit">${photoHtml(e)}
      <div class="row">${canPhoto
        ? `<button class="btn small secondary" type="button" data-act="pickPhoto">${esc(t("prod.photoPick"))}</button>
           ${e.argazkia ? `<button class="btn small secondary" type="button" data-act="removePhoto">${esc(t("prod.photoRemove"))}</button>` : ""}`
        : `<span class="small muted">${esc(t("prod.photoNoPerm"))}</span>`}</div></div>
    <div class="field"><label for="pName">${esc(t("prod.name"))}</label><input type="text" id="pName" value="${esc(e.izena)}" autocomplete="off"></div>
    <div class="field"><span class="label">${esc(t("cat.label"))}</span>
      <div class="seg" role="group">${CATEGORIES.map((c) =>
        `<button type="button" data-act="setCat" data-cat="${c}" aria-pressed="${e.mota === c}">${esc(t("cat." + c))}</button>`).join("")}</div></div>
    <div class="field"><label for="pPrice">${esc(t("prod.price"))}</label>
      <input type="text" inputmode="decimal" id="pPrice" value="${esc((e.prezioa / 100).toFixed(2).replace(".", ","))}"></div>
    <div class="field"><span class="label">${esc(t("prod.sizes"))}</span>
      <div class="size-picker">${sizes.map((s) =>
        `<button type="button" data-act="toggleSize" data-size="${esc(s)}" aria-pressed="${e.tallak.includes(s)}">${esc(sizeLabel(s))}</button>`).join("")}</div>
      <div class="row"><input type="text" id="pOtherSize" placeholder="${esc(t("prod.otherSize"))}" class="grow" style="flex:1 1 120px">
        <button class="btn small secondary" type="button" data-act="addSize">${esc(t("prod.add"))}</button></div></div>
    <div class="row"><button class="btn secondary grow" type="button" data-act="closeSheet">${esc(t("common.cancel"))}</button>
      <button class="btn grow" type="button" data-act="saveProduct">${esc(t("prod.save"))}</button></div>
    ${e.isNew ? "" : e.confirmDelete
      ? `<div class="confirm"><span>${esc(t("prod.deleteAsk"))}</span>
         <button class="btn small danger" type="button" data-act="deleteProduct">${esc(t("prod.deleteYes"))}</button>
         <button class="btn small secondary" type="button" data-act="noDelete">${esc(t("common.cancel"))}</button></div>`
      : `<button class="btn danger" type="button" data-act="askDelete">${esc(t("prod.delete"))}</button>`}`;
}

// Guarda lo que hay escrito en el formulario antes de repintarlo.
function readProductForm() {
  if (!editing) return;
  const n = $("#pName"), pr = $("#pPrice");
  if (n) editing.izena = n.value;
  if (pr) { const v = parseMoney(pr.value); if (v != null) editing.prezioa = v; }
}

function refreshProductSheet() {
  readProductForm();
  $("#sheetBody").innerHTML = sheetProduct();
}

function commitProduct() {
  if (!guardWrite()) return;
  readProductForm();
  const e = editing;
  const name = e.izena.trim();
  if (!name) { toast(t("prod.needName")); $("#pName")?.focus(); return; }
  if (!e.tallak.length) { toast(t("prod.needSize")); return; }
  // "Bakarra" no se mezcla con otras tallas.
  const tallak = e.tallak.includes(ONE_SIZE) && e.tallak.length > 1 ? e.tallak.filter((s) => s !== ONE_SIZE) : e.tallak;
  saveProduct({ id: e.id, izena: name, prezioa: e.prezioa, tallak: sortSizes(tallak), argazkia: e.argazkia || null, ordena: e.ordena, mota: e.mota });
  if (e.isNew) {
    Store.set(COL.stock, e.id, { tallak: Object.fromEntries(tallak.map((s) => [s, { n: 0, at: Date.now() }])) });
  }
  editing = null;
  closeSheet();
  toast(t("prod.saved"));
}

function deleteProduct() {
  if (!guardWrite() || !editing) return;
  Store.remove(COL.products, editing.id);
  Store.remove(COL.stock, editing.id);
  state.cart = state.cart.filter((l) => l.pid !== editing.id);
  editing = null;
  closeSheet();
  toast(t("prod.deleted"));
}

// ---------- Agenda ----------
function concertRow(c) {
  const active = c.id === state.settings.aktiboa;
  const confirming = state.confirm === "concert:" + c.id;
  return `<div class="concert-row ${active ? "active" : ""}">
    <button class="concert-open" type="button" data-act="openConcert" data-id="${esc(c.id)}">
      <b>${esc(c.izena)}</b><span class="small muted">${esc(fmtDate(c.data))} · ${esc(t("ev.open"))} ›</span></button>
    <div class="row">${active ? `<span class="pill">${esc(t("set.concertActive"))}</span>`
      : `<button class="btn small secondary" type="button" data-act="useConcert" data-id="${esc(c.id)}">${esc(t("set.concertUse"))}</button>`}
      <button class="btn small danger" type="button" data-act="askDelConcert" data-id="${esc(c.id)}" aria-label="${esc(t("set.concertDelete"))}">✕</button></div>
    ${confirming ? `<div class="confirm"><span>${esc(t("set.concertDeleteAsk"))}</span>
      <button class="btn small danger" type="button" data-act="delConcert" data-id="${esc(c.id)}">${esc(t("set.concertDelete"))}</button>
      <button class="btn small secondary" type="button" data-act="noConfirm">${esc(t("common.cancel"))}</button></div>` : ""}
  </div>`;
}

function viewAgenda() {
  const now = today();
  const next = state.concerts.filter((c) => String(c.data || "") >= now)
    .sort((a, b) => String(a.data).localeCompare(String(b.data)));
  const past = state.concerts.filter((c) => String(c.data || "") < now)
    .sort((a, b) => String(b.data).localeCompare(String(a.data)));
  let html = `<h2>${esc(t("agenda.title"))}</h2>`;
  html += `<section class="panel"><h3>${esc(t("set.concertAdd"))}</h3>
    <p class="small muted">${esc(t("set.concertHelp"))}</p>
    <div class="row"><div class="field grow" style="flex:2 1 160px"><label for="cName">${esc(t("set.concertName"))}</label><input type="text" id="cName" autocomplete="off"></div>
    <div class="field grow" style="flex:1 1 130px"><label for="cDate">${esc(t("set.concertDate"))}</label><input type="date" id="cDate" value="${now}"></div></div>
    <button class="btn" type="button" data-act="addConcert">${esc(t("set.concertAdd"))}</button></section>`;
  html += `<section class="panel"><h3>${esc(t("agenda.next"))}</h3><div class="list">${next.length ? next.map(concertRow).join("")
    : `<p class="muted">${esc(t("agenda.noNext"))}</p>`}</div></section>`;
  html += `<section class="panel"><h3>${esc(t("agenda.past"))}</h3><div class="list">${past.length ? past.map(concertRow).join("")
    : `<p class="muted">${esc(t("agenda.noPast"))}</p>`}</div></section>`;
  html += soonPanel("agenda.loadTitle", "agenda.loadSoon");
  return html;
}

// ---------- Ventas y gastos de cada concierto ----------
// Los gastos van dentro del concierto: gastuak = { id: { kontzeptua, zenbatekoa (céntimos), ezabatua } }.
// Cada gasto tiene su clave, así dos móviles apuntando a la vez no se pisan.
function expensesOf(c) {
  return Object.entries((c && c.gastuak) || {})
    .map(([id, g]) => ({ id, ...g }))
    .filter((g) => !g.ezabatua)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

function concertTotals(c) {
  const sales = state.sales.filter((s) => !s.ezeztatua && s.kontzertua === c.id);
  const income = sales.reduce((n, s) => n + (Number(s.guztira) || 0), 0);
  const spent = expensesOf(c).reduce((n, g) => n + (Number(g.zenbatekoa) || 0), 0);
  return { sales, income, spent, result: income - spent };
}

function signedMoney(cents) { return (cents < 0 ? "−" : "") + money(Math.abs(cents)); }

function resultKpis(income, spent) {
  return `<div class="kpis">
    <div class="kpi"><small>${esc(t("ev.income"))}</small><b>${esc(money(income))}</b></div>
    <div class="kpi"><small>${esc(t("ev.spent"))}</small><b>${esc(money(spent))}</b></div>
    <div class="kpi main"><small>${esc(t("ev.result"))}</small><b>${esc(signedMoney(income - spent))}</b></div></div>`;
}

// Barras horizontales, todas en la misma escala. rows: [{ label, value, kind }]
function barChart(rows, label) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return `<div class="hbars" role="img" aria-label="${esc(label + ": " + rows.map((r) => r.label + " " + money(r.value)).join(", "))}">${rows.map((r) => `
    <div class="hbar"><span class="hbar-label">${esc(r.label)}</span><span class="hbar-value">${esc(money(r.value))}</span>
      <span class="hbar-track">${r.value > 0 ? `<i class="${r.kind}" style="width:${Math.max(1, (r.value / max) * 100)}%"></i>` : ""}</span></div>`).join("")}</div>`;
}

let concertSheetId = null;

function sheetConcert() {
  const c = concertById(concertSheetId);
  if (!c) return "";
  const tot = concertTotals(c);
  const expenses = expensesOf(c);
  const byCat = new Map();
  tot.sales.forEach((s) => (s.lerroak || []).forEach((l) => {
    const cat = productCat(productById(l.p) || { izena: l.izena, tallak: [l.talla] });
    byCat.set(cat, (byCat.get(cat) || 0) + (Number(l.prezioa) || 0) * (Number(l.kop) || 0));
  }));
  const spentRows = new Map();
  expenses.forEach((g) => spentRows.set(g.kontzeptua, (spentRows.get(g.kontzeptua) || 0) + (Number(g.zenbatekoa) || 0)));
  let html = `<div class="row spread"><h2 id="sheetTitle">${esc(c.izena)}</h2><span class="muted small">${esc(fmtDate(c.data))}</span></div>`;
  html += resultKpis(tot.income, tot.spent);
  html += `<section class="chart-block"><h3>${esc(t("ev.chartTitle"))}</h3>${tot.income || tot.spent
    ? barChart([{ label: t("ev.income"), value: tot.income, kind: "income" }, { label: t("ev.spent"), value: tot.spent, kind: "spent" }], t("ev.chartTitle"))
    : `<p class="muted">${esc(t("ev.empty"))}</p>`}</section>`;
  if (byCat.size) {
    html += `<section class="chart-block"><h3>${esc(t("ev.byCat"))}</h3>${barChart(
      CATEGORIES.map((cat) => ({ label: t("cat." + cat), value: byCat.get(cat) || 0, kind: "income" })), t("ev.byCat"))}</section>`;
  }
  if (spentRows.size > 1) {
    html += `<section class="chart-block"><h3>${esc(t("ev.byExpense"))}</h3>${barChart(
      [...spentRows].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value, kind: "spent" })), t("ev.byExpense"))}</section>`;
  }
  html += `<section class="chart-block"><h3>${esc(t("ev.expenses"))}</h3>
    ${expenses.length ? `<div class="list">${expenses.map((g) => `<div class="expense-row"><span>${esc(g.kontzeptua)}</span>
      <span class="amount">${esc(money(g.zenbatekoa))}</span>
      ${state.confirm === "expense:" + g.id
        ? `<div class="confirm"><span>${esc(t("ev.removeAsk"))}</span>
           <button class="btn small danger" type="button" data-act="removeExpense" data-id="${esc(g.id)}">${esc(t("cart.remove"))}</button>
           <button class="btn small secondary" type="button" data-act="noRemoveExpense">${esc(t("common.cancel"))}</button></div>`
        : `<button class="btn small danger" type="button" data-act="askRemoveExpense" data-id="${esc(g.id)}" aria-label="${esc(t("cart.remove"))} ${esc(g.kontzeptua)}">✕</button>`}
      </div>`).join("")}</div>` : `<p class="muted small">${esc(t("ev.noExpenses"))}</p>`}
    <div class="row"><div class="field grow" style="flex:2 1 150px"><label for="gName">${esc(t("ev.concept"))}</label><input type="text" id="gName" autocomplete="off" placeholder="${esc(t("ev.conceptHint"))}"></div>
      <div class="field grow" style="flex:1 1 100px"><label for="gAmount">${esc(t("ev.amount"))}</label><input type="text" inputmode="decimal" id="gAmount" autocomplete="off" placeholder="0,00"></div></div>
    <button class="btn" type="button" data-act="addExpense">${esc(t("ev.add"))}</button></section>`;
  html += `<button class="btn secondary" type="button" data-act="closeSheet">${esc(t("common.close"))}</button>`;
  return html;
}

// Repinta la hoja del concierto, salvo si alguien está escribiendo en ella.
function refreshConcertSheet(force = false) {
  if (!concertSheetId) return;
  if (!concertById(concertSheetId)) { closeSheet(); return; }
  if (!force && ["gName", "gAmount"].some((id) => document.activeElement?.id === id || $("#" + id)?.value)) return;
  $("#sheetBody").innerHTML = sheetConcert();
}

function addExpense() {
  if (!guardWrite()) return;
  const name = $("#gName").value.trim();
  const amount = parseMoney($("#gAmount").value);
  if (!name) { toast(t("ev.needConcept")); $("#gName").focus(); return; }
  if (!amount) { toast(t("ev.needAmount")); $("#gAmount").focus(); return; }
  Store.update(COL.concerts, concertSheetId, { gastuak: { [Store.newId()]: { kontzeptua: name, zenbatekoa: amount } } });
  refreshConcertSheet(true);
}

// ---------- Gráfica general ----------
let trendSelected = null;

function trendData() {
  return state.concerts.map((c) => ({ c, ...concertTotals(c) }))
    .filter((r) => r.income || r.spent)
    .sort((a, b) => String(a.c.data).localeCompare(String(b.c.data)));
}

function niceMax(cents) {
  const v = Math.max(1, cents / 100);
  const pow = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 4, 5, 10].map((m) => m * pow).find((m) => m >= v) * 100;
}

function viewTrend() {
  const all = trendData();
  const loose = state.sales.filter((s) => !s.ezeztatua && (!s.kontzertua || !concertById(s.kontzertua)))
    .reduce((n, s) => n + (Number(s.guztira) || 0), 0);
  const income = all.reduce((n, r) => n + r.income, 0) + loose;
  const spent = all.reduce((n, r) => n + r.spent, 0);
  let html = `<section class="panel"><h3>${esc(t("trend.title"))}</h3>${resultKpis(income, spent)}`;
  if (!all.length) return html + `<p class="muted">${esc(t("ev.empty"))}</p></section>`;

  const rows = all.slice(-6);
  const sel = rows.find((r) => r.c.id === trendSelected) || rows[rows.length - 1];
  const W = 320, H = 190, L = 46, T = 10, B = 24;
  const max = niceMax(Math.max(...rows.map((r) => Math.max(r.income, r.spent))));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const step = (W - L) / rows.length;
  const bw = Math.min(18, (step - 12) / 2);
  const col = (x, v, kind) => {
    if (v <= 0) return "";
    const top = y(v), base = y(0), r = Math.min(4, base - top, bw / 2);
    return `<path class="${kind}" d="M${x} ${base}V${top + r}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${base}Z"/>`;
  };
  html += `<div class="legend"><span><i class="income"></i>${esc(t("ev.income"))}</span><span><i class="spent"></i>${esc(t("ev.spent"))}</span></div>
    <svg class="trend" viewBox="0 0 ${W} ${H}" role="group" aria-label="${esc(t("trend.title"))}">
    ${[0, max / 2, max].map((v) => `<line class="gridline" x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/>
      <text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${esc(moneyShort(v))}</text>`).join("")}
    ${rows.map((r, i) => {
      const cx = L + step * i + step / 2;
      const [, m, d] = String(r.c.data || "").split("-");
      return `<g class="trend-group ${r === sel ? "selected" : ""}" data-act="trendSelect" data-id="${esc(r.c.id)}" role="button" tabindex="0" aria-pressed="${r === sel}"
        aria-label="${esc(`${r.c.izena}, ${t("ev.income")} ${money(r.income)}, ${t("ev.spent")} ${money(r.spent)}`)}">
        <rect class="hit" x="${L + step * i + 1}" y="${T}" width="${step - 2}" height="${H - T}" rx="6"/>
        ${col(cx - bw - 1, r.income, "income")}${col(cx + 1, r.spent, "spent")}
        <text x="${cx}" y="${H - 7}" text-anchor="middle">${esc(m && d ? `${m}/${d}` : "—")}</text></g>`;
    }).join("")}</svg>
    <p class="trend-detail" aria-live="polite"><b>${esc(sel.c.izena)}</b> · ${esc(fmtDate(sel.c.data))}<br>
      ${esc(t("ev.income"))} ${esc(money(sel.income))} · ${esc(t("ev.spent"))} ${esc(money(sel.spent))} · <b>${esc(t("ev.result"))} ${esc(signedMoney(sel.result))}</b></p>
    <p class="muted small">${esc(t("trend.hint"))}</p>
    <details><summary>${esc(t("trend.table"))}</summary><div class="table-wrap"><table class="trend-table">
      <thead><tr><th>${esc(t("sum.concert"))}</th><th>${esc(t("ev.income"))}</th><th>${esc(t("ev.spent"))}</th><th>${esc(t("ev.result"))}</th></tr></thead>
      <tbody>${[...all].reverse().map((r) => `<tr><td>${esc(r.c.izena)}</td><td>${esc(money(r.income))}</td><td>${esc(money(r.spent))}</td><td>${esc(signedMoney(r.result))}</td></tr>`).join("")}
      ${loose ? `<tr><td>${esc(t("sum.noConcert"))}</td><td>${esc(money(loose))}</td><td>${esc(money(0))}</td><td>${esc(money(loose))}</td></tr>` : ""}</tbody></table></div></details></section>`;
  return html;
}

// ---------- Finanzas ----------
function viewFinance() {
  return `<h2>${esc(t("fin.title"))}</h2>` + viewTrend() + viewSummary()
    + soonPanel("fin.invoicesTitle", "fin.invoicesSoon")
    + soonPanel("fin.balanceTitle", "fin.balanceSoon");
}

// ---------- Más: fans y ajustes ----------
function viewMore() {
  return soonPanel("fans.title", "fans.soon") + viewSettings();
}

// ---------- Ajustes ----------
function viewSettings() {
  const s = state.settings;
  let html = `<h2>${esc(t("set.title"))}</h2>`;

  html += `<section class="panel"><h3>${esc(t("set.methods"))}</h3>${METHODS.map((m) =>
    `<label class="check"><input type="checkbox" data-method="${m}" ${s.moduak && s.moduak[m] === false ? "" : "checked"}> ${esc(t(METHOD_KEY[m]))}</label>`).join("")}
    <p class="small muted">${esc(t("pay.cardHelp"))}</p></section>`;

  html += `<section class="panel"><h3>${esc(t("set.lowStock"))}</h3>
    <div class="field"><label for="lowStock">${esc(t("set.lowStockHelp"))}</label>
    <input type="number" inputmode="numeric" min="0" id="lowStock" value="${esc(s.baxua)}" style="max-width:120px"></div></section>`;

  html += `<section class="panel"><h3>${esc(t("set.data"))}</h3>
    <div class="row"><button class="btn secondary" type="button" data-act="exportSales">${esc(t("set.exportSales"))}</button>
    <button class="btn secondary" type="button" data-act="exportStock">${esc(t("set.exportStock"))}</button></div>
    <button class="btn secondary" type="button" data-act="loadCatalog">${esc(t("set.catalog"))}</button>
    <button class="btn secondary" type="button" data-act="importCsv">${esc(t("set.import"))}</button>
    <p class="small muted">${esc(t("set.importHelp"))}</p></section>`;

  html += `<section class="panel"><h3>${esc(t("set.about"))}</h3>
    <p class="small muted">${esc(Store.mode === "local" ? t("set.aboutLocal") : t("set.aboutDb"))}</p>
    ${Store.mode === "sheets" ? `<button class="btn secondary" type="button" data-act="forgetPin">${esc(t("pin.forget"))}</button>` : ""}</section>`;
  return html;
}

// ---------- CSV (Excel) ----------
function csvCell(v) {
  const s = String(v ?? "");
  return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function csvMoney(cents) { return ((Number(cents) || 0) / 100).toFixed(2).replace(".", ","); }
function csv(rows) { return "﻿" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n") + "\r\n"; }

function exportSales() {
  const rows = [["Data", "Ordua", "Kontzertua", "Produktua", "Talla", "Kopurua", "Prezioa", "Guztira", "Ordainketa", "Egoera"]];
  [...state.sales].sort((a, b) => a.at - b.at).forEach((s) => {
    const c = concertById(s.kontzertua);
    const d = new Date(s.at);
    const date = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    (s.lerroak || []).forEach((l) => rows.push([
      date, fmtTime(s.at), c ? c.izena : "", l.izena, sizeLabel(l.talla), l.kop, csvMoney(l.prezioa), csvMoney(l.prezioa * l.kop),
      t(METHOD_KEY[s.modua] || "pay.cash"), s.ezeztatua ? t("sum.cancelled") : "OK",
    ]));
  });
  Store.download("salmentak-" + today() + ".csv", csv(rows)).then(() => toast(t("set.exported"))).catch(() => {});
}

function exportStock() {
  const rows = [["Produktua", "Talla", "Unitateak", "Prezioa", "Balioa"]];
  sortedProducts().forEach((p) => sortSizes(p.tallak || []).forEach((size) => {
    const n = Math.max(0, stockOf(p.id, size));
    rows.push([p.izena, sizeLabel(size), n, csvMoney(p.prezioa), csvMoney(n * p.prezioa)]);
  }));
  Store.download("stocka-" + today() + ".csv", csv(rows)).then(() => toast(t("set.exported"))).catch(() => {});
}

function parseCsv(text) {
  text = text.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/)[0] || "";
  const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ";" : ",";
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

function importCsv(text) {
  if (!guardWrite()) return;
  const rows = parseCsv(text);
  if (rows.length < 2) { toast(t("set.importNone")); return; }
  const head = rows[0].map((h) => h.toLowerCase());
  const find = (re) => head.findIndex((h) => re.test(h));
  const iName = find(/produc|produk|izena|nombre|name/);
  const iPrice = find(/preci|prezio|price/);
  const iSizes = find(/talla|size/);
  const iUnits = find(/unidad|unitate|kopuru|stock|units/);
  const iPhoto = find(/argazki|foto|photo/);
  const iCat = find(/mota|categor|tipo|karpeta|carpeta/);
  if (iName < 0) { toast(t("set.importNone")); return; }

  const byName = new Map(state.products.map((p) => [String(p.izena).trim().toLowerCase(), p]));
  const existing = new Set(byName.keys());
  let order = Date.now();
  let count = 0;
  let photos = 0;
  for (const r of rows.slice(1)) {
    const name = String(r[iName] || "").replace(/\s*\(añadida por .*?\)\s*$/i, "").trim();
    if (!name) continue;
    // Foto: nombre de un archivo de img/produktuak/ (las fotos que vienen con la app)
    const photo = iPhoto >= 0 ? String(r[iPhoto] || "").trim() : "";
    const argazkia = /^[\w.-]+\.(jpe?g|png|webp)$/i.test(photo) ? "img/produktuak/" + photo : null;
    if (existing.has(name.toLowerCase())) {
      // Ya existe: no se duplica, pero si no tiene foto se le pone la de la lista.
      const p = byName.get(name.toLowerCase());
      if (p && !p.argazkia && argazkia) { saveProduct({ ...p, argazkia }); photos++; }
      continue;
    }
    const price = iPrice >= 0 ? parseMoney(r[iPrice]) ?? 0 : 0;
    let sizes = iSizes >= 0 ? String(r[iSizes] || "").split(/[,/·|]+/).map((s) => s.trim()).filter(Boolean) : [];
    sizes = sizes.map((s) => (/^(bakarra|única|unica|one size|tu)$/i.test(s) ? ONE_SIZE : s.toUpperCase()));
    if (!sizes.length) sizes = [ONE_SIZE];
    // Unidades: "0", "12" (una sola talla) o "S 10 · M 10 · L 2"
    const units = {};
    const raw = iUnits >= 0 ? String(r[iUnits] || "").trim() : "";
    if (/^\d+$/.test(raw) && sizes.length === 1) units[sizes[0]] = Number(raw);
    else raw.split(/[·,;|]+/).forEach((part) => {
      const m = part.trim().match(/^(\S+)\s*[:=]?\s*(\d+)$/);
      if (m) units[m[1].toUpperCase() === "BAKARRA" ? ONE_SIZE : m[1].toUpperCase()] = Number(m[2]);
    });
    const id = Store.newId();
    const now = Date.now();
    const catText = iCat >= 0 ? String(r[iCat] || "").trim().toLowerCase() : "";
    const mota = CATEGORIES.find((c) => c === catText || t("cat." + c).toLowerCase() === catText) || null;
    saveProduct({ id, izena: name, prezioa: price, tallak: sortSizes([...new Set(sizes)]), argazkia, ordena: order++, ...(mota ? { mota } : {}) });
    Store.set(COL.stock, id, { tallak: Object.fromEntries(sizes.map((s) => [s, { n: units[s] || 0, at: now }])) });
    existing.add(name.toLowerCase());
    count++;
  }
  if (count) toast(t("set.imported", { n: count }));
  else if (photos) toast(t("set.photosAdded", { n: photos }));
  else toast(t("set.importNone"));
}

// Lista de productos del grupo que viene con la app (app/produktuak.csv), con sus fotos.
async function loadCatalog() {
  if (!guardWrite()) return;
  try {
    const res = await fetch("produktuak.csv", { cache: "no-store" });
    if (!res.ok) throw new Error(res.status);
    importCsv(await res.text());
  } catch (err) {
    toast(t("set.catalogError"));
  }
}

// ---------- Hoja inferior ----------
function openSheet(html) {
  $("#sheetBody").innerHTML = html;
  $("#sheet").hidden = false;
  document.body.style.overflow = "hidden";
}
function closeSheet() {
  cartSheetOpen = false;
  concertSheetId = null;
  state.confirm = null;
  $("#sheet").hidden = true;
  $("#sheetBody").innerHTML = "";
  document.body.style.overflow = "";
  editing = null;
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------
document.addEventListener("click", (ev) => {
  if (ev.target.id === "sheet") { closeSheet(); return; }
  const el = ev.target.closest("[data-act]");
  if (!el) return;
  const act = el.dataset.act;
  const d = el.dataset;

  switch (act) {
    case "home":
      // El logo de la cabecera lleva al inicio: Vender, con las carpetas.
      if (!$("#sheet").hidden) closeSheet();
      state.tab = "sales";
      state.sellCat = null;
      state.search = "";
      state.confirm = null;
      window.scrollTo(0, 0);
      render();
      break;
    case "go":
      // Los enlaces antiguos a Productos y Ajustes van a su sitio nuevo.
      if (d.tab === "products") { state.tab = "stock"; state.stockView = "products"; }
      else if (d.tab === "settings") state.tab = "more";
      else state.tab = d.tab;
      state.confirm = null;
      window.scrollTo(0, 0);
      render();
      break;
    case "stockView":
      state.stockView = d.view;
      state.confirm = null;
      render();
      break;

    // vender
    case "add": {
      const line = state.cart.find((l) => l.pid === d.pid && l.size === d.size);
      if (line) line.qty++;
      else state.cart.push({ pid: d.pid, size: d.size, qty: 1 });
      try { if (navigator.userActivation?.hasBeenActive && navigator.vibrate) navigator.vibrate(10); } catch { /* sin vibración */ }
      render();
      break;
    }
    case "qty": {
      const line = state.cart[Number(d.i)];
      if (!line) break;
      line.qty += Number(d.d);
      if (line.qty <= 0) state.cart.splice(Number(d.i), 1);
      cartChanged();
      break;
    }
    case "removeLine":
      state.cart.splice(Number(d.i), 1);
      cartChanged();
      break;
    case "openCart": openCart(); break;
    case "askClear": state.confirm = "clearCart"; $("#sheetBody").innerHTML = sheetCart(); break;
    case "noClear": state.confirm = null; $("#sheetBody").innerHTML = sheetCart(); break;
    case "clearCart":
      state.cart = [];
      state.confirm = null;
      cartChanged();
      break;
    case "openPay": openPay(); break;
    case "payMethod":
      pay.method = d.m;
      $("#sheetBody").innerHTML = sheetPay();
      break;
    case "quickCash":
      pay.received = (Number(d.v) / 100).toFixed(2).replace(".", ",");
      $("#sheetBody").innerHTML = sheetPay();
      break;
    case "confirmPay": confirmPay(); break;
    case "closeSheet": closeSheet(); break;

    // resumen
    case "askCancel": state.confirm = "sale:" + d.id; render(); break;
    case "doCancel": cancelSale(d.id); render(); break;
    case "noConfirm": state.confirm = null; render(); break;

    // stock
    case "stockStep": {
      if (!guardWrite()) break;
      setStock(d.pid, d.size, Math.max(0, stockOf(d.pid, d.size) + Number(d.d)));
      break;
    }

    // productos
    case "newProduct": openProduct(null); break;
    case "editProduct": openProduct(d.id); break;
    case "toggleSize": {
      readProductForm();
      const s = d.size;
      if (editing.tallak.includes(s)) editing.tallak = editing.tallak.filter((x) => x !== s);
      else editing.tallak = s === ONE_SIZE ? [ONE_SIZE] : [...editing.tallak.filter((x) => x !== ONE_SIZE), s];
      refreshProductSheet();
      break;
    }
    case "addSize": {
      const input = $("#pOtherSize");
      const s = input && input.value.trim().toUpperCase();
      if (s && !editing.tallak.includes(s)) editing.tallak = [...editing.tallak.filter((x) => x !== ONE_SIZE), s];
      refreshProductSheet();
      break;
    }
    case "pickPhoto": readProductForm(); $("#photoInput").click(); break;
    case "setCat": editing.mota = d.cat; refreshProductSheet(); break;
    case "openCat":
      state.sellCat = d.cat || null;
      window.scrollTo(0, 0);
      render();
      break;
    case "removePhoto": editing.argazkia = null; refreshProductSheet(); break;
    case "saveProduct": commitProduct(); break;
    case "askDelete": editing.confirmDelete = true; refreshProductSheet(); break;
    case "noDelete": editing.confirmDelete = false; refreshProductSheet(); break;
    case "deleteProduct": deleteProduct(); break;

    // ajustes
    case "addConcert": {
      if (!guardWrite()) break;
      const name = $("#cName").value.trim();
      if (!name) { $("#cName").focus(); break; }
      const id = Store.newId();
      Store.set(COL.concerts, id, { izena: name, data: $("#cDate").value || today() });
      saveSettings({ aktiboa: id });
      $("#cName").value = "";
      $("#cName").blur();
      render();
      break;
    }
    case "openConcert":
      concertSheetId = d.id;
      state.confirm = null;
      openSheet(sheetConcert());
      break;
    case "addExpense": addExpense(); break;
    case "askRemoveExpense": state.confirm = "expense:" + d.id; refreshConcertSheet(true); break;
    case "noRemoveExpense": state.confirm = null; refreshConcertSheet(true); break;
    case "removeExpense":
      if (!guardWrite()) break;
      Store.update(COL.concerts, concertSheetId, { gastuak: { [d.id]: { ezabatua: true } } });
      state.confirm = null;
      refreshConcertSheet(true);
      break;
    case "trendSelect": trendSelected = d.id; render(); break;
    case "useConcert":
      if (!guardWrite()) break;
      saveSettings({ aktiboa: d.id });
      render();
      break;
    case "askDelConcert": state.confirm = "concert:" + d.id; render(); break;
    case "delConcert":
      if (!guardWrite()) break;
      Store.remove(COL.concerts, d.id);
      if (state.settings.aktiboa === d.id) saveSettings({ aktiboa: null });
      state.confirm = null;
      render();
      break;
    case "exportSales": exportSales(); break;
    case "exportStock": exportStock(); break;
    case "importCsv": $("#csvInput").click(); break;
    case "loadCatalog": loadCatalog(); break;
    case "forgetPin": Store.forgetPin(); break;
  }
});

document.addEventListener("input", (ev) => {
  const el = ev.target;
  if (el.id === "search") {
    state.search = el.value;
    stockCache = null;
    $("#sellGrid").innerHTML = sellContent();
  } else if (el.id === "received") {
    pay.received = el.value;
    updateChangeBox();
  }
});

document.addEventListener("change", (ev) => {
  const el = ev.target;
  if (el.dataset.stockPid) {
    if (!guardWrite()) return;
    const v = Math.max(0, Math.round(Number(el.value) || 0));
    if (v !== stockOf(el.dataset.stockPid, el.dataset.stockSize)) setStock(el.dataset.stockPid, el.dataset.stockSize, v);
  } else if (el.id === "onlyLow") {
    state.onlyLow = el.checked;
    el.blur();
    render();
  } else if (el.id === "sumConcert") {
    state.summaryConcert = el.value;
    state.confirm = null;
    el.blur();
    render();
  } else if (el.id === "sumupInput") {
    if (!guardWrite()) return;
    const v = parseMoney(el.value);
    const sumup = { ...(state.settings.sumup || {}) };
    if (v == null) delete sumup[el.dataset.concert]; else sumup[el.dataset.concert] = v;
    saveSettings({ sumup });
    el.blur();
    render();
  } else if (el.dataset.method) {
    if (!guardWrite()) return;
    saveSettings({ moduak: { ...state.settings.moduak, [el.dataset.method]: el.checked } });
    el.blur();
    render();
  } else if (el.id === "lowStock") {
    if (!guardWrite()) return;
    saveSettings({ baxua: Math.max(0, Math.round(Number(el.value) || 0)) });
    el.blur();
    render();
  } else if (el.id === "photoInput") {
    const file = el.files && el.files[0];
    el.value = "";
    if (!file || !editing) return;
    const target = editing;
    toast(t("prod.uploading"));
    Store.uploadPhoto(file)
      .then((ref) => { target.argazkia = ref; if (editing === target) refreshProductSheet(); })
      .catch((e) => { console.warn(e); toast(t("prod.photoError")); });
  } else if (el.id === "csvInput") {
    const file = el.files && el.files[0];
    el.value = "";
    if (!file) return;
    file.text().then(importCsv).catch(() => toast(t("common.error")));
  }
});

document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && !$("#sheet").hidden) closeSheet();
  if ((ev.key === "Enter" || ev.key === " ") && ev.target.closest?.(".trend-group")) { ev.preventDefault(); trendSelected = ev.target.closest(".trend-group").dataset.id; render(); }
  if (ev.key === "Enter" && (ev.target.id === "gName" || ev.target.id === "gAmount")) { ev.preventDefault(); addExpense(); }
  if (ev.key === "Enter" && ev.target.id === "cName") { ev.preventDefault(); $('[data-act="addConcert"]').click(); }
});

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------
(async function start() {
  setLang();
  renderChrome();
  $("#main").innerHTML = `<p class="muted">${esc(t("sync.loading"))}</p>`;
  await Store.init();
  Store.onStatus(() => renderChrome());

  Store.watch(COL.products, (docs) => { state.products = docs; render(); });
  Store.watch(COL.stock, (docs) => { state.stock = new Map(docs.map((d) => [d.id, d])); render(); });
  Store.watch(COL.sales, (docs) => { state.sales = docs; render(); });
  Store.watch(COL.concerts, (docs) => { state.concerts = docs; render(); });
  Store.watch(COL.settings, (docs) => {
    const s = docs.find((d) => d.id === SETTINGS_ID);
    state.settings = { ...DEFAULT_SETTINGS, ...(s || {}), moduak: { ...DEFAULT_SETTINGS.moduak, ...((s && s.moduak) || {}) } };
    delete state.settings.id;
    delete state.settings._pending;
    render();
  });
  render();
})();
