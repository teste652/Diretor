import { describe, expect, it } from 'vitest';
import { type CaptionClip, type Project, type TitleClip, createProject, parseProject } from '../src/core/model';
import { applyOps, describeOp } from '../src/core/operations';
import { compactClip } from '../src/core/api';
import { autoEmphasis, emojiFor, emphasisOf, karaokeTimes, karaokeWord, splitCaptionText } from '../src/core/captions';
import { canonicalFamily, cssFont, FONTS, fontWeight } from '../src/core/fonts';
import { layoutText, renderFrame } from '../src/core/render';
import { base, clip, fails, run } from './fixtures';

const cap = (p: Project, id: string) => clip(p, id) as CaptionClip;

/** Contexto de mentira: cada letra tem 10 px; guarda o que foi escrito, com a cor e o contorno da hora. */
function fakeCtx() {
  const calls: { name: string; args: unknown[]; fill?: unknown; font?: unknown }[] = [];
  const state: Record<string, unknown> = {};
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'measureText') return (s: string) => ({ width: s.length * 10 });
      return (...args: unknown[]) => calls.push({ name: prop, args, fill: target.fillStyle, font: target.font });
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

describe('fontes embutidas', () => {
  it('cada fonte tem os pesos do pacote e o nome vira o da lista', () => {
    expect(FONTS.map((f) => f.family)).toEqual(['Inter', 'Montserrat', 'Poppins', 'Bebas Neue', 'Anton', 'Oswald', 'Archivo Black', 'Playfair Display', 'Pacifico', 'Permanent Marker', 'Roboto Mono']);
    expect(canonicalFamily('bebas neue')).toBe('Bebas Neue');
    expect(canonicalFamily('"Montserrat"')).toBe('Montserrat');
    expect(canonicalFamily('Segoe UI, Inter, Arial, sans-serif')).toBe('Segoe UI, Inter, Arial, sans-serif');
  });

  it('o peso cai no mais perto que existe (sem negrito falso) e o CSS põe aspas e a Inter de reserva', () => {
    expect(fontWeight('Anton', 800)).toBe(400);
    expect(fontWeight('Montserrat', 500)).toBe(500);
    expect(fontWeight('Montserrat', 550)).toBe(600);
    expect(fontWeight('Oswald', 900)).toBe(700);
    expect(fontWeight('Segoe UI, Arial', 650)).toBe(650);
    expect(cssFont({ fontFamily: 'Bebas Neue', fontWeight: 800, fontSize: 60 })).toBe('400 60px "Bebas Neue", "Inter", sans-serif');
    expect(cssFont({ fontFamily: 'Inter', fontWeight: 800, fontSize: 40 })).toBe('800 40px "Inter", sans-serif');
    expect(cssFont({ fontFamily: 'Segoe UI, Inter, Arial, sans-serif', fontWeight: 800, fontSize: 40 })).toBe('800 40px Segoe UI, Inter, Arial, sans-serif');
  });

  it('título e legenda novos usam a Inter embutida; o nome vem como está na lista e o Claude vê a fonte', () => {
    const p = run(base(), [{ op: 'updateClip', clipId: 't1', set: { style: { fontFamily: 'anton' } } }]);
    expect((clip(base(), 't1') as TitleClip).style.fontFamily).toBe('Inter');
    expect((clip(p, 't1') as TitleClip).style.fontFamily).toBe('Anton');
    expect(compactClip(clip(p, 't1'), true)).toMatchObject({ font: 'Anton', fontSize: 72 });
    // Um projeto antigo, com a fonte do sistema, abre igual.
    const old = structuredClone(base()) as unknown as { clips: { style?: { fontFamily: string } }[] };
    for (const c of old.clips) if (c.style) c.style.fontFamily = 'Segoe UI, Inter, Arial, sans-serif';
    expect((parseProject(old).clips.find((c) => c.id === 't1') as TitleClip).style.fontFamily).toBe('Segoe UI, Inter, Arial, sans-serif');
  });
});

