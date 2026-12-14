// Lê a tabela de importação de um .exe/.dll do Windows (PE), para levar junto as DLLs de que ele precisa.

/** As DLLs que um .exe/.dll importa (tabela de importação e de carga atrasada do PE). */
export function peImports(buf) {
  const pe = buf.readUInt32LE(0x3c);
  if (buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') return [];
  const nSec = buf.readUInt16LE(pe + 6);
  const optSize = buf.readUInt16LE(pe + 20);
  const opt = pe + 24;
  const dirs = opt + (buf.readUInt16LE(opt) === 0x20b ? 112 : 96);
  const secs = [];
  for (let i = 0; i < nSec; i++) {
    const o = opt + optSize + i * 40;
    secs.push({ va: buf.readUInt32LE(o + 12), size: Math.max(buf.readUInt32LE(o + 8), buf.readUInt32LE(o + 16)), raw: buf.readUInt32LE(o + 20) });
  }
  const off = (rva) => {
    const s = secs.find((x) => rva >= x.va && rva < x.va + x.size);
    return s ? rva - s.va + s.raw : -1;
  };
  const cstr = (o) => buf.toString('latin1', o, buf.indexOf(0, o));
  const names = [];
  // Importação normal (diretório 1): 20 bytes por DLL, o nome no 4º campo.
  for (let o = off(buf.readUInt32LE(dirs + 8)); o > 0 && buf.readUInt32LE(o + 12); o += 20) names.push(cstr(off(buf.readUInt32LE(o + 12))));
  // Carga atrasada (diretório 13): 32 bytes por DLL, o nome no 2º campo.
  for (let o = off(buf.readUInt32LE(dirs + 13 * 8)); o > 0 && buf.readUInt32LE(o + 4); o += 32) names.push(cstr(off(buf.readUInt32LE(o + 4))));
  return names.map((n) => n.toLowerCase());
}
