// O som do vídeo dentro do clipe e o Separar áudio: o som vira um clipe da faixa Áudio, que se edita sozinho, e
// continua sendo voz (Voz recomendada, fader Voz, faz a música abaixar). E os sons sobrepostos tocam juntos.
import { describe, expect, it } from 'vitest';
import { mixInto, type PcmReader } from '../src/core/audio/mix';
import { compileAudioPlan, quietMusicTrack, speechOnTimeline, type SpeechMap } from '../src/core/audio/plan';
import { type AudioClip, type Project, type VideoClip, createProject, isVoiceAudio, parseProject } from '../src/core/model';
import { type Op, applyOps, validateOp } from '../src/core/operations';
import { clipAtPlayhead, deleteOps, splitTargets } from '../src/renderer/timelineLogic';

const SR = 48000;
/** Som de mentira: um valor fixo por arquivo (a voz 1000, a música 3000, a outra música 5000). */
const flat: PcmReader = (path, frame, n) => {
  const out = new Int16Array(n * 2);
  const v = path.startsWith('/v') ? 1000 : path.startsWith('/m2') ? 5000 : path.startsWith('/m') ? 3000 : 0;
  for (let i = 0; i < n * 2; i++) out[i] = frame + (i >> 1) < 0 ? 0 : v;
  return out;
};

function project(ops: Op[] = []): Project {
  return applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'v', path: '/v.mp4', name: 'v', duration: 20, width: 64, height: 64, hasAudio: true } },
    { op: 'addMedia', media: { id: 'mu', path: '/musica.mp3', name: 'música', duration: 60, width: 0, height: 0, hasAudio: true } },
    { op: 'addMedia', media: { id: 'mu2', path: '/m2.mp3', name: 'outra', duration: 60, width: 0, height: 0, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'v', start: 0, duration: 10, in: 2 } },
    ...ops,
  ]).project;
}
const clip = <T = VideoClip>(p: Project, id: string) => p.clips.find((c) => c.id === id) as T;
const level = (p: Project, t: number, sp?: SpeechMap) => mixInto(compileAudioPlan(p, sp), Math.round(t * SR), 1, flat, true)[0][0];
const LIN = (db: number) => Math.pow(10, db / 20);