describe('modelos de legenda', () => {
  it('karaokê: a palavra da vez anda com o tempo, cada uma pelo tamanho dela', () => {
    const c = { text: 'eu adoro programar', duration: 3 };
    expect(karaokeWord(c, 0)).toBe(0);
    expect(karaokeWord(c, 2.99)).toBe(2);
    const times = karaokeTimes(c);
    expect(times[0]).toBe(0);
    // "adoro" (5 letras) dura menos que "programar" (9).
    expect(times[2] - times[1]).toBeLessThan(3 - times[2]);
    for (let i = 0; i < 3; i++) expect(karaokeWord(c, times[i] + 0.01)).toBe(i);
    expect(karaokeWord({ text: '  ', duration: 2 }, 1)).toBe(-1);
  });

  it('palavra destacada: a escolhida ou, sem escolha, a mais longa', () => {
    expect(autoEmphasis('o jeito mais fácil')).toBe(1);
    expect(emphasisOf({ text: 'o jeito mais fácil', preset: 'palavra' })).toEqual([1]);
    expect(emphasisOf({ text: 'o jeito mais fácil', preset: 'palavra', emphasis: [3] })).toEqual([3]);
    expect(emphasisOf({ text: 'o jeito mais fácil', preset: 'contorno' })).toEqual([]);
    // Uma palavra que saiu do texto não conta.
    expect(emphasisOf({ text: 'curto', preset: 'palavra', emphasis: [5] })).toEqual([0]);
  });

  it('emoji que combina com o texto', () => {
    expect(emojiFor('Muito DINHEIRO hoje')).toBe('💰');
    expect(emojiFor('Ganhei muito dinheiro')).toBe('🏆');
    expect(emojiFor('que medo!')).toBe('😱');
    expect(emojiFor('kkkkkk muito bom')).toBe('😂');
    expect(emojiFor('fala comigo?')).toBe('🤔');
    expect(emojiFor('bom dia')).toBe('✨');
  });

  it('trocar o modelo troca o visual inteiro, e a letra cresce com o quadro', () => {
    const p = run(base(), [{ op: 'updateClip', clipId: 'c1', set: { preset: 'contorno' } }]);
    const c = cap(p, 'c1');
    expect(c.style).toMatchObject({ fontFamily: 'Montserrat', fontWeight: 900, stroke: '#000000', strokeWidth: 4, caps: true, background: '' });
    // Num projeto em pé de 1080×1920, tudo 1,5× maior (o lado menor é 1080).
    const tall = run(base(), [{ op: 'setCanvas', width: 1080, height: 1920 }, { op: 'updateClip', clipId: 'c1', set: { preset: 'contorno' } }]);
    expect(cap(tall, 'c1').style.fontSize).toBe(57);
    expect(cap(tall, 'c1').style.strokeWidth).toBe(6);
    // style junto vai por cima do modelo.
    const tuned = run(base(), [{ op: 'updateClip', clipId: 'c1', set: { preset: 'karaoke', style: { accent: '#22c55e' } } }]);
    expect(cap(tuned, 'c1').style).toMatchObject({ fontFamily: 'Poppins', accent: '#22c55e' });
  });

  it('modelo Emoji põe um emoji do texto; outro modelo tira; o emoji escolhido fica', () => {
    const p = run(base(), [
      { op: 'updateClip', clipId: 'c1', set: { text: 'muito dinheiro', preset: 'emoji' } },
      { op: 'addClip', clip: { kind: 'caption', id: 'c2', text: 'que medo', preset: 'emoji', start: 2, duration: 1 } },
      { op: 'addClip', clip: { kind: 'caption', id: 'c3', text: 'oi', preset: 'emoji', emoji: '🚀', start: 3, duration: 1 } },
    ]);
    expect(cap(p, 'c1').emoji).toBe('💰');
    expect(cap(p, 'c2').emoji).toBe('😱');
    expect(cap(p, 'c3').emoji).toBe('🚀');
    const q = run(p, [{ op: 'updateClip', clipId: 'c1', set: { preset: 'caixa' } }, { op: 'updateClip', clipId: 'c3', set: { emoji: '' } }]);
    expect(cap(q, 'c1').emoji).toBeUndefined();
    expect(cap(q, 'c3').emoji).toBeUndefined();
    expect(compactClip(cap(p, 'c2'), true)).toMatchObject({ preset: 'emoji', emoji: '😱' });
  });

  it('em todas (styleCaptions): uma etapa vira uma mudança por legenda, cada uma com o emoji dela', () => {
    const p0 = run(base(), [
      { op: 'addClip', clip: { kind: 'caption', id: 'c2', text: 'fiquei rico', start: 2, duration: 1 } },
      { op: 'addClip', clip: { kind: 'caption', id: 'c3', text: 'obrigado', start: 3, duration: 1 } },
    ]);
    const r = applyOps(p0, [{ op: 'styleCaptions', clipIds: 'all', preset: 'emoji', style: { fontFamily: 'Anton' } }]);
    expect(r.applied.map((o) => o.op)).toEqual(['updateClip', 'updateClip', 'updateClip']);
    const all = r.project.clips.filter((c): c is CaptionClip => c.kind === 'caption');
    expect(all.map((c) => c.preset)).toEqual(['emoji', 'emoji', 'emoji']);
    expect(all.map((c) => c.style.fontFamily)).toEqual(['Anton', 'Anton', 'Anton']);
    expect(all.map((c) => c.emoji)).toEqual(['✨', '💰', '🙏']);
    expect(describeOp({ op: 'styleCaptions', clipIds: 'all', preset: 'karaoke' })).toBe('Modelo de legenda: Karaokê em todas');
    // Só legendas.
    expect(fails(p0, [{ op: 'styleCaptions', clipIds: ['t1'], preset: 'caixa' }])).toMatch(/não é uma legenda/);
    expect(fails(p0, [{ op: 'styleCaptions', clipIds: 'all' }])).toMatch(/preset/);
  });

  it('validação: modelo, palavras, emoji e contorno', () => {
    const p = base();
    expect(fails(p, [{ op: 'updateClip', clipId: 'c1', set: { preset: 'neon' as never } }])).toMatch(/karaoke/);
    // Título aceita palavras destacadas (duas cores), mas emoji continua só da legenda.
    expect(run(p, [{ op: 'updateClip', clipId: 't1', set: { emphasis: [0] } }]).clips.find((c) => c.id === 't1')).toMatchObject({ emphasis: [0] });
    expect(fails(p, [{ op: 'updateClip', clipId: 't1', set: { emoji: '🔥' } }])).toMatch(/só para legenda/);
    expect(fails(p, [{ op: 'updateClip', clipId: 'c1', set: { emoji: 'fogo' } }])).toMatch(/próprio emoji/);
    expect(fails(p, [{ op: 'updateClip', clipId: 'c1', set: { emphasis: [-1] } }])).toMatch(/emphasis/);
    expect(fails(p, [{ op: 'updateClip', clipId: 't1', set: { style: { stroke: 'nada de cor!' } } }])).toMatch(/contorno/);
    expect(fails(p, [{ op: 'updateClip', clipId: 't1', set: { style: { strokeWidth: 99 } } }])).toMatch(/0 a 40/);
    // Contorno sem espessura ganha uma do tamanho da letra.
    const q = run(p, [{ op: 'updateClip', clipId: 't1', set: { style: { stroke: '#000' } } }]);
    expect((clip(q, 't1') as TitleClip).style.strokeWidth).toBe(6);
  });

  it('contorno desligado à mão continua desligado ao abrir o projeto', () => {
    const p = run(base(), [
      { op: 'updateClip', clipId: 'c1', set: { preset: 'contorno' } },
      { op: 'updateClip', clipId: 'c1', set: { style: { stroke: '', caps: false } } },
    ]);
    const back = cap(parseProject(JSON.parse(JSON.stringify(p))), 'c1');
    expect(back.style.stroke).toBe('');
    expect(back.style.caps).toBe(false);
    expect(back.style.fontFamily).toBe('Montserrat');
  });
});

