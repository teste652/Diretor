// Busca de músicas e efeitos sonoros livres na internet: monta a consulta do Openverse (sem chave) e lê a resposta. Só a
// lógica pura; quem fala com a internet é o processo principal (src/main/sounds.ts). A busca já filtra as licenças que
// permitem usar num vídeo comercial e cortar. As que pedem crédito trazem o texto pronto.

import { slugify, type PhotoRequest } from './stockPhotos';

const OPENVERSE_AUDIO = 'https://api.openverse.org/v1/audio/';

export type StockSoundKind = 'music' | 'sound_effect';

export interface StockSound {
  /** "openverse:uuid". */
  id: string;
  title: string;
  author: string;
  license: string;
  /** Crédito pronto, quando a licença pede (todas menos domínio público e CC0). */
  credit?: string;
  /** Duração (s; 0: o acervo não diz). */
  secs: number;
  kind?: StockSoundKind;
  genres?: string[];
  pageUrl: string;
  downloadUrl: string;
  ext: string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function soundsRequest(query: string, o: { kind?: StockSoundKind; perPage?: number } = {}, appVersion = '0.0.0'): PhotoRequest {
  const u = new URL(OPENVERSE_AUDIO);
  u.searchParams.set('q', query);
  // Sem chave, o Openverse devolve no máximo 20 por página.
  u.searchParams.set('page_size', String(Math.min(20, Math.max(1, Math.round(o.perPage ?? 20)))));
  u.searchParams.set('license_type', 'commercial,modification');
  u.searchParams.set('mature', 'false');
  if (o.kind) u.searchParams.set('category', o.kind);
  return { url: u.toString(), headers: { 'User-Agent': `Diretor/${appVersion} (editor de video; https://github.com/teste652/Diretor)` } };
}

const AUDIO_EXT: Record<string, string> = { mp3: 'mp3', mp32: 'mp3', mpeg: 'mp3', wav: 'wav', wave: 'wav', 'x-wav': 'wav', ogg: 'ogg', oga: 'ogg', opus: 'opus', flac: 'flac', 'x-flac': 'flac', m4a: 'm4a', mp4: 'm4a', aac: 'aac' };

/** A extensão do arquivo: a que o acervo diz, a do endereço ou a do tipo que o site mandou. */
export function soundExtension(filetype: string, url: string, contentType?: string | null): string {
  const said = AUDIO_EXT[filetype.toLowerCase()];
  if (said) return said;
  const path = URL.parse(url)?.pathname.split('.').pop()?.toLowerCase() ?? '';
  if (AUDIO_EXT[path]) return AUDIO_EXT[path];
  const type = /audio\/([a-z0-9-]+)/i.exec(contentType ?? '')?.[1]?.toLowerCase() ?? '';
  return AUDIO_EXT[type] ?? 'mp3';
}

const FREE = new Set(['cc0', 'pdm']);

export function parseSounds(json: unknown): StockSound[] {
  const results = (json as { results?: unknown })?.results;
  if (!Array.isArray(results)) return [];
  const out: StockSound[] = [];
  for (const p of results as Record<string, unknown>[]) {
    const id = str(p.id);
    const url = URL.parse(str(p.url));
    if (!id || url?.protocol !== 'https:') continue;
    const code = str(p.license).toLowerCase();
    const free = FREE.has(code);
    const credit = str(p.attribution);
    const genres = Array.isArray(p.genres) ? p.genres.filter((g): g is string => typeof g === 'string').slice(0, 4) : [];
    out.push({
      id: `openverse:${id}`,
      title: str(p.title) || 'Sem nome',
      author: str(p.creator),
      license: free ? 'uso livre, sem crédito' : `${code.startsWith('cc') ? '' : 'CC '}${code.toUpperCase()} ${str(p.license_version)}`.trim(),
      ...(free ? {} : { credit: credit || `"${str(p.title)}" de ${str(p.creator) || 'autor desconhecido'} (CC ${code.toUpperCase()} ${str(p.license_version)})` }),
      secs: Math.round(num(p.duration) / 100) / 10,
      ...(p.category === 'music' || p.category === 'sound_effect' ? { kind: p.category } : {}),
      ...(genres.length ? { genres } : {}),
      pageUrl: str(p.foreign_landing_url),
      downloadUrl: url.href,
      ext: soundExtension(str(p.filetype), url.href),
    });
  }
  return out;
}

/** O que a tela e a IA recebem: sem o endereço do arquivo (o download vai pelo id). */
export type SoundResult = Omit<StockSound, 'downloadUrl' | 'ext'>;
export const publicSound = ({ downloadUrl: _d, ext: _e, ...s }: StockSound): SoundResult => s;

/** Nome do arquivo baixado, único por som: "nome-do-som-1a2b3c4d.mp3". */
export function soundFileName(s: StockSound, ext = s.ext): string {
  return `${slugify(s.title) || 'som'}-${slugify(s.id.split(':').pop() ?? '', 8)}.${ext}`;
}
