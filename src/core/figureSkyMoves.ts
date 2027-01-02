// Os movimentos do céu (figureMoves.ts chama): as nuvens se partem e a luz desce; as nuvens se juntam; e a luz de dentro delas
// acende a cada palavra, como um relâmpago visto de longe. Nunca pisca: sobe macio, desce devagar e não volta a zero na frase.

import type { Ctx, Key, Out, Rig } from './figureMoves';
import { LAMPS } from './figureSky';

const wideOf = (r: Rig): number => Math.abs(r.parts[0].tip[0]) / 150;
/** Um balanço lento de quem já está no lugar, para a nuvem não parar. */
const drift = (c: Ctx, from: number, amp: number, period: number, side: number): Key[] => {
  const keys: Key[] = [];
  for (let t = from + period / 2, s = side; t < c.to - 0.3; t += period / 2, s = -s) keys.push([t, s * amp * (0.8 + c.rnd() * 0.4)]);
  return keys;
};

/** O céu se abre: as nuvens, juntas, se partem para os lados, o clarão aparece na fresta e os raios descem. */
export function openSky(r: Rig, c: Ctx, out: Out): void {
  const u = wideOf(r);
  const long = c.to - c.from;
  const go = Math.min(1.5, long * 0.45) / c.speed;
  const t0 = c.from + Math.min(0.25, long * 0.06);
  const split: [string, number, number][] = [['nuvemE2', 400, 0.12], ['nuvemD2', -400, 0.12], ['nuvemE1', 500, 0], ['nuvemD1', -500, 0]];
  split.forEach(([key, dx, late], i) => {
    const shut = dx * u * r.facing * c.force;
    const end = t0 + go + late;
    out(r.by(key), 'x', [[c.from, shut], [t0 + late, shut * 0.99, 'strongInOut'], [end, -shut * 0.02], ...drift(c, end, 9 * u, 5, i % 2 ? 1 : -1), [c.to, -shut * 0.05]], true);
    out(r.by(key), 'y', [[c.from, 30 * u], [t0 + late, 30 * u], [end, 0], ...drift(c, end, 4 * u, 4.2, i % 2 ? -1 : 1), [c.to, 0]], true);
  });
  const glow: Key[] = [[c.from, -0.85], [t0 + go * 0.25, -0.7], [t0 + go * 0.95, 0]];
  for (let t = t0 + go + 1.1, n = 0; t < c.to - 0.4; t += 1.1, n++) glow.push([t, n % 2 ? 0 : -0.14]);
  out(r.by('clarao'), 'opacity', [...glow, [c.to, 0]], true);
  out(r.by('clarao'), 'scale', [[c.from, 0.4], [t0 + go * 0.2, 0.45], [t0 + go * 1.1, 1], [c.to, 1.05]], true);
  r.all(/^raio/).forEach((q, i) => {
    // O raio do meio desce primeiro; os outros abrem em leque.
    const t1 = t0 + go * 0.35 + Math.abs(i - 2) * 0.14;
    const shine: Key[] = [[c.from, -1], [t1, -1], [t1 + go * 0.65, 0]];
    for (let t = t1 + go * 0.65 + 0.9 + c.rnd() * 0.5, n = 0; t < c.to - 0.4; t += 0.95 + c.rnd() * 0.4, n++) shine.push([t, n % 2 ? 0 : -0.32]);
    out(q, 'opacity', [...shine, [c.to, 0]], true);
    out(q, 'rotZ', [[c.from, (i - 2) * 5 * r.facing], [t1, (i - 2) * 5 * r.facing], [t1 + go, 0], ...drift(c, t1 + go, 1.1, 4.4, i % 2 ? 1 : -1), [c.to, 0]], true);
  });
}

