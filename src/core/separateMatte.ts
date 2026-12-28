// Separar do fundo: a conta que transforma o mapa grosseiro da IA (um quadrado de uns 256 a 1024 px) numa borda fina, no
// tamanho da foto. Três passos, só com a cor da própria foto:
//   1. o filtro guiado leva a borda do mapa para cima da borda que a foto tem;
//   2. a cor do fundo e a do objeto perto de cada ponto dizem quanto dele é cada uma (e abre os vãos entre os ferros);
//   3. a cor do fundo sai do fio meio transparente, e o buraco atrás do objeto se enche com as cores em volta.
// Sem IA e sem Electron: roda no processo do recorte e nos testes.

import type { SeparateStroke } from './separateSpec';

/** Média de cada ponto com os vizinhos até `r` px (janela quadrada), por somas corridas. */
export function boxMean(src: Float32Array, w: number, h: number, r: number, out = new Float32Array(w * h)): Float32Array {
  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let sum = 0;
    for (let x = 0; x < Math.min(r, w); x++) sum += src[o + x];
    for (let x = 0; x < w; x++) {
      if (x + r < w) sum += src[o + x + r];
      if (x - r - 1 >= 0) sum -= src[o + x - r - 1];
      tmp[o + x] = sum / (Math.min(w - 1, x + r) - Math.max(0, x - r) + 1);
    }
  }
  const col = new Float64Array(w);
  for (let y = 0; y < Math.min(r, h); y++) for (let x = 0; x < w; x++) col[x] += tmp[y * w + x];
  for (let y = 0; y < h; y++) {
    const add = y + r < h ? (y + r) * w : -1;
    const sub = y - r - 1 >= 0 ? (y - r - 1) * w : -1;
    const n = Math.min(h - 1, y + r) - Math.max(0, y - r) + 1;
    for (let x = 0; x < w; x++) {
      if (add >= 0) col[x] += tmp[add + x];
      if (sub >= 0) col[x] -= tmp[sub + x];
      out[y * w + x] = col[x] / n;
    }
  }
  return out;
}

/** Filtro guiado pela cor (He, Sun e Tang, 2010): `p` ganha as bordas da foto `rgb` (0 a 1, planos seguidos). */
export function guidedColor(rgb: Float32Array, p: Float32Array, w: number, h: number, r: number, eps: number): Float32Array {
  const n = w * h;
  const ch = [0, 1, 2].map((k) => rgb.subarray(k * n, (k + 1) * n));
  const mean = ch.map((c) => boxMean(c, w, h, r));
  const mp = boxMean(p, w, h, r);
  const t = new Float32Array(n);
  const prod = (a: Float32Array, b: Float32Array, ma: Float32Array, mb: Float32Array) => {
    for (let i = 0; i < n; i++) t[i] = a[i] * b[i];
    const m = boxMean(t, w, h, r);
    for (let i = 0; i < n; i++) m[i] -= ma[i] * mb[i];
    return m;
  };
  const cp = [0, 1, 2].map((k) => prod(ch[k], p, mean[k], mp));
  const [rr, rg, rb, gg, gb, bb] = [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]].map(([a, b]) => prod(ch[a], ch[b], mean[a], mean[b]));
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const [a11, a12, a13, a22, a23, a33] = [rr[i] + eps, rg[i], rb[i], gg[i] + eps, gb[i], bb[i] + eps];
    const c11 = a22 * a33 - a23 * a23;
    const c12 = a13 * a23 - a12 * a33;
    const c13 = a12 * a23 - a13 * a22;
    const det = a11 * c11 + a12 * c12 + a13 * c13;
    const c22 = a11 * a33 - a13 * a13;
    const c23 = a12 * a13 - a11 * a23;
    const c33 = a11 * a22 - a12 * a12;
    const [x, y, z] = [cp[0][i], cp[1][i], cp[2][i]];
    const k = det > 1e-18 ? 1 / det : 0;
    const ar = (c11 * x + c12 * y + c13 * z) * k;
    const ag = (c12 * x + c22 * y + c23 * z) * k;
    const ab = (c13 * x + c23 * y + c33 * z) * k;
    b[i] = mp[i] - ar * mean[0][i] - ag * mean[1][i] - ab * mean[2][i];
    cp[0][i] = ar;
    cp[1][i] = ag;
    cp[2][i] = ab;
  }
  const out = boxMean(b, w, h, r);
  for (let k = 0; k < 3; k++) {
    const a = boxMean(cp[k], w, h, r);
    for (let i = 0; i < n; i++) out[i] += a[i] * ch[k][i];
  }
  for (let i = 0; i < n; i++) out[i] = Math.min(1, Math.max(0, out[i]));
  return out;
}

