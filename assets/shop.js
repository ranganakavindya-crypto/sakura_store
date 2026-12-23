import { CATS, $, h, svg, fill, icon, money, digits, emojiFor, reduced, safeImg, normalise } from './common.js';

const PAGE = 20;
let data = normalise({}).data, cat = 'All', query = '', savedOnly = false, shown = PAGE, ready = false;
document.documentElement.classList.add('js');
if (location.hash === '#admin') location.replace('admin.html');

/* ---------- small storage helper (never crashes in private mode) ---------- */
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('sakura_' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('sakura_' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('sakura_' + k); } catch {} }
};
const strings = v => Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
let cart = store.get('cart', []); cart = (Array.isArray(cart) ? cart : []).filter(x => x && typeof x.id === 'string').map(x => ({ id: x.id, q: clamp(x.q) }));
let saved = strings(store.get('saved', [])), recent = strings(store.get('recent', []));
function clamp(n) { return Math.min(99, Math.max(1, Math.floor(Number(n)) || 1)); }
const find = id => data.products.find(p => p.id === id);
const photos = p => [p.image, ...(p.gallery || [])].filter(Boolean);
const src = v => encodeURI(safeImg(v));

/* ---------- WhatsApp ---------- */
const RULE = '\u2501'.repeat(15), wa = msg => { const n = digits(data.whatsapp); return n.length >= 10 && n.length <= 15 ? `https://wa.me/${n}?text=${encodeURIComponent(msg)}` : ''; };
const helloMsg = '\u273F *Hello Sakura Store!* \u273F\n\nI visited your website and would like to know more about your products.\n\nThank you! \u2665';
const requestMsg = what => ['\u273F *PRODUCT REQUEST \u2013 SAKURA STORE* \u273F', RULE, '', '\u25C6 *Product I am looking for:* ' + what, '\u25C6 *Quantity:* ', '\u25C6 *Budget (optional):* ', '\u25C6 *Reference link / photo:* ', '', '\u2714 Please check availability and let me know the price.', 'Thank you! \u2665'].join('\n');
function orderMsg(lines, who, ref) {
  const out = ['\u273F *NEW ORDER \u2013 SAKURA STORE* \u273F', '*Order ref:* ' + ref, RULE, ''];
  lines.forEach(({ p, q }, i) => out.push(`*${i + 1}. ${p.name}*`, `    ID: ${p.id}`, `    ${q} \u00D7 ${money(p.price)} = ${money(p.price * q)}`, ''));
  out.push('\u2605 *Total:* ' + money(sum(lines)) + ' (before delivery)', RULE, '', '\u2302 *My delivery details*', 'Name: ' + who.name, 'Phone: ' + who.phone, 'Address: ' + who.address, 'City: ' + who.city);
  if (who.note) out.push('Note: ' + who.note);
  out.push('', '\u2714 Please confirm availability and delivery charges.', 'Thank you! \u2665');
  return out.join('\n');
}
const sum = lines => lines.reduce((t, { p, q }) => t + p.price * q, 0);
function newRef() {
  const a = new Uint8Array(4), abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', d = new Date(); crypto.getRandomValues(a);
  return 'SK-' + String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '-' + [...a].map(x => abc[x % abc.length]).join('');
}

