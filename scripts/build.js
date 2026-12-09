// `npm run build`: testleri çalıştırır, Windows kurulum dosyasını üretir ve çıktıyı özetler.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/;

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: true });
  if (r.status !== 0) {
    console.error(`\nHATA: "${cmd} ${args.join(' ')}" başarısız oldu.`);
    process.exit(r.status || 1);
  }
}

if (!semver.test(pkg.version)) {
  console.error(`HATA: package.json sürümü geçerli semver değil: "${pkg.version}" (örn. 0.1.1)`);
  process.exit(1);
}

const skipTests = process.argv.includes('--skip-tests');
if (!skipTests) run('npm', ['test']);
run('npm', ['run', 'dist']);

const setup = path.join(root, 'dist', `RelodyStudio-Setup-${pkg.version}.exe`);
if (!fs.existsSync(setup)) {
  console.error(`HATA: Beklenen çıktı bulunamadı: ${setup}`);
  process.exit(1);
}

console.log(`\nHazır (sürüm ${pkg.version}). GitHub Release'e yüklenecek dosyalar:`);
for (const f of [`RelodyStudio-Setup-${pkg.version}.exe`, `RelodyStudio-Setup-${pkg.version}.exe.blockmap`, 'latest.yml']) {
  const p = path.join(root, 'dist', f);
  const mb = fs.existsSync(p) ? (fs.statSync(p).size / 1048576).toFixed(1) + ' MB' : 'EKSİK';
  console.log(`  dist/${f}  (${mb})`);
}
