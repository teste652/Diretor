// O tempo de cada quadro que o ffmpeg conta (filtro showinfo). Sem Electron: serve também aos processos à parte.

/** O tempo (s) de uma linha do showinfo, ou null se a linha não é de um quadro. */
export function showinfoTime(line: string): number | null {
  if (!line.includes('Parsed_showinfo') || !/\sn:\s*\d+/.test(line)) return null;
  const m = /pts_time:\s*(\S+)/.exec(line);
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) ? v : Number.NaN;
}
