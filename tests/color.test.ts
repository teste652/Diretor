// Tela Cor: as contas de cada controle, os looks, o .cube e as operações.
import { describe, expect, it } from 'vitest';
import { compactClip } from '../src/core/api';
import { CubeError, decodeLattice, encodeLattice, identityLattice, latticeToCube, LUT_SIZE, parseCube, toLattice } from '../src/core/color/cube';
import {
  builtinLookLut,
  COLOR_PROPS,
  colorSummary,
  compileCurve,
  contrastCurve,
  curveAt,
  gradePixel,
  hasColor,
  lutAt,
  resolveColor,
  toneHS,
  uniformsFromValues,
} from '../src/core/color/grade';
import { LOOKS } from '../src/core/color/looks';
import { createProject, parseProject, type Project, type VideoClip } from '../src/core/model';
import { type Op, applyOps, describeOp } from '../src/core/operations';
import { defaultProps, editorPropsForKind } from '../src/core/properties';
import { rangeKey } from '../src/core/renderCache';

function project(ops: Op[] = []): Project {
  return applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm', path: '/v.mp4', name: 'v', duration: 20, width: 64, height: 36, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm', start: 0, duration: 5 } },
    { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'm', start: 5, duration: 5, in: 5 } },
    { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'Oi', start: 0, duration: 2 } },
    ...ops,
  ]).project;
}
const vid = (p: Project, id = 'v1') => p.clips.find((c) => c.id === id) as VideoClip;
const grid = () => {
  const out: [number, number, number][] = [];
  for (let r = 0; r <= 1.0001; r += 0.125) for (let g = 0; g <= 1.0001; g += 0.25) for (let b = 0; b <= 1.0001; b += 0.25) out.push([r, g, b]);
  return out;
};

