import { describe, expect, it } from 'vitest';
import { createProject, defaultImageFit, findClip, type ImageClip, parseProject, type Project, type VideoClip } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { imageFit, imageRect, visibleClipsAt } from '../src/core/render';
import { type AlphaGrid, alphaGridFromPixels, colorAlpha, coverageIssues, coverageReport, coverageWarnings, noticeableCovered, quadMap, setImageAlphaSource, wholeCovered } from '../src/core/coverage';
import { reviewEdit } from '../src/core/editReview';
import { buildContext, compactClip } from '../src/core/api';
import { EditorSession } from '../src/core/session';
import { rangeSignature as projectSignature } from '../src/core/renderCache';

const HD = { width: 1920, height: 1080 };

/** Projeto 1920×1080 com o vídeo "chiado" (m_v, 1280×720) e imagens: o fundo (m_bg, JPG) e a TV (m_tv, PNG 1672×941). */
function tv(extra: Op[] = []): Project {
  return applyOps(createProject('TV', HD), [
    { op: 'addMedia', media: { id: 'm_v', path: '/v/chiado.mp4', name: 'chiado.mp4', duration: 20, width: 1280, height: 720, hasAudio: true } },
    { op: 'addMedia', media: { id: 'm_bg', path: '/i/sala.jpg', name: 'sala.jpg', duration: 0, width: 1672, height: 941, hasAudio: false, still: true } },
    { op: 'addMedia', media: { id: 'm_tv', path: '/i/tv.png', name: 'tv.png', duration: 0, width: 1672, height: 941, hasAudio: false, still: true } },
    { op: 'addMedia', media: { id: 'm_logo', path: '/i/logo.png', name: 'logo.png', duration: 0, width: 400, height: 400, hasAudio: false, still: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm_v', start: 0, duration: 4 } },
    ...extra,
  ]).project;
}

/** Grade 4×4 de uma TV com a tela vazada: os 4 pedaços do meio são transparentes. */
const tvGrid: AlphaGrid = { cols: 4, rows: 4, cells: [1, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1] };
const alpha = (m: { id: string }) => (m.id === 'm_tv' ? tvGrid : m.id === 'm_bg' ? ('opaque' as const) : undefined);

describe('encaixe da imagem (Preencher, Ajustar, Original)', () => {
  it('imagem nova com a proporção do quadro entra preenchendo; de outra proporção fica no tamanho dela', () => {
    const p = tv([
      { op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 0, duration: 4 } },
      { op: 'addClip', clip: { kind: 'image', id: 'logo', mediaId: 'm_logo', start: 0, duration: 4 } },
    ]);
    expect((findClip(p, 'bg') as ImageClip).fit).toBe('fill');
    expect((findClip(p, 'logo') as ImageClip).fit).toBeUndefined();
    expect(defaultImageFit(p, { width: 1672, height: 941 })).toBe('fill');
    expect(defaultImageFit(p, { width: 1200, height: 900 })).toBe('original');
    // 1672×941 preenchendo 1920×1080: cobre o quadro inteiro (sobra um fio que fica fora).
    const r = imageRect(p, findClip(p, 'bg') as ImageClip, { width: 1672, height: 941 }, 1);
    expect(r.w).toBeGreaterThanOrEqual(1920 - 1e-6);
    expect(r.h).toBeGreaterThanOrEqual(1080 - 1e-6);
    expect(r.x).toBeLessThanOrEqual(1e-6);
    expect(r.y).toBeLessThanOrEqual(1e-6);
  });

  it('os três modos: Preencher cobre, Ajustar cabe inteira (ampliando), Original não amplia', () => {
    const p = createProject('x', HD);
    const small = { width: 800, height: 800 };
    expect(imageFit(p, small, 'fill')).toEqual({ w: 1920, h: 1920 });
    expect(imageFit(p, small, 'fit')).toEqual({ w: 1080, h: 1080 });
    expect(imageFit(p, small, 'original')).toEqual({ w: 800, h: 800 });
    expect(imageFit(p, small)).toEqual({ w: 800, h: 800 });
    const big = { width: 4000, height: 2000 };
    expect(imageFit(p, big, 'original')).toEqual({ w: 1920, h: 960 });
    expect(imageFit(p, big, 'fit')).toEqual({ w: 1920, h: 960 });
    expect(imageFit(p, big, 'fill')).toEqual({ w: 2160, h: 1080 });
  });

  it('pedido explícito vale, updateClip troca, Original some do arquivo e projeto antigo continua igual', () => {
    let p = tv([{ op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 0, duration: 4, fit: 'original' } }]);
    expect((findClip(p, 'bg') as ImageClip).fit).toBeUndefined();
    p = applyOps(p, [{ op: 'updateClip', clipId: 'bg', set: { fit: 'fit' } }]).project;
    expect((findClip(p, 'bg') as ImageClip).fit).toBe('fit');
    const again = parseProject(JSON.parse(JSON.stringify(p)));
    expect((findClip(again, 'bg') as ImageClip).fit).toBe('fit');
    p = applyOps(p, [{ op: 'updateClip', clipId: 'bg', set: { fit: 'original' } }]).project;
    expect('fit' in findClip(p, 'bg')!).toBe(false);
    // Um arquivo de antes da opção (sem fit) abre no Original, mesmo com a proporção do quadro.
    const raw = JSON.parse(JSON.stringify(p));
    expect(parseProject(raw).clips.find((c) => c.id === 'bg')).not.toHaveProperty('fit');
    expect(() => applyOps(p, [{ op: 'updateClip', clipId: 'bg', set: { fit: 'cover' as never } }])).toThrow(/fit: fill, fit, original/);
    expect(() => applyOps(p, [{ op: 'updateClip', clipId: 'v', set: { fit: 'fill' } }])).toThrow(/fit vale só para imagem/);
  });

  it('o encaixe entra na chave do cache de render e no que a IA vê', () => {
    const p = tv([{ op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 0, duration: 4 } }]);
    const q = applyOps(p, [{ op: 'updateClip', clipId: 'bg', set: { fit: 'original' } }]).project;
    expect(projectSignature(p, 0, 4)).not.toBe(projectSignature(q, 0, 4));
    expect(compactClip(findClip(p, 'bg')!, false).fit).toBe('fill');
    expect(compactClip(findClip(q, 'bg')!, false).fit).toBeUndefined();
  });
});

