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
