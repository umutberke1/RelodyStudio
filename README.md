# Relody Studio

**English** | [Türkçe](README.tr.md)

On-device stem separation and audio-to-MIDI conversion for Windows.

Relody Studio splits a song into stems (vocals, drums, bass, other) and turns audio into
editable MIDI. All processing happens on your computer; your audio is never uploaded.

## Features

- Stem separation with Spleeter (2 or 4 stems) and HTDemucs, running on ONNX Runtime
  (CPU or DirectML GPU)
- Audio → MIDI with Spotify's Basic Pitch model; vocal and bass stems are refined with pYIN pitch tracking
- Piano roll editor: edit notes, adjust note and channel velocity, optionally derive
  velocity from loudness, follow playback, export standard MIDI files
- Mixer with per-stem volume, mute and solo, region selection and tempo detection
- Export to WAV, FLAC and MP3
- English and Turkish interface

## Installation

Download the latest `RelodyStudio-Setup-x.y.z.exe` from the
[Releases](https://github.com/umutberke1/RelodyStudio/releases) page and run it.
The app checks for updates automatically.

Separation models are downloaded the first time you use them; Basic Pitch ships with the app.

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
