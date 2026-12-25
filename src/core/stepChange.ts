// Ajustar partes do rascunho: a pessoa clica numa etapa da proposta (ex.: "1. Câmera chegando"), vê aquela parte
// tocando em tela grande e escreve embaixo o que quer diferente, como nos prints do roteiro. A IA refaz só essas
// partes e manda o rascunho de novo (replaces), com as outras etapas que ainda esperam decisão como estavam.
// Ou escreve na caixa do cartão do rascunho, sem escolher a parte: a IA acha de qual ele fala e muda só aquilo.
import type { Project } from './model';
import { applyOps, describeOp, type Op } from './operations';
import type { Proposal, ProposalStep } from './session';
import { stepFocus, type StepFocus } from './stepFocus';
import { fmtClock } from './storyboard';

/** Etapas que ainda esperam a decisão da pessoa (o rascunho aberto e as da fila). */
const undecided = (st: ProposalStep): boolean => st.status === 'draft' || st.status === 'waiting';

/** Acima disto, as ops das etapas que ficam como estavam não vão no pedido (a IA usa as que ela mesma mandou). */
const MAX_KEEP_JSON = 12_000;

/** O que a etapa faz, em português curto: o resumo dela ou a lista das operações. */
export function stepDescription(st: ProposalStep, max = 300): string {
  const ops = st.ops.length ? st.ops : st.requested;
  const list = [...new Set(ops.map((o) => describeOp(o)).filter(Boolean))].join('; ');
  const text = st.summary.trim() || list;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * O projeto como a prévia mostraria com cada etapa que ainda está na fila (pela posição dela): a view (gravado + rascunho
 * aberto) e as etapas da fila até ela, em ordem, como a IA mandou. Uma que não se aplica (e as depois dela) fica de fora.
 * Cada etapa é aplicada uma vez só: refazer a fila para cada uma prendia a janela por 10 s numa proposta de 60 etapas.
 */
export function peekProjects(view: Project, p: Proposal): Map<number, Project> {
  const out = new Map<number, Project>();
  if (p.status !== 'active') return out;
  let project = view;
  for (let i = Math.max(0, p.current + 1); i < p.steps.length; i++) {
    const st = p.steps[i];
    if (st.status !== 'waiting') continue;
    try {
      project = applyOps(project, st.requested).project;
    } catch {
      break;
    }
    out.set(i, project);
  }
  return out;
}

/** Onde a etapa mexe, no projeto que a prévia mostra para ela (para uma etapa da fila, o de `peekProjects`). */
export function stepWhere(st: ProposalStep, shown: Project, saved?: Project): StepFocus | null {
  if (st.status === 'discarded' || st.status === 'invalid') return null;
  return stepFocus(st.ops.length ? st.ops : st.requested, shown, saved);
}

const quote = (s: string) => `"${s.replace(/"/g, "'")}"`;

const STATUS_PT: Record<ProposalStep['status'], string> = {
  accepted: 'já aceita, está no projeto',
  draft: 'rascunho aberto',
  waiting: 'na fila',
  discarded: 'descartada',
  invalid: 'não pôde ser aplicada',
};

/** As etapas que ainda esperam decisão e não foram pedidas, com as ops que a IA mandou (ela pode não lembrar delas). */
function keepJson(p: Proposal, asked: Set<number>): string | null {
  const keep = p.steps.filter((st, i) => undecided(st) && !asked.has(i)).map((st) => ({ label: st.label, ops: st.requested as Op[] }));
  if (!keep.length) return null;
  const json = JSON.stringify(keep);
  return json.length <= MAX_KEEP_JSON ? json : null;
}

export interface StepAsk {
  index: number;
  ask: string;
  where?: Pick<StepFocus, 'start' | 'end'> | null;
}

/** O que a pessoa escreveu na caixa do cartão do rascunho, para o rascunho todo: a IA acha a parte de que ela fala. */
export interface DraftAsk {
  ask: string;
  /** Onde a prévia estava quando ela escreveu (quase sempre fala do que está vendo). */
  at?: number | null;
  /** O trecho de cada etapa, na ordem de p.steps (para a IA achar a parte). */
  spans?: (Pick<StepFocus, 'start' | 'end'> | null | undefined)[];
}

const spanText = (where?: Pick<StepFocus, 'start' | 'end'> | null) => (where ? `, ${fmtClock(where.start)}–${fmtClock(where.end)}` : '');

/**
 * O pedido para a IA refazer o rascunho do jeito que a pessoa escreveu: nas partes (a nota embaixo de cada uma) e/ou
 * no rascunho todo (a caixa do cartão). Ela manda o rascunho de novo (replaces): as partes já aceitas que mudaram
 * viram etapas de correção; as que esperam decisão vêm na mesma ordem, as pedidas refeitas e as outras como estavam.
 */
export function stepsChangePrompt(p: Proposal, asks: StepAsk[], whole?: DraftAsk | null): string {
  const list = asks.filter((a) => p.steps[a.index] && a.ask.trim()).sort((a, b) => a.index - b.index);
  const general = whole?.ask.trim() ? whole : null;
  const partLines = list.map(({ index, ask, where }) => {
    const st = p.steps[index];
    const does = stepDescription(st);
    return `${index + 1}. ${quote(st.label)} (${STATUS_PT[st.status]}${spanText(where)}): ${ask.trim()}${does ? `\n   Hoje ela faz: ${does}` : ''}`;
  });
  const lines: string[] = [];
  if (general) {
    const at = general.at != null && general.at >= 0 ? ` (a prévia estava em ${fmtClock(general.at)} quando ele escreveu)` : '';
    // As partes numa linha só: a IA acha de qual ele fala (e o "1." no começo da linha fica só para as pedidas).
    const all = p.steps
      .map((st, i) => (st.status === 'discarded' || st.status === 'invalid' ? '' : `${i + 1}. ${quote(st.label)} (${STATUS_PT[st.status]}${spanText(general.spans?.[i])})`))
      .filter(Boolean);
    lines.push(
      `Ajustar o rascunho ${p.id} (${quote(p.title)}): o usuário viu o rascunho e escreveu o que quer diferente: ${quote(general.ask.trim())}${at}.`,
      `Partes do rascunho: ${all.join('; ')}.`,
    );
    if (partLines.length) lines.push('Ele também escreveu nestas partes:', ...partLines);
  } else lines.push(`Ajustar partes do rascunho ${p.id} (${quote(p.title)}): o usuário viu cada parte e escreveu o que quer diferente. Mude só estas:`, ...partLines);
  const fixes = list.some((a) => p.steps[a.index].status === 'accepted');
  const revived = list.some((a) => ['discarded', 'invalid'].includes(p.steps[a.index].status));
  const accepted = p.steps.some((st) => st.status === 'accepted');
  const order = [
    fixes ? 'primeiro, uma etapa para cada parte já aceita que mudou, corrigindo o que ela deixou no projeto (com o mesmo nome)' : '',
    !fixes && general && accepted ? 'se o pedido mexe numa parte já aceita, primeiro uma etapa que corrige o que ela deixou no projeto (com o mesmo nome)' : '',
    revived ? 'as partes descartadas que ele pediu de novo, no lugar delas e com o mesmo nome' : '',
    p.steps.some(undecided)
      ? general
        ? 'as etapas que ainda esperam decisão, na mesma ordem e com os mesmos nomes, mudando só o que ele pediu e as outras como estavam'
        : 'as etapas que ainda esperam decisão, na mesma ordem e com os mesmos nomes: as pedidas refeitas do jeito pedido e as outras como estavam'
      : '',
    general ? 'se o pedido for algo novo, que nenhuma parte faz, uma etapa nova no fim' : '',
  ].filter(Boolean);
  lines.push(
    `Leia get_context (include ["timeline"] e range de ${general ? 'cada parte de que ele fala' : 'cada parte'}) e chame propose_edit com replaces="${p.id}" e um requestId novo, com: ${order.join('; depois, ')}.`,
    `As etapas aceitas já estão no projeto: não repita. Não mude ${general ? 'o que ele não pediu' : 'as outras partes'}. Termine com uma frase curta.`,
  );
  const keep = keepJson(p, new Set(list.map((a) => a.index)));
  if (keep) lines.push(`${general ? 'Etapas que esperam decisão, como estão agora' : 'Etapas que ficam como estavam'} (as ops que você mandou): ${keep}`);
  return lines.join('\n');
}

/**
 * Um pedido novo (ajuste por trecho) com um rascunho aberto: sem replaces o Diretor recusa a proposta, e com replaces
 * puro as etapas que esperam decisão sumiriam. A IA manda as duas coisas numa proposta só.
 */
export function openDraftNote(p: Proposal | undefined): string | null {
  if (!p || p.status !== 'active' || !p.steps.some(undecided)) return null;
  const waiting = p.steps.filter(undecided).map((st) => `${p.steps.indexOf(st) + 1}. ${quote(st.label)}`);
  const lines = [
    `Há um rascunho aberto (${p.id}, ${quote(p.title)}) esperando a decisão do usuário (${waiting.join(', ')}). Mande a proposta com replaces="${p.id}": primeiro essas etapas, como estavam e com os mesmos nomes, e depois as deste pedido.`,
  ];
  const keep = keepJson(p, new Set());
  if (keep) lines.push(`Etapas do rascunho aberto (as ops que você mandou): ${keep}`);
  return lines.join('\n');
}
