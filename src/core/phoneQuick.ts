// "Cortar e efeitos" do celular: o que a pessoa escolheu vira operações do projeto, sem a IA.
import { PHONE_EFFECTS, type PhoneRequest } from '../shared/phone';
import { type MediaItem, newId, type Project, projectDuration } from './model';
import { applyOps, type Op } from './operations';
import { soundOps } from './phoneSound';
import { normalizeRanges, planRemoveRanges, type TimeRange } from './ripple';
import { CUT_ZOOM } from './sceneZoom';
import { round } from './time';
import { cutZoomEverywhere } from './zoomCuts';

/** Menos que isto não é um vídeo. */
const LEFT = 0.5;

/**
 * As operações, na ordem, e o recado para o celular. `added`: as músicas novas do pedido, já na Mídia do projeto. Os tempos são os do vídeo que a pessoa viu (o projeto de agora).
 * A Música não pula num corte, como no Diretor, mas acaba junto com o vídeo: o que sobrar no fim sai.
 */
export function quickOps(p: Project, r: PhoneRequest, added: Pick<MediaItem, 'id' | 'name' | 'duration'>[] = []): { ops: Op[]; note: string } {
  const ops: Op[] = [];
  const notes: string[] = [];
  let now = p;
  const add = (next: Op[]) => {
    if (!next.length) return;
    const done = applyOps(now, next);
    now = done.project;
    ops.push(...next);
  };
  const end = projectDuration(p);
  if (r.sound) {
    const s = soundOps(p, r.sound, added);
    add(s.ops);
    notes.push(s.note);
  }
  const fx = r.fx && PHONE_EFFECTS.find((e) => e.id === r.fx!.id);
  if (fx && fx.id !== 'zoom') {
    const from = Math.min(r.fx!.from ?? 0, Math.max(0, end - LEFT));
    const to = Math.min(r.fx!.to ?? end, end);
    add([{ op: 'addEffect', id: newId('fx'), effect: fx.id, at: round(from), duration: round(Math.max(LEFT, to - from)) }]);
    notes.push(`Pus o efeito ${fx.label}.`);
  }
  // Um corte que vai até o fim do vídeo leva também o que passa dele (um quadro, pelo arredondamento).
  const cuts = normalizeRanges(p, (r.cuts ?? []).map(([a, b]): TimeRange => [a, b > end - 0.1 ? end : b]).filter(([a]) => a < end));
  if (cuts.length) {
    const gone = cuts.reduce((t, [a, b]) => t + Math.min(b, end) - a, 0);
    const left = round(end - gone);
    if (left < LEFT) throw new Error('Os cortes tirariam o vídeo inteiro.');
    add(planRemoveRanges(now, cuts));
    const over = projectDuration(now);
    if (over > left + 0.02) add(planRemoveRanges(now, [[left, over]], { music: 'cut', extend: false }));
    notes.push(`Tirei ${gone.toFixed(1).replace('.', ',')} s do vídeo.`);
  }
  if (fx?.id === 'zoom') {
    const zoom = cutZoomEverywhere(now, CUT_ZOOM, true).ops;
    add(zoom);
    notes.push(zoom.length ? `Pus zoom em ${zoom.length === 1 ? '1 corte' : `${zoom.length} cortes`}.` : 'Não achei corte onde o zoom caiba.');
  }
  if (!ops.length) throw new Error(notes.join(' ') || 'Não havia nada para mudar.');
  return { ops, note: notes.join(' ') };
}
