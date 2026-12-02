// Kullanım (proje klasöründe, yani server.js'in olduğu yerde):
//   node urunleri-aktar.js kasapweb.html/dana.html Dana
//   node urunleri-aktar.js kasapweb.html/tavuk.html Tavuk
//   node urunleri-aktar.js kasapweb.html/kuzu.html Kuzu
//   node urunleri-aktar.js "kasapweb.html/pismisürünler.html" Pişmiş
//
// Eski HTML sayfasındaki ürün kartlarını okuyup veritabanına ekler.
// Aynı kategoride aynı isimde ürün zaten varsa atlar (tekrar çalıştırmak güvenlidir).

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const [dosya, kategori] = process.argv.slice(2);
if (!dosya || !kategori) {
  console.log('Kullanım: node urunleri-aktar.js <html dosyası> <Kategori>');
  console.log('Örnek:    node urunleri-aktar.js kasapweb.html/dana.html Dana');
  process.exit(1);
}

const html = fs.readFileSync(dosya, 'utf8');

const coz = (s) =>
  s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
   .replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

const norm = (s) => (s || '').trim().toLocaleLowerCase('tr-TR');
const katNorm = (s) => norm(s).replace('pismis', 'pişmiş');

// <article class="product-card"> ... </article> bloklarını bul
const urunler = [];
const blokRegex = /<article[^>]*class="[^"]*product-card[^"]*"[^>]*>([\s\S]*?)<\/article>/g;
let m;
while ((m = blokRegex.exec(html)) !== null) {
  const blok = m[1];
  const resim = (blok.match(/<img[^>]*\ssrc="([^"]+)"/) || [])[1];
  const ad = (blok.match(/<h3[^>]*>([\s\S]*?)<\/h3>/) || [])[1];
  const fiyat = (blok.match(/<p[^>]*>([\s\S]*?)<\/p>/) || [])[1];
  if (ad && fiyat) {
    urunler.push({ ad: coz(ad), fiyat: coz(fiyat), resim: resim ? coz(resim) : '' });
  }
}

console.log(`${dosya} içinde ${urunler.length} ürün bulundu.`);
if (urunler.length === 0) process.exit(0);

const dbYolu = path.join(__dirname, 'veritabani.db');

(async () => {
  try {
    const SQL = await initSqlJs();
    const db = fs.existsSync(dbYolu)
      ? new SQL.Database(fs.readFileSync(dbYolu))
      : new SQL.Database();

    db.run(`CREATE TABLE IF NOT EXISTS urunler (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ad TEXT,
      fiyat TEXT,
      resim TEXT,
      kategori TEXT
    )`);

    const stmtSelect = db.prepare('SELECT ad, kategori FROM urunler');
    const mevcut = [];
    while (stmtSelect.step()) {
      mevcut.push(stmtSelect.getAsObject());
    }
    stmtSelect.free();

    const varOlan = new Set(mevcut.map((r) => norm(r.ad) + '|' + katNorm(r.kategori)));
    const hedefKat = katNorm(kategori);
    let eklenen = 0;
    let atlanan = 0;

    const stmtInsert = db.prepare('INSERT INTO urunler (ad, fiyat, resim, kategori) VALUES (?, ?, ?, ?)');
    try {
      urunler.forEach((u) => {
        const anahtar = norm(u.ad) + '|' + hedefKat;
        if (varOlan.has(anahtar)) {
          atlanan++;
          console.log(`  atlandı (zaten var): ${u.ad}`);
          return;
        }
        varOlan.add(anahtar);
        stmtInsert.run([u.ad, u.fiyat, u.resim, kategori]);
        eklenen++;
        console.log(`  eklendi: ${u.ad} - ${u.fiyat} - ${u.resim}`);
      });
    } finally {
      stmtInsert.free();
    }

    fs.writeFileSync(dbYolu, Buffer.from(db.export()));
    db.close();
    console.log(`Bitti: ${eklenen} ürün eklendi, ${atlanan} ürün atlandı.`);
  } catch (err) {
    console.error('Aktarım hatası:', err);
    process.exit(1);
  }
})();