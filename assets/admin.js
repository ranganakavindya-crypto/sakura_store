/* Sakura Store manager.
   There is no server and no shared password. This page can only change the site when you give it
   a GitHub access token. The token goes to api.github.com and nowhere else, and it is stored on
   this device only in encrypted form (AES-256-GCM, key made from your password). */
import { CATS, $, h, fill, icon, money, digits, emojiFor, safeImg, safeLink, normalise, validate, nextId } from './common.js';

if (window.top !== window.self) { document.body.replaceChildren('This page cannot be shown inside another site.'); throw Error('framed'); }

const FILE = 'products.json', API = 'https://api.github.com', VAULT = 'sakura_vault', ITER = 600000, IDLE = 20 * 60e3;
let token = null, repo = null, base = null, data = null, tab = 'Products', busy = false;
const pending = new Map(); /* new photos not published yet: path -> {blob,url} */
const published = new Map(); /* photos published in this session, shown until the site refreshes */
const list = { q: '', cat: '', show: '' };

/* ---------- small helpers ---------- */
let toastT;
function toast(msg, label, fn) {
  $('.toast')?.remove(); clearTimeout(toastT);
  const t = h('div', { class: 'toast', role: 'status' }, msg, label && h('button', { onclick: () => { t.remove(); fn(); } }, label));
  ($('#dlg').open ? $('#dlg') : document.body).append(t); toastT = setTimeout(() => t.remove(), 6000);
}
const field = (label, el, hint) => h('label', { class: 'f' }, label, el, hint && h('small', null, hint));
const input = (o = {}) => h('input', { class: 'in', ...o });
function dialog(title, body, foot, small) {
  const d = $('#dlg'); d.className = small ? 'small' : '';
  fill(d, h('div', { class: 'dh' }, h('h2', null, title), h('button', { class: 'x', 'aria-label': 'Close', onclick: () => d.close() }, icon('x'))), h('div', { class: 'db' }, body), h('div', { class: 'df' }, foot));
  if (!d.open) d.showModal(); return d;
}
/* ask(...) returns the chosen value, or null when closed */
function ask(title, text, ...choices) {
  return new Promise(res => {
    let v = null; const d = dialog(title, h('p', null, text), choices.map(([label, val, cls]) => h('button', { class: 'btn ' + (cls || 'light'), onclick: () => { v = val; d.close(); } }, label)), true);
    d.addEventListener('close', () => res(v), { once: true });
  });
}
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0));
const enc = new TextEncoder(), dec = new TextDecoder();

/* ---------- encrypted token ---------- */
async function keyFrom(pass, salt, iterations) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(pass) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(pass, salt, ITER), enc.encode(token)));
  localStorage.setItem(VAULT, JSON.stringify({ v: 1, repo, iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct) }));
}
function vault() { try { const v = JSON.parse(localStorage.getItem(VAULT)); return v && v.ct && v.repo ? v : null; } catch { return null; } }
async function unseal(v, pass) { return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(v.iv) }, await keyFrom(pass, unb64(v.salt), v.iter), unb64(v.ct))); }

