import * as esbuild from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const isWatch = process.argv.includes('--watch');
const distRoot = 'dist';
const targets = ['chrome', 'firefox'];

if (!isWatch && existsSync(distRoot)) {
  rmSync(distRoot, { recursive: true, force: true });
}

function buildManifest(target) {
  const base = JSON.parse(readFileSync('public/manifest.json', 'utf8'));
  if (target === 'firefox') {
    base.background = {
      scripts: ['background.js'],
      type: 'module',
    };
    base.browser_specific_settings = {
      gecko: {
        id: '{e4c8a1f2-7b3d-4c9a-9e12-8f6b3d4a5c10}',
        strict_min_version: '142.0',
        data_collection_permissions: {
          required: ['none'],
        },
      },
    };
  }
  return JSON.stringify(base, null, 2);
}

function copyStaticAssets() {
  for (const target of targets) {
    const dir = join(distRoot, target);
    mkdirSync(join(dir, 'popup'), { recursive: true });
    mkdirSync(join(dir, 'content'), { recursive: true });
    mkdirSync(join(dir, 'vendor'), { recursive: true });
    mkdirSync(join(dir, 'icons'), { recursive: true });

    writeFileSync(join(dir, 'manifest.json'), buildManifest(target), 'utf8');
    cpSync('src/popup/popup.html', join(dir, 'popup', 'popup.html'));
    cpSync('src/popup/popup.css', join(dir, 'popup', 'popup.css'));
    if (existsSync('public/icons')) {
      cpSync('public/icons', join(dir, 'icons'), { recursive: true });
    }
    if (existsSync('public/_locales')) {
      cpSync('public/_locales', join(dir, '_locales'), { recursive: true });
    }
  }
}

async function run() {
  copyStaticAssets();

  const contexts = [];
  for (const target of targets) {
    const dir = join(distRoot, target);
    const common = {
      bundle: true,
      sourcemap: false,
      target: target === 'firefox' ? ['firefox128'] : ['chrome116'],
      logLevel: 'info',
    };

    contexts.push(
      await esbuild.context({
        ...common,
        stdin: {
          contents: "export { parse, default } from 'node-html-parser';",
          resolveDir: process.cwd(),
          loader: 'js',
        },
        outfile: join(dir, 'vendor', 'node-html-parser.js'),
        format: 'esm',
      }),
      await esbuild.context({
        ...common,
        entryPoints: ['src/background.ts'],
        outfile: join(dir, 'background.js'),
        format: 'esm',
        plugins: [
          {
            name: 'external-vendor-html-parser',
            setup(build) {
              build.onResolve({ filter: /^node-html-parser$/ }, () => ({
                path: './vendor/node-html-parser.js',
                external: true,
              }));
            },
          },
        ],
      }),
      await esbuild.context({
        ...common,
        entryPoints: ['src/popup/popup.ts'],
        outfile: join(dir, 'popup', 'popup.js'),
        format: 'esm',
      }),
      await esbuild.context({
        ...common,
        entryPoints: [
          'src/content/epic.ts',
          'src/content/steam.ts',
          'src/content/steam-bridge.ts',
          'src/content/gog.ts',
          'src/content/indiegala.ts',
          'src/content/prime.ts',
          'src/content/alienware.ts',
          'src/content/amdgaming.ts',
        ],
        outdir: join(dir, 'content'),
        format: 'iife',
      }),
    );
  }

  if (isWatch) {
    await Promise.all(contexts.map((c) => c.watch()));
    console.log('[build] Watching Chrome and Firefox targets...');
  } else {
    await Promise.all(contexts.map((c) => c.rebuild()));
    await Promise.all(contexts.map((c) => c.dispose()));
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
