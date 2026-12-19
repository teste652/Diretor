import { describe, expect, it } from 'vitest';
import { compactClip } from '../src/core/api';
import { BLEND_MODES, findClip, parseProject, type TitleClip, type VideoClip } from '../src/core/model';
import { describeOp } from '../src/core/operations';
import { blendOp, needsCanvasFrame } from '../src/core/render';
import { rangeKey } from '../src/core/renderCache';
import { base, fails, run } from './fixtures';

describe('modo de mistura (blend)', () => {
  it('os seis modos com nomes em português e a operação do canvas', () => {
    expect(BLEND_MODES.map((b) => [b.id, b.label, b.op])).toEqual([
      ['normal', 'Normal', 'source-over'],
      ['screen', 'Clarear', 'screen'],
      ['add', 'Somar', 'lighter'],
      ['overlay', 'Sobrepor', 'overlay'],
      ['softLight', 'Luz suave', 'soft-light'],
      ['multiply', 'Multiplicar', 'multiply'],
    ]);
  });

  it('updateClip e addClip põem e tiram; o projeto salvo guarda; normal não grava nada', () => {
    let p = run(base(), [{ op: 'updateClip', clipId: 'v1', set: { blend: 'screen' } }]);
    expect((findClip(p, 'v1') as VideoClip).blend).toBe('screen');
    expect(blendOp(findClip(p, 'v1')!)).toBe('screen');
    expect(needsCanvasFrame(p, 1)).toBe(true);
    expect(compactClip(findClip(p, 'v1')!, true, p)).toMatchObject({ blend: 'screen' });
    const again = parseProject(JSON.parse(JSON.stringify(p)));
    expect((findClip(again, 'v1') as VideoClip).blend).toBe('screen');
    const k1 = rangeKey(p, 0, 3);
    p = run(p, [{ op: 'updateClip', clipId: 'v1', set: { blend: 'normal' } }]);
    expect((findClip(p, 'v1') as VideoClip).blend).toBeUndefined();
    expect(needsCanvasFrame(p, 1)).toBe(false);
    expect(rangeKey(p, 0, 3)).not.toBe(k1);
    p = run(p, [{ op: 'addClip', clip: { kind: 'title', id: 'luz', text: 'LUZ', start: 0, duration: 2, blend: 'add' } }]);
    expect((findClip(p, 'luz') as TitleClip).blend).toBe('add');
    p = run(p, [{ op: 'updateClip', clipId: 'luz', set: { blend: null } }]);
    expect((findClip(p, 'luz') as TitleClip).blend).toBeUndefined();
    expect(describeOp({ op: 'updateClip', clipId: 'v1', set: { blend: 'multiply' } })).toBe('Mistura: Multiplicar');
  });

  it('recusas: modo desconhecido e legenda', () => {
    expect(fails(base(), [{ op: 'updateClip', clipId: 'v1', set: { blend: 'difference' as never } }])).toMatch(/screen \(Clarear\)/);
    expect(fails(base(), [{ op: 'updateClip', clipId: 'c1', set: { blend: 'screen' } }])).toMatch(/vídeo, título, imagem e forma/);
  });
});