/* ---------- GitHub ---------- */
async function gh(path, method = 'GET', body) {
  let r;
  try { r = await fetch(`${API}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}${path}`, { method, cache: 'no-store', referrerPolicy: 'no-referrer', headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); }
  catch { throw Error('Could not reach GitHub. Check your internet connection.'); }
  if (r.ok) return r.json();
  const m = (await r.json().catch(() => ({}))).message || '', e = Error(
    r.status === 401 ? 'GitHub refused the token. It may be expired or deleted. Create a new one and connect again.' :
    r.status === 404 ? 'Not found. Check the GitHub username, repository name and branch, and that the token was given access to this repository.' :
    r.status === 403 ? (/rate limit/i.test(m) ? 'GitHub is limiting requests. Wait a few minutes.' : 'The token is not allowed to do this. It needs the permission Contents: Read and write.') : `GitHub error ${r.status}. ${m}`);
  e.status = r.status; throw e;
}
const enc1 = p => p.split('/').map(encodeURIComponent).join('/');
const headSha = async () => (await gh('/git/ref/heads/' + enc1(repo.branch))).object.sha;
async function fileAt(ref) { const f = await gh(`/contents/${FILE}?ref=${encodeURIComponent(ref)}`), b = await gh('/git/blobs/' + f.sha); return { sha: f.sha, text: dec.decode(unb64(b.content)) }; }
async function loadLive() {
  const f = await fileAt(await headSha()); let j;
  try { j = JSON.parse(f.text.replace(/^\uFEFF/, '')); } catch { throw Error('products.json in your repository is not valid JSON. Fix it on GitHub first.'); }
  const n = normalise(j); data = n.data; base = { sha: f.sha, snap: snap() };
  if (n.problems.length) toast(`${n.problems.length} products could not be read and were skipped.`);
}
const snap = () => JSON.stringify([data.whatsapp, data.settings, data.products]);
const usedPhotos = () => new Set(data.products.flatMap(p => [p.image, ...(p.gallery || [])]));
const dirty = () => !!data && (snap() !== base.snap);

async function publish() {
  if (busy || !dirty()) return;
  busy = true; const btn = $('#publish'); btn.disabled = true; const step = t => { $('#status').textContent = t; };
  try {
    step('Checking the live version…');
    const head = await headSha(), live = await fileAt(head);
    if (live.sha !== base.sha) {
      const a = await ask('The shop was changed somewhere else', 'Since you opened this page, products.json was changed by another device or on GitHub. If you publish now, those changes are replaced by yours. The older version stays in History.', ['Cancel', 'no'], ['Replace with mine', 'yes', 'red']);
      if (a !== 'yes') return;
    }
    const used = usedPhotos(), shots = [...pending].filter(([p]) => used.has(p)), sentSnap = snap(), tree = [];
    for (const [i, [path, s]] of shots.entries()) {
      step(`Uploading photo ${i + 1} of ${shots.length}…`);
      const b = await gh('/git/blobs', 'POST', { content: b64(new Uint8Array(await s.blob.arrayBuffer())), encoding: 'base64' });
      tree.push({ path, mode: '100644', type: 'blob', sha: b.sha });
    }
    step('Saving…');
    const updated = new Date().toISOString(), out = JSON.stringify({ updated, whatsapp: data.whatsapp, settings: data.settings, products: data.products }, null, 2) + '\n';
    const jb = await gh('/git/blobs', 'POST', { content: b64(enc.encode(out)), encoding: 'base64' });
    tree.push({ path: FILE, mode: '100644', type: 'blob', sha: jb.sha });
    const parent = await gh('/git/commits/' + head), t = await gh('/git/trees', 'POST', { base_tree: parent.tree.sha, tree });
    const c = await gh('/git/commits', 'POST', { message: `Update shop: ${data.products.length} products` + (shots.length ? `, ${shots.length} new photos` : ''), tree: t.sha, parents: [head] });
    await gh('/git/refs/heads/' + enc1(repo.branch), 'PATCH', { sha: c.sha, force: false });
    base = { sha: jb.sha, snap: sentSnap }; shots.forEach(([p, s]) => { published.set(p, s); pending.delete(p); });
    toast('Published. Your shop updates in about a minute.'); waitLive(updated);
  } catch (e) { ask('Could not publish', (e.status === 422 ? 'GitHub did not accept the change. The branch may be protected or was changed at the same moment. ' : '') + e.message + ' Your changes are still here.', ['OK', 1]); }
  finally { busy = false; refresh(); }
}
let liveMsg = '';
async function waitLive(stamp) {
  liveMsg = 'Published. Waiting for the shop to refresh…'; refresh();
  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 6000));
    try { const j = await (await fetch(`${FILE}?t=${Date.now()}`, { cache: 'no-store' })).json(); if (j.updated === stamp) { liveMsg = 'Live now ✓'; refresh(); return; } } catch {}
  }
  liveMsg = 'Published. The shop is still refreshing. Check the Actions tab on GitHub if it takes long.'; refresh();
}
function refresh() {
  if (!data) return; const d = dirty();
  $('#publish').disabled = !d || busy; if (!busy) $('#status').textContent = d ? 'You have changes that are not published' : liveMsg || 'Everything is published';
}
addEventListener('beforeunload', e => { if (dirty() || busy) e.preventDefault(); });

