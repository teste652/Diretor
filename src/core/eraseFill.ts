// Apagar do vídeo: refaz um pedaço de um quadro com os quadros limpos de antes e depois. Cada pixel de volta da área é
// procurado nos quadros limpos (o movimento da câmera e das coisas), o movimento de dentro da área sai do que está em
// volta, e a imagem trazida é acertada na cor de volta para a emenda não aparecer.
//
// Só contas em cima de vetores: roda no processo à parte (src/main/eraseWorker.ts) e nos testes.

/** Uma imagem de um número por pixel. */
interface Plane {
  d: Float32Array;
  w: number;
  h: number;
}

/** Média de uma janela quadrada (raio `r`), andando em linha e depois em coluna: o tempo não depende do raio. */
export function boxBlur(src: Float32Array, w: number, h: number, r: number, out = new Float32Array(w * h)): Float32Array {
  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let sum = src[o] * (r + 1);
    for (let i = 1; i <= r; i++) sum += src[o + Math.min(w - 1, i)];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = sum;
      sum += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
    }
  }
  const k = 1 / ((2 * r + 1) * (2 * r + 1));
  const col = new Float32Array(w);
  for (let x = 0; x < w; x++) col[x] = tmp[x] * (r + 1);
  for (let i = 1; i <= r; i++) {
    const o = Math.min(h - 1, i) * w;
    for (let x = 0; x < w; x++) col[x] += tmp[o + x];
  }
  for (let y = 0; y < h; y++) {
    const o = y * w;
    const add = Math.min(h - 1, y + r + 1) * w;
    const sub = Math.max(0, y - r) * w;
    for (let x = 0; x < w; x++) {
      out[o + x] = col[x] * k;
      col[x] += tmp[add + x] - tmp[sub + x];
    }
  }
  return out;
}

/** Metade do tamanho; com peso, a média é só dos pixels que valem (e o peso também desce). */
function half(p: Plane, weight?: Float32Array): { p: Plane; weight?: Float32Array } {
  const w = Math.max(1, p.w >> 1);
  const h = Math.max(1, p.h >> 1);
  const d = new Float32Array(w * h);
  const q = weight ? new Float32Array(w * h) : undefined;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * 2 * p.w + x * 2;
      const j = i + (y * 2 + 1 < p.h ? p.w : 0);
      const e = x * 2 + 1 < p.w ? 1 : 0;
      if (!weight) d[y * w + x] = (p.d[i] + p.d[i + e] + p.d[j] + p.d[j + e]) / 4;
      else {
        const [a, b, c, f] = [weight[i], weight[i + e], weight[j], weight[j + e]];
        const s = a + b + c + f;
        q![y * w + x] = s / 4;
        d[y * w + x] = s > 0 ? (p.d[i] * a + p.d[i + e] * b + p.d[j] * c + p.d[j + e] * f) / s : (p.d[i] + p.d[i + e] + p.d[j] + p.d[j + e]) / 4;
      }
    }
  return { p: { d, w, h }, weight: q };
}

/** O valor entre os pixels (bilinear). `out[i]` = −1 fora da imagem, sem mexer em `into`. */
function warpGray(ref: Plane, u: Float32Array, v: Float32Array, into: Float32Array, inside: Uint8Array): void {
  const { d, w, h } = ref;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const X = x + u[i];
      const Y = y + v[i];
      inside[i] = X >= 0 && Y >= 0 && X <= w - 1 && Y <= h - 1 ? 1 : 0;
      const cx = X < 0 ? 0 : X > w - 1.001 ? Math.max(0, w - 1.001) : X;
      const cy = Y < 0 ? 0 : Y > h - 1.001 ? Math.max(0, h - 1.001) : Y;
      const x0 = cx | 0;
      const y0 = cy | 0;
      const fx = cx - x0;
      const fy = cy - y0;
      const o = y0 * w + x0;
      const r = x0 + 1 < w ? 1 : 0;
      const b = y0 + 1 < h ? w : 0;
      into[i] = (d[o] * (1 - fx) + d[o + r] * fx) * (1 - fy) + (d[o + b] * (1 - fx) + d[o + b + r] * fx) * fy;
    }
}

/**
 * Completa os buracos: onde o peso é 0, o valor vem do que está em volta, liso (desce de tamanho juntando só o que vale
 * e volta subindo). Onde vale, fica como está.
 */
