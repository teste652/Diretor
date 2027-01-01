// Título e thumb: o que fica gravado, a leitura da resposta da IA, a montagem da thumb, os pedidos ao Codex e o recorte
// de uma foto (com o modelo de mentira em que "pessoa" é o que é vermelho).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildContext } from '../src/core/api';
import { COVER_H, COVER_W, coverForContext, coverNotes, coverTall, phraseLayers, PROFILE_CROP, turnCover, ideasPrompt, normalizeCover, parseIdeas, parseTitles, personLayer, personPrompt, placeImage, sceneLayer, scenePrompt, textLayers, youtubeId, type CoverIdea } from '../src/core/cover';
import { createProject, parseProject } from '../src/core/model';
import { EditorSession } from '../src/core/session';
import { claudeAskArgs, codexArgs, codexImagesDir, codexModelFor } from '../src/main/assistant';
import { clearFlatBackground, runStill } from '../src/main/cutoutStill';

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() }, dialog: {}, ipcMain: { handle: () => undefined }, shell: {} }));
const FFMPEG: string = process.env.DIRETOR_FFMPEG ?? require('ffmpeg-static') ?? 'ffmpeg';

const TEXTS = [{ text: 'R$ 7', place: 'cima-esquerda', color: '#FFFFFF' }, { text: 'R$ 7.000', place: 'baixo-direita', color: '#ffd21f' }];
const idea = (o: Partial<Record<keyof CoverIdea, unknown>> = {}) => ({
  name: 'A loja vazia', why: 'prova que comprou tudo', elements: 3, scene: 'vitrine vazia à esquerda',
  person: { look: 'homem de camiseta vermelha', side: 'centro' },
  texts: TEXTS,
  colors: ['#1E8FE0', '#e01e2b', '#ffffff'], opening: ['a vitrine vazia'], ...o,
});

describe('resposta da IA', () => {
  it('lê os títulos mesmo com conversa em volta, e resposta sem JSON vira lista vazia', () => {
    const j = JSON.stringify({ titles: [{ text: ' Comprei   tudo ', base: 'dinheiro', hook: 'quanto deu' }, { text: '' }, 'solto'] });
    expect(parseTitles(`Claro!\n\`\`\`json\n${j}\n\`\`\`\nGostou?`)).toEqual([{ text: 'Comprei tudo', base: 'dinheiro', hook: 'quanto deu' }]);
    expect(parseTitles('não sei')).toEqual([]);
    expect(parseTitles('{ quebrado }')).toEqual([]);
  });
  it('ideias: no máximo 2 textos, nunca embaixo da duração do vídeo; "Ninguém" tira a pessoa', () => {
    const reply = JSON.stringify({ ideas: [idea({ texts: [...TEXTS, { text: 'extra', place: 'cima' }], elements: 9 }), { name: 'sem cena' }] });
    const [i, ...rest] = parseIdeas(reply);
    expect(rest).toEqual([]);
    expect(i.texts.map((t) => t.place)).toEqual(['cima-esquerda', 'cima-direita']);
    expect(i.elements).toBe(3);
    expect(i.colors[0]).toBe('#1e8fe0');
    expect(parseIdeas(reply, 'sem')[0].person).toBeNull();
    expect(ideasPrompt({ theme: 't', title: 'x', person: 'sem', hasReference: false })).toContain('"person" é null');
  });
  it('os pedidos das imagens: cenário sem ninguém no terço da pessoa e pessoa sempre inventada', () => {
    const [i] = parseIdeas(JSON.stringify({ ideas: [idea()] }));
    expect(scenePrompt(i)).toMatch(/terço do centro fica livre.*Não desenhe ninguém/);
    expect(personPrompt(i)).toMatch(/inventada, que não pareça ninguém famoso/);
  });
});

describe('montagem', () => {
  it('cenário no fundo, pessoa entre as imagens e os textos, e trocar uma imagem não muda a ordem', () => {
    const [i] = parseIdeas(JSON.stringify({ ideas: [idea()] }));
    const texts = textLayers(i, (t) => t.length * 60);
    for (const t of texts) {
      const half = (t.text.length * 60 * t.size) / 200;
      expect(t.x - half).toBeGreaterThanOrEqual(0);
      expect(t.x + half).toBeLessThanOrEqual(COVER_W);
    }
    const all = placeImage(placeImage(texts, personLayer('/p.png', 1, 'centro')), sceneLayer('/c.png', 9 / 16));
    expect(all.map((l) => l.id)).toEqual(['cena', 'pessoa', 'texto1', 'texto2']);
    expect(placeImage(all, personLayer('/p2.png', 1, 'direita')).map((l) => l.id)).toEqual(['cena', 'pessoa', 'texto1', 'texto2']);
  });
  it('o cenário cobre a thumb inteira, mais largo ou mais alto que ela', () => {
    for (const ar of [0.4, 9 / 16, 1.2]) {
      const l = sceneLayer('/c.png', ar);
      expect(l.w).toBeGreaterThanOrEqual(COVER_W);
      expect(l.w * l.ar).toBeGreaterThanOrEqual(COVER_H - 0.001);
    }
  });
  it('confere o que dá para saber: título comprido, texto pequeno, que repete o título e embaixo da duração', () => {
    const text = { id: 't', kind: 'text', text: 'SALGADOS', size: 90, x: 1800, y: 1000 };
    const bad = coverNotes(normalizeCover({ title: `Comprei todos os salgados ${'x'.repeat(50)}`, layers: [text] })).filter((n) => !n.ok).map((n) => n.text);
    expect(bad).toHaveLength(4);
    expect(coverNotes(normalizeCover({ title: 'Comprei tudo', layers: [{ ...text, text: 'R$ 7', size: 200, x: 400, y: 200 }] })).every((n) => n.ok)).toBe(true);
    expect(coverNotes(undefined)).toEqual([]);
  });
});

