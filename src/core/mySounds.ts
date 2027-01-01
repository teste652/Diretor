// Meus sons: os sons que a pessoa guardou com nome (o riser, o impacto que ela sempre usa), para todos os projetos. Cada um é
// uma cópia do arquivo na pasta Música/Diretor/Meus sons; a lista fica nos dados do Diretor. Aqui o formato e as contas.

export type MySoundKind = 'music' | 'sound_effect';

export interface MySound {
  id: string;
  name: string;
  /** A cópia guardada. */
  file: string;
  /** De onde veio (para não guardar o mesmo arquivo duas vezes). */
  from?: string;
  kind: MySoundKind;
  secs: number;
  /** O crédito que a licença pede, quando veio da internet. */
  credit?: string;
  at: number;
}

export const MY_SOUND_ID = /^meu_[a-z0-9]{6,20}$/;
export const newMySoundId = (): string => `meu_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5).padEnd(3, '0')}`;
const NAME_MAX = 60;
/** Mais comprido que isto costuma ser música (vai para a faixa Música); mais curto, efeito (faixa Sons). */
export const MUSIC_FROM_SECONDS = 30;
export const kindBySeconds = (secs: number): MySoundKind => (secs >= MUSIC_FROM_SECONDS ? 'music' : 'sound_effect');

/** O id que a IA usa no add_sound: "meu:meu_abc123". */
export const mySoundRef = (id: string): string => `meu:${id}`;
export const mySoundIdOf = (soundId: unknown): string | null => (typeof soundId === 'string' && soundId.startsWith('meu:') && MY_SOUND_ID.test(soundId.slice(4)) ? soundId.slice(4) : null);

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** O nome que aparece, a partir do nome do arquivo: "tension_riser-01.wav" vira "tension riser 01". */
export function soundNameFromFile(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? '';
  return text(base.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), NAME_MAX) || 'Som';
}

/** Um nome que ainda não existe na lista: "Riser" vira "Riser 2". */
export function freeSoundName(name: string, taken: string[]): string {
  const base = text(name, NAME_MAX - 4) || 'Som';
  const has = new Set(taken.map(fold));
  if (!has.has(fold(base))) return base;
  for (let i = 2; ; i++) if (!has.has(fold(`${base} ${i}`))) return `${base} ${i}`;
}

/** A lista lida do disco, tolerando lixo. */
export function parseMySounds(raw: unknown): MySound[] {
  if (!Array.isArray(raw)) return [];
  const out: MySound[] = [];
  for (const v of raw) {
    const s = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const name = text(s.name, NAME_MAX);
    if (typeof s.id !== 'string' || !MY_SOUND_ID.test(s.id) || !name || typeof s.file !== 'string' || !s.file || out.some((x) => x.id === s.id)) continue;
    const secs = typeof s.secs === 'number' && Number.isFinite(s.secs) && s.secs > 0 ? s.secs : 0;
    out.push({
      id: s.id,
      name,
      file: s.file,
      ...(typeof s.from === 'string' && s.from ? { from: s.from } : {}),
      kind: s.kind === 'music' || s.kind === 'sound_effect' ? s.kind : kindBySeconds(secs),
      secs,
      ...(text(s.credit, 400) ? { credit: text(s.credit, 400) } : {}),
      at: typeof s.at === 'number' && Number.isFinite(s.at) ? s.at : 0,
    });
  }
  return out;
}

/** Palavras que não dizem qual som é: "põe o meu som de riser" procura só "riser". */
const EMPTY = new Set(['o', 'a', 'os', 'as', 'um', 'uma', 'de', 'do', 'da', 'meu', 'minha', 'meus', 'minhas', 'som', 'sons', 'efeito', 'efeitos', 'sonoro', 'sonoros', 'my', 'the', 'sound', 'sfx']);
const wordsOf = (s: string) => fold(s).split(/[^a-z0-9]+/).filter((w) => w && !EMPTY.has(w));

/** Os sons guardados que batem com o que foi pedido, o mais parecido primeiro. Sem palavra que diga qual: todos. */
export function matchMySounds(query: string, list: MySound[]): MySound[] {
  const want = wordsOf(query);
  if (!want.length) return list;
  const scored = list.flatMap((s) => {
    const have = wordsOf(s.name);
    const joined = have.join('');
    const hits = want.filter((w) => have.some((h) => h === w || (w.length >= 3 && (h.startsWith(w) || w.startsWith(h)))) || (w.length >= 4 && joined.includes(w))).length;
    return hits ? [{ s, hits }] : [];
  });
  return scored.sort((a, b) => b.hits - a.hits).map((x) => x.s);
}

/** O que a IA recebe de cada som guardado. */
export const mySoundForAi = (s: MySound) => ({ soundId: mySoundRef(s.id), name: s.name, kind: s.kind, secs: Math.round(s.secs * 10) / 10, ...(s.credit ? { credit: s.credit } : {}) });
