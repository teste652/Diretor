import { paperStyle, refreshPaper } from '../src/core/paperStyle';
import { describe, expect, it } from 'vitest';
import { type AnimEvent, designTimes, eventStats, findAnimations, findCuts, flatColors, hookTimes, pickCuts, pickEvents, snapColor, tonesOf, withCuts } from '../src/core/styleMeasure';
import type { ReferenceAnalysis } from '../src/core/referenceAnalysis';
import { addToOwn, filledBlocks, freeName, measuredPoints, mentionedStyles, mixStyles, ownStyle, ownStylePrompt, parseOwnReading, parseReading, parseStyle, picksLabel, styleEntry, styleForAi, styleRequest, togglePick, type VideoStyle } from '../src/core/videoStyle';

const W = 96;
const H = 54;
const FPS = 24;
/** Um quadro cinza com um retângulo claro. */
const frame = (bg: number, box?: { x: number; y: number; w: number; h: number; v: number }) => {
  const f = new Uint8Array(W * H).fill(bg);
  if (box) for (let y = Math.max(0, Math.round(box.y)); y < Math.min(H, box.y + box.h); y++) for (let x = Math.max(0, Math.round(box.x)); x < Math.min(W, box.x + box.w); x++) f[y * W + x] = box.v;
  return f;
};

describe('animações medidas quadro a quadro', () => {
  it('acha a caixa que entra e para, com o começo, a duração e o lugar', () => {
    // Fundo parado; aos 1 s a caixa sobe de fora do quadro em 0,5 s e fica.
    const frames = Array.from({ length: 72 }, (_, i) => frame(30, i < 24 ? undefined : { x: 32, y: Math.max(16, 54 - (i - 24) * 3.2), w: 32, h: 16, v: 230 }));
    const [e, ...rest] = findAnimations({ w: W, h: H, fps: FPS, frames }, []);
    expect(rest).toEqual([]);
    expect(e.t).toBeCloseTo(1, 1);
    expect(e.duration).toBeGreaterThan(0.4);
    expect(e.duration).toBeLessThan(0.6);
    expect(e.box[0]).toBeGreaterThan(20);
    expect(e.box[0] + e.box[2]).toBeLessThan(80);
  });
  it('o que aparece de uma vez conta como sem animação, e o corte não conta', () => {
    const frames = Array.from({ length: 72 }, (_, i) => (i >= 48 ? frame(200) : frame(30, i >= 24 ? { x: 40, y: 20, w: 16, h: 16, v: 240 } : undefined)));
    const found = findAnimations({ w: W, h: H, fps: FPS, frames }, [2]);
    expect(found).toHaveLength(1);
    expect(eventStats(found, 3)).toMatchObject({ count: 1, instant: 1 });
  });
  it('o que mexe e volta (um rosto falando) não é animação', () => {
    const frames = Array.from({ length: 72 }, (_, i) => frame(30, { x: 40, y: 20 + (i % 2), w: 16, h: 16, v: 200 }));
    expect(findAnimations({ w: W, h: H, fps: FPS, frames }, [])).toEqual([]);
  });
});