describe('vídeo na frente das imagens', () => {
  it('front desenha o vídeo depois dos gráficos e antes dos títulos', () => {
    let p = tv([
      { op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 0, duration: 4 } },
      { op: 'addClip', clip: { kind: 'title', id: 't', text: 'TV', start: 0, duration: 4 } },
    ]);
    expect(visibleClipsAt(p, 1).map((c) => c.id)).toEqual(['v', 'bg', 't']);
    p = applyOps(p, [{ op: 'updateClip', clipId: 'v', set: { front: true } }]).project;
    expect((findClip(p, 'v') as VideoClip).front).toBe(true);
    expect(visibleClipsAt(p, 1).map((c) => c.id)).toEqual(['bg', 'v', 't']);
    // Gráficos escondidos: o vídeo continua antes dos títulos.
    const hidden = applyOps(p, [{ op: 'updateTrack', trackId: 'trk_graphics', set: { hidden: true } }]).project;
    expect(visibleClipsAt(hidden, 1).map((c) => c.id)).toEqual(['v', 't']);
    // Volta para trás, e o campo sai do arquivo.
    p = applyOps(p, [{ op: 'updateClip', clipId: 'v', set: { front: false } }]).project;
    expect('front' in findClip(p, 'v')!).toBe(false);
    expect(() => applyOps(p, [{ op: 'updateClip', clipId: 'bg', set: { front: true } }])).toThrow(/front vale só para vídeo/);
  });

  it('dividir mantém os dois pedaços na frente, e o arquivo guarda', () => {
    let p = tv([{ op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'm_v', start: 4, duration: 2, front: true } }]);
    expect((findClip(p, 'v2') as VideoClip).front).toBe(true);
    p = applyOps(p, [{ op: 'splitClip', clipId: 'v2', at: 5, newId: 'v3' }]).project;
    expect((findClip(p, 'v3') as VideoClip).front).toBe(true);
    expect((findClip(parseProject(JSON.parse(JSON.stringify(p))), 'v3') as VideoClip).front).toBe(true);
    const q = applyOps(p, [{ op: 'updateClip', clipId: 'v', set: { front: true } }]).project;
    expect(projectSignature(p, 0, 4)).not.toBe(projectSignature(q, 0, 4));
  });

  it('numa transição, os dois lados vão juntos para a frente', () => {
    const p = tv([
      { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'm_v', start: 4, in: 5, duration: 3 } },
      { op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 0, duration: 8 } },
      { op: 'setTransition', clipId: 'v', type: 'dissolve', duration: 1 },
      { op: 'updateClip', clipId: 'v2', set: { front: true } },
    ]);
    expect(visibleClipsAt(p, 4).map((c) => c.id)).toEqual(['bg', 'v', 'v2']);
    expect(visibleClipsAt(p, 2).map((c) => c.id)).toEqual(['v', 'bg']);
    expect(visibleClipsAt(p, 6).map((c) => c.id)).toEqual(['bg', 'v2']);
  });
});

