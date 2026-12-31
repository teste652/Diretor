// Sons prontos: batida grave, vento de transição, estalo, chiado de TV, jato, cliques... Todos feitos por conta, na hora, a
// partir de ruído e de ondas simples: não vêm de gravação de ninguém (uso livre, sem crédito) e o app não precisa de
// internet nem cresce de tamanho. O mesmo id dá sempre o mesmo som, amostra por amostra.
//
// Aqui só a conta (48 kHz, estéreo). Quem grava o WAV na pasta Música/Diretor é o processo principal (src/main/sounds.ts).

import type { KeySoundKind } from '../typing';

export const SOUND_RATE = 48000;
/** Muda quando um som muda: o arquivo é feito de novo com outro nome. */
export const SOUNDS_VERSION = 1;

export type SoundGroup = 'transicao' | 'impacto' | 'toque' | 'graca' | 'fundo';
export const SOUND_GROUPS: { id: SoundGroup; label: string }[] = [
  { id: 'transicao', label: 'Transições' },
  { id: 'impacto', label: 'Impactos' },
  { id: 'toque', label: 'Toques' },
  { id: 'graca', label: 'Engraçados' },
  { id: 'fundo', label: 'Fundo' },
];

export interface ReadySound {
  id: string;
  label: string;
  group: SoundGroup;
  icon: string;
  /** Quando usar, numa frase. */
  hint: string;
  /** Duração (s). */
  secs: number;
  /** De fundo: a ponta emenda no começo, para pôr um depois do outro. */
  loop?: boolean;
  /** Onde fica o momento forte (s do som): é ele que cai na agulha. Sem: o começo. */
  hit?: number;
  make: (s: Studio) => void;
}

// ---------- ferramentas ----------

const TAU = Math.PI * 2;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Vai de `a` a `b` em escala de frequência. */
const glide = (a: number, b: number, u: number) => a * Math.pow(b / a, clamp01(u));
/** Morro suave: 0 em 0 e 1, com o topo em `at`. */
const hill = (u: number, at = 0.5, sharp = 1) => {
  if (u <= 0 || u >= 1) return 0;
  const x = u < at ? u / at : (1 - u) / (1 - at);
  return Math.pow(0.5 - 0.5 * Math.cos(Math.PI * x), sharp);
};
/** Some sozinho: 1 em 0 e 60 dB a menos em `secs`. */
const decay = (t: number, secs: number) => (t < 0 ? 0 : Math.exp((-6.9 * t) / secs));
const soft = (x: number) => Math.tanh(x);

/** Filtro de dois polos que aceita a frequência mudando a cada amostra. */
class Filter {
  private a = 0;
  private b = 0;
  low = 0;
  band = 0;
  high = 0;
  run(x: number, hz: number, q = 0.7): this {
    const g = Math.tan(Math.PI * Math.min(0.49, Math.max(1, hz) / SOUND_RATE));
    const k = 1 / q;
    const v1 = (this.a + g * (x - this.b)) / (1 + g * (g + k));
    const v2 = this.b + g * v1;
    this.a = 2 * v1 - this.a;
    this.b = 2 * v2 - this.b;
    this.low = v2;
    this.band = v1 * k;
    this.high = x - k * v1 - v2;
    return this;
  }
}

/** A mesa de um som: os dois canais, o sorteio dele e como escrever nele. */
export class Studio {
  readonly n: number;
  readonly L: Float32Array;
  readonly R: Float32Array;
  private x: number;
  constructor(secs: number, seed: number) {
    this.n = Math.round(secs * SOUND_RATE);
    this.L = new Float32Array(this.n);
    this.R = new Float32Array(this.n);
    this.x = seed >>> 0 || 1;
  }
  /** Sorteio de 0 a 1. */
  rnd = (): number => {
    this.x ^= this.x << 13;
    this.x >>>= 0;
    this.x ^= this.x >>> 17;
    this.x ^= this.x << 5;
    this.x >>>= 0;
    return this.x / 4294967296;
  };
  noise = (): number => this.rnd() * 2 - 1;
  /** Soma em todas as amostras: `f` recebe o tempo (s) e o andamento (0 a 1) e devolve [esquerda, direita] ou um valor só. */
  add(f: (t: number, u: number, i: number) => number | [number, number]): void {
    for (let i = 0; i < this.n; i++) {
      const v = f(i / SOUND_RATE, i / this.n, i);
      if (typeof v === 'number') {
        this.L[i] += v;
        this.R[i] += v;
      } else {
        this.L[i] += v[0];
        this.R[i] += v[1];
      }
    }
  }
  /** Um pedaço curto a partir de `at` (s), com `secs` de duração, no lugar `pan` (−1 esquerda, 1 direita). */
  hit(at: number, secs: number, f: (t: number) => number, pan = 0): void {
    const a = Math.round(at * SOUND_RATE);
    const m = Math.round(secs * SOUND_RATE);
    const l = Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
    const r = Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
    for (let i = 0; i < m && a + i < this.n; i++) {
      if (a + i < 0) continue;
      const v = f(i / SOUND_RATE);
      this.L[a + i] += v * l;
      this.R[a + i] += v * r;
    }
  }
  /** Sala: uma cauda de ecos desencontrados nos dois lados, que some em `secs`. */
  room(secs: number, wet: number, tone = 3500): void {
    const make = (src: Float32Array, times: number[]) => {
      const out = new Float32Array(this.n);
      const lines = times.map((ms) => ({ buf: new Float32Array(Math.round((ms / 1000) * SOUND_RATE)), k: 0, g: Math.pow(10, (-3 * ms) / 1000 / secs), f: new Filter() }));
      for (let i = 0; i < this.n; i++) {
        let sum = 0;
        for (const d of lines) {
          const y = d.buf[d.k];
          sum += y;
          d.buf[d.k] = src[i] + d.f.run(y, tone, 0.6).low * d.g;
          d.k = (d.k + 1) % d.buf.length;
        }
        out[i] = sum / lines.length;
      }
      // Dois passes que espalham os ecos (sem eles, a cauda soa como uma mola).
      for (const [ms, g] of [[5.3, 0.6], [1.7, 0.6]]) {
        const buf = new Float32Array(Math.round((ms / 1000) * SOUND_RATE));
        let k = 0;
        for (let i = 0; i < this.n; i++) {
          const y = buf[k];
          const v = out[i] + y * g;
          buf[k] = v;
          out[i] = y - v * g;
          k = (k + 1) % buf.length;
        }
      }
      return out;
    };
    const wl = make(this.L, [29.7, 37.1, 41.1, 43.7, 53.3, 61.7]);
    const wr = make(this.R, [31.3, 35.9, 42.7, 47.9, 51.1, 63.1]);
    for (let i = 0; i < this.n; i++) {
      this.L[i] += wl[i] * wet;
      this.R[i] += wr[i] * wet;
    }
  }
}

