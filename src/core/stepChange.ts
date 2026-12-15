// Ajustar partes do rascunho: a pessoa clica numa etapa da proposta (ex.: "1. Câmera chegando"), vê aquela parte
// tocando em tela grande e escreve embaixo o que quer diferente, como nos prints do roteiro. A IA refaz só essas
// partes e manda o rascunho de novo (replaces), com as outras etapas que ainda esperam decisão como estavam.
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
 * O projeto como a prévia mostraria com uma etapa que ainda está na fila: a view (gravado + rascunho aberto) e as
 * etapas da fila até ela, em ordem, como a IA mandou. null: a etapa não está na fila ou alguma não se aplica.
 */
export function peekProject(view: Project, p: Proposal, index: number): Project | null {
  const target = p.steps[index];
  if (!target || target.status !== 'waiting' || p.status !== 'active') return null;
  let project = view;
  for (let i = Math.max(0, p.current + 1); i <= index; i++) {
    const st = p.steps[i];
    if (st.status !== 'waiting') continue;
    try {
      project = applyOps(project, st.requested).project;
    } catch {
      return null;
    }
  }
  return project;
}

/** Onde a etapa mexe, no projeto que a prévia mostra para ela (para uma etapa da fila, o `peekProject`). */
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

/**
 * O pedido para a IA refazer partes do rascunho do jeito que a pessoa escreveu. Ela manda o rascunho de novo
 * (replaces): as partes já aceitas que mudaram viram etapas de correção; as que esperam decisão vêm na mesma ordem,
 * as pedidas refeitas e as outras como estavam.
 */
export function stepsChangePrompt(p: Proposal, asks: StepAsk[]): string {
  const list = asks.filter((a) => p.steps[a.index] && a.ask.trim()).sort((a, b) => a.index - b.index);
  const lines = [
    `Ajustar partes do rascunho ${p.id} (${quote(p.title)}): o usuário viu cada parte e escreveu o que quer diferente. Mude só estas:`,
    ...list.map(({ index, ask, where }) => {
      const st = p.steps[index];
      const span = where ? `, ${fmtClock(where.start)}–${fmtClock(where.end)}` : '';
      const does = stepDescription(st);
      return `${index + 1}. ${quote(st.label)} (${STATUS_PT[st.status]}${span}): ${ask.trim()}${does ? `\n   Hoje ela faz: ${does}` : ''}`;
    }),
  ];
  const fixes = list.some((a) => p.steps[a.index].status === 'accepted');
  const revived = list.some((a) => ['discarded', 'invalid'].includes(p.steps[a.index].status));
  const order = [
    fixes ? 'primeiro, uma etapa para cada parte já aceita que mudou, corrigindo o que ela deixou no projeto (com o mesmo nome)' : '',
    revived ? 'as partes descartadas que ele pediu de novo, no lugar delas e com o mesmo nome' : '',
    p.steps.some(undecided) ? 'as etapas que ainda esperam decisão, na mesma ordem e com os mesmos nomes: as pedidas refeitas do jeito pedido e as outras como estavam' : '',
  ].filter(Boolean);
  lines.push(
    `Leia get_context (include ["timeline"] e range de cada parte) e chame propose_edit com replaces="${p.id}" e um requestId novo, com: ${order.join('; depois, ')}.`,
    'As etapas aceitas já estão no projeto: não repita. Não mude as outras partes. Termine com uma frase curta.',
  );
  const keep = keepJson(p, new Set(list.map((a) => a.index)));
  if (keep) lines.push(`Etapas que ficam como estavam (as ops que você mandou): ${keep}`);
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