/**
 * Enche o que falta com as cores mais perto: a foto vai encolhendo só com os pontos que valem (`weight`), e volta
 * crescendo para tapar os buracos. Um céu continua com o degradê dele.
 */
export function fillFrom(rgb: Float32Array, weight: Float32Array, w: number, h: number): Float32Array {
  interface Level { w: number; h: number; c: Float32Array; a: Float32Array }
  const n = w * h;
  const first: Level = { w, h, c: new Float32Array(n * 3), a: Float32Array.from(weight) };
  for (let k = 0; k < 3; k++) for (let i = 0; i < n; i++) first.c[k * n + i] = rgb[k * n + i] * weight[i];
  const levels = [first];
  while (levels[levels.length - 1].w > 1 || levels[levels.length - 1].h > 1) {
    const p = levels[levels.length - 1];
    const q: Level = { w: Math.ceil(p.w / 2), h: Math.ceil(p.h / 2), c: new Float32Array(0), a: new Float32Array(0) };
    const [pn, qn] = [p.w * p.h, q.w * q.h];
    q.c = new Float32Array(qn * 3);
    q.a = new Float32Array(qn);
    for (let y = 0; y < p.h; y++)
      for (let x = 0; x < p.w; x++) {
        const [i, j] = [y * p.w + x, (y >> 1) * q.w + (x >> 1)];
        q.a[j] += p.a[i];
        for (let k = 0; k < 3; k++) q.c[k * qn + j] += p.c[k * pn + i];
      }
    // Guarda a soma já no máximo de 1: um ponto cheio não puxa mais que o vizinho cheio.
    for (let j = 0; j < qn; j++)
      if (q.a[j] > 1) {
        for (let k = 0; k < 3; k++) q.c[k * qn + j] /= q.a[j];
        q.a[j] = 1;
      }
    levels.push(q);
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const [p, q] = [levels[l], levels[l + 1]];
    const [pn, qn] = [p.w * p.h, q.w * q.h];
    for (let y = 0; y < p.h; y++) {
      const fy = Math.min(q.h - 1, Math.max(0, (y - 0.5) / 2));
      const y0 = Math.floor(fy);
      const y1 = Math.min(q.h - 1, y0 + 1);
      const ty = fy - y0;
      for (let x = 0; x < p.w; x++) {
        const i = y * p.w + x;
        const miss = 1 - p.a[i];
        if (miss <= 0) continue;
        const fx = Math.min(q.w - 1, Math.max(0, (x - 0.5) / 2));
        const x0 = Math.floor(fx);
        const x1 = Math.min(q.w - 1, x0 + 1);
        const tx = fx - x0;
        for (let k = 0; k < 3; k++) {
          const c = q.c;
          const o = k * qn;
          p.c[k * pn + i] += miss * ((c[o + y0 * q.w + x0] * (1 - tx) + c[o + y0 * q.w + x1] * tx) * (1 - ty) + (c[o + y1 * q.w + x0] * (1 - tx) + c[o + y1 * q.w + x1] * tx) * ty);
        }
        p.a[i] = 1;
      }
    }
  }
  return first.c;
}

/** Distância (em px, pela conta de 3-4) de cada ponto até o mais perto em que `on` vale. */
export function distanceTo(on: (i: number) => boolean, w: number, h: number): Float32Array {
  const d = new Float32Array(w * h);
  const far = 1e6;
  const near = (i: number, j: number, k: number) => {
    if (d[j] + k < d[i]) d[i] = d[j] + k;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      d[i] = on(i) ? 0 : far;
      if (x) near(i, i - 1, 3);
      if (y) near(i, i - w, 3);
      if (x && y) near(i, i - w - 1, 4);
      if (y && x < w - 1) near(i, i - w + 1, 4);
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (x < w - 1) near(i, i + 1, 3);
      if (y < h - 1) near(i, i + w, 3);
      if (x < w - 1 && y < h - 1) near(i, i + w + 1, 4);
      if (x && y < h - 1) near(i, i + w - 1, 4);
    }
  for (let i = 0; i < d.length; i++) d[i] /= 3;
  return d;
}

/** Tira as ilhas pequenas dos dois lados: uma mancha solta no fundo e um furo perdido no meio do objeto. */
export function dropSpecks(mask: Float32Array, w: number, h: number, least: number): Float32Array {
  const n = w * h;
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (seen[s]) continue;
    const v = mask[s];
    let [head, tail] = [0, 0];
    queue[tail++] = s;
    seen[s] = 1;
    const push = (j: number) => {
      if (!seen[j] && mask[j] === v) {
        seen[j] = 1;
        queue[tail++] = j;
      }
    };
    while (head < tail) {
      const i = queue[head++];
      const x = i % w;
      if (x) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (i >= w) push(i - w);
      if (i < n - w) push(i + w);
    }
    if (tail < least) for (let k = 0; k < tail; k++) mask[queue[k]] = 1 - v;
  }
  return mask;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * O recorte fino: `prob` é o mapa da IA já no tamanho da foto (0 fundo, 1 objeto) e `band` até onde ele pode errar a
 * borda (px). Onde o fundo é liso perto dali (céu, parede), a cor decide; onde não é, vale o filtro guiado.
 */
