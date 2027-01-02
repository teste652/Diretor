// O roteiro do vídeo curto (tela Roteiro): a dúvida que o vídeo abre, a resposta que ele dá e uma linha por bloco, com a
// fala, o que aparece e o texto na tela. Só o plano: nada daqui muda a linha do tempo. Puro e sem DOM.
import type { ScriptLine } from './shortScript';

export type PlanBlock = 'hook' | 'prova' | 'desenvolvimento' | 'resposta' | 'fecho';
export const PLAN_BLOCKS: { id: PlanBlock; label: string; hint: string }[] = [
  { id: 'hook', label: 'Hook', hint: 'O que prende nos primeiros segundos' },
  { id: 'prova', label: 'Primeira prova', hint: 'O que a pessoa vê e faz acreditar no hook' },
  { id: 'desenvolvimento', label: 'Desenvolvimento', hint: 'O que aumenta a vontade de saber a resposta' },
  { id: 'resposta', label: 'Resposta', hint: 'Onde a dúvida do começo é respondida' },
  { id: 'fecho', label: 'Fecho', hint: 'Como o vídeo termina' },
];
export const isPlanBlock = (v: unknown): v is PlanBlock => PLAN_BLOCKS.some((b) => b.id === v);

export interface PlanRow {
  id: string;
  block: PlanBlock;
  /** O que ele fala, palavra por palavra (vazio: ninguém fala, ou a fala da linha de cima continua). */
  say: string;
  /** O que aparece na tela. */
  show: string;
  /** O texto escrito na tela. */
  text: string;
  /** De onde sai a fala: um arquivo da Mídia e o trecho dele (s). */
  media?: string;
  from?: number;
  to?: number;
  /** Quanto a linha dura (s). Sem isto, vale o trecho de origem ou a estimativa pela fala. */
  seconds?: number;
  /** Linha sem fala que entra durante a de cima: quantos segundos depois do começo dela. */
  enters?: number;
  /** Por que esta escolha. */
  why?: string;
}
export interface ShortPlan {
  question?: string;
  answer?: string;
  /** O que ainda falta gravar ou criar. */
  missing?: string;
  rows?: PlanRow[];
}

export const PLAN_MAX_ROWS = 30;
/** As palavras por segundo de quando o arquivo de critérios não diz. */
export const PLAN_WORDS_PER_SECOND = 3;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const secs = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(Math.min(v, max) * 100) / 100 : undefined);
const wordsOf = (t: string) => t.split(/\s+/).filter(Boolean);
const order = (b: PlanBlock) => PLAN_BLOCKS.findIndex((x) => x.id === b);

/** O que está gravado (ou o que a tela e a IA mandaram), só com o que vale. undefined: não sobrou nada. */
export function normalizeShortPlan(raw: unknown): ShortPlan | undefined {
  if (!isObj(raw)) return undefined;
  const out: ShortPlan = {};
  for (const k of ['question', 'answer', 'missing'] as const) {
    const t = clean(raw[k], 300);
    if (t) out[k] = t;
  }
  const ids = new Set<string>();
  const rows: PlanRow[] = [];
  for (const r of Array.isArray(raw.rows) ? raw.rows : []) {
    if (!isObj(r) || !isPlanBlock(r.block)) continue;
    const row: PlanRow = { id: '', block: r.block, say: clean(r.say, 600), show: clean(r.show, 600), text: clean(r.text, 300) };
    if (!row.say && !row.show && !row.text) continue;
    const asked = clean(r.id, 40);
    let n = rows.length + 1;
    row.id = asked && !ids.has(asked) ? asked : `linha${n}`;
    while (ids.has(row.id)) row.id = `linha${++n}`;
    ids.add(row.id);
    const from = secs(r.from, 1e6);
    const to = secs(r.to, 1e6);
    if (from !== undefined && to !== undefined && to > from) {
      row.from = from;
      row.to = to;
      const media = clean(r.media, 200);
      if (media) row.media = media;
    }
    const seconds = secs(r.seconds, 180);
    if (seconds) row.seconds = seconds;
    const enters = secs(r.enters, 180);
    if (enters !== undefined && !row.say) row.enters = enters;
    const why = clean(r.why, 300);
    if (why) row.why = why;
    rows.push(row);
  }
  // Os blocos ficam sempre na ordem da tela; dentro de um bloco, na ordem em que vieram.
  rows.sort((a, b) => order(a.block) - order(b.block));
  if (rows.length) out.rows = rows.slice(0, PLAN_MAX_ROWS);
  return Object.keys(out).length ? out : undefined;
}

