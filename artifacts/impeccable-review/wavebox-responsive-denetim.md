# Wavebox — Responsive ve görsel denetim

İncelenen uygulama: http://127.0.0.1:5174/ (Vite ve gerçek katalog).  
Kapsam: Dört tema × beş ekran × dokuz viewport = 180 ölçüm. Ana sayfa, Gülşen araması, misafir kitaplığı, uzun başlıklı gerçek parça ve Gülşen sanatçı sayfası. 320×568, 390×844, 667×375, 767×900, 768×900, 1024×768, 1180×800, 1181×800 ve 1440×900. Ayrıca giriş, tema seçici, mobil çekmece ve tam ekran oynatıcı ayrı olarak incelendi. Ölçüm matrisi DOM boyutlarını kapsar. Ekran görüntüleri seçili kırılma noktalarında ve dört mobil tema için gözle incelendi.

## P0 — Kullanımı engelleyenler

| Sorun | Tarayıcı kanıtı | Düzeltme |
| --- | --- | --- |
| Tablet araması kayboluyor | Dört temada 768 px’de katalog input’u 0 px. Kinetic ölçümü: 767’de 568 px, 768 ve 800’de 0 px, 820’de 5 px, 900’de 85 px. 768’de 290 px kenar çubuğu açılıyor. | Ara genişlikte dar rayı varsayılan yap. Aramaya asgari kullanılabilir alan ayır. Yer yetmiyorsa ikincil araçları tek menüye taşı. |
| Yatay mobil oynatıcı ilk ekranda kullanılamıyor | 667×375’te Kinetic, sonraki parça düğmesi y=582–622. İlk ekranda büyük kapak var, taşıma kontrollerine ulaşmak için kaydırma gerekiyor. | Kısa yükseklikte kapak ve bilgiyi yan yana al. Oynat/duraklat, önceki, sonraki ve süreyi görünür alanda tut. |

## P1 — Erişilebilirlik, düzen ve keşif

| Sorun | Tarayıcı kanıtı | Düzeltme |
| --- | --- | --- |
| Tablet sanatçı başlığı ve gövdesi kesiliyor | Kinetic, Gülşen, 768×900: 220 px kapak, 102 px metin sütunu, sağda kesilen başlık. İçerik alanı 434 px, iç genişlik 451 px. | Detay başlığını içerik sütununun genişliğine göre kır. Dar sütunda dikey düzen veya küçük kapak kullan. |
| Şarkı işlemleri tablonun sağına kaçıyor | Kinetic, Gülşen araması, 320×568: 250 px kaydırma alanı içinde 607 px tablo. Süre ve işlemler ilk görünüm dışında. Detay tablosu Neo’da 320 px’de 913 px ölçüldü. | Dar alanı parça satırına dönüştür. Kapak, başlık ve tek işlem her zaman görünür olsun. Yer varsa süreyi ekle. |
| Mobil ilk ekran katalog yerine yönlendirmeler gösteriyor | 320×568’de ilk trend kartı tema bazında y=888–1123. 390×844’te Neo, Clay ve Obsidian ilk ekranda aynı genel mikrofon kapaklarını gösteriyor. Kinetic’te tek sütuna dizilen dört kısayol nedeniyle bu kapakların yalnızca üstü görünüyor. | Giriş metnini ve kısayolları sıkıştır. Dolu müzik rafını ilk ekrana al. Mix’ler için ayırt edilebilir gerçek kapaklara öncelik ver. |
| Giriş kartı sağdan kesiliyor | 320×568’de Kinetic ve Obsidian belge genişliği 337 px. Kartın sağ ucu x=337. Neo ve Clay aynı genişlikte 320 px’e sığdı. | Formun içeriğe dayalı asgari genişliğini kaldır, dar ekranda kartın yatay dolgusunu azalt. |
| Mobil menünün yüzeyi kayboluyor | 390 px’de Kinetic çekmecenin arka planı tamamen şeffaf. Alttaki arama içeriği menünün içinden görünüyor. Clay de şeffaf, ancak bulanıklık kullanıyor. Neo ve Obsidian opak. | Mobil çekmeceye tema bazında belirgin yüzey ver. Arka plan karartmasını çekmecenin dışına uygula ve odak davranışını doğrula. |
| Kinetic etiket kontrastı düşük | Gri rgb(161,161,170) metin ve sarı rgb(223,225,4) zemin yaklaşık 1,82:1. Ana sayfa etiketi, çekmece ve tema penceresinde görüldü. | Sarı dolguda koyu mürekkep kullan. Gri metni koyu yüzeye ayır. |
| Mini oynatıcıda önceki/sonraki yok | 390×844’te gerçek uygulamanın mini oynatıcısında sadece tam ekran açma ve oynat/duraklat var. Önceki ve sonraki tam ekran modunda bulunuyor. | Mobil şeritte yeterli başlık alanı ve dokunma hedefleriyle iki parça geçiş düğmesini ekle. |

## P2 — Görsel düzen ve ayrım

- Neo: açık ana alan ve açık kabuk çok yakın. Ana panelin sınırı tek ve tutarlı olmalı. Kart çerçevesi, sert gölge ve ek çizgi aynı bileşende yarışmamalı.
- Digital Clay: sıcak renk ve yumuşak geometri ayırt ediliyor, ancak ana panel ile yan menü arasında yüzey farkı zayıf. Ayırımı ton ve boşlukla kur.
- Obsidian: masaüstünde ana panelde 1 px sınır ve ayrı panel tonu var. Bu ayrımı koru. Mobilde alt menü ile içerik farklı yüzeyler olarak okunuyor.
- Kinetic: 390 px’de kısayollar tek sütunda dört büyük satır; her satırın alt çizgisine ikon yanında ikinci çizgi ekleniyor. Kimliği başlık ve tipografi taşısın, satır çizgileri ve dikey yük azaltılsın.
- Tema seçici: 320×568’de içerik 1107 px ve görünen alan 542 px. Son iki tema ilk görünümün dışında. Kısa açıklamalar ve daha küçük karşılaştırma örnekleri taramayı kolaylaştırır.
- Gerçek katalog trendi derlemeleri tekil şarkı gibi listeliyor ve YouTube kanal adları sanatçı rafına girebiliyor. Tasarımdan ayrı bir katalog kalitesi sorunu.

## Kapsam sınırları

Ana beş ekranda 180 ölçümün hiçbirinde belge düzeyinde yatay taşma yoktu. Bir iç içerik taşması ve ayrı giriş ekranı taşması tespit edildi. Gerçek cihaz klavyesi, iOS güvenli alanı ve dokunma jestleri fiziksel cihazda sınanmadı. Bu oturum misafir olduğu ve canlı katalogda kullanılabilir albüm bağlantısı bulunmadığı için dolu kullanıcı çalma listesi, dolu kişisel kitaplık ve dolu albüm doğrulanamadı. Oynatma düğmeleri ve durum geçişi gözlendi. Yerel YouTube ses bileşeni eksik olduğundan ses akışının çalıştığı doğrulanmadı. Denetimde uygulama kaynak kodu değiştirilmedi.