export function refineMatte(rgb: Float32Array, prob: Float32Array, w: number, h: number, band: number, holes = true): Float32Array {
  const n = w * h;
  const hard = dropSpecks(Float32Array.from(prob, (v) => (v > 0.5 ? 1 : 0)), w, h, Math.round(n * 4e-4));
  const guided = guidedColor(rgb, hard, w, h, Math.max(2, Math.round(band * 0.75)), 1e-4);
  const toBack = distanceTo((i) => hard[i] === 0, w, h);
  const toFront = distanceTo((i) => hard[i] === 1, w, h);
  const sureBack = Float32Array.from(toFront, (d) => (d > band ? 1 : 0));
  const sureFront = Float32Array.from(toBack, (d) => (d > band ? 1 : 0));
  const back = fillFrom(rgb, sureBack, w, h);
  const front = fillFrom(rgb, sureFront, w, h);
  // A cor do objeto é a do pedaço em volta, não a do próprio ponto: senão um vão com o céu dentro parece objeto.
  for (let k = 0; k < 3; k++) front.set(boxMean(front.subarray(k * n, (k + 1) * n), w, h, band), k * n);
  // Quanto a cor do fundo varia ali perto (num céu, quase nada).
  const wide = Math.max(4, Math.round(band * 1.5));
  const seen = boxMean(sureBack, w, h, wide);
  const rough = new Float32Array(n);
  for (let k = 0; k < 3; k++) {
    const c = rgb.subarray(k * n, (k + 1) * n);
    const t = new Float32Array(n);
    for (let i = 0; i < n; i++) t[i] = c[i] * sureBack[i];
    const m = boxMean(t, w, h, wide);
    for (let i = 0; i < n; i++) t[i] = c[i] * c[i] * sureBack[i];
    const q = boxMean(t, w, h, wide);
    for (let i = 0; i < n; i++) if (seen[i] > 1e-3) rough[i] += Math.max(0, q[i] / seen[i] - (m[i] / seen[i]) ** 2);
  }
  const known = Float32Array.from(seen, (v) => (v > 1e-3 ? 1 : 0));
  const spread = fillFrom(Float32Array.from({ length: n * 3 }, (_, i) => (i < n ? Math.sqrt(rough[i]) : 0)), known, w, h).subarray(0, n);
  const reach = band * 6;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (toFront[i] > band) continue;
    const deep = toBack[i] > band;
    if (deep && (!holes || toBack[i] > reach)) {
      out[i] = 1;
      continue;
    }
    let d = 0;
    let sep = 0;
    // A diferença só de cor (vermelho contra azul), sem o claro e o escuro: o branco quente de uma parede não é céu.
    const hue = Math.abs(rgb[i] - back[i] - (rgb[2 * n + i] - back[2 * n + i]));
    for (let k = 0; k < 3; k++) {
      const o = k * n + i;
      d += (rgb[o] - back[o]) ** 2;
      sep += (front[o] - back[o]) ** 2;
    }
    d = Math.sqrt(d);
    sep = Math.sqrt(sep);
    const noise = 0.02 + spread[i] * 2;
    const trust = clamp01((sep - noise * 2) / 0.12) * clamp01((0.09 - spread[i]) / 0.04);
    const byColor = clamp01((d - noise) / Math.max(0.03, sep * 0.55 - noise));
    if (deep) {
      // Lá dentro só abre um vão da cor do fundo (o céu entre os ferros de uma torre), com o fundo bem liso ali
      // perto e de cor bem diferente da dele: uma cúpula branca contra uma nuvem não se fura.
      const open = trust * clamp01((reach - toBack[i]) / (band * 2)) * clamp01((0.045 - spread[i]) / 0.02) * clamp01((sep - 0.34) / 0.1) * clamp01((0.42 - d / Math.max(0.01, sep)) / 0.2) * clamp01((0.15 - hue) / 0.06);
      out[i] = 1 - open;
    } else out[i] = byColor * trust + guided[i] * (1 - trust);
  }
  return out;
}

