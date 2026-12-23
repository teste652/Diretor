// O arquivo do computador que a IA pede para pôr na Mídia (import_media): o caminho é conferido
// aqui, no processo principal, antes de a janela abrir o arquivo. Só caminho completo de um arquivo
// que existe, abre para leitura e é de um tipo que o Diretor importa.

import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';
import { ACCEPTED_MEDIA, type MediaFileKind, mediaFileKind } from '../shared/mediaFiles';

export type ImportCheck =
  | { path: string; kind: MediaFileKind; bytes: number }
  | { error: 'invalid_path' | 'unsupported_type' | 'not_found' | 'not_a_file' | 'unreadable' | 'empty_file'; message: string };

/**
 * O caminho do jeito que o Diretor guarda. Aceita o "Copiar como caminho" do Windows (entre aspas) e,
 * no Windows, o /c/Users/... do Git Bash (é assim que o Claude Code vê os arquivos lá).
 */
export function localMediaPath(raw: string, platform: string): Exclude<ImportCheck, { bytes: number }> | { path: string; kind: MediaFileKind } {
  const p = localPath(raw, platform);
  if (typeof p !== 'string') return p;
  const kind = mediaFileKind(p);
  if (!kind) return { error: 'unsupported_type', message: `O Diretor não importa este tipo de arquivo. Aceita ${ACCEPTED_MEDIA}.` };
  return { path: p, kind };
}

/** Um arquivo de números (os 4 cantos por quadro) que a IA pede para ler: só .json, .csv ou .txt, até 20 MB. */
export function readNumbersFile(raw: string, platform: string = process.platform): { text: string } | { error: string; message: string } {
  const p = localPath(raw, platform);
  if (typeof p !== 'string') return p;
  if (!/\.(json|csv|txt)$/i.test(p)) return { error: 'unsupported_type', message: 'Os cantos vêm num arquivo .json ou .csv.' };
  try {
    const st = statSync(p);
    if (!st.isFile()) return { error: 'not_a_file', message: `${p} não é um arquivo.` };
    if (st.size > 20e6) return { error: 'too_big', message: 'O arquivo passa de 20 MB.' };
    return { text: readFileSync(p, 'utf8') };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === 'ENOENT' ? { error: 'not_found', message: `Não achei ${p}. Confira o caminho.` } : { error: 'unreadable', message: `Não consegui abrir ${p} (${code ?? 'erro'}).` };
  }
}

/** O caminho completo, limpo (ou o que está errado nele). */
function localPath(raw: string, platform: string): string | { error: 'invalid_path'; message: string } {
  let p = raw.trim();
  if (p.length >= 2 && /^(["']).*\1$/.test(p)) p = p.slice(1, -1).trim();
  if (!p) return { error: 'invalid_path', message: 'Passe o caminho completo do arquivo no computador.' };
  // "C:\..." tem uma letra só antes do ":"; link (https:, file:) tem mais.
  if (/^[a-z][a-z0-9+.-]+:/i.test(p))
    return { error: 'invalid_path', message: 'Isso é um link, não um arquivo do computador. Passe o caminho completo do arquivo (foto da internet: search_photos e add_photo).' };
  if (platform === 'win32') {
    const bash = /^\/([a-zA-Z])(?:\/(.*))?$/.exec(p);
    if (bash) p = `${bash[1].toUpperCase()}:\\${bash[2] ?? ''}`;
    // Só com a letra do disco (C:\...) ou de rede (\\servidor\pasta\...): "\pasta" e "C:pasta" dependem de onde se está.
    if (!/^[a-zA-Z]:[\\/]/.test(p) && !/^[\\/]{2}[^\\/]+[\\/][^\\/]+/.test(p))
      return { error: 'invalid_path', message: `Passe o caminho completo, com a letra do disco (ex.: C:\\Users\\Nome\\Downloads\\video.mp4). Recebi: ${raw}` };
    p = win32.normalize(p);
  } else {
    if (!posix.isAbsolute(p)) return { error: 'invalid_path', message: `Passe o caminho completo, começando por / (ex.: /Users/nome/Downloads/video.mp4). Recebi: ${raw}` };
    p = posix.normalize(p);
  }
  return p;
}

/** O arquivo existe, é um arquivo (não uma pasta), tem conteúdo e abre para leitura? */
export function checkImportFile(raw: string, platform: string = process.platform): ImportCheck {
  const r = localMediaPath(raw, platform);
  if ('error' in r) return r;
  const name = (platform === 'win32' ? win32 : posix).basename(r.path);
  let size: number;
  try {
    const st = statSync(r.path);
    if (st.isDirectory()) return { error: 'not_a_file', message: `${r.path} é uma pasta. Passe o caminho de um arquivo dentro dela.` };
    if (!st.isFile()) return { error: 'not_a_file', message: `${r.path} não é um arquivo comum.` };
    size = st.size;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return { error: 'not_found', message: `Não achei ${name} em ${r.path}. Confira o caminho (pasta e nome, com a extensão).` };
    return { error: 'unreadable', message: `Não consegui abrir ${name} (${code ?? 'erro'}).` };
  }
  if (size === 0) return { error: 'empty_file', message: `${name} está vazio (0 bytes): talvez ainda esteja sendo baixado ou copiado.` };
  // Ler o primeiro byte: sem permissão ou preso por outro programa, falha aqui, com um aviso claro.
  let fd: number | undefined;
  try {
    fd = openSync(r.path, 'r');
    readSync(fd, Buffer.alloc(1), 0, 1, 0);
  } catch (e) {
    return { error: 'unreadable', message: `Não consegui ler ${name} (${(e as NodeJS.ErrnoException).code ?? 'erro'}): sem permissão ou aberto por outro programa.` };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  return { path: r.path, kind: r.kind, bytes: size };
}
