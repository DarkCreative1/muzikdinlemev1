# Ubuntu 24 kurulum ve taşıma rehberi

Bu proje Windows ve Linux'ta aynı Node.js kaynak kodunu kullanır. Ubuntu'ya geçerken Windows `node_modules` klasörünü veya Windows `ytdlm.exe` dosyasını taşımayın; bağımlılıkları ve varsa Rust ikilisini Ubuntu üzerinde yeniden kurun/derleyin.

## 1. Ubuntu paketlerini kurun

```bash
sudo apt update
sudo apt install -y git curl build-essential python3 ffmpeg
```

`build-essential` ve `python3`, `better-sqlite3` gibi native Node modülleri derlenmesi gerektiğinde kullanılır. `ffmpeg`, ses indirme/dönüştürme özellikleri için gereklidir.

## 2. Node.js 24.22.3 kurun

Proje `>=24.22.3 <25` aralığındaki Node.js sürümlerini ister. Ubuntu'nun sistem Node sürümü bu aralığın altındaysa [nvm'nin resmi kurulum yönergelerini](https://github.com/nvm-sh/nvm#installing-and-updating) izleyin. Ardından yeni bir terminal açıp:

```bash
nvm install 24.22.3
nvm use 24.22.3
node --version
npm --version
```

`node --version` çıktısı `v24.22.3` veya daha yeni bir `24.x` sürümü olmalı.

## 3. Kaynağı ve kullanıcı verisini taşıyın

Windows'ta çalışan backend'i önce kapatın. Sonra kaynak kodu Git ile Ubuntu'ya alın veya bir arşivle taşıyın. SQLite veritabanı ve kişisel ayar dosyaları `.gitignore` kapsamındadır; bunları gerekliyse ayrıca ve güvenli biçimde taşıyın:

- `server/spotify_data.db`: kullanıcılar, oturumlar, favoriler, playlist'ler ve geçmiş.
- `server/.env`: kendi ayarlarınız ve sağlayıcı erişim bilgileriniz. Örnek olarak `server/.env.example` dosyasını kullanabilirsiniz.
- Varsa `server/soundcloud-cookies.txt` ve `server/deezer-arl.txt`: yerel sağlayıcı bilgileri.
- İsteğe bağlı `server/downloads/`: önbellekteki ses dosyaları; taşınmazsa ihtiyaç oldukça yeniden indirilir.

Veritabanını taşıma sırasında backend kapalı olsun; böylece SQLite WAL yan dosyalarıyla tutarsız bir kopya alınmaz. `node_modules/`, `server/node_modules/` ve `dist/` klasörlerini taşımayın.

Proje klasörünü Ubuntu'nun yerel dosya sisteminde, normal kullanıcınızın yazabildiği bir konuma alın (ör. `~/projects/muzikdinlemev1`). `npm` komutlarını `sudo` ile çalıştırmayın.

## 4. Bağımlılıkları Ubuntu'da kurun

```bash
cd ~/projects/muzikdinlemev1
npm run setup
if [ ! -f server/.env ]; then cp server/.env.example server/.env; fi
```

`server/.env` içinde, yerel kullanım için `HOST=::1` bırakın. Bu ayar backend'i yalnızca bu makinenin IPv6 loopback arayüzünde dinletir ve Vite proxy ayarıyla eşleşir. LAN'dan veya reverse proxy üzerinden erişim gerekiyorsa `HOST`, CORS ve güvenlik duvarı ayarlarını buna göre düzenleyin.

Windows'tan veritabanı taşıdıysanız, `npm run setup` sonrasında yedeği `server/spotify_data.db` konumuna kopyalayın. Özel veri dizinleri kullanıyorsanız `DB_PATH` ve `DOWNLOADS_DIR` değerlerine Linux mutlak yolları verin; `.env` yükleyicisi değişken ve `~` genişletmesi yapmaz.

## 5. Rust kurun ve YouTube `ytdlm` derleyin

Rust workspace projeye `ytdlm-rust/` altında dahildir. Rust 1.89+ ve Cargo'yu [resmî rustup yönergesiyle](https://rust-lang.org/install) kurun:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
. "$HOME/.cargo/env"
rustc --version
cargo --version
```

Ardından ana proje kökünde release ikilisini oluşturun:

```bash
cd ~/projects/muzikdinlemev1
npm run ytdlm:build
```

Komut `ytdlm-rust/target/release/ytdlm` dosyasını üretir; backend bu konumu otomatik bulur. İkiliyi başka yere koyarsanız `server/.env` içindeki `YTDLM_RUST_BIN` değerine Linux ikilisinin tam yolunu yazın. Windows'ta üretilmiş `ytdlm.exe` Ubuntu'da çalışmaz. Alternatif olarak çalışan Rust serve adresini `YTDLM_RUST_GATEWAY_URL` ile belirtebilirsiniz.

## 6. Çalıştırın

Geliştirme:

```bash
npm run dev
```

Üretim derlemesi ve yerel servis:

```bash
npm run build
npm start
```

Geliştirme arayüzü `http://localhost:5173`, backend ise `http://localhost:8001` adresindedir.

## Kaynaklar

- [Node.js 24 indirme arşivi](https://nodejs.org/en/download/archive/v24)
- [nvm kurulum ve kullanım yönergeleri](https://github.com/nvm-sh/nvm#installing-and-updating)
- [Rust ve Cargo için rustup kurulum yönergeleri](https://rust-lang.org/install)
- [better-sqlite3 kurulum sorunları](https://github.com/WiseLibs/better-sqlite3/blob/master/docs/troubleshooting.md)
