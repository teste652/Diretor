// Aba Camadas: o projeto guarda o que cada etapa da IA criou ou mudou, e a lista monta os grupos por etapa.
import { describe, expect, it } from 'vitest';
import { parseProject } from '../src/core/model';
import { applyOps } from '../src/core/operations';
import { EditorSession } from '../src/core/session';
import { aiStepClipIds, layerFeatures, layerGroups, recordAiStep, timeToShow } from '../src/core/layers';
import { cursorAnchoredScroll, wheelZoomFactor } from '../src/renderer/pinchZoom';
import { base, clip } from './fixtures';

function session(autoApply: boolean): EditorSession {
  const s = new EditorSession(base());
  s.updateSettings({ autoApply });
  return s;
}

const TV_STEPS = [
  {
    label: 'Chiado na tela',
    ops: [
      { op: 'addClip', clip: { kind: 'shape', id: 'chiado', start: 1, duration: 4, shape: { type: 'rect', width: 400, height: 300, radius: 0, color: '#888888' } } },
      { op: 'setMask', clipId: 'chiado', template: 'rounded' },
    ],
  },
  { label: 'Texto piscando', ops: [{ op: 'animate', clipId: 't1', preset: 'fadeIn' }] },
] as const;

describe('etapas da IA gravadas no projeto', () => {
  it('aplicar direto grava cada etapa com os clipes que ela criou ou mudou; Ctrl+Z tira junto', () => {
    const s = session(true);
    const r = s.propose({ baseRevision: s.project.revision, title: 'Televisão', steps: TV_STEPS as never });
    if (!r.ok) throw new Error(r.message);
    const recs = s.project.aiSteps!;
    expect(recs.map((x) => x.label)).toEqual(['Chiado na tela', 'Texto piscando']);
    expect(recs[0].clipIds).toEqual(['chiado']);
    expect(recs[1].clipIds).toEqual(['t1']);
    expect(recs.every((x) => x.title === 'Televisão' && x.proposalId === r.proposal.id)).toBe(true);
    expect(s.undo()).toBe(true);
    expect(s.project.aiSteps!.map((x) => x.label)).toEqual(['Chiado na tela']);
    expect(s.undo()).toBe(true);
    expect(s.project.aiSteps).toBeUndefined();
  });

  it('com rascunho, só grava ao aceitar; descartar não grava', () => {
    const s = session(false);
    const r = s.propose({ baseRevision: s.project.revision, title: 'Televisão', steps: TV_STEPS as never });
    if (!r.ok) throw new Error(r.message);
    expect(s.project.aiSteps).toBeUndefined();
    expect(s.acceptStep()).toBe(true);
    expect(s.project.aiSteps!.map((x) => x.label)).toEqual(['Chiado na tela']);
    expect(s.discardStep()).toBe(true);
    expect(s.project.aiSteps!.map((x) => x.label)).toEqual(['Chiado na tela']);
  });

  it('o que a pessoa faz à mão não grava etapa da IA', () => {
    const s = session(false);
    s.dispatch([{ op: 'setProperty', clipId: 't1', prop: 'opacity', value: 0.5 }]);
    expect(s.project.aiSteps).toBeUndefined();
  });

  it('vai para o arquivo e volta; etapa sem clipe que ainda existe some ao abrir', () => {
    const p = base();
    recordAiStep(p, { id: 's1', proposalId: 'p1', title: 'Pedido', label: 'Etapa 1', at: 10 }, [{ op: 'setProperty', clipId: 't1', prop: 'opacity', value: 0.5 }]);
    recordAiStep(p, { id: 's2', proposalId: 'p1', title: 'Pedido', label: 'Etapa 2', at: 20 }, [{ op: 'setProperty', clipId: 'c1', prop: 'opacity', value: 0.5 }]);
    const json = JSON.parse(JSON.stringify(p));
    expect(parseProject(json).aiSteps!.map((x) => x.label)).toEqual(['Etapa 1', 'Etapa 2']);
    json.clips = json.clips.filter((c: { id: string }) => c.id !== 'c1');
    expect(parseProject(json).aiSteps!.map((x) => x.label)).toEqual(['Etapa 1']);
    json.aiSteps = 'quebrado';
    expect(parseProject(json).aiSteps).toBeUndefined();
  });

  it('mover clipes junto (corte com ripple) não conta como mexido pela IA', () => {
    expect(aiStepClipIds([{ op: 'shiftClips', clipIds: ['v2'], delta: -1 } as never, { op: 'setProperty', clipId: 't1', prop: 'opacity', value: 0.5 }])).toEqual(['t1']);
    const p = base();
    recordAiStep(p, { id: 's1', proposalId: 'p1', title: '', label: 'Só move', at: 1 }, [{ op: 'shiftClips', clipIds: ['v2'], delta: -1 } as never]);
    expect(p.aiSteps).toBeUndefined();
  });
});

