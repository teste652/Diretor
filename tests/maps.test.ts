import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { groupMembers } from '../src/core/attach';
import { type GeoData, areaOf, childrenOf, inArea, placeById, readPlace, ringSize, searchPlaces, setGeo } from '../src/core/geo/data';
import { type Size, WORLD, boxOf, clampCamera, fitBox, isInside, offScreen, onScreen, pieceAt, placeUnder, toPlane, trail, zoomAt } from '../src/core/geo/explore';
import { fitView, toEarth, toScreen } from '../src/core/geo/view';
import { foldedAway } from '../src/core/groupFold';
import { mapInfo } from '../src/core/mapInfo';
import { MAP_LOOKS, MAP_LOOK_IDS, readFigure } from '../src/core/maps';
import { type Project, type ShapeClip, type TitleClip, createProject, findClip, parseProject } from '../src/core/model';
import { type Op, applyOps } from '../src/core/operations';
import { evalClipProp } from '../src/core/properties';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../src/core/geo/${name}.json`, import.meta.url), 'utf8'));
beforeAll(() => setGeo({ mundo: read('mundo'), brasil: read('brasil'), cidades: read('cidades') } as GeoData));

const make = (ops: Op[], size?: [number, number]): Project => {
  const p = createProject();
  if (size) p.settings = { ...p.settings, width: size[0], height: size[1] };
  return applyOps(p, ops).project;
};
const place = (text: string, opts?: Parameters<typeof readPlace>[1]) => {
  const r = readPlace(text, opts);
  return typeof r === 'string' ? r : r.id;
};

describe('lugares', () => {
  it('acha países, estados e cidades pelo nome em português', () => {
    expect(place('Brasil')).toBe('BR');
    expect(place('alemanha')).toBe('DE');
    expect(place('São Paulo')).toBe('BR-SP');
    expect(place('São Paulo, SP')).toBe('3550308');
    expect(place('sao paulo (cidade)')).toBe('3550308');
    expect(place('Rio de Janeiro', { city: true })).toBe('3304557');
    expect(place('Paris, França')).toBe('cidade:Paris,FR');
    expect(placeById(place('Nova York'))?.kind).toBe('cidade');
    expect(place('Nordeste')).toBe('regiao:BR-NE');
    expect(place('Mundo')).toBe('mundo');
  });
  it('um nome que não existe diz o que há de parecido', () => {
    const r = readPlace('Brazilia');
    expect(typeof r).toBe('string');
  });
  it('na busca dentro do Brasil, o estado vem antes da cidade com o mesmo nome', () => {
    expect(searchPlaces('sao paulo', 3, 'BR').map((p) => p.id).slice(0, 2)).toEqual(['BR-SP', '3550308']);
  });
  it('o Brasil tem 27 estados, e São Paulo, 645 municípios', () => {
    expect(childrenOf('BR')).toHaveLength(27);
    expect(childrenOf('BR-SP')).toHaveLength(645);
  });
  it('sabe em que estado e em que município cai um ponto', () => {
    expect(pieceAt('BR', [-46.63, -23.55])?.place.id).toBe('BR-SP');
    expect(pieceAt('BR', [-41, -12.5])?.place.id).toBe('BR-BA');
    expect(pieceAt('BR-SP', [-47.06, -22.9])?.place.name).toBe('Campinas');
    expect(inArea(areaOf('BR'), [-58.4, -34.6])).toBe(false);
  });
  it('todo município tem o contorno inteiro: a sede cai dentro dele, e a área é a de verdade', () => {
    // Uma malha com só a primeira ilha de cada município litorâneo passaria despercebida no mapa do país.
    const towns = childrenOf('BR').flatMap((uf) => (uf.id === 'BR-DF' ? [] : childrenOf(uf.id)));
    expect(towns).toHaveLength(5569);
    const lost = towns.filter((t) => !inArea(areaOf(t.id), t.point!));
    expect(lost.length).toBeLessThan(60);
    const km2 = (id: string) => areaOf(id).reduce((n, poly) => n + ringSize(poly[0]), 0) * 111.2 ** 2;
    expect(km2('3304557')).toBeGreaterThan(1100);
    expect(km2('3304557')).toBeLessThan(1300);
    expect(km2('3550308')).toBeGreaterThan(1450);
    expect(km2('3550308')).toBeLessThan(1600);
  });
  it('a tela e a Terra são a mesma conta, ida e volta', () => {
    for (const [id, proj] of [['BR', 'plano'], ['BR', 'globo'], ['mundo', 'mundo']] as const) {
      const v = fitView(areaOf(id), proj, 1600, 900, 40, -30);
      const at = toScreen(v, [-46.6, -23.5])!;
      const back = toEarth(v, at)!;
      expect(back[0]).toBeCloseTo(-46.6, 3);
      expect(back[1]).toBeCloseTo(-23.5, 3);
    }
  });
});

describe('o mapa de escolher', () => {
  const s: Size = { w: 1000, h: 640 };
  const at = (id: string) => placeById(id)!;
  /** O que o clique num ponto da Terra escolhe, com a câmera enquadrando `view`. */
  const click = (view: string, chosen: string, earth: [number, number]) => {
    const c = view === 'mundo' ? fitBox(WORLD, s, 1) : fitBox(boxOf(at(view)), s);
    return placeUnder(c, s, onScreen(c, s, toPlane(earth)), at(chosen))?.id;
  };
  it('de longe escolhe o país; dentro dele, o estado; dentro do estado do Brasil, a cidade', () => {
    expect(click('mundo', 'BR', [-46.6, -23.5])).toBe('BR');
    expect(click('mundo', 'BR', [-100, 40])).toBe('US');
    expect(click('BR', 'BR', [-46.6, -23.5])).toBe('BR-SP');
    expect(click('BR-SP', 'BR-SP', [-47.06, -22.9])).toBe('3509502');
    expect(click('US', 'US', [-117, 35])).toBe('US-CA');
    expect(click('FR', 'FR', [2.35, 48.857])).toBe('cidade:Paris,FR');
  });
  it('o vizinho do escolhido continua sendo um país inteiro, e o mar não é nada', () => {
    expect(click('BR', 'BR', [-64, -34])).toBe('AR');
    expect(click('mundo', 'BR', [-30, 0])).toBeUndefined();
  });
  it('perto demais de um país, os estados abrem mesmo sem ele estar escolhido', () => {
    expect(click('BR-SP', 'JP', [-47.06, -22.9])).toMatch(/^BR-SP|^35/);
  });
  it('o zoom deixa parado o ponto debaixo do mouse, e a câmera não sai do mapa', () => {
    const c = fitBox(boxOf(at('BR')), s);
    const before = offScreen(c, s, [300, 200]);
    const after = offScreen(zoomAt(c, s, [300, 200], 2.5), s, [300, 200]);
    before.forEach((v, i) => expect(after[i]).toBeCloseTo(v, 6));
    const far = clampCamera({ x: 900, y: -900, k: 0.01 }, s);
    expect(far.x).toBeLessThanOrEqual(180);
    expect(far.k).toBeGreaterThan(1);
  });
  it('sabe o caminho até o lugar, e o que fica dentro do quê', () => {
    expect(trail(at('3509502')).map((p) => p.name)).toEqual(['Mundo', 'Brasil', 'São Paulo', 'Campinas']);
    expect(isInside(at('3509502'), at('BR'))).toBe(true);
    expect(isInside(at('BR-BA'), at('regiao:BR-NE'))).toBe(true);
    expect(isInside(at('BR-BA'), at('regiao:BR-S'))).toBe(false);
    expect(isInside(at('BR'), at('BR'))).toBe(false);
  });
});

describe('o que a pessoa digita no cartão', () => {
  it('separa o número do texto', () => {
    expect(readFigure('32.000 compradores')).toEqual({ value: 32000, text: '# compradores' });
    expect(readFigure('R$ 4,5 mi')).toEqual({ value: 4.5, text: 'R$ # mi' });
    expect(readFigure('12500', 'vendas')).toEqual({ value: 12500, text: '# vendas' });
    expect(readFigure('2024')).toEqual({ value: 2024, text: '#' });
  });
  it('texto sem número, ou com um ano no meio, fica como está', () => {
    expect(readFigure('Maior porto')).toEqual({ text: 'Maior porto' });
    expect(readFigure('Desde 1998')).toEqual({ text: 'Desde 1998' });
    expect(readFigure('  ')).toEqual({});
  });
});

describe('addMap', () => {
  const full: Op = { op: 'addMap', id: 'm', place: 'Brasil', at: 2, scan: true, names: true, places: [{ place: 'Bahia', value: 12500, text: '# compradores' }, { place: 'Curitiba' }], routes: [['São Paulo, SP', 'Manaus']] };

  it('monta um grupo de camadas comuns, que guarda e reabre igual', () => {
    const p = make([full]);
    const g = findClip(p, 'm') as ShapeClip;
    expect(g.start).toBe(2);
    expect(mapInfo(g)).toMatchObject({ place: 'BR', look: 'escuro' });
    expect(p.clips.length).toBe(groupMembers(p, 'm').length + 1);
    for (const id of ['m_fundo', 'm_lugar', 'm_contorno', 'm_divisas', 'm_paises', 'm_area1', 'm_cartao1', 'm_rota1']) expect(findClip(p, id), id).toBeTruthy();
    const again = parseProject(JSON.parse(JSON.stringify(p)));
    // O raio de fábrica é arredondado ao abrir (em toda forma; não aparece num desenho).
    const bare = (q: Project) => q.clips.map((c) => (c.kind === 'shape' ? { ...c, shape: { ...c.shape, radius: 0 } } : c));
    expect(bare(again)).toEqual(bare(p));
    // Nada passa do fim do mapa.
    for (const c of p.clips) expect(c.start + c.duration).toBeLessThanOrEqual(g.start + g.duration + 1e-3);
  });

  it('o número conta até o valor, e o cartão entra quando o scanner chega no lugar', () => {
    const p = make([{ ...full, places: [{ place: 'Amazonas', value: 10 }, { place: 'Rio Grande do Sul', value: 20 }] } as Op]);
    const of = (name: string) => p.clips.find((c) => c.name === `Cartão: ${name}`)!;
    expect(of('Amazonas').start).toBeLessThan(of('Rio Grande do Sul').start);
    const num = findClip(p, `${of('Rio Grande do Sul').id}_valor`) as TitleClip;
    expect(evalClipProp(num, 'count', num.start + num.duration - 0.01)).toBe(20);
  });

  it('os cartões ficam inteiros no quadro e não se cobrem', () => {
    for (const size of [[1920, 1080], [1080, 1920], [1080, 1080]] as [number, number][]) {
      const p = make([{ op: 'addMap', id: 'm', place: 'Brasil', places: ['Bahia', 'Sergipe', 'Alagoas', 'Pernambuco', 'São Paulo', 'Rio de Janeiro'].map((x, i) => ({ place: x, value: 1000 * (i + 1), text: '# vendas' })) }], size);
      const boxes = p.clips.filter((c) => /^m_cartao\d+_fundo$/.test(c.id)).map((c) => ({ x: evalClipProp(c, 'x', 99), y: evalClipProp(c, 'y', 99), w: (c as ShapeClip).shape.width, h: (c as ShapeClip).shape.height }));
      expect(boxes).toHaveLength(6);
      for (const b of boxes) {
        expect(Math.abs(b.x) + b.w / 2).toBeLessThanOrEqual(size[0] / 2);
        expect(Math.abs(b.y) + b.h / 2).toBeLessThanOrEqual(size[1] / 2);
      }
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 1 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 1).toBe(false)));
    }
  });

  it('com o globo, o mapa final cresce num grupo de dentro e chega no tamanho certo', () => {
    const p = make([{ op: 'addMap', id: 'm', place: 'Campinas, SP', zoom: true }]);
    const inner = findClip(p, 'm_mapa')!;
    expect(findClip(p, 'm_globo')).toBeTruthy();
    expect(evalClipProp(inner, 'scale', inner.start + inner.duration)).toBeCloseTo(1, 4);
    expect(evalClipProp(findClip(p, 'm_globo')!, 'scale', 0)).toBeCloseTo(1, 4);
  });

  it('todo visual monta, com fundo ou sem', () => {
    for (const look of MAP_LOOK_IDS) expect(make([{ op: 'addMap', id: 'm', place: 'Portugal', look, color: '#ff8800', background: false }]).clips.some((c) => c.id === 'm_fundo')).toBe(false);
  });

  it('no mundo com lugares acesos, o resto fica na cor de terra; a cor pedida continua valendo', () => {
    const cor = (o: object, id: string) => (make([{ op: 'addMap', id: 'm', place: 'Mundo', places: [{ place: 'Brasil' }], ...o } as Op]).clips.find((c) => c.id === id) as ShapeClip).shape.color;
    const land = MAP_LOOKS[0].land;
    expect(cor({}, 'm_lugar')).toBe(land);
    expect(cor({}, 'm_area1')).not.toBe(land);
    expect(cor({ color: '#ff8800' }, 'm_lugar')).not.toBe(land);
  });

  it('só a linha: o contorno, sem mais nada, de um país, de um estado ou de uma cidade', () => {
    for (const where of ['Brasil', 'Bahia', 'Campinas, SP']) {
      const p = make([{ op: 'addMap', id: 'm', place: where, around: false, borders: false, fill: false, background: false }]);
      expect(p.clips.map((c) => c.id)).toEqual(['m', 'm_contorno']);
    }
  });

  it('só os marcados: dois estados soltos, sem o país, enquadrados por eles', () => {
    const p = make([{ op: 'addMap', id: 'm', place: 'Brasil', around: false, borders: false, fill: false, edge: false, background: false, places: [{ place: 'BR-SP', name: '' }, { place: 'BR-RJ', name: '' }] }]);
    expect(p.clips.map((c) => c.id)).toEqual(['m', 'm_area1', 'm_area2']);
    const w = p.clips.slice(1).reduce((n, c) => n + (c as ShapeClip).shape.width, 0);
    expect(w).toBeGreaterThan(p.settings.width * 0.6);
  });

  it('diz o que está errado em vez de montar pela metade', () => {
    const wrong = (op: Record<string, unknown>) => () => make([{ op: 'addMap', place: 'Brasil', ...op } as unknown as Op]);
    expect(wrong({ place: 'Lugarnenhum' })).toThrow(/Lugarnenhum/);
    expect(wrong({ places: [{ place: 'Tóquio' }] })).toThrow(/fora deste mapa/);
    expect(wrong({ look: 'xadrez' })).toThrow(/look/);
    expect(wrong({ places: [{ place: 'Bahia', valor: 3 }] })).toThrow(/valor/);
    expect(wrong({ scan: 'diagonal' })).toThrow(/scan/);
  });
});

describe('addToMap', () => {
  it('põe mais coisas sem mexer no que já estava', () => {
    const p = make([{ op: 'addMap', id: 'm', place: 'Brasil', places: [{ place: 'Bahia', value: 1 }] }]);
    const before = structuredClone(p.clips);
    const q = applyOps(p, [{ op: 'addToMap', mapId: 'm', at: 3, places: [{ place: 'Goiás', value: 2 }] }]).project;
    expect(q.clips.filter((c) => before.some((b) => b.id === c.id))).toEqual(before);
    const card = q.clips.find((c) => c.name === 'Cartão: Goiás')!;
    expect(card.start).toBeGreaterThanOrEqual(3);
    expect((card as ShapeClip & { parentId?: string }).parentId).toBe('m');
  });
  it('num mapa que veio do globo, entra no mapa de dentro', () => {
    const p = make([{ op: 'addMap', id: 'm', place: 'Portugal', zoom: true }, { op: 'addToMap', mapId: 'm', places: [{ place: 'Lisboa' }] }]);
    const tag = p.clips.find((c) => c.kind === 'title' && c.name === 'Lisboa') as TitleClip & { parentId?: string };
    expect(tag.parentId).toBe('m_mapa');
  });
  it('só aceita o grupo de um mapa', () => {
    expect(() => make([{ op: 'addToMap', mapId: 'nada', places: [] }])).toThrow(/mapId/);
  });
});

describe('grupo fechado na linha do tempo', () => {
  const p = () => make([{ op: 'addMap', id: 'm', place: 'Brasil', places: [{ place: 'Bahia', value: 1 }] }]);
  it('o mapa nasce como uma barra só; a camada escolhida aparece com os grupos em volta', () => {
    const q = p();
    const left = (chosen: Map<string, boolean>, sel: string[] = []) => {
      const away = foldedAway(q, chosen, new Set(sel));
      return q.clips.filter((c) => !away.has(c.id)).map((c) => c.id);
    };
    expect(left(new Map())).toEqual(['m']);
    expect(left(new Map(), ['m_cartao1_valor']).sort()).toEqual(['m', 'm_cartao1', 'm_cartao1_valor']);
    // Aberto, os grupos de dentro continuam fechados.
    const open = left(new Map([['m', false]]));
    expect(open).toContain('m_cartao1');
    expect(open).not.toContain('m_cartao1_valor');
  });
  it('um grupo comum continua aberto até a pessoa fechar', () => {
    const q = make([{ op: 'addPiece', piece: 'botao', id: 'b' }]);
    expect(foldedAway(q, new Map(), new Set()).size).toBe(0);
    expect(foldedAway(q, new Map([['b', true]]), new Set()).size).toBe(groupMembers(q, 'b').length);
  });
});
