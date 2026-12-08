// MIDI önizleme: notalar Web Audio ile basit bir sentezle çalınır, istenirse orijinal ses altta.
// Notalar ileriye dönük küçük bir pencerede zamanlanır; binlerce osilatör baştan kurulmaz.

const LOOKAHEAD = 0.3;
const TICK_MS = 60;
// İz başına tını: bas alçak geçiren testere, vokal sinüs, diğerleri üçgen.
const TIMBRE = {
    bass: { type: "sawtooth", cutoff: 900, level: 0.22 },
    vocals: { type: "sine", cutoff: 0, level: 0.3 },
    default: { type: "triangle", cutoff: 0, level: 0.24 }
};
const hz = p => 440 * 2 ** ((p - 69) / 12);

export function createPreview({ onEnded } = {}) {
    let ctx = null;
    let run = null;   // { bus, startAt, offset, timer, tracks, origin }

    const ensure = () => (ctx ||= new AudioContext({ latencyHint: "interactive" }));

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
                if (t0 < now - 0.02) continue;   // geç kalmış nota: atla
                voice(tr, n, Math.max(t0, now), run.startAt + (n[2] - run.offset));
            }
        }
        if (run.duration && now - run.startAt + run.offset >= run.duration) {
            stop();
            onEnded?.();
        }
    }

    function voice(tr, n, t0, t1) {
        const timbre = TIMBRE[tr.key] || TIMBRE.default;
        const amp = timbre.level * (0.25 + 0.75 * (n[3] / 127) ** 1.4);
        const osc = ctx.createOscillator();
        osc.type = timbre.type;
        osc.frequency.value = hz(n[0]);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(amp, t0 + 0.006);
        g.gain.setTargetAtTime(amp * 0.55, t0 + 0.006, 0.25);
        const end = Math.max(t1, t0 + 0.04);
        g.gain.cancelAndHoldAtTime?.(end);
        g.gain.setTargetAtTime(0, end, 0.035);
        osc.connect(g).connect(tr.input);
        osc.start(t0);
        osc.stop(end + 0.25);
    }

    /**
     * tracks: [{ key, notes (başlangıca göre sıralı), enabled }], offset: sn,
     * original: AudioBuffer | null, duration: sn
     */
    function play({ tracks, offset, original, originalLevel = 0.55, duration }) {
        stop();
        ensure();
        if (ctx.state === "suspended") ctx.resume();
        const bus = ctx.createGain();
        bus.gain.value = 0.9;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.ratio.value = 4;
        bus.connect(comp).connect(ctx.destination);
        const startAt = ctx.currentTime + 0.06;
        const runTracks = tracks.map(t => {
            const gain = ctx.createGain();
            gain.gain.value = t.enabled ? 1 : 0;
            let input = gain;
            const timbre = TIMBRE[t.key] || TIMBRE.default;
            if (timbre.cutoff) {
                const f = ctx.createBiquadFilter();
                f.type = "lowpass";
                f.frequency.value = timbre.cutoff;
                f.connect(gain);
                input = f;
            }
            gain.connect(bus);
            // İlk çalınacak nota: başlangıcı oynatma konumundan sonra olan.
            let i = 0;
            while (i < t.notes.length && t.notes[i][1] < offset) i++;
            return { key: t.key, notes: t.notes, i, gain, input };
        });
        let origin = null;
        if (original) {
            origin = { src: ctx.createBufferSource(), gain: ctx.createGain() };
            origin.src.buffer = original;
            origin.gain.gain.value = originalLevel;
            origin.src.connect(origin.gain).connect(bus);
            origin.src.start(startAt, Math.min(offset, original.duration));
        }
        run = { bus, comp, startAt, offset, tracks: runTracks, origin, duration, timer: 0 };
        schedule();
        run.timer = setInterval(schedule, TICK_MS);
    }

    function stop() {
        if (!run) return;
        const r = run;
        run = null;
        clearInterval(r.timer);
        try { r.origin?.src.stop(); } catch { /* başlamamış olabilir */ }
        // Zamanlanmış sesler kesik bitmesin diye veri yolunu hızla kıs, sonra ayır.
        r.bus.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
        setTimeout(() => { r.bus.disconnect(); r.comp.disconnect(); }, 120);
    }

    return {
        play, stop,
        get playing() { return Boolean(run); },
        time: () => (run ? Math.max(run.offset, run.offset + ctx.currentTime - run.startAt) : null),
        setTrackEnabled(key, on) {
            const tr = run?.tracks.find(t => t.key === key);
            if (tr) tr.gain.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.01);
        },
        setOriginalLevel(level) {
            if (run?.origin) run.origin.gain.gain.setTargetAtTime(level, ctx.currentTime, 0.02);
        },
        /** Orijinal sesi bu bağlamın hızında çözer (önizlemede üst üste çalmak için). */
        async decode(arrayBuffer) { return ensure().decodeAudioData(arrayBuffer); },
        close() { stop(); ctx?.close(); ctx = null; }
    };
}