/* ---------- connect / unlock / lock ---------- */
function gate(...k) { $('#app').hidden = true; $('#gate').hidden = false; fill($('#gate'), h('div', { class: 'gatebox' }, k)); $('#gate input')?.focus(); }
async function enter() {
  if (!data || !dirty()) await loadLive();
  $('#gate').replaceChildren(); $('#gate').hidden = true; $('#app').hidden = false; active(); draw();
}
function working(btn, on) { btn.disabled = on; }
function setupScreen(msg) {
  const o = input({ required: true, autocomplete: 'off', spellcheck: 'false', value: repo?.owner || '' }), n = input({ required: true, autocomplete: 'off', spellcheck: 'false', value: repo?.name || '' }), b = input({ required: true, value: repo?.branch || 'main', spellcheck: 'false' });
  const t = input({ type: 'password', required: true, autocomplete: 'off', placeholder: 'github_pat_…' }), p1 = input({ type: 'password', autocomplete: 'new-password' }), p2 = input({ type: 'password', autocomplete: 'new-password' }), once = h('input', { type: 'checkbox' });
  const err = h('p', { class: 'err', role: 'alert' }, msg || ''), btn = h('button', { class: 'btn' }, 'Connect'), pw = h('div', { class: 'two' }, field('Choose a password', p1, 'At least 12 characters'), field('Repeat it', p2));
  once.addEventListener('change', () => { pw.hidden = once.checked; });
  gate(h('h1', null, 'Connect your shop'), h('p', null, 'You do this once on each device. Follow the guide to create the GitHub token.'),
    h('form', { class: 'form', onsubmit: async e => {
      e.preventDefault(); err.textContent = ''; const tk = t.value.trim();
      if (tk.startsWith('ghp_')) { err.textContent = 'This is a classic token, which can open all your repositories. Please create a fine-grained token for this one repository.'; return; }
      if (!tk.startsWith('github_pat_')) { err.textContent = 'This does not look like a GitHub token. It should start with github_pat_'; return; }
      if (!once.checked && p1.value.length < 12) { err.textContent = 'Please use a password of at least 12 characters.'; return; }
      if (!once.checked && p1.value !== p2.value) { err.textContent = 'The two passwords are different.'; return; }
      working(btn, true); repo = { owner: o.value.trim(), name: n.value.trim(), branch: b.value.trim() }; token = tk;
      try { await enter(); if (!once.checked) await seal(p1.value); } catch (x) { token = null; err.textContent = x.message; } finally { working(btn, false); }
    } }, h('div', { class: 'two' }, field('GitHub username', o), field('Repository name', n)), field('Branch', b), field('Fine-grained access token', t), h('label', { class: 'check' }, once, 'Use once and do not save it here (for a computer that is not yours)'), pw, err, btn));
}
function unlockScreen() {
  const v = vault(); if (!v) return setupScreen();
  const p = input({ type: 'password', required: true, autocomplete: 'current-password' }), err = h('p', { class: 'err', role: 'alert' }), btn = h('button', { class: 'btn' }, 'Unlock');
  gate(h('h1', null, 'Unlock the manager'), h('p', null, `${v.repo.owner}/${v.repo.name}`), h('form', { class: 'form', onsubmit: async e => {
    e.preventDefault(); err.textContent = ''; working(btn, true);
    try { token = await unseal(v, p.value); } catch { token = null; p.value = ''; err.textContent = 'Wrong password.'; working(btn, false); return; }
    try { repo = v.repo; await enter(); } catch (x) { token = null; err.textContent = x.message; } finally { working(btn, false); }
  } }, field('Password', p), err, btn), h('button', { class: 'linkb', onclick: forget }, 'Forgot the password, or the token expired? Connect again'));
}
async function forget() {
  if (await ask('Disconnect this device?', 'The saved token is removed from this browser. Your shop and products are not touched. Also delete the old token on GitHub.', ['Cancel', 0], ['Disconnect', 1, 'red']) !== 1) return;
  repo = vault()?.repo || repo; localStorage.removeItem(VAULT); token = null; setupScreen();
}
function lock() { if (busy) return; if ($('#dlg').open) $('#dlg').close(); token = null; unlockScreen(); }
let idleT; function active() { clearTimeout(idleT); if (token) idleT = setTimeout(() => busy ? active() : lock(), IDLE); }
for (const e of ['pointerdown', 'keydown']) addEventListener(e, active, { passive: true });
$('#lock').addEventListener('click', lock); $('#publish').addEventListener('click', publish);

