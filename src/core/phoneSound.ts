// A música e os volumes, como o celular mostra e muda: uma barra por música e números de 0 a 150 no lugar de dB.
import { type PhoneMusic, PHONE_MAX_LEVEL, type PhoneProject, type PhoneSoundEdit } from '../shared/phone';
import { type AudioClip, GAIN_MAX_DB, GAIN_MIN_DB, type MediaItem, newId, type Project, projectDuration, type Track } from './model';
import type { Op } from './operations';
import { round } from './time';

/** 100 é o som como veio; a Música nasce em 50 (−12 dB). 0: sem som. */
export const levelOf = (db: number): number => (db <= GAIN_MIN_DB ? 0 : Math.min(PHONE_MAX_LEVEL, Math.round(100 * 10 ** (db / 40))));
const dbOf = (level: number): number => (level <= 0 ? GAIN_MIN_DB : 40 * Math.log10(level / 100));
const clamp = (db: number): number => Math.round(Math.min(GAIN_MAX_DB, Math.max(GAIN_MIN_DB, db)) * 10) / 10;
/** O som some aos poucos quando a música é cortada no fim do vídeo. */
const FADE = 1;

const musicTrack = (p: Project): Track | undefined => p.tracks.find((t) => t.kind === 'audio');
const end = (c: { start: number; duration: number }): number => c.start + c.duration;
/** O volume do pedaço, sem a faixa: com pontos de animação, o mais alto deles. */
const volumeOf = (c: AudioClip): number => {
  const v = c.props.volume;
  return v?.keyframes.length ? Math.max(...v.keyframes.map((k) => k.v)) : (v?.value ?? 0);
};

/** As músicas do projeto. Uma cortada em pedaços que continuam um no outro é uma só. */
function songs(p: Project): { clips: AudioClip[]; track: Track }[] {
  const track = musicTrack(p);
  if (!track) return [];
  const out: { clips: AudioClip[]; track: Track }[] = [];
  const all = p.clips.filter((c): c is AudioClip => c.kind === 'audio' && c.trackId === track.id).sort((a, b) => a.start - b.start);
  for (const c of all) {
    const before = out.find((s) => s.clips[0].mediaId === c.mediaId && Math.abs(end(s.clips.at(-1)!) - c.start) < 0.06);
    if (before) before.clips.push(c);
    else out.push({ clips: [c], track });
  }
  return out;
}

/** As faixas com o som do vídeo: o dos clipes e o separado deles. */
const videoTracks = (p: Project): Track[] =>
  p.tracks.filter(
    (t) =>
      (t.kind === 'video' || t.kind === 'voice') &&
      p.clips.some((c) => (c.kind === 'video' || c.kind === 'audio') && c.trackId === t.id && !c.muted && p.media.find((m) => m.id === c.mediaId)?.hasAudio !== false),
  );

export function soundOf(p: Project): PhoneProject['sound'] {
  const music = songs(p).map(({ clips, track }): PhoneMusic => {
    const [c] = clips;
    const m = p.media.find((x) => x.id === c.mediaId);
    const silent = track.muted || clips.every((x) => x.muted);
    return {
      id: c.id,
      name: (m?.name ?? c.name ?? 'Música').replace(/\.[a-z0-9]{2,4}$/i, '').slice(0, 60),
      start: round(c.start),
      duration: round(end(clips.at(-1)!) - c.start),
      level: silent ? 0 : levelOf(track.gainDb + volumeOf(c)),
      ...(clips.length === 1 && (c.speed ?? 1) === 1 && m ? { from: round(c.in), total: round(m.duration) } : {}),
    };
  });
  const from = videoTracks(p);
  const on = from.find((t) => !t.muted);
  return { ...(from.length ? { video: on ? levelOf(on.gainDb) : 0 } : {}), ...(music.length ? { music } : {}) };
}

