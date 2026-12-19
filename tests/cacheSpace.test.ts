import { describe, expect, it } from 'vitest';
import { type CacheEntry, type CacheUse, cleanPlan, groupCache, ORPHAN_AGE_MS, parseLimit, summarize } from '../src/core/cacheSpace';

const K1 = 'a'.repeat(24);
const K2 = 'b'.repeat(24);
const K3 = 'c'.repeat(24);
const NOW = 100 * 24 * 3600_000;
const DAY = 24 * 3600_000;
const e = (dir: 'proxies' | 'audio', name: string, size: number, ageDays = 10): CacheEntry => ({ dir, name, size, mtime: NOW - ageDays * DAY });

const use = (o: Partial<{ proxy: string[]; sound: string[]; variants: string[]; missing: string[]; sessionProxy: string[]; sessionSound: string[]; complete: boolean }> = {}): CacheUse => ({
  proxyKeys: new Set(o.proxy ?? []),
  soundKeys: new Set(o.sound ?? []),
  variants: new Set(o.variants ?? []),
  missing: new Set(o.missing ?? []),
  sessionProxy: new Set(o.sessionProxy ?? []),
  sessionSound: new Set(o.sessionSound ?? []),
  startedAt: NOW - 3600_000,
  complete: o.complete ?? true,
});
const ids = (gs: { id: string }[]) => gs.map((g) => g.id).sort();

describe('groupCache', () => {
  it('junta o som de um vídeo (PCM, picos, marcas) e separa variações, proxies, trechos e cópias pela metade', () => {
    const gs = groupCache([
      e('proxies', `${K1}.mp4`, 100),
      e('proxies', `render-${'d'.repeat(32)}.mp4`, 5),
      e('proxies', `${K2}.parte.mp4`, 7),
      e('proxies', 'originais.json', 1),
      e('audio', `${K1}.pcm`, 50),
      e('audio', `${K1}.picos`, 1),
      e('audio', `${K1}.marcas-3.json`, 1),
      e('audio', `${K1}-0123abcd.pcm`, 50),
      e('audio', `${K1}.pcm.parte`, 9),
      e('audio', 'originais.json', 1),
    ]);
    const by = Object.fromEntries(gs.map((g) => [g.id, g]));
    expect(by[`proxy:${K1}`].size).toBe(100);
    expect(by[`sound:${K1}`].size).toBe(52);
    expect(by[`variant:${K1}-0123abcd`].key).toBe(K1);
    expect(gs.filter((g) => g.kind === 'part')).toHaveLength(2);
    expect(gs.filter((g) => g.kind === 'render')).toHaveLength(1);
    // originais.json não é cópia.
    expect(gs.reduce((s, g) => s + g.size, 0)).toBe(100 + 5 + 7 + 52 + 50 + 9);
  });
});

