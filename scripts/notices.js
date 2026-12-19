// resources/licenses/THIRD_PARTY_NOTICES.txt dosyasını üretir: uygulamayla dağıtılan npm paketlerinin
// lisans metinleri, gömülü Basic Pitch modeli, LAME (LGPL) bildirimi ve indirilen ayırma modelleri.
// Paketlemeden önce çalışır (npm run dist). Kullanım: node scripts/notices.js
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const root = path.join(__dirname, "..");
const out = path.join(root, "resources", "licenses", "THIRD_PARTY_NOTICES.txt");
const app = require(path.join(root, "package.json"));
const rule = "=".repeat(78);

const tree = JSON.parse(execSync("npm ls --omit=dev --all --json", { cwd: root, encoding: "utf8" }));
const pkgs = new Map();
(function walk(deps) {
    for (const [name, info] of Object.entries(deps || {})) {
        if (!pkgs.has(name)) pkgs.set(name, info.version);
        walk(info.dependencies);
    }
})(tree.dependencies);

// Lisans dosyası paketle gelmeyenler için bilinen metinler.
const MIT_MICROSOFT = `MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;
const KNOWN = { "onnxruntime-node": MIT_MICROSOFT, "onnxruntime-common": MIT_MICROSOFT };

function licenseText(dir) {
    const file = fs.readdirSync(dir).find(f => /^(licen[sc]e|copying)(\.(md|txt))?$/i.test(f));
    return file ? fs.readFileSync(path.join(dir, file), "utf8").trim() : null;
}

const sections = [];
sections.push(`${app.productName || "Relody Studio"} ${app.version}
Third-party software notices / Üçüncü taraf yazılım bildirimleri

This application includes the components listed below. Each is distributed under
its own license, reproduced here. Electron and Chromium license texts are in the
installation folder (LICENSE.electron.txt, LICENSES.chromium.html).`);

sections.push(`Basic Pitch model (ICASSP 2022) — bundled
Source: https://github.com/spotify/basic-pitch (commit fa5997af0a8210982619003269994a1be25eddf3)
Copyright 2022 Spotify AB. Licensed under the Apache License, Version 2.0 (see Apache-2.0.txt).
The note decoding code in electron/engine/basicPitch.js is adapted from basic_pitch
(Python) and @spotify/basic-pitch (TypeScript), Apache License 2.0.`);

sections.push(`LAME MP3 encoder — bundled as WebAssembly (via wasm-media-encoders)
LAME is licensed under the GNU Library General Public License, version 2 or later
(see LGPL-2.0.txt). Source code: https://lame.sourceforge.io/ and the build used here,
https://github.com/arseneyr/wasm-media-encoders (version 0.7.0).
The encoder is loaded at run time from a separate file:
  resources/app.asar.unpacked/node_modules/wasm-media-encoders/wasm/mp3.wasm
You may replace that file with your own build of LAME compiled for the same interface.`);

sections.push(`DirectML (Microsoft) — bundled with onnxruntime-node
DirectML.dll, dxcompiler.dll and dxil.dll are Microsoft redistributable components shipped in
the onnxruntime-node package and used for graphics-card acceleration on Windows.
See https://github.com/microsoft/DirectML for their license terms.`);

sections.push(`Stem separation models — downloaded on first use, not bundled
- Spleeter (Deezer), MIT License. ONNX exports: csukuangfj/sherpa-onnx-spleeter-2stems,
  Best-Practice/spleeter-4stems-onnx (Hugging Face).
- HTDemucs (Meta AI Research), MIT License. ONNX export: Healthykid/htdemucs-onnx (MIT).
Each model's license applies to its files; see the model pages on huggingface.co.`);

sections.push(`Instrument recordings ("Realistic sound") — downloaded on first use, not bundled
FluidR3 GM soundfont by Frank Wen, MP3 rendering from gleitz/midi-js-soundfonts
(https://github.com/gleitz/midi-js-soundfonts), licensed under Creative Commons
Attribution 3.0 (https://creativecommons.org/licenses/by/3.0/).`);

for (const name of [...pkgs.keys()].sort()) {
    const dir = path.join(root, "node_modules", ...name.split("/"));
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")); } catch { continue; }
    const lic = typeof meta.license === "string" ? meta.license : meta.license?.type || "see text";
    const text = licenseText(dir) || KNOWN[name] || `(No license file in the package. License: ${lic}.)`;
    const repo = typeof meta.repository === "string" ? meta.repository : meta.repository?.url || meta.homepage || "";
    sections.push(`${name} ${meta.version} — ${lic}${repo ? `\n${repo}` : ""}\n\n${text}`);
}

fs.writeFileSync(out, sections.join(`\n\n${rule}\n\n`) + "\n", "utf8");
console.log(`${path.relative(root, out)}: ${pkgs.size} packages`);
