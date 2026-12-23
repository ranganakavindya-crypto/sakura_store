/* Shared by the shop (shop.js) and the admin page (admin.js).
   SECURITY: nothing on this site uses innerHTML. Every element is built with h(),
   so text from products.json can never turn into running code. */

export const CATS = [['Accessories','👜'],['Beauty & Personal Care','🪞'],['Body Wash & Shower Gel','🧴'],['Books & Stationery','📚'],['Chocolates','🍫'],['Christmas','🎄'],['Clothing & Shoes','👘'],['Electronics','🎧'],['Foods & Beverages','🍵'],['Gifts','🎁'],['Grocery','🛍️'],['Hair Care','🪮'],['Home, Kitchen & Garden','🏡'],['Jackets','🧥'],['Jewelry & Luxury Goods','💍'],['Laptops','💻'],['Markers','🖊️'],["Men's Shoes",'👟'],['Oral Care','🪥'],['Perfume & Fragrance','🌸'],['Skin Care','✨'],['Supplements','💊'],['Toys & Games','🧸']];
const ALIAS = {'books & stationary':'Books & Stationery','cloths':'Clothing & Shoes','clothing, shoes & jewelry':'Clothing & Shoes','supplement':'Supplements','jewelry and luxury goods':'Jewelry & Luxury Goods'};

export const DEFAULT_SETTINGS = {
  announcements: ['Japanese finds, delivered across Sri Lanka', 'Order directly on WhatsApp'],
  delivery: 'We deliver across Sri Lanka. Delivery charges and timing depend on your location, so please message us on WhatsApp to confirm.',
  payment: 'Please message us on WhatsApp to confirm the available payment options for your order.',
  authenticity: 'Please message us on WhatsApp and we will gladly share details about any product you are interested in.',
  instagram: '', facebook: '', tiktok: ''
};

export const $ = (s, r = document) => r.querySelector(s);
export const digits = v => String(v ?? '').replace(/\D/g, '');
export const money = v => 'Rs. ' + Number(v || 0).toLocaleString('en-LK', { maximumFractionDigits: 2 });
export const emojiFor = c => (CATS.find(x => x[0] === c) || [])[1] || '🌸';
export const reduced = matchMedia('(prefers-reduced-motion:reduce)').matches;

/* Safe element builder: h('div', {class:'x', onclick:fn}, 'text', child) */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) { if (typeof v === 'function') el.addEventListener(k.slice(2), v); }
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
function add(el, kids) { for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k); }
export function fill(el, ...kids) { el.replaceChildren(); add(el, kids); return el; }

const NS = 'http://www.w3.org/2000/svg';
export function svg(tag, attrs, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  add(el, kids); return el;
}
export const icon = name => svg('svg', { class: 'ico', 'aria-hidden': 'true' }, svg('use', { href: '#i-' + name }));

/* Only photos stored in this site's own images/ folder are allowed. */
export function safeImg(v) {
  v = String(v ?? '').trim().replace(/^\.?\//, '');
  return /^images\/[^\\:?#<>"']+\.(jpe?g|png|webp|gif|avif)$/i.test(v) && !v.includes('..') ? v : '';
}
export function safeLink(v) {
  try { const u = new URL(String(v || '').trim()); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; }
}
const bool = (v, d) => v == null || v === '' ? d : !['false', '0', 'no', 'sold out'].includes(String(v).toLowerCase());
const text = (v, n) => String(v ?? '').trim().slice(0, n);

export function canonCategory(c) {
  c = text(c, 40); const l = c.toLowerCase();
  return (CATS.find(x => x[0].toLowerCase() === l) || [])[0] || ALIAS[l] || c;
}
export function validate(p, i = 0) {
  if (!p || typeof p !== 'object') throw Error(`Item ${i + 1}: not a product`);
  const name = text(p.name, 160), category = canonCategory(p.category), price = Number(p.price);
  if (!name) throw Error(`Item ${i + 1}: product name is missing`);
  if (!category) throw Error(`"${name}": choose a category`);
  if (p.price === '' || p.price == null || !isFinite(price) || price < 0) throw Error(`"${name}": price must be a number`);
  const old = Number(p.oldPrice ?? p.old_price), image = safeImg(p.image);
  let g = p.gallery ?? []; if (typeof g === 'string') g = g.split('|');
  const gallery = (Array.isArray(g) ? g : []).map(safeImg).filter(x => x && x !== image).slice(0, 7);
  const out = { id: text(p.id, 60), name, category, price };
  if (old > 0) out.oldPrice = old;
  if (text(p.badge, 24)) out.badge = text(p.badge, 24);
  out.inStock = bool(p.inStock, true);
  out.description = text(p.description, 3000);
  out.image = image || gallery.shift() || '';
  if (gallery.length) out.gallery = gallery;
  if (bool(p.featured, false)) out.featured = true;
  return out;
}
/* Reads products.json (old or new format). Bad rows are skipped, never fatal. */
export function normalise(j) {
  const list = Array.isArray(j) ? j : (j && j.products) || [], products = [], problems = [], seen = new Set();
  list.forEach((p, i) => {
    try {
      const v = validate(p, i);
      if (!v.id || seen.has(v.id)) v.id = nextId([...products, ...list]);
      seen.add(v.id); products.push(v);
    } catch (e) { problems.push(e.message); }
  });
  const s = { ...DEFAULT_SETTINGS, ...((j && j.settings) || {}) }, settings = {};
  settings.announcements = (Array.isArray(s.announcements) ? s.announcements : []).map(a => text(a, 120)).filter(Boolean).slice(0, 6);
  for (const k of ['delivery', 'payment', 'authenticity']) settings[k] = text(s[k], 1200);
  for (const k of ['instagram', 'facebook', 'tiktok']) settings[k] = safeLink(s[k]);
  return { data: { updated: text(j && j.updated, 40), whatsapp: digits(j && j.whatsapp), settings, products }, problems };
}
export function nextId(products) {
  const n = products.reduce((m, p) => Math.max(m, Number((/^SKU-(\d{1,8})$/.exec(p && p.id) || [])[1] || 0)), 0);
  return 'SKU-' + String(n + 1).padStart(4, '0');
}