describe('cortes medidos quadro a quadro', () => {
  /** Uma cena com desenho próprio (cada `seed` é outra cena), que anda um pouco a cada quadro. */
  const scene = (seed: number, i: number) => {
    const f = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) f[y * W + x] = 128 + 100 * Math.sin((x + i * 0.1) / (3 + seed) + y / (9 - seed) + seed * 2);
    return f;
  };
  const cutsOf = (frames: Uint8Array[]) => findCuts({ w: W, h: H, fps: FPS, frames });
  it('acha cenas de 0,25 s, que a medida de 8 quadros por segundo perde', () => {
    const frames = Array.from({ length: 48 }, (_, i) => scene(i < 24 ? 1 : i < 30 ? 2 : i < 36 ? 4 : 5, i));
    expect(cutsOf(frames).cuts.map((c) => [c.t, c.type])).toEqual([[1, 'corte'], [1.25, 'corte'], [1.5, 'corte']]);
  });
  it('o clarão no meio da mesma cena não é corte; entre duas cenas, é um corte no branco', () => {
    const white = new Uint8Array(W * H).fill(255);
    const same = cutsOf(Array.from({ length: 48 }, (_, i) => (i === 24 ? white : scene(1, i))));
    expect(same.cuts).toEqual([]);
    expect(same.flashes).toEqual([1]);
    const swap = cutsOf(Array.from({ length: 48 }, (_, i) => (i === 24 || i === 25 ? white : scene(i < 24 ? 1 : 4, i))));
    expect(swap.cuts.map((c) => c.type)).toEqual(['flash']);
  });

  const base = { analyzed: 10, passages: [], shots: [], pacing: {}, motion: { level: 'parada' }, look: { brightness: 0.4, contrast: 0.2, saturation: 0.3, warmth: 0 }, audio: { soundShare: 1, bpm: 120 } } as unknown as ReferenceAnalysis;
  const cuts = Array.from({ length: 19 }, (_, i) => ({ t: (i + 1) / 2, type: 'corte' as const, duration: 0 }));
  const said = (onsets: number[]) => {
    const a = withCuts(base, { cuts, flashes: [] }, onsets);
    const m = { avgShot: a.pacing.avgShot, shortest: a.pacing.shortest, longest: a.pacing.longest, shots: a.shots.length, passages: {}, motion: 'parada', events: null, tones: null, colorSuggestion: {}, bpm: 120, cutsOnBeat: a.audio?.cutsOnBeat ?? null };
    return { a, points: measuredPoints(a, m, { flashes: [], onsets }) };
  };
  it('troca as cenas e o ritmo pelos cortes finos, e diz quando eles caem no som', () => {
    const { a, points } = said(cuts.map((c) => c.t + 0.02));
    expect(a.shots).toHaveLength(20);
    expect(a.pacing.medianShot).toBe(0.5);
    expect(points.musica!.join(' ')).toMatch(/100% dos cortes caem junto de um som forte/);
    // Cenas de meio segundo: a medida do movimento não vale.
    expect(points.animacoes).toBeUndefined();
  });
  it('na dúvida não fala nada dos cortes com o som: nem fora dele, nem com som forte o tempo todo', () => {
    expect(said(cuts.map((c) => c.t + 0.2)).points.musica).toHaveLength(1);
    expect(said(Array.from({ length: 60 }, (_, i) => i / 6)).points.musica).toHaveLength(1);
  });
});

const ev = (t: number, weight = 1): AnimEvent => ({ t, duration: 0.4, box: [0, 0, 10, 10], weight });

describe('o que se escolhe para mostrar', () => {
  it('os cortes com alguma coisa antes deles vêm primeiro, e poucos vão todos', () => {
    const cuts = Array.from({ length: 20 }, (_, i) => ({ t: i + 1, type: 'corte' }));
    expect(pickCuts(cuts.slice(0, 5), [], 8)).toEqual([1, 2, 3, 4, 5]);
    const got = pickCuts(cuts, [ev(6.6), ev(13.7)], 8);
    expect(got).toHaveLength(8);
    expect(got).toContain(7);
    expect(got).toContain(14);
    expect(got).toEqual([...got].sort((a, b) => a - b));
  });
  it('animações fortes, separadas, e os instantes do design depois delas', () => {
    expect(pickEvents([ev(1, 1), ev(1.3, 5), ev(4, 2)], 8).map((e) => e.t)).toEqual([1.3, 4]);
    const t = designTimes({ analyzed: 8, shots: [{ start: 0, end: 4, motion: 'leve' }, { start: 4, end: 8, motion: 'leve' }] }, [ev(1)], 12);
    expect(t).toContain(1.55);
    expect(t.every((x) => x >= 0 && x <= 8)).toBe(true);
    expect(hookTimes(1.2)).toEqual([0, 0.4, 0.9]);
  });
});

const image = (paint: (x: number, y: number) => [number, number, number], w = 100, h = 100) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([...paint(x, y), 255], (y * w + x) * 4);
  return { data, width: w, height: h };
};

describe('cores', () => {
  const img = image((x, y) => (y < 8 && x < 20 ? [255, 214, 40] : [16, 26, 58]));
  it('acha também a cor que ocupa pouco espaço', () => {
    const c = flatColors([img]);
    expect(c.map((x) => x.hex)).toEqual(expect.arrayContaining(['#101a3a', '#ffd628']));
    expect(c.find((x) => x.hex === '#ffd628')!.share).toBeCloseTo(1.6, 1);
  });
  it('a cor lida no olho vira a medida mais perto, e a diferente demais fica', () => {
    expect(snapColor('#fdd42c', [{ hex: '#ffd628' }, { hex: '#101a3a' }])).toBe('#ffd628');
    expect(snapColor('#00ff00', [{ hex: '#ffd628' }])).toBe('#00ff00');
  });
  it('mede a beirada escura', () => {
    const v = tonesOf([image((x, y) => (Math.hypot(x - 50, y - 50) > 50 ? [40, 40, 40] : [160, 160, 160]))]);
    expect(v!.vignette).toBeGreaterThan(50);
    expect(tonesOf([image(() => [120, 120, 120])])!.vignette).toBe(0);
  });
});

