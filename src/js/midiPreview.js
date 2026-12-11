// MIDI önizleme: notalar Web Audio ile basit bir sentezle çalınır, istenirse orijinal ses altta.
// Notalar ileriye dönük küçük bir pencerede zamanlanır; binlerce osilatör baştan kurulmaz.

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
// Seçilebilir enstrümanlar: katmanlar (osilatör tipi, harmonik çarpanı m, seviye g, detune cents),
// zarf (attack sn, sustain oranı, tau = sönme zaman sabiti sn, release sn), isteğe bağlı filtre ve vibrato.
// sustain 0 ise nota vurmalı çalgı gibi kendiliğinden söner.
export const INSTRUMENTS = {
    piano: { level: 0.3, layers: [{ type: "triangle", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.35 }, { type: "sine", m: 3, g: 0.12 }], attack: 0.004, sustain: 0, tau: 0.8, release: 0.12 },
    epiano: { level: 0.3, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.4, cents: 4 }, { type: "sine", m: 7, g: 0.05 }], attack: 0.004, sustain: 0, tau: 0.7, release: 0.15 },
    organ: { level: 0.15, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.5 }, { type: "sine", m: 4, g: 0.25 }, { type: "sine", m: 0.5, g: 0.5 }], attack: 0.012, sustain: 1, tau: 0.05, release: 0.04 },
    guitar: { level: 0.2, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "triangle", m: 2, g: 0.3 }], attack: 0.002, sustain: 0, tau: 0.6, release: 0.1, cutoff: 2600 },
    bass: { level: 0.24, layers: [{ type: "sawtooth", m: 1, g: 1 }, { type: "square", m: 0.5, g: 0.5 }], attack: 0.006, sustain: 0.6, tau: 0.3, release: 0.08, cutoff: 700 },
    strings: { level: 0.11, layers: [{ type: "sawtooth", m: 1, g: 1, cents: -8 }, { type: "sawtooth", m: 1, g: 1, cents: 8 }], attack: 0.14, sustain: 1, tau: 0.1, release: 0.25, cutoff: 2400 },
    flute: { level: 0.3, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 2, g: 0.1 }], attack: 0.07, sustain: 1, tau: 0.1, release: 0.1, vibrato: 7 },
    lead: { level: 0.12, layers: [{ type: "square", m: 1, g: 1 }, { type: "sawtooth", m: 1, g: 0.7, cents: 7 }], attack: 0.01, sustain: 0.8, tau: 0.2, release: 0.07, cutoff: 3200 },
    bell: { level: 0.24, layers: [{ type: "sine", m: 1, g: 1 }, { type: "sine", m: 3, g: 0.3 }, { type: "sine", m: 5.4, g: 0.15 }], attack: 0.002, sustain: 0, tau: 0.5, release: 0.2 }
};
export const INSTRUMENT_KEYS = ["auto", ...Object.keys(INSTRUMENTS)];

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
    }
};
export const DRUM_KIT_KEYS = Object.keys(DRUM_KITS);

const KICKS = new Set([35, 36]), SNARES = new Set([37, 38, 39, 40]), TOMS = { 41: 80, 43: 95, 45: 115, 47: 135, 48: 160, 50: 190 };
function drumVoice(p, kit) {
    if (KICKS.has(p)) return { kind: "kick", ...kit.kick };
    if (SNARES.has(p)) return { kind: "snare", ...kit.snare, ...(p === 37 ? { decay: 0.06, noise: 0.4 } : null) };
    if (TOMS[p]) return { kind: "tom", f0: TOMS[p] * kit.tom.scale, sweep: 2.6, sweepT: 0.08, decay: kit.tom.decay };
    if (p === 42 || p === 44) return { kind: "noise", ...kit.hat };
    if (p === 46) return { kind: "noise", ...kit.open };
    if (p === 51 || p === 53 || p === 59) return { kind: "noise", ...kit.ride };
    return { kind: "noise", ...kit.crash };   // crash, splash, china ve diğerleri
}

