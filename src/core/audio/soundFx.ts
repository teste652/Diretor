// Efeitos de som (como os efeitos de voz do CapCut): eco, salão, robô, esquilo, voz grave, monstro, telefone,
// megafone, distorcido... Cada efeito é uma cadeia de filtros do ffmpeg aplicada ao som de UM pedaço (vídeo ou
// música). Igual à Voz recomendada: o som do arquivo passa uma vez pela cadeia, em segundo plano, e o resultado fica
// no cache de áudio; a prévia e a exportação leem o mesmo arquivo processado (o que se ouve é o que sai). Para pôr o
// efeito só numa parte, o pedaço é dividido antes.
//
// Só filtros que vêm no ffmpeg do Windows (6.1) e no do Linux (7.0); o rubberband também. A força (0 a 100) muda o
// quanto do efeito. Cada efeito tem um ganho de saída medido numa fala a −20 dB, para o volume não pular quando o
// efeito entra, e um limitador no fim (nada estoura).

import { cleanSpan } from '../clipFx';

export type SoundFxGroup = 'vozes' | 'lugares' | 'distorcao';

export interface SoundFxPreset {
  id: string;
  label: string;
  group: SoundFxGroup;
  /** O que ele faz, numa frase curta (a dica do cartão). */
  hint: string;
  /** Desenho do cartão. */
  icon: string;
  /** Força que entra ao escolher (0 a 100). */
  def: number;
  /** A cadeia do efeito na força `a` (0 a 1), sem o ganho de saída e o limitador. */
  chain: (a: number) => string;
  /** Ganho de saída (dB) em pontos [força 0–1, dB], ligados em reta. */
  makeup: [number, number][];
}

/**
 * O efeito de um pedaço: o modelo e a força (0 a 100). Dentro de um clipe, `from`/`to` dizem o trecho em que ele vale
 * (s do clipe, ver src/core/clipFx.ts; sem eles, o clipe inteiro). No bloco da faixa Efeitos de som não há trecho: o
 * bloco é o trecho.
 */
export interface ClipSoundFx {
  preset: string;
  amount: number;
  from?: number;
  to?: number;
}

export const SOUND_FX_GROUPS: { id: SoundFxGroup; label: string }[] = [
  { id: 'vozes', label: 'Vozes' },
  { id: 'lugares', label: 'Lugares' },
  { id: 'distorcao', label: 'Distorção' },
];

/**
 * Marca do começo do efeito na cadeia (um filtro que não faz nada, com nome). O atraso de uma cadeia com efeito é
 * medido pelo envelope do som (o efeito pode mudar o tom ou a fase, e aí a comparação amostra por amostra não serve).
 */
export const SOUND_FX_MARK = 'anull@efeito';

/** O limitador do fim: nada passa de −0,5 dB (o eco e a distorção somam picos). Sem o nível automático. */
const GUARD = 'alimiter=limit=0.95:level=0:attack=2:release=50';

const f = (x: number, d = 3) => Number(x.toFixed(d));
const st = (semitones: number) => f(Math.pow(2, semitones / 12), 5);
const pitch = (semitones: number, formant: 'shifted' | 'preserved') => `rubberband=pitch=${st(semitones)}:formant=${formant}:pitchq=quality:channels=together`;
/** Dois polos duas vezes: corte mais firme (24 dB por oitava). */
const lp = (hz: number) => `lowpass=f=${Math.round(hz)}:p=2,lowpass=f=${Math.round(hz)}:p=2`;
const hp = (hz: number) => `highpass=f=${Math.round(hz)}:p=2,highpass=f=${Math.round(hz)}:p=2`;

/**
 * Reverberação feita só de ecos (o mesmo resultado no ffmpeg 6 e 7): uma difusão curta e uma cauda de até 24 ecos
 * que cai 60 dB em `rt` segundos, com graves e agudos cortados, misturada ao som original com o peso `wet`.
 */
function reverb(rt: number, wet: number, opt: { lp?: number; hp?: number; pre?: number } = {}): string {
  const early = [7, 11, 17, 23, 31];
  const ed = early.map((_, i) => f(0.7 * Math.pow(0.8, i)));
  const tail: number[] = [];
  let t = opt.pre ?? 20;
  let x = 9;
  while (t < rt * 900 && tail.length < 24) {
    x = (x * 16807) % 2147483647;
    t += 25 + ((x % 1000) / 1000) * 50 + t * 0.08;
    tail.push(Math.round(t));
  }
  const td = tail.map((ms) => f(0.55 * Math.exp((-6.9 * ms) / (rt * 1000)), 4));
  return (
    `asplit=2[sfx_d][sfx_w];[sfx_w]aecho=1:0.5:${early.join('|')}:${ed.join('|')},` +
    `aecho=0:${f(1 / Math.sqrt(tail.length))}:${tail.join('|')}:${td.join('|')},highpass=f=${opt.hp ?? 200},lowpass=f=${opt.lp ?? 5000}[sfx_r];` +
    `[sfx_d][sfx_r]amix=inputs=2:weights=1 ${f(wet)}:normalize=0`
  );
}