const PIC = 'data:image/jpeg;base64,/9j/AAAA';
const style = (id: string, name: string): VideoStyle => ({
  v: 1,
  id,
  name,
  at: 1,
  source: { kind: 'link', title: 'x', url: 'https://exemplo.com/v', from: 0, to: 8, width: 720, height: 1280 },
  summary: 's',
  blocks: { design: { summary: 'limpo', points: [{ text: `design de ${name}` }] }, cor: { summary: '', points: [{ text: 'escura' }] }, cortes: { summary: 'secos', points: [{ text: `cortes de ${name}`, measured: true }] }, musica: { summary: '', points: [] } },
  colors: [{ hex: '#101a3a', role: 'fundo' }],
  fonts: [{ role: 'título', looks: 'grossa', family: 'Anton' }],
  measure: null,
  prints: [{ t: 1, img: PIC }],
  strips: [],
  cuts: [{ t: 2, img: PIC }],
  by: null,
});
const A = style('est_aaaaaaaa1', 'Neon');
const B = style('est_bbbbbbbb2', 'Noite quente');

describe('guardar e usar um estilo', () => {
  it('lê a resposta da IA: medidas na frente, cor acertada, fonte só se existir', () => {
    const answer = `Aqui:\n\`\`\`json\n${JSON.stringify({ name: 'Limpo', summary: 'x', design: { summary: 'a', points: ['p1'] }, cor: { summary: 'b', points: [] }, cortes: { summary: 'c', points: ['p2'] }, colors: [{ hex: '#fdd42c', role: 'detalhe' }], fonts: [{ role: 'título', looks: 'l', use: 'anton' }, { role: 'x', looks: '', use: 'Nenhuma' }], bestCuts: [2, '1', 2, -1, 'x'] })}\n\`\`\``;
    const r = parseReading(answer, { measured: { cortes: ['medido'] }, colors: [{ hex: '#ffd628', share: 1 }], fonts: ['Anton'] })!;
    expect(r.blocks.cortes!.points).toEqual([{ text: 'medido', measured: true }, { text: 'p2' }]);
    expect(r.colors).toEqual([{ hex: '#ffd628', role: 'detalhe' }]);
    expect(r.fonts.map((f) => f.family)).toEqual(['Anton']);
    expect(r.bestCuts).toEqual([2, 1]);
    expect(r.top).toBe('cima');
    expect(parseReading(answer.replace('"bestCuts"', '"top":"Direita","bestCuts"'), { measured: {}, colors: [], fonts: [] })!.top).toBe('direita');
    expect(parseReading('não sei', { measured: {}, colors: [], fonts: [] })).toBeNull();
  });
  it('o arquivo passa por conferência ao abrir', () => {
    expect(parseStyle(JSON.parse(JSON.stringify(A)))).toEqual(A);
    expect(parseStyle({ ...A, id: '../fora' })).toBeNull();
    expect(parseStyle({ ...A, cuts: undefined, source: { ...A.source, url: 'javascript:alert(1)' }, prints: [{ t: 0, img: 'https://x/y.jpg' }] })).toMatchObject({ cuts: [], prints: [] });
    expect(parseStyle({ ...A, source: { ...A.source, url: 'javascript:alert(1)' } })!.source.url).toBeUndefined();
  });
  it('cada parte vem de um estilo só, e a mistura leva a parte certa de cada um', () => {
    let p = togglePick([], A.id, 'design', true);
    p = togglePick(p, B.id, 'cortes', true);
    p = togglePick(p, A.id, 'cortes', true);
    expect(p).toEqual([{ id: A.id, blocks: ['design', 'cortes'] }]);
    const m = mixStyles([{ style: A, blocks: ['design'] }, { style: B, blocks: ['cortes'] }], 'est_cccccccc3', 'Dois', 5);
    expect(m.blocks.design!.points[0].text).toBe('design de Neon');
    expect(m.blocks.cortes!.points[0].text).toBe('cortes de Noite quente');
    expect(m.colors).toEqual([]);
    expect(m.cuts).toEqual(B.cuts);
  });
  it('o pedido para a IA leva só as partes escolhidas', () => {
    const t = styleRequest([{ style: A, blocks: ['cor'] }]);
    expect(t).toContain('#101a3a');
    expect(t).not.toContain('design de Neon');
    expect(t).toMatch(/nunca o conteúdo/);
    expect(picksLabel([{ name: 'Neon', blocks: ['design', 'cor'], all: false }])).toMatch(/Neon/);
    expect(freeName('Neon', ['neon', 'Neon 2'])).toBe('Neon 3');
  });
  it('reconhece o estilo citado no pedido, com as partes ditas ou não', () => {
    const list = [A, B].map(styleEntry);
    expect(mentionedStyles('faz esse vídeo no estilo Neon', list)).toMatchObject({ sure: false, picks: [{ id: A.id }] });
    expect(mentionedStyles('usa só as cores do estilo noite quente', list)).toMatchObject({ sure: true, picks: [{ id: B.id, blocks: ['cor'] }] });
    expect(mentionedStyles('muda o título com as cores do estilo Neon', list)).toEqual({ sure: true, picks: [{ id: A.id, blocks: ['cor'] }] });
    expect(mentionedStyles('faz com o estilo Neon', list)).toMatchObject({ sure: false });
    expect(mentionedStyles('põe um título', list)).toBeNull();
  });
});

