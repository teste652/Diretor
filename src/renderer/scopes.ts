// Medidores da tela Cor, a partir dos pixels do "Depois": forma de onda (luz de
// cada coluna da imagem), vetorscópio (cor: para onde e quanto, com a linha da
// pele) e histograma (vermelho, verde e azul).

const LUMA = [0.2126, 0.7152, 0.0722];

/** Ângulo da linha da pele no vetorscópio (graus a partir do eixo Cb, sentido anti-horário). */
export const SKIN_ANGLE = 123;

function fit(cv: HTMLCanvasElement): { w: number; h: number; dpr: number; ctx: CanvasRenderingContext2D } {
  const r = cv.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(r.width * dpr));
  const h = Math.max(1, Math.round(r.height * dpr));
  if (cv.width !== w || cv.height !== h) {
    cv.width = w;
    cv.height = h;
  }
  return { w, h, dpr, ctx: cv.getContext('2d')! };
}

export function drawWaveform(cv: HTMLCanvasElement, img: ImageData): void {
  const { w, h, dpr, ctx } = fit(cv);
  const { width: iw, height: ih, data } = img;
  // Uma coluna por coluna da amostra (no máximo a largura do canvas), esticada depois: sem listras em tela 2x.
  const cols = Math.max(1, Math.min(w, iw));
  // E no máximo 160 linhas de luz: um degradê de 8 bits não deixa linhas vazias entre os níveis.
  const rows = Math.max(1, Math.min(h, 160));
  const acc = new Float32Array(cols * rows);
  for (let y = 0; y < ih; y++)
    for (let x = 0; x < iw; x++) {
      const i = (y * iw + x) * 4;
      const Y = (LUMA[0] * data[i] + LUMA[1] * data[i + 1] + LUMA[2] * data[i + 2]) / 255;
      const col = Math.min(cols - 1, Math.floor((x / iw) * cols));
      const row = Math.min(rows - 1, Math.max(0, Math.round((1 - Y) * (rows - 1))));
      acc[row * cols + col] += 1;
    }
  const tmp = new OffscreenCanvas(cols, rows);
  const tctx = tmp.getContext('2d')!;
  const out = tctx.createImageData(cols, rows);
  // Quantos pontos cada célula teria se a luz da coluna se espalhasse por igual: a partir daí o traço brilha.
  const avg = (iw * ih) / (cols * rows);
  for (let i = 0; i < cols * rows; i++) {
    const v = 1 - Math.exp(-acc[i] / (avg * 0.9));
    out.data[i * 4] = 60 * v;
    out.data[i * 4 + 1] = 230 * v;
    out.data[i * 4 + 2] = 120 * v;
    out.data[i * 4 + 3] = 255;
  }
  tctx.putImageData(out, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(tmp, 0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = dpr;
  for (const f of [0, 0.25, 0.5, 0.75, 1]) {
    const y = Math.round(f * (h - 1)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
}

export function drawVectorscope(cv: HTMLCanvasElement, img: ImageData): void {
  const { w, h, dpr, ctx } = fit(cv);
  const S = Math.min(w, h);
  const cx = w / 2;
  const cy = h / 2;
  const R = S * 0.46;
  const acc = new Float32Array(w * h);
  const { data } = img;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const Y = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
    const cb = (b - Y) / 1.8556;
    const cr = (r - Y) / 1.5748;
    const x = Math.round(cx + cb * 2 * R);
    const y = Math.round(cy - cr * 2 * R);
    if (x >= 0 && x < w && y >= 0 && y < h) acc[y * w + x] += 1;
  }
  const out = ctx.createImageData(w, h);
  const total = data.length / 4;
  const norm = Math.max(1, total / (w * h) * 6);
  for (let i = 0; i < w * h; i++) {
    const v = 1 - Math.exp(-acc[i] / norm);
    out.data[i * 4] = 230 * v;
    out.data[i * 4 + 1] = 235 * v;
    out.data[i * 4 + 2] = 240 * v;
    out.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = dpr;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.moveTo(cx - R, cy);
  ctx.lineTo(cx + R, cy);
  ctx.moveTo(cx, cy - R);
  ctx.lineTo(cx, cy + R);
  ctx.stroke();
  // Alvos das cores puras (75%), como num vetorscópio de verdade.
  const targets: [string, number, number, number][] = [
    ['R', 0.75, 0, 0],
    ['Am', 0.75, 0.75, 0],
    ['G', 0, 0.75, 0],
    ['Ci', 0, 0.75, 0.75],
    ['B', 0, 0, 0.75],
    ['Mg', 0.75, 0, 0.75],
  ];
  ctx.font = `${Math.round(Math.max(9, Math.min(12, (S / dpr) * 0.05)) * dpr)}px sans-serif`;
  const box = 7 * dpr;
  for (const [name, r, g, b] of targets) {
    const Y = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
    const x = cx + ((b - Y) / 1.8556) * 2 * R;
    const y = cy - ((r - Y) / 1.5748) * 2 * R;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.strokeRect(x - box / 2, y - box / 2, box, box);
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.fillText(name, x + 6 * dpr, y + 4 * dpr);
  }
  // Linha da pele: as peles de todas as cores caem perto dela.
  const a = (SKIN_ANGLE * Math.PI) / 180;
  ctx.strokeStyle = 'rgba(255, 190, 140, 0.75)';
  ctx.setLineDash([4 * dpr, 3 * dpr]);
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(a) * R, cy - Math.sin(a) * R);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255, 190, 140, 0.95)';
  ctx.fillText('pele', cx + Math.cos(a) * R * 0.62 + 6 * dpr, cy - Math.sin(a) * R * 0.62);
}

export function drawHistogram(cv: HTMLCanvasElement, img: ImageData): void {
  const { w, h, ctx } = fit(cv);
  const bins = [new Float32Array(256), new Float32Array(256), new Float32Array(256)];
  const { data } = img;
  for (let i = 0; i < data.length; i += 4) {
    bins[0][data[i]]++;
    bins[1][data[i + 1]]++;
    bins[2][data[i + 2]]++;
  }
  // A escala ignora as pontas (preto e branco puros), para um pico nelas não achatar o resto.
  let max = 1;
  for (const b of bins) for (let i = 2; i < 254; i++) max = Math.max(max, b[i]);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0d0f12';
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'lighter';
  const colors = ['rgba(255,70,70,0.75)', 'rgba(70,220,90,0.75)', 'rgba(70,120,255,0.75)'];
  bins.forEach((b, ch) => {
    ctx.fillStyle = colors[ch];
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i < 256; i++) ctx.lineTo((i / 255) * w, h - Math.min(1, Math.sqrt(b[i] / max)) * (h - 4));
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
  });
  ctx.globalCompositeOperation = 'source-over';
}

/** Os pixels de um canvas reduzidos (os medidores não precisam do quadro inteiro). */
export function scopeSample(src: CanvasImageSource, sw: number, sh: number, maxW = 320): ImageData | null {
  if (!sw || !sh) return null;
  const w = Math.max(1, Math.min(maxW, sw));
  const h = Math.max(1, Math.round((w * sh) / sw));
  const cv = new OffscreenCanvas(w, h);
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}
