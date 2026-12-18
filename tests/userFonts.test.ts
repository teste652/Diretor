import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildContext } from '../src/core/api';
import { cssFont, fontDef, fontWeight, setUserFonts, userFontList } from '../src/core/fonts';
import { EditorSession } from '../src/core/session';
import { base } from './fixtures';

const root = mkdtempSync(join(tmpdir(), 'diretor-fontes-'));
vi.mock('electron', () => ({ app: { getPath: () => root }, dialog: {}, ipcMain: { handle: () => undefined } }));
const { addUserFonts, fontKind, fontsFromZip, listUserFonts, userFontsDir } = await import('../src/main/userFonts');

afterAll(() => rmSync(root, { recursive: true, force: true }));

// Uma fonte de verdade (licença livre) para os testes.
const woff = readFileSync(join(__dirname, '..', 'node_modules', '@fontsource', 'inter', 'files', 'inter-latin-400-normal.woff'));
const otf = Buffer.concat([Buffer.from('OTTO'), Buffer.alloc(40)]);

/** Um .zip simples: cada arquivo guardado (stored) ou comprimido (deflate), como os dos sites de fonte. */
function zipOf(files: { name: string; data: Buffer; deflate?: boolean }[]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const body = f.deflate ? deflateRawSync(f.data) : f.data;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(0x800, 6);
    lh.writeUInt16LE(f.deflate ? 8 : 0, 8);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(f.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    locals.push(lh, name, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(0x800, 8);
    ch.writeUInt16LE(f.deflate ? 8 : 0, 10);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(f.data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

describe('fontes do usuário (pasta Fontes)', () => {
  it('a pasta fica em Documentos/Diretor/Fontes', () => {
    expect(userFontsDir()).toBe(join(root, 'Diretor', 'Fontes'));
  });

  it('reconhece a fonte pelos primeiros bytes, não pelo nome', () => {
    expect(fontKind(woff)).toBe('woff');
    expect(fontKind(otf)).toBe('otf');
    expect(fontKind(Buffer.from([0, 1, 0, 0, ...Array(20).fill(0)]))).toBe('ttf');
    expect(fontKind(Buffer.from('<html>não é fonte</html>'))).toBeNull();
    expect(fontKind(Buffer.from('wOF2' + 'x'.repeat(20)))).toBeNull(); // .woff2: o texto 3D não lê
  });

  it('tira só as fontes de dentro do .zip (sem pastas, sem a sobra do Mac, sem o PDF da licença)', () => {
    const zip = zipOf([
      { name: 'pricedown/Pricedown Bl.otf', data: otf },
      { name: 'Inter.woff', data: woff, deflate: true },
      { name: 'Typodermic Desktop EULA.pdf', data: Buffer.from('%PDF-1.4') },
      { name: '__MACOSX/pricedown/._Pricedown Bl.otf', data: otf },
      { name: 'falsa.ttf', data: Buffer.from('não é fonte de verdade') },
    ]);
    const got = fontsFromZip(zip);
    expect(got.map((f) => f.name)).toEqual(['Pricedown Bl.otf', 'Inter.woff']);
    expect(got[1].data.equals(woff)).toBe(true);
    expect(fontsFromZip(Buffer.from('não é zip'))).toEqual([]);
  });

  it('Adicionar fonte copia para a pasta (do .zip, as de dentro) e a lista lê de volta, até numa pasta dentro dela', () => {
    const src = join(root, 'baixados');
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, 'pricedown.zip'), zipOf([{ name: 'Pricedown Bl.otf', data: otf, deflate: true }]));
    writeFileSync(join(src, 'Inter.woff'), woff);
    writeFileSync(join(src, 'foto.png'), Buffer.from('png'));
    const r = addUserFonts([join(src, 'pricedown.zip'), join(src, 'Inter.woff'), join(src, 'foto.png')]);
    expect(r).toEqual({ added: ['Pricedown Bl.otf', 'Inter.woff'], skipped: ['foto.png'] });
    expect(readdirSync(userFontsDir()).sort()).toEqual(['Inter.woff', 'Pricedown Bl.otf']);
    // Uma pasta dentro da Fontes (o .zip descompactado lá pelo próprio usuário) também vale.
    mkdirSync(join(userFontsDir(), 'outra'));
    writeFileSync(join(userFontsDir(), 'outra', 'Outra.ttf'), Buffer.from([0, 1, 0, 0, ...Array(20).fill(0)]));
    writeFileSync(join(userFontsDir(), 'leia-me.txt'), 'texto');
    expect(listUserFonts().map((f) => f.file)).toEqual(['Inter.woff', 'Outra.ttf', 'Pricedown Bl.otf']);
  });

  it('sem a pasta: nenhuma fonte, sem erro', () => {
    expect(listUserFonts(join(root, 'não-existe'))).toEqual([]);
  });
});

describe('lista de fontes com as do usuário', () => {
  it('a do usuário vale como as embutidas (peso que ela tem, CSS com a reserva); uma com nome de embutida fica de fora', () => {
    setUserFonts([
      { family: 'Pricedown', weights: [900], kind: 'display', latinOnly: true },
      { family: 'inter', weights: [400], kind: 'sans' },
    ]);
    expect(userFontList().map((f) => f.family)).toEqual(['Pricedown']);
    expect(fontDef('"pricedown"')).toMatchObject({ family: 'Pricedown', user: true, weights: [900] });
    expect(fontWeight('Pricedown', 700)).toBe(900);
    expect(cssFont({ fontFamily: 'Pricedown', fontWeight: 700, fontSize: 80 })).toBe('900 80px "Pricedown", "Inter", sans-serif');
    expect(fontDef('Inter')?.user).toBeUndefined();
    // A IA vê as fontes do usuário no get_context (sem elas, o campo nem aparece).
    expect((buildContext(new EditorSession(base())) as { userFonts?: string[] }).userFonts).toEqual(['Pricedown']);
    setUserFonts([]);
    expect(fontDef('Pricedown')).toBeUndefined();
    expect(buildContext(new EditorSession(base()))).not.toHaveProperty('userFonts');
  });
});
