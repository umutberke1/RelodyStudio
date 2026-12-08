# Stem ayırma ve ses → MIDI: yeni uygulama için teknik anlatım

Bu metin, Relody (v1.2.16) içindeki iki özelliği anlatır. Amaç, yalnızca bu özelliklere odaklanan yeni bir uygulama geliştirmektir.

Referans proje: `music-player-app` (yerel, bu depoda yok)

## 1. Genel bakış

Tüm işlem cihazda yapılır, ses hiçbir sunucuya gönderilmez. İnternet yalnızca stem modellerini ilk kez indirmek için gerekir.

```
Ses dosyası
 ├─► Stem ayırma (Spleeter / HTDemucs, ONNX) ─► vokal, davul, bas, diğer
 │                                                ├─► canlı mikser
 │                                                ├─► WAV / MP3 dışa aktarma
 │                                                └─► seçilen stem'ler ─┐
 ├──────────────────────────────────────────────────────────────────────┴─► Basic Pitch ─► notalar
 ├─► MIDI dosyası ─► ayrıştırıcı ─► notalar
 └─► Mikrofon (mırıldanma) ─► YIN perde takibi ─► notalar
                                    notalar ─► piyano rulosu ─► MIDI / WAV / MP3
```

Teknolojiler: düz JavaScript (ES modülleri), Web Audio, Web Worker. Masaüstü için Electron, Android için Capacitor 8.

| Paket | Sürüm | Görev |
|---|---|---|
| `onnxruntime-web` | 1.31.1 | Stem modelleri (WASM / WebGPU) |
| `onnxruntime-android` | 1.24.3 | Android'de yerel çıkarım |
| `@spotify/basic-pitch` | 1.0.1 | Ses → nota |
| `@tensorflow/tfjs` | 3.21.0 | Basic Pitch çalışma zamanı |
| `libflacjs` | 5.6.0 | Stem'leri FLAC olarak saklama |
| `lamejs` | ^1.2.1 | MP3 kodlama |

## 2. Stem ayırma

### 2.1 Modeller

| Model | Çıktı | İlk indirme | Özellik |
|---|---|---|---|
| Spleeter 2 stem | vokal, eşlik | ~79 MB | Hızlı, az bellek |
| Spleeter 4 stem (FP16) | vokal, davul, bas, diğer | ~79 MB | Hızlı, varsayılan seçenek |
| HTDemucs (FP16 ağırlık) | davul, bas, diğer, vokal | ~91 MB | Daha kaliteli, daha ağır |

- Modeller Hugging Face'ten, **belirli bir commit'e sabitlenmiş** adreslerden iner. Boyut ve SHA-256 doğrulanır, 30 saniye veri gelmezse indirme iptal edilir. Dosyalar Cache API'de saklanır. Adresler ve özetler: `stemModels.js`.
- Spleeter FP16 çıktısında NaN oluşursa otomatik olarak FP32 kopyaya geçilir.

### 2.2 Ayırma modları

- **2:** vokal + eşlik. HTDemucs seçiliyse eşlik = davul + bas + diğer.
- **3:** vokal, davul, enstrümanlar (bas + diğer).
- **4:** vokal, davul, bas, diğer.
- **Özel:** kullanıcı 2–4 stem seçer, seçilmeyenler "kalan" adlı tek parçada toplanır.

### 2.3 İşlem hattı

1. Ses `decodeAudioData` ile çözülür, en fazla 2 kanal alınır. Sınır **12 dakika** (bellek için).
2. 44100 Hz'e doğrusal yeniden örnekleme (mono ise iki kanal aynı).
3. Model çalışır (aşağıda).
4. Çıktılar kaynak örnekleme hızına geri çevrilir, seçilen moda göre birleştirilir.
5. FLAC olarak kaydedilir.

**Spleeter (spektrogram maskeleme)**
- STFT: FFT 4096, atlama 1024, periyodik Hann.
- Modele yalnızca ilk 1024 frekans kutusunun genlikleri verilir. Tensor şekli `[2, split, 512, 1024]`.
- Her stem için ayrı model çalışır. Tahminlerin kareleri oranlanarak yumuşak maske üretilir.
- 1024 üstü kutulara, o karenin ortalama maskesi uygulanır.
- Maske karmaşık spektruma uygulanır, ağırlıklı overlap-add ile ters STFT yapılır.
- Parçalama: 17,5 sn çekirdek + her yanda 3 sn bağlam (18 sn üçüncü bir model bloğuna taşıyordu).

