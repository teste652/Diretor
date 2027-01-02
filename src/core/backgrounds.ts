// Fundos prontos (Adicionar › Fundos): cores lisas, degradês, grids (quadriculado sobre fundo colorido),
// pontos, xadrez, listras e fundos que se mexem (degradê girando, luzes de aurora, grid andando, grade retrô). Cada
// fundo vira uma forma comum do tamanho do quadro, marcada "atrás do vídeo" (fica embaixo de tudo, inclusive do
// vídeo), editável à mão: as cores, o tamanho dos quadrados, o movimento.
//
// Aqui ficam os modelos, a operação addBackground (que monta a forma) e o desenho do quadriculado e das luzes, que o
// paintShape (render.ts) chama dentro da forma.

import { forgetOnCanvasLoss } from './lostCanvases';
import type { Op } from './operations';
import { type PatternType, type Project, type ShapePattern, type ShapeSpec, newId, projectDuration } from './model';
import { withAlpha } from './textFxRender';
import { bornWidth } from './thinLines';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export type BackgroundGroup = 'cores' | 'degrades' | 'grids' | 'animados';
export const BACKGROUND_GROUPS: { id: BackgroundGroup; label: string }[] = [
  { id: 'cores', label: 'Cores' },
  { id: 'degrades', label: 'Degradês' },
  { id: 'grids', label: 'Grids' },
  { id: 'animados', label: 'Animados' },
];

export interface BackgroundDef {
  id: string;
  group: BackgroundGroup;
  label: string;
  /** As cores do modelo, na ordem em que a operação aceita trocar (colors). */
  colors: string[];
  /** O nome de cada cor (para a IA e a dica). */
  colorLabels: string[];
  /** A forma (sem o tamanho): `u` é a escala do quadro (o lado menor ÷ 1080) para o tamanho dos quadrados. */
  shape: (colors: string[], u: number) => Partial<ShapeSpec>;
}

/** Quadriculado com o tamanho em px de um quadro de 1080 no lado menor (acompanha o tamanho do vídeo). */
const pat = (type: PatternType, color: string, size: number, width: number, u: number, extra: Partial<ShapePattern> = {}): ShapePattern => ({
  type,
  color,
  size: Math.round(size * u * 10) / 10,
  width: Math.max(0.5, Math.round(width * u * 10) / 10),
  ...extra,
  ...(extra.moveX ? { moveX: Math.round(extra.moveX * u) } : {}),
  ...(extra.moveY ? { moveY: Math.round(extra.moveY * u) } : {}),
});

const SOLIDS: [string, string, string][] = [
  ['preto', 'Preto', '#0b0b0f'],
  ['branco', 'Branco', '#ffffff'],
  ['creme', 'Creme', '#f5efe6'],
  ['cinza', 'Cinza', '#3a3f47'],
  ['vermelho', 'Vermelho', '#e5383b'],
  ['laranja', 'Laranja', '#ff7a1a'],
  ['amarelo', 'Amarelo', '#ffd400'],
  ['verde', 'Verde', '#2ecc71'],
  ['limao', 'Verde-limão', '#b8f400'],
  ['azul', 'Azul', '#1f6feb'],
  ['bebe', 'Azul-bebê', '#a7d8ff'],
  ['roxo', 'Roxo', '#7c3aed'],
  ['lilas', 'Lilás', '#c4b5fd'],
  ['rosa', 'Rosa', '#ff4fa3'],
  ['rosa-bebe', 'Rosa-bebê', '#ffc6dd'],
  ['marrom', 'Marrom', '#6b4226'],
];

/** Degradê: as cores de uma ponta à outra (a do meio, quando há, no meio). */
const grad = (c: string[], angle: number, radial = false): Partial<ShapeSpec> => ({
  color: c[0],
  color2: c[1],
  ...(c[2] ? { color3: c[2] } : {}),
  angle,
  ...(radial ? { radial: true } : {}),
});

