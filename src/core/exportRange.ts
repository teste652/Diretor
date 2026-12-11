// Exportar só um trecho (o marcado com I e O na tela Editar): uma cópia do projeto sem o que vem antes e depois,
// pela mesma operação de apagar trecho da linha do tempo (as legendas, títulos e a música andam junto). O projeto
// aberto não muda.
import { type Project, projectDuration } from './model';
import { applyOps } from './operations';

const EPS = 1e-3;

export function projectRange(p: Project, start: number, end: number): Project {
  const total = projectDuration(p);
  const s = Math.max(0, Math.min(start, end));
  const e = Math.min(total, Math.max(start, end));
  if (e - s < EPS || (s <= EPS && e >= total - EPS)) return p;
  // Na cópia, as faixas travadas também perdem o trecho (travar é para a edição, não para a exportação).
  let out: Project = { ...p, tracks: p.tracks.map((t) => ({ ...t, locked: false })) };
  if (e < total - EPS) out = applyOps(out, [{ op: 'removeRanges', ranges: [[e, total]] }]).project;
  if (s > EPS) out = applyOps(out, [{ op: 'removeRanges', ranges: [[0, s]] }]).project;
  // As travas voltam como estavam (a cópia segue igual ao projeto, só mais curta).
  const locked = new Map(p.tracks.map((t) => [t.id, t.locked]));
  return { ...out, tracks: out.tracks.map((t) => ({ ...t, locked: locked.get(t.id) ?? t.locked })) };
}
