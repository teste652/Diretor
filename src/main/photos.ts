// Fotos da internet para o chat da IA: busca nos bancos de imagens gratuitos e baixa a
// foto escolhida para a pasta Imagens/Diretor. A IA nunca passa um endereço: ela busca,
// recebe ids, e o download usa só o endereço que veio do próprio banco de imagens.

import { app, ipcMain, nativeImage, net } from 'electron';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  compactPhoto,
  openverseRequest,
  parseOpenverse,
  parsePexels,
  pexelsRequest,
  photoExtension,
  photoFileName,
  type PhotoOrientation,
  type PhotoRequest,
  type StockPhoto,
} from '../core/stockPhotos';

/** Fotos das últimas buscas, para a miniatura e o download por id. */
const recent = new Map<string, StockPhoto>();
const REMEMBER = 300;

/** Tamanho máximo de uma foto baixada (o original do Pexels pode ser grande). */
const MAX_PHOTO_BYTES = 80 * 1024 * 1024;
const MAX_PHOTO_PREVIEWS = 4;
const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;
const MAX_PREVIEW_EDGE = 384;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

function remember(photos: StockPhoto[]): void {
  for (const p of photos) {
    recent.delete(p.id);
    recent.set(p.id, p);
  }
  while (recent.size > REMEMBER) recent.delete(recent.keys().next().value!);
}

export const photosDir = () => join(app.getPath('pictures'), 'Diretor');

function friendly(provider: string, status: number): string {
  if (status === 401 || status === 403)
    return provider === 'pexels'
      ? 'O Pexels recusou a chave de API. Confira a chave na tela "Mídia e Baixar" do Diretor.'
      : 'O banco de imagens recusou a consulta. Tente de novo em alguns minutos.';
  if (status === 429) return 'O banco de imagens pediu uma pausa (muitas buscas seguidas). Espere um pouco e tente de novo.';
  return `O banco de imagens respondeu ${status}. Tente de novo em alguns minutos.`;
}

async function searchProvider(req: PhotoRequest, provider: 'pexels' | 'openverse'): Promise<StockPhoto[] | { error: string }> {
  let res: Response;
  try {
    res = await net.fetch(req.url, { headers: req.headers, signal: AbortSignal.timeout(20_000), cache: 'no-store' });
  } catch (e) {
    if (e instanceof Error && e.name === 'TimeoutError') return { error: 'A busca demorou demais. Confira a internet e tente de novo.' };
    return { error: `Não consegui falar com o banco de imagens: ${e instanceof Error ? e.message : e}. Confira a internet.` };
  }
  if (!res.ok) return { error: friendly(provider, res.status) };
  try {
    const json = await res.json();
    return provider === 'pexels' ? parsePexels(json) : parseOpenverse(json);
  } catch {
    return { error: 'O banco de imagens respondeu algo que não entendi. Tente de novo.' };
  }
}

export interface PhotoSearchResult {
  provider: 'pexels' | 'openverse';
  total: number;
  photos: Record<string, unknown>[];
}

type StockPhotoPreview =
  | { photoId: string; preview: { mimeType: 'image/png'; data: string } }
  | { photoId: string; error: string };

export interface PhotoInspectResult {
  photos: StockPhotoPreview[];
}

async function inspectPhoto(photoId: string): Promise<StockPhotoPreview> {
  const photo = recent.get(photoId);
  if (!photo) return { photoId, error: 'ID fora das últimas buscas. Busque a foto de novo.' };
  if (!photo.thumbnailUrl) return { photoId, error: 'O banco não forneceu uma miniatura para esta foto.' };

  const cancel = new AbortController();
  const timeout = AbortSignal.timeout(12_000);
  try {
    const res = await net.fetch(photo.thumbnailUrl, {
      headers: { Accept: 'image/png, image/jpeg' },
      signal: AbortSignal.any([cancel.signal, timeout]),
      redirect: 'error',
      credentials: 'omit',
    });
    if (!res.ok || !res.body) return { photoId, error: `Miniatura indisponível (HTTP ${res.status}).` };
    if (Number(res.headers.get('content-length')) > MAX_PREVIEW_BYTES) return { photoId, error: 'A miniatura é grande demais.' };

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_PREVIEW_BYTES) return { photoId, error: 'A miniatura é grande demais.' };
      chunks.push(value);
    }
    const buffer = Buffer.concat(chunks, bytes);
    const isPng = buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
    const isJpeg = buffer.subarray(0, JPEG_SIGNATURE.length).equals(JPEG_SIGNATURE);
    if (!isPng && !isJpeg) return { photoId, error: 'O banco não entregou uma miniatura em PNG ou JPEG.' };
    const image = nativeImage.createFromBuffer(buffer);
    if (image.isEmpty()) return { photoId, error: 'Não consegui ler a miniatura.' };
    const { width, height } = image.getSize();
    const scale = MAX_PREVIEW_EDGE / Math.max(width, height);
    const small = scale < 1
      ? image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) })
      : image;
    return { photoId, preview: { mimeType: 'image/png', data: small.toPNG().toString('base64') } };
  } catch {
    return { photoId, error: timeout.aborted ? 'A miniatura demorou demais.' : 'Não consegui obter a miniatura.' };
  } finally {
    cancel.abort();
  }
}

