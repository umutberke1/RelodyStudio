// Standard MIDI File yazıcı: Format 1, 480 PPQ. İz 0 tempo ve ölçü; sonra kaynak başına bir iz.
const PPQ = 480;

function vlq(n) {
    const bytes = [n & 0x7f];
    while ((n >>= 7) > 0) bytes.unshift((n & 0x7f) | 0x80);
    return bytes;
}

const text = s => [...Buffer.from(String(s).slice(0, 120), "utf8")];

function chunk(type, data) {
    const head = Buffer.alloc(8);
    head.write(type, 0, "ascii");
    head.writeUInt32BE(data.length, 4);
    return Buffer.concat([head, Buffer.from(data)]);
}

/** [{ tick, data[] }] olaylarını delta zamanlı iz verisine çevirir; sonuna iz sonu ekler. */
function trackData(events) {
    const out = [];
    let last = 0;
    for (const e of events) {
        out.push(...vlq(e.tick - last), ...e.data);
        last = e.tick;
    }
    out.push(0, 0xff, 0x2f, 0);
    return out;
}

/**
 * song: { name, bpm, firstBeat, quantize (vuruş cinsinden ızgara, 0 = kapalı),
 *         tracks: [{ name, program, drum?, notes: [[pitch, start, end, velocity, fx?]] }] }
 * fx = { pan -1..1, vib 0..1, rate Hz, tune cent }: notadan hemen önce kanal denetleyicileri olarak yazılır
 * (CC10 pan, CC1 modülasyon, CC76 vibrato hızı, pitch bend ±2 yarım ses aralığında akort).
 * drum: true olan iz General MIDI davul kanalına (10) yazılır; program > 0 ise GS davul kiti seçilir.
 */
function writeMidi(song) {
    const bpm = Math.min(300, Math.max(20, song.bpm || 120));
    const toTick = sec => Math.max(0, Math.round(sec * (bpm / 60) * PPQ));
    const grid = song.quantize > 0 ? Math.max(1, Math.round(song.quantize * PPQ)) : 0;
    const anchor = toTick(song.firstBeat || 0) % (grid || 1);
    const snap = tick => (grid ? Math.max(0, anchor + Math.round((tick - anchor) / grid) * grid) : tick);

    const tempo = Math.round(60000000 / bpm);
    const conductor = [
        { tick: 0, data: [0xff, 0x03, ...vlq(text(song.name || "Relody").length), ...text(song.name || "Relody")] },
        { tick: 0, data: [0xff, 0x58, 4, 4, 2, 24, 8] },
        { tick: 0, data: [0xff, 0x51, 3, (tempo >> 16) & 0xff, (tempo >> 8) & 0xff, tempo & 0xff] }
    ];
    const chunks = [chunk("MTrk", trackData(conductor))];

    let melodic = 0;
    song.tracks.forEach(tr => {
        // Davul izi kanal 10'a (dizin 9); diğerleri sırayla, kanal 10 atlanarak.
        const ch = tr.drum ? 9 : melodic >= 9 ? melodic + 1 : melodic;
        if (!tr.drum) melodic++;
        if (ch > 15) throw new Error("Too many tracks");
        // Aynı perdede üst üste binen notalar: önceki, sonrakinin başında biter.
        const notes = tr.notes
            .map(([pitch, s, e, vel, fx]) => {
                const a = snap(toTick(s));
                return { pitch, a, b: Math.max(a + (grid || 1), snap(toTick(e))), vel, fx };
            })
            .sort((x, y) => x.pitch - y.pitch || x.a - y.a);
        for (let k = 0; k < notes.length - 1; k++) {
            const x = notes[k], y = notes[k + 1];
            if (x.pitch === y.pitch && x.b > y.a) x.b = y.a;
        }
        const events = [
            { tick: 0, order: 0, data: [0xff, 0x03, ...vlq(text(tr.name).length), ...text(tr.name)] },
            ...(tr.drum && !tr.program ? [] : [{ tick: 0, order: 0, data: [0xc0 | ch, (tr.program ?? 0) & 0x7f] }])
        ];
        for (const n of notes) {
            if (n.b <= n.a) continue;   // aynı ızgara karesine sıkışan tekrar
            const vel = Math.max(1, Math.min(127, Math.round(n.vel)));
            events.push({ tick: n.a, order: 2, data: [0x90 | ch, n.pitch & 0x7f, vel] });
            events.push({ tick: n.b, order: 1, data: [0x80 | ch, n.pitch & 0x7f, 0] });
        }
        // Nota ayarları: yalnız ayarlı nota içeren izde, değer değiştikçe denetleyici yazılır.
        if (notes.some(n => n.fx)) {
            const state = { 10: 64, 1: 0, 76: 64, bend: 8192 };
            for (const n of [...notes].sort((x, y) => x.a - y.a)) {
                if (n.b <= n.a) continue;
                const fx = n.fx || {};
                const want = {
                    10: Math.round(64 + Math.max(-1, Math.min(1, fx.pan || 0)) * 63),
                    1: Math.round(Math.max(0, Math.min(1, fx.vib || 0)) * 127),
                    76: Math.max(0, Math.min(127, Math.round(64 + ((fx.rate ?? 5.5) - 5.5) * 14))),
                    bend: Math.max(0, Math.min(16383, Math.round(8192 + (fx.tune || 0) / 200 * 8192)))
                };
                for (const cc of [10, 1, 76]) {
                    if (want[cc] === state[cc]) continue;
                    state[cc] = want[cc];
                    events.push({ tick: n.a, order: 1.5, data: [0xb0 | ch, cc, want[cc]] });
                }
                if (want.bend !== state.bend) {
                    state.bend = want.bend;
                    events.push({ tick: n.a, order: 1.5, data: [0xe0 | ch, want.bend & 0x7f, (want.bend >> 7) & 0x7f] });
                }
            }
        }
        // Aynı anda önce note-off, sonra denetleyiciler, sonra note-on.
        events.sort((x, y) => x.tick - y.tick || x.order - y.order);
        chunks.push(chunk("MTrk", trackData(events)));
    });

    const header = Buffer.alloc(14);
    header.write("MThd", 0, "ascii");
    header.writeUInt32BE(6, 4);
    header.writeUInt16BE(1, 8);
    header.writeUInt16BE(chunks.length, 10);
    header.writeUInt16BE(PPQ, 12);
    return Buffer.concat([header, ...chunks]);
}

module.exports = { writeMidi, PPQ };
