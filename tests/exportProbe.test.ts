import { describe, expect, it } from 'vitest';
import { ExportProbe, firstInFrame, isProbeFrame, PROBE_EVERY, PROBE_FIRST, span } from '../src/core/exportProbe';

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
        { tipo: 'cena 3D com rastro', ms: 100, placa: 1, porQuadro: 1, desenhos: 320 },
        { tipo: 'video', ms: 10, placa: 1, porQuadro: 1, desenhos: 1 },
        { tipo: 'title', ms: 10, placa: 2, porQuadro: 2, desenhos: 2 },
        { tipo: 'preparo', ms: 3, placa: 1, porQuadro: 1, desenhos: 0 },
      ],
      partes: [],
    });
  });

  it('as partes marcadas só são medidas dentro de um quadro de amostra, com o tempo do processador, as vezes e o tamanho', () => {
    let clock = 0;
    const probe = new ExportProbe(() => clock);
    const work = (ms: number) => () => {
      clock += ms;
      return ms;
    };
    // Fora da amostra: só roda, e toda chave é a primeira.
    expect(span('pintar máscara', work(50), 1000)).toBe(50);
    expect(firstInFrame('a')).toBe(true);
    expect(firstInFrame('a')).toBe(true);
    for (let frame = 0; frame < 2; frame++) {
      const got = probe.sample(
        () => (clock += 1),
        (mark) => {
          span('pintar máscara', work(30), 200_000);
          // Uma parte dentro da outra: cada uma conta o seu tempo inteiro.
          span('molde', () => span('getImageData', work(8)));
          mark('title com máscara');
          // A mesma chave duas vezes no quadro: a segunda é trabalho repetido.
          expect(firstInFrame('molde|v1')).toBe(true);
          expect(firstInFrame('molde|v1')).toBe(false);
          span('pintar máscara', work(10), 100_000);
          mark('title com máscara');
          return 'pronto';
        },
      );
      expect(got).toBe('pronto');
      probe.read(40 + frame * 4);
      clock += 500;
    }
    // Um erro no desenho não deixa a amostra ligada.
    expect(() => probe.sample(() => undefined, () => span('quebrou', () => {
      throw new Error('x');
    }))).toThrow('x');
    expect(span('pintar máscara', work(5))).toBe(5);
    const r = probe.report()!;
    expect(r.quadros).toBe(3);
    expect(r.leitura).toBe(42);
    expect(r.porTipo).toEqual([{ tipo: 'title com máscara', ms: 33.3, placa: 1.3, porQuadro: 1.3, desenhos: 1.3 }]);
    expect(r.partes).toEqual([
      { nome: 'pintar máscara', ms: 26.7, vezes: 1.3, milPx: 150 },
      // Empate: a de dentro termina primeiro.
      { nome: 'getImageData', ms: 5.3, vezes: 0.7 },
      { nome: 'molde', ms: 5.3, vezes: 0.7 },
      { nome: 'quebrou', ms: 0, vezes: 0.3 },
    ]);
  });
  it('com o instante do quadro, diz também o que pesa em cada segundo do vídeo (só o que passa de 2 ms)', () => {
    let clock = 0;
    const probe = new ExportProbe(() => clock);
    const draw = (t: number, kinds: [string, number][]) =>
      probe.sample(
        () => undefined,
        (mark) => {
          for (const [kind, ms] of kinds) {
            clock += ms;
            mark(kind);
          }
        },
        t,
      );
    draw(0.1, [['video', 10], ['title', 1]]);
    draw(0.5, [['video', 20], ['title', 2], ['cena 3D', 40]]);
    draw(2.99999999999, [['title com recorte', 80], ['video', 6]]);
    // Sem o instante: entra na conta geral, não na de um segundo.
    probe.sample(() => undefined, (mark) => {
      clock += 7;
      mark('video');
    });
    const r = probe.report()!;
    expect(r.quadros).toBe(4);
    expect(r.porSegundo).toEqual([
      { s: 0, tipos: { 'cena 3D': 20, video: 15, title: 2 } },
      { s: 3, tipos: { 'title com recorte': 80, video: 6 } },
    ]);
    expect(Object.keys(r.porSegundo![0].tipos)).toEqual(['cena 3D', 'video', 'title']);
  });
});
