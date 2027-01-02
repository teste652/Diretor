// As cores dos personagens de papel: trocar a cor de uma tinta sem perder a luz e a sombra de cada plano.

type Lab = [number, number, number];
const toLin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
function oklab(hex: string): Lab {
  const [r, g, b] = [1, 3, 5].map((i) => toLin(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromLab([L, a, b]: Lab): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, toGamma(Math.max(0, v)))) * 255).toString(16).padStart(2, '0')).join('')}`;
}
/** O mesmo plano do outro lado da luz: o claro vira sombra e a sombra vira claro, à mesma distância da cor da tinta. */
export function relight(hex: string, base: string): string {
  const [c, b] = [oklab(hex), oklab(base)];
  return fromLab([Math.min(0.97, 2 * b[0] - c[0]), 2 * b[1] - c[1], 2 * b[2] - c[2]]);
}
/** A cor do plano quando a tinta vai de `from` para `to`: a luz e a sombra continuam à mesma distância da cor. */
export function retint(hex: string, from: string, to: string): string {
  if (from.toLowerCase() === to.toLowerCase()) return hex;
  // A água deixa ver o que está embaixo: a transparência do plano continua a mesma.
  const clear = hex.slice(7);
  const [c, a, b] = [oklab(hex), oklab(from), oklab(to)];
  // Mais claro ou mais escuro em proporção, para a sombra de uma roupa preta não virar um borrão só.
  const up = c[0] >= a[0];
  const L = up ? b[0] + Math.min(a[0] > 0.8 ? 0.16 : 1, (c[0] - a[0]) / Math.max(0.05, 1 - a[0])) * (1 - b[0]) * 0.9 : b[0] * Math.max(0.72 * b[0], c[0] / Math.max(0.05, a[0])); // a sombra de um branco não vira mancha preta
  const was = Math.hypot(a[1], a[2]);
  // Com cor de verdade nas duas, o plano mantém o desvio de tom dele; no cinza, segue a cor nova.
  // A sombra fica mais viva que a cor, mas pouco: numa roupa de cor forte, o dobro de cor viraria outra cor.
  const now = Math.hypot(b[1], b[2]);
  const k = was > 0.03 && now > 0.001 ? Math.max(0, now + (Math.hypot(c[1], c[2]) - was) * Math.min(1, now / was) * 0.2) / now : 1;
  // O claro da pele puxa para o amarelo, e a sombra para o vermelho, também na cor nova: sem isso, o claro saía rosado.
  const turn = was > 0.03 && now > 0.03 ? Math.atan2(a[1] * c[2] - a[2] * c[1], a[1] * c[1] + a[2] * c[2]) * 0.8 : 0;
  const [u, v] = [Math.cos(turn) * k, Math.sin(turn) * k];
  return fromLab([L, b[1] * u - b[2] * v, b[1] * v + b[2] * u]) + clear;
}
/** A mesma cor na sombra: `dark` vezes a claridade e um pouco mais viva, nunca cinza. */
export function shadeOf(hex: string, dark: number): string {
  const [L, a, b] = oklab(hex);
  const k = Math.min(1.25, 1 / Math.sqrt(dark));
  // A cor quente puxa para o vermelho ao escurecer (o laranja da pele vira #db4605, e não marrom).
  const turn = a > 0 && b > a * 0.58 ? (Math.atan2(b, a) - 0.52) * 0.35 * Math.min(1, Math.hypot(a, b) / 0.15) * Math.min(1, Math.max(0, (L - 0.56) / 0.12)) : 0;
  const [c, d] = [Math.cos(-turn), Math.sin(-turn)];
  return fromLab([L * dark, (a * c - b * d) * k, (a * d + b * c) * k]);
}
