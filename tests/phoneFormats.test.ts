import { describe, expect, it } from 'vitest';
import { VOLUME_MODES } from '../src/core/export';
import { bestSettings, DEFAULT_EXPORT_SETTINGS, outputFormat } from '../src/core/exportSettings';
import { createProject, PROJECT_FORMATS } from '../src/core/model';
import { PHONE_FORMATS, PHONE_VOLUMES } from '../src/shared/phone';

describe('formatos do projeto novo no celular', () => {
  it('são os do Novo projeto no computador, com os mesmos nomes e tamanhos', () => {
    const pc = PROJECT_FORMATS.map((f) => `${f.id} ${f.label} ${f.width}x${f.height}`);
    expect(PHONE_FORMATS.map((f) => `${f.id} ${f.label} ${f.width}x${f.height}`).sort()).toEqual(pc.sort());
  });
});

describe('o vídeo para baixar no celular', () => {
  const out = (id: string) => {
    const p = createProject('x', PROJECT_FORMATS.find((f) => f.id === id));
    const o = outputFormat(p, bestSettings(p, { ...DEFAULT_EXPORT_SETTINGS, quality: 'leve', draft: true }));
    return `${o.width}x${o.height}`;
  };
  it('sai inteiro, no tamanho do formato, mesmo com o Exportar do computador no leve', () => {
    expect({ c: out('9x16'), l: out('16x9'), r: out('4x3'), q: out('1x1'), f: out('4x5') }).toEqual({ c: '1080x1920', l: '1920x1080', r: '1080x1920', q: '1080x1080', f: '1080x1350' });
    const p = createProject('x', PROJECT_FORMATS[0]);
    const s = bestSettings(p, { ...DEFAULT_EXPORT_SETTINGS, quality: 'leve', draft: true });
    expect([s.quality, s.draft]).toEqual(['alta', false]);
  });
  it('o som tem as mesmas opções e os mesmos nomes do Exportar, com o Redes sociais primeiro', () => {
    expect(PHONE_VOLUMES.map((v) => v.id).sort()).toEqual([...VOLUME_MODES].sort());
    expect(PHONE_VOLUMES[0].id).toBe(DEFAULT_EXPORT_SETTINGS.volume);
  });
  it('um projeto em 4K sai em 4K', () => {
    const p = createProject('x', PROJECT_FORMATS[0]);
    p.settings.width = 3840;
    p.settings.height = 2160;
    expect(outputFormat(p, bestSettings(p, DEFAULT_EXPORT_SETTINGS))).toMatchObject({ width: 3840, height: 2160 });
  });
});
