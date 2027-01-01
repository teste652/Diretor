// Etapas de um pedido no chat da IA: o que já foi feito, o que está acontecendo agora e,
// principalmente, o que a pessoa precisa fazer em seguida (e onde clicar).
//
// Um vídeo novo passa por: Resumo (Completar pedido) → Roteiro (Roteiro antes) → Montagem
// (a IA edita) → Revisão (Aceitar/Descartar, quando o Aplicar direto está desligado).
// Cada etapa só aparece quando está ligada. Pedidos simples ("anima o título") não têm
// barra de etapas: só o aviso do que fazer, quando há algo para a pessoa decidir.

export type FlowStepId = 'resumo' | 'roteiro' | 'montagem' | 'revisao';
export const FLOW_LABEL: Record<FlowStepId, string> = { resumo: 'Resumo', roteiro: 'Roteiro', montagem: 'Montagem', revisao: 'Revisão' };
const ORDER: FlowStepId[] = ['resumo', 'roteiro', 'montagem', 'revisao'];

/** O cartão que pede a ação da pessoa (o chat rola até ele). */
export type FlowTarget = 'brief' | 'storyboard' | 'proposal' | 'context';

/** Um pedido de vídeo novo em andamento. */
export interface Flow {
  steps: FlowStepId[];
  startedAt: number;
}

export interface FlowState {
  flow: Flow | null;
  /** O resumo do Completar pedido está na tela, esperando. */
  briefPending: boolean;
  /** A IA está respondendo. */
  running: boolean;
  /** O roteiro desta conversa feito depois do início do pedido. */
  storyboard: 'pending' | 'approved' | null;
  /** O roteiro veio com os prints de cada momento. */
  storyboardShots?: boolean;
  /** A proposta aberta: em rascunho (Aceitar/Descartar) ou desatualizada. */
  proposal: 'draft' | 'stale' | null;
  /** Etapa da proposta aberta (contando de 1). */
  proposalStep?: { current: number; total: number };
  /** O modo econômico pediu licença para a IA ver mais do projeto. */
  contextRequest: boolean;
  /** Edições aceitas ou aplicadas desde o início do pedido. */
  applied: number;
  /** "Claude" ou "Codex". */
  ai: string;
  /** O roteiro é do Claude de fora (Claude Desktop ou Claude Code): ele não roda aqui, recebe pela caixa dele. */
  outside?: boolean;
  /** O ajuste (ou o pedido de outro roteiro) já foi mandado ao Claude de fora. */
  storyboardSent?: boolean;
}

export interface FlowView {
  /** As etapas do vídeo novo (sem pedido de vídeo novo, nenhuma). */
  steps: { id: FlowStepId; label: string; state: 'done' | 'current' | 'todo' }[] | null;
  /** De quem é a vez: da pessoa (destaque), da IA (esperar) ou acabou. */
  turn: 'you' | 'ai' | 'done';
  title: string;
  detail: string;
  target: FlowTarget | null;
}

/** As etapas de um vídeo novo, pelo que está ligado no chat. */
export function flowSteps(o: { brief: boolean; storyboard: boolean; autoApply: boolean }): FlowStepId[] {
  return ORDER.filter((id) => (id === 'resumo' ? o.brief : id === 'roteiro' ? o.storyboard : id === 'revisao' ? !o.autoApply : true));
}

