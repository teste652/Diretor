// Teste rápido do motor de voz (parakeet-cli do whisper.cpp) que vem com o Diretor, sem microfone nem login.
// Com DIRETOR_VOICE_TEST_MODEL (caminho de um modelo Parakeet, como ggml-parakeet-tdt-0.6b-v3-q4_0.bin),
// transcreve áudio de verdade; sem ele, confere que o programa e as DLLs carregam. Perfil temporário.
// Também aceita DIRETOR_APP para conferir um app instalado.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');
const userData = mkdtempSync(join(tmpdir(), 'diretor-stt-check-'));
const env = { ...process.env, DIRETOR_USER_DATA: userData, DIRETOR_BRIDGE_FILE: join(userData, 'bridge.json'), DIRETOR_SEM_ATUALIZAR: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const installed = process.env.DIRETOR_APP;
const app = await _electron.launch({
  executablePath: installed || require('electron'),
  args: [...(installed ? [] : [resolve('dist/main/main.cjs')]), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-gpu'],
  env,
});
const deadline = setTimeout(() => { console.error('Tempo esgotado no teste da voz.'); void app.close().finally(() => process.exit(2)); }, 120_000);
try {
  const page = await app.firstWindow();
  await page.waitForFunction(() => !!window.__diretor);
  const result = await page.evaluate(() => window.diretor.voiceSelfTest());
  if (!result.installed && process.platform !== 'win32') {
    console.log('– Voz: o motor (parakeet-cli) só vem no Windows; nada a testar aqui.', result.error);
  } else {
    assert.ok(result.ok, JSON.stringify(result));
    console.log(`✓ Voz: o motor do Diretor ${result.help ? 'carrega (programa e DLLs)' : 'abre o modelo e transcreve'}.`, result);
  }
} finally {
  clearTimeout(deadline);
  await app.close();
}
