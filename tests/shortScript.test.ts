import { describe, expect, it } from 'vitest';
import v032 from '../src/core/shortFilter/filtro-videos-curtos-0.3.2.json';
import v033 from '../src/core/shortFilter/filtro-videos-curtos-0.3.3.json';
import v034 from '../src/core/shortFilter/filtro-videos-curtos-0.3.4.json';
import { buildEvaluation, type FilterSpec, parseAnswer, parseEvaluation, parseFilterSpec, reportText } from '../src/core/shortFilter';
import { parseScriptText, preJudgeScript, scriptFacts, scriptLines, scriptPrompt, timeScript } from '../src/core/shortScript';

const specOf = (raw: unknown): FilterSpec => {
  const r = parseFilterSpec(raw);
  if ('errors' in r) throw new Error(r.errors.join(' '));
  return r.spec;
};
const s33 = specOf(v033);
const s34 = specOf(v034);
const form = { publico: 'donos de pequenos negócios', objetivo: '', formato: '' };

const onlySpeech = parseScriptText(['Quanto vale 1% de uma empresa?', 'Mais do que você imagina.', 'Equity é um pedaço do negócio, e ele cresce junto com a empresa.'].join('\n'));
const described = parseScriptText(
  ['fala | o que aparece | texto na tela', 'Quanto vale 1% de uma empresa? | Um celular imprimindo notas de dinheiro | 1% = ?', 'Mais do que você imagina. | O contador sobe de 1 mil para 1 milhão | R$ 1.000.000', 'Equity é um pedaço do negócio. | A pessoa falando para a câmera |'].join('\n'),
);
const unseenCodes = (spec: FilterSpec, lines: ReturnType<typeof parseScriptText>) => preJudgeScript(spec, timeScript(lines, spec.roteiro_escrito!.palavras_por_segundo)).unseen.map((u) => u.codigo).sort();
const group = (spec: FilterSpec, id: string) => [...spec.roteiro_escrito!.grupos.find((g) => g.id === id)!.codigos].filter((c) => spec.criterios.some((x) => x.codigo === c)).sort();

describe('roteiro escrito: as linhas e o tempo estimado', () => {
  it('lê uma linha por frase, com as partes separadas por "|" ou por tabulação, e pula o cabeçalho e as vazias', () => {
    expect(described).toHaveLength(3);
    expect(described[0]).toEqual({ fala: 'Quanto vale 1% de uma empresa?', o_que_aparece: 'Um celular imprimindo notas de dinheiro', texto_na_tela: '1% = ?' });
    expect(described[2].texto_na_tela).toBe('');
    expect(parseScriptText('Oi\tA pessoa acena\tOI\t1,5s\n\n--- | --- | ---\n | Logo girando | GTA VI | 2')).toEqual([
      { fala: 'Oi', o_que_aparece: 'A pessoa acena', texto_na_tela: 'OI', segundos: 1.5 },
      { fala: '', o_que_aparece: 'Logo girando', texto_na_tela: 'GTA VI', segundos: 2 },
    ]);
    expect(scriptLines([{ fala: '  a   b ' }, {}, 'x', { o_que_aparece: 'só imagem', segundos: -1 }])).toEqual([
      { fala: 'a b', o_que_aparece: '', texto_na_tela: '' },
      { fala: '', o_que_aparece: 'só imagem', texto_na_tela: '' },
    ]);
  });

  it('estima o tempo pelas palavras (as do arquivo: 3 por segundo); a duração dita vale mais; linha sem fala e sem duração tira a estimativa', () => {
    expect(s34.roteiro_escrito!.palavras_por_segundo).toBe(3);
    const t = timeScript(onlySpeech, 3);
    // 6 palavras, 5 palavras e 13 palavras.
    expect(t.linhas.map((l) => [l.de_s, l.ate_s])).toEqual([[0, 2], [2, 3.67], [3.67, 8]]);
    expect(t.duracao_s).toBe(8);
    expect(t.tempo_estimavel).toBe(true);
    const told = timeScript([{ fala: '', o_que_aparece: 'Logo', texto_na_tela: '', segundos: 1.5 }, { fala: 'um dois três', o_que_aparece: '', texto_na_tela: '' }], 3);
    expect(told.linhas.map((l) => [l.de_s, l.ate_s])).toEqual([[0, 1.5], [1.5, 2.5]]);
    expect(told.tempo_estimavel).toBe(true);
    expect(timeScript([{ fala: '', o_que_aparece: 'Logo', texto_na_tela: '' }], 3).tempo_estimavel).toBe(false);
  });
});

