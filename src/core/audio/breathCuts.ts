// Das marcas de cada vídeo (segundos do arquivo) para a linha do tempo: onde fica
// cada respiração e cada pausa no projeto e qual trecho sai se ela for cortada. O
// corte deixa um fiozinho de silêncio do lado da fala (o fim da palavra e o começo
// da próxima nunca são cortados) e cai na grade dos quadros; o som cruzado das
// emendas (60 ms por padrão) junta as falas sem estalo.

import type { Project, VideoClip } from '../model';
import type { TimeRange } from '../ripple';
import { type AudioMark, KEEP_AFTER, KEEP_BEFORE, type MarkKind } from './breaths';
import { voiceClips } from './plan';
import { sourceEnd, toTimeline } from '../speed';

export interface BreathItem {
  /** Estável entre análises: o arquivo e o começo do vão nele. */
  id: string;
  kind: MarkKind;
  conf: number;
  clipId: string;
  /** O vão na linha do tempo (s). */
  t0: number;
  t1: number;
  /** A respiração dentro dele (linha do tempo), quando há. */
  b0?: number;
  b1?: number;
  /** O trecho que sai se cortar (linha do tempo, na grade dos quadros). */
  cut: TimeRange;
}

/** Confiança a partir da qual uma respiração já vem marcada para cortar. */
export const AUTO_CUT_CONF = 0.7;

export const markId = (path: string, m: AudioMark) => `${path}|${m.s.toFixed(3)}`;

/** As marcas na linha do tempo, em ordem; só as que cabem inteiras num pedaço que soa. */
export function breathItems(p: Project, marks: Map<string, AudioMark[]>): BreathItem[] {
  const fps = p.settings.fps;
  const media = new Map(p.media.map((m) => [m.id, m]));
  const out: BreathItem[] = [];
  for (const c of voiceClips(p) as VideoClip[]) {
    const path = media.get(c.mediaId)?.path;
    const list = path ? marks.get(path) : undefined;
    if (!path || !list) continue;
    const tl = (s: number) => toTimeline(c, s);
    const end = sourceEnd(c);
    for (const m of list) {
      if (m.s < c.in - 1e-6 || m.e > end + 1e-6) continue;
      const a = Math.ceil((tl(m.s + KEEP_AFTER) - 1e-6) * fps) / fps;
      const b = Math.floor((tl(m.e - KEEP_BEFORE) + 1e-6) * fps) / fps;
      if (b - a < 2 / fps - 1e-6) continue;
      out.push({
        id: markId(path, m),
        kind: m.kind,
        conf: m.conf,
        clipId: c.id,
        t0: tl(m.s),
        t1: tl(m.e),
        ...(m.bs !== undefined && m.be !== undefined ? { b0: tl(m.bs), b1: tl(m.be) } : {}),
        cut: [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000],
      });
    }
  }
  return out.sort((x, y) => x.t0 - y.t0);
}

/** Cortar por padrão? Pausas sim; respirações com confiança alta. */
export const defaultCut = (it: BreathItem) => it.kind === 'pause' || it.conf >= AUTO_CUT_CONF;

/** Os trechos a apagar, em ordem e sem sobreposição. */
export function cutRanges(items: BreathItem[]): TimeRange[] {
  const r = items.map((i) => i.cut).sort((a, b) => a[0] - b[0]);
  const out: TimeRange[] = [];
  for (const x of r) {
    const last = out[out.length - 1];
    if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]);
    else out.push([x[0], x[1]]);
  }
  return out;
}

/** Quanto o vídeo encurta. */
export const savedSeconds = (ranges: TimeRange[]) => ranges.reduce((s, r) => s + (r[1] - r[0]), 0);

/** Resumo compacto para o Claude: "início-fim:tipo:confiança" na linha do tempo, separados por vírgula. */
export function compactItems(items: BreathItem[]): string {
  return items.map((i) => `${i.cut[0].toFixed(2)}-${i.cut[1].toFixed(2)}:${i.kind === 'breath' ? 'r' : 'p'}:${i.conf.toFixed(2)}`).join(',');
}
