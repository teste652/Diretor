// Eco numa frase (`clip.echo`): só o trecho escolhido da fala se repete, cada vez mais baixo, POR BAIXO do que vem depois
// ("muito mais... muito mais... muito mais"). O efeito Eco comum passa o som inteiro pelo filtro: repete também as
// palavras seguintes, e a cauda acaba junto com o trecho. Aqui cada repetição é uma cópia do pedaço no plano de som
// (plan.ts), com o começo mais tarde e o volume menor: a cauda sai do trecho, e até do clipe, sem ser cortada.
import { cleanSpan, fxSpan, spanErrors } from '../clipFx';
import type { SoundTone } from './tone';

export interface PhraseEcho {
  /** O trecho que se repete (s do clipe). Sem os dois: o clipe inteiro. */
  from?: number;
  to?: number;
  /** De quanto em quanto tempo ele se repete (s). */
  gap: number;
  /** Quantas vezes. */
  times: number;
  /** O volume da primeira repetição (dB, em relação à fala) e quanto cada uma cai depois da outra. */
  volume: number;
  drop: number;
  /** Abafar (0 a 100): as repetições sem agudos, como se viessem de longe. */
  muffle: number;
}

export const ECHO_DEFAULT = { gap: 0.3, times: 3, volume: -11, drop: 5, muffle: 35 } as const;
export const ECHO_LIMITS = { gap: [0.05, 2], times: [1, 8], volume: [-40, 6], drop: [0, 24], muffle: [0, 100] } as const;
export type EchoKey = keyof typeof ECHO_LIMITS;
export const ECHO_KEYS = Object.keys(ECHO_LIMITS) as EchoKey[];

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** O eco como fica guardado (o que falta entra com o de fábrica), ou null quando o trecho não cabe no clipe. */
export function normalizeEcho(raw: unknown, duration: number): PhraseEcho | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const span = cleanSpan(num(r.from) ? r.from : undefined, num(r.to) ? r.to : undefined, duration);
  if (!span) return null;
  const v = (k: EchoKey) => {
    const [lo, hi] = ECHO_LIMITS[k];
    const x = Math.min(hi, Math.max(lo, num(r[k]) ? r[k] : ECHO_DEFAULT[k]));
    return k === 'times' ? Math.round(x) : Math.round(x * 100) / 100;
  };
  return { ...span, gap: v('gap'), times: v('times'), volume: v('volume'), drop: v('drop'), muffle: v('muffle') };
}

export type EchoPatch = Partial<Record<keyof PhraseEcho, number | null>>;

/** Junta uma mudança no eco de agora (null tira tudo; um campo null volta ao de fábrica). */
export const mergeEcho = (cur: PhraseEcho | undefined, patch: EchoPatch | null, duration: number): PhraseEcho | null => (patch === null ? null : normalizeEcho({ ...cur, ...patch }, duration));

export function echoErrors(raw: unknown, cur: PhraseEcho | undefined, duration: number): string[] {
  if (raw === null) return [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['echo deve ser um objeto {"from","to","gap"?,"times"?,"volume"?,"drop"?,"muffle"?} ou null (tira).'];
  const r = raw as Record<string, unknown>;
  const out: string[] = [];
  for (const [k, v] of Object.entries(r)) {
    if (k === 'from' || k === 'to') continue;
    if (!ECHO_KEYS.includes(k as EchoKey)) out.push(`echo: campo desconhecido ${k}.`);
    else if (v !== null) {
      const [lo, hi] = ECHO_LIMITS[k as EchoKey];
      if (!num(v) || v < lo || v > hi) out.push(`echo.${k} vai de ${lo} a ${hi}.`);
    }
  }
  out.push(...spanErrors('echo', { from: r.from !== undefined ? r.from : cur?.from, to: r.to !== undefined ? r.to : cur?.to }, duration));
  return out;
}

/** O som das repetições: o do clipe, com os agudos cortados conforme o Abafar (0: igual). */
export function echoTone(tone: SoundTone | undefined, muffle: number): SoundTone | undefined {
  if (!(muffle > 0)) return tone;
  // De 12 kHz (quase igual) a 700 Hz (atrás de uma parede), em passos iguais para o ouvido.
  const cut = Math.round(12000 * Math.pow(700 / 12000, muffle / 100));
  return { ...tone, cutHigh: Math.min(tone?.cutHigh ?? 20000, cut) };
}

/** As repetições: quanto depois da fala (s) e o volume (dB). */
export const echoSteps = (e: PhraseEcho): { at: number; db: number }[] => Array.from({ length: e.times }, (_, i) => ({ at: e.gap * (i + 1), db: e.volume - e.drop * i }));

/** Até onde a cauda vai, em segundos do clipe (pode passar do fim dele). */
export const echoEnd = (e: PhraseEcho, duration: number): number => fxSpan(e, duration)[1] + e.gap * e.times;
