// Tempo analizi ana süreci kilitlemesin diye ayrı iş parçacığında çalışır (media:// istekleri ana süreçte sunulur).
const { parentPort, workerData } = require("worker_threads");
const { detectTempo } = require("./tempo");

parentPort.postMessage(detectTempo(workerData.samples, workerData.sampleRate));