describe('no projeto', () => {
  it('fica gravado, desfaz, e a IA do chat recebe o que o vídeo tem de cumprir', () => {
    const s = new EditorSession(createProject('x'));
    expect(s.dispatch([{ op: 'setCover', set: { theme: 'padaria', title: 'Comprei tudo', ideas: [idea()], pick: 0 } }] as never).ok).toBe(true);
    expect(parseProject(JSON.parse(JSON.stringify(s.project))).cover).toEqual(s.project.cover);
    expect(coverForContext(s.project.cover)).toEqual({ titulo: 'Comprei tudo', tema: 'padaria', primeirosSegundos: ['a vitrine vazia'] });
    expect(buildContext(s).capa).toEqual(coverForContext(s.project.cover));
    s.dispatch([{ op: 'setCover', set: { title: '' } }] as never);
    expect(s.project.cover?.title).toBeUndefined();
    expect(s.project.cover?.theme).toBe('padaria');
    s.undo();
    expect(s.project.cover?.title).toBe('Comprei tudo');
  });
  it('projeto antigo ou com o campo estragado abre sem título nem thumb', () => {
    const p = createProject('x');
    expect(parseProject(JSON.parse(JSON.stringify(p))).cover).toBeUndefined();
    expect(parseProject({ ...JSON.parse(JSON.stringify(p)), cover: 'quebrado' }).cover).toBeUndefined();
    expect(normalizeCover({ layers: [{ id: 'a', kind: 'image' }, { id: 'b', kind: 'text', text: 'oi', size: 9999 }, { id: 'b', kind: 'text', text: 'repetida' }], pick: 4 })?.layers).toMatchObject([{ id: 'b', size: 700 }]);
  });
});