export const BACKGROUNDS: BackgroundDef[] = [
  ...SOLIDS.map(([id, label, color]): BackgroundDef => ({ id: `cor-${id}`, group: 'cores', label, colors: [color], colorLabels: ['Cor'], shape: (c) => ({ color: c[0] }) })),
  // ---------- degradês ----------
  { id: 'por-do-sol', group: 'degrades', label: 'Pôr do sol', colors: ['#3a1c71', '#ffaf7b', '#d76d77'], colorLabels: ['Cima', 'Baixo', 'Meio'], shape: (c) => grad(c, 90) },
  { id: 'oceano', group: 'degrades', label: 'Oceano', colors: ['#0f2027', '#2c5364', '#203a43'], colorLabels: ['Cima', 'Baixo', 'Meio'], shape: (c) => grad(c, 90) },
  { id: 'neon', group: 'degrades', label: 'Neon', colors: ['#7f00ff', '#e100ff'], colorLabels: ['Começo', 'Fim'], shape: (c) => grad(c, 45) },
  { id: 'pessego', group: 'degrades', label: 'Pêssego', colors: ['#ffecd2', '#fcb69f'], colorLabels: ['Começo', 'Fim'], shape: (c) => grad(c, 90) },
  { id: 'menta', group: 'degrades', label: 'Menta', colors: ['#43e97b', '#38f9d7'], colorLabels: ['Começo', 'Fim'], shape: (c) => grad(c, 135) },
  { id: 'ceu', group: 'degrades', label: 'Céu', colors: ['#2193b0', '#6dd5ed'], colorLabels: ['Cima', 'Baixo'], shape: (c) => grad(c, 90) },
  { id: 'fogo', group: 'degrades', label: 'Fogo', colors: ['#f12711', '#f5af19'], colorLabels: ['Começo', 'Fim'], shape: (c) => grad(c, 60) },
  { id: 'uva', group: 'degrades', label: 'Uva', colors: ['#41295a', '#2f0743'], colorLabels: ['Começo', 'Fim'], shape: (c) => grad(c, 45) },
  { id: 'holografico', group: 'degrades', label: 'Holográfico', colors: ['#a1c4fd', '#fbc2eb', '#c2e9fb'], colorLabels: ['Começo', 'Fim', 'Meio'], shape: (c) => grad(c, 120) },
  { id: 'algodao-doce', group: 'degrades', label: 'Algodão-doce', colors: ['#fbc2eb', '#a6c1ee'], colorLabels: ['Começo', 'Fim'], shape: (c) => grad(c, 135) },
  { id: 'noite', group: 'degrades', label: 'Noite', colors: ['#1e293b', '#020617'], colorLabels: ['Meio', 'Borda'], shape: (c) => grad(c, 90, true) },
  { id: 'holofote', group: 'degrades', label: 'Holofote', colors: ['#4b3fa8', '#0a0a1a'], colorLabels: ['Meio', 'Borda'], shape: (c) => grad(c, 90, true) },
  // ---------- grids ----------
  { id: 'grid-azul', group: 'grids', label: 'Grid azul', colors: ['#2f7bff', '#0b3d99', '#ffffff59'], colorLabels: ['Meio', 'Borda', 'Linhas'], shape: (c, u) => ({ ...grad([c[0], c[1]], 90, true), pattern: pat('grid', c[2], 90, 3, u) }) },
  { id: 'grid-rosa', group: 'grids', label: 'Grid rosa', colors: ['#ff9fd0', '#ff5fa8', '#ffffff8c'], colorLabels: ['Meio', 'Borda', 'Linhas'], shape: (c, u) => ({ ...grad([c[0], c[1]], 90, true), pattern: pat('grid', c[2], 90, 2, u) }) },
  { id: 'grid-preto', group: 'grids', label: 'Grid preto', colors: ['#1b1d24', '#07080b', '#ffffff40'], colorLabels: ['Meio', 'Borda', 'Linhas'], shape: (c, u) => ({ ...grad([c[0], c[1]], 90, true), pattern: pat('grid', c[2], 80, 2, u, { fade: 0.6 }) }) },
  { id: 'grid-neon', group: 'grids', label: 'Grid neon', colors: ['#2a0a4a', '#05010d', '#ff3df2aa'], colorLabels: ['Meio', 'Borda', 'Linhas'], shape: (c, u) => ({ ...grad([c[0], c[1]], 90, true), pattern: pat('grid', c[2], 100, 2.5, u, { fade: 0.7 }) }) },
  { id: 'grid-hacker', group: 'grids', label: 'Grid hacker', colors: ['#03140a', '#010402', '#22ff8870'], colorLabels: ['Meio', 'Borda', 'Linhas'], shape: (c, u) => ({ ...grad([c[0], c[1]], 90, true), pattern: pat('grid', c[2], 70, 2, u, { fade: 0.5 }) }) },
  { id: 'papel', group: 'grids', label: 'Papel quadriculado', colors: ['#fdfcf7', '#9cc3e6aa'], colorLabels: ['Papel', 'Linhas'], shape: (c, u) => ({ color: c[0], pattern: pat('grid', c[1], 54, 1.5, u) }) },
  { id: 'pontos', group: 'grids', label: 'Pontos', colors: ['#111318', '#ffffff5c'], colorLabels: ['Fundo', 'Pontos'], shape: (c, u) => ({ color: c[0], pattern: pat('dots', c[1], 60, 9, u) }) },
  { id: 'cruzes', group: 'grids', label: 'Cruzes', colors: ['#0f172a', '#ffffff66'], colorLabels: ['Fundo', 'Cruzes'], shape: (c, u) => ({ color: c[0], pattern: pat('cross', c[1], 90, 4, u) }) },
  { id: 'xadrez', group: 'grids', label: 'Xadrez', colors: ['#ffffff', '#111111'], colorLabels: ['Casas claras', 'Casas escuras'], shape: (c, u) => ({ color: c[0], pattern: pat('checker', c[1], 120, 1, u) }) },
  { id: 'xadrez-rosa', group: 'grids', label: 'Xadrez rosa', colors: ['#ffd6e8', '#ffaed0'], colorLabels: ['Casas claras', 'Casas escuras'], shape: (c, u) => ({ color: c[0], pattern: pat('checker', c[1], 140, 1, u) }) },
  { id: 'listras', group: 'grids', label: 'Listras', colors: ['#ffd400', '#111111'], colorLabels: ['Fundo', 'Listras'], shape: (c, u) => ({ color: c[0], pattern: pat('diagonal', c[1], 90, 32, u) }) },
  { id: 'tv', group: 'grids', label: 'Linhas de TV', colors: ['#1a2a3a', '#05080c', '#ffffff14'], colorLabels: ['Meio', 'Borda', 'Linhas'], shape: (c, u) => ({ ...grad([c[0], c[1]], 90, true), pattern: pat('lines', c[2], 7, 2.5, u) }) },
  // ---------- animados ----------
  { id: 'degrade-girando', group: 'animados', label: 'Degradê girando', colors: ['#ff6a88', '#00d4ff', '#6a5cff'], colorLabels: ['Começo', 'Fim', 'Meio'], shape: (c) => ({ ...grad(c, 0), spin: 24 }) },
  { id: 'aurora', group: 'animados', label: 'Aurora', colors: ['#050816', '#00ffa3', '#7b61ff', '#00b3ff'], colorLabels: ['Fundo', 'Luz 1', 'Luz 2', 'Luz 3'], shape: (c) => ({ color: c[0], lights: { colors: c.slice(1), speed: 1 } }) },
  { id: 'lava', group: 'animados', label: 'Lava', colors: ['#1a0500', '#ff4d00', '#ff0080', '#ffb800'], colorLabels: ['Fundo', 'Luz 1', 'Luz 2', 'Luz 3'], shape: (c) => ({ color: c[0], lights: { colors: c.slice(1), speed: 1.2 } }) },
  { id: 'sonho', group: 'animados', label: 'Sonho', colors: ['#fdf2f8', '#ffb3e6', '#b3d9ff', '#fff1b3'], colorLabels: ['Fundo', 'Luz 1', 'Luz 2', 'Luz 3'], shape: (c) => ({ color: c[0], lights: { colors: c.slice(1), speed: 0.8 } }) },
  { id: 'grid-andando', group: 'animados', label: 'Grid andando', colors: ['#101827', '#03050a', '#5eead480'], colorLabels: ['Meio', 'Borda', 'Linhas'], shape: (c, u) => ({ ...grad([c[0], c[1]], 90, true), pattern: pat('grid', c[2], 90, 2.5, u, { fade: 0.6, moveX: 40, moveY: 40 }) }) },
  { id: 'pontos-subindo', group: 'animados', label: 'Pontos subindo', colors: ['#0b1020', '#ffffff5c'], colorLabels: ['Fundo', 'Pontos'], shape: (c, u) => ({ color: c[0], pattern: pat('dots', c[1], 64, 9, u, { moveY: -50 }) }) },
  { id: 'listras-correndo', group: 'animados', label: 'Listras correndo', colors: ['#111111', '#ffd400'], colorLabels: ['Fundo', 'Listras'], shape: (c, u) => ({ color: c[0], pattern: pat('diagonal', c[1], 90, 28, u, { moveX: 90 }) }) },
  { id: 'grade-retro', group: 'animados', label: 'Grade retrô', colors: ['#0a0018', '#0a0018', '#ff3da5', '#ff3df2'], colorLabels: ['Céu', 'Chão', 'Horizonte', 'Linhas'], shape: (c, u) => ({ ...grad([c[0], c[1], c[2]], 90), pattern: pat('perspective', c[3], 120, 2.5, u, { moveY: 60 }) }) },
  { id: 'holo-girando', group: 'animados', label: 'Holográfico girando', colors: ['#a1c4fd', '#c2e9fb', '#fbc2eb'], colorLabels: ['Começo', 'Fim', 'Meio'], shape: (c) => ({ ...grad(c, 0), spin: 30 }) },
];

