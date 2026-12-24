// Conferir o "Atrás da pessoa" quadro a quadro: onde a letra (de trás) encontra o cabelo ou o rosto, acha os dois
// erros que a pessoa vê:
//   - vão: a máscara da pessoa cobre fundo (céu, árvores, parede) e a letra some antes de chegar no cabelo — aparece o
//     fundo entre a letra e a pessoa;
//   - invasão: a letra (ou o contorno dela) passa por cima do cabelo, da testa ou do rosto.
// E, entre um quadro e o seguinte, o salto: a borda que pula ou treme mais do que o resto do trecho.
//
// Como: em cada quadro, o vídeo sozinho, a máscara da pessoa (como as camadas de trás a usam: com o degradê e os
// ajustes da borda) e a tinta da letra (sem o recorte) chegam já desenhados no mesmo pedaço do quadro. Perto da borda
// da máscara e só onde há letra, cada pixel do vídeo é comparado com as cores de dentro da pessoa e as do fundo ali
// perto (amostradas um pouco para dentro e para fora da borda, na vizinhança): o pixel coberto que parece fundo é vão;
// o pixel com letra por cima que parece pessoa é invasão. Manchas muito pequenas e as que não encostam na borda saem.
//
// É uma conferência por cor: cabelo e fundo da mesma cor confundem, e o resultado é um aviso para a pessoa (e a IA)
// olharem aquele quadro, não uma prova. Puro (sem DOM).

export interface EdgeCheckInput {
  w: number;
  h: number;
  /** O vídeo sozinho (RGBA). */
  video: ArrayLike<number>;
  /** A máscara da pessoa: o alfa (RGBA; só o canal 4 conta). */
  person: ArrayLike<number>;
  /** A letra sem o recorte: o alfa (RGBA). */
  ink: ArrayLike<number>;
  /**
   * Recorte automático: a pessoa como a IA achou, sem os ajustes da borda (o alfa, RGBA). No meio-termo dela (o fio
   * solto, onde cabelo e fundo dividem o mesmo pixel) a cor não decide nada: não conta. No resto, vale o que a IA viu,
   * a não ser que a cor diga claramente o contrário.
   */
  raw?: ArrayLike<number>;
}

export type EdgeIssueKind = 'vao' | 'invasao';

export interface EdgeBlob {
  kind: EdgeIssueKind;
  /** Caixa da mancha (px do pedaço analisado). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Pixels da mancha. */
  px: number;
  /** Os pixels (índice y·w + x no pedaço analisado), para desenhar por cima da prévia. */
  pix: number[];
}

export interface EdgeCheckFrame {
  blobs: EdgeBlob[];
  /** Pixels de vão e de invasão no quadro (só as manchas que contam). */
  gaps: number;
  over: number;
  /** Quanto da borda (px de letra perto dela) foi conferido: 0 = a letra não encosta na pessoa neste quadro. */
  edge: number;
}

/** Até onde (px) da borda da máscara um pixel é conferido (um vão largo de árvore entre a letra e o cabelo cabe). */
const NEAR = 10;
/** Onde ficam as amostras de cor (px da borda): fundo de 4 a 14 para fora, pessoa de 8 a 18 para dentro. */
const BG_FROM = 4;
const BG_TO = 14;
const PERSON_FROM = 8;
const PERSON_TO = 18;
/** Lado das casas de vizinhança das amostras (px). */
const CELL = 24;
const SAMPLES_PER_CELL = 40;
/** Folga de cor (RGB) para um pixel contar como do outro lado. */
const MARGIN = 14;
/** Entre estes valores do recorte da IA (0 a 255) o pixel é meio cabelo, meio fundo. */
const RAW_LOW = 40;
const RAW_HIGH = 243;
/** Mancha menor que isso (px) não conta: não se vê no vídeo. */
export const MIN_BLOB = 5;
/** Mancha que não passa disso (px, distância de chanfro) da borda é o serrilhado de 1 px, não vão nem invasão. */
export const TOLERANCE = 1.5;