const hz = p => 440 * 2 ** ((p - 69) / 12);
const VIB_CENTS = 60;   // vibrato derinliği 1 iken ± sapma (cent)

export function createPreview({ onEnded } = {}) {
    let ctx = null;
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

    /** Nota ayarları: pan için ayrı panner, vibrato için cent cinsinden LFO (osilatörün detune'üne bağlanır). */
    function noteOut(tr, n) {
        const pan = n[4]?.pan;
        if (!pan) return tr.input;
        const p = ctx.createStereoPanner();
        p.pan.value = pan;
        p.connect(tr.input);
        return p;
    }
    function noteVibrato(n, t0, stopAt) {
        const vib = n[4]?.vib;
        if (!vib) return null;
        const lfo = ctx.createOscillator(), g = ctx.createGain();
        lfo.frequency.value = n[4].rate || 5.5;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(vib * VIB_CENTS, t0 + 0.12);
        lfo.connect(g);
        lfo.start(t0);
        lfo.stop(stopAt);
        return g;
    }
    const tune = n => n[4]?.tune || 0;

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
        const noiseSrc = (type, cut, gainNode, stopAt) => {
            const src = ctx.createBufferSource();
            src.buffer = noiseBuffer();
            const f = ctx.createBiquadFilter();
            f.type = type;
            f.frequency.value = cut;
            if (type === "bandpass") f.Q.value = 0.8;
            src.connect(f).connect(gainNode);
            src.start(t0, Math.random() * 0.5);
            src.stop(stopAt);
        };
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

    function schedule() {
        if (!run) return;
        const now = ctx.currentTime;
        const until = now + LOOKAHEAD;
        for (const tr of run.tracks) {
            const notes = tr.notes;
            while (tr.i < notes.length) {
                const n = notes[tr.i];
                const t0 = run.startAt + (n[1] - run.offset);
                if (t0 > until) break;
                tr.i++;
                const t1 = run.startAt + (n[2] - run.offset);
                // Geç kalan ya da oynatma konumundan önce başlamış nota: hâlâ sürüyorsa kalan kısmı çalınır.
                const at = Math.max(t0, now, run.startAt);
                if (t1 - at < 0.05 && !(tr.drum && at - t0 < 0.03)) continue;
                voice(tr, n, at, t1);
            }
        }
        if (run.duration && now - run.startAt + run.offset >= run.duration) {
            stop();
            onEnded?.();
        }
    }

    function voice(tr, n, t0, t1) {
        if (tr.drum) return voiceDrum(tr, n, t0);
        const inst = tr.inst;
        if (!inst) return voiceBasic(tr, n, t0, t1);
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
        let out = g;
        if (inst.cutoff) {
            const f = ctx.createBiquadFilter();
            f.type = "lowpass";
            f.frequency.value = Math.max(inst.cutoff, hz(n[0]) * 2.5);
            g.connect(f);
            out = f;
        }
        out.connect(noteOut(tr, n));
        const f0 = hz(n[0]);
        let lfoGain = null;
        const noteLfo = noteVibrato(n, t0, stopAt);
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
            osc.frequency.value = f0 * l.m;
            osc.detune.value = (l.cents || 0) + tune(n);
            lfoGain?.connect(osc.detune);
            noteLfo?.connect(osc.detune);
            const lg = ctx.createGain();
            lg.gain.value = l.g;
            osc.connect(lg).connect(g);
            osc.start(t0);
            osc.stop(stopAt);
        }
    }

    function voiceBasic(tr, n, t0, t1) {
        const timbre = TIMBRE[tr.key] || TIMBRE.default;
        const amp = timbre.level * velocityGain(n[3]);
        const osc = ctx.createOscillator();
        osc.type = timbre.type;
        osc.frequency.value = hz(n[0]);
        osc.detune.value = tune(n);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(amp, t0 + 0.006);
        g.gain.setTargetAtTime(amp * 0.55, t0 + 0.006, 0.25);
        const end = Math.max(t1, t0 + 0.04);
        g.gain.cancelAndHoldAtTime?.(end);
        g.gain.setTargetAtTime(0, end, 0.035);
        osc.connect(g).connect(noteOut(tr, n));
        noteVibrato(n, t0, end + 0.25)?.connect(osc.detune);
        osc.start(t0);
        osc.stop(end + 0.25);
    }

    /**
     * tracks: [{ key, notes (başlangıca göre sıralı), enabled, volume: 0–1.5, instrument: "auto" | INSTRUMENTS anahtarı }], offset: sn,
     * originals: [{ key, buffer: AudioBuffer, at: MIDI zaman çizelgesinde başladığı sn, enabled }],
     * originalLevel / midiLevel: 0–1, duration: sn
     */
    function play({ tracks, offset, originals = [], originalLevel = 0.55, midiLevel = 1, duration }) {
        stop();
        ensure();
        if (ctx.state === "suspended") ctx.resume();
        const bus = ctx.createGain();
        bus.gain.value = 0.9;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.ratio.value = 4;
        bus.connect(comp).connect(ctx.destination);
        const midiBus = ctx.createGain();
        midiBus.gain.value = midiLevel;
        midiBus.connect(bus);
        const origBus = ctx.createGain();
        origBus.gain.value = originalLevel;
        origBus.connect(bus);
        const startAt = ctx.currentTime + 0.06;
        const runTracks = tracks.map(t => {
            const gain = ctx.createGain();
            const volume = t.volume ?? 1;
            gain.gain.value = t.enabled ? volume : 0;
            let input = gain;
            const inst = INSTRUMENTS[t.instrument] || null;
            const timbre = TIMBRE[t.key] || TIMBRE.default;
            if (timbre.cutoff && !inst) {
                const f = ctx.createBiquadFilter();
                f.type = "lowpass";
                f.frequency.value = timbre.cutoff;
                f.connect(gain);
                input = f;
            }
            gain.connect(midiBus);
            // İlk çalınacak nota: oynatma konumunda hâlâ süren ilk nota (duraklatıp devam edince
            // uzun nota susmasın). Notalar başlangıca göre sıralı; bitmiş olanlar schedule'da atlanır.
            let i = 0;
            while (i < t.notes.length && t.notes[i][1] < offset - 30) i++;
            const drum = Boolean(t.drum) || t.instrument === "drums";
            return { key: t.key, enabled: t.enabled, volume, notes: t.notes, i, gain, input, inst, drum, kit: DRUM_KITS[t.instrument] || DRUM_KITS.standard };
        });
        const origins = [];
        for (const o of originals) {
            const from = offset - o.at;
            if (!o.buffer || from >= o.buffer.duration) continue;
            const src = ctx.createBufferSource();
            const gain = ctx.createGain();
            src.buffer = o.buffer;
            gain.gain.value = o.enabled ? 1 : 0;
            src.connect(gain).connect(origBus);
            src.start(startAt + Math.max(0, -from), Math.max(0, from));
            origins.push({ key: o.key, src, gain });
        }
        run = { bus, comp, midiBus, origBus, startAt, offset, tracks: runTracks, origins, duration, timer: 0 };
        schedule();
        run.timer = setInterval(schedule, TICK_MS);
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
        play, stop,
        get playing() { return Boolean(run); },
        // Çıkış gecikmesi düşülür: oynatma çizgisi duyulan sesle aynı yerde kalsın.
        time: () => (run ? Math.max(run.offset, run.offset + ctx.currentTime - run.startAt - (ctx.outputLatency || ctx.baseLatency || 0)) : null),
        setTrackEnabled(key, on) {
            const tr = run?.tracks.find(t => t.key === key);
            if (!tr) return;
            tr.enabled = on;
            tr.gain.gain.setTargetAtTime(on ? tr.volume : 0, ctx.currentTime, 0.01);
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
            const o = run?.origins.find(x => x.key === key);
            if (o) o.gain.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.01);
        },
        /** Orijinal sesi bu bağlamın hızında çözer (önizlemede üst üste çalmak için). */
        async decode(arrayBuffer) { return ensure().decodeAudioData(arrayBuffer); },
        close() { stop(); ctx?.close(); ctx = null; }
    };
}
