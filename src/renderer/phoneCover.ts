// As capas que o celular pede: a de um instante do vídeo e as que a IA sugere. Saem do vídeo original, no tamanho cheio, de uma
// cópia do projeto: o que está aberto no Diretor não muda.
import { sizeOf } from '../core/cover';
import { AI_FRAMES, choosePicks, coverScript, parseDesigns, PHRASE_RULES, phrasePrompt, spokenIds, without } from '../core/coverPicks';
import type { Project } from '../core/model';
import { type PhoneCover, phoneTall } from '../shared/phone';
import { drawCover } from './coverDraw';
import { type CoverTile, phrase, studio } from './coverStudio';
import { fontsReady } from './fonts';
import { renderStill } from './frameImage';
import { lookAround, picksSheet } from './picksStudio';

export interface MadeCover {
  cover: PhoneCover;
  big: Uint8Array;
  small: Uint8Array;
}
/** Quantas capas sem frase acompanham as da IA. */
const PLAIN = 3;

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
  return { cover: { id, at: Date.now(), time: t.at, width: w, height: h, ...(text ? { text } : {}), ...(why ? { why } : {}) }, big: await jpg(c, 0.95), small: await jpg(s, 0.8) };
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

/**
 * As capas sugeridas: a IA olha os melhores quadros, escolhe três e escreve a frase; junto vão os quadros mais bonitos sem
 * frase. `note`: a IA não respondeu, e só estes foram.
 */
export async function coverIdeas(project: Project, id: string, wish: string, signal: AbortSignal, on: { part: (n: number) => void; asking: () => void }): Promise<{ made: MadeCover[]; note?: string }> {
  const { seen, spoken, failed } = await lookAround(project, signal, on.part);
  const frames = choosePicks(seen, AI_FRAMES);
  if (!frames.length) throw new Error(failed || 'Não achei nenhum quadro que sirva de capa: o vídeo está vazio ou quase todo preto.');
  on.asking();
  await studio.check();
  const kind = studio.get().writer;
  const sheet = await new Promise<Blob | null>((ok) => picksSheet(frames).toBlob(ok, 'image/jpeg', 0.88));
  const ask = `celular-${id}`;
  const stop = () => void window.diretor!.coverStop(ask);
  signal.addEventListener('abort', stop);
  const r = await studio
    .ask('capa', { id: ask, kind, instructions: PHRASE_RULES, text: phrasePrompt(frames, coverScript(project), project.cover?.title, wish), jpeg: new Uint8Array(await sheet!.arrayBuffer()) })
    .catch((e) => ({ error: e instanceof Error ? e.message : String(e) }))
    .finally(() => signal.removeEventListener('abort', stop));
  signal.throwIfAborted();
  const designs = 'text' in r ? parseDesigns(r.text, frames) : [];
  const tiles: { t: CoverTile; why?: string }[] = [
    ...designs.map((d) => ({ t: { at: frames[d.frame].t, hide: [...spoken, ...d.hide], lines: d.lines, place: d.place }, why: d.why })),
    ...frames.slice(0, designs.length ? PLAIN : PLAIN + 1).map((f) => ({ t: { at: f.t, hide: spoken } })),
  ];
  const made: MadeCover[] = [];
  for (const [i, { t, why }] of tiles.entries()) {
    signal.throwIfAborted();
    made.push(await makeCover(project, `${id}-${i + 1}`, t, why));
  }
  return { made, ...(designs.length ? {} : { note: `A IA não escreveu as frases${'error' in r ? ` (${r.error.slice(0, 200)})` : ''}. Estes são os quadros mais bonitos do vídeo.` }) };
}
