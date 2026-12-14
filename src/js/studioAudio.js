// Stüdyo karışımını ses dosyasına yazar: notalar önizleme senteziyle sessizce işlenir, -1 dBFS'ye
// normalize edilir ve uygulamanın dışa aktarma süreciyle (WAV / FLAC / MP3) kaydedilir.
import { t } from "./i18n.js";
import { toast } from "./ui.js";
import { renderMix } from "./midiPreview.js";
import { normalize } from "./mixMath.js";

const api = window.studio;
export const AUDIO_FORMATS = ["wav24", "wav16", "flac24", "mp3"];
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

/** Kullanıcı kayıt penceresini kapatırsa hiçbir şey yapmaz. onStage("render" | "encode"). */
export async function exportAudio({ project, tracks, seconds, format, onStage }) {
    const target = await api.exporter.pick({ projectId: project.id, mode: "mix", suggestedName: project.name, format });
    if (!target) return;
    onStage("render");
    const buffer = await renderMix({ tracks, duration: seconds + TAIL, sampleRate: SAMPLE_RATE });
    const channels = [buffer.getChannelData(0).slice(), buffer.getChannelData(1).slice()];
    normalize(channels, -1);
    onStage("encode");
    const job = watch();
    const res = await api.exporter.start({
        token: target.token, format, baseName: project.name, sampleRate: SAMPLE_RATE, items: [{ label: project.name, channels }]
    });
    if (res.error) { job.off(); throw new Error(res.message || res.error); }
    job.start(res.jobId);
    const [result] = await job.done;
    toast(result.file.split(/[\\/]/).pop(), { title: t("export.toast.title"), go: () => api.exporter.reveal(result.file), goLabel: t("project.reveal") });
}
