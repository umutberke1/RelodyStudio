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

const clip = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Nota ayarlarını kanal denetleyici olaylarına çevirir. Aynı tikte sonra başlayan notanın değeri geçerlidir.
 * Kısım aralıkları ve fade'ler (CC11, 1/32 nota adımlarıyla) nota uzunluğunun oranıdır.
 */
function controllers(notes, ch) {
    const at = new Map();   // "denetleyici:tik" → değer
    const put = (cc, tick, value) => at.set(`${cc}:${tick}`, value);
    for (const n of [...notes].sort((x, y) => x.a - y.a)) {
        if (n.b <= n.a) continue;
        const fx = n.fx || {}, len = n.b - n.a;
        const part = (cc, range, off, on) => {
            const [from, to] = (range || [0, 1]).map(f => n.a + Math.round(f * len));
            put(cc, n.a, from > n.a ? off : on);
            put(cc, from, on);
            if (to < n.b) put(cc, to, off);
        };
        part(10, fx.pan && fx.panAt, 64, Math.round(64 + clip(fx.pan || 0, -1, 1) * 63));
        part(1, fx.vib && fx.vibAt, 0, Math.round(clip(fx.vib || 0, 0, 1) * 127));
        part("bend", fx.tune && fx.tuneAt, 8192, clip(Math.round(8192 + (fx.tune || 0) / 200 * 8192), 0, 16383));
        put(76, n.a, clip(Math.round(64 + ((fx.rate ?? 5.5) - 5.5) * 14), 0, 127));
        const k = 1 / Math.max(1, (fx.fadeIn || 0) + (fx.fadeOut || 0));
        const fin = (fx.fadeIn || 0) * k * len, fout = (fx.fadeOut || 0) * k * len;
        const level = t => Math.round(127 * clip(Math.min(fin ? (t - n.a) / fin : 1, fout ? (n.b - t) / fout : 1), 0, 1));
        put(11, n.a, level(n.a));
        if (!fin && !fout) continue;
        for (let t = n.a + PPQ / 8; t < n.b; t += PPQ / 8) put(11, t, level(t));
        put(11, n.b - 1, level(n.b));
    }
    const events = [], state = { 10: 64, 1: 0, 76: 64, 11: 127, bend: 8192 };
    const list = [...at].map(([key, v]) => { const [cc, tick] = key.split(":"); return { cc, tick: Number(tick), v }; });
    for (const { cc, tick, v } of list.sort((x, y) => x.tick - y.tick)) {
        if (state[cc] === v) continue;
        state[cc] = v;
        const data = cc === "bend" ? [0xe0 | ch, v & 0x7f, (v >> 7) & 0x7f] : [0xb0 | ch, Number(cc), v];
        events.push({ tick, order: 1.5, data });
    }
    return events;
}

/**
 * Şarkıyı range = { start, end } (saniye) aralığına kırpar: taşan notalar sınırda kesilir, aralığın başı 0 olur.
 * firstBeat bir ölçülük kaydırmayla eşlenir ki kuantize ızgarası aynı vuruşlarda kalsın. Boş kalan izler atılır.
 */
function cropSong(song, { start, end }) {
    const bar = 240 / (song.bpm || 120);
    const tracks = song.tracks.map(tr => ({
        ...tr,
        notes: tr.notes
            .map(([pitch, s, e, ...rest]) => [pitch, Math.max(s, start) - start, Math.min(e, end) - start, ...rest])
            .filter(([, s, e]) => e - s > 0.02)   // sınıra değen kırıntılar nota sayılmaz
    })).filter(tr => tr.notes.length);
    // Bölüm işaretleri: aralığın başında süren bölümün adı 0'a taşınır, aralık dışındakiler atılır.
    const markers = (song.markers || []).filter(m => m.time < end - 0.001);
    const lead = markers.filter(m => m.time <= start + 0.001).at(-1);
    const inside = markers.filter(m => m.time > start + 0.001).map(m => ({ ...m, time: m.time - start }));
    return {
        ...song, tracks, firstBeat: ((((song.firstBeat || 0) - start) % bar) + bar) % bar,
        markers: lead ? [{ ...lead, time: 0 }, ...inside] : inside
    };
}

/** Tonik (0 = C) ve mod → anahtar işareti meta olayı (FF 59): diyez (+) / bemol (-) sayısı, majör/minör. */
const MAJOR_SF = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
function keySignature({ key, mode }) {
    const minor = mode === "minor";
    return [0xff, 0x59, 2, MAJOR_SF[(key + (minor ? 3 : 0)) % 12] & 0xff, minor ? 1 : 0];
}

/**
 * song: { name, bpm, firstBeat, quantize (vuruş cinsinden ızgara, 0 = kapalı),
 *         markers?: [{ time (sn), name }] (DAW'da bölüm işaretleri), key?: { key 0–11, mode "major" | "minor" },
 *         tracks: [{ name, program, drum?, volume?, notes: [[pitch, start, end, velocity, fx?]] }] }
 * volume = iz ses düzeyi (1 = %100): CC7 olarak yazılır. GM eğrisinde kazanç (CC7/127)² olduğundan karekök alınır.
 * fx = { pan -1..1, vib 0..1, rate Hz, tune cent }: notadan hemen önce kanal denetleyicileri olarak yazılır
 * (CC10 pan, CC1 modülasyon, CC76 vibrato hızı, CC11 fade, pitch bend ±2 yarım ses aralığında akort).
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
    if (Number.isInteger(song.key?.key)) conductor.push({ tick: 0, data: keySignature(song.key) });
    for (const m of [...(song.markers || [])].sort((a, b) => a.time - b.time)) {
        const name = text(m.name);
        conductor.push({ tick: toTick(m.time), data: [0xff, 0x06, ...vlq(name.length), ...name] });
    }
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
        if (Number.isFinite(tr.volume)) {
            events.push({ tick: 0, order: 0, data: [0xb0 | ch, 7, clip(Math.round(100 * Math.sqrt(Math.max(0, tr.volume))), 0, 127)] });
        }
        for (const n of notes) {
            if (n.b <= n.a) continue;// aynı ızgara karesine sıkışan tekrar
            const vel = Math.max(1, Math.min(127, Math.round(n.vel)));
            events.push({ tick: n.a, order: 2, data: [0x90 | ch, n.pitch & 0x7f, vel] });
            events.push({ tick: n.b, order: 1, data: [0x80 | ch, n.pitch & 0x7f, 0] });
        }
        // Nota ayarları: yalnız ayarlı nota içeren izde, değer değiştikçe denetleyici yazılır.
        if (notes.some(n => n.fx)) events.push(...controllers(notes, ch));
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

module.exports = { writeMidi, cropSong, PPQ };