/* ---------- toast ---------- */
let toastT;
function toast(msg, label, fn) {
  $('.toast')?.remove(); clearTimeout(toastT);
  const t = h('div', { class: 'toast', role: 'status' }, msg, label && h('button', { onclick: () => { t.remove(); fn(); } }, label));
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(t);
  if (!reduced) t.animate([{ opacity: 0, transform: 'translateY(20px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'ease-out' });
  toastT = setTimeout(() => t.remove(), 4000);
}

/* ---------- photos ---------- */
function photoInto(box, p, all) {
  box.append(h('span', { class: 'ph' }, emojiFor(p.category)));
  photos(p).slice(0, all ? 2 : 1).forEach((v, i) => box.append(h('img', { src: src(v), alt: i ? '' : p.name, class: i ? 'alt' : '', loading: 'lazy', decoding: 'async', onerror: e => e.target.remove() })));
  return box;
}
const priceEl = p => {
  const off = p.oldPrice > p.price ? Math.round((1 - p.price / p.oldPrice) * 100) : 0;
  return h('div', { class: 'price' }, money(p.price), off > 0 && [h('s', { class: 'old' }, money(p.oldPrice)), h('span', { class: 'off' }, `${off}% off`)]);
};

/* ---------- product cards ---------- */
function heartBtn(p) {
  const b = h('button', { class: 'heart', 'aria-label': 'Save ' + p.name, 'aria-pressed': String(saved.includes(p.id)), onclick: () => {
    const on = !saved.includes(p.id); saved = on ? [p.id, ...saved] : saved.filter(x => x !== p.id);
    store.set('saved', saved); counts();
    document.querySelectorAll('.heart').forEach(x => { if (x.dataset.id === p.id) x.setAttribute('aria-pressed', String(on)); });
    if (on) { bump(b); burstAt(b, 7); }
    if (savedOnly) renderProducts();
  } }, icon('heart'));
  b.dataset.id = p.id; return b;
}
function card(p) {
  const out = !p.inStock;
  const pic = photoInto(h('button', { class: 'pimg', 'aria-label': 'View ' + p.name, tabindex: '-1', onclick: () => openDetail(p.id) }), p, true);
  return h('article', { class: 'product' + (out ? ' soldout' : '') }, pic,
    (out || p.badge) && h('span', { class: 'tag' }, out ? 'Sold out' : p.badge), heartBtn(p),
    h('div', { class: 'pinfo' }, h('div', { class: 'pcat' }, p.category), h('h3', null, h('button', { onclick: () => openDetail(p.id) }, p.name)), priceEl(p),
      h('div', { class: 'pactions' },
        out ? h('button', { class: 'btn light', onclick: () => openWa(requestMsg(p.name + ' (sold out on the website)')) }, 'Ask when back') : cardBuy(p, pic),
        h('button', { class: 'btn green sq', 'aria-label': 'Ask about ' + p.name + ' on WhatsApp', onclick: () => openWa(`\u273F *Hello Sakura Store!* \u273F\n\nI have a question about:\n\u25C6 *${p.name}* (${p.id})\n\u25C6 ${money(p.price)}\n\n`) }, icon('wa')))));
}
/* "Add to cart" turns into  - 1 +  once the product is in the cart */
function cardBuy(p, pic) {
  const box = h('div', { class: 'cardbuy' }); box.dataset.buy = p.id;
  box.paint = () => {
    const q = cart.find(x => x.id === p.id)?.q || 0; if (box.q === q) return; box.q = q;
    fill(box, q ? h('div', { class: 'qty' }, h('button', { 'aria-label': 'One less ' + p.name, onclick: () => setQty(p.id, q - 1) }, '−'), h('output', null, q), h('button', { 'aria-label': 'One more ' + p.name, onclick: () => setQty(p.id, q + 1) }, '+'))
      : h('button', { class: 'btn', onclick: () => addToCart(p.id, 1, pic) }, 'Add to cart'));
  };
  box.paint(); return box;
}
function setQty(id, v) { cart = v < 1 ? cart.filter(x => x.id !== id) : cart.map(x => x.id === id ? { id, q: clamp(v) } : x); saveCart(); }
function openWa(msg) { const u = wa(msg); if (u) window.open(u, '_blank', 'noopener,noreferrer'); else toast('WhatsApp is not available right now.'); }

function matches(p, q) { const t = `${p.name} ${p.description} ${p.category} ${p.id} ${p.badge || ''}`.toLowerCase(); return q.split(/\s+/).every(w => t.includes(w)); }
function filtered() {
  const s = $('#sort').value;
  const l = data.products.filter(p => (cat === 'All' || p.category === cat) && (!savedOnly || saved.includes(p.id)) && (!$('#stockonly').checked || p.inStock) && (!$('#saleonly').checked || p.oldPrice > p.price) && matches(p, query));
  if (s === 'name') l.sort((a, b) => a.name.localeCompare(b.name));
  if (s === 'low') l.sort((a, b) => a.price - b.price);
  if (s === 'high') l.sort((a, b) => b.price - a.price);
  if (s === 'featured') l.sort((a, b) => (b.inStock - a.inStock) || (!!b.featured - !!a.featured));
  return l;
}
function renderProducts(from = 0) {
  if (!ready) return;
  const l = filtered(), v = l.slice(0, shown), grid = $('#products');
  $('#shoptitle').textContent = savedOnly ? 'Saved items' : cat === 'All' ? 'All products' : cat;
  $('#results').textContent = l.length === 1 ? '1 product' : `${l.length} products`;
  const cards = v.slice(from).map(card);
  if (from) grid.append(...cards); else fill(grid, cards.length ? cards : h('div', { class: 'empty' }, savedOnly && !saved.length ? 'Nothing saved yet. Tap the heart on a product to keep it here.' : 'No products match.', h('br'), h('button', { class: 'btn light', onclick: resetFilters }, 'Show all products')));
  if (!reduced) cards.forEach((c, i) => c.animate([{ opacity: 0, transform: 'translateY(34px)' }, { opacity: 1, transform: 'none' }], { duration: 550, delay: Math.min(i, 11) * 55, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }));
  $('#more').hidden = l.length <= shown;
}
function resetFilters() { cat = 'All'; query = ''; savedOnly = false; $('#search').value = ''; $('#stockonly').checked = $('#saleonly').checked = false; refilter(); }
function refilter() { shown = PAGE; renderCats(); renderProducts(); }
function goShop() { $('#shop').scrollIntoView(); }

function renderCats() {
  const n = {}; data.products.forEach(p => n[p.category] = (n[p.category] || 0) + 1);
  const have = [...CATS.map(c => c[0]).filter(c => n[c]), ...Object.keys(n).filter(c => !CATS.some(x => x[0] === c))];
  const pick = c => { cat = c; savedOnly = false; refilter(); };
  fill($('#catlist'), ['All', ...have].map(c => h('button', { 'aria-pressed': String(!savedOnly && cat === c), onclick: () => pick(c) }, c, h('small', null, c === 'All' ? data.products.length : n[c]))));
  document.querySelectorAll('#catgrid .cat').forEach(b => b.classList.toggle('on', !savedOnly && cat === b.dataset.cat));
  if ($('#catgrid').childElementCount) return;
  queueMicrotask(() => $('.allcat').classList.toggle('on', cat === 'All' && !savedOnly));
  fill($('#catgrid'), h('button', { class: 'cat allcat', 'data-cat': 'All', onclick: () => { pick('All'); goShop(); } }, h('span', { class: 'bigemoji' }, '🌸'), h('b', null, 'All')), have.map(c => {
    const p = data.products.find(x => x.category === c && x.image);
    return h('button', { class: 'cat reveal', 'data-cat': c, onclick: () => { pick(cat === c && !savedOnly && innerWidth < 721 ? 'All' : c); goShop(); } }, h('span', { class: 'bigemoji' }, emojiFor(c)), p && h('img', { src: src(p.image), alt: '', loading: 'lazy', onerror: e => e.target.remove() }), h('b', null, c), h('small', null, n[c] === 1 ? '1 product' : `${n[c]} products`));
  }));
  const none = CATS.filter(c => !n[c[0]]);
  $('#askrow').hidden = !none.length || !wa('x');
  fill($('#askchips'), none.map(([c, e]) => h('a', { href: wa(requestMsg(c + ' \u2013 ')), target: '_blank', rel: 'noopener noreferrer' }, `${e} ${c}`)));
}

/* ---------- product details ---------- */
function openDetail(id) {
  const p = find(id); if (!p) return;
  const all = photos(p); let q = 1;
  const pic = h('div', { class: 'track' }, (all.length ? all : ['']).map(v => photoInto(h('div', { class: 'pimg' }), { ...p, image: v, gallery: [] }))), out = h('output', null, '1');
  const show = i => { thumbs?.childNodes.forEach((t, k) => t.setAttribute('aria-current', String(k === i))); };
  const thumbs = all.length > 1 ? h('div', { class: 'thumbs' }, all.map((v, i) => h('button', { 'aria-label': `Photo ${i + 1}`, onclick: () => pic.scrollTo({ left: i * pic.clientWidth, behavior: reduced ? 'auto' : 'smooth' }) }, h('img', { src: src(v), alt: '' })))) : null;
  show(0); pic.addEventListener('scroll', () => show(Math.round(pic.scrollLeft / Math.max(1, pic.clientWidth))), { passive: true });
  const set = d => { q = clamp(q + d); out.textContent = q; };
  const like = data.products.filter(x => x.id !== p.id && x.category === p.category).slice(0, 6);
  const d = $('#detail');
  fill(d, h('div', { class: 'grab' }), closeBtn(d), h('div', { class: 'detail' }, h('div', null, pic, thumbs), h('div', null,
    h('div', { class: 'pcat' }, p.category + (p.badge ? ' · ' + p.badge : '')), h('h2', null, p.name), priceEl(p),
    h('div', { class: 'dacts' }, p.inStock ? [h('div', { class: 'qty' }, h('button', { 'aria-label': 'Less', onclick: () => set(-1) }, '−'), out, h('button', { 'aria-label': 'More', onclick: () => set(1) }, '+')),
      h('button', { class: 'btn', onclick: () => addToCart(p.id, q, pic) }, 'Add to cart'),
      h('button', { class: 'btn green', onclick: () => { addToCart(p.id, q, null, true); d.close(); openCart('form'); } }, icon('wa'), h('span', null, 'Order', h('i', { class: 'long' }, ' now')))] : h('button', { class: 'btn green', onclick: () => openWa(requestMsg(p.name + ' (sold out on the website)')) }, icon('wa'), 'Sold out. Ask when it is back')),
    h('p', { class: 'desc' }, p.description || 'Message us for more details about this product.'),
    h('div', { class: 'linkrow' }, h('button', { class: 'link', onclick: () => share(p) }, icon('share'), 'Share')))),
    like.length > 0 && [h('h3', { class: 'subhead' }, 'You may also like'), h('div', { class: 'strip' }, like.map(mini))]);
  openSheet(d, '#p=' + encodeURIComponent(id)); d.scrollTop = 0;
  recent = [id, ...recent.filter(x => x !== id)].slice(0, 10); store.set('recent', recent); renderRecent();
}
const mini = p => h('button', { class: 'mini', onclick: () => openDetail(p.id) }, photoInto(h('div', { class: 'pimg' }), p), p.name, h('b', null, money(p.price)));
function renderRecent() { const l = recent.map(find).filter(Boolean); $('#recentbox').hidden = l.length < 2; fill($('#recent'), l.map(mini)); }
async function share(p) {
  const url = location.origin + location.pathname + '#p=' + encodeURIComponent(p.id);
  if (navigator.share) { try { await navigator.share({ title: p.name, text: `${p.name} – ${money(p.price)}`, url }); } catch {} return; }
  try { await navigator.clipboard.writeText(url); toast('Product link copied.'); } catch { toast(url); }
}
/* The phone's Back button closes an open window instead of leaving the shop */
const clean = () => location.pathname + location.search;
function openSheet(d, hash = '') {
  if (history.state?.sheet) history.replaceState({ sheet: 1 }, '', clean() + hash);
  else { history.scrollRestoration = 'manual'; if (location.hash.startsWith('#p=')) history.replaceState(null, '', clean()); history.pushState({ sheet: 1 }, '', clean() + hash); }
  if (!d.open) d.showModal();
}
addEventListener('popstate', () => { if (!history.state?.sheet) document.querySelectorAll('dialog[open]').forEach(d => d.close()); });
document.querySelectorAll('dialog').forEach(d => {
  d.addEventListener('close', () => { d.style.transform = ''; if (history.state?.sheet && !$('dialog[open]')) history.back(); });
  /* pull the top edge down to close */
  let y0 = null, dy = 0;
  d.addEventListener('pointerdown', e => { if (innerWidth < 721 && e.target.closest('.grab,.dhead') && !e.target.closest('button')) { y0 = e.clientY; dy = 0; d.setPointerCapture(e.pointerId); } });
  d.addEventListener('pointermove', e => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); d.style.transform = `translateY(${dy}px)`; });
  for (const n of ['pointerup', 'pointercancel']) d.addEventListener(n, () => { if (y0 === null) return; y0 = null; if (dy > 110) d.close(); else d.style.transform = ''; });
});
const closeBtn = d => h('button', { class: 'x', 'aria-label': 'Close', onclick: () => d.close() }, icon('x'));
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) { const r = d.getBoundingClientRect(); if (e.target !== d || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close(); } }));

