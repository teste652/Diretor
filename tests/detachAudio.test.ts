// O som do vídeo dentro do clipe e o Separar áudio: o som vira um clipe da faixa Áudio, que se edita sozinho, e
// continua sendo voz (Voz recomendada, fader Voz, faz a música abaixar). E os sons sobrepostos tocam juntos.
import { describe, expect, it } from 'vitest';
import { mixInto, type PcmReader } from '../src/core/audio/mix';
import { compileAudioPlan, speechOnTimeline, type SpeechMap } from '../src/core/audio/plan';
import { type AudioClip, type Project, type VideoClip, createProject, isVoiceAudio, parseProject } from '../src/core/model';
import { type Op, applyOps, validateOp } from '../src/core/operations';
import { splitTargets } from '../src/renderer/timelineLogic';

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
    expect(opened.tracks.map((t) => t.kind).slice(-2)).toEqual(['voice', 'audio']);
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

  it('apagar um trecho corta o vídeo e o áudio separado juntos (a fala continua junto da imagem)', () => {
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

  it('congelar no meio divide o áudio separado e empurra o resto junto com o vídeo', () => {
    const p = applyOps(project([{ op: 'detachAudio', clipId: 'v1', newId: 'a1' }]), [{ op: 'freezeFrame', clipId: 'v1', at: 4, duration: 2 }]).project;
    const audio = p.clips.filter((c) => c.kind === 'audio').sort((a, b) => a.start - b.start);
    expect(audio.map((c) => [c.start, c.duration, (c as AudioClip).in])).toEqual([
      [0, 4, 2],
      [6, 6, 6],
    ]);
    const after = p.clips.filter((c) => c.kind === 'video' && !c.freeze).sort((a, b) => a.start - b.start);
    expect(after.map((c) => c.start)).toEqual([0, 6]);
  });

  it('ligar o som do vídeo de novo tira a marca; colar o áudio separado mantém a faixa Áudio', () => {
    const p = project([{ op: 'detachAudio', clipId: 'v1', newId: 'a1' }]);
    expect(clip(applyOps(p, [{ op: 'updateClip', clipId: 'v1', set: { muted: false } }]).project, 'v1').detachedAudio).toBeUndefined();
    const pasted = applyOps(p, [{ op: 'pasteClips', clips: [clip(p, 'a1')], at: 12 }]).project;
    const copy = pasted.clips.find((c) => c.kind === 'audio' && c.start === 12)!;
    expect(copy.trackId).toBe('trk_voice');
  });

  it('Ctrl+D sem nada escolhido corta o vídeo e o áudio separado dele', () => {
    const p = project([{ op: 'detachAudio', clipId: 'v1', newId: 'a1' }]);
    expect(splitTargets(p, [], 4).sort()).toEqual(['a1', 'v1']);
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
