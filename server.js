const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
require('dotenv').config();

const ADMIN_KULLANICI = process.env.ADMIN_KULLANICI;
const ADMIN_SIFRE = process.env.ADMIN_SIFRE;
const OTURUM_ANAHTARI = process.env.SESSION_SECRET;
const eksikOrtamDegiskenleri = ['ADMIN_KULLANICI', 'ADMIN_SIFRE', 'SESSION_SECRET']
  .filter((ad) => !process.env[ad]);

if (eksikOrtamDegiskenleri.length > 0) {
  throw new Error(`Eksik ortam değişkenleri: ${eksikOrtamDegiskenleri.join(', ')}`);
}

const app = express();
const port = process.env.PORT || 3000;
const DB_YOLU = path.join(__dirname, 'veritabani.db');

// EJS ve Form ayarları
app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Karşılaştırma için yardımcılar (Türkçe harfe uygun, büyük/küçük harf duyarsız)
const norm = (s) => (s || '').trim().toLocaleLowerCase('tr-TR');
const katNorm = (s) => norm(s).replace('pismis', 'pişmiş');
const GECERLI_KATEGORILER = ['dana', 'kuzu', 'tavuk', 'pismis', 'pişmiş'];

// ===================== YÖNETİCİ GİRİŞİ =====================
if (ADMIN_SIFRE.length < 8) {
  console.warn('UYARI: Yönetici şifresi kısa/basit. Müşteriye teslim etmeden önce ADMIN_SIFRE değerini güçlü bir şifreyle değiştirin.');
}

const OTURUM_SURESI_MS = 8 * 60 * 60 * 1000; // 8 saat

const hashle = (s) => crypto.createHash('sha256').update(String(s || '')).digest();
const esitMi = (a, b) => crypto.timingSafeEqual(hashle(a), hashle(b));
const imzala = (veri) => crypto.createHmac('sha256', OTURUM_ANAHTARI).update(veri).digest('hex');

function cerezOku(req) {
  const sonuc = {};
  (req.headers.cookie || '').split(';').forEach((parca) => {
    const i = parca.indexOf('=');
    if (i > 0) {
      try { sonuc[parca.slice(0, i).trim()] = decodeURIComponent(parca.slice(i + 1).trim()); } catch (e) { /* bozuk çerez */ }
    }
  });
  return sonuc;
}

function oturumAc(res) {
  const bitis = String(Date.now() + OTURUM_SURESI_MS);
  res.setHeader('Set-Cookie', `admin_oturum=${bitis}.${imzala(bitis)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${OTURUM_SURESI_MS / 1000}`);
}

