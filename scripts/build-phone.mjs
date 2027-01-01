// Monta o site do celular (src/phone/site) e a caixa da Cloudflare (src/phone/worker.ts) num arquivo só:
// dist/phone/worker.js, que o Diretor manda para a conta da pessoa.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const web = { bundle: true, write: false, minify: true, target: ['chrome87'], logLevel: 'info', platform: 'browser' };

export async function buildPhone() {
  const bundle = async (entry) => (await build({ ...web, entryPoints: [entry], format: 'iife' })).outputFiles[0].text;
  const css = (await build({ ...web, entryPoints: ['src/phone/site/style.css'] })).outputFiles[0].text;
  const [app, html, icon] = await Promise.all([bundle('src/phone/site/app.ts'), readFile('src/phone/site/index.html', 'utf8'), readFile('build/icon.png')]);
  const manifest = JSON.stringify({
    name: 'Diretor',
    short_name: 'Diretor',
    start_url: '/',
    display: 'standalone',
    background_color: '#121417',
    theme_color: '#121417',
    icons: [{ src: '/icon.png', sizes: '512x512', type: 'image/png', purpose: 'any' }],
  });
  // A marca da versão no service worker: mudou o site, o celular guarda o novo.
  const mark = createHash('sha256').update(app + css + html).digest('hex').slice(0, 12);
  const sw = (await bundle('src/phone/site/sw.ts')).replaceAll('__VERSAO__', mark);
  const text = (type, body) => `{type:${JSON.stringify(type)},body:${JSON.stringify(body)}}`;
  const site = `
const bin = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer;
export default {
  '/index.html': ${text('text/html; charset=utf-8', html)},
  '/app.js': ${text('text/javascript; charset=utf-8', app)},
  '/style.css': ${text('text/css; charset=utf-8', css)},
  '/sw.js': ${text('text/javascript; charset=utf-8', sw)},
  '/manifest.webmanifest': ${text('application/manifest+json', manifest)},
  '/icon.png': { type: 'image/png', body: bin(${JSON.stringify(icon.toString('base64'))}) },
};`;
  await build({
    entryPoints: ['src/phone/entry.ts'],
    outfile: 'dist/phone/worker.js',
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'browser',
    minify: true,
    logLevel: 'info',
    plugins: [
      {
        name: 'phone-site',
        setup(b) {
          b.onResolve({ filter: /^phone:site$/ }, () => ({ path: 'site', namespace: 'phone' }));
          b.onLoad({ filter: /.*/, namespace: 'phone' }, () => ({ contents: site, loader: 'js' }));
        },
      },
    ],
  });
}