describe('desenho das legendas', () => {
  const project = (c: Partial<CaptionClip>) => {
    const p = createProject();
    const r = applyOps(p, [{ op: 'addClip', clip: { kind: 'caption', id: 'c', text: 'um dois tres', start: 0, duration: 3, ...(c as object) } }]);
    return r.project;
  };

  it('caixa alta muda o texto que aparece, não o guardado', () => {
    const p = project({ style: { caps: true } as never });
    const L = layoutText(fakeCtx().ctx, p, cap(p, 'c'), 0.5);
    expect(L.lines).toEqual(['UM DOIS TRES']);
    expect(cap(p, 'c').text).toBe('um dois tres');
  });

  it('karaokê: a caixa da cor de destaque fica atrás da palavra da vez', () => {
    const p = project({ preset: 'karaoke' });
    const L = layoutText(fakeCtx().ctx, p, cap(p, 'c'), 2.9);
    expect(L.active).toBe(2);
    const f = fakeCtx();
    renderFrame(f.ctx, p, 2.9, { getVideoFrame: () => null });
    // Contorno e letra palavra por palavra; antes deles, a caixa roxa.
    const words = f.calls.filter((c) => c.name === 'fillText').map((c) => c.args[0]);
    expect(words).toEqual(['UM', 'DOIS', 'TRES']);
    expect(f.calls.filter((c) => c.name === 'strokeText').length).toBe(3);
    const boxFill = f.calls.findIndex((c) => c.name === 'fill' && c.fill === '#7c3aed');
    expect(boxFill).toBeGreaterThan(-1);
    expect(boxFill).toBeLessThan(f.calls.findIndex((c) => c.name === 'strokeText'));
  });

  it('palavra destacada: a palavra sai na cor de destaque, o resto na cor do texto', () => {
    const p = project({ preset: 'palavra', emphasis: [1] });
    const f = fakeCtx();
    renderFrame(f.ctx, p, 0.5, { getVideoFrame: () => null });
    const fills = f.calls.filter((c) => c.name === 'fillText').map((c) => [c.args[0], c.fill]);
    expect(fills).toEqual([
      ['UM', '#ffffff'],
      ['DOIS', '#ffd400'],
      ['TRES', '#ffffff'],
    ]);
  });

  it('emoji em cima: o bloco cresce para cima e a base continua no lugar', () => {
    const plain = project({ preset: 'contorno' });
    const withEmoji = project({ preset: 'emoji', emoji: '🔥' });
    const a = layoutText(fakeCtx().ctx, plain, cap(plain, 'c'), 0.5);
    const b = layoutText(fakeCtx().ctx, withEmoji, cap(withEmoji, 'c'), 0.5);
    expect(b.emoji?.char).toBe('🔥');
    expect(b.height).toBeGreaterThan(b.textHeight!);
    // A base do texto fica a 90% da altura nos dois.
    expect(a.cy + a.height / 2).toBeCloseTo(720 * 0.9);
    expect(b.cy + b.height / 2).toBeCloseTo(720 * 0.9);
    const f = fakeCtx();
    renderFrame(f.ctx, withEmoji, 0.5, { getVideoFrame: () => null });
    expect(f.calls.find((c) => c.name === 'fillText')?.args[0]).toBe('🔥');
  });
});

