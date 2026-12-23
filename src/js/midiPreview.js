// MIDI önizleme: notalar Web Audio ile basit bir sentezle (ya da "Gerçekçi ses" açıkken kayıtlarla)
// çalınır, istenirse orijinal ses altta.
// Notalar ileriye dönük küçük bir pencerede zamanlanır; binlerce osilatör baştan kurulmaz.
import { isRealistic, loadSamples, hasSamples, sample, reportSampleError } from "./soundfont.js";

// Ana iş parçacığı kısa süre meşgul kalsa da (çizim, çöp toplama) notalar zamanında kurulsun diye geniş pencere.
const LOOKAHEAD = 0.6;
const TICK_MS = 60;
// Velocity → genlik: synth/DAW'ların yaygın (v/127)² eğrisi (≈ 40 dB aralık). Dönüştürücü velocity'yi
// bu eğrinin tersiyle seviyeden hesaplar (electron/engine/velocity.js); önizlemede dinamik kaynaktaki gibi duyulur.
// 112 (dönüştürücünün tipik yüksek notası) eski eğrideki ses düzeyine yakın kalsın diye 1,1 kat.
const velocityGain = v => Math.min(1.25, 1.1 * (v / 127) ** 2);
// İz başına tını: bas alçak geçiren testere, vokal sinüs, diğerleri üçgen.
const TIMBRE = {
    bass: { type: "sawtooth", cutoff: 900, level: 0.22 },
    vocals: { type: "sine", cutoff: 0, level: 0.3 },
    default: { type: "triangle", cutoff: 0, level: 0.24 }
};
// Seçilebilir enstrümanlar. Ses: katmanlar (osilatör tipi, harmonik çarpanı m, seviye g, detune cents, pan, kendi sönmesi d),
// zarf (attack sn, sustain oranı, tau = sönme zaman sabiti sn, release sn). İsteğe bağlı: süzgeç (cutoff Hz, filter tipi, q,
// fenv = başlangıçta cutoff çarpanı, fenvT = kapanma süresi), drive (doygunluk), pitch (başlangıç perde kayması {st, t}),
// noise (tokmak/nefes/pena gürültüsü {g, cut, d, type}), trem (tremolo {rate, depth}), vibrato (Hz), reverb (yankı gönderimi).
// sustain 0 ise nota vurmalı çalgı gibi kendiliğinden söner.
// Üretici bilgisi: family (gruplama ve parçaya uygunluk), gm (General MIDI programı, dışa aktarmada electron/midi.js ile aynı),
// sus (sürdürülen ses: ifade/vibrato uygun), bend (perde kaydırma uygun), center (akor çalarken ses yüksekliği), shift (melodi oktav kayması).
const pluck = (g, cut = 2500, d = 0.02) => ({ g, cut, d, type: "bandpass" });
const breath = (g, cut = 4000) => ({ g, cut, d: 0.08, type: "bandpass" });
export const INSTRUMENTS = {
    // Tuşlular
    piano: { family: "keys", gm: 0, level: 0.3, layers: [{ type: "triangle", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.35 }, { type: "sine", m: 3, g: 0.12, d: 0.4 }, { type: "sine", m: 5, g: 0.04, d: 0.1 }], attack: 0.004, sustain: 0, tau: 0.9, release: 0.14, cutoff: 2600, fenv: 2.2, fenvT: 0.35, noise: pluck(0.08, 3500, 0.012), reverb: 0.2 },
    brightpiano: { family: "keys", gm: 1, level: 0.27, layers: [{ type: "sawtooth", m: 1, g: 0.5 }, { type: "triangle", m: 1, g: 0.8 }, { type: "sine", m: 2, g: 0.4 }, { type: "sine", m: 4, g: 0.1, d: 0.2 }], attack: 0.003, sustain: 0, tau: 0.8, release: 0.12, cutoff: 4200, fenv: 1.8, fenvT: 0.3, noise: pluck(0.1, 5000, 0.01), reverb: 0.18 },
    epiano: { family: "keys", gm: 4, level: 0.3, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.4, cents: 4 }, { type: "sine", m: 7, g: 0.08, d: 0.08 }], attack: 0.004, sustain: 0, tau: 1, release: 0.18, trem: { rate: 4.2, depth: 0.18 }, reverb: 0.22 },
    fmpiano: { family: "keys", gm: 5, level: 0.27, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.3, pan: -0.2 }, { type: "sine", m: 14, g: 0.12, d: 0.05, pan: 0.2 }, { type: "sine", m: 1, g: 0.5, cents: 7 }], attack: 0.003, sustain: 0, tau: 1.1, release: 0.2, reverb: 0.25 },
    clav: { family: "keys", gm: 7, level: 0.2, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "square", m: 2, g: 0.3 }], attack: 0.002, sustain: 0, tau: 0.35, release: 0.05, cutoff: 1800, q: 4, fenv: 3, fenvT: 0.05, reverb: 0.08 },
    harpsichord: { family: "keys", gm: 6, level: 0.18, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "sawtooth", m: 2, g: 0.5, cents: 3 }], attack: 0.002, sustain: 0, tau: 0.9, release: 0.15, cutoff: 4000, noise: pluck(0.12, 6000, 0.008), reverb: 0.25 },
    organ: { family: "keys", gm: 16, sus: true, level: 0.15, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.5 }, { type: "sine", m: 4, g: 0.25 }, { type: "sine", m: 0.5, g: 0.5 }], attack: 0.012, sustain: 1, tau: 0.05, release: 0.04, reverb: 0.15 },
    rockorgan: { family: "keys", gm: 18, sus: true, level: 0.13, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.7 }, { type: "sine", m: 3, g: 0.5 }, { type: "sine", m: 4, g: 0.3 }, { type: "sine", m: 0.5, g: 0.6 }], attack: 0.008, sustain: 1, tau: 0.05, release: 0.05, drive: 2.5, trem: { rate: 6.4, depth: 0.22 }, reverb: 0.15 },
    churchorgan: { family: "keys", gm: 19, sus: true, level: 0.12, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.8 }, { type: "sine", m: 4, g: 0.5 }, { type: "sine", m: 8, g: 0.25 }, { type: "sine", m: 0.5, g: 0.7 }, { type: "triangle", m: 3, g: 0.2 }], attack: 0.07, sustain: 1, tau: 0.1, release: 0.4, reverb: 0.55 },
    accordion: { family: "keys", gm: 21, sus: true, level: 0.11, layers: [{ type: "sawtooth", m: 1, g: 1, cents: -7, pan: -0.25 }, { type: "sawtooth", m: 1, g: 1, cents: 7, pan: 0.25 }, { type: "square", m: 0.5, g: 0.3 }], attack: 0.04, sustain: 0.95, tau: 0.2, release: 0.08, cutoff: 2200, trem: { rate: 5.5, depth: 0.1 }, reverb: 0.15 },
    // Vurmalı perdeli
    bell: { family: "mallets", gm: 14, center: 72, shift: 12, level: 0.24, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 3, g: 0.3 }, { type: "sine", m: 5.4, g: 0.15, d: 0.3 }], attack: 0.002, sustain: 0, tau: 0.6, release: 0.25, reverb: 0.3 },
    celesta: { family: "mallets", gm: 8, center: 74, shift: 12, level: 0.24, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 4, g: 0.2, d: 0.25 }, { type: "sine", m: 2, g: 0.15 }], attack: 0.002, sustain: 0, tau: 0.55, release: 0.25, reverb: 0.35 },
    musicbox: { family: "mallets", gm: 10, center: 76, shift: 12, level: 0.24, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 3, g: 0.25, d: 0.2 }, { type: "sine", m: 6.8, g: 0.08, d: 0.05 }], attack: 0.001, sustain: 0, tau: 0.9, release: 0.3, reverb: 0.4 },
    vibes: { family: "mallets", gm: 11, center: 68, level: 0.25, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 4, g: 0.3, d: 0.15 }, { type: "sine", m: 10, g: 0.05, d: 0.03 }], attack: 0.002, sustain: 0, tau: 1.4, release: 0.4, trem: { rate: 5, depth: 0.3 }, reverb: 0.3 },
    marimba: { family: "mallets", gm: 12, center: 66, level: 0.3, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 4, g: 0.25, d: 0.03 }, { type: "sine", m: 10, g: 0.08, d: 0.01 }], attack: 0.002, sustain: 0, tau: 0.32, release: 0.1, noise: pluck(0.05, 2000, 0.006), reverb: 0.2 },
    kalimba: { family: "mallets", gm: 108, center: 70, level: 0.28, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 5.9, g: 0.18, d: 0.04 }, { type: "triangle", m: 2, g: 0.1, d: 0.1 }], attack: 0.002, sustain: 0, tau: 0.55, release: 0.2, reverb: 0.3 },
    steeldrum: { family: "mallets", gm: 114, center: 70, level: 0.24, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.5, d: 0.3 }, { type: "sine", m: 3, g: 0.3, cents: 12, d: 0.15 }, { type: "sine", m: 4.2, g: 0.1, d: 0.06 }], attack: 0.004, sustain: 0, tau: 0.6, release: 0.2, pitch: { st: 0.4, t: 0.04 }, reverb: 0.25 },
    // Gitarlar ve telliler
    guitar: { family: "guitar", gm: 25, sus: true, center: 58, level: 0.2, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "triangle", m: 2, g: 0.3 }], attack: 0.002, sustain: 0, tau: 0.7, release: 0.1, cutoff: 2000, fenv: 2, fenvT: 0.15, noise: pluck(0.12, 3000, 0.01), reverb: 0.18 },
    nylon: { family: "guitar", gm: 24, sus: true, center: 58, level: 0.26, layers: [{ type: "triangle", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.3 }, { type: "sawtooth", m: 1, g: 0.15, d: 0.15 }], attack: 0.003, sustain: 0, tau: 0.8, release: 0.15, cutoff: 1800, noise: pluck(0.08, 2200, 0.012), reverb: 0.22 },
    electric: { family: "guitar", gm: 27, sus: true, center: 60, level: 0.17, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "square", m: 1, g: 0.3, cents: 5 }], attack: 0.002, sustain: 0.2, tau: 1.2, release: 0.12, cutoff: 1500, q: 2, fenv: 1.8, fenvT: 0.2, reverb: 0.22 },
    muted: { family: "guitar", gm: 28, center: 58, level: 0.22, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "triangle", m: 2, g: 0.2 }], attack: 0.002, sustain: 0, tau: 0.12, release: 0.04, cutoff: 900, q: 1.5, reverb: 0.1 },
    overdrive: { family: "guitar", gm: 29, sus: true, center: 56, level: 0.09, layers: [{ type: "sawtooth", m: 1, g: 1, cents: -6, pan: -0.3 }, { type: "sawtooth", m: 1, g: 1, cents: 6, pan: 0.3 }, { type: "square", m: 0.5, g: 0.3 }], attack: 0.003, sustain: 0.7, tau: 0.6, release: 0.1, cutoff: 2300, drive: 4, reverb: 0.15 },
    distortion: { family: "guitar", gm: 30, sus: true, center: 52, level: 0.07, layers: [{ type: "sawtooth", m: 1, g: 1, cents: -8, pan: -0.45 }, { type: "sawtooth", m: 1, g: 1, cents: 8, pan: 0.45 }, { type: "sawtooth", m: 0.5, g: 0.5 }], attack: 0.002, sustain: 0.85, tau: 0.5, release: 0.08, cutoff: 3000, q: 1.2, drive: 9, reverb: 0.12 },
    harp: { family: "guitar", gm: 46, center: 64, level: 0.26, layers: [{ type: "triangle", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.4, d: 0.2 }, { type: "sine", m: 3, g: 0.1, d: 0.08 }], attack: 0.002, sustain: 0, tau: 1.2, release: 0.4, noise: pluck(0.05, 2500, 0.01), reverb: 0.4 },
    banjo: { family: "guitar", gm: 105, center: 62, level: 0.17, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "square", m: 1, g: 0.4, cents: 4 }], attack: 0.001, sustain: 0, tau: 0.3, release: 0.08, cutoff: 3600, q: 2, noise: pluck(0.15, 4000, 0.006), reverb: 0.15 },
    // Yaylılar ve koro
    strings: { family: "strings", gm: 48, sus: true, level: 0.11, layers: [{ type: "sawtooth", m: 1, g: 1, cents: -8, pan: -0.4 }, { type: "sawtooth", m: 1, g: 1, cents: 8, pan: 0.4 }, { type: "sawtooth", m: 2, g: 0.2 }], attack: 0.14, sustain: 1, tau: 0.1, release: 0.3, cutoff: 2400, reverb: 0.4 },
    pizzicato: { family: "strings", gm: 45, level: 0.24, layers: [{ type: "triangle", m: 1, g: 1 }, { type: "sawtooth", m: 1, g: 0.4, d: 0.05 }], attack: 0.003, sustain: 0, tau: 0.25, release: 0.15, cutoff: 1800, reverb: 0.35 },
    violin: { family: "strings", gm: 40, sus: true, level: 0.13, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "sawtooth", m: 1, g: 0.4, cents: 5 }], attack: 0.06, sustain: 1, tau: 0.1, release: 0.2, cutoff: 3500, q: 1.5, vibrato: 5.5, reverb: 0.35 },
    cello: { family: "strings", gm: 42, sus: true, center: 52, shift: -12, level: 0.15, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "sawtooth", m: 1, g: 0.5, cents: 4 }], attack: 0.08, sustain: 1, tau: 0.1, release: 0.25, cutoff: 1500, vibrato: 5, reverb: 0.35 },
    choir: { family: "strings", gm: 52, sus: true, level: 0.18, layers: [{ type: "sine", m: 1, g: 1, cents: -6, pan: -0.35 }, { type: "sine", m: 1, g: 1, cents: 6, pan: 0.35 }, { type: "triangle", m: 2, g: 0.3 }, { type: "sine", m: 3, g: 0.12 }], attack: 0.25, sustain: 1, tau: 0.2, release: 0.4, cutoff: 2000, vibrato: 5, reverb: 0.5 },
    // Bakır üflemeliler
    brass: { family: "brass", gm: 61, sus: true, center: 60, level: 0.12, layers: [{ type: "sawtooth", m: 1, g: 1, cents: -6, pan: -0.3 }, { type: "sawtooth", m: 1, g: 1, cents: 6, pan: 0.3 }], attack: 0.04, sustain: 0.85, tau: 0.2, release: 0.12, cutoff: 1400, fenv: 2.4, fenvT: 0.12, reverb: 0.25 },
    trumpet: { family: "brass", gm: 56, sus: true, level: 0.14, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "square", m: 1, g: 0.25 }], attack: 0.03, sustain: 0.9, tau: 0.15, release: 0.08, cutoff: 2000, fenv: 2, fenvT: 0.08, vibrato: 5.5, reverb: 0.25 },
    trombone: { family: "brass", gm: 57, sus: true, center: 54, shift: -12, level: 0.15, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "triangle", m: 1, g: 0.4 }], attack: 0.05, sustain: 0.9, tau: 0.2, release: 0.1, cutoff: 1100, fenv: 1.8, fenvT: 0.1, reverb: 0.25 },
    horn: { family: "brass", gm: 60, sus: true, center: 56, level: 0.2, layers: [{ type: "triangle", m: 1, g: 1 }, { type: "sawtooth", m: 1, g: 0.3 }], attack: 0.08, sustain: 1, tau: 0.2, release: 0.2, cutoff: 900, reverb: 0.4 },
    synthbrass: { family: "brass", gm: 62, sus: true, center: 60, level: 0.11, layers: [{ type: "sawtooth", m: 1, g: 1, cents: -7, pan: -0.4 }, { type: "sawtooth", m: 1, g: 1, cents: 7, pan: 0.4 }], attack: 0.02, sustain: 0.8, tau: 0.25, release: 0.1, cutoff: 1100, fenv: 3.2, fenvT: 0.15, reverb: 0.2 },
    // Tahta üflemeliler
    sax: { family: "winds", gm: 65, sus: true, level: 0.15, layers: [{ type: "square", m: 1, g: 0.6 }, { type: "sawtooth", m: 1, g: 0.5 }], attack: 0.03, sustain: 0.9, tau: 0.2, release: 0.08, cutoff: 1800, q: 2, vibrato: 5, noise: breath(0.05, 3000), reverb: 0.25 },
    flute: { family: "winds", gm: 73, sus: true, level: 0.3, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.1 }], attack: 0.07, sustain: 1, tau: 0.1, release: 0.1, vibrato: 7, noise: breath(0.12, 5000), reverb: 0.3 },
    clarinet: { family: "winds", gm: 71, sus: true, level: 0.17, layers: [{ type: "square", m: 1, g: 1 }, { type: "sine", m: 1, g: 0.4 }], attack: 0.04, sustain: 0.95, tau: 0.2, release: 0.08, cutoff: 1600, reverb: 0.25 },
    oboe: { family: "winds", gm: 68, sus: true, level: 0.14, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "square", m: 2, g: 0.3 }], attack: 0.03, sustain: 0.95, tau: 0.2, release: 0.08, cutoff: 2500, q: 3, vibrato: 5.5, reverb: 0.25 },
    panflute: { family: "winds", gm: 75, sus: true, level: 0.3, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.05 }], attack: 0.06, sustain: 0.9, tau: 0.2, release: 0.15, noise: breath(0.2, 3000), reverb: 0.4 },
    // Sentezleyiciler
    lead: { family: "synth", gm: 80, sus: true, level: 0.12, layers: [{ type: "square", m: 1, g: 1 }, { type: "sawtooth", m: 1, g: 0.7, cents: 7 }], attack: 0.01, sustain: 0.8, tau: 0.2, release: 0.07, cutoff: 3200, reverb: 0.2 },
    sawlead: { family: "synth", gm: 81, sus: true, level: 0.1, layers: [{ type: "sawtooth", m: 1, g: 1, cents: -10, pan: -0.3 }, { type: "sawtooth", m: 1, g: 1, cents: 10, pan: 0.3 }, { type: "sawtooth", m: 2, g: 0.25 }], attack: 0.006, sustain: 0.85, tau: 0.25, release: 0.1, cutoff: 3500, fenv: 1.6, fenvT: 0.2, reverb: 0.25 },
    pluck: { family: "synth", gm: 84, level: 0.17, layers: [{ type: "sawtooth", m: 1, g: 1, pan: -0.2 }, { type: "sawtooth", m: 1, g: 0.8, cents: 9, pan: 0.2 }], attack: 0.002, sustain: 0, tau: 0.35, release: 0.15, cutoff: 900, fenv: 5, fenvT: 0.07, reverb: 0.35 },
    supersaw: { family: "synth", gm: 81, sus: true, level: 0.055, layers: [-18, -9, 0, 9, 18].map((cents, i) => ({ type: "sawtooth", m: 1, g: 1, cents, pan: (i - 2) * 0.35 })), attack: 0.01, sustain: 0.9, tau: 0.3, release: 0.2, cutoff: 5000, reverb: 0.35 },
    chiplead: { family: "synth", gm: 80, sus: true, level: 0.1, layers: [{ type: "square", m: 1, g: 1 }], attack: 0.002, sustain: 0.9, tau: 0.1, release: 0.02, vibrato: 6, reverb: 0.1 },
    // Pedler (dolgu)
    pad: { family: "pad", gm: 89, sus: true, center: 60, level: 0.09, layers: [{ type: "sawtooth", m: 1, g: 1, cents: -10, pan: -0.5 }, { type: "sawtooth", m: 1, g: 1, cents: 10, pan: 0.5 }, { type: "triangle", m: 0.5, g: 0.5 }], attack: 0.6, sustain: 1, tau: 0.3, release: 1.2, cutoff: 1200, q: 0.5, reverb: 0.5 },
    airpad: { family: "pad", gm: 91, sus: true, center: 64, level: 0.16, layers: [{ type: "sine", m: 1, g: 1, pan: -0.3 }, { type: "sine", m: 2, g: 0.3, cents: 6, pan: 0.3 }, { type: "triangle", m: 4, g: 0.08, cents: -5 }], attack: 0.9, sustain: 1, tau: 0.4, release: 1.5, trem: { rate: 0.4, depth: 0.2 }, reverb: 0.65 },
    sweeppad: { family: "pad", gm: 95, sus: true, center: 60, level: 0.09, layers: [{ type: "sawtooth", m: 1, g: 1, cents: -12, pan: -0.6 }, { type: "sawtooth", m: 1, g: 1, cents: 12, pan: 0.6 }], attack: 0.5, sustain: 1, tau: 0.3, release: 1.2, cutoff: 700, q: 3, fenv: 4, fenvT: 1.6, reverb: 0.55 },
    // Baslar
    bass: { family: "bass", gm: 33, level: 0.26, layers: [{ type: "triangle", m: 1, g: 1 }, { type: "sawtooth", m: 1, g: 0.45 }], attack: 0.004, sustain: 0.5, tau: 0.4, release: 0.06, cutoff: 900, fenv: 1.6, fenvT: 0.08, noise: pluck(0.05, 1500, 0.008), reverb: 0.03 },
    pickbass: { family: "bass", gm: 34, level: 0.22, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "triangle", m: 1, g: 0.5 }], attack: 0.002, sustain: 0.45, tau: 0.35, release: 0.05, cutoff: 1400, fenv: 2, fenvT: 0.05, noise: pluck(0.1, 2500, 0.006), reverb: 0.03 },
    slapbass: { family: "bass", gm: 36, level: 0.22, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "square", m: 2, g: 0.2, d: 0.05 }], attack: 0.002, sustain: 0.3, tau: 0.25, release: 0.05, cutoff: 2400, fenv: 3, fenvT: 0.04, noise: pluck(0.18, 3000, 0.005), reverb: 0.03 },
    upright: { family: "bass", gm: 32, level: 0.32, layers: [{ type: "triangle", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.3 }], attack: 0.008, sustain: 0.2, tau: 0.5, release: 0.08, cutoff: 700, noise: pluck(0.08, 900, 0.015), reverb: 0.06 },
    fretless: { family: "bass", gm: 35, sus: true, level: 0.3, layers: [{ type: "sine", m: 1, g: 1 }, { type: "triangle", m: 1, g: 0.5 }], attack: 0.02, sustain: 0.7, tau: 0.4, release: 0.1, cutoff: 800, vibrato: 4, reverb: 0.05 },
    synthbass: { family: "bass", gm: 38, level: 0.2, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "square", m: 0.5, g: 0.6 }], attack: 0.003, sustain: 0.6, tau: 0.3, release: 0.06, cutoff: 500, q: 4, fenv: 4, fenvT: 0.1, reverb: 0.03 },
    subbass: { family: "bass", gm: 39, level: 0.42, layers: [{ type: "sine", m: 1, g: 1 }, { type: "triangle", m: 1, g: 0.15 }], attack: 0.004, sustain: 0.55, tau: 1.2, release: 0.12, pitch: { st: 7, t: 0.045 }, drive: 1.8, reverb: 0 },
    // Dünya çalgıları
    sitar: { family: "world", gm: 104, center: 62, level: 0.15, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "sawtooth", m: 1, g: 0.6, cents: 12 }], attack: 0.002, sustain: 0, tau: 1.2, release: 0.2, cutoff: 3000, q: 6, fenv: 2, fenvT: 0.3, reverb: 0.3 },
    baglama: { family: "world", gm: 106, sample: 25, center: 64, level: 0.15, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "square", m: 2, g: 0.3 }, { type: "sawtooth", m: 1, g: 0.4, cents: 9 }], attack: 0.001, sustain: 0, tau: 0.55, release: 0.1, cutoff: 2800, q: 3, noise: pluck(0.25, 3500, 0.006), reverb: 0.25 },
    kanun: { family: "world", gm: 107, center: 66, level: 0.22, layers: [{ type: "triangle", m: 1, g: 1 }, { type: "sawtooth", m: 1, g: 0.3 }, { type: "sine", m: 2, g: 0.3, d: 0.2 }], attack: 0.001, sustain: 0, tau: 0.8, release: 0.2, cutoff: 3500, noise: pluck(0.15, 4500, 0.006), reverb: 0.35 },
    oud: { family: "world", gm: 24, center: 58, level: 0.24, layers: [{ type: "triangle", m: 1, g: 1 }, { type: "sawtooth", m: 1, g: 0.35 }], attack: 0.002, sustain: 0, tau: 0.6, release: 0.12, cutoff: 1400, fenv: 1.8, fenvT: 0.1, noise: pluck(0.15, 1800, 0.01), reverb: 0.3 },
    ney: { family: "world", gm: 77, sus: true, level: 0.28, layers: [{ type: "sine", m: 1, g: 1 }, { type: "triangle", m: 1, g: 0.25 }, { type: "sine", m: 2, g: 0.06 }], attack: 0.12, sustain: 0.95, tau: 0.2, release: 0.2, vibrato: 5, noise: breath(0.3, 2500), reverb: 0.45 }
};
// Ek enstrümanlar: var olan bir tınının üstüne ince ayarla türetilir (gm: dışa aktarmada General MIDI programı).
const from = (base, over) => ({ ...INSTRUMENTS[base], ...over });
const sine = (m, g, extra = {}) => ({ type: "sine", m, g, ...extra });
const tri = (m, g, extra = {}) => ({ type: "triangle", m, g, ...extra });
const saw = (m, g, extra = {}) => ({ type: "sawtooth", m, g, ...extra });
Object.assign(INSTRUMENTS, {
    honkytonk: from("piano", { gm: 3, layers: [tri(1, 1), tri(1, 0.8, { cents: 16 }), sine(2, 0.3)], cutoff: 5000 }),
    bandoneon: from("accordion", { gm: 23, cutoff: 2400, attack: 0.05 }),
    xylophone: from("marimba", { gm: 13, center: 72, tau: 0.2, layers: [sine(1, 1), sine(3, 0.5, { d: 0.02 }), sine(6, 0.2, { d: 0.01 })] }),
    glockenspiel: from("bell", { gm: 9, center: 79, tau: 0.5, layers: [sine(1, 1), sine(4, 0.3, { d: 0.3 }), sine(7.1, 0.12, { d: 0.1 })] }),
    tubularbell: from("bell", { gm: 14, center: 66, shift: 0, tau: 2.2, release: 0.6, layers: [sine(1, 1), sine(2.76, 0.4, { d: 0.8 }), sine(5.4, 0.2, { d: 0.4 }), sine(8.9, 0.1, { d: 0.2 })] }),
    jazzguitar: from("electric", { gm: 26, layers: [tri(1, 1), saw(1, 0.25)], cutoff: 1100, sustain: 0.1, fenv: 1.3 }),
    ukulele: from("nylon", { gm: 24, center: 66, tau: 0.4, cutoff: 3200 }),
    mandolin: from("banjo", { gm: 25, center: 67, tau: 0.35, cutoff: 3000 }),
    viola: from("violin", { gm: 41, cutoff: 2800, center: 58 }),
    contrabass: from("cello", { gm: 43, center: 40, shift: -24, cutoff: 900 }),
    tremolo: from("strings", { gm: 44, trem: { rate: 9, depth: 0.4 } }),
    synthstrings: from("strings", { gm: 50, layers: [saw(1, 1, { cents: -12, pan: -0.5 }), saw(1, 1, { cents: 12, pan: 0.5 }), { type: "square", m: 0.5, g: 0.3 }], cutoff: 3200 }),
    slowstrings: from("strings", { gm: 49, attack: 0.5, release: 0.9 }),
    synthvoice: from("choir", { gm: 54, layers: [sine(1, 1), tri(2, 0.2), sine(3, 0.1)], vibrato: 5.5 }),
    tuba: from("trombone", { gm: 58, center: 40, shift: -24, cutoff: 700 }),
    mutedtrumpet: from("trumpet", { gm: 59, cutoff: 1300, q: 4 }),
    brassstab: from("brass", { gm: 61, attack: 0.015, sustain: 0.2, tau: 0.12 }),
    tenorsax: from("sax", { gm: 66, cutoff: 1500 }),
    barisax: from("sax", { gm: 67, cutoff: 1100, shift: -12 }),
    bassoon: from("oboe", { gm: 70, cutoff: 900, shift: -12 }),
    englishhorn: from("oboe", { gm: 69, cutoff: 1800 }),
    piccolo: from("flute", { gm: 72, shift: 12, layers: [sine(1, 1), sine(2, 0.2)] }),
    recorder: from("flute", { gm: 74, vibrato: 0, noise: breath(0.06, 5000), layers: [sine(1, 1), sine(3, 0.08)] }),
    whistle: from("flute", { gm: 78, shift: 12, vibrato: 6, noise: breath(0.04, 6000), layers: [sine(1, 1)] }),
    ocarina: from("flute", { gm: 79, noise: breath(0.05, 3000), layers: [sine(1, 1), tri(1, 0.1)] }),
    harmonica: from("accordion", { family: "winds", gm: 22, cutoff: 3000, attack: 0.03, sustain: 0.95 }),
    calliope: from("lead", { gm: 82, layers: [sine(1, 1), tri(2, 0.3)], noise: breath(0.1, 5000), vibrato: 5 }),
    fifthslead: from("sawlead", { gm: 86, layers: [saw(1, 1, { cents: -6, pan: -0.3 }), saw(1.4983, 0.8, { cents: 6, pan: 0.3 })] }),
    acidlead: from("sawlead", { gm: 87, cutoff: 900, q: 8, fenv: 4, fenvT: 0.2, sustain: 0.6 }),
    voicelead: from("lead", { gm: 85, layers: [sine(1, 1), tri(2, 0.25), sine(3, 0.1)], vibrato: 5.5, attack: 0.05 }),
    softlead: from("lead", { gm: 80, layers: [tri(1, 1), sine(2, 0.3)], cutoff: 2500, attack: 0.03 }),
    newagepad: from("airpad", { gm: 88 }),
    polysynthpad: from("pad", { gm: 90, attack: 0.05, sustain: 0.9 }),
    bowedpad: from("pad", { gm: 92, cutoff: 1800 }),
    halopad: from("airpad", { gm: 94, trem: { rate: 0.4, depth: 0.15 } }),
    crystalpad: from("airpad", { gm: 98, release: 1.5, layers: [sine(1, 1, { pan: -0.3 }), sine(4, 0.15, { pan: 0.3 }), sine(6.7, 0.06)] }),
    atmosphere: from("pad", { gm: 99, cutoff: 1200, attack: 0.9 }),
    acidbass: from("synthbass", { gm: 38, cutoff: 450, q: 10, fenv: 6, fenvT: 0.15 }),
    reesebass: from("synthbass", { gm: 39, layers: [saw(1, 1, { cents: -14 }), saw(1, 1, { cents: 14 }), sine(0.5, 0.6)], cutoff: 700, q: 2 }),
    wobblebass: from("subbass", { gm: 39, trem: { rate: 3.5, depth: 0.7 }, layers: [saw(1, 0.6), sine(1, 1)], cutoff: 800 }),
    santur: from("kanun", { gm: 15, center: 68, tau: 0.7, layers: [tri(1, 1), sine(2, 0.3, { d: 0.2 })] }),
    kemence: from("violin", { family: "world", gm: 110, cutoff: 3200, vibrato: 6 }),
    zurna: from("oboe", { family: "world", gm: 111, cutoff: 3500, q: 4, layers: [saw(1, 1), { type: "square", m: 1, g: 0.6, cents: 15 }] }),
    cumbus: from("banjo", { family: "world", gm: 105, cutoff: 3800 }),
    tulum: from("accordion", { family: "world", gm: 109, cutoff: 2600, layers: [saw(1, 1, { cents: -5 }), saw(1, 1, { cents: 5 }), { type: "square", m: 0.5, g: 0.4 }] }),
    shamisen: from("banjo", { family: "world", gm: 106, cutoff: 2200, tau: 0.25 }),
    koto: from("kanun", { gm: 107, tau: 1, cutoff: 2800 }),
    duduk: from("oboe", { family: "world", gm: 68, cutoff: 1300, attack: 0.08, vibrato: 5, layers: [saw(1, 1), sine(1, 0.5)] })
});
export const INSTRUMENT_KEYS = ["auto", ...Object.keys(INSTRUMENTS)];
/** Enstrüman aileleri (menülerde bu sırayla gruplanır). */
export const INSTRUMENT_FAMILIES = ["keys", "mallets", "guitar", "strings", "brass", "winds", "synth", "pad", "bass", "world"];
export const instrumentFamily = k => INSTRUMENTS[k]?.family ?? null;

