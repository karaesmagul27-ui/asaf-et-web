# ASAF ET - Kasap & Şarküteri Web Sitesi

Müşterilerin ürünleri kategorilere göre görebildiği, yönetici panelinden ürün eklenip düzenlenip silinebilen kasap web sitesi.

## Özellikler
- Ana sayfa ve Dana / Tavuk / Kuzu / Pişmiş ürünler sayfaları
- Ürünler veritabanından (SQLite) gelir, yönetici panelinde yapılan değişiklik sitede anında görünür
- Yönetici paneli: ürün ekleme, düzenleme, silme (kullanıcı adı ve şifre ile korumalı)
- Aynı ürün adı aynı kategoride iki kez eklenemez (farklı kategoride eklenebilir)

## Kullanılan teknolojiler
Node.js, Express, EJS, SQLite, Bootstrap

## Kurulum ve çalıştırma
1. Node.js yüklü olmalı.
2. Proje klasöründe bağımlılıkları yükleyin:
   ```
   npm install
   ```
3. `.env` dosyasındaki `ADMIN_KULLANICI`, `ADMIN_SIFRE` ve `SESSION_SECRET` değerlerini yerel kullanım için ayarlayın. Sunucu bu değerler olmadan başlamaz. `.env` Git tarafından yok sayılır; herkese açık depoya eklemeyin. Üretimde örnek değerler yerine güçlü ve benzersiz değerler kullanın.
4. Sunucuyu başlatın:
   ```
   node server.js
   ```
5. Tarayıcıda `http://localhost:3000` adresini açın.

## Yönetici girişi
Sitenin sağ üstündeki **Giriş** menüsüne tıklayın (ya da `http://localhost:3000/login`). Giriş bilgileri ve oturum imzalama anahtarı `.env` dosyasındaki `ADMIN_KULLANICI`, `ADMIN_SIFRE` ve `SESSION_SECRET` değerlerinden okunur.

## Klasör yapısı
- `server.js`: sunucu, veritabanı ve yönetici girişi
- `views/`: sayfa şablonları (`index.ejs`, `kategori.ejs`, `admin.ejs`, `duzenle.ejs`, `login.ejs`)
- `kasapweb.html/`: ürün ve tasarım resimleri, ilk tasarım HTML dosyaları
- `public/`: herkese açık dosyalar
- `veritabani.db`: SQLite veritabanı
- `urunleri-aktar.js`: eski HTML sayfalarındaki ürünleri veritabanına aktaran yardımcı betik