describe('dividir legenda (Ctrl+D)', () => {
  it('parte o texto na palavra mais perto do corte, com uma palavra de cada lado no mínimo', () => {
    expect(splitCaptionText({ text: 'um dois tres quatro', duration: 4 }, 2)).toEqual(['um dois', 'tres quatro']);
    expect(splitCaptionText({ text: 'um dois tres quatro', duration: 4 }, 0.01)).toEqual(['um', 'dois tres quatro']);
    expect(splitCaptionText({ text: 'um dois tres quatro', duration: 4 }, 3.99)).toEqual(['um dois tres', 'quatro']);
  });
  it('uma palavra só não se parte', () => {
    expect(splitCaptionText({ text: 'oi', duration: 2 }, 1)).toBeNull();
  });
});

describe('dividir legenda: as operações do Ctrl+D', () => {
  it('splitClip com newId e o texto de cada pedaço, num passo só', () => {
    const p0 = applyOps(createProject(), [{ op: 'addClip', clip: { kind: 'caption', id: 'c1', text: 'um dois tres quatro', start: 0, duration: 4 } }]).project;
    const parts = splitCaptionText({ text: 'um dois tres quatro', duration: 4 }, 2)!;
    const p = applyOps(p0, [
      { op: 'splitClip', clipId: 'c1', at: 2, newId: 'c2' },
      { op: 'updateClip', clipId: 'c1', set: { text: parts[0] } },
      { op: 'updateClip', clipId: 'c2', set: { text: parts[1] } },
    ]).project;
    const texts = p.clips.filter((c): c is CaptionClip => c.kind === 'caption').sort((a, b) => a.start - b.start).map((c) => [c.start, c.duration, c.text]);
    expect(texts).toEqual([[0, 2, 'um dois'], [2, 2, 'tres quatro']]);
  });
});
