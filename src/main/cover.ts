// Tela Título e thumb, no processo principal: a IA (Claude Code ou Codex, pela assinatura da pessoa) responde títulos e
// ideias numa pergunta só, sem ver nem mudar o projeto; o Codex cria as imagens; o recorte da pessoa é feito aqui no
// computador. As imagens ficam em Documentos/Diretor/Thumbs: o projeto guarda só o caminho.
import { type BrowserWindow, dialog, ipcMain, nativeImage, net } from 'electron';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { youtubeId } from '../core/cover';
import { type Effort, patience } from '../shared/aiModels';
import { IMAGE_EXTENSIONS } from '../shared/mediaFiles';
import {
  AI_NAME,
  type AiKind,
  claudeAskArgs,
  claudeInput,
  type CliLaunch,
  codexArgs,
  codexConfiguredModel,
  codexImagesDir,
  codexModelFor,
  type CodexRuntime,
  codexRuntime,
  findChatCodex,
  findCli,
  forgetChatSessions,
  runAssistant,
} from './assistant';
import { projectsDir } from './projects';

export type CoverResult<T> = T | { cancelled: true } | { error: string; login?: boolean; fix?: 'git' | 'update_codex'; missing?: AiKind };

interface Deps {
  still: (path: string, out: string) => Promise<{ ok: true } | { error: string }>;
  window: () => BrowserWindow | null;
  /** Pasta de trabalho da IA, vazia de propósito (separada da do chat: apagar a conversa de um não mexe no outro). */
  workDir: () => string;
}

/** Uma resposta demora segundos; uma imagem, de 30 s a uns 3 min. Depois disto, algo travou. */
const ASK_MS = 4 * 60_000;
const LONG_ASK_MS = 12 * 60_000;
const IMAGE_MS = 8 * 60_000;

export const thumbsDir = (): string => join(dirname(projectsDir()), 'Thumbs');

const safeName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'thumb';
const freshPath = (name: string, ext: string) => {
  const dir = thumbsDir();
  mkdirSync(dir, { recursive: true });
  return join(dir, `${safeName(name)} ${Date.now().toString(36)}${randomBytes(2).toString('hex')}${ext}`);
};
const errorOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A imagem mais nova da pasta de uma conversa do Codex (ele não diz o caminho na resposta). */
export function newestImage(dir: string): string | null {
  let best: { file: string; at: number } | null = null;
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  for (const n of names) {
    if (!/\.(png|jpe?g|webp)$/i.test(n)) continue;
    const st = statSync(join(dir, n));
    if (st.size > 0 && (!best || st.mtimeMs > best.at)) best = { file: join(dir, n), at: st.mtimeMs };
  }
  return best?.file ?? null;
}

const SESSION = /^[0-9a-zA-Z-]{8,64}$/;

