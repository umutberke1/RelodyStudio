const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("studio", {
    library: {
        list: () => ipcRenderer.invoke("library:list"),
        get: id => ipcRenderer.invoke("library:get", id),
        pick: () => ipcRenderer.invoke("library:pick"),
        // Bırakılan File nesnelerinin disk yolları yalnızca preload'da okunabilir.
        importFiles: files => ipcRenderer.invoke("library:import",
            Array.from(files, f => webUtils.getPathForFile(f)).filter(Boolean)),
        rename: (id, name) => ipcRenderer.invoke("library:rename", id, name),
        updateMeta: (id, meta) => ipcRenderer.invoke("library:update-meta", id, meta),
        remove: id => ipcRenderer.invoke("library:remove", id),
        reveal: id => ipcRenderer.invoke("library:reveal", id)
    },
    settings: {
        get: () => ipcRenderer.invoke("settings:get"),
        set: patch => ipcRenderer.invoke("settings:set", patch)
    },
    appInfo: () => ipcRenderer.invoke("app:info")
});