export const SOUND_FX: SoundFxPreset[] = [
  // ---------- Vozes ----------
  {
    id: 'esquilo',
    label: 'Esquilo',
    group: 'vozes',
    hint: 'Voz fina e rápida, de desenho animado.',
    icon: '🐿️',
    def: 70,
    chain: (a) => pitch(5 + 7 * a, 'shifted'),
    makeup: [
      [0, 1.5],
      [0.7, 1.5],
      [1, 2],
    ],
  },
  {
    id: 'grave',
    label: 'Voz grave',
    group: 'vozes',
    hint: 'Voz mais grossa, de locutor.',
    icon: '🎙️',
    def: 70,
    chain: (a) => `${pitch(-(2 + 4 * a), 'preserved')},bass=g=${f(2 * a, 1)}:f=120`,
    makeup: [
      [0, 1.9],
      [0.7, 2.5],
      [1, 2.4],
    ],
  },
  {
    id: 'monstro',
    label: 'Monstro',
    group: 'vozes',
    hint: 'Voz bem grossa e assustadora.',
    icon: '👹',
    def: 70,
    chain: (a) => `${pitch(-(6 + 6 * a), 'shifted')},bass=g=4:f=100,volume=${f(3 + 6 * a, 1)}dB,asoftclip=type=tanh,volume=-${f(3 + 6 * a, 1)}dB`,
    makeup: [[0, 3]],
  },
  {
    id: 'robo',
    label: 'Robô',
    group: 'vozes',
    hint: 'Voz de robô: metálica e sempre no mesmo tom.',
    icon: '🤖',
    def: 100,
    // Robô clássico: cada pedacinho do som perde a fase (vira um zumbido no tom da janela, ~190 Hz). A força mistura
    // a fase original com a do robô dentro do mesmo pedacinho (sem atraso entre os dois).
    chain: (a) => `afftfilt=real='${f(1 - a)}*re+${f(a)}*hypot(re,im)':imag='${f(1 - a)}*im':win_size=1024:overlap=0.75`,
    makeup: [
      [0, 0],
      [0.3, 3],
      [0.7, 8.7],
      [1, 10.7],
    ],
  },
  {
    id: 'alien',
    label: 'Alienígena',
    group: 'vozes',
    hint: 'Voz estranha e metálica, de outro planeta.',
    icon: '👽',
    def: 70,
    chain: (a) => `afreqshift=shift=${Math.round(60 + 160 * a)},vibrato=f=7:d=${f(0.1 + 0.2 * a)}`,
    makeup: [[0, 0]],
  },
  {
    id: 'fantasma',
    label: 'Fantasma',
    group: 'vozes',
    hint: 'Sussurro com eco, de assombração.',
    icon: '👻',
    def: 70,
    // Sussurro: a fase de cada pedacinho é sorteada (some o tom da voz), e depois um salão grande.
    chain: (a) =>
      `afftfilt=real='hypot(re,im)*cos(${f(a)}*(random(0)*2-1)*3.14)':imag='hypot(re,im)*sin(${f(a)}*(random(1)*2-1)*3.14)':win_size=256:overlap=0.5,` +
      `highpass=f=250,${reverb(2.2, 0.7, { lp: 6000, hp: 300 })}`,
    makeup: [
      [0, 12],
      [0.3, 10.4],
      [0.7, 7.3],
      [1, 6.9],
    ],
  },
  // ---------- Lugares ----------
  {
    id: 'eco',
    label: 'Eco',
    group: 'lugares',
    hint: 'A fala se repete, como gritando num vale.',
    icon: '🏔️',
    def: 70,
    chain: (a) => {
      const r = 0.25 + 0.4 * a;
      const ds = [1, 2, 3, 4, 5].map((k) => 230 * k);
      const gs = ds.map((_, i) => f(Math.pow(r, i + 1), 4));
      return `asplit=2[sfx_d][sfx_w];[sfx_w]aecho=0:1:${ds.join('|')}:${gs.join('|')},lowpass=f=4500,highpass=f=150[sfx_e];[sfx_d][sfx_e]amix=inputs=2:weights=1 ${f(0.6 + 0.4 * a)}:normalize=0`;
    },
    makeup: [
      [0, 0],
      [1, -1.5],
    ],
  },
  {
    id: 'salao',
    label: 'Salão',
    group: 'lugares',
    hint: 'Igreja ou salão grande, com o som ecoando.',
    icon: '⛪',
    def: 70,
    chain: (a) => reverb(1.2 + 2 * a, 0.35 + 0.65 * a),
    makeup: [
      [0, 0.5],
      [1, 0.9],
    ],
  },
  {
    id: 'abafado',
    label: 'Abafado',
    group: 'lugares',
    hint: 'Como se viesse de outro cômodo ou debaixo d’água.',
    icon: '🌊',
    def: 70,
    chain: (a) => `${lp(1400 - 1000 * a)},bass=g=${f(3 * a, 1)}:f=150`,
    makeup: [
      [0, 0],
      [0.3, 1.5],
      [0.7, 3.7],
      [1, 9],
    ],
  },
  {
    id: 'telefone',
    label: 'Telefone',
    group: 'lugares',
    hint: 'Como numa ligação de celular.',
    icon: '📞',
    def: 70,
    chain: (a) => `${hp(150 + 250 * a)},${lp(6000 - 2800 * a)},equalizer=f=1800:t=q:w=1:g=${f(3 * a, 1)},acrusher=bits=${f(14 - 4 * a, 1)}:mix=${f(a)}:mode=lin:aa=1`,
    makeup: [[0, 0]],
  },
  {
    id: 'megafone',
    label: 'Megafone',
    group: 'lugares',
    hint: 'Alto-falante de rua: fino e estourado.',
    icon: '📢',
    def: 70,
    chain: (a) => `${hp(400 + 300 * a)},${lp(4500 - 1000 * a)},equalizer=f=1700:t=q:w=1.2:g=6,volume=${f(6 + 12 * a, 1)}dB,asoftclip=type=atan`,
    makeup: [
      [0, -3.5],
      [1, -9],
    ],
  },
  {
    id: 'radio',
    label: 'Rádio antigo',
    group: 'lugares',
    hint: 'Rádio velho, com chiado e estalos de disco.',
    icon: '📻',
    def: 70,
    // Chiado e estalos somados antes dos filtros (os estalos viram "tics" de disco), sorteados sempre do mesmo jeito.
    chain: (a) =>
      `aeval='val(ch)+${f(0.002 + 0.004 * a, 4)}*(random(0)-0.5)+if(lt(random(1),${f(0.0002 + 0.0006 * a, 5)}),(random(2)-0.5)*${f(0.4 + 0.6 * a)},0)':c=same,` +
      `highpass=f=${Math.round(200 + 150 * a)}:p=2,${lp(5500 - 2000 * a)},volume=${f(2 + 6 * a, 1)}dB,asoftclip=type=tanh,volume=-${f(2 + 5 * a, 1)}dB`,
    makeup: [[0, 0.6]],
  },
  // ---------- Distorção ----------
  {
    id: 'distorcido',
    label: 'Distorcido',
    group: 'distorcao',
    hint: 'Som estourado, saturado.',
    icon: '⚡',
    def: 70,
    chain: (a) => `volume=${f(6 + 24 * a, 1)}dB,asoftclip=type=tanh,lowpass=f=${Math.round(9000 - 3000 * a)}`,
    makeup: [
      [0, -8.5],
      [1, -16.8],
    ],
  },
  {
    id: 'tremido',
    label: 'Tremido',
    group: 'distorcao',
    hint: 'A voz treme, como de frio ou de medo.',
    icon: '🥶',
    def: 70,
    chain: (a) => `vibrato=f=${f(5 + 3 * a, 2)}:d=${f(0.25 + 0.6 * a)}`,
    makeup: [[0, 0]],
  },
  {
    id: 'oitobits',
    label: '8 bits',
    group: 'distorcao',
    hint: 'Som de videogame antigo.',
    icon: '👾',
    def: 70,
    chain: (a) => `acrusher=bits=${f(9 - 5 * a, 1)}:samples=${f(2 + 8 * a, 1)}:mix=1:mode=lin:aa=0,lowpass=f=9000`,
    makeup: [[0, 0]],
  },
];