/** Ruído estéreo: uma parte igual nos dois lados e uma parte só de cada um (o som abre sem ficar em dois lugares). */
const wide = (s: Studio, side = 0.6): (() => [number, number]) => () => {
  const m = s.noise() * (1 - side);
  return [m + s.noise() * side, m + s.noise() * side];
};

/** Vento de transição: ruído numa faixa que sobe e desce, indo de um lado para o outro. */
function whoosh(s: Studio, o: { lo: number; hi: number; at: number; sharp: number; pan: number; q: number }): void {
  const n = wide(s, 0.35);
  const fl = new Filter();
  const fr = new Filter();
  const bl = new Filter();
  s.add((_, u) => {
    const [a, b] = n();
    const e = hill(u, o.at, o.sharp);
    const hz = u < o.at ? glide(o.lo, o.hi, u / o.at) : glide(o.hi, o.lo * 0.8, (u - o.at) / (1 - o.at));
    const p = (u - 0.5) * 2 * o.pan;
    const l = fl.run(a, hz, o.q).band;
    const r = fr.run(b, hz, o.q).band;
    const body = bl.run((a + b) / 2, hz * 0.35, 0.7).low * 0.9;
    return [(l + body) * e * (1 - p * 0.7), (r + body) * e * (1 + p * 0.7)];
  });
}

/** Batida grave: uma onda que cai de tom depressa, com um estalo no começo. */
function thump(s: Studio, at: number, o: { from: number; to: number; fall: number; secs: number; gain: number; click?: number }): void {
  let ph = 0;
  s.hit(at, Math.min(o.secs * 1.2, s.n / SOUND_RATE), (t) => {
    ph += (o.to + (o.from - o.to) * Math.exp(-t / o.fall)) / SOUND_RATE;
    const attack = Math.min(1, t / 0.0015);
    return soft(Math.sin(TAU * ph) * decay(t, o.secs) * 1.6) * o.gain * attack;
  });
  if (o.click) {
    const f = new Filter();
    s.hit(at, 0.03, (t) => f.run(s.noise(), 2600, 0.8).band * decay(t, 0.02) * o.click!);
  }
}

/** Sininho: parciais que somem em tempos diferentes. */
function bell(s: Studio, at: number, hz: number, secs: number, gain: number, partials: [number, number, number][] = [[1, 1, 1], [2.76, 0.35, 0.5], [5.4, 0.15, 0.25]], pan = 0): void {
  s.hit(at, secs, (t) => partials.reduce((a, [m, g, d]) => a + Math.sin(TAU * hz * m * t) * g * decay(t, secs * d), 0) * gain * Math.min(1, t / 0.002), pan);
}

/** Um "tic" curto numa faixa de frequência. */
function tick(s: Studio, at: number, hz: number, secs: number, gain: number, pan = 0, q = 1.4): void {
  const f = new Filter();
  s.hit(at, secs * 1.3, (t) => f.run(s.noise(), hz, q).band * decay(t, secs) * gain * Math.min(1, t / 0.0004), pan);
}

/** Estalos sorteados: `per` por segundo, cada um curtinho e de um tamanho. */
function crackle(s: Studio, per: number, gain: number, lo: number, hi: number, when: (u: number) => number = () => 1): void {
  const secs = s.n / SOUND_RATE;
  let t = 0;
  while (t < secs) {
    t += -Math.log(1 - s.rnd()) / per;
    if (t >= secs) break;
    const g = Math.pow(s.rnd(), 3) * when(t / secs);
    if (g > 0.001) tick(s, t, glide(lo, hi, s.rnd()), 0.002 + 0.006 * s.rnd(), gain * g, s.rnd() * 1.4 - 0.7, 1);
  }
}

// ---------- os sons ----------

