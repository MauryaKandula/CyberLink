import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

await Promise.all([
  esbuild.build({
    entryPoints: [path.join(root, 'src/main/index.ts')],
    outfile: path.join(dist, 'main/index.js'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: true,
    external: ['electron', 'koffi', 'bufferutil', 'utf-8-validate'],
  }),
  esbuild.build({
    entryPoints: [
      path.join(root, 'src/preload/capture.ts'),
      path.join(root, 'src/preload/dashboard.ts'),
      path.join(root, 'src/preload/overlay.ts'),
    ],
    outdir: path.join(dist, 'preload'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: true,
    external: ['electron'],
  }),
  esbuild.build({
    entryPoints: [path.join(root, 'src/capture/renderer.ts')],
    outfile: path.join(dist, 'capture/renderer.js'),
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'chrome130',
    sourcemap: true,
  }),
  esbuild.build({
    entryPoints: [path.join(root, 'src/dashboard/renderer.ts')],
    outfile: path.join(dist, 'dashboard/renderer.js'),
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'chrome130',
    sourcemap: true,
  }),
  esbuild.build({
    entryPoints: [path.join(root, 'src/overlay/renderer.ts')],
    outfile: path.join(dist, 'overlay/renderer.js'),
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'chrome130',
    sourcemap: true,
  }),
]);

const copies = [
  ['src/capture/index.html', 'capture/index.html'],
  ['src/dashboard/index.html', 'dashboard/index.html'],
  ['src/dashboard/styles.css', 'dashboard/styles.css'],
  ['src/overlay/index.html', 'overlay/index.html'],
];

for (const [srcRel, dstRel] of copies) {
  const srcPath = path.join(root, srcRel);
  const dstPath = path.join(dist, dstRel);
  fs.mkdirSync(path.dirname(dstPath), { recursive: true });
  fs.copyFileSync(srcPath, dstPath);
}

console.log('[host/build] Built main, preloads, capture, dashboard, overlay -> host/dist');