export const SOUND_FX_IDS = SOUND_FX.map((x) => x.id);
const byId = new Map(SOUND_FX.map((x) => [x.id, x]));
export const soundFxPreset = (id: string | undefined): SoundFxPreset | undefined => (id ? byId.get(id) : undefined);
export const isSoundFxPreset = (v: unknown): v is string => typeof v === 'string' && byId.has(v);
export const soundFxName = (id: string): string => byId.get(id)?.label ?? id;

/** Nome e força para mostrar: "Eco 70%". */
export const soundFxLabel = (fx: ClipSoundFx): string => `${soundFxName(fx.preset)} ${Math.round(fx.amount)}%`;

/** Valor numa tabela de pontos [x, y] ligados em reta (fora dela, o ponto da ponta). */
function interp(points: [number, number][], x: number): number {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return points[points.length - 1][1];
}

/** A cadeia completa do efeito do pedaço (null: sem efeito): marca, efeito, ganho de saída e limitador. */
export function soundFxChain(fx: ClipSoundFx | null | undefined): string | null {
  const d = soundFxPreset(fx?.preset);
  if (!d || !fx) return null;
  const a = Math.max(0, Math.min(100, fx.amount)) / 100;
  const gain = f(interp(d.makeup, a), 1);
  return [SOUND_FX_MARK, d.chain(a), gain ? `volume=${gain}dB` : null, GUARD].filter(Boolean).join(',');
}