export const BACKGROUND_IDS = BACKGROUNDS.map((b) => b.id);
export const backgroundDef = (id: string): BackgroundDef | undefined => BACKGROUNDS.find((b) => b.id === id);

/** Os campos da operação addBackground (um `type`, para caber no tipo Op). */
export type AddBackgroundSpec = {
  background: string;
  /** Onde começa (segundos da linha do tempo; sem: 0). */
  at?: number;
  /** Quanto dura (sem: até o fim do projeto, ou 10 s num projeto vazio). */
  duration?: number;
  id?: string;
  /** As cores no lugar das do modelo, na ordem dele. */
  colors?: string[];
};

export const BACKGROUND_DEFAULT_DURATION = 10;

/** A duração do fundo que começa em `at` sem duração pedida: até o fim do que já existe, ou 10 s. */
export function backgroundDuration(p: Project, at: number): number {
  const end = projectDuration(p);
  return Math.round((end - at > 0.5 ? end - at : BACKGROUND_DEFAULT_DURATION) * 1000) / 1000;
}

/** A operação do fundo: uma forma do tamanho do quadro, atrás do vídeo. */
export function backgroundOps(p: Project, s: AddBackgroundSpec): Op[] {
  const def = backgroundDef(s.background)!;
  const { width: W, height: H } = p.settings;
  const u = Math.min(W, H) / 1080;
  const colors = def.colors.map((c, i) => s.colors?.[i] ?? c);
  const at = s.at ?? 0;
  const duration = s.duration ?? backgroundDuration(p, at);
  const shape: Partial<ShapeSpec> = { type: 'rect', width: W, height: H, radius: 0, ...def.shape(colors, u) };
  // Em vídeo em pé, as linhas nascem na espessura que aguenta a compressão das redes.
  const pt = shape.pattern;
  if (pt) shape.pattern = { ...pt, width: bornWidth(p, pt.type, pt.width, pt.size) };
  return [{ op: 'addClip', clip: { kind: 'shape', id: s.id ?? newId('shp'), name: `Fundo: ${def.label}`, start: at, duration, shape, behind: true } }];
}