export const READY_SOUNDS: ReadySound[] = [
  // Transições
  { id: 'vento', label: 'Vento rápido', group: 'transicao', icon: '💨', hint: 'Troca de cena rápida ou texto entrando.', secs: 0.6, hit: 0.27, make: (s) => whoosh(s, { lo: 350, hi: 3200, at: 0.45, sharp: 1.6, pan: 0.8, q: 1.1 }) },
  { id: 'vento-longo', label: 'Vento longo', group: 'transicao', icon: '🌬️', hint: 'Zoom ou câmera andando devagar.', secs: 1.5, hit: 0.9, make: (s) => whoosh(s, { lo: 180, hi: 1900, at: 0.6, sharp: 1.3, pan: 0.6, q: 0.9 }) },
  {
    id: 'subida',
    label: 'Subida',
    group: 'transicao',
    icon: '📈',
    hint: 'Tensão que cresce e corta: ponha o fim dela no momento forte.',
    secs: 2.5,
    hit: 2.46,
    make: (s) => {
      const n = wide(s, 0.5);
      const fl = new Filter();
      const fr = new Filter();
      let p1 = 0;
      let p2 = 0;
      s.add((t, u) => {
        const [a, b] = n();
        const hz = glide(300, 7000, u);
        const cut = Math.min(1, (2.5 - t) / 0.02);
        const e = Math.pow(u, 1.8) * cut;
        const trem = 0.65 + 0.35 * Math.sin(TAU * (4 * t + 2.4 * t * t));
        p1 += glide(110, 880, u) / SOUND_RATE;
        p2 += glide(110.8, 886, u) / SOUND_RATE;
        const saw = ((p1 % 1) + (p2 % 1) - 1) * 0.22 * trem;
        return [(fl.run(a, hz, 1.6).band * 0.8 + saw) * e, (fr.run(b, hz, 1.6).band * 0.8 + saw) * e];
      });
    },
  },
  {
    id: 'descida',
    label: 'Descida',
    group: 'transicao',
    icon: '📉',
    hint: 'Tudo desacelera ou some.',
    secs: 1.8,
    make: (s) => {
      let ph = 0;
      const f = new Filter();
      s.add((t, u) => {
        ph += glide(520, 38, Math.pow(u, 0.7)) / SOUND_RATE;
        const e = Math.min(1, t / 0.01) * Math.pow(1 - u, 1.2);
        return (soft(Math.sin(TAU * ph) * 1.8) * 0.6 + f.run(s.noise(), glide(3000, 150, u), 0.8).band * 0.4) * e;
      });
      s.room(1.2, 0.25);
    },
  },
  {
    id: 'puxada',
    label: 'Puxada',
    group: 'transicao',
    icon: '🧲',
    hint: 'Som ao contrário que puxa para o corte: ponha o fim dela no corte.',
    secs: 1.1,
    hit: 1.07,
    make: (s) => {
      const n = wide(s, 0.6);
      const fl = new Filter();
      const fr = new Filter();
      s.add((t, u) => {
        const [a, b] = n();
        const e = Math.exp(5 * (u - 1)) * Math.min(1, (1.1 - t) / 0.015);
        const hz = glide(900, 5200, u);
        const body = Math.sin(TAU * 98 * t) * 0.5 + Math.sin(TAU * 147 * t) * 0.3;
        return [(fl.run(a, hz, 0.8).band + body) * e, (fr.run(b, hz, 0.8).band + body) * e];
      });
    },
  },
  {
    id: 'jato',
    label: 'Jato passando',
    group: 'transicao',
    icon: '✈️',
    hint: 'Avião a jato cruzando o céu.',
    secs: 4.5,
    hit: 2.1,
    make: (s) => {
      const n = wide(s, 0.4);
      const [al, ar, bl, br] = [new Filter(), new Filter(), new Filter(), new Filter()];
      const line = new Float32Array(2048);
      let k = 0;
      let ph = 0;
      s.add((t, u) => {
        const [a, b] = n();
        const e = hill(u, 0.46, 2.2);
        const near = 1 / (1 + Math.pow((t - 2.1) / 0.55, 2));
        // O ronco grave, o sopro que abre quando chega perto e o assobio da turbina, que cai de tom ao passar.
        const hz = 350 + 4200 * near;
        const l = al.run(a, hz, 0.6).low + bl.run(a, 90, 0.8).low * 3;
        const r = ar.run(b, hz, 0.6).low + br.run(b, 90, 0.8).low * 3;
        ph += (2100 - 700 / (1 + Math.exp(-(t - 2.1) * 6))) / SOUND_RATE;
        const whine = Math.sin(TAU * ph) * 0.05 * (t < 2.1 ? near : near * 0.4);
        // O eco do chão: uma cópia que chega cada vez mais junto (o "raspado" de avião baixo).
        const d = 20 + Math.min(1900, Math.abs(t - 2.1) * 900);
        const m = (l + r) / 2;
        const echo = line[(k - Math.floor(d) + 4096) % 2048];
        line[k] = m;
        k = (k + 1) % 2048;
        const p = Math.tanh((t - 2.1) * 1.6) * 0.6;
        return [(l + echo * 0.6 + whine) * e * (1 - p), (r + echo * 0.6 + whine) * e * (1 + p)];
      });
    },
  },
  // Impactos
  { id: 'batida', label: 'Batida grave', group: 'impacto', icon: '💥', hint: 'Título caindo na tela, revelação.', secs: 1.8, make: (s) => { thump(s, 0, { from: 170, to: 42, fall: 0.05, secs: 1.5, gain: 1, click: 0.6 }); s.room(0.9, 0.12, 900); } },
  {
    id: 'trailer',
    label: 'Impacto de trailer',
    group: 'impacto',
    icon: '🎬',
    hint: 'Batida enorme com metal e cauda, de trailer de cinema.',
    secs: 4,
    make: (s) => {
      thump(s, 0, { from: 210, to: 34, fall: 0.07, secs: 2.6, gain: 0.95, click: 0.9 });
      // O metal: parciais que não combinam entre si.
      for (const [hz, g, d, p] of [[131, 0.16, 2.8, -0.3], [187, 0.13, 2.4, 0.4], [289, 0.1, 2, -0.6], [431, 0.07, 1.6, 0.6], [677, 0.05, 1.1, 0]] as const) s.hit(0, d, (t) => Math.sin(TAU * hz * t + 2 * Math.sin(TAU * hz * 0.507 * t)) * g * decay(t, d) * Math.min(1, t / 0.004), p);
      const f = new Filter();
      s.hit(0, 1, (t) => f.run(s.noise(), glide(5000, 300, t / 0.7), 0.7).low * decay(t, 0.8) * 0.5);
      s.room(3.2, 0.5, 2400);
    },
  },
  {
    id: 'soco',
    label: 'Soco',
    group: 'impacto',
    icon: '👊',
    hint: 'Pancada seca e curta.',
    secs: 0.4,
    make: (s) => {
      thump(s, 0, { from: 260, to: 70, fall: 0.018, secs: 0.22, gain: 0.9, click: 1.2 });
      const f = new Filter();
      s.hit(0, 0.12, (t) => f.run(s.noise(), 900, 0.7).band * decay(t, 0.09) * 1.1);
    },
  },
  {
    id: 'trovao',
    label: 'Trovão',
    group: 'impacto',
    icon: '⛈️',
    hint: 'Estala perto e ronca longe.',
    secs: 5,
    make: (s) => {
      const n = wide(s, 0.7);
      const [fl, fr, wob] = [new Filter(), new Filter(), new Filter()];
      s.add((t, u) => {
        const [a, b] = n();
        const roll = 0.45 + 2.2 * Math.abs(wob.run(s.noise(), 3, 0.7).low) * 12;
        const e = Math.min(1, t / 0.01) * Math.pow(1 - u, 1.4) * Math.min(1.6, roll);
        const hz = 90 + 1500 * decay(t, 0.9);
        return [fl.run(a, hz, 0.7).low * e * 2.6, fr.run(b, hz, 0.7).low * e * 2.6];
      });
      for (let j = 0; j < 14; j++) tick(s, s.rnd() * 0.22, 1200 + 2600 * s.rnd(), 0.03, 0.9 * (1 - j / 18), s.rnd() - 0.5, 0.8);
      s.room(2.5, 0.35, 1200);
    },
  },
  {
    id: 'vidro',
    label: 'Vidro quebrando',
    group: 'impacto',
    icon: '🪟',
    hint: 'Estilhaço: algo se parte.',
    secs: 1.6,
    make: (s) => {
      const f = new Filter();
      s.hit(0, 0.12, (t) => f.run(s.noise(), 4200, 0.8).high * decay(t, 0.1) * 0.9);
      for (let j = 0; j < 46; j++) {
        const at = Math.pow(s.rnd(), 2.2) * 1.05;
        const hz = 2200 + 6800 * s.rnd();
        bell(s, at, hz, 0.08 + 0.3 * s.rnd(), 0.16 * (1 - at / 1.4), [[1, 1, 1], [1.51, 0.6, 0.6], [2.33, 0.3, 0.4]], s.rnd() * 1.8 - 0.9);
      }
    },
  },
  // Toques
  { id: 'clique', label: 'Clique', group: 'toque', icon: '🖱️', hint: 'Clique do mouse: aperta e solta.', secs: 0.14, make: (s) => { tick(s, 0, 3400, 0.007, 1.4); tick(s, 0, 1300, 0.01, 0.7); tick(s, 0.075, 4200, 0.005, 0.8); } },
  { id: 'toque', label: 'Toque na tela', group: 'toque', icon: '👆', hint: 'Dedo tocando no celular.', secs: 0.14, make: (s) => { s.hit(0, 0.1, (t) => Math.sin(TAU * (190 + 260 * Math.exp(-t / 0.006)) * t) * decay(t, 0.07) * Math.min(1, t / 0.0008) * 0.9); tick(s, 0, 2200, 0.006, 0.5); } },
  { id: 'pop', label: 'Pop', group: 'toque', icon: '🫧', hint: 'Figurinha, botão ou palavra pipocando.', secs: 0.16, make: (s) => { let ph = 0; s.hit(0, 0.14, (t) => { ph += glide(280, 1150, t / 0.05) / SOUND_RATE; return Math.sin(TAU * ph) * decay(t, 0.09) * Math.min(1, t / 0.002); }); } },
  { id: 'aviso', label: 'Notificação', group: 'toque', icon: '🔔', hint: 'Mensagem chegando.', secs: 1.1, make: (s) => { bell(s, 0, 880, 0.8, 0.5); bell(s, 0.11, 1318.5, 0.95, 0.55); s.room(0.5, 0.12); } },
  { id: 'certo', label: 'Acerto', group: 'toque', icon: '✅', hint: 'Deu certo, meta batida.', secs: 1.2, make: (s) => { [523.25, 659.25, 783.99, 1046.5].forEach((hz, j) => bell(s, j * 0.075, hz, 0.9 - j * 0.03, 0.42, [[1, 1, 1], [2, 0.25, 0.6], [3, 0.1, 0.35]], (j - 1.5) * 0.25)); s.room(0.6, 0.15); } },
  { id: 'erro', label: 'Erro', group: 'toque', icon: '❌', hint: 'Deu errado, resposta errada.', secs: 0.55, make: (s) => { for (const [at, hz] of [[0, 185], [0.17, 139]] as const) { const f = new Filter(); s.hit(at, at ? 0.34 : 0.13, (t) => f.run(((hz * t) % 1) < 0.5 ? 1 : -1, 1700, 0.7).low * 0.45 * Math.min(1, t / 0.004) * Math.min(1, ((at ? 0.34 : 0.13) - t) / 0.02)); } } },
  { id: 'moeda', label: 'Moeda', group: 'toque', icon: '🪙', hint: 'Dinheiro, pontos, prêmio.', secs: 0.9, make: (s) => { bell(s, 0, 988, 0.12, 0.45, [[1, 1, 1], [3, 0.3, 0.6]]); bell(s, 0.075, 1319, 0.8, 0.5, [[1, 1, 1], [3, 0.3, 0.5], [5, 0.1, 0.3]]); } },
  {
    id: 'digitando',
    label: 'Teclado',
    group: 'toque',
    icon: '⌨️',
    hint: 'Alguém digitando: combina com o texto Digitando.',
    secs: 2,
    make: (s) => {
      let t = 0.02;
      while (t < 1.9) {
        const p = s.rnd() * 0.8 - 0.4;
        const g = 0.6 + 0.4 * s.rnd();
        tick(s, t, 2300 + 1500 * s.rnd(), 0.012, 0.9 * g, p);
        tick(s, t, 420 + 160 * s.rnd(), 0.02, 0.7 * g, p);
        tick(s, t + 0.055 + 0.02 * s.rnd(), 3300 + 900 * s.rnd(), 0.007, 0.35 * g, p);
        t += 0.085 + 0.07 * s.rnd() + (s.rnd() < 0.14 ? 0.12 : 0);
      }
    },
  },
  { id: 'foto', label: 'Foto', group: 'toque', icon: '📸', hint: 'Câmera tirando foto: combina com quadro parado.', secs: 0.4, make: (s) => { for (const [at, g] of [[0, 1], [0.11, 0.8]] as const) { tick(s, at, 2600, 0.016, 1.2 * g); tick(s, at + 0.012, 900, 0.02, 0.9 * g); tick(s, at + 0.03, 5200, 0.01, 0.5 * g); } s.room(0.25, 0.1); } },
  // Fundo
  {
    id: 'tv',
    label: 'Chiado de TV',
    group: 'fundo',
    icon: '📺',
    hint: 'TV fora do ar: combina com os efeitos de TV e de glitch.',
    secs: 8,
    loop: true,
    make: (s) => {
      const n = wide(s, 0.35);
      const [fl, fr, w] = [new Filter(), new Filter(), new Filter()];
      s.add((t) => {
        const [a, b] = n();
        const e = 0.8 + 6 * w.run(s.noise(), 6, 0.7).low;
        const hum = Math.sin(TAU * 60 * t) * 0.05 + Math.sin(TAU * 180 * t) * 0.025;
        return [(a * 0.35 + fl.run(a, 5200, 0.8).band * 0.6) * e + hum, (b * 0.35 + fr.run(b, 5200, 0.8).band * 0.6) * e + hum];
      });
      crackle(s, 14, 0.8, 1500, 7000);
    },
  },
  {
    id: 'neon',
    label: 'Zumbido de neon',
    group: 'fundo',
    icon: '💡',
    hint: 'Placa de neon ligada, com um estalinho ou outro.',
    secs: 8,
    loop: true,
    make: (s) => {
      const f = new Filter();
      const h = new Filter();
      s.add((t) => {
        const buzz = Math.abs(Math.sin(TAU * 60 * t)) - 0.6366;
        const e = 0.9 + 0.1 * Math.sin(TAU * 0.5 * t);
        return (f.run(soft(buzz * 3), 1700, 0.8).low * 0.5 + h.run(s.noise(), 6500, 1).band * 0.05 * (1 + buzz)) * e;
      });
      crackle(s, 5, 0.5, 2500, 8000);
    },
  },
  {
    id: 'estalo',
    label: 'Estalo elétrico',
    group: 'impacto',
    icon: '⚡',
    hint: 'Faísca, neon acendendo, curto-circuito.',
    secs: 0.9,
    make: (s) => {
      crackle(s, 260, 1.6, 1800, 9000, (u) => (u < 0.12 ? 1 : u < 0.3 ? 0.25 : u < 0.42 ? 0.8 : 0.3 * (1 - u)));
      const f = new Filter();
      s.add((t, u) => f.run(((120 * t) % 1) < 0.5 ? 1 : -1, 2400, 0.9).band * 0.35 * (u < 0.1 || (u > 0.3 && u < 0.4) ? 1 : 0.12) * (1 - u) * Math.min(1, t / 0.002));
    },
  },
  {
    id: 'glitch',
    label: 'Falha digital',
    group: 'transicao',
    icon: '👾',
    hint: 'Imagem falhando: combina com o glitch do texto e do vídeo.',
    secs: 0.6,
    make: (s) => {
      let t = 0;
      while (t < 0.56) {
        const len = 0.012 + 0.05 * s.rnd();
        const kind = s.rnd();
        const hz = glide(90, 4200, s.rnd());
        const step = 2 + Math.floor(s.rnd() * 40);
        const p = s.rnd() * 1.6 - 0.8;
        let held = 0;
        let i = 0;
        if (kind > 0.2)
          s.hit(t, len, (x) => {
            if (i++ % step === 0) held = kind < 0.6 ? s.noise() : ((hz * x) % 1) < 0.5 ? 1 : -1;
            return held * 0.55 * Math.min(1, x / 0.0008, (len - x) / 0.0008);
          }, p);
        t += len;
      }
    },
  },
  {
    id: 'vinil',
    label: 'Disco velho',
    group: 'fundo',
    icon: '💿',
    hint: 'Estalos e chiado de vinil, para cena antiga ou de lembrança.',
    secs: 8,
    loop: true,
    make: (s) => {
      const n = wide(s, 0.7);
      const [fl, fr] = [new Filter(), new Filter()];
      s.add((t) => {
        const [a, b] = n();
        const r = Math.sin(TAU * 0.5 * t) * 0.3 + 0.7;
        return [fl.run(a, 1600, 0.6).band * 0.12 * r, fr.run(b, 1600, 0.6).band * 0.12 * r];
      });
      crackle(s, 38, 1.1, 900, 5200);
    },
  },
  {
    id: 'ventania',
    label: 'Ventania',
    group: 'fundo',
    icon: '🍃',
    hint: 'Vento de lugar aberto: praia, estrada, montanha.',
    secs: 10,
    loop: true,
    make: (s) => {
      const n = wide(s, 0.5);
      const [fl, fr, g1, g2] = [new Filter(), new Filter(), new Filter(), new Filter()];
      s.add(() => {
        const [a, b] = n();
        const gust = clamp01(0.5 + 26 * g1.run(s.noise(), 0.5, 0.7).low);
        const gust2 = clamp01(0.5 + 26 * g2.run(s.noise(), 0.4, 0.7).low);
        return [fl.run(a, 220 + 620 * gust, 1.3).band * (0.25 + gust), fr.run(b, 220 + 620 * gust2, 1.3).band * (0.25 + gust2)];
      });
    },
  },
  {
    id: 'chuva',
    label: 'Chuva',
    group: 'fundo',
    icon: '🌧️',
    hint: 'Chuva constante, com pingos perto.',
    secs: 10,
    loop: true,
    make: (s) => {
      const n = wide(s, 0.8);
      const [fl, fr, hl, hr] = [new Filter(), new Filter(), new Filter(), new Filter()];
      s.add(() => {
        const [a, b] = n();
        return [fl.run(hl.run(a, 700, 0.7).high, 7500, 0.6).low * 0.28, fr.run(hr.run(b, 700, 0.7).high, 7500, 0.6).low * 0.28];
      });
      crackle(s, 420, 0.7, 1800, 7500);
    },
  },
  // Mais transições
  {
    id: 'rebobinar',
    label: 'Rebobinar',
    group: 'transicao',
    icon: '⏪',
    hint: 'Fita voltando: antes de mostrar de novo ou de voltar no tempo.',
    secs: 1.2,
    make: (s) => {
      // Fita correndo ao contrário: um tom agudo que sobe tremendo, com chiado por cima, e o clique da parada.
      let ph = 0;
      const f = new Filter();
      const n = new Filter();
      s.add((t, u) => {
        const hz = glide(500, 2600, u) * (1 + 0.22 * Math.sin(TAU * (14 + 22 * u) * t));
        ph += hz / SOUND_RATE;
        const e = Math.min(1, t / 0.03, (1 - u) / 0.05);
        const tone = f.run((ph % 1) * 2 - 1, hz * 1.5, 2.5).band * 0.5;
        const hiss = n.run(s.noise(), glide(2500, 7000, u), 1.2).band * 0.35 * (0.6 + 0.4 * Math.sin(TAU * 31 * t));
        return (tone + hiss) * e;
      });
      tick(s, 1.13, 1500, 0.02, 1.2);
    },
  },
  {
    id: 'risco',
    label: 'Risco de disco',
    group: 'transicao',
    icon: '💿',
    hint: 'DJ arranhando o disco: corte brusco, cena que para de repente.',
    secs: 0.5,
    make: (s) => {
      const f = new Filter();
      let ph = 0;
      s.add((_, u) => {
        // O disco vai e volta: a velocidade dele é o tom e o volume.
        const v = u < 0.45 ? Math.sin((Math.PI * u) / 0.45) : u >= 0.5 && u < 0.95 ? 0.9 * Math.sin((Math.PI * (u - 0.5)) / 0.45) : 0;
        const hz = 300 + 2600 * v;
        ph += hz / SOUND_RATE;
        return f.run(((ph % 1) * 2 - 1) * 0.5 + s.noise() * 0.6, hz * 1.2, 1.6).band * v * 0.9;
      });
    },
  },
  // Mais impactos
  {
    id: 'explosao',
    label: 'Explosão',
    group: 'impacto',
    icon: '🧨',
    hint: 'Estouro grande: ação, revelação exagerada, piada.',
    secs: 3,
    make: (s) => {
      thump(s, 0, { from: 140, to: 32, fall: 0.09, secs: 1.4, gain: 1.1, click: 1.5 });
      const n = wide(s, 0.5);
      const fl = new Filter();
      const fr = new Filter();
      s.add((t) => {
        const [a, b] = n();
        const hz = 180 + 5200 * Math.exp(-t / 0.22);
        const e = decay(t, 2.2) * Math.min(1, t / 0.003) * 1.4;
        return [fl.run(a, hz, 0.6).low * e, fr.run(b, hz, 0.6).low * e];
      });
      s.room(1.6, 0.25, 1800);
    },
  },
  // Mais toques
  {
    id: 'caixa',
    label: 'Caixa registradora',
    group: 'toque',
    icon: '💰',
    hint: 'Venda, dinheiro entrando, preço aparecendo.',
    secs: 1.3,
    hit: 0.2,
    make: (s) => {
      // "Ca": a tecla e a gaveta. "Tchim": o sininho, com umas moedas depois.
      tick(s, 0, 1800, 0.012, 3);
      tick(s, 0.02, 700, 0.03, 2.4);
      const f = new Filter();
      s.hit(0.05, 0.14, (t) => f.run(s.noise(), 1100, 0.8).band * 1.2 * decay(t, 0.12));
      bell(s, 0.18, 2093, 1, 0.6, [[1, 1, 1], [2.4, 0.4, 0.6], [4.1, 0.2, 0.3]]);
      bell(s, 0.2, 2637, 0.9, 0.4);
      for (let j = 0; j < 5; j++) bell(s, 0.34 + j * 0.055 + 0.02 * s.rnd(), 3300 + 1500 * s.rnd(), 0.09, 0.1, [[1, 1, 1]], s.rnd() - 0.5);
      s.room(0.5, 0.12);
    },
  },
  {
    id: 'bip',
    label: 'Bip de censura',
    group: 'toque',
    icon: '🙊',
    hint: 'Cobre um palavrão ou um nome: estique ou apare no tamanho da palavra.',
    secs: 0.6,
    make: (s) => s.add((t) => Math.sin(TAU * 1000 * t) * 0.5 * Math.min(1, t / 0.004, (0.6 - t) / 0.004)),
  },
  {
    id: 'enviada',
    label: 'Mensagem enviada',
    group: 'toque',
    icon: '📨',
    hint: 'Mensagem saindo, item enviado, tela que desliza.',
    secs: 0.35,
    make: (s) => {
      let ph = 0;
      s.hit(0, 0.2, (t) => {
        ph += glide(420, 1500, t / 0.16) / SOUND_RATE;
        return Math.sin(TAU * ph) * 0.5 * hill(t / 0.2, 0.35);
      });
      const f = new Filter();
      s.hit(0, 0.22, (t) => f.run(s.noise(), glide(900, 4200, t / 0.2), 1.2).band * 0.25 * hill(t / 0.22, 0.5));
    },
  },
  {
    id: 'vibrar',
    label: 'Celular vibrando',
    group: 'toque',
    icon: '📳',
    hint: 'Celular vibrando na mesa: ligação ou mensagem chegando.',
    secs: 1.5,
    make: (s) => {
      for (const at of [0, 0.75]) {
        const f = new Filter();
        let ph = 0;
        s.hit(at, 0.5, (t) => {
          ph += 155 / SOUND_RATE;
          const x = (ph % 1 < 0.5 ? 1 : -1) * (0.75 + 0.25 * Math.sin(TAU * 27 * t));
          return f.run(x, 620, 0.9).low * 0.5 * Math.min(1, t / 0.01, (0.5 - t) / 0.02);
        });
      }
    },
  },
  {
    id: 'sirene',
    label: 'Sirene de polícia',
    group: 'toque',
    icon: '🚓',
    hint: 'Viatura chegando, perseguição, alerta, notícia urgente. Repete sem emenda.',
    secs: 6,
    loop: true,
    make: (s) => {
      // O "uó-uó" comprido: a nota sobe depressa e desce devagar, numa corneta de metal, com o eco da rua.
      const cycle = 3;
      const [horn, bite, body] = [new Filter(), new Filter(), new Filter()];
      const echo = new Float32Array(Math.round(0.31 * SOUND_RATE));
      let ph = 0;
      let i = 0;
      s.add((t) => {
        const u = (t % cycle) / cycle;
        const up = u < 0.4 ? 0.5 - 0.5 * Math.cos((u / 0.4) * Math.PI) : 0.5 + 0.5 * Math.cos(((u - 0.4) / 0.6) * Math.PI);
        ph += (620 * Math.pow(1480 / 620, up)) / SOUND_RATE;
        const f = ph % 1;
        const raw = soft((f < 0.42 ? 1 : -1) * 0.8 + (f * 2 - 1) * 0.5);
        const x = horn.run(raw, 1500, 1.1).band * 0.8 + bite.run(raw, 2900, 2).band * 0.35 + body.run(raw, 900, 0.8).low * 0.25;
        const k = i++ % echo.length;
        const far = echo[k];
        echo[k] = x + far * 0.35;
        return [x + far * 0.16, x + far * 0.24];
      });
    },
  },
  // Engraçados
  {
    id: 'buzina',
    label: 'Buzina de festa',
    group: 'graca',
    icon: '📣',
    hint: 'Comemoração exagerada, meme, virada de jogo.',
    secs: 1.5,
    make: (s) => {
      // Três cornetas juntas, um pouco desafinadas: duas curtas e uma longa.
      const blast = (at: number, len: number) => {
        const f = new Filter();
        const ph = [0, 0, 0];
        s.hit(at, len, (t) => {
          let x = 0;
          [392, 466, 587].forEach((hz, j) => {
            ph[j] += (hz * (1 + 0.012 * Math.sin(TAU * 6 * t + j)) * (1 - 0.04 * Math.exp(-t / 0.03))) / SOUND_RATE;
            x += ((ph[j] % 1) * 2 - 1) / 3;
          });
          return f.run(soft(x * 2.2), 2600, 0.8).low * 0.8 * Math.min(1, t / 0.012, (len - t) / 0.03);
        });
      };
      blast(0, 0.16);
      blast(0.22, 0.16);
      blast(0.44, 0.95);
      s.room(0.5, 0.12);
    },
  },
  {
    id: 'piada',
    label: 'Ba dum tss',
    group: 'graca',
    icon: '🥁',
    hint: 'Logo depois de uma piada: dois tambores e o prato.',
    secs: 1.8,
    hit: 0.43,
    make: (s) => {
      thump(s, 0, { from: 210, to: 120, fall: 0.03, secs: 0.2, gain: 0.45, click: 0.5 });
      thump(s, 0.17, { from: 160, to: 90, fall: 0.03, secs: 0.24, gain: 0.5, click: 0.5 });
      thump(s, 0.4, { from: 120, to: 55, fall: 0.03, secs: 0.3, gain: 0.8 });
      const n = wide(s, 0.6);
      const fl = new Filter();
      const fr = new Filter();
      s.add((t) => {
        const x = t - 0.4;
        if (x < 0) return 0;
        const [a, b] = n();
        const e = decay(x, 1.3) * Math.min(1, x / 0.002) * 1.1;
        return [fl.run(a, 6500, 0.7).high * e, fr.run(b, 6500, 0.7).high * e];
      });
    },
  },
  {
    id: 'mola',
    label: 'Mola',
    group: 'graca',
    icon: '🌀',
    hint: 'Boing: algo pulando, queda engraçada, susto de desenho.',
    secs: 0.8,
    make: (s) => {
      let ph = 0;
      s.hit(0, 0.78, (t) => {
        const hz = 150 * (1 + 0.9 * Math.exp(-t / 0.25) * Math.sin(TAU * (9 + 14 * t) * t)) + 60 * Math.exp(-t / 0.08);
        ph += hz / SOUND_RATE;
        return (Math.sin(TAU * ph) + 0.3 * Math.sin(TAU * ph * 2)) * 0.6 * decay(t, 0.9) * Math.min(1, t / 0.003);
      });
    },
  },
  {
    id: 'laser',
    label: 'Laser',
    group: 'graca',
    icon: '🔫',
    hint: 'Tiro de raio: destaque rápido, jogo, piada.',
    secs: 0.4,
    make: (s) => {
      let ph = 0;
      s.hit(0, 0.33, (t) => {
        ph += glide(2800, 240, t / 0.3) / SOUND_RATE;
        return (Math.sin(TAU * ph) + 0.35 * Math.sin(TAU * ph * 2)) * 0.5 * decay(t, 0.4) * Math.min(1, t / 0.002, (0.33 - t) / 0.01);
      });
      s.room(0.3, 0.12);
    },
  },
  // Mais fundos
  {
    id: 'coracao',
    label: 'Coração batendo',
    group: 'fundo',
    icon: '❤️',
    hint: 'Tensão, suspense, o momento antes da revelação.',
    secs: 3.6,
    loop: true,
    make: (s) => {
      // Quatro batidas de duas pancadas; longe da emenda, para um depois do outro não mudar o passo.
      for (let k = 0; k < 4; k++) {
        thump(s, 0.5 + k * 0.9, { from: 95, to: 48, fall: 0.03, secs: 0.22, gain: 0.9 });
        thump(s, 0.74 + k * 0.9, { from: 80, to: 42, fall: 0.03, secs: 0.26, gain: 0.65 });
      }
    },
  },
  {
    id: 'relogio',
    label: 'Tique-taque',
    group: 'fundo',
    icon: '⏱️',
    hint: 'Tempo passando, contagem, espera.',
    secs: 4,
    loop: true,
    make: (s) => {
      for (let k = 0; k < 4; k++) {
        tick(s, 0.5 + k, 3200, 0.012, 1.2);
        tick(s, 0.5 + k, 900, 0.02, 0.6);
        tick(s, 1 + k, 2400, 0.014, 1.1);
        tick(s, 1 + k, 700, 0.024, 0.6);
      }
    },
  },
];

