// Medição da voz, parte 2: transcreve as mesmas frases com o whisper.cpp (Whisper pelo servidor local, com
// o modelo carregado uma vez), com o Parakeet (parakeet-cli) e com o próprio Diretor (o app de verdade, do
// clique ao texto), e compara erros por palavra (WER) e tempo de espera por frase.
// Resultado de dez/2026 (com o motor antigo, transformers.js no navegador): docs/correcoes/2026-12-14-voz-parakeet.md.
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, appendFileSync, createWriteStream } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { wer, normalizeWords } from './wer.mjs';

const require = createRequire(import.meta.url);
const DIR = process.env.VOZ_DIR || join(process.env.RUNNER_TEMP || tmpdir(), 'voz');
const bench = JSON.parse(readFileSync(join(DIR, 'bench.json'), 'utf8'));
const THREADS = Math.min(8, cpus().length);
const only = (process.env.VOZ_ONLY || '').split(',').filter(Boolean);
const results = [];

try {
  console.log('processador:', execFileSync('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_Processor).Name'], { encoding: 'utf8' }).trim(), `| ${cpus().length} núcleos lógicos`);
} catch {
  console.log('processador:', cpus()[0]?.model, `| ${cpus().length} núcleos lógicos`);
}

function summarize(name, rows, loadMs, longRow) {
  const errs = rows.reduce((s, r) => s + r.errors, 0);
  const words = rows.reduce((s, r) => s + r.words, 0);
  const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
  const audio = rows.reduce((s, r) => s + r.dur, 0);
  const sum = { name, wer: (100 * errs) / words, meanMs: ms.reduce((s, x) => s + x, 0) / ms.length, p90Ms: ms[Math.floor(ms.length * 0.9)], rtf: ms.reduce((s, x) => s + x, 0) / 1000 / audio, loadMs, long: longRow ?? null, rows };
  results.push(sum);
  console.log(`\n=== ${name}: WER ${sum.wer.toFixed(1)}% | espera média ${(sum.meanMs / 1000).toFixed(2)} s (p90 ${(sum.p90Ms / 1000).toFixed(2)} s) | ${(1 / sum.rtf).toFixed(1)}x tempo real | carga ${(loadMs / 1000).toFixed(1)} s${longRow ? ` | longo ${longRow.dur.toFixed(0)} s → ${(longRow.ms / 1000).toFixed(1)} s, WER ${((100 * longRow.errors) / longRow.words).toFixed(1)}%` : ''}`);
  for (const r of rows.slice(0, 3)) console.log(`  [${r.name}] ${(r.ms / 1000).toFixed(2)} s\n    certo: ${r.ref}\n    saiu:  ${r.text}`);
  console.log('  -- as 3 piores --');
  for (const r of [...rows].sort((a, b) => b.errors / b.words - a.errors / a.words).slice(0, 3)) console.log(`  [${r.name}] ${r.errors}/${r.words} erros\n    certo: ${r.ref}\n    saiu:  ${r.text}`);
  if (longRow) console.log(`  -- longo --\n    saiu: ${longRow.text.slice(0, 1500)}`);
  writeFileSync(join(DIR, 'results.json'), JSON.stringify(results, null, 2));
}

function score(clip, text, ms) {
  const ref = normalizeWords(clip.ref);
  const { errors } = wer(ref, normalizeWords(text));
  return { name: clip.name, dur: clip.dur, ref: clip.ref, text, ms, errors, words: ref.length };
}

