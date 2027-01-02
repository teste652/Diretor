import { describe, expect, it } from 'vitest';
import { isHiccup, isLimit, lightVideo, phoneLabel, phoneMessage, readAnswers } from '../src/core/phoneAsk';
import type { PhoneRequest } from '../src/shared/phone';

const r: PhoneRequest = { id: 'aaaa', at: 1, project: 'bbbb', kind: 'edit', version: 2, marks: [{ n: 1, at: 4.25, text: 'zoom' }, { n: 2, at: 65, text: 'tira o texto' }], general: 'mais rápido', style: 'Calmo' };

describe('o pedido do celular para a IA', () => {
  it('leva cada marcação com o tempo e a etiqueta, e avisa se a versão é outra', () => {
    const m = phoneMessage(r, 3);
    expect(m).toContain('1. Em 0:04 (4.25 s), "Celular 1": zoom');
    expect(m).toContain('2. Em 1:05 (65.00 s), "Celular 2": tira o texto');
    expect(m).toContain('olhando a versão 2, e o projeto agora está na 3');
    expect(phoneMessage(r, 2)).not.toContain('olhando a versão');
    // Música pedida numa marca: o link de quem pediu, ou uma que ela tem direito de usar.
    expect(m).toContain('add_sound (link)');
    expect(phoneLabel(r)).toBe('2 marcações e pedido geral');
    expect(phoneLabel({ ...r, marks: undefined, general: undefined })).toBe('estilo Calmo');
  });

  it('num projeto novo, conta se há material ou se é do zero', () => {
    const fresh: PhoneRequest = { id: 'aaaa', at: 1, project: 'bbbb', kind: 'edit', general: 'um curto', fresh: true };
    expect(phoneMessage({ ...fresh, files: [{ file: 'f1.mp4', name: 'a.mp4' }] }, 1)).toContain('já está na linha do tempo');
    expect(phoneMessage(fresh, 1)).toContain('está vazio');
    expect(phoneLabel(fresh)).toBe('Primeira edição');
    expect(phoneMessage(r, 2)).not.toContain('O projeto é novo');
  });

  it('lê uma resposta por marcação, e a última de cada número vale', () => {
    const t = ['Vou começar.', '1: Zoom de 1,0 para 1,2', '**2**: NÃO DEU: o texto faz parte do vídeo gravado', 'Conferi: 3 quadros.', '- 1. Zoom de 1,0 para 1,3', '7: nada a ver', '**Geral:** Cortei as pausas'].join('\n');
    expect(readAnswers(t, r)).toEqual([
      { n: 1, ok: true, text: 'Zoom de 1,0 para 1,3' },
      { n: 2, ok: false, text: 'o texto faz parte do vídeo gravado' },
      { n: 0, ok: true, text: 'Cortei as pausas' },
    ]);
    expect(readAnswers('Fiz tudo.', r)).toEqual([]);
  });

  it('separa o uso esgotado de um tropeço da internet', () => {
    for (const t of ["You've hit your session limit · resets 3pm", 'Claude AI usage limit reached|1799999', "You've hit your weekly limit", '5-hour limit reached ∙ resets 3pm']) expect([t, isLimit(t)]).toEqual([t, true]);
    for (const t of ['API Error: 529 Overloaded', 'fetch failed']) expect([isLimit(t), isHiccup(t)]).toEqual([false, true]);
    expect([isLimit('Not logged in'), isHiccup('Not logged in')]).toEqual([false, false]);
  });

  it('o vídeo leve cabe num envio só', () => {
    const v = { width: 1080, height: 1920, fps: 60 };
    expect(lightVideo(v, 60)).toEqual({ width: 540, height: 960, fps: 30, videoBitrate: 1_500_000, audioBitrate: 96_000, gop: 15 });
    for (const s of [60, 600, 1800, 2400]) {
      const l = lightVideo(v, s)!;
      expect(((l.videoBitrate + l.audioBitrate) * s) / 8).toBeLessThan(86_000_000);
    }
    expect(lightVideo({ width: 320, height: 240, fps: 24 }, 10)).toMatchObject({ width: 320, height: 240, fps: 24 });
    expect(lightVideo(v, 2 * 3600)).toBeNull();
  });
});
