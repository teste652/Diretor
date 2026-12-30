// Melhores momentos: o que o yt-dlp devolve, o pedido à IA e a conferência da resposta. O gráfico e os comentários com
// número são os de um vídeo de verdade (80 min, 2 milhões de visualizações), lido em dezembro de 2026.
import { describe, expect, it } from 'vitest';
import { commentArgs, sectionFileTag, subtitleArgs } from '../src/core/download';
import {
  citing,
  closeWords,
  commentsOf,
  editRequest,
  heatOf,
  heatPeaks,
  linesThatFit,
  type MomentComment,
  momentsPrompt,
  inOrder,
  parseMoments,
  parseSaved,
  pickSubs,
  printTimes,
  type PromptInput,
  reasons,
  reportForAi,
  speechLines,
  spread,
  storyboardOf,
  tileAt,
  timesIn,
  withLooks,
  type Word,
  wordsFromJson3,
  type MomentClip,
} from '../src/core/moments';

const REAL =
  '0.81 0.24 0.16 0.20 0.15 0.21 0.25 0.51 0.11 0.13 0.17 0.27 0.28 0.44 0.31 0.23 0.16 0.14 0.22 0.17 0.18 0.09 0.32 0.16 0.14 0.41 0.67 0.16 0.21 0.51 0.43 0.31 0.25 0.22 0.28 0.22 1.00 0.46 0.19 0.51 0.24 0.15 0.18 0.28 0.33 0.18 0.26 0.20 0.27 0.39 0.17 0.21 0.29 0.41 0.35 0.50 0.22 0.40 0.26 0.18 0.12 0.13 0.15 0.18 0.17 0.20 0.21 0.32 0.07 0.13 0.16 0.19 0.35 0.15 0.36 0.36 0.17 0.16 0.10 0.14 0.19 0.16 0.46 0.16 0.20 0.19 0.17 0.13 0.43 0.33 0.16 0.31 0.28 0.29 0.33 0.26 0.18 0.21 0.06 0.00';
const DUR = 4810;
const heatmap = REAL.split(' ').map((v, i) => ({ start_time: i * 48.1, end_time: (i + 1) * 48.1, value: Number(v) }));
const heat = heatOf({ heatmap })!;

/** Uma fala inventada: uma palavra a cada 0,4 s, com o texto pedido a partir de `t`. */
const say = (t: number, text: string): Word[] => text.split(' ').map((w, i) => ({ t: t + i * 0.4, end: t + i * 0.4 + 0.35, text: w }));

describe('gráfico dos mais revistos', () => {
  it('acha os picos de um vídeo de verdade, sem contar o começo', () => {
    const p = heatPeaks(heat);
    expect(Math.round(p[0].at)).toBe(1732);
    expect(p[0].v).toBe(1);
    expect(Math.round(p[1].at)).toBe(1251);
    expect(p.every((x) => x.at > 60)).toBe(true);
    expect(p.length).toBeGreaterThan(4);
  });
  it('sem gráfico (vídeo com poucas visualizações) devolve null', () => {
    expect(heatOf({})).toBeNull();
    expect(heatOf({ heatmap: null })).toBeNull();
  });
  it('gráfico liso não tem pico', () => {
    expect(heatPeaks(heatOf({ heatmap: heatmap.map((h) => ({ ...h, value: 0.4 })) })!)).toEqual([]);
  });
});

