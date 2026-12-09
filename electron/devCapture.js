// Yalnızca geliştirme: arayüzün ekran görüntülerini alıp çıkar. RELODY_CAPTURE ortam değişkeniyle açılır.
// RELODY_CAPTURE=<klasör>  RELODY_CAPTURE_STEPS='[{"name":"home"},{"name":"project","js":"..."}]'
const fs = require("fs/promises");
const path = require("path");

const wait = ms => new Promise(r => setTimeout(r, ms));

async function run(win, app) {
    const out = path.resolve(process.env.RELODY_CAPTURE);
    let steps;
    try {
        steps = JSON.parse(process.env.RELODY_CAPTURE_STEPS || '[{"name":"home"}]');
    } catch (err) {
        console.error("capture: invalid RELODY_CAPTURE_STEPS:", err.message);
        return app.exit(2);
    }
    const errors = [];
    setTimeout(() => { console.error("capture timed out"); app.exit(2); }, Number(process.env.RELODY_CAPTURE_TIMEOUT) || 60000).unref();
    win.webContents.on("console-message", e => { if (e.level === "error" || e.level === "warning") errors.push(e.message); });
    if (win.webContents.isLoading()) await new Promise(r => win.webContents.once("did-finish-load", r));
    win.show();
    console.log("capture: page loaded");
    await wait(800);   // kitaplık listesi IPC ile eşzamansız gelir
    await fs.mkdir(out, { recursive: true });
    for (const step of steps) {
        if (step.js) {
            const res = await win.webContents.executeJavaScript(`(() => { try { ${step.js}; return "ok"; } catch (e) { return "ERR " + e.message; } })()`);
            console.log(`capture ${step.name}: ${res}`);
        }
        if (step.until) {
            const deadline = Date.now() + (step.timeout ?? 120000);
            while (Date.now() < deadline && !(await win.webContents.executeJavaScript(`Boolean(${step.until})`))) await wait(500);
        }
        await wait(step.wait ?? 1200);
        const img = await win.webContents.capturePage();
        await fs.writeFile(path.join(out, `${step.name}.png`), img.toPNG());
    }
    await fs.writeFile(path.join(out, "console.txt"), errors.join("\n"));
    app.quit();
}

module.exports = { run };
