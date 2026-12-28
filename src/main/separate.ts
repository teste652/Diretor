// Separar do fundo, no processo principal: baixa a IA na primeira vez, roda uma foto por vez num processo à parte e guarda
// os dois arquivos. As IAs não vêm no Diretor: são baixadas do lugar oficial, no computador da pessoa, quando a função é usada.
import { app, type BrowserWindow, ipcMain, net, utilityProcess, type UtilityProcess } from 'electron';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { freemem } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { readSeparateSpec, separateErrors, type SeparateSpec } from '../core/separateSpec';
import { ensureModelFile } from './modelFile';
import { projectsDir } from './projects';
import { NEEDS_OBJECT, type SeparateDone, type SeparateJob } from './separateRun';

const SAM = 'https://huggingface.co/Acly/MobileSAM/resolve/0d3b403339b4674a82493d5e97964dd78089ddc8/';
/** MobileSAM: https://github.com/ChaoningZhang/MobileSAM (Apache 2.0). IS-Net: https://github.com/xuebinqin/DIS (Apache 2.0). */
const MODELS = {
  encoder: { file: 'mobile_sam_image_encoder.onnx', url: `${SAM}mobile_sam_image_encoder.onnx`, bytes: 28_157_093, sha256: '580f5fb648ea1062c0aabc26217aed56921985f03f0cbbd852bba81d760cc749' },
  decoder: { file: 'sam_mask_decoder_multi.onnx', url: `${SAM}sam_mask_decoder_multi.onnx`, bytes: 16_496_559, sha256: '8976b90a87ba50a6a72217a5ff994f7d25ce16f2229fcc1ed259e1294c622ffe' },
  object: { file: 'isnet-general-use.onnx', url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx', bytes: 178_648_008, sha256: '60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a' },
} as const;
type ModelName = keyof typeof MODELS;

/** Memória livre para começar (bytes): o pico medido de cada IA, com uma folga. Sem ela, o computador inteiro engasga. */
const ROOM = { point: 550 * 1024 * 1024, object: 950 * 1024 * 1024 };
/** Quantos mapas guardar (cada um tem até 1 MB). */
const MAPS = 60;

export interface SeparateFiles extends SeparateDone {
  /** Arquivos de trabalho: `separate:keep` os leva para a pasta do Diretor. */
  object: string;
  back: string | null;
}
export type SeparateReply = SeparateFiles | { error: string } | { cancelled: true };
export type SeparateEvent = { phase: 'download'; got: number; total: number } | { phase: 'run' };

export const cutsDir = (): string => join(dirname(projectsDir()), 'Recortes');

export function registerSeparate(deps: { ffmpegPath: () => string | null; getWindow: () => BrowserWindow | null }) {
  let child: UtilityProcess | null = null;
  let turn = 0;
  const work = () => join(app.getPath('userData'), 'separar');
  const send = (e: SeparateEvent) => {
    const w = deps.getWindow();
    if (w && !w.isDestroyed()) w.webContents.send('separate:event', e);
  };
  const fileOf = (m: ModelName) => join(app.getPath('userData'), 'modelos', 'separar', MODELS[m].file);

  async function ensure(names: ModelName[]): Promise<string | null> {
    const missing = names.filter((m) => !existsSync(fileOf(m)));
    const total = missing.reduce((s, m) => s + MODELS[m].bytes, 0);
    let before = 0;
    for (const m of missing) {
      const r = await ensureModelFile(fileOf(m), MODELS[m].url, 'a IA que separa a foto', (u, init) => net.fetch(u, { redirect: 'follow', ...init }), (got) => send({ phase: 'download', got: before + got, total }), MODELS[m]);
      if (!r.ok) return r.error;
      before += MODELS[m].bytes;
    }
    return null;
  }

  /** Os mapas e os arquivos de trabalho esquecidos: ficam só os mais novos. */
  function tidy(): void {
    try {
      const files = readdirSync(work())
        .map((n) => ({ f: join(work(), n), at: statSync(join(work(), n)).mtimeMs }))
        .sort((a, b) => b.at - a.at);
      for (const { f } of files.slice(MAPS)) rmSync(f, { force: true });
    } catch {
      /* a pasta ainda não existe */
    }
  }

  function start(job: SeparateJob): Promise<{ done: SeparateDone } | { error: string }> {
    return new Promise((resolve) => {
      const c = utilityProcess.fork(join(__dirname, 'cutout-worker.cjs'), [], { serviceName: 'Separar do fundo', stdio: 'pipe' });
      child = c;
      let end: { done: SeparateDone } | { error: string } | null = null;
      c.stderr?.resume();
      c.on('message', (msg: { done?: true; result?: SeparateDone; error?: string }) => {
        end = msg.done && msg.result ? { done: msg.result } : { error: msg.error ?? 'a conta parou no meio' };
        c.kill();
      });
      c.on('exit', () => {
        if (child === c) child = null;
        resolve(end ?? { error: 'a conta parou no meio (pode ter faltado memória). Feche alguns programas e tente de novo' });
      });
      c.postMessage(job);
    });
  }

  async function run(path: string, spec: SeparateSpec): Promise<SeparateReply> {
    const ffmpeg = deps.ffmpegPath();
    if (!ffmpeg) return { error: 'O ffmpeg do Diretor não foi encontrado.' };
    if (!existsSync(path)) return { error: 'Não encontrei esta foto no computador.' };
    // Um pedido por vez: o mais novo toma o lugar do que estava rodando.
    const mine = ++turn;
    child?.kill();
    const fake = !!process.env.DIRETOR_SEPARATE_FAKE;
    const st = statSync(path);
    const key = createHash('sha1').update(JSON.stringify([path, st.size, st.mtimeMs, spec.what, spec.what === 'click' ? spec.points : null, fake, 1])).digest('hex').slice(0, 20);
    mkdirSync(work(), { recursive: true });
    const map = join(work(), `${key}.mapa`);
    const stamp = `${key}-${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
    const job: SeparateJob = { separate: true, ffmpeg, path, spec, models: null, map, object: join(work(), `${stamp}-objeto.png`), back: join(work(), `${stamp}-fundo.jpg`) };
    let withObject = spec.what === 'object' || existsSync(fileOf('object'));
    for (;;) {
      if (!fake && !existsSync(map)) {
        const names: ModelName[] = [...(spec.what === 'object' ? [] : (['encoder', 'decoder'] as const)), ...(withObject ? (['object'] as const) : [])];
        const error = await ensure(names);
        if (mine !== turn) return { cancelled: true };
        if (error) return { error };
        if (freemem() < (spec.what === 'object' ? ROOM.object : ROOM.point)) return { error: 'Há pouca memória livre no computador agora. Feche alguns programas (o navegador costuma pesar mais) e tente de novo.' };
      }
      job.models = fake ? null : { encoder: fileOf('encoder'), decoder: fileOf('decoder'), object: withObject ? fileOf('object') : null };
      send({ phase: 'run' });
      const r = await start(job);
      if (mine !== turn) return { cancelled: true };
      if ('done' in r) {
        tidy();
        return { ...r.done, object: job.object, back: spec.fill ? job.back : null };
      }
      // Sem céu na foto: só agora a IA do objeto é baixada.
      if (r.error.includes(NEEDS_OBJECT) && !withObject) {
        withObject = true;
        continue;
      }
      return { error: `Não consegui separar: ${r.error}.` };
    }
  }

  function keep(files: { object: string; back: string | null }, name: string): { object: string; back: string | null } | { error: string } {
    const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'foto';
    const stamp = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
    const take = (f: string, part: string) => {
      // Só o que saiu daqui: a tela não escolhe o que copiar.
      if (dirname(f) !== work()) throw new Error('arquivo inválido');
      const out = join(cutsDir(), `${safe} ${part} ${stamp}${extname(f)}`);
      copyFileSync(f, out);
      return out;
    };
    try {
      mkdirSync(cutsDir(), { recursive: true });
      return { object: take(files.object, 'objeto'), back: files.back ? take(files.back, 'fundo') : null };
    } catch (e) {
      return { error: `Não consegui guardar o recorte: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  const cancel = () => {
    turn++;
    child?.kill();
  };

  ipcMain.handle('separate:run', (_e, path: unknown, spec: unknown): Promise<SeparateReply> | SeparateReply => {
    const why = separateErrors(spec);
    return typeof path !== 'string' || why.length ? { error: why[0] ?? 'Pedido inválido.' } : run(path, readSeparateSpec(spec));
  });
  ipcMain.handle('separate:keep', (_e, files: { object: string; back: string | null }, name: unknown) => keep({ object: String(files?.object), back: files?.back ? String(files.back) : null }, String(name)));
  ipcMain.handle('separate:cancel', cancel);
  return { stopAll: cancel };
}
