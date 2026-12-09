// Açılış ekranı: sürümü adres satırından okur (ana süreç ?v=… ile açar).
const v = new URLSearchParams(location.search).get("v");
if (v) document.getElementById("version").textContent = `v${v}`;
