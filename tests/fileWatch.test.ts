// Arquivo da Mídia trocado por outro com o mesmo nome: o que o projeto guarda dele, o desfazer e a conferência.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fileKey, fileRev, onFileChanged, setFileRev } from '../src/core/fileRev';
import { pastTheEnd, withMediaFacts } from '../src/core/mediaFacts';
import { createProject, type MediaItem, type Project } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { rangeSignature } from '../src/core/renderCache';
import { EditorSession } from '../src/core/session';

const image = (over: Partial<MediaItem> = {}): MediaItem => ({ id: 'img', path: 'C:/logo.png', name: 'logo.png', duration: 0, width: 100, height: 100, hasAudio: false, still: true, ...over });
const video = (over: Partial<MediaItem> = {}): MediaItem => ({ id: 'vid', path: 'C:/cena.mp4', name: 'cena.mp4', duration: 10, width: 1920, height: 1080, hasAudio: true, ...over });
const base = (ops: Op[] = []): Project =>
  applyOps(createProject('t'), [
    { op: 'addMedia', media: image() },
    { op: 'addMedia', media: video() },
    { op: 'addClip', clip: { kind: 'image', id: 'c_img', mediaId: 'img', start: 0 } },
    { op: 'addClip', clip: { kind: 'video', id: 'c_vid', mediaId: 'vid', start: 0, in: 4, duration: 5 } },
    ...ops,
  ] as Op[]).project;

describe('o que o projeto guarda do arquivo', () => {
  it('só mexe na mídia do arquivo trocado, e devolve o mesmo projeto se ele não usa nenhum', () => {
    const p = base();
    expect(withMediaFacts(p, new Map([['C:/outro.png', { width: 5 }]]))).toBe(p);
    const next = withMediaFacts(p, new Map([['C:/logo.png', { width: 300, height: 200 }]]));
    expect(next.media.map((m) => [m.id, m.width, m.height])).toEqual([['img', 300, 200], ['vid', 1920, 1080]]);
    expect(next.clips).toBe(p.clips);
    expect(next.media[1]).toBe(p.media[1]);
  });

  it('batidas e palavras do som de antes saem quando a duração muda, e ficam quando é a mesma', () => {
    const p = withMediaFacts(base(), new Map());
    p.media = p.media.map((m) => (m.id === 'vid' ? { ...m, beats: [1, 2], wordStarts: [3] } : m));
    const same = withMediaFacts(p, new Map([['C:/cena.mp4', { duration: 10.01 }]])).media[1];
    expect([same.beats, same.wordStarts]).toEqual([[1, 2], [3]]);
    const other = withMediaFacts(p, new Map([['C:/cena.mp4', { duration: 8 }]])).media[1];
    expect([other.beats, other.wordStarts]).toEqual([undefined, undefined]);
  });

  it('arquivo novo mais curto: diz que clipes passam do fim e o tamanho que cabe', () => {
    const paths = new Set(['C:/cena.mp4', 'C:/logo.png']);
    const at = (duration: number) => pastTheEnd(withMediaFacts(base(), new Map([['C:/cena.mp4', { duration }]])), paths);
    expect(at(9)).toEqual([]);
    expect(at(8.96)).toEqual([]);
    expect(at(7)).toEqual([{ clipId: 'c_vid', name: expect.any(String), set: { duration: 3 } }]);
    // Nem o começo cabe: o clipe volta para o fim do arquivo.
    expect(at(2)[0].set).toEqual({ in: 1.96, duration: 0.04 });
    // O tamanho que cabe passa na validação.
    const short = withMediaFacts(base(), new Map([['C:/cena.mp4', { duration: 2 }]]));
    expect(() => applyOps(short, pastTheEnd(short, paths).map(({ clipId, set }): Op => ({ op: 'updateClip', clipId, set })))).not.toThrow();
  });
});