/* ---------- cart ---------- */
const lines = () => cart.map(x => ({ p: find(x.id), q: x.q })).filter(x => x.p && x.p.inStock);
const saveCart = () => { store.set('cart', cart); counts(); };
function bump(el) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
function counts() {
  const c = cart.reduce((t, x) => t + x.q, 0), s = saved.filter(find).length;
  for (const [n, els] of [[c, ['#cartcount', '#tabcart .count']], [s, ['#savedcount', '#tabsaved .count']]]) els.forEach(e => { $(e).textContent = n; $(e).hidden = !n; });
  document.querySelectorAll('.cardbuy').forEach(b => b.paint());
  $('#cartbtn').setAttribute('aria-label', `Open cart, ${c} items`);
}
const cartIcon = () => $('#cartbtn').offsetWidth ? $('#cartbtn') : $('#tabcart span');
function addToCart(id, q, from, quiet) {
  const p = find(id); if (!p || !p.inStock) return;
  const x = cart.find(c => c.id === id);
  if (!x && cart.length >= 30) { toast('The cart is full. Please send this order first.'); return; }
  if (x) x.q = clamp(x.q + q); else cart.push({ id, q: clamp(q) });
  saveCart(); if (quiet) return;
  const img = from?.querySelector('img');
  if (img && !reduced) {
    const a = img.getBoundingClientRect(), b = cartIcon().getBoundingClientRect(), f = h('img', { class: 'fly', src: img.src, alt: '' });
    Object.assign(f.style, { left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px' });
    (from.closest('dialog') || document.body).append(f);
    f.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${(b.left - a.left) * .5}px,${(b.top - a.top) * .8 - 40}px) scale(.45)`, opacity: .95, offset: .6 }, { transform: `translate(${b.left + b.width / 2 - a.left - a.width / 2}px,${b.top + b.height / 2 - a.top - a.height / 2}px) scale(.06)`, opacity: .4 }], { duration: 750, easing: 'cubic-bezier(.4,0,.3,1)' }).onfinish = () => { f.remove(); bump(cartIcon()); };
  } else bump(cartIcon());
  toast('Added to your cart.', 'View cart', () => { $('#detail').close(); openCart(); });
}
function openCart(view = 'list') { drawCart(view); openSheet($('#cart')); }
function drawCart(view, extra) {
  const d = $('#cart'), l = lines();
  const head = t => h('div', { class: 'dhead' }, h('h2', null, t), closeBtn(d));
  if (view === 'done') return fill(d, head('Almost done'), h('div', { class: 'dbody' }, h('div', { class: 'done' }, h('div', { class: 'big' }, '🌸'), h('h3', null, 'Press send in WhatsApp'), h('p', null, `Your order ${extra.ref} is written in WhatsApp. It reaches us only after you press send there.`),
    h('a', { class: 'btn green', href: extra.url, target: '_blank', rel: 'noopener noreferrer' }, icon('wa'), 'Open WhatsApp again'),
    h('button', { class: 'btn light', onclick: () => { cart = []; saveCart(); d.close(); toast('Cart cleared. Thank you!'); } }, 'I sent it. Clear my cart'))));
  if (!l.length) return fill(d, head('Your cart'), h('div', { class: 'dbody' }, h('div', { class: 'done' }, h('div', { class: 'big' }, '🛍️'), h('h3', null, 'Your cart is empty'), h('button', { class: 'btn', onclick: () => { d.close(); goShop(); } }, 'See the products'))));
  const total = h('div', { class: 'total' }, h('span', null, 'Total'), h('span', null, money(sum(l))));
  if (view === 'form') {
    const s = store.get('details', null) || {}, err = h('p', { class: 'err', role: 'alert', hidden: true });
    const F = (k, label, o = {}) => h('label', { class: 'f' }, label, h(o.area ? 'textarea' : 'input', { class: 'in', name: k, required: !o.opt, maxlength: o.max || 80, value: typeof s[k] === 'string' ? s[k] : '', autocomplete: o.ac, type: o.area ? null : o.type || 'text', rows: o.area ? 2 : null }));
    const form = h('form', { class: 'dform', id: 'orderform', novalidate: true, onsubmit: e => {
      e.preventDefault();
      const w = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v).replace(/[*_~`]/g, '').trim()])), fail = (m, k) => { err.textContent = m; err.hidden = false; form.elements[k].focus(); };
      if (w.name.length < 2) return fail('Please enter your name.', 'name');
      const n = digits(w.phone); if (n.length < 9 || n.length > 15) return fail('Please enter a full phone number, for example 077 123 4567.', 'phone');
      if (w.address.length < 5) return fail('Please enter your delivery address.', 'address');
      if (!w.city) return fail('Please enter your city.', 'city');
      if (form.elements.keep.checked) store.set('details', { name: w.name, phone: w.phone, address: w.address, city: w.city }); else store.del('details');
      const ref = newRef(), url = wa(orderMsg(lines(), w, ref));
      if (!url) return fail('WhatsApp ordering is not available right now.', 'name');
      window.open(url, '_blank', 'noopener,noreferrer'); drawCart('done', { ref, url }); petalsBurst(innerWidth * .8, innerHeight * .3, 40);
    }, oninput: () => { err.hidden = true; } }, F('name', 'Your name', { ac: 'name' }), F('phone', 'Phone number', { type: 'tel', ac: 'tel', max: 20 }), F('address', 'Delivery address', { area: true, ac: 'street-address', max: 240 }), F('city', 'City', { ac: 'address-level2' }), F('note', 'Note (optional)', { area: true, opt: true, max: 300 }),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'keep', checked: !!s.name }), 'Remember my details on this device'), err);
    return fill(d, head('Delivery details'), h('div', { class: 'dbody' }, h('button', { class: 'link', onclick: () => drawCart('list') }, '← Back to cart'), form), h('div', { class: 'dfoot' }, total, h('p', { class: 'fine' }, 'Delivery is added when we confirm. No payment is taken here.'), h('button', { class: 'btn green', type: 'submit', form: 'orderform' }, icon('wa'), 'Send order on WhatsApp')));
  }
  const set = (id, v) => { setQty(id, v); const y = $('.dbody', d).scrollTop; drawCart('list'); $('.dbody', d).scrollTop = y; };
  fill(d, head('Your cart'), h('div', { class: 'dbody' }, l.map(({ p, q }) => h('div', { class: 'line' }, photoInto(h('div', { class: 'pimg' }), p), h('div', null, h('b', null, p.name), h('div', { class: 'qty' }, h('button', { 'aria-label': 'Less', onclick: () => set(p.id, q - 1) }, '−'), h('output', null, q), h('button', { 'aria-label': 'More', onclick: () => set(p.id, q + 1) }, '+'))),
    h('div', { class: 'right' }, money(p.price * q), h('button', { class: 'link', 'aria-label': 'Remove ' + p.name, onclick: () => set(p.id, 0) }, icon('trash')))))),
    h('div', { class: 'dfoot' }, total, h('p', { class: 'fine' }, 'Delivery is added when we confirm.'), h('button', { class: 'btn green', onclick: () => drawCart('form') }, 'Continue')));
}