describe('vídeo coberto', () => {
  it('imagem opaca de tela cheia por cima esconde o vídeo; na frente, o aviso some', () => {
    const p = tv([{ op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 0, duration: 4 } }]);
    const r = coverageReport(p, { alpha });
    expect(wholeCovered(r).map((c) => c.clipId)).toEqual(['v']);
    expect(r.covered[0].by).toEqual(['bg']);
    expect(r.covered[0].ranges).toEqual([[0, 4]]);
    const fixed = applyOps(p, [{ op: 'updateClip', clipId: 'v', set: { front: true } }]).project;
    expect(coverageReport(fixed, { alpha }).covered).toEqual([]);
  });

  it('o vídeo aparece pelo buraco da TV vazada: sem aviso; a imagem ainda sem transparência conhecida também não avisa', () => {
    const p = tv([{ op: 'addClip', clip: { kind: 'image', id: 'tv', mediaId: 'm_tv', start: 0, duration: 4 } }]);
    expect(coverageReport(p, { alpha }).covered).toEqual([]);
    expect(coverageReport(p, { alpha: () => undefined }).covered).toEqual([]);
    // Opaca (sem buraco): agora cobre.
    expect(wholeCovered(coverageReport(p, { alpha: () => 'opaque' })).map((c) => c.clipId)).toEqual(['v']);
  });

  it('imagem só num pedaço do vídeo (imagem por cima da fala): trecho coberto, mas não o vídeo inteiro', () => {
    const p = tv([{ op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 1, duration: 1 } }]);
    const r = coverageReport(p, { alpha });
    expect(r.covered).toHaveLength(1);
    expect(r.covered[0].fraction).toBeLessThan(0.5);
    expect(r.covered[0].ranges).toEqual([[1, 2]]);
    expect(wholeCovered(r)).toEqual([]);
  });

  it('imagem meio transparente, menor que o vídeo ou com máscara não esconde', () => {
    const half = tv([
      { op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 0, duration: 4 } },
      { op: 'setProperty', clipId: 'bg', prop: 'opacity', value: 0.6 },
    ]);
    expect(coverageReport(half, { alpha }).covered).toEqual([]);
    const small = tv([
      { op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 0, duration: 4 } },
      { op: 'setProperty', clipId: 'bg', prop: 'scale', value: 0.5 },
    ]);
    expect(coverageReport(small, { alpha }).covered).toEqual([]);
    const masked = tv([
      { op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 0, duration: 4 } },
      { op: 'setMask', clipId: 'bg', template: 'hole' },
    ]);
    expect(coverageReport(masked, { alpha }).covered).toEqual([]);
  });

  it('forma retangular opaca do tamanho do quadro cobre; vazada, desfocada ou de cor transparente não', () => {
    const shape = (s: Record<string, unknown>) =>
      coverageReport(tv([{ op: 'addClip', clip: { kind: 'shape', id: 's', start: 0, duration: 4, shape: { type: 'rect', width: 1920, height: 1080, radius: 0, color: '#112233', ...s } } }]), { alpha }).covered;
    expect(shape({}).map((c) => c.clipId)).toEqual(['v']);
    expect(shape({ hollow: true, stroke: '#fff', strokeWidth: 8 })).toEqual([]);
    expect(shape({ blur: 40 })).toEqual([]);
    expect(shape({ color: 'rgba(0,0,0,0.5)' })).toEqual([]);
    expect(colorAlpha('#11223380')).toBeCloseTo(0.5, 1);
    expect(colorAlpha('transparent')).toBe(0);
    expect(colorAlpha('#fff')).toBe(1);
  });

  it('a conferência da IA e o get_context avisam do vídeo coberto, com o conserto', () => {
    const p = tv([{ op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 0, duration: 4 } }]);
    const issues = coverageIssues(p, { alpha });
    expect(issues.map((i) => i.kind)).toEqual(['coberto']);
    expect(issues[0].fix).toContain('"front":true');
    const review = reviewEdit(p, { coverage: { alpha } });
    expect(review.issues.some((i) => i.kind === 'coberto')).toBe(true);
    expect(review.ok).toBe(false);
    const s = new EditorSession(p);
    setImageAlphaSource(alpha);
    try {
      const ctx = buildContext(s);
      expect(ctx.warnings).toEqual([expect.objectContaining({ kind: 'videoCoberto', clipId: 'v', by: ['bg'] })]);
    } finally {
      setImageAlphaSource(null);
    }
  });
});

