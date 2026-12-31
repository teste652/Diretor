// Vídeos que têm de aparecer no MESMO quadro (o vídeo e o molde que recorta uma camada em cima dele). Tocando, cada
// <video> anda por si: aqui se escolhe, dos últimos quadros que cada um mostrou, os que são do mesmo instante, e quanto
// um tem de acelerar ou frear para alcançar o outro. E que quadro do PROJETO vai junto com o quadro que o vídeo mostra.
import { SHOWN_SLACK } from '../core/time';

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

/** O mesmo, a partir do tempo de cada quadro visto (de vários elementos do mesmo arquivo: só conta o que anda para a frente). */
export class Pace {
  private meter = new StepMeter();
  private last = NaN;
  see(time: number): void {
    const gap = time - this.last;
    if (Math.abs(gap) < 1e-4) return;
    if (gap > 0 && gap < 0.5) this.meter.add(gap);
    this.last = time;
  }
  get step(): number {
    return this.meter.step;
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

/** Até quanto (s) o vídeo pode estar longe do relógio da prévia: passando de 0,3 s ele já é levado ao lugar certo. */
const FARTHEST = 0.5;

/**
 * Os quadros do projeto (o primeiro e o último, contados em `fps`) em que a exportação mostra o quadro do arquivo que
 * começa em `shot` e dura `step` (s do arquivo). `source(t)`: o ponto do arquivo pedido no instante `t` da linha do
 * tempo (com velocidade, curva e rampa). `near`: o relógio da prévia, de onde a procura começa. Num acelerado que pula
 * esse quadro do arquivo, o quadro do projeto mais perto dele.
 */
export function framesShowing(shot: number, step: number, source: (t: number) => number, near: number, fps: number): [number, number] {
  /** Negativo: neste quadro do projeto o arquivo ainda está antes; positivo: já passou; 0: é este. */
  const side = (n: number): number => {
    const src = source(n / fps) + SHOWN_SLACK;
    return src < shot ? -1 : src >= shot + step ? 1 : 0;
  };
  const far = Math.ceil(FARTHEST * fps);
  const from = Math.max(0, Math.floor(near * fps + 1e-6));
  let n = from;
  let at = side(n);
  if (at) {
    const dir = -at;
    while (at === -dir && Math.abs(n - from) < far && n + dir >= 0) at = side((n += dir));
    // Passou por cima sem achar: entre os dois vizinhos, o que chega mais perto.
    if (at) {
      const off = (k: number) => Math.abs(source(k / fps) - shot);
      const best = at === dir && off(n - dir) < off(n) ? n - dir : n;
      return [best, best];
    }
  }
  let lo = n;
  let hi = n;
  while (lo > 0 && n - lo < far && side(lo - 1) === 0) lo--;
  while (hi - n < far && side(hi + 1) === 0) hi++;
  return [lo, hi];
}

/** Quanto do erro de fase é corrigido a cada desenho: adiantando mais que atrasando, para não ficar preso na beirada. */
const PULL_ON = 0.06;
const PULL_BACK = 0.03;

/**
 * Que quadro do projeto a prévia tocando desenha. A exportação só tem quadros inteiros, e cada um leva um quadro certo do
 * vídeo: desenhar pelo relógio, com o vídeo uns quadros antes ou depois dele, tirava do lugar o que foi animado para
 * acompanhar a imagem. Aqui o relógio vale dentro do que o vídeo mostra (`span`). O atraso do vídeo fica lembrado
 * (`off`), para o que se mexe por cima de um vídeo de 30 continuar andando a 60.
 */
export class FrameClock {
  private off = 0;
  /** `span`: os quadros do projeto que combinam com o quadro do vídeo (null: nenhum vídeo andando). */
  at(clock: number, span: readonly [number, number] | null, fps: number): number {
    let x = (clock + this.off) * fps;
    // Sem vídeo andando, o atraso que era dele sai em quadros inteiros (sobra só o acerto de fase, até meio quadro).
    if (!span) x -= Math.abs(this.off * fps) > 0.75 ? Math.round(this.off * fps) : 0;
    else if (x < span[0]) x = span[0];
    else if (x >= span[1] + 1) x = span[1] + 0.999;
    const n = Math.max(0, Math.floor(x + 1e-6));
    // Puxa aos poucos para o meio do quadro: na beirada, um tremor do relógio repetia um quadro e pulava o seguinte.
    const pull = n + 0.5 - x;
    this.off = (x + pull * (pull > 0 ? PULL_ON : PULL_BACK)) / fps - clock;
    return n;
  }
  reset(): void {
    this.off = 0;
  }
}