/** Muda um texto de uma linha. Sem `id`, é a primeira linha daquele bloco, que ainda não existia. */
export function editPlanRow(rows: PlanRow[], at: { id?: string; block: PlanBlock }, patch: Partial<Pick<PlanRow, 'say' | 'show' | 'text'>>): PlanRow[] {
  if (at.id && rows.some((r) => r.id === at.id))
    return rows.map((r) => {
      if (r.id !== at.id) return r;
      const next = { ...r, ...patch };
      // Sem origem, a duração dita era a da fala de antes: volta a ser estimada pela nova.
      if (patch.say !== undefined && r.from === undefined) delete next.seconds;
      return next;
    });
  let n = rows.length + 1;
  while (rows.some((r) => r.id === `linha${n}`)) n++;
  return [...rows, { id: `linha${n}`, block: at.block, say: '', show: '', text: '', ...patch }];
}

export interface RowTime {
  start: number;
  /** undefined: a linha entra durante a de cima. */
  end?: number;
  /** O tempo (ou o de alguma linha antes dela) saiu da quantidade de palavras. */
  about: boolean;
}

/** Quando cada linha acontece no vídeo. null: sem fala e sem duração dita, não dá para saber. */
export function planTimes(rows: PlanRow[], wordsPerSecond = PLAN_WORDS_PER_SECOND): Map<string, RowTime | null> {
  const out = new Map<string, RowTime | null>();
  let t = 0;
  let about = false;
  let base: RowTime | null = null;
  for (const r of rows) {
    if (r.enters !== undefined && base?.end !== undefined) {
      out.set(r.id, { start: Math.min(base.start + r.enters, base.end), about: base.about });
      continue;
    }
    const known = r.seconds ?? (r.from !== undefined && r.to !== undefined ? r.to - r.from : undefined);
    const words = wordsOf(r.say).length;
    if (known === undefined && !words) {
      out.set(r.id, null);
      about = true;
      continue;
    }
    if (known === undefined) about = true;
    const d = known ?? Math.max(0.4, words / wordsPerSecond);
    base = { start: t, end: t + d, about };
    out.set(r.id, base);
    t += d;
  }
  return out;
}

const s0 = (n: number) => String(Math.round(n));
export function rowTimeText(t: RowTime | null | undefined): string {
  if (!t) return '';
  return t.end === undefined ? `entra ${t.about ? 'perto dos' : 'aos'} ${s0(t.start)} s` : `${t.about ? 'cerca de ' : ''}${s0(t.start)} a ${s0(Math.max(t.end, t.start + 1))} s`;
}

/**
 * O roteiro nas linhas que o Filtro de Vídeos Curtos lê, uma depois da outra. Uma linha que entra durante a de cima divide
 * a fala dela naquele ponto, para a imagem nova ficar no segundo certo.
 */
export function planScript(rows: PlanRow[], wordsPerSecond = PLAN_WORDS_PER_SECOND): ScriptLine[] {
  const times = planTimes(rows, wordsPerSecond);
  const out: ScriptLine[] = [];
  const line = (say: string, r: PlanRow, seconds?: number): ScriptLine => ({ fala: say, o_que_aparece: r.show, texto_na_tela: r.text, ...(seconds ? { segundos: Math.round(seconds * 100) / 100 } : {}) });
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const t = times.get(r.id);
    if (!t || t.end === undefined) {
      out.push(line(r.say, r));
      continue;
    }
    const over: PlanRow[] = [];
    while (rows[i + 1] && rows[i + 1].enters !== undefined && times.get(rows[i + 1].id)?.end === undefined && times.get(rows[i + 1].id)) over.push(rows[++i]);
    const d = t.end - t.start;
    const cuts = over.map((o) => ({ o, at: Math.min(o.enters!, d) })).sort((a, b) => a.at - b.at);
    const words = wordsOf(r.say);
    const marks = [{ o: r, at: 0 }, ...cuts];
    marks.forEach((m, k) => {
      const end = marks[k + 1]?.at ?? d;
      const part = words.slice(Math.round((m.at / d) * words.length), Math.round((end / d) * words.length)).join(' ');
      out.push(line(part, m.o, end - m.at || undefined));
    });
  }
  return out.filter((l) => l.fala || l.o_que_aparece || l.texto_na_tela);
}

/** O mesmo, como texto para a caixa do filtro (fala | o que aparece | texto na tela | segundos). */
export function planScriptText(rows: PlanRow[], wordsPerSecond = PLAN_WORDS_PER_SECOND): string {
  const cell = (t: string) => t.replace(/\|/g, '/');
  return planScript(rows, wordsPerSecond)
    .map((l) => [cell(l.fala), cell(l.o_que_aparece), cell(l.texto_na_tela), ...(l.segundos ? [String(l.segundos).replace('.', ',')] : [])].join(' | '))
    .join('\n');
}
