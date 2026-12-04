// Brainflip — builds CrazyGames SDK v3 compliant HTML5 bundle:
//   dist/crazygames/index.html      (upload directly to CrazyGames HTML5 file dropzone)
//   dist/brainflip-crazygames.zip   (optional archive)
// Usage:
//   node tools/bundle-crazygames.mjs        → Basic Launch build (SDK v3 Data/Game/Mute ON, Ads OFF per CrazyGames Basic Launch rule)
//   node tools/bundle-crazygames.mjs --full → Full Launch build (enables Midgame + Rewarded Ads via CrazyGames SDK v3)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const isFull = process.argv.includes('--full');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'prototype');
const outDir = join(root, 'dist', 'crazygames');
const outZip = join(root, 'dist', 'brainflip-crazygames.zip');

let html = readFileSync(join(src, 'index.html'), 'utf8');

// Inline CSS + base64 WOFF2 fonts
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, href) => {
  const cssPath = join(src, href);
  let css = readFileSync(cssPath, 'utf8');
  css = css.replace(/url\(([^)]+\.woff2)\)/g, (_, rel) => {
    const data = readFileSync(join(dirname(cssPath), rel)).toString('base64');
    return `url(data:font/woff2;base64,${data})`;
  });
  return `<style>\n${css}\n</style>`;
});

// Inline all local JS files first
html = html.replace(/<script src="([^"]+)"><\/script>/g, (_, s) => `<script>\n${readFileSync(join(src, s), 'utf8')}\n</script>`);

// Insert CrazyGames SDK v3 as the VERY FIRST script in <head>
html = html.replace(
  '<head>',
  `<head>\n<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>\n<script>window.BF_PROD = true; window.BF_CRAZYGAMES = true; window.BF_CG_ADS = ${isFull ? 'true' : 'false'};</script>`
);

// Clean full-bleed iframe presentation (no desktop-only phone note outside stage)
html = html.replace('<p class="desk-note">Best on a phone — shaking, tilting and flipping it are part of the puzzles.</p>', '');

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'index.html'), html);
console.log(`wrote ${join(outDir, 'index.html')} (${(html.length / 1024).toFixed(0)} KB, ${isFull ? 'FULL' : 'BASIC'})`);

execFileSync('python3', [
  '-c',
  `import zipfile, os
out, st = ${JSON.stringify(outZip)}, ${JSON.stringify(outDir)}
with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    z.write(os.path.join(st, 'index.html'), arcname='index.html')
print('wrote', out, f'({os.path.getsize(out)/1024:.1f} KB)')
`,
], { stdio: 'inherit' });
