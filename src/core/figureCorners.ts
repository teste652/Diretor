// Os cantos do recorte de papel: nenhum sai pontudo. Quanto mais fechado o canto, mais ele arredonda.

/** Os pontos de um plano com os cantos fechados arredondados. Um raio 0 ou 1 escrito no desenho fica (emenda entre peças, olho). */
export function roundTips(pts: string): string {
  const q = pts.trim().split(/\s+/).map((t) => {
    const [p, r] = t.split(':');
    return { p, at: p.split(',').map(Number), r: r === undefined ? 1.5 : Number(r) };
  });
  return q.map(({ p, at, r }, i) => {
    if (r <= 1) return `${p}:${r}`;
    const way = (to: number[]) => [to[0] - at[0], to[1] - at[1]];
    const [a, b] = [way(q[(i + q.length - 1) % q.length].at), way(q[(i + 1) % q.length].at)];
    const open = (Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b) || 1)))) * 180) / Math.PI;
    return `${p}:${Math.max(r, open < 50 ? 7 : open < 80 ? 5 : open < 115 ? 3 : r)}`;
  }).join(' ');
}

export type P3 = [x: number, y: number, r: number];
export const points = (s: string): P3[] => s.trim().split(/\s+/).map((q) => {
  const [p, r] = q.split(':');
  const [x, y] = p.split(',').map(Number);
  return [x, y, r === undefined ? 1.5 : Number(r)];
});
export const f1 = (v: number) => Math.round(v * 10) / 10 || 0;
/** O polígono com os cantos levemente arredondados (recorte de papel: nem ponta afiada, nem curva lisa), `k` vezes maior. */
export function cutPath(P: readonly P3[], k = 1): string {
  const n = P.length;
  const f = k === 1 ? f1 : (v: number) => Math.round(v * k * 1e4) / 1e4 || 0;
  let out = '';
  for (let i = 0; i < n; i++) {
    const [a, b, c] = [P[(i + n - 1) % n], P[i], P[(i + 1) % n]];
    const la = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
    const lc = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1;
    const r = Math.min(b[2], la * 0.48, lc * 0.48);
    const u = [b[0] + ((a[0] - b[0]) * r) / la, b[1] + ((a[1] - b[1]) * r) / la];
    const v = [b[0] + ((c[0] - b[0]) * r) / lc, b[1] + ((c[1] - b[1]) * r) / lc];
    out += `${i ? 'L' : 'M'}${f(u[0])} ${f(u[1])}Q${f(b[0])} ${f(b[1])} ${f(v[0])} ${f(v[1])}`;
  }
  return `${out}Z`;
}
