// Vídeos que têm de aparecer no MESMO quadro (o vídeo e o molde que recorta uma camada em cima dele). Tocando, cada
// <video> anda por si: aqui se escolhe, dos últimos quadros que cada um mostrou, os que são do mesmo instante, e quanto
// um tem de acelerar ou frear para alcançar o outro.

/** Os últimos quadros mostrados por um vídeo, do mais antigo para o mais novo, em segundos da LINHA DO TEMPO. */
export interface ShotRow {
  times: readonly number[];
  /** Quanto dura um quadro dele. */
  step: number;
}

/** Folga (s) nas bordas do quadro: os tempos do arquivo e o começo do clipe são arredondados em até 1 ms. */
const SLACK = 1e-3;
/** Quanto vale um quadro certo mais antigo contra um mais novo fora do lugar (s de erro por s de atraso). */
const AGE_COST = 0.15;

/**
 * Qual quadro de cada vídeo desenhar (índices em `times`): os que aparecem juntos num quadro do projeto (`fps`), como na
 * exportação, e os mais novos que der. Sem nenhum conjunto certo há pouco tempo, os que ficam mais perto um do outro (`together` falso).
 */
export function pickTogether(rows: readonly ShotRow[], fps: number): { pick: number[]; together: boolean } {
  const newest = Math.max(...rows.map((r) => r.times.at(-1)!));
  // Arquivo com mais quadros por segundo que o projeto: os do meio também valem.
  const grid = fps * Math.max(1, Math.round(1 / (fps * Math.min(...rows.map((r) => r.step)))));
  let best: number[] = rows.map((r) => r.times.length - 1);
  let bestCost = Infinity;
  let together = false;
  const seen = new Set<number>();
  for (const row of rows) {
    for (const time of row.times) {
      // Os quadros do projeto em que este aparece (o vídeo com menos quadros aparece em vários).
      const from = Math.ceil((time - SLACK) * grid - 1e-6);
      const to = Math.max(from, Math.ceil((time + row.step - SLACK) * grid - 1e-6) - 1);
      for (let n = to; n >= from && n > to - 8; n--) {
        if (seen.has(n)) continue;
        seen.add(n);
        const at = n / grid + SLACK;
        let apart = 0;
        const pick = rows.map(({ times, step }) => {
          let index = 0;
          let off = Infinity;
          times.forEach((s, i) => {
            // Fora do quadro, erra pelo menos um quadro inteiro, mesmo que falte só um milésimo.
            const d = at < s ? s - at + step : at - s < step ? 0 : at - s;
            if (d <= off) (off = d), (index = i);
          });
          apart += off;
          return index;
        });
        const cost = apart + AGE_COST * Math.max(0, newest - at);
        if (cost < bestCost) (bestCost = cost), (best = pick), (together = apart < SLACK);
      }
    }
  }
  return { pick: best, together };
}

/** O intervalo entre quadros mais curto que se considera (s): menos que isso é ruído do tempo do arquivo. */
const MIN_STEP = 1 / 250;

/**
 * Descobre quanto dura um quadro do arquivo pelos quadros vistos. A prévia pode pular quadros: os intervalos vêm em
 * múltiplos (5, 6, 7 quadros), e a diferença entre dois deles também entrega o passo.
 */
export class StepMeter {
  private min = Infinity;
  private last = 0;
  private count = 0;
  add(gap: number): void {
    if (gap < MIN_STEP) return;
    this.min = Math.min(this.min, gap);
    const d = Math.abs(gap - this.last);
    if (this.last && d >= MIN_STEP) this.min = Math.min(this.min, d);
    this.last = gap;
    this.count++;
  }
  /** Antes de ver uns quadros, no máximo 1/60 s. */
  get step(): number {
    return this.count >= 4 ? this.min : Math.min(this.min, 1 / 60);
  }
}

/** Abaixo disto (s) os dois já mostram o mesmo quadro: volta à velocidade normal. */
const LOCKED = 0.003;

/**
 * A velocidade para um vídeo sem som alcançar o outro: `diff` = quanto falta (s do arquivo dele; negativo: está na
 * frente), `dt` = s desde o último ajuste. Fecha a diferença em uns 0,2 s, sem passar do ponto numa prévia lenta.
 */
export function catchUpRate(base: number, diff: number, dt: number): number {
  const k = Math.max(1, base);
  if (Math.abs(diff) < LOCKED * k) return base;
  return base * (1 + Math.max(-0.6, Math.min(0.6, diff / k / Math.max(0.1, 2 * dt))));
}

/**
 * O acerto fino entre dois vídeos: com o mesmo currentTime, um elemento pode mostrar sempre o quadro vizinho. Junta aos
 * poucos quanto (`by`, s) o quadro dele aparece adiantado, para descontar do lugar pedido.
 */
export class Trim {
  private turn = 0;
  constructor(public by = 0) {}
  /** `slip`: quanto os quadros mostrados estão separados agora; `turn`: a olhada (cada uma conta uma vez). */
  add(slip: number, turn: number): void {
    if (turn === this.turn) return;
    this.turn = turn;
    // Longe ainda, quem corrige é a velocidade; aqui só o que sobra depois dela.
    if (Math.abs(slip) < 0.04) this.by = Math.max(-0.03, Math.min(0.03, this.by + 0.15 * slip));
  }
}
