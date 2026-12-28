// Separar do fundo: o pedido (o que separar, os cliques, o pincel e a borda), como ele se confere e como fica guardado.
// Sem depender do resto do projeto: o modelo (src/core/model.ts) lê daqui.

/** O que separar: a IA escolhe, tudo menos o céu (ou um fundo liso), o objeto principal, ou o que a pessoa clicar. */
export type SeparateWhat = 'auto' | 'sky' | 'object' | 'click';
export const SEPARATE_WHATS: { id: SeparateWhat; label: string }[] = [
  { id: 'auto', label: 'Automático' },
  { id: 'sky', label: 'Tudo menos o céu' },
  { id: 'object', label: 'Objeto principal' },
  { id: 'click', label: 'Clicar na foto' },
];

/** Um clique: onde (0 a 1 da largura e da altura da foto) e se ali é objeto. */
export type SeparatePoint = [x: number, y: number, object: boolean];
/** Um traço do pincel: o tamanho é o raio, em parte da largura da foto. */
export interface SeparateStroke {
  object: boolean;
  size: number;
  points: [number, number][];
}

export interface SeparateSpec {
  what: SeparateWhat;
  points: SeparatePoint[];
  strokes: SeparateStroke[];
  /** Borda: maciez (px da foto), crescer (+) ou encolher (−) e tirar a cor do fundo que ficou nela. */
  soft: number;
  grow: number;
  clean: boolean;
  /** Abre os vãos por onde o fundo aparece (os ferros de uma torre, uma grade). */
  holes: boolean;
  /** Enche o buraco atrás do objeto. Sem isto, a camada do fundo é a foto inteira. */
  fill: boolean;
}
export const SEPARATE_DEFAULT: SeparateSpec = { what: 'auto', points: [], strokes: [], soft: 0, grow: 0, clean: true, holes: true, fill: true };
export const SEPARATE_LIMITS = { soft: [0, 20], grow: [-20, 20], points: 40, strokes: 200, strokePoints: 400 } as const;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const unit = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** Os erros de um pedido, para quem mandou (a IA ou um projeto aberto). */
export function separateErrors(raw: unknown): string[] {
  if (!isObj(raw)) return ['O pedido de separar deve ser um objeto.'];
  const e: string[] = [];
  const extra = Object.keys(raw).filter((k) => !(k in SEPARATE_DEFAULT));
  if (extra.length) e.push(`Campo desconhecido: ${extra.join(', ')} (aceitos: ${Object.keys(SEPARATE_DEFAULT).join(', ')}).`);
  if (raw.what !== undefined && !SEPARATE_WHATS.some((w) => w.id === raw.what)) e.push(`what deve ser ${SEPARATE_WHATS.map((w) => w.id).join(', ')}.`);
  if (raw.points !== undefined && !(Array.isArray(raw.points) && raw.points.length <= SEPARATE_LIMITS.points && raw.points.every((q) => Array.isArray(q) && unit(q[0]) && unit(q[1]) && (q[2] === undefined || typeof q[2] === 'boolean'))))
    e.push(`points: até ${SEPARATE_LIMITS.points} cliques [x, y, éObjeto], com x e y de 0 a 1 (parte da largura e da altura da foto).`);
  if (raw.what === 'click' && !(Array.isArray(raw.points) && raw.points.length)) e.push('Com what "click", mande points: os cliques no objeto (true) ou no fundo (false).');
  if (raw.strokes !== undefined && !(Array.isArray(raw.strokes) && raw.strokes.length <= SEPARATE_LIMITS.strokes && raw.strokes.every((s) => isObj(s) && typeof s.object === 'boolean' && typeof s.size === 'number' && s.size > 0 && s.size <= 0.5 && Array.isArray(s.points) && s.points.length > 0 && s.points.length <= SEPARATE_LIMITS.strokePoints && s.points.every((q) => Array.isArray(q) && typeof q[0] === 'number' && typeof q[1] === 'number'))))
    e.push('strokes: traços {object: true ou false, size: 0 a 0.5 (parte da largura), points: [[x, y], ...]}.');
  for (const k of ['soft', 'grow'] as const) {
    const [min, max] = SEPARATE_LIMITS[k];
    const v = raw[k];
    if (v !== undefined && !(typeof v === 'number' && v >= min && v <= max)) e.push(`${k} vai de ${min} a ${max} px.`);
  }
  for (const k of ['clean', 'holes', 'fill'] as const) if (raw[k] !== undefined && typeof raw[k] !== 'boolean') e.push(`${k} deve ser true ou false.`);
  return e;
}

export function readSeparateSpec(raw: unknown): SeparateSpec {
  const o = isObj(raw) && !separateErrors(raw).length ? (raw as Partial<SeparateSpec>) : {};
  const out = { ...SEPARATE_DEFAULT, ...o };
  return {
    ...out,
    points: out.points.map(([x, y, on]) => [r4(x), r4(y), on ?? true]),
    strokes: out.strokes.map((s) => ({ object: s.object, size: r4(s.size), points: s.points.map(([x, y]) => [r4(x), r4(y)]) })),
  };
}

/** O que uma mídia feita pelo Separar do fundo guarda. */
export interface MediaCut {
  /** O mesmo nas duas metades. */
  id: string;
  /** A foto de onde saiu, e o arquivo dela naquela hora (outro arquivo: o recorte é refeito). */
  from: string;
  src: string;
  part: 'object' | 'back';
  spec: SeparateSpec;
}
export function readCut(raw: unknown): MediaCut | undefined {
  if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.from !== 'string' || (raw.part !== 'object' && raw.part !== 'back')) return undefined;
  return { id: raw.id, from: raw.from, src: typeof raw.src === 'string' ? raw.src : '', part: raw.part, spec: readSeparateSpec(raw.spec) };
}
