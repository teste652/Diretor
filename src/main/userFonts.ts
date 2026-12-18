// Fontes do usuário: arquivos .ttf, .otf ou .woff numa pasta dele (Documentos/Diretor/Fontes), que o Diretor
// carrega junto com as embutidas (src/renderer/fonts.ts). Servem para fontes cuja licença só deixa usar no computador
// de quem baixou (a do GTA, a Pricedown, por exemplo): o arquivo fica lá e nunca entra no código do Diretor.
// "+ Adicionar fonte" copia o arquivo escolhido para a pasta; de um .zip (como vem dos sites de fonte), só as fontes.

import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

/** Extensões aceitas (o .woff2 fica de fora: o texto 3D não lê). */
export const FONT_EXTS = ['ttf', 'otf', 'woff'];
const MAX_FONT_BYTES = 30 * 1024 * 1024;
const MAX_FILES = 200;

export const userFontsDir = (): string => process.env.DIRETOR_FONTS_DIR || join(app.getPath('documents'), 'Diretor', 'Fontes');

/** O tipo de fonte pelos primeiros bytes (null: não é uma fonte que o Diretor lê). */
export function fontKind(b: Uint8Array): 'ttf' | 'otf' | 'woff' | null {
  if (b.length < 12) return null;
  const tag = String.fromCharCode(b[0], b[1], b[2], b[3]);
  if (tag === 'OTTO') return 'otf';
  if (tag === 'wOFF') return 'woff';
  if (tag === 'true' || (b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0)) return 'ttf';
  return null;
}

const isFontName = (name: string) => FONT_EXTS.includes(extname(name).slice(1).toLowerCase());
/** Só o nome do arquivo (sem pastas, sem caracteres que o Windows não aceita). */
const fileName = (name: string) => (name.split(/[\\/]/).pop() ?? '').replace(/[<>:"|?*\u0000-\u001f]+/g, ' ').trim();

export interface UserFontFile {
  file: string;
  data: Uint8Array;
}

/** As fontes da pasta e das pastas dentro dela (um .zip descompactado lá dentro), em ordem de nome. */
export function listUserFonts(dir = userFontsDir()): UserFontFile[] {
  const out: UserFontFile[] = [];
  const walk = (d: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(d).sort((a, b) => a.localeCompare(b));
    } catch {
      return;
    }
    for (const name of names) {
      if (out.length >= MAX_FILES) return;
      const path = join(d, name);
      try {
        const st = statSync(path);
        if (st.isDirectory()) {
          if (depth < 2) walk(path, depth + 1);
          continue;
        }
        if (!isFontName(name) || st.size > MAX_FONT_BYTES) continue;
        const data = readFileSync(path);
        if (fontKind(data)) out.push({ file: name, data });
      } catch {
        // arquivo preso ou sumiu no meio: fica de fora
      }
    }
  };
  if (existsSync(dir)) walk(dir, 0);
  return out;
}

/** As fontes de dentro de um .zip (só .ttf, .otf e .woff; o nome sem as pastas). Um .zip estragado: nenhuma. */
export function fontsFromZip(zip: Buffer): { name: string; data: Buffer }[] {
  const out: { name: string; data: Buffer }[] = [];
  // O fim do índice do zip fica nos últimos 64 KB (depois dele, só o comentário).
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) return out;
  const count = zip.readUInt16LE(end + 10);
  let p = zip.readUInt32LE(end + 16);
  for (let n = 0; n < count && p + 46 <= zip.length && zip.readUInt32LE(p) === 0x02014b50; n++) {
    const flags = zip.readUInt16LE(p + 8);
    const method = zip.readUInt16LE(p + 10);
    const compSize = zip.readUInt32LE(p + 20);
    const size = zip.readUInt32LE(p + 24);
    const nameLen = zip.readUInt16LE(p + 28);
    const skip = nameLen + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const path = zip.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nameLen);
    p += 46 + skip;
    const name = fileName(path);
    // Pastas, a sobra do Mac (__MACOSX, ._arquivo) e o que não é fonte ficam de fora.
    if (!name || path.endsWith('/') || /(^|\/)__MACOSX\//.test(path) || name.startsWith('._') || !isFontName(name) || size > MAX_FONT_BYTES) continue;
    if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) continue;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + compSize);
    try {
      const data = method === 0 ? Buffer.from(raw) : method === 8 ? inflateRawSync(raw, { maxOutputLength: MAX_FONT_BYTES }) : null;
      if (data && fontKind(data)) out.push({ name, data });
    } catch {
      // parte estragada: fica de fora
    }
  }
  return out;
}

/** Copia as fontes escolhidas para a pasta (de um .zip, as de dentro). Um arquivo com o mesmo nome é trocado. */
export function addUserFonts(paths: string[], dir = userFontsDir()): { added: string[]; skipped: string[] } {
  const added: string[] = [];
  const skipped: string[] = [];
  for (const path of paths) {
    const name = fileName(path);
    try {
      const data = readFileSync(path);
      const found = extname(name).toLowerCase() === '.zip' ? fontsFromZip(data) : fontKind(data) && isFontName(name) && data.length <= MAX_FONT_BYTES ? [{ name, data }] : [];
      if (!found.length) {
        skipped.push(name);
        continue;
      }
      mkdirSync(dir, { recursive: true });
      for (const f of found) {
        writeFileSync(join(dir, f.name), f.data);
        added.push(f.name);
      }
    } catch {
      skipped.push(name);
    }
  }
  return { added, skipped };
}

export type AddFontsResult = { added: string[]; skipped: string[]; dir: string } | { error: string } | null;

export function registerUserFonts(getWin: () => BrowserWindow | null): void {
  ipcMain.handle('fonts:list', (): UserFontFile[] => listUserFonts());
  ipcMain.handle('fonts:add', async (_e, given?: unknown): Promise<AddFontsResult> => {
    let paths = Array.isArray(given) ? given.filter((p): p is string => typeof p === 'string' && !!p) : [];
    if (!paths.length) {
      const opts = {
        title: 'Adicionar fonte',
        properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'>,
        filters: [{ name: 'Fonte (.ttf, .otf, .woff ou o .zip dela)', extensions: [...FONT_EXTS, 'zip'] }],
      };
      const win = getWin();
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (r.canceled || !r.filePaths.length) return null;
      paths = r.filePaths;
    }
    try {
      return { ...addUserFonts(paths), dir: userFontsDir() };
    } catch (e) {
      return { error: `Não consegui guardar a fonte: ${e instanceof Error ? e.message : String(e)}` };
    }
  });
}
