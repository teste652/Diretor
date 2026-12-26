// Declarações de módulos sem tipos (arquivo sem import/export: vale para o projeto inteiro).

// Arquivo embutido no código em base64 (plugin "?base64" do vite.config.ts): a fonte do texto 3D.
declare module '*?base64' {
  const b64: string;
  export default b64;
}

// Arquivo como texto (Vite): os dados dos mapas.
declare module '*?raw' {
  const text: string;
  export default text;
}

// opentype.js 2 não traz tipos: só o que o texto 3D usa.
declare module 'opentype.js' {
  export interface PathCommand {
    type: 'M' | 'L' | 'Q' | 'C' | 'Z';
    x?: number;
    y?: number;
    x1?: number;
    y1?: number;
    x2?: number;
    y2?: number;
  }
  export interface Glyph {
    index: number;
    advanceWidth?: number;
    getPath(x: number, y: number, fontSize: number): { commands: PathCommand[] };
  }
  export interface Font {
    unitsPerEm: number;
    ascender: number;
    descender: number;
    charToGlyph(ch: string): Glyph;
    getKerningValue(left: Glyph, right: Glyph): number;
    /** Nomes do arquivo por plataforma (unicode, macintosh, windows) → nome (fontFamily...) → idioma → texto. */
    names: Record<string, Record<string, Record<string, string>> | undefined>;
    tables: { os2?: { usWeightClass?: number; fsSelection?: number } };
  }
  export function parse(buffer: ArrayBuffer): Font;
}
