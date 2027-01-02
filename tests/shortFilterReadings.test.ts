import { describe, expect, it } from 'vitest';
import v034 from '../src/core/shortFilter/filtro-videos-curtos-0.3.4.json';
import { answerQuestion, buildEvaluation, type Evaluation, evaluationJson, type FilterSpec, type MeasuredFacts, parseAnswer, parseEvaluation, parseFilterSpec, preJudge, readingsLines, reportText } from '../src/core/shortFilter';
import { agreedNote, combineReadings } from '../src/core/shortFilterReadings';

const parsed = (raw: unknown): FilterSpec => {
  const r = parseFilterSpec(raw);
  if ('errors' in r) throw new Error(r.errors.join(' '));
  return r.spec;
};
const s34 = parsed(v034);

/** Um edit sem fala: o logo termina de acender aos 1,5s e a primeira cena entra aos 4,38s. */
const facts = (patch: Partial<MeasuredFacts> = {}): MeasuredFacts => ({
  origem: 'midia',
  duracao_s: 20,
  largura: 1080,
  altura: 1920,
  quadros_inicio_s: [0, 0.5, 1, 1.5, 2, 3, 4, 4.5, 5, 6],
  quadros_resto_s: [10, 14, 19, 19.5, 19.9],
  textos: null,
  fala: [],
  fala_obs: '',
  mudancas: [
    { s: 1.5, tipo: 'movimento', duracao_s: 0.4, area: [30, 30, 40, 40], quadros: true },
    { s: 4.38, tipo: 'corte', duracao_s: 0, quadros: true },
  ],
  cortes: [{ s: 4.38, tipo: 'corte', duracao_s: 0 }],
  inicio: { escuro_ate_s: 0, parado_ate_s: 0.1 },
  fim: { ultima_mudanca_s: 19.8, escuro_desde_s: null },
  batida: null,
  cobertos: null,
  publico: 'fãs de GTA',
  objetivo: 'Crescer audiência',
  formato_pretendido: '',
  ...patch,
});
type Over = Record<string, { nota?: string; motivo?: string }>;
const logo = (sim: boolean) => ({ segundo: 1.5, o_que_aparece: 'O logo termina de acender.', mostra_o_que_o_hook_promete: sim ? 'sim' : 'não' });
const scene = { segundo: 4.38, o_que_aparece: 'Céu com um jato: a primeira cena do jogo.', mostra_o_que_o_hook_promete: 'sim' };
/** Uma leitura da IA, feita pelo caminho de verdade: resposta, conferência, notas calculadas e veredito. */
const reading = (spec: FilterSpec, id: string, proof: Record<string, unknown>, over: Over = {}, m = facts(), resumo = `Resumo da leitura ${id}.`): Evaluation => {
  const text = JSON.stringify({
    formato: 'aposta',
    formato_confianca: 'média',
    suposicoes: '',
    fatos: { fim_da_frase_do_hook_s: 1.5, texto_inicial: 'VI', ...proof },
    textos_lidos: [],
    blocos: [{ bloco: 'hook', inicio_s: 0, fim_s: 1.5 }],
    criterios: spec.criterios.filter((c) => !['P1', 'P2'].includes(c.codigo)).map((c) => ({ codigo: c.codigo, nota: 'passou', segundo: c.segundo_obrigatorio ? 2 : null, motivo: `Passou na leitura ${id}.`, ...over[c.codigo] })),
    resumo,
    correcoes: [{ prioridade: 1, bloco: 'hook', o_que_fazer: `Correção da leitura ${id}.`, origem_s: null, destino_s: null }],
    limites: [],
  });
  const r = parseAnswer(spec, text, m, preJudge(spec, m));
  if (!('reading' in r)) throw new Error(r.error);
  return buildEvaluation(spec, { id: `ava_leitura${id}`, at: Number(id), title: 'GTA', facts: m, reading: r.reading, by: null, prints: [{ s: 0, img: `data:image/jpeg;base64,${id}` }] });
};
const ok = (r: ReturnType<typeof combineReadings>): Evaluation => {
  if ('error' in r) throw new Error(r.error);
  return r;
};
const note = (e: Evaluation, code: string) => e.criterios.find((c) => c.codigo === code)!;
const visual = (candidatas: unknown[], s: number) => ({ hook_tipo: 'so_visual', candidatas, primeira_prova_s: s, primeira_prova_tipo: 'imagem' });

