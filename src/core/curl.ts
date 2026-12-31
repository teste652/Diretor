// Curvar imagem (nota de dinheiro voando, folha, bandeira): a imagem 3D dobrada em volta de um cilindro. Só contas, sem
// DOM nem WebGL: o shader do src/renderer/scene3dPass.ts faz a mesma conta em cada ponto da malha (curlPoint é ela
// escrita aqui, para os testes e para a ordem de desenho).
//
// A imagem se dobra numa faixa: `curlAt` diz o meio dela (0 = o meio da imagem, ±100 = as pontas) e `curlSize` a largura
// (100 = a imagem inteira). `curl` é quanto ela vira de um lado ao outro da faixa (100 = meia volta, 180°); fora da faixa
// a imagem segue reta, na inclinação em que saiu da dobra. O meio da imagem fica sempre no lugar.
import type { Clip } from './model';
import { evalClipProp } from './properties';

/** A dobra num instante, em px da camada (eixos do three.js: x para a direita, y para cima, z para a câmera). */
export interface Curl {
  /** Para que lado a imagem se dobra (unitário). */
  dir: [number, number];
  /** Quanto vira por px, dentro da faixa (radianos; positivo: as pontas vêm para a câmera). */
  bend: number;
  /** A faixa que dobra (px, a partir do meio, na direção `dir`). */
  from: number;
  to: number;
  /** Quanto a luz marca a curva (0 a 1). */
  shade: number;
}

export const CURL_PROPS = ['curl', 'curlAngle', 'curlAt', 'curlSize', 'curlShade'] as const;

/** A dobra da imagem `w`×`h` px no instante `t`. null: reta. */
export function curlAt(c: Clip, t: number, w: number, h: number): Curl | null {
  if (c.kind !== 'image' || !c.props.curl) return null;
  const amount = evalClipProp(c, 'curl', t) / 100;
  if (Math.abs(amount) < 1e-4 || !(w > 0) || !(h > 0)) return null;
  const a = (evalClipProp(c, 'curlAngle', t) * Math.PI) / 180;
  // (O y do projeto desce; o da malha sobe.)
  const dir: [number, number] = [Math.cos(a), -Math.sin(a)];
  const half = (Math.abs(w * dir[0]) + Math.abs(h * dir[1])) / 2;
  const mid = (evalClipProp(c, 'curlAt', t) / 100) * half;
  const reach = Math.max(0.01, evalClipProp(c, 'curlSize', t) / 100) * half;
  return { dir, bend: (amount * Math.PI) / (2 * reach), from: mid - reach, to: mid + reach, shade: evalClipProp(c, 'curlShade', t) / 100 };
}

/** O ângulo da imagem a `s` px do meio (0 no meio). */
export function curlTurn(q: Curl, s: number): number {
  const at = (v: number) => Math.min(q.to, Math.max(q.from, v));
  return q.bend * (at(s) - at(0));
}

/** Onde cai o ponto (`x`, `y`) da imagem, com `z` px de espessura (negativo = para trás). */
export function curlPoint(q: Curl, x: number, y: number, z = 0): [number, number, number] {
  const s = x * q.dir[0] + y * q.dir[1];
  // O caminho desde o começo da faixa, com a imagem reta ali; depois tudo gira para o meio ficar no lugar.
  const path = (v: number): [number, number, number] => {
    const a = q.bend * (Math.min(q.to, Math.max(q.from, v)) - q.from);
    const p: [number, number] = [Math.sin(a) / q.bend, (1 - Math.cos(a)) / q.bend];
    const rest = v < q.from ? v - q.from : v > q.to ? v - q.to : 0;
    return [p[0] + rest * Math.cos(a), p[1] + rest * Math.sin(a), a];
  };
  const [p, o] = [path(s), path(0)];
  const [c, n] = [Math.cos(o[2]), Math.sin(o[2])];
  const [du, dz] = [p[0] - o[0], p[1] - o[1]];
  const turn = p[2] - o[2];
  const along = du * c + dz * n - z * Math.sin(turn);
  const up = dz * c - du * n + z * Math.cos(turn);
  return [x + (along - s) * q.dir[0], y + (along - s) * q.dir[1], up];
}

/** Divide os lados compridos de um contorno (x, y de 0 a 1, seguidos) para a lateral acompanhar a curva. */
export function splitLoop(loop: ArrayLike<number>, step: number): number[] {
  const out: number[] = [];
  const n = loop.length / 2;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = [loop[i * 2], loop[i * 2 + 1]];
    const j = (i + 1) % n;
    const [dx, dy] = [loop[j * 2] - ax, loop[j * 2 + 1] - ay];
    const parts = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / step));
    for (let k = 0; k < parts; k++) out.push(ax + (dx * k) / parts, ay + (dy * k) / parts);
  }
  return out;
}