describe('meu estilo (escrito pela pessoa, sem vídeo)', () => {
  const answer = (v: unknown) => `Pronto:\n\`\`\`json\n${JSON.stringify(v)}\n\`\`\``;
  it('a resposta da IA vira linhas nas partes certas, sem exigir as sete', () => {
    const got = parseOwnReading(answer({ summary: 'Sons nas viradas.', musica: ['Usar riser antes das viradas', 'Usar riser antes das viradas', ''], animacoes: { points: ['Usar animações 3D'] }, cor: 'azul', colors: [{ hex: '#FFD400', role: 'legenda' }, { hex: 'amarelo' }] }));
    expect(got).toEqual({ summary: 'Sons nas viradas.', points: { musica: ['Usar riser antes das viradas'], animacoes: ['Usar animações 3D'] }, colors: [{ hex: '#ffd400', role: 'legenda' }] });
    expect(parseOwnReading(answer({ summary: 'Nada.', design: [] }))).toBeNull();
    expect(parseOwnReading('não sei')).toBeNull();
  });
  it('acrescentar não repete linha nem cor, e guarda o estilo como "meu"', () => {
    const s = ownStyle('est_abc123', '  ', 5);
    expect(s.name).toBe('Meu estilo');
    expect(filledBlocks(s)).toEqual([]);
    expect(addToOwn(s, parseOwnReading(answer({ summary: 'A.', musica: ['Usar riser antes das viradas'], design: ['Usar grid no fundo'] }))!)).toBe(2);
    expect(addToOwn(s, parseOwnReading(answer({ summary: 'B.', musica: ['usar RISER antes das viradas', 'Usar som de câmera nas fotos'], colors: [{ hex: '#ffd400', role: 'legenda' }] }))!)).toBe(2);
    expect(s.blocks.musica!.points.map((p) => p.text)).toEqual(['Usar riser antes das viradas', 'Usar som de câmera nas fotos']);
    expect(s.summary).toBe('B.');
    // Nada novo: o resumo fica como estava.
    expect(addToOwn(s, { summary: 'C.', points: { design: ['Usar grid no fundo'] }, colors: [] })).toBe(0);
    expect(s.summary).toBe('B.');
    expect(filledBlocks(s)).toEqual(['design', 'cor', 'musica']);
    const back = parseStyle(JSON.parse(JSON.stringify(s)))!;
    expect(back.source.kind).toBe('meu');
    expect(back).toEqual(s);
  });
  it('o pedido à IA leva o que já está guardado, para ela não repetir', () => {
    const s = ownStyle('est_abc123', 'Meu estilo', 5);
    expect(ownStylePrompt('gosto de riser')).not.toContain('Já está guardado');
    addToOwn(s, { summary: '', points: { musica: ['Usar riser antes das viradas'] }, colors: [{ hex: '#ffd400', role: 'legenda' }] });
    const p = ownStylePrompt('e de grid', s);
    expect(p).toContain('e de grid');
    expect(p).toContain('- musica: Usar riser antes das viradas');
    expect(p).toContain('#ffd400 (legenda)');
  });
  it('"no meu estilo" acha o estilo próprio mesmo com outro nome, e o pedido avisa dos sons guardados', () => {
    const s = ownStyle('est_abc123', 'Bruno', 5);
    addToOwn(s, { summary: '', points: { musica: ['Usar riser antes das viradas'], design: ['Usar grid no fundo'] }, colors: [] });
    const own = styleEntry(s);
    const other = { id: 'est_zzz999', name: 'Neon', blocks: ['cor' as const], source: { kind: 'link' as const } };
    expect(mentionedStyles('faz esse vídeo no meu estilo', [other, own])).toMatchObject({ sure: false, picks: [{ id: s.id, blocks: ['design', 'musica'] }] });
    expect(mentionedStyles('edita do meu jeito', [other, own])).toMatchObject({ picks: [{ id: s.id }] });
    expect(mentionedStyles('faz no estilo Neon', [other, own])).toMatchObject({ picks: [{ id: other.id }] });
    // Dois estilos próprios: não dá para saber qual.
    expect(mentionedStyles('faz no meu estilo', [own, { ...own, id: 'est_outro1', name: 'Outro' }])).toBeNull();
    expect(mentionedStyles('põe um riser', [own])).toBeNull();
    const req = styleRequest([{ style: s, blocks: ['musica'] }]);
    expect(req).toContain('escrito pelo próprio usuário');
    expect(req).toContain('## Música e sons (do estilo "Bruno")');
    expect(req).toContain('search_sounds');
    expect(req).not.toContain('grid');
    expect(styleForAi(s).source).toEqual({ title: 'Escrito pelo próprio usuário (o gosto dele)' });
  });
});