describe('cor: contas', () => {
  it('neutro não muda nenhum pixel', () => {
    const u = uniformsFromValues({}, undefined, undefined);
    for (const [r, g, b] of grid()) {
      const o = gradePixel(u, r, g, b);
      expect(Math.abs(o[0] - r) + Math.abs(o[1] - g) + Math.abs(o[2] - b)).toBeLessThan(1e-9);
    }
  });

  it('cada controle mexe no sentido certo', () => {
    const grey = [0.5, 0.5, 0.5] as const;
    const px = (v: Record<string, number>, c: readonly [number, number, number] = grey) => gradePixel(uniformsFromValues(v, undefined, undefined), ...c);
    const warm = px({ temperature: 50 });
    expect(warm[0]).toBeGreaterThan(warm[2]);
    const cool = px({ temperature: -50 });
    expect(cool[2]).toBeGreaterThan(cool[0]);
    const magenta = px({ tint: 50 });
    expect(magenta[1]).toBeLessThan(magenta[0]);
    expect(px({ exposure: 1 })[1]).toBeGreaterThan(0.6);
    expect(px({ exposure: -1 })[1]).toBeLessThan(0.4);
    // Contraste: o escuro desce e o claro sobe; o cinza médio fica.
    expect(px({ contrast: 60 }, [0.2, 0.2, 0.2])[0]).toBeLessThan(0.2);
    expect(px({ contrast: 60 }, [0.8, 0.8, 0.8])[0]).toBeGreaterThan(0.8);
    expect(px({ highlights: -100 }, [0.85, 0.85, 0.85])[0]).toBeLessThan(0.8);
    expect(px({ shadows: 100 }, [0.15, 0.15, 0.15])[0]).toBeGreaterThan(0.18);
    // Saturação −100 = preto e branco; o cinza não muda com a saturação.
    const bw = px({ saturation: -100 }, [0.8, 0.3, 0.2]);
    expect(Math.max(...bw) - Math.min(...bw)).toBeLessThan(1e-9);
    expect(px({ saturation: 80 })).toEqual(px({}));
    const vivid = px({ vibrance: 60 }, [0.55, 0.45, 0.45]);
    expect(vivid[0] - vivid[2]).toBeGreaterThan(0.1);
    // Rodas: sombras para o azul (x+) deixam o escuro azulado; luzes para o vermelho (y+) deixam o claro avermelhado.
    const sh = px({ wheelShadowsX: 80 }, [0.1, 0.1, 0.1]);
    expect(sh[2]).toBeGreaterThan(sh[0]);
    const hi = px({ wheelHighsY: 80 }, [0.9, 0.9, 0.9]);
    expect(hi[0]).toBeGreaterThan(hi[1]);
    expect(px({ wheelMidsLum: 60 })[0]).toBeGreaterThan(0.55);
  });

  it('contraste, realces e sombras nunca invertem claro e escuro', () => {
    for (const k of [0.5, 0.8, 1.3, 2]) {
      let last = -1;
      for (let x = 0; x <= 1.00001; x += 0.01) {
        const y = contrastCurve(Math.min(1, x), k);
        expect(y).toBeGreaterThanOrEqual(last - 1e-12);
        last = y;
      }
    }
    for (const [hl, sh] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
      let last = -1;
      for (let x = 0; x <= 1.00001; x += 0.005) {
        const y = toneHS(Math.min(1, x), hl, sh);
        expect(y).toBeGreaterThanOrEqual(last - 1e-9);
        last = y;
      }
    }
  });

  it('curva passa pelos pontos e não volta', () => {
    const c = compileCurve([[0, 0], [0.3, 0.2], [0.7, 0.85], [1, 1]])!;
    expect(curveAt(c, 0.3)).toBeCloseTo(0.2, 9);
    expect(curveAt(c, 0.7)).toBeCloseTo(0.85, 9);
    let last = -1;
    for (let x = 0; x <= 1; x += 0.01) {
      const y = curveAt(c, x);
      expect(y).toBeGreaterThanOrEqual(last - 1e-12);
      last = y;
    }
    expect(compileCurve([[0, 0], [1, 1]])).toBeNull();
    // Fora dos pontos: a altura do primeiro e do último.
    const lifted = compileCurve([[0.1, 0.2], [0.9, 0.8]])!;
    expect(curveAt(lifted, 0)).toBe(0.2);
    expect(curveAt(lifted, 1)).toBe(0.8);
  });

  it('look: intensidade 0 é o original, 100 é a LUT, e cada look pronto muda a imagem', () => {
    const half = uniformsFromValues({}, { look: { id: 'pb', amount: 50 } }, undefined);
    const full = uniformsFromValues({}, { look: { id: 'pb', amount: 100 } }, undefined);
    const [r1, g1] = gradePixel(full, 0.8, 0.3, 0.2);
    expect(Math.abs(r1 - g1)).toBeLessThan(0.02);
    const [r2] = gradePixel(half, 0.8, 0.3, 0.2);
    expect(r2).toBeGreaterThan(r1);
    expect(r2).toBeLessThan(0.8);
    for (const l of LOOKS) {
      const lut = builtinLookLut(l.id);
      expect(lut.length).toBe(LUT_SIZE ** 3 * 3);
      const u = uniformsFromValues({}, { look: { id: l.id, amount: 100 } }, undefined);
      const diff = grid().reduce((s, [r, g, b]) => {
        const o = gradePixel(u, r, g, b);
        return s + Math.abs(o[0] - r) + Math.abs(o[1] - g) + Math.abs(o[2] - b);
      }, 0);
      expect(diff, l.id).toBeGreaterThan(1);
    }
  });

  it('LUT identidade não muda a imagem (a amostra trilinear bate com a grade)', () => {
    const id = identityLattice();
    for (const [r, g, b] of grid()) {
      const o = lutAt(id, LUT_SIZE, r, g, b);
      expect(Math.abs(o[0] - r)).toBeLessThan(1 / 255);
      expect(Math.abs(o[2] - b)).toBeLessThan(1 / 255);
    }
  });
});

