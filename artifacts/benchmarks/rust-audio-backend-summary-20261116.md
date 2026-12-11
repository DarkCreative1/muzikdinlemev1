# Rust audio backend yük ve kaynak raporu

**Tarih:** 16 Kasım 2026  
**Backend:** Projenin Node API’si + `C:\Users\dark\Desktop\ytdlm-rust\target\release\ytdlm.exe` (`serve`)  
**Kaynak:** YouTube `aqz-KE-bpKQ` — Big Buck Bunny, Blender Foundation  
**İşlemci:** 12 mantıksal CPU

## Test kurulumu

- Her eşzamanlılık seviyesi yeni geçici SQLite DB ve boş indirme klasörüyle, iki ayrı tam tur halinde çalıştırıldı. R2 kapalıydı; yerel kayıt/önbellek kullanılmadı. Node `yt-dlp` / `ytdlm` paketleri, Deezer, SoundCloud, Piped ve diğer yedek kaynaklar devre dışıydı. Ses kaynağı doğrudan Rust `serve` yoluydu.
- Bütün kullanıcılar aynı, önbelleksiz parça için eşzamanlı `/api/resolve` ve `/api/stream` çağrısı yaptı; backend’in aynı parça indirmesini tekilleştirmesi ve akışı istemcilere dağıtması ölçüldü. 5 kullanıcı turunda bir Playwright Chromium HTMLAudioElement’i ve dört HTTP istemcisi; diğer turlarda HTTP istemcileri kullanıldı. İstemciler 50 loopback IP’sine dağıtıldı.
- İlk bayt gecikmesi `/api/resolve` isteğinin başlangıcından ilk ses payload baytına kadardır; böylece çözümleme + akış açılışı birlikte ölçülür. Playwright `playing` ve ilk pozitif `currentTime` olaylarını ayrıca kaydetti. Bunlar tarayıcı oynatma olaylarıdır; hoparlörün fiziksel çıkış gecikmesi değildir.
- Kaynak ölçümü 200 ms aralıkla yalnızca backend Node süreci ve doğrudan Rust `ytdlm` çocuğunu kapsar. Playwright/Chrome, ölçüm scripti ve Windows’un toplam kullanımı dahil değildir. CPU sütunundaki ilk sayı tek mantıksal çekirdek karşılığıdır; ikinci sayı 12 mantıksal CPU’ya normalize edilmiştir. RAM’de Working Set ve Private Bytes birlikte gösterilir.
- P95/P99 değerleri aynı seviyenin iki ayrı turundan raporlanır; ilk-bayt gecikmeleri bayt alan istemciler üzerinden hesaplanır. İlk baytı alamayanlar başarı sayılmaz. HTTP gövdesinin bitmesi tam dosyanın indiği anlamına gelmez; tam indirme ayrıca backend durumu ve dosya boyutuyla doğrulandı.

## Gecikme ve yanıt sonuçları

| Eşzamanlı kullanıcı | İlk bayt alan | Resolve P95 (iki tur aralığı) | İlk bayt P50 / P95 / P99 (iki tur aralığı) | HTTP gövde FIN P95* | Tam indirme (2 tur) |
|---:|---:|---:|---:|---:|---:|
| 5 | 8/8 (100.00%) | 14.01–14.40 | 480.59–707.61 / 482.52–709.33 / 482.52–709.33 ms | 771.66–976.49 ms | 0/2 |
| 10 | 20/20 (100.00%) | 17.46–19.28 | 601.11–601.21 / 601.55–601.56 / 601.55–601.56 ms | 655.13–758.95 ms | 0/2 |
| 50 | 100/100 (100.00%) | 37.74–47.41 | 482.23–483.88 / 488.14–490.78 / 488.38–491.24 ms | 537.52–540.67 ms | 0/2 |
| 100 | 200/200 (100.00%) | 68.40–80.30 | 493.77–672.28 / 498.75–681.52 / 499.41–683.05 ms | 1007.18–3231.31 ms | 0/2 |
| 500 | 1000/1000 (100.00%) | 305.79–334.73 | 736.20–781.23 / 762.05–794.94 / 766.02–799.71 ms | 998.12–1803.65 ms | 0/2 |
| 1000 | 1923/2000 (96.15%) | 594.41–699.71 | 1187.68–1241.50 / 2186.77–3306.86 / 2190.68–3309.65 ms | 3388.20–4485.12 ms | 0/2 |

* Gövde FIN süresi, Rust indirmesi hata verince kısmi akışın kapanmasını da içerir; tam parça süresi değildir.

### 1000 kullanıcı ayrıntısı

- İlk turda **923/1000** istemci bayt aldı; **77 istemci HTTP 200 aldı ama 0 ses baytı gördü**. İkinci turda **1000/1000** bayt aldı. İki tur toplamı **1923/2000 (%96.15)**; ilk turdaki %7.7 boş yanıt nedeniyle o turun genel P95 başarı hedefi karşılanmadı. Boş yanıtların 4xx/5xx değeri yoktu; akış endpoint’i 200 döndürüp gövdeyi boş kapattı.
- Bayt alan istemciler içinde ilk turun P95/P99’ı **3306.86 / 3309.65 ms**; ikinci turun P95/P99’ı **2186.77 / 2190.68 ms**. Resolve P95 **594.41 ve 699.71 ms** idi.
- Backend’e istemcilere dağıtılan toplam payload, iki turda sırasıyla **163.1 MB** ve **2.209 GB** oldu. Bu değer YouTube’dan indirilen veri değildir; eşzamanlı istemci fan-out’u ve kısmi akış yeniden denemelerinin yerel istemcilere yazdığı baytların toplamıdır. İki turda da tam dosya oluşmadı.

