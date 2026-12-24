// Qualidade da prévia: em quantos pixels a prévia desenha enquanto toca, e o
// medidor de quadros por segundo. Parada, a prévia termina sempre no quadro
// inteiro (é quando se olha o detalhe); enquanto a pessoa mexe, desenha só os
// pixels que cabem nela na tela (quickScale). Puro: a prévia só executa.

export type PreviewQuality = 'auto' | 'full' | 'half' | 'quarter';

export const PREVIEW_QUALITIES: readonly PreviewQuality[] = ['auto', 'full', 'half', 'quarter'];

/** Nível do modo Automático: começa em 1/2 e desce para 1/4 se a prévia não acompanhar. */
export type AutoLevel = 0.5 | 0.25;

export const isPreviewQuality = (v: unknown): v is PreviewQuality => typeof v === 'string' && (PREVIEW_QUALITIES as readonly string[]).includes(v);

/** Pixels do canvas por pixel do projeto. */
export function previewScale(q: PreviewQuality, playing: boolean, auto: AutoLevel): number {
  if (!playing || q === 'full') return 1;
  if (q === 'half') return 0.5;
  if (q === 'quarter') return 0.25;
  return auto;
}

/** Parada e sem ninguém mexer por este tempo (ms), a prévia refaz o quadro inteiro. */
export const EXACT_AFTER_MS = 220;

/**
 * Parada, enquanto a pessoa mexe (agulha, número, arrasto): a menor escala (1/4, 1/2 ou inteira) que ainda enche a
 * prévia na tela. `shownPx` são os pixels da tela que a largura do quadro ocupa (com o zoom e a escala do monitor).
 * A prévia quase sempre aparece menor que o projeto: desenhar 1080×1920 para mostrar em 375 px era 8 vezes o trabalho
 * a cada passo. A folga de 10% não se vê.
 */
export function quickScale(shownPx: number, projectPx: number): number {
  if (!(shownPx > 0) || !(projectPx > 0)) return 1;
  const need = shownPx / projectPx;
  return need <= 0.275 ? 0.25 : need <= 0.55 ? 0.5 : 1;
}

/** Nome da qualidade em palavras do dia a dia: Máxima (inteira), Média (1/2), Leve (1/4). */
export const scaleLabel = (k: number) => (k >= 1 ? 'máxima' : k >= 0.5 ? 'média' : 'leve');

/** Fração dos quadros que a prévia precisa entregar para contar como lisa. */
export const SMOOTH = 0.9;
/** Abaixo disto (fração dos quadros), o Automático desce de nível. */
export const TOO_SLOW = 0.8;
/** Tempo tocando antes de o Automático julgar (ms): o começo sempre tropeça um pouco. */
export const AUTO_SETTLE_MS = 1500;

/** O Automático desce de 1/2 para 1/4 quando a prévia entrega menos de 80% dos quadros. */
export function nextAutoLevel(level: AutoLevel, fps: number | null, target: number, playingMs: number): AutoLevel {
  if (level === 0.25 || fps === null || playingMs < AUTO_SETTLE_MS) return level;
  return fps < TOO_SLOW * target ? 0.25 : level;
}

/** Cor do medidor: lisa, tropeçando ou travando. */
export function fpsGrade(fps: number, target: number): 'good' | 'ok' | 'bad' {
  if (fps >= SMOOTH * target) return 'good';
  if (fps >= 0.6 * target) return 'ok';
  return 'bad';
}

/**
 * Quadros NOVOS desenhados por segundo, no último segundo. Redesenhar o mesmo
 * quadro (o rAF roda a 60 Hz) não conta; pular quadros baixa a conta.
 */
export class FpsMeter {
  private stamps: number[] = [];
  private lastFrame: number | null = null;
  private startedAt = 0;

  reset(now: number): void {
    this.stamps = [];
    this.lastFrame = null;
    this.startedAt = now;
  }

  /** Um quadro desenhado; `index` é o número do quadro na linha do tempo. */
  frame(now: number, index: number): void {
    if (index === this.lastFrame) return;
    this.lastFrame = index;
    this.stamps.push(now);
    this.trim(now);
  }

  /** Há quanto tempo está medindo (ms). */
  elapsed(now: number): number {
    return now - this.startedAt;
  }

  /** Quadros por segundo; null no primeiro meio segundo (pouca amostra). */
  fps(now: number): number | null {
    this.trim(now);
    const span = Math.min(1000, now - this.startedAt);
    if (span < 500) return null;
    return (this.stamps.length * 1000) / span;
  }

  private trim(now: number): void {
    while (this.stamps.length && now - this.stamps[0] > 1000) this.stamps.shift();
  }
}