describe('Animação Nutshell (o estilo que vem com cenas e personagens)', () => {
  const paper = paperStyle('est_papel0001', 5, [PIC]);
  const list = [A, paper].map(styleEntry);
  it('volta igual do arquivo, com a marca das cenas', () => {
    expect(parseStyle(JSON.parse(JSON.stringify(paper)))).toEqual(paper);
    expect(styleEntry(paper)).toMatchObject({ kit: 'recorte', name: 'Animação Nutshell' });
    expect(parseStyle({ ...JSON.parse(JSON.stringify(A)), kit: 'outro' })!.kit).toBeUndefined();
  });
  it('o guardado de antes recebe o nome, as regras e as imagens novas, sem perder o que a pessoa escreveu', () => {
    const point = 'Formas grandes, cores foscas, bordas nítidas e uma textura fina de papel por cima de tudo. Nunca contorno preto.';
    const old = { ...paper, name: 'Recorte de papel', always: true as const, blocks: { ...paper.blocks, design: { summary: 'antigo', points: [{ text: 'As curvas são feitas de lados retos com cantos levemente arredondados: nem círculo liso, nem ponta afiada. Vale para gente, cabelo, bicho, árvore, nuvem e mato.' }, { text: point }, { text: 'Sempre uma pomba no céu.' }] } } };
    const now = refreshPaper(old, [PIC, PIC]);
    expect(now).toMatchObject({ id: old.id, at: old.at, name: 'Animação Nutshell', kit: 'recorte', always: true });
    expect(now.prints).toHaveLength(2);
    expect(now.blocks.design!.points).toEqual([...paper.blocks.design!.points, { text: 'Sempre uma pomba no céu.' }]);
    expect(refreshPaper({ ...old, name: 'Meu papel' }, []).name).toBe('Meu papel');
  });
  it('o pedido leva o passo a passo para montar a cena; sem design nem animações, não', () => {
    const t = styleRequest([{ style: paper, blocks: styleEntry(paper).blocks }]);
    for (const w of ['get_speech', 'addScene', 'warnings', 'povo']) expect(t).toContain(w);
    expect(styleRequest([{ style: paper, blocks: ['cor'] }])).not.toContain('addScene');
  });
  it('entende o pedido do jeito que ele é falado', () => {
    for (const m of ['faz essa parte em recorte de papel', 'anima essa parte no Nutshell', 'quero uma animação nutshell de quando eu digo isso', 'Ilustra no estilo recorte de papel Jesus falando no meio do povo', 'ilustra a parte em que eu falo de Jesus no meio do povo', 'quero ilustrar quando eu falo do pastor com as ovelhas'])
      expect(mentionedStyles(m, list), m).toEqual({ sure: true, picks: [{ id: paper.id, blocks: styleEntry(paper).blocks }] });
    for (const m of ['ilustra com uma foto de Jerusalém', 'põe um título', 'corta as respirações']) expect(mentionedStyles(m, list), m).toBeNull();
    expect(mentionedStyles('ilustra essa parte no estilo Neon', list)).toMatchObject({ picks: [{ id: A.id }] });
    expect(mentionedStyles('ilustra essa parte', [styleEntry(A)])).toBeNull();
  });
});