/* ---------- photos ---------- */
const urlOf = p => (pending.get(p) || published.get(p))?.url || (safeImg(p) ? encodeURI(safeImg(p)) : '');
const pic = (p, cat, tag = 'div', o = {}) => h(tag, { class: 'pic', ...o }, emojiFor(cat), p && h('img', { src: urlOf(p), alt: '', loading: 'lazy', onerror: e => e.target.remove() }));
const slug = s => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'photo';
/* Redraws the photo smaller. This also removes hidden data such as the GPS place it was taken. */
async function addPhoto(file, name) {
  if (!/^image\//.test(file.type) || /svg/.test(file.type)) throw Error(`${file.name}: please use a JPG, PNG or WebP photo.`);
  let bmp; try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw Error(`${file.name}: this browser cannot open the photo. Save it as JPG and try again.`); }
  const k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  const make = (t, q) => new Promise(r => c.toBlob(r, t, q)); let blob = await make('image/webp', .82); if (!blob || blob.type !== 'image/webp') blob = await make('image/jpeg', .85);
  if (!blob) throw Error(`${file.name}: the photo could not be prepared.`);
  const id = [...crypto.getRandomValues(new Uint8Array(3))].map(b => b.toString(16).padStart(2, '0')).join(''), path = `images/${slug(name || file.name.replace(/\.\w+$/, ''))}-${id}.${blob.type === 'image/webp' ? 'webp' : 'jpg'}`;
  pending.set(path, { blob, url: URL.createObjectURL(blob) }); return path;
}
function dropBox(title, onFiles) {
  const inp = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { onFiles([...inp.files]); inp.value = ''; } });
  const b = h('button', { type: 'button', class: 'drop', onclick: () => inp.click() }, icon('photo'), h('b', null, title), h('small', null, 'Drop photos here, or tap to choose. They are made smaller for you.'));
  b.addEventListener('dragover', e => { e.preventDefault(); b.classList.add('over'); }); b.addEventListener('dragleave', () => b.classList.remove('over'));
  b.addEventListener('drop', e => { e.preventDefault(); b.classList.remove('over'); onFiles([...e.dataTransfer.files]); });
  return [b, inp];
}
for (const e of ['dragover', 'drop']) addEventListener(e, x => x.preventDefault());

/* ---------- tabs ---------- */
const TABS = { Products: productsTab, 'Add many': bulkTab, 'Shop settings': settingsTab, 'History and backup': historyTab };
function draw() {
  fill($('#tabs'), Object.keys(TABS).map(t => h('button', { 'aria-current': String(t === tab), onclick: () => { tab = t; draw(); } }, t)));
  fill($('#view'), TABS[tab]()); refresh();
}
const cats = () => [...new Set([...CATS.map(c => c[0]), ...data.products.map(p => p.category)])];

