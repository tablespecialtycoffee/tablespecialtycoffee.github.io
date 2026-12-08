/* Table Coffee — simpan APLIKASI (bukan data) di HP, untuk portal, stok, keuangan, dan hr sekaligus.
 *
 * Halaman dibuka dari HP seketika, lalu versi terbaru diperiksa di belakang. Bila ada versi baru, halaman diberi tahu
 * (cepat.js menampilkannya) dan pembukaan berikutnya sudah memakai versi baru.
 * Permintaan ke server Google (POST) tidak pernah disentuh atau disimpan di sini. Data ada di cepat.js.
 *
 * Mematikan: ganti isi file ini dengan satu baris berikut lalu unggah:
 *   self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.map(n=>caches.delete(n)))).then(()=>self.registration.unregister())));
 */
const APP = 'tc-app-1', HURUF = 'tc-huruf-1';
const HALAMAN = ['/', '/stok/', '/keuangan/', '/hr/'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(Promise.all(HALAMAN.map((p) => perbarui(p).catch(() => false))));   // satu gagal tidak menggagalkan yang lain
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((k) => Promise.all(k.filter((n) => /^tc-/.test(n) && n !== APP && n !== HURUF).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

/** Ambil halaman + skripnya dari server. Disimpan hanya bila semuanya utuh. true = ada yang berubah dari simpanan lama. */
async function perbarui(path) {
  const res = await fetch(path, { cache: 'no-cache', credentials: 'omit' });
  if (!res.ok || res.redirected || !/text\/html/.test(res.headers.get('content-type') || '')) return false;
  const teks = await res.clone().text();
  if (!/<\/html>\s*$/i.test(teks)) return false;
  const c = await caches.open(APP), ganti = [];
  let berubah = false;
  const bandingkan = async (kunci, baru, isi) => {
    const lama = await c.match(kunci);
    if (lama && (await lama.text()) === isi) return;
    if (lama) berubah = true;
    ganti.push([kunci, baru]);
  };
  const skrip = [...teks.matchAll(/<script src="([^"]+)"/g)].map((m) => new URL(m[1], self.location.origin + path)).filter((u) => u.origin === self.location.origin);
  for (const u of skrip) {
    const r = await fetch(u.href, { cache: 'no-cache', credentials: 'omit' });
    if (!r.ok) throw new Error('skrip belum lengkap');   // jangan pasang halaman baru tanpa skripnya
    await bandingkan(u.href, r.clone(), await r.text());
  }
  await bandingkan(path, res, teks);
  for (const [k, r] of ganti) await c.put(k, r);
  return berubah;
}
async function kabari(path) {
  for (const w of await self.clients.matchAll({ type: 'window' })) if (new URL(w.url).pathname === path) w.postMessage({ tc: 'versi-baru' });
}
async function simpan(nama, kunci, res) { if (res.ok) await (await caches.open(nama)).put(kunci, res.clone()); return res; }

self.addEventListener('fetch', (e) => {
  const q = e.request, u = new URL(q.url);
  if (q.method !== 'GET') return;
  if (u.origin === self.location.origin) {
    if (q.mode === 'navigate') {
      if (HALAMAN.indexOf(u.pathname) < 0 || (u.search && !/^\?ke=/.test(u.search))) return;   // ?v=... selalu dari server
      e.respondWith(caches.open(APP).then((c) => c.match(u.pathname)).then((r) => r || fetch(q)));
      e.waitUntil(perbarui(u.pathname).then((b) => b && kabari(u.pathname)).catch(() => {}));
      return;
    }
    if (/\.js$/.test(u.pathname) && u.pathname !== '/sw.js') {   // diperiksa ulang bersama halamannya (perbarui)
      e.respondWith(caches.open(APP).then((c) => c.match(u.href)).then((r) => r || fetch(q).then((b) => simpan(APP, u.href, b))));
    } else if (/\.(png|svg|json)$/.test(u.pathname)) {
      const baru = fetch(q).then((b) => simpan(APP, u.href, b));
      e.respondWith(caches.open(APP).then((c) => c.match(u.href)).then((r) => r || baru));
      e.waitUntil(baru.catch(() => {}));
    }
    return;
  }
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    // alamat file huruf berganti bila isinya berganti, jadi cukup diambil sekali
    e.respondWith(caches.open(HURUF).then((c) => c.match(u.href, { ignoreVary: true }))
      .then((r) => r || fetch(u.href, { mode: 'cors', credentials: 'omit' }).then((b) => simpan(HURUF, u.href, b))));
  }
});