/** Distância (aprox. euclidiana, chanfro 3-4) de cada pixel até o pixel mais perto com `inside[i]` falso, até `max`. */
function chamfer(inside: Uint8Array, w: number, h: number, max: number): Float32Array {
  const INF = 1e9;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = inside[i] ? INF : 0;
  const lim = max * 3 + 4;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!d[i]) continue;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 3);
      if (y > 0) {
        v = Math.min(v, d[i - w] + 3);
        if (x > 0) v = Math.min(v, d[i - w - 1] + 4);
        if (x < w - 1) v = Math.min(v, d[i - w + 1] + 4);
      }
      d[i] = Math.min(v, lim);
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!d[i]) continue;
      let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + 3);
      if (y < h - 1) {
        v = Math.min(v, d[i + w] + 3);
        if (x < w - 1) v = Math.min(v, d[i + w + 1] + 4);
        if (x > 0) v = Math.min(v, d[i + w - 1] + 4);
      }
      d[i] = v;
    }
  for (let i = 0; i < d.length; i++) d[i] /= 3;
  return d;
}

/**
 * De que lado cada pixel parece estar pela cor (1 = pessoa, 2 = fundo, 0 = não dá para dizer), comparando com as
 * amostras de dentro da pessoa e do fundo na vizinhança dele. `inP`, `dIn` e `dOut` dizem onde pegar as amostras.
 */
function sideByColor(video: ArrayLike<number>, w: number, h: number, inP: Uint8Array, dIn: Float32Array, dOut: Float32Array): (x: number, y: number) => 0 | 1 | 2 {
  // Amostras de cor por casa: pessoa e fundo.
  const cols = Math.ceil(w / CELL);
  const rows = Math.ceil(h / CELL);
  const person: number[][] = Array.from({ length: cols * rows }, () => []);
  const bg: number[][] = Array.from({ length: cols * rows }, () => []);
  // Passo fixo pelos pixels (uma grade), sem sorteio: o mesmo quadro dá sempre o mesmo resultado.
  for (let y = 1; y < h; y += 3)
    for (let x = y % 2; x < w; x += 3) {
      const i = y * w + x;
      const cell = Math.floor(y / CELL) * cols + Math.floor(x / CELL);
      const v = video;
      const list = inP[i] ? (dIn[i] >= PERSON_FROM && dIn[i] <= PERSON_TO ? person[cell] : null) : dOut[i] >= BG_FROM && dOut[i] <= BG_TO ? bg[cell] : null;
      if (list && list.length < SAMPLES_PER_CELL * 3) list.push(v[i * 4], v[i * 4 + 1], v[i * 4 + 2]);
    }
  // As amostras da vizinhança (a casa e as oito em volta).
  const near = (list: number[][], cx: number, cy: number): number[] => {
    const out: number[] = [];
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
        const l = list[y * cols + x];
        for (let k = 0; k < l.length; k++) out.push(l[k]);
      }
    return out;
  };
  const cache = new Map<number, { p: number[]; b: number[] }>();
  /**
   * Distância de cor até a amostra que fica no 1º quinto das mais perto: umas poucas amostras do outro lado (um fio de
   * cabelo no fundo, o fundo que entrou na máscara) não bastam para o pixel parecer daquele lado.
   */
  const scratch = new Float32Array(SAMPLES_PER_CELL * 9);
  const dist = (s: number[], r: number, g: number, b: number): number => {
    const m = s.length / 3;
    if (!m) return Infinity;
    for (let k = 0; k < m; k++) scratch[k] = (s[k * 3] - r) ** 2 + (s[k * 3 + 1] - g) ** 2 + (s[k * 3 + 2] - b) ** 2;
    const arr = scratch.subarray(0, m).sort();
    return Math.sqrt(arr[Math.min(m - 1, Math.max(2, Math.ceil(m * 0.2) - 1))]);
  };
  return (x, y) => {
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    const cell = cy * cols + cx;
    let s = cache.get(cell);
    if (!s) {
      s = { p: near(person, cx, cy), b: near(bg, cx, cy) };
      cache.set(cell, s);
    }
    if (s.p.length < 9 || s.b.length < 9) return 0;
    const i = (y * w + x) * 4;
    const dp = dist(s.p, video[i], video[i + 1], video[i + 2]);
    const db = dist(s.b, video[i], video[i + 1], video[i + 2]);
    return db + MARGIN < dp ? 2 : dp + MARGIN < db ? 1 : 0;
  };
}

