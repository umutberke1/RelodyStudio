# Relody Studio

[English](README.md) | **Türkçe**

Windows için cihaz üstünde stem ayırma ve sesten MIDI'ye dönüştürme.

Relody Studio bir şarkıyı stem'lerine (vokal, davul, bas, diğer) ayırır ve sesi
düzenlenebilir MIDI'ye dönüştürür. Tüm işlemler bilgisayarınızda yapılır; sesleriniz hiçbir
yere yüklenmez.

## Özellikler

- Spleeter (2 veya 4 stem) ve HTDemucs ile stem ayırma; ONNX Runtime üzerinde
  (CPU veya DirectML GPU)
- Spotify'ın Basic Pitch modeliyle sesten MIDI'ye dönüştürme; vokal ve bas stem'lerinde pYIN perde takibiyle inceltme
- Piyano rulosu düzenleyici: notaları düzenleme, nota ve kanal şiddetini ayarlama, şiddeti
  isteğe bağlı olarak ses seviyesinden hesaplama, oynatmayı takip etme, standart MIDI dosyası
  olarak dışa aktarma
- Stem başına seviye, sessize alma ve solo içeren mikser; bölge seçimi ve tempo algılama
- WAV, FLAC ve MP3 olarak dışa aktarma
- İngilizce ve Türkçe arayüz

## Kurulum

[Releases](https://github.com/umutberke1/RelodyStudio/releases) sayfasından en son
`RelodyStudio-Setup-x.y.z.exe` dosyasını indirip çalıştırın. Uygulama güncellemeleri
otomatik olarak denetler.

Ayırma modelleri ilk kullanımda indirilir; Basic Pitch uygulamayla birlikte gelir.

## Kaynaktan derleme

Gereksinimler: Windows 10/11 x64, Node.js (güncel LTS).

```powershell
npm run setup
npm start          # geliştirme modunda çalıştır
npm test           # birim testleri
npm run dist       # NSIS yükleyicisini dist/ klasörüne derle
```

## Gizlilik

Relody Studio'da hesap, analiz veya telemetri yoktur. İnternete yalnızca ayırma modellerini
indirmek (huggingface.co) ve güncellemeleri denetlemek (GitHub Releases) için bağlanır.
Ayrıntılar için [PRIVACY.md](PRIVACY.md) dosyasına bakın.

## Güvenlik

Güvenlik açıklarını lütfen [SECURITY.md](SECURITY.md) dosyasında anlatıldığı şekilde gizli
olarak bildirin.

## Katkıda bulunma

[CONTRIBUTING.md](CONTRIBUTING.md) ve [Davranış Kuralları](CODE_OF_CONDUCT.md) dosyalarına
bakın.

## Lisans

Relody Studio [MIT Lisansı](LICENSE) ile yayımlanır; şu istisnalar geçerlidir:

- `electron/engine/basicPitch.js` ve birlikte gelen Basic Pitch modeli
  (`electron/engine/models/basic-pitch/`) Apache License 2.0 ile lisanslanmıştır,
  Copyright 2022 Spotify AB.
- MP3 kodlayıcı (LAME, `wasm-media-encoders` üzerinden) LGPL 2.0 veya sonrası ile
  lisanslanmıştır.
- Çalışma sırasında indirilen ayırma modelleri kendi lisanslarını korur.