## Backend kaynak tüketimi

| Eşzamanlı kullanıcı | Boş backend: Working Set / Private MB | İstek dalgası tepe RAM: WS / Private MB | Tüm ölçümde tepe RAM: WS / Private MB | Tepe CPU: tek çekirdek / tüm CPU | Tepe thread / handle |
|---:|---:|---:|---:|---:|---:|
| 5 | 122.43–123.57 / 119.44–120.78 | 142.58 / 136.09 | 142.58 / 136.09 | 100.81% / 8.40% | 43 / 703 |
| 10 | 125.39–126.20 / 121.48–122.08 | 127.85 / 123.01 | 142.45 / 134.57 | 57.60% / 4.80% | 44 / 712 |
| 50 | 122.86–123.43 / 119.31–119.99 | 135.54 / 127.45 | 141.59 / 128.67 | 49.94% / 4.16% | 43 / 742 |
| 100 | 123.40–123.74 / 119.23–120.18 | 144.30 / 132.63 | 151.88 / 138.96 | 86.41% / 7.20% | 43 / 802 |
| 500 | 124.18–128.39 / 119.93–126.05 | 170.77 / 161.07 | 206.26 / 196.18 | 179.19% / 14.93% | 42 / 1205 |
| 1000 | 123.27–123.33 / 118.69–118.79 | 245.85 / 242.28 | 249.78 / 242.28 | 215.02% / 17.92% | 41 / 2026 |

Boş backend seviyesi, uygulama ve Rust servisi başladıktan sonraki idle ölçümüdür. 1000 kullanıcıda tepe RAM, idle yaklaşık **123 MB WS / 119 MB Private** iken **249.78 MB WS / 242.28 MB Private** oldu. Bu tepe, istemci dalgası sonrasındaki tail bölümünde de görüldü. 200 ms örnekleme kısa CPU sıçramalarını kaçırabileceğinden CPU tepe değeri örneklenen en yüksek aralıktır.

1000 kullanıcıda yükün çoğunu Node taşıdı: ölçülen Node tepe kullanım alanı yaklaşık **196 MB WS / 204 MB Private**; Rust süreci yaklaşık **54 MB WS / 39 MB Private** idi. İkinci turda toplam tepe handle sayısı **2026**, thread sayısı **41** oldu. Bu ölçekte CPU zirvesi **215.02% tek çekirdek eşdeğeri**, yani 12 mantıksal CPU’lu makinede yaklaşık **%17.92** idi.

## Playwright ve tam dosya doğrulaması

- 5 kullanıcı Playwright doğrulamasında HTMLAudioElement `playing` olayı istek dalgasının başlangıcından yaklaşık **586–606 ms** sonra; ilk pozitif `currentTime` yaklaşık **797–840 ms** sonra görüldü. İlk bayt gelince tarayıcıda oynatma başladı; daha sonraki Rust bağlantı kesilmesi, tam indirme sonucunu bozdu.
- İki tam eşzamanlılık turunda tüm seviyelerde Rust dosya durumu `error` oldu ve kalıcı dosya boyutu **0 bayt** kaldı. Loglarda ilk WebM kümesi çoğunlukla **64.7–65.7 KB** civarında geldi; ardından Rust HTTP gövdesi `terminated` ile kesildi veya eksik medya dosyası saptandı. Bu, ilk ses gecikmesini ölçmeye izin verdi ama tam-parça başarı ölçütünü geçmedi.
- Ayrı bir üçüncü, temiz 5 kullanıcı doğrulamasında akış tamamlandı: **10,201,050 bayt WebM**, backend tamamlanma ölçümü yaklaşık **3.417 sn**; Rust logunda stream tamamlanması **2.907 sn** civarıydı. Bu, kaynağın bazen tamamlandığını; iki ana turdaki kesilmenin ise bu ölçümde tutarsız/tekrarlanabilir olmayan bir kaynak-akış sorunu olduğunu gösteriyor.

### Yorum

İlk ses baytı 5–500 kullanıcı seviyelerinde iki turda da ulaştı; 1000 seviyesinde bir turda 77 boş 200 yanıtı oluştu. Buna rağmen iki ana turda tam dosya başarı oranı **0/12 seviye-turu** oldu. 1000 kullanıcı yükünde Node fan-out CPU/RAM maliyeti belirgin biçimde yükseldi; ama şu an esas işlevsel sınır, Rust/YouTube gövdesinin ara sıra `terminated` olması ve bunun istemcilere boş/kısmi 200 gövdesi olarak yansımasıdır. Bu nedenle gecikme yüzdeleri “ilk bayta kadar” sonuçtur; 1000 kullanıcıda tam parça başarısı vaat etmez.

## Ham ölçüm dosyaları

- [Tam tur 1 JSON](rust-audio-backend-20261116155853.json)
- [Tam tur 2 JSON](rust-audio-backend-20261116160353.json)
- [5 kullanıcı tam-indirme doğrulaması JSON](rust-audio-backend-20261116160312.json)