/** De que lado o pixel está: pela cor e, no recorte automático, pelo que a IA viu (`raw`). */
function withRaw(byColor: (x: number, y: number) => 0 | 1 | 2, raw: ArrayLike<number> | undefined, w: number): (x: number, y: number) => 0 | 1 | 2 {
  if (!raw) return byColor;
  return (x, y) => {
    const a = raw[(y * w + x) * 4 + 3];
    if (a > RAW_LOW && a < RAW_HIGH) return 0;
    return byColor(x, y) || (a >= RAW_HIGH ? 1 : 2);
  };
}

/** Confere um quadro (o vídeo, a máscara da pessoa e a letra no mesmo pedaço). */
export function checkEdgeFrame(f: EdgeCheckInput): EdgeCheckFrame {
  const { w, h } = f;
  const N = w * h;
  const inP = new Uint8Array(N);
  const outP = new Uint8Array(N);
  const ink = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const a = f.person[i * 4 + 3];
    inP[i] = a >= 128 ? 1 : 0;
    outP[i] = a >= 128 ? 0 : 1;
    ink[i] = f.ink[i * 4 + 3] >= 128 ? 1 : 0;
  }
  // Distância até a borda: dentro (para os pixels cobertos) e fora (para os descobertos).
  const dIn = chamfer(inP, w, h, PERSON_TO + 2);
  const dOut = chamfer(outP, w, h, BG_TO + 2);
  const sideOf = withRaw(sideByColor(f.video, w, h, inP, dIn, dOut), f.raw, w);
  // 0 = nada, 1 = vão, 2 = invasão.
  const mark = new Uint8Array(N);
  let edge = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!ink[i]) continue;
      const covered = inP[i] === 1;
      const d = covered ? dIn[i] : dOut[i];
      if (d > NEAR) continue;
      edge++;
      const side = sideOf(x, y);
      if (covered && side === 2) mark[i] = 1;
      else if (!covered && side === 1) mark[i] = 2;
    }
  // Manchas (vizinhos de 8 lados): ficam as que têm tamanho e encostam na borda da máscara.
  const blobs: EdgeBlob[] = [];
  const done = new Uint8Array(N);
  const stack: number[] = [];
  let gaps = 0;
  let over = 0;
  for (let i0 = 0; i0 < N; i0++) {
    if (!mark[i0] || done[i0]) continue;
    const kind = mark[i0];
    const pix: number[] = [];
    let touches = false;
    let deep = 0;
    stack.push(i0);
    done[i0] = 1;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    while (stack.length) {
      const i = stack.pop()!;
      pix.push(i);
      const x = i % w;
      const y = (i - x) / w;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      const d = kind === 1 ? dIn[i] : dOut[i];
      if (d <= 1.5) touches = true;
      if (d > deep) deep = d;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (mark[j] === kind && !done[j]) {
            done[j] = 1;
            stack.push(j);
          }
        }
    }
    // Só a primeira fileira de pixels (até TOLERANCE px da borda) é o serrilhado/meio pixel da borda: não conta.
    if (pix.length < MIN_BLOB || !touches || deep <= TOLERANCE) continue;
    if (kind === 1) gaps += pix.length;
    else over += pix.length;
    blobs.push({ kind: kind === 1 ? 'vao' : 'invasao', x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, px: pix.length, pix });
  }
  blobs.sort((a, b) => b.px - a.px);
  return { blobs, gaps, over, edge };
}

/**
 * Para comparar várias bordas no mesmo quadro: de que lado cada pixel com letra perto da borda de agora parece estar.
 * A cor é medida uma vez só, em volta da borda de agora. (Medindo de novo em cada borda testada, uma empurrada para
 * bem dentro da pessoa pegaria a própria pessoa como "fundo" e pareceria certa.)
 */