function productsTab() {
  const box = h('div'), rows = () => {
    const q = list.q.toLowerCase(), l = data.products.filter(p => (!list.cat || p.category === list.cat) && (!q || (p.name + ' ' + p.id).toLowerCase().includes(q)) && (!list.show || (list.show === 'out' ? !p.inStock : list.show === 'photo' ? !p.image : p.description.length < 20)));
    fill(box, l.length ? l.map(row) : h('div', { class: 'empty' }, data.products.length ? 'No products match.' : 'No products yet. Add your first one.'));
  };
  function row(p) {
    const price = input({ type: 'number', min: 0, step: 'any', value: p.price, 'aria-label': 'Price of ' + p.name, onchange: e => { const v = Number(e.target.value); if (e.target.value === '' || !(v >= 0)) { e.target.value = p.price; return; } p.price = v; refresh(); toast('Price changed. Publish when you are ready.'); } });
    const ic = (n, label, fn, on) => h('button', { 'aria-label': label + ': ' + p.name, title: label, 'aria-pressed': on == null ? null : String(!!on), onclick: fn }, icon(n));
    return h('div', { class: 'row' }, pic(p.image, p.category, 'button', { 'aria-label': 'Edit ' + p.name, onclick: () => editor(p) }),
      h('button', { class: 'name', onclick: () => editor(p) }, h('b', null, p.name), h('small', null, `${p.id} · ${p.category}`), !p.image && h('small', { class: 'warn' }, ' · no photo')),
      h('label', { class: 'pricein' }, 'Rs.', price),
      h('button', { class: 'stock', 'aria-pressed': String(p.inStock), onclick: () => { p.inStock = !p.inStock; rows(); refresh(); } }, p.inStock ? 'In stock' : 'Sold out'),
      h('div', { class: 'icons' }, ic('star', 'Show first (featured)', () => { if (p.featured) delete p.featured; else p.featured = true; rows(); refresh(); }, p.featured),
        ic('up', 'Move to top', () => { data.products = [p, ...data.products.filter(x => x !== p)]; rows(); refresh(); }),
        ic('copy', 'Make a copy', () => { const c = structuredClone(p); c.id = nextId(data.products); c.name += ' (copy)'; delete c.featured; editor(c, true); }),
        ic('trash', 'Delete', () => { const i = data.products.indexOf(p); data.products.splice(i, 1); rows(); refresh(); toast('Deleted.', 'Undo', () => { data.products.splice(i, 0, p); draw(); }); })));
  }
  rows();
  return [h('div', { class: 'tools' }, h('button', { class: 'btn red', onclick: () => editor() }, icon('plus'), 'Add product'),
    input({ type: 'search', placeholder: 'Find a product', 'aria-label': 'Find a product', value: list.q, oninput: e => { list.q = e.target.value; rows(); } }),
    h('select', { class: 'in', 'aria-label': 'Category', onchange: e => { list.cat = e.target.value; rows(); } }, h('option', { value: '' }, 'All categories'), [...new Set(data.products.map(p => p.category))].sort().map(c => h('option', { value: c, selected: c === list.cat }, c))),
    h('select', { class: 'in', 'aria-label': 'Show', onchange: e => { list.show = e.target.value; rows(); } }, [['', 'Show all'], ['out', 'Sold out'], ['photo', 'Without photo'], ['desc', 'Short description']].map(([v, t]) => h('option', { value: v, selected: v === list.show }, t)))), box];
}

