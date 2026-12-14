// Stüdyo karışımını ses dosyasına yazar: notalar önizleme senteziyle sessizce işlenir ve uygulamanın
// dışa aktarma süreciyle (WAV / FLAC / MP3) kaydedilir.
// Karışım: tepe -1 dBFS'ye normalize edilir. Stem'ler: her iz ayrı dosya, aynı uzunlukta ve 0'dan hizalı;
// ana kompresör atlanır ve hepsine tek ortak kazanç uygulanır ki DAW'da toplandıklarında dengeleri korunsun.
import { t } from "./i18n.js";
import { toast } from "./ui.js";
import { renderMix } from "./midiPreview.js";
import { normalize, peak } from "./mixMath.js";

const api = window.studio;
export const AUDIO_FORMATS = ["wav24", "wav16", "flac24", "mp3"];
export const MAX_STEMS = 16;   // dışa aktarma sürecinin tek işte kabul ettiği dosya sayısı
const SAMPLE_RATE = 44100;
const TAIL = 2;   // son notaların sönmesi için pay (sn)

/** Kodlama biter ya da hata verirse çözülür. Dinleyici iş başlamadan kurulur: kısa işlerin olayı kaçmasın. */
function watch() {
    let id = null, settle, off;
    const early = [];
    const done = new Promise((resolve, reject) => {
        settle = ev => {
            if (ev.jobId !== id || ev.type === "progress") return;
            off();
            if (ev.type === "done") resolve(ev.results);
            else reject(new Error(ev.message || ev.code || ev.type));
        };
    });
    off = api.exporter.onEvent(ev => (id ? settle(ev) : early.push(ev)));
    return { done, off, start(jobId) { id = jobId; early.forEach(settle); } };
}

const channelsOf = buffer => [buffer.getChannelData(0).slice(), buffer.getChannelData(1).slice()];

/**
 * tracks: [{ key, label, notes, instrument, drum, volume }]. stems: true → iz başına bir dosya (klasöre).
 * Kullanıcı kayıt penceresini kapatırsa hiçbir şey yapmaz. onStage("render" | "encode", { n, total }?).
 */
export async function exportAudio({ project, tracks, seconds, format, stems = false, onStage }) {
    const target = await api.exporter.pick({ projectId: project.id, mode: stems ? "stems" : "mix", suggestedName: project.name, format });
    if (!target) return;
    const duration = seconds + TAIL;
    let items;
    if (stems) {
        items = [];
        for (const [n, tr] of tracks.entries()) {
            onStage("render", { n: n + 1, total: tracks.length });
            items.push({ label: tr.label, channels: channelsOf(await renderMix({ tracks: [tr], duration, sampleRate: SAMPLE_RATE, master: false })) });
        }
        // Ortak kazanç: en yüksek stem tepesi -1 dBFS olur (yalnız kısılır; sessiz stem'ler büyütülmez).
        const top = Math.max(...items.map(i => peak(i.channels)));
        const k = top > 0 ? Math.min(1, Math.pow(10, -1 / 20) / top) : 1;
        if (k < 1) for (const i of items) for (const ch of i.channels) for (let s = 0; s < ch.length; s++) ch[s] *= k;
    } else {
        onStage("render");
        const channels = channelsOf(await renderMix({ tracks, duration, sampleRate: SAMPLE_RATE }));
        normalize(channels, -1);
        items = [{ label: project.name, channels }];
    }
    onStage("encode");
    const job = watch();
    const res = await api.exporter.start({ token: target.token, format, baseName: project.name, sampleRate: SAMPLE_RATE, items });
    if (res.error) { job.off(); throw new Error(res.message || res.error); }
    job.start(res.jobId);
    const results = await job.done;
    const first = results[0].file;
    const shown = stems ? first.split(/[\\/]/).slice(-2, -1)[0] : first.split(/[\\/]/).pop();
    toast(stems ? t("studio.export.stemsDone", { n: results.length, folder: shown }) : shown,
        { title: t("export.toast.title"), go: () => api.exporter.reveal(first), goLabel: t("project.reveal") });
}