/**
 * Vários efeitos seguidos no mesmo som (o de dentro do clipe e os blocos da faixa Efeitos de som por cima dele): um
 * depois do outro, cada um com o ganho e o limitador dele. A marca fica só no começo (os nomes de filtro não repetem)
 * e as ligações internas (a reverberação) ganham um número por efeito, para não se cruzarem. null: nenhum.
 */
export function soundFxChains(list: readonly (ClipSoundFx | null | undefined)[]): string | null {
  const out: string[] = [];
  for (const fx of list) {
    const c = soundFxChain(fx);
    if (!c) continue;
    const k = out.length;
    out.push(k === 0 ? c : c.slice(SOUND_FX_MARK.length + 1).replace(/\[sfx_/g, `[sfx${k}_`));
  }
  return out.length ? out.join(',') : null;
}

/**
 * Efeito vindo de um projeto salvo (modelo desconhecido: sem efeito). Com `duration` (a do clipe), o trecho from/to
 * é guardado também (e o efeito sai se o trecho não cabe no clipe); sem ela, só o modelo e a força.
 */
export function normalizeSoundFx(raw: unknown, duration?: number): ClipSoundFx | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const d = soundFxPreset(typeof r.preset === 'string' ? r.preset : undefined);
  if (!d) return null;
  const amount = typeof r.amount === 'number' && Number.isFinite(r.amount) ? Math.round(Math.max(0, Math.min(100, r.amount))) : d.def;
  if (duration === undefined) return { preset: d.id, amount };
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const span = cleanSpan(n(r.from), n(r.to), duration);
  return span ? { preset: d.id, amount, ...span } : null;
}

/** Erros de um soundFx de updateClip (`cur`: o efeito de agora, que um pedaço sem preset muda). */
export function soundFxErrors(raw: unknown, cur: ClipSoundFx | undefined): string[] {
  if (raw === null) return [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['soundFx deve ser um objeto {"preset","amount"?,"from"?,"to"?} ou null (tira o efeito).'];
  const r = raw as Record<string, unknown>;
  const out: string[] = [];
  for (const k of Object.keys(r)) if (k !== 'preset' && k !== 'amount' && k !== 'from' && k !== 'to') out.push(`soundFx: campo desconhecido ${k}.`);
  if (r.preset !== undefined && !isSoundFxPreset(r.preset)) out.push(`soundFx.preset: ${SOUND_FX_IDS.join(', ')}.`);
  if (r.preset === undefined && !cur) out.push('soundFx.preset é obrigatório num pedaço sem efeito de som.');
  if (r.amount !== undefined && (typeof r.amount !== 'number' || !Number.isFinite(r.amount) || r.amount < 0 || r.amount > 100)) out.push('soundFx.amount vai de 0 a 100.');
  return out;
}

/**
 * O efeito depois de uma mudança (null tira; sem preset, só muda a força do atual). O trecho (from/to) fica o de agora
 * se a mudança não diz outro; `duration` (a do clipe) limpa o trecho que não corta nada.
 */
export function mergeSoundFx(cur: ClipSoundFx | undefined, patch: Partial<ClipSoundFx> | null, duration?: number): ClipSoundFx | null {
  if (patch === null) return null;
  const preset = patch.preset ?? cur?.preset;
  const d = soundFxPreset(preset);
  if (!d) return null;
  // Trocar de modelo sem dizer a força: a força padrão do novo.
  const amount = patch.amount ?? (patch.preset && patch.preset !== cur?.preset ? d.def : (cur?.amount ?? d.def));
  const from = 'from' in patch ? patch.from : cur?.from;
  const to = 'to' in patch ? patch.to : cur?.to;
  return normalizeSoundFx({ preset: d.id, amount, from, to }, duration);
}

/** Texto de ajuda para a IA: os modelos, com o que cada um faz. */
export const SOUND_FX_HELP = SOUND_FX_GROUPS.map((g) => `${g.label}: ${SOUND_FX.filter((x) => x.group === g.id).map((x) => `${x.id} (${x.hint.replace(/\.$/, '').toLowerCase()})`).join(', ')}`).join('; ');