describe('separar áudio', () => {
  it('o som vira um clipe da faixa Áudio com o mesmo trecho, volume, som entrando/saindo, velocidade e efeito; o vídeo fica mudo', () => {
    const p = project([
      { op: 'updateClip', clipId: 'v1', set: { fadeIn: 0.5, fadeOut: 1, speed: 2, soundFx: { preset: 'eco' } } },
      { op: 'setKeyframe', clipId: 'v1', prop: 'volume', t: 1, v: -6 },
      { op: 'detachAudio', clipId: 'v1', newId: 'a1' },
    ]);
    const v = clip(p, 'v1');
    const a = clip<AudioClip>(p, 'a1');
    expect(a).toMatchObject({ kind: 'audio', trackId: 'trk_voice', mediaId: 'v', start: 0, duration: 5, in: 2, speed: 2, fadeIn: 0.5, fadeOut: 1, muted: false, soundFx: { preset: 'eco' } });
    expect(a.props.volume.keyframes.map((k) => [k.t, k.v])).toEqual([[1, -6]]);
    expect(isVoiceAudio(p, a)).toBe(true);
    expect(v).toMatchObject({ muted: true, detachedAudio: true, fadeIn: 0, fadeOut: 0 });
    expect(v.soundFx).toBeUndefined();
    expect(v.props.volume?.keyframes ?? []).toEqual([]);
    // O som que sai é o mesmo de antes (só que agora pelo clipe de áudio).
    const before = project([{ op: 'setProperty', clipId: 'v1', prop: 'volume', value: -3 }]);
    const after = applyOps(before, [{ op: 'detachAudio', clipId: 'v1' }]).project;
    for (const t of [0.5, 4, 9]) expect(level(after, t)).toBeCloseTo(level(before, t), 6);
  });

  it('não separa duas vezes, nem quadro parado, vídeo sem som ou com a faixa Áudio travada', () => {
    const p = project([{ op: 'detachAudio', clipId: 'v1' }]);
    expect(validateOp(p, { op: 'detachAudio', clipId: 'v1' })[0].message).toMatch(/já foi separado/);
    const fz = project([{ op: 'freezeFrame', clipId: 'v1', at: 3 }]);
    const frozen = fz.clips.find((c) => c.kind === 'video' && c.freeze)!;
    expect(validateOp(fz, { op: 'detachAudio', clipId: frozen.id })[0].message).toMatch(/parado/);
    const mute = applyOps(createProject(), [
      { op: 'addMedia', media: { id: 'x', path: '/x.mp4', name: 'x', duration: 5, width: 64, height: 64, hasAudio: false } },
      { op: 'addClip', clip: { kind: 'video', id: 'x1', mediaId: 'x' } },
    ]).project;
    expect(validateOp(mute, { op: 'detachAudio', clipId: 'x1' })[0].message).toMatch(/não tem som/);
    const locked = project([{ op: 'updateTrack', trackId: 'trk_voice', set: { locked: true } }]);
    expect(validateOp(locked, { op: 'detachAudio', clipId: 'v1' })[0].code).toBe('locked');
  });

  it('salvar e abrir guarda a faixa Áudio e a marca; projeto antigo ganha a faixa Áudio antes da Música', () => {
    const p = project([{ op: 'detachAudio', clipId: 'v1', newId: 'a1' }]);
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(clip(back, 'a1').trackId).toBe('trk_voice');
    expect(clip(back, 'v1').detachedAudio).toBe(true);
    const old = JSON.parse(JSON.stringify(project()));
    old.tracks = old.tracks.filter((t: { kind: string }) => t.kind !== 'voice');
    const opened = parseProject(old);
    expect(opened.tracks.map((t) => t.kind).slice(-3)).toEqual(['voice', 'sounds', 'audio']);
    // O som do vídeo de um projeto antigo continua dentro do clipe, tocando igual.
    expect(level(opened, 1)).toBeCloseTo(level(project(), 1), 6);
  });

  it('o áudio separado é voz: Voz recomendada, fader Voz, mudo da Voz, e faz a música abaixar (sem abaixar ele mesmo)', () => {
    const p = project([
      { op: 'addClip', clip: { kind: 'audio', id: 'm1', mediaId: 'mu', start: 0, duration: 10 } },
      { op: 'detachAudio', clipId: 'v1', newId: 'a1' },
      { op: 'setAudio', set: { voice: { on: true } } },
    ]);
    const plan = compileAudioPlan(p);
    const seg = plan.segments.find((s) => s.clipId === 'a1')!;
    expect(seg.fx).toBeTruthy();
    expect(seg.duck).toBeNull();
    expect(plan.segments.find((s) => s.clipId === 'm1')!.fx).toBeNull();
    // O fader Voz (faixa Vídeo) vale para o áudio separado; o da Música, não.
    const loud = level(p, 1);
    const quiet = applyOps(p, [{ op: 'updateTrack', trackId: 'trk_video', set: { gainDb: -6 } }]).project;
    const music = 3000 * LIN(-12) / 32768;
    expect(level(quiet, 1) - music).toBeCloseTo((loud - music) * LIN(-6), 4);
    const voiceMuted = applyOps(p, [{ op: 'updateTrack', trackId: 'trk_video', set: { muted: true } }]).project;
    expect(compileAudioPlan(voiceMuted).segments.map((s) => s.clipId)).toEqual(['m1']);
    // A fala do áudio separado faz a música abaixar.
    const speech: SpeechMap = new Map([['/v.mp4', [[3, 5]]]]);
    expect(speechOnTimeline(p, speech).length).toBe(1);
    expect(compileAudioPlan(p, speech).segments.find((s) => s.clipId === 'm1')!.duck).not.toBeNull();
  });

  it('apagar um trecho da linha do tempo inteira corta o vídeo e o áudio separado juntos (a fala continua junto da imagem)', () => {
    const p = applyOps(project([{ op: 'detachAudio', clipId: 'v1', newId: 'a1' }]), [{ op: 'removeRanges', ranges: [[3, 5]] }]).project;
    const span = (kind: string) =>
      p.clips
        .filter((c) => c.kind === kind)
        .sort((a, b) => a.start - b.start)
        .map((c) => [c.start, c.duration, (c as VideoClip).in]);
    expect(span('audio')).toEqual(span('video'));
    expect(span('audio')).toEqual([
      [0, 3, 2],
      [3, 5, 7],
    ]);
    expect(p.clips.filter((c) => c.kind === 'audio').every((c) => c.trackId === 'trk_voice')).toBe(true);
  });

  it('congelar um quadro do vídeo não divide o áudio separado (os dois se editam separados)', () => {
    const p = applyOps(project([{ op: 'detachAudio', clipId: 'v1', newId: 'a1' }]), [{ op: 'freezeFrame', clipId: 'v1', at: 4, duration: 2 }]).project;
    const audio = p.clips.filter((c) => c.kind === 'audio');
    expect(audio.map((c) => [c.id, c.start, c.duration, (c as AudioClip).in])).toEqual([['a1', 0, 10, 2]]);
    const after = p.clips.filter((c) => c.kind === 'video' && !c.freeze).sort((a, b) => a.start - b.start);
    expect(after.map((c) => c.start)).toEqual([0, 6]);
  });

  it('apagar antes ou depois num vídeo (aparar) não corta nem empurra o áudio separado, como a música', () => {
    // v1 de 0 a 10 (áudio a1 inteiro) e v2 de 10 a 15 com o áudio separado a2.
    const p0 = project([
      { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'v', start: 10, duration: 5, in: 0 } },
      { op: 'detachAudio', clipId: 'v1', newId: 'a1' },
      { op: 'detachAudio', clipId: 'v2', newId: 'a2' },
    ]);
    const spans = (q: Project, kind: string) =>
      q.clips
        .filter((c) => c.kind === kind)
        .sort((a, b) => a.start - b.start)
        .map((c) => [c.id, c.start, c.duration, (c as VideoClip).in]);
    // Apagar antes de 3 s no v1: o vídeo perde o começo e o v2 vem para trás; os dois áudios ficam inteiros e no lugar
    // (empurrar o a2 o jogaria por cima do fim do a1, que não foi cortado).
    const audio0 = spans(p0, 'audio');
    const before = applyOps(p0, [{ op: 'trimClip', clipId: 'v1', edge: 'start', delta: 3 }]).project;
    expect(spans(before, 'video')).toEqual([
      ['v1', 0, 7, 5],
      ['v2', 7, 5, 0],
    ]);
    expect(spans(before, 'audio')).toEqual(audio0);
    // Apagar depois de 6 s no v1, alongar o fim, acelerar e congelar: o mesmo.
    const ops: Op[][] = [
      [{ op: 'trimClip', clipId: 'v1', edge: 'end', delta: -4 }],
      [{ op: 'trimClip', clipId: 'v2', edge: 'end', delta: 2 }, { op: 'trimClip', clipId: 'v1', edge: 'end', delta: 1 }],
      [{ op: 'updateClip', clipId: 'v1', set: { speed: 2 } }],
      [{ op: 'freezeFrame', clipId: 'v1', at: 4, duration: 2 }],
    ];
    for (const o of ops) expect(spans(applyOps(p0, o).project, 'audio')).toEqual(audio0);
    // Colar um vídeo na agulha abre espaço nos vídeos, não no áudio separado.
    const pasted = applyOps(p0, [{ op: 'pasteClips', clips: [clip(p0, 'v2')], at: 4 }]).project;
    expect(spans(pasted, 'audio')).toEqual(audio0);
    expect(pasted.clips.filter((c) => c.kind === 'video')).toHaveLength(4);
  });

  it('Delete num pedaço de vídeo não corta o áudio separado; cortar ou apagar o áudio não mexe no vídeo', () => {
    const p0 = project([{ op: 'detachAudio', clipId: 'v1', newId: 'a1' }, { op: 'splitClip', clipId: 'v1', at: 4, newId: 'v1b' }]);
    const del = applyOps(p0, deleteOps(p0, ['v1'])).project;
    expect(del.clips.filter((c) => c.kind === 'video').map((c) => [c.id, c.start, c.duration])).toEqual([['v1b', 0, 6]]);
    expect(del.clips.filter((c) => c.kind === 'audio').map((c) => [c.id, c.start, c.duration, (c as AudioClip).in])).toEqual([['a1', 0, 10, 2]]);
    // No áudio: dividir, apagar um pedaço e aparar ficam só nele.
    const vids = (q: Project) => JSON.stringify(q.clips.filter((c) => c.kind === 'video'));
    const audioOps: Op[] = [
      { op: 'splitClip', clipId: 'a1', at: 3, newId: 'a1b' },
      { op: 'splitClip', clipId: 'a1b', at: 5, newId: 'a1c' },
      ...deleteOps(applyOps(p0, [{ op: 'splitClip', clipId: 'a1', at: 3, newId: 'a1b' }, { op: 'splitClip', clipId: 'a1b', at: 5, newId: 'a1c' }]).project, ['a1b']),
      { op: 'trimClip', clipId: 'a1c', edge: 'end', delta: -1 },
      { op: 'trimClip', clipId: 'a1', edge: 'start', delta: 1 },
    ];
    const audioCut = applyOps(p0, audioOps).project;
    expect(vids(audioCut)).toBe(vids(p0));
    expect(audioCut.clips.filter((c) => c.kind === 'audio').map((c) => [c.id, c.start, c.duration])).toEqual([
      ['a1', 0, 2],
      ['a1c', 5, 4],
    ]);
    // Fechar um buraco do vídeo também não corta o áudio que passa por ele.
    const gap = applyOps(p0, [{ op: 'shiftClips', clipIds: ['v1b'], delta: 2 }]).project;
    const closed = applyOps(gap, [{ op: 'removeRanges', ranges: [[4, 6]], keepVoice: true }]).project;
    expect(closed.clips.find((c) => c.id === 'a1')).toMatchObject({ start: 0, duration: 10 });
    expect(closed.clips.find((c) => c.id === 'v1b')).toMatchObject({ start: 4 });
  });

  it('ligar o som do vídeo de novo tira a marca; colar o áudio separado mantém a faixa Áudio', () => {
    const p = project([{ op: 'detachAudio', clipId: 'v1', newId: 'a1' }]);
    expect(clip(applyOps(p, [{ op: 'updateClip', clipId: 'v1', set: { muted: false } }]).project, 'v1').detachedAudio).toBeUndefined();
    const pasted = applyOps(p, [{ op: 'pasteClips', clips: [clip(p, 'a1')], at: 12 }]).project;
    const copy = pasted.clips.find((c) => c.kind === 'audio' && c.start === 12)!;
    expect(copy.trackId).toBe('trk_voice');
  });

  it('Ctrl+D sem nada escolhido: com o mouse na faixa Áudio corta só o áudio; fora dela, tudo menos o áudio separado', () => {
    const p = project([
      { op: 'detachAudio', clipId: 'v1', newId: 'a1' },
      { op: 'addClip', clip: { kind: 'audio', id: 'm1', mediaId: 'mu', start: 0, duration: 10 } },
    ]);
    expect(splitTargets(p, [], 4, 'voice')).toEqual(['a1']);
    expect(splitTargets(p, [], 4, 'video').sort()).toEqual(['m1', 'v1']);
    expect(splitTargets(p, [], 4).sort()).toEqual(['m1', 'v1']);
    // O que está escolhido continua valendo, onde quer que esteja o mouse.
    expect(splitTargets(p, ['a1'], 4, 'video')).toEqual(['a1']);
    expect(splitTargets(p, ['v1'], 4, 'voice')).toEqual(['v1']);
    // Depois de dividir o áudio escolhido, o próximo Ctrl+D no outro pedaço (fora do escolhido) corta só o áudio.
    const cut = applyOps(p, [{ op: 'splitClip', clipId: 'a1', at: 4, newId: 'a1b' }]).project;
    expect(splitTargets(cut, ['a1'], 7, 'voice')).toEqual(['a1b']);
  });

  it('Q e W (Ctrl+Q e Ctrl+P) com o mouse na faixa Áudio aparam o áudio separado, e não o vídeo de cima', () => {
    const p = project([{ op: 'detachAudio', clipId: 'v1', newId: 'a1' }, { op: 'splitClip', clipId: 'a1', at: 4, newId: 'a1b' }]);
    expect(clipAtPlayhead(p, [], 6, false, 'voice')?.id).toBe('a1b');
    expect(clipAtPlayhead(p, ['a1'], 6, false, 'voice')?.id).toBe('a1b');
    expect(clipAtPlayhead(p, [], 6, false, 'video')?.id).toBe('v1');
    expect(clipAtPlayhead(p, [], 6)?.id).toBe('v1');
    // Na faixa Áudio, num lugar sem áudio: nada (não apara o vídeo).
    expect(clipAtPlayhead(p, [], 12, false, 'voice')).toBeUndefined();
  });
});

