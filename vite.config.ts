import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** "arquivo?base64": o arquivo vira uma string base64 dentro do código (a fonte do texto 3D, sem pedir arquivo depois). */
function base64Asset(): Plugin {
  return {
    name: 'diretor-base64',
    enforce: 'pre',
    async load(id) {
      if (!id.endsWith('?base64')) return null;
      const data = await readFile(id.slice(0, -'?base64'.length));
      return `export default ${JSON.stringify(data.toString('base64'))};`;
    },
  };
}

/**
 * Copia o onnxruntime (wasm + carregador) para dist/renderer/ort: a voz (Whisper local) carrega
 * esses arquivos pelo protocolo diretor-asset://ort/, de dentro do app, sem CDN.
 */
function copyOrt(): Plugin {
  // Só o par "asyncify": é o que o transformers v4 e o próprio pacote do onnxruntime pedem
  // (o WebGPU já vem dentro dele; os pares "jsep" e simples não são usados).
  const files = ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'];
  return {
    name: 'diretor-copy-ort',
    apply: 'build',
    async closeBundle() {
      const here = dirname(fileURLToPath(import.meta.url));
      const src = resolve(here, 'node_modules', 'onnxruntime-web', 'dist');
      const out = resolve(here, 'dist', 'renderer', 'ort');
      await mkdir(out, { recursive: true });
      await Promise.all(files.map((f) => copyFile(join(src, f), join(out, f))));
    },
  };
}

export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [base64Asset(), copyOrt(), react()],
  build: { outDir: '../../dist/renderer', emptyOutDir: true, sourcemap: true },
  server: { port: 5173, strictPort: true },
});