export function edgeTruth(f: EdgeCheckInput, reach: number): Uint8Array {
  const { w, h } = f;
  const N = w * h;
  const inP = new Uint8Array(N);
  const outP = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    inP[i] = f.person[i * 4 + 3] >= 128 ? 1 : 0;
    outP[i] = 1 - inP[i];
  }
  const far = Math.max(PERSON_TO, BG_TO, reach) + 2;
  const dIn = chamfer(inP, w, h, far);
  const dOut = chamfer(outP, w, h, far);
  const sideOf = withRaw(sideByColor(f.video, w, h, inP, dIn, dOut), f.raw, w);
  const out = new Uint8Array(N);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (f.ink[i * 4 + 3] >= 128 && (inP[i] ? dIn[i] : dOut[i]) <= reach) out[i] = sideOf(x, y);
    }
  return out;
}

/** Quantos px de vão e de letra sobre a pessoa a borda `person` deixa, por `truth` (sem contar o serrilhado da borda). */
export function edgeMiss(truth: Uint8Array, person: ArrayLike<number>, w: number, h: number): { gaps: number; over: number } {
  const N = w * h;
  const inP = new Uint8Array(N);
  const outP = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    inP[i] = person[i * 4 + 3] >= 128 ? 1 : 0;
    outP[i] = 1 - inP[i];
  }
  const dIn = chamfer(inP, w, h, 3);
  const dOut = chamfer(outP, w, h, 3);
  let gaps = 0;
  let over = 0;
  for (let i = 0; i < N; i++) {
    if (truth[i] === 2 && inP[i] && dIn[i] > TOLERANCE) gaps++;
    else if (truth[i] === 1 && !inP[i] && dOut[i] > TOLERANCE) over++;
  }
  return { gaps, over };
}

/**
 * Um ponto em cima da mancha, o mais perto do meio dela. O meio da caixa não serve: numa mancha em volta de um canto
 * (ou da pessoa inteira) ele cai dentro da pessoa, longe da borda.
 */
export function blobPoint(pix: readonly number[], w: number): { x: number; y: number } {
  let sx = 0;
  let sy = 0;
  for (const i of pix) {
    sx += i % w;
    sy += Math.floor(i / w);
  }
  const mx = sx / Math.max(1, pix.length);
  const my = sy / Math.max(1, pix.length);
  let best = { x: mx, y: my };
  let d = Infinity;
  for (const i of pix) {
    const x = i % w;
    const y = Math.floor(i / w);
    const e = (x - mx) ** 2 + (y - my) ** 2;
    if (e < d) {
      d = e;
      best = { x, y };
    }
  }
  return best;
}

/**
 * Quanto a borda da máscara andou (px, em média) de um quadro para o outro, só onde há letra: os pixels que mudaram de
 * lado divididos pelo tamanho da borda ali. null: a letra não encosta na borda.
 */
export function edgeShift(prev: ArrayLike<number>, cur: ArrayLike<number>, ink: ArrayLike<number>, w: number, h: number): number | null {
  let changed = 0;
  let border = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (ink[i * 4 + 3] < 128) continue;
      const a = cur[i * 4 + 3] >= 128;
      if ((prev[i * 4 + 3] >= 128) !== a) changed++;
      // Borda: um vizinho do outro lado.
      if (x + 1 < w && cur[(i + 1) * 4 + 3] >= 128 !== a) border++;
      else if (y + 1 < h && cur[(i + w) * 4 + 3] >= 128 !== a) border++;
    }
  return border >= 6 ? changed / border : null;
}

/** Os quadros em que a borda pulou: andou mais que `minPx` e mais que três vezes o típico dos vizinhos. */
export function jumpFrames(shifts: (number | null)[], minPx = 1.5): boolean[] {
  return shifts.map((s, k) => {
    if (s === null || s < minPx) return false;
    const around: number[] = [];
    for (let j = Math.max(0, k - 6); j <= Math.min(shifts.length - 1, k + 6); j++) if (j !== k && shifts[j] !== null) around.push(shifts[j]!);
    if (!around.length) return false;
    around.sort((a, b) => a - b);
    const typical = around[Math.floor(around.length / 2)];
    return s > 3 * Math.max(0.3, typical);
  });
}
