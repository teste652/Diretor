import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { KNOWN_FILE, knownOriginals, originalId } from '../src/main/knownOriginals';

const KEY_A = 'a'.repeat(24);
const KEY_B = 'b'.repeat(24);
const KEY_C = 'c'.repeat(24);

const dirs: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'diretor-originais-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('lista dos originais (proxy e som de um vídeo que sumiu)', () => {
  it('guarda no disco e outra abertura do Diretor acha a mesma cópia', () => {
    const dir = tempDir();
    const alive = new Set([KEY_A]);
    knownOriginals(() => dir, (k) => alive.has(k)).set('/videos/GTA 6 cutscenes.mp4', KEY_A);
    // Reiniciou (atualização): tudo que estava na memória sumiu, a lista no disco continua.
    const again = knownOriginals(() => dir, (k) => alive.has(k));
    expect(again.get('/videos/GTA 6 cutscenes.mp4')).toBe(KEY_A);
    expect(again.get('/videos/outro.mp4')).toBeUndefined();
    expect(existsSync(join(dir, `${KNOWN_FILE}.parte`))).toBe(false);
  });

  it('o original trocado (baixado de novo) passa a apontar para a cópia nova; as que saíram do disco saem da lista', () => {
    const dir = tempDir();
    const alive = new Set([KEY_A, KEY_B]);
    const k = knownOriginals(() => dir, (key) => alive.has(key));
    k.set('/v/um.mp4', KEY_A);
    k.set('/v/dois.mp4', KEY_B);
    alive.delete(KEY_B);
    alive.add(KEY_C);
    k.set('/v/um.mp4', KEY_C);
    const saved = JSON.parse(readFileSync(join(dir, KNOWN_FILE), 'utf8')) as { items: Record<string, string> };
    expect(Object.values(saved.items)).toEqual([KEY_C]);
    expect(knownOriginals(() => dir, () => true).get('/v/um.mp4')).toBe(KEY_C);
  });

  it('lista estragada ou com chave estranha: começa vazia, sem quebrar', () => {
    const dir = tempDir();
    writeFileSync(join(dir, KNOWN_FILE), '{"items":{"/v/x.mp4":"../../fora"}');
    expect(knownOriginals(() => dir, () => true).get('/v/x.mp4')).toBeUndefined();
    writeFileSync(join(dir, KNOWN_FILE), JSON.stringify({ v: 1, items: { [originalId('/v/x.mp4')]: '../../fora' } }));
    expect(knownOriginals(() => dir, () => true).get('/v/x.mp4')).toBeUndefined();
  });

  it('a pasta muda depois de abrir (testes): lê a lista da pasta nova', () => {
    const one = tempDir();
    const two = tempDir();
    let dir = one;
    const k = knownOriginals(() => dir, () => true);
    k.set('/v/a.mp4', KEY_A);
    dir = two;
    expect(k.get('/v/a.mp4')).toBeUndefined();
  });

  it('no Windows, o mesmo arquivo escrito com maiúsculas diferentes é o mesmo original', () => {
    expect(originalId('C:\\Users\\Bruno\\Downloads\\GTA.mp4', 'win32')).toBe(originalId('c:\\users\\bruno\\downloads\\gta.MP4', 'win32'));
    expect(originalId('/home/a/V.mp4', 'linux')).not.toBe(originalId('/home/a/v.mp4', 'linux'));
  });
});