// Doğası gereği sentetik sesler "Gerçekçi ses" açıkken de sentezle çalınır.
const SYNTHETIC = new Set(["synthbrass", "synthstrings", "synthvoice", "synthbass", "acidbass", "reesebass", "wobblebass", "subbass"]);
/** Parçanın çalınacağı kayıt (General MIDI programı); davul ve sentetik sesler için null. */
export function sampleProgram(instrument, trackKey, drum) {
    if (drum || instrument === "drums") return null;
    const inst = INSTRUMENTS[instrument];
    if (!inst) return trackKey === "vocals" ? null : trackKey === "bass" ? 33 : 0;
    return SYNTHETIC.has(instrument) || inst.family === "synth" || inst.family === "pad" ? null : inst.sample ?? inst.gm;
}
/** Parçaların notalarına ait kayıtları hazırlar (kapalıysa bir şey yapmaz). Hata bildirilir, atılmaz. */
export function prepareSamples(tracks) {
    if (!isRealistic()) return Promise.resolve();
    return loadSamples(sampleItems(tracks)).catch(reportSampleError);
}
export const samplesReady = tracks => hasSamples(sampleItems(tracks));
function sampleItems(tracks) {
    return tracks.flatMap(t => {
        const program = sampleProgram(t.instrument, t.key, t.drum);
        if (program === null || !t.notes.length) return [];
        return [{ program, pitches: t.notes.map(n => n[0]), sustain: (INSTRUMENTS[t.instrument]?.sustain ?? 0) >= 0.7 }];
    });
}