describe('Codex e Claude sem o conector', () => {
  it('o Codex vai só de leitura, sem comandos e sem o conector; o Claude, sem ferramenta nenhuma', () => {
    const a = codexArgs({ cwd: '/ia', instructions: 'regras' });
    expect(a.join(' ')).toContain('--sandbox read-only');
    expect(a).toContain('shell_tool');
    expect(a.some((x) => x.includes('mcp_servers'))).toBe(false);
    expect(claudeAskArgs('regras').join(' ')).toMatch(/--strict-mcp-config --tools  /);
    // O modelo e o raciocínio da tela vão junto; o que não é da lista fica de fora.
    expect(claudeAskArgs('regras', { model: 'opus', effort: 'high' }).slice(-4)).toEqual(['--model', 'opus', '--effort', 'high']);
    expect(claudeAskArgs('regras', { model: '--x', effort: 'auto' }).at(-1)).toBe('regras');
    const runtime = { models: ['gpt-a', 'gpt-b'], imageToolFlag: true };
    expect(codexModelFor({ model: 'gpt-b', runtime })).toBe('gpt-b');
    expect(codexModelFor({ model: 'sumiu', runtime, configuredModel: 'gpt-b' })).toBe('gpt-b');
    expect(codexModelFor({ model: 'default' })).toBeNull();
    expect(codexImagesDir({ CODEX_HOME: '/c' })).toBe(join('/c', 'generated_images'));
  });
  it('acha a imagem mais nova da conversa; pasta que não existe: nenhuma', async () => {
    const { newestImage } = await import('../src/main/cover');
    const dir = join(mkdtempSync(join(tmpdir(), 'capa-')), 'conversa');
    expect(newestImage(dir)).toBeNull();
    mkdirSync(dir);
    ['a.png', 'b.png', 'c.txt', 'vazia.png'].forEach((n, i) => {
      writeFileSync(join(dir, n), n === 'vazia.png' ? '' : 'x');
      utimesSync(join(dir, n), 1000 - (n === 'b.png' ? 500 : 0) + i, 1000 - (n === 'b.png' ? 500 : 0) + i);
    });
    expect(newestImage(dir)).toBe(join(dir, 'a.png'));
  });
  it('link do YouTube em qualquer formato', () => {
    for (const l of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3', 'https://youtu.be/dQw4w9WgXcQ?si=1', 'https://www.youtube.com/watch?list=1&v=dQw4w9WgXcQ', 'https://youtube.com/shorts/dQw4w9WgXcQ']) expect(youtubeId(l)).toBe('dQw4w9WgXcQ');
    expect(youtubeId('https://exemplo.com/watch?v=dQw4w9WgXcQ')).toBeNull();
  });
});

describe('capa em pé', () => {
  const measure = (t: string) => t.length * 70;
  const lines = [{ text: '1 MILHÃO', color: '#ffffff' }, { text: 'POR MÊS', color: '#ffd23f' }];
  const reels = { width: 1080, height: 1920 };
  it('vídeo em pé começa em pé; a thumb deitada que já existia continua deitada', () => {
    expect(coverTall(undefined, reels)).toBe(true);
    expect(coverTall(undefined, { width: 1920, height: 1080 })).toBe(false);
    expect(coverTall({ layers: [sceneLayer('/a.png', 0.5625)] }, reels)).toBe(false);
    expect(coverTall({ tall: true, layers: [] }, { width: 1920, height: 1080 })).toBe(true);
  });
  it('a frase cabe inteira no corte do perfil, em qualquer lugar, e só o que sai dele é avisado', () => {
    for (const place of ['cima', 'meio', 'baixo'] as const) {
      const l = phraseLayers(lines, place, measure);
      for (const t of l) {
        expect(t.y - t.size / 2).toBeGreaterThanOrEqual(PROFILE_CROP.y);
        expect(t.y + t.size / 2).toBeLessThanOrEqual(PROFILE_CROP.y + PROFILE_CROP.h);
      }
      expect(coverNotes({ layers: l }, true).every((n) => n.ok)).toBe(true);
      expect(coverNotes({ layers: [{ ...l[0], y: 130 }] }, true).some((n) => !n.ok && /cortado no perfil/.test(n.text))).toBe(true);
    }
  });
  it('virar de em pé para deitada mantém os lugares, e o cenário cobre tudo', () => {
    const tall = [sceneLayer('/a.png', 16 / 9, true), ...phraseLayers(lines, 'baixo', measure)];
    expect(tall[0]).toMatchObject({ x: 540, y: 960, w: 1080 });
    const wide = turnCover(tall, true, false);
    expect(wide[0]).toMatchObject({ x: 960, y: 540, w: 1920 });
    expect(wide[1].y / COVER_H).toBeCloseTo(tall[1].y / COVER_W, 2);
    expect(turnCover(wide, false, true)[0]).toMatchObject({ x: 540, y: 960, w: 1080 });
  });
  it('o quadro do vídeo e a faixa escura ficam gravados no projeto', () => {
    const scene = { ...sceneLayer('/a.png', 16 / 9, true), still: { at: 2.5, hide: ['leg1'] } };
    const c = { tall: true, layers: [scene, ...phraseLayers(lines, 'baixo', measure)] };
    expect(normalizeCover(JSON.parse(JSON.stringify(c)))).toEqual(c);
  });
  it('o pedido do cenário e o das ideias falam em 9:16', () => {
    expect(scenePrompt(parseIdeas(JSON.stringify({ ideas: [idea()] }))[0], true)).toMatch(/em pé, na proporção 9:16/);
    expect(ideasPrompt({ theme: 'x', title: 'y', person: 'sem', hasReference: false, tall: true })).toMatch(/CAPA EM PÉ/);
  });
});

describe('recorte de uma foto', () => {
  it('sai só a caixa da pessoa, com o fundo transparente', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'capa-'));
    const photo = join(dir, 'foto.png');
    const out = join(dir, 'pessoa.png');
    execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'color=0xc8c8c8:size=400x400', '-vf', 'drawbox=x=100:y=80:w=200:h=320:color=red:t=fill', '-frames:v', '1', photo]);
    await runStill(require('onnxruntime-node'), { still: true, ffmpeg: FFMPEG, model: join(__dirname, 'modelos', 'recorte-de-mentira.onnx'), path: photo, out });
    const png = readFileSync(out);
    expect(png[25]).toBe(6); // PNG com transparência
    expect(Math.abs(png.readUInt32BE(16) - 200)).toBeLessThanOrEqual(8);
    expect(Math.abs(png.readUInt32BE(20) - 320)).toBeLessThanOrEqual(8);
  }, 30_000);
  it('a limpeza do fundo só age com o fundo liso', () => {
    const w = 64;
    const noise = new Uint8Array(w * w * 3).map((_, i) => (i * 7919) % 251);
    const alpha = new Float32Array(w * w).fill(0.5);
    expect(clearFlatBackground(noise, alpha, w, w)).toBe(false);
    expect(alpha.every((a) => a === 0.5)).toBe(true);
  });
});