export function fillHoles(src: Float32Array, weight: Float32Array, w: number, h: number): Float32Array {
  const levels: { p: Plane; weight: Float32Array }[] = [{ p: { d: src, w, h }, weight }];
  while (levels.at(-1)!.p.w > 2 || levels.at(-1)!.p.h > 2) {
    const l = levels.at(-1)!;
    const n = half(l.p, l.weight);
    // O peso satura: um cantinho que vale já basta para o tamanho de cima.
    levels.push({ p: n.p, weight: n.weight!.map((x) => Math.min(1, x * 4)) });
    if (levels.length > 14) break;
  }
  let up = levels.at(-1)!.p.d;
  for (let k = levels.length - 2; k >= 0; k--) {
    const { p, weight: q } = levels[k];
    const s = levels[k + 1].p;
    const out = new Float32Array(p.w * p.h);
    for (let y = 0, i = 0; y < p.h; y++) {
      const Y = Math.min(s.h - 1, Math.max(0, (y - 0.5) / 2));
      const y0 = Y | 0;
      const y1 = Math.min(s.h - 1, y0 + 1);
      const fy = Y - y0;
      for (let x = 0; x < p.w; x++, i++) {
        const X = Math.min(s.w - 1, Math.max(0, (x - 0.5) / 2));
        const x0 = X | 0;
        const x1 = Math.min(s.w - 1, x0 + 1);
        const fx = X - x0;
        const g = (up[y0 * s.w + x0] * (1 - fx) + up[y0 * s.w + x1] * fx) * (1 - fy) + (up[y1 * s.w + x0] * (1 - fx) + up[y1 * s.w + x1] * fx) * fy;
        const a = Math.min(1, q[i]);
        out[i] = p.d[i] * a + g * (1 - a);
      }
    }
    up = out;
  }
  return up;
}

export interface Flow {
  u: Float32Array;
  v: Float32Array;
}

/** Para onde cada pixel de `cur` foi em `ref` (Lucas-Kanade denso, do pequeno para o grande), sem olhar o que tem peso 0. */
export function maskedFlow(cur: Float32Array, ref: Float32Array, weight: Float32Array, w: number, h: number): Flow {
  const curs: { p: Plane; weight: Float32Array }[] = [{ p: { d: cur, w, h }, weight }];
  const refs: Plane[] = [{ d: ref, w, h }];
  while (Math.min(curs.at(-1)!.p.w, curs.at(-1)!.p.h) >= 24 && curs.length < 7) {
    const c = curs.at(-1)!;
    const n = half(c.p, c.weight);
    curs.push({ p: n.p, weight: n.weight! });
    refs.push(half(refs.at(-1)!).p);
  }
  let u: Float32Array = new Float32Array(0);
  let v: Float32Array = new Float32Array(0);
  for (let l = curs.length - 1; l >= 0; l--) {
    const { p, weight: q } = curs[l];
    const n = p.w * p.h;
    const nu = new Float32Array(n);
    const nv = new Float32Array(n);
    if (u.length) {
      const s = curs[l + 1].p;
      for (let y = 0, i = 0; y < p.h; y++) {
        const Y = Math.min(s.h - 1, Math.max(0, (y - 0.5) / 2));
        const y0 = Y | 0;
        const y1 = Math.min(s.h - 1, y0 + 1);
        const fy = Y - y0;
        for (let x = 0; x < p.w; x++, i++) {
          const X = Math.min(s.w - 1, Math.max(0, (x - 0.5) / 2));
          const x0 = X | 0;
          const x1 = Math.min(s.w - 1, x0 + 1);
          const fx = X - x0;
          const at = (a: Float32Array) => (a[y0 * s.w + x0] * (1 - fx) + a[y0 * s.w + x1] * fx) * (1 - fy) + (a[y1 * s.w + x0] * (1 - fx) + a[y1 * s.w + x1] * fx) * fy;
          nu[i] = at(u) * 2;
          nv[i] = at(v) * 2;
        }
      }
    }
    u = nu;
    v = nv;
    const warped = new Float32Array(n);
    const inside = new Uint8Array(n);
    const m = [0, 1, 2, 3, 4].map(() => new Float32Array(n));
    const s = m.map(() => new Float32Array(n));
    const conf = new Float32Array(n);
    const reach = l > 1 ? 3 : 5;
    for (let it = 0; it < (l === curs.length - 1 ? 8 : l ? 4 : 2); it++) {
      warpGray(refs[l], u, v, warped, inside);
      for (let y = 0, i = 0; y < p.h; y++)
        for (let x = 0; x < p.w; x++, i++) {
          const k = inside[i] ? q[i] : 0;
          const gx = (warped[x + 1 < p.w ? i + 1 : i] - warped[x ? i - 1 : i]) / 2;
          const gy = (warped[y + 1 < p.h ? i + p.w : i] - warped[y ? i - p.w : i]) / 2;
          const e = warped[i] - p.d[i];
          // Um pixel muito diferente (algo que passou na frente, um reflexo) pesa menos.
          const r = k / (1 + (e * e) / 400);
          m[0][i] = gx * gx * r;
          m[1][i] = gx * gy * r;
          m[2][i] = gy * gy * r;
          m[3][i] = gx * e * r;
          m[4][i] = gy * e * r;
        }
      for (let k = 0; k < 5; k++) boxBlur(boxBlur(m[k], p.w, p.h, reach, s[k]), p.w, p.h, reach, s[k]);
      for (let i = 0; i < n; i++) {
        const [a, b, c] = [s[0][i], s[1][i], s[2][i]];
        // O menor dos dois lados do contraste: numa borda reta, só o movimento atravessado nela é certo.
        const small = (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b);
        conf[i] = Math.max(0, small);
        const lam = 0.6;
        const det = (a + lam) * (c + lam) - b * b;
        const du = -((c + lam) * s[3][i] - b * s[4][i]) / det;
        const dv = -((a + lam) * s[4][i] - b * s[3][i]) / det;
        const len = Math.hypot(du, dv);
        const cut = len > 1.5 ? 1.5 / len : 1;
        u[i] += du * cut;
        v[i] += dv * cut;
      }
      // Alisa pelo que é certo: onde não há contraste (ou é a área apagada), o movimento vem de volta.
      const c = conf.map((x) => x / (x + 2));
      const [su, sv] = [smooth(u, c, p.w, p.h), smooth(v, c, p.w, p.h)];
      u = su;
      v = sv;
    }
  }
  return { u, v };
}

