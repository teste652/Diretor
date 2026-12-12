// Busca de fotos gratuitas na internet para o chat da IA: monta as consultas e lê as
// respostas dos bancos de imagens. Dois acervos:
// - Openverse (api.openverse.org): sem chave, imagens com licença aberta (CC); a busca
//   já filtra para licenças que permitem uso comercial e modificação.
// - Pexels (api.pexels.com): melhor qualidade de banco de imagens, com uma chave
//   gratuita que a pessoa cola na tela "Mídia e Baixar".
// Aqui só a lógica pura (testável); quem fala com a internet é o processo principal.

export type PhotoProvider = 'pexels' | 'openverse';
type PhotoCategory = 'photograph' | 'illustration' | 'digitized_artwork';
const PHOTO_CATEGORIES: readonly PhotoCategory[] = ['photograph', 'illustration', 'digitized_artwork'];
const OPENVERSE_IMAGES = 'https://api.openverse.org/v1/images/';

/** Orientação pedida pela IA, nas palavras do chat (em português). */
export type PhotoOrientation = 'horizontal' | 'vertical' | 'quadrada';

export interface StockPhoto {
  /** Id único entre acervos: "pexels:123" ou "openverse:uuid". */
  id: string;
  provider: PhotoProvider;
  description: string;
  width: number;
  height: number;
  author: string;
  /** Licença em texto curto (ex.: "Pexels (uso livre)" ou "CC BY 2.0"). */
  license: string;
  /** Crédito pronto, quando a licença pede (CC BY...). */
  attribution?: string;
  pageUrl: string;
  downloadUrl: string;
  thumbnailUrl?: string;
  category?: PhotoCategory;
}

