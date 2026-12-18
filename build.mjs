import { build } from 'esbuild';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const out = 'spanlume/static';
await mkdir(out, { recursive: true });
const read = (path) => readFile(path, 'utf8');
await build({
  entryPoints: ['web/app.tsx', 'web/app.css'],
  outdir: out,
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  bundle: true,
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  minify: true,
  legalComments: 'none',
  charset: 'utf8',
  loader: { '.woff2': 'dataurl' },
});
const deps = [
  'react',
  'react-dom',
  'scheduler',
  'lucide-react',
  '@fontsource-variable/inter',
  '@fontsource/ibm-plex-mono',
];
const notices = await Promise.all(
  deps.map(async (name) => name + '\n' + (await read(resolve('node_modules', name, 'LICENSE')))),
);
await writeFile(out + '/licenses.txt', (await read('LICENSE')) + '\n\n' + notices.join('\n\n'));
await writeFile(out + '/index.html', await read('web/index.html'));
const tests = (await readdir('test')).filter((f) => f.endsWith('.test.ts'));
if (tests.length)
  await build({
    entryPoints: tests.map((f) => 'test/' + f),
    platform: 'node',
    format: 'esm',
    target: 'node22',
    bundle: true,
    outdir: 'dist',
    outExtension: { '.js': '.mjs' },
    entryNames: '[name]',
    packages: 'external',
  });
console.log('Spanlume frontend → ' + out);
