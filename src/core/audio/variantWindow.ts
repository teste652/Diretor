// Som com Voz recomendada, efeito de som ou outra velocidade só no pedaço que os clipes usam (mais uma
// folga), em vez do arquivo inteiro: num vídeo de 4 h com efeito em 1 minuto, ~15 MB em vez de 2,8 GB.
//
// O pedaço vai no nome do arquivo: "<chave>-<cadeia>.b<de>-<até>.pcm", em blocos de 1 s do som já
// processado (esticado, com velocidade). O arquivo começa no bloco <de>: quem lê desconta. Sem o
// ".b…" (os feitos antes), o arquivo cobre o som inteiro.
import { SAMPLE_RATE } from '../time';

/** Tamanho do bloco, em amostras (o mesmo bloco que o motor da prévia busca). */
export const WINDOW_BLOCK = SAMPLE_RATE;
/** Folga antes e depois do que os clipes usam: o eco e o reverb de antes entram, e esticar um pouco o clipe não refaz. */
export const WINDOW_MARGIN = 10 * SAMPLE_RATE;

/** Pedaço do som processado, em blocos: [from, to). `to` Infinity = até o fim. */
export interface VariantWindow {
  from: number;
  to: number;
}

const NAME = /\.b(\d+)-(\d+)\.pcm$/;

/** O pedaço que o arquivo cobre (pelo nome); sem ".b…", o som inteiro. */
export function windowOfFile(file: string): VariantWindow {
  const m = NAME.exec(file);
  return m ? { from: Number(m[1]), to: Number(m[2]) } : { from: 0, to: Infinity };
}

/** Primeira amostra do arquivo (o que o leitor desconta). */
export const fileOffset = (file: string): number => windowOfFile(file).from * WINDOW_BLOCK;

/** Nome do arquivo do pedaço (sem a pasta): "<base>.b<de>-<até>.pcm". */
export const windowFileName = (base: string, w: VariantWindow): string => (Number.isFinite(w.to) ? `${base}.b${w.from}-${w.to}.pcm` : `${base}.pcm`);

/** Amostras [a, b) do som processado que os clipes leem. */
export type FrameRange = [number, number];

/** O arquivo cobre essas amostras? */
export const covers = (w: VariantWindow, r: FrameRange): boolean => r[0] >= w.from * WINDOW_BLOCK && r[1] <= w.to * WINDOW_BLOCK;

/** Pedaço a fazer para cobrir `r` (com a folga), juntando o que o arquivo de agora já cobre. */
export function windowFor(r: FrameRange, prev?: VariantWindow | null): VariantWindow {
  const from = Math.max(0, Math.floor((r[0] - WINDOW_MARGIN) / WINDOW_BLOCK));
  const to = Math.max(from + 1, Math.ceil((r[1] + WINDOW_MARGIN) / WINDOW_BLOCK));
  if (!prev) return { from, to };
  return { from: Math.min(from, prev.from), to: Math.max(to, prev.to) };
}

/** Velocidade da cadeia (o produto dos atempo do fim; 1 sem). */
export function chainSpeed(chain: string): number {
  let k = 1;
  for (const m of chain.matchAll(/(?:^|,)atempo=([0-9.]+)/g)) k *= Number(m[1]);
  return k > 0 && Number.isFinite(k) ? k : 1;
}

/** Amostras do som original a processar para o pedaço (o som esticado anda `speed` vezes mais rápido). */
export function sourceSpan(w: VariantWindow, speed: number): { start: number; end: number | null } {
  return { start: Math.round(w.from * WINDOW_BLOCK * speed), end: Number.isFinite(w.to) ? Math.round(w.to * WINDOW_BLOCK * speed) : null };
}

/** O que cada fonte processada do plano lê: da primeira à última amostra (com o que cruza com os vizinhos). */
export function rangesBySource(segments: readonly { source: string; fx: string | null; src0: number; n: number; pre: number; post: number }[]): Map<string, FrameRange> {
  const out = new Map<string, FrameRange>();
  for (const s of segments) {
    if (!s.fx) continue;
    const a = Math.max(0, s.src0 - s.pre);
    const b = s.src0 + s.n + s.post;
    const cur = out.get(s.source);
    out.set(s.source, cur ? [Math.min(cur[0], a), Math.max(cur[1], b)] : [a, b]);
  }
  return out;
}