describe('grupos da aba Camadas', () => {
  it('sem IA: todas as camadas, de cima para baixo como na linha do tempo', () => {
    const g = layerGroups(base());
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ kind: 'rest', label: 'Camadas do projeto' });
    // Legendas e texto ficam acima do vídeo; no mesmo lugar, pelo começo.
    expect(g[0].clipIds).toEqual(['c1', 't1', 'v1', 'v2']);
  });

  it('rascunho, depois o pedido mais novo (etapas em ordem), depois o resto', () => {
    const p = base();
    const set = (clipId: string) => [{ op: 'setProperty' as const, clipId, prop: 'opacity', value: 0.5 }];
    recordAiStep(p, { id: 'a1', proposalId: 'velho', title: 'Velho', label: 'Antigo', at: 1 }, set('v1'));
    recordAiStep(p, { id: 'b1', proposalId: 'novo', title: 'Novo', label: 'Primeira', at: 5 }, set('t1'));
    recordAiStep(p, { id: 'b2', proposalId: 'novo', title: 'Novo', label: 'Segunda', at: 6 }, set('v1'));
    const g = layerGroups(p, { clipIds: new Set(['c1']), label: 'Rascunho: Legenda' });
    expect(g.map((x) => [x.kind, x.label, x.clipIds])).toEqual([
      ['draft', 'Rascunho: Legenda', ['c1']],
      ['ai', 'Primeira', ['t1']],
      ['ai', 'Segunda', ['v1']],
      ['ai', 'Antigo', ['v1']],
      ['rest', 'Outras camadas', ['v2']],
    ]);
  });

  it('clipe apagado depois sai da lista, e a etapa que fica vazia some', () => {
    const p = base();
    recordAiStep(p, { id: 'a1', proposalId: 'x', title: '', label: 'Título', at: 1 }, [{ op: 'setProperty', clipId: 't1', prop: 'opacity', value: 0.5 }]);
    const after = applyOps(p, [{ op: 'removeClip', clipId: 't1' }]).project;
    expect(layerGroups(after).map((x) => x.kind)).toEqual(['rest']);
  });

  it('atalhos: máscara, pontos de animação e 3D', () => {
    const p = applyOps(base(), [
      { op: 'setMask', clipId: 'v1', template: 'rounded' },
      { op: 'setKeyframe', clipId: 't1', prop: 'opacity', t: 0, v: 0 },
      { op: 'setKeyframe', clipId: 't1', prop: 'opacity', t: 1, v: 1 },
      { op: 'updateClip', clipId: 'v2', set: { threeD: true } },
    ]).project;
    expect(layerFeatures(clip(p, 'v1'))).toEqual({ mask: true, matte: false, keyframes: 0, threeD: false });
    expect(layerFeatures(clip(p, 't1'))).toEqual({ mask: false, matte: false, keyframes: 2, threeD: false });
    // Recorte por outra camada (o campo matte do clipe).
    expect(layerFeatures({ ...clip(p, 'v1'), matte: { clipId: 't1' } } as never).matte).toBe(true);
    expect(layerFeatures(clip(p, 'v2')).threeD).toBe(true);
    expect(layerFeatures(clip(p, 'c1')).mask).toBe(false);
  });

  it('a agulha fica onde está se a camada aparece ali; senão vai um pouco depois do começo', () => {
    const t1 = clip(base(), 't1'); // [0, 3)
    expect(timeToShow(t1, 2, 30)).toBe(2);
    expect(timeToShow(t1, 5, 30)).toBe(0.5);
    const c1 = clip(base(), 'c1'); // [0; 1,2)
    expect(timeToShow(c1, 4, 30)).toBeCloseTo(0.4, 6);
  });
});

describe('zoom pela pinça', () => {
  it('abrir os dedos aproxima, fechar afasta; um passo da roda vale o + e o −', () => {
    expect(wheelZoomFactor(-5)).toBeGreaterThan(1);
    expect(wheelZoomFactor(5)).toBeLessThan(1);
    expect(wheelZoomFactor(-5) * wheelZoomFactor(5)).toBeCloseTo(1, 9);
    expect(wheelZoomFactor(-100)).toBe(1.5);
    expect(wheelZoomFactor(100)).toBeCloseTo(1 / 1.5, 9);
    // Roda contada em linhas (deltaMode 1): também um passo.
    expect(wheelZoomFactor(3, 1)).toBeCloseTo(1 / 1.5, 9);
  });

  it('o tempo debaixo do cursor fica parado', () => {
    // 100 px/s, rolagem 300, cursor a 200 px: 5 s debaixo dele. A 200 px/s, 5 s ficam em 1000 px: rolagem 800.
    expect(cursorAnchoredScroll(300, 200, 100, 200)).toBe(800);
    expect(cursorAnchoredScroll(0, 50, 100, 50)).toBe(0);
  });
});
