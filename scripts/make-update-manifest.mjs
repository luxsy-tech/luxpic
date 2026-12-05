// Erzeugt update.json fuer den Auto-Update-Feed aus den Tauri-Build-Artefakten.
//
// Aufruf:
//   node scripts/make-update-manifest.mjs <version> <basis-url> [hinweise]
//
// Beispiel:
//   node scripts/make-update-manifest.mjs 0.2.0 "https://mein-server/luxpic" "Neuigkeiten..."
//
// Voraussetzung: das Paket wurde signiert gebaut:
//   $env:TAURI_SIGNING_PRIVATE_KEY = ".../src-tauri/keys/luxpic-private.key"
//   npm run tauri build
//
// Ergebnis: Ordner "update-feed/" mit Installer, Signatur und update.json –
// diesen Ordner komplett auf den Server laden.
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [version, baseUrl, hinweise] = process.argv.slice(2);

if (!version || !baseUrl) {
  console.error("Aufruf: node scripts/make-update-manifest.mjs <version> <basis-url> [hinweise]");
  process.exit(1);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nsisDir = path.join(root, "src-tauri", "target", "release", "bundle", "nsis");

if (!existsSync(nsisDir)) {
  console.error(`Nicht gefunden: ${nsisDir}`);
  console.error("Zuerst bauen: npm run tauri build (mit TAURI_SIGNING_PRIVATE_KEY)");
  process.exit(1);
}

// Neuesten Installer suchen
const files = (await readdir(nsisDir))
  .filter((f) => f.endsWith("-setup.exe") || f.endsWith("_x64-setup.exe"))
  .map((f) => path.join(nsisDir, f));
if (files.length === 0) {
  console.error("Kein NSIS-Installer gefunden.");
  process.exit(1);
}
const { statSync } = await import("node:fs");
files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
const installer = files[0];
const installerName = path.basename(installer);

const sigPath = `${installer}.sig`;
if (!existsSync(sigPath)) {
  console.error(`Signatur fehlt: ${sigPath}`);
  console.error(
    "Der Build muss mit gesetzter Umgebungsvariable TAURI_SIGNING_PRIVATE_KEY laufen," +
      " damit die .sig-Datei erzeugt wird.",
  );
  process.exit(1);
}
const signature = (await readFile(sigPath, "utf8")).trim();

const base = baseUrl.replace(/\/+$/, "");
const outDir = path.join(root, "update-feed");
await mkdir(outDir, { recursive: true });
await copyFile(installer, path.join(outDir, installerName));
await copyFile(sigPath, path.join(outDir, `${installerName}.sig`));

const manifest = {
  version,
  notes: hinweise || `Neue Version ${version}`,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature,
      url: `${base}/${installerName}`,
    },
    "windows-x86_64-nsis": {
      signature,
      url: `${base}/${installerName}`,
    },
  },
};

await writeFile(path.join(outDir, "update.json"), JSON.stringify(manifest, null, 2), "utf8");

console.log("update-feed/ erzeugt:");
console.log(`  update.json        -> version ${version}`);
console.log(`  ${installerName}`);
console.log(`  ${installerName}.sig`);
console.log("");
console.log("Naechste Schritte:");
console.log(` 1. Ordner update-feed/ auf den Server laden (Ziel: ${base}/)`);
console.log(" 2. Die Feed-URL in LuxPic eintragen:");
console.log(`      ${base}/update.json`);
