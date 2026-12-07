// Voz recomendada: a cadeia de filtros do ffmpeg que limpa a fala (tirar graves,
// tirar ruído, compressor, suavizar o "s", presença). Filtros com memória não
// podem rodar no mixer (a prévia começa de qualquer ponto), então o som de cada
// vídeo passa uma vez pela cadeia inteira, em segundo plano, e o resultado fica no
// cache de áudio ao lado do som original. A prévia e a exportação leem o mesmo
// arquivo processado: o que se ouve é o que sai.

export type Denoise = 'off' | 'leve' | 'forte';

export interface VoiceSettings {
  /** O interruptor geral (o botão "Voz recomendada"). */
  on: boolean;
  /** Tirar graves (passa-alta em 80 Hz): ronco, vento, ar-condicionado. */
  highpass: boolean;
  denoise: Denoise;
  /** Compressor: a voz por igual (o baixinho sobe, o alto desce). */
  compressor: boolean;
  /** Suavizar o "s" (de-esser). */
  deesser: boolean;
  /** Presença: um pouco mais de 3 kHz, a voz na frente. */
  presence: boolean;
}

export const DEFAULT_VOICE: VoiceSettings = { on: false, highpass: true, denoise: 'leve', compressor: true, deesser: true, presence: true };
export const DENOISE: Denoise[] = ['off', 'leve', 'forte'];
const VOICE_KEYS = ['on', 'highpass', 'denoise', 'compressor', 'deesser', 'presence'];

/** Muda quando as cadeias mudam: os arquivos processados são refeitos. */
export const VOICE_VERSION = 1;

/**
 * A cadeia do ffmpeg (sem nada quando desligada ou sem nenhum filtro). A ordem é a
 * de um estúdio: tirar graves e ruído antes, comprimir, suavizar o "s" e dar presença.
 * O compressor tem ganho de saída (makeup) para a fala ficar no mesmo volume de antes.
 */
export function voiceChain(v: VoiceSettings | undefined): string | null {
  if (!v?.on) return null;
  const f: string[] = [];
  if (v.highpass) f.push('highpass=f=80:p=2');
  if (v.denoise === 'leve') f.push('afftdn=nr=10:nf=-50:tn=1');
  if (v.denoise === 'forte') f.push('afftdn=nr=20:nf=-40:tn=1');
  if (v.compressor) f.push('acompressor=threshold=0.1:ratio=3:attack=5:release=120:makeup=2');
  if (v.deesser) f.push('deesser=i=0.4:m=0.5:f=0.5');
  if (v.presence) f.push('equalizer=f=3000:t=q:w=1:g=3');
  return f.length ? f.join(',') : null;
}

/** Nome curto e estável da cadeia (para o arquivo do cache e a chave do leitor). */
export function fxKey(chain: string): string {
  let h = 0x811c9dc5;
  const s = `${VOICE_VERSION}|${chain}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Fonte do leitor de PCM: o arquivo original ou "<caminho>#<cadeia>" (o processado). */
export const sourceOf = (path: string, chain: string | null) => (chain ? `${path}#${fxKey(chain)}` : path);

export function normalizeVoice(raw: unknown): VoiceSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const b = (k: keyof VoiceSettings) => (typeof v[k] === 'boolean' ? (v[k] as boolean) : (DEFAULT_VOICE[k] as boolean));
  return {
    on: b('on'),
    highpass: b('highpass'),
    denoise: DENOISE.includes(v.denoise as Denoise) ? (v.denoise as Denoise) : DEFAULT_VOICE.denoise,
    compressor: b('compressor'),
    deesser: b('deesser'),
    presence: b('presence'),
  };
}

/** Erros de um pedaço de VoiceSettings vindo de uma operação. */
export function voiceErrors(raw: unknown): string[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['voice deve ser um objeto.'];
  const out: string[] = [];
  for (const [k, val] of Object.entries(raw)) {
    if (!VOICE_KEYS.includes(k)) out.push(`voice: campo desconhecido ${k}.`);
    else if (k === 'denoise') {
      if (!DENOISE.includes(val as Denoise)) out.push('voice.denoise: off, leve ou forte.');
    } else if (typeof val !== 'boolean') out.push(`voice.${k} deve ser true ou false.`);
  }
  return out;
}