/* ---------- search window ---------- */
function drawFind() {
  const q = $('#find').value.trim().toLowerCase(), l = q ? data.products.filter(p => matches(p, q)).slice(0, 8) : filtered().slice(0, 5);
  fill($('#findout'), l.map(p => h('button', { class: 'hit', onclick: () => { $('#finder').close(); openDetail(p.id); } }, photoInto(h('div', { class: 'pimg' }), p), h('span', null, p.name, h('small', null, p.inStock ? p.category : 'Sold out')), h('b', null, money(p.price)))),
    !l.length && h('div', { class: 'none' }, 'No match in the shop. ', wa('x') && h('a', { class: 'link', target: '_blank', rel: 'noopener noreferrer', href: wa(requestMsg($('#find').value.trim())) }, 'Ask us if we can get it')));
}

/* ---------- buttons ---------- */
const acts = {
  search() { openSheet($('#finder')); $('#find').value = ''; drawFind(); $('#find').focus(); },
  cart() { openCart(); },
  saved() { savedOnly = true; cat = 'All'; refilter(); goShop(); },
  theme() {
    const r = document.documentElement, t = r.dataset.theme === 'dark' ? 'light' : 'dark', go = () => { r.dataset.theme = t; };
    try { localStorage.setItem('sakura_theme', t); } catch {}
    if (document.startViewTransition && !reduced) document.startViewTransition(go); else go();
  },
  chat() { const c = $('#chat'); c.hidden = !c.hidden; if (!c.hidden) $('#chatinput').focus({ preventScroll: true }); }
};
document.addEventListener('click', e => {
  const a = e.target.closest('[data-act]'); if (a) acts[a.dataset.act]?.();
  if (e.target.closest('#nav a,#nav button')) menu(false);
});
const menu = on => { $('#nav').classList.toggle('show', on); $('#menu').setAttribute('aria-expanded', String($('#nav').classList.contains('show'))); };
$('#menu').addEventListener('click', () => menu());
$('#find').addEventListener('input', drawFind);
$('#search').addEventListener('input', e => { query = e.target.value.trim().toLowerCase(); shown = PAGE; renderProducts(); });
for (const id of ['#sort', '#stockonly', '#saleonly']) $(id).addEventListener('change', () => { shown = PAGE; renderProducts(); });
$('#more').addEventListener('click', () => { const f = shown; shown += PAGE; renderProducts(f); });
document.addEventListener('keydown', e => {
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && !$('dialog[open]')) { e.preventDefault(); acts.search(); }
  if (e.key === 'Escape') { $('#chat').hidden = true; menu(false); }
});
addEventListener('hashchange', fromHash);
function fromHash() {
  if (location.hash === '#admin') return location.replace('admin.html');
  if (location.hash.startsWith('#p=')) { try { openDetail(decodeURIComponent(location.hash.slice(3))); } catch {} }
}
addEventListener('storage', e => { if (e.key === 'sakura_cart') { const c = store.get('cart', []); cart = Array.isArray(c) ? c : []; counts(); } });