describe('a sessão com o arquivo trocado', () => {
  const session = () => {
    const s = new EditorSession(base());
    s.dispatch([{ op: 'updateClip', clipId: 'c_vid', set: { start: 1 } }]);
    s.dispatch([{ op: 'updateClip', clipId: 'c_vid', set: { start: 2 } }]);
    s.undo();
    s.markSaved('C:/p.json');
    return s;
  };

  it('não é uma edição: mesma revisão e nada no desfazer, mas os passos do desfazer ganham o arquivo novo', () => {
    const s = session();
    const [revision, past, future] = [s.project.revision, s.past.length, s.future.length];
    s.refreshMedia(new Map([['C:/cena.mp4', { duration: 9.5 }]]));
    expect([s.project.revision, s.past.length, s.future.length]).toEqual([revision, past, future]);
    expect(s.dirty).toBe(true);
    expect(s.past.at(-1)!.after.media[1].duration).toBe(9.5);
    expect(s.undo()).toBe(true);
    expect(s.project.media[1].duration).toBe(9.5);
    s.redo();
    s.redo();
    expect(s.project.media[1].duration).toBe(9.5);
  });

  it('com os mesmos números, a tela redesenha mas nada fica por salvar', () => {
    const s = session();
    const before = s.project;
    let calls = 0;
    s.subscribe(() => calls++);
    s.refreshMedia(new Map([['C:/logo.png', { width: 100, height: 100 }]]));
    expect(s.dirty).toBe(false);
    expect(s.project).not.toBe(before);
    expect(calls).toBe(1);
  });

  it('o rascunho da IA continua aberto', () => {
    const s = session();
    const r = s.propose({ baseRevision: s.project.revision, title: 'x', steps: [{ label: 'a', ops: [{ op: 'updateClip', clipId: 'c_img', set: { start: 3 } }] }] });
    expect(r.ok).toBe(true);
    s.refreshMedia(new Map([['C:/logo.png', { width: 50, height: 60 }]]));
    expect(s.activeStep).toBeTruthy();
    expect(s.view.media[0]).toMatchObject({ width: 50, height: 60 });
    expect(s.view.clips.find((c) => c.id === 'c_img')!.start).toBe(3);
  });
});

describe('a marca do conteúdo', () => {
  it('sem mudança, as chaves são as de antes; mudou, a chave do trecho preparado muda', () => {
    const p = base();
    const sign = () => JSON.stringify(rangeSignature(p, 0, 2));
    expect(fileKey('C:/logo.png')).toBe('C:/logo.png');
    const before = sign();
    const told: string[] = [];
    const off = onFileChanged((path) => told.push(path));
    setFileRev('C:/logo.png', '10|20');
    expect(sign()).not.toBe(before);
    setFileRev('C:/logo.png', '10|20');
    setFileRev('C:/logo.png', '');
    expect(sign()).toBe(before);
    off();
    expect(told).toEqual(['C:/logo.png', 'C:/logo.png']);
  });
});

vi.mock('../src/renderer/images', () => ({
  isImagePath: (p: string) => p.endsWith('.png'),
  imagePool: { reload: vi.fn(async () => reloadResult) },
}));
vi.mock('../src/renderer/ui', () => ({ showToast: vi.fn() }));
let reloadResult: { width: number; height: number } | { error: string } = { width: 7, height: 8 };

