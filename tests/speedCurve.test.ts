// Curva de velocidade dentro do clipe: a imagem segue os pontos, o clipe continua do mesmo tamanho e a média
// (speed) acompanha, para o resto do app (aparar, empurrar, som) continuar valendo.
import { describe, expect, it } from 'vitest';
import { createProject, parseProject, type Project, type VideoClip } from '../src/core/model';
import { applyOps, trimLimits, type Op } from '../src/core/operations';
import { rangeKey } from '../src/core/renderCache';
import { hasSpeedCurve, sourceEnd, speedAt, speedCurveFit, speedOf, toSource, toSourceEven, toTimeline } from '../src/core/speed';
import { SPEED_SHAPES, speedShapeOps } from '../src/core/speedCurves';
import { heldSourceTime } from '../src/core/transitions';

const apply = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const clip = (p: Project, id = 'v') => p.clips.find((c) => c.id === id) as VideoClip;

/** Vídeo de 60 s de arquivo; o clipe mostra 4 s a partir do segundo 10, começando em 2 s da linha do tempo. */
const base = (mediaDuration = 60) =>
  apply(createProject(), [
    { op: 'addMedia', media: { id: 'm', path: '/v.mp4', name: 'v.mp4', duration: mediaDuration, width: 1920, height: 1080, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 2, in: 10, duration: 4 } },
    { op: 'addClip', clip: { kind: 'title', id: 't', text: 'Depois', start: 6, duration: 1 } },
  ]);
/** 3× no primeiro segundo, desce em linha reta até 1× no segundo 2 e fica: 3 + 2 + 2 = 7 s de arquivo em 4 s. */
const ramp: Op[] = [
  { op: 'setKeyframe', clipId: 'v', prop: 'speed', t: 0, v: 3, ease: 'linear' },
  { op: 'setKeyframe', clipId: 'v', prop: 'speed', t: 1, v: 3, ease: 'linear' },
  { op: 'setKeyframe', clipId: 'v', prop: 'speed', t: 2, v: 1, ease: 'linear' },
];
/** O quadro (s do arquivo) que o clipe `id` mostra em cada instante pedido. */
const frames = (p: Project, id: string, times: number[]) => times.map((t) => +toSource(clip(p, id), t).toFixed(3));