/**
 * Yöresel vurmalı kiti: pes vuruş (düm), tiz vuruş (tek), ka, şaklatma ve zil sesleri GM perdelerine dağıtılır.
 * Bas davul, trampet, el çırpma, hi-hat, tef ve konga perdeleri eşlenir; tom, ride ve crash standart yoldan çalar.
 * Bildirim yukarı taşındığı (hoisting) için DRUM_KITS'ten önce de çağrılabilir.
 */
function ethnic({ low, high, soft, slap, jingle }, rest) {
    const map = {};
    for (const [voice, pitches] of [[low, [35, 36, 64]], [high, [38, 40, 63]], [soft, [37, 62]], [slap, [39]], [jingle, [42, 44, 54, 70]]]) {
        for (const p of pitches) map[p] = voice;
    }
    map[46] = { ...jingle, decay: jingle.decay * 3 };
    return { map, ride: { cut: 7000, decay: 0.7, level: 0.25 }, crash: { cut: 5000, decay: 1.2, level: 0.35 }, ...rest };
}

// Davul kitleri (General MIDI perdeleri). kick/tom: perdesi düşen sinüs (f0 Hz, sweep başlangıç çarpanı,
// sweepT sn, click tokmak tıkı); snare: süzülmüş gürültü + üçgen gövde; hi-hat ve ziller süzülmüş gürültü.
// decay sn, cut Hz (süzgeç), filter highpass|bandpass, attack sn (fırça gibi yumuşak giriş).
export const DRUM_KITS = {
    standard: {
        kick: { f0: 55, sweep: 2.6, sweepT: 0.08, decay: 0.32 },
        snare: { cut: 1200, decay: 0.18, body: 220, bodyEnd: 170, bodyLevel: 0.7, noise: 0.9 },
        tom: { scale: 1, decay: 0.35 },
        hat: { cut: 7500, decay: 0.05, level: 0.5 }, open: { cut: 7000, decay: 0.32, level: 0.45 },
        ride: { cut: 6000, decay: 0.6, level: 0.3 }, crash: { cut: 4500, decay: 1.3, level: 0.45 }
    },
    rock: {
        kick: { f0: 58, sweep: 3, sweepT: 0.05, decay: 0.45, click: 0.35, level: 1 },
        snare: { cut: 900, decay: 0.3, body: 190, bodyEnd: 150, bodyLevel: 0.85, noise: 1 },
        tom: { scale: 0.85, decay: 0.55 },
        hat: { cut: 6500, decay: 0.07, level: 0.55 }, open: { cut: 6000, decay: 0.45, level: 0.5 },
        ride: { cut: 5000, decay: 0.9, level: 0.35 }, crash: { cut: 3500, decay: 1.9, level: 0.55 }
    },
    electronic: {
        kick: { f0: 50, sweep: 4, sweepT: 0.035, decay: 0.45, click: 0.5, level: 1 },
        snare: { cut: 2200, decay: 0.16, body: 200, bodyEnd: 185, bodyLevel: 0.5, noise: 1.1 },
        tom: { scale: 1.1, decay: 0.3 },
        hat: { cut: 9000, decay: 0.04, level: 0.55 }, open: { cut: 8500, decay: 0.25, level: 0.5 },
        ride: { cut: 7500, decay: 0.5, level: 0.3 }, crash: { cut: 5500, decay: 1.1, level: 0.45 }
    },
    analog: {
        kick: { f0: 46, sweep: 2, sweepT: 0.12, decay: 0.9, level: 1 },
        snare: { cut: 1800, decay: 0.14, body: 180, bodyEnd: 180, body2: 330, bodyLevel: 0.8, noise: 0.7, filter: "bandpass" },
        tom: { scale: 0.9, decay: 0.6 },
        hat: { cut: 8000, decay: 0.035, level: 0.45, filter: "bandpass" }, open: { cut: 8000, decay: 0.3, level: 0.4, filter: "bandpass" },
        ride: { cut: 6500, decay: 0.5, level: 0.25, filter: "bandpass" }, crash: { cut: 5000, decay: 1, level: 0.4 }
    },
    jazz: {
        kick: { f0: 68, sweep: 1.8, sweepT: 0.06, decay: 0.22, level: 0.7 },
        snare: { cut: 2500, decay: 0.3, body: 240, bodyEnd: 220, bodyLevel: 0.25, noise: 0.55, attack: 0.02, filter: "bandpass" },
        tom: { scale: 1.25, decay: 0.3 },
        hat: { cut: 8000, decay: 0.04, level: 0.3 }, open: { cut: 7000, decay: 0.25, level: 0.3 },
        ride: { cut: 7000, decay: 1.4, level: 0.4 }, crash: { cut: 4500, decay: 1.6, level: 0.35 }
    },
    trap: {
        kick: { f0: 44, sweep: 3, sweepT: 0.05, decay: 1.4, click: 0.25, level: 1.05 },
        snare: { cut: 1600, decay: 0.16, body: 210, bodyEnd: 190, bodyLevel: 0.6, noise: 1 },
        tom: { scale: 0.8, decay: 0.7 },
        hat: { cut: 9500, decay: 0.03, level: 0.45 }, open: { cut: 8500, decay: 0.25, level: 0.4 },
        ride: { cut: 7000, decay: 0.5, level: 0.25 }, crash: { cut: 5000, decay: 1.2, level: 0.4 }, reverb: 0.05
    },
    house: {
        kick: { f0: 52, sweep: 3.5, sweepT: 0.03, decay: 0.38, click: 0.45, level: 1 },
        snare: { cut: 2000, decay: 0.2, body: 190, bodyEnd: 175, bodyLevel: 0.55, noise: 1 },
        tom: { scale: 1, decay: 0.35 },
        hat: { cut: 9000, decay: 0.045, level: 0.5 }, open: { cut: 8000, decay: 0.22, level: 0.45 },
        ride: { cut: 7000, decay: 0.7, level: 0.3 }, crash: { cut: 5000, decay: 1.4, level: 0.4 }, reverb: 0.1
    },
    lofi: {
        kick: { f0: 54, sweep: 2.2, sweepT: 0.07, decay: 0.3, level: 0.9 },
        snare: { cut: 1100, decay: 0.2, body: 200, bodyEnd: 170, bodyLevel: 0.7, noise: 0.6, filter: "bandpass" },
        tom: { scale: 0.95, decay: 0.35 },
        hat: { cut: 5500, decay: 0.05, level: 0.35, filter: "bandpass" }, open: { cut: 5000, decay: 0.25, level: 0.3, filter: "bandpass" },
        ride: { cut: 4500, decay: 0.6, level: 0.22, filter: "bandpass" }, crash: { cut: 3500, decay: 1, level: 0.3, filter: "bandpass" }, reverb: 0.12
    },
    brush: {
        kick: { f0: 64, sweep: 1.6, sweepT: 0.06, decay: 0.25, level: 0.65 },
        snare: { cut: 3000, decay: 0.35, body: 230, bodyEnd: 210, bodyLevel: 0.15, noise: 0.45, attack: 0.03, filter: "bandpass" },
        tom: { scale: 1.2, decay: 0.3 },
        hat: { cut: 7500, decay: 0.05, level: 0.25 }, open: { cut: 7000, decay: 0.3, level: 0.25 },
        ride: { cut: 6500, decay: 1.5, level: 0.35 }, crash: { cut: 4500, decay: 1.6, level: 0.3 }, reverb: 0.2
    },
    // Senfonik vurmalılar: kick gran cassa, tomlar timpani, hi-hat üçgen zil, ride asılı zil.
    orchestra: {
        kick: { f0: 44, sweep: 1.5, sweepT: 0.06, decay: 1.3, click: 0.12, level: 1 },
        snare: { cut: 1500, decay: 0.2, body: 210, bodyEnd: 190, bodyLevel: 0.4, noise: 0.7, level: 0.7 },
        tom: { scale: 0.95, decay: 1.1 },
        hat: { kind: "wood", f0: 5200, decay: 0.3, level: 0.1 }, open: { kind: "wood", f0: 5200, decay: 0.8, level: 0.14 },
        ride: { cut: 5500, decay: 1.2, level: 0.16, attack: 0.03 }, crash: { cut: 3000, decay: 2.6, level: 0.5 }, reverb: 0.3
    },
    // Türk ve Arap vurmalıları: "map" GM perdesini o çalgının sesine bağlar, böylece her davul kalıbı bu kitlerle de çalar.
    darbuka: ethnic({
        low: { kind: "kick", f0: 92, sweep: 1.7, sweepT: 0.025, decay: 0.38, click: 0.15, level: 1 },              // düm
        high: { kind: "snare", cut: 3500, decay: 0.09, body: 1050, bodyEnd: 980, bodyLevel: 0.75, noise: 0.55 },   // tek
        soft: { kind: "snare", cut: 3000, decay: 0.06, body: 780, bodyEnd: 740, bodyLevel: 0.5, noise: 0.35, level: 0.6 },   // ka
        slap: { kind: "clap", cut: 2200, decay: 0.1, level: 0.7 },
        jingle: { kind: "noise", cut: 7500, decay: 0.05, level: 0.22 }
    }, { tom: { scale: 1.5, decay: 0.22 }, reverb: 0.12 }),
    riq: ethnic({
        low: { kind: "kick", f0: 120, sweep: 1.5, sweepT: 0.02, decay: 0.25, level: 0.85 },
        high: { kind: "snare", cut: 6000, decay: 0.16, body: 620, bodyEnd: 590, bodyLevel: 0.45, noise: 0.8 },
        soft: { kind: "clap", cut: 7000, decay: 0.08, level: 0.45 },
        slap: { kind: "clap", cut: 8500, decay: 0.28, level: 0.6 },                                                // zil sallama
        jingle: { kind: "clap", cut: 9000, decay: 0.09, level: 0.35 }
    }, { tom: { scale: 1.4, decay: 0.25 }, reverb: 0.14 }),
    davul: ethnic({
        low: { kind: "kick", f0: 68, sweep: 1.9, sweepT: 0.05, decay: 0.8, click: 0.6, level: 1.1 },               // tokmak
        high: { kind: "snare", cut: 1800, decay: 0.08, body: 330, bodyEnd: 290, bodyLevel: 0.45, noise: 1.1 },     // çubuk
        soft: { kind: "wood", f0: 1700, decay: 0.05, level: 0.45 },                                                // kasnak
        slap: { kind: "snare", cut: 2500, decay: 0.12, body: 280, bodyEnd: 250, bodyLevel: 0.6, noise: 0.9 },
        jingle: { kind: "wood", f0: 2300, decay: 0.04, level: 0.2 }
    }, { tom: { scale: 0.75, decay: 0.55 }, reverb: 0.18 }),
    bendir: ethnic({
        low: { kind: "kick", f0: 78, sweep: 1.35, sweepT: 0.03, decay: 0.75, level: 0.95 },
        high: { kind: "snare", cut: 1600, decay: 0.3, body: 310, bodyEnd: 295, bodyLevel: 0.55, noise: 0.4, filter: "bandpass" },
        soft: { kind: "snare", cut: 2200, decay: 0.14, body: 420, bodyEnd: 400, bodyLevel: 0.35, noise: 0.3, filter: "bandpass", level: 0.6 },
        slap: { kind: "clap", cut: 1500, decay: 0.16, level: 0.6 },
        jingle: { kind: "noise", cut: 3000, decay: 0.09, level: 0.16, filter: "bandpass" }
    }, { tom: { scale: 0.7, decay: 0.7 }, reverb: 0.22 })
};

