// Desenho em SVG virando camadas (src/core/svgImport.ts).
import { describe, expect, it } from 'vitest';
import { type ShapeClip, type TitleClip, createProject, findClip } from '../src/core/model';
import { type Op, applyOps } from '../src/core/operations';
import { evalClipProp } from '../src/core/properties';
import { SVG_PARTS_MAX, movePath, readSvg } from '../src/core/svgImport';
import { flattenPath, polyBox } from '../src/core/svgPath';

const parts = (svg: string) => {
  const r = readSvg(svg);
  if (typeof r === 'string') throw new Error(r);
  return r.parts;
};
const near = (a: readonly number[], b: readonly number[], tol = 0.01) => a.forEach((v, i) => expect(Math.abs(v - b[i]), `${a} x ${b}`).toBeLessThan(tol));
const boxOf = (d: string) => polyBox(flattenPath(d, 0.01));

describe('SVG em pedaços', () => {
  it('cada elemento vira um pedaço com nome, lugar, cor e contorno', () => {
    const p = parts(`<?xml version="1.0"?><!-- logo --><svg viewBox="0 0 200 100" xmlns="http://www.w3.org/2000/svg">
      <rect id="fundo" width="200" height="100" rx="10" fill="#123"/>
      <circle cx="50" cy="50" r="20" fill="tomato" stroke="white" stroke-width="4"/>
      <line x1="100" y1="20" x2="180" y2="20" stroke="rgb(0,128,255)" stroke-width="3"/>
      <path id="path1234" d="M100 40h40v40z" fill="hsl(120,100%,25%)" fill-rule="evenodd" opacity=".5"/>
    </svg>`);
    expect(p.map((q) => q.name)).toEqual(['fundo', 'Círculo', 'Linha', 'Desenho']);
    expect(p[0]).toMatchObject({ x: 100, y: 50, w: 200, h: 100, shape: { type: 'rect', radius: 10, color: '#112233' } });
    expect(p[1].shape).toEqual({ type: 'ellipse', color: '#ff6347', stroke: '#ffffff', strokeWidth: 4 });
    expect(p[2].shape).toMatchObject({ type: 'path', hollow: true, stroke: '#0080ff', strokeWidth: 3 });
    expect(p[3]).toMatchObject({ x: 120, y: 60, w: 40, h: 40, opacity: 0.5, shape: { type: 'path', evenodd: true, color: '#008000' } });
  });

  it('girar, esticar, grupos, estilos em classe, use e symbol', () => {
    const p = parts(`<svg viewBox="0 0 100 100"><style>.a{fill:#f00;stroke:none} #b{fill:#00f}</style>
      <defs><rect id="q" width="10" height="10"/><symbol id="s" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5"/></symbol></defs>
      <g transform="translate(50 50) scale(2)" class="a" id="olhos"><rect x="-5" y="-5" width="10" height="10"/><rect id="b" x="5" y="5" width="4" height="4" transform="rotate(45 7 7)"/></g>
      <use href="#q" x="20" y="30" fill="lime"/><use xlink:href="#s" x="0" y="0" width="30" height="20"/></svg>`);
    expect(p[0]).toMatchObject({ name: 'olhos', x: 50, y: 50, w: 20, h: 20, shape: { type: 'rect', color: '#ff0000' } });
    // 4 px girado 45° e com o dobro do tamanho.
    near([p[1].x, p[1].y, p[1].w, p[1].h], [64, 64, 8 * Math.SQRT2, 8 * Math.SQRT2]);
    expect(p[1].shape).toMatchObject({ type: 'path', color: '#0000ff' });
    expect(p[2]).toMatchObject({ x: 25, y: 35, w: 10, h: 10, shape: { color: '#00ff00' } });
    near([p[3].x, p[3].y, p[3].w, p[3].h], [15, 10, 20, 20]);
  });

  it('o traçado com arco, S e T sai no mesmo lugar depois de esticar torto e girar', () => {
    const d = 'M10 10a20 10 30 0 1 30 15s10 20-5 30q-10 10-20 0t-15-10zM15 15h3v3h-3z';
    const same = boxOf(movePath(d, [1, 0, 0, 1, 0, 0]));
    near(same, boxOf(d), 0.05);
    const m = [2, 0, 0, 0.5, 7, -3] as const;
    const [x, y, w, h] = boxOf(d);
    near(boxOf(movePath(d, [...m])), [x * 2 + 7, y * 0.5 - 3, w * 2, h * 0.5], 0.1);
    expect(movePath(d, [0, 1, -1, 0, 0, 0])).toMatch(/^M-10 10C/);
  });

  it('degradê: cores, meio, direção e o que herda de outro', () => {
    const p = parts(`<svg viewBox="0 0 100 100"><defs>
      <linearGradient id="g"><stop offset="0" stop-color="#f00"/><stop offset="50%" style="stop-color:#0f0;stop-opacity:.5"/><stop offset="1" stop-color="#00f"/></linearGradient>
      <linearGradient id="v" href="#g" x1="0" y1="1" x2="0" y2="0"/><radialGradient id="r"><stop stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient></defs>
      <rect width="10" height="10" fill="url(#g)"/><rect width="10" height="10" fill="url(#v)"/><rect width="10" height="10" fill="url(#r)"/><rect width="10" height="10" fill="url(#nada) red"/></svg>`);
    expect(p[0].shape).toMatchObject({ color: '#ff0000', color3: '#00ff0080', color2: '#0000ff', angle: 0 });
    expect(p[1].shape).toMatchObject({ color2: '#0000ff', angle: -90 });
    expect(p[2].shape).toMatchObject({ color: '#ffffff', color2: '#000000', radial: true });
    expect(p[3].shape).toMatchObject({ color: '#ff0000' });
  });

  it('diz o que não veio e recusa o que não é desenho', () => {
    const r = readSvg('<svg viewBox="0 0 10 10"><g filter="url(#f)" clip-path="url(#c)"><rect width="5" height="5"/></g><image href="data:x"/></svg>');
    expect(typeof r === 'string' ? r : r.left).toEqual(['recortes', 'sombras e desfoques', 'fotos dentro do desenho']);
    expect(readSvg('oi')).toMatch(/não é um desenho/);
    expect(readSvg('<svg viewBox="0 0 1 1"></svg>')).toMatch(/vazio/);
    expect(readSvg('<svg><image href="x"/></svg>')).toMatch(/PNG/);
    expect(readSvg('<svg viewBox="0 0 9 9"><rect width="5" height="5" display="none"/><rect width="5" height="5" fill="none"/></svg>')).toMatch(/vazio/);
  });

  it('centenas de traços da mesma cor viram um; cores demais, um aviso', () => {
    const many = (fill: (i: number) => string) => `<svg viewBox="0 0 400 10">${Array.from({ length: 400 }, (_, i) => `<path d="M${i} 0h1v5z" fill="${fill(i)}"/>`).join('')}</svg>`;
    const p = parts(many((i) => (i < 200 ? '#f00' : '#0f0')));
    expect(p).toHaveLength(2);
    expect(p[1]).toMatchObject({ x: 300, w: 200, h: 5 });
    expect(readSvg(many((i) => (i % 2 ? '#f00' : '#0f0')))).toMatch(new RegExp(`400 pedaços.*${SVG_PARTS_MAX}`));
  });
});