describe('curva de velocidade', () => {
  it('a imagem segue a curva, o clipe fica do mesmo tamanho e speed vira a média', () => {
    const p = apply(base(), ramp);
    const c = clip(p);
    expect(hasSpeedCurve(c)).toBe(true);
    expect([c.start, c.duration, c.in]).toEqual([2, 4, 10]);
    expect(speedOf(c)).toBeCloseTo(7 / 4, 4);
    // 1 s a 3× = 3 s de arquivo; mais 1 s descendo de 3× a 1× = 2 s; depois 1 s por segundo.
    expect(frames(p, 'v', [2, 2.5, 3, 4, 5, 6])).toEqual([10, 11.5, 13, 15, 16, 17]);
    expect(sourceEnd(c)).toBeCloseTo(17, 3);
    expect(speedAt(c, 2.5)).toBeCloseTo(3, 2);
    expect(speedAt(c, 3.5)).toBeCloseTo(2, 2);
    expect(speedAt(c, 5.5)).toBeCloseTo(1, 2);
    // Ida e volta: o instante da linha do tempo de cada quadro.
    for (const t of [2, 2.3, 3.1, 3.9, 4.7, 6]) expect(toTimeline(c, toSource(c, t))).toBeCloseTo(t, 4);
    // O som não entorta: anda na média, e encontra a imagem no começo e no fim.
    expect(toSourceEven(c, 4)).toBeCloseTo(10 + 2 * (7 / 4), 3);
    expect(toSourceEven(c, 6)).toBeCloseTo(toSource(c, 6), 3);
    // Quem desenha (prévia parada e exportação) pede o quadro por aqui.
    expect(heldSourceTime(p, c, 3).src).toBeCloseTo(13, 3);
    // O que vem depois não anda: a curva não muda o tamanho do clipe.
    expect(clip(p, 't').start).toBe(6);
  });

  it('aparar e dividir não mudam o quadro que aparece em cada instante', () => {
    const p = apply(base(), ramp);
    const at = [2.6, 3.2, 4.4, 5.5];
    const before = frames(p, 'v', at);
    // Fim mais curto: os mesmos quadros.
    const shorter = apply(p, [{ op: 'trimClip', clipId: 'v', edge: 'end', delta: -0.4, ripple: false }]);
    expect(frames(shorter, 'v', at)).toEqual(before);
    expect(speedOf(clip(shorter))).toBeCloseTo((7 - 0.4) / 3.6, 3);
    // Começo aparado em 0,5 s: o vídeo fica no lugar e o conteúdo anda 0,5 s para trás.
    const later = apply(p, [{ op: 'trimClip', clipId: 'v', edge: 'start', delta: 0.5, ripple: false }]);
    expect(clip(later).in).toBeCloseTo(11.5, 3);
    expect(frames(later, 'v', at.map((t) => t - 0.5))).toEqual(before);
    // Dividido no meio da descida: cada pedaço mostra o mesmo de antes, com a média da parte dele.
    const cut = apply(p, [{ op: 'splitClip', clipId: 'v', at: 3.5, newId: 'v2' }]);
    expect(clip(cut, 'v2').in).toBeCloseTo(toSource(clip(p), 3.5), 3);
    expect(frames(cut, 'v', [2.6, 3.2])).toEqual(before.slice(0, 2));
    expect(frames(cut, 'v2', [4.4, 5.5])).toEqual(before.slice(2));
    expect(speedOf(clip(cut, 'v'))).toBeGreaterThan(2.5);
    expect(speedOf(clip(cut, 'v2'))).toBeLessThan(1.4);
    // Fim esticado: o que entra a mais anda na velocidade do último ponto (1×), até o fim do arquivo.
    expect(trimLimits(p, clip(p), 'end').max).toBeCloseTo(60 - 17, 2);
    const longer = apply(p, [{ op: 'trimClip', clipId: 'v', edge: 'end', delta: 1, ripple: false }]);
    expect(frames(longer, 'v', [...at, 7])).toEqual([...before, 18]);
  });

  it('mudar a velocidade do clipe sobe a curva inteira: a forma fica e a duração muda', () => {
    const p = apply(base(), ramp);
    const q = apply(p, [{ op: 'updateClip', clipId: 'v', set: { speed: 3.5 } }]);
    const c = clip(q);
    expect(c.duration).toBeCloseTo(2, 2);
    expect(speedOf(c)).toBeCloseTo(3.5, 2);
    // O mesmo trecho do arquivo, na metade do tempo: o que aparecia em 3 s da linha do tempo aparece em 2,5 s.
    expect(toSource(c, 2.5)).toBeCloseTo(13, 1);
    expect(sourceEnd(c)).toBeCloseTo(17, 1);
    expect(clip(q, 't').start).toBeCloseTo(4, 2);
  });

  it('se o arquivo acaba antes, a curva inteira freia para caber e o clipe nunca passa do fim', () => {
    // Só há 5 s de arquivo depois do começo do clipe; a curva pede 7.
    const p = apply(base(15), ramp);
    const c = clip(p);
    expect(sourceEnd(c)).toBeLessThanOrEqual(15);
    expect(sourceEnd(c)).toBeGreaterThan(14.99);
    expect(speedCurveFit(c)).toBeCloseTo(5 / 7, 2);
    expect(toSource(c, 6)).toBeLessThanOrEqual(15);
    // O clipe continua editável (a validação de sempre aceita).
    expect(() => applyOps(p, [{ op: 'updateClip', clipId: 'v', set: { muted: true } }])).not.toThrow();
  });

  it('tirar os pontos volta à velocidade igual (a média fica) e o projeto guardado abre igual', () => {
    const p = apply(base(), ramp);
    const again = parseProject(JSON.parse(JSON.stringify(p)));
    expect(frames(again, 'v', [2.5, 3, 4, 6])).toEqual(frames(p, 'v', [2.5, 3, 4, 6]));
    const flat = apply(p, [{ op: 'clearKeyframes', clipId: 'v', prop: 'speed' }]);
    expect(clip(flat).props.speed).toBeUndefined();
    expect(hasSpeedCurve(clip(flat))).toBe(false);
    expect(speedOf(clip(flat))).toBeCloseTo(1.75, 4);
    expect(frames(flat, 'v', [2, 4, 6])).toEqual([10, 13.5, 17]);
    // A velocidade parada é do clipe; o quadro parado não tem curva.
    expect(() => applyOps(p, [{ op: 'setProperty', clipId: 'v', prop: 'speed', value: 2 }])).toThrow(/updateClip/);
    const frozen = apply(base(), [{ op: 'freezeFrame', clipId: 'v', at: 3, duration: 1 }]);
    const f = frozen.clips.find((c) => c.kind === 'video' && c.freeze)!;
    expect(() => applyOps(frozen, [{ op: 'setKeyframe', clipId: f.id, prop: 'speed', t: 0, v: 2 }])).toThrow(/parado/);
  });

  it('a curva entra na chave do trecho renderizado e as prontas cabem em qualquer clipe', () => {
    const p = apply(base(), ramp);
    const other = apply(p, [{ op: 'setKeyframe', clipId: 'v', prop: 'speed', t: 3, v: 0.5, ease: 'linear' }]);
    expect(rangeKey(other, 2, 6)).not.toBe(rangeKey(p, 2, 6));
    for (const shape of SPEED_SHAPES) {
      const q = apply(base(), speedShapeOps(clip(base()), shape));
      const c = clip(q);
      expect(c.props.speed.keyframes).toHaveLength(shape.points.length);
      expect([c.start, c.duration]).toEqual([2, 4]);
      // Sempre para a frente.
      let last = -Infinity;
      for (let t = 2; t <= 6; t += 0.05) {
        const s = toSource(c, t);
        expect(s).toBeGreaterThan(last);
        last = s;
      }
      // Trocar por outra curva pronta não acumula pontos.
      expect(clip(apply(q, speedShapeOps(c, SPEED_SHAPES[0]))).props.speed.keyframes).toHaveLength(SPEED_SHAPES[0].points.length);
    }
  });
});