function editor(p, isNew = !p) {
  const v = p || { id: nextId(data.products), name: '', category: list.cat || data.products.at(-1)?.category || CATS[0][0], price: '', inStock: true, description: '', image: '' };
  let shots = [v.image, ...(v.gallery || [])].filter(Boolean); const strip = h('div', { class: 'shots' }), err = h('p', { class: 'err', role: 'alert' });
  const name = input({ value: v.name, maxlength: 160 }), price = input({ type: 'number', min: 0, step: 'any', inputmode: 'decimal', value: v.price }), old = input({ type: 'number', min: 0, step: 'any', inputmode: 'decimal', value: v.oldPrice || '' }), badge = input({ value: v.badge || '', maxlength: 24 });
  const desc = h('textarea', { class: 'in', rows: 5, maxlength: 3000, value: v.description }), stock = h('input', { type: 'checkbox', checked: v.inStock }), feat = h('input', { type: 'checkbox', checked: !!v.featured });
  const NEW = '\u0000new', other = input({ placeholder: 'New category name', maxlength: 40, hidden: true, 'aria-label': 'New category name' });
  const cat = h('select', { class: 'in', onchange: () => { other.hidden = cat.value !== NEW; if (!other.hidden) other.focus(); } }, cats().map(c => h('option', { value: c, selected: c === v.category }, c)), h('option', { value: NEW }, '+ New category…'));
  const paint = () => fill(strip, shots.map((s, i) => h('div', { class: 'shot' }, pic(s, v.category), h('div', null, i ? h('button', { type: 'button', onclick: () => { shots = [s, ...shots.filter(x => x !== s)]; paint(); } }, 'Make main') : h('span', null, 'Main photo'), h('button', { type: 'button', 'aria-label': 'Remove photo', onclick: () => { shots = shots.filter(x => x !== s); paint(); } }, 'Remove')))));
  const files = async fs => { err.textContent = ''; for (const f of fs) { if (shots.length >= 8) { err.textContent = 'You can add up to 8 photos.'; break; } try { shots.push(await addPhoto(f, name.value)); paint(); } catch (x) { err.textContent = x.message; } } };
  const save = again => {
    try {
      const n = validate({ id: v.id, name: name.value, category: cat.value === NEW ? other.value : cat.value, price: price.value, oldPrice: old.value, badge: badge.value, inStock: stock.checked, featured: feat.checked, description: desc.value, image: shots[0] || '', gallery: shots.slice(1) });
      if (n.oldPrice && n.oldPrice <= n.price) throw Error('The old price must be higher than the price now. Leave it empty if there is no discount.');
      const i = data.products.findIndex(x => x.id === n.id); if (isNew || i < 0) data.products.unshift(n); else data.products[i] = n;
      draw(); if (again) editor(); else $('#dlg').close(); toast('Saved. Press Publish to update the shop.');
    } catch (x) { err.textContent = x.message; err.scrollIntoView({ block: 'center' }); }
  };
  paint();
  const d = dialog(isNew ? 'Add product' : 'Edit product', [dropBox('Add photos', files), strip, field('Product name', name), h('div', { class: 'two' }, h('div', null, field('Category', cat), other), h('div', null, field('Badge (optional)', badge), h('div', { class: 'quick' }, ['New', 'Bestseller', 'Sale', 'Limited'].map(b => h('button', { type: 'button', onclick: () => { badge.value = b; } }, b))))),
    h('div', { class: 'two' }, field('Price (Rs.)', price), field('Old price (optional)', old, 'Shown crossed out')), field('Description', desc), h('label', { class: 'check' }, stock, 'In stock'), h('label', { class: 'check' }, feat, 'Show this product first'), err],
    [isNew && h('button', { class: 'btn light', onclick: () => save(true) }, 'Save and add another'), h('button', { class: 'btn', onclick: () => save(false) }, 'Save product')]);
  d.onpaste = e => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); files(f); } };
  d.scrollTop = 0; if (isNew) name.focus();
}