/* ---------- assistant ---------- */
(function () {
  const log = $('#chatlog');
  const say = (who, ...k) => { const m = h('div', { class: 'msg ' + who }, k); log.append(m); log.scrollTop = log.scrollHeight; };
  const waLink = () => wa('x') && h('a', { href: wa(helloMsg), target: '_blank', rel: 'noopener noreferrer' }, 'Chat with us on WhatsApp');
  const S = () => data.settings;
  const INTENTS = [
    [/\b(deliver\w*|ship\w*|courier|how long|days)\b/, () => [S().delivery, waLink()]],
    [/\b(pay\w*|cash|card|bank|cod|instal\w*)\b/, () => [S().payment, waLink()]],
    [/\b(original|authentic\w*|genuine|fake|real)\b/, () => [S().authenticity, waLink()]],
    [/\b(contact|whatsapp|phone|number|human|agent|person)\b/, () => ['The quickest way to reach us is WhatsApp.', waLink()]],
    [/\b(how (to|do i|can i) (order|buy)|ordering|place an order)\b/, () => ['Add products to your cart, tap Continue, fill in your address and send the message in WhatsApp. We reply to confirm availability and delivery.']],
    [/\b(sale|discount|offer|cheap\w*)\b/, () => { const l = data.products.filter(p => p.inStock && p.oldPrice > p.price); return l.length ? ['On sale now:', list(l)] : ['Nothing is on sale right now.']; }],
    [/\b(categor\w*|sell|collection)\b/, () => ['We have ' + [...new Set(data.products.map(p => p.category))].join(', ') + '.', h('a', { href: '#categories' }, 'See the categories')]]
  ];
  const list = l => l.slice(0, 4).map(p => h('button', { onclick: () => openDetail(p.id) }, `${p.name}, ${money(p.price)}${p.inStock ? '' : ' (sold out)'}`));
  const SKIP = new Set('the and for you your have has any are can with what price much how does this that need want buy some there'.split(' '));
  function answer(q) {
    q = q.toLowerCase();
    const words = q.split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2 && !SKIP.has(w));
    const hits = data.products.map(p => [words.filter(w => p.name.toLowerCase().includes(w)).length * 2 + words.filter(w => p.category.toLowerCase().includes(w)).length, p]).filter(x => x[0]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
    const f = INTENTS.find(i => i[0].test(q)); if (f) return f[1]();
    if (hits.length) return ['Here is what I found:', list(hits)];
    if (/^(hi|hello|hey|ayubowan|konnichiwa)\b/.test(q)) return ['Hello! 🌸 What are you looking for?'];
    return ['I do not know that one, but our team can help.', waLink()];
  }
  const send = t => { t = t.trim(); if (!t) return; say('me', t); setTimeout(() => say('bot', ...answer(t)), 350); };
  fill($('#chips'), ['Delivery', 'How to order', 'On sale', 'Talk to a person'].map(t => h('button', { type: 'button', onclick: () => send(t) }, t)));
  say('bot', 'Hi! 🌸 Ask me about products, delivery or ordering.');
  $('#chatform').addEventListener('submit', e => { e.preventDefault(); send($('#chatinput').value); $('#chatinput').value = ''; });
})();

