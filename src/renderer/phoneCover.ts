// As capas que o celular pede: a de um instante do vídeo e as que a IA sugere. Saem do vídeo original, no tamanho cheio, de uma
// cópia do projeto: o que está aberto no Diretor não muda.
import { sizeOf } from '../core/cover';
import { AI_FRAMES, choosePicks, coverScript, fixPrompt, fixTimes, parseDesigns, PHRASE_RULES, phrasePrompt, spokenIds, without } from '../core/coverPicks';
import type { Project } from '../core/model';
import { type PhoneCover, phoneTall } from '../shared/phone';
import { drawCover } from './coverDraw';
import { type CoverTile, phrase, studio } from './coverStudio';
import { fontsReady } from './fonts';
import { renderStill } from './frameImage';
import { framesAt, lookAround, type PickFrame, picksSheet } from './picksStudio';

export interface MadeCover {
  cover: PhoneCover;
  big: Uint8Array;
  small: Uint8Array;
}

async function jpg(c: OffscreenCanvas, quality: number): Promise<Uint8Array> {
  return new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer());
}

/** Uma capa em JPG (o que o Instagram pede), do tamanho cheio, e a miniatura dela. Vídeo que não é em pé: o quadro como ele é. */
export async function makeCover(project: Project, id: string, t: CoverTile, why?: string): Promise<MadeCover> {
  const img = await createImageBitmap(await renderStill(without(project, t.hide), t.at));
  await fontsReady();
  const { w, h } = phoneTall(project.settings) ? sizeOf(true) : { w: img.width, h: img.height };
  const c = new OffscreenCanvas(w, h);
  drawCover(c.getContext('2d')!, undefined, phrase(t), { w, h }, { image: img, ar: img.height / img.width });
  img.close();
  const s = new OffscreenCanvas(270, Math.round((270 * h) / w));
  const g = s.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(c, 0, 0, s.width, s.height);
  const text = t.lines?.map((l) => l.text).join(' ');
  return { cover: { id, at: Date.now(), time: t.at, width: w, height: h, ...(text ? { text } : {}), ...(why ? { why } : {}), look: { hide: t.hide, ...(t.lines ? { lines: t.lines, place: t.place } : {}) } }, big: await jpg(c, 0.95), small: await jpg(s, 0.8) };
}

/** O projeto neste instante, pequeno: a imagem de quem acompanha a edição no celular. */
export async function liveShot(project: Project, at: number): Promise<Uint8Array> {
  const img = await createImageBitmap(await renderStill(project, at));
  const k = Math.min(1, 540 / Math.min(img.width, img.height));
  const c = new OffscreenCanvas(Math.round(img.width * k), Math.round(img.height * k));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return jpg(c, 0.75);
}

/** A capa do instante que a pessoa escolheu. */
export function coverAt(project: Project, id: string, at: number, captions: boolean): Promise<MadeCover> {
  return makeCover(project, id, { at, hide: captions ? [] : spokenIds(project) });
}

/** Mostra os quadros à IA e espera a resposta dela. */
async function ask(id: string, frames: readonly PickFrame[], text: string, signal: AbortSignal): Promise<{ text: string } | { error: string }> {
  const sheet = await new Promise<Blob | null>((ok) => picksSheet(frames).toBlob(ok, 'image/jpeg', 0.88));
  const me = `celular-${id}`;
  const stop = () => void window.diretor!.coverStop(me);
  signal.addEventListener('abort', stop);
  const r = await studio
    .ask('capa', { id: me, kind: studio.get().writer, instructions: PHRASE_RULES, text, jpeg: new Uint8Array(await sheet!.arrayBuffer()) })
    .catch((e) => ({ error: e instanceof Error ? e.message : String(e) }))
    .finally(() => signal.removeEventListener('abort', stop));
  signal.throwIfAborted();
  return 'cancelled' in r ? { error: 'parada no meio' } : r;
}

/** A capa de que a pessoa gostou, com o detalhe que ela pediu: outro quadro do mesmo momento, a frase, as cores ou o lugar. */
export async function coverFix(project: Project, id: string, was: PhoneCover, wish: string, signal: AbortSignal, on: { part: (n: number) => void; asking: () => void }): Promise<MadeCover[]> {
  const frames = await framesAt(project, fixTimes(project, was.time), signal);
  if (!frames.length) throw new Error('Não consegui abrir o quadro desta capa.');
  on.part(1);
  on.asking();
  await studio.check();
  // As capas de antes desta versão só guardavam a frase, sem as cores.
  const lines = was.look ? (was.look.lines ?? []) : was.text ? [{ text: was.text, color: '#ffffff' }] : [];
  const r = await ask(id, frames, fixPrompt(frames, { lines, place: was.look?.place ?? 'baixo' }, wish), signal);
  if ('error' in r) throw new Error(`A IA não respondeu: ${r.error.slice(0, 200)}`);
  const [d] = parseDesigns(r.text, frames, 1, true);
  if (!d) throw new Error(/"no"\s*:\s*"([^"]{3,200})/.exec(r.text)?.[1] ?? 'A IA não conseguiu fazer este ajuste. Tente dizer de outro jeito.');
  const hide = was.look?.hide ?? spokenIds(project);
  return [await makeCover(project, `${id}-1`, { at: frames[d.frame].t, hide: [...new Set([...hide, ...d.hide])], ...(d.lines.length ? { lines: d.lines, place: d.place } : {}) }, d.why)];
}

/**
 * As `want` capas sugeridas: a IA olha os melhores quadros, escolhe e escreve a frase. Se ela fizer menos, os quadros mais
 * bonitos sem frase completam. `note`: a IA não respondeu, e só estes foram.
 */
export async function coverIdeas(project: Project, id: string, wish: string, want: number, signal: AbortSignal, on: { part: (n: number) => void; asking: () => void }): Promise<{ made: MadeCover[]; note?: string }> {
  const { seen, spoken, failed } = await lookAround(project, signal, on.part);
  const frames = choosePicks(seen, AI_FRAMES);
  if (!frames.length) throw new Error(failed || 'Não achei nenhum quadro que sirva de capa: o vídeo está vazio ou quase todo preto.');
  on.asking();
  await studio.check();
  const r = await ask(id, frames, phrasePrompt(frames, coverScript(project), project.cover?.title, wish, want), signal);
  const designs = 'text' in r ? parseDesigns(r.text, frames, want) : [];
  const tiles: { t: CoverTile; why?: string }[] = [
    ...designs.map((d) => ({ t: { at: frames[d.frame].t, hide: [...spoken, ...d.hide], lines: d.lines, place: d.place }, why: d.why })),
    ...frames.slice(0, want - designs.length).map((f) => ({ t: { at: f.t, hide: spoken } })),
  ];
  const made: MadeCover[] = [];
  for (const [i, { t, why }] of tiles.entries()) {
    signal.throwIfAborted();
    made.push(await makeCover(project, `${id}-${i + 1}`, t, why));
  }
  return { made, ...(designs.length ? {} : { note: `A IA não escreveu as frases${'error' in r ? ` (${r.error.slice(0, 200)})` : ''}. Estes são os quadros mais bonitos do vídeo.` }) };
}