describe('a conferência dos arquivos', () => {
  const OLD = 1_000_000;
  let disk: Record<string, string | null>;
  let probes: string[];
  let store: Record<string, string>;
  let busy = false;

  /** O módulo do zero, como numa abertura nova do Diretor (o que ele guardou no computador continua). */
  async function open() {
    vi.resetModules();
    const { session } = await import('../src/renderer/store');
    const watch = await import('../src/renderer/fileWatch');
    const rev = await import('../src/core/fileRev');
    const { showToast } = await import('../src/renderer/ui');
    const { imagePool } = await import('../src/renderer/images');
    vi.mocked(showToast).mockClear();
    vi.mocked(imagePool.reload).mockClear();
    session.load(base(), 'C:/p.json');
    watch.initFileWatch(() => busy);
    await watch.fileWatch.check();
    return { session, ...watch, ...rev, toasts: vi.mocked(showToast).mock.calls, reload: vi.mocked(imagePool.reload) };
  }

  beforeEach(() => {
    disk = { 'C:/logo.png': `10|${OLD}`, 'C:/cena.mp4': `20|${OLD}` };
    probes = [];
    store = {};
    busy = false;
    reloadResult = { width: 7, height: 8 };
    vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) });
    vi.stubGlobal('window', {
      addEventListener: () => undefined,
      diretor: {
        mediaStamps: async (paths: string[]) => Object.fromEntries(paths.map((p) => [p, disk[p] ?? null])),
        probeMedia: async (path: string) => (probes.push(path), { duration: 6, width: 1920, height: 1080, hasAudio: true }),
      },
    });
  });

  it('na primeira vez só guarda a data; mudou, lê de novo só aquele arquivo e avisa uma vez', async () => {
    const w = await open();
    expect(w.reload).not.toHaveBeenCalled();
    disk['C:/logo.png'] = `11|${OLD + 5}`;
    expect(await w.fileWatch.check()).toEqual(['C:/logo.png']);
    expect(w.reload).toHaveBeenCalledTimes(1);
    expect(probes).toEqual([]);
    expect(w.fileRev('C:/logo.png')).toBe(`11|${OLD + 5}`);
    expect(w.session.project.media[0]).toMatchObject({ width: 7, height: 8 });
    expect(await w.fileWatch.check()).toEqual([]);
    expect(w.toasts).toHaveLength(1);
  });

  it('mudou com o Diretor fechado: percebe ao abrir, e a marca vale nas próximas aberturas', async () => {
    await open();
    disk['C:/logo.png'] = `11|${OLD + 5}`;
    const second = await open();
    expect(second.reload).toHaveBeenCalledTimes(1);
    const third = await open();
    expect(third.reload).not.toHaveBeenCalled();
    expect(third.fileRev('C:/logo.png')).toBe(`11|${OLD + 5}`);
  });

  it('vídeo mais curto: o clipe fica do tamanho que cabe, num passo do desfazer', async () => {
    const w = await open();
    disk['C:/cena.mp4'] = `21|${OLD + 5}`;
    await w.fileWatch.check();
    const clip = w.session.project.clips.find((c) => c.id === 'c_vid')!;
    expect([clip.duration, w.session.project.media[1].duration]).toEqual([2, 6]);
    expect(w.session.past).toHaveLength(1);
    expect(String(w.toasts[0][0])).toContain('mais curto');
  });

  it('o arquivo novo não abre: fica o de antes, avisa e não insiste até ele mudar de novo', async () => {
    const w = await open();
    reloadResult = { error: 'imagem vazia' };
    disk['C:/logo.png'] = `3|${OLD + 5}`;
    expect(await w.fileWatch.check()).toEqual([]);
    expect(await w.fileWatch.check()).toEqual([]);
    expect(w.reload).toHaveBeenCalledTimes(1);
    expect(w.fileRev('C:/logo.png')).toBe('');
    expect(w.session.project.media[0].width).toBe(100);
    reloadResult = { width: 7, height: 8 };
    disk['C:/logo.png'] = `12|${OLD + 9}`;
    expect(await w.fileWatch.check()).toEqual(['C:/logo.png']);
  });

  it('sumiu: nada muda; exportando: não troca no meio, e o projeto da fila sai com os números novos', async () => {
    const w = await open();
    disk['C:/logo.png'] = null;
    expect(await w.fileWatch.check()).toEqual([]);
    disk['C:/logo.png'] = `11|${OLD + 5}`;
    busy = true;
    expect(await w.fileWatch.check()).toEqual([]);
    expect(await w.fileWatch.reload('C:/logo.png')).toBe(false);
    const queued = base();
    expect((await w.fileWatch.sync(queued)).media[0]).toMatchObject({ width: 7, height: 8 });
    expect(queued.media[0].width).toBe(100);
  });

  it('Recarregar arquivo lê de novo com a data igual', async () => {
    const w = await open();
    expect(await w.fileWatch.reload('C:/logo.png')).toBe(true);
    expect(w.fileRev('C:/logo.png')).toContain(`10|${OLD}|`);
    expect(w.reload).toHaveBeenCalledTimes(1);
  });

  it('ainda sendo gravado: espera o arquivo parar de mudar', async () => {
    const w = await open();
    const now = Date.now();
    disk['C:/logo.png'] = `50|${now}`;
    const job = w.fileWatch.check();
    await new Promise((r) => setTimeout(r, 100));
    disk['C:/logo.png'] = `90|${now + 200}`;
    expect(await job).toEqual(['C:/logo.png']);
    expect(w.fileRev('C:/logo.png')).toBe(`90|${now + 200}`);
  });
});