/** O que mostrar no guia do chat agora (null: nada para guiar). */
export function flowView(s: FlowState): FlowView | null {
  const steps = s.flow?.steps ?? null;
  // Onde a IA está trabalhando: no roteiro (se ele ainda não veio) ou na montagem.
  const working: FlowStepId = steps?.includes('roteiro') && !s.storyboard ? 'roteiro' : 'montagem';
  let at: FlowStepId;
  let turn: FlowView['turn'];
  let title: string;
  let detail: string;
  let target: FlowTarget | null = null;
  if (s.contextRequest) {
    at = working;
    turn = 'you';
    title = 'A IA quer ver mais do projeto';
    detail = 'Clique em “Autorizar uma vez” para ela continuar, ou em “Recusar”.';
    target = 'context';
  } else if (s.briefPending) {
    at = 'resumo';
    turn = 'you';
    title = 'Confira o resumo do pedido';
    detail = 'Escolha o estilo, ajuste o que quiser e clique no botão azul do resumo.';
    target = 'brief';
  } else if (s.storyboard === 'pending' && s.storyboardSent) {
    at = 'roteiro';
    turn = 'ai';
    title = 'Esperando os prints novos';
    detail = 'O seu pedido foi para o Claude Desktop. Os prints novos aparecem aqui.';
  } else if (s.storyboard === 'pending') {
    at = 'roteiro';
    turn = 'you';
    title = s.storyboardShots ? 'Confira os prints de cada momento' : 'Aprove o roteiro';
    detail = s.storyboardShots ? 'É assim que você imagina? Clique em “Aprovar e montar”, ou escreva o ajuste embaixo do print.' : 'Confira os quadros e clique em “Aprovar e montar”.';
    target = 'storyboard';
  } else if (s.proposal === 'draft') {
    at = 'revisao';
    turn = 'you';
    const st = s.proposalStep && s.proposalStep.total > 1 ? ` (etapa ${s.proposalStep.current} de ${s.proposalStep.total})` : '';
    title = `Revise a edição${st}`;
    detail = 'Veja na prévia e clique em “Aceitar” ou “Descartar”.';
    target = 'proposal';
  } else if (s.proposal === 'stale') {
    at = 'revisao';
    turn = 'you';
    title = 'A edição ficou desatualizada';
    detail = 'O projeto mudou depois da proposta. Clique em “Refazer com contexto atual” ou descarte.';
    target = 'proposal';
  } else if (s.running) {
    if (!steps) return null; // pedido simples: os pontinhos no chat já mostram que a IA está trabalhando
    at = working;
    turn = 'ai';
    title = at === 'roteiro' ? `${s.ai} está preparando o roteiro…` : `${s.ai} está montando o vídeo…`;
    detail = 'Pode esperar aqui. Se lembrar de algo, escreva na caixa: ele lê enquanto trabalha.';
  } else if (steps) {
    if (s.applied > 0) {
      at = 'revisao';
      turn = 'done';
      title = 'Vídeo montado';
      detail =
        s.storyboard === 'approved'
          ? 'Confira na prévia. Para mudar só um pedaço, clique num trecho do roteiro. Ficou como você quer? “Tudo pronto” faz o vídeo final.'
          : 'Confira na prévia. Para mudar algo, é só pedir na caixa.';
    } else if (s.outside) {
      // O Claude de fora não roda aqui: ele recebe o que a pessoa mandou quando consultar o Diretor.
      at = working;
      turn = 'ai';
      title = 'Esperando o Claude Desktop';
      detail = 'Ele recebe o que você mandou quando consultar o Diretor. O que ele fizer aparece aqui.';
    } else {
      // A IA parou sem o próximo passo (fez uma pergunta, por exemplo).
      at = working;
      turn = 'you';
      title = `${s.ai} respondeu`;
      detail = 'Leia a resposta e responda na caixa abaixo.';
    }
  } else return null;

  if (!steps) return { steps: null, turn, title, detail, target };
  // Uma etapa que apareceu no meio (ex.: desligou o Aplicar direto) entra na ordem certa.
  const list = steps.includes(at) || turn === 'done' ? steps : ORDER.filter((id) => steps.includes(id) || id === at);
  const i = turn === 'done' ? list.length : list.indexOf(at);
  return {
    steps: list.map((id, k) => ({ id, label: FLOW_LABEL[id], state: k < i ? 'done' : k === i ? 'current' : 'todo' })),
    turn,
    title,
    detail,
    target,
  };
}

/** Quantas edições foram aceitas ou aplicadas desde um momento (pelas linhas de decisão do editor). */
export function appliedSince(activity: { time: number; kind: string; text: string }[], since: number): number {
  return activity.filter((a) => a.kind === 'decision' && a.time >= since && /^(Aplicado|Aceito):/.test(a.text)).length;
}

/**
 * Quanto rolar para mostrar um cartão: inteiro quando cabe (com o máximo da conversa acima dele),
 * ou com o começo dele no alto quando não cabe. `top` e `bottom` são as bordas do cartão no
 * conteúdo rolável; `view` é a área visível (já sem a barra fixa do alto, `reserved`).
 */
export function scrollForCard(card: { top: number; bottom: number }, view: { scrollTop: number; height: number; reserved: number }, gap = 8): number {
  const room = view.height - view.reserved - gap * 2;
  const height = card.bottom - card.top;
  if (height <= room) return Math.max(0, card.bottom + gap - view.height);
  return Math.max(0, card.top - view.reserved - gap);
}