// ---------- desenho ----------

const mod = (a: number, b: number) => ((a % b) + b) % b;

/** O desenho muda com o tempo (quadriculado andando, degradê girando, luzes): a imagem guardada não serve. */
export function shapeMoves(sh: ShapeSpec): boolean {
  return !!(sh.spin || sh.lights?.colors.length || (sh.pattern && (sh.pattern.moveX || sh.pattern.moveY)) || (sh.stroke && sh.dash && sh.dashMove));
}

/** O azulejo da textura de papel, parado (o mesmo em toda prévia e exportação). */
const PAPER = 256;
const papers = new Map<string, OffscreenCanvas>();
forgetOnCanvasLoss(() => papers.clear());
function paperTile(color: string): OffscreenCanvas | null {
  let cv = papers.get(color);
  if (cv) return cv;
  cv = new OffscreenCanvas(PAPER, PAPER);
  const g = cv.getContext('2d');
  if (!g) return null;
  drawPaper(g, PAPER, toRgb(color));
  papers.set(color, cv);
  return cv;
}
/**
 * Grão fino e, por cima, fibras curvas claras que se cruzam (as da imagem que deu origem ao estilo Animação Nutshell: quase
 * somem na roupa clara e aparecem no cabelo escuro). Não usa nada de fora da função: a folha de conferência desenha com ela.
 */
