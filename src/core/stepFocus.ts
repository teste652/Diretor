import type { Project } from './model';
import { touchedClipIds, type Op } from './operations';

/** Onde uma etapa da proposta mexe: o trecho da linha do tempo (s) e os clipes dela que existem no projeto. */
export interface StepFocus {
  start: number;
  end: number;
  clipIds: string[];
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * O trecho que uma etapa muda, para mostrar na prévia ao clicar nela. Os clipes são procurados primeiro em
 * `project` (o que a prévia mostra, com o rascunho) e depois em `fallback` (o projeto gravado: um clipe que a
 * etapa apaga só existe lá). Tempos escritos na própria operação (onde cortar, onde entra) também contam.
 * Sem nada que dê para localizar (por exemplo, só o volume geral), devolve null.
 */
export function stepFocus(ops: Op[], project: Project, fallback?: Project): StepFocus | null {
  let start = Infinity;
  let end = -Infinity;
  const add = (a: number, b = a) => {
    if (!num(a) || !num(b)) return;
    start = Math.min(start, a, b);
    end = Math.max(end, a, b);
  };
  const find = (id: string) => project.clips.find((c) => c.id === id) ?? fallback?.clips.find((c) => c.id === id);
  const shown = new Set(project.clips.map((c) => c.id));
  const clipIds: string[] = [];
  for (const id of touchedClipIds(ops)) {
    const c = find(id);
    if (!c) continue;
    add(c.start, c.start + c.duration);
    if (shown.has(id)) clipIds.push(id);
  }
  for (const o of ops) {
    switch (o.op) {
      case 'addClip':
        if (num(o.clip.start)) add(o.clip.start, o.clip.start + (num(o.clip.duration) ? o.clip.duration : 0));
        break;
      case 'splitClip':
      case 'freezeFrame':
      case 'pasteClips':
        add(o.at);
        break;
      case 'setTransition':
        if (num(o.at)) add(o.at);
        break;
      case 'insertFreeze':
        add(o.start, o.start + o.duration);
        break;
      case 'removeRanges':
        for (const [a, b] of o.ranges) add(a, b);
        break;
      case 'overlapSeams':
        for (const x of o.seams) add(x.at, x.at + x.tail);
        break;
      case 'addTemplate':
      case 'addBackground':
      case 'addPiece':
      case 'addDrawing':
      case 'addFigure':
      case 'addScene':
      case 'addMap':
      case 'addChat':
      case 'addToMap':
      case 'click':
        if (num(o.at)) add(o.at);
        break;
      case 'addEffect':
      case 'addSoundEffect':
        if (num(o.at)) add(o.at, o.at + (num(o.duration) ? o.duration : 0));
        break;
      case 'cameraPass':
      case 'addShine':
        if (num(o.at)) add(o.at, o.at + (num(o.duration) ? o.duration : 0));
        break;
      default:
        break;
    }
  }
  if (!Number.isFinite(start)) return null;
  return { start: Math.max(0, start), end: Math.max(start, end), clipIds };
}