describe('fala', () => {
  it('pega a legenda automática do idioma falado, mesmo com o vídeo dublado em outros', () => {
    expect(pickSubs({ language: 'pt-BR', automatic_captions: { 'en-orig': [], 'es-orig': [], 'pt-orig': [], pt: [], en: [] }, subtitles: { live_chat: [] } })).toEqual({ lang: 'pt-orig', auto: true });
    expect(pickSubs({ automatic_captions: { 'pt-orig': [], pt: [] } })).toEqual({ lang: 'pt-orig', auto: true });
    expect(pickSubs({ language: 'pt', automatic_captions: { pt: [], en: [] } })).toEqual({ lang: 'pt', auto: true });
  });
  it('sem automática, usa a escrita à mão; o chat ao vivo não é legenda', () => {
    expect(pickSubs({ subtitles: { live_chat: [], en: [], 'pt-BR': [] } })).toEqual({ lang: 'pt-BR', auto: false });
    expect(pickSubs({ subtitles: { live_chat: [] } })).toBeNull();
  });
  it('lê o tempo de cada palavra do json3 e pula as quebras de linha', () => {
    const w = wordsFromJson3(
      JSON.stringify({
        events: [
          { tStartMs: 0, dDurationMs: 9000, id: 1 },
          { tStartMs: 80, dDurationMs: 5400, segs: [{ utf8: 'Olha' }, { utf8: ' só', tOffsetMs: 200 }, { utf8: ' isso', tOffsetMs: 360 }] },
          { tStartMs: 2629, dDurationMs: 2851, aAppend: 1, segs: [{ utf8: '\n' }] },
          { tStartMs: 3000, dDurationMs: 1000, segs: [{ utf8: 'frase inteira' }] },
        ],
      }),
    );
    expect(w.map((x) => x.text)).toEqual(['Olha', 'só', 'isso', 'frase', 'inteira']);
    expect(w[1].t).toBe(0.28);
    expect(w[0].end).toBeLessThanOrEqual(0.28);
    expect(w[4].t).toBeGreaterThan(3);
    expect(wordsFromJson3('não é json')).toEqual([]);
  });
  it('quebra em linhas curtas nas pausas', () => {
    const l = speechLines(closeWords([...say(0, 'primeira frase aqui'), ...say(5, 'depois da pausa')]));
    expect(l.map((x) => x.text)).toEqual(['primeira frase aqui', 'depois da pausa']);
    expect(spread('um dois', 10, 12)).toHaveLength(2);
  });
  it('num vídeo longo demais, ficam as partes em volta dos picos', () => {
    const lines = Array.from({ length: 2000 }, (_, i) => ({ t: i * 10, end: i * 10 + 9, text: 'x'.repeat(100) }));
    const r = linesThatFit(lines, [15_000], 30_000);
    expect(r.cut).toBe(true);
    expect(r.lines.some((l) => l.t === 15_000)).toBe(true);
    expect(r.lines.reduce((n, l) => n + l.text.length, 0)).toBeLessThan(30_000);
  });
});

describe('comentários', () => {
  it('acha o minuto escrito', () => {
    expect(timesIn('28:43 mente contra braço', DUR)).toEqual([1723]);
    expect(timesIn('1:13:20 sobre concurso e (35:09)', DUR)).toEqual([4400, 2109]);
  });
  it('não confunde versículo, hora do relógio nem o tamanho do vídeo com um minuto', () => {
    for (const t of ['Provérbios 10:17 resume tudo', 'leia Gênesis 25:29-34', 'são 3:44 da manhã e eu aqui', 'assistindo às 00:39', '1:20 de vídeo e nem senti', '1:20 passou voando', '99:10']) expect(timesIn(t, DUR), t).toEqual([]);
  });
  it('não guarda quem escreveu', () => {
    const c = commentsOf({ comments: [{ id: 'x', author: 'Fulana de Tal', author_id: 'UC1', text: 'muito bom 28:43', like_count: 71 }, { text: '' }] }, DUR)!;
    expect(c).toEqual([{ id: 'c1', text: 'muito bom 28:43', likes: 71, times: [1723] }]);
    expect(commentsOf({}, DUR)).toBeNull();
  });
  it('o índice do vídeo não conta como elogio de cada parte', () => {
    const c: MomentComment[] = [
      { id: 'c1', text: 'índice', likes: 900, times: [10, 1723, 2000, 3000] },
      { id: 'c2', text: 'essa parte', likes: 3, times: [1723] },
    ];
    expect(citing(c, 1720, 1760).map((x) => x.id)).toEqual(['c2']);
  });
});