export function drawPaper(g: Ctx2D, side: number, [r, gg, b]: [number, number, number]): void {
  let a = 20270101;
  const rnd = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const raw = Float32Array.from({ length: side * side }, () => rnd() - 0.5);
  const img = g.createImageData(side, side);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      // Cada ponto com a média dos vizinhos, dando a volta nas bordas (o azulejo emenda sem linha).
      let near = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) near += raw[((y + j + side) % side) * side + ((x + i + side) % side)];
      const v = raw[y * side + x] * 0.4 + near * 0.2;
      img.data.set([...(v > 0 ? [255, 255, 255] : [r, gg, b]), Math.min(255, Math.abs(v) * (v > 0 ? 200 : 130))], (y * side + x) * 4);
    }
  g.putImageData(img, 0, 0);
  g.lineCap = 'round';
  for (let n = 0; n < (side * side) / 55; n++) {
    const [x, y, turn, long, bend] = [rnd() * side, rnd() * side, rnd() * Math.PI * 2, 8 + rnd() * 15, (rnd() - 0.5) * 16];
    const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
    g.strokeStyle = n % 5 ? `rgba(255,255,255,${0.3 + rnd() * 0.6})` : `rgba(${r},${gg},${b},${0.1 + rnd() * 0.25})`;
    g.lineWidth = 0.5 + rnd() * 0.5;
    for (const ox of [-side, 0, side])
      for (const oy of [-side, 0, side]) {
        if (Math.abs(x + ox - side / 2) > side || Math.abs(y + oy - side / 2) > side) continue;
        g.beginPath();
        g.moveTo(x + ox - (dx * long) / 2, y + oy - (dy * long) / 2);
        g.quadraticCurveTo(x + ox - dy * bend, y + oy + dx * bend, x + ox + (dx * long) / 2, y + oy + (dy * long) / 2);
        g.stroke();
      }
  }
}
function toRgb(color: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})/i.exec(color);
  return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) as [number, number, number] : [0, 0, 0];
}
function paintPaper(ctx: Ctx2D, pt: ShapePattern, x: number, y: number, w: number, h: number, sc: number): void {
  const tile = paperTile(pt.color);
  if (!tile) return;
  // `size` é o grão em px do vídeo: 2 no fino; o azulejo nunca fica menor que 64 px (muitas cópias numa prévia pequena).
  const side = Math.max(64, (PAPER * pt.size * sc) / 2);
  ctx.save();
  ctx.globalAlpha *= Math.min(1, pt.width / 100);
  for (let ty = y; ty < y + h; ty += side) for (let tx = x; tx < x + w; tx += side) ctx.drawImage(tile, tx, ty, side, side);
  ctx.restore();
}

/**
 * O quadriculado (grid, pontos, cruzes, xadrez, linhas, listras ou grade em perspectiva) dentro do retângulo
 * (x, y, w, h), já recortado pela forma por quem chama. `sc` é a escala da forma (px na tela ÷ px da forma) e `local`
 * o tempo do clipe (o movimento). As linhas passam pelo meio da forma: o quadro fica centrado.
 */