/** As nuvens vêm dos dois lados e se juntam até não sobrar céu; depois respiram juntas. */
export function gather(r: Rig, c: Ctx, out: Out): void {
  const u = wideOf(r);
  const go = Math.min(1.5, (c.to - c.from) * 0.42) / c.speed;
  const mid = r.root.group!.x;
  r.all(/^nuvem\d/).forEach((q, i) => {
    const dx = q.pivot[0] - mid;
    const side = Math.abs(dx) < 60 * u ? (i % 2 ? 1 : -1) : Math.sign(dx);
    // As de longe chegam antes; as da frente, por último, e fecham o quadro.
    const late = Math.min(0.3, i * 0.008);
    const end = c.from + go + late;
    const away = side * (760 + (i % 3) * 90) * u * c.force;
    out(q, 'x', [[c.from, away, 'easeOut'], [end, 0], ...drift(c, end, 7 * u, 4.6, i % 2 ? 1 : -1), [c.to, 0]], true);
    out(q, 'y', [[c.from, (i % 2 ? 26 : -18) * u, 'easeOut'], [end, 0], ...drift(c, end, 5 * u, 3.8, i % 2 ? -1 : 1), [c.to, 0]], true);
  });
}

/** A menor distância entre dois clarões: mais perto que isso, pisca e cansa a vista. */
const APART = 0.34;
/** Os instantes em que a luz sobe: o começo de cada palavra (ou, numa fala inteira sem palavras, uma batida a cada 0,45 s). */
export function beatsOf(speech: readonly (readonly [number, number])[], from: number, to: number, speed = 1): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of [...speech].sort((x, y) => x[0] - y[0])) {
    const n = b - a > 0.85 ? Math.round((b - a) / (0.45 / speed)) : 1;
    for (let i = 0; i < n; i++) {
      const [s, e] = [a + ((b - a) * i) / n, a + ((b - a) * (i + 1)) / n];
      if (s < from || s > to - 0.15) continue;
      const last = out.at(-1);
      if (last && s - last[0] < APART) last[1] = Math.max(last[1], e);
      else out.push([s, e]);
    }
  }
  return out;
}
/** A luz de dentro: sobe no começo da palavra, desce devagar até a próxima e apaga na pausa. */
export function shine(r: Rig, c: Ctx, out: Out): void {
  const lamps = LAMPS.flatMap((n) => r.by(`luz${n}`) ?? []);
  const talk: [number, number][] = c.speech ?? [[c.from + 0.3, c.to - 0.4]];
  const beats = beatsOf(talk, c.from, c.to, c.speed);
  const line = (level: (i: number) => number, low: number, late: number): Key[] => {
    const keys: Key[] = [[c.from, 0]];
    beats.forEach(([a, b], i) => {
      const next = beats[i + 1]?.[0] ?? c.to;
      const t = a + late;
      const top = Math.min(1, level(i) * c.force);
      const last = keys.at(-1)!;
      // Até a palavra chegar, fica onde estava.
      if (t - last[0] > 0.3) keys.push([t - 0.05, last[1]]);
      keys.push([t + 0.12, top, 'easeOut']);
      const rest = next - b > 0.5;
      const fall = rest ? Math.min(next, b + 0.55) : next + late - 0.03;
      if (!rest && fall - t > 0.3) keys.push([fall, Math.max(low, top * 0.42)]);
      else if (rest) keys.push([Math.max(t + 0.3, b), top * 0.6], [Math.max(t + 0.75, fall), 0.1]);
    });
    return [...keys.filter(([t]) => t < c.to - 0.05), [c.to, beats.length ? 0.1 : 0]];
  };
  lamps.forEach((q, i) => {
    // A do meio acende em toda palavra; as de volta, uma de cada lado, mais fracas e um instante depois.
    const pick = beats.map((_, n) => (i === 0 ? 0.82 + c.rnd() * 0.18 : n % 2 === i % 2 ? 0.62 + c.rnd() * 0.3 : 0.26 + c.rnd() * 0.14));
    out(q, 'opacity', line((n) => pick[n], i === 0 ? 0.34 : 0.14, i === 0 ? 0 : 0.03 + (i % 3) * 0.03));
  });
  out(r.by('clarao'), 'opacity', line(() => 0.7, 0.3, 0.02));
}
