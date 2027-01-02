// Roda uma parte só do teste de ponta a ponta (scripts/e2e.mjs), para o CI rodar todas ao mesmo tempo.
//   node scripts/e2e-parte.mjs 2        roda a parte 2
//   node scripts/e2e-parte.mjs --lista  mostra as partes, para conferir com o CI
// Monta um arquivo com a preparação (até o primeiro bloco), os trechos "// @comum" e a parte pedida. O resto vira
// linha em branco: o número da linha de um erro é o mesmo do e2e.mjs. Nada fica de fora: as partes são
// pedaços seguidos do arquivo, e a soma delas é ele inteiro.
import { spawn } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = import.meta.dirname;
const lines = readFileSync(join(dir, 'e2e.mjs'), 'utf8').split(/\r?\n/);
const firstBlock = lines.findIndex((l) => l.startsWith('// ---------- '));
const tail = lines.findIndex((l) => l.startsWith('// @resultado'));
const marks = lines.flatMap((l, i) => {
  const m = /^\/\/ @parte (\d+) (com-projeto|sem-app)$/.exec(l);
  return m ? [{ n: Number(m[1]), kind: m[2], line: i }] : [];
});
const wrong = lines.findIndex((l) => l.startsWith('// @parte') && !/^\/\/ @parte \d+ (com-projeto|sem-app)$/.test(l));
if (firstBlock < 0 || tail < 0 || wrong >= 0 || marks.some((m, i) => m.n !== i + 2)) {
  console.error(`✗ As marcas do e2e.mjs não batem (partes: 1, ${marks.map((m) => m.n).join(', ')}${wrong >= 0 ? `; linha ${wrong + 1}` : ''}).`);
  process.exit(2);
}
const total = marks.length + 1;
if (process.argv[2] === '--lista') {
  console.log(JSON.stringify(Array.from({ length: total }, (_, i) => i + 1)));
  process.exit(0);
}
const part = Number(process.argv[2]);
if (!Number.isInteger(part) || part < 1 || part > total) {
  console.error(`Uso: node scripts/e2e-parte.mjs <1 a ${total}>`);
  process.exit(2);
}

const mark = marks[part - 2];
const from = mark?.line ?? firstBlock;
const to = marks[part - 1]?.line ?? tail;
let common = false;
const kept = lines.map((l, i) => {
  if (l === '// @comum') common = true;
  else if (l === '// @fim-comum') common = false;
  if (i === mark?.line) return mark.kind === 'sem-app' ? 'await app.close();' : 'await startPart();';
  return i < firstBlock || i >= tail || common || (i >= from && i < to) ? l : '';
});
const file = join(dir, `.e2e-parte-${part}.mjs`);
writeFileSync(file, kept.join('\n'));
const child = spawn(process.execPath, [file], { stdio: 'inherit' });
child.on('exit', (code) => {
  rmSync(file, { force: true });
  process.exit(code ?? 1);
});