/** Média de volta pesada pela certeza; sem nada certo por perto, completa de longe. */
function smooth(f: Float32Array, c: Float32Array, w: number, h: number): Float32Array {
  const fc = new Float32Array(f.length);
  for (let i = 0; i < f.length; i++) fc[i] = f[i] * (c[i] + 1e-4);
  const a = boxBlur(fc, w, h, 2);
  const b = boxBlur(
    c.map((x) => x + 1e-4),
    w,
    h,
    2,
  );
  const known = new Float32Array(f.length);
  for (let i = 0; i < f.length; i++) {
    a[i] /= b[i];
    known[i] = Math.min(1, b[i] * 20);
  }
  return fillHoles(a, known, w, h);
}

/** A cor no ponto (x, y) de uma imagem RGB, com curva (Catmull-Rom): não borra a textura como a média simples. */
function cubic(src: Uint8Array, w: number, h: number, x: number, y: number, out: Float32Array, o: number): void {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const k = (t: number): [number, number, number, number] => [((-t + 2) * t - 1) * t * 0.5, ((3 * t - 5) * t * t + 2) * 0.5, ((-3 * t + 4) * t + 1) * t * 0.5, (t - 1) * t * t * 0.5];
  const wx = k(fx);
  const wy = k(fy);
  let r = 0;
  let g = 0;
  let b = 0;
  for (let j = 0; j < 4; j++) {
    const Y = Math.min(h - 1, Math.max(0, y0 - 1 + j)) * w;
    for (let i = 0; i < 4; i++) {
      const p = (Y + Math.min(w - 1, Math.max(0, x0 - 1 + i))) * 3;
      const q = wx[i] * wy[j];
      r += src[p] * q;
      g += src[p + 1] * q;
      b += src[p + 2] * q;
    }
  }
  out[o] = r;
  out[o + 1] = g;
  out[o + 2] = b;
}

export const grayOf = (rgb: Uint8Array): Float32Array => {
  const d = new Float32Array(rgb.length / 3);
  for (let i = 0, o = 0; i < d.length; i++, o += 3) d[i] = rgb[o] * 0.299 + rgb[o + 1] * 0.587 + rgb[o + 2] * 0.114;
  return d;
};

/** Só o desenho, sem o claro e escuro geral: a luz que muda de um quadro para o outro não vira movimento. */
function detail(gray: Float32Array, weight: Float32Array, w: number, h: number): Float32Array {
  const r = Math.max(8, Math.min(32, Math.min(w, h) >> 2));
  const a = boxBlur(gray.map((x, i) => x * weight[i]), w, h, r);
  const b = boxBlur(weight, w, h, r);
  return gray.map((x, i) => x - (b[i] > 0.02 ? a[i] / b[i] : x));
}

export interface CleanFrame {
  rgb: Uint8Array;
  /** Quão perto no tempo (maior = pesa mais). */
  near: number;
}

/** Quanto a imagem trazida pode ser acertada na cor de volta (por canal). */
const MAX_FIX = 48;

/**
 * O quadro `cur` (RGB, `w`×`h`) sem o que há em `dirty` (1 = apagar). Sem nenhum quadro limpo, completa só com o que
 * está em volta, liso. Devolve RGB de todo o pedaço (fora da área também, para a emenda).
 */
