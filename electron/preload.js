const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("studio", {
    library: {
        list: () => ipcRenderer.invoke("library:list"),
        get: id => ipcRenderer.invoke("library:get", id),
        pick: () => ipcRenderer.invoke("library:pick"),
        // Bırakılan File nesnelerinin disk yolları yalnızca preload'da okunabilir. FileList köprüden
        // geçerken boş nesneye dönüşür; arayüz bu yüzden düz bir File dizisi gönderir.
        importFiles: files => ipcRenderer.invoke("library:import",
            (Array.isArray(files) ? files : []).map(f => webUtils.getPathForFile(f)).filter(Boolean)),
        rename: (id, name) => ipcRenderer.invoke("library:rename", id, name),
        updateMeta: (id, meta) => ipcRenderer.invoke("library:update-meta", id, meta),
        updateRegion: (id, region) => ipcRenderer.invoke("library:update-region", id, region),
        updateStemRegion: (id, region) => ipcRenderer.invoke("library:update-stem-region", id, region),
        analyzeTempo: (id, samples) => ipcRenderer.invoke("analysis:tempo", id, samples),
        remove: id => ipcRenderer.invoke("library:remove", id),
        reveal: id => ipcRenderer.invoke("library:reveal", id),
        revealSource: id => ipcRenderer.invoke("library:reveal-source", id),
        relink: id => ipcRenderer.invoke("library:relink", id),
        info: () => ipcRenderer.invoke("library:info"),
        openRoot: () => ipcRenderer.invoke("library:open-root"),
        relocate: () => ipcRenderer.invoke("library:relocate")
    },
    stems: {
        start: (projectId, options, channels) => ipcRenderer.invoke("stems:start", projectId, options, channels),
        cancel: jobId => ipcRenderer.invoke("stems:cancel", jobId),
        active: () => ipcRenderer.invoke("stems:active"),
        dropMissing: id => ipcRenderer.invoke("stems:drop-missing", id),
        forget: id => ipcRenderer.invoke("stems:forget", id),
        onEvent: fn => {
            const listener = (_e, payload) => fn(payload);
            ipcRenderer.on("stems:event", listener);
            return () => ipcRenderer.removeListener("stems:event", listener);
        }
    },
    mix: {
        save: (id, mix) => ipcRenderer.invoke("library:update-mix", id, mix)
    },
    exporter: {
        pick: options => ipcRenderer.invoke("export:pick", options),
        start: job => ipcRenderer.invoke("export:start", job),
        cancel: jobId => ipcRenderer.invoke("export:cancel", jobId),
        reveal: file => ipcRenderer.invoke("export:reveal", file),
        onEvent: fn => {
            const listener = (_e, payload) => fn(payload);
            ipcRenderer.on("export:event", listener);
            return () => ipcRenderer.removeListener("export:event", listener);
        }
    },
    midi: {
        start: (projectId, payload) => ipcRenderer.invoke("midi:start", projectId, payload),
        cancel: jobId => ipcRenderer.invoke("midi:cancel", jobId),
        active: () => ipcRenderer.invoke("midi:active"),
        get: id => ipcRenderer.invoke("midi:get", id),
        update: (id, patch) => ipcRenderer.invoke("midi:update", id, patch),
        restore: id => ipcRenderer.invoke("midi:restore", id),
        forget: id => ipcRenderer.invoke("midi:forget", id),
        exportFile: (id, options) => ipcRenderer.invoke("midi:export", id, options),
        importFile: id => ipcRenderer.invoke("midi:import", id),
        addTrack: (id, track, opts) => ipcRenderer.invoke("midi:addTrack", id, track, opts),
        reveal: file => ipcRenderer.invoke("midi:reveal", file),
        onEvent: fn => {
            const listener = (_e, payload) => fn(payload);
            ipcRenderer.on("midi:event", listener);
            return () => ipcRenderer.removeListener("midi:event", listener);
        }
    },
    composer: {
        create: options => ipcRenderer.invoke("studio:create", options),
        save: (id, arrangement) => ipcRenderer.invoke("studio:save", id, arrangement)
    },
    soundfont: {
        get: program => ipcRenderer.invoke("soundfont:get", program)
    },
    models: {
        status: () => ipcRenderer.invoke("models:status"),
        remove: id => ipcRenderer.invoke("models:remove", id)
    },
    settings: {
        get: () => ipcRenderer.invoke("settings:get"),
        set: patch => ipcRenderer.invoke("settings:set", patch)
    },
    appInfo: () => ipcRenderer.invoke("app:info"),
    ready: () => ipcRenderer.invoke("app:ready"),
    log: (level, message) => ipcRenderer.invoke("log:renderer", level, message).catch(() => {}),
    diagnostics: {
        copy: () => ipcRenderer.invoke("diag:copy"),
        openLogs: () => ipcRenderer.invoke("diag:logs")
    },
    updates: {
        state: () => ipcRenderer.invoke("update:state"),
        check: () => ipcRenderer.invoke("update:check"),
        install: () => ipcRenderer.invoke("update:install"),
        onEvent: fn => {
            const listener = (_e, payload) => fn(payload);
            ipcRenderer.on("update:event", listener);
            return () => ipcRenderer.removeListener("update:event", listener);
        }
    },
    openLicenses: () => ipcRenderer.invoke("app:licenses")
});
