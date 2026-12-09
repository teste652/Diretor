// Teste rápido do carregamento real da voz em file://, sem microfone, login ou download.
// Usa perfil temporário; também aceita DIRETOR_APP para conferir um app instalado.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { writeSttFixture } from './stt-fixture.mjs';

const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');
const userData = mkdtempSync(join(tmpdir(), 'diretor-stt-check-'));
writeSttFixture(userData);
const env = { ...process.env, DIRETOR_USER_DATA: userData, DIRETOR_BRIDGE_FILE: join(userData, 'bridge.json'), DIRETOR_SEM_ATUALIZAR: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const installed = process.env.DIRETOR_APP;
const app = await _electron.launch({
  executablePath: installed || require('electron'),
  args: [...(installed ? [] : [resolve('dist/main/main.cjs')]), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu'],
  env,
});
const deadline = setTimeout(() => { console.error('Tempo esgotado no teste da voz.'); void app.close().finally(() => process.exit(2)); }, 60_000);
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => !!window.__diretor);
  // Nenhuma rede externa: os arquivos do runtime e o pequeno modelo vêm do disco.
  await page.route(/^https?:\/\//, (route) => route.abort());
  page.on('console', (msg) => { if (msg.type() === 'error') console.error(msg.text()); });
  const result = await page.evaluate(() => window.__diretor.sttInfra());
  assert.ok(result.wasmBytes > 1_000_000 && result.mjs && result.model404 && result.inference, JSON.stringify(result));
  console.log('✓ Voz: sessão real do transformers/ONNX em file://, sem rede externa.', result);
} finally {
  clearTimeout(deadline);
  await app.close();
}
