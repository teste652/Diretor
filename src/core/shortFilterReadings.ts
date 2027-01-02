// O mesmo vídeo lido mais de uma vez pela IA. Cada leitura é uma avaliação completa, feita com as mesmas medidas e o
// mesmo pedido. Em cada critério vale a nota que se repetiu, e o veredito continua sendo conta, pelas regras do arquivo,
// em cima das notas que ficaram. O que cada leitura deu fica guardado, para a tela mostrar onde elas discordaram.
import { closeVerdict, computedCodes, markWeight, NO_NOTE, type Evaluation, type FilterSpec, type RatedCriterion } from './shortFilter';

/** As notas que formam uma escala, da pior para a melhor. Só nelas existe "a nota do meio". */
const GRADES = ['faltou', 'fraco', 'passou'];

/**
 * A nota que vale entre as leituras: a que mais da metade deu. Sem maioria, a do meio da escala (entre duas, a pior);
 * com nota fora da escala no meio ("não se aplica", "não observado"), a da primeira leitura.
 */
export function agreedNote(notes: string[]): string {
  const count = new Map<string, number>();
  for (const n of notes) count.set(n, (count.get(n) ?? 0) + 1);
  const major = [...count].find(([, q]) => q * 2 > notes.length);
  if (major) return major[0];
  if (notes.every((n) => GRADES.includes(n))) return [...notes].sort((a, b) => GRADES.indexOf(a) - GRADES.indexOf(b))[Math.floor((notes.length - 1) / 2)];
  return notes[0];
}

/**
 * Junta as leituras numa avaliação só. A primeira é a base: dela ficam o nome, os quadros, as perguntas ao criador e as
 * respostas que ele já deu. O resumo, as correções e a primeira prova vêm da leitura que mais concorda com o conjunto,
 * escolhida entre as que deram as notas calculadas (primeira prova) que ficaram, para o segundo e a nota baterem.
 */
export function combineReadings(spec: FilterSpec, readings: Evaluation[]): Evaluation | { error: string } {
  const [base] = readings;
  if (readings.length < 2) return { error: 'Para juntar leituras é preciso ter pelo menos duas.' };
  if (readings.some((e) => e.versao_filtro !== spec.versao)) return { error: `As leituras precisam ser da versão ${spec.versao} do filtro, a versão em uso. Avalie o vídeo de novo.` };
  const noteOf = (e: Evaluation, code: string): RatedCriterion | undefined => e.criterios.find((c) => c.codigo === code);
  const agreed = new Map<string, string>();
  const divididos: NonNullable<Evaluation['leituras']>['divididos'] = [];
  for (const c of base.criterios) {
    // A resposta do criador não é leitura da IA: fica como está.
    if (c.respondida_pelo_criador) continue;
    const notes = readings.map((e) => noteOf(e, c.codigo)?.nota ?? NO_NOTE);
    agreed.set(c.codigo, agreedNote(notes.filter((n) => n !== NO_NOTE)));
    if (new Set(notes).size > 1) divididos.push({ codigo: c.codigo, notas: notes, nomes: readings.map((e) => noteOf(e, c.codigo)?.nota_nome ?? 'sem nota') });
  }
  const same = (e: Evaluation, code: string) => noteOf(e, code)?.nota === agreed.get(code);
  const score = (e: Evaluation) => [...agreed.keys()].filter((code) => same(e, code)).length;
  const computed = computedCodes(spec).filter((code) => agreed.has(code));
  const fit = readings.filter((e) => computed.every((code) => same(e, code)));
  const main = (fit.length ? fit : readings).reduce((a, e) => (score(e) > score(a) ? e : a));
  const criterios = base.criterios.map(({ pesa_no_veredito: _, ...c }) => {
    if (!agreed.has(c.codigo)) return c;
    const { pesa_no_veredito: __, ...from } = noteOf([main, ...readings].find((e) => same(e, c.codigo))!, c.codigo)!;
    return from;
  });
  const marked = markWeight(spec, criterios);
  const v = closeVerdict(spec, marked);
  const { perguntas: _p, avisos_de_fala: _a, leituras: _l, ...rest } = main;
  return {
    ...rest,
    id: base.id,
    em: base.em,
    titulo: base.titulo,
    origem: base.origem,
    fatos: { ...main.fatos, medidos: base.fatos.medidos },
    criterios: marked,
    veredito: v.veredito,
    veredito_nome: v.nome,
    // Num roteiro escrito o veredito é sempre parcial (regra do arquivo).
    avaliacao_parcial: base.origem.tipo === 'roteiro' || v.parcial,
    por: base.por,
    quadros: base.quadros,
    resultado_real: base.resultado_real,
    ...(base.perguntas ? { perguntas: base.perguntas } : {}),
    ...(base.avisos_de_fala ? { avisos_de_fala: base.avisos_de_fala } : {}),
    leituras: { total: readings.length, vereditos: readings.map((e) => e.veredito), nomes: readings.map((e) => e.veredito_nome), divididos },
  };
}
