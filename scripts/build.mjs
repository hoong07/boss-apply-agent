import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(sig)) {
    throw new Error(`Invalid PNG signature: ${filePath}`);
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

async function runBuild() {
  // 1. Build Background Service Worker (ESM, self-contained) and copy public/
  await build({
    root: rootDir,
    configFile: false,
    publicDir: 'public',
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      sourcemap: false,
      target: 'es2022',
      rollupOptions: {
        input: path.resolve(rootDir, 'src/background/service-worker.ts'),
        output: {
          format: 'es',
          entryFileNames: 'background.js',
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 2. Build Content Script (IIFE, completely self-contained — no bare ESM imports)
  await build({
    root: rootDir,
    configFile: false,
    plugins: [react()],
    publicDir: false,
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      copyPublicDir: false,
      sourcemap: false,
      target: 'es2022',
      rollupOptions: {
        input: path.resolve(rootDir, 'src/content/index.ts'),
        output: {
          format: 'iife',
          name: 'BossApplyAgentContent',
          entryFileNames: 'content.js',
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 3. Build Side Panel UI (MV3 extension page)
  await build({
    root: path.resolve(rootDir, 'src/sidepanel'),
    base: './',
    configFile: false,
    plugins: [react()],
    publicDir: false,
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      outDir: path.resolve(distDir, 'sidepanel'),
      emptyOutDir: true,
      sourcemap: false,
      target: 'es2022',
      rollupOptions: {
        input: path.resolve(rootDir, 'src/sidepanel/index.html'),
      },
    },
  });

  // 4. Post-build MV3 integrity verification
  const manifestPath = path.join(distDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error('dist/manifest.json missing after build');
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  if (manifest.manifest_version !== 3) {
    throw new Error(`Expected manifest_version 3, got ${manifest.manifest_version}`);
  }

  if (manifest.action?.default_popup) {
    throw new Error('manifest.action.default_popup must NOT be set when using openPanelOnActionClick');
  }

  if (!Array.isArray(manifest.permissions) || !manifest.permissions.includes('sidePanel')) {
    throw new Error('manifest.permissions must include "sidePanel"');
  }

  const sidePanelRelPath = manifest.side_panel?.default_path;
  if (!sidePanelRelPath) {
    throw new Error('manifest.side_panel.default_path is missing');
  }
  const sidePanelPath = path.join(distDir, sidePanelRelPath);
  if (!fs.existsSync(sidePanelPath)) {
    throw new Error(`Side panel HTML missing at ${sidePanelRelPath}`);
  }

  const sidePanelHtml = fs.readFileSync(sidePanelPath, 'utf8');
  if (/<script\b(?![^>]*\bsrc=)[^>]*>/i.test(sidePanelHtml)) {
    throw new Error(`${sidePanelRelPath} contains an inline <script> tag violating MV3 CSP`);
  }
  if (/\son[a-z]+\s*=/i.test(sidePanelHtml)) {
    throw new Error(`${sidePanelRelPath} contains an inline event handler violating MV3 CSP`);
  }

  for (const requiredFile of ['background.js', 'content.js']) {
    const filePath = path.join(distDir, requiredFile);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing built entry: ${requiredFile}`);
    }
  }

  const iconEntries = [
    ...Object.entries(manifest.icons ?? {}),
    ...Object.entries(manifest.action?.default_icon ?? {}),
  ];
  for (const [declaredSize, relPath] of iconEntries) {
    const fullPath = path.join(distDir, relPath);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Missing icon referenced in manifest.json: ${relPath}`);
    }
    const { width, height } = readPngDimensions(fullPath);
    const expected = Number(declaredSize);
    if (width !== expected || height !== expected) {
      throw new Error(`Icon ${relPath} dimensions ${width}x${height} do not match declared ${expected}x${expected}`);
    }
  }

  const contentCode = fs.readFileSync(path.join(distDir, 'content.js'), 'utf8');
  if (/^\s*import\s+/m.test(contentCode) || /^\s*export\s+/m.test(contentCode)) {
    throw new Error('dist/content.js contains top-level ESM import/export statements; must be self-contained IIFE');
  }

  const backgroundCode = fs.readFileSync(path.join(distDir, 'background.js'), 'utf8');
  if (!backgroundCode.includes('openPanelOnActionClick')) {
    throw new Error('dist/background.js must configure openPanelOnActionClick for Side Panel');
  }
  if (backgroundCode.includes('openPanelOnActionIconClick')) {
    throw new Error('dist/background.js contains invalid openPanelOnActionIconClick property');
  }

  for (const [name, code] of [
    ['content.js', contentCode],
    ['background.js', backgroundCode],
  ]) {
    if (code.includes('chrome.browserAction') || code.includes('chrome.tabs.executeScript')) {
      throw new Error(`${name} contains disallowed MV2 API references`);
    }
  }

  console.log('\n[MV3 Verify] dist/ verified successfully:');
  console.log(`  - manifest.json (MV${manifest.manifest_version}, v${manifest.version})`);
  console.log(`  - background.js (${(backgroundCode.length / 1024).toFixed(1)} KB, openPanelOnActionClick verified)`);
  console.log(`  - content.js (${(contentCode.length / 1024).toFixed(1)} KB, IIFE verified)`);
  console.log(`  - ${sidePanelRelPath} (${(sidePanelHtml.length / 1024).toFixed(1)} KB, strict CSP verified)`);
  console.log(`  - icons verified (${Object.keys(manifest.icons ?? {}).join(', ')} px)`);
}

runBuild().catch((err) => {
  console.error('[Build Failed]', err);
  process.exit(1);
});