describe('cor: .cube', () => {
  const cube = (n: number, f: (r: number, g: number, b: number) => [number, number, number], head = '') => {
    const lines = ['# feito no teste', 'TITLE "Teste"', head, `LUT_3D_SIZE ${n}`].filter(Boolean);
    for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) lines.push(f(r / (n - 1), g / (n - 1), b / (n - 1)).map((v) => v.toFixed(6)).join(' '));
    return lines.join('\r\n');
  };

  it('lê um .cube, converte para 33 pontos e guarda em base64', () => {
    const l = parseCube(cube(17, (r, g, b) => [1 - r, g, b]));
    expect(l.size).toBe(17);
    expect(l.title).toBe('Teste');
    const lat = toLattice(l);
    expect(lat.length).toBe(LUT_SIZE ** 3 * 3);
    // vermelho invertido: na ponta r=0 vira 255
    expect(lat[0]).toBe(255);
    expect(decodeLattice(encodeLattice(lat))).toEqual(lat);
    const back = parseCube(latticeToCube(lat, LUT_SIZE, 'x'));
    expect(back.size).toBe(LUT_SIZE);
  });

  it('respeita DOMAIN_MIN e DOMAIN_MAX', () => {
    const l = parseCube(cube(2, (r, g, b) => [r, g, b], 'DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2'));
    const lat = toLattice(l);
    // A entrada 1,0 cai no meio do domínio (0 a 2): sai 0,5.
    const last = (LUT_SIZE ** 3 - 1) * 3;
    expect(lat[last]).toBe(128);
  });

  it('erros claros, em português', () => {
    expect(() => parseCube('LUT_1D_SIZE 1024\n0 0 0')).toThrow(CubeError);
    expect(() => parseCube('oi')).toThrow(/LUT_3D_SIZE/);
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n1 1 1')).toThrow(/8/);
    expect(() => parseCube('LUT_3D_SIZE 500')).toThrow(/Tamanho/);
  });
});