export function paintPattern(ctx: Ctx2D, pt: ShapePattern, x: number, y: number, w: number, h: number, sc: number, local: number, react?: Reaction | null): void {
  const cell = Math.max(2, pt.size * sc);
  const lw = Math.max(0.5, pt.width * sc);
  const cx = x + w / 2;
  const cy = y + h / 2;
  let paint: string | CanvasGradient = pt.color;
  if (pt.fade && pt.fade > 0) {
    // Some perto das bordas: do meio (a cor) para fora (a mesma cor transparente).
    const R = Math.hypot(w, h) / 2;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
    g.addColorStop(0, pt.color);
    g.addColorStop(Math.max(0, 1 - pt.fade), pt.color);
    g.addColorStop(1, withAlpha(ctx, pt.color, 0));
    paint = g;
  }
  if (pt.type === 'paper') {
    paintPaper(ctx, pt, x, y, w, h, sc);
    return;
  }
  ctx.fillStyle = paint;
  ctx.strokeStyle = paint;
  const mvx = (pt.moveX ?? 0) * local * sc;
  const mvy = (pt.moveY ?? 0) * local * sc;

  if (pt.type === 'perspective') {
    paintPerspective(ctx, pt, x, y, w, h, cell, lw, mvy);
    return;
  }
  // O xadrez repete a cada duas casas (a cor das casas não troca ao andar).
  const per = pt.type === 'checker' ? cell * 2 : cell;
  const ox = cx + mod(mvx, per);
  const oy = cy + mod(mvy, per);
  // A primeira linha antes da borda (as linhas passam por ox + n × casa).
  const sx = ox - Math.ceil((ox - x) / cell + 1) * cell;
  const sy = oy - Math.ceil((oy - y) / cell + 1) * cell;
  const ex = x + w + cell;
  const ey = y + h + cell;
  switch (pt.type) {
    case 'grid':
      for (let X = sx; X <= ex; X += cell) ctx.fillRect(X - lw / 2, y, lw, h);
      for (let Y = sy; Y <= ey; Y += cell) ctx.fillRect(x, Y - lw / 2, w, lw);
      break;
    case 'lines':
      for (let Y = sy; Y <= ey; Y += cell) ctx.fillRect(x, Y - lw / 2, w, lw);
      break;
    case 'dots': {
      // Os pontos que a onda alcança saem um a um (cada um com o lugar, o tamanho e a força dele); os outros, juntos.
      const moved: { X: number; Y: number; q: number }[] = [];
      ctx.beginPath();
      for (let X = sx; X <= ex; X += cell)
        for (let Y = sy; Y <= ey; Y += cell) {
          const q = react ? reactionAmount(react, X, Y) : 0;
          if (q > 0) {
            moved.push({ X, Y, q });
            continue;
          }
          ctx.moveTo(X + lw / 2, Y);
          ctx.arc(X, Y, lw / 2, 0, Math.PI * 2);
        }
      ctx.fill();
      if (react && moved.length) {
        const [r, g, b, a] = rgbaOf(ctx, pt.color);
        const R = Math.hypot(w, h) / 2;
        ctx.save();
        ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
        for (const { X, Y, q } of moved) {
          const D = Math.hypot(X - react.x, Y - react.y);
          const push = D > 1e-6 ? (react.force * q) / D : 0;
          const [px, py] = [X + (X - react.x) * push, Y + (Y - react.y) * push];
          // Com "some perto das bordas", o ponto continua sumindo no lugar em que está.
          const edge = pt.fade && pt.fade > 0 ? Math.min(1, Math.max(0, (1 - Math.hypot(px - cx, py - cy) / R) / pt.fade)) : 1;
          ctx.globalAlpha = Math.min(1, a + react.glow * q) * edge;
          ctx.beginPath();
          ctx.arc(px, py, (lw / 2) * (1 + react.grow * q), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      break;
    }
    case 'cross': {
      const arm = cell * 0.16 + lw;
      for (let X = sx; X <= ex; X += cell)
        for (let Y = sy; Y <= ey; Y += cell) {
          ctx.fillRect(X - arm, Y - lw / 2, arm * 2, lw);
          ctx.fillRect(X - lw / 2, Y - arm, lw, arm * 2);
        }
      break;
    }
    case 'checker':
      for (let X = sx; X <= ex; X += cell)
        for (let Y = sy; Y <= ey; Y += cell) if ((Math.round((X - ox) / cell) + Math.round((Y - oy) / cell)) & 1) ctx.fillRect(X, Y, cell, cell);
      break;
    case 'diagonal': {
      // Listras a 45°: cada uma é a linha x − y = constante, com a espessura pedida.
      ctx.lineWidth = lw;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      const start = sx - h - cell;
      for (let X = start; X <= ex + cell; X += cell) {
        ctx.moveTo(X, y + h + 1);
        ctx.lineTo(X + h + 2, y - 1);
      }
      ctx.stroke();
      break;
    }
    default:
      break;
  }
}

/** O círculo que passa pelos pontos (no mesmo espaço em que eles são desenhados) e os números da reação. */
export interface Reaction {
  x: number;
  y: number;
  r: number;
  band: number;
  force: number;
  grow: number;
  glow: number;
}

/** Quanto o ponto em (X, Y) reage (0 a 1): 1 em cima da borda do círculo, 0 a uma faixa de distância dela, com a subida suave. */
export function reactionAmount(re: Reaction, X: number, Y: number): number {
  const u = Math.max(0, 1 - Math.abs(Math.hypot(X - re.x, Y - re.y) - re.r) / Math.max(1e-6, re.band));
  return u * u * (3 - 2 * u);
}

/** A cor em números (vermelho, verde, azul de 0 a 255 e a opacidade de 0 a 1), do jeito que o canvas entende. */
function rgbaOf(ctx: Ctx2D, color: string): [number, number, number, number] {
  const prev = ctx.fillStyle;
  ctx.fillStyle = '#000000';
  ctx.fillStyle = color;
  const norm = String(ctx.fillStyle);
  ctx.fillStyle = prev;
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(norm);
  if (m) return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16), 1];
  const r = /^rgba?\(([^,]+),([^,]+),([^,)]+)(?:,([^)]+))?\)$/i.exec(norm.replace(/\s+/g, ''));
  return r ? [Number(r[1]), Number(r[2]), Number(r[3]), r[4] !== undefined ? Number(r[4]) : 1] : [255, 255, 255, 1];
}

