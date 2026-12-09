# Relody Studio

On-device stem separation and audio-to-MIDI conversion for Windows.
Cihaz üstünde stem ayırma ve sesten MIDI'ye dönüştürme.

Relody Studio splits a song into stems (vocals, drums, bass, other) and turns audio into
editable MIDI. All processing happens on your computer; your audio is never uploaded.

## Features

- Stem separation with Spleeter and HTDemucs (ONNX Runtime, CPU or DirectML GPU)
- Audio → MIDI with Spotify's Basic Pitch model, piano roll editing and MIDI export
- Mixer, region selection, tempo detection
- Export to WAV, FLAC and MP3
- English and Turkish interface

## Building from source

Requirements: Windows 10/11 x64, Node.js (current LTS).

```powershell
npm run setup
npm start          # run in development
npm test           # unit tests
npm run dist       # build the NSIS installer into dist/
```

## Privacy

Relody Studio has no accounts, analytics or telemetry. It connects to the internet only to
download separation models (huggingface.co) and to check for updates (GitHub Releases).
See [PRIVACY.md](PRIVACY.md).

## Security

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

Relody Studio is released under the [MIT License](LICENSE), with these exceptions:

- `electron/engine/basicPitch.js` and the bundled Basic Pitch model
  (`electron/engine/models/basic-pitch/`) are licensed under the Apache License 2.0,
  Copyright 2022 Spotify AB.
- The MP3 encoder (LAME, via `wasm-media-encoders`) is licensed under the LGPL 2.0 or later.
- Separation models downloaded at run time keep their own licenses.

Full third-party notices: [resources/licenses/THIRD_PARTY_NOTICES.txt](resources/licenses/THIRD_PARTY_NOTICES.txt).

## Disclaimer

Relody Studio is provided "as is", without warranty of any kind (see [LICENSE](LICENSE)).
You are responsible for making sure you have the right to process, separate, convert and
share the audio you use with it. Separating or transcribing a recording does not give you
any rights to that recording or to the underlying composition.

"Spotify", "Basic Pitch", "Deezer", "Spleeter", "Meta" and other names are trademarks of
their respective owners. Relody Studio is an independent project and is not affiliated with
or endorsed by them.