export function registerPhotos(): void {
  ipcMain.handle(
    'photos:search',
    async (_e, o: { query?: unknown; orientation?: unknown; perPage?: unknown; pexelsKey?: unknown; category?: unknown }): Promise<PhotoSearchResult | { error: string }> => {
      const query = typeof o?.query === 'string' ? o.query.trim() : '';
      if (!query) return { error: 'Diga o que procurar (ex.: "barbearia escura").' };
      const orientation = (['horizontal', 'vertical', 'quadrada'] as const).find((v) => v === o?.orientation) as PhotoOrientation | undefined;
      const perPage = typeof o?.perPage === 'number' ? o.perPage : undefined;
      const category = o?.category === 'photograph' ? o.category : undefined;
      const key = typeof o?.pexelsKey === 'string' ? o.pexelsKey.trim() : '';
      // Com a chave do Pexels, ele vem primeiro (fotos de banco, melhores para vídeo).
      // Sem chave (ou se o Pexels falhar), o Openverse responde sem chave nenhuma.
      if (key) {
        const r = await searchProvider(pexelsRequest(query, key, { orientation, perPage }), 'pexels');
        if (!('error' in r)) {
          remember(r);
          return { provider: 'pexels', total: r.length, photos: r.map(compactPhoto) };
        }
        // Chave recusada: o erro orienta a conferir; outros erros caem para o Openverse.
        if (r.error.includes('chave')) return r;
      }
      const r = await searchProvider(openverseRequest(query, { orientation, perPage, category }, app.getVersion()), 'openverse');
      if ('error' in r) return r;
      remember(r);
      return { provider: 'openverse', total: r.length, photos: r.map(compactPhoto) };
    },
  );

  ipcMain.handle('photos:inspect', async (_e, photoIds: unknown): Promise<PhotoInspectResult | { error: string }> => {
    if (!Array.isArray(photoIds) || photoIds.length === 0 || photoIds.length > MAX_PHOTO_PREVIEWS || !photoIds.every((id) => typeof id === 'string')) {
      return { error: `Informe de 1 a ${MAX_PHOTO_PREVIEWS} IDs de foto.` };
    }
    return { photos: await Promise.all(photoIds.map(inspectPhoto)) };
  });

  ipcMain.handle('photos:download', async (_e, photoId: unknown): Promise<{ path: string; name: string; photo: Record<string, unknown> } | { error: string }> => {
    const photo = typeof photoId === 'string' ? recent.get(photoId) : undefined;
    if (!photo) return { error: 'Foto não encontrada: busque de novo com search_photos e use um photoId da resposta.' };
    let res: Response;
    try {
      res = await net.fetch(photo.downloadUrl, { signal: AbortSignal.timeout(45_000), redirect: 'follow' });
    } catch (e) {
      if (e instanceof Error && e.name === 'TimeoutError') return { error: 'O download demorou demais. Tente de novo, ou escolha outra foto.' };
      return { error: `Não consegui baixar a foto: ${e instanceof Error ? e.message : e}.` };
    }
    if (!res.ok || !res.body) return { error: `Não consegui baixar a foto: o site respondeu ${res.status}. Escolha outra foto.` };
    const type = res.headers.get('content-type');
    if (type && !/^image\//i.test(type) && !/octet-stream/i.test(type)) return { error: `O endereço não entregou uma imagem (veio ${type}). Escolha outra foto.` };
    const ext = photoExtension(photo.downloadUrl, type);
    const dir = photosDir();
    const dest = join(dir, photoFileName(photo, ext));
    const name = dest.split(/[\\/]/).pop()!;
    // Já baixada antes: usa o arquivo que está na pasta.
    if (existsSync(dest) && statSync(dest).size > 0) return { path: dest, name, photo: compactPhoto(photo) };
    mkdirSync(dir, { recursive: true });
    const tmp = `${dest}.part`;
    try {
      const out = createWriteStream(tmp);
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        got += value.byteLength;
        if (got > MAX_PHOTO_BYTES) throw new Error('a foto é grande demais (mais de 80 MB)');
        await new Promise<void>((ok, bad) => out.write(value, (err) => (err ? bad(err) : ok())));
      }
      await new Promise<void>((ok, bad) => out.end((err?: Error | null) => (err ? bad(err) : ok())));
      if (got === 0) throw new Error('o arquivo veio vazio');
      renameSync(tmp, dest);
    } catch (e) {
      rmSync(tmp, { force: true });
      return { error: `Não consegui baixar a foto: ${e instanceof Error ? e.message : e}.` };
    }
    return { path: dest, name, photo: compactPhoto(photo) };
  });
}
