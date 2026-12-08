/* Table Coffee — mesin cepat bersama (portal, stok, keuangan, hr). Satu file, dimuat SEBELUM skrip aplikasi.
 *
 * 1. Data dari HP dulu: jawaban baca disimpan di IndexedDB per akun, ditampilkan seketika, lalu diperbarui dari server.
 * 2. Baris status + tombol Perbarui di setiap layar.
 * 3. Kotak kirim: foto bon dan simpanan harian ditaruh di HP, dikirim dari aplikasi mana pun yang terbuka.
 *    Setiap kiriman membawa client_id; server mengembalikan hasil pertama bila kiriman diulang.
 * 4. Bacaan yang diminta bersamaan digabung jadi satu permintaan (aksi "paket"), dan halaman awal menyiapkan data layar berikutnya.
 * 5. Hampir langsung: selama layar terbuka, server ditanya tiap beberapa detik "ada simpanan baru?" (aksi "tanda", ringan).
 *    Hanya data yang kena simpanan orang lain yang diambil ulang; data yang terbukti belum berubah tidak diambil lagi.
 * 6. Aplikasinya sendiri disimpan di HP (sw.js); versi baru diberitahukan di sini.
 *
 * Gaji, kasbon, karyawan, rincian bon/tagihan TIDAK pernah disimpan di HP (lihat SEGAR).
 * Kalau file ini gagal dimuat, aplikasi tetap jalan seperti biasa (window.TCCepat tidak ada).
 */
