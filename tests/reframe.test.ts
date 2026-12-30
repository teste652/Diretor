import { describe, expect, it } from 'vitest';
import { type CaptionClip, type ImageClip, type Project, type ShapeClip, type TitleClip, type VideoClip, createProject, parseProject } from '../src/core/model';
import { type Op, applyOps, describeOp } from '../src/core/operations';
import { evalClipProp } from '../src/core/properties';
import { placeAxis } from '../src/core/reframe';
import { CAPTION_TALL_BASE, tallCaptionY } from '../src/core/captions';
import { SAFE_MARGIN } from '../src/core/exportSettings';
import { FRAME_ZONE, SAFE_ZONE_ALL, coveredTexts, isTallFormat, safeAreaMoves, safeAreaOps } from '../src/core/safeArea';
import { CAPTION_TALL_HALF, imageRect, layoutText, videoRect } from '../src/core/render';
import { EditorSession } from '../src/core/session';
import { formatCopyName } from '../src/core/projectList';
import { clip, fails, run } from './fixtures';

/** Contexto de mentira: cada letra tem 10 px. */
function fakeCtx() {
  const state: Record<string, unknown> = {};
  return new Proxy(state, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'measureText') return (s: string) => ({ width: s.length * 10 });
      return () => undefined;
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

const YT = { width: 1920, height: 1080 };
const SHORTS = { width: 1080, height: 1920 };

/** Projeto do YouTube (16:9) com um vídeo deitado (v1), um em pé (v2), um logo no canto de cima à direita, um fundo e textos. */
function youtube(): Project {
  return applyOps(createProject('Viagem', { ...YT, fps: 60 }, 60), [
    { op: 'addMedia', media: { id: 'wide', path: 'C:/v/a.mp4', name: 'a.mp4', duration: 20, width: 1920, height: 1080, hasAudio: true } },
    { op: 'addMedia', media: { id: 'tall', path: 'C:/v/b.mp4', name: 'b.mp4', duration: 20, width: 1080, height: 1920, hasAudio: true } },
    { op: 'addMedia', media: { id: 'logo', path: 'C:/v/logo.png', name: 'logo.png', duration: 0, width: 200, height: 200, hasAudio: false, still: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'wide', start: 0, duration: 5 } },
    { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'tall', start: 5, duration: 5 } },
    { op: 'addClip', clip: { kind: 'image', id: 'logo', mediaId: 'logo', start: 0, duration: 10 } },
    // Canto de cima à direita, a 40 px das bordas.
    { op: 'setProperty', clipId: 'logo', prop: 'x', value: 960 - 40 - 100 },
    { op: 'setProperty', clipId: 'logo', prop: 'y', value: -540 + 40 + 100 },
    { op: 'addBackground', background: 'grid-azul' } as Op,
    { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'OLÁ', start: 0, duration: 3 } },
    { op: 'addClip', clip: { kind: 'caption', id: 'c1', text: 'uma legenda curta', start: 0, duration: 2 } },
  ]).project;
}

const shorts = (p: Project, fit?: 'fill' | 'fit') => run(p, [{ op: 'setFormat', ...SHORTS, ...(fit ? { fit } : {}) }]);
const sc = (c: unknown, prop = 'scale') => evalClipProp(c as VideoClip, prop, 0);