describe('música abaixada sem voz no projeto', () => {
  it('oferece 0 dB só quando nenhuma voz soa e a faixa ainda está baixa', () => {
    const p = project([{ op: 'addClip', clip: { kind: 'audio', id: 'm1', mediaId: 'mu', start: 0, duration: 10 } }]);
    expect(quietMusicTrack(p)).toBe(null);
    const mute = applyOps(p, [{ op: 'updateClip', clipId: 'v1', set: { muted: true } }]).project;
    expect(quietMusicTrack(mute)?.gainDb).toBe(-12);
    // A IA também mexe no fader, pela proposta.
    const op: Op = { op: 'setAudio', set: { musicDb: 0 } };
    expect(validateOp(mute, op)).toEqual([]);
    expect(validateOp(mute, { op: 'setAudio', set: { musicDb: 20 } })).not.toEqual([]);
    expect(applyOps(mute, [op]).project.tracks.find((t) => t.kind === 'audio')?.gainDb).toBe(0);
    // O clipe já em +12 dB compensa a faixa: não oferece somar de novo.
    expect(quietMusicTrack(applyOps(mute, [{ op: 'setProperty', clipId: 'm1', prop: 'volume', value: 12 }]).project)).toBe(null);
    expect(quietMusicTrack(applyOps(mute, [{ op: 'updateTrack', trackId: 'trk_music', set: { gainDb: 0 } }]).project)).toBe(null);
  });
});