/** O mapa da IA (0 a 1, `mw`×`mh`) esticado até o tamanho da foto. */
export function stretchMap(map: Float32Array, mw: number, mh: number, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(mh - 1, Math.max(0, ((y + 0.5) * mh) / h - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(mh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(mw - 1, Math.max(0, ((x + 0.5) * mw) / w - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(mw - 1, x0 + 1);
      const tx = fx - x0;
      out[y * w + x] = (map[y0 * mw + x0] * (1 - tx) + map[y0 * mw + x1] * tx) * (1 - ty) + (map[y1 * mw + x0] * (1 - tx) + map[y1 * mw + x1] * tx) * ty;
    }
  }
  return out;
}

/** O pincel: dentro do traço vale o que a pessoa disse. */
export function paintStrokes(alpha: Float32Array, w: number, h: number, strokes: readonly SeparateStroke[]): void {
  for (const s of strokes) {
    const r = Math.max(1, s.size * w);
    const pts = s.points.map(([x, y]) => [x * w, y * h]);
    const v = s.object ? 1 : 0;
    for (let k = 0; k < pts.length; k++) {
      const [ax, ay] = pts[Math.max(0, k - 1)];
      const [bx, by] = pts[k];
      const [dx, dy] = [bx - ax, by - ay];
      const len = dx * dx + dy * dy;
      for (let y = Math.max(0, Math.floor(Math.min(ay, by) - r)); y <= Math.min(h - 1, Math.ceil(Math.max(ay, by) + r)); y++)
        for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - r)); x <= Math.min(w - 1, Math.ceil(Math.max(ax, bx) + r)); x++) {
          const t = len ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
          const near = Math.hypot(x - ax - dx * t, y - ay - dy * t);
          const k2 = clamp01(r - near + 0.5);
          if (k2 > 0) alpha[y * w + x] += (v - alpha[y * w + x]) * k2;
        }
    }
  }
}

/** A borda como a pessoa pediu: cresce (+) ou encolhe (−) `grow` px e amacia `soft` px. */
export function tuneEdge(alpha: Float32Array, w: number, h: number, grow: number, soft: number): Float32Array {
  let a = alpha;
  if (grow) {
    const d = distanceTo((i) => (grow > 0 ? a[i] >= 0.5 : a[i] < 0.5), w, h);
    const g = Math.abs(grow);
    a = a.map((v, i) => (grow > 0 ? Math.max(v, clamp01(g + 1 - d[i])) : Math.min(v, 1 - clamp01(g + 1 - d[i]))));
  }
  // Duas médias seguidas já fazem uma rampa lisa.
  if (soft > 0) a = boxMean(boxMean(a, w, h, Math.max(1, Math.round(soft / 2))), w, h, Math.max(1, Math.round(soft / 2)));
  return a;
}

/** A foto em planos seguidos de 0 a 1. */
export function toPlanes(rgb: Uint8Array, n: number): Float32Array {
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) out[k * n + i] = rgb[i * 3 + k] / 255;
  return out;
}

const byte = (v: number) => (v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255));

/** O objeto com o fundo transparente. `clean`: a cor do fundo sai dos pontos meio transparentes da borda. */
export function cutObject(rgb: Uint8Array, alpha: Float32Array, w: number, h: number, clean: boolean): Uint8Array {
  const n = w * h;
  const out = new Uint8Array(n * 4);
  let near: Float32Array | null = null;
  let back: Float32Array | null = null;
  if (clean) {
    const planes = toPlanes(rgb, n);
    near = fillFrom(planes, alpha.map((a) => (a > 0.97 ? 1 : 0)), w, h);
    back = fillFrom(planes, alpha.map((a) => (a < 0.03 ? 1 : 0)), w, h);
  }
  for (let i = 0; i < n; i++) {
    const a = alpha[i];
    if (a < 0.004) continue;
    for (let k = 0; k < 3; k++) {
      const c = rgb[i * 3 + k];
      if (!near || a > 0.97) out[i * 4 + k] = c;
      else {
        // Quanto mais transparente, mais vale a cor do objeto ali do lado do que a conta de tirar o fundo.
        const own = (c / 255 - (1 - a) * back![k * n + i]) / Math.max(0.05, a);
        out[i * 4 + k] = byte(clamp01(own) * a + near[k * n + i] * (1 - a));
      }
    }
    out[i * 4 + 3] = byte(a);
  }
  return out;
}

/** O fundo sem o objeto: o buraco (com uma folga de `gap` px) se enche com as cores em volta. */
export function fillBehind(rgb: Uint8Array, alpha: Float32Array, w: number, h: number, gap: number): Uint8Array {
  const n = w * h;
  const d = distanceTo((i) => alpha[i] > 0.03, w, h);
  const keep = d.map((v) => (v > gap ? 1 : 0));
  const full = fillFrom(toPlanes(rgb, n), keep, w, h);
  const out = Uint8Array.from(rgb.subarray(0, n * 3));
  for (let i = 0; i < n; i++) if (!keep[i]) for (let k = 0; k < 3; k++) out[i * 3 + k] = byte(full[k * n + i]);
  return out;
}