describe('a nota que vale entre as leituras', () => {
  it('é a que mais da metade deu', () => {
    expect(agreedNote(['faltou', 'passou', 'faltou'])).toBe('faltou');
    expect(agreedNote(['nao_se_aplica', 'faltou', 'nao_se_aplica'])).toBe('nao_se_aplica');
    expect(agreedNote(['passou', 'passou'])).toBe('passou');
  });
  it('sem maioria, é a do meio da escala; entre duas leituras, a pior', () => {
    expect(agreedNote(['passou', 'faltou', 'fraco'])).toBe('fraco');
    expect(agreedNote(['passou', 'faltou'])).toBe('faltou');
    expect(agreedNote(['fraco', 'passou'])).toBe('fraco');
  });
  it('sem maioria e com nota fora da escala, é a da primeira leitura', () => {
    expect(agreedNote(['nao_observado', 'faltou', 'passou'])).toBe('nao_observado');
    expect(agreedNote(['passou', 'nao_se_aplica'])).toBe('passou');
  });
});

describe('juntar as leituras de um vídeo', () => {
  // O caso do teste da 0.3.4: em duas leituras a prova é a cena do jogo (4,38s, depois do limite de 3,5s do hook só
  // visual); na terceira a IA conta o próprio logo como prova (1,5s) e o vídeo sai "pronto".
  const late1 = () => reading(s34, '1', visual([logo(false), scene], 4.38), { H3: { nota: 'fraco' }, P3: { nota: 'fraco' } });
  const late2 = () => reading(s34, '2', visual([logo(false), scene], 4.38), { H3: { nota: 'fraco' }, H5: { nota: 'fraco' }, P3: { nota: 'fraco' } });
  const early = () => reading(s34, '3', visual([logo(true)], 1.5));

  it('cada leitura sozinha dá o veredito que o teste mostrou', () => {
    expect([late1(), late2(), early()].map((e) => [e.veredito, note(e, 'P1').nota, e.fatos.primeira_prova?.s])).toEqual([
      ['refazer', 'faltou', 4.38],
      ['refazer', 'faltou', 4.38],
      ['pronto', 'passou', 1.5],
    ]);
  });

  it('vale a nota que se repetiu em cada critério, e o veredito é conta em cima delas', () => {
    const e = ok(combineReadings(s34, [late1(), late2(), early()]));
    expect(e.veredito).toBe('refazer');
    expect(note(e, 'P1')).toMatchObject({ nota: 'faltou', calculada: true, pesa_no_veredito: true });
    expect(note(e, 'H3').nota).toBe('fraco');
    // O H5 só ficou fraco numa leitura: vale o "passou" das outras duas, com o motivo de quem deu essa nota.
    expect(note(e, 'H5')).toMatchObject({ nota: 'passou', motivo: 'Passou na leitura 1.' });
    expect(e.leituras).toEqual({
      total: 3,
      vereditos: ['refazer', 'refazer', 'pronto'],
      nomes: ['Refazer', 'Refazer', 'Pronto'],
      divididos: [
        { codigo: 'H3', notas: ['fraco', 'fraco', 'passou'], nomes: ['Fraco', 'Fraco', 'Passou'] },
        { codigo: 'H5', notas: ['passou', 'fraco', 'passou'], nomes: ['Passou', 'Fraco', 'Passou'] },
        { codigo: 'P1', notas: ['faltou', 'faltou', 'passou'], nomes: ['Faltou', 'Faltou', 'Passou'] },
        { codigo: 'P3', notas: ['fraco', 'fraco', 'passou'], nomes: ['Fraco', 'Fraco', 'Passou'] },
      ],
    });
  });

  it('o relatório e o que vai para a IA dizem o que cada leitura deu e onde elas discordaram', () => {
    const e = ok(combineReadings(s34, [late1(), late2(), early()]));
    expect(readingsLines(e)).toEqual([
      'LEITURAS DA IA: 3. Em cada critério vale a nota que se repetiu, e o veredito é conta em cima dessas notas.',
      'Veredito de cada leitura: Refazer, Refazer, Pronto.',
      'As leituras discordaram em: H3 (Fraco, Fraco, Passou); H5 (Passou, Fraco, Passou); P1 (Faltou, Faltou, Passou); P3 (Fraco, Fraco, Passou).',
    ]);
    expect(reportText(e)).toContain('Veredito de cada leitura: Refazer, Refazer, Pronto.');
    expect(evaluationJson(e).leituras).toMatchObject({ total: 3, vereditos: ['refazer', 'refazer', 'pronto'], divididos: expect.arrayContaining([{ codigo: 'P1', notas: ['faltou', 'faltou', 'passou'] }]) });
    const same = ok(combineReadings(s34, [late1(), late1()]));
    expect(readingsLines(same)[2]).toBe('As leituras deram as mesmas notas em todos os critérios.');
    expect(readingsLines(late1())).toEqual([]);
    expect(reportText(late1())).not.toContain('LEITURAS DA IA');
    expect(evaluationJson(late1()).leituras).toBeUndefined();
  });

  it('a primeira leitura é a base (nome, quadros), mas a primeira prova, o resumo e as correções vêm de uma leitura que deu as notas que ficaram', () => {
    const e = ok(combineReadings(s34, [early(), late1(), late2()]));
    expect(e).toMatchObject({ id: 'ava_leitura3', em: 3, veredito: 'refazer' });
    expect(e.quadros[0].img).toBe('data:image/jpeg;base64,3');
    expect(e.fatos.primeira_prova).toMatchObject({ s: 4.38, hook_tipo: 'so_visual' });
    expect(note(e, 'P1').motivo).toContain('4,38s');
    // A leitura 1 concorda com o conjunto em tudo; a 2 tem o H5 a mais.
    expect(e.resumo).toBe('Resumo da leitura 1.');
    expect(e.correcoes[0].o_que_fazer).toBe('Correção da leitura 1.');
    expect(e.leituras!.vereditos).toEqual(['pronto', 'refazer', 'refazer']);
  });

  it('um "fraco" que só aparece numa leitura não muda o veredito (o equity 4.3 na 0.3.5: ajustar, ajustar, pronto)', () => {
    const proof = visual([logo(true)], 1.5);
    const e = ok(combineReadings(s34, [reading(s34, '1', proof, { H1: { nota: 'fraco' } }), reading(s34, '2', proof, { H7: { nota: 'fraco' } }), reading(s34, '3', proof)]));
    expect(e.leituras!.vereditos).toEqual(['ajustar', 'ajustar', 'pronto']);
    expect(e.veredito).toBe('pronto');
    expect([note(e, 'H1').nota, note(e, 'H7').nota]).toEqual(['passou', 'passou']);
    expect(e.criterios.some((c) => c.pesa_no_veredito)).toBe(false);
  });

  it('leituras iguais não mudam nada e não há critério dividido', () => {
    const one = late1();
    const e = ok(combineReadings(s34, [one, late1(), late1()]));
    expect(e.leituras).toEqual({ total: 3, vereditos: ['refazer', 'refazer', 'refazer'], nomes: ['Refazer', 'Refazer', 'Refazer'], divididos: [] });
    const { leituras: _, ...rest } = e;
    expect(rest).toEqual(one);
  });

  it('a resposta do criador fica como está, e entra na conta do veredito', () => {
    const raw = JSON.parse(JSON.stringify(v034));
    raw.versao = '0.3.4-rascunho';
    Object.assign(raw.criterios.find((c: any) => c.codigo === 'V2'), { tipo: 'essencial' });
    const sq = parsed(raw);
    const m = facts({ fala: [{ de_s: 0.2, ate_s: 1.4, texto: 'Olha isso.' }] });
    const proof = { hook_tipo: 'com_frase', candidatas: [logo(true)], primeira_prova_s: 1.5, primeira_prova_tipo: 'imagem' };
    const first = answerQuestion(sq, reading(sq, '1', proof, {}, m), 'V2', 'nao');
    if ('error' in first) throw new Error(first.error);
    expect(first.veredito).toBe('ajustar');
    const e = ok(combineReadings(sq, [first, reading(sq, '2', proof, {}, m), reading(sq, '3', proof, {}, m)]));
    expect(note(e, 'V2')).toMatchObject({ nota: 'faltou', respondida_pelo_criador: true });
    expect(e.perguntas).toEqual(first.perguntas);
    expect(e.veredito).toBe('ajustar');
    expect(e.leituras!.divididos).toEqual([]);
  });

  it('a avaliação guardada traz as leituras de volta; lista de notas de outro tamanho é deixada de fora', () => {
    const e = ok(combineReadings(s34, [late1(), late2(), early()]));
    const back = parseEvaluation(JSON.parse(JSON.stringify(e)))!;
    expect(back.leituras).toEqual(e.leituras);
    const bent = JSON.parse(JSON.stringify(e));
    bent.leituras.divididos[0].notas.pop();
    expect(parseEvaluation(bent)!.leituras!.divididos.map((d) => d.codigo)).toEqual(['H5', 'P1', 'P3']);
    // Sem os nomes (ou com a lista de outro tamanho), ficam as próprias notas.
    const bare = JSON.parse(JSON.stringify(e));
    delete bare.leituras.nomes;
    bare.leituras.divididos[0].nomes = ['Fraco'];
    expect(parseEvaluation(bare)!.leituras).toMatchObject({ nomes: ['refazer', 'refazer', 'pronto'], divididos: expect.arrayContaining([{ codigo: 'H3', notas: ['fraco', 'fraco', 'passou'], nomes: ['fraco', 'fraco', 'passou'] }]) });
    expect(parseEvaluation(JSON.parse(JSON.stringify(late1())))!.leituras).toBeUndefined();
  });

  it('não junta uma leitura só nem leituras de outra versão do filtro', () => {
    expect(combineReadings(s34, [late1()])).toEqual({ error: 'Para juntar leituras é preciso ter pelo menos duas.' });
    const old = { ...late1(), versao_filtro: '0.3.3' };
    expect(combineReadings(s34, [late1(), old])).toEqual({ error: 'As leituras precisam ser da versão 0.3.4 do filtro, a versão em uso. Avalie o vídeo de novo.' });
  });
});
