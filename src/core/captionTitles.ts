// Legenda em títulos (botão direito na legenda → Virar títulos): a legenda sai e no lugar dela entram títulos comuns,
// com a mesma letra, cor, contorno, caixa e efeitos de texto, no mesmo lugar da tela. Por palavra, cada uma vira um
// título no tempo dela (o mesmo do karaokê: as palavras longas levam mais); inteira, um título com a frase toda.
// Como título, a palavra ganha o que a legenda não tem: posição livre, 3D, Atrás da pessoa, Prender no vídeo e keyframes.

import { captionWords, emphasisOf, karaokeTimes } from './captions';
import { type CaptionClip, newId, type Project, type TextStyle, type TitleClip } from './model';
import type { NewClipSpec, Op } from './operations';
import { evalClipProp } from './properties';
import { roughTextBox } from './reframe';
import { round } from './time';

export type CaptionSplit = 'word' | 'whole';
export const CAPTION_SPLITS: CaptionSplit[] = ['word', 'whole'];

/** Os ids dos títulos de uma legenda (a primeira palavra fica com `id`; as outras, `${id}_w1`, `${id}_w2`...). */
export const captionTitleId = (id: string, i: number) => (i === 0 ? id : `${id}_w${i}`);

/**
 * As operações que trocam a legenda `c` por títulos (`by` word: um por palavra; whole: um com o texto todo). A Posição
 * Y do título põe o texto onde a legenda estava (a legenda mede da base, a 90% da altura; o título, do meio do quadro).
 */
export function captionTitleOps(p: Project, c: CaptionClip, by: CaptionSplit = 'word', id = newId('ttl')): Op[] {
  const { width: W, height: H } = p.settings;
  const words = captionWords(c.text);
  const em = new Set(emphasisOf(c));
  const style: TextStyle = { ...c.style };
  const y0 = evalClipProp(c, 'y', c.start);
  const scale = evalClipProp(c, 'scale', c.start);
  const opacity = evalClipProp(c, 'opacity', c.start);
  const ops: Op[] = [{ op: 'removeClip', clipId: c.id }];
  /** Um título no lugar da legenda, com o texto `text` de `start` a `start + duration`. */
  const add = (tid: string, text: string, start: number, duration: number, extra: Partial<NewClipSpec>) => {
    const box = roughTextBox({ kind: 'title', text, style: extra.style ?? style } as TitleClip, W);
    const y = round(H * 0.4 - box.h / 2 + y0);
    ops.push({
      op: 'addClip',
      clip: { kind: 'title', id: tid, name: text.slice(0, 40), text, start: round(start), duration: round(duration), style, ...(c.textFx ? { textFx: c.textFx } : {}), ...extra },
    });
    if (y) ops.push({ op: 'setProperty', clipId: tid, prop: 'y', value: y });
    if (scale !== 1) ops.push({ op: 'setProperty', clipId: tid, prop: 'scale', value: scale });
    if (opacity !== 1) ops.push({ op: 'setProperty', clipId: tid, prop: 'opacity', value: opacity });
  };
  if (by === 'whole' || words.length < 2) {
    add(id, c.text, c.start, c.duration, em.size ? { emphasis: [...em] } : {});
    return ops;
  }
  const times = karaokeTimes(c);
  words.forEach((w, i) => {
    // Começo e fim arredondados do mesmo jeito: uma palavra termina onde a próxima começa, sem sobrar nem faltar.
    const t0 = round(c.start + times[i]!);
    const t1 = round(c.start + (i + 1 < words.length ? times[i + 1]! : c.duration));
    // A palavra destacada fica na cor de destaque (no título ela é a cor dele).
    const accent = em.has(i) && style.accent ? { style: { ...style, color: style.accent } } : {};
    add(captionTitleId(id, i), w, t0, Math.max(0.05, round(t1 - t0)), accent);
  });
  return ops;
}