describe('cor: projeto e operações', () => {
  it('as propriedades de cor não entram em clipes novos nem no painel da tela Editar', () => {
    expect(Object.keys(defaultProps('video'))).toEqual(['x', 'y', 'scale', 'opacity', 'volume']);
    expect(editorPropsForKind('video').map((d) => d.name)).toEqual(['x', 'y', 'scale', 'rotZ', 'opacity', 'volume']);
    expect(COLOR_PROPS).toContain('temperature');
    expect(COLOR_PROPS).toContain('wheelHighsLum');
    expect(hasColor(vid(project()))).toBe(false);
  });

  it('setColor em um vídeo, salvar e abrir de novo', () => {
    const p = project([
      { op: 'setColor', clipIds: ['v1'], set: { temperature: 12, highlights: -15, exposure: 0.2 }, look: { id: 'cinema', amount: 70 }, curves: { master: [[0, 0.05], [1, 1]] } },
    ]);
    const c = vid(p);
    expect(c.props.temperature.value).toBe(12);
    expect(c.color).toEqual({ look: { id: 'cinema', amount: 70 }, curves: { master: [[0, 0.05], [1, 1]] } });
    expect(hasColor(c)).toBe(true);
    expect(hasColor(vid(p, 'v2'))).toBe(false);
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(vid(back).props.temperature.value).toBe(12);
    expect(vid(back).color).toEqual(c.color);
    expect(vid(back, 'v2').props.temperature).toBeUndefined();
    expect(resolveColor(back, vid(back), 1)!.lutAmount).toBeCloseTo(0.7);
  });

  it('relativo, todos, reset e voltar ao neutro tiram o controle do clipe', () => {
    let p = project([{ op: 'setColor', clipIds: 'all', set: { temperature: 90 } }]);
    expect(vid(p, 'v2').props.temperature.value).toBe(90);
    p = applyOps(p, [{ op: 'setColor', clipIds: ['v1'], set: { temperature: 20 }, relative: true }]).project;
    expect(vid(p).props.temperature.value).toBe(100); // limitado ao máximo
    p = applyOps(p, [{ op: 'setColor', clipIds: ['v1'], set: { temperature: 0 } }]).project;
    expect(vid(p).props.temperature).toBeUndefined();
    p = applyOps(p, [{ op: 'setColor', clipIds: ['v2'], reset: true }]).project;
    expect(hasColor(vid(p, 'v2'))).toBe(false);
    expect(vid(p, 'v2').color).toBeUndefined();
  });

  it('recusa o que não é cor, fora do limite, look que não existe e título', () => {
    const bad: Op[] = [
      { op: 'setColor', clipIds: ['t1'], set: { temperature: 10 } },
      { op: 'setColor', clipIds: ['v1'], set: { brilho: 10 } },
      { op: 'setColor', clipIds: ['v1'], set: { temperature: 300 } },
      { op: 'setColor', clipIds: ['v1'], look: { id: 'nada' } },
      { op: 'setColor', clipIds: ['v1'], look: { id: 'cinema', amount: 150 } },
      { op: 'setColor', clipIds: ['v1'], curves: { master: [[0.5, 0], [0.4, 1]] } },
      { op: 'setColor', clipIds: [] },
      { op: 'setClipColor', clipId: 'v1', set: { x: 3 } },
    ];
    for (const o of bad) expect(() => applyOps(project(), [o]), JSON.stringify(o)).toThrow();
  });

  it('a cor anima como qualquer propriedade (setKeyframe)', () => {
    const p = project([
      { op: 'setKeyframe', clipId: 'v1', prop: 'saturation', t: 0, v: -100 },
      { op: 'setKeyframe', clipId: 'v1', prop: 'saturation', t: 4, v: 0, ease: 'linear' },
    ]);
    const c = vid(p);
    expect(hasColor(c)).toBe(true);
    expect(resolveColor(p, c, 0)!.sat).toBeCloseTo(0);
    expect(resolveColor(p, c, 4)!.sat).toBeCloseTo(1);
  });

  it('LUT importada: só o usuário importa, o look usa o id, e o Claude vê o look compacto', () => {
    const lut = { id: 'lut_1', name: 'Meu look', size: LUT_SIZE, data: encodeLattice(identityLattice()) };
    const p = project([
      { op: 'addLut', lut },
      { op: 'setColor', clipIds: ['v1'], look: { id: 'lut_1', amount: 40 } },
    ]);
    expect(p.luts?.[0].name).toBe('Meu look');
    expect(resolveColor(p, vid(p), 1)!.lut!.key).toBe('lut:lut_1');
    expect(parseProject(JSON.parse(JSON.stringify(p))).luts?.[0].id).toBe('lut_1');
    // Uma grade corrompida some ao abrir (o clipe fica sem o look, não trava).
    const broken = JSON.parse(JSON.stringify(p));
    broken.luts[0].data = 'xx';
    expect(parseProject(broken).luts).toBeUndefined();
    const compact = compactClip(vid(p), true);
    expect(compact.color).toEqual({ look: { id: 'lut_1', amount: 40 } });
    expect(JSON.stringify(compact).length).toBeLessThan(300);
    expect(colorSummary(vid(p), p)).toBe('Meu look 40%');
  });

  it('resumo da cor para a tela Editar', () => {
    const p = project([{ op: 'setColor', clipIds: ['v1'], set: { temperature: 12, wheelShadowsX: 20 }, look: { id: 'cinema', amount: 70 }, curves: { r: [[0, 0], [0.5, 0.6], [1, 1]] } }]);
    expect(colorSummary(vid(p), p)).toBe('Cinema 70% · 2 ajustes · curvas');
    expect(colorSummary(vid(p, 'v2'), p)).toBe('');
    expect(colorSummary(p.clips.find((c) => c.id === 't1')!, p)).toBe('');
  });

  it('descreve em português e muda a chave do cache de render', () => {
    expect(describeOp({ op: 'setColor', clipIds: ['v1'], look: { id: 'cinema', amount: 70 } })).toBe('Filtro Cinema 70%');
    expect(describeOp({ op: 'setColor', clipIds: 'all', set: { temperature: 5 } })).toBe('Ajustar cor em todos os vídeos');
    const a = project();
    const b = project([{ op: 'setColor', clipIds: ['v1'], look: { id: 'cinema', amount: 70 } }]);
    const c = project([{ op: 'setColor', clipIds: ['v1'], set: { contrast: 10 } }]);
    expect(rangeKey(a, 0, 5)).not.toBe(rangeKey(b, 0, 5));
    expect(rangeKey(a, 0, 5)).not.toBe(rangeKey(c, 0, 5));
    expect(rangeKey(a, 5, 10)).toBe(rangeKey(b, 5, 10));
  });
});