/* ---------- texts that come from the settings ---------- */
function applySettings() {
  const s = data.settings, L = { target: '_blank', rel: 'noopener noreferrer' }, setA = (el, u) => { el.hidden = !u; if (u) el.href = u; };
  setA($('#floatwa'), wa(helloMsg)); setA($('#tabwa'), wa(helloMsg)); setA($('#requestwa'), wa(requestMsg('')));
  fill($('#footlinks'), wa('x') && h('a', { ...L, href: wa(helloMsg) }, 'WhatsApp'), s.instagram && h('a', { ...L, href: s.instagram }, 'Instagram'), s.facebook && h('a', { ...L, href: s.facebook }, 'Facebook'), s.tiktok && h('a', { ...L, href: s.tiktok }, 'TikTok'));
  fill($('#faq'), [['Do you deliver to my area?', s.delivery], ['How can I pay?', s.payment], ['Are the products genuine?', s.authenticity]].filter(x => x[1]).map(([q, a]) => h('details', null, h('summary', null, q), h('p', null, a))));
  const a = s.announcements, box = $('#announce'); box.hidden = !a.length;
  if (a.length) { let i = 0; const el = h('span', null, a[0]); fill(box, el);
    if (a.length > 1) setInterval(() => { if (document.hidden) return; i = (i + 1) % a.length; const sw = () => { el.textContent = a[i]; };
      if (reduced) return sw(); el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-14px)' }], 250).onfinish = () => { sw(); el.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], 300); }; }, 5000); }
}

/* ---------- scroll effects ---------- */
const seen = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('seen'); seen.unobserve(e.target); } }), { threshold: .12 });
const watch = () => document.querySelectorAll('.reveal:not(.seen),#steps:not(.seen)').forEach(e => seen.observe(e));
const spy = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.hash === '#' + (e.target.id === 'hero' ? 'home' : e.target.id))); }), { rootMargin: '-45% 0px -50% 0px' });
['hero', 'categories', 'shop', 'how', 'about'].forEach(i => spy.observe($('#' + i)));
let ticking = false, lastY = scrollY, gust = 0;
addEventListener('scroll', () => { $('.fabs').classList.toggle('away', scrollY > lastY && scrollY > 200); gust = Math.max(-6, Math.min(6, gust + (scrollY - lastY) * .02)); lastY = scrollY; if (ticking) return; ticking = true; requestAnimationFrame(() => { ticking = false;
  $('#header').classList.toggle('small', scrollY > 120); $('#progress').style.transform = `scaleX(${scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)})`; }); }, { passive: true });
