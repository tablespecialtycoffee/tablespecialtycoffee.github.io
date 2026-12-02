/* Table Coffee — bar bawah bersama (portal, stok, keuangan). Satu file, dipakai semua aplikasi.
 * Peran disimpan di localStorage 'tc_peran' (owner/manager/staff) oleh aplikasi yang tahu siapa yang masuk.
 * API: TCDock.peran('owner'|''), TCDock.aktif('home'|'stok'|'keu'|'absen'), TCDock.sembunyi(true|false)
 */
(function () {
  if (window.TCDock) return;
  var B = 'https://tablespecialtycoffee.github.io/';
  var IKON = {
    home: '<path d="M4 11 12 4l8 7v8.5a.5.5 0 0 1-.5.5H15v-6H9v6H4.5a.5.5 0 0 1-.5-.5z"/>',
    stok: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/>',
    keu: '<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18M16 15h2"/>',
    absen: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'
  };
  var ITEM = [
    { k: 'home', t: 'Beranda', u: B },
    { k: 'stok', t: 'Stok', u: B + 'stok/', bukanKeu: true },
    { k: 'keu', t: 'Keuangan', u: B + 'keuangan/#bon', mgr: true },
    { k: 'absen', t: 'Absen', u: B + 'keuangan/#absen' }
  ];
  function ambil() { try { return localStorage.getItem('tc_peran') || ''; } catch (e) { return ''; } }
  function tebakAktif() {
    var p = location.pathname, h = (location.hash || '').replace('#', '');
    if (/\/keuangan\//.test(p)) return h === 'absen' || h === '' ? 'absen' : 'keu';
    if (/\/stok\//.test(p)) return 'stok';
    return 'home';
  }
  var st = { aktif: tebakAktif(), sembunyi: false }, el = null;

  var css = document.createElement('style');
  css.textContent =
    '.tc-dock{--d-bg:#FFFDF8;--d-ink:#302C2B;--d-soft:#6B6460;--d-line:#E2D9CA;position:fixed;left:0;right:0;bottom:0;z-index:40;' +
    'display:flex;flex-direction:row;gap:2px;margin:0;justify-content:center;background:var(--d-bg);border-top:1px solid var(--d-line);' +
    'padding:4px 6px calc(4px + env(safe-area-inset-bottom));font:600 12px/1.2 "Instrument Sans","Segoe UI",system-ui,sans-serif}' +
    '@media (prefers-color-scheme:dark){.tc-dock{--d-bg:#302C2B;--d-ink:#F9F5ED;--d-soft:#BDB4A9;--d-line:#4A4442}}' +
    '.tc-dock a{flex:1;max-width:120px;display:flex;flex-direction:column;align-items:center;gap:3px;padding:7px 4px;border-radius:10px;' +
    'color:var(--d-soft);text-decoration:none;-webkit-tap-highlight-color:transparent}' +
    '.tc-dock a svg{width:22px;height:22px}' +
    '.tc-dock a[aria-current=page]{color:var(--d-ink);background:color-mix(in srgb,var(--d-ink) 10%,transparent)}' +
    '.tc-dock a:focus-visible{outline:3px solid var(--d-ink);outline-offset:-3px}' +
    'body.tc-dock-on{padding-bottom:calc(64px + env(safe-area-inset-bottom))}' +
    '@media (min-width:900px){.tc-dock{left:50%;right:auto;bottom:14px;transform:translateX(-50%);border:1px solid var(--d-line);' +
    'border-radius:16px;padding:4px;box-shadow:0 6px 24px rgba(48,44,43,.12)}.tc-dock a{width:84px}}' +
    '@media print{.tc-dock{display:none}}';
  document.head.appendChild(css);

  function gambar() {
    if (!document.body) return;
    if (!el) {
      el = document.createElement('nav');
      el.className = 'tc-dock';
      el.setAttribute('aria-label', 'Aplikasi Table Coffee');
      document.body.appendChild(el);
    }
    var peran = ambil(), mgr = peran === 'owner' || peran === 'manager' || peran === 'keuangan';
    el.innerHTML = ITEM.filter(function (i) { return (!i.mgr || mgr) && !(i.bukanKeu && peran === 'keuangan'); }).map(function (i) {
      return '<a href="' + i.u + '" data-k="' + i.k + '"' + (i.k === st.aktif ? ' aria-current="page"' : '') + '>' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        IKON[i.k] + '</svg><span>' + i.t + '</span></a>';
    }).join('');
    el.hidden = st.sembunyi;
    document.body.classList.toggle('tc-dock-on', !st.sembunyi);
  }
  window.TCDock = {
    peran: function (p) { try { if (p) localStorage.setItem('tc_peran', p); else localStorage.removeItem('tc_peran'); } catch (e) {} gambar(); },
    aktif: function (k) { st.aktif = k; gambar(); },
    sembunyi: function (y) { st.sembunyi = !!y; gambar(); }
  };
  window.addEventListener('hashchange', function () { st.aktif = tebakAktif(); gambar(); });
  if (document.body) gambar(); else document.addEventListener('DOMContentLoaded', gambar);
})();