describe('roteiro escrito: o que fica sem nota vem dos grupos do arquivo', () => {
  it('só com a fala: ficam sem nota os critérios da imagem descrita, os de tempo e os que só o vídeo pronto mostra', () => {
    const want = [...group(s34, 'precisa_da_imagem_descrita'), ...group(s34, 'precisa_de_tempo_estimado'), ...group(s34, 'so_video_pronto')].sort();
    expect(unseenCodes(s34, onlySpeech)).toEqual(want);
    // Os 17 que se julgam só pelo texto recebem nota.
    expect(s34.criterios.length - want.length).toBe(17);
    const pre = preJudgeScript(s34, timeScript(onlySpeech, 3));
    expect(pre.unseen.find((u) => u.codigo === 'P2')!.faltam).toEqual(['o_que_aparece', 'texto_na_tela']);
    expect(pre.why.o_que_aparece).toBe('o roteiro não descreve o que aparece na tela');
    expect(pre.unseen.find((u) => u.codigo === 'V1')!.faltam).toEqual(['video']);
  });

  it('com a imagem descrita: só os que dependem do vídeo pronto ficam sem nota', () => {
    expect(unseenCodes(s34, described)).toEqual(group(s34, 'so_video_pronto'));
    expect(unseenCodes(s33, described)).toEqual(group(s33, 'so_video_pronto'));
  });

  it('vídeo sem fala, com a imagem descrita: os critérios de texto recebem nota; sem duração em cada linha, os de tempo não', () => {
    const silent = parseScriptText(' | O logo VI se monta letra por letra | \n | Cenas do trailer no ritmo da música | GTA VI');
    expect(unseenCodes(s34, silent)).toEqual([...group(s34, 'precisa_de_tempo_estimado'), ...group(s34, 'so_video_pronto')].sort());
    const timed = parseScriptText(' | O logo VI se monta letra por letra | | 2\n | Cenas do trailer no ritmo da música | GTA VI | 10');
    expect(unseenCodes(s34, timed)).toEqual(group(s34, 'so_video_pronto'));
  });

  it('arquivo sem a chave "roteiro_escrito" (até a 0.3.2): o Diretor não supõe, e nenhum critério recebe nota', () => {
    const old = specOf(v032);
    expect(old.roteiro_escrito).toBeNull();
    expect(preJudgeScript(old, timeScript(described, 3)).unseen).toHaveLength(old.criterios.length);
  });

  it('o arquivo é recusado se um grupo cita um critério que não existe', () => {
    const raw = JSON.parse(JSON.stringify(v034));
    raw.roteiro_escrito.grupos[0].codigos.push('Z9');
    const r = parseFilterSpec(raw);
    expect('errors' in r && r.errors.join(' ')).toContain('roteiro_escrito: o critério "Z9" do grupo "so_texto" não está em "criterios"');
  });
});