/** Grade retrô: o chão quadriculado da metade de baixo, com as linhas fugindo para o horizonte e vindo para perto. */
function paintPerspective(ctx: Ctx2D, pt: ShapePattern, x: number, y: number, w: number, h: number, cell: number, lw: number, mv: number): void {
  const horizon = y + h * 0.5;
  const depth = y + h - horizon;
  const cx = x + w / 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, horizon, w, depth + 1);
  ctx.clip();
  // As linhas que fogem: abertas embaixo, juntas no horizonte.
  const spread = cell * 1.6;
  const n = Math.ceil(w / 2 / (cell * 0.15)) + 2;
  ctx.lineWidth = lw;
  ctx.beginPath();
  for (let i = -n; i <= n; i++) {
    const bx = cx + i * spread;
    if (Math.abs(i * cell * 0.15) > w) continue;
    ctx.moveTo(cx + i * cell * 0.15, horizon);
    ctx.lineTo(bx, y + h);
  }
  ctx.stroke();
  // As linhas de lado, mais juntas perto do horizonte; andam para perto (o chão passando).
  const rows = 12;
  const phase = mod(mv / cell, 1);
  for (let j = 0; j <= rows; j++) {
    const d = (j + phase) / rows;
    if (d <= 0 || d > 1.0001) continue;
    const yy = horizon + depth * Math.pow(d, 2.2);
    const a0 = ctx.globalAlpha;
    ctx.globalAlpha = a0 * Math.min(1, 0.25 + d);
    ctx.fillRect(x, yy - (lw * (0.4 + d)) / 2, w, lw * (0.4 + d));
    ctx.globalAlpha = a0;
  }
  ctx.restore();
}

/** Luzes de aurora: manchas suaves de cor passeando dentro do retângulo (recortado pela forma por quem chama). */
export function paintLights(ctx: Ctx2D, sh: ShapeSpec, x: number, y: number, w: number, h: number, local: number): void {
  const L = sh.lights;
  if (!L?.colors.length) return;
  const sp = L.speed;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const R = Math.max(w, h) * 0.55;
  L.colors.forEach((color, i) => {
    const px = cx + Math.cos(local * 0.35 * sp + i * 2.4) * w * 0.3 + Math.sin(local * 0.21 * sp + i) * w * 0.08;
    const py = cy + Math.sin(local * 0.29 * sp + i * 1.7) * h * 0.3;
    const g = ctx.createRadialGradient(px, py, 0, px, py, R);
    g.addColorStop(0, withAlpha(ctx, color, 0.85));
    g.addColorStop(0.45, withAlpha(ctx, color, 0.35));
    g.addColorStop(1, withAlpha(ctx, color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  });
}
