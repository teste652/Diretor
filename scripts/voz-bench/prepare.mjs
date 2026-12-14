// Medição da voz, parte 1 (roda no CI do Windows, que tem internet): baixa frases faladas em
// português do Brasil com o texto certo (FLEURS pt_br, parte de teste), o whisper.cpp do Windows
// e os modelos que vamos comparar. Tudo vai para VOZ_DIR (padrão: <temp>/voz).
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const require = createRequire(import.meta.url);
const DIR = process.env.VOZ_DIR || join(process.env.RUNNER_TEMP || tmpdir(), 'voz');
const HF = 'https://huggingface.co';
const N_CLIPS = Number(process.env.VOZ_CLIPS || 24);
mkdirSync(DIR, { recursive: true });

async function download(url, dest, headers = {}) {
  if (existsSync(dest) && statSync(dest).size > 0) return dest;
  mkdirSync(dirname(dest), { recursive: true });
  const t = performance.now();
  const res = await fetch(url, { redirect: 'follow', headers });
  if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(`${dest}.part`));
  renameSync(`${dest}.part`, dest);
  console.log(`baixado ${url} (${(statSync(dest).size / 1e6).toFixed(1)} MB, ${((performance.now() - t) / 1000).toFixed(1)} s)`);
  return dest;
}

async function sha256(file) {
  const h = createHash('sha256');
  await pipeline(createReadStream(file), h);
  return h.digest('hex');
}

function ffmpeg() {
  try {
    const p = require('ffmpeg-static');
    if (p && existsSync(p)) return p;
  } catch {
    /* opcional */
  }
  return 'ffmpeg';
}

function findFile(root, name) {
  for (const e of readdirSync(root, { withFileTypes: true })) {
    const p = join(root, e.name);
    if (e.isDirectory()) {
      const f = findFile(p, name);
      if (f) return f;
    } else if (e.name.toLowerCase() === name.toLowerCase()) return p;
  }
  return null;
}

