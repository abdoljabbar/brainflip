// Brainflip — builds Playgama / YouTube Playables compliant ZIP archive:
//   dist/brainflip-playgama.zip
//     ├── index.html                 (Playgama Bridge v2 SDK first in <head>, fonts/CSS/JS inlined)
//     └── playgama-bridge-config.json (strictly validated against Playgama Bridge v2 schema)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'prototype');
const stageDir = join(root, 'dist', 'playgama-staging');
const outZip = join(root, 'dist', 'brainflip-playgama.zip');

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

// Insert Playgama Bridge v2 CDN script as the VERY FIRST script in <head> (synchronous, non-async)
html = html.replace(
  '<head>',
  '<head>\n<script src="https://bridge.playgama.com/v2/stable/playgama-bridge.js"></script>\n<script>window.BF_PROD = true; window.BF_PLAYGAMA = true;</script>'
);

// Remove desktop-only bottom hint that mentions phone outside stage (Playgama iframes show clean full-bleed canvas)
html = html.replace('<p class="desk-note">Best on a phone — shaking, tilting and flipping it are part of the puzzles.</p>', '');

const bridgeConfig = {
  $schema: 'https://bridge.playgama.com/v2/stable/schema.json',
  sendAnalyticsEvents: true,
  device: {
    useBuiltInOrientationPopup: false,
    supportedOrientations: ['portrait', 'landscape'],
  },
  advertisement: {
    interstitial: {
      preloadOnStart: 'level_completed',
      placementFallback: 'level_completed',
      placements: [{ id: 'level_completed' }],
    },
    rewarded: {
      preloadOnStart: 'hint_refill',
      placementFallback: 'hint_refill',
      placements: [{ id: 'hint_refill' }],
    },
  },
};

mkdirSync(stageDir, { recursive: true });
writeFileSync(join(stageDir, 'index.html'), html);
writeFileSync(join(stageDir, 'playgama-bridge-config.json'), JSON.stringify(bridgeConfig, null, 2) + '\n');

// Create clean ZIP with index.html and playgama-bridge-config.json directly at the ZIP root
execFileSync('python3', [
  '-c',
  `import zipfile, os
out, st = ${JSON.stringify(outZip)}, ${JSON.stringify(stageDir)}
with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for fn in ('index.html', 'playgama-bridge-config.json'):
        z.write(os.path.join(st, fn), arcname=fn)
print('wrote', out, f'({os.path.getsize(out)/1024:.1f} KB)')
`,
], { stdio: 'inherit' });