if (!reduced && matchMedia('(hover:hover)').matches) $('#hero').addEventListener('pointermove', e => {
  const r = $('#hero').getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
  document.querySelectorAll('#scene [data-depth]').forEach(g => { const d = Number(g.dataset.depth); g.style.transform = `translate(${-x * d}px,${-y * d * .5}px)`; });
});

/* ---------- blossom branch in the hero ---------- */
(function () {
  const b = $('#branch'), wood = (d, w) => b.append(svg('path', { d, class: 'b-wood', 'stroke-width': w, pathLength: 1 }));
  wood('M1215 46C1130 72 1082 44 1004 82S884 122 806 96', 9); wood('M1070 62C1036 98 1030 122 990 146', 5); wood('M940 100C914 70 890 62 860 60', 4); wood('M1150 62C1132 100 1138 126 1112 156', 5); wood('M990 146C974 158 958 158 944 172', 3);
  [[806,96,1.1],[838,106,.8],[860,60,1],[890,68,.7],[914,112,1.2],[948,96,.8],[944,172,1],[990,146,1.2],[1016,116,.8],[1004,82,1],[1050,62,1.1],[1078,56,.8],[1112,156,1.2],[1134,112,.9],[1122,58,1],[1160,66,1.2],[1184,48,.9],[1030,150,.6],[968,64,.7]].forEach(([x, y, s], i) => {
    const f = svg('g', { class: 'b' + i % 6 }); for (let k = 0; k < 5; k++) f.append(svg('path', { class: 'b-petal', d: 'M0 0C-9-6-10-17-4-21L0-17 4-21C10-17 9-6 0 0Z', transform: `rotate(${k * 72 + i * 23})` }));
    f.append(svg('circle', { class: 'b-eye', r: 2.6 })); b.append(svg('g', { class: 'b-pos', transform: `translate(${x} ${y}) scale(${s})` }, f));
  });
})();