**HTDemucs (dalga formu + spektrum)**
- Segment 343980 örnek (7,8 sn), %25 örtüşme, doğrusal çapraz geçiş.
- Girdiler: `mix [1, 2, 343980]` ve `mag [1, 4, 2048, 336]` (sol gerçek, sol sanal, sağ gerçek, sağ sanal).
- STFT: yansıtmalı dolgu, kare başlangıcı `frame*1024 - 1536`, `1/√4096` ölçek.
- Çıktılar: `xt` (zaman alanı) ve `xs` (spektrum). Sonuç = `xt + iSTFT(xs)`.
- Ters dönüşüm ölçeği `√4096 / 1.5`.
- WASM'da `graphOptimizationLevel: "disabled"`, bellek arenası ve desen optimizasyonu kapalı.
- Bellek yetmezse kullanıcıya Spleeter'a geçmesi söylenir.

### 2.4 Çalışma ortamı ve performans

- Her şey Web Worker'da çalışır, ilerleme mesajla bildirilir.
- Yedek zinciri: **Android yerel ONNX → WASM** veya **WebGPU (yalnızca masaüstü) → WASM**.
- WASM: SIMD açık, 2 iş parçacığı.
- Parçalar arasında `MessageChannel` ile cihaza nefes aldırılır (ısınma).
- İş bitince worker **sonlandırılır**; yüklü modeller yüzlerce MB tutar.
- İptal `AbortSignal` ile yapılır, worker öldürülür.

### 2.5 Android arka plan işleme

- `StemProcessingService` bir ön plan servisidir (Android 15+: `mediaProcessing`, öncesi: `dataSync`). WakeLock tutar, bildirimde ilerleme ve iptal düğmesi gösterir.
- Servis **gizli bir WebView** açar ve aynı JavaScript hattını (`stemBackground.js`) orada çalıştırır.
- `NativeStemEngine`, `ArrayBuffer` mesaj köprüsüyle yerel ONNX Runtime sunar.
  - Paket başlığı: `[istek id: int32][komut veya durum: int32]` (little-endian).
  - Komutlar: 1 aç, 2 model parçası ekle (4 MB), 3 yükle, 4 HTDemucs çalıştır, 5 kapat, 6 Spleeter çalıştır.
  - Yuvalar: 0 HTDemucs, 1–4 Spleeter 4, 5–6 Spleeter 2.
  - Java heap 256 MB altındaysa köprü kurulmaz, WASM kullanılır. Manifestte `largeHeap="true"` var.
- Model özetleri hem JS'te hem Java'da tutulur. **Model değişirse ikisi birlikte güncellenmeli.**

### 2.6 Saklama, miksleme, dışa aktarma

- Her stem **24 bit FLAC** (seviye 5) olarak IndexedDB'de saklanır. Tepe 1'i aşarsa `scale` ile bölünür ve çalarken geri çarpılır.
- Açılış hızlı olsun diye önce ilk 5 saniye çözülüp çalınır, sonra tamamı yüklenir.
- Mikser: stem başına seviye, dokununca sustur, basılı tutunca solo. Kazançlar şarkıyla birlikte kaydedilir. Canlı miks Signalsmith Stretch AudioWorklet düğümünde yapılır.
- Dışa aktarma: seçilen stem'ler 24 bit WAV veya MP3.

## 3. Ses → MIDI dönüştürme (Melodi Stüdyosu)

### 3.1 Kaynaklar

- Cihazdan ses dosyası.
- Kitaplıktaki şarkı: bütün olarak veya seçilen stem'ler. Stem yoksa önce 4 stem ayırma önerilir.
- Davul stem'i varsayılan olarak **işaretsizdir** (perde algılama davulda anlamsız sonuç verir).
- MIDI dosyası (analiz yok, doğrudan okunur).
- Mikrofon.

### 3.2 Basic Pitch hattı (`studioImportWorker.js`)