const byId = new Map(READY_SOUNDS.map((x) => [x.id, x]));
export const readySound = (id: string): ReadySound | undefined => byId.get(id);
/** Volume de cada um: o trecho mais forte (média de 0,1 s) vai para este nível (dB). Os de fundo ficam mais baixos. */
const LEVEL_DB: Record<SoundGroup, number> = { transicao: -15, impacto: -12, toque: -19, graca: -16, fundo: -25 };
/** Daqui para cima o pico é arredondado: nada passa de −1 dB. */
const KNEE = 0.6;
const CEIL = 0.89;
const limit = (x: number) => {
  const a = Math.abs(x);
  return a <= KNEE ? x : Math.sign(x) * (KNEE + (CEIL - KNEE) * Math.tanh((a - KNEE) / (CEIL - KNEE)));
};

function seedOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** As amostras de um som pronto, no volume dele. */
export function renderSound(id: string): { left: Float32Array; right: Float32Array } | null {
  const d = byId.get(id);
  if (!d) return null;
  // O que emenda é feito com uma sobra no fim, que entra por baixo do começo.
  const lap = d.loop ? 0.4 : 0;
  const s = new Studio(d.secs + lap, seedOf(id));
  d.make(s);
  const n = Math.round(d.secs * SOUND_RATE);
  let left = s.L;
  let right = s.R;
  if (lap) {
    const m = s.n - n;
    const join = (x: Float32Array) => {
      const out = x.slice(0, n);
      // Potência constante: ruído com ruído não abaixa no meio da emenda.
      for (let i = 0; i < m; i++) out[i] = x[i] * Math.sin(((i / m) * Math.PI) / 2) + x[n + i] * Math.cos(((i / m) * Math.PI) / 2);
      return out;
    };
    left = join(left);
    right = join(right);
  }
  // Tira o que não se ouve (a parte parada da onda) e acerta o volume.
  const block = Math.exp((-TAU * 18) / SOUND_RATE);
  for (const ch of [left, right]) {
    let px = lap ? ch[n - 1] : 0;
    let py = 0;
    for (let i = 0; i < n; i++) {
      const x = ch[i];
      py = x - px + block * py;
      px = x;
      ch[i] = py;
    }
  }
  const win = Math.min(n, Math.round(0.1 * SOUND_RATE));
  let loud = 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += (left[i] * left[i] + right[i] * right[i]) / 2;
    if (i >= win) sum -= (left[i - win] * left[i - win] + right[i - win] * right[i - win]) / 2;
    if (sum > loud) loud = sum;
  }
  const g = loud > 0 ? Math.pow(10, LEVEL_DB[d.group] / 20) / Math.sqrt(loud / win) : 0;
  const tail = lap ? 0 : Math.min(Math.round(0.012 * SOUND_RATE), n >> 2);
  for (const ch of [left, right]) for (let i = 0; i < n; i++) ch[i] = limit(ch[i] * g) * (i >= n - tail && tail ? (n - i) / tail : 1);
  return { left, right };
}

