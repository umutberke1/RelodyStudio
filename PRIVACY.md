# Privacy Notice / Gizlilik Bildirimi

_Last updated: 2026-12-19_

Relody Studio is a desktop application that processes audio **on your own computer**.
The project does not run any server and does not collect personal data.

## What stays on your computer

- Audio files you import, separated stems, MIDI files and exports
- Your library and project files (by default in `Documents\Relody Studio`)
- Settings (`%APPDATA%\Relody Studio`) and logs, models and caches (`%LOCALAPPDATA%\Relody Studio`)

None of this is uploaded. There are no accounts, analytics, advertising or telemetry, and
crash reports are kept locally (they are never sent).

## Network connections

The app connects to the internet only for:

| Purpose | Service | What is sent |
|---|---|---|
| Downloading separation models (on first use) | huggingface.co | A standard HTTPS request for the model file |
| Downloading instrument recordings (only with "Realistic sound" turned on) | raw.githubusercontent.com (GitHub) | A standard HTTPS request for the instrument file |
| Checking for and downloading updates (can be turned off in Settings) | github.com (GitHub Releases) | A standard HTTPS request for the release information and installer |

These services receive the technical data that any HTTPS request carries (such as your IP
address and a user agent) and handle it under their own privacy policies:
[Hugging Face](https://huggingface.co/privacy), [GitHub](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).

Links you click in the app open in your web browser.

## Diagnostics you share

"Copy diagnostics" in Settings puts a text summary (app and system versions, hardware,
settings and recent log lines) on your clipboard. Your user folder is replaced with
`%USERPROFILE%`. It is shared only if you paste it somewhere yourself; review it first.

## Removing your data

Uninstalling keeps your library. To remove everything, delete the folders listed above.

---

**Türkçe özet:** Relody Studio sesinizi yalnızca kendi bilgisayarınızda işler. Hesap,
analiz, reklam veya telemetri yoktur; dosyalarınız hiçbir yere yüklenmez. İnternete yalnızca
ayırma modellerini indirmek (huggingface.co), "Gerçekçi ses" açıkken enstrüman kayıtlarını indirmek (GitHub) ve güncellemeleri denetlemek (GitHub, ayarlardan
kapatılabilir) için bağlanır. Bu hizmetler her HTTPS isteğinde olduğu gibi IP adresi gibi
teknik bilgileri görür. Proje sahibi kişisel veri toplamaz veya işlemez.