export function fillFrame(cur: Uint8Array, clean: readonly CleanFrame[], dirty: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h;
  // Um pouco para fora da área: a borda do risco costuma ser macia.
  const weight = Float32Array.from(dirty, (x) => (x ? 0 : 1));
  const est = new Float32Array(n * 3);
  if (clean.length) {
    const gray = detail(grayOf(cur), weight, w, h);
    const all = new Float32Array(n).fill(1);
    /** A imagem de um quadro limpo trazida pelo movimento `f` (sem ele, como está), com o erro de volta em cada ponto. */
    const bring = (c: CleanFrame, f: Flow | null) => {
      const rgb = new Float32Array(n * 3);
      const err = new Float32Array(n);
      const known = new Float32Array(n);
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++) {
          const X = f ? x + f.u[i] : x;
          const Y = f ? y + f.v[i] : y;
          if (f) cubic(c.rgb, w, h, X, Y, rgb, i * 3);
          else for (let k = 0; k < 3; k++) rgb[i * 3 + k] = c.rgb[i * 3 + k];
          const out = X < 0 || Y < 0 || X > w - 1 || Y > h - 1;
          err[i] = out ? 80 : (Math.abs(rgb[i * 3] - cur[i * 3]) + Math.abs(rgb[i * 3 + 1] - cur[i * 3 + 1]) + Math.abs(rgb[i * 3 + 2] - cur[i * 3 + 2])) / 3;
          known[i] = out ? 1 : weight[i];
        }
      // O erro de volta diz quanto confiar em cada imagem dentro da área.
      const k = boxBlur(known, w, h, 4);
      const sum = boxBlur(
        err.map((x, i) => x * known[i]),
        w,
        h,
        4,
      );
      const e = fillHoles(
        sum.map((x, i) => (k[i] > 0.02 ? x / k[i] : 0)),
        k.map((x) => (x > 0.02 ? 1 : 0)),
        w,
        h,
      );
      return { rgb, e, near: c.near };
    };
    // Numa cena parada, o quadro limpo como está é melhor que qualquer movimento medido: os dois concorrem.
    const rows = clean.flatMap((c) => [bring(c, maskedFlow(gray, detail(grayOf(c.rgb), all, w, h), weight, w, h)), bring(c, null)]);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (const r of rows) {
        const q = r.near / (r.e[i] ** 4 + 1);
        sum += q;
        for (let k = 0; k < 3; k++) est[i * 3 + k] += r.rgb[i * 3 + k] * q;
      }
      for (let k = 0; k < 3; k++) est[i * 3 + k] /= sum;
    }
  }
  // O que sobra de diferença em volta (luz que mudou, ou tudo, sem quadro limpo) entra na área, liso.
  const out = new Uint8Array(n * 3);
  const ww = boxBlur(weight, w, h, 3);
  for (let k = 0; k < 3; k++) {
    const diff = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const d = cur[i * 3 + k] - est[i * 3 + k];
      diff[i] = weight[i] * (clean.length ? Math.max(-MAX_FIX, Math.min(MAX_FIX, d)) : d);
    }
    const b = clean.length ? boxBlur(diff, w, h, 3) : diff;
    if (clean.length) for (let i = 0; i < n; i++) b[i] = ww[i] > 0.05 ? b[i] / ww[i] : 0;
    const fix = fillHoles(b, clean.length ? ww.map((x) => (x > 0.05 ? Math.min(1, x * 2) : 0)) : weight, w, h);
    for (let i = 0; i < n; i++) out[i * 3 + k] = Math.max(0, Math.min(255, Math.round(est[i * 3 + k] + fix[i])));
  }
  return out;
}

/** Quanto o pedaço em volta da área muda de um quadro para o outro (0 a 255): alto demais é corte de cena. */
export function sceneChange(a: Uint8Array, b: Uint8Array, dirty: Uint8Array): number {
  // Compara as cores no geral (histograma de brilho): câmera andando muda pixels, corte muda a imagem inteira.
  const ha = new Float64Array(32);
  const hb = new Float64Array(32);
  let n = 0;
  for (let i = 0, o = 0; i < dirty.length; i++, o += 3) {
    if (dirty[i]) continue;
    ha[(a[o] * 0.299 + a[o + 1] * 0.587 + a[o + 2] * 0.114) >> 3]++;
    hb[(b[o] * 0.299 + b[o + 1] * 0.587 + b[o + 2] * 0.114) >> 3]++;
    n++;
  }
  if (!n) return 0;
  // Distância entre as duas distribuições, em níveis de brilho.
  let [ca, cb, d] = [0, 0, 0];
  for (let i = 0; i < 32; i++) {
    ca += ha[i] / n;
    cb += hb[i] / n;
    d += Math.abs(ca - cb);
  }
  return d * 8;
}
