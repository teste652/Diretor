// Equalizador e tom de um pedaço com som (`clip.tone`): graves, médios e agudos em dB, cortar o que está abaixo ou
// acima de uma frequência e subir ou descer o tom em semitons. É um pedaço da mesma cadeia do ffmpeg da Voz recomendada e
// dos efeitos de som: o som do arquivo passa uma vez por ela, em segundo plano, e a prévia e o MP4 leem o mesmo arquivo
// processado. Vem antes do efeito de som (o eco repete o som já equalizado).

import { SOUND_FX_MARK } from './soundFx';

export interface SoundTone {
  /** Graves, médios e agudos (dB). */
  low?: number;
  mid?: number;
  high?: number;
  /** Corta o que está abaixo desta frequência (Hz). Sem: não corta. */
  cutLow?: number;
  /** Corta o que está acima desta frequência (Hz). Sem: não corta. */
  cutHigh?: number;
  /** Tom, em semitons (−12: uma oitava mais grave). O tempo não muda. */
  pitch?: number;
}

export const TONE_LIMITS = { low: [-24, 24], mid: [-24, 24], high: [-24, 24], cutLow: [20, 4000], cutHigh: [200, 20000], pitch: [-24, 24] } as const;
export type ToneKey = keyof typeof TONE_LIMITS;
export const TONE_KEYS = Object.keys(TONE_LIMITS) as ToneKey[];
export const TONE_LABEL: Record<ToneKey, string> = { low: 'Graves', mid: 'Médios', high: 'Agudos', cutLow: 'Cortar abaixo de', cutHigh: 'Cortar acima de', pitch: 'Tom' };

/** Ajustes prontos (um clique): cada um troca todos os campos. */
export const TONE_PRESETS: { id: string; label: string; hint: string; tone: SoundTone }[] = [
  { id: 'grave', label: 'Mais grave', hint: 'Desce o tom e reforça os graves: batida pesada, trovão, motor.', tone: { low: 6, pitch: -4 } },
  { id: 'fino', label: 'Mais fino', hint: 'Sobe o tom e tira o peso.', tone: { low: -4, high: 3, pitch: 4 } },
  { id: 'surdo', label: 'Ao longe', hint: 'Tira os agudos, como se o som viesse de longe ou de trás de uma parede.', tone: { high: -8, cutHigh: 1400 } },
  { id: 'chiado', label: 'Só o chiado', hint: 'Fica só com os agudos: chiado de TV, vento, faísca.', tone: { high: 4, cutLow: 2200 } },
  { id: 'impacto', label: 'Impacto', hint: 'Mais grave embaixo e mais ataque em cima, sem o miolo.', tone: { low: 8, mid: -5, high: 4 } },
];

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const r1 = (v: number) => Math.round(v * 10) / 10;
/** Sem efeito nenhum: o campo some. */
const OFF: Record<ToneKey, (v: number) => boolean> = { low: (v) => v === 0, mid: (v) => v === 0, high: (v) => v === 0, cutLow: (v) => v <= 20, cutHigh: (v) => v >= 20000, pitch: (v) => v === 0 };

/** O ajuste como fica guardado (só o que muda o som), ou null quando não muda nada. */
export function normalizeTone(raw: unknown): SoundTone | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: SoundTone = {};
  for (const k of TONE_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (!num(v)) continue;
    const [lo, hi] = TONE_LIMITS[k];
    const x = k === 'cutLow' || k === 'cutHigh' ? Math.round(Math.min(hi, Math.max(lo, v))) : r1(Math.min(hi, Math.max(lo, v)));
    if (!OFF[k](x)) out[k] = x;
  }
  return Object.keys(out).length ? out : null;
}

/** Junta uma mudança no ajuste de agora: um campo null volta ao normal; o ajuste inteiro null tira tudo. */
export function mergeTone(cur: SoundTone | undefined, patch: Partial<Record<ToneKey, number | null>> | null): SoundTone | null {
  return patch === null ? null : normalizeTone({ ...cur, ...patch });
}

export function toneErrors(raw: unknown): string[] {
  if (raw === null) return [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['tone deve ser um objeto {"low"?,"mid"?,"high"?,"cutLow"?,"cutHigh"?,"pitch"?} ou null (tira).'];
  const out: string[] = [];
  for (const [k, v] of Object.entries(raw)) {
    if (!TONE_KEYS.includes(k as ToneKey)) out.push(`tone: campo desconhecido ${k}.`);
    else if (v !== null) {
      const [lo, hi] = TONE_LIMITS[k as ToneKey];
      if (!num(v) || v < lo || v > hi) out.push(`tone.${k} vai de ${lo} a ${hi}.`);
    }
  }
  return out;
}

/** O limitador do fim: só quando algo aumenta (o reforço soma picos). */
const GUARD = 'alimiter=limit=0.95:level=0:attack=2:release=50';

/**
 * A cadeia do ajuste (null: nada muda). Com tom, ela começa com a marca de efeito: o atraso é medido pelo sobe e desce do
 * volume (o tom mudado não deixa comparar amostra por amostra).
 */
export function toneChain(raw: SoundTone | null | undefined): string | null {
  const t = normalizeTone(raw);
  if (!t) return null;
  const f: string[] = [];
  // O corte firme: dois filtros de dois polos (24 dB por oitava).
  if (t.cutLow) f.push(`highpass=f=${t.cutLow}:p=2`, `highpass=f=${t.cutLow}:p=2`);
  if (t.cutHigh) f.push(`lowpass=f=${t.cutHigh}:p=2`, `lowpass=f=${t.cutHigh}:p=2`);
  if (t.low) f.push(`bass=g=${t.low}:f=140`);
  if (t.mid) f.push(`equalizer=f=1000:t=o:w=2:g=${t.mid}`);
  if (t.high) f.push(`treble=g=${t.high}:f=5000`);
  if (t.pitch) f.push(`rubberband=pitch=${Number(Math.pow(2, t.pitch / 12).toFixed(5))}:formant=shifted:pitchq=quality:channels=together`);
  if ((t.low ?? 0) > 0 || (t.mid ?? 0) > 0 || (t.high ?? 0) > 0) f.push(GUARD);
  return [...(t.pitch ? [SOUND_FX_MARK] : []), ...f].join(',');
}

/** O ajuste e os efeitos de som, um depois do outro. A marca de efeito só pode aparecer uma vez (o filtro tem nome). */
export function toneThenFx(tone: string | null, fx: string | null): string | null {
  if (!tone || !fx) return tone ?? fx;
  const marked = tone.startsWith(SOUND_FX_MARK);
  return `${tone},${marked && fx.startsWith(`${SOUND_FX_MARK},`) ? fx.slice(SOUND_FX_MARK.length + 1) : fx}`;
}

/** Resumo para a tela: "graves +6, tom −4". */
export function toneSummary(t: SoundTone | undefined): string {
  if (!t) return 'normal';
  const db = (v: number) => `${v > 0 ? '+' : '−'}${String(Math.abs(v)).replace('.', ',')}`;
  const out: string[] = [];
  for (const k of ['low', 'mid', 'high', 'pitch'] as const) if (t[k]) out.push(`${TONE_LABEL[k].toLowerCase()} ${db(t[k]!)}`);
  if (t.cutLow) out.push(`sem o que está abaixo de ${t.cutLow} Hz`);
  if (t.cutHigh) out.push(`sem o que está acima de ${t.cutHigh} Hz`);
  return out.join(', ') || 'normal';
}
