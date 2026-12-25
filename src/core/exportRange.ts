// Exportar só um trecho (o marcado com I e O na tela Editar): uma cópia do projeto sem o que vem antes e depois,
// pelo mesmo planejador de apagar trecho da linha do tempo (as legendas e os títulos andam junto). Aqui a música
// também perde o que fica de fora: toca a parte dela que estava embaixo do trecho. O projeto aberto não muda.
// Dessa cópia saem o som, a duração e as legendas. A imagem sai do projeto inteiro (rangeLook), nos instantes do trecho:
// cortado no meio, um título repetiria a entrada, e uma frase que vira de outra (ou uma cena que a onda já trocou)
// perderia a camada de antes.
import { type Project, projectDuration } from './model';
import { applyOps } from './operations';
import { planRemoveRanges } from './ripple';

const EPS = 1e-3;

/** De onde sai a imagem de uma exportação de só um trecho: o projeto inteiro, a partir de `start`. */
export interface ExportLook {
  project: Project;
  start: number;
}

/** A imagem do trecho [start, end) de `p` (undefined: o trecho é o projeto todo, projectRange devolve o próprio). */
export function rangeLook(p: Project, start: number, end: number): ExportLook | undefined {
  return projectRange(p, start, end) === p ? undefined : { project: p, start: Math.max(0, Math.min(start, end)) };
}

/** Só as camadas perto do trecho: as que precisam estar prontas (vídeos, imagens, recortes) antes do primeiro quadro. */
export function nearLook(look: ExportLook, duration: number): Project {
  const [a, b] = [look.start - NEAR, look.start + duration + NEAR];
  return { ...look.project, clips: look.project.clips.filter((c) => c.start < b && c.start + c.duration > a) };
}
/** Folga antes e depois do trecho (s): uma transição mostra um pedaço do vídeo vizinho. */
const NEAR = 5;

export function projectRange(p: Project, start: number, end: number): Project {
  const total = projectDuration(p);
  const s = Math.max(0, Math.min(start, end));
  const e = Math.min(total, Math.max(start, end));
  if (e - s < EPS || (s <= EPS && e >= total - EPS)) return p;
  // Na cópia, as faixas travadas também perdem o trecho (travar é para a edição, não para a exportação).
  let out: Project = { ...p, tracks: p.tracks.map((t) => ({ ...t, locked: false })) };
  // `extend: false`: o corte é no instante exato, para o som cair em cima da imagem (que sai do projeto inteiro).
  const cut = (q: Project, a: number, b: number) => applyOps(q, planRemoveRanges(q, [[a, b]], { music: 'cut', extend: false })).project;
  if (e < total - EPS) out = cut(out, e, total);
  if (s > EPS) out = cut(out, 0, s);
  // As travas voltam como estavam (a cópia segue igual ao projeto, só mais curta).
  const locked = new Map(p.tracks.map((t) => [t.id, t.locked]));
  return { ...out, tracks: out.tracks.map((t) => ({ ...t, locked: locked.get(t.id) ?? t.locked })) };
}