export interface PhotoRequest {
  url: string;
  headers: Record<string, string>;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export const MAX_PHOTO_RESULTS = 30;

const clampPerPage = (n: unknown): number => Math.min(Math.max(Math.round(num(n)) || 10, 1), MAX_PHOTO_RESULTS);

export interface SearchOptions {
  orientation?: PhotoOrientation;
  perPage?: number;
  category?: 'photograph';
}

/** Consulta do Pexels: https://www.pexels.com/api/documentation/ */
export function pexelsRequest(query: string, key: string, o: SearchOptions = {}): PhotoRequest {
  const u = new URL('https://api.pexels.com/v1/search');
  u.searchParams.set('query', query);
  u.searchParams.set('per_page', String(clampPerPage(o.perPage)));
  u.searchParams.set('locale', 'pt-BR');
  if (o.orientation) u.searchParams.set('orientation', { horizontal: 'landscape', vertical: 'portrait', quadrada: 'square' }[o.orientation]);
  return { url: u.toString(), headers: { Authorization: key } };
}

function pexelsThumbnail(value: unknown, id: unknown): string | undefined {
  const url = URL.parse(str(value));
  if (
    url?.origin === 'https://images.pexels.com' &&
    !url.username &&
    !url.password &&
    /^\/photos\/\d+\/[^/]+$/.test(url.pathname) &&
    url.pathname.startsWith(`/photos/${id}/`)
  ) return url.href;
}

export function parsePexels(json: unknown): StockPhoto[] {
  const photos = (json as { photos?: unknown })?.photos;
  if (!Array.isArray(photos)) return [];
  const out: StockPhoto[] = [];
  for (const p of photos as Record<string, unknown>[]) {
    const src = p.src as Record<string, unknown> | undefined;
    const downloadUrl = str(src?.original);
    if (!p.id || !downloadUrl) continue;
    // As versões medium e small mantêm a composição inteira.
    const thumbnailUrl = pexelsThumbnail(src?.medium, p.id) ?? pexelsThumbnail(src?.small, p.id);
    out.push({
      id: `pexels:${p.id}`,
      provider: 'pexels',
      description: str(p.alt),
      width: num(p.width),
      height: num(p.height),
      author: str(p.photographer),
      license: 'Pexels (uso livre, sem crédito obrigatório)',
      pageUrl: str(p.url),
      downloadUrl,
      thumbnailUrl,
    });
  }
  return out;
}

/** Consulta do Openverse (sem chave): https://api.openverse.org/v1/#tag/images */
export function openverseRequest(query: string, o: SearchOptions = {}, appVersion = '0.0.0'): PhotoRequest {
  const u = new URL(OPENVERSE_IMAGES);
  u.searchParams.set('q', query);
  u.searchParams.set('page_size', String(clampPerPage(o.perPage)));
  // Só licenças que permitem usar num vídeo (comercial) e editar (modificação).
  u.searchParams.set('license_type', 'commercial,modification');
  u.searchParams.set('mature', 'false');
  if (o.category) u.searchParams.set('category', o.category);
  if (o.orientation) u.searchParams.set('aspect_ratio', { horizontal: 'wide', vertical: 'tall', quadrada: 'square' }[o.orientation]);
  // O Openverse pede um User-Agent que diga quem chama (sem nada da pessoa).
  return { url: u.toString(), headers: { 'User-Agent': `Diretor/${appVersion} (editor de video; https://github.com/teste652/Diretor)` } };
}

export function parseOpenverse(json: unknown): StockPhoto[] {
  const results = (json as { results?: unknown })?.results;
  if (!Array.isArray(results)) return [];
  const out: StockPhoto[] = [];
  for (const p of results as Record<string, unknown>[]) {
    const downloadUrl = str(p.url);
    if (!p.id || !downloadUrl) continue;
    const id = str(p.id);
    // O endpoint oficial serve a miniatura pelo UUID, mesmo quando o arquivo
    // original e o campo thumbnail apontam para outro domínio.
    const thumbnailUrl = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
      ? `${OPENVERSE_IMAGES}${id}/thumb/`
      : undefined;
    const category = PHOTO_CATEGORIES.find((v) => v === p.category);
    const license = [str(p.license).toUpperCase(), str(p.license_version)].filter(Boolean).join(' ');
    const attribution = str(p.attribution);
    out.push({
      id: `openverse:${p.id}`,
      provider: 'openverse',
      description: str(p.title),
      width: num(p.width),
      height: num(p.height),
      author: str(p.creator),
      license: license || 'licença aberta',
      ...(attribution ? { attribution } : {}),
      pageUrl: str(p.foreign_landing_url),
      downloadUrl,
      thumbnailUrl,
      category,
    });
  }
  return out;
}

/** O que a IA recebe de cada foto: sem endereços (o download vai pelo id, nunca por URL). */
export function compactPhoto(p: StockPhoto): Record<string, unknown> {
  return {
    photoId: p.id,
    desc: p.description || '(sem descrição)',
    w: p.width,
    h: p.height,
    by: p.author || '(sem autor)',
    license: p.license,
    ...(p.category ? { category: p.category } : {}),
    ...(p.attribution ? { credit: p.attribution } : {}),
  };
}

/** Parte do nome de arquivo a partir da descrição: sem acentos, minúsculas, curto. */
export function slugify(text: string, max = 40): string {
  const slug = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
  return slug;
}

const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp']);

/** Extensão do arquivo: da URL ou do content-type; "jpg" quando não dá para saber. */
export function photoExtension(downloadUrl: string, contentType?: string | null): string {
  try {
    const ext = new URL(downloadUrl).pathname.split('.').pop()?.toLowerCase() ?? '';
    if (IMAGE_EXT.has(ext)) return ext === 'jpeg' ? 'jpg' : ext;
  } catch {
    /* URL estranha: decide pelo content-type */
  }
  const m = /image\/(jpeg|png|webp|gif|bmp)/i.exec(contentType ?? '');
  if (m) return m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  return 'jpg';
}

/** Nome do arquivo baixado, único por foto: "pexels-123-barbearia-escura.jpg". */
export function photoFileName(p: StockPhoto, ext: string): string {
  const id = slugify(p.id.replace(':', '-'), 60) || 'foto';
  const desc = slugify(p.description);
  return `${id}${desc ? `-${desc}` : ''}.${ext}`;
}
