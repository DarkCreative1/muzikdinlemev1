# Wavebox — music in motion

Modern, hızlı ve mobil uyumlu müzik keşif + kesintisiz dinleme uygulaması.
React SPA (Vite) + Fastify API + SQLite tek depoda: arama, trendler, çalma listeleri,
favoriler, geçmiş, radyo, şarkı sözleri ve ses akışı/indirimi tek çatı altında.

![React](https://img.shields.io/badge/React-18-61dafb?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-6-646cff?logo=vite&logoColor=white)
![TailwindCSS](https://img.shields.io/badge/Tailwind-4-38bdf8?logo=tailwindcss&logoColor=white)
![Fastify](https://img.shields.io/badge/Fastify-5-black?logo=fastify&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-better--sqlite3-003b57?logo=sqlite&logoColor=white)
![Node](https://img.shields.io/badge/Node-24.22.3%2B-339933?logo=node.js&logoColor=white)

> Canlı dil: Türkçe. Varsayılan tema: koyu.

---

## Özellikler

### Frontend (React + Vite + Tailwind)

- **Sayfalar:** Ana Sayfa, Arama, Kitaplık, Playlist / Albüm / Sanatçı / Parça detay, Auth, 404
- **Bento grid + raflar:** selamlama, hızlı erişim kutucukları, trend rafları, son dinlenenler
- **Global player:** kuyruk, karıştır / tekrar, ses, hız, uyku zamanlayıcısı, medya tuşları (MediaSession)
- **Mobil:** alt navigasyon + tam ekran "Şimdi Çalıyor" paneli, `viewport-fit=cover`
- **Kitaplık:** favoriler, çalma listeleri (oluştur / sil / parça ekle-çıkar), dinleme geçmişi
- **Arama:** debounce'lı arama, Spotify linkinden içe aktarma (`/api/spotify-link`)
- **Radyo / öneri:** parça bazlı radyo ve trend akışı
- **Şarkı sözleri:** senkronize-senkronsuz söz desteği
- **Tema:** açık / koyu / sistem, CSS değişkenleri + Tailwind 4
- **Performans:** route bazlı `lazy()` + `Suspense`, skeleton fallback'lar, 20sn API timeout, abort desteği
- **Erişilebilirlik:** `aria-busy`, klavye ile kullanılabilir diyaloglar, odak yönetimi

### Dinlerken

- Bir parçanın üç nokta menüsünde **Sıradaki yap** veya **Sıranın sonuna ekle** seçilebilir. Parça zaten sıradaysa taşınır. Boş sıraya eklenen ilk parça kullanıcı çalana kadar bekler.
- Alt çubuktaki sıra düğmesi, telefonda ise tam ekran oynatıcıdaki **Sıra** sekmesi çalma sırasını açar. Parçaları tutamacından sürükleyebilir veya tutamaçta boşluk tuşuyla seçip ok tuşlarıyla taşıyabilirsin. Boşluk tuşu bırakır, Esc iptal eder.
- **Temizle** onaydan sonra yalnızca sıradaki parçaları kaldırır. Çalan parça bittiğinde müzik durur.
- Ay simgesinden 10–60 dakikalık bir süre veya **Bu parçanın sonunda** seçilebilir. Aynı menüden zamanlayıcı iptal edilebilir.
- Aynı sekmede sayfayı yenilediğinde ana sayfadaki **Devam et** düğmesi çalan parçayı ve sıradaki en fazla 50 parçayı geri getirir. İlk ve son üç saniye kaydedilmez. Kayıt sekmeye ve hesaba özeldir. Kartın çarpı düğmesi kaydı siler.

| Masaüstü kısayolu | İşlev |
| --- | --- |
| Ctrl + K veya ⌘ + K | Aramaya odaklan |
| Boşluk | Çal veya duraklat |
| Shift + ← veya → | Önceki veya sonraki parça |

Oynatma kısayolları yazı alanları ve düğmeler odaktayken devreye girmez.

### Backend (Fastify + SQLite)

- **Kaynak toplama:** Spotify metadata + YouTube / SoundCloud / Deezer çözümleme
- **Akış + indirme:** menzil (Range) destekli `/downloads` servisi, eşzamanlı indirme kuyruğu
- **Kalıcılık:** `better-sqlite3` — parçalar, favoriler, geçmiş, playlist'ler, kullanıcılar, oturumlar
- **Auth:** e-posta + şifre, Bearer token, D1 Worker'a server-side proxy opsiyonu
- **API güvenliği:**
  - Route bazlı rate-limit (auth: 12/dk, pahalı rotalar: 30/dk, upstream: 60/dk, diğer: 180/dk)
  - Sıkı validasyon (`requireText`, ID regex, `maxParamLength: 256`, 1MB body limit)
  - Güvenlik başlıkları: `CSP`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, prod'da `HSTS`
  - Hata gizleme: 5xx detayları istemciye sızdırılmaz, `{ detail, code }` sözleşmesi
- **Metrikler:** rota bazlı `count / errors / avgMs / maxMs` (bellek içi, sınırlı boyut)
- **Önbellek:** arama (60sn) + trend (15dk) TTL, indirme boyutu ve toplam önbellek kotası
- **Statik sunum:** `npm run build` çıktısı (`dist/`) Fastify üzerinden servis edilir, SPA fallback'lı

---

## Teknolojiler

| Katman   | Seçim |
|----------|-------|
| UI       | React 18, React Router 7, Lucide ikonlar |
| Stil     | Tailwind CSS 4 (`@tailwindcss/vite`), `tw-animate-css`, CVA + `clsx` + `tailwind-merge` |
| Font     | Geist / DM Sans / Space Grotesk / Nunito (Fontsource Variable) |
| Build    | Vite 6, `@vitejs/plugin-react`, `@` → `./src` alias |
| Backend  | Fastify 5, `@fastify/cors`, `@fastify/static` |
| Veri     | better-sqlite3 (yerel), Cloudflare D1 proxy (opsiyonel auth) |
| Medya    | Rust `ytdlm serve`, SoundCloud / Deezer servisleri, R2 depolama adaptörü |
| Araçlar  | concurrently, wrangler |

---

## Proje Yapısı

```
.
├── index.html                 # TR locale, theme-color, /src/main.jsx girişi
├── vite.config.js             # @ alias, :5173 dev, /api + /downloads proxy
├── src/
│   ├── main.jsx               # provider + router bootstrap
│   ├── App.jsx                # lazy route'lar + AppShell layout
│   ├── pages/                 # Home, Search, Library, Playlist, Album, Artist, Track, Auth, 404
│   ├── components/
│   │   ├── layout/            # AppShell, Sidebar, Topbar, Brand, MobileNavigation
│   │   ├── music/             # Artwork, MediaCard, MediaShelf, TrackTable, CollectionHero
│   │   ├── player/            # GlobalPlayer, QueueList, NowPlayingPanel, MobileNowPlaying, PulseRail
│   │   └── ui/                # Button, Dialog, ContextMenu, Toasts, Skeleton, StateView...
│   ├── context/               # Theme, Auth, Library, Player, UI
│   ├── store/playerReducer.js # player state makinesi
│   ├── lib/                   # api.js (token + timeout client), catalogSelectors, track, uiState...
│   ├── hooks/                 # useDebouncedSearch, useReveal
│   ├── data/catalog.js        # statik katalog / seed
│   └── styles/index.css       # tema değişkenleri + Tailwind
├── server/
│   ├── src/
│   │   ├── server.js          # Fastify app, rate-limit, CSP, route'lar, metrikler
│   │   ├── config.js          # .env yükleyici, port/host, limitler, dizinler
│   │   ├── db.js              # SQLite şeması + sorgular
│   │   ├── spotifyService.js  # Spotify metadata
│   │   ├── youtubeSearch.js   # YouTube çözümleme
│   │   ├── soundcloudService.js
│   │   ├── deezerService.js + deezerDecrypt.js + deezerBlowfishTables.js
│   │   ├── audioDownloader.js # kuyruk + eşzamanlılık kontrolü
│   │   ├── lyricsService.js
│   │   ├── r2Storage.js       # R2 adaptörü
│   │   └── searchFilters.js
│   └── package.json           # spotify-clone-backend
├── ytdlm-rust/                # Rust YouTube motoru, CLI ve gateway workspace'i
└── public/favicon.svg
```

---

## Hızlı Başlangıç

### Gereksinimler

- Node.js 24 LTS (24.22.3 veya üzeri 24.x yama sürümü)
- npm 10+
- Rust ve Cargo 1.89+ (YouTube Rust servisini derlemek için)
- (Ses indirme için) `ffmpeg` sistemde kurulu olmalı (`ffmpeg -version`)
- YouTube sesi için Rust `ytdlm` release ikilisi. Kaynak `ytdlm-rust/` içinde bulunur; `npm run ytdlm:build` işletim sistemine uygun ikiliyi üretir. Backend `ytdlm-rust/target/release/` içinden otomatik bulur. Dağıtımda `YTDLM_RUST_BIN` ile farklı bir ikili yolu verebilir veya çalışan Rust serve adresini `YTDLM_RUST_GATEWAY_URL` olarak ayarlayabilirsiniz.

Ubuntu 24 kurulum ve Windows'tan taşıma adımları için [Ubuntu 24 kurulum rehberine](docs/ubuntu-24-setup.md) bakın.

### Kurulum

```bash
# 1) Bağımlılıklar (root + server)
npm run setup
# YouTube Rust servisini derle (Rust/Cargo 1.89+ gerekir)
npm run ytdlm:build
# eşdeğeri:
# npm install
# npm --prefix server install

# 2) Geliştirme (backend :8001 + frontend :5173 birlikte)
npm run dev

# Tarayıcı:
# http://localhost:5173
# API: http://localhost:8001/api/...
```

Tek tek çalıştırmak istersen:

```bash
npm run server:dev   # backend --watch
npm run web          # vite dev
```

### Windows masaüstü uygulaması

```bash
# Geliştirme: Electron penceresi, Vite hot reload ve yerel Fastify servisi
npm run desktop:dev

# Windows x64 kurulum dosyası: React dist, Fastify, ytdlm ve FFmpeg dahil
npm run desktop:dist
```

Masaüstü paketi Rust/Cargo veya MSVC/C++ derleyicisi gerektirmez: mevcut JavaScript ytdlm gateway'i ve Electron'un Node-API uyumlu SQLite sürümü kullanılır. İlk paketlemede FFmpeg 9.1 LGPL shared build SHA-256 doğrulamasıyla indirilir; lisans, tam FFmpeg kaynak arşivi ve build bilgisi kurulum içindeki kaynaklarda bulunur. Kurulum dosyası `release/` klasörüne yazılır. Uygulama API servisini otomatik açar; SQLite ve indirme önbelleği `%APPDATA%/Wavebox/` altında kalır. İsteğe bağlı sağlayıcı ayarları `%APPDATA%/Wavebox/.env` dosyasına yazılabilir; bu dosya kurulum paketine eklenmez.

### Üretim

```bash
npm run build        # vite build -> dist/
npm start            # Fastify, API ve dist/ dosyalarını servis eder
```

> Backend `dist/assets` varsa statik servis + uzun `Cache-Control` uygular,
> bilinmeyen path'leri SPA `index.html`'e düşürür (`/api/*` hariç 404 JSON döner).

İndirme, oynatma ve favori uçları katalogdaki parça kimliklerini kullanır.
Parça kimliğini arama, öne çıkanlar, radyo veya Spotify bağlantısı yanıtından alın.

---

## Ortam Değişkenleri

`server/.env` dosyası otomatik okunur (yoksa sessiz geçilir, mevcut env ezilmez).

| Değişken | Varsayılan | Açıklama |
|----------|------------|----------|
| `PORT` | `8001` | Backend portu (Vite proxy de bunu kullanır) |
| `HOST` | `::` | Dinleme adresi (sadece IPv4: `127.0.0.1`, sadece IPv6 loopback: `::1`) |
| `DB_PATH` | `server/spotify_data.db` | SQLite dosya yolu |
| `DOWNLOADS_DIR` | `server/downloads` | Ses önbellek dizini |

Masaüstü paketi bu ayarları `%APPDATA%/Wavebox/.env` içinden alır; `npm run dev` ve web sunucusu `server/.env` dosyasını kullanmaya devam eder.
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173,http://[::1]:5173` | İzinli origin'ler (virgüllü) |
| `TRUSTED_PROXY_ADDRESSES` | — | Ters proxy'nin IP adresleri veya CIDR blokları (virgüllü). Boşken iletilen istemci IP'si ve protokolü kullanılmaz. |
| `MAX_LIBRARY_LIMIT` | `500` | Kitaplık üst sınırı |
| `MAX_CONCURRENT_DOWNLOADS` | `3` | Eşzamanlı indirme |
| `MAX_PENDING_DOWNLOADS` | `max(20, eşzamanlı×20)` en fazla 1000 | Kuyruk üst sınırı |
| `MAX_DOWNLOAD_BYTES` | `100MB` | Tek dosya üst sınırı |
| `MAX_CACHE_BYTES` | `2GB` | Toplam önbellek kotası |
| `SEARCH_CACHE_TTL_MS` | `60000` | Arama önbellek TTL |
| `TRENDING_CACHE_TTL_MS` | `900000` | Trend önbellek TTL |
| `SC_CLIENT_ID` / `SC_COOKIE` / `SC_COOKIES_FILE` | — | SoundCloud erişim bilgileri |
| `DEEZER_ARL` / `DEEZER_ARL_FILE` | — | Deezer ARL (dosya: `server/deezer-arl.txt`) |
| `PIPED_API_URLS` | — | Rust serve başarısız olursa denenebilecek Piped yedek adresleri (virgülle ayrılır). |
| `PIPED_API_URL` | — | Eski tek Piped adresi ayarı; `PIPED_API_URLS` ile birlikte çalışır. |
| `YTDLM_RUST_BIN` | `ytdlm-rust/target/release/ytdlm` veya `PATH` | Başlatılacak Rust `ytdlm` ikilisinin tam yolu. |
| `YTDLM_RUST_GATEWAY_URL` | — | Haricen çalışan Rust `serve` adresi. API anahtarı kullanılıyorsa loopback dışında HTTPS gerekir. Ayarlanmazsa backend tek bir Rust sürecini başlatır ve kapanırken durdurur. |
| `YTDLM_RUST_HOST` / `YTDLM_RUST_PORT` | `127.0.0.1` / boşta port | Backend'in başlattığı yerel serve için host ve sabit port. |
| `YTDLM_RUST_START_TIMEOUT_MS` | `25000` | Rust serve sağlık kontrolü için en uzun bekleme. |
| `YTDLM_RUST_PUBLIC_GATEWAY_URL` | — | Tarayıcıdan erişilebilen Rust sunucu taban adresi. Dış origin için HTTPS ve medya CORS izni gerekir. İç gateway de ayarlı ve `YTDLM_API_KEY` boşsa tarayıcı bu adresi dener. Medya isteği başarısız olursa uygulamanın kendi akışına geçer. |
| `YTDLM_API_KEY` | — | Rust serve API anahtarı. Backend sağlık ve ses isteklerinde anahtarı header olarak yollar. |
| `D1_AUTH_API_URL` + `D1_AUTH_PROXY_KEY` | — | D1 kullanılıyorsa ikisi de gerekir. Uzak Worker için HTTPS, yerel geliştirme için `http://127.0.0.1` veya `http://[::1]` kullanılabilir. |
| `MEDIA_TRUSTED_ORIGINS` | — | Ek sağlayıcı CDN'leri için virgülle ayrılmış tam HTTPS origin'leri. Medya bağlantısı, DNS'in döndürdüğü genel IP adreslerine ve doğrulanmış TLS sertifikalarına izin verir. |
| `R2_WORKER_URL` + `R2_PROXY_KEY` | — | R2 etkinse Worker adresi ve proxy anahtarı. Uzak Worker için HTTPS gerekir. |
| `R2_USAGE_FILE` | `server/r2-usage.json` | Yerel R2 kota kaydı. Bu dosyayı paylaşan yerel süreçler aynı dizindeki `.lock.db` ile güncellemeleri sıraya alır. |
| `NODE_ENV=production` | — | HTTPS'te `HSTS` başlığı eklenir |

Örnek `server/.env`:

```env
PORT=8001
HOST=::
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
MAX_CONCURRENT_DOWNLOADS=3
# Windows: YTDLM_RUST_BIN=C:\tools\ytdlm.exe
# Ubuntu: YTDLM_RUST_BIN=/home/kullanici/projects/muzikdinlemev1/ytdlm-rust/target/release/ytdlm
# YTDLM_RUST_GATEWAY_URL=http://127.0.0.1:8787
# YTDLM_RUST_PUBLIC_GATEWAY_URL=https://audio.example.com
# SC_CLIENT_ID=...
# DEEZER_ARL=...
```

SoundCloud tarafında doğrudan progressive akış kullanılır; yalnızca HLS sunan kayıtlar seçilmez.

---

## API Özeti

JSON hata formu `{ "detail": "...", "code": "..." }`.

| Metod | Yol | Açıklama |
|-------|-----|----------|
| GET | `/api/search?q=&limit=` | Birleşik arama (Spotify + çözümleme) |
| GET | `/api/trending?limit=` | Trend parçalar + öne çıkan listeler |
| GET | `/api/track/:id` | Parça detayı |
| GET | `/api/spotify-link?url=` | Spotify URL'den parça çöz |
| GET/POST | `/api/resolve`, `/api/download`, `/api/stream` | Akış URL'si üret / indir / proxy'le |
| GET | `/api/radio/:trackId` | Oturum ve katalogdaki parça kimliğiyle kişisel radyo |
| GET | `/api/lyrics?trackId=` | Şarkı sözleri |
| POST | `/api/auth/register`, `/api/auth/login` | Kayıt / giriş (12/dk limit) |
| GET/POST | `/api/auth/me`, `/api/auth/logout` | Oturum |
| GET | `/api/devices` | Aynı hesaptaki çevrimiçi cihazlar |
| POST | `/api/devices/presence` | Cihazı bildir veya çevrimiçi süresini yenile |
| DELETE | `/api/devices/presence/:deviceId` | Bu oturumun bildirdiği cihazı listeden kaldır |
| GET/POST/DELETE | `/api/playlists`, `/api/playlists/:id` | Playlist CRUD + parça ekle/çıkar |
| GET/POST/DELETE | `/api/favorites` | Favoriler |
| GET/POST/DELETE | `/api/history` | Dinleme geçmişi |
| GET | `/api/metrics` | Rota metrikleri (sınırlı) |
| GET | `/api/dokuman` | (Tarayıcıda açılırsa SPA'ya düşer) |

Frontend istemcisi (`src/lib/api.js`): Bearer token (`localStorage: wavebox-auth-token`),
20sn timeout, `AbortSignal` desteği, `ApiError(message, status, code)`.

Auth başlığı:

```
Authorization: Bearer <token>
```

### Mobil portta cihaz kaydı

Mobil uygulama ve web istemcisi aynı Wavebox API adresine bağlanmalı ve aynı hesapla oturum açmalı. Her üç cihaz isteğinde uygulamanın kendi Bearer oturum anahtarını gönder.

1. Her uygulama kurulumu için bir kez rastgele UUID üretip uygulama depolamasında sakla. Kullanıcı uygulamayı açtığında veya ön plana getirdiğinde `POST /api/devices/presence` isteği gönder.

   ```json
   {
     "id": "48fd6de2-1553-409f-9841-463aa4ff6fcc",
     "name": "Nothing Phone (3a)",
     "platform": "android"
   }
   ```

   `platform` için `android`, `ios`, `web`, `desktop` ve `tv` desteklenir. Android TV dahil TV istemcileri `platform: "tv"` ile bildirim gönderir. `name` listede gösterilecek en fazla 80 karakterlik cihaz adıdır. `id` yalnızca harf, rakam, tire ve alt çizgi içeren en fazla 128 karakterlik bir değerdir.

2. Uygulama ön plandayken başarılı yanıtın `heartbeat_seconds` alanındaki aralıkla aynı isteği tekrarla. Sunucu şu anda `20` saniye aralık ve `60` saniye `ttl_seconds` döndürür. `429` yanıtında `Retry-After` başlığını kullan.
3. Uygulama arka plana geçince zamanlayıcıyı durdur ve mümkünse `DELETE /api/devices/presence/:deviceId` gönder. Başarı yanıtı `204 No Content` olur. Bağlantı kesilirse son bildirim süresi dolduğunda cihaz kaybolur. Wavebox çıkış işlemi de ilgili oturumun cihazlarını kaldırır.
4. `GET /api/devices` ile `{ "devices": [{ "id", "name", "platform", "last_seen" }] }` biçimindeki çevrimiçi listeyi al. `last_seen` bir ISO 8601 zaman damgasıdır. Kendi `id` değerini eşleştirerek “Bu cihaz” etiketini göster.

Cihaz listesi Wavebox’a çevrimiçi olduğunu bildiren istemcileri gösterir. Google Cast üzerinden yerel ağdaki TV’leri keşfetmek ayrı bir entegrasyon gerektirir. Kayıtlar API sürecinin belleğinde tutulur. Uygulamalar aynı çalışan API sunucusuna bağlanırsa birbirini görür. Kendi yerel sunucusunu başlatan Electron paketi ve dışarıdaki bir telefon farklı sunuculara bağlıyken ortak liste gösteremez.

---

## Script'ler

```bash
# --- root ---
npm run dev        # backend + frontend birlikte (concurrently)
npm run start      # prod: node server + vite
npm run web        # sadece vite dev (:5173)
npm run build      # vite build -> dist/
npm run preview    # build önizleme (:4173)
npm run setup      # root + server install

npm run server     # node server/src/server.js (:8001)
npm run server:dev # node --watch server/src/server.js
npm run ytdlm:build # Rust YouTube ikilisini release modda derle

# --- testler ---
npm test                    # tamamı: kaynak + player + radyo + arama + katalog + frontend + regresyon + build + api + güvenlik
npm run test:source
npm run test:player
npm run test:radio
npm run test:radio-auth
npm run test:search-quality
npm run test:catalog
npm run test:frontend
npm run test:regressions
npm run test:ui
npm run test:matching
npm run test:api
npm run test:security
npm run test:security-queue
npm run test:backend

# --- Cloudflare D1 (opsiyonel) ---
npm run d1:dev
npm run d1:deploy
npm run d1:migrate:local
npm run d1:migrate:remote
```

---

## Güvenlik Notları

- `server/*.db*`, `server/downloads/`, `*.mp3/mp4`, `.env` **repoya girmez** (`.gitignore`).
- `DEEZER_ARL`, `SC_COOKIE`, `D1_AUTH_PROXY_KEY` gibi sırları asla commitleme.
- Rate-limit + CSP + validasyon varsayılan açık; ters proxy arkasında çalışıyorsan
  `trustProxy` / `X-Forwarded-For` ayarını Fastify'da doğrulamadan prod'a alma.
- Bir süreçte aynı anda en fazla 16 yeni arama, Spotify bağlantısı veya şarkı sözü işi ve 4 yerel parola işlemi yürütülür. Kapasite dolunca API `503` ve `Retry-After` döndürür.
- `R2_USAGE_FILE` geçersiz veya okunamazsa R2 yüklemesi durur. Ağ hatasında veya Worker `5xx` döndürdüğünde ayrılan kota korunur. Birden fazla makinenin ortak bütçesi Worker tarafında yönetilir.
- Sağlayıcıların doğrudan medya indirmeleri, ağ adresi denetimini uygulayan ayrı bir HTTPS bağlantısı kullanır. Bu bağlantı ortam proxy ayarlarını kullanmaz.
- `/downloads` dizini herkese açık statik değildir; menzil istekleri backend üzerinden akar.

---

## Dağıtım (VPS)

```bash
# 1) Kodu al
git clone https://github.com/DarkCreative1/muzikdinlemev1.git
cd muzikdinlemev1

# 2) Kur + build
npm run setup
npm run ytdlm:build
npm run build

# 3) Env
cp server/.env.example server/.env  # varsa, yoksa elle oluştur
# PORT, CORS_ORIGINS (gerçek domain), HOST=127.0.0.1 + nginx önerilir

# 4) Çalıştır (örnek: pm2)
pm2 start server/src/server.js --name wavebox --update-env
# nginx: / -> 127.0.0.1:8001 (Fastify dist/'i kendisi servis eder)
```

Nginx arkasında `CORS_ORIGINS`'e uygulama origin'ini ekleyin. Backend'e bağlanan Nginx'in IP adresini `TRUSTED_PROXY_ADDRESSES` ile tanımlayın. Tek proxy'li kurulumda Nginx, istemciden gelen `X-Forwarded-For`, `X-Forwarded-Proto` ve `X-Forwarded-Host` değerlerini kendi `$remote_addr`, `$scheme` ve `$host` değerleriyle değiştirmelidir. Backend portunu proxy üzerinden erişilecek şekilde sınırlandırın.

---

## Yol Haritası

- [ ] Çevrimdışı mod (Service Worker + önbelleğe alınmış ses)
- [ ] Gerçek zamanlı senkron söz kaydırma
- [ ] Paylaşılabilir playlist linkleri
- [x] Uygulama içi masaüstü kısayolları
- [ ] Masaüstü mini oynatıcı
- [ ] D1 tam migrasyonu + R2 imzalı URL akışı

---

## Katkı

1. Fork'la, `feat/<konu>` dalı aç.
2. `npm run dev` ile doğrula, ilgili `npm run test:*` testini çalıştır.
3. PR aç — neyi, neden değiştirdiğini kısaca yaz, ekran görüntüsü ekle (UI ise).

## Lisans

Bu proje özel / tüm hakları saklıdır. İzinsiz kopyalama, dağıtım veya ticari kullanım yasaktır.
Kullanım izni için repo sahibiyle iletişime geçin.

`ytdlm-rust/` alt projesi kendi MIT `LICENSE` ve `DISCLAIMER.md` dosyalarını korur; bu lisans ve bildirimler o alt projenin dosyalarına uygulanır.