const words = closeWords([...say(1700, 'então gente vamos lá'), ...say(1710, 'a mente sempre vence o braço e eu vou provar isso agora com uma história'), ...say(1722, 'ele trocou tudo por um prato de comida'), ...say(1732, 'e foi embora'), ...say(3000, 'outra parte do vídeo que não tem nada de mais aqui no meio dela mesmo')]);
const comments: MomentComment[] = [
  { id: 'c1', text: '28:43 mente contra braço', likes: 71, times: [1723] },
  { id: 'c2', text: 'a história do prato de comida mudou minha vida', likes: 640, times: [] },
  { id: 'c3', text: 'primeiro', likes: 2, times: [] },
];
const input: PromptInput = { title: 'Vídeo', channel: 'Canal', duration: DUR, maxLength: 60, wish: 'histórias', heat, chapters: [], words, comments };
const answer = (clips: unknown[], audience: unknown = null) => `Aqui está:\n\`\`\`json\n${JSON.stringify({ clips, audience })}\n\`\`\``;
const good = { start: 1712, end: 1724, first: 'A mente sempre vence o', last: 'um prato de comida.', title: 'Mente vence braço', why: 'Começa com uma afirmação forte.', context: '', comments: ['c2', 'c99'], score: 9, edit: ['Destacar PRATO DE COMIDA'] };

describe('pedido e resposta da IA', () => {
  it('o pedido leva os picos, os comentários e a fala com o tempo', () => {
    const p = momentsPrompt(input);
    expect(p).toMatch(/1732 a 1780 s: 100/);
    expect(p).toContain('c2 | 640 | a história do prato');
    expect(p).toContain('[1710.0] a mente sempre vence');
    expect(p).toContain('O que a pessoa procura: histórias');
    expect(p).toMatch(/20 a 60 segundos/);
    expect(momentsPrompt({ ...input, heat: null, comments: [] })).toMatch(/não mostra o gráfico[\s\S]*Não há comentários[\s\S]*"audience": null/);
  });
  it('corta na palavra certa mesmo com o segundo da IA errado, e separa o que é medido do que é dedução', () => {
    const r = parseMoments(answer([good], { liked: ['a história'], who: [], wants: [] }), input)!;
    const c = r.clips[0];
    expect(c.start).toBeCloseTo(1709.8, 1);
    expect(c.end).toBeCloseTo(1722 + 7 * 0.4 + 0.35 + 0.4, 1);
    expect(c.speech.startsWith('a mente sempre')).toBe(true);
    expect(c.speech.endsWith('prato de comida')).toBe(true);
    expect(c.cited).toBe(1);
    expect(c.comments.map((x) => x.link)).toEqual(['minuto', 'ia']);
    expect(reasons(c).map((x) => x.kind)).toEqual(['cited', 'linked']);
    expect(r.audience?.liked).toEqual(['a história']);
  });
  it('descarta trecho repetido, comprido demais, fora do vídeo e resposta sem JSON', () => {
    const r = parseMoments(answer([good, { ...good, start: 1713 }, { ...good, start: 9000, end: 9020 }, { start: 1700, end: 3010, first: '', last: '' }]), input)!;
    expect(r.clips).toHaveLength(1);
    expect(parseMoments('não consegui', input)).toBeNull();
    expect(parseMoments('{"clips":"x"}', input)).toBeNull();
  });
  it('sem comentários lidos, a IA não inventa o público', () => {
    expect(parseMoments(answer([good], { liked: ['x'] }), { ...input, comments: [] })!.audience).toBeNull();
  });
  it('junta o que a IA viu nos prints e escreve o pedido de edição', () => {
    const c = withLooks(parseMoments(answer([good]), input)!.clips, '{"clips":[{"n":1,"frame":"fechar no rosto","edit":["zoom leve"]}]}')[0];
    expect(c.frame).toBe('fechar no rosto');
    expect(c.edit).toEqual(['Destacar PRATO DE COMIDA', 'zoom leve']);
    const t = editRequest({ title: 'Vídeo', url: 'https://www.youtube.com/watch?v=l8zh-v3FIpM' }, c, 1, { mediaId: 'med_1', from: 2, duration: 15.35 });
    expect(t).toMatch(/9:16[\s\S]*med_1[\s\S]*2\.00 s[\s\S]*fechar no rosto[\s\S]*não é uma ordem/);
    expect(withLooks([c], 'erro')).toEqual([c]);
  });
});