describe('roteiro escrito: o pedido à IA e a avaliação', () => {
  const answer = (spec: FilterSpec, pre: ReturnType<typeof preJudgeScript>, over: Record<string, { nota: string }> = {}, fatos: Record<string, unknown> = {}) =>
    JSON.stringify({
      formato: spec.formatos[0].id,
      formato_confianca: 'media',
      suposicoes: '',
      fatos: { fim_da_frase_do_hook_s: 2, texto_inicial: '1% = ?', ...fatos },
      textos_lidos: [],
      blocos: [{ bloco: 'hook', inicio_s: 0, fim_s: 2 }],
      criterios: spec.criterios
        .filter((c) => !pre.unseen.some((u) => u.codigo === c.codigo) && !['P1', 'P2'].includes(c.codigo))
        .map((c) => ({ codigo: c.codigo, segundo: c.segundo_obrigatorio ? 0 : null, motivo: 'Está no roteiro.', nota: over[c.codigo]?.nota ?? 'passou' })),
      resumo: 'Roteiro com a ideia clara.',
      correcoes: [],
      limites: [],
    });

  it('o pedido diz que é um roteiro, traz as regras do arquivo palavra por palavra, o que fica sem nota e as linhas com o tempo', () => {
    const t = timeScript(onlySpeech, 3);
    const m = scriptFacts(t, form);
    const text = scriptPrompt(s34, m, 'Equity', preJudgeScript(s34, t), t.tempo_estimavel);
    expect(text).toContain('ISTO É UM ROTEIRO ESCRITO, NÃO UM VÍDEO');
    for (const rule of (v034 as any).roteiro_escrito.regras) expect(text).toContain(`- ${rule}`);
    expect(text).toContain('falta a descrição do que aparece na tela (o roteiro não descreve o que aparece na tela)');
    expect(text).toContain('R4, P6, P7, P8, V1: falta o vídeo pronto (só dá para avaliar no vídeo pronto).');
    expect(text).toContain('1. [0s a 2s]\n   fala: "Quanto vale 1% de uma empresa?"\n   o que aparece: (não descrito)\n   texto na tela: (não descrito)');
    expect(text).toContain('Público informado pelo criador: "donos de pequenos negócios"');
    expect(m.origem).toBe('roteiro');
    expect(m.fala).toEqual([{ de_s: 0, ate_s: 2, texto: 'Quanto vale 1% de uma empresa?' }, { de_s: 2, ate_s: 3.67, texto: 'Mais do que você imagina.' }, expect.objectContaining({ de_s: 3.67 })]);
  });

  it('só com a fala: a primeira prova não é cobrada, P2 fica "não observado" (nunca "faltou") e o veredito é sempre parcial', () => {
    const t = timeScript(onlySpeech, 3);
    const m = scriptFacts(t, form);
    const pre = preJudgeScript(s34, t);
    const r = parseAnswer(s34, answer(s34, pre), m, pre);
    if (!('reading' in r)) throw new Error(r.error);
    const p2 = r.reading.criterios.find((c) => c.codigo === 'P2')!;
    expect(p2.nota).toBe('nao_observado');
    expect(p2.motivo).toBe('Falta: a descrição do que aparece na tela (o roteiro não descreve o que aparece na tela); o texto na tela (o roteiro não descreve o que aparece na tela).');
    expect(r.reading.criterios.filter((c) => c.nota === 'passou')).toHaveLength(17);
    const e = buildEvaluation(s34, { id: 'ava_roteiro01', at: 1, title: 'Equity (roteiro)', facts: m, reading: r.reading, by: null, prints: [] });
    expect(e.origem.tipo).toBe('roteiro');
    expect(e.avaliacao_parcial).toBe(true);
    expect(e.perguntas).toBeUndefined();
    expect(e.fatos.medidos.roteiro).toHaveLength(3);
    expect(parseEvaluation(JSON.parse(JSON.stringify(e)))).toEqual(e);
    expect(reportText(e)).toContain('(avaliação parcial)');
  });

  it('a regra principal: mesmo que a IA dê "faltou" a um critério que depende da imagem não descrita, ele fica "não observado"', () => {
    const t = timeScript(onlySpeech, 3);
    const m = scriptFacts(t, form);
    const pre = preJudgeScript(s34, t);
    const needImage = ['H1', 'H5', 'H6', 'H7', 'R2', 'P2', 'P3', 'P4', 'E2', 'V3'];
    expect(needImage.every((c) => pre.unseen.some((u) => u.codigo === c))).toBe(true);
    const raw = JSON.parse(answer(s34, pre));
    // O H5 é a exceção do próprio arquivo (regra "O H5 dá "faltou" só pelo texto..."): fica para o teste seguinte.
    for (const c of needImage.filter((x) => x !== 'P2' && x !== 'H5')) raw.criterios.push({ codigo: c, nota: 'faltou', segundo: 0, motivo: 'Não há imagem.' });
    const r = parseAnswer(s34, JSON.stringify(raw), m, pre);
    if (!('reading' in r)) throw new Error(r.error);
    for (const c of needImage) expect(r.reading.criterios.find((x) => x.codigo === c)?.nota, c).toBe('nao_observado');
    expect(r.reading.criterios.some((c) => c.nota === 'faltou')).toBe(false);
  });

  it('a exceção do arquivo: sem a imagem, o H5 pode receber "faltou" pelo texto (roteiro que começa com saudação); outra nota não vale', () => {
    expect(s34.roteiro_escrito!.so_pelo_texto).toEqual([{ codigo: 'H5', nota: 'faltou' }]);
    expect(s33.roteiro_escrito!.so_pelo_texto).toEqual([{ codigo: 'H5', nota: 'faltou' }]);
    const t = timeScript(parseScriptText('Oi, pessoal, tudo bem? Eu sou o João.\nQuanto vale 1% de uma empresa?'), 3);
    const m = scriptFacts(t, form);
    const pre = preJudgeScript(s34, t);
    expect(pre.textOnly).toEqual({ H5: 'faltou' });
    const text = scriptPrompt(s34, m, 'Equity', pre, t.tempo_estimavel);
    expect(text).toContain('- H5: só "Faltou" (faltou).');
    expect(text).not.toMatch(/^- [A-Z0-9, ]*\bH5\b[A-Z0-9, ]*: falta /m);
    const withH5 = (nota: string) => {
      const raw = JSON.parse(answer(s34, pre));
      raw.criterios.push({ codigo: 'H5', nota, segundo: 0, motivo: 'O roteiro começa com saudação e apresentação.' });
      const r = parseAnswer(s34, JSON.stringify(raw), m, pre);
      if (!('reading' in r)) throw new Error(r.error);
      return r.reading.criterios.find((c) => c.codigo === 'H5')!;
    };
    expect(withH5('faltou')).toMatchObject({ nota: 'faltou', segundo: 0, motivo: 'O roteiro começa com saudação e apresentação.', faltam: ['o_que_aparece', 'texto_na_tela'] });
    expect(withH5('passou').nota).toBe('nao_observado');
    expect(withH5('fraco').nota).toBe('nao_observado');
    // Com a imagem descrita, o H5 é avaliado como os outros: não há exceção a aplicar.
    expect(preJudgeScript(s34, timeScript(described, 3)).textOnly).toBeUndefined();
  });

  it('o critério que só o criador responde depois de ouvir (V2 essencial) fica "não observado" num roteiro, sem pergunta', () => {
    const raw = JSON.parse(JSON.stringify(v034));
    Object.assign(raw.criterios.find((c: { codigo: string }) => c.codigo === 'V2'), { tipo: 'essencial' });
    const sq = specOf(raw);
    expect(sq.perguntados.map((c) => c.codigo)).toEqual(['V2']);
    const t = timeScript(onlySpeech, 3);
    const m = scriptFacts(t, form);
    const pre = preJudgeScript(sq, t);
    const r = parseAnswer(sq, answer(sq, pre), m, pre);
    if (!('reading' in r)) throw new Error(r.error);
    const e = buildEvaluation(sq, { id: 'ava_roteiro02', at: 1, title: 'Equity (roteiro)', facts: m, reading: r.reading, by: null, prints: [] });
    expect(e.perguntas).toBeUndefined();
    expect(e.criterios.filter((c) => c.codigo === 'V2')).toEqual([expect.objectContaining({ nota: 'nao_observado', motivo: 'Só dá para responder com o vídeo pronto: quem responde é o criador, depois de ouvir.' })]);
    expect(e.avaliacao_parcial).toBe(true);
    expect(parseEvaluation(JSON.parse(JSON.stringify(e)))).toEqual(e);
  });

  it('com a imagem descrita: o Diretor calcula o P1 e o P2 pelo tempo estimado; passar do limite por menos de 1 s dá "fraco"', () => {
    const t = timeScript(described, 3);
    const m = scriptFacts(t, form);
    const pre = preJudgeScript(s34, t);
    const proof = (s: number, tipo = 'imagem') => ({ hook_tipo: 'com_frase', candidatas: [{ segundo: s, o_que_aparece: 'O contador sobe de 1 mil para 1 milhão', mostra_o_que_o_hook_promete: 'sim' }], primeira_prova_s: s, primeira_prova_tipo: tipo });
    const read = (s: number, tipo?: string) => {
      const r = parseAnswer(s34, answer(s34, pre, {}, proof(s, tipo)), m, pre);
      if (!('reading' in r)) throw new Error(r.error);
      return r.reading;
    };
    const note = (r: ReturnType<typeof read>, code: string) => r.criterios.find((c) => c.codigo === code)!;
    const inside = read(2);
    expect(note(inside, 'P1')).toMatchObject({ nota: 'passou', segundo: 2, calculada: true });
    expect(note(inside, 'P2')).toMatchObject({ nota: 'passou', calculada: true });
    // Num roteiro não há mudança medida: o aviso de "fora das mudanças medidas" não aparece.
    expect(inside.limites.join(' ')).not.toContain('fora das mudanças medidas');
    // O roteiro inteiro dura menos que o limite de 6 s com frase: estica a última linha para testar a folga.
    const long = timeScript([...described, { fala: '', o_que_aparece: 'Fim', texto_na_tela: '', segundos: 6 }], 3);
    const ml = scriptFacts(long, form);
    const pl = preJudgeScript(s34, long);
    const at = (s: number) => {
      const r = parseAnswer(s34, answer(s34, pl, {}, proof(s)), ml, pl);
      if (!('reading' in r)) throw new Error(r.error);
      return r.reading.criterios.find((c) => c.codigo === 'P1')!;
    };
    expect(at(6.5)).toMatchObject({ nota: 'fraco', segundo: 6.5 });
    expect(at(6.5).motivo).toContain('Passa do limite por menos de 1s e o tempo é estimado.');
    expect(at(7.2).nota).toBe('faltou');
    // Prova só em fala: P2 "faltou", como no vídeo pronto.
    expect(note(read(2, 'fala'), 'P2').nota).toBe('faltou');
  });
});
