import { describe, expect, it } from 'vitest';
import { createProject } from '../src/core/model';
import { applyOps } from '../src/core/operations';
import { draftTime, fmtTime, nearestFrameTime, parseClock, playback, session, setCompare } from '../src/renderer/store';

describe('Antes/Depois e o inspetor', () => {
  it('no Antes, o tempo da agulha volta para o rascunho', () => {
    // O "aplicar direto" (padrão da interface) aceitaria o rascunho na hora: este teste é do modo rascunho.
    session.updateSettings({ autoApply: false });
    session.load(
      applyOps(createProject(), [
        { op: 'addMedia', media: { id: 'm1', path: 'C:/v/a.mp4', name: 'a.mp4', duration: 60, width: 1280, height: 720, hasAudio: true } },
        { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1' } },
      ]).project,
      null,
    );
    const r = session.propose({ baseRevision: session.project.revision, title: 'Corte', steps: [{ label: 'Corte', ops: [{ op: 'removeRanges', ranges: [[1, 2]] }] }] });
    expect(r.ok).toBe(true);
    // 3 s do rascunho é 4 s do projeto gravado (o rascunho tira [1, 2]).
    playback.seek(3);
    setCompare(true);
    expect(playback.get().time).toBeCloseTo(4, 6);
    expect(draftTime(4)).toBeCloseTo(3, 6);
    setCompare(false);
    expect(draftTime(3)).toBe(3);
  });
});

describe('tempo da agulha', () => {
  it('arredonda os centésimos: cada quadro a 60 fps tem um tempo próprio que dá para digitar', () => {
    // Quadro 508 a 60 fps = 8,4667 s: antes aparecia 8,46 (cortado) e "8,47" não era achável.
    expect(fmtTime(508 / 60, 60)).toBe('0:08.47');
    expect(fmtTime(509 / 60, 60)).toBe('0:08.48');
    expect(fmtTime(1, 30)).toBe('0:01.00');
    expect(fmtTime(59.999, 60)).toBe('1:00.00');
    const seen = new Set(Array.from({ length: 600 }, (_, f) => fmtTime(f / 60, 60)));
    expect(seen.size).toBe(600);
  });
  it('lê o tempo digitado e vai ao quadro mais perto', () => {
    expect(parseClock('8,47')).toBeCloseTo(8.47, 6);
    expect(parseClock('0:08.47')).toBeCloseTo(8.47, 6);
    expect(parseClock('1:02,5')).toBeCloseTo(62.5, 6);
    expect(parseClock('8,47 s')).toBeCloseTo(8.47, 6);
    expect(parseClock('abc')).toBeNull();
    expect(Math.round(nearestFrameTime(8.47, 60, 20) * 60)).toBe(508);
    expect(Math.round(nearestFrameTime(8.465, 60, 20) * 60)).toBe(508);
    // Depois do fim: o último quadro.
    expect(Math.round(nearestFrameTime(99, 60, 20) * 60)).toBe(1199);
  });
});