const wavBytes = (clip) => readFileSync(clip.wav);
/** Amostras float32 do WAV 16 kHz mono 16 bits que o prepare.mjs gerou. */
function pcm(clip) {
  const b = wavBytes(clip);
  let off = 12;
  while (off < b.length - 8 && b.toString('ascii', off, off + 4) !== 'data') off += 8 + b.readUInt32LE(off + 4);
  const n = Math.floor(b.readUInt32LE(off + 4) / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = b.readInt16LE(off + 8 + i * 2) / 32768;
  return out;
}

// ---------- whisper.cpp: servidor local, modelo carregado uma vez ----------
async function cppModel(modelFile, configs) {
  const port = 18000 + Math.floor(Math.random() * 2000);
  const log = createWriteStream(join(DIR, `server-${modelFile}.log`));
  const t0 = performance.now();
  const proc = spawn(bench.server, ['-m', bench.models[modelFile], '-t', String(THREADS), '-l', 'pt', '--host', '127.0.0.1', '--port', String(port)], { cwd: dirname(bench.server), windowsHide: true });
  let stderr = '';
  proc.stderr.on('data', (d) => ((stderr += d), log.write(d)));
  proc.stdout.on('data', (d) => log.write(d));
  const base = `http://127.0.0.1:${port}`;
  for (;;) {
    if (proc.exitCode !== null) throw new Error(`whisper-server saiu (${proc.exitCode}): ${stderr.slice(-2000)}`);
    try {
      if ((await fetch(base)).ok) break;
    } catch {
      /* ainda subindo */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  const loadMs = performance.now() - t0;
  console.log(`\nwhisper-server ${modelFile} pronto em ${(loadMs / 1000).toFixed(1)} s`);
  console.log(stderr.split('\n').filter((l) => /system_info|backend|CPU|AVX|flash|load time|model size/i.test(l)).slice(0, 12).join('\n'));
  const ask = async (clip, extra) => {
    const fd = new FormData();
    fd.append('file', new Blob([wavBytes(clip)], { type: 'audio/wav' }), 'a.wav');
    fd.append('response_format', 'json');
    fd.append('language', 'pt');
    fd.append('temperature', '0.0');
    fd.append('temperature_inc', '0.2');
    for (const [k, v] of Object.entries(extra)) fd.append(k, String(v));
    const t = performance.now();
    const res = await fetch(`${base}/inference`, { method: 'POST', body: fd });
    const body = await res.text();
    const ms = performance.now() - t;
    if (!res.ok) throw new Error(`inference ${res.status}: ${body.slice(0, 300)}`);
    return { text: (JSON.parse(body).text ?? '').replace(/\s+/g, ' ').trim(), ms };
  };
  try {
    for (const cfg of configs) {
      if (only.length && !only.some((o) => cfg.name.includes(o))) continue;
      await ask(bench.clips[0], cfg.params(bench.clips[0])); // aquece
      const rows = [];
      for (const clip of bench.clips) {
        const { text, ms } = await ask(clip, cfg.params(clip));
        rows.push(score(clip, text, ms));
      }
      let longRow = null;
      if (cfg.long) {
        const { text, ms } = await ask(bench.long, cfg.params(bench.long));
        longRow = score(bench.long, text, ms);
      }
      summarize(cfg.name, rows, loadMs, longRow);
    }
  } finally {
    proc.kill();
    log.end();
  }
}

// O contexto do áudio do Whisper: 1500 posições = 30 s. Menos posições = menos conta no codificador.
const audioCtx = (clip) => Math.min(1500, Math.ceil((clip.dur + 1.5) * 50));

const has = (f) => !!bench.models[f];
if (has('ggml-small-q8_0.bin')) {
  await cppModel('ggml-small-q8_0.bin', [
    { name: 'whisper.cpp small q8_0, greedy', params: () => ({ beam_size: 1 }), long: true },
  ]);
}
if (has('ggml-large-v3-turbo-q5_0.bin')) {
  await cppModel('ggml-large-v3-turbo-q5_0.bin', [{ name: 'whisper.cpp turbo q5_0, greedy', params: () => ({ beam_size: 1 }), long: true }]);
}
if (has('ggml-large-v3-turbo-q8_0.bin')) {
  await cppModel('ggml-large-v3-turbo-q8_0.bin', [{ name: 'whisper.cpp turbo q8_0, greedy', params: () => ({ beam_size: 1 }) }]);
}

// ---------- Parakeet (NVIDIA) pelo parakeet-cli do whisper.cpp: um processo por frase (carrega o modelo a cada vez) ----------
if (bench.parakeet?.models?.length && (!only.length || only.includes('parakeet') || only.includes('sonda'))) {
  const { cli } = bench.parakeet;
  const runP = (model, clip, extra = []) =>
    new Promise((ok, fail) => {
      const t = performance.now();
      const p = spawn(cli, ['-m', model, '-f', clip.wav, '-t', String(THREADS), ...extra], { cwd: dirname(cli), windowsHide: true });
      let out = '';
      let err = '';
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (err += d));
      p.on('error', fail);
      p.on('exit', (code) => {
        const ms = performance.now() - t;
        if (code !== 0) return fail(new Error(`parakeet-cli saiu ${code}: ${err.slice(-1500)}`));
        const text = out
          .split(/\r?\n/)
          .map((l) => l.replace(/^\s*\[[^\]]*-->[^\]]*\]\s*/, '').trim())
          .filter(Boolean)
          .join(' ');
        ok({ text, ms, out, err });
      });
    });
  // Sonda (VOZ_ONLY=sonda): a saída crua e as opções de legenda/tempo (para o Legendar pela fala).
  const probeModel = bench.parakeet.models[0].model;
  const probes = !only.includes('sonda') ? [] : [
    [bench.clips[0], ['-ps']],
    [bench.long, ['-ps']],
    [bench.clips[1], ['-ps', '-otxt', '-of', join(DIR, 'pk')]],
    // Vários arquivos numa chamada só (o Legendar pela fala manda várias janelas).
    [bench.clips[2], ['-ps', bench.clips[3].wav, bench.clips[4].wav]],
  ];
  for (const [clip, extra] of probes) {
    try {
      const r = await runP(probeModel, clip, extra);
      console.log(`\n--- sonda parakeet ${extra.join(' ') || '(nada)'}: ${(r.ms / 1000).toFixed(2)} s\nSTDOUT:\n${r.out.slice(0, 5000)}\nSTDERR (fim):\n${r.err.split('\n').slice(-25).join('\n')}`);
      for (const f of ['pk.txt']) {
        try {
          console.log(`arquivo ${f}:\n${readFileSync(join(DIR, f), 'utf8').slice(0, 2500)}`);
        } catch {
          /* não gerou */
        }
      }
    } catch (e) {
      console.log(`--- sonda parakeet ${extra.join(' ')}: falhou: ${e.message.slice(0, 600)}`);
    }
  }
  for (const { model, id } of only.includes('sonda') || (only.length && !only.includes('parakeet')) ? [] : bench.parakeet.models) {
    try {
      await runP(model, bench.clips[0]);
      const rows = [];
      for (const clip of bench.clips) {
        const { text, ms } = await runP(model, clip);
        rows.push(score(clip, text, ms));
      }
      const l = await runP(model, bench.long);
      summarize(`Parakeet v3 (${id.split('/').pop()}), parakeet-cli, carrega a cada frase`, rows, 0, score(bench.long, l.text, l.ms));
    } catch (e) {
      console.log('parakeet falhou:', e.message);
    }
  }
}