/* ---------- add many ---------- */
let bulk = [];
function bulkTab() {
  const box = h('div'), add = h('button', { class: 'btn', onclick: () => {
    const bad = bulk.find(b => !b.name.trim() || b.price === '' || !(Number(b.price) >= 0)); if (bad) { toast('Every product needs a name and a price.'); return; }
    const made = []; bulk.forEach(b => made.push(validate({ id: nextId([...data.products, ...made]), name: b.name, category: b.category, price: b.price, inStock: true, image: b.image })));
    data.products.unshift(...made); bulk = []; tab = 'Products'; list.q = list.cat = list.show = ''; draw(); toast(`${made.length} products added. Press Publish to update the shop.`);
  } });
  const all = h('select', { class: 'in', 'aria-label': 'Set category for all', onchange: () => { bulk.forEach(b => { b.category = all.value; }); paint(); } }, h('option', { value: '' }, 'Set category for all…'), cats().map(c => h('option', { value: c }, c)));
  const bar = h('div', { class: 'tools' }, all, add);
  const paint = () => { bar.hidden = !bulk.length; add.textContent = `Add ${bulk.length} products`; fill(box, bulk.map(b => h('div', { class: 'bulk' }, pic(b.image, b.category), input({ value: b.name, 'aria-label': 'Name', oninput: e => { b.name = e.target.value; } }), h('select', { class: 'in', 'aria-label': 'Category', onchange: e => { b.category = e.target.value; } }, cats().map(c => h('option', { value: c, selected: c === b.category }, c))), input({ type: 'number', min: 0, step: 'any', placeholder: 'Price', 'aria-label': 'Price', value: b.price, oninput: e => { b.price = e.target.value; } }), h('button', { class: 'linkb', 'aria-label': 'Remove', onclick: () => { bulk = bulk.filter(x => x !== b); paint(); } }, '×')))); };
  paint();
  return [h('h2', null, 'Add many products'), h('p', { class: 'note' }, 'Choose many photos at once. Each photo becomes one product, and its file name becomes the product name. Then type the prices.'),
    h('div', { class: 'form' }, dropBox('Add photos', async fs => { for (const f of fs) { try { bulk.push({ image: await addPhoto(f), name: f.name.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').trim(), category: all.value || data.products[0]?.category || CATS[0][0], price: '' }); paint(); } catch (x) { toast(x.message); } } })), h('h3', null, ' '), bar, box,
    h('h3', null, 'From a spreadsheet'), h('p', { class: 'note' }, 'Export the CSV, edit it in Excel or Google Sheets, then import it again. Photos keep the names in the image column.'), importTools()];
}
const COLS = ['id', 'name', 'category', 'price', 'oldPrice', 'badge', 'inStock', 'featured', 'description', 'image', 'gallery'];
/* A leading ' stops Excel from running a cell as a formula */
const cell = v => { v = Array.isArray(v) ? v.join('|') : String(v ?? ''); if (/^[=+\-@\t]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
function download(name, text, type) { const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
const day = () => new Date().toISOString().slice(0, 10);
function importTools() {
  const f = h('input', { type: 'file', accept: '.csv,.json', hidden: true, onchange: () => { if (f.files[0]) importFile(f.files[0]); f.value = ''; } });
  return h('div', { class: 'tools' }, h('button', { class: 'btn light', onclick: () => download(`sakura-products-${day()}.csv`, '\uFEFF' + [COLS.join(','), ...data.products.map(p => COLS.map(k => cell(p[k])).join(','))].join('\r\n'), 'text/csv') }, 'Export CSV'),
    h('button', { class: 'btn light', onclick: () => download(`sakura-backup-${day()}.json`, JSON.stringify({ whatsapp: data.whatsapp, settings: data.settings, products: data.products }, null, 2), 'application/json') }, 'Download backup'), h('button', { class: 'btn light', onclick: () => f.click() }, 'Import CSV or backup'), f);
}
function parseCSV(t) {
  const rows = []; let r = [], c = '', q = false; t = t.replace(/^\uFEFF/, ''); const sep = (t.split('\n')[0].match(/;/g) || []).length > (t.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  const end = () => { r.push(c); if (r.some(x => x.trim() !== '')) rows.push(r); r = []; c = ''; };
  for (let i = 0; i < t.length; i++) { const ch = t[i], n = t[i + 1]; if (q) { if (ch === '"' && n === '"') { c += '"'; i++; } else if (ch === '"') q = false; else c += ch; } else if (ch === '"') q = true; else if (ch === sep) { r.push(c); c = ''; } else if (ch === '\n') end(); else if (ch !== '\r') c += ch; }
  end(); const k = (rows.shift() || []).map(x => x.trim()); return rows.map(v => Object.fromEntries(k.map((x, i) => [x, (v[i] ?? '').replace(/^'(?=[=+\-@\t])/, '')])));
}
async function importFile(f) {
  try {
    const t = await f.text(); let j = null, inc;
    if (/\.json$/i.test(f.name)) { j = JSON.parse(t.replace(/^\uFEFF/, '')); inc = Array.isArray(j) ? j : j.products; } else inc = parseCSV(t);
    if (!Array.isArray(inc) || !inc.length) throw Error('No products were found in this file.');
    const clean = inc.map((p, i) => validate(p, i)), a = await ask('Import products', `Found ${clean.length} products in the file. You have ${data.products.length} now.`, ['Cancel', ''], ['Add and update', 'merge'], ['Replace everything', 'all', 'red']);
    if (!a) return;
    const out = a === 'all' ? [] : [...data.products]; for (const p of clean) { if (!p.id) p.id = nextId([...out, ...clean]); const i = out.findIndex(x => x.id === p.id); if (i >= 0) out[i] = p; else out.push(p); }
    data.products = out; if (a === 'all' && j && !Array.isArray(j)) { const n = normalise(j).data; data.settings = n.settings; if (n.whatsapp) data.whatsapp = n.whatsapp; }
    tab = 'Products'; draw(); toast('Imported. Check the list, then press Publish.');
  } catch (e) { ask('Could not import', e.message, ['OK', 1]); }
}

/* ---------- settings ---------- */
function settingsTab() {
  const s = data.settings, err = h('p', { class: 'err', role: 'alert' }), T = (v, r) => h('textarea', { class: 'in', rows: r, value: v });
  const w = input({ value: data.whatsapp, inputmode: 'tel' }), an = T(s.announcements.join('\n'), 3), de = T(s.delivery, 3), pa = T(s.payment, 3), au = T(s.authenticity, 3), so = { instagram: input({ type: 'url', value: s.instagram }), facebook: input({ type: 'url', value: s.facebook }), tiktok: input({ type: 'url', value: s.tiktok }) };
  return [h('h2', null, 'Shop settings'), h('form', { class: 'form', novalidate: true, onsubmit: e => {
    e.preventDefault(); err.textContent = ''; let n = digits(w.value); if (/^0\d{9}$/.test(n)) n = '94' + n.slice(1);
    if (n.length < 10 || n.length > 15) { err.textContent = 'Enter the WhatsApp number with country code, for example 94771234567.'; return; }
    for (const [k, el] of Object.entries(so)) if (el.value.trim() && !safeLink(el.value)) { err.textContent = `The ${k} link must start with https://`; return; }
    data = normalise({ whatsapp: n, products: data.products, settings: { announcements: an.value.split('\n'), delivery: de.value, payment: pa.value, authenticity: au.value, ...Object.fromEntries(Object.entries(so).map(([k, el]) => [k, el.value])) } }).data; w.value = data.whatsapp; refresh(); toast('Saved. Press Publish to update the shop.');
  } }, field('WhatsApp number', w, 'Orders go to this number'), field('Messages in the top bar', an, 'One per line. They change every 5 seconds.'), field('Answer: Do you deliver to my area?', de), field('Answer: How can I pay?', pa), field('Answer: Are the products genuine?', au, 'These answers show on the page and in the chat assistant.'), field('Instagram link', so.instagram), field('Facebook link', so.facebook), field('TikTok link', so.tiktok), err, h('button', { class: 'btn' }, 'Save settings')),
  h('h3', null, 'This device'), h('p', { class: 'note' }, 'Remove the saved token from this browser. Do this before you sell or give away the device.'), h('button', { class: 'btn light', onclick: forget }, 'Disconnect this device')];
}

/* ---------- history ---------- */
function historyTab() {
  const box = h('div', null, 'Loading…');
  gh(`/commits?path=${FILE}&sha=${encodeURIComponent(repo.branch)}&per_page=20`).then(cs => fill(box, cs.map((c, i) => h('div', { class: 'hist' }, h('div', null, h('b', null, c.commit.message.split('\n')[0]), h('small', null, new Date(c.commit.committer.date).toLocaleString() + ' · ' + c.commit.author.name)), i ? h('button', { class: 'btn light', onclick: async () => {
    if (dirty() && await ask('Replace your changes?', 'You have changes that are not published. Loading an older version replaces them.', ['Cancel', 0], ['Load older version', 1, 'red']) !== 1) return;
    try { data = normalise(JSON.parse((await fileAt(c.sha)).text)).data; tab = 'Products'; draw(); toast('Older version loaded. Press Publish to make it live again.'); } catch (e) { ask('Could not load it', e.message, ['OK', 1]); }
  } }, 'Load this version') : h('small', null, 'Newest'))))).catch(e => fill(box, h('p', { class: 'err' }, e.message)));
  return [h('h2', null, 'History'), h('p', { class: 'note' }, 'Every publish is kept on GitHub. If something goes wrong, load an older version and publish it.'), box, h('h3', null, 'Backup'), importTools()];
}

unlockScreen();
