import { build } from 'esbuild';
import { buildPhone } from './build-phone.mjs';

const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node20', sourcemap: true, logLevel: 'info' };

await Promise.all([
  buildPhone(),
  build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main/main.cjs', external: ['electron', 'ffmpeg-static'] }),
  // O recorte da pessoa roda num processo à parte (o onnxruntime tem um arquivo nativo: fica fora do pacote).
  build({ ...common, entryPoints: ['src/main/cutoutWorker.ts'], outfile: 'dist/main/cutout-worker.cjs', external: ['onnxruntime-node'] }),
  // Achar o 3D de um objeto do vídeo: conta pesada, num processo à parte.
  build({ ...common, entryPoints: ['src/main/solveWorker.ts'], outfile: 'dist/main/solve-worker.cjs' }),
  // Apagar um risco do vídeo e achar os que piscam: também num processo à parte.
  build({ ...common, entryPoints: ['src/main/eraseWorker.ts'], outfile: 'dist/main/erase-worker.cjs' }),
  build({ ...common, entryPoints: ['src/preload/preload.ts'], outfile: 'dist/preload/preload.cjs', external: ['electron'] }),
  // O servidor MCP é autocontido: o Claude Desktop o executa com Node (ou com o próprio Electron).
  build({ ...common, entryPoints: ['src/mcp/server.ts'], outfile: 'dist/mcp/server.cjs' }),
  // O desinstalador do Windows roda este para tirar o Diretor da configuração do Claude Desktop.
  build({ ...common, entryPoints: ['src/main/disconnect-cli.ts'], outfile: 'dist/mcp/desconectar.cjs' }),
]);