export const DRUM_KIT_KEYS = Object.keys(DRUM_KITS);

const KICKS = new Set([35, 36]), SNARES = new Set([37, 38, 40]), TOMS = { 41: 80, 43: 95, 45: 115, 47: 135, 48: 160, 50: 190 };
// El perküsyonu (bütün kitlerde ortak): bongo/conga/timbale perdeleri (Hz) ve tahta sesleri.
const SKINS = { 60: [420, 0.12], 61: [310, 0.14], 62: [360, 0.05], 63: [330, 0.18], 64: [220, 0.22], 65: [520, 0.15], 66: [380, 0.2] };
const WOODS = { 75: 2500, 76: 1900, 77: 1400 };
function drumVoice(p, kit) {
    if (kit.map?.[p]) return kit.map[p];
    if (KICKS.has(p)) return { kind: "kick", ...kit.kick };
    if (p === 39) return { kind: "clap", cut: 1300, decay: 0.18, level: 0.75, ...kit.clap };
    if (SNARES.has(p)) return { kind: "snare", ...kit.snare, ...(p === 37 ? { decay: 0.06, noise: 0.4 } : null) };
    if (TOMS[p]) return { kind: "tom", f0: TOMS[p] * kit.tom.scale, sweep: 2.6, sweepT: 0.08, decay: kit.tom.decay };
    if (p === 42 || p === 44) return { kind: "noise", ...kit.hat };
    if (p === 46) return { kind: "noise", ...kit.open };
    if (p === 51 || p === 53 || p === 59) return { kind: "noise", ...kit.ride };
    if (p === 54) return { kind: "noise", cut: 8000, decay: 0.12, level: 0.32, attack: 0.004 };            // tef
    if (p === 69 || p === 70 || p === 82) return { kind: "noise", cut: 6500, decay: 0.045, level: 0.3, attack: 0.012 };   // shaker / marakas
    if (p === 56) return { kind: "cowbell", decay: 0.22, level: 0.28 };
    if (SKINS[p]) return { kind: "tom", f0: SKINS[p][0], sweep: 1.25, sweepT: 0.02, decay: SKINS[p][1], level: 0.6 };
    if (WOODS[p]) return { kind: "wood", f0: WOODS[p], decay: 0.05, level: 0.45 };
    if (p === 80 || p === 81) return { kind: "wood", f0: 5200, decay: p === 81 ? 0.6 : 0.12, level: 0.18 };   // üçgen zil
    return { kind: "noise", ...kit.crash };   // crash, splash, china ve diğerleri
}

