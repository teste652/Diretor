import { describe, expect, it } from 'vitest';
import { mixInto } from '../src/core/audio/mix';
import { compileAudioPlan } from '../src/core/audio/plan';
import { audioSources, hasAudio } from '../src/core/export';
import { createProject, type Project, type TitleClip } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { fxDuration, normalizeTextFx, type TextFx, type TextFxPick, textFxFrame, typedAt } from '../src/core/textFx';
import { ERASE, graphemes, letterCount } from '../src/core/typing';

const clip = (pick: Partial<TextFxPick>, text: string, duration = 10, out?: TextFx['out']) => ({ id: 'ttl_a', duration, text, textFx: { in: { effect: 'typewriter', ...pick } as TextFxPick, ...(out ? { out } : {}) } });
const at = (c: ReturnType<typeof clip>, t: number) => typedAt(c, t, letterCount(c.text))!;
const seen = (c: ReturnType<typeof clip>, t: number) => {
  const k = at(c, t);
  let n = 0;
  const right = graphemes(c.text).filter((ch) => (/\s/.test(ch) ? n < k.shown : n++ < k.shown)).join('');
  return (k.wrong && !k.glue ? right : right.trimEnd()) + k.wrong;
};

describe('Digitando completo', () => {
  it('sem opção nova, a mesma conta de sempre, letra por letra', () => {
    for (const [text, dur] of [['Quanto custa viajar?', 1.7], ['oi', 0.4], ['a b c d e f g', 3]] as const) {
      const c = clip({ duration: dur }, text);
      const n = letterCount(text);
      for (let f = 0; f < 120; f++) expect(at(c, f / 30).shown).toBe(f / 30 < dur ? Math.floor(Math.min(1, f / 30 / dur) * n + 1e-6) : n);
    }
  });
  it('espera com o cursor piscando e o que já está escrito aparece no primeiro quadro', () => {
    const c = clip({ wait: 2, typed: 3, rate: 10 }, 'Oi! Tudo bem?');
    expect(seen(c, 0)).toBe('Oi!');
    expect(seen(c, 1.99)).toBe('Oi!');
    const cursor = (t: number) => textFxFrame(c, t, 11, 100)!.cursor;
    expect([cursor(0), cursor(0.3), cursor(2.05)].map((x) => x!.on)).toEqual([true, false, true]);
    expect(cursor(0)!.after).toBe(2);
    // Oito letras (com os espaços no meio delas) a 10 por segundo, depois da espera.
    expect(fxDuration(c.textFx.in, 11, 3, c.text)).toBeCloseTo(2.8, 5);
    expect(seen(c, 2.75)).toBe('Oi! Tudo bem');
    expect(seen(c, 2.8)).toBe('Oi! Tudo bem?');
  });
  it('erra a palavra, espera, apaga só o que está errado e escreve a certa', () => {
    const c = clip({ rate: 10, typo: { word: 2, text: 'viagar', pause: 0.5 } }, 'quero viajar já');
    const all: string[] = [];
    for (let t = 0; t < 4; t += 0.01) if (all.at(-1) !== seen(c, t)) all.push(seen(c, t));
    expect(all).toEqual(['', 'q', 'qu', 'que', 'quer', 'quero', 'quero v', 'quero vi', 'quero via', 'quero viag', 'quero viaga', 'quero viagar', 'quero viaga', 'quero viag', 'quero via', 'quero viaj', 'quero viaja', 'quero viajar', 'quero viajar j', 'quero viajar já']);
    const k = at(c, 0);
    const wrong = k.strokes.findIndex((s) => s.key === ERASE);
    expect(k.strokes[wrong].t - k.strokes[wrong - 1].t).toBeGreaterThan(0.5);
    expect(k.strokes.map((s) => s.key).join('')).toBe('quero viagar⌫⌫⌫jar já');
  });
  it('a palavra errada inteira começa depois do espaço', () => {
    const c = clip({ rate: 10, typo: { word: 2, text: 'xis' } }, 'um dois');
    const k = at(c, 0).strokes.find((s) => s.wrong === 'xis')!;
    expect([k.n, k.glue]).toEqual([2, false]);
  });
  it('o ritmo de gente varia, dura o mesmo e é sempre igual', () => {
    const [even, human] = [clip({ rate: 8 }, 'quanto custa viajar, hein?'), clip({ rate: 8, rhythm: 'human' }, 'quanto custa viajar, hein?')];
    const gaps = (c: typeof even) => at(c, 0).strokes.map((s, i, l) => s.t - (l[i - 1]?.t ?? 0));
    expect(Math.max(...gaps(human)) / Math.min(...gaps(human))).toBeGreaterThan(2);
    expect(at(human, 0).strokes.at(-1)!.t).toBeCloseTo(at(even, 0).strokes.at(-1)!.t, 5);
    expect(gaps(clip({ rate: 8, rhythm: 'human' }, 'quanto custa viajar, hein?'))).toEqual(gaps(human));
  });
  it('emoji e letra com acento contam como uma', () => {
    expect(letterCount('Olá 👨‍👩‍👧 ❤️ 🇧🇷 e\u0301')).toBe(7);
  });
  it('tudo já escrito: só o cursor, sem quebrar', () => {
    const c = clip({ typed: 50 }, 'oi');
    expect(seen(c, 0)).toBe('oi');
    expect(textFxFrame(c, 0.1, 2, 50)!.cursor).toBeTruthy();
  });
  it('letras por segundo e duração: vale a última escolhida, e null volta ao de fábrica', () => {
    let p = createProject();
    const go = (...ops: Op[]) => {
      p = applyOps(p, ops).project;
      return (p.clips.find((c) => c.id === 'a') as TitleClip).textFx?.in;
    };
    go({ op: 'addClip', clip: { kind: 'title', id: 'a', text: 'Oi, tudo bem?', start: 0, duration: 5 } } as Op);
    expect(go({ op: 'textEffect', clipId: 'a', effect: 'typewriter', rate: 12, cursor: { color: '#ff0000' }, typo: { word: 2, text: 'tdo' } })).toEqual({ effect: 'typewriter', rate: 12, cursor: { color: '#ff0000' }, typo: { word: 2, text: 'tdo' } });
    expect(go({ op: 'textEffect', clipId: 'a', effect: 'typewriter', duration: 2, cursor: { on: false } })).toMatchObject({ duration: 2, cursor: { on: false, color: '#ff0000' } });
    expect(go({ op: 'textEffect', clipId: 'a', effect: 'typewriter', rate: 9 })).not.toHaveProperty('duration');
    expect(go({ op: 'textEffect', clipId: 'a', effect: 'typewriter', rate: null, cursor: null, typo: null })).toEqual({ effect: 'typewriter' });
    expect(normalizeTextFx({ in: { effect: 'letterPop', typed: 3 } })).toEqual({ in: { effect: 'letterPop' } });
  });
});

