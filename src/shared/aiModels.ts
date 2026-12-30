// Modelos e níveis de raciocínio que a pessoa escolhe no alto do chat. Fica fora do
// processo principal para a tela e o main usarem a mesma lista (e a mesma checagem:
// só valores daqui viram argumento do Claude Code ou do Codex).

export type AiKind = 'claude' | 'codex';

export interface ModelOption {
  id: string;
  label: string;
  /** Uma frase, para a pessoa saber quando usar. */
  hint: string;
  /** Pode gastar créditos extras da conta (o Diretor avisa antes de escolher). */
  credits?: boolean;
}

/**
 * Claude Code: os apelidos sempre apontam para a versão mais nova de cada família,
 * então a lista não fica velha. `default` volta para o padrão da conta.
 * Fonte: https://code.claude.com/docs/en/model-config
 */
export const CLAUDE_MODELS: ModelOption[] = [
  { id: 'default', label: 'Padrão da conta', hint: 'O modelo que a sua conta usa normalmente.' },
  {
    id: 'fable',
    label: 'Fable',
    hint: 'O mais capaz, para pedidos grandes e longos. Mais lento e, dependendo do plano, gasta créditos extras.',
    credits: true,
  },
  { id: 'opus', label: 'Opus', hint: 'Muito capaz e equilibrado: bom para o dia a dia.' },
  { id: 'sonnet', label: 'Sonnet', hint: 'Mais rápido, para pedidos comuns.' },
  { id: 'haiku', label: 'Haiku', hint: 'O mais rápido, para pedidos simples.' },
];

/**
 * Codex: nomes da lista da OpenAI para o Codex (dezembro de 2026). "Padrão" deixa o
 * próprio Codex escolher (ou usa o `model` da configuração dele).
 */
export const CODEX_MODELS: ModelOption[] = [
  { id: 'default', label: 'Padrão do Codex', hint: 'O modelo que o Codex escolhe, ou o que está na configuração dele.' },
  { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol', hint: 'Modelo da OpenAI para o Codex.' },
  { id: 'gpt-6.2-astra', label: 'gpt-6.2-astra', hint: 'Modelo da OpenAI para o Codex.' },
  { id: 'gpt-6.1-sol', label: 'gpt-6.1-sol', hint: 'Modelo da OpenAI para o Codex.' },
  { id: 'gpt-6.1-terra', label: 'gpt-6.1-terra', hint: 'Modelo da OpenAI para o Codex.' },
  { id: 'gpt-6-astra', label: 'gpt-6-astra', hint: 'Modelo da OpenAI para o Codex.' },
  { id: 'gpt-6-luna', label: 'gpt-6-luna', hint: 'Modelo da OpenAI para o Codex.' },
];

export const MODELS: Record<AiKind, ModelOption[]> = { claude: CLAUDE_MODELS, codex: CODEX_MODELS };

export function isCodexModelId(id: unknown): id is string {
  return typeof id === 'string' && id !== 'default' && /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(id);
}

export function codexOptions(catalog: string[] | null): ModelOption[] {
  if (!catalog) return CODEX_MODELS;
  return [CODEX_MODELS[0], ...catalog.map((id) => ({ id, label: id, hint: 'Modelo disponível no seu Codex.' }))];
}

/** `auto` não manda nada: vale o padrão do modelo. */
export type Effort = 'low' | 'auto' | 'high' | 'xhigh';

export const EFFORTS: { id: Effort; label: string; hint: string }[] = [
  { id: 'low', label: 'Rápido', hint: 'Pensa menos e responde mais rápido. Bom para pedidos simples.' },
  { id: 'auto', label: 'Normal', hint: 'O padrão do modelo.' },
  { id: 'high', label: 'Profundo', hint: 'Pensa mais antes de responder. Mais lento.' },
  { id: 'xhigh', label: 'Máximo', hint: 'Pensa o máximo. Bem mais lento e gasta mais do seu plano.' },
];

export interface ModelPref {
  model: string;
  effort: Effort;
}

export const DEFAULT_PREF: ModelPref = { model: 'default', effort: 'auto' };

export function isModel(kind: AiKind, id: unknown): id is string {
  return typeof id === 'string' && MODELS[kind].some((m) => m.id === id);
}

export function isEffort(e: unknown): e is Effort {
  return typeof e === 'string' && EFFORTS.some((x) => x.id === e);
}

/** Preferência guardada (ou vinda da tela) com tudo conferido: o que não for da lista vira o padrão. */
export function cleanPref(kind: AiKind, p: unknown, options = MODELS[kind]): ModelPref {
  const o = (p ?? {}) as Partial<ModelPref>;
  const model = options.find((m) => m.id === o.model)?.id ?? DEFAULT_PREF.model;
  return { model, effort: isEffort(o.effort) ? o.effort : DEFAULT_PREF.effort };
}

/** Quem respondeu uma análise: o modelo que o programa informou (null: ele não disse) e o raciocínio pedido. */
export interface AnsweredBy extends Pick<ModelPref, 'effort'> {
  kind: AiKind;
  model: string | null;
}

export const effortLabel = (e: Effort): string => EFFORTS.find((x) => x.id === e)?.label ?? 'Normal';

/** "Opus 5.5 · raciocínio Máximo" */
export function answeredByText(by: AnsweredBy): string {
  return `${by.model ? modelLabel(by.model) : by.kind === 'codex' ? 'Codex' : 'Claude'} · raciocínio ${effortLabel(by.effort)}`;
}

/** Quanto tempo a mais dar a uma pergunta antes de achar que ela travou: pensar mais demora mais. */
export const patience = (p: Partial<ModelPref>): number => Math.max(p.effort === 'xhigh' ? 3 : p.effort === 'high' ? 2 : 1, p.model === 'fable' ? 2 : 1);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Nome curto para a pessoa a partir do que o programa informa:
 * "claude-opus-5-5" → "Opus 5.5", "claude-haiku-4-5-20251001" → "Haiku 4.5",
 * "claude-3-5-sonnet-20241022" → "Sonnet 3.5". O que não reconhece volta como veio.
 */
export function modelLabel(id: string): string {
  const s = id.trim().toLowerCase();
  let m = /claude-(fable|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(s);
  if (m) return `${cap(m[1])} ${m[2]}${m[3] ? `.${m[3]}` : ''}`;
  m = /claude-(\d+)(?:-(\d)(?!\d))?-(opus|sonnet|haiku)/.exec(s);
  if (m) return `${cap(m[3])} ${m[1]}${m[2] ? `.${m[2]}` : ''}`;
  m = /^(fable|opus|sonnet|haiku)(?:\[1m\])?$/.exec(s);
  if (m) return cap(m[1]);
  return id.trim();
}

/**
 * Nome curto do modelo escolhido, para o botão Modelo do chat. O padrão mostra o modelo que ele
 * é de fato, quando já se sabe ("Opus 5.5"), e uma família escolhida ("Sonnet") ganha a versão
 * de quem respondeu por último, se for a mesma ("Sonnet 5.5").
 */
export function chosenModelLabel(m: ModelOption, defaultIs?: string, seen?: string): string {
  if (m.id === 'default') return defaultIs ? modelLabel(defaultIs) : 'Padrão';
  const answered = seen ? modelLabel(seen) : '';
  return answered.toLowerCase().startsWith(`${m.label.toLowerCase()} `) ? answered : m.label;
}