/** As operações do que a pessoa mudou no som. `added`: o arquivo de cada música nova, já na Mídia. */
export function soundOps(p: Project, s: PhoneSoundEdit, added: Pick<MediaItem, 'id' | 'name' | 'duration'>[]): { ops: Op[]; note: string } {
  const ops: Op[] = [];
  const notes: string[] = [];
  const over = projectDuration(p);
  const track = musicTrack(p);
  const all = songs(p);
  if (s.video !== undefined) {
    const from = videoTracks(p);
    const on = from.filter((t) => !t.muted);
    if (s.video === 0) for (const t of on) ops.push({ op: 'updateTrack', trackId: t.id, set: { muted: true } });
    else {
      const use = on.length ? on : from;
      const by = dbOf(s.video) - (use[0]?.gainDb ?? 0);
      for (const t of use) ops.push({ op: 'updateTrack', trackId: t.id, set: { gainDb: clamp(t.gainDb + by), muted: false } });
    }
    notes.push(`O som do vídeo ficou em ${s.video}%.`);
  }
  /** O volume do pedaço para a música soar em `level`. */
  const volume = (c: AudioClip, level: number): Op[] => {
    if (level === 0) return [{ op: 'updateClip', clipId: c.id, set: { muted: true } }];
    const to = dbOf(level) - track!.gainDb;
    const keys = c.props.volume?.keyframes ?? [];
    const by = to - volumeOf(c);
    return [
      ...(c.muted ? [{ op: 'updateClip' as const, clipId: c.id, set: { muted: false } }] : []),
      ...(keys.length
        ? keys.map((k): Op => ({ op: 'setKeyframe', clipId: c.id, prop: 'volume', keyframeId: k.id, t: k.t, v: clamp(k.v + by) }))
        : [{ op: 'setProperty' as const, clipId: c.id, prop: 'volume' as const, value: clamp(to) }]),
    ];
  };
  // Uma faixa muda calaria a música que a pessoa acabou de pôr ou aumentar.
  if (track?.muted && (added.length || s.set?.some((x) => (x.level ?? 0) > 0))) ops.push({ op: 'updateTrack', trackId: track.id, set: { muted: false } });
  for (const x of s.set ?? []) {
    const song = all.find((y) => y.clips[0].id === x.id);
    if (!song) throw new Error('Esta música não está mais no projeto.');
    const [c] = song.clips;
    const name = p.media.find((m) => m.id === c.mediaId)?.name ?? 'a música';
    if (x.gone) {
      for (const y of song.clips) ops.push({ op: 'removeClip', clipId: y.id });
      notes.push(`Tirei ${name}.`);
      continue;
    }
    const total = p.media.find((m) => m.id === c.mediaId)?.duration ?? 0;
    if ((x.start !== undefined || x.from !== undefined) && song.clips.length === 1 && total) {
      const start = Math.min(x.start ?? c.start, Math.max(0, over - 0.5));
      const from = Math.min(x.from ?? c.in, Math.max(0, total - 0.5));
      // A que ia até o fim do vídeo continua indo; a mais curta fica do tamanho dela.
      const want = end(c) >= over - 0.1 ? over - start : Math.min(c.duration, over - start);
      const duration = Math.min(want, (total - from) / (c.speed ?? 1));
      ops.push({ op: 'updateClip', clipId: c.id, set: { start: round(start), in: round(from), duration: round(duration) } });
      notes.push(`Mudei ${name} de lugar.`);
    }
    if (x.level !== undefined) {
      for (const y of song.clips) ops.push(...volume(y, x.level));
      notes.push(`${name} ficou em ${x.level}%.`);
    }
  }
  for (const [i, x] of (s.add ?? []).entries()) {
    const m = added[i];
    if (!m) throw new Error('A música não chegou ao notebook.');
    const start = Math.min(x.start, Math.max(0, over - 0.5));
    const from = Math.min(x.from ?? 0, Math.max(0, m.duration - 0.5));
    const duration = Math.min(m.duration - from, over - start);
    const id = newId('mus');
    const cut = m.duration - from > duration + 0.05 && duration > FADE * 3;
    ops.push({ op: 'addClip', clip: { kind: 'audio', id, mediaId: m.id, start: round(start), in: round(from), duration: round(duration) } });
    if (cut) ops.push({ op: 'updateClip', clipId: id, set: { fadeOut: FADE } });
    if (x.level === 0) ops.push({ op: 'updateClip', clipId: id, set: { muted: true } });
    else ops.push({ op: 'setProperty', clipId: id, prop: 'volume', value: clamp(dbOf(x.level) - (track?.gainDb ?? 0)) });
    notes.push(`Pus ${m.name}.`);
  }
  return { ops, note: notes.join(' ') };
}