describe('faixa Sons', () => {
  const som = { op: 'addClip', clip: { kind: 'audio', id: 's1', mediaId: 'mu', start: 0, duration: 10, track: 'sounds' } } satisfies Op;
  it('o efeito entra em 0 dB, tem o próprio fader e não abaixa na fala', () => {
    const p = applyOps(project([som]), [{ op: 'updateClip', clipId: 'v1', set: { muted: true } }]).project;
    expect(clip(p, 's1').trackId).toBe('trk_sounds');
    expect(level(p, 1)).toBeCloseTo(3000 / 32768, 6);
    expect(level(applyOps(p, [{ op: 'setAudio', set: { soundsDb: -6 } }]).project, 1)).toBeCloseTo((3000 / 32768) * LIN(-6), 6);
    expect(compileAudioPlan(project([som])).segments.find((s) => s.clipId === 's1')?.duck).toBe(null);
    expect(clip(parseProject(JSON.parse(JSON.stringify(p))), 's1').trackId).toBe('trk_sounds');
  });

  it('projeto antigo: ganha a faixa vazia, e o som que já estava na Música fica lá, no mesmo volume', () => {
    const p = project([{ op: 'addClip', clip: { kind: 'audio', id: 'm1', mediaId: 'mu', start: 0, duration: 10 } }]);
    const old = JSON.parse(JSON.stringify(p));
    old.tracks = old.tracks.filter((t: { kind: string }) => t.kind !== 'sounds');
    const opened = parseProject(old);
    expect(clip(opened, 'm1').trackId).toBe('trk_music');
    expect(level(opened, 1)).toBeCloseTo(level(p, 1), 6);
  });

  it('track só vale para áudio', () => {
    expect(validateOp(project(), { op: 'addClip', clip: { kind: 'title', text: 'a', track: 'sounds' } })).not.toEqual([]);
  });
});

