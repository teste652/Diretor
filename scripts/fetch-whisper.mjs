// Busca o motor da voz para o Windows (o parakeet-cli do whisper.cpp, licença MIT) e põe em
// vendor/whisper, de onde o instalador o leva (extraResources → resources/whisper). Versão e SHA-256
// fixos: todo build leva o mesmo binário. Junto vão as DLLs do Visual C++ que ele usa, para funcionar
// num Windows sem o "Visual C++ Redistributable" (a Microsoft permite levá-las ao lado do programa).
// Em outros sistemas não faz nada (o Diretor é para Windows; a voz avisa que o motor não veio).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { peImports } from './pe-imports.mjs';

// Os binários do Windows saem nas versões "bNNNN" do whisper.cpp (b5907: 20/11/2026, entre a v1.9.5 e a v1.9.6).
export const WHISPER_TAG = 'b5907';
const ZIP_SHA256 = 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b';
const URL = `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_TAG}/whisper-bin-x64.zip`;
const OUT = resolve('vendor', 'whisper');
/** O programa e as bibliotecas que ele carrega (as ggml-cpu-* são uma por geração de processador). */
const KEEP = /^(parakeet-cli\.exe|parakeet\.dll|ggml(-base|-cpu(-[\w]+)?)?\.dll)$/i;
const VC_DLLS = ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'vcomp140.dll'];

if (process.platform !== 'win32') {
  console.log('fetch-whisper: só no Windows (o motor da voz é o parakeet-cli.exe).');
  process.exit(0);
}

const stamp = join(OUT, 'versao.txt');
if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === WHISPER_TAG && existsSync(join(OUT, 'parakeet-cli.exe'))) {
  console.log(`fetch-whisper: ${WHISPER_TAG} já está em vendor/whisper.`);
  process.exit(0);
}

const res = await fetch(URL, { redirect: 'follow' });
if (!res.ok) throw new Error(`fetch-whisper: ${URL} respondeu ${res.status}`);
const zip = Buffer.from(await res.arrayBuffer());
const sha = createHash('sha256').update(zip).digest('hex');
if (sha !== ZIP_SHA256) throw new Error(`fetch-whisper: SHA-256 diferente do esperado (${sha}). O arquivo da versão ${WHISPER_TAG} mudou?`);
const tmp = join(tmpdir(), `whisper-${process.pid}`);
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
writeFileSync(join(tmp, 'w.zip'), zip);
execFileSync('tar', ['-xf', join(tmp, 'w.zip'), '-C', tmp]);

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else yield p;
  }
}
const files = new Map([...walk(tmp)].map((p) => [p.split(/[\\/]/).pop().toLowerCase(), p]));
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
// O programa, as DLLs do zip de que ele precisa (seguindo as importações) e as ggml-cpu-* (carregadas na hora,
// a melhor para o processador da pessoa).
const want = new Set([...files.keys()].filter((n) => KEEP.test(n)));
const queue = [...want];
while (queue.length) {
  const name = queue.shift();
  const path = files.get(name);
  if (!path) throw new Error(`fetch-whisper: o zip não tem ${name}`);
  for (const dep of peImports(readFileSync(path))) {
    if (files.has(dep) && !want.has(dep)) {
      want.add(dep);
      queue.push(dep);
    }
  }
}
const kept = [];
for (const name of want) {
  copyFileSync(files.get(name), join(OUT, name));
  kept.push(name);
}
if (!want.has('parakeet-cli.exe')) throw new Error('fetch-whisper: o zip não tem o parakeet-cli.exe');
const needs = new Set([...want].flatMap((n) => peImports(readFileSync(files.get(n)))));
console.log(`fetch-whisper: as DLLs de sistema que o motor usa: ${[...needs].filter((d) => !want.has(d)).sort().join(', ')}`);

// As DLLs do Visual C++: as do Windows que gera o instalador (as mesmas com que o motor foi testado no CI,
// instaladas pelo Visual C++ Redistributable); sem elas, as da pasta Redist do Visual Studio.
function vcRedistDirs() {
  const dirs = [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')];
  try {
    const vswhere = join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    const vs = execFileSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], { encoding: 'utf8' }).trim();
    const msvc = join(vs, 'VC', 'Redist', 'MSVC');
    for (const ver of readdirSync(msvc).filter((v) => /^\d+\./.test(v)).sort().reverse()) {
      const x64 = join(msvc, ver, 'x64');
      if (!existsSync(x64)) continue;
      for (const d of readdirSync(x64)) if (/^Microsoft\.VC\d+\.(CRT|OpenMP)$/i.test(d)) dirs.push(join(x64, d));
      if (dirs.length) break;
    }
  } catch {
    /* sem Visual Studio */
  }
  return dirs;
}
const redist = vcRedistDirs();
for (const dll of VC_DLLS.filter((d) => needs.has(d))) {
  const from = redist.map((d) => join(d, dll)).find((p) => existsSync(p));
  if (!from) throw new Error(`fetch-whisper: não achei ${dll} para levar junto`);
  copyFileSync(from, join(OUT, dll));
  kept.push(`${dll} (${from})`);
}
writeFileSync(stamp, `${WHISPER_TAG}\n`);
console.log(`fetch-whisper: whisper.cpp ${WHISPER_TAG} (sha256 ${sha}) em vendor/whisper:\n  ${kept.join('\n  ')}`);
rmSync(tmp, { recursive: true, force: true });
