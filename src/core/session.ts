// Sessão do editor: projeto gravado, histórico (desfazer/refazer), seleção e as
// propostas do Claude em rascunho. É a única porta de entrada para mudar o
// projeto, tanto pela interface quanto pelo MCP.

import { type Op, OpValidationError, TAG_OPS, USER_ONLY_OPS, aiFpsChange, applyOps, describeOp, isTagOnly, touchedClipIds } from './operations';
import { type MediaFacts, withMediaFacts } from './mediaFacts';
import { type Project, type TimelineTag, createProject, findClip } from './model';
import { type Seam, draftSeams, mapTagTime } from './pieces';
import { EPS, SAME_T, round } from './time';
import { speedOf } from './speed';
import { recordAiStep } from './layers';

export type Source = 'user' | 'ai';

/** O que a etapa em rascunho muda, para a linha do tempo, a prévia e o inspetor. */
export interface DraftInfo {
  /** Clipes que as operações do rascunho tocam. */
  clipIds: Set<string>;
  /** Clipes que só existem no rascunho: os criados e os pedaços novos de uma divisão. */
  createdClipIds: Set<string>;
  /** Só os criados (addClip): é o que a linha do tempo pinta como "clipe novo". */
  addedClipIds: Set<string>;
  /** Clipes que o rascunho remove (aparecem tracejados na linha do tempo). */
  removedClipIds: Set<string>;
  keyframeIds: Set<string>;
  /** Faixa "Rascunho da IA": onde estão os pontos e mudanças, não o clipe inteiro. */
  range: { clipId: string; start: number; end: number }[];
  /** Emendas que os cortes do rascunho deixam, com quanto foi tirado em cada uma. */
  seams: Seam[];
  /** O rascunho corta ou empurra clipes: as posições do projeto não valem na view. */
  ripple: boolean;
}

/** Há emenda com `at` entre lo e hi (as emendas vêm ordenadas por `at`). */
function hasSeamIn(seams: Seam[], lo: number, hi: number): boolean {
  let a = 0;
  let b = seams.length;
  while (a < b) {
    const mid = (a + b) >> 1;
    if (seams[mid].at < lo) a = mid + 1;
    else b = mid;
  }
  return a < seams.length && seams[a].at <= hi;
}

/** Há emenda a até SAME_T de `t`. */
const hasSeamAt = (seams: Seam[], t: number) => hasSeamIn(seams, t - SAME_T, t + SAME_T);

const emptyDraftInfo = (): DraftInfo => ({
  clipIds: new Set(),
  createdClipIds: new Set(),
  addedClipIds: new Set(),
  removedClipIds: new Set(),
  keyframeIds: new Set(),
  range: [],
  seams: [],
  ripple: false,
});

export interface HistoryEntry {
  id: string;
  label: string;
  source: Source;
  before: Project;
  after: Project;
  proposalId?: string;
  stepId?: string;
  /** Só mudou etiquetas (nenhum clipe): desfazer e refazer também não desatualizam o rascunho da IA. */
  tagOnly?: boolean;
}

export interface Selection {
  clipIds: string[];
  keyframe?: { clipId: string; prop: string; keyframeId: string };
}

export type StepStatus = 'waiting' | 'draft' | 'accepted' | 'discarded' | 'invalid';

export interface ProposalStep {
  id: string;
  label: string;
  summary: string;
  /** Operações como o Claude pediu (podem ter macros). */
  requested: Op[];
  /** Operações preparadas quando a etapa vira rascunho (macros expandidas, ids fixos). */
  ops: Op[];
  status: StepStatus;
  error?: string;
  /**
   * Impressão digital dos vídeos da linha do tempo em que o Claude escreveu os tempos da etapa (o projeto com as
   * etapas anteriores aplicadas). Se uma anterior for descartada ou a linha do tempo for editada à mão, os tempos dela não valem mais.
   */
  timeBase?: string;
}

export type ProposalStatus = 'active' | 'stale' | 'done' | 'cancelled' | 'superseded';

export interface Proposal {
  id: string;
  requestId: string;
  title: string;
  summary: string;
  createdAt: number;
  baseRevision: number;
  /** Revisão em que o rascunho atual foi montado. Se o projeto mudar fora da proposta, fica desatualizada. */
  expectedRevision: number;
  /** Seleção no momento da proposta. */
  selection: string[];
  /** Clipes que a proposta mexe (alvos + criados). */
  targets: string[];
  steps: ProposalStep[];
  current: number;
  status: ProposalStatus;
  staleReason?: string;
  /** O usuário pediu "refazer com o contexto atual". */
  redoRequested: boolean;
  replaces?: string;
  /** requestIds das chamadas que acrescentaram etapas (idempotência). */
  appendedRequestIds: string[];
  /** Impressão digital do pedido original (mesmo requestId com outro conteúdo é conflito). */
  fingerprint: string;
  /** Aumenta a cada mudança visível (para o Claude esperar decisões). */
  version: number;
  /**
   * Revisão do projeto logo depois de uma edição sua por cima de uma etapa aceita ao editar: o Claude não a vê, então
   * precisa ler o contexto de novo.
   */
  manualRevision?: number;
}

export interface ActivityEntry {
  id: number;
  time: number;
  kind: 'tool' | 'proposal' | 'decision' | 'note' | 'info';
  text: string;
  /** Proposta que originou esta linha; a interface a mostra só na conversa da IA responsável. */
  proposalId?: string;
  /** Ferramenta chamada pelo chat interno. */
  origin?: 'claude' | 'codex';
}

export interface UserNote {
  id: number;
  text: string;
  time: number;
  delivered: boolean;
}

export interface Settings {
  /** Modo econômico: respostas curtas e contexto mínimo. Ligado por padrão. */
  economy: boolean;
  /** Teto (bytes) do contexto que o editor envia por ação. */
  contextCeilingBytes: number;
  /**
   * Aplicar direto: cada etapa da IA entra no projeto na hora (Ctrl+Z desfaz), sem o rascunho
   * de aceitar/descartar. A interface liga por padrão; aqui começa desligado (modo rascunho).
   */
  autoApply: boolean;
  /** Chave de API do Pexels (opcional): a IA busca fotos melhores. Vazia: a busca usa o Openverse, sem chave. */
  pexelsKey: string;
}

export type WaitResult = 'changed' | 'timeout' | 'cancelled' | 'superseded';

/**
 * As propostas de um projeto, guardadas fora da sessão: o Diretor reinicia sozinho ao se atualizar (e pode
 * fechar), e um rascunho da IA que esperava o Aceitar sumia junto, com o get_proposal dando not_found.
 */
export interface SavedProposals {
  /** Revisão do projeto (na sessão) quando foi guardado. */
  revision: number;
  /** Revisão que estava gravada no arquivo, e se havia mudança ainda não gravada. */
  disk: number;
  dirty: boolean;
  proposals: Proposal[];
}

/** Propostas fechadas guardadas (para o get_proposal responder o estado delas depois de reiniciar). */
const KEEP_CLOSED = 3;

export interface ProposeInput {
  requestId?: string;
  baseRevision: number;
  title: string;
  summary?: string;
  steps: { label: string; summary?: string; ops: Op[] }[];
  replaces?: string;
  /** Acrescenta as etapas a uma proposta existente (mostrar cada etapa assim que fica pronta). */
  appendTo?: string;
  /** Com appendTo: o número (a partir de 1) da etapa que ainda espera decisão e dá lugar às etapas deste pedido. */
  replaceStep?: number;
}

export type ProposeResult =
  | { ok: true; proposal: Proposal; reused: boolean }
  | {
      ok: false;
      code: 'stale_revision' | 'invalid_ops' | 'proposal_pending' | 'proposal_closed' | 'bad_request' | 'request_id_conflict';
      message: string;
      details?: unknown;
    };

let seq = 0;
const sid = (p: string) => `${p}${Date.now().toString(36)}${(++seq).toString(36)}`;