describe('borda preta', () => {
  it('imagem menor que o quadro no tamanho original deixa faixa preta; preenchendo, não', () => {
    const p = tv([
      { op: 'updateTrack', trackId: 'trk_video', set: { hidden: true } },
      { op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 0, duration: 4, fit: 'original' } },
    ]);
    const r = coverageReport(p, { alpha });
    expect(r.borders).toHaveLength(1);
    expect(r.borders[0]).toMatchObject({ start: 0, end: 4, edges: ['top', 'bottom', 'left', 'right'], clipIds: ['bg'] });
    const issues = coverageIssues(p, { alpha });
    expect(issues[0]).toMatchObject({ kind: 'borda', start: 0, end: 4 });
    expect(issues[0].message).toContain('em cima, embaixo, à esquerda e à direita');
    expect(issues[0].fix).toContain('"fit":"fill"');
    const filled = applyOps(p, [{ op: 'updateClip', clipId: 'bg', set: { fit: 'fill' } }]).project;
    expect(coverageReport(filled, { alpha }).borders).toEqual([]);
  });

  it('a câmera 3D que anda mostra a borda só no trecho em que passa do fundo', () => {
    const p = tv([
      { op: 'updateTrack', trackId: 'trk_video', set: { hidden: true } },
      { op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 0, duration: 4, threeD: true } },
      { op: 'addClip', clip: { kind: 'camera', id: 'cam', start: 0, duration: 4 } },
      // A câmera anda 300 px para a direita entre 2 e 3 s.
      { op: 'setKeyframe', clipId: 'cam', prop: 'x', t: 2, v: 0, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'cam', prop: 'x', t: 3, v: 300, ease: 'linear' },
    ]);
    const r = coverageReport(p, { alpha });
    expect(r.borders).toHaveLength(1);
    expect(r.borders[0].edges).toEqual(['right']);
    expect(r.borders[0].start).toBeGreaterThanOrEqual(2);
    expect(r.borders[0].end).toBe(4);
    expect(coverageIssues(p, { alpha })[0].fix).toContain('3D');
    // Maior, a camada cobre o quadro no movimento todo.
    const bigger = applyOps(p, [{ op: 'setProperty', clipId: 'bg', prop: 'scale', value: 1.4 }]).project;
    expect(coverageReport(bigger, { alpha }).borders).toEqual([]);
  });

  it('vídeo de outra proporção no quadro em pé: faixas em cima e embaixo', () => {
    const p = applyOps(createProject('Em pé', { width: 1080, height: 1920 }), [
      { op: 'addMedia', media: { id: 'm', path: '/v/a.mp4', name: 'a.mp4', duration: 5, width: 1920, height: 1080, hasAudio: false } },
      { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 0, duration: 5 } },
    ]).project;
    const r = coverageReport(p, { alpha });
    expect(r.borders).toHaveLength(1);
    expect(r.borders[0].edges).toEqual(['top', 'bottom']);
  });

  it('fundo preto de propósito (título ou logo no meio, entrada pelo preto) não avisa', () => {
    const p = tv([
      { op: 'updateTrack', trackId: 'trk_video', set: { hidden: true } },
      { op: 'addClip', clip: { kind: 'image', id: 'logo', mediaId: 'm_logo', start: 0, duration: 4 } },
      { op: 'addClip', clip: { kind: 'title', id: 't', text: 'OLÁ', start: 0, duration: 4 } },
    ]);
    expect(coverageReport(p, { alpha: () => 'opaque' }).borders).toEqual([]);
    const fade = tv([
      { op: 'setKeyframe', clipId: 'v', prop: 'opacity', t: 0, v: 0, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'v', prop: 'opacity', t: 1, v: 1, ease: 'linear' },
    ]);
    expect(coverageReport(fade, { alpha }).borders).toEqual([]);
  });

  it('vídeo girado deixa os cantos pretos; a conferência e o get_context contam', () => {
    const p = tv([{ op: 'setProperty', clipId: 'v', prop: 'rotZ', value: 10 }]);
    const r = coverageReport(p, { alpha });
    expect(r.borders).toHaveLength(1);
    expect(r.borders[0].edges).toEqual(['top', 'bottom', 'left', 'right']);
    expect(reviewEdit(p, { coverage: { alpha } }).issues.some((i) => i.kind === 'borda')).toBe(true);
    expect(coverageWarnings(p, { alpha })).toEqual([expect.objectContaining({ kind: 'bordaPreta', start: 0, end: 4 })]);
  });
});