describe('addDrawing', () => {
  const svg = '<svg viewBox="0 0 24 24"><title>Marca</title><path d="M2 2h20v20z" fill="none" stroke="#fff" stroke-width="2"/><circle cx="12" cy="12" r="6" fill="#f00" opacity=".5"/><text x="12" y="23" font-size="4" text-anchor="middle" font-weight="bold">Oi &amp; tchau</text></svg>';
  it('põe um grupo com os pedaços no lugar e no tamanho', () => {
    const p = applyOps(createProject('t'), [{ op: 'addDrawing', svg, id: 'g', at: 1, duration: 4, x: 100 }]).project;
    const { width: W, height: H } = p.settings;
    const k = (Math.min(W, H) * 0.6) / 24;
    const g = findClip(p, 'g') as ShapeClip;
    expect(g).toMatchObject({ name: 'Marca', start: 1, duration: 4 });
    expect(g.group?.x).toBe(100);
    const line = findClip(p, 'g_1') as ShapeClip;
    expect(line).toMatchObject({ parentId: 'g', shape: { type: 'path', hollow: true, stroke: '#ffffff' } });
    near([line.shape.width, line.shape.height, line.shape.strokeWidth!], [20 * k, 20 * k, 2 * k], 0.02);
    const ball = findClip(p, 'g_2') as ShapeClip;
    expect(evalClipProp(ball, 'opacity', 2)).toBe(0.5);
    expect(evalClipProp(ball, 'x', 2)).toBe(100);
    expect(findClip(p, 'g_3') as TitleClip).toMatchObject({ kind: 'title', text: 'Oi & tchau', style: { fontWeight: 700, align: 'center' } });
  });

  it('desenhar sozinho: o contorno vai de 0 a 100 e a cor aparece', () => {
    const p = applyOps(createProject('t'), [{ op: 'addDrawing', svg, id: 'g', duration: 4, draw: 2 } as Op]).project;
    const [line, ball] = [findClip(p, 'g_1')!, findClip(p, 'g_2')!];
    expect([evalClipProp(line, 'drawTo', 0), evalClipProp(line, 'drawTo', 2)]).toEqual([0, 100]);
    expect(evalClipProp(line, 'opacity', 0)).toBe(1);
    expect([evalClipProp(ball, 'opacity', 0), evalClipProp(ball, 'opacity', 3)]).toEqual([0, 0.5]);
  });

  it('um pedaço só vem sem grupo; tela inteira entra cobrindo o quadro', () => {
    const one = applyOps(createProject('t'), [{ op: 'addDrawing', svg: '<svg viewBox="0 0 24 24"><path d="M2 2h20v20z"/></svg>', id: 's', name: 'Seta' }]).project;
    expect(one.clips).toHaveLength(1);
    expect(one.clips[0]).toMatchObject({ id: 's', name: 'Seta', kind: 'shape' });
    const { width: W, height: H } = one.settings;
    const full = applyOps(createProject('t'), [{ op: 'addDrawing', svg: `<svg width="${W / 2}" height="${H / 2}"><rect width="100%" height="100%"/></svg>`, id: 's' }]).project;
    expect((full.clips[0] as ShapeClip).shape).toMatchObject({ width: W, height: H });
  });

  it('recusa com o motivo', () => {
    expect(() => applyOps(createProject('t'), [{ op: 'addDrawing', svg: 'x' }])).toThrow(/SVG/);
    expect(() => applyOps(createProject('t'), [{ op: 'addDrawing', svg, draw: 900 }])).toThrow(/draw/);
  });
});
