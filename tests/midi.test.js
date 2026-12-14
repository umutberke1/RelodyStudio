const test = require("node:test");
const assert = require("node:assert/strict");
const ort = require("onnxruntime-node");
const bp = require("../electron/engine/basicPitch");
const { detectTempo } = require("../electron/engine/tempo");
const { writeMidi, cropSong, PPQ } = require("../electron/engine/midiFile");

/* ---------- küçük SMF okuyucu (yalnızca test için) ---------- */
function readMidi(buf) {
    assert.equal(buf.toString("ascii", 0, 4), "MThd");
    const format = buf.readUInt16BE(8), ntrks = buf.readUInt16BE(10), division = buf.readUInt16BE(12);
    let pos = 14;
    const tracks = [];
    for (let k = 0; k < ntrks; k++) {
        assert.equal(buf.toString("ascii", pos, pos + 4), "MTrk");
        const len = buf.readUInt32BE(pos + 4);
        let p = pos + 8;
        const end = p + len;
        let tick = 0, status = 0;
        const events = [];
        const vlq = () => { let v = 0, b; do { b = buf[p++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
        while (p < end) {
            tick += vlq();
            if (buf[p] & 0x80) status = buf[p++];
            if (status === 0xff) {
                const type = buf[p++], l = vlq();
                events.push({ tick, meta: type, data: buf.subarray(p, p + l) });
                p += l;
            } else {
                const kind = status & 0xf0, ch = status & 0x0f;
                if (kind === 0xc0) events.push({ tick, kind, ch, a: buf[p++] });
                else { events.push({ tick, kind, ch, a: buf[p++], b: buf[p++] }); }
            }
        }
        tracks.push(events);
        pos = end;
    }
    return { format, ntrks, division, tracks };
}

test("writeMidi: format 1, tempo izi, kaynak başına iz ve kanal", () => {
    const tracks = Array.from({ length: 11 }, (_, i) => ({ name: `T${i}`, program: i, notes: [[60 + i, 0.5, 1, 100]] }));
    const m = readMidi(writeMidi({ name: "Şarkı", bpm: 120, tracks }));
    assert.equal(m.format, 1);
    assert.equal(m.ntrks, 12);
    assert.equal(m.division, PPQ);
    const tempo = m.tracks[0].find(e => e.meta === 0x51).data;
    assert.equal((tempo[0] << 16) | (tempo[1] << 8) | tempo[2], 500000);
    assert.equal(m.tracks[0].find(e => e.meta === 0x03).data.toString("utf8"), "Şarkı");
    const channels = m.tracks.slice(1).map(tr => tr.find(e => e.kind === 0x90).ch);
    assert.ok(!channels.includes(9), "kanal 10 davula ayrılır");
    assert.equal(new Set(channels).size, 11);
    const on = m.tracks[1].find(e => e.kind === 0x90);
    const off = m.tracks[1].find(e => e.kind === 0x80);
    assert.equal(on.tick, 480);      // 0,5 sn @120 BPM = 1 vuruş
    assert.equal(off.tick, 960);
    assert.equal(m.tracks[1].find(e => e.kind === 0xc0).a, 0);
});

test("writeMidi: aynı perdede çakışma kesilir, aynı anda önce note-off", () => {
    const m = readMidi(writeMidi({ bpm: 60, tracks: [{ name: "a", notes: [[64, 0, 2, 90], [64, 1, 3, 90], [67, 2, 3, 80]] }] }));
    const ev = m.tracks[1].filter(e => e.kind === 0x90 || e.kind === 0x80);
    const on64 = ev.filter(e => e.a === 64 && e.kind === 0x90).map(e => e.tick);
    const off64 = ev.filter(e => e.a === 64 && e.kind === 0x80).map(e => e.tick);
    assert.deepEqual(on64, [0, 480]);
    assert.deepEqual(off64, [480, 1440]);
    const at480 = ev.filter(e => e.tick === 480);
    assert.equal(at480[0].kind, 0x80);
});

test("writeMidi: kuantize ilk vuruşa göre ızgaraya oturtur", () => {
    // 120 BPM, ilk vuruş 0,1 sn → ızgara 96 tick kaymalı; 1/16 = 120 tick
    const m = readMidi(writeMidi({ bpm: 120, firstBeat: 0.1, quantize: 1 / 4, tracks: [{ name: "a", notes: [[60, 0.33, 0.52, 90]] }] }));
    const on = m.tracks[1].find(e => e.kind === 0x90), off = m.tracks[1].find(e => e.kind === 0x80);
    assert.equal((on.tick - 96) % 120, 0);
    assert.equal((off.tick - 96) % 120, 0);
    assert.ok(off.tick > on.tick);
});

test("frameTime: sıfırdan başlar ve tekdüze artar", () => {
    assert.equal(bp.frameTime(0), 0);
    let prev = -1;
    for (let f = 0; f < 2000; f++) { const t = bp.frameTime(f); assert.ok(t > prev); prev = t; }
    assert.ok(Math.abs(bp.frameTime(1000) - 1000 * 256 / 22050) < 0.12);
});

test("decodeNotes: başlangıç + sürekli kare tek nota verir; kısa olan atılır", () => {
    const n = 100, P = bp.N_PITCH;
    const frames = new Float32Array(n * P), onsets = new Float32Array(n * P);
    const p = 60 - bp.MIDI_OFFSET;
    for (let t = 10; t < 40; t++) frames[t * P + p] = 0.8;
    onsets[10 * P + p] = 0.9;
    const q = 70 - bp.MIDI_OFFSET;   // çok kısa nota
    for (let t = 60; t < 63; t++) frames[t * P + q] = 0.8;
    onsets[60 * P + q] = 0.9;
    const notes = bp.decodeNotes(frames, onsets, n, { minNoteLen: 5, inferOnsets: false });
    assert.equal(notes.length, 1);
    assert.equal(notes[0].pitch, 60);
    assert.equal(notes[0].start, 10);
    assert.equal(notes[0].end, 40);
});

test("monophonic ve hayalet armonik temizliği", () => {
    const mono = bp.monophonic([
        { pitch: 60, start: 0, end: 50, amp: 0.8 },
        { pitch: 62, start: 30, end: 80, amp: 0.7 },   // öncekini keser
        { pitch: 72, start: 35, end: 45, amp: 0.2 }    // zayıf, içerde: atılır
    ], 5);
    assert.deepEqual(mono.map(n => [n.pitch, n.start, n.end]), [[60, 0, 30], [62, 30, 80]]);
    const clean = bp.removeGhostHarmonics([
        { pitch: 48, start: 0, end: 40, amp: 0.9 },
        { pitch: 76, start: 1, end: 30, amp: 0.4 },    // +28: 5. armonik
        { pitch: 52, start: 0, end: 40, amp: 0.85 }    // gerçek akor notası
    ]);
    assert.deepEqual(clean.map(n => n.pitch), [48, 52]);
});

test("joinHeldNotes: zayıf ataklı kuyruk birleşir, güçlü yeniden vuruş ayrı kalır", () => {
    const n = 80, p = 39;   // MIDI 60
    const frames = new Float32Array(n * bp.N_PITCH), onsets = new Float32Array(n * bp.N_PITCH);
    const set = (a, b, v) => { for (let t = a; t < b; t++) frames[t * bp.N_PITCH + p] = v; };
    // Nota sönerken kısa süre eşik altına iniyor, sonra zayıf bir atakla aynı seviyede sürüyor.
    set(0, 20, 0.5); set(20, 22, 0.25); set(22, 30, 0.4);
    onsets[22 * bp.N_PITCH + p] = 0.55;
    // Gerçek yeniden vuruş: güçlü atak, enerji yükseliyor.
    set(30, 32, 0.25); set(32, 50, 0.8);
    onsets[32 * bp.N_PITCH + p] = 0.95;
    // Orta güçte atak ama enerji belirgin yükseliyor: tekrarlanan nota, ayrı kalır.
    set(50, 52, 0.4); set(52, 70, 0.75);
    onsets[52 * bp.N_PITCH + p] = 0.7;
    const out = bp.joinHeldNotes([
        { pitch: 60, start: 0, end: 20, amp: 0.5 },
        { pitch: 60, start: 22, end: 30, amp: 0.4 },
        { pitch: 60, start: 32, end: 50, amp: 0.8 },
        { pitch: 60, start: 52, end: 70, amp: 0.75 }
    ], frames, onsets, n, { restrike: 0.6 });
    assert.deepEqual(out.map(x => [x.start, x.end]), [[0, 30], [32, 50], [52, 70]]);
});

test("mergeBlips: vibrato tepesi ve kayarak giriş tek notaya katılır", () => {
    const out = bp.mergeBlips([
        { pitch: 55, start: 0, end: 10, amp: 0.6 },
        { pitch: 56, start: 10, end: 20, amp: 0.5 },   // A-B-A: vibrato tepesi
        { pitch: 55, start: 20, end: 80, amp: 0.7 },
        { pitch: 61, start: 100, end: 108, amp: 0.5 }, // sessizlikten sonra kayarak giriş
        { pitch: 62, start: 108, end: 160, amp: 0.8 },
        { pitch: 64, start: 160, end: 170, amp: 0.7 }  // gerçek kısa nota: komşu değil, kalır
    ]);
    assert.deepEqual(out.map(x => [x.pitch, x.start, x.end]), [[55, 0, 80], [62, 100, 160], [64, 160, 170]]);
});

test("dropTailFragments: aynı perdenin ardından gelen kısa zayıf parça atılır, güçlü ve yalnız notalar kalır", () => {
    const out = bp.dropTailFragments([
        { pitch: 57, start: 0, end: 40, amp: 0.7 },
        { pitch: 57, start: 50, end: 59, amp: 0.33 },   // kuyruk parçası: atılır
        { pitch: 57, start: 70, end: 90, amp: 0.8 },    // zayıf değil: kalır
        { pitch: 76, start: 200, end: 208, amp: 0.35 }, // öncesinde aynı perde yok: kalır
        { pitch: 52, start: 0, end: 30, amp: 0.6 },
        { pitch: 52, start: 200, end: 210, amp: 0.34 }  // önceki nota çok uzakta: kalır
    ], { minAmp: 0.45 });
    assert.deepEqual(out.map(x => [x.pitch, x.start]), [[57, 0], [57, 70], [76, 200], [52, 0], [52, 200]]);
});

test("transcribe: gerçek modelle sentetik melodi doğru perde ve zamanlamayla çıkar", async () => {
    const SR = bp.SR;
    const melody = [60, 62, 64, 65, 67, 69, 71, 72, 48];
    const a = new Float32Array(Math.round((melody.length * 0.5 + 1) * SR));
    melody.forEach((m, k) => {
        const f = 440 * 2 ** ((m - 69) / 12), s0 = Math.round(k * 0.5 * SR);
        for (let i = 0; i < 0.45 * SR; i++) {
            const t = i / SR, env = Math.min(1, i / 200) * Math.exp(-t * 2);
            let v = 0;
            for (let h = 1; h <= 5; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
            a[s0 + i] += 0.3 * env * v;
        }
    });
    const session = await ort.InferenceSession.create(bp.MODEL_PATH, { executionProviders: ["cpu"] });
    const notes = await bp.transcribe(session, a, { minNoteMs: 80 }, { ort });
    assert.deepEqual(notes.map(n => n[0]), melody);
    notes.forEach((n, k) => {
        assert.ok(Math.abs(n[1] - k * 0.5) < 0.03, `nota ${k} başlangıcı ${n[1]}`);
        assert.ok(n[3] >= 1 && n[3] <= 127);
    });
    assert.deepEqual(await bp.transcribe(session, new Float32Array(SR * 3), {}, { ort }), [], "sessizlik boş döner");
});

test("detectTempo: 100 BPM tıklama izini bulur", () => {
    const SR = 22050, bpm = 100;
    const a = new Float32Array(SR * 20);
    for (let b = 0.25; b < 20; b += 60 / bpm) {
        const s0 = Math.round(b * SR);
        for (let i = 0; i < 800 && s0 + i < a.length; i++) a[s0 + i] = Math.sin(i * 0.3) * Math.exp(-i / 150);
    }
    const r = detectTempo(a, SR);
    assert.equal(r.bpm, 100);
    assert.ok(Math.abs(r.firstBeat - 0.25) < 0.03, `ilk vuruş ${r.firstBeat}`);
    assert.equal(detectTempo(new Float32Array(SR * 20), SR), null);
});

test("gateNotes: stem'in sessiz bölümündeki sızıntı ve zayıf notalar atılır", () => {
    const SR = bp.SR;
    const audio = new Float32Array(SR * 4);
    // 0–2 sn yüksek vokal, 2–4 sn çok kısık sızıntı (-50 dB)
    for (let i = 0; i < audio.length; i++) audio[i] = Math.sin(i * 0.05) * (i < SR * 2 ? 0.8 : 0.0025);
    const frame = sec => Math.round(sec * SR / 256);
    const notes = [
        { pitch: 60, start: frame(0.5), end: frame(1.0), amp: 0.7 },   // kalır
        { pitch: 62, start: frame(1.2), end: frame(1.5), amp: 0.1 },   // model emin değil: atılır
        { pitch: 64, start: frame(2.6), end: frame(3.2), amp: 0.7 }    // sessiz bölümde: atılır
    ];
    assert.deepEqual(bp.gateNotes(notes, audio, { db: -30, minAmp: 0.3 }).map(n => n.pitch), [60]);
});

/* ---------- tek ses izleyici, kare altı başlangıç, velocity ---------- */
function synthVoice(notes, total, { vib = 0, detune = 0, harm = 8 } = {}) {
    const SR = bp.SR;
    const a = new Float32Array(Math.round(total * SR));
    for (const [m, t0, dur, gain = 0.3] of notes) {
        const f = 440 * 2 ** ((m + detune - 69) / 12), s0 = Math.round(t0 * SR);
        let ph = 0;
        for (let i = 0; i < dur * SR && s0 + i < a.length; i++) {
            const t = i / SR, env = Math.min(1, i / 200) * Math.exp(-t * 0.3);
            ph += 2 * Math.PI * f * 2 ** (vib * Math.sin(2 * Math.PI * 5.5 * t) / 12) / SR;
            let v = 0;
            for (let h = 1; h <= harm; h++) v += Math.sin(ph * h) / h;
            a[s0 + i] += gain * env * v;
        }
    }
    return a;
}

test("transcribe (mono): vibratolu vokal komşu yarım seslere bölünmez", async () => {
    const session = await ort.InferenceSession.create(bp.MODEL_PATH, { executionProviders: ["cpu"] });
    const melody = [57, 59, 60, 62, 64, 62, 60, 59];
    const audio = synthVoice(melody.map((m, k) => [m, 0.3 + k * 0.6, 0.55]), 6, { vib: 0.6 });
    const notes = await bp.transcribe(session, audio, { mono: true, minNoteMs: 60, minFreq: 75, maxFreq: 1100 }, { ort });
    assert.deepEqual(notes.map(n => n[0]), melody);
    for (let i = 1; i < notes.length; i++) assert.ok(notes[i][1] >= notes[i - 1][2] - 1e-6, "tek seste çakışma yok");
});

test("transcribe (mono): aynı perdede ayrık tekrarlar ayrı nota kalır", async () => {
    const session = await ort.InferenceSession.create(bp.MODEL_PATH, { executionProviders: ["cpu"] });
    const audio = synthVoice([[55, 0.3, 0.4], [55, 0.8, 0.4], [55, 1.3, 0.4]], 2.5);
    const notes = await bp.transcribe(session, audio, { mono: true, minNoteMs: 60, minFreq: 30, maxFreq: 600 }, { ort });
    assert.deepEqual(notes.map(n => n[0]), [55, 55, 55]);
});

test("transcribe: velocity gerçek ses seviyesini izler", async () => {
    const session = await ort.InferenceSession.create(bp.MODEL_PATH, { executionProviders: ["cpu"] });
    const gains = [0.05, 0.1, 0.2, 0.4, 0.8];
    const audio = synthVoice(gains.map((g, k) => [60, 0.3 + k * 0.6, 0.5, g]), 4, { harm: 5 });
    const vel = (await bp.transcribe(session, audio, {}, { ort })).map(n => n[3]);
    assert.equal(vel.length, gains.length);
    for (let i = 1; i < vel.length; i++) assert.ok(vel[i] > vel[i - 1] + 5, `velocity artmalı: ${vel}`);
});

test("transcribe: velocityFromLevel kapalıyken tüm notalar sabit şiddette", async () => {
    const session = await ort.InferenceSession.create(bp.MODEL_PATH, { executionProviders: ["cpu"] });
    const audio = synthVoice([0.1, 0.8].map((g, k) => [60, 0.3 + k * 0.6, 0.5, g]), 2, { harm: 5 });
    const vel = (await bp.transcribe(session, audio, { velocityFromLevel: false }, { ort })).map(n => n[3]);
    assert.equal(vel.length, 2);
    assert.equal(new Set(vel).size, 1);
    assert.equal(require("../electron/midi").sourceOptions("mix", { velocityFromLevel: false }).velocityFromLevel, false);
});

test("onsetOffset: tepeye parabol oturtur, tepe değilse 0", () => {
    const n = 5, on = new Float32Array(n * bp.N_PITCH);
    const set = (t, v) => { on[t * bp.N_PITCH + 10] = v; };
    set(1, 0.4); set(2, 0.9); set(3, 0.8);
    const d = bp.onsetOffset(on, n, 2, 10);
    assert.ok(d > 0 && d < 0.5, `sonraki kareye doğru kaymalı: ${d}`);
    assert.equal(bp.onsetOffset(on, n, 1, 10), 0);
});

test("sourceOptions: tam şarkıda kapı yok, diğer stem'lerde sessiz bölüm kapısı", () => {
    const { sourceOptions } = require("../electron/midi");
    assert.equal(sourceOptions("mix", {}).gate, null);
    for (const key of ["other", "accompaniment", "instruments", "remaining"]) {
        assert.deepEqual(sourceOptions(key, {}).gate, { db: -45, minAmp: 0, absDb: -55 }, key);
    }
    // Davul perde modeline gitmez: vuruş algılayıcıya duyarlılıkla gider.
    assert.deepEqual(sourceOptions("drums", { sensitivity: 70 }), { drums: true, sensitivity: 70 });
    assert.equal(sourceOptions("vocals", {}).gate.db, -22);
    assert.equal(sourceOptions("bass", {}).gate.db, -30);
});

test("writeMidi: davul izi kanal 10'a, program değişikliği olmadan; diğerleri kanal 10'u atlar", () => {
    const tracks = [
        { name: "Davul", program: 0, drum: true, notes: [[36, 0, 0.1, 100]] },
        ...Array.from({ length: 10 }, (_, i) => ({ name: `T${i}`, program: i, notes: [[60, 0, 0.5, 90]] }))
    ];
    const m = readMidi(writeMidi({ name: "x", bpm: 120, tracks }));
    assert.equal(m.tracks[1].find(e => e.kind === 0x90).ch, 9);
    assert.equal(m.tracks[1].find(e => e.kind === 0xc0), undefined);
    const melodic = m.tracks.slice(2).map(tr => tr.find(e => e.kind === 0x90).ch);
    assert.deepEqual(melodic, [0, 1, 2, 3, 4, 5, 6, 7, 8, 10]);
});

test("writeMidi: davul kiti seçiliyse kanal 10'a GS kit program numarası yazılır", () => {
    const m = readMidi(writeMidi({ name: "x", bpm: 120, tracks: [{ name: "Davul", program: 25, drum: true, notes: [[36, 0, 0.1, 100]] }] }));
    const pc = m.tracks[1].find(e => e.kind === 0xc0);
    assert.equal(pc.ch, 9);
    assert.equal(pc.a, 25);
});

test("writeMidi: nota ayarları notadan önce pan, modülasyon, vibrato hızı ve pitch bend olarak yazılır", () => {
    const tracks = [{ name: "V", program: 0, notes: [[60, 0, 0.5, 90, { pan: -1, vib: 1, rate: 7.5, tune: 50 }], [62, 0.5, 1, 90]] }];
    const ev = readMidi(writeMidi({ name: "x", bpm: 120, tracks })).tracks[1];
    const cc = num => ev.filter(e => e.kind === 0xb0 && e.a === num).map(e => [e.tick, e.b]);
    assert.deepEqual(cc(10), [[0, 1], [480, 64]]);
    assert.deepEqual(cc(1), [[0, 127], [480, 0]]);
    assert.deepEqual(cc(76).map(x => x[1]), [92, 64]);
    const bends = ev.filter(e => e.kind === 0xe0).map(e => e.a | (e.b << 7));
    assert.deepEqual(bends, [8192 + 2048, 8192]);
    // Denetleyici notadan önce gelir.
    const first = ev.findIndex(e => e.kind === 0x90);
    assert.ok(ev.findIndex(e => e.kind === 0xb0) < first);
    // Ayarsız izde denetleyici yazılmaz.
    const plain = readMidi(writeMidi({ name: "x", bpm: 120, tracks: [{ name: "P", program: 0, notes: [[60, 0, 0.5, 90]] }] })).tracks[1];
    assert.equal(plain.filter(e => e.kind === 0xb0 || e.kind === 0xe0).length, 0);
});

test("writeMidi: kısım aralığı ve fade, nota içinde denetleyici olayları yazar", () => {
    const notes = [[60, 0, 1, 90, { vib: 1, vibAt: [0.5, 0.75], fadeIn: 0.25, fadeOut: 0.25 }], [62, 1, 1.5, 90]];
    const ev = readMidi(writeMidi({ name: "x", bpm: 120, tracks: [{ name: "V", program: 0, notes }] })).tracks[1];
    const cc = num => ev.filter(e => e.kind === 0xb0 && e.a === num).map(e => [e.tick, e.b]);
    assert.deepEqual(cc(1), [[480, 127], [720, 0]]);
    const expr = cc(11);
    assert.deepEqual(expr[0], [0, 0]);
    assert.ok(expr.some(([tick, v]) => tick === 240 && v === 127));
    assert.deepEqual(expr.slice(-2), [[959, 0], [960, 127]]);   // sonraki nota tam sesle başlar
});

/** Sentetik davul kalıbı: 16 vuruş kick/snare, aralarda hi-hat, 8,6 sn'de zil. gain: vuruş genliği. */
function drumPattern(gain = 0.5, kickGain = () => 1) {
    const { SR } = require("../electron/engine/drums");
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
    const a = new Float32Array(SR * 10);
    let prev = 0;
    const hit = (kind, t, g = 1) => {
        const i0 = Math.round(t * SR);
        for (let i = 0; i < SR * 0.6 && i0 + i < a.length; i++) {
            const x = i / SR;
            let v = 0;
            if (kind === "k") v = Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-x * 40)) * x) * Math.exp(-x * 12);
            else if (kind === "s") v = (0.6 * rnd() + 0.4 * Math.sin(2 * Math.PI * 190 * x)) * Math.exp(-x * 22);
            else { const n = rnd(); v = (n - prev) * (kind === "h" ? 0.7 * Math.exp(-x * 60) : 0.5 * Math.exp(-x * 3)); prev = n; }
            a[i0 + i] += gain * g * v;
        }
    };
    const expect = { kick: [], snare: [], hat: [] };
    for (let b = 0; b < 16; b++) {
        const t = 0.5 + b * 0.5;
        if (b % 2 === 0) { hit("k", t, kickGain(b)); expect.kick.push(t); } else { hit("s", t); expect.snare.push(t); }
        hit("h", t + 0.25); expect.hat.push(t + 0.25);
    }
    hit("c", 8.6);
    return { audio: a, expect };
}

test("transcribeDrums: sentetik kick, snare, hi-hat ve zil doğru sınıf ve zamanla çıkar", () => {
    const { transcribeDrums, GM } = require("../electron/engine/drums");
    const { audio: a, expect } = drumPattern();
    const notes = transcribeDrums(a, { sensitivity: 50 });
    const times = pitch => notes.filter(n => n[0] === pitch).map(n => n[1]);
    const close = (got, want) => {
        assert.equal(got.length, want.length, `${got} / ${want}`);
        got.forEach((g, i) => assert.ok(Math.abs(g - want[i]) < 0.015, `${g} ≈ ${want[i]}`));
    };
    close(times(GM.kick), expect.kick);
    close(times(GM.snare), expect.snare);
    close(times(GM.hatClosed), expect.hat);
    close(times(GM.crash), [8.6]);
    assert.ok(notes.every(n => n[3] >= 1 && n[3] <= 127 && n[2] > n[1]));
});

test("transcribeDrums: sessizlik nota üretmez", () => {
    const { transcribeDrums, SR } = require("../electron/engine/drums");
    assert.deepEqual(transcribeDrums(new Float32Array(SR * 3), {}), []);
});

test("levelsToVelocities: 6 dB kısık nota ≈ 0,71 kat velocity, referans 112, sınırlar 1–127", () => {
    const { levelsToVelocities } = require("../electron/engine/velocity");
    assert.deepEqual(levelsToVelocities([-10, -16, -50, 20], { ref: -10 }), [112, 79, 11, 127]);
    assert.deepEqual(levelsToVelocities([-200], { ref: 0 }), [1]);
    assert.deepEqual(levelsToVelocities([]), []);
});

test("transcribeDrums: velocity vuruş seviyesini izler, başka sınıfın seviyesinden etkilenmez", () => {
    const { transcribeDrums, GM } = require("../electron/engine/drums");
    // Kick'ler sırayla tam ve yarım genlikte (-6 dB); hi-hat ve snare sabit.
    const { audio } = drumPattern(0.5, b => (b % 4 === 0 ? 1 : 0.5));
    const notes = transcribeDrums(audio, { sensitivity: 50 });
    const vel = p => notes.filter(n => n[0] === p).map(n => n[3]);
    const kicks = vel(GM.kick);
    assert.equal(kicks.length, 8);
    for (let i = 0; i < kicks.length; i += 2) {
        const r = kicks[i + 1] / kicks[i];
        assert.ok(r > 0.6 && r < 0.82, `-6 dB kick oranı ${r.toFixed(2)} (${kicks})`);
    }
    for (const p of [GM.snare, GM.hatClosed]) {
        const v = vel(p);
        // Aynı şiddetteki vuruşlar arasında < 2 dB (velocity oranı < 10^(2/40)); -6 dB kick farkı ≈ 0,71 kat.
        assert.ok(Math.max(...v) / Math.min(...v) < 1.12, `sabit vuruşlar ≈ sabit velocity: ${v}`);
    }
});

test("transcribeDrums: davulsuz şarkının boş stem'indeki ayırma artığı nota üretmez, kısık gerçek davul kalır", () => {
    const { transcribeDrums } = require("../electron/engine/drums");
    // Gerçek bir davulsuz şarkıda (MFÖ) stem ≈ -75 dBFS'de 3341 nota veriyordu: aynı kalıp -60 dB'de.
    assert.deepEqual(transcribeDrums(drumPattern(0.0005).audio, { sensitivity: 50 }), []);
    assert.deepEqual(transcribeDrums(drumPattern(0.0005).audio, { sensitivity: 100 }), []);
    // -26 dB kısık ama duyulur davul: tüm vuruşlar kalır.
    assert.equal(transcribeDrums(drumPattern(0.025).audio, { sensitivity: 50 }).length, 16 + 16 + 1);
});

test("transcribe: mutlak kapı neredeyse sessiz stem'de nota bırakmaz, kapı yokken aynı ses nota verir", async () => {
    const session = await ort.InferenceSession.create(bp.MODEL_PATH, { executionProviders: ["cpu"] });
    const loud = synthVoice([[45, 0.3, 0.5], [48, 0.9, 0.5], [50, 1.5, 0.5]], 2.5, { harm: 5 });
    let peak = 0;
    for (const v of loud) peak = Math.max(peak, Math.abs(v));
    const faint = loud.map(v => v * 0.002 / peak);   // tepe -54 dBFS
    const opts = { mono: true, minNoteMs: 60, minFreq: 30, maxFreq: 600, gate: { db: -30, minAmp: 0.28 } };
    assert.ok((await bp.transcribe(session, faint, opts, { ort })).length > 0, "kapısız artık nota veriyor");
    assert.deepEqual(await bp.transcribe(session, faint, { ...opts, gate: { ...opts.gate, absDb: -55 } }, { ort }), []);
    assert.equal((await bp.transcribe(session, loud, { ...opts, gate: { ...opts.gate, absDb: -55 } }, { ort })).length, 3);
    const { sourceOptions } = require("../electron/midi");
    assert.equal(sourceOptions("bass", {}).gate.absDb, -55);
    assert.equal(sourceOptions("mix", {}).gate, null);
});

test("importData: yazılan .mid geri okununca izler, adlar, davul kanalı ve zamanlar korunur", () => {
    const { importData } = require("../electron/midi");
    const bytes = writeMidi({ name: "x", bpm: 90, tracks: [
        { name: "Piyano", program: 4, notes: [[60, 0.5, 1, 100], [64, 1, 2, 70]] },
        { name: "Davul", drum: true, notes: [[36, 0, 0.1, 110]] }
    ] });
    const { data, skipped } = importData(bytes, "x.mid");
    assert.equal(skipped, 0);
    assert.equal(data.bpm, 90);
    assert.deepEqual(data.tracks.map(t => [t.key, t.name, t.program, Boolean(t.drum)]), [["t1", "Piyano", 4, false], ["t2", "Davul", 0, true]]);
    const [a, b] = data.tracks[0].notes;
    assert.deepEqual([a[0], a[3], b[0], b[3]], [60, 100, 64, 70]);
    for (const [got, want] of [[a[1], 0.5], [a[2], 1], [b[2], 2]]) assert.ok(Math.abs(got - want) < 0.005);
});

test("parseMidi: format 0, running status, tempo değişimi ve sıfır hızlı note-on", () => {
    const { parseMidi } = require("../electron/engine/midiRead");
    const track = [
        0, 0x90, 60, 80,                              // 120 BPM (varsayılan)
        0x60, 60, 0,                                  // running status, 96 tik sonra kapanır
        0, 0xff, 0x51, 3, 0x0f, 0x42, 0x40,           // 60 BPM
        0, 0x90, 62, 90,
        0x60, 0x80, 62, 0,
        0, 0xff, 0x2f, 0
    ];
    const bytes = Buffer.from([...Buffer.from("MThd"), 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, ...Buffer.from("MTrk"), 0, 0, 0, track.length, ...track]);
    assert.deepEqual(parseMidi(bytes).tracks[0].notes, [[60, 0, 0.5, 80], [62, 0.5, 1.5, 90]]);
});

test("parseMidi: MIDI olmayan ya da yarım dosya BAD_MIDI verir", () => {
    const { parseMidi } = require("../electron/engine/midiRead");
    assert.throws(() => parseMidi(Buffer.from("not a midi file at all")), { code: "BAD_MIDI" });
    const cut = writeMidi({ bpm: 120, tracks: [{ name: "a", notes: [[60, 0, 1, 90]] }] });
    assert.throws(() => parseMidi(cut.subarray(0, 24)), { code: "BAD_MIDI" });
});

test("cropSong: yalnızca döngüdeki notalar kalır, sınırda kesilip başa kaydırılır", () => {
    const song = cropSong({ bpm: 120, firstBeat: 0.1, tracks: [
        { name: "a", notes: [[60, 0, 1, 90], [62, 3, 5, 80], [64, 4.5, 5, 70], [65, 7, 9, 60], [67, 8, 9, 50]] },
        { name: "boş", notes: [[60, 0, 1, 90]] }
    ] }, { start: 4, end: 8 });
    assert.deepStrictEqual(song.tracks.map(t => t.notes), [[[62, 0, 1, 80], [64, 0.5, 1, 70], [65, 3, 4, 60]]]);
    assert.ok(Math.abs(song.firstBeat - 0.1) < 1e-9);   // 4 s = 2 ölçü: ızgara kaymaz
});

test("writeMidi: iz ses düzeyi CC7 olarak yazılır", () => {
    const track = volume => ({ name: "a", program: 0, volume, notes: [[60, 0, 1, 90]] });
    const bytes = writeMidi({ bpm: 120, tracks: [track(1), track(0.25), track(1.5), track(0)] });
    [[0xb0, 100], [0xb1, 50], [0xb2, 122], [0xb3, 0]].forEach(([status, v]) => assert.ok(bytes.includes(Buffer.from([status, 7, v]))));
});

test("writeMidi: bölüm işaretleri ve anahtar işareti tempo izine yazılır", () => {
    const tracks = [{ name: "a", notes: [[60, 0, 1, 90]] }];
    const m = readMidi(writeMidi({
        bpm: 120, tracks, key: { key: 9, mode: "minor" },
        markers: [{ time: 8, name: "Nakarat" }, { time: 0, name: "Giriş" }]
    }));
    const marks = m.tracks[0].filter(e => e.meta === 0x06).map(e => [e.tick, e.data.toString("utf8")]);
    assert.deepEqual(marks, [[0, "Giriş"], [8 * 2 * PPQ, "Nakarat"]]);
    const ks = m.tracks[0].find(e => e.meta === 0x59).data;
    assert.deepEqual([ks[0], ks[1]], [0, 1]);   // La minör: işaretsiz, minör
    const eb = readMidi(writeMidi({ bpm: 120, tracks, key: { key: 3, mode: "major" } })).tracks[0].find(e => e.meta === 0x59).data;
    assert.equal((eb[0] << 24) >> 24, -3);       // Mi bemol majör: 3 bemol
});

test("cropSong: süren bölümün işareti aralık başına taşınır, dışarıdakiler atılır", () => {
    const song = { bpm: 120, tracks: [{ name: "a", notes: [[60, 0, 20, 90]] }], markers: [{ time: 0, name: "A" }, { time: 4, name: "B" }, { time: 10, name: "C" }, { time: 20, name: "D" }] };
    assert.deepEqual(cropSong(song, { start: 6, end: 16 }).markers, [{ time: 0, name: "B" }, { time: 4, name: "C" }]);
});