// ---------- o som de uma tecla ----------

/** Os toques diferentes de cada tipo: quatro de letra e um da tecla larga (espaço, apagar e pular linha). */
export const KEY_TAKES = 5;
const KEY_SECS = 0.12;
const KEY_MAKE: Record<KeySoundKind, (s: Studio, wide: boolean) => void> = {
  // Um dedo no vidro: abafado e curtinho.
  celular: (s, wide) => {
    tick(s, 0, (wide ? 1100 : 1700) + 500 * s.rnd(), 0.011, 0.9);
    tick(s, 0, (wide ? 260 : 420) + 90 * s.rnd(), 0.02, 0.8);
  },
  teclado: (s, wide) => {
    const k = wide ? 0.7 : 1;
    tick(s, 0, (2300 + 1500 * s.rnd()) * k, 0.012, 0.9);
    tick(s, 0, (420 + 160 * s.rnd()) * k, 0.02, 0.7);
    tick(s, 0.055 + 0.02 * s.rnd(), (3300 + 900 * s.rnd()) * k, 0.007, 0.35);
  },
  maquina: (s, wide) => {
    const k = wide ? 0.6 : 1;
    tick(s, 0, 3200 * k + 700 * s.rnd(), 0.009, 1.3);
    tick(s, 0.004, 900 * k + 200 * s.rnd(), 0.028, 1.1);
    tick(s, 0.06 + 0.01 * s.rnd(), 1900 * k, 0.014, 0.5);
  },
};
const keyTakes = new Map<string, Int16Array>();
/** Um toque de tecla (estéreo de 16 bits, amostras intercaladas), feito na hora e guardado. */
export function keyTake(kind: KeySoundKind, take: number): Int16Array {
  const id = `${kind}:${take}`;
  let hit = keyTakes.get(id);
  if (!hit) {
    const s = new Studio(KEY_SECS, seedOf(`tecla:${id}`));
    KEY_MAKE[kind](s, take === KEY_TAKES - 1);
    const energy = s.L.reduce((a, x, i) => a + x * x + s.R[i] * s.R[i], 0) / 2;
    // Medido em 0,1 s, como os outros toques, e um pouco mais baixo: são muitos seguidos.
    const g = energy > 0 ? Math.pow(10, -23 / 20) / Math.sqrt(energy / (0.1 * SOUND_RATE)) : 0;
    const tail = Math.round(0.012 * SOUND_RATE);
    hit = new Int16Array(s.n * 2);
    for (let i = 0; i < s.n; i++) {
      const end = Math.min(1, (s.n - i) / tail);
      hit[i * 2] = Math.round(limit(s.L[i] * g) * end * 32767);
      hit[i * 2 + 1] = Math.round(limit(s.R[i] * g) * end * 32767);
    }
    keyTakes.set(id, hit);
  }
  return hit;
}
export const KEY_FRAMES = Math.round(KEY_SECS * SOUND_RATE);