function oturumKapat(res) {
  res.setHeader('Set-Cookie', 'admin_oturum=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
}

function oturumGecerliMi(req) {
  const cerez = cerezOku(req).admin_oturum;
  if (!cerez) return false;
  const [bitis, imza] = cerez.split('.');
  if (!bitis || !imza) return false;
  const a = Buffer.from(imza);
  const b = Buffer.from(imzala(bitis));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  return Number(bitis) > Date.now();
}

function adminGerekli(req, res, next) {
  if (oturumGecerliMi(req)) {
    res.setHeader('Cache-Control', 'no-store');
    return next();
  }
  res.redirect('/login');
}

const denemeler = new Map();
function engelliMi(ip) {
  const k = denemeler.get(ip);
  if (!k || k.sayi < 5) return false;
  if (Date.now() >= k.kilit) {
    denemeler.delete(ip);
    return false;
  }
  return true;
}
function hataliDeneme(ip) {
  const k = denemeler.get(ip) || { sayi: 0, kilit: 0 };
  k.sayi += 1;
  if (k.sayi >= 5) k.kilit = Date.now() + 15 * 60 * 1000;
  denemeler.set(ip, k);
}

app.get('/login', (req, res) => {
  if (oturumGecerliMi(req)) return res.redirect('/admin');
  res.render('login', { hata: null });
});

app.post('/login', (req, res) => {
  const ip = req.ip;
  if (engelliMi(ip)) {
    return res.status(429).render('login', { hata: 'Çok fazla hatalı deneme. 15 dakika sonra tekrar deneyin.' });
  }
  const { kullanici, sifre } = req.body;
  const kullaniciDogru = esitMi(kullanici, ADMIN_KULLANICI);
  const sifreDogru = esitMi(sifre, ADMIN_SIFRE);
  if (kullaniciDogru && sifreDogru) {
    denemeler.delete(ip);
    oturumAc(res);
    return res.redirect('/admin');
  }
  hataliDeneme(ip);
  res.status(401).render('login', { hata: 'Kullanıcı adı veya şifre hatalı.' });
});

app.post('/cikis', (req, res) => {
  oturumKapat(res);
  res.redirect('/login');
});
// ===================== / YÖNETİCİ GİRİŞİ =====================

let sqlDb = null;

function diskeKaydet() {
  if (!sqlDb) return;
  try {
    const veri = Buffer.from(sqlDb.export());
    fs.writeFileSync(DB_YOLU, veri);
  } catch (e) {
    console.error('Veritabanı diske yazılamadı:', e.message);
  }
}

function sorguSatirlari(sql, params = []) {
  const stmt = sqlDb.prepare(sql);
  try {
    stmt.bind(params);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    return rows;
  } finally {
    stmt.free();
  }
}

function sorguTekSatir(sql, params = []) {
  const rows = sorguSatirlari(sql, params);
  return rows[0] || null;
}

function sorguCalistir(sql, params = [], kaydet = true) {
  sqlDb.run(sql, params);
  if (kaydet) diskeKaydet();
}

const db = {
  all(sql, params = [], cb) {
    try {
      const rows = sorguSatirlari(sql, params);
      cb(null, rows);
    } catch (err) {
      cb(err, []);
    }
  },
  get(sql, params = [], cb) {
    try {
      const row = sorguTekSatir(sql, params);
      cb(null, row);
    } catch (err) {
      cb(err, null);
    }
  },
  run(sql, params = [], cb) {
    try {
      sorguCalistir(sql, params, true);
      if (cb) cb(null);
    } catch (err) {
      if (cb) cb(err);
    }
  }
};

function tablolariHazirla() {
  sorguCalistir(`CREATE TABLE IF NOT EXISTS urunler (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ad TEXT,
    fiyat TEXT,
    resim TEXT,
    kategori TEXT
  )`, [], false);

  sorguCalistir(`CREATE TABLE IF NOT EXISTS mesajlar (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ad_soyad TEXT NOT NULL,
    iletisim TEXT NOT NULL,
    konu TEXT,
    mesaj TEXT NOT NULL,
    olusturulma_tarihi DATETIME DEFAULT CURRENT_TIMESTAMP
  )`, [], false);

  const indexler = sorguSatirlari('PRAGMA index_list(urunler)');
  const uniqueVar = indexler.some((i) => i.unique === 1 && i.origin === 'u');
  if (uniqueVar) {
    console.log('Eski UNIQUE kuralı kaldırılıyor...');
    sorguCalistir('BEGIN', [], false);
    sorguCalistir(`CREATE TABLE urunler_yeni (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ad TEXT,
      fiyat TEXT,
      resim TEXT,
      kategori TEXT
    )`, [], false);
    sorguCalistir('INSERT INTO urunler_yeni (id, ad, fiyat, resim, kategori) SELECT id, ad, fiyat, resim, kategori FROM urunler', [], false);
    sorguCalistir('DROP TABLE urunler', [], false);
    sorguCalistir('ALTER TABLE urunler_yeni RENAME TO urunler', [], false);
    sorguCalistir('COMMIT', [], false);
    console.log('UNIQUE kuralı kaldırıldı.');
  }

  diskeKaydet();
}

// 1. Ana Sayfa / Tüm Ürünleri Listeleme
app.get('/', (req, res) => {
  db.all('SELECT * FROM urunler ORDER BY id DESC LIMIT 6', [], (err, rows) => {
    if (err) {
      console.error(err);
      return res.status(500).send('Veritabanı hatası');
    }
    res.render('index', {
      urunler: rows,
      iletisim_basari: req.query.iletisim_basari === '1',
      iletisim_hata: req.query.iletisim_hata || null,
      iletisimEski: {
        ad_soyad: req.query.ad_soyad || '',
        iletisim: req.query.iletisim || '',
        konu: req.query.konu || '',
        mesaj: req.query.mesaj || ''
      }
    });
  });
});

// 1.1 Müşteri İletişim Formu Kaydı
app.post('/iletisim', (req, res) => {
  let { ad_soyad, iletisim, konu, mesaj } = req.body;

  ad_soyad = ad_soyad ? ad_soyad.trim() : '';
  iletisim = iletisim ? iletisim.trim() : '';
  konu = konu ? konu.trim() : '';
  mesaj = mesaj ? mesaj.trim() : '';

  const geriDon = (hata) =>
    `/?iletisim_hata=${hata}&ad_soyad=${encodeURIComponent(ad_soyad)}&iletisim=${encodeURIComponent(iletisim)}&konu=${encodeURIComponent(konu)}&mesaj=${encodeURIComponent(mesaj)}#iletisim`;

  if (!ad_soyad || !iletisim || !konu || !mesaj) {
    return res.redirect(geriDon('eksik'));
  }

  const sql = 'INSERT INTO mesajlar (ad_soyad, iletisim, konu, mesaj) VALUES (?, ?, ?, ?)';
  db.run(sql, [ad_soyad, iletisim, konu, mesaj], (err) => {
    if (err) {
      console.error(err);
      return res.redirect(geriDon('genel'));
    }
    res.redirect('/?iletisim_basari=1#iletisim');
  });
});

// 2. Admin Paneli Sayfası (Ürünler + Gelen Mesajlar)
app.get('/admin', adminGerekli, (req, res) => {
  db.all('SELECT * FROM urunler', [], (err, rows) => {
    if (err) {
      console.error(err);
      return res.status(500).send('Admin paneli yüklenirken hata');
    }

    db.all('SELECT * FROM mesajlar ORDER BY id DESC', [], (msgErr, mesajlar) => {
      if (msgErr) {
        console.error(msgErr);
        return res.status(500).send('Mesajlar yüklenirken hata');
      }

      res.render('admin', {
        urunler: rows,
        mesajlar: mesajlar || [],
        hata: req.query.hata,
        basarili: req.query.basarili === '1',
        guncellendi: req.query.guncellendi === '1',
        eskiData: {
          ad: req.query.ad || '',
          fiyat: req.query.fiyat || '',
          resim: req.query.resim || '',
          kategori: req.query.kategori || ''
        }
      });
    });
  });
});

// 2.1 Gelen Mesajı Silme
app.post('/mesaj-sil/:id', adminGerekli, (req, res) => {
  const { id } = req.params;
  db.run('DELETE FROM mesajlar WHERE id = ?', [id], (err) => {
    if (err) {
      console.error(err);
      return res.status(500).send('Mesaj silinirken hata');
    }
    res.redirect('/admin');
  });
});

// 3. Yeni Ürün Ekleme
app.post('/add', adminGerekli, (req, res) => {
  let { ad, fiyat, resim, kategori } = req.body;

  ad = ad ? ad.trim() : '';
  fiyat = fiyat ? fiyat.trim() : '';
  resim = resim ? resim.trim() : '';
  kategori = kategori ? kategori.trim() : '';

  const geriDon = (hata) =>
    `/admin?hata=${hata}&ad=${encodeURIComponent(ad)}&fiyat=${encodeURIComponent(fiyat)}&resim=${encodeURIComponent(resim)}&kategori=${encodeURIComponent(kategori)}`;

  if (!ad || !fiyat || !resim || !GECERLI_KATEGORILER.includes(katNorm(kategori))) {
    return res.redirect(geriDon('eksik_alan'));
  }

  const yeniAd = norm(ad);
  const yeniKat = katNorm(kategori);

  db.all('SELECT ad, kategori FROM urunler', [], (err, rows) => {
    if (err) {
      console.error(err);
      return res.redirect(geriDon('genel'));
    }

    const varMi = rows.some(
      (r) => norm(r.ad) === yeniAd && katNorm(r.kategori) === yeniKat
    );

    if (varMi) {
      return res.redirect(geriDon('ayni_urun'));
    }

    db.run(
      'INSERT INTO urunler (ad, fiyat, resim, kategori) VALUES (?, ?, ?, ?)',
      [ad, fiyat, resim, kategori],
      (err) => {
        if (err) {
          console.error(err);
          return res.redirect(geriDon('genel'));
        }
        res.redirect('/admin?basarili=1');
      }
    );
  });
});

// 3.1 Ürün Düzenleme Sayfası
app.get('/duzenle/:id', adminGerekli, (req, res) => {
  db.get('SELECT * FROM urunler WHERE id = ?', [req.params.id], (err, urun) => {
    if (err) {
      console.error(err);
      return res.status(500).send('Veritabanı hatası');
    }
    if (!urun) return res.redirect('/admin');
    res.render('duzenle', { urun, hata: req.query.hata });
  });
});

// 3.2 Ürün Güncelleme
app.post('/guncelle/:id', adminGerekli, (req, res) => {
  const { id } = req.params;
  let { ad, fiyat, resim, kategori } = req.body;

  ad = ad ? ad.trim() : '';
  fiyat = fiyat ? fiyat.trim() : '';
  resim = resim ? resim.trim() : '';
  kategori = kategori ? kategori.trim() : '';

  if (!ad || !fiyat || !resim || !GECERLI_KATEGORILER.includes(katNorm(kategori))) {
    return res.redirect(`/duzenle/${id}?hata=eksik_alan`);
  }

  const yeniAd = norm(ad);
  const yeniKat = katNorm(kategori);

  db.all('SELECT ad, kategori FROM urunler WHERE id != ?', [id], (err, rows) => {
    if (err) {
      console.error(err);
      return res.redirect(`/duzenle/${id}?hata=genel`);
    }

    const varMi = rows.some(
      (r) => norm(r.ad) === yeniAd && katNorm(r.kategori) === yeniKat
    );

    if (varMi) {
      return res.redirect(`/duzenle/${id}?hata=ayni_urun`);
    }

    db.run(
      'UPDATE urunler SET ad = ?, fiyat = ?, resim = ?, kategori = ? WHERE id = ?',
      [ad, fiyat, resim, kategori, id],
      (err) => {
        if (err) {
          console.error(err);
          return res.redirect(`/duzenle/${id}?hata=genel`);
        }
        res.redirect('/admin?guncellendi=1');
      }
    );
  });
});

// 4. Ürün Silme
app.post('/delete/:id', adminGerekli, (req, res) => {
  const { id } = req.params;
  db.run('DELETE FROM urunler WHERE id = ?', [id], (err) => {
    if (err) {
      console.error(err);
      return res.status(500).send('Ürün silinirken hata');
    }
    res.redirect('/admin');
  });
});

// 5. Kategori Sayfaları
const KATEGORILER = {
  dana: {
    baslik: 'Dana Ürünleri',
    kisa: 'DANA',
    hero: 'dana-hero.jpg',
    sql: "SELECT * FROM urunler WHERE LOWER(kategori) LIKE '%dana%' OR LOWER(kategori) LIKE '%sığır%' ORDER BY id"
  },
  kuzu: {
    baslik: 'Kuzu Ürünleri',
    kisa: 'KUZU',
    hero: 'kuzu-hero.jpg',
    sql: "SELECT * FROM urunler WHERE LOWER(kategori) LIKE '%kuzu%' ORDER BY id"
  },
  tavuk: {
    baslik: 'Tavuk Ürünleri',
    kisa: 'TAVUK',
    hero: 'tavuk-hero.jpg',
    sql: "SELECT * FROM urunler WHERE LOWER(kategori) LIKE '%tavuk%' ORDER BY id"
  },
  pismis: {
    baslik: 'Pişmiş Ürünler',
    kisa: 'PİŞMİŞ',
    hero: 'hero-hamburger-black-gold.jpg',
    sql: "SELECT * FROM urunler WHERE LOWER(kategori) LIKE '%pişmiş%' OR LOWER(kategori) LIKE '%pismis%' ORDER BY id"
  }
};

Object.entries(KATEGORILER).forEach(([yol, k]) => {
  app.get('/' + yol, (req, res) => {
    db.all(k.sql, [], (err, rows) => {
      if (err) {
        console.error(err);
        return res.status(500).send('Veritabanı hatası');
      }
      res.render('kategori', {
        urunler: rows,
        baslik: k.baslik,
        kisa: k.kisa,
        hero: k.hero,
        aktif: yol
      });
    });
  });
});

// 6. Ürünlerim Sayfası
app.get('/gel-al', (req, res) => res.redirect('/urunlerim'));
app.get('/gel-al.html', (req, res) => res.redirect('/urunlerim'));
app.get('/urunlerim.html', (req, res) => res.redirect('/urunlerim'));
app.get('/urunlerim', (req, res) => {
  res.render('urunlerim');
});

// Veritabanını yükle ve sunucuyu başlat
(async () => {
  try {
    const SQL = await initSqlJs();
    if (fs.existsSync(DB_YOLU)) {
      const dosyaBuffer = fs.readFileSync(DB_YOLU);
      sqlDb = new SQL.Database(dosyaBuffer);
    } else {
      sqlDb = new SQL.Database();
    }
    tablolariHazirla();
    console.log('sql.js veritabanı başarıyla hazırlandı.');

    app.listen(port, () => {
      console.log(`Sunucu çalışıyor: http://localhost:${port}`);
    });
  } catch (err) {
    console.error('Başlatma hatası:', err);
    process.exit(1);
  }
})();