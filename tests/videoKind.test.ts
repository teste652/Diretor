import { describe, expect, it } from 'vitest';
import { createProject, parseProject, PROJECT_FORMATS, videoKind } from '../src/core/model';
import { applyOps } from '../src/core/operations';

const make = (id: string) => createProject('t', PROJECT_FORMATS.find((f) => f.id === id)!);

describe('vídeo curto ou longo', () => {
  it('sem escolha (projeto antigo), vale o formato', () => {
    expect(PROJECT_FORMATS.map((f) => [f.id, videoKind(make(f.id))])).toEqual([['16x9', 'longo'], ['9x16', 'curto'], ['4x3', 'curto'], ['1x1', 'curto'], ['4x5', 'curto']]);
    expect(videoKind(createProject())).toBe('longo');
  });
  it('a escolha vale mais que o formato e fica no arquivo', () => {
    const p = applyOps(make('9x16'), [{ op: 'setVideoKind', kind: 'longo' }]).project;
    expect(videoKind(parseProject(JSON.parse(JSON.stringify(p))))).toBe('longo');
    expect(parseProject({ ...JSON.parse(JSON.stringify(p)), videoKind: 'outro' }).videoKind).toBeUndefined();
  });
  it('de deitado para em pé, o longo vira curto; entre formatos em pé, a escolha fica', () => {
    const longo = { ...make('16x9'), videoKind: 'longo' as const };
    expect(videoKind(applyOps(longo, [{ op: 'setFormat', width: 1080, height: 1920 }]).project)).toBe('curto');
    const emPe = { ...make('9x16'), videoKind: 'longo' as const };
    expect(videoKind(applyOps(emPe, [{ op: 'setFormat', width: 1080, height: 1350 }]).project)).toBe('longo');
  });
});