1. Girdi **mono, 22050 Hz**. Dosyada en enerjik kanal seçilir; stem'ler mono'ya karıştırılır.
2. Tepe 0,85'e normalize edilir. Tepe çok düşükse boş sonuç döner.
3. 20 sn'lik bloklar, her yanda 1 sn dolgu.
4. Bloklar birden çok worker'a dağıtılır: `min(blok, çekirdek/2, bellek > 4 GB ? 6 : 2)`.
5. TensorFlow.js **CPU** arka ucu, model uygulamayla birlikte gelir (`src/vendor/basic-pitch`).
6. `outputToNotesPoly` (kütüphane varsayılanları) ile çoksesli notalar çıkarılır.
7. `joinHeldNotes`: vuruşların böldüğü uzun notalar birleştirilir. Koşullar: boşluk ≤ 7 kare, arada kare olasılığı > 0,3 ve güçlü yeni atak yok (onset < 0,85).
8. Blok sınırında kesilen notalar birleştirilir, 35 ms'den kısalar atılır.

Nota biçimi: `{ pitch, time, duration, strength, instrument, takeId }`

Her kaynak ayrı bir "take" olur ve ayrı seçilip farklı enstrümana atanabilir. Stem'den gelen bas → bas sesi, diğer → gitar sesi; kalanlar seçili enstrümanı alır.

### 3.3 Tempo algılama (`tempoDetection.js`)

1. 256 örneklik dilimlerde bas (160 Hz alçak geçiren) ve tiz enerjisindeki artışlardan onset zarfı çıkarılır.
2. 60–200 BPM arasında otokorelasyon; 100 BPM çevresi hafifçe tercih edilir (yarı/çift tempo ayrımı).
3. Sonuç ±1,5 BPM içinde 0,05 adımla inceltilir, tam sayıya yuvarlanır.
4. İlk vuruşun yeri bulunur; proje BPM'i ayarlanır ve notalar ızgaraya hizalanır.

Düzenli nabız yoksa `null` döner ve mevcut BPM korunur.

### 3.4 Mırıldanarak nota girişi