describe('trocar o formato depois de criado (setFormat)', () => {
  it('muda o quadro, mantém o FPS e deixa o formato como escolha da pessoa', () => {
    const p = shorts(youtube());
    expect(p.settings).toEqual({ width: 1080, height: 1920, fps: 60 });
    expect(p.formatChosen).toBe(true);
    expect(p.fpsChosen).toBe(true);
    expect(describeOp({ op: 'setFormat', ...SHORTS })).toBe('Formato 9:16');
  });

  it('4:3: o vídeo deitado cobre o quadro inteiro, cortando só dos lados', () => {
    const p = run(youtube(), [{ op: 'setFormat', width: 1440, height: 1080 }]);
    const r = videoRect(p, clip(p, 'v1') as VideoClip, { width: 1920, height: 1080 }, 0);
    expect(r.h).toBeCloseTo(1080, 0);
    expect(r.w).toBeCloseTo(1920, 0);
    expect(describeOp({ op: 'setFormat', width: 1440, height: 1080 })).toBe('Formato 4:3');
  });

  it('Preencher: o vídeo deitado cobre o quadro em pé e o vídeo em pé passa a ocupar tudo', () => {
    const p = shorts(youtube());
    const v1 = clip(p, 'v1') as VideoClip;
    // Encaixado (1080 de largura) vezes 3,16 = 1920 de altura: cobre, cortando os lados.
    expect(sc(v1)).toBeCloseTo(1920 / 1080 / (1080 / 1920), 3);
    const r = videoRect(p, v1, { width: 1920, height: 1080 }, 0);
    expect(r.h).toBeCloseTo(1920, 0);
    expect(r.w).toBeGreaterThan(1080);
    // O vídeo em pé (com faixas no 16:9) agora enche a tela, sem zoom.
    const v2 = clip(p, 'v2') as VideoClip;
    expect(sc(v2)).toBeCloseTo(1, 4);
  });

  it('Vídeo inteiro: o vídeo deitado fica inteiro (com faixas) e o em pé enche a tela', () => {
    const p = shorts(youtube(), 'fit');
    expect(sc(clip(p, 'v1'))).toBeCloseTo(1, 4);
    expect(sc(clip(p, 'v2'))).toBeCloseTo(1, 4);
  });

  it('ida e volta em Preencher volta ao mesmo enquadramento', () => {
    const p0 = youtube();
    const back = run(shorts(p0), [{ op: 'setFormat', ...YT }]);
    expect(sc(clip(back, 'v1'))).toBeCloseTo(1, 3);
    expect(back.settings).toEqual(p0.settings);
  });

  it('o zoom e o lado escolhido continuam, sem mostrar borda preta', () => {
    const p0 = run(youtube(), [
      { op: 'setKeyframe', clipId: 'v1', prop: 'scale', t: 0, v: 1.2, keyframeId: 'k0' },
      { op: 'setKeyframe', clipId: 'v1', prop: 'scale', t: 4, v: 1.5, keyframeId: 'k1' },
      { op: 'setProperty', clipId: 'v1', prop: 'y', value: 100 },
    ]);
    const p = shorts(p0);
    const v1 = clip(p, 'v1') as VideoClip;
    const ks = v1.props.scale.keyframes;
    // Os pontos crescem juntos (a animação continua a mesma) e os ids ficam.
    expect(ks.map((k) => k.id)).toEqual(['k0', 'k1']);
    expect(ks[1].v / ks[0].v).toBeCloseTo(1.5 / 1.2, 3);
    // A altura sobra pouco no 9:16: o vídeo anda só até a borda (sem faixa preta em cima).
    for (const t of [0, 4]) {
      const r = videoRect(p, v1, { width: 1920, height: 1080 }, t);
      expect(r.y).toBeLessThanOrEqual(0.5);
      expect(r.y + r.h).toBeGreaterThanOrEqual(1919.5);
      expect(r.x).toBeLessThanOrEqual(0.5);
      expect(r.x + r.w).toBeGreaterThanOrEqual(1079.5);
    }
  });

  it('o logo do canto continua no canto, à mesma distância das bordas', () => {
    const p = shorts(youtube());
    const logo = clip(p, 'logo') as ImageClip;
    const r = imageRect(p, logo, { width: 200, height: 200 }, 0);
    expect(r.w).toBeCloseTo(200, 0);
    expect(1080 - (r.x + r.w)).toBeCloseTo(40, 0);
    expect(r.y).toBeCloseTo(40, 0);
  });

  it('o fundo pronto estica com o quadro; título no meio fica no meio; a legenda acompanha a altura', () => {
    const p0 = run(youtube(), [{ op: 'setProperty', clipId: 'c1', prop: 'y', value: -100 }]);
    const p = shorts(p0);
    const bg = p.clips.find((c) => c.kind === 'shape') as ShapeClip;
    expect([bg.shape.width, bg.shape.height]).toEqual([1080, 1920]);
    expect(sc(clip(p, 't1'), 'x')).toBe(0);
    expect(sc(clip(p, 't1'), 'y')).toBe(0);
    expect(sc(clip(p, 'c1'), 'y')).toBeCloseTo(-100 * (1920 / 1080), 0);
  });

  it('o texto cresce junto quando o lado menor do quadro cresce (720p → 1080×1920)', () => {
    const small = applyOps(createProject('x', { width: 1280, height: 720 }), [{ op: 'addClip', clip: { kind: 'title', id: 't', text: 'OI', start: 0, duration: 2, style: { fontSize: 60 } } }]).project;
    const p = shorts(small);
    expect((clip(p, 't') as TitleClip).style.fontSize).toBe(90);
  });

  it('o que entra de fora do quadro continua entrando de fora', () => {
    // Metade 100 px: fora do quadro deitado a partir de x = −1060.
    expect(placeAxis(-1100, 100, 1920, 1080, 1)).toBeLessThanOrEqual(-(540 + 100));
    // No meio fica no meio; perto da borda guarda a distância.
    expect(placeAxis(0, 100, 1920, 1080, 1)).toBe(0);
    expect(placeAxis(820, 100, 1920, 1080, 1)).toBe(540 - 100 - 40);
  });

  it('recusa tamanho ímpar e encaixe que não existe; sobrevive a salvar e abrir', () => {
    expect(fails(youtube(), [{ op: 'setFormat', width: 1081, height: 1920 }])).toMatch(/pares/);
    expect(fails(youtube(), [{ op: 'setFormat', ...SHORTS, fit: 'cover' as 'fill' }])).toMatch(/fill/);
    const p = shorts(youtube());
    const reread = parseProject(JSON.parse(JSON.stringify(p)));
    expect(reread.settings).toEqual(p.settings);
    expect((clip(reread, 'v1') as VideoClip).props.scale.value).toBe((clip(p, 'v1') as VideoClip).props.scale.value);
  });

  it('vai direto para o projeto num passo só: um Ctrl+Z volta como estava', () => {
    const s = new EditorSession();
    s.load(youtube(), null);
    const before = JSON.stringify(s.project.clips);
    const r = s.dispatch([{ op: 'setFormat', ...SHORTS }], 'Formato 9:16');
    expect(r.ok).toBe(true);
    expect(s.project.settings.width).toBe(1080);
    s.undo();
    expect(s.project.settings.width).toBe(1920);
    expect(JSON.stringify(s.project.clips)).toBe(before);
  });
});

