// Um projeto novo pedido no celular: o arquivo nasce com o material já na linha do tempo, sem abrir nada na tela.
import type { PhoneTask } from '../main/phone';
import { applyOps, type Op } from '../core/operations';
import { createProject, newId, type MediaItem, type Project, projectDuration } from '../core/model';
import { PHONE_FORMATS } from '../shared/phone';
import { fetchLink } from './downloads';
import { imagePool } from './images';
import { projects, refresh, samePath, saveClosed } from './projects';

/** Quanto cada foto fica na tela. */
const PHOTO_S = 3;
const IMAGE = /\.(jpe?g|png|webp)$/i;
const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Põe os arquivos no projeto: os vídeos em sequência, as fotos depois deles e o som na Música. Devolve os que não abriram. */
async function place(p: Project, paths: string[]): Promise<{ project: Project; bad: string[] }> {
  const bad: string[] = [];
  const videos: { media: MediaItem; fps: number }[] = [];
  const photos: MediaItem[] = [];
  const sounds: MediaItem[] = [];
  for (const path of paths) {
    const id = newId('med');
    if (IMAGE.test(path)) {
      const i = await imagePool.probe(path);
      if ('error' in i) bad.push(nameOf(path));
      else photos.push({ id, path, name: nameOf(path), duration: 0, width: i.width, height: i.height, hasAudio: false, still: true });
      continue;
    }
    const i = await window.diretor!.probeMedia(path);
    if (!i || 'error' in i || !(i.duration > 0)) bad.push(nameOf(path));
    else {
      const media: MediaItem = { id, path, name: i.name, duration: i.duration, width: i.width, height: i.height, hasAudio: i.hasAudio };
      if (i.width > 0) videos.push({ media, fps: i.fps });
      else sounds.push(media);
    }
  }
  const ops: Op[] = [...videos.map((v) => v.media), ...photos, ...sounds].map((media) => ({ op: 'addMedia', media }));
  // O projeto anda nos quadros do primeiro vídeo, como ao importar pela tela.
  const fps = videos[0]?.fps;
  if (fps >= 1 && fps <= 120 && fps !== p.settings.fps) ops.push({ op: 'setCanvas', width: p.settings.width, height: p.settings.height, fps });
  let project = ops.length ? applyOps(p, ops).project : p;
  const add = (clip: Extract<Op, { op: 'addClip' }>['clip']) => (project = applyOps(project, [{ op: 'addClip', clip }]).project);
  for (const v of videos) add({ kind: 'video', mediaId: v.media.id, start: projectDuration(project) });
  for (const m of photos) add({ kind: 'image', mediaId: m.id, start: projectDuration(project), duration: PHOTO_S });
  let at = 0;
  for (const m of sounds) {
    add({ kind: 'audio', mediaId: m.id, start: at });
    at += m.duration;
  }
  return { project, bad };
}

/** Cria o projeto do pedido. O que não veio (um arquivo, o link) vira um recado, e o projeto nasce com o resto. */
export async function createFromPhone(t: PhoneTask, got: { paths: string[]; missing: string[] }, onLink: (percent: number) => void, quit: () => void): Promise<{ id: string; empty: boolean; note: string }> {
  const r = t.request;
  const notes: string[] = [];
  const paths = [...got.paths];
  if (r.link) {
    const link = await fetchLink(r.link, onLink, quit);
    if ('error' in link) notes.push(`O link não baixou: ${link.error}`);
    else paths.push(link.path);
  }
  const format = PHONE_FORMATS.find((f) => f.id === r.format) ?? PHONE_FORMATS[0];
  await refresh();
  const taken = new Set(projects.get().items.map((i) => i.name.toLowerCase()));
  let name = r.name!;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${r.name} ${n}`;
  const { project, bad } = await place(createProject(name, format), paths);
  const lost = [...got.missing, ...bad];
  if (lost.length) notes.push(`Não consegui abrir: ${lost.join(', ')}.`);
  quit();
  const saved = await saveClosed(project);
  if ('error' in saved) throw new Error(saved.error);
  const card = projects.get().items.find((i) => samePath(i.path, saved.path));
  if (!card) throw new Error('O projeto foi criado, mas não apareceu na lista do Diretor.');
  return { id: card.id, empty: !project.clips.length, note: notes.join(' ') };
}
