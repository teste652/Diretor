// import_media: o caminho que a IA manda é conferido antes de a janela abrir o arquivo.
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkImportFile, localMediaPath } from '../src/main/importFile';
import { mediaFileKind, sameMediaPath } from '../src/shared/mediaFiles';

describe('import_media: caminho do arquivo', () => {
  it('Windows: caminho com a letra do disco, entre aspas (Copiar como caminho) ou do Git Bash', () => {
    const want = { path: 'C:\\Users\\Bruno\\Downloads\\Brilho logo VI (5,42 a 6,30).mp4', kind: 'video' };
    expect(localMediaPath('C:\\Users\\Bruno\\Downloads\\Brilho logo VI (5,42 a 6,30).mp4', 'win32')).toEqual(want);
    expect(localMediaPath('"C:\\Users\\Bruno\\Downloads\\Brilho logo VI (5,42 a 6,30).mp4"', 'win32')).toEqual(want);
    expect(localMediaPath('C:/Users/Bruno/Downloads/Brilho logo VI (5,42 a 6,30).mp4', 'win32')).toEqual(want);
    expect(localMediaPath('/c/Users/Bruno/Downloads/Brilho logo VI (5,42 a 6,30).mp4', 'win32')).toEqual(want);
    expect(localMediaPath('\\\\servidor\\videos\\logo.PNG', 'win32')).toEqual({ path: '\\\\servidor\\videos\\logo.PNG', kind: 'image' });
  });

  it('recusa link, caminho relativo e tipo que o Diretor não abre, dizendo o motivo', () => {
    for (const url of ['https://youtube.com/watch?v=x.mp4', 'file:///C:/Users/Bruno/video.mp4'])
      expect(localMediaPath(url, 'win32')).toMatchObject({ error: 'invalid_path', message: expect.stringMatching(/link/) });
    for (const rel of ['Downloads\\video.mp4', '\\Users\\video.mp4', 'C:video.mp4', 'video.mp4'])
      expect(localMediaPath(rel, 'win32')).toMatchObject({ error: 'invalid_path', message: expect.stringMatching(/letra do disco/) });
    expect(localMediaPath('Downloads/video.mp4', 'linux')).toMatchObject({ error: 'invalid_path' });
    expect(localMediaPath('   ', 'linux')).toMatchObject({ error: 'invalid_path' });
    for (const bad of ['C:\\Users\\Bruno\\projeto.exe', 'C:\\Users\\Bruno\\video.mkv', 'C:\\Users\\Bruno\\Downloads'])
      expect(localMediaPath(bad, 'win32')).toMatchObject({ error: 'unsupported_type', message: expect.stringMatching(/mp4.*png.*mp3/) });
  });

  it('tipos aceitos: os mesmos do Adicionar mídia, sem diferenciar maiúsculas', () => {
    expect(['a.MP4', 'a.mov', 'a.webm', 'a.m4v'].map(mediaFileKind)).toEqual(['video', 'video', 'video', 'video']);
    expect(['a.Mp3', 'a.wav', 'a.m4a', 'a.aac', 'a.flac', 'a.ogg', 'a.opus'].every((p) => mediaFileKind(p) === 'audio')).toBe(true);
    expect(['a.png', 'a.JPG', 'a.jpeg', 'a.webp', 'a.gif', 'a.bmp'].every((p) => mediaFileKind(p) === 'image')).toBe(true);
    expect([mediaFileKind('a.json'), mediaFileKind('mp4'), mediaFileKind('C:\\pasta.mp4\\arquivo')]).toEqual([null, null, null]);
  });

  it('o mesmo arquivo com outra barra ou outras maiúsculas é o mesmo no Windows (e só lá)', () => {
    expect(sameMediaPath('C:\\Users\\Bruno\\Downloads\\x.mp4', 'c:/users/bruno/downloads//X.MP4')).toBe(true);
    expect(sameMediaPath('\\\\srv\\v\\x.mp4', '//SRV/v/x.mp4')).toBe(true);
    expect(sameMediaPath('C:\\a\\x.mp4', 'C:\\b\\x.mp4')).toBe(false);
    expect(sameMediaPath('/home/b/x.mp4', '/home/b/X.mp4')).toBe(false);
    expect(sameMediaPath('/home/b/x.mp4', '/home/b/x.mp4')).toBe(true);
  });
});

// No disco, com o sistema de verdade (no CI, o Windows: C:\...).
describe('import_media: o arquivo no disco', () => {
  const dir = mkdtempSync(join(tmpdir(), 'diretor-import-'));
  const video = join(dir, 'Brilho logo VI (5,42 a 6,30).mp4');
  writeFileSync(video, Buffer.from('conteúdo'));

  it('arquivo que existe e abre: devolve o caminho, o tipo e o tamanho em bytes', () => {
    expect(checkImportFile(video)).toEqual({ path: video, kind: 'video', bytes: Buffer.byteLength('conteúdo') });
  });

  it('não existe, é pasta ou está vazio: erro claro com o nome do arquivo', () => {
    expect(checkImportFile(join(dir, 'sumiu.mp4'))).toMatchObject({ error: 'not_found', message: expect.stringMatching(/Não achei sumiu\.mp4/) });
    expect(checkImportFile(join(dir, 'pasta', 'dentro.mp4'))).toMatchObject({ error: 'not_found' });
    const folder = join(dir, 'fotos.png');
    mkdirSync(folder);
    expect(checkImportFile(folder)).toMatchObject({ error: 'not_a_file', message: expect.stringMatching(/pasta/) });
    const empty = join(dir, 'baixando.mp4');
    writeFileSync(empty, '');
    expect(checkImportFile(empty)).toMatchObject({ error: 'empty_file', message: expect.stringMatching(/baixando\.mp4/) });
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('sem permissão de leitura: erro claro', () => {
    const locked = join(dir, 'trancado.mp3');
    writeFileSync(locked, 'x');
    chmodSync(locked, 0o000);
    expect(checkImportFile(locked)).toMatchObject({ error: 'unreadable', message: expect.stringMatching(/trancado\.mp3/) });
  });
});
