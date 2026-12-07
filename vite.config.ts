import { readFile } from 'node:fs/promises';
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

export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [base64Asset(), react()],
  build: { outDir: '../../dist/renderer', emptyOutDir: true, sourcemap: true },
  server: { port: 5173, strictPort: true },
});