describe('cleanPlan', () => {
  const files = [
    e('proxies', `${K1}.mp4`, 100),
    e('proxies', `${K2}.mp4`, 100),
    e('audio', `${K1}.pcm`, 50),
    e('audio', `${K1}-0123abcd.pcm`, 50),
    e('audio', `${K1}-99999999.pcm`, 50),
    e('audio', `${K2}.pcm`, 50),
  ];
  const groups = groupCache(files);

  it('sozinha: apaga cópias de vídeos fora dos projetos e variações do som que nenhum clipe usa', () => {
    const plan = cleanPlan(groups, use({ proxy: [K1], sound: [K1], variants: [`${K1}-0123abcd`] }), { mode: 'auto', limit: null, now: NOW });
    expect(ids(plan)).toEqual([`proxy:${K2}`, `sound:${K2}`, `variant:${K1}-99999999`].sort());
  });

  it('sozinha: o que saiu de um projeto há pouco fica (dá tempo de desfazer)', () => {
    const fresh = groupCache([e('proxies', `${K2}.mp4`, 100, 1)]);
    expect(cleanPlan(fresh, use(), { mode: 'auto', limit: null, now: NOW })).toEqual([]);
    expect(ids(cleanPlan(fresh, use(), { mode: 'orphans', limit: null, now: NOW }))).toEqual([`proxy:${K2}`]);
    expect(ORPHAN_AGE_MS).toBe(2 * DAY);
  });

  it('sem ler todos os projetos, a limpeza sozinha não apaga por "não estar em projeto"', () => {
    expect(cleanPlan(groups, use({ complete: false }), { mode: 'auto', limit: null, now: NOW })).toEqual([]);
  });

  it('teto: saem os usados há mais tempo, nunca os desta sessão', () => {
    const gs = groupCache([e('proxies', `${K1}.mp4`, 100, 5), e('proxies', `${K2}.mp4`, 100, 9), e('proxies', `${K3}.mp4`, 100, 1)]);
    const u = use({ proxy: [K1, K2, K3], sessionProxy: [K2] });
    expect(ids(cleanPlan(gs, u, { mode: 'auto', limit: 150, now: NOW }))).toEqual([`proxy:${K1}`, `proxy:${K3}`].sort());
    expect(ids(cleanPlan(gs, u, { mode: 'auto', limit: 250, now: NOW }))).toEqual([`proxy:${K1}`]);
  });

  it('a cópia de um original apagado que um projeto usa nunca sai, nem no teto nem no Apagar tudo', () => {
    const u = use({ proxy: [K1], sound: [K1], missing: [K1] });
    expect(ids(cleanPlan(groups, u, { mode: 'all', limit: 0, now: NOW }))).toEqual([`proxy:${K2}`, `sound:${K2}`, `variant:${K1}-0123abcd`, `variant:${K1}-99999999`].sort());
    expect(cleanPlan(groups, u, { mode: 'auto', limit: 0, now: NOW }).some((g) => g.key === K1 && g.kind !== 'variant')).toBe(false);
  });

  it('Apagar tudo deixa o projeto aberto e a cópia pela metade que está sendo feita', () => {
    const gs = groupCache([e('proxies', `${K1}.mp4`, 100), e('proxies', `${K2}.parte.mp4`, 9, 0), e('proxies', `${K3}.parte.mp4`, 9, 3)]);
    expect(ids(cleanPlan(gs, use({ sessionProxy: [K1] }), { mode: 'all', limit: null, now: NOW }))).toEqual([`part:proxies:${K3}.parte.mp4`]);
  });

  it('trechos renderizados: os velhos saem sozinhos, os desta sessão ficam', () => {
    const gs = groupCache([e('proxies', `render-${'1'.repeat(32)}.mp4`, 5, 8), e('proxies', `render-${'2'.repeat(32)}.mp4`, 5, 3), e('proxies', `render-${'3'.repeat(32)}.mp4`, 5, 0)]);
    expect(cleanPlan(gs, use(), { mode: 'auto', limit: null, now: NOW })).toHaveLength(1);
    expect(cleanPlan(gs, use(), { mode: 'orphans', limit: null, now: NOW })).toHaveLength(2);
  });
});

describe('summarize', () => {
  it('soma por tipo, o que é de original apagado e o que o botão liberaria', () => {
    const gs = groupCache([e('proxies', `${K1}.mp4`, 100), e('proxies', `${K2}.mp4`, 30), e('audio', `${K1}.pcm`, 50), e('audio', `${K1}-0123abcd.pcm`, 20)]);
    const s = summarize(gs, use({ proxy: [K1], sound: [K1], missing: [K1] }), NOW);
    expect(s).toMatchObject({ total: 200, proxies: 130, sound: 50, variants: 20, missing: 150, orphans: 50 });
  });
});

describe('parseLimit', () => {
  it('aceita só os tetos da lista; o resto vira o padrão', () => {
    expect(parseLimit(5)).toBe(5);
    expect(parseLimit(null)).toBeNull();
    expect(parseLimit(7)).toBe(10);
    expect(parseLimit('x')).toBe(10);
  });
});