function newStep(s: ProposeInput['steps'][number], timeBase?: string): ProposalStep {
  return {
    id: sid('step_'),
    label: typeof s.label === 'string' && s.label.trim() ? s.label.trim().slice(0, 80) : 'Etapa',
    summary: typeof s.summary === 'string' ? s.summary : '',
    requested: s.ops,
    ops: [],
    status: 'waiting',
    timeBase,
  };
}

function hashString(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Impressão digital da linha do tempo dos vídeos: que momento de cada mídia aparece em cada segundo. Não depende dos
 * ids nem da ordem dos clipes, e dividir não a muda, porque nenhum tempo muda.
 */
function timeBaseKey(p: Project): string {
  // Em milissegundos inteiros, como os tempos que as operações gravam: assim um início ou uma duração antigos fora da
  // grade (0,0666…) arredondam igual nas duas metades de uma divisão, que arredonda o início e a duração separados.
  const ms = (t: number) => Math.round(t * 1000);
  // Pedaços da mesma mídia com o mesmo deslocamento (início menos in) mostram o mesmo momento no mesmo segundo: os que
  // se tocam ou se sobrepõem contam como um trecho só, inclusive uma cópia do mesmo vídeo por cima ou por baixo.
  const vids = p.clips
    // Um quadro parado mostra o mesmo momento o tempo todo: conta como outra "mídia" (a do quadro), sem deslocamento.
    .flatMap((c) =>
      c.kind === 'video'
        ? [
            c.freeze
              ? { m: `${c.mediaId}*${ms(c.in)}`, s: ms(c.start), e: ms(c.start) + ms(c.duration), i: ms(c.start) }
              : // Com velocidade, outra "mídia" (o mesmo segundo da tela mostra outro momento) e o deslocamento em segundos da tela.
                speedOf(c) !== 1
                ? { m: `${c.mediaId}x${speedOf(c)}`, s: ms(c.start), e: ms(c.start) + ms(c.duration), i: ms(c.in / speedOf(c)) }
                : { m: c.mediaId, s: ms(c.start), e: ms(c.start) + ms(c.duration), i: ms(c.in) },
          ]
        : [],
    )
    .sort((a, b) => (a.m < b.m ? -1 : a.m > b.m ? 1 : a.s - a.i - (b.s - b.i) || a.s - b.s));
  const runs: string[] = [];
  let run: (typeof vids)[number] | undefined;
  const close = () => run && runs.push(`${run.m}@${run.s}+${run.e - run.s}<${run.i}`);
  for (const v of vids) {
    if (run && v.m === run.m && v.s - v.i === run.s - run.i && v.s <= run.e) run.e = Math.max(run.e, v.e);
    else {
      close();
      run = { ...v };
    }
  }
  close();
  return hashString(runs.sort().join('|'));
}

/** Operações com um tempo da linha do tempo (e não de dentro de um clipe): cortar, dividir, pôr ou mover um clipe num tempo. */
const usesTimelineTime = (ops: Op[]) =>
  ops.some(
    (o) =>
      o?.op === 'removeRanges' ||
      o?.op === 'overlapSeams' ||
      o?.op === 'splitClip' ||
      o?.op === 'freezeFrame' ||
      (o?.op === 'addTemplate' && o.at !== undefined) ||
      (o?.op === 'addBackground' && o.at !== undefined) ||
      ((o?.op === 'addPiece' || o?.op === 'addDrawing' || o?.op === 'addFigure' || o?.op === 'addScene' || o?.op === 'addMap' || o?.op === 'addToMap' || o?.op === 'addChat') && o.at !== undefined) ||
      o?.op === 'click' ||
      (o?.op === 'addEffect' && o.at !== undefined) ||
      (o?.op === 'addSoundEffect' && o.at !== undefined) ||
      (o?.op === 'cameraPass' && o.at !== undefined) ||
      (o?.op === 'addShine' && o.at !== undefined) ||
      (o?.op === 'addClip' && o.clip?.start !== undefined) ||
      (o?.op === 'updateClip' && o.set?.start !== undefined),
  );

/**
 * As ops do rascunho sem as das etiquetas. Um corte da IA leva junto as etiquetas da régua que existiam quando ele foi
 * feito; as gravadas depois (ou tiradas, ou movidas) ficariam de fora, e uma que saiu do projeto quebraria o rascunho
 * inteiro. A view põe as etiquetas de agora no lugar (placeDraftTags).
 */
const draftOps = (step: ProposalStep): Op[] => step.ops.filter((o) => !TAG_OPS.includes(o.op));

/**
 * Edições que não mexem na linha do tempo (importar mídia, faixas, nome do projeto, LUT, etiquetas): com um rascunho da
 * IA aberto, vão para o projeto e o rascunho continua aberto por cima. Qualquer outra entra com o rascunho junto.
 */
const KEEPS_DRAFT: Op['op'][] = ['addMedia', 'removeMedia', 'relinkMedia', 'updateTrack', 'renameProject', 'setVideoKind', 'addLut', 'setCover', ...TAG_OPS];
const keepsDraft = (ops: Op[]) => ops.every((o) => KEEPS_DRAFT.includes(o.op));

export class EditorSession {
  project: Project;
  past: HistoryEntry[] = [];
  future: HistoryEntry[] = [];
  selection: Selection = { clipIds: [] };
  playhead = 0;
  proposals: Proposal[] = [];
  filePath: string | null = null;
  dirty = false;
  activity: ActivityEntry[] = [];
  notes: UserNote[] = [];
  /** Um pedido do celular em andamento: cada etapa da IA entra na hora, mesmo com o "aplicar direto" desligado. */
  applyDirect = false;
  settings: Settings = { economy: true, contextCeilingBytes: 6000, autoApply: false, pexelsKey: '' };
  /**
   * Pedido do assistente para enviar um contexto maior que o teto. `scope` é o
   * que ele pediu (include/range): a resposta do usuário vale para esse pedido.
   */
  contextRequest: { bytes: number; revision: number; scope: string; ceiling: number; status: 'pending' | 'granted' | 'denied' } | null = null;
  /** Aviso curto para a interface (ex.: por que Ctrl+Z não mexeu no projeto). */
  hint: { text: string; at: number } | null = null;
  /** Os clipes que a última etapa aplicada direto pela IA mexeu (a linha do tempo pisca neles). */
  lastAiChange: { clipIds: string[]; at: number } | null = null;
  /** A última etapa da IA que entrou no projeto porque você editou com ela aberta (a interface avisa o Claude de fora). */
  editAccepted: { proposalId: string; title: string; label: string; edit: string; at: number } | null = null;
  /** Aumenta a cada mudança de estado (para a interface re-renderizar). */
  version = 0;
  /** Aumenta a cada projeto carregado (abrir ou novo): a interface limpa o que valia só no anterior. */
  loads = 0;

  private listeners = new Set<() => void>();
  private holding = false;
  private waiters: { id: string; since: number; resolve: (why?: WaitResult) => void }[] = [];
  private viewCache: { key: string; project: Project } | null = null;
  private draftCache: { project: Project; view: Project; step: ProposalStep; info: DraftInfo } | null = null;
  /** Sem etapa em rascunho, draftInfo é sempre este objeto vazio. */
  private readonly noDraft = emptyDraftInfo();
  private activitySeq = 0;
  private noteSeq = 0;
  /** Revisões que só mudaram etiquetas: os clipes são os mesmos da revisão anterior (ver sameClips). */
  private tagRevisions = new Set<number>();
  /** requestId → proposta e conteúdo do pedido (idempotência sem engolir pedidos novos). */
  private requestLog = new Map<string, { proposalId: string; fingerprint: string }>();
  /** Propostas feitas (ou trazidas de volta) com o projeto de agora aberto: as de outro projeto não são guardadas com ele. */
  private ownIds = new Set<string>();
  /** A revisão que está gravada no arquivo (a da sessão sobe ao abrir outro projeto, a do arquivo não). */
  private diskRevision = 0;

  constructor(project?: Project) {
    this.project = project ?? createProject();
  }

  // ---------- eventos ----------
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Várias mudanças seguidas contadas à tela uma vez só, no fim (Aceitar tudo). */
  private together<T>(fn: () => T): T {
    const outer = this.holding;
    this.holding = true;
    try {
      return fn();
    } finally {
      this.holding = outer;
      if (!outer) this.emit();
    }
  }

  private emit(): void {
    if (this.holding) return;
    this.version++;
    for (const fn of this.listeners) fn();
    const ready = this.waiters.filter((w) => {
      const p = this.proposals.find((x) => x.id === w.id);
      return !p || p.version > w.since;
    });
    this.waiters = this.waiters.filter((w) => !ready.includes(w));
    // A espera mais nova responde primeiro: é a que o Claude ainda está lendo e a que leva as notas.
    for (const w of ready.reverse()) w.resolve();
  }

  /** Acorda todas as esperas (nota nova do usuário, projeto trocado), a mais nova primeiro. */
  private wakeAll(): void {
    const all = this.waiters;
    this.waiters = [];
    for (const w of all.reverse()) w.resolve();
  }

  log(kind: ActivityEntry['kind'], text: string, extra: Partial<ActivityEntry> = {}): void {
    this.activity.push({ id: ++this.activitySeq, time: Date.now(), kind, text, ...extra });
    if (this.activity.length > 200) this.activity.splice(0, this.activity.length - 200);
    this.emit();
  }

  // ---------- leitura ----------
  /** Proposta exibida no editor (ativa ou desatualizada), se houver. */
  get openProposal(): Proposal | undefined {
    return this.proposals.find((p) => p.status === 'active' || p.status === 'stale');
  }

  get activeStep(): ProposalStep | undefined {
    const p = this.openProposal;
    if (!p || p.status !== 'active') return undefined;
    const s = p.steps[p.current];
    return s?.status === 'draft' ? s : undefined;
  }

  /** Projeto visto na prévia e na linha do tempo: gravado + rascunho atual. */
  get view(): Project {
    const p = this.openProposal;
    const step = p?.status === 'active' ? this.activeStep : undefined;
    if (!p || !step) return this.project;
    const key = `${this.project.revision}:${p.id}:${p.version}`;
    if (this.viewCache?.key === key) return this.viewCache.project;
    try {
      const ops = draftOps(step);
      const project = this.placeDraftTags(applyOps(this.project, ops).project, ops);
      this.viewCache = { key, project };
      return project;
    } catch {
      return this.project;
    }
  }

  /**
   * As etiquetas da régua no rascunho: com um rascunho que corta ou empurra (os tempos da linha do tempo mudam), cada
   * uma vai para onde está o quadro que ela aponta no projeto gravado. As presas num clipe já andam com ele.
   */
  private placeDraftTags(view: Project, ops: Op[]): Project {
    if (!view.tags?.some((t) => !t.clipId)) return view;
    if (!ops.some((o) => o.op === 'shiftClips') && !draftSeams(this.project, view).length) return view;
    view.tags = view.tags.map((t) => (t.clipId ? t : { ...t, at: mapTagTime(this.project, view, t.at) }));
    return view;
  }

  /**
   * Um instante da linha do tempo na tela (a do rascunho, se ele corta) no projeto gravado: para gravar uma etiqueta da
   * régua no quadro que a pessoa vê. Sem rascunho que corta, é o mesmo.
   */
  toProjectTime(t: number): number {
    return this.draftInfo.ripple ? mapTagTime(this.view, this.project, t) : t;
  }

  /**
   * O `at` no projeto gravado de uma etiqueta presa no clipe `clipId` que, na tela, aponta `at` segundos dentro dele.
   * Sem rascunho é o mesmo. Um rascunho que mexe no tempo de dentro do clipe (aparar o começo, velocidade, dividir...)
   * leva a etiqueta junto, então procura o quadro do clipe gravado que vai parar ali: põe uma etiqueta de teste em
   * cada quadro e aplica o rascunho. null se nenhum vai (esse trecho do clipe só existe no rascunho).
   */
  clipTagAt(clipId: string, at: number): number | null {
    const step = this.activeStep;
    if (!step) return at;
    const c = findClip(this.project, clipId);
    if (!c) return null;
    const frame = 1 / this.project.settings.fps;
    const ops = draftOps(step);
    const land = (ats: number[]): { p: number; v: number }[] => {
      const probes: TimelineTag[] = ats.map((a, i) => ({ id: `probe_${i}`, n: i + 1, color: 'verde', at: a, clipId }));
      try {
        const out = applyOps({ ...this.project, tags: probes }, ops).project;
        return (out.tags ?? []).filter((t) => t.clipId === clipId).map((t) => ({ p: ats[Number(t.id.slice(6))], v: t.at }));
      } catch {
        return [];
      }
    };
    const grid = (a: number, b: number, dt: number) => {
      const out: number[] = [];
      for (let k = 0; a + k * dt <= b + EPS; k++) out.push(round(Math.min(b, a + k * dt)));
      return out;
    };
    // Empate (a etiqueta que passou da ponta do clipe fica na ponta): no começo vale a mais tarde, no fim a mais cedo.
    const early = at < (findClip(this.view, clipId)?.duration ?? c.duration) / 2;
    const pick = (hits: { p: number; v: number }[], best?: { p: number; v: number }) => {
      for (const h of hits) {
        const d = Math.abs(h.v - at) - (best ? Math.abs(best.v - at) : Infinity);
        if (d < -EPS || (Math.abs(d) <= EPS && best && (early ? h.p > best.p : h.p < best.p))) best = h;
      }
      return best;
    };
    // Um quadro por vez (até 1000 testes); num clipe mais longo, primeiro de longe e depois quadro a quadro em volta.
    const dt = Math.max(frame, c.duration / 1000);
    let best = pick(land([...(at >= 0 && at <= c.duration ? [at] : []), ...grid(0, c.duration, dt)]));
    if (best && dt > frame && Math.abs(best.v - at) > frame / 2) best = pick(land(grid(Math.max(0, best.p - dt), Math.min(c.duration, best.p + dt), frame)), best);
    return best && Math.abs(best.v - at) <= frame / 2 + EPS ? best.p : null;
  }

  /**
   * Ids de clipes e pontos que só existem / mudaram no rascunho, emendas e faixa
   * do rascunho. A linha do tempo lê isto a cada quadro: só recalcula quando o
   * projeto, a view ou a etapa ativa mudam.
   */
  get draftInfo(): DraftInfo {
    const step = this.activeStep;
    if (!step) return this.noDraft;
    const view = this.view;
    const cached = this.draftCache;
    if (cached && cached.project === this.project && cached.view === view && cached.step === step) return cached.info;
    const info = this.computeDraftInfo(step, view);
    this.draftCache = { project: this.project, view, step, info };
    return info;
  }

  private computeDraftInfo(step: ProposalStep, view: Project): DraftInfo {
    const out = emptyDraftInfo();
    const all = step.ops;
    for (const id of touchedClipIds(all)) out.clipIds.add(id);
    const inView = new Map(view.clips.map((c) => [c.id, c]));
    const inProject = new Set(this.project.clips.map((c) => c.id));
    for (const o of all) {
      if (o.op === 'addClip' && o.clip.id) {
        out.createdClipIds.add(o.clip.id);
        out.addedClipIds.add(o.clip.id);
      }
      if (o.op === 'splitClip' && o.newId) out.createdClipIds.add(o.newId);
      if (o.op === 'insertFreeze') {
        out.createdClipIds.add(o.newId);
        out.addedClipIds.add(o.newId);
      }
      if (o.op === 'setKeyframe' && o.keyframeId) out.keyframeIds.add(o.keyframeId);
      if (o.op === 'removeClip' && !inView.has(o.clipId) && inProject.has(o.clipId)) out.removedClipIds.add(o.clipId);
    }
    out.seams = draftSeams(this.project, view);
    out.ripple = out.seams.length > 0 || all.some((o) => o.op === 'shiftClips');
    const ranges = new Map<string, { start: number; end: number }>();
    const mark = (id: string, s: number, e: number) => {
      const r = ranges.get(id);
      ranges.set(id, r ? { start: Math.min(r.start, s), end: Math.max(r.end, e) } : { start: s, end: e });
    };
    // Faixa do rascunho: onde estão os pontos/mudanças, não o clipe inteiro. Uma op só fica fora
    // dela onde o chip de uma emenda marca o lugar: a divisão com emenda na borda dividida, o texto
    // encurtado com emenda dentro dele e o vídeo aparado com emenda na borda aparada. Sem emenda
    // (corte no começo ou no fim da linha do tempo, ou num trecho só de texto), a faixa marca os pedaços.
    const keyframeOnly = all.every((o) => ['setKeyframe', 'clearKeyframes', 'retimeGroup', 'removeKeyframe'].includes(o.op));
    for (const o of all) {
      if (o.op === 'splitClip') {
        // A borda é o começo do pedaço da direita. O fim do da esquerda só vale sem ele: esse fim anda
        // quando o mesmo clipe é dividido de novo (um corte divide da direita para a esquerda).
        const left = inView.get(o.clipId);
        const right = o.newId === undefined ? undefined : inView.get(o.newId);
        const edge = right ? right.start : left ? left.start + left.duration : undefined;
        if (edge === undefined || hasSeamAt(out.seams, edge)) continue;
        for (const c of [left, right]) if (c) mark(c.id, c.start, c.start + c.duration);
        continue;
      }
      if (!('clipId' in o) && o.op !== 'addClip') continue;
      if (keyframeOnly && (o.op === 'clearKeyframes' || o.op === 'removeKeyframe')) continue;
      const id = o.op === 'addClip' ? o.clip.id! : (o as { clipId: string }).clipId;
      const c = inView.get(id);
      if (!c) continue;
      let s = c.start;
      let e = c.start + c.duration;
      if (o.op === 'cutTextTime' && hasSeamIn(out.seams, s - SAME_T, e + SAME_T)) continue;
      if (o.op === 'trimClip' && c.kind === 'video' && hasSeamAt(out.seams, o.edge === 'start' ? s : e)) continue;
      if (o.op === 'setKeyframe') s = e = c.start + o.t;
      if (o.op === 'retimeGroup') (s = c.start + o.start), (e = c.start + o.start + o.duration);
      // A transição muda só a janela dela, em volta do corte.
      if (o.op === 'setTransition') (s = e - (o.duration ?? 0.5) / 2), (e = e + (o.duration ?? 0.5) / 2);
      mark(id, s, e);
    }
    for (const [clipId, r] of ranges) out.range.push({ clipId, ...r });
    return out;
  }

  /**
   * Arquivos da Mídia trocados por outros com o mesmo nome: o tamanho, a duração e o som deles são lidos de novo
   * (`facts`, por caminho). Não é uma edição: não entra no desfazer nem muda a revisão (o rascunho da IA segue aberto),
   * e vale também para os passos do desfazer, senão um Ctrl+Z traria a duração do arquivo que não existe mais.
   */
  refreshMedia(facts: ReadonlyMap<string, MediaFacts>): void {
    const seen = new Map<Project, Project>();
    const fresh = (p: Project): Project => {
      let next = seen.get(p);
      if (!next) seen.set(p, (next = withMediaFacts(p, facts)));
      return next;
    };
    const before = this.project;
    this.project = fresh(before);
    if (this.project === before) return;
    const history = (list: HistoryEntry[]) => list.map((h) => ({ ...h, before: fresh(h.before), after: fresh(h.after) }));
    this.past = history(this.past);
    this.future = history(this.future);
    if (JSON.stringify(this.project.media) !== JSON.stringify(before.media)) this.dirty = true;
    this.viewCache = null;
    this.emit();
  }

  // ---------- edição ----------
  /**
   * Ponto de entrada das edições manuais. Com uma etapa da IA em rascunho, você edita o que vê na prévia e na linha do
   * tempo: a etapa entra no projeto (como o Aceitar) e a sua mudança vem por cima, como uma edição comum (Ctrl+Z desfaz a
   * sua e, depois, a da IA); as próximas etapas da proposta seguem como rascunho. O que não mexe na linha do tempo
   * (importar mídia, faixas, etiquetas...) vai para o projeto e o rascunho continua aberto por cima.
   */
  dispatch(ops: Op[], label?: string): { ok: true } | { ok: false; message: string } {
    // Nada a fazer (ex.: botão de áudio sem vídeos): sem histórico vazio e sem mexer no rascunho.
    if (Array.isArray(ops) && ops.length === 0) return { ok: true };
    const name = label ?? (ops.length === 1 ? describeOp(ops[0]) : 'Edição');
    try {
      const p = this.openProposal;
      const step = this.activeStep;
      if (p && step && !keepsDraft(ops)) {
        // Confere a edição no que você vê antes de aceitar: uma edição recusada não aceita nada.
        applyOps(this.view, ops);
        if (this.commitStep(p, step, 'edit')) {
          this.commit(ops, name, 'user', {}, p.id);
          // O Claude não viu esta edição: antes de propor ou acrescentar etapas, ele lê o contexto de novo.
          p.manualRevision = this.project.revision;
          this.editAccepted = { proposalId: p.id, title: p.title, label: step.label, edit: name, at: Date.now() };
          this.advance(p);
          return { ok: true };
        }
        // A etapa não se aplica mais (ficou desatualizada): a edição vai para o projeto como ele está.
      }
      this.commit(ops, name, 'user');
      return { ok: true };
    } catch (e) {
      // Para a interface, só o texto de cada erro, sem o "#0 removeRanges:" que a IA recebe.
      return { ok: false, message: e instanceof OpValidationError ? e.errors.map((x) => x.message).join(' ') : e instanceof Error ? e.message : String(e) };
    }
  }

  /**
   * O resto de uma edição que ficou pronto depois (o caminho de um traço do pincel): se nada mudou desde o passo `step`
   * do desfazer, entra nele, e um Ctrl+Z só desfaz os dois.
   */
  finishStep(step: string, ops: Op[], label?: string): { ok: true } | { ok: false; message: string } {
    const same = this.past.at(-1)?.id === step && !this.openProposal;
    const r = this.dispatch(ops, label);
    const last = this.past.at(-1);
    if (r.ok && same && last && this.past.at(-2)?.id === step) {
      this.past.pop();
      this.past[this.past.length - 1] = { ...this.past.at(-1)!, after: last.after };
    }
    return r;
  }

  /** `keepOpen`: a proposta que segue (a etapa dela acabou de entrar e a próxima ainda vai abrir): não fica desatualizada. */
  private commit(ops: Op[], label: string, source: Source, meta: { proposalId?: string; stepId?: string; aiStep?: { title: string; label: string } } = {}, keepOpen?: string): void {
    const before = this.project;
    const { project } = applyOps(before, ops);
    project.revision = before.revision + 1;
    // Etapa da IA: o projeto guarda o que ela criou ou mudou (aba Camadas). Ctrl+Z tira junto, porque volta o projeto.
    const { aiStep, ...where } = meta;
    if (aiStep && where.stepId) recordAiStep(project, { id: where.stepId, proposalId: where.proposalId ?? '', title: aiStep.title, label: aiStep.label, at: Date.now() }, ops);
    // A pessoa mexeu no projeto que a IA começou: daqui em diante as etapas são decididas uma a uma.
    if (source === 'user' && !keepsDraft(ops)) delete project.startedByAi;
    this.project = project;
    const tagOnly = isTagOnly(ops);
    this.past.push({ id: sid('h'), label, source, before, after: project, ...where, ...(tagOnly ? { tagOnly } : {}) });
    if (this.past.length > 200) this.past.shift();
    this.future = [];
    this.dirty = true;
    this.viewCache = null;
    this.selection = this.cleanSelection(this.selection);
    if (tagOnly) this.keepDraftFresh(before.revision);
    this.checkStale(meta.proposalId ?? keepOpen);
    this.emit();
  }

  /**
   * Só as etiquetas mudaram (de `from` para a revisão atual): os clipes são os mesmos, então o rascunho aberto e a
   * revisão que a IA leu continuam valendo.
   */
  private keepDraftFresh(from: number): void {
    this.tagRevisions.add(this.project.revision);
    const p = this.openProposal;
    if (p?.status === 'active' && p.expectedRevision === from) p.expectedRevision = this.project.revision;
  }

  /** A revisão `base` tem os mesmos clipes da atual: depois dela, só etiquetas mudaram (ou nada). */
  sameClips(base: number): boolean {
    const cur = this.project.revision;
    if (base === cur) return true;
    if (!Number.isInteger(base) || base > cur || cur - base > 200) return false;
    for (let r = base + 1; r <= cur; r++) if (!this.tagRevisions.has(r)) return false;
    return true;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  setHint(text: string): void {
    this.hint = { text, at: Date.now() };
    this.emit();
  }

  /** Com um rascunho da IA aberto, desfaz o projeto embaixo dele: o rascunho continua por cima se ainda couber (ver rebaseDraft). */
  undo(): boolean {
    const e = this.past.pop();
    if (!e) return false;
    const from = this.project.revision;
    this.project = { ...e.before, revision: from + 1 };
    this.future.push(e);
    if (e.tagOnly) this.keepDraftFresh(from);
    this.afterHistoryMove(`Desfeito: ${e.label}`);
    return true;
  }

  redo(): boolean {
    const e = this.future.pop();
    if (!e) return false;
    const from = this.project.revision;
    this.project = { ...e.after, revision: from + 1 };
    this.past.push(e);
    if (e.tagOnly) this.keepDraftFresh(from);
    this.afterHistoryMove(`Refeito: ${e.label}`);
    return true;
  }

  private afterHistoryMove(msg: string): void {
    this.dirty = true;
    this.viewCache = null;
    this.selection = this.cleanSelection(this.selection);
    this.checkStale();
    this.log('info', msg);
  }

  private cleanSelection(s: Selection): Selection {
    const exists = (id: string) => !!findClip(this.view, id) || !!findClip(this.project, id);
    const clipIds = s.clipIds.filter(exists);
    const kf = s.keyframe;
    const kfExists = (p: Project) => !!findClip(p, kf!.clipId)?.props[kf!.prop]?.keyframes.some((k) => k.id === kf!.keyframeId);
    const keyframe = kf && (kfExists(this.view) || kfExists(this.project)) ? kf : undefined;
    return { clipIds, keyframe };
  }

  /** O projeto mudou embaixo do rascunho aberto: ele continua por cima se ainda couber; senão, fica desatualizado. */
  private checkStale(exceptProposalId?: string): void {
    const p = this.openProposal;
    if (!p || p.status !== 'active' || p.id === exceptProposalId) return;
    if (p.expectedRevision !== this.project.revision && !this.rebaseDraft(p)) {
      this.markStale(p, `O projeto mudou (revisão ${p.expectedRevision} → ${this.project.revision}).`);
    }
  }

  /**
   * Põe a etapa em rascunho por cima do projeto de agora (mudou embaixo dela: mídia importada, faixa travada, Ctrl+Z).
   * Só se ela ainda se aplica e, quando tem tempos da linha do tempo (cortar, dividir, pôr num tempo), se a linha do
   * tempo é a mesma em que a IA os escreveu: o mesmo segundo pode já ser outro trecho do vídeo.
   */
  private rebaseDraft(p: Proposal): boolean {
    const s = p.steps[p.current];
    if (!s || s.status !== 'draft') return false;
    if (s.timeBase !== undefined && usesTimelineTime(s.requested) && timeBaseKey(this.project) !== s.timeBase) return false;
    try {
      applyOps(this.project, draftOps(s));
    } catch {
      return false;
    }
    p.expectedRevision = this.project.revision;
    p.version++;
    this.viewCache = null;
    return true;
  }

  private markStale(p: Proposal, reason: string): void {
    p.status = 'stale';
    p.staleReason = reason;
    p.version++;
    this.viewCache = null;
    this.log('proposal', `Rascunho desatualizado: ${reason}`, { proposalId: p.id });
  }

  /** Escolher clipes não mexe no projeto: o rascunho aberto continua valendo. */
  setSelection(sel: Selection): void {
    this.selection = this.cleanSelection(sel);
    this.emit();
  }

  setPlayhead(t: number): void {
    this.playhead = Math.max(0, t);
    this.emit();
  }

  updateSettings(s: Partial<Settings>): void {
    const before = this.settings;
    this.settings = { ...this.settings, ...s };
    // Teto novo ou modo econômico trocado: um pedido ou uma recusa anterior deixa de valer
    // (desligado, a IA vê tudo sem pedir licença, então o cartão pendente sai).
    if (this.settings.contextCeilingBytes !== before.contextCeilingBytes || this.settings.economy !== before.economy) this.contextRequest = null;
    this.emit();
    // Ligou o "aplicar direto" com um rascunho aberto: ele entra no projeto agora (Ctrl+Z desfaz).
    if (this.settings.autoApply && !before.autoApply) {
      const p = this.openProposal;
      if (p?.status === 'active' && this.activeStep) this.acceptStep(p.id, true);
    }
  }

  requestLargerContext(bytes: number, scope = '[]'): void {
    this.contextRequest = { bytes, revision: this.project.revision, scope, ceiling: this.settings.contextCeilingBytes, status: 'pending' };
    this.log('info', 'A IA pediu para ver mais do projeto do que o modo econômico deixa.');
  }

  answerContextRequest(grant: boolean): void {
    if (!this.contextRequest) return;
    this.contextRequest = { ...this.contextRequest, status: grant ? 'granted' : 'denied' };
    this.log('decision', grant ? 'Você deixou a IA ver mais do projeto (uma vez).' : 'Você não deixou a IA ver mais do projeto.');
  }

  addNote(text: string): void {
    const t = text.trim();
    if (!t) return;
    this.notes.push({ id: ++this.noteSeq, text: t, time: Date.now(), delivered: false });
    this.log('note', t);
    // Se o Claude está esperando uma decisão, a nota chega nessa resposta.
    this.wakeAll();
  }

  takeNotes(): string[] {
    const pending = this.notes.filter((n) => !n.delivered);
    for (const n of pending) n.delivered = true;
    return pending.map((n) => n.text);
  }

  // ---------- arquivo ----------
  load(project: Project, filePath: string | null): void {
    this.diskRevision = project.revision;
    this.tagRevisions.clear();
    this.ownIds.clear();
    // A revisão só cresce na sessão: um knownRevision antigo nunca bate com outro conteúdo.
    this.project = { ...project, revision: Math.max(project.revision, this.project.revision + 1) };
    this.past = [];
    this.future = [];
    this.selection = { clipIds: [] };
    this.playhead = 0;
    for (const p of this.proposals) {
      if (p.status !== 'active' && p.status !== 'stale') continue;
      p.status = 'cancelled';
      for (const s of p.steps) if (s.status === 'draft' || s.status === 'waiting') s.status = 'discarded';
      p.version++;
    }
    this.filePath = filePath;
    this.dirty = false;
    this.viewCache = null;
    this.contextRequest = null;
    this.notes = this.notes.filter((n) => n.delivered);
    this.loads++;
    this.emit();
    this.wakeAll();
  }

  /**
   * O arquivo foi gravado. Com `saved` (o projeto que foi gravado), uma mudança feita durante a gravação
   * continua marcada como não salva (o salvar sozinho grava de novo logo depois).
   */
  markSaved(filePath: string, saved?: Project): void {
    this.filePath = filePath;
    this.diskRevision = (saved ?? this.project).revision;
    if (!saved || saved === this.project) this.dirty = false;
    this.emit();
  }

  /** Muda quando o que proposalsToKeep guardaria muda (barato: a interface confere a cada mudança da sessão). */
  get keptProposalsKey(): string {
    let key = '';
    for (const p of this.proposals) if (this.ownIds.has(p.id)) key += `${p.id}:${p.version}:${p.status};`;
    return key && `${this.filePath}|${this.project.revision}|${this.diskRevision}|${this.dirty}|${key}`;
  }

  /**
   * As propostas deste projeto para guardar: a aberta (com as etapas) e as últimas fechadas (só o estado, para o
   * get_proposal). null: nenhuma.
   */
  proposalsToKeep(): SavedProposals | null {
    const own = this.proposals.filter((p) => this.ownIds.has(p.id));
    if (!own.length) return null;
    const open = own.filter((p) => p.status === 'active' || p.status === 'stale');
    const closed = own
      .filter((p) => p.status !== 'active' && p.status !== 'stale')
      .slice(-KEEP_CLOSED)
      .map((p) => ({ ...p, steps: p.steps.map((st) => ({ ...st, requested: [], ops: [] })) }));
    return { revision: this.project.revision, disk: this.diskRevision, dirty: this.dirty, proposals: structuredClone([...closed, ...open]) };
  }

  /**
   * Traz de volta as propostas guardadas deste projeto (logo depois de abrir o arquivo). O rascunho aberto volta
   * igual se o projeto é o mesmo de quando foi guardado; se o projeto mudou, volta desatualizado (o usuário pede
   * para refazer ou descarta). Devolve quantas voltaram.
   */
  restoreProposals(saved: SavedProposals | null | undefined): number {
    if (!saved || !Array.isArray(saved.proposals)) return 0;
    // O que estava guardado era exatamente o arquivo que abriu: nada mudou desde então.
    const same = !saved.dirty && saved.disk === this.diskRevision;
    let n = 0;
    for (const raw of saved.proposals) {
      if (!raw || typeof raw.id !== 'string' || !Array.isArray(raw.steps) || this.proposals.some((p) => p.id === raw.id)) continue;
      const p = structuredClone(raw);
      p.version = (p.version ?? 0) + 1;
      // Guardada por uma versão antiga, com ajustes à mão separados dentro do rascunho: eles passam a fazer parte dele.
      for (const st of p.steps as (ProposalStep & { manualOps?: Op[]; manualMarks?: unknown; manualRedo?: unknown })[]) {
        if (Array.isArray(st.manualOps) && st.manualOps.length) st.ops = [...(st.ops ?? []), ...st.manualOps];
        delete st.manualOps;
        delete st.manualMarks;
        delete st.manualRedo;
      }
      if (p.status === 'active' || p.status === 'stale') {
        // Uma proposta aberta só por vez: a que já está na tela fica.
        if (this.openProposal) continue;
        if (p.expectedRevision === saved.revision) p.expectedRevision = this.project.revision;
        if (p.manualRevision === saved.revision) p.manualRevision = this.project.revision;
        if (p.status === 'active') {
          const step = p.steps[p.current];
          let ok = same;
          if (ok && step?.status === 'draft') {
            try {
              applyOps(this.project, draftOps(step));
            } catch {
              ok = false;
            }
          }
          this.proposals.push(p);
          if (!ok) this.markStale(p, 'O projeto mudou enquanto o Diretor estava fechado.');
        } else this.proposals.push(p);
      } else this.proposals.push(p);
      this.ownIds.add(p.id);
      n++;
    }
    if (n) {
      this.viewCache = null;
      const open = this.openProposal;
      if (open && this.ownIds.has(open.id)) this.log('proposal', `Rascunho de volta: ${open.title}`, { proposalId: open.id });
      else this.emit();
    }
    return n;
  }

  // ---------- propostas ----------
  propose(input: ProposeInput): ProposeResult {
    if (!input || !Array.isArray(input.steps) || input.steps.length === 0 || !input.title) {
      return { ok: false, code: 'bad_request', message: 'Informe title e pelo menos uma etapa (steps) com ops.' };
    }
    const fingerprint = hashString(JSON.stringify([input.baseRevision, input.title, input.steps, input.replaces ?? null, input.appendTo ?? null, ...(input.replaceStep !== undefined ? [input.replaceStep] : [])]));
    const requestId = (typeof input.requestId === 'string' && input.requestId.trim()) || `h_${fingerprint}`;
    const seen = this.requestLog.get(requestId);
    if (seen) {
      const existing = this.proposals.find((p) => p.id === seen.proposalId);
      if (existing && seen.fingerprint === fingerprint) return { ok: true, proposal: existing, reused: true };
      return {
        ok: false,
        code: 'request_id_conflict',
        message: `O requestId "${requestId}" já foi usado num pedido diferente. Use um requestId novo para cada pedido (repita o mesmo só para reenviar exatamente a mesma chamada).`,
        details: { proposalId: seen.proposalId },
      };
    }
    for (let i = 0; i < input.steps.length; i++) {
      const st = input.steps[i];
      if (!st || !Array.isArray(st.ops) || st.ops.length === 0) return { ok: false, code: 'bad_request', message: `Etapa ${i + 1} sem ops.` };
      const blocked = st.ops.find((o) => USER_ONLY_OPS.includes((o as { op?: Op['op'] })?.op as Op['op']));
      if (blocked)
        return {
          ok: false,
          code: 'invalid_ops',
          message: `Etapa ${i + 1}: "${blocked.op}" é só da interface (importar mídia, travar ou esconder faixas). Peça ao usuário para fazer isso no editor.`,
          details: { step: i + 1 },
        };
      const fps = aiFpsChange(st.ops, this.project);
      if (fps) return { ok: false, code: 'invalid_ops', message: `Etapa ${i + 1}: ${fps}`, details: { step: i + 1 } };
    }
    if (input.replaceStep !== undefined && !input.appendTo) return { ok: false, code: 'bad_request', message: 'replaceStep vale com appendTo (o id da proposta em que a etapa está).' };
    if (input.appendTo) {
      const r = this.appendSteps(input, input.appendTo, requestId);
      if (r.ok) this.requestLog.set(requestId, { proposalId: r.proposal.id, fingerprint });
      return r;
    }

    if (!this.sameClips(input.baseRevision)) {
      return {
        ok: false,
        code: 'stale_revision',
        message: `A revisão do projeto agora é ${this.project.revision} (você usou ${input.baseRevision}). Leia o contexto de novo.`,
        details: { revision: this.project.revision },
      };
    }
    const open = this.openProposal;
    if (open && open.status === 'active' && open.id !== input.replaces) {
      return {
        ok: false,
        code: 'proposal_pending',
        message: `Há uma proposta aguardando decisão (${open.id}). Espere a decisão ou use replaces.`,
        details: { proposalId: open.id },
      };
    }
    // Simulação: todas as etapas, em ordem, precisam ser válidas.
    const targets = new Set<string>();
    const simulated = this.simulateSteps(this.project, input.steps, 0);
    if (!simulated.ok) return simulated;
    simulated.targets.forEach((id) => targets.add(id));
    for (const p of this.proposals) {
      if ((p.status === 'active' || p.status === 'stale') && (p.id === input.replaces || p.status === 'stale')) {
        p.status = 'superseded';
        for (const st of p.steps) if (st.status === 'draft' || st.status === 'waiting') st.status = 'discarded';
        p.version++;
      }
    }
    const proposal: Proposal = {
      id: sid('prop_'),
      requestId,
      title: input.title,
      summary: input.summary ?? '',
      createdAt: Date.now(),
      baseRevision: this.project.revision,
      expectedRevision: this.project.revision,
      selection: [...this.selection.clipIds],
      targets: [...targets],
      steps: input.steps.map((st, i) => newStep(st, simulated.bases[i])),
      current: -1,
      status: 'active',
      redoRequested: false,
      replaces: input.replaces,
      appendedRequestIds: [],
      fingerprint,
      version: 1,
    };
    this.proposals.push(proposal);
    this.ownIds.add(proposal.id);
    this.requestLog.set(requestId, { proposalId: proposal.id, fingerprint });
    this.log('proposal', `Proposta: ${proposal.title} (${proposal.steps.length} etapa${proposal.steps.length > 1 ? 's' : ''})`, { proposalId: proposal.id });
    this.advance(proposal);
    return { ok: true, proposal, reused: false };
  }

  /** Valida etapas em sequência sobre `base`. `bases[i]` é a linha do tempo em que a etapa i foi escrita. */
  private simulateSteps(
    base: Project,
    steps: ProposeInput['steps'],
    offset: number,
  ): { ok: true; targets: string[]; bases: string[] } | { ok: false; code: 'invalid_ops'; message: string; details: unknown } {
    let sim = base;
    const targets = new Set<string>();
    const bases: string[] = [];
    for (let i = 0; i < steps.length; i++) {
      bases.push(timeBaseKey(sim));
      try {
        const r = applyOps(sim, steps[i].ops);
        sim = r.project;
        touchedClipIds(r.applied).forEach((id) => targets.add(id));
      } catch (e) {
        if (e instanceof OpValidationError)
          return { ok: false, code: 'invalid_ops', message: `Etapa ${offset + i + 1}: ${e.message}`, details: { step: offset + i + 1, errors: e.errors } };
        // Qualquer outro erro também é culpa das ops recebidas: responde em vez de quebrar.
        return { ok: false, code: 'invalid_ops', message: `Etapa ${offset + i + 1}: operação malformada (${e instanceof Error ? e.message : String(e)}).`, details: { step: offset + i + 1 } };
      }
    }
    return { ok: true, targets: [...targets], bases };
  }

  /** Base para simular ou conferir privadamente etapas que serão acrescentadas à proposta. */
  proposalAppendBase(appendTo: string, baseRevision: number, replaceStep?: number): { ok: true; proposal: Proposal; project: Project } | Extract<ProposeResult, { ok: false }> {
    const p = this.proposals.find((x) => x.id === appendTo);
    if (!p) return { ok: false, code: 'bad_request', message: `Proposta "${appendTo}" não encontrada.` };
    if (p.status !== 'active' && p.status !== 'done') {
      // Mesma orientação do get_proposal: nunca refazer por conta própria.
      const message =
        p.status === 'stale'
          ? p.redoRequested
            ? `O usuário pediu para refazer: leia get_context e chame propose_edit com replaces="${p.id}" e um requestId novo.`
            : 'O usuário mexeu no projeto e esta proposta ficou desatualizada. Não refaça por conta própria: espere com get_proposal (waitSeconds) até o usuário pedir "refazer".'
          : p.status === 'cancelled'
            ? 'Esta proposta foi descartada ou cancelada. Não a proponha de novo a menos que o usuário peça.'
            : 'Esta proposta foi substituída por uma mais nova; continue por ela.';
      return { ok: false, code: 'proposal_closed', message, details: { status: p.status, redoRequested: p.redoRequested } };
    }
    // Uma edição sua por cima de uma etapa aceita ao editar mudou o projeto de um jeito que o Claude não viu.
    if (p.manualRevision !== undefined && baseRevision < p.manualRevision) {
      return {
        ok: false,
        code: 'stale_revision',
        message: `O usuário editou à mão por cima do rascunho (que entrou no projeto): leia get_context de novo (revisão ${this.project.revision}) antes de acrescentar etapas.`,
        details: { revision: this.project.revision },
      };
    }
    // Só as decisões desta proposta podem ter mudado a revisão desde então.
    if (!this.sameClips(baseRevision) && p.expectedRevision !== this.project.revision) {
      return {
        ok: false,
        code: 'stale_revision',
        message: `A revisão do projeto agora é ${this.project.revision} (você usou ${baseRevision}). Leia o contexto de novo.`,
        details: { revision: this.project.revision },
      };
    }
    const open = this.openProposal;
    // Uma proposta aberta por vez: não reabre uma concluída enquanto outra (ativa ou desatualizada) espera o usuário.
    if (p.status === 'done' && open && open.id !== p.id) {
      return {
        ok: false,
        code: 'proposal_pending',
        message:
          open.status === 'active'
            ? `Há outra proposta aguardando decisão (${open.id}).`
            : `Há uma proposta desatualizada aberta (${open.id}). Espere o usuário decidir (get_proposal com waitSeconds).`,
        details: { proposalId: open.id, status: open.status },
      };
    }
    if (replaceStep !== undefined) {
      const s = p.steps[replaceStep - 1];
      if (!Number.isInteger(replaceStep) || !s) return { ok: false, code: 'bad_request', message: `replaceStep: esta proposta tem etapas de 1 a ${p.steps.length}.` };
      if (s.status !== 'waiting' && s.status !== 'draft')
        return { ok: false, code: 'bad_request', message: `A etapa ${replaceStep} ("${s.label}") já foi decidida (${s.status}): mande a correção como etapa nova (appendTo sem replaceStep).`, details: { step: replaceStep, status: s.status } };
    }
    // Base da simulação: projeto + rascunho atual + etapas ainda na fila (trocando uma etapa, só as de antes dela).
    let project = replaceStep === undefined ? this.view : this.project;
    for (const [i, s] of p.steps.entries()) {
      if (replaceStep !== undefined && i >= replaceStep - 1) break;
      if (s.status !== 'waiting' && !(replaceStep !== undefined && s.status === 'draft')) continue;
      try {
        project = applyOps(project, s.requested).project;
      } catch {
        /* a etapa da fila será marcada inválida quando chegar a vez dela */
      }
    }
    return { ok: true, proposal: p, project };
  }

  /**
   * Acrescenta etapas a uma proposta: o Claude pode mandar a primeira etapa
   * assim que ela fica pronta e as seguintes depois.
   */
  private appendSteps(input: ProposeInput, appendTo: string, requestId: string): ProposeResult {
    const base = this.proposalAppendBase(appendTo, input.baseRevision, input.replaceStep);
    if (!base.ok) return base;
    const p = base.proposal;
    if (input.replaceStep !== undefined) return this.replaceStep(p, base.project, input, input.replaceStep - 1, requestId);
    const simulated = this.simulateSteps(base.project, input.steps, p.steps.length);
    if (!simulated.ok) return simulated;
    for (const id of simulated.targets) if (!p.targets.includes(id)) p.targets.push(id);
    const firstNew = p.steps.length;
    p.steps.push(...input.steps.map((st, i) => newStep(st, simulated.bases[i])));
    p.appendedRequestIds.push(requestId);
    p.version++;
    this.log('proposal', `Mais ${input.steps.length} etapa${input.steps.length > 1 ? 's' : ''} em: ${p.title}`, { proposalId: p.id });
    if (p.status === 'done') {
      p.status = 'active';
      p.current = firstNew - 1;
      this.advance(p);
    } else this.emit();
    return { ok: true, proposal: p, reused: false };
  }

  /** Troca uma etapa que ainda espera (as outras ficam como estão, se ainda valerem depois da troca). */
  private replaceStep(p: Proposal, before: Project, input: ProposeInput, at: number, requestId: string): ProposeResult {
    const rest = p.steps.slice(at + 1);
    const fresh = this.simulateSteps(before, input.steps, at);
    if (!fresh.ok) return fresh;
    const all = this.simulateSteps(before, [...input.steps, ...rest.map((s) => ({ label: s.label, ops: s.requested }))], at);
    if (!all.ok) return { ...all, message: `Com a etapa trocada, uma seguinte deixa de valer. ${all.message}` };
    const was = p.steps[at];
    p.steps.splice(at, 1, ...input.steps.map((st, i) => newStep(st, all.bases[i])));
    rest.forEach((s, i) => {
      if (s.timeBase !== undefined) s.timeBase = all.bases[input.steps.length + i];
    });
    for (const id of all.targets) if (!p.targets.includes(id)) p.targets.push(id);
    p.appendedRequestIds.push(requestId);
    p.version++;
    this.viewCache = null;
    this.log('proposal', `Etapa "${was.label}" trocada em: ${p.title}`, { proposalId: p.id });
    if (was.status === 'draft') {
      p.current = at - 1;
      this.advance(p);
    } else this.emit();
    return { ok: true, proposal: p, reused: false };
  }

  /** Prepara a próxima etapa pendente como rascunho. */
  private advance(p: Proposal): void {
    for (let i = p.current + 1; i < p.steps.length; i++) {
      const s = p.steps[i];
      if (s.status !== 'waiting') continue;
      p.current = i;
      // Os tempos da linha do tempo desta etapa (cortes, divisões, o início de um clipe) eram da linha que as anteriores
      // deixariam: uma anterior descartada ou uma edição sua muda essa linha, e o mesmo segundo já é outro trecho do vídeo.
      if (s.timeBase !== undefined && usesTimelineTime(s.requested) && timeBaseKey(this.project) !== s.timeBase) {
        this.markStale(p, `Uma etapa anterior foi descartada ou você editou a linha do tempo, e os tempos da etapa "${s.label}" eram da linha do tempo de antes. Peça para refazer com o contexto atual.`);
        this.emit();
        return;
      }
      try {
        s.ops = applyOps(this.project, s.requested).applied;
        s.status = 'draft';
        // Ids definitivos (clipes criados nesta etapa) passam a contar como alvos da proposta.
        for (const id of touchedClipIds(s.ops)) if (!p.targets.includes(id)) p.targets.push(id);
        p.expectedRevision = this.project.revision;
        p.version++;
        this.viewCache = null;
        // Um clipe que a própria etapa tirou não está na view: seleciona o primeiro que ficou.
        const firstTarget = touchedClipIds(s.ops).find((id) => findClip(this.view, id));
        if (firstTarget && !this.selection.clipIds.length) this.selection = { clipIds: [firstTarget] };
        this.emit();
        // Aplicar direto: a etapa entra no projeto na hora, sem esperar o Aceitar (Ctrl+Z desfaz).
        if (this.settings.autoApply || this.applyDirect) this.acceptStep(p.id, true);
        return;
      } catch (e) {
        s.status = 'invalid';
        s.error = e instanceof Error ? e.message : String(e);
        this.log('proposal', `Etapa "${s.label}" não pode ser aplicada: ${s.error}`, { proposalId: p.id });
      }
    }
    p.current = p.steps.length;
    p.status = 'done';
    p.version++;
    this.viewCache = null;
    this.log('proposal', `Proposta concluída: ${p.title}`, { proposalId: p.id });
  }

  acceptStep(proposalId?: string, auto = false): boolean {
    const p = proposalId ? this.proposals.find((x) => x.id === proposalId) : this.openProposal;
    if (!p || p.status !== 'active') return false;
    const s = p.steps[p.current];
    if (!s || s.status !== 'draft') return false;
    if (!this.commitStep(p, s, auto ? 'auto' : 'user')) return false;
    this.advance(p);
    return true;
  }

  /**
   * Aceitar tudo: só num projeto criado pela IA e ainda só com o que ela fez (não há trabalho da pessoa para estragar), e
   * com mais de uma etapa esperando.
   */
  canAcceptAll(p: Proposal | undefined = this.openProposal): boolean {
    return !!p && p.status === 'active' && this.project.startedByAi === true && p.steps.filter((s) => s.status === 'draft' || s.status === 'waiting').length > 1;
  }

  /** Aceita a etapa aberta e as que esperam, na ordem. Para na primeira que não se aplica mais. Devolve quantas entraram. */
  acceptAll(proposalId?: string): number {
    const p = proposalId ? this.proposals.find((x) => x.id === proposalId) : this.openProposal;
    if (!p || !this.canAcceptAll(p)) return 0;
    // A tela refaz tudo a cada mudança: num anúncio de mil camadas, etapa por etapa travava por 10 s.
    return this.together(() => {
      let n = 0;
      while (this.acceptStep(p.id)) n++;
      return n;
    });
  }

  /**
   * Grava a etapa em rascunho no projeto (sem abrir a próxima): pelo Aceitar (`user`), pelo "aplicar direto" (`auto`)
   * ou porque você editou com ela aberta (`edit`). Se ela não se aplica mais, a proposta fica desatualizada.
   */
  private commitStep(p: Proposal, s: ProposalStep, how: 'user' | 'auto' | 'edit'): boolean {
    try {
      // As etiquetas da régua vão para onde a view mostrou (o mesmo quadro de antes do corte).
      const placed = new Map((this.view.tags ?? []).map((t) => [t.id, t.at]));
      const moved: Op[] = (this.project.tags ?? []).flatMap((t) => {
        const at = placed.get(t.id);
        return !t.clipId && at !== undefined && Math.abs(at - t.at) > EPS ? [{ op: 'updateTag' as const, tagId: t.id, set: { at } }] : [];
      });
      this.commit([...draftOps(s), ...moved], `Claude: ${s.label}`, 'ai', { proposalId: p.id, stepId: s.id, aiStep: { title: p.title, label: s.label } });
    } catch (e) {
      this.markStale(p, `O rascunho não se aplica mais: ${e instanceof Error ? e.message : e}`);
      return false;
    }
    s.status = 'accepted';
    p.expectedRevision = this.project.revision;
    p.version++;
    if (how === 'auto') this.lastAiChange = { clipIds: touchedClipIds(s.ops), at: Date.now() };
    this.log('decision', how === 'auto' ? `Aplicado: ${s.label} (Ctrl+Z desfaz)` : how === 'edit' ? `Aceito ao editar: ${s.label}` : `Aceito: ${s.label}`, { proposalId: p.id });
    return true;
  }

  discardStep(proposalId?: string): boolean {
    const p = proposalId ? this.proposals.find((x) => x.id === proposalId) : this.openProposal;
    if (!p || (p.status !== 'active' && p.status !== 'stale')) return false;
    if (p.status === 'stale') {
      p.status = 'cancelled';
      for (const s of p.steps) if (s.status === 'draft' || s.status === 'waiting') s.status = 'discarded';
      p.version++;
      this.log('decision', `Proposta descartada: ${p.title}`, { proposalId: p.id });
      return true;
    }
    const s = p.steps[p.current];
    if (!s || s.status !== 'draft') return false;
    s.status = 'discarded';
    p.version++;
    this.log('decision', `Descartado: ${s.label}`, { proposalId: p.id });
    this.advance(p);
    return true;
  }

  requestRedo(proposalId?: string): boolean {
    const p = proposalId ? this.proposals.find((x) => x.id === proposalId) : this.openProposal;
    if (!p || p.status !== 'stale') return false;
    p.redoRequested = true;
    p.version++;
    this.log('decision', 'Pedido à IA: refazer a proposta com o contexto atual.', { proposalId: p.id });
    return true;
  }

  cancelProposal(proposalId: string): boolean {
    const p = this.proposals.find((x) => x.id === proposalId);
    if (!p || (p.status !== 'active' && p.status !== 'stale')) return false;
    p.status = 'cancelled';
    for (const s of p.steps) if (s.status === 'draft' || s.status === 'waiting') s.status = 'discarded';
    p.version++;
    this.viewCache = null;
    this.log('proposal', `Proposta cancelada: ${p.title}`, { proposalId: p.id });
    return true;
  }

  /**
   * Resolve quando a proposta mudar (decisão, ajuste, desatualização, nota), no
   * tempo limite, se quem espera desistir (`signal`) ou se uma espera mais nova
   * pela mesma proposta assumir: quem desistiu não leva as notas do usuário.
   */
  waitForProposal(id: string, sinceVersion: number, timeoutMs: number, signal?: AbortSignal): Promise<WaitResult> {
    const p = this.proposals.find((x) => x.id === id);
    if (signal?.aborted) return Promise.resolve('cancelled');
    if (!p || p.version > sinceVersion) return Promise.resolve('changed');
    for (const old of this.waiters.filter((x) => x.id === id)) old.resolve('superseded');
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = (why: WaitResult = 'changed') => {
        this.waiters = this.waiters.filter((x) => x !== w);
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(why);
      };
      const onAbort = () => done('cancelled');
      const w = { id, since: sinceVersion, resolve: done };
      this.waiters.push(w);
      timer = setTimeout(() => done('timeout'), timeoutMs);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
}

