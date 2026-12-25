import { describe, expect, it } from 'vitest';
import { type PreviewFacts, previewStatus } from '../src/core/previewStatus';

const prep = { total: 0, done: 0, waitingProxy: 0, given: 0, running: false, held: false, progress: 0 };
const facts = (x: Partial<PreviewFacts> = {}): PreviewFacts => ({ playing: false, shown: null, target: 60, waiting: false, fromCache: false, heavy: null, proxies: 0, proxyProgress: 0, proxyHere: false, exporting: null, prep, auto: true, ...x });
const text = (x: Partial<PreviewFacts>) => previewStatus(facts(x)).text;

describe('a frase embaixo da prévia', () => {
  it('tocando lisa: diz que está lisa, e se veio de um trecho pronto', () => {
    expect(previewStatus(facts({ playing: true, shown: 59 }))).toMatchObject({ tone: 'good', text: 'Lisa' });
    expect(text({ playing: true, shown: 60, fromCache: true })).toBe('Lisa (trecho pronto)');
    expect(text({ playing: true })).toBe('Medindo…');
  });

  it('travando: diz o motivo que mais pesa', () => {
    const slow = { playing: true, shown: 20 };
    expect(text({ ...slow, exporting: 0.42, proxyHere: true, heavy: ['2 vídeos ao mesmo tempo'] })).toBe('Exportando 42%');
    expect(text({ ...slow, proxyHere: true, proxyProgress: 0.37, heavy: ['transição'] })).toBe('Cópia leve sendo feita 37%');
    expect(previewStatus(facts({ ...slow, heavy: ['3 camadas 3D', 'transição'] }))).toMatchObject({ tone: 'bad', text: 'Pesado: 3 camadas 3D' });
    expect(text({ ...slow, waiting: true })).toBe('Abrindo o vídeo');
    expect(text(slow)).toBe('Computador ocupado');
    expect(previewStatus(facts({ playing: true, shown: 45 })).tone).toBe('warn');
  });

  it('parada: o andamento do preparo, a cópia leve e o que ficou sem preparar', () => {
    expect(text({ prep: { ...prep, total: 5, done: 1, running: true } })).toBe('Preparando 2 de 5');
    expect(text({ prep: { ...prep, total: 5, done: 1, running: true, held: true } })).toBe('Vai preparar 4 trechos');
    expect(text({ prep: { ...prep, total: 2, waitingProxy: 2 }, proxies: 1, proxyProgress: 0.1 })).toBe('Cópia leve 10%');
    expect(text({ prep: { ...prep, total: 3, done: 3 } })).toBe('Prévia pronta');
    // Falta só o rastro: já dá para tocar tudo.
    expect(text({ prep: { ...prep, total: 3, done: 3, polishing: 2 } })).toBe('Prévia pronta');
    expect(text({ prep: { ...prep, total: 3, done: 1, given: 2 } })).toBe('2 trechos sem preparar');
    expect(text({ prep: { ...prep, total: 3 }, auto: false })).toBe('Preparo desligado');
    expect(text({})).toBe('');
  });
});
