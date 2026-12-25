import { describe, expect, it } from 'vitest';
import { bleedColors, signedArea, sideWalls, traceAlpha } from '../src/core/alphaOutline';

/** Alfa de uma imagem `w`×`h` desenhada por uma função (1 = visível), com a borda suave de um pixel. */
function draw(w: number, h: number, inside: (x: number, y: number) => number): Uint8Array {
  const a = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[y * w + x] = Math.round(255 * Math.min(1, Math.max(0, inside(x + 0.5, y + 0.5))));
  return a;
}
const disc = (cx: number, cy: number, r: number) => (x: number, y: number) => r + 0.5 - Math.hypot(x - cx, y - cy);

describe('volume da imagem: o contorno da parte visível', () => {
  it('um círculo vira um contorno só, do tamanho certo, girando no sentido de fora', () => {
    const loops = traceAlpha(draw(100, 100, disc(50, 50, 30)), 100, 100);
    expect(loops).toHaveLength(1);
    // Em pixels: área perto de π·30² e positiva (o contorno de fora).
    const px = loops[0].map((v) => v * 100);
    expect(signedArea(px)).toBeGreaterThan(0);
    expect(Math.abs(signedArea(px) - Math.PI * 900)).toBeLessThan(Math.PI * 900 * 0.03);
    // Simplificado: bem menos pontos que o contorno exato (uns 190), mas ainda redondo.
    expect(loops[0].length / 2).toBeLessThan(80);
    expect(loops[0].length / 2).toBeGreaterThan(16);
    for (let i = 0; i < px.length; i += 2) expect(Math.abs(Math.hypot(px[i] - 50, px[i + 1] - 50) - 30)).toBeLessThan(1.2);
  });

  it('o furo (o miolo do "O") gira ao contrário; um ponto solto sai', () => {
    const ring = (x: number, y: number) => Math.min(30.5 - Math.hypot(x - 40, y - 40), Math.hypot(x - 40, y - 40) - 13.5);
    const a = draw(80, 80, ring);
    a[2 * 80 + 2] = 255; // sujeira de um pixel
    const loops = traceAlpha(a, 80, 80);
    expect(loops).toHaveLength(2);
    const areas = loops.map((l) => signedArea(l.map((v) => v * 80))).sort((x, y) => x - y);
    expect(areas[0]).toBeLessThan(0);
    expect(areas[1]).toBeGreaterThan(0);
    expect(Math.abs(Math.abs(areas[0]) - Math.PI * 196)).toBeLessThan(Math.PI * 196 * 0.03);
  });

  it('imagem toda opaca (uma foto) vira um retângulo na borda da imagem; transparente, nada', () => {
    const loops = traceAlpha(new Uint8Array(64 * 32).fill(255), 64, 32);
    expect(loops).toHaveLength(1);
    const l = loops[0];
    const xs = l.filter((_, i) => i % 2 === 0);
    const ys = l.filter((_, i) => i % 2 === 1);
    expect(Math.min(...xs)).toBeCloseTo(0, 2);
    expect(Math.max(...xs)).toBeCloseTo(1, 2);
    expect(Math.min(...ys)).toBeCloseTo(0, 2);
    expect(Math.max(...ys)).toBeCloseTo(1, 2);
    expect(l.length / 2).toBeLessThanOrEqual(8);
    expect(traceAlpha(new Uint8Array(64 * 32), 64, 32)).toEqual([]);
  });

  it('o teto de pontos aperta a simplificação', () => {
    // Muitas bolinhas: o contorno exato passaria do teto.
    const dots = (x: number, y: number) => (Math.hypot((x % 10) - 5, (y % 10) - 5) < 4 ? 1 : 0);
    const loops = traceAlpha(draw(200, 200, dots), 200, 200, { maxPoints: 1000 });
    expect(loops.length).toBeGreaterThan(100);
    expect(loops.reduce((s, l) => s + l.length / 2, 0)).toBeLessThanOrEqual(1000);
    // Cada bolinha que ficou continua com pelo menos 3 pontos.
    expect(loops.every((l) => l.length >= 6)).toBe(true);
  });
});

describe('volume da imagem: a lateral', () => {
  it('as paredes olham para fora do logo e para dentro do furo; a frente fica em z = 0', () => {
    const ring = (x: number, y: number) => Math.min(30.5 - Math.hypot(x - 40, y - 40), Math.hypot(x - 40, y - 40) - 13.5);
    const loops = traceAlpha(draw(80, 80, ring), 80, 80);
    // Plano 160×160 px no projeto (o dobro da imagem lida), 20 px de espessura.
    const m = sideWalls(loops, 160, 160, 20);
    expect(m.position.length).toBe(m.normal.length);
    expect(m.uv.length / 2).toBe(m.position.length / 3);
    let outward = 0;
    let inward = 0;
    for (let i = 0; i < m.position.length; i += 3) {
      const [x, y, z] = [m.position[i], m.position[i + 1], m.position[i + 2]];
      expect(z === 0 || z === -20).toBe(true);
      const r = Math.hypot(x, y);
      const dot = (x * m.normal[i] + y * m.normal[i + 1]) / r;
      // Parede de fora (raio 60) aponta para fora; a do furo (raio 28) aponta para o meio.
      if (r > 44) {
        expect(dot).toBeGreaterThan(0.8);
        outward++;
      } else {
        expect(dot).toBeLessThan(-0.8);
        inward++;
      }
    }
    expect(outward).toBeGreaterThan(0);
    expect(inward).toBeGreaterThan(0);
  });

  it('as faces estão no sentido que a placa de vídeo desenha (anti-horário visto de fora)', () => {
    const m = sideWalls(traceAlpha(draw(40, 40, disc(20, 20, 12)), 40, 40), 40, 40, 10);
    for (let t = 0; t < m.position.length; t += 9) {
      const p = (k: number) => [m.position[t + k * 3], m.position[t + k * 3 + 1], m.position[t + k * 3 + 2]];
      const [a, b, c] = [p(0), p(1), p(2)];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      // A normal geométrica do triângulo concorda com a normal da luz.
      expect(n[0] * m.normal[t] + n[1] * m.normal[t + 1]).toBeGreaterThan(0);
    }
  });

  it('a cor da beirada se espalha para o transparente e tudo fica opaco', () => {
    // 4×1: vermelho visível, depois três transparentes com lixo preto.
    const px = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 10, 9, 9, 9, 0]);
    bleedColors(px, 4, 1);
    expect([...px]).toEqual([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]);
    const none = new Uint8ClampedArray(8);
    bleedColors(none, 2, 1);
    expect([...none]).toEqual([128, 128, 128, 255, 128, 128, 128, 255]);
  });

  it('a cor pode se espalhar só perto da beirada, igual até ali', () => {
    const row = [200, 10, 20, 255, ...Array.from({ length: 5 }, () => [0, 0, 0, 0]).flat()];
    const near = new Uint8ClampedArray(row);
    bleedColors(near, 6, 1, undefined, 2);
    const at = (i: number) => [...near.slice(i * 4, i * 4 + 4)];
    expect([1, 2].map(at)).toEqual([
      [200, 10, 20, 255],
      [200, 10, 20, 255],
    ]);
    expect(at(3)).toEqual([0, 0, 0, 255]);
  });
});