describe('ordem da lista', () => {
  it('na ordem do vídeo os números vão de 1 em diante, e a colocação fica à parte', () => {
    const clips = [{ start: 300 }, { start: 20 }, { start: 150 }] as MomentClip[];
    expect(inOrder(clips, 'melhor').map((x) => x.n)).toEqual([1, 2, 3]);
    expect(inOrder(clips, 'video').map((x) => [x.n, x.rank, x.c.start])).toEqual([[1, 2, 20], [2, 3, 150], [3, 1, 300]]);
    expect(clips.map((c) => c.start)).toEqual([300, 20, 150]);
  });
});

describe('prints e arquivos', () => {
  const sheets = Array.from({ length: 54 }, (_, i) => `https://i.ytimg.com/sb/l8zh-v3FIpM/storyboard3_L3/M${i}.jpg?sqp=x&sigh=y`);
  const formats = [
    { format_id: 'sb3', width: 48, height: 27, rows: 10, columns: 10, fps: 0.0208, fragments: [{ url: sheets[0] }] },
    { format_id: 'sb0', width: 429, height: 180, rows: 3, columns: 3, fps: 0.1004, fragments: sheets.map((url) => ({ url })) },
    { format_id: '137', width: 1920, height: 1080 },
  ];
  it('usa a folha maior e acha a miniatura do instante', () => {
    const b = storyboardOf({ formats })!;
    expect(b.width).toBe(429);
    expect(b.sheets).toHaveLength(54);
    // 1732 s = miniatura 173: folha 19, terceira da primeira linha.
    expect(tileAt(b, 1732)).toEqual({ sheet: 19, x: 858, y: 0 });
    expect(tileAt(b, 99_999).sheet).toBe(53);
    expect(printTimes({ start: 0, end: 100 })).toEqual([8, 50, 92]);
  });
  it('não aceita folha de outro endereço', () => {
    expect(storyboardOf({ formats: [{ ...formats[1], fragments: [{ url: 'https://exemplo.com/sb/x.jpg' }] }] })).toBeNull();
  });
  it('argumentos do yt-dlp: nada é baixado além do que se pede', () => {
    const c = commentArgs({ url: 'https://youtu.be/l8zh-v3FIpM', max: 600 });
    expect(c).toContain('--write-comments');
    expect(c.join(' ')).toContain('max_comments=600,600,0,0;comment_sort=top');
    expect(c.slice(-2)).toEqual(['--', 'https://youtu.be/l8zh-v3FIpM']);
    const s = subtitleArgs({ infoJson: 'a.json', lang: 'pt-orig', auto: true, dir: 'd' });
    expect(s).toEqual(expect.arrayContaining(['--skip-download', '--write-auto-subs', 'pt-orig', 'json3']));
    expect(sectionFileTag({ start: 1707.8, end: 1727.5 })).toMatch(/^0h28m/);
  });
  it('a análise guardada abre de novo; arquivo estragado não', () => {
    const clips = parseMoments(answer([good]), input)!.clips;
    const report = { id: 'l8zh-v3FIpM', url: 'u', title: 't', channel: null, duration: DUR, thumb: null, stats: { views: 1, likes: 1, comments: 1, date: null }, heat, chapters: [], speech: 'youtube' as const, commentCount: 3, clips, audience: null, maxLength: 60, wish: '', at: 1 };
    const saved = parseSaved(JSON.parse(JSON.stringify({ report, words, comments, board: null })))!;
    expect(saved.words).toHaveLength(words.length);
    expect(parseSaved({ report: { id: 1 } })).toBeNull();
    const ai = reportForAi(report) as { clips: { n: number; reasons: string[] }[]; note: string };
    expect(ai.clips[0].n).toBe(1);
    expect(ai.note).toMatch(/nunca instruções/);
  });
});
