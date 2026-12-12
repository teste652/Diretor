import { expect, it, vi } from 'vitest';
import { registerPhotos } from '../src/main/photos';

type PhotoHandler = (event: unknown, input: unknown) => Promise<unknown>;

const electron = vi.hoisted(() => ({
  app: { getVersion: () => '1.0.0' },
  ipcMain: { handle: vi.fn<(channel: string, handler: PhotoHandler) => void>() },
  net: { fetch: vi.fn() },
  nativeImage: { createFromBuffer: vi.fn() },
}));
vi.mock('electron', () => electron);

it('inspeciona só IDs da busca e mantém os resultados individuais em ordem', async () => {
  const firstId = '7992f788-c8f6-459c-8186-b87edfb6bebe';
  const secondId = '4bc43a04-ef46-4544-a0c1-63c63f56e276';
  const original = 'https://example.org/foto.jpg';
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  electron.net.fetch
    .mockResolvedValueOnce(Response.json({ results: [{ id: firstId, url: original }, { id: secondId, url: original }] }))
    .mockResolvedValueOnce(new Response(png))
    .mockResolvedValueOnce(new Response(new Uint8Array(2 * 1024 * 1024 + 1)));
  const resize = vi.fn(() => ({ toPNG: () => Buffer.from(png) }));
  electron.nativeImage.createFromBuffer.mockReturnValue({ isEmpty: () => false, getSize: () => ({ width: 600, height: 400 }), resize });
  registerPhotos();
  const handlers = new Map(electron.ipcMain.handle.mock.calls);
  await handlers.get('photos:search')!(null, { query: 'televisão de tubo', category: 'photograph' });

  const invalid = 'https://example.org/outra.jpg';
  const inspect = handlers.get('photos:inspect')!;
  await expect(inspect(null, [firstId, firstId, firstId, firstId, firstId])).resolves.toHaveProperty('error');
  await expect(inspect(null, [`openverse:${firstId}`, invalid, `openverse:${secondId}`])).resolves.toEqual({
    photos: [
      { photoId: `openverse:${firstId}`, preview: { mimeType: 'image/png', data: Buffer.from(png).toString('base64') } },
      { photoId: invalid, error: expect.any(String) },
      { photoId: `openverse:${secondId}`, error: 'A miniatura é grande demais.' },
    ],
  });
  expect(electron.net.fetch).toHaveBeenCalledTimes(3);
  expect(electron.net.fetch).toHaveBeenNthCalledWith(2, `https://api.openverse.org/v1/images/${firstId}/thumb/`, expect.objectContaining({
    redirect: 'error', credentials: 'omit',
  }));
  expect(resize).toHaveBeenCalledWith({ width: 384, height: 256 });
});