(function () {
  if (window.TCCepat || !window.indexedDB || (window.google && google.script && google.script.run)) return;

  var SERVER = window.TC_SERVER || {
    stok: 'https://script.google.com/macros/s/AKfycbyDcfAm8ui9Q0sKEO9sqaptizPboK-Ctcga_zR-N7YoPtoHeZUHPJjAk9rUE6dsvBQh/exec',
    keu: 'https://script.google.com/macros/s/AKfycbx3DGy80wCEwyLe9HDK6v8mfYf-22Tw-TKizB_OwQDLwRRUQ4KztpUgtj_oVuMG-K93/exec'
  };
  var BARU_MS = 20000;              // data semuda ini tidak diambil ulang
  var PERCAYA_MS = 10 * 60000;      // paling lama data dipercaya hanya dari "tanda"; setelah itu diambil ulang dari sheet
  var LAMA_MS = 5 * 60000;          // setelah ini label berubah dari "Data terbaru" menjadi "Data pukul ..."
  var SIMPAN_MS = 14 * 86400000;    // data HP yang tidak dibuka 14 hari dibuang
  var kata = function (s) { var o = {}; s.split(' ').forEach(function (k) { o[k] = 1; }); return o; };

  // Aksi baca yang boleh disimpan di HP
  var BACA = {
    stok: kata('getLocations getCountList getStock getSessions getAlerts getMorningSummary getItemCard getAturan getIzin getSettings getMovementItems ' +
      'getLists getReceivable getPrepItems listPayables getReorder listPOs listSalesImports listProducts getVariance listBons getTodayTasks getJadwal ' +
      'getUntungMenu listRecipes listCupping listBrewLogs getTim getCuti getAturanCuti getAturanHr getTampilanJadwal'),
    keu: kata('ringkasanHutang listBon getOmsetBulan listAbsensi listKasKecil laporanBulan getKasHarian listKasHarian getAnggaran riwayatHarga ' +
      'getSetelanBon statusBackup statusSinkronStok hariIniHR getLokasiAbsen')
  };
  // Aksi baca yang selalu dari server: gaji, rekening, dan layar konfirmasi/bayar
  var SEGAR = {
    stok: kata('getBon getPayable getPrintSheet getTelegramStatus'),
    keu: kata('getBonDetail rekeningSupplier listGaji listKomponenGaji slipGaji listKasbon listKaryawan cekAbsen')
  };
  // Bacaan berat dikirim sendiri supaya tidak menahan yang ringan; sisanya boleh digabung
  var BERAT = kata('getTodayTasks getAlerts getMorningSummary getReorder getStock getVariance getUntungMenu laporanBulan hariIniHR');
  var GABUNG = { stok: kata('whoami'), keu: kata('listKaryawan listKasbon listGaji listKomponenGaji') };
  ['stok', 'keu'].forEach(function (s) { Object.keys(BACA[s]).forEach(function (a) { if (!BERAT[a]) GABUNG[s][a] = 1; }); });
  var PAKET_MAKS = 8, SIAP_MS = 10 * 60000;   // data yang disiapkan halaman awal tidak diambil ulang dalam 10 menit
  // Bergantung tanggal: data kemarin tidak boleh tampil hari ini
  var HARIAN = kata('getTodayTasks getLocations getCountList getMorningSummary getKasHarian hariIniHR getJadwal getReorder getAlerts');
  // Bukan baca, bukan tulis data
  var LEWAT = kata('whoami login verifyCode resume logout listLoginUsers getToko getTelegramLinkCode previewSales previewImporOmset kodeDarurat masukDarurat');
  // Tulis yang tidak menunggu pemeriksaan data terbaru (kerja lapangan; server memeriksa sendiri)
  var TANPA_JAGA = kata('startCount endCount saveCount doTask undoTask addHandover receiveDirect logWaste producePrep absenPin absenAkun gantiPinSendiri sinkronStok backupSekarang');

  // Simpanan X membuat bacaan mana yang basi? Yang tidak terdaftar: semua bacaan di server itu.
  var TUGAS = 'getTodayTasks', JADWAL = 'getJadwal hariIniHR getCuti', RESEP = 'listRecipes listBrewLogs listCupping getTodayTasks';
  var KENA = {
    doTask: TUGAS, undoTask: TUGAS, addHandover: TUGAS, saveTask: TUGAS,
    saveJadwal: JADWAL, hapusJadwal: JADWAL, salinJadwal: JADWAL, ajukanCuti: JADWAL, putuskanCuti: JADWAL, batalkanCuti: JADWAL,
    ajukanTukar: 'getJadwal', jawabTukar: 'getJadwal', putuskanTukar: JADWAL, batalkanTukar: 'getJadwal', saveHargaJual: 'getUntungMenu',
    koreksiAbsen: 'listAbsensi hariIniHR laporanBulan getAnggaran', simpanLokasiAbsen: 'getLokasiAbsen', simpanTutupBuku: 'laporanBulan',
    tambahKomponenGaji: 'laporanBulan getAnggaran', hapusKomponenGaji: 'laporanBulan getAnggaran',
    saveRecipe: RESEP, addBrewLog: RESEP, addCupping: RESEP,
    startCount: '', endCount: 'getLocations getCountList getSessions', saveCount: 'getStock getSessions getAlerts getReorder getItemCard',
    absenPin: 'listAbsensi hariIniHR', absenAkun: 'listAbsensi hariIniHR', gantiPinSendiri: '',
    uploadBon: 'listBons', kirimBonStaf: 'listBon ringkasanHutang listBons laporanBulan getAnggaran riwayatHarga', fotoBon: 'listBon ringkasanHutang listBons laporanBulan getAnggaran riwayatHarga'
  };
  var BON_KEU = kata('listBon ringkasanHutang laporanBulan getAnggaran');
  Object.keys(KENA).forEach(function (k) { KENA[k] = kata(KENA[k]); });
  function kena(server, aksi, data, bServer, bAksi, bKunci) {
    if (KENA[aksi]) {
      if (KENA[aksi][bAksi]) return true;
      return aksi === 'saveCount' && bAksi === 'getCountList' && bKunci.indexOf(JSON.stringify(String((data || {}).location || ''))) >= 0;
    }
    if (server === bServer) return true;
    return server === 'stok' && bServer === 'keu' ? !!BON_KEU[bAksi] || bAksi === 'hariIniHR' : server === 'keu' && bServer === 'stok' && (aksi === 'simpanBonDetail' || bAksi === 'getTim' || bAksi === 'listBons' || bAksi === 'getJadwal');
  }

  // ---------- gudang kecil di HP (IndexedDB) ----------
  var _db = null;
  function db() {
    return _db || (_db = new Promise(function (ok, gagal) {
      var r = indexedDB.open('tc_cepat', 1);
      r.onupgradeneeded = function () { ['data', 'antre', 'isi'].forEach(function (n) { r.result.createObjectStore(n); }); };
      r.onsuccess = function () { r.result.onversionchange = function () { r.result.close(); _db = null; }; ok(r.result); };
      r.onerror = function () { _db = null; gagal(r.error); };
    }));
  }
  function tx(nama, mode, kerja) {
    return db().then(function (d) {
      return new Promise(function (ok, gagal) {
        var t = d.transaction(nama, mode), hasil;
        t.oncomplete = function () { ok(hasil && 'result' in hasil ? hasil.result : undefined); };
        t.onerror = t.onabort = function () { gagal(t.error || new Error('Penyimpanan HP gagal.')); };
        hasil = kerja(Array.isArray(nama) ? function (n) { return t.objectStore(n); } : t.objectStore(nama));
      });
    });
  }
  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function uid() { return ls('tc_token') || ls('tc_trust_' + ls('tc_last_user')) ? ls('tc_last_user') || '' : ''; }
  function hariIni() { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Pontianak' }).format(new Date()); }
  function kunci(server, aksi, data) {
    return [uid(), server, aksi, HARIAN[aksi] ? hariIni() : '', JSON.stringify(data || {})].join('|');
  }
  function ambilData(k) {   // penyimpanan macet tidak boleh menahan layar
    return Promise.race([tx('data', 'readonly', function (s) { return s.get(k); }), new Promise(function (ok) { setTimeout(ok, 500); })]).catch(function () {});
  }
  function taruhData(k, json, t, basi) { return tx('data', 'readwrite', function (s) { s.put({ json: json, t: t, basi: !!basi }, k); }).catch(function () {}); }   // basi = tampilkan dulu, tapi wajib diambil ulang
  function tandaiBasi(uji) {
    return tx('data', 'readwrite', function (s) {
      s.openCursor().onsuccess = function (e) { var c = e.target.result; if (!c) return; if (!c.value.basi && uji(String(c.key))) c.update(Object.assign({}, c.value, { basi: true })); c.continue(); };
    }).catch(function () {});
  }
  function buangData(uji) {
    return tx('data', 'readwrite', function (s) {
      s.openCursor().onsuccess = function (e) { var c = e.target.result; if (!c) return; if (uji(String(c.key), c.value)) c.delete(); c.continue(); };
    }).catch(function () {});
  }
  function basi(server, aksi, data) {
    VERSI++; bekal = null;
    return buangData(function (k) { var p = k.split('|'); return p[1] !== 'saya' && kena(server, aksi, data, p[1], p[2], p.slice(4).join('|')); });
  }

  // ---------- layar ----------
  var VERSI = 0, CFG = {}, G = baruLayar(''), bekal = null, JALAN = [];   // JALAN = bacaan yang sedang dalam perjalanan
  function baruLayar(nama) { return { nama: nama, baca: {}, ketik: false, pilih: false, klik: 0, bentuk: null }; }
  function layar(nama) { if (terap) { G.baca = {}; G.nama = nama; } else G = baruLayar(nama); gambar(); }
  function daftar(g) { return Object.keys((g || G).baca).map(function (k) { return (g || G).baca[k]; }); }
  function jaringan(e) { return !!e && (e.network || navigator.onLine === false || /terhubung|Koneksi gagal|Server tidak menjawab|tidak terbaca|bermasalah|Failed to fetch|NetworkError|JSON/i.test(e.message || '')); }
  function sesiHabis(e) { return !!e && (e.code === 'SESSION' || e.code === 'NEED_LOGIN' || /Sesi (habis|masuk sudah tidak berlaku)|belum masuk/.test(e.message || '')); }
  function tertunda(r) { return ANTRE.some(function (a) { return a.lajur === 'kecil' && (a.status === 'antre' || a.status === 'kirim') && kena(a.server, a.aksi, null, r.server, r.aksi, ''); }); }

  function baca(server, aksi, data, ambil) {
    var simpan = !!BACA[server][aksi] && !!uid(), g = G;
    var r = { server: server, aksi: aksi, data: data, k: kunci(server, aksi, data), ambil: ambil, simpan: simpan, jalan: true, t: 0, json: null, dariHp: false, gagal: null, berubah: false, cek: 0, asing: false };
    var b = bekal && bekal[r.k];
    g.baca[r.k] = r; g.klik = 0; g.pilih = false; g.bentuk = null;
    if (b) {   // layar digambar ulang dengan data yang baru saja datang: tanpa kedip, tanpa permintaan lagi
      r.t = b.t; r.cek = b.cek; r.json = b.json; r.jalan = false; gambar();
      return Promise.resolve(JSON.parse(b.json));
    }
    gambar();
    return (simpan ? ambilData(r.k) : Promise.resolve()).then(function (e) {
      if (!e) return jaring(r, g);
      r.dariHp = true; r.t = e.t; r.json = e.json; r.jalan = false;
      var umur = Date.now() - e.t;
      if (tertunda(r) || (!e.basi && umur <= BARU_MS)) gambar();
      else if (!e.basi && umur < PERCAYA_MS && tandaBisa(r)) cekDulu(r, g);
      else segar(r, g);
      return JSON.parse(e.json);
    });
  }
  function jaring(r, g) {   // belum ada di HP: tunggu server
    var v = VERSI;
    r.jalan = true; r.asing = false; JALAN.push(r);
    return r.janji = r.ambil().then(function (d) {
      var asing = r.asing; sampai(r);
      if (asing) setTimeout(function () { if (g === G && g.baca[r.k] === r && !r.jalan) segar(r, g); }, 0);   // orang lain menyimpan selagi data ini diambil
      r.jalan = false; r.gagal = null; r.t = Date.now(); r.json = JSON.stringify(d === undefined ? null : d);
      gambar();
      if (!r.simpan || v !== VERSI || r.k !== kunci(r.server, r.aksi, r.data)) return d;
      return taruhData(r.k, r.json, r.t, asing).then(function () { return d; });
    }, function (e) { sampai(r); r.jalan = false; r.gagal = e; gambar(); throw e; });
  }
  function sampai(r) { r.asing = false; JALAN = JALAN.filter(function (x) { return x !== r; }); }
  function segar(r, g) {   // sudah tampil: perbarui di belakang
    var v = VERSI;
    r.jalan = true; r.gagal = null; r.asing = false; JALAN.push(r); gambar();
    return r.janji = r.ambil().then(function (d) {
      var asing = r.asing; sampai(r);
      if (v !== VERSI || (asing && g === G)) {   // ada simpanan di tengah jalan: jawaban ini mungkin sudah lama
        if (g === G && g.baca[r.k] === r && !tertunda(r)) return segar(r, g);
        r.jalan = false; gambar(); return;
      }
      var json = JSON.stringify(d === undefined ? null : d);
      r.jalan = false; r.t = Date.now();
      if (json !== r.json) { r.berubah = true; r.json = json; }
      return (r.simpan && r.k === kunci(r.server, r.aksi, r.data) ? taruhData(r.k, json, r.t, asing) : Promise.resolve()).then(function () { selesai(g); });
    }, function (e) {
      sampai(r); r.jalan = false; r.gagal = e;
      if (jaringan(e) || sesiHabis(e)) { gambar(); return; }
      r.berubah = true;   // izin dicabut / data hilang: jangan tampilkan salinan lama
      return buangData(function (k) { return k === r.k; }).then(function () { selesai(g); });
    });
  }
  // Bentuk layar = banyaknya isian, tombol, dan baris yang terlihat, plus tombol pilihan yang sedang aktif. Kalau sama dengan sebelum diketuk, tidak ada rincian atau form yang sedang dibuka.
  function bentuk() {
    var n = 0, aktif = '', w = document.querySelector('main') || document.body;
    Array.prototype.forEach.call(w.querySelectorAll('input,select,textarea,button,a,tr,li,p,details[open]'), function (el) { if (el.getClientRects().length && !el.closest('.tcc')) { n++; if (el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-expanded') === 'true') aktif += ',' + n; } });
    return n + aktif;
  }
  function sibukMengisi() {
    var a = document.activeElement;
    return G.ketik || G.pilih || !!(G.klik && (Date.now() - G.klik < 6000 || G.bentuk !== bentuk())) || !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) || !!(CFG.kotor && CFG.kotor());
  }
  function selesai(g) {
    if (g !== G || daftar().some(function (r) { return r.jalan; })) { gambar(); return; }
    if (daftar().some(function (r) { return r.berubah; }) && !sibukMengisi()) terapkan(); else gambar();
  }
  var terap = false;
  function terapkan() {
    var y = window.scrollY, b = document.body, punya = {};
    daftar().forEach(function (r) { if (r.json != null && !r.gagal && !r.jalan && Date.now() - r.t < PERCAYA_MS) punya[r.k] = { json: r.json, t: r.t, cek: r.cek }; });
    bekal = punya; setTimeout(function () { if (bekal === punya) bekal = null; }, 1500);
    G = baruLayar(G.nama);
    if (!CFG.ulang) return gambar();
    b.style.minHeight = document.documentElement.scrollHeight + 'px';   // posisi gulir tidak melompat
    terap = true;
    try { CFG.ulang(); } finally { terap = false; }
    window.scrollTo(0, y);
    setTimeout(function () { b.style.minHeight = ''; }, 400);
    gambar();
  }
  function perbarui() {
    bangun(); bekal = null;
    var l = daftar().filter(function (r) { return !r.jalan && !tertunda(r); });
    if (!daftar().length || l.some(function (r) { return r.json == null; })) { if (!sibukMengisi() || !daftar().length) terapkan(); else l.forEach(function (r) { if (r.json != null) segar(r, G); }); return; }
    l.forEach(function (r) { segar(r, G); });
  }

  // ---------- hampir langsung: tanya server apakah ada simpanan baru ----------
  // J[server] = { e, n: tanda terakhir, cek: kapan terakhir dijawab }. Tanda terakhir juga disimpan di HP supaya data dari kunjungan lalu bisa dinilai.
  var J = {}, TANDA_MATI = {}, DENYUT = {}, sentuhT = Date.now(), gagalT = 0, pTanda = null;
  function servers(r) { return r.server === 'keu' && (BON_KEU[r.aksi] || r.aksi === 'hariIniHR') ? ['keu', 'stok'] : [r.server]; }
  function tandaBisa(r) { return !!uid() && !!ls('tc_token') && navigator.onLine !== false && servers(r).every(function (s) { return !TANDA_MATI[s] && !!jurnal(s); }); }
  function jurnal(s) {
    if (J[s]) return J[s];
    try { var x = JSON.parse(ls('tc_jurnal_' + s) || 'null'); if (x && x.u === uid()) return J[s] = { e: x.e, n: x.n, cek: 0 }; } catch (e) {}
    return null;
  }
  function tulisanAsing(server, d, pertama) {
    var l = d.semua ? [['?']] : d.l.filter(function (x) { return !BACA[server][x[0]] && !SEGAR[server][x[0]] && !LEWAT[x[0]]; });
    if (!l.length) return Promise.resolve();
    var uji = function (bs, ba, bk) { return l.some(function (x) { return kena(server, x[0], { location: x[1] || '' }, bs, ba, bk); }); };
    JALAN.forEach(function (r) { if (!pertama && uji(r.server, r.aksi, r.k.split('|').slice(4).join('|'))) r.asing = true; });
    daftar().forEach(function (r) {
      if (r.jalan && !r.menunggu) return;
      if (uji(r.server, r.aksi, r.k.split('|').slice(4).join('|')) && !(pertama && Date.now() - r.t < 30000)) r.usang = true;
    });
    return tandaiBasi(function (k) { var p = k.split('|'); return p[1] !== 'saya' && uji(p[1], p[2], p.slice(4).join('|')); });
  }
  function denyut(s) {
    if (DENYUT[s]) return DENYUT[s];
    var u = uid(), lama = jurnal(s), t0 = Date.now();
    var tanya = function () { var t = ls('tc_token') || ''; return kirimPos(s, 'tanda', Object.assign(s === 'stok' ? { token: t } : { pw: 'STOK:' + t }, lama ? { e: lama.e, n: lama.n } : {}), 20000); };
    var p = tanya().catch(function (e) { if (!sesiHabis(e)) throw e; return sesiBaru().then(tanya); }).then(function (d) {
      if (u !== uid()) return;
      return tulisanAsing(s, d, !lama).then(function () {
        J[s] = { e: d.e, n: d.n, cek: t0 };
        lsSet('tc_jurnal_' + s, JSON.stringify({ u: u, e: d.e, n: d.n }));
      });
    }).catch(function (e) { if (/tidak dikenal|Akun staf/i.test(e.message || '')) TANDA_MATI[s] = true; throw e; });   // server lama, atau akun tanpa akses ke server ini
    DENYUT[s] = p;
    p.then(function () { DENYUT[s] = null; }, function () { DENYUT[s] = null; });
    return p;
  }
  function cekDulu(r, g) {   // data HP masih muda dan belum diketahui berubah: cukup tanyakan, jangan ambil semuanya lagi
    var s = servers(r), awal = function () { return Math.min.apply(null, s.map(function (x) { return J[x].cek; })); };
    if (Date.now() - awal() < 8000) { r.cek = awal(); gambar(); return Promise.resolve(); }
    r.jalan = r.menunggu = true; gambar();
    return r.janji = Promise.all(s.map(denyut)).then(function () {
      r.menunggu = false;
      if (r.usang) { r.usang = false; return segar(r, g); }
      r.jalan = false; r.cek = awal(); selesai(g);
    }, function () { r.menunggu = r.usang = false; return segar(r, g); });
  }
  function jedaTanda() {
    var diam = Date.now() - sentuhT;
    return Math.max(gagalT, diam < 2 * 60000 ? 3000 : diam < 10 * 60000 ? 12000 : 30000);   // HP yang didiamkan bertanya lebih jarang
  }
  function jadwalTanda(ms) { clearTimeout(pTanda); pTanda = setTimeout(detak, ms == null ? jedaTanda() : ms); }
  function detak() {
    var perlu = {};
    if (document.visibilityState === 'visible' && navigator.onLine !== false && uid() && ls('tc_token')) daftar().forEach(function (r) { servers(r).forEach(function (s) { if (!TANDA_MATI[s]) perlu[s] = 1; }); });
    var l = Object.keys(perlu);
    if (!l.length) return jadwalTanda();
    Promise.all(l.map(denyut)).then(function () { gagalT = 0; }, function () { gagalT = Math.min(60000, gagalT ? gagalT * 2 : 10000); }).then(function () {
      var kini = Date.now(), tunggu = false;
      daftar().forEach(function (r) {
        if (r.jalan || r.json == null || tertunda(r)) return;
        var s = servers(r);
        if (r.usang || kini - r.t > PERCAYA_MS) { r.usang = false; if (!r.gagal || !gagalT) segar(r, G); return; }
        if (s.every(function (x) { return J[x]; })) r.cek = Math.max(r.cek, Math.min.apply(null, s.map(function (x) { return J[x].cek; })));
        if (r.berubah) tunggu = true;
      });
      if (daftar().some(function (r) { return r.k !== kunci(r.server, r.aksi, r.data); }) && !sibukMengisi()) terapkan();   // ganti hari selagi layar terbuka
      else if (tunggu) selesai(G); else gambar();   // tadi sedang diisi; sekarang mungkin sudah bebas
      jadwalTanda();
    });
  }
  function langsung() { return !gagalT && daftar().every(function (r) { return Date.now() - r.cek < 60000; }); }

  // ---------- tulis (menunggu server) ----------
  function pastikan() {   // uang & pengaturan: hanya boleh jalan di atas data yang sudah terbukti terbaru
    var g = G, l = daftar(g).filter(function (r) { return r.dariHp || r.berubah; });
    return Promise.all(l.filter(function (r) { return r.jalan; }).map(function (r) { return r.janji; })).then(function () {
      if (l.some(function (r) { return r.berubah; })) throw new Error('Data di layar ini baru saja berubah. Tekan Tampilkan di bagian atas, periksa, lalu ulangi.');
      if (l.some(function (r) { return r.gagal && jaringan(r.gagal); })) throw new Error('Data terbaru belum bisa diambil, jadi belum disimpan. Periksa internet, tekan Perbarui, lalu ulangi.');
    });
  }
  function tulis(server, aksi, data, kirim) {
    return (TANPA_JAGA[aksi] ? Promise.resolve() : pastikan()).then(kirim).then(function (d) {
      if (!TANPA_JAGA[aksi]) G.ketik = G.pilih = false;
      return basi(server, aksi, data).then(function () { return d; });
    }, function (e) {
      if (jaringan(e)) return basi(server, aksi, data).then(function () { throw e; });   // mungkin sudah sampai di server
      throw e;
    });
  }
  // ---------- gabungkan bacaan yang diminta bersamaan ----------
  var TUMPUK = {}, TANPA_PAKET = {};
  function kirimPaket(server, l) {
    var t = ls('tc_token') || '';
    return kirimPos(server, 'paket', Object.assign(server === 'stok' ? { token: t } : { pw: 'STOK:' + t }, { daftar: l.map(function (x) { return { action: x.aksi, data: x.data || {} }; }) }))
      .catch(function (e) { if (/tidak dikenal/i.test(e.message)) TANPA_PAKET[server] = true; throw e; });   // server belum diperbarui
  }
  function gabung(server, aksi, data, kirim) {
    if (TANPA_PAKET[server] || !GABUNG[server][aksi] || (data && data.token) || !ls('tc_token')) return kirim();
    return new Promise(function (ok, gagal) {
      if (!TUMPUK[server]) {
        TUMPUK[server] = [];
        setTimeout(function () {
          var l = TUMPUK[server]; TUMPUK[server] = null;
          while (l.length) kuras1(server, l.splice(0, PAKET_MAKS));
        }, 25);
      }
      TUMPUK[server].push({ aksi: aksi, data: data, kirim: kirim, ok: ok, gagal: gagal });
    });
  }
  function kuras1(server, l) {
    // Yang gagal di dalam paket dikirim ulang sendiri: aplikasi memperpanjang sesi dan menampilkan pesannya seperti biasa.
    var sendiri = function (x) { x.kirim().then(x.ok, x.gagal); };
    if (l.length === 1) return sendiri(l[0]);
    var habis = function (x) { return !!x && !x.ok && sesiHabis({ code: x.code, message: x.error }); };
    kirimPaket(server, l).then(function (h) {   // sesi habis: perpanjang sekali untuk semua, bukan satu per satu
      return h.every(habis) ? sesiBaru().then(function () { return kirimPaket(server, l); }) : h;
    }).then(function (h) { l.forEach(function (x, i) { if (h[i] && h[i].ok) x.ok(h[i].data); else sendiri(x); }); }, function () { l.forEach(sendiri); });
  }
  /* Halaman awal: isi dulu data layar yang mungkin dibuka berikutnya. daftar = [{ server, aksi, data }]. Gagal = diam saja.
   * Hanya aksi di BACA; gaji, kasbon, karyawan, rincian bon (SEGAR) tidak pernah disiapkan. */
  function siapkan(daftarSiap) {
    var n = navigator.connection || {};
    if (!uid() || !ls('tc_token') || navigator.onLine === false || n.saveData || /2g/.test(n.effectiveType || '')) return Promise.resolve(0);
    var isi = 0;
    return Promise.all(daftarSiap.filter(function (x) { return BACA[x.server][x.aksi] && !tertunda(x); }).map(function (x) {
      var k = kunci(x.server, x.aksi, x.data);
      return ambilData(k).then(function (e) { return G.baca[k] || (e && !e.basi && Date.now() - e.t < SIAP_MS) ? null : { server: x.server, aksi: x.aksi, data: x.data, k: k }; });
    })).then(function (l) {
      return Promise.all(['stok', 'keu'].map(function (s) {
        var tugas = [], punya = l.filter(function (x) { return x && x.server === s; }), ringan = punya.filter(function (x) { return !BERAT[x.aksi]; });
        while (ringan.length) tugas.push([s, ringan.splice(0, PAKET_MAKS)]);
        punya.forEach(function (x) { if (BERAT[x.aksi]) tugas.push([s, [x]]); });
        return tugas.reduce(function (p, t) {   // satu per satu di tiap server: tidak berebut dengan layar yang sedang dibuka
          return p.then(function () {
            if (TANPA_PAKET[t[0]] || document.visibilityState === 'hidden') return;
            var v = VERSI;
            t[1].forEach(function (x) { x.asing = false; JALAN.push(x); });
            var lepas = function () { JALAN = JALAN.filter(function (x) { return t[1].indexOf(x) < 0; }); };
            return kirimPaket(t[0], t[1]).then(function (h) {
              lepas();
              return Promise.all(t[1].map(function (x, i) {
                if (!h[i] || !h[i].ok || v !== VERSI || x.k !== kunci(x.server, x.aksi, x.data)) return;
                isi++; return taruhData(x.k, JSON.stringify(h[i].data === undefined ? null : h[i].data), Date.now(), x.asing);
              }));
            }, lepas);
          });
        }, Promise.resolve());
      }));
    }).then(function () { return isi; });
  }

  // Sesi server berakhir setelah 6 jam tidak dipakai (mis. pagi hari). Bila sudah pasti habis, perpanjang dulu sekali
  // daripada menunggu setiap permintaan ditolak. Catatan waktu terikat pada tokennya.
  var SESI_MS = 6 * 3600000;
  function catatSesi() { var t = ls('tc_token'); if (t) lsSet('tc_sesi', t.slice(0, 12) + '|' + Date.now()); }
  function siapSesi() {
    var t = ls('tc_token'), c = String(ls('tc_sesi') || '').split('|');
    if (!t || c[0] !== t.slice(0, 12) || Date.now() - Number(c[1]) < SESI_MS) return null;
    return sesiBaru().catch(function () {});   // gagal: permintaan tetap dikirim, aplikasi menanganinya seperti biasa
  }
  function bungkus(server, aksi, data, kirim1) {
    var kirim2 = function () { return gabung(server, aksi, data, kirim1); };
    var kirim = function () {
      var s = siapSesi(), p = s ? s.then(kirim2) : kirim2();
      return server === 'stok' ? p.then(function (d) { catatSesi(); return d; }) : p;
    };
    if (aksi === 'whoami') return kirim();
    if (LEWAT[aksi]) return kirim1();
    if (BACA[server][aksi] || SEGAR[server][aksi]) return baca(server, aksi, data, kirim);
    return tulis(server, aksi, data, kirim);
  }
  // Ubah salinan di HP supaya layar langsung menunjukkan simpanan yang masih dikirim.
  function ubah(server, aksi, data, isi) {
    var k = kunci(server, aksi, data), json = JSON.stringify(isi), r = G.baca[k];
    bekal = null;
    if (r) r.json = json;
    return uid() ? taruhData(k, json, r && r.t || Date.now()) : Promise.resolve();
  }

  // ---------- kotak kirim ----------
  var ANTRE = [], HASIL = {}, JEDA = [5000, 15000, 30000, 60000, 120000], jalan = {}, pewaktu = {};
  function idBaru() { return 'k' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6); }
  function muatAntre() {
    return tx('antre', 'readonly', function (s) { return s.getAll(); }).then(function (l) {
      var u = uid();
      ANTRE = l.filter(function (a) { return a.uid === u; }).sort(function (a, b) { return a.dibuat - b.dibuat; });
      gambarAntre(); return ANTRE;
    }, function () { return ANTRE; });
  }
  function catat(a) { return tx('antre', 'readwrite', function (s) { s.put(a, a.id); }).then(muatAntre); }
  /* o = { server, aksi, data, label, lajur: 'bon' | 'kecil' }. Selesai = sudah aman di HP. Mengembalikan { id, hasil: Promise jawaban server }. */
  function antre(o) {
    var a = { id: idBaru(), uid: uid(), lajur: o.lajur || 'kecil', server: o.server, aksi: o.aksi, label: o.label || o.aksi, dibuat: Date.now(), coba: 0, status: 'antre', nanti: 0, pesan: '' };
    if (!a.uid) return Promise.reject(new Error('Masuk dulu di halaman awal Table Coffee.'));
    VERSI++; bekal = null;
    return tx(['antre', 'isi'], 'readwrite', function (s) { s('isi').put(o.data || {}, a.id); s('antre').put(a, a.id); }).catch(function () {
      throw new Error('Penyimpanan HP penuh atau tidak bisa dipakai. Kosongkan sedikit memori HP lalu ulangi.');
    }).then(function () {
      if (a.lajur === 'bon' && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
      if (!TANPA_JAGA[o.aksi]) G.ketik = G.pilih = false;
      var hasil = new Promise(function (ok, gagal) { HASIL[a.id] = { ok: ok, gagal: gagal }; });
      hasil.catch(function () {});
      return muatAntre().then(function () { dorong(a.lajur); return { id: a.id, hasil: hasil }; });
    });
  }
  function kirimPos(server, aksi, payload, batas) {
    var c = window.AbortController ? new AbortController() : null, t = c && setTimeout(function () { c.abort(); }, batas || 5 * 60000);
    return fetch(SERVER[server], { method: 'POST', body: JSON.stringify({ action: aksi, payload: payload }), credentials: 'omit', signal: c ? c.signal : undefined })
      .then(function (r) { if (r.ok === false) throw new Error('HTTP'); return r.json(); })
      .then(null, function () { var e = new Error('Belum terhubung ke server.'); e.network = true; throw e; })
      .then(function (r) { clearTimeout(t); if (r && r.ok) { if (server === 'stok' && payload.client_id) catatSesi(); return r.data; } var e = new Error(r && r.error || 'Gagal.'); e.code = r && r.code; throw e; }, function (e) { clearTimeout(t); throw e; });
  }
  var lanjutSesi = null;
  function sesiBaru() {
    if (lanjutSesi) return lanjutSesi;
    var u = ls('tc_last_user'), tr = u && ls('tc_trust_' + u);
    if (!tr) return Promise.reject(Object.assign(new Error('Masuk dulu di halaman awal Table Coffee.'), { code: 'NEED_LOGIN' }));
    lanjutSesi = kirimPos('stok', 'resume', { user_id: u, trust: tr }).then(function (d) { lsSet('tc_trust_' + u, d.trust); lsSet('tc_token', d.token); catatSesi(); if (CFG.token) CFG.token(d.token); return d; });
    lanjutSesi.then(function () { lanjutSesi = null; }, function () { lanjutSesi = null; });
    return lanjutSesi;
  }
  function kirimSatu(a, isi) {
    var coba = function () {
      var t = ls('tc_token') || '';
      return kirimPos(a.server, a.aksi, Object.assign({}, isi, a.server === 'stok' ? { token: t } : { stok: t }, { client_id: a.id }));
    };
    return coba().catch(function (e) { if (!sesiHabis(e)) throw e; return sesiBaru().then(coba); });
  }
  function dorong(lajur) {
    clearTimeout(pewaktu[lajur]);
    if (jalan[lajur]) return;
    jalan[lajur] = true;
    var kerja = function () { return kuras(lajur); };
    // satu tab saja yang mengirim; tanpa navigator.locks, server tetap menolak kiriman kembar
    var p = navigator.locks ? navigator.locks.request('tc_antre_' + lajur, { ifAvailable: true }, function (l) { return l ? kerja() : 5000; }) : kerja();
    Promise.resolve(p).catch(function () { return 30000; }).then(function (lagi) {
      jalan[lajur] = false;
      if (lagi) pewaktu[lajur] = setTimeout(function () { muatAntre().then(function () { dorong(lajur); }); }, lagi);
      gambarAntre();
    });
  }
  function kuras(lajur) {   // mengembalikan jeda (ms) sebelum dicoba lagi, atau 0 kalau habis
    return muatAntre().then(function () {
      var a = ANTRE.filter(function (x) { return x.lajur === lajur && (x.status === 'antre' || x.status === 'kirim'); })[0];
      if (!a) return 0;
      if (a.nanti > Date.now()) return a.nanti - Date.now() + 50;
      if (lajur === 'kecil' && a.coba && Date.now() - a.dibuat > 5 * 3600000) {   // di luar masa ingatan anti dobel server (6 jam)
        return gagalkan(a, new Error('Terlalu lama belum terkirim. Periksa dulu apakah sudah tercatat, lalu pilih Coba lagi atau Hapus.')).then(function () { return kuras(lajur); });
      }
      a.status = 'kirim'; a.coba++;
      return catat(a).then(function () { return tx('isi', 'readonly', function (s) { return s.get(a.id); }); }).then(function (isi) {
        if (!isi) return gagalkan(a, new Error('Isi kiriman hilang dari HP. Kirim ulang dari awal.'));
        return kirimSatu(a, isi).then(function (d) { return beres(a, isi, d); }, function (e) {
          var sibuk = e.code === 'BUSY' || /sibuk|masih diproses|tidak menjawab/i.test(e.message);
          if (jaringan(e) || sibuk || sesiHabis(e) || (a.coba < 4 && (e.code === 'SERVER' || /^Exception|Service |timed out|server error/i.test(e.message)))) {
            a.status = 'antre'; a.pesan = sesiHabis(e) ? 'Masuk dulu supaya terkirim.' : sibuk ? 'Server sibuk, dicoba lagi sebentar.' : 'Menunggu internet.';
            a.nanti = Date.now() + JEDA[Math.min(a.coba - 1, JEDA.length - 1)];
            return catat(a);
          }
          return gagalkan(a, e, isi);
        });
      }).then(function () { return kuras(lajur); });
    });
  }
  function gagalkan(a, e) {
    a.status = 'gagal'; a.pesan = e.message;
    return basi(a.server, a.aksi, null).then(function () { return catat(a); }).then(function () {
      toast(a.label + ' belum tersimpan. ' + e.message, true);
      if (HASIL[a.id]) { HASIL[a.id].gagal(e); delete HASIL[a.id]; }
      segarkanKena(a);
    });
  }
  function beres(a, isi, d) {
    a.status = 'selesai'; a.pesan = pesan(a, d); a.selesai = Date.now();
    if (a.aksi === 'kirimBonStaf') a.bon = d.dikirim_stok ? (d.hutang && d.hutang.bon_id) || '' : d.bon_id || '';   // nomor bon di Keuangan, untuk layar konfirmasi
    return basi(a.server, a.aksi, isi).then(function () {
      return tx(['antre', 'isi'], 'readwrite', function (s) { s('isi').delete(a.id); if (a.lajur === 'bon') s('antre').put(a, a.id); else s('antre').delete(a.id); });
    }).then(muatAntre).then(function () {
      if ((a.lajur === 'bon' && !(CFG.tungguBon && CFG.tungguBon(a.id))) || a.aksi === 'salinJadwal' || a.aksi === 'ajukanCuti') toast(a.pesan);
      if (HASIL[a.id]) { HASIL[a.id].ok(d); delete HASIL[a.id]; }
      segarkanKena(a);
    });
  }
  function segarkanKena(a) {   // layar yang sedang terbuka ikut diperbarui
    daftar().forEach(function (r) {
      if (r.json != null && !tertunda(r) && kena(a.server, a.aksi, null, r.server, r.aksi, '')) { G.klik = 0; if (!r.jalan) segar(r, G); }
    });
  }
  function rp(n) { return 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID'); }
  function pesan(a, d) {
    d = d || {};
    if (a.aksi === 'kirimBonStaf' || a.aksi === 'uploadBon') {
      if (a.aksi === 'uploadBon' || d.dikirim_stok) {
        var n = a.aksi === 'uploadBon' ? d.lines : d.baris, c = a.aksi === 'uploadBon' ? d.matched : d.cocok, tot = a.aksi === 'uploadBon' ? d.bon_total : d.total_terbaca;
        return 'Bon terkirim: ' + (n || 0) + ' barang terbaca, ' + (c || 0) + ' cocok otomatis' + (tot ? ', total ' + rp(tot) : '') + '. ' +
          (d.hutang && d.hutang.status === 'BELUM_DIBAYAR' ? 'Sudah masuk Bon & hutang. ' : '') + 'Stok bertambah setelah bon dikonfirmasi manager.' +
          (d.peringatan || d.warning ? ' Catatan: ' + (d.peringatan || d.warning) : '');
      }
      return 'Bon terkirim' + (d.total_rp ? ', total ' + rp(d.total_rp) : '') + '. ' + (d.status === 'BELUM_DIBAYAR' ? 'Sudah masuk Bon & hutang.' : 'Menunggu dicek manager di Bon & hutang.') + (d.peringatan ? ' Catatan: ' + d.peringatan : '');
    }
    if (a.aksi === 'salinJadwal') return (d.disalin ? d.disalin + ' shift disalin.' : 'Tidak ada shift baru untuk disalin.') + (d.dilewati ? ' ' + d.dilewati + ' dilewati (sudah ada, bentrok, atau orangnya nonaktif).' : '');
    if (a.aksi === 'ajukanCuti') return d.status === 'DISETUJUI' ? d.hari + ' hari tercatat dan disetujui.' + (d.jadwal_batal ? ' ' + d.jadwal_batal + ' shift dibatalkan; cari pengganti di Jadwal.' : '') : 'Pengajuan ' + d.hari + ' hari terkirim dan menunggu persetujuan.';
    return a.label + ' tersimpan.';
  }
  function cobaLagi(id) { var a = ANTRE.filter(function (x) { return x.id === id; })[0]; if (!a) return; a.status = 'antre'; a.nanti = 0; a.coba = 0; a.dibuat = Math.max(a.dibuat, Date.now() - 3600000); catat(a).then(function () { dorong(a.lajur); }); }
  function bonDicek(bonId, batal) {   // bon dari HP ini sudah dikonfirmasi / dibatalkan
    var l = ANTRE.filter(function (a) { return a.bon === bonId && !a.dicek; });
    return Promise.all(l.map(function (a) { a.dicek = batal ? 'batal' : true; return catat(a); }));
  }
  function hapus(id) { return tx(['antre', 'isi'], 'readwrite', function (s) { s('antre').delete(id); s('isi').delete(id); }).then(muatAntre); }
  function belum(lajur) { return ANTRE.filter(function (a) { return a.status !== 'selesai' && (!lajur || a.lajur === lajur); }); }

  // ---------- tampilan ----------
  var css = document.createElement('style');
  css.textContent =
    '.tcc{--c-bg:#FFFDF8;--c-ink:#302C2B;--c-soft:#6B6460;--c-line:#D9CFBF;--c-ok:#2F6B4F;--c-warn:#8A5A0B;--c-err:#B3362B;font:500 14px/1.35 "Instrument Sans","Segoe UI",system-ui,sans-serif;color:var(--c-ink);box-sizing:border-box}' +
    '@media (prefers-color-scheme:dark){.tcc{--c-bg:#302C2B;--c-ink:#F9F5ED;--c-soft:#BDB4A9;--c-line:#5A5350;--c-ok:#8FCFA4;--c-warn:#E7B95A;--c-err:#F08A7E}}' +
    '.tcc *{box-sizing:border-box}.tcc button{font:600 14px/1.2 "Instrument Sans","Segoe UI",system-ui,sans-serif;width:auto;margin:0;color:var(--c-ink);background:var(--c-bg);border:1px solid var(--c-line);border-radius:8px;min-height:44px;padding:8px 12px;cursor:pointer;display:inline-flex;align-items:center;gap:7px;box-shadow:none}' +
    '.tcc button:focus-visible{outline:3px solid var(--c-ink);outline-offset:2px}.tcc button:disabled{opacity:.6;cursor:default}' +
    '.tcc-st{display:flex;align-items:center;gap:8px;margin:0 0 12px;min-height:44px}.tcc-st>span{flex:1;min-width:0;display:flex;align-items:center;gap:8px;color:var(--c-soft);font-variant-numeric:tabular-nums}' +
    '.tcc-st svg{width:16px;height:16px;flex:none}.tcc-st .ok svg{color:var(--c-ok)}.tcc-st .warn,.tcc-st .warn svg{color:var(--c-warn)}' +
    '.tcc-st .putar svg{animation:tccp 1s linear infinite}@keyframes tccp{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){.tcc-st .putar svg{animation-duration:4s}}' +
    '.tcc-kirim{position:fixed;left:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:45;max-width:calc(100vw - 24px)}body.tc-dock-on .tcc-kirim{bottom:calc(76px + env(safe-area-inset-bottom))}' +
    '.tcc-kirim>button{box-shadow:0 4px 16px rgba(48,44,43,.16)}.tcc-kirim>button.bad{color:var(--c-err);border-color:var(--c-err)}' +
    '.tcc-isi{width:min(380px,calc(100vw - 24px));max-height:50vh;overflow:auto;margin-bottom:8px;background:var(--c-bg);border:1px solid var(--c-line);border-radius:12px;padding:4px 14px;box-shadow:0 8px 28px rgba(48,44,43,.2)}' +
    '.tcc-it{padding:11px 0;border-top:1px solid var(--c-line);overflow-wrap:anywhere}.tcc-it:first-child{border-top:0}.tcc-it b{font-weight:600}.tcc-it p{margin:2px 0 0;color:var(--c-soft);font-size:14px}.tcc-it p.bad{color:var(--c-err)}.tcc-it p.ok{color:var(--c-ok)}.tcc-it div{display:flex;gap:8px;margin-top:8px}' +
    '.tcc-toast{position:fixed;left:50%;transform:translateX(-50%);top:calc(12px + env(safe-area-inset-top));z-index:70;width:min(440px,calc(100vw - 24px));background:#302C2B;color:#F9F5ED;border:1px solid #5A5350;border-radius:10px;padding:12px 14px;box-shadow:0 8px 28px rgba(48,44,43,.28)}.tcc-versi{top:auto;bottom:calc(84px + env(safe-area-inset-bottom))}.tcc-versi div{display:flex;gap:8px;margin-top:10px}.tcc-toast.bad{background:#8F2A20;border-color:#8F2A20;color:#fff}' +
    '.tcc [hidden],.tcc[hidden]{display:none!important}@media print{.tcc{display:none!important}}';
  document.head.appendChild(css);
  var IK = {
    ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', warn: '<path d="M12 8v5M12 16.5v.5"/><circle cx="12" cy="12" r="9"/>',
    putar: '<path d="M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6"/>', diam: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
  };
  function ikon(k) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + IK[k] + '</svg>'; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function jam(t) {
    var f = function (o) { return new Intl.DateTimeFormat('id-ID', Object.assign({ timeZone: 'Asia/Pontianak' }, o)).format(new Date(t)); };
    var j = f({ hour: '2-digit', minute: '2-digit' });
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Pontianak' }).format(new Date(t)) === hariIni() ? 'pukul ' + j : f({ day: 'numeric', month: 'short' }) + ' pukul ' + j;
  }
  function status() {
    var l = daftar(), punya = l.filter(function (r) { return r.t; }), t = punya.length ? Math.min.apply(null, punya.map(function (r) { return Math.max(r.t, r.cek); })) : 0;
    var ada = function (f) { return l.some(f); };
    if (!l.length && G.nama !== 'kirimbon') return { k: 'diam', t: '' };
    if (!l.length) { var n = belum().length; return n ? { k: 'putar', t: n + ' kiriman belum sampai' } : { k: 'ok', t: 'Semua kiriman sudah sampai' }; }
    if (ada(function (r) { return r.jalan; })) return { k: 'putar', t: t ? 'Memperbarui. Data ' + jam(t) : 'Memuat data…', sibuk: true };
    if (ada(function (r) { return r.berubah; })) return { k: 'warn', t: 'Ada data baru', tampil: true };
    if (ada(tertunda)) return { k: 'putar', t: 'Mengirim simpanan Anda…' };
    if (ada(function (r) { return r.gagal; })) return { k: 'warn', t: t ? 'Belum terbaru. Data ' + jam(t) : 'Data belum termuat' };
    if (langsung()) return { k: 'ok', t: 'Data terbaru, diperbarui otomatis' };
    return Date.now() - t < LAMA_MS ? { k: 'ok', t: 'Data terbaru, ' + jam(t) } : { k: 'diam', t: 'Data ' + jam(t) };
  }
  var elSt = null, stLama = '';
  function gambar() {
    var tempat = CFG.tempat && (typeof CFG.tempat === 'function' ? CFG.tempat() : CFG.tempat);
    if (!tempat) { if (elSt && elSt.parentNode) elSt.parentNode.removeChild(elSt); return; }
    if (!elSt) {
      elSt = document.createElement('div'); elSt.className = 'tcc tcc-st';
      elSt.innerHTML = '<span role="status"></span><button type="button" data-tampil hidden>Tampilkan</button><button type="button" data-segar>' + ikon('putar') + 'Perbarui</button>';
      elSt.querySelector('[data-segar]').onclick = perbarui;
      elSt.querySelector('[data-tampil]').onclick = terapkan;
    }
    if (elSt.parentNode !== tempat) tempat.insertBefore(elSt, tempat.firstChild);
    var s = status(), j = JSON.stringify(s);
    if (j === stLama) return;
    stLama = j;
    var sp = elSt.querySelector('span');
    sp.className = s.k; sp.innerHTML = s.t ? ikon(s.k) + '<span>' + esc(s.t) + '</span>' : '';
    elSt.querySelector('[data-tampil]').hidden = !s.tampil;
    elSt.querySelector('[data-segar]').disabled = !!s.sibuk;
  }
  var elK = null, buka = false;
  function barisAntre(a) {
    var k = a.status === 'gagal' ? 'bad' : a.status === 'selesai' ? 'ok' : '';
    return '<div class="tcc-it"><b>' + esc(a.label) + '</b> <span style="color:var(--c-soft)">' + esc(jam(a.dibuat)) + '</span><p class="' + k + '">' +
      esc(a.status === 'kirim' ? 'Sedang dikirim…' : a.status === 'antre' ? a.pesan || 'Menunggu giliran.' : a.status === 'gagal' ? 'Gagal: ' + a.pesan : a.pesan) + '</p>' +
      (a.status === 'gagal' || (a.status === 'antre' && a.coba) ? '<div><button type="button" data-ulang="' + esc(a.id) + '">Coba lagi</button><button type="button" data-hapus="' + esc(a.id) + '">Hapus</button></div>' : '') +
      (a.status === 'selesai' && a.bon && !a.dicek && CFG.bukaBon && CFG.bukaBon() ? '<div><button type="button" data-cekbon="' + esc(a.bon) + '">Cek dan konfirmasi</button></div>' : '') +
      (a.dicek ? '<p class="ok">' + (a.dicek === 'batal' ? 'Bon dibatalkan.' : 'Sudah dikonfirmasi.') + '</p>' : '') + '</div>';
  }
  function klikAntre(e) {
    var u = e.target.closest('[data-ulang]'), h = e.target.closest('[data-hapus]');
    var c = e.target.closest('[data-cekbon]');
    if (c && CFG.bukaBon) CFG.bukaBon(c.getAttribute('data-cekbon'));
    if (u) cobaLagi(u.getAttribute('data-ulang'));
    if (h && confirm('Hapus kiriman ini dari HP? Yang belum terkirim tidak bisa dikembalikan.')) hapus(h.getAttribute('data-hapus'));
  }
  function gambarAntre() {
    if (!document.body) return;
    var l = belum(), g = l.filter(function (a) { return a.status === 'gagal'; }), jl = l.filter(function (a) { return a.status !== 'gagal'; });
    if (!elK) {
      elK = document.createElement('div'); elK.className = 'tcc tcc-kirim'; elK.hidden = true;
      elK.innerHTML = '<div class="tcc-isi" id="tcc-isi" hidden></div><button type="button" aria-controls="tcc-isi"></button>';
      elK.lastChild.onclick = function () { buka = !buka; gambarAntre(); };
      elK.firstChild.onclick = klikAntre;
      document.body.appendChild(elK);
    }
    var sebut = function (x) { var b = x.filter(function (a) { return a.lajur === 'bon'; }).length, n = x.length - b; return [b ? b + ' bon' : '', n ? n + ' simpanan' : ''].filter(String).join(' dan '); };
    elK.hidden = !l.length; if (!l.length) buka = false;
    var tunggu = jl.length && jl.every(function (a) { return a.status === 'antre' && a.pesan; });
    var teks = g.length ? sebut(g) + ' gagal dikirim' + (jl.length ? ', ' + jl.length + ' lagi dikirim' : '') : sebut(jl) + (tunggu ? ' menunggu dikirim' : ' sedang dikirim');
    var b = elK.lastChild;
    if (b.textContent !== teks) b.textContent = teks;
    b.className = g.length ? 'bad' : ''; b.setAttribute('aria-expanded', String(buka));
    elK.firstChild.hidden = !buka;
    if (buka) elK.firstChild.innerHTML = l.map(barisAntre).join('');
    Array.prototype.forEach.call(document.querySelectorAll('[data-tc-bon]'), function (w) {   // daftar bon dari HP ini (layar Kirim bon)
      var x = ANTRE.filter(function (a) { return a.lajur === 'bon'; }).slice(-8).reverse();
      w.hidden = !x.length; w.classList.add('tcc'); w.onclick = klikAntre;
      w.innerHTML = '<b>Bon dari HP ini</b>' + x.map(barisAntre).join('');
    });
    gambar();
  }
  var elT = null, tT = null;
  function toast(teks, bad) {
    if (!elT) { elT = document.createElement('div'); elT.setAttribute('role', 'status'); document.body.appendChild(elT); }
    elT.className = 'tcc tcc-toast' + (bad ? ' bad' : ''); elT.textContent = teks; elT.hidden = false;
    clearTimeout(tT); tT = setTimeout(function () { elT.hidden = true; }, bad ? 9000 : 6000);
  }

  // ---------- versi baru aplikasi (sw.js) ----------
  var disentuh = false;
  ['pointerdown', 'keydown'].forEach(function (n) { window.addEventListener(n, function (e) { if (e.isTrusted) disentuh = true; }, true); });
  function versiBaru() {
    var k = 'tc_versi_muat', t = 0;
    try { t = Number(sessionStorage.getItem(k)) || 0; } catch (e) { t = Date.now(); }
    if (!disentuh && performance.now() < 8000 && Date.now() - t > 10 * 60000) {   // baru dibuka dan belum dipakai: langsung ke versi baru, sekali
      try { sessionStorage.setItem(k, String(Date.now())); } catch (e) { return; }
      location.reload(); return;
    }
    if (document.querySelector('.tcc-versi')) return;
    var el = document.createElement('div');
    el.className = 'tcc tcc-toast tcc-versi'; el.setAttribute('role', 'status');
    el.innerHTML = '<span>Versi baru aplikasi sudah siap. Simpan dulu isian Anda, lalu muat ulang.</span><div><button type="button" data-muat>Muat ulang</button><button type="button">Nanti</button></div>';
    el.onclick = function (e) { var b = e.target.closest('button'); if (!b) return; if (b.hasAttribute('data-muat')) location.reload(); else el.remove(); };
    document.body.appendChild(el);
  }
  if ('serviceWorker' in navigator && (location.hostname === 'tablespecialtycoffee.github.io' || window.TC_SW)) {
    navigator.serviceWorker.addEventListener('message', function (e) { if (e.data && e.data.tc === 'versi-baru') versiBaru(); });
    var daftarSw = function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); };
    if (document.readyState === 'complete') daftarSw(); else window.addEventListener('load', daftarSw);
  }

  // ---------- akun ----------
  function saya(k, isi) {   // identitas terakhir, supaya aplikasi terbuka tanpa menunggu
    var key = [uid(), 'saya', k].join('|');
    if (isi === undefined) return uid() ? ambilData(key).then(function (e) { return e ? JSON.parse(e.json) : null; }) : Promise.resolve(null);
    return uid() ? taruhData(key, JSON.stringify(isi), Date.now()) : Promise.resolve();
  }
  function keluar() { J = {}; bekal = null; ['stok', 'keu'].forEach(function (s) { lsSet('tc_jurnal_' + s, null); }); G = baruLayar(''); ANTRE = []; gambarAntre(); return Promise.race([tx('data', 'readwrite', function (s) { s.clear(); }).catch(function () {}), new Promise(function (ok) { setTimeout(ok, 800); })]); }
  function teksKeluar() {
    var n = belum().length;
    return n ? '\n\nMasih ada ' + n + ' kiriman yang belum terkirim. Kiriman itu tetap di HP ini dan baru dikirim setelah Anda masuk lagi dengan akun yang sama.' : '';
  }

  var sentuh = function (e) {
    var t = e.target;
    if (!e.isTrusted || !t.closest || t.closest('.tcc,.tc-dock,nav')) return;
    if (e.type !== 'click') { if (t.tagName === 'SELECT') G.pilih = true; else G.ketik = true; return; }   // pilih: lepas lagi bila pilihannya memuat data baru (saringan)
    if (!t.closest('button,summary,a,label,[role=button]')) return;
    if (G.bentuk == null) G.bentuk = bentuk();   // sebelum aplikasi menanggapi ketukan
    G.klik = Date.now();
  };
  ['pointerdown', 'keydown', 'scroll'].forEach(function (n) { window.addEventListener(n, function () { var lama = Date.now() - sentuhT; sentuhT = Date.now(); if (lama > 2 * 60000) jadwalTanda(300); }, { capture: true, passive: true }); });
  ['input', 'change', 'click'].forEach(function (n) { document.addEventListener(n, sentuh, true); });
  function bangun() { muatAntre().then(function (l) { var l2 = l.filter(function (a) { return a.status === 'antre' && a.nanti; }); l2.forEach(function (a) { a.nanti = 0; });
    return l2.length ? tx('antre', 'readwrite', function (s) { l2.forEach(function (a) { s.put(a, a.id); }); }) : null; }).then(function () { ['bon', 'kecil'].forEach(function (j) { if (belum(j).some(function (a) { return a.status !== 'gagal'; })) dorong(j); }); }); }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    bangun();
    sentuhT = Date.now();
    daftar().forEach(function (r) { if (r.t && !r.jalan && Date.now() - r.t > 60000 && !tertunda(r) && !tandaBisa(r)) segar(r, G); });
    jadwalTanda(0);
  });
  window.addEventListener('online', function () { bangun(); gagalT = 0; jadwalTanda(500); daftar().forEach(function (r) { if (r.gagal && r.json != null && !r.jalan) segar(r, G); }); });
  setInterval(gambar, 30000);
  jadwalTanda(2500);

  window.TCCepat = {
    atur: function (c) { CFG = c; stLama = ''; gambar(); gambarAntre(); bangun(); },
    layar: layar, bungkus: bungkus, siapkan: siapkan, ubah: ubah, antre: antre, belum: belum, hapus: hapus, perbarui: perbarui, toast: toast, bonDicek: bonDicek, gambar: gambarAntre,
    saya: saya, keluar: keluar, teksKeluar: teksKeluar, sesiBaru: sesiBaru, jaringan: jaringan, sesiHabis: sesiHabis, kunci: kunci, intip: function (s, a, d) { return uid() ? ambilData(kunci(s, a, d)).then(function (e) { return e ? JSON.parse(e.json) : null; }) : Promise.resolve(null); }
  };
  // bersih-bersih: data lama dan riwayat bon lebih dari 7 hari
  setTimeout(function () {
    buangData(function (k, v) { return Date.now() - v.t > SIMPAN_MS; });
    tx('antre', 'readwrite', function (s) { s.openCursor().onsuccess = function (e) { var c = e.target.result; if (!c) return; if (c.value.status === 'selesai' && Date.now() - c.value.selesai > 7 * 86400000) c.delete(); c.continue(); }; }).catch(function () {});
  }, 8000);
})();