describe('som em cada tecla', () => {
  const make = (extra: Partial<TextFxPick> = {}): Project =>
    applyOps(createProject(), [{ op: 'addClip', clip: { kind: 'title', id: 'a', text: 'Quanto custa?', start: 1.03, duration: 5, textFx: { in: { effect: 'typewriter', rate: 7, keySound: { kind: 'celular' }, ...extra } } } } as Op]).project;
  it('cada toque cai no quadro em que a letra aparece', () => {
    const p = make();
    const fps = p.settings.fps;
    const c = p.clips.find((x) => x.id === 'a') as TitleClip;
    const segs = compileAudioPlan(p).segments;
    // 12 letras e um espaço.
    expect(segs).toHaveLength(13);
    const frames = new Set<number>();
    for (let f = 0, n = 0; f < 6 * fps; f++) {
      const now = typedAt(c, f / fps - c.start, 12)!;
      if (now.done > n) frames.add(f);
      n = now.done;
    }
    expect(new Set(segs.map((s) => Math.round((s.tl0 / 48000) * fps)))).toEqual(frames);
  });
  it('sai no som do vídeo sem nenhum arquivo, e o volume e o mudo valem', () => {
    const p = make();
    expect(hasAudio(p)).toBe(true);
    expect(audioSources(p)).toEqual([]);
    const loud = (q: Project) => {
      const [L] = mixInto(compileAudioPlan(q), 48000, 3 * 48000, () => new Int16Array(0));
      return Math.sqrt(L.reduce((a, x) => a + x * x, 0) / L.length);
    };
    const full = loud(p);
    expect(full).toBeGreaterThan(0.005);
    expect(loud(make({ keySound: { kind: 'celular', volume: -20 } })) / full).toBeCloseTo(0.1, 1);
    expect(loud({ ...p, tracks: p.tracks.map((t) => (t.kind === 'sounds' ? { ...t, muted: true } : t)) })).toBe(0);
  });
});