- Perde: YIN (65–1000 Hz, eşik 0,15, ~12 kHz'e seyreltilmiş), `karaokePitch.js`.
- Nota izleyici: mikrofon eşiği (gate), kararlılık süresi, gam ve ton (kromatik / majör / minör).
- Ham kareler `[zaman, frekans, tepe, enstrüman]` saklanır; ayarlar değişince **yeniden kayıt olmadan** tekrar algılanır.
- İsteğe bağlı canlı enstrüman monitörü.
- "Sesim" modu: mikrofon nota yerine ses katmanı olarak kaydedilir. WAV/MP3'e karışır, MIDI'ye girmez.

## 4. MIDI işlemleri

### 4.1 Zaman modeli (önemli)

Notalar **120 BPM'e göre "model saniyesi"** olarak tutulur: 1 vuruş = 0,5.

- Çalma süresi = `time × 120 / bpm`
- İçe aktarmada gerçek saniye `× bpm / 120` ile model zamanına çevrilir.

Böylece tempo değişince notalar ve geri alma geçmişi değişmez.

### 4.2 Piyano rulosu (`pianoRoll.js`)

- 128 perde; araçlar: seç, çiz, sil, kaydır.
- Kutuyla ve Shift ile çoklu seçim, taşıma, uzatma, kopyalama, yarım ses kaydırma.
- Velocity, quantize, snap ızgarası, yakınlaştırma / sığdırma.
- 60 adım geri al / yinele, klavye kısayolları (Ctrl+A/Z/Y/D, Delete, oklar, Insert).
- Ayrıca: transpoze, BPM (40–240), metronom, döngü, oynatma çizgisi, demo melodi.

### 4.3 Sentez (`voiceInstrumentAudio.js`)

- Ses örneği kullanılmaz, her şey Web Audio ile üretilir.
- 4 aile, 14 varyant: piyano (5), gitar (3, Karplus-Strong tel modeli), bas (3), synth (3).
- Her varyantın bir General MIDI program numarası vardır.

### 4.4 MIDI okuma (`decodeMidi`)

- Standard MIDI File; running status, tempo haritası ve SMPTE zamanlaması desteklenir.
- Her iz + kanal çifti ayrı take olur.
- **Kanal 10 (davul) atlanır.** Program numarası en yakın varyanta veya aileye eşlenir.
- Proje BPM'i ilk tempo olayından alınır (40–240). Sonraki tempo değişimleri nota sürelerine yansır.
- Kontrol değişimleri, sustain pedalı ve pitch bend yok sayılır.

### 4.5 MIDI yazma (`encodeMelodyMidi`)

- **Format 0**, 480 PPQ, tek tempo.
- Enstrüman başına bir kanal ve program change; kanal 10 boş bırakılır.
- Velocity = `strength × 110`, dokunuş duyarlılığı kapalıysa 88.
- Aynı kanalda üst üste binen aynı perde için note-on/off sayacı tutulur.

### 4.6 Ses dışa aktarma ve taslak

- WAV (16 bit) ve MP3: `OfflineAudioContext` ile 44100 Hz mono render.
- Nota taslağı `localStorage`'da, ses katmanları IndexedDB'de saklanır.

## 5. Kod haritası ve taşınabilirlik

| Dosya | İçerik | Taşıma |
|---|---|---|
| `src/js/stems/stemWorker.js` | FFT, STFT, iki model hattı | Olduğu gibi |
| `src/js/stems/stemModels.js` | Model listesi, indirme, doğrulama | Olduğu gibi |
| `src/js/stems/stemRunner.js` | Worker yönetimi, yerel köprü | Olduğu gibi |
| `src/js/stems/stemStorage.js` | FLAC kodlama / çözme | Olduğu gibi |
| `src/js/stems/stemManager.js` | Arayüz, mikser, dışa aktarma, `encodeWav` | Yeniden yazılmalı, `encodeWav` ve kaydetme alınabilir |
| `src/js/stems/stemBackground.js` | Android arka plan işi | DB çağrıları uyarlanmalı |
| `src/js/studio/studioImportWorker.js`, `heldNotes.js` | Ses → nota | Olduğu gibi |
| `src/js/audio/tempoDetection.js` | Tempo | Olduğu gibi |
| `src/js/studio/voiceInstrumentAudio.js` | Nota izleyici, sentez, MIDI okuma/yazma | Olduğu gibi (`karaokePitch.js` ile) |
| `src/js/studio/pianoRoll.js` | Düzenleyici | `studio-*` DOM kimliklerine ve CSS'e bağlı |
| `src/js/studio/voiceInstrument.js` | Stüdyo denetleyicisi | Arayüze sıkı bağlı, yeniden yazılmalı |
| `src/js/export/mp3Export.js`, `mp3ExportWorker.js` | MP3 | Olduğu gibi (lamejs yolu kontrol edilmeli) |
| `android/.../NativeStemEngine.java`, `StemProcessingService.java` | Yerel çıkarım, servis | Paket adı ve metinler değişmeli |
| `scripts/build-basic-pitch.cjs` | Basic Pitch paketleme | Olduğu gibi |

Derleme: `package.json` içindeki `build` betiği ONNX Runtime ve libflac dosyalarını `www/ort` ve `www/flac` altına kopyalar. Worker'lardaki göreli yollar bu düzene bağlıdır.

İlgili testler: `scripts/tests/test-stem-*.cjs`, `test-live-stem-mix.cjs`.

## 6. Yeni uygulama için öneriler

**Korunması gerekenler**
- Cihaz üstü işleme, sabitlenmiş ve doğrulanan model indirme.
- Yedek zinciri (yerel / WebGPU → WASM) ve iş sonunda worker'ı kapatma.
- 120 BPM model zamanı.

**Geliştirilebilecek sınırlar**
- Davul için nota çıkarımı yok; ayrı bir davul transkripsiyonu eklenebilir.
- Pitch bend, sustain pedalı ve tempo haritası korunmuyor.
- Yeniden örnekleme doğrusal; kaliteli bir yeniden örnekleyici daha iyi olur.
- MIDI dışa aktarma tek izli; Format 1 (enstrüman veya stem başına iz) DAW'larda daha kullanışlı.
- Basic Pitch eşikleri kullanıcıya açılabilir (hassasiyet, en kısa nota).
- Stem → MIDI tek akış hâline getirilebilir: ayır, seç, çok izli MIDI indir.

**Lisans:** Yayınlamadan önce model ve kütüphane lisanslarını kaynağından doğrulayın (`lamejs` LGPL'dir).

## 7. Yeni oturum için başlangıç isteği

> `HANDOFF-stems-midi.md` dosyasını oku. Yalnızca stem ayırma, ses → MIDI dönüştürme ve MIDI düzenleme odaklı yeni bir uygulama geliştirmek istiyorum. Referans proje `music-player-app` (yerel), onu değiştirme. Önce hedef platformu ve ekranları benimle netleştir, sonra plan çıkar.