// ---------- o Diretor de verdade: o app (Electron) com o motor que ele leva, do clique à resposta ----------
// Precisa de vendor/whisper (npm run fetch:whisper) e de um modelo Parakeet q8_0 baixado pelo prepare.mjs.
const appModel = bench.parakeet?.models?.find((m) => /q8_0/.test(m.model));
if (appModel && (!only.length || only.includes('app'))) {
  const { _electron } = require('playwright-core');
  const userData = mkdtempSync(join(tmpdir(), 'diretor-voz-bench-'));
  const modelDir = join(userData, 'modelos', 'ggml-org', 'parakeet-GGUF');
  mkdirSync(modelDir, { recursive: true });
  cpSync(appModel.model, join(modelDir, 'ggml-parakeet-tdt-0.6b-v3-q8_0.bin'));
  const env = { ...process.env, DIRETOR_USER_DATA: userData, DIRETOR_BRIDGE_FILE: join(userData, 'bridge.json'), DIRETOR_SEM_ATUALIZAR: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: require('electron'), args: [resolve('dist/main/main.cjs'), '--disable-gpu'], env });
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => !!window.__diretor);
    page.on('console', (m) => m.type() === 'error' && console.error('[app]', m.text()));
    const loadMs = await page.evaluate(async () => {
      const t = performance.now();
      window.__vozBench = await window.__diretor.loadStt();
      return performance.now() - t;
    });
    const run = (clip) =>
      page.evaluate(async (b64) => {
        const bin = atob(b64);
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        const audio = new Float32Array(u8.buffer);
        const t = performance.now();
        const text = await window.__vozBench.run(audio);
        return { text, ms: performance.now() - t };
      }, Buffer.from(pcm(clip).buffer).toString('base64'));
    await run(bench.clips[0]);
    const rows = [];
    for (const clip of bench.clips) {
      const { text, ms } = await run(clip);
      rows.push(score(clip, text, ms));
    }
    const l = await run(bench.long);
    summarize('Diretor (app): Parakeet v3 q8_0, do clique ao texto', rows, loadMs, score(bench.long, l.text, l.ms));
    // As legendas: frases com tempo de um trecho de 28 s.
    const seg = await page.evaluate(async (b64) => {
      const bin = atob(b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const t = performance.now();
      const s = await window.__vozBench.segments(new Float32Array(u8.buffer).subarray(0, 28 * 16000));
      return { s, ms: performance.now() - t };
    }, Buffer.from(pcm(bench.long).buffer).toString('base64'));
    console.log(`\nLegendar pela fala (28 s): ${seg.s.length} frases em ${(seg.ms / 1000).toFixed(1)} s`);
    for (const x of seg.s) console.log(`  ${x.start?.toFixed(2)} → ${x.end?.toFixed(2)}  ${x.text}`);
  } finally {
    await app.close();
  }
}

// ---------- quadro final ----------
console.log('\nerros por frase (erros/palavras) em cada motor:');
for (const [i, c] of bench.clips.entries()) console.log(`  ${c.name} ${c.dur.toFixed(1)} s: ${results.map((r) => (r.rows[i] ? `${r.rows[i].errors}/${r.rows[i].words}` : '-')).join(' | ')}`);
const lines = [
  `| Motor | Erros (WER) | Espera média por frase | p90 | Velocidade | Carga | Ditado de ~1 min |`,
  `|---|---|---|---|---|---|---|`,
  ...results.map(
    (r) =>
      `| ${r.name} | ${r.wer.toFixed(1)}% | ${(r.meanMs / 1000).toFixed(2)} s | ${(r.p90Ms / 1000).toFixed(2)} s | ${(1 / r.rtf).toFixed(1)}x | ${(r.loadMs / 1000).toFixed(1)} s | ${r.long ? `${(r.long.ms / 1000).toFixed(1)} s, WER ${((100 * r.long.errors) / r.long.words).toFixed(1)}%` : '-'} |`,
  ),
];
const audio = bench.clips.reduce((s, c) => s + c.dur, 0);
const head = `Medição da voz: ${bench.clips.length} frases do FLEURS pt-BR (${audio.toFixed(0)} s, ${(audio / bench.clips.length).toFixed(1)} s em média), whisper.cpp ${bench.whisperTag}, ${THREADS} threads.\n\n`;
console.log(`\n${head}${lines.join('\n')}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${head}${lines.join('\n')}\n`);
