import { describe, expect, it } from 'vitest';
import {
  compactPhoto,
  openverseRequest,
  parseOpenverse,
  parsePexels,
  pexelsRequest,
  photoExtension,
  photoFileName,
  slugify,
  type StockPhoto,
} from '../src/core/stockPhotos';

describe('busca de fotos (consultas)', () => {
  it('monta a consulta do Pexels com a chave no cabeçalho', () => {
    const r = pexelsRequest('barbearia escura', 'chave-123', { orientation: 'vertical', perPage: 5 });
    const u = new URL(r.url);
    expect(u.origin + u.pathname).toBe('https://api.pexels.com/v1/search');
    expect(u.searchParams.get('query')).toBe('barbearia escura');
    expect(u.searchParams.get('orientation')).toBe('portrait');
    expect(u.searchParams.get('per_page')).toBe('5');
    expect(u.searchParams.get('locale')).toBe('pt-BR');
    expect(r.headers.Authorization).toBe('chave-123');
  });

  it('limita o tamanho da página e traduz a orientação', () => {
    expect(new URL(pexelsRequest('x', 'k', { perPage: 999 }).url).searchParams.get('per_page')).toBe('30');
    expect(new URL(pexelsRequest('x', 'k', {}).url).searchParams.get('per_page')).toBe('10');
    expect(new URL(pexelsRequest('x', 'k', { orientation: 'horizontal' }).url).searchParams.get('orientation')).toBe('landscape');
    expect(new URL(pexelsRequest('x', 'k', { orientation: 'quadrada' }).url).searchParams.get('orientation')).toBe('square');
  });

  it('monta a consulta do Openverse sem chave, só com licenças de uso livre', () => {
    const r = openverseRequest('dark barbershop', { orientation: 'horizontal' }, '1.2.3');
    const u = new URL(r.url);
    expect(u.origin + u.pathname).toBe('https://api.openverse.org/v1/images/');
    expect(u.searchParams.get('q')).toBe('dark barbershop');
    expect(u.searchParams.get('license_type')).toBe('commercial,modification');
    expect(u.searchParams.get('aspect_ratio')).toBe('wide');
    expect(r.headers.Authorization).toBeUndefined();
    expect(r.headers['User-Agent']).toContain('Diretor/1.2.3');
  });
});

describe('busca de fotos (respostas)', () => {
  it('lê a resposta do Pexels e descarta o que não tem download', () => {
    const photos = parsePexels({
      photos: [
        { id: 7, width: 4000, height: 6000, url: 'https://pexels.com/photo/7', alt: 'Barbearia escura', photographer: 'Ana', src: { original: 'https://images.pexels.com/7.jpeg' } },
        { id: 8, src: {} },
      ],
    });
    expect(photos).toHaveLength(1);
    expect(photos[0]).toMatchObject({
      id: 'pexels:7',
      provider: 'pexels',
      description: 'Barbearia escura',
      width: 4000,
      height: 6000,
      author: 'Ana',
      downloadUrl: 'https://images.pexels.com/7.jpeg',
    });
    expect(parsePexels({})).toEqual([]);
    expect(parsePexels(null)).toEqual([]);
  });

  it('lê a resposta do Openverse com a licença e o crédito', () => {
    const photos = parseOpenverse({
      results: [
        {
          id: 'abc-123',
          title: 'Barber shop',
          url: 'https://live.staticflickr.com/foto.jpg',
          width: 1024,
          height: 768,
          creator: 'Zé',
          license: 'by',
          license_version: '2.0',
          attribution: '"Barber shop" by Zé is licensed under CC BY 2.0.',
          foreign_landing_url: 'https://flickr.com/x',
        },
        { id: 'sem-url' },
      ],
    });
    expect(photos).toHaveLength(1);
    expect(photos[0].id).toBe('openverse:abc-123');
    expect(photos[0].license).toBe('BY 2.0');
    expect(photos[0].attribution).toContain('CC BY 2.0');
  });

  it('o resumo para a IA não leva endereços (o download vai pelo id)', () => {
    const p: StockPhoto = {
      id: 'pexels:7', provider: 'pexels', description: 'Barbearia', width: 10, height: 20, author: 'Ana',
      license: 'Pexels (uso livre, sem crédito obrigatório)', pageUrl: 'https://pexels.com/7', downloadUrl: 'https://images.pexels.com/7.jpeg',
    };
    const c = compactPhoto(p);
    expect(c).toEqual({ photoId: 'pexels:7', desc: 'Barbearia', w: 10, h: 20, by: 'Ana', license: 'Pexels (uso livre, sem crédito obrigatório)' });
    expect(JSON.stringify(c)).not.toContain('http');
  });
});

describe('nome do arquivo baixado', () => {
  it('tira acentos e caracteres estranhos', () => {
    expect(slugify('Barbearia escura, néon!')).toBe('barbearia-escura-neon');
    expect(slugify('')).toBe('');
  });

  it('acha a extensão pela URL ou pelo content-type', () => {
    expect(photoExtension('https://x.com/a/foto.PNG?x=1')).toBe('png');
    expect(photoExtension('https://x.com/a/foto.jpeg')).toBe('jpg');
    expect(photoExtension('https://x.com/baixar', 'image/webp')).toBe('webp');
    expect(photoExtension('https://x.com/baixar', 'application/octet-stream')).toBe('jpg');
    expect(photoExtension('nada', null)).toBe('jpg');
  });

  it('monta um nome único por foto', () => {
    const p: StockPhoto = {
      id: 'openverse:abc-123', provider: 'openverse', description: 'Barbearia escura', width: 1, height: 1, author: '',
      license: 'BY 2.0', pageUrl: '', downloadUrl: 'https://x.com/foto.jpg',
    };
    expect(photoFileName(p, 'jpg')).toBe('openverse-abc-123-barbearia-escura.jpg');
  });
});
