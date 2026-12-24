import { describe, expect, it } from 'vitest';
import { ExportProbe, isProbeFrame, PROBE_EVERY, PROBE_FIRST } from '../src/core/exportProbe';

describe('quadros de amostra da exportação', () => {
  it('um quadro a cada tantos, nunca o primeiro', () => {
    expect(isProbeFrame(0)).toBe(false);
    expect(isProbeFrame(PROBE_FIRST)).toBe(true);
    expect(isProbeFrame(PROBE_FIRST + PROBE_EVERY)).toBe(true);
    expect(Array.from({ length: 240 }, (_, f) => f).filter(isProbeFrame)).toHaveLength(10);
  });

  it('soma o tempo de cada tipo depois de esperar a placa, e o registro sai do mais pesado para o mais leve', () => {
    let clock = 0;
    let flushes = 0;
    const probe = new ExportProbe(() => clock);
    expect(probe.report()).toBeNull();
    for (let frame = 0; frame < 2; frame++) {
      const mark = probe.frame(() => {
        // A espera da placa conta para quem pediu o desenho.
        clock += 1;
        flushes++;
      });
      clock += 2;
      mark('preparo', 0);
      clock += 9;
      mark('video');
      clock += 99;
      mark('cena 3D com rastro', 320);
      clock += 4;
      mark('title');
      clock += 4;
      mark('title');
      // Entre um quadro de amostra e outro passa tempo que não é de ninguém.
      clock += 1000;
    }
    expect(flushes).toBe(10);
    expect(probe.report()).toEqual({
      quadros: 2,
      porTipo: [
        { tipo: 'cena 3D com rastro', ms: 100, porQuadro: 1, desenhos: 320 },
        { tipo: 'video', ms: 10, porQuadro: 1, desenhos: 1 },
        { tipo: 'title', ms: 10, porQuadro: 2, desenhos: 2 },
        { tipo: 'preparo', ms: 3, porQuadro: 1, desenhos: 0 },
      ],
    });
  });
});