/* ---------- falling petals ---------- */
let petalsBurst = () => {};
const burstAt = (el, n) => { const r = el.getBoundingClientRect(); petalsBurst(r.left + r.width / 2, r.top + r.height / 2, n); };
if (!reduced) (function () {
  const c = $('#petals'), x = c.getContext('2d'), N = innerWidth < 720 ? 12 : 24; let W, H, ps = [], extra = [], raf = 0;
  const size = () => { const d = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight; c.width = W * d; c.height = H * d; x.setTransform(d, 0, 0, d, 0, 0); }; size(); addEventListener('resize', size);
  const mk = top => ({ x: Math.random() * W, y: top ? -20 : Math.random() * H, r: 5 + Math.random() * 7, vy: .5 + Math.random() * .9, vx: -.3 + Math.random() * .6, a: Math.random() * 6.28, va: (Math.random() - .5) * .03, sw: Math.random() * 6.28, o: .4 + Math.random() * .4, h: 335 + Math.random() * 15 });
  for (let i = 0; i < N; i++) ps.push(mk(false));
  const draw = (p, o) => { x.save(); x.translate(p.x, p.y); x.rotate(p.a); x.scale(1, .55 + .45 * Math.cos(p.sw)); x.globalAlpha = o; x.fillStyle = `hsl(${p.h},80%,84%)`; x.beginPath(); x.moveTo(0, -p.r); x.bezierCurveTo(p.r, -p.r * .6, p.r * .8, p.r * .8, 0, p.r); x.bezierCurveTo(-p.r * .8, p.r * .8, -p.r, -p.r * .6, 0, -p.r * .5); x.fill(); x.restore(); };
  function loop() {
    x.clearRect(0, 0, W, H); gust *= .94;
    const calm = scrollY > H * .6 ? (W < 721 ? .25 : .45) : 1; /* fewer petals over the products, so they stay easy to read */
    ps.forEach((p, i) => { p.sw += .02; p.x += p.vx + Math.sin(p.sw) * .6; p.y += p.vy - gust; p.a += p.va; if (p.y > H + 20 || p.x < -30 || p.x > W + 30) ps[i] = mk(true); else if (p.y < -40) p.y = H + 10; if (i < N * calm) draw(p, p.o * calm); });
    extra = extra.filter(p => p.life > 0); extra.forEach(p => { p.life -= .014; p.vy += .06; p.vx *= .985; p.x += p.vx; p.y += p.vy; p.a += p.va * 5; p.sw += .06; draw(p, Math.min(1, p.life * 1.6)); });
    raf = requestAnimationFrame(loop);
  }
  petalsBurst = (bx, by, n) => { for (let i = 0; i < n; i++) { const a = Math.random() * 6.28, v = 1.5 + Math.random() * 4; extra.push({ ...mk(false), x: bx, y: by, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2, life: 1 }); } };
  document.addEventListener('visibilitychange', () => { cancelAnimationFrame(raf); if (!document.hidden) loop(); });
  loop();
})();

/* ---------- start ---------- */
$('#year').textContent = new Date().getFullYear();
async function start() {
  watch();
  try {
    const r = await fetch('products.json', { cache: 'no-cache' }); if (!r.ok) throw Error(r.status);
    const n = normalise(await r.json()); data = n.data; n.problems.forEach(m => console.warn('Skipped product:', m));
  } catch (e) {
    console.error(e); $('#results').textContent = '';
    return fill($('#products'), h('div', { class: 'empty' }, 'The products could not be loaded. Please check your connection.', h('br'), h('button', { class: 'btn', onclick: () => location.reload() }, 'Try again')));
  }
  ready = true; const before = cart.length;
  cart = cart.filter(x => find(x.id)?.inStock); if (cart.length !== before) toast('Some items in your cart are no longer available and were removed.');
  saveCart(); applySettings(); renderCats(); renderProducts(); renderRecent(); watch(); fromHash();
  if (/^#(shop|categories|how|about)$/.test(location.hash)) $(location.hash).scrollIntoView({ behavior: 'instant' });
}
start();