// ---------- whisper.cpp (binários oficiais do Windows) ----------
const gh = { authorization: `Bearer ${process.env.GH_TOKEN ?? ''}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
const rels = await (await fetch('https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=12', { headers: gh })).json();
console.log('--- versões do whisper.cpp (as mais novas) ---');
for (const r of rels) console.log(`${r.tag_name} | ${r.name} | pre=${r.prerelease} | ${r.published_at} | ${r.assets.map((a) => a.name).join(', ')}`);
const rel = rels.find((r) => r.assets.some((a) => a.name === 'whisper-bin-x64.zip'));
if (!rel) throw new Error('nenhuma versão com whisper-bin-x64.zip');
const zip = await download(rel.assets.find((a) => a.name === 'whisper-bin-x64.zip').browser_download_url, join(DIR, 'whisper-bin-x64.zip'));
console.log(`whisper.cpp ${rel.tag_name}: whisper-bin-x64.zip sha256=${await sha256(zip)}`);
const binDir = join(DIR, 'whisper-bin');
if (!existsSync(binDir)) {
  mkdirSync(binDir, { recursive: true });
  execFileSync('tar', ['-xf', zip, '-C', binDir], { stdio: 'inherit' });
}
const server = findFile(binDir, 'whisper-server.exe');
if (!server) throw new Error('whisper-server.exe não veio no zip');
console.log('arquivos do zip:', readdirSync(dirname(server)).join(', '));

// ---------- modelos ----------
const ggml = (process.env.VOZ_GGML || 'ggml-small-q8_0.bin').split(',').filter(Boolean);
for (const f of ggml) await download(`${HF}/ggerganov/whisper.cpp/resolve/main/${f}`, join(DIR, 'models', f));
const models = Object.fromEntries(ggml.map((f) => [f, join(DIR, 'models', f)]));

// Parakeet (NVIDIA, 25 línguas europeias) no próprio whisper.cpp: o parakeet-cli.exe veio no zip.
const pcli = findFile(binDir, 'parakeet-cli.exe');
let parakeet = null;
if (pcli) {
  for (const h of ['-h', '--help']) {
    const r = spawnSync(pcli, [h], { encoding: 'utf8' });
    console.log(`--- parakeet-cli ${h} (saiu ${r.status}) ---\n${(r.stdout ?? '').slice(0, 6000)}\n${(r.stderr ?? '').slice(0, 6000)}`);
  }
  const found = [];
  for (const q of ['parakeet ggml', 'parakeet gguf', 'parakeet-tdt-0.6b-v3']) {
    const list = await (await fetch(`${HF}/api/models?search=${encodeURIComponent(q)}&limit=100`)).json().catch(() => []);
    for (const m of Array.isArray(list) ? list : []) if (!found.includes(m.id)) found.push(m.id);
  }
  console.log('modelos parakeet no HF:', found.join(', '));
  // Prefere o do próprio ggml-org/ggerganov, v3 (multilíngue).
  const rank = (id) => (/^(ggml-org|ggerganov)\//i.test(id) ? 0 : 2) + (/v3/i.test(id) ? 0 : 1);
  for (const id of found.filter((x) => /parakeet/i.test(x)).sort((a, b) => rank(a) - rank(b))) {
    const tree = await (await fetch(`${HF}/api/models/${id}/tree/main`)).json().catch(() => []);
    const files = (Array.isArray(tree) ? tree : []).filter((f) => /\.(bin|gguf)$/i.test(f.path));
    if (!files.length) continue;
    console.log(`${id}: ${files.map((f) => `${f.path} (${(f.size / 1e6).toFixed(0)} MB)`).join(', ')}`);
    if (!/v3/i.test(id) && !files.some((f) => /v3/i.test(f.path))) continue;
    const quants = (process.env.VOZ_PARAKEET || 'q8_0').split(',');
    parakeet = { cli: pcli, models: [] };
    for (const q of quants) {
      const f = files.find((x) => x.path.toLowerCase().includes(`-${q.toLowerCase()}.`));
      if (!f) continue;
      const dest = await download(`${HF}/${id}/resolve/main/${f.path}`, join(DIR, 'models', 'parakeet', f.path.split('/').pop()));
      console.log(`${f.path}: sha256 ${await sha256(dest)} (${statSync(dest).size} bytes)`);
      parakeet.models.push({ model: dest, id: `${id}/${f.path}` });
    }
    break;
  }
  console.log('parakeet escolhido:', parakeet?.id ?? 'nenhum');
}
// O modelo de hoje (transformers.js): os mesmos arquivos de src/main/voiceModel.ts.
const onnxFiles = ['config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'];
for (const f of onnxFiles) await download(`${HF}/onnx-community/whisper-small/resolve/main/${f}`, join(DIR, 'onnx', 'onnx-community', 'whisper-small', ...f.split('/')));

// ---------- frases em português (FLEURS pt_br, teste) ----------
const raw = join(DIR, 'fleurs');
let rows = [];
try {
  const tsv = await download(`${HF}/datasets/google/fleurs/resolve/main/data/pt_br/test.tsv`, join(raw, 'test.tsv'));
  const tgz = await download(`${HF}/datasets/google/fleurs/resolve/main/data/pt_br/audio/test.tar.gz`, join(raw, 'test.tar.gz'));
  if (!existsSync(join(raw, 'test'))) execFileSync('tar', ['-xzf', tgz, '-C', raw], { stdio: 'inherit' });
  for (const line of readFileSync(tsv, 'utf8').split(/\r?\n/)) {
    const c = line.split('\t');
    const i = c.findIndex((x) => x.endsWith('.wav'));
    if (i < 0) continue;
    const wav = findFile(join(raw, 'test'), c[i]);
    if (wav) rows.push({ id: c[0], wav, ref: c[i + 1], samples: Number(c[c.length - 2]) || 0 });
  }
} catch (e) {
  console.log(`FLEURS pelo tar falhou (${e.message}); tentando o servidor de datasets`);
  const r = await (await fetch('https://datasets-server.huggingface.co/rows?dataset=google%2Ffleurs&config=pt_br&split=test&offset=0&length=100')).json();
  for (const [k, x] of r.rows.entries()) {
    const src = x.row.audio?.[0]?.src;
    if (!src) continue;
    const wav = await download(src, join(raw, 'ds', `${k}.wav`));
    rows.push({ id: String(x.row.id), wav, ref: x.row.raw_transcription, samples: x.row.num_samples || 0 });
  }
}
console.log(`FLEURS: ${rows.length} gravações`);

// Frases diferentes (cada frase foi lida por mais de uma pessoa), de 4 a 22 s: o tamanho de um ditado.
const FF = ffmpeg();
const clips = [];
const seen = new Set();
for (const r of rows) {
  if (clips.length >= N_CLIPS) break;
  if (seen.has(r.id)) continue;
  const out = join(DIR, 'clips', `${String(clips.length).padStart(2, '0')}.wav`);
  mkdirSync(dirname(out), { recursive: true });
  execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', '-i', r.wav, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', out]);
  const dur = (statSync(out).size - 44) / 32000;
  if (dur < 4 || dur > 22) continue;
  seen.add(r.id);
  clips.push({ name: `fleurs-${r.id}`, wav: out, ref: r.ref, dur });
}
// Um ditado longo (~1 min): 6 frases emendadas com meio segundo de silêncio.
const longParts = clips.slice(0, 6);
const list = join(DIR, 'clips', 'long.txt');
const sil = join(DIR, 'clips', 'sil.wav');
execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '0.5', '-c:a', 'pcm_s16le', sil]);
writeFileSync(list, longParts.flatMap((c) => [`file '${c.wav.replace(/\\/g, '/')}'`, `file '${sil.replace(/\\/g, '/')}'`]).join('\n'));
const longWav = join(DIR, 'clips', 'long.wav');
execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c:a', 'pcm_s16le', longWav]);
const long = { name: 'longo-6-frases', wav: longWav, ref: longParts.map((c) => c.ref).join(' '), dur: (statSync(longWav).size - 44) / 32000 };

const total = clips.reduce((s, c) => s + c.dur, 0);
console.log(`frases: ${clips.length}, ${total.toFixed(0)} s no total; ditado longo: ${long.dur.toFixed(1)} s`);
writeFileSync(join(DIR, 'bench.json'), JSON.stringify({ whisperTag: rel.tag_name, server, models, parakeet, onnxRoot: join(DIR, 'onnx'), clips, long }, null, 2));