/** Doygunluk eğrisi (tanh), sertliğe göre bağlam dışında bir kez kurulur. */
const curves = new Map();
function driveCurve(k) {
    if (!curves.has(k)) {
        const c = new Float32Array(1024);
        for (let i = 0; i < c.length; i++) { const x = i / 511.5 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k); }
        curves.set(k, c);
    }
    return curves.get(k);
}

const hz = p => 440 * 2 ** ((p - 69) / 12);
const VIB_CENTS = 60;   // vibrato derinliği 1 iken ± sapma (cent)

export function createPreview({ onEnded, context = null } = {}) {
    let ctx = context;
    let run = null;   // { bus, startAt, offset, timer, tracks, origin }

    const ensure = () => (ctx ||= new AudioContext({ latencyHint: "playback" }));
    let noise = null;   // 1 sn beyaz gürültü (davul sesleri için, bağlam başına bir kez)
    const noiseBuffer = () => {
        if (noise?.sampleRate === ctx.sampleRate && noise.ctx === ctx) return noise.buffer;
        const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const d = buffer.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        noise = { buffer, sampleRate: ctx.sampleRate, ctx };
        return buffer;
    };
    /** Süzülmüş gürültüyü bir düğüme verir (davul, pena ve nefes sesleri). */
    function noiseInto(type, cut, node, t0, stopAt) {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuffer();
        const f = ctx.createBiquadFilter();
        f.type = type;
        f.frequency.value = cut;
        if (type === "bandpass") f.Q.value = 0.8;
        src.connect(f).connect(node);
        src.start(t0, Math.random() * 0.5);
        src.stop(stopAt);
    }
    let impulse = null;   // yankı (oda) dürtü yanıtı: bağlam başına bir kez
    const reverbBuffer = () => {
        if (impulse?.ctx === ctx) return impulse.buffer;
        const rate = ctx.sampleRate, len = Math.floor(rate * 2.4), pre = Math.floor(rate * 0.012);
        const buffer = ctx.createBuffer(2, len, rate);
        for (let ch = 0; ch < 2; ch++) {
            const d = buffer.getChannelData(ch);
            // Sönen gürültü; yüksek frekanslar daha çabuk söner diye basit bir yumuşatma.
            let last = 0;
            for (let i = pre; i < len; i++) {
                const k = (i - pre) / (len - pre);
                last += ((Math.random() * 2 - 1) - last) * (0.9 - 0.6 * k);
                d[i] = last * (1 - k) ** 3;
            }
        }
        impulse = { ctx, buffer };
        return buffer;
    };

    /*
     * Nota ayarları. Kısım aralıkları (panAt, vibAt, tuneAt) ve fade süreleri nota uzunluğunun oranıdır;
     * "start" notanın asıl başlangıç zamanıdır (ortasından çalmaya başlanınca geçmişte kalır).
     */
    const span = (n, key, start) => {
        const [a, b] = n[4]?.[key] || [0, 1], len = n[2] - n[1];
        return { from: start + a * len, to: start + b * len, open: b >= 1 };
    };
    /** Parametreyi yalnız kısım boyunca "value" yapar; kısım notanın sonuna uzanıyorsa kuyrukta da kalır. */
    function automate(param, { from, to, open }, base, value, t0) {
        const at = x => Math.max(x, t0);
        if (!Number.isFinite(value + from + to)) return;
        if (!open && to <= t0) return void param.setValueAtTime(base, t0);
        param.setValueAtTime(from <= t0 ? value : base, t0);
        if (from > t0) { param.setValueAtTime(base, from); param.linearRampToValueAtTime(value, from + 0.015); }
        if (!open) { param.setValueAtTime(value, at(Math.max(to, from + 0.015))); param.linearRampToValueAtTime(base, at(Math.max(to, from + 0.015)) + 0.015); }
    }
    /** Pan ve fade: notanın sesi gerekiyorsa kendi panner / gain düğümünden geçer. */
    function noteOut(tr, n, t0, start = t0) {
        let out = tr.input;
        const { pan, fadeIn = 0, fadeOut = 0 } = n[4] || {};
        if (pan) {
            const p = ctx.createStereoPanner();
            automate(p.pan, span(n, "panAt", start), 0, pan, t0);
            p.connect(out);
            out = p;
        }
        if ((fadeIn || fadeOut) && n[2] > n[1]) {
            const g = ctx.createGain(), len = n[2] - n[1], k = 1 / Math.max(1, fadeIn + fadeOut);
            const inEnd = start + fadeIn * k * len, end = start + len, outStart = end - fadeOut * k * len;
            // Eğri parça parça doğrusal; t0 eğrinin ortasındaysa oradaki düzeyden devam edilir.
            const level = t => Math.min(1, fadeIn ? Math.max(0, (t - start) / (inEnd - start)) : 1,
                fadeOut ? Math.max(0, (end - t) / (end - outStart)) : 1);
            g.gain.setValueAtTime(level(t0), t0);
            for (const t of [inEnd, outStart, end]) if (t > t0) g.gain.linearRampToValueAtTime(level(t), t);
            g.connect(out);
            out = g;
        }
        return out;
    }
    function noteVibrato(n, t0, stopAt, start = t0) {
        const vib = n[4]?.vib;
        if (!vib) return null;
        const lfo = ctx.createOscillator(), g = ctx.createGain();
        lfo.frequency.value = n[4].rate || 5.5;
        const { from, to, open } = span(n, "vibAt", start), a = Math.max(from, t0), depth = vib * VIB_CENTS;
        g.gain.setValueAtTime(0, t0);
        if (open || to > a) {
            const up = open ? a + 0.12 : Math.min(a + 0.12, (a + to) / 2);
            g.gain.setValueAtTime(0, a);
            g.gain.linearRampToValueAtTime(depth, up);
            if (!open) { g.gain.setValueAtTime(depth, Math.max(up, to - 0.05)); g.gain.linearRampToValueAtTime(0, to); }
        }
        lfo.connect(g);
        lfo.start(t0);
        lfo.stop(stopAt);
        return g;
    }
    function setDetune(param, n, cents, t0, start = t0) {
        const tune = n[4]?.tune;
        if (!tune) param.value = cents;
        else automate(param, span(n, "tuneAt", start), cents, cents + tune, t0);
    }

    function voiceDrum(tr, n, t0) {
        const v = drumVoice(n[0], tr.kit);
        const dest = noteOut(tr, n);
        const amp = (v.level ?? 0.9) * velocityGain(n[3]);
        const attack = v.attack || 0;
        const env = level => {
            const g = ctx.createGain();
            if (attack) { g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(level, t0 + attack); }
            else g.gain.setValueAtTime(level, t0);
            g.gain.setTargetAtTime(0, t0 + attack + 0.002, v.decay / 3);
            g.connect(dest);
            return g;
        };
        const end = t0 + attack + v.decay * 2 + 0.05;
        const noiseSrc = (type, cut, gainNode, stopAt) => noiseInto(type, cut, gainNode, t0, stopAt);
        if (v.kind === "clap") {
            // El çırpma: birkaç çok kısa gürültü patlaması, ardından kısa bir kuyruk.
            const g = ctx.createGain();
            g.gain.setValueAtTime(0, t0);
            for (const [i, at] of [0, 0.011, 0.022].entries()) {
                g.gain.setValueAtTime(amp * (1 - i * 0.15), t0 + at);
                g.gain.setTargetAtTime(0, t0 + at + 0.001, 0.003);
            }
            g.gain.setValueAtTime(amp * 0.8, t0 + 0.033);
            g.gain.setTargetAtTime(0, t0 + 0.034, v.decay / 3);
            g.connect(dest);
            noiseSrc("bandpass", v.cut, g, end + 0.05);
            return;
        }
        if (v.kind === "cowbell" || v.kind === "wood") {
            const f = ctx.createBiquadFilter();
            f.type = "bandpass";
            f.frequency.value = v.kind === "wood" ? v.f0 : 800;
            f.Q.value = v.kind === "wood" ? 3 : 1.5;
            f.connect(env(amp));
            for (const fr of v.kind === "wood" ? [v.f0] : [560, 845]) {
                const osc = ctx.createOscillator();
                osc.type = v.kind === "wood" ? "sine" : "square";
                osc.frequency.value = fr;
                osc.connect(f);
                osc.start(t0);
                osc.stop(end);
            }
            return;
        }
        if (v.kind === "kick" || v.kind === "tom") {
            const osc = ctx.createOscillator();
            osc.frequency.setValueAtTime(v.f0 * v.sweep, t0);
            osc.frequency.exponentialRampToValueAtTime(v.f0, t0 + v.sweepT);
            osc.connect(env(amp));
            osc.start(t0);
            osc.stop(end);
            if (v.click) {
                // Tokmak tıkı: çok kısa, tiz gürültü patlaması.
                const g = ctx.createGain();
                g.gain.setValueAtTime(amp * v.click, t0);
                g.gain.setTargetAtTime(0, t0, 0.004);
                g.connect(dest);
                noiseSrc("highpass", 3000, g, t0 + 0.04);
            }
            return;
        }
        if (v.kind === "noise") {
            noiseSrc(v.filter || "highpass", v.cut, env(amp), end);
            return;
        }
        // Snare: tel gürültüsü + gövde tonu (analog kitte iki ton).
        noiseSrc(v.filter || "highpass", v.cut, env(amp * v.noise), end);
        for (const [i, f0] of [v.body, v.body2].entries()) {
            if (!f0) continue;
            const body = ctx.createOscillator(), bg = ctx.createGain();
            body.type = "triangle";
            body.frequency.setValueAtTime(f0, t0);
            body.frequency.exponentialRampToValueAtTime(i ? f0 * 0.95 : v.bodyEnd, t0 + 0.05);
            bg.gain.setValueAtTime(0, t0);
            bg.gain.linearRampToValueAtTime(amp * v.bodyLevel * (i ? 0.6 : 1), t0 + attack + 0.001);
            bg.gain.setTargetAtTime(0, t0 + attack + 0.002, 0.03);
            body.connect(bg).connect(dest);
            body.start(t0);
            body.stop(t0 + attack + 0.25);
        }
    }

    // İlk çalınacak nota: oynatma konumunda hâlâ süren ilk nota (duraklatıp devam edince
    // uzun nota susmasın). Notalar başlangıca göre sıralı; bitmiş olanlar schedule'da atlanır.
    const firstIndex = (notes, offset) => {
        let i = 0;
        while (i < notes.length && notes[i][1] < offset - 30) i++;
        return i;
    };

    /** Döngü sonunun bağlam zamanı (döngü yoksa ya da konum sonrasındaysa sonsuz). */
    const loopEndAt = () => (run.loop && run.offset < run.loop.end ? run.startAt + (run.loop.end - run.offset) : Infinity);

    function startOriginals(at, offset) {
        for (const o of run.originals) {
            const from = offset - o.at;
            if (!o.buffer || from >= o.buffer.duration) continue;
            const src = ctx.createBufferSource();
            const gain = ctx.createGain();
            src.buffer = o.buffer;
            gain.gain.value = o.enabled ? 1 : 0;
            src.connect(gain).connect(run.origBus);
            src.start(at + Math.max(0, -from), Math.max(0, from));
            const end = loopEndAt();
            if (end < Infinity) src.stop(end);
            run.origins.push({ key: o.key, src, gain });
        }
    }

    /** Metronom tıkı: ölçü başı daha tiz ve güçlü. */
    function click(at, accent) {
        const osc = ctx.createOscillator(), g = ctx.createGain();
        osc.frequency.value = accent ? 1760 : 1175;
        g.gain.setValueAtTime(accent ? 0.35 : 0.2, at);
        g.gain.setTargetAtTime(0, at + 0.004, 0.012);
        osc.connect(g).connect(run.clickBus);
        osc.start(at);
        osc.stop(at + 0.08);
    }

    /** Şu anki döngü turunda "until" bağlam zamanına kadar olan nota ve tıkları kurar. */
    function scheduleSegment(now, until) {
        const end = loopEndAt();
        for (const tr of run.tracks) {
            const notes = tr.notes;
            while (tr.i < notes.length) {
                const n = notes[tr.i];
                const t0 = run.startAt + (n[1] - run.offset);
                if (t0 > until || t0 >= end - 1e-4) break;
                tr.i++;
                const t1 = Math.min(end, run.startAt + (n[2] - run.offset));
                // Geç kalan ya da oynatma konumundan önce başlamış nota: hâlâ sürüyorsa kalan kısmı çalınır.
                const at = Math.max(t0, now, run.startAt);
                if (t1 - at < 0.05 && !(tr.drum && at - t0 < 0.03)) continue;
                voice(tr, n, at, t1, t0);
            }
        }
        const m = run.metronome;
        if (!m) return;
        const beat = 60 / m.bpm;
        for (;; run.beat++) {
            const t0 = run.startAt + (m.firstBeat + run.beat * beat - run.offset);
            if (t0 > until || t0 >= end - 1e-4) break;
            if (t0 >= now - 0.01) click(Math.max(t0, now), ((run.beat % 4) + 4) % 4 === 0);
        }
    }

    const firstBeatIndex = (m, offset) => (m ? Math.ceil((offset - m.firstBeat) / (60 / m.bpm) - 1e-6) : 0);

    function schedule() {
        if (!run) return;
        const now = ctx.currentTime;
        const until = now + LOOKAHEAD;
        scheduleSegment(now, until);
        // Döngü: sonu pencereye girince sıradaki tur boşluksuz, aynı bağlam zamanından başlatılır.
        while (loopEndAt() <= until) {
            const at = loopEndAt();
            run.startAt = at;
            run.offset = run.loop.start;
            run.segments.push({ startAt: at, offset: run.offset });
            if (run.segments.length > 8) run.segments.shift();
            for (const tr of run.tracks) tr.i = firstIndex(tr.notes, run.offset);
            run.beat = firstBeatIndex(run.metronome, run.offset);
            if (run.origins.length > 32) run.origins.splice(0, run.origins.length - 16);
            startOriginals(at, run.offset);
            scheduleSegment(now, until);
        }
        if (!run.loop && run.duration && now - run.startAt + run.offset >= run.duration) {
            stop();
            onEnded?.();
        }
    }

    function voice(tr, n, t0, t1, start = t0) {
        // Bütün sesler buradan geçer: bozuk nota Web Audio'ya ulaşıp hata vermesin, konsolda iz bıraksın.
        if (![n[0], n[1], n[2], n[3], t0, t1].every(Number.isFinite)) return void console.warn("Geçersiz nota atlandı", tr.key, n, { t0, t1, offset: run?.offset });
        if (tr.drum) return voiceDrum(tr, n, t0);
        const recorded = tr.program !== null && sample(tr.program, n[0]);
        if (recorded) return voiceSample(tr, n, recorded, t0, t1, start);
        const inst = tr.inst;
        if (!inst) return voiceBasic(tr, n, t0, t1, start);
        const amp = inst.level * velocityGain(n[3]);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(amp, t0 + inst.attack);
        g.gain.setTargetAtTime(amp * inst.sustain, t0 + inst.attack, inst.tau);
        let end = Math.max(t1, t0 + 0.04);
        if (!inst.sustain) end = Math.min(end, t0 + inst.tau * 5);
        g.gain.cancelAndHoldAtTime?.(end);
        g.gain.setTargetAtTime(0, end, inst.release / 3);
        const stopAt = end + inst.release * 2;
        // Zincir: katmanlar → zarf (g) → doygunluk → süzgeç → tremolo → pan/fade.
        let out = g;
        if (inst.drive) {
            const shaper = ctx.createWaveShaper();
            shaper.curve = driveCurve(inst.drive);
            shaper.oversample = "2x";
            out.connect(shaper);
            out = shaper;
        }
        if (inst.cutoff) {
            const f = ctx.createBiquadFilter();
            f.type = inst.filter || "lowpass";
            if (inst.q) f.Q.value = inst.q;
            // Güçlü vuruş daha parlak duyulur; süzgeç notanın perdesini izler (tiz notalar boğulmasın).
            const base = Math.min(16000, Math.max(inst.cutoff * (0.65 + 0.7 * n[3] / 127), hz(n[0]) * 2.5));
            if (inst.fenv) {
                f.frequency.setValueAtTime(Math.min(18000, base * inst.fenv), t0);
                f.frequency.setTargetAtTime(base, t0 + inst.attack, inst.fenvT || 0.2);
            } else f.frequency.value = base;
            out.connect(f);
            out = f;
        }
        if (inst.trem) {
            const tg = ctx.createGain(), lfo = ctx.createOscillator(), depth = ctx.createGain();
            tg.gain.value = 1 - inst.trem.depth / 2;
            depth.gain.value = inst.trem.depth / 2;
            lfo.frequency.value = inst.trem.rate;
            lfo.connect(depth).connect(tg.gain);
            lfo.start(t0);
            lfo.stop(stopAt);
            out.connect(tg);
            out = tg;
        }
        const dest = noteOut(tr, n, t0, start);
        out.connect(dest);
        if (inst.noise && t0 >= start - 0.01) {
            // Tokmak, pena ya da nefes: notanın başında kısa süzülmüş gürültü.
            const ng = ctx.createGain(), nz = inst.noise;
            ng.gain.setValueAtTime(amp * nz.g * 2, t0);
            ng.gain.setTargetAtTime(0, t0 + 0.001, nz.d);
            ng.connect(dest);
            noiseInto(nz.type || "bandpass", nz.cut, ng, t0, t0 + nz.d * 8 + 0.02);
        }
        const f0 = hz(n[0]);
        let lfoGain = null;
        const noteLfo = noteVibrato(n, t0, stopAt, start);
        if (inst.vibrato) {
            const lfo = ctx.createOscillator();
            lfo.frequency.value = inst.vibrato;
            lfoGain = ctx.createGain();
            lfoGain.gain.setValueAtTime(0, t0);
            lfoGain.gain.linearRampToValueAtTime(10, t0 + 0.25);
            lfo.connect(lfoGain);
            lfo.start(t0);
            lfo.stop(stopAt);
        }
        for (const l of inst.layers) {
            const osc = ctx.createOscillator();
            osc.type = l.type;
            const fr = f0 * l.m;
            if (inst.pitch && t0 >= start - 0.01) {
                // 808 ve çelik tambur gibi: perde yukarıdan hızla oturur.
                osc.frequency.setValueAtTime(fr * 2 ** (inst.pitch.st / 12), t0);
                osc.frequency.exponentialRampToValueAtTime(fr, t0 + inst.pitch.t);
            } else osc.frequency.value = fr;
            setDetune(osc.detune, n, l.cents || 0, t0, start);
            lfoGain?.connect(osc.detune);
            noteLfo?.connect(osc.detune);
            const lg = ctx.createGain();
            if (l.d) {   // katmanın kendi sönmesi (vuruş parlaklığı, çan tınısı)
                lg.gain.setValueAtTime(l.g, t0);
                lg.gain.setTargetAtTime(0, t0 + 0.002, l.d);
            } else lg.gain.value = l.g;
            osc.connect(lg);
            if (l.pan) {
                const p = ctx.createStereoPanner();
                p.pan.value = l.pan;
                lg.connect(p).connect(g);
            } else lg.connect(g);
            osc.start(t0);
            osc.stop(stopAt);
        }
    }

    function voiceSample(tr, n, { buffer, loop, rate, gain }, t0, t1, start) {
        const amp = 0.7 * gain * velocityGain(n[3]);
        const release = Math.max(0.12, tr.inst?.release ?? 0.2);
        const end = Math.max(t1, t0 + 0.04), stopAt = end + release * 2;
        // Ortasından devam edilen nota kaydın aynı yerinden başlar.
        let at = Math.max(0, t0 - start) * rate;
        if (loop && at >= loop.end) at = loop.start + ((at - loop.start) % (loop.end - loop.start));
        if (at >= buffer.duration) return;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = rate;
        if (loop) Object.assign(src, { loop: true, loopStart: loop.start, loopEnd: loop.end });
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(amp, t0 + 0.005);
        g.gain.setValueAtTime(amp, end);
        g.gain.setTargetAtTime(0, end, release / 3);
        setDetune(src.detune, n, 0, t0, start);
        noteVibrato(n, t0, stopAt, start)?.connect(src.detune);
        src.connect(g).connect(noteOut(tr, n, t0, start));
        src.start(t0, at);
        src.stop(stopAt);
    }

    function voiceBasic(tr, n, t0, t1, start) {
        const timbre = TIMBRE[tr.key] || TIMBRE.default;
        const amp = timbre.level * velocityGain(n[3]);
        const osc = ctx.createOscillator();
        osc.type = timbre.type;
        osc.frequency.value = hz(n[0]);
        setDetune(osc.detune, n, 0, t0, start);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(amp, t0 + 0.006);
        g.gain.setTargetAtTime(amp * 0.55, t0 + 0.006, 0.25);
        const end = Math.max(t1, t0 + 0.04);
        g.gain.cancelAndHoldAtTime?.(end);
        g.gain.setTargetAtTime(0, end, 0.035);
        osc.connect(g).connect(noteOut(tr, n, t0, start));
        noteVibrato(n, t0, end + 0.25, start)?.connect(osc.detune);
        osc.start(t0);
        osc.stop(end + 0.25);
    }

    /**
     * tracks: [{ key, notes (başlangıca göre sıralı), enabled, volume: 0–1.5, instrument: "auto" | INSTRUMENTS anahtarı }], offset: sn,
     * originals: [{ key, buffer: AudioBuffer, at: MIDI zaman çizelgesinde başladığı sn, enabled }],
     * originalLevel / midiLevel: 0–1, duration: sn, loop: { start, end } | null,
     * metronome: { bpm, firstBeat } | null
     */
    function play({ tracks, offset, originals = [], originalLevel = 0.55, midiLevel = 1, duration, loop = null, metronome = null, offline = false, master = true }) {
        stop();
        ensure();
        if (!Number.isFinite(offset)) { console.warn("Geçersiz oynatma konumu, baştan çalınıyor", offset); offset = 0; }
        if (!offline && ctx.state === "suspended") ctx.resume();
        const bus = ctx.createGain();
        bus.gain.value = 0.9;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.ratio.value = 4;
        if (master) bus.connect(comp).connect(ctx.destination);
        else bus.connect(ctx.destination);
        const midiBus = ctx.createGain();
        midiBus.gain.value = midiLevel;
        midiBus.connect(bus);
        const origBus = ctx.createGain();
        origBus.gain.value = originalLevel;
        origBus.connect(bus);
        // Ortak yankı: her iz enstrümanına göre bir miktar gönderir (piyano az, pedler çok, bas hiç).
        const reverb = ctx.createConvolver();
        reverb.buffer = reverbBuffer();
        const wet = ctx.createGain();
        wet.gain.value = 0.55;
        reverb.connect(wet).connect(midiBus);
        const startAt = offline ? 0 : ctx.currentTime + 0.06;
        if (!offline) prepareSamples(tracks);   // hazır olana kadar notalar sentezle çalınır
        const runTracks = tracks.map(t => ({ ...channel(t, midiBus, reverb), i: firstIndex(t.notes, offset) }));
        run = {
            bus, comp, midiBus, reverb, origBus, clickBus: bus, startAt, offset, segments: [{ startAt, offset }], tracks: runTracks,
            originals: originals.map(o => ({ ...o })), origins: [], duration, loop, metronome, beat: firstBeatIndex(metronome, offset), timer: 0
        };
        startOriginals(startAt, offset);
        // Sessiz işleme (dışa aktarma): zamanlayıcı yerine çağıran, pencere pencere besler.
        if (offline) return scheduleSegment;
        schedule();
        run.timer = setInterval(schedule, TICK_MS);
    }

    /** Bir izin ses kanalı: ses düzeyi, (otomatik tınıda) süzgeç, enstrüman ya da davul kiti. */
    function channel(t, destination, reverb = null) {
        const gain = ctx.createGain();
        const volume = t.volume ?? 1;
        gain.gain.value = t.enabled === false ? 0 : volume;
        let input = gain;
        const inst = INSTRUMENTS[t.instrument] || null;
        const timbre = TIMBRE[t.key] || TIMBRE.default;
        const drum = Boolean(t.drum) || t.instrument === "drums";
        const program = isRealistic() ? sampleProgram(t.instrument, t.key, drum) : null;
        if (timbre.cutoff && !inst && program === null) {
            const f = ctx.createBiquadFilter();
            f.type = "lowpass";
            f.frequency.value = timbre.cutoff;
            f.connect(gain);
            input = f;
        }
        gain.connect(destination);
        const kit = DRUM_KITS[t.instrument] || DRUM_KITS.standard;
        const send = drum ? kit.reverb ?? 0.08 : inst ? inst.reverb ?? 0.15 : 0.05;
        if (reverb && send > 0) {
            const s = ctx.createGain();
            s.gain.value = send;
            gain.connect(s).connect(reverb);
        }
        return { key: t.key, enabled: t.enabled !== false, volume, notes: t.notes, gain, input, inst, drum, kit, program };
    }

    /** Tek bir notayı hemen çalar (klavyeye ya da notaya tıklayınca). */
    function audition(track, pitch, velocity = 100, fx) {
        ensure();
        if (ctx.state === "suspended") ctx.resume();
        const tr = channel({ ...track, enabled: true, notes: [] }, ctx.destination);
        const t0 = ctx.currentTime + 0.01;
        const len = fx ? 1.2 : 0.4;   // vibrato, kısım ve fade kısa notada duyulmuyor
        prepareSamples([{ ...track, notes: [[pitch]] }]);
        voice(tr, [pitch, 0, len, velocity, fx], t0, t0 + len);
        setTimeout(() => tr.gain.disconnect(), 2500);
    }

    function stop() {
        if (!run) return;
        const r = run;
        run = null;
        clearInterval(r.timer);
        for (const o of r.origins) { try { o.src.stop(); } catch { /* başlamamış olabilir */ } }
        // Zamanlanmış sesler kesik bitmesin diye veri yolunu hızla kıs, sonra ayır.
        r.bus.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
        setTimeout(() => { r.bus.disconnect(); r.comp.disconnect(); }, 120);
    }

    return {
        play, stop, audition,
        get playing() { return Boolean(run); },
        // Çıkış gecikmesi düşülür: oynatma çizgisi duyulan sesle aynı yerde kalsın.
        time() {
            if (!run) return null;
            const heard = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
            // Döngüde sıradaki tur önceden kurulur; duyulan tur, başlangıcı geçilmiş son turdur.
            const s = run.segments.findLast(x => x.startAt <= heard) || run.segments[0];
            return s.offset + Math.max(0, heard - s.startAt);
        },
        setTrackEnabled(key, on) {
            const tr = run?.tracks.find(t => t.key === key);
            if (!tr) return;
            tr.enabled = on;
            tr.gain.gain.setTargetAtTime(on ? tr.volume : 0, ctx.currentTime, 0.01);
        },
        /** Çalarken enstrümanı değiştirir: eski ses kısılır, süren ve sıradaki notalar yenisiyle aynı yerden devam eder. */
        setTrackInstrument(key, instrument) {
            const i = run ? run.tracks.findIndex(t => t.key === key) : -1;
            if (i < 0) return;
            const old = run.tracks[i], now = ctx.currentTime;
            // Döngünün sıradaki turu önceden kurulduysa bu turun sonu eski sesle biter, yenisi tur başında girer.
            const at = Math.max(now, run.startAt);
            prepareSamples([{ ...old, instrument }]);
            run.tracks[i] = { ...channel({ ...old, instrument }, run.midiBus, run.reverb), i: firstIndex(old.notes, run.offset + at - run.startAt) };
            old.gain.gain.setTargetAtTime(0, at, 0.015);
            setTimeout(() => old.gain.disconnect(), (at - now) * 1000 + 150);
            schedule();
        },
        setTrackVolume(key, volume) {
            const tr = run?.tracks.find(t => t.key === key);
            if (!tr) return;
            tr.volume = volume;
            tr.gain.gain.setTargetAtTime(tr.enabled ? volume : 0, ctx.currentTime, 0.02);
        },
        setOriginalLevel(level) {
            run?.origBus.gain.setTargetAtTime(level, ctx.currentTime, 0.02);
        },
        setMidiLevel(level) {
            run?.midiBus.gain.setTargetAtTime(level, ctx.currentTime, 0.02);
        },
        setOriginalEnabled(key, on) {
            if (!run) return;
            for (const o of run.originals) if (o.key === key) o.enabled = on;
            for (const o of run.origins) if (o.key === key) o.gain.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.01);
        },
        /** Orijinal sesi bu bağlamın hızında çözer (önizlemede üst üste çalmak için). */
        async decode(arrayBuffer) { return ensure().decodeAudioData(arrayBuffer); },
        close() { stop(); ctx?.close(); ctx = null; }
    };
}

/** İzleri çalmadan ses tamponuna işler (stereo). */
/** master: false → ana kompresör atlanır (stem'ler: toplandıklarında sıkıştırma iki kez uygulanmasın). */
export async function renderMix({ tracks, duration, sampleRate = 44100, master = true }) {
    await prepareSamples(tracks);
    const context = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);
    const feed = createPreview({ context }).play({ tracks, offset: 0, duration, offline: true, master });
    // Binlerce osilatör baştan kurulursa işleme çok yavaşlar: her saniye yalnız sıradaki iki saniye kurulur.
    feed(0, 2);
    for (let at = 1; at < duration; at++) context.suspend(at).then(() => { feed(at, at + 2); context.resume(); });
    return context.startRendering();
}
