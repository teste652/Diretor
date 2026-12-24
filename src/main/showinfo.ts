// O tempo de cada quadro que o ffmpeg conta (filtro showinfo). Sem Electron: serve também aos processos à parte.

/**
 * Pedir ao ffmpeg os quadros pelo tempo ESCRITO no arquivo, que é o relógio do <video> do Chromium. Sem isto o ffmpeg
 * desconta o começo do arquivo: num vídeo que começa em 0,016 s (cortado sem recodificar, webm), a exportação e o
 * recorte da pessoa saíam 1 quadro diferentes da prévia. Vai antes do `-i`, com o `-ss` no mesmo relógio.
 */
export const FILE_CLOCK = ['-copyts', '-seek_timestamp', '1'];

/**
 * Lê o tempo (s) de cada linha do showinfo, ou null se a linha não é de um quadro (NaN: quadro sem tempo). O tempo vem
 * da contagem inteira do arquivo (pts × base), dita na primeira linha do filtro: o `pts_time` já pronto tem só 6
 * algarismos no ffmpeg 6, ou seja, 1 ms de erro depois de 100 s de vídeo e 10 ms depois de 1.000 s.
 */
export function showinfoTimes(): (line: string) => number | null {
  let base = 0;
  return (line) => {
    if (!line.includes('Parsed_showinfo')) return null;
    const b = /config in time_base:\s*(\d+)\/(\d+)/.exec(line);
    if (b) {
      base = Number(b[2]) > 0 ? Number(b[1]) / Number(b[2]) : 0;
      return null;
    }
    if (!/\sn:\s*\d+/.test(line)) return null;
    const pts = /\spts:\s*(-?\d+)\s/.exec(line);
    if (pts && base) return Number(pts[1]) * base;
    const m = /pts_time:\s*(\S+)/.exec(line);
    if (!m) return null;
    const v = Number(m[1]);
    return Number.isFinite(v) ? v : Number.NaN;
  };
}
