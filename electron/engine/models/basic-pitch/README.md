# Basic Pitch (ICASSP 2022) modeli

- Kaynak: https://github.com/spotify/basic-pitch, `basic_pitch/saved_models/icassp_2022/nmp.onnx`
- Commit: `fa5997af0a8210982619003269994a1be25eddf3`
- Boyut: 230444 bayt, SHA-256 (base64): `LDwdFEv6Ya0jbpLhacE1NciARpoSoEfU5zRR8sBZoOw=`
- Lisans: Apache License 2.0, Copyright 2022 Spotify AB.

Girdi `[n, 43844, 1]` (22 050 Hz mono, 2 sn pencere). Çıktılar `[n, 172, 88]` nota ve
başlangıç olasılıkları, `[n, 172, 264]` perde konturu.

`electron/engine/basicPitch.js` içindeki nota çözümü, Spotify'ın Apache 2.0 lisanslı
`@spotify/basic-pitch` (`toMidi.ts`) ve `basic_pitch/note_creation.py` kodlarından uyarlanmıştır.