describe('sons sobrepostos tocam juntos', () => {
  it('o som do vídeo por cima da música não cala a música', () => {
    const p = project([{ op: 'addClip', clip: { kind: 'audio', id: 'm1', mediaId: 'mu', start: 0, duration: 10 } }]);
    const both = level(p, 1);
    const musicOnly = level(applyOps(p, [{ op: 'updateClip', clipId: 'v1', set: { muted: true } }]).project, 1);
    const voiceOnly = level(applyOps(p, [{ op: 'removeClip', clipId: 'm1' }]).project, 1);
    expect(musicOnly).toBeGreaterThan(0);
    expect(both).toBeCloseTo(musicOnly + voiceOnly, 6);
  });

  it('duas músicas, uma por cima da outra, somam; e o áudio separado por cima de tudo também', () => {
    const p = project([
      { op: 'addClip', clip: { kind: 'audio', id: 'm1', mediaId: 'mu', start: 0, duration: 10 } },
      { op: 'addClip', clip: { kind: 'audio', id: 'm2', mediaId: 'mu2', start: 2, duration: 5 } },
      { op: 'detachAudio', clipId: 'v1', newId: 'a1' },
    ]);
    const g = LIN(-12) / 32768;
    expect(level(p, 1)).toBeCloseTo(1000 / 32768 + 3000 * g, 6);
    expect(level(p, 3)).toBeCloseTo(1000 / 32768 + (3000 + 5000) * g, 6);
  });
});