describe('área livre do vídeo em pé (Reels, Shorts e TikTok)', () => {
  const ctx = fakeCtx();
  const bottom = (1 - SAFE_ZONE_ALL.bottom - SAFE_MARGIN) * 1920;

  it('junta as áreas das três redes e reconhece o vídeo em pé', () => {
    // As medidas do post comum (não as de anúncio, que cobriam um terço do vídeo): ~17% embaixo, ~8% em cima.
    expect(SAFE_ZONE_ALL.bottom).toBeCloseTo(320 / 1920, 5);
    expect(SAFE_ZONE_ALL.top).toBeCloseTo(160 / 1920, 5);
    expect(SAFE_ZONE_ALL.rail.x0).toBeCloseTo(920 / 1080, 5);
    expect(isTallFormat(1080, 1920)).toBe(true);
    expect(isTallFormat(1080, 1350)).toBe(false);
  });

  it('a legenda sobe para fora da faixa do nome da conta; o vídeo de tela cheia e o fundo não mudam', () => {
    const p = shorts(youtube());
    const moves = safeAreaMoves(ctx, p);
    const ids = moves.map((m) => m.clipId);
    expect(ids).toContain('c1');
    expect(ids).not.toContain('v1');
    expect(ids).not.toContain('v2');
    expect(ids.some((id) => p.clips.find((c) => c.id === id)?.kind === 'shape')).toBe(false);
    const fixed = run(p, safeAreaOps(p, moves));
    // A base da legenda (90% da altura + Posição Y) fica um pouco abaixo do meio, onde se lê no celular: bem acima da
    // faixa de baixo, no mesmo lugar em que uma legenda nova nasce no vídeo em pé.
    expect(1920 * 0.9 + sc(clip(fixed, 'c1'), 'y')).toBeCloseTo(1920 * CAPTION_TALL_BASE, 0);
    expect(sc(clip(fixed, 'c1'), 'y')).toBe(tallCaptionY(1080, 1920));
    // Depois de mover, não sobra nada para mover.
    expect(safeAreaMoves(ctx, fixed)).toEqual([]);
  });

  it('Exportar: o texto solto na faixa do alto pode ser movido; o de dentro de um grupo fica no lugar', () => {
    const y = -960 + 60;
    const p = run(createProject('x', SHORTS), [
      { op: 'addClip', clip: { kind: 'title', id: 'solto', text: 'SOLTO', start: 0, duration: 3 } } as Op,
      { op: 'setProperty', clipId: 'solto', prop: 'y', value: y },
      // Um celular com o tamanho em 50% e puxado para cima: a hora dele aparece no alto do quadro.
      { op: 'addClip', clip: { kind: 'title', id: 'hora', text: '19:22', start: 0, duration: 3 } } as Op,
      { op: 'addClip', clip: { kind: 'title', id: 'meio', text: 'Quero ir!', start: 0, duration: 3 } } as Op,
      { op: 'setProperty', clipId: 'hora', prop: 'y', value: -800 },
      { op: 'group', clipIds: ['hora', 'meio'], id: 'celular', name: 'Celular' } as Op,
      { op: 'setProperty', clipId: 'celular', prop: 'scale', value: 0.5 },
      { op: 'setProperty', clipId: 'celular', prop: 'y', value: -300 },
    ]);
    const found = coveredTexts(ctx, p, 1080, 1920, 'tiktok');
    const by = (id: string) => found.find((w) => w.clipId === id);
    expect(by('solto')).toMatchObject({ where: 'topo', held: false });
    expect(by('solto')!.shiftPx).toBeGreaterThan(0);
    // Avisa onde ele está de verdade (contando o grupo), mas não oferece mover.
    expect(by('hora')).toMatchObject({ where: 'topo', held: true, shiftPx: null });
    // Sem o grupo ele cairia noutro lugar: o do meio não está coberto.
    expect(by('meio')).toBeUndefined();
  });

  it('a legenda nova do vídeo em pé já nasce um pouco abaixo do meio; no 16:9 continua embaixo', () => {
    const add = { op: 'addClip', clip: { kind: 'caption', id: 'c1', text: 'oi', start: 0, duration: 2 } } as Op;
    const tall = run(createProject('x', SHORTS), [add]);
    expect(sc(clip(tall, 'c1'), 'y')).toBe(Math.round((CAPTION_TALL_BASE - 0.9) * 1920));
    const L = layoutText(ctx, tall, clip(tall, 'c1') as CaptionClip, 1);
    expect(L.cy + L.height / 2).toBeCloseTo(1920 * CAPTION_TALL_BASE, 0);
    expect(L.cy + L.height / 2).toBeLessThan(bottom);
    const wide = run(createProject('y', YT), [add]);
    expect(sc(clip(wide, 'c1'), 'y')).toBe(0);
  });

  it('a legenda comprida do vídeo em pé quebra a linha antes dos botões da direita, com a caixa de fundo', () => {
    expect(0.5 + CAPTION_TALL_HALF).toBeCloseTo(SAFE_ZONE_ALL.rail.x0 - SAFE_MARGIN, 2);
    const p = run(createProject('x', SHORTS), [
      { op: 'addClip', clip: { kind: 'caption', id: 'c1', text: 'olha essa vista incrível no topo da montanha hoje cedo, logo depois de subir a trilha toda', start: 0, duration: 2 } },
    ]);
    const c = clip(p, 'c1') as CaptionClip;
    const L = layoutText(ctx, p, c, 1);
    expect(L.lines.length).toBeGreaterThan(1);
    const pad = c.style.background ? 0.45 * c.style.fontSize : 0;
    expect(L.cx + L.width / 2 + pad).toBeLessThanOrEqual((SAFE_ZONE_ALL.rail.x0 - SAFE_MARGIN) * 1080 + 0.5);
    // No 16:9 continua quebrando em 80% da largura.
    const y = run(createProject('y', YT), [{ op: 'addClip', clip: { kind: 'caption', id: 'c1', text: c.text, start: 0, duration: 2 } }]);
    expect(layoutText(ctx, y, clip(y, 'c1') as CaptionClip, 1).lines.length).toBe(1);
  });

  it('o logo embaixo à direita sai de baixo dos botões e da faixa de baixo', () => {
    const p = run(shorts(youtube()), [
      { op: 'setProperty', clipId: 'logo', prop: 'x', value: 540 - 40 - 100 },
      { op: 'setProperty', clipId: 'logo', prop: 'y', value: 960 - 40 - 100 },
    ]);
    const fixed = run(p, safeAreaOps(p, safeAreaMoves(ctx, p)));
    const r = imageRect(fixed, clip(fixed, 'logo') as ImageClip, { width: 200, height: 200 }, 0);
    expect(r.y + r.h).toBeLessThanOrEqual(bottom + 0.5);
    expect(r.x + r.w).toBeLessThanOrEqual((SAFE_ZONE_ALL.rail.x0 - SAFE_MARGIN) * 1080 + 0.5);
  });

  it('o que sobe da faixa de baixo não fica um em cima do outro: vira uma pilha na mesma ordem', () => {
    const p0 = run(youtube(), [
      { op: 'addClip', clip: { kind: 'title', id: 'nome', text: 'Bruno', start: 0, duration: 3, style: { fontSize: 40 } } },
      { op: 'setProperty', clipId: 'nome', prop: 'y', value: 290 },
      { op: 'addClip', clip: { kind: 'title', id: 'cargo', text: 'Editor', start: 0, duration: 3, style: { fontSize: 30 } } },
      { op: 'setProperty', clipId: 'cargo', prop: 'y', value: 340 },
    ]);
    const p = shorts(p0);
    const fixed = run(p, safeAreaOps(p, safeAreaMoves(ctx, p, SAFE_ZONE_ALL, { before: p0 })));
    const box = (id: string) => {
      const L = layoutText(ctx, fixed, clip(fixed, id) as TitleClip | CaptionClip, 1);
      return { y0: L.cy - L.height / 2, y1: L.cy + L.height / 2 };
    };
    const [nome, cargo, leg] = [box('nome'), box('cargo'), box('c1')];
    // De cima para baixo: nome, cargo, legenda, sem se cobrir, e todos acima da faixa de baixo.
    expect(nome.y1).toBeLessThanOrEqual(cargo.y0 + 0.5);
    expect(cargo.y1).toBeLessThanOrEqual(leg.y0 + 0.5);
    expect(leg.y1).toBeLessThanOrEqual(bottom + 0.5);
  });

  it('um título largo embaixo dos botões diminui para caber ao lado deles', () => {
    const p = run(shorts(youtube()), [{ op: 'updateClip', clipId: 't1', set: { text: 'X'.repeat(100), style: { wrap: false } } }]);
    const moves = safeAreaMoves(ctx, p);
    const t = moves.find((m) => m.clipId === 't1')!;
    expect(t.scale).toBeLessThan(1);
    const fixed = run(p, safeAreaOps(p, moves));
    expect(sc(clip(fixed, 't1'))).toBeCloseTo(t.scale, 3);
  });

  it('fora do vídeo em pé, só o título que ficou maior que o quadro diminui', () => {
    const p = run(youtube(), [
      { op: 'updateClip', clipId: 't1', set: { text: 'X'.repeat(120), style: { wrap: false } } },
      { op: 'setFormat', width: 1080, height: 1080 },
    ]);
    const moves = safeAreaMoves(ctx, p, FRAME_ZONE, { margin: 0.02, textsOnly: true });
    expect(moves.map((m) => m.clipId)).toEqual(['t1']);
    expect(moves[0].scale).toBeLessThan(1);
  });
});

describe('cópia em outro formato', () => {
  it('o nome ganha o formato, sem repetir', () => {
    expect(formatCopyName('Viagem', '9:16', ['Viagem'])).toBe('Viagem (9:16)');
    expect(formatCopyName('Viagem', '9:16', ['Viagem', 'Viagem (9:16)'])).toBe('Viagem (9:16 2)');
    expect(formatCopyName('Viagem (16:9)', '9:16', [])).toBe('Viagem (9:16)');
  });
});