const readyPcms = new Map<string, Int16Array>();
/** Um som pronto em estéreo de 16 bits (amostras intercaladas), feito uma vez e guardado. */
export function readyPcm(id: string): Int16Array {
  let hit = readyPcms.get(id);
  if (!hit) {
    const s = renderSound(id);
    hit = new Int16Array((s?.left.length ?? 0) * 2);
    for (let i = 0; s && i < s.left.length; i++) {
      hit[i * 2] = Math.round(Math.max(-1, Math.min(1, s.left[i])) * 32767);
      hit[i * 2 + 1] = Math.round(Math.max(-1, Math.min(1, s.right[i])) * 32767);
    }
    readyPcms.set(id, hit);
  }
  return hit;
}

/** O som num WAV de 16 bits, estéreo. */
export function soundWav(id: string): Uint8Array | null {
  const s = renderSound(id);
  if (!s) return null;
  const n = s.left.length;
  const out = new Uint8Array(44 + n * 4);
  const v = new DataView(out.buffer);
  const text = (at: number, t: string) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  v.setUint32(4, 36 + n * 4, true);
  text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, SOUND_RATE, true);
  v.setUint32(28, SOUND_RATE * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  text(36, 'data');
  v.setUint32(40, n * 4, true);
  const q = (x: number) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
  for (let i = 0; i < n; i++) {
    v.setInt16(44 + i * 4, q(s.left[i]), true);
    v.setInt16(46 + i * 4, q(s.right[i]), true);
  }
  return out;
}

/** Para a IA: id, nome e quando usar. */
export const READY_SOUNDS_HELP = SOUND_GROUPS.map((g) => `${g.label}: ${READY_SOUNDS.filter((x) => x.group === g.id).map((x) => `${x.id} (${x.hint.replace(/\.$/, '').toLowerCase()})`).join(', ')}`).join('; ');