export function registerCover(deps: Deps) {
  const runs = new Map<string, { stop: () => void }>();

  const workDir = () => {
    const d = deps.workDir();
    mkdirSync(d, { recursive: true });
    return d;
  };

  /** Roda a IA uma vez e junta o texto da resposta. A transcrição não fica guardada no computador. */
  async function once(id: string, kind: AiKind, ms: number, build: (dir: string, runtime: CodexRuntime | undefined) => { args: string[]; input: string; model?: string | null }): Promise<CoverResult<{ text: string; session: string; model: string | null }>> {
    if (runs.has(id)) return { error: 'Este pedido já está em andamento.' };
    let stopped = false;
    runs.set(id, { stop: () => (stopped = true) });
    try {
      const dir = workDir();
      const launch: CliLaunch | null = kind === 'codex' ? await findChatCodex(dir) : findCli('claude');
      if (!launch) return { error: `O ${kind === 'codex' ? 'Codex' : 'Claude Code'} não está instalado neste computador.`, missing: kind };
      const runtime = kind === 'codex' ? await codexRuntime(launch, dir) : undefined;
      if (stopped) return { cancelled: true };
      const { args, input, model: sent } = build(dir, runtime);
      // O Claude Code diz o modelo na resposta; o Codex não, então vale o que foi mandado a ele.
      let model = sent ?? null;
      let text = '';
      let session = '';
      let error: CoverResult<never> | null = null;
      const ok = await new Promise<boolean>((resolve) => {
        const run = runAssistant({
          kind,
          launch,
          args,
          input,
          cwd: dir,
          onEvent: (ev) => {
            if (ev.type === 'session') session = ev.id;
            else if (ev.type === 'model') model = ev.id;
            else if (ev.type === 'text') text += `${text ? '\n' : ''}${ev.text}`;
            else if (ev.type === 'error') error = { error: ev.fix === 'update_codex' ? 'O Codex deste computador não conseguiu usar o modelo da sua conta. Quase sempre é porque ele está desatualizado: atualize e tente de novo.' : ev.message, ...(ev.login ? { login: true } : {}), ...(ev.fix ? { fix: ev.fix } : {}) };
            else if (ev.type === 'done') {
              clearTimeout(late);
              resolve(ev.ok);
            }
          },
        });
        const late = setTimeout(() => {
          error = { error: `O ${AI_NAME[kind]} demorou demais e foi parado. Tente de novo ou escolha um raciocínio mais rápido.` };
          run.stop();
        }, ms);
        runs.set(id, {
          stop: () => {
            stopped = true;
            run.stop();
          },
        });
      });
      if (session && SESSION.test(session)) {
        // No Windows, o programa ainda pode estar fechando o arquivo.
        const s = session;
        if (!forgetChatSessions(kind, [s], dir)) setTimeout(() => forgetChatSessions(kind, [s], dir), 3000);
      }
      if (stopped) return { cancelled: true };
      if (!ok) return error ?? { error: `O ${AI_NAME[kind]} parou sem responder. Tente de novo.` };
      return { text, session, model };
    } catch (e) {
      return { error: errorOf(e) };
    } finally {
      runs.delete(id);
    }
  }

  /** A thumb de referência, pequena o bastante para ir junto do pedido. */
  function referenceJpeg(path: string): Buffer | null {
    const img = nativeImage.createFromPath(path);
    if (img.isEmpty()) return null;
    const { width, height } = img.getSize();
    const k = Math.min(1, 1280 / Math.max(width, height));
    return (k < 1 ? img.resize({ width: Math.round(width * k), quality: 'best' }) : img).toJPEG(88);
  }

  ipcMain.handle('cover:ask', async (_e, o: { id: string; kind: AiKind; instructions: string; text: string; reference?: string; /** Uma imagem já pronta (JPEG), no lugar da referência. */ jpeg?: Uint8Array; /** Várias, na ordem (os quadros de um vídeo). */ jpegs?: Uint8Array[]; /** Um pedido grande (a fala de um vídeo inteiro) demora mais. */ long?: boolean; /** Os da lista (src/shared/aiModels.ts); o resto é ignorado. */ model?: string; effort?: Effort }): Promise<CoverResult<{ text: string; model: string | null }>> => {
    if (o.kind !== 'claude' && o.kind !== 'codex') return { error: 'Assistente desconhecido.' };
    const jpeg = o.jpeg instanceof Uint8Array ? Buffer.from(o.jpeg) : o.reference ? referenceJpeg(String(o.reference)) : null;
    const images = Array.isArray(o.jpegs) ? o.jpegs.filter((j) => j instanceof Uint8Array).slice(0, 8).map((j) => Buffer.from(j)) : jpeg ? [jpeg] : [];
    const files: string[] = [];
    const pref = { model: o.model, effort: o.effort };
    try {
      const r = await once(String(o.id), o.kind, (o.long ? LONG_ASK_MS : ASK_MS) * patience(pref), (dir, runtime) => {
        if (o.kind === 'claude') return { args: claudeAskArgs(String(o.instructions), pref), input: claudeInput(String(o.text), images.map((j) => ({ mime: 'image/jpeg', data: j.toString('base64') }))) };
        for (const j of images) {
          const f = join(dir, `referencia-${randomBytes(4).toString('hex')}.jpg`);
          writeFileSync(f, j);
          files.push(f);
        }
        const configuredModel = codexConfiguredModel();
        return { args: codexArgs({ ...pref, cwd: dir, imageFiles: files, runtime, configuredModel, instructions: String(o.instructions) }), input: String(o.text), model: codexModelFor({ ...pref, runtime, configuredModel }) ?? configuredModel };
      });
      return 'text' in r ? { text: r.text, model: r.model } : r;
    } finally {
      for (const f of files) rmSync(f, { force: true });
    }
  });

  // O Codex cria a imagem com a ferramenta dele e guarda numa pasta própria: aqui ela é copiada para a das thumbs.
  ipcMain.handle('cover:image', async (_e, o: { id: string; prompt: string; name: string }): Promise<CoverResult<{ path: string }>> => {
    const r = await once(String(o.id), 'codex', IMAGE_MS, (dir, runtime) => ({
      args: codexArgs({
        cwd: dir,
        runtime,
        configuredModel: codexConfiguredModel(),
        instructions: 'Você cria uma única imagem com a sua ferramenta de gerar imagens, seguindo o pedido à risca, e termina. Não rode comandos e não faça perguntas. Responda só "pronto".',
      }),
      input: `$imagegen ${String(o.prompt)}`,
    }));
    if (!('text' in r)) return r;
    // Terminar bem não garante a imagem: sem o arquivo, vale o que ele disse (limite do plano, recusa).
    const made = SESSION.test(r.session) ? newestImage(join(codexImagesDir(), r.session)) : null;
    if (!made) return { error: `O Codex terminou sem criar a imagem.${r.text.trim() ? ` Ele disse: “${r.text.trim().slice(0, 300)}”` : ' O plano grátis do ChatGPT não cria imagens por aqui, e o pago tem um limite de uso.'}` };
    try {
      const path = freshPath(String(o.name), extname(made).toLowerCase());
      copyFileSync(made, path);
      return { path };
    } catch (e) {
      return { error: `Não consegui guardar a imagem: ${errorOf(e)}` };
    }
  });

  ipcMain.handle('cover:cutout', async (_e, path: unknown): Promise<CoverResult<{ path: string }>> => {
    if (typeof path !== 'string' || !existsSync(path)) return { error: 'Não encontrei esta foto no computador.' };
    const out = freshPath('pessoa recortada', '.png');
    const r = await deps.still(path, out);
    return 'error' in r ? { error: `Recorte: ${r.error}` } : { path: out };
  });

  ipcMain.handle('cover:stop', (_e, id: unknown) => runs.get(String(id))?.stop());

  ipcMain.handle('cover:pick', async (_e, title: unknown) => {
    const opts = { title: String(title), properties: ['openFile' as const], filters: [{ name: 'Imagem', extensions: IMAGE_EXTENSIONS }] };
    const w = deps.window();
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });

  ipcMain.handle('cover:keep', (_e, name: unknown, png: unknown): CoverResult<{ path: string }> => {
    if (!(png instanceof Uint8Array)) return { error: 'Pedido inválido.' };
    try {
      const path = freshPath(String(name), '.png');
      writeFileSync(path, png);
      return { path };
    } catch (e) {
      return { error: `Não consegui guardar a imagem: ${errorOf(e)}` };
    }
  });

  ipcMain.handle('cover:fromLink', async (_e, link: unknown): Promise<CoverResult<{ path: string }>> => {
    const id = youtubeId(String(link));
    if (!id) return { error: 'Cole o link de um vídeo do YouTube.' };
    // A grande não existe em vídeo antigo: a segunda existe em todos.
    for (const size of ['maxresdefault', 'hqdefault']) {
      try {
        const res = await net.fetch(`https://i.ytimg.com/vi/${id}/${size}.jpg`, { signal: AbortSignal.timeout(15_000), credentials: 'omit' });
        if (!res.ok) continue;
        const path = freshPath('referencia', '.jpg');
        writeFileSync(path, Buffer.from(await res.arrayBuffer()));
        return { path };
      } catch {
        return { error: 'Não consegui baixar a thumb deste vídeo. Confira a internet.' };
      }
    }
    return { error: 'Não achei a thumb deste vídeo.' };
  });

  return {
    active: () => runs.size > 0,
    stopAll: () => {
      for (const r of runs.values()) r.stop();
    },
  };
}