describe('transparência medida das imagens', () => {
  it('a grade guarda a menor opacidade de cada pedaço; sem furo, a imagem é opaca', () => {
    const w = 8;
    const h = 8;
    const px = new Uint8ClampedArray(w * h * 4).fill(255);
    expect(alphaGridFromPixels(px, w, h, 4, 4)).toBe('opaque');
    // Um furo no meio (pixels 3 e 4 das linhas 3 e 4): os 4 pedaços do meio ficam transparentes.
    for (const y of [3, 4]) for (const x of [3, 4]) px[(y * w + x) * 4 + 3] = 0;
    const g = alphaGridFromPixels(px, w, h, 4, 4) as AlphaGrid;
    expect(Array.from(g.cells)).toEqual([1, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1]);
  });

  it('uma imagem por cima por um instante não marca o vídeo; meio segundo ou mais marca', () => {
    const brief = tv([{ op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 1, duration: 0.2 } }]);
    expect(noticeableCovered(coverageReport(brief, { alpha }))).toEqual([]);
    const longer = tv([{ op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'm_bg', start: 1, duration: 1 } }]);
    expect(noticeableCovered(coverageReport(longer, { alpha })).map((c) => c.clipId)).toEqual(['v']);
  });
});

describe('homografia do plano', () => {
  it('leva os cantos e o meio de um quadrilátero de volta ao quadrado', () => {
    const q = [
      { x: 100, y: 50 },
      { x: 900, y: 120 },
      { x: 820, y: 700 },
      { x: 60, y: 600 },
    ];
    const m = quadMap(q)!;
    const near = (a: { x: number; y: number }, b: [number, number]) => {
      expect(a.x).toBeCloseTo(b[0], 6);
      expect(a.y).toBeCloseTo(b[1], 6);
    };
    near(m.toPlane(100, 50), [0, 0]);
    near(m.toPlane(900, 120), [1, 0]);
    near(m.toPlane(820, 700), [1, 1]);
    near(m.toPlane(60, 600), [0, 1]);
    expect(quadMap([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }])).toBeNull();
  });
});
