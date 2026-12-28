import { describe, expect, it } from 'vitest';
import '../src/core/render';
import { createProject, parseProject, type Project, type TitleClip } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { textInk } from '../src/core/textWidth';

const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const set = (s: object): Op => ({ op: 'updateClip', clipId: 't', set: s });
const make = (style: object = {}): Project => {
  const p = createProject();
  p.settings = { width: 1080, height: 1920, fps: 30 };
  return run(p, [{ op: 'addClip', clip: { kind: 'title', id: 't', text: 'ROMA', start: 0, duration: 3, style: { fontFamily: 'Anton', ...style } } }]);
};
const t = (p: Project) => p.clips.find((c) => c.id === 't') as TitleClip;
const wide = (p: Project) => textInk(p, t(p)).w * (t(p).props.stretchX?.value ?? 1);
const high = (p: Project) => textInk(p, t(p)).cap * (t(p).props.stretchY?.value ?? 1);

describe('Ajustar ao espaço', () => {
  it('trocar ROMA por SANTORINI mantém a largura e a altura', () => {
    const p = make({ fit: { w: 90, h: 420 } });
    expect(wide(p)).toBeCloseTo(972, 0);
    expect(high(p)).toBeCloseTo(420, 0);
    expect(t(p).style.fontSize).toBeGreaterThan(400);
    const q = run(p, [set({ text: 'SANTORINI' })]);
    expect(wide(q)).toBeCloseTo(972, 0);
    expect(high(q)).toBeCloseTo(420, 0);
    expect(t(q).style.fontSize).toBeLessThan(t(p).style.fontSize);
    // Guardar e abrir não muda nada; aceitar uma proposta (as operações aplicadas de novo) também não.
    expect(t(parseProject(JSON.parse(JSON.stringify(q))))).toEqual(t(q));
    const { project, applied } = applyOps(p, [set({ text: 'SANTORINI' })]);
    expect(t(run(p, applied))).toEqual(t(project));
  });
  it('espaço entre letras, linhas e esticada na largura entram na conta', () => {
    const p = run(make(), [{ op: 'setProperty', clipId: 't', prop: 'stretchX', value: 1.5 }, set({ text: 'BOA\nVIAGEM', style: { letterSpacing: 20, fit: { w: 800, px: true, h: 700 } } })]);
    expect(wide(p)).toBeCloseTo(800, 0);
    const c = t(p);
    expect((textInk(p, c).cap + c.style.fontSize * (c.style.lineHeight ?? 1.2)) * c.props.stretchY.value).toBeCloseTo(700, 0);
  });
  it('mexer na letra desliga; tirar a altura desestica; "não refazer" deixa como está', () => {
    const p = make({ fit: { w: 90, h: 420 } });
    const byHand = t(run(p, [set({ style: { fontSize: 200 } })]));
    expect([byHand.style.fontSize, byHand.style.fit]).toEqual([200, undefined]);
    const flat = run(p, [set({ style: { fit: { h: null } } })]);
    expect([t(flat).props.stretchY.value, wide(flat) > 960]).toEqual([1, true]);
    const once = run(p, [set({ style: { fit: { once: true } } }), set({ text: 'SANTORINI' })]);
    expect(t(once).style.fontSize).toBe(t(p).style.fontSize);
  });
  it('outro formato: segue a largura do quadro novo', () => {
    const q = run(make({ fit: { w: 90 } }), [{ op: 'setFormat', width: 1920, height: 1080 }]);
    expect(wide(q)).toBeCloseTo(1728, 0);
  });
  it('recusa o que não vale; sem o ajuste, nada muda', () => {
    expect(() => run(make(), [set({ style: { fit: { w: 0 } } })])).toThrow(/style.fit.w vai de/);
    expect(() => run(make(), [set({ style: { fontSize: 1300 } })])).toThrow(/6 a 1200/);
    expect(t(run(make({ fontSize: 100 }), [set({ text: 'SANTORINI' })])).style.fontSize).toBe(100);
  });
});
