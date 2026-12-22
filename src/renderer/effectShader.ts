// Os efeitos de vídeo na placa de vídeo (WebGL 1, para valer no compositor da prévia tocando e no ColorPass-irmão
// EffectPass, que serve a prévia parada e a exportação). Cada efeito é um programa com várias camadas do defeito real
// (ver src/core/effects.ts para as receitas e os sorteios de cada quadro):
//
// - VHS: a imagem vira sinal de vídeo (luz e cor separadas, YIQ). A luz perde definição na horizontal com o rastro
//   para a direita do filtro do aparelho e o realce (contorno claro/escuro); a cor perde muito mais, atrasa e borra
//   entre linhas; cada linha treme e ondula; embaixo a troca das cabeças entorta as últimas linhas; chiado fino,
//   manchas de cor arrastadas, falhas brancas e as faixas de tracking.
// - Anos 80 / TV de tubo: tela curva, linhas de varredura com o feixe mais largo no claro, máscara RGB do vidro,
//   brilho em volta das luzes, cores separadas nas bordas, cor de época e grão.
// - Glitch: faixas rasgadas, blocos de compressão quebrados (cópias fora do lugar, blocos escorrendo e o padrão de
//   cossenos da compressão), cores separadas e trocadas.
// - Hacker: fósforo monocromático, código caindo em colunas (letras de um atlas), brilho e falhas.
// - Filme: balanço na janela do projetor, grão que muda a cada quadro e segue a luz, poeira, riscos, cabelos, luz
//   piscando, vinheta (ou a janela arredondada do Super 8) e o brilho vermelho em volta das luzes.
// - Luz: brilho e névoa em volta do que é claro, risco de lente anamórfica, raios de sol, luz vazando pelos cantos,
//   duas luzes coloridas e giroflex.
//
// Os tamanhos são em "pontos de um quadro de 1080 no lado menor": a prévia em 1/2 ou 1/4 e o MP4 em 4K mostram o
// mesmo desenho.
import type { EffectFrame } from '../core/effects';
import { compileProgram, QUAD_VERT } from './colorShader';

/** Vértice dos passos internos (brilho): sem virar, o quadro fora da tela fica na mesma direção da leitura. */
const PLAIN_VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos * 2.0 - 1.0, 0.0, 1.0);
  v_uv = a_pos;
}`;

const COMMON = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_res;     // tamanho do quadro (pixels do canvas)
uniform float u_ref;    // pixels do canvas por ponto de um quadro de 1080 no lado menor
uniform float u_frame;  // quadro desde o começo do efeito
uniform float u_time;   // segundos desde o começo do efeito
uniform float u_seed;
uniform float u_flip;   // 1: a imagem de entrada está de ponta-cabeça (quadro copiado da tela)
varying vec2 v_uv;      // 0 a 1, (0, 0) no canto de cima à esquerda

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
vec3 src(vec2 uv) {
  return texture2D(u_tex, vec2(uv.x, u_flip > 0.5 ? 1.0 - uv.y : uv.y)).rgb;
}
// Fora do quadro é preto (as linhas que andam deixam a borda irregular, como no aparelho).
vec3 srcB(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec3(0.0);
  return src(uv);
}
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 rgb2yiq(vec3 c) {
  return vec3(dot(c, vec3(0.299, 0.587, 0.114)), dot(c, vec3(0.596, -0.274, -0.322)), dot(c, vec3(0.211, -0.523, 0.312)));
}
vec3 yiq2rgb(vec3 y) {
  return vec3(y.x + 0.956 * y.y + 0.621 * y.z, y.x - 0.272 * y.y - 0.647 * y.z, y.x - 1.106 * y.y + 1.703 * y.z);
}
`;

// ---------------------------------------------------------------------------------------------------------- VHS

const VHS_FRAG = `${COMMON}
uniform vec4 u_v0; // desfoque, rastro, realce, cor borrada
uniform vec4 u_v1; // atraso da cor, manchas de cor, chiado, falhas
uniform vec4 u_v2; // tremor, ondulação, troca de cabeças, borda preta
uniform vec4 u_v3; // saturação, preto lavado, quente, oscilação da cor (agora)
uniform vec4 u_tb0; // faixa de tracking 1: y, altura, força
uniform vec4 u_tb1; // faixa de tracking 2
uniform float u_vl; // pixels do canvas por ponto de vídeo (o lado menor tem 480)

float bandAt(vec4 b, float y) {
  if (b.z <= 0.0) return 0.0;
  float d = (y - b.x) / max(b.y * 0.5, 1e-4);
  return max(0.0, 1.0 - d * d) * b.z;
}

void main() {
  vec2 px = v_uv * u_res;
  float L = u_vl;
  float nLines = u_res.y / L;
  float line = floor(px.y / L);
  float fr = u_frame;
  float sd = u_seed;

  // ---- onde cada linha cai (em pontos de vídeo, para a direita) ----
  float jit = (hash12(vec2(line, fr * 1.37 + sd * 7.0)) - 0.5) * 2.0 * u_v2.x;
  jit += (hash12(vec2(floor(line / 4.0), fr * 0.91 + sd)) - 0.5) * 1.2 * u_v2.x;
  float wave = (vnoise(vec2(line * 0.031 + sd, u_time * 2.7)) - 0.5) * 2.0 * u_v2.y;
  wave += (vnoise(vec2(line * 0.13 + 40.0, u_time * 9.0 + sd)) - 0.5) * 0.7 * u_v2.y;
  // Troca das cabeças: as últimas linhas entortam para a direita, mais quanto mais embaixo.
  float hsH = 7.0 * u_v2.z;
  float fromBottom = nLines - line - 1.0;
  float hs = 0.0;
  float hsK = 0.0;
  if (hsH > 0.5 && fromBottom < hsH) {
    hsK = 1.0 - fromBottom / hsH;
    hs = pow(hsK, 1.7) * 24.0 * u_v2.z + (hash12(vec2(line, fr + 3.0)) - 0.5) * 5.0 * hsK;
  }
  // Faixas de tracking: as linhas dentro delas andam muito e chiam.
  float trk = max(bandAt(u_tb0, v_uv.y), bandAt(u_tb1, v_uv.y));
  float trkDx = 0.0;
  if (trk > 0.0) {
    trkDx = ((vnoise(vec2(line * 0.45, fr * 0.8 + sd)) - 0.5) * 70.0 + sin(line * 0.5 + u_time * 23.0) * 7.0) * trk;
  }
  float dx = jit + wave + hs + trkDx;
  // Borda preta da esquerda: alguns pontos que mudam de linha para linha.
  float edgeL = u_v2.w * (1.5 + 2.5 * hash12(vec2(line * 0.37, floor(fr / 2.0) + sd)));
  // Os filtros leem a primeira coluna da imagem no lugar do preto da borda (a borda não gera eco); o preto entra no
  // fim, por cima.
  float x0 = max(edgeL * L, 0.5);

  // ---- luz: desfoque com rastro para a direita, e o realce (borda clara e sombra) ----
  float soft = max(u_v0.x, 0.001);
  float smear = u_v0.y;
  float sW = soft * 2.6 + 0.8;
  float dmin = -2.6 * soft;
  float dmax = 2.6 * soft + 3.0 * smear;
  float yN = 0.0;
  float wN = 0.0;
  for (int i = 0; i < 12; i++) {
    float d = mix(dmin, dmax, float(i) / 11.0);
    float xs = px.x - (d + dx) * L;
    // Linhas vizinhas entram um pouco (a imagem de vídeo tem menos linhas que a tela).
    float ys = px.y + (mod(float(i), 2.0) < 0.5 ? -0.3 : 0.3) * L;
    vec3 c = srcB(vec2(max(xs, x0), ys) / u_res);
    float w = exp(-0.5 * d * d / (soft * soft)) + (d > 0.0 && smear > 0.01 ? 0.6 * exp(-d / smear) : 0.0);
    yN += luma(c) * w;
    wN += w;
  }
  float Y = yN / max(wN, 1e-5);
  float ywN = 0.0;
  float wW = 0.0;
  // A cópia borrada do realce vem atrasada (o eco do filtro): fica uma sombra escura à direita do que é claro e uma
  // borda clara na frente, como nas letras brancas de uma fita de verdade.
  float echo = 1.0 + soft * 1.1 + smear * 0.5;
  float dwmin = echo - 2.2 * sW;
  float dwmax = echo + 2.2 * sW;
  for (int i = 0; i < 8; i++) {
    float d = mix(dwmin, dwmax, float(i) / 7.0);
    float xs = px.x - (d + dx) * L;
    vec3 c = srcB(vec2(max(xs, x0), px.y) / u_res);
    float e = d - echo;
    float w = exp(-0.5 * e * e / (sW * sW));
    ywN += luma(c) * w;
    wW += w;
  }
  float Yw = ywN / max(wW, 1e-5);
  Y += (Y - Yw) * u_v0.z;

  // ---- cor: muito menos definição, atrasada e misturada com a linha de cima ----
  float cs = max(u_v0.w, 0.001);
  float cmin = -2.2 * cs;
  float cmax = 2.2 * cs + 2.0 * smear;
  vec2 iq = vec2(0.0);
  float wc = 0.0;
  for (int i = 0; i < 12; i++) {
    float d = mix(cmin, cmax, float(i) / 11.0);
    float xs = px.x - (d + dx + u_v1.x) * L;
    float ys = px.y - (mod(float(i), 2.0) < 0.5 ? 0.0 : L);
    vec3 c = srcB(vec2(max(xs, x0), ys) / u_res);
    vec3 q = rgb2yiq(c);
    float w = exp(-0.5 * d * d / (cs * cs)) + (d > 0.0 ? 0.5 * exp(-d / max(smear * 2.0, 0.5)) : 0.0);
    iq += q.yz * w;
    wc += w;
  }
  iq /= max(wc, 1e-5);

  // ---- chiado, manchas de cor e falhas ----
  float xv = px.x / L;
  // Chiado fino: grãos esticados na horizontal (a fita lê linha por linha), em dois tamanhos.
  float ln = (vnoise(vec2(px.x / max(L * 1.6, 1.0), line * 1.7 + fr * 17.3 + sd)) - 0.5) * 1.3;
  ln += (hash12(vec2(floor(px.x / max(L * 0.7, 1.0)), line + fr * 31.0 + sd)) - 0.5) * 0.8;
  Y += ln * u_v1.z * (1.0 + trk * 4.0);
  // Manchas de cor: compridas na horizontal, mais visíveis no escuro.
  float cn = u_v1.y * (1.0 - 0.55 * clamp(Y, 0.0, 1.0));
  iq.x += (vnoise(vec2(xv * 0.035 + fr * 3.1, line * 0.45 + sd)) - 0.5) * 2.0 * cn;
  iq.y += (vnoise(vec2(xv * 0.035 + 57.0 + fr * 2.7, line * 0.45 + sd + 9.0)) - 0.5) * 2.0 * cn;
  // Falha da fita: um risco branco curto, de pontas macias, numa linha.
  float sr = u_v1.w * (1.0 + trk * 30.0);
  float hl = hash12(vec2(line * 1.13, fr * 1.71 + sd * 3.0));
  if (hl < sr * 0.012) {
    float x0 = hash12(vec2(line + 3.1, fr + sd)) * (u_res.x / L);
    float len = 5.0 + hash12(vec2(line, fr * 0.3 + 7.0)) * 45.0;
    float u = (xv - x0) / len;
    if (u > 0.0 && u < 1.0) {
      float a = smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.55, 1.0, u)) * 0.92;
      Y = mix(Y, 0.96, a);
      iq *= 1.0 - a;
    }
  }
  // Chuvisco do tracking e da troca de cabeças: pontos brancos esticados na horizontal.
  float snowK = trk * 0.55 + hsK * 0.35;
  if (snowK > 0.0) {
    float s = hash12(vec2(floor(xv * 0.8), line + fr * 13.0));
    float s2 = vnoise(vec2(xv * 0.25, line * 0.9 + fr * 5.0));
    Y = mix(Y, s > 0.5 ? 0.95 : 0.05, step(1.0 - snowK * 0.5, s2) * snowK);
    Y += (s - 0.5) * 0.35 * snowK;
  }
  if (hsK > 0.0) {
    Y = mix(Y, Y * 0.7, hsK * 0.5);
    iq *= 1.0 - hsK * 0.6;
  }

  // ---- cor de fita: menos saturada, preto acinzentado, branco que estoura macio ----
  float wob = u_v3.w;
  float ang = wob * 0.6;
  iq = vec2(iq.x * cos(ang) - iq.y * sin(ang), iq.x * sin(ang) + iq.y * cos(ang));
  iq *= u_v3.x * (1.0 - abs(wob) * 0.25);
  iq.x += u_v3.z * 0.03;
  Y = u_v3.y + Y * (1.0 - u_v3.y * 1.25);
  // Borda preta: onde a linha andou para a direita (ou a borda da fita), com transição de um ponto de vídeo.
  float edgeM = smoothstep(-0.6 * L, 0.6 * L, px.x - dx * L - edgeL * L);
  Y *= edgeM;
  iq *= edgeM;
  Y = Y > 0.85 ? 0.85 + (1.0 - exp(-(Y - 0.85) * 4.0)) * 0.13 : Y;
  gl_FragColor = vec4(clamp(yiq2rgb(vec3(Y, iq)), 0.0, 1.0), 1.0);
}`;

// ------------------------------------------------------------------------------------------------- Anos 80 / TV

const RETRO_FRAG = `${COMMON}
uniform vec4 u_r0; // curva, máscara, linhas (força), quantas linhas
uniform vec4 u_r1; // brilho, saturação, preto lavado, quente
uniform vec4 u_r2; // contraste, cores separadas, grão, vinheta
uniform vec4 u_r3; // macio, força das cores de sombra/luz, monocromático, piscar
uniform vec3 u_sh;
uniform vec3 u_hi;
uniform sampler2D u_glow;
uniform float u_useGlow;

vec3 softSample(vec2 uv, float r) {
  if (r < 0.05) return src(uv);
  vec2 o = vec2(r) / u_res;
  vec3 c = src(uv) * 0.36;
  c += src(uv + vec2(o.x, 0.0)) * 0.16 + src(uv - vec2(o.x, 0.0)) * 0.16;
  c += src(uv + vec2(0.0, o.y)) * 0.16 + src(uv - vec2(0.0, o.y)) * 0.16;
  return c;
}

void main() {
  float S = min(u_res.x, u_res.y);
  vec2 asp = u_res / S;
  vec2 uv = v_uv;
  vec2 cc = (uv - 0.5) * asp;
  // Tela curva: o meio vem para a frente (as bordas puxam imagem de mais longe).
  float curv = u_r0.x;
  if (curv > 0.0) {
    float r2 = dot(cc, cc);
    cc *= 1.0 + curv * r2 * 0.9;
    uv = cc / asp + 0.5;
  }
  // Fora da tela curva: preto, com cantos arredondados e borda macia.
  float inside = 1.0;
  if (curv > 0.0) {
    vec2 q = abs(cc) - (0.5 * asp - vec2(0.06 * curv * 4.0));
    float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.06 * curv * 4.0;
    inside = 1.0 - smoothstep(-1.5 / S, 1.5 / S, dist);
  }
  // Linhas de varredura: o feixe acende o meio de cada linha; no claro ele engorda e quase fecha o vão.
  float lines = u_r0.w;
  float period = S / lines;
  float scanK = u_r0.z * smoothstep(1.6, 3.2, period);
  vec2 suv = uv;
  float pyl = uv.y * u_res.y / period;
  if (scanK > 0.0) suv.y = mix(uv.y, (floor(pyl) + 0.5) * period / u_res.y, scanK * 0.85);
  // Cores separadas: o vermelho e o azul caem um pouco fora do lugar, mais nas bordas.
  float ab = u_r2.y * u_ref;
  vec2 dir = (uv - 0.5) * asp;
  vec2 off = (vec2(1.0, 0.0) * 1.2 + dir * 6.0) * ab / u_res;
  float soft = u_r3.x * 1.6 * u_ref;
  vec3 col;
  col.r = softSample(suv + off, soft).r;
  col.g = softSample(suv, soft).g;
  col.b = softSample(suv - off, soft).b;
  // Brilho em volta das luzes (o passo do brilho, feito antes em 1/4 do tamanho).
  if (u_useGlow > 0.5) col += texture2D(u_glow, uv).rgb * u_r1.x * 0.9;
  // Cor de época: contraste, saturação, quente, preto lavado e cores de sombra e luz.
  float Y = luma(col);
  col = mix(vec3(Y), col, u_r1.y);
  col = mix(col, vec3(luma(col)), u_r3.z);
  col = (col - 0.5) * u_r2.x + 0.5;
  col += vec3(0.06, 0.0, -0.07) * u_r1.w;
  float Y2 = clamp(luma(col), 0.0, 1.0);
  vec3 tinted = mix(u_sh, u_hi, smoothstep(0.0, 1.0, Y2)) * (Y2 * 0.85 + 0.15) + col * 0.15;
  col = mix(col, tinted * (Y2 > 0.0 ? 1.0 : 0.0) + (col - vec3(Y2)) * 0.5, u_r3.y * 0.7);
  col = u_r1.z * vec3(1.0, 0.96, 1.05) + col * (1.0 - u_r1.z * 1.3);
  // Linhas: o perfil do feixe (mais largo no claro).
  if (scanK > 0.0) {
    float dy = fract(pyl) - 0.5;
    float wdt = mix(0.22, 0.42, clamp(luma(col), 0.0, 1.0));
    float beam = exp(-0.5 * dy * dy / (wdt * wdt));
    float avg = min(1.0, wdt * 2.5066);
    col *= mix(1.0, beam / avg, scanK);
  }
  // Máscara do vidro: listras R, G e B de 3 pontos (só quando cabem na tela sem formar desenho falso).
  float mp = max(3.0, 3.0 * u_ref);
  float maskK = u_r0.y * smoothstep(2.2, 3.4, mp);
  if (maskK > 0.0) {
    float ph = fract(gl_FragCoord.x / mp) * 3.0;
    vec3 m = vec3(
      smoothstep(0.0, 0.4, ph) * (1.0 - smoothstep(0.9, 1.3, ph)),
      smoothstep(0.9, 1.3, ph) * (1.0 - smoothstep(1.9, 2.3, ph)),
      smoothstep(1.9, 2.3, ph) * (1.0 - smoothstep(2.8, 3.0, ph)) + (1.0 - smoothstep(0.0, 0.2, ph)) * 0.0
    );
    m = m * 0.8 + 0.2;
    col *= mix(vec3(1.0), m * 2.1, maskK);
  }
  // Grão fino e piscar.
  float fr = u_frame;
  if (u_r2.z > 0.0) {
    vec2 gp = gl_FragCoord.xy / max(1.3 * u_ref, 0.75);
    float g = vnoise(gp + vec2(fr * 37.1, fr * 17.7)) * 0.65 + hash12(gl_FragCoord.xy + fr * 7.31) * 0.35 - 0.5;
    float Yg = clamp(luma(col), 0.0, 1.0);
    col += g * u_r2.z * 0.18 * (0.35 + 2.4 * Yg * (1.0 - Yg));
  }
  col *= 1.0 + (hash12(vec2(fr, u_seed)) - 0.5) * 0.06 * u_r3.w + sin(u_time * 50.0) * 0.006 * u_r3.w;
  // Vinheta.
  float v = length((v_uv - 0.5) * vec2(asp.x / max(asp.x, asp.y), asp.y / max(asp.x, asp.y)) * 1.414);
  col *= 1.0 - u_r2.w * smoothstep(0.45, 1.25, v) * 0.85;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0) * inside, 1.0);
}`;

// ---------------------------------------------------------------------------------------------------------- Glitch

const GLITCH_FRAG = `${COMMON}
uniform vec4 u_g0; // rajada (0 a 1), cores separadas, blocos, tamanho do bloco
uniform vec4 u_g1; // padrão de compressão, cores trocadas, tremor de base, semente da rajada
uniform vec4 u_sl[8]; // faixas: y0, y1, dx
uniform float u_nsl;

vec3 dctPattern(vec2 bu, vec2 id) {
  vec2 f1 = floor(hash22(id + 3.7) * 6.0) + 1.0;
  vec2 f2 = floor(hash22(id + 9.1) * 4.0);
  float p = cos(3.14159 * (2.0 * bu.x * 8.0 + 1.0) * f1.x / 16.0) * cos(3.14159 * (2.0 * bu.y * 8.0 + 1.0) * f1.y / 16.0);
  float q = cos(3.14159 * (2.0 * bu.x * 8.0 + 1.0) * f2.x / 16.0) * cos(3.14159 * (2.0 * bu.y * 8.0 + 1.0) * f2.y / 16.0);
  vec3 a = hash22(id + 1.3).xyx * vec3(1.0, 1.0, 0.0) + vec3(0.0, 0.0, hash12(id + 5.5));
  return (a - 0.5) * p * 0.9 + (hash22(id + 7.7).yxy - 0.5) * q * 0.5;
}

void main() {
  vec2 uv = v_uv;
  vec2 px = uv * u_res;
  float on = u_g0.x;
  float fr = u_frame;
  // Tremor de base: de vez em quando uma linha fina escorrega.
  float bj = u_g1.z;
  if (bj > 0.0) {
    float row = floor(px.y / (3.0 * u_ref));
    float h = hash12(vec2(row, floor(fr / 2.0) + u_seed));
    if (h < 0.025 * bj) uv.x += (hash12(vec2(row, fr)) - 0.5) * 0.02 * bj;
  }
  // Faixas rasgadas: andam para os lados e dão a volta.
  float inSlice = 0.0;
  for (int i = 0; i < 8; i++) {
    if (float(i) >= u_nsl) break;
    vec4 s = u_sl[i];
    if (uv.y >= s.x && uv.y < s.y) {
      uv.x = fract(uv.x - s.z);
      inSlice = 1.0;
    }
  }
  px = uv * u_res;
  // Blocos de compressão quebrados: aparecem em grupos (uma área do quadro perde os dados).
  float bs = max(4.0, u_g0.w * u_ref);
  vec2 bid = floor(px / bs);
  vec2 bu = fract(px / bs);
  float bseed = u_g1.w;
  vec2 region = floor(px / (bs * vec2(7.0, 2.0)));
  float hr = hash12(region + bseed * 13.1);
  float corrupted = 0.0;
  float mode = 0.0;
  if (u_g0.z > 0.0 && hr < u_g0.z * 0.22) {
    float hb = hash12(bid + bseed * 7.3);
    if (hb < 0.75) {
      corrupted = 1.0;
      mode = hash12(region * 1.7 + bid * 0.13 + bseed);
    }
  }
  vec2 suv = uv;
  if (corrupted > 0.5) {
    if (mode < 0.38) {
      // Cópia de outro lugar (o vetor de movimento errado).
      vec2 mv = (floor(hash22(region + bseed) * vec2(9.0, 5.0)) - vec2(4.0, 2.0)) * bs;
      suv = (bid * bs + bu * bs + mv) / u_res;
    } else if (mode < 0.68) {
      // O bloco escorre: repete a linha de cima dele para baixo.
      suv = vec2(uv.x, (bid.y * bs + 0.5) / u_res.y);
    } else {
      suv = (bid * bs + bs * 0.5) / u_res;
    }
  }
  float sh = u_g0.y * 0.011 * (1.0 + corrupted * 0.8 + inSlice * 0.6);
  vec3 col;
  col.r = src(vec2(fract(suv.x + sh), suv.y)).r;
  col.g = src(suv).g;
  col.b = src(vec2(fract(suv.x - sh * 0.8), suv.y)).b;
  if (corrupted > 0.5 && mode >= 0.68) {
    // Padrão de cossenos da compressão em cima da cor média do bloco.
    col += dctPattern(bu, bid + bseed) * 0.55 * u_g1.x;
    col = floor(col * 6.0 + 0.5) / 6.0;
  }
  if (corrupted > 0.5 && u_g1.y > 0.0) {
    // A área inteira perde a cor do jeito do vídeo digital: fica verde ou rosa (a cor do sinal zerada ou estourada),
    // ou com poucos tons.
    float hc = hash12(region * 0.71 + bseed + 2.0);
    float y = luma(col);
    if (hc < 0.3 * u_g1.y) col = vec3(y * 0.3, y * 1.05 + 0.06, y * 0.42);
    else if (hc < 0.48 * u_g1.y) col = vec3(y * 1.05 + 0.1, y * 0.32, y * 0.95 + 0.08);
    else if (hc < 0.7 * u_g1.y) col = floor(col * 3.0 + 0.5) / 3.0;
  }
  // Faixas rasgadas ganham uma borda clara fina de cima (o corte da linha).
  if (inSlice > 0.5) col *= 1.0 + 0.12 * on;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

// ---------------------------------------------------------------------------------------------------------- Hacker

const HACKER_FRAG = `${COMMON}
uniform vec4 u_h0; // monocromático, matiz, chuva, escurecer
uniform vec4 u_h1; // linhas, brilho, piscar, vinheta
uniform vec4 u_g0; // rajada, cores separadas
uniform vec4 u_sl[8];
uniform float u_nsl;
uniform sampler2D u_glyphs; // 32 letras numa fileira
uniform sampler2D u_glow;
uniform float u_useGlow;

vec3 hue2rgb(float h) {
  vec3 k = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return k;
}

float glyph(vec2 cell, vec2 cu, float t) {
  // A letra da célula troca de tempos em tempos (cada célula no seu ritmo).
  float rate = 1.5 + hash12(cell + 4.0) * 7.0;
  float idx = floor(hash12(cell + floor(t * rate + hash12(cell) * 10.0) * 0.731) * 32.0);
  vec2 g = vec2((idx + 0.1 + cu.x * 0.8) / 32.0, 0.06 + cu.y * 0.88);
  return texture2D(u_glyphs, g).a;
}

void main() {
  vec2 uv = v_uv;
  float S = min(u_res.x, u_res.y);
  vec2 asp = u_res / S;
  for (int i = 0; i < 8; i++) {
    if (float(i) >= u_nsl) break;
    vec4 s = u_sl[i];
    if (uv.y >= s.x && uv.y < s.y) uv.x = fract(uv.x - s.z);
  }
  float sh = u_g0.y * 0.008;
  vec3 col = vec3(src(vec2(uv.x + sh, uv.y)).r, src(uv).g, src(vec2(uv.x - sh, uv.y)).b);
  vec3 hc = mix(hue2rgb(u_h0.y), vec3(1.0), 0.12);
  // Fósforo: preto quase puro, meios-tons na cor e as luzes clareando para o branco (não é um filtro verde chapado).
  float Y = pow(clamp(luma(col), 0.0, 1.0), 1.2);
  vec3 dark = hc * 0.025;
  vec3 mid = hc * 0.6;
  vec3 hi = mix(hc, vec3(1.0), 0.6);
  vec3 mono = Y < 0.62 ? mix(dark, mid, Y / 0.62) : mix(mid, hi, (Y - 0.62) / 0.38);
  col = mix(col, mono, u_h0.x);
  col *= 1.0 - u_h0.w * u_h0.z;
  // Código caindo: colunas de letras, a ponta acesa e o rastro apagando.
  if (u_h0.z > 0.0) {
    vec2 px = v_uv * u_res;
    float cw = S / 44.0;
    vec2 csz = vec2(cw, cw * 1.35);
    vec2 cell = floor(px / csz);
    vec2 cu = fract(px / csz);
    float rows = u_res.y / csz.y;
    vec3 rain = vec3(0.0);
    for (int j = 0; j < 2; j++) {
      float fj = float(j);
      vec2 key = vec2(cell.x, fj * 17.0 + u_seed);
      float speed = mix(5.0, 15.0, hash12(key));
      float len = mix(7.0, 26.0, hash12(key + 1.3));
      float period = rows + len + hash12(key + 2.7) * rows;
      float head = mod(u_time * speed + hash12(key + 5.1) * period, period);
      float dist = head - cell.y;
      if (dist >= 0.0 && dist < len) {
        float g = glyph(cell + fj * 101.0, cu, u_time);
        float b = pow(1.0 - dist / len, 1.7);
        float isHead = 1.0 - smoothstep(0.0, 1.2, dist);
        rain += (hc * b * 0.95 + vec3(0.85, 1.0, 0.9) * isHead) * g;
      }
    }
    col += rain * u_h0.z;
  }
  if (u_useGlow > 0.5) col += luma(texture2D(u_glow, v_uv).rgb) * hc * u_h1.y * 0.7;
  // Linhas finas do monitor.
  float period = max(3.0 * u_ref, 2.0);
  float sk = u_h1.x * smoothstep(1.8, 3.0, period);
  float dy = fract(gl_FragCoord.y / period) - 0.5;
  col *= 1.0 - sk * 0.45 * smoothstep(0.1, 0.5, abs(dy));
  // Piscar e vinheta.
  float fr = u_frame;
  col *= 1.0 + (hash12(vec2(fr, u_seed + 3.0)) - 0.5) * 0.1 * u_h1.z;
  float v = length((v_uv - 0.5) * vec2(asp.x / max(asp.x, asp.y), asp.y / max(asp.x, asp.y)) * 1.414);
  col *= 1.0 - u_h1.w * smoothstep(0.4, 1.2, v) * 0.85;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

// ---------------------------------------------------------------------------------------------------------- Filme

const FILM_FRAG = `${COMMON}
uniform vec4 u_f0; // grão, tamanho do grão, preto e branco, sépia
uniform vec4 u_f1; // quente, preto lavado, contraste, saturação
uniform vec4 u_f2; // luz do quadro, balanço x, balanço y (com pulo), vinheta
uniform vec4 u_f3; // poeira, brilho vermelho, macio, janela do Super 8
uniform vec4 u_sc[4]; // riscos: x, largura, força, claro(1)/escuro(-1)
uniform float u_nsc;
uniform vec4 u_hr[2]; // cabelos: x, y, ângulo, comprimento
uniform vec4 u_hr2[2]; // curva, força
uniform float u_nhr;
uniform sampler2D u_glow;
uniform float u_useGlow;

void main() {
  float S = min(u_res.x, u_res.y);
  vec2 asp = u_res / S;
  vec2 uv = v_uv + vec2(u_f2.y, u_f2.z);
  vec2 px = v_uv * u_res;
  float fr = u_frame;
  // Imagem macia (a lente e a cópia do filme).
  float r = u_f3.z * 1.5 * u_ref;
  vec2 o = vec2(r) / u_res;
  vec3 col = srcB(uv) * 0.4;
  if (r > 0.05) {
    col += (srcB(uv + vec2(o.x, 0.0)) + srcB(uv - vec2(o.x, 0.0)) + srcB(uv + vec2(0.0, o.y)) + srcB(uv - vec2(0.0, o.y))) * 0.15;
  } else col *= 2.5;
  // A emenda (pulo): a linha preta entre dois quadros aparece.
  if (uv.y < 0.0 || uv.y > 1.0) col = vec3(0.02);
  // Cor do filme.
  col = (col - 0.5) * u_f1.z + 0.5;
  col += vec3(0.07, 0.015, -0.07) * u_f1.x;
  float Y = clamp(luma(col), 0.0, 1.0);
  col = mix(vec3(Y), col, u_f1.w);
  vec3 bw = vec3(Y) * vec3(1.0, 0.985, 0.95);
  vec3 sep = Y < 0.5 ? mix(vec3(0.06, 0.035, 0.02), vec3(0.6, 0.44, 0.28), Y * 2.0) : mix(vec3(0.6, 0.44, 0.28), vec3(1.0, 0.95, 0.84), (Y - 0.5) * 2.0);
  col = mix(col, mix(bw, sep, u_f0.w), u_f0.z);
  col = u_f1.y * vec3(1.0, 0.97, 0.92) + col * (1.0 - u_f1.y * 1.55);
  // Brilho vermelho em volta das luzes (a luz atravessa o filme e volta pela base).
  if (u_useGlow > 0.5) col += texture2D(u_glow, uv).rgb * vec3(1.0, 0.32, 0.12) * u_f3.y * 1.6;
  col *= u_f2.x;
  // Grão: muda a cada quadro, mais forte nos meios-tons, com tamanhos misturados (não é chuvisco de TV).
  if (u_f0.x > 0.0) {
    float gs = max(u_f0.y * u_ref, 0.6);
    vec2 gp = px / gs;
    vec2 t1 = vec2(fr * 37.13, fr * 17.71) + u_seed;
    float n1 = vnoise(gp + t1);
    float n2 = vnoise(gp * 2.07 + t1.yx * 1.3);
    float n3 = hash12(floor(px) + t1);
    float g = n1 * 0.5 + n2 * 0.3 + n3 * 0.2 - 0.5;
    vec3 gc = vec3(g);
    // Filme colorido: cada camada de cor tem o seu grão (um pouco).
    float color = 1.0 - u_f0.z;
    if (color > 0.0) {
      gc += (vec3(vnoise(gp * 1.3 + t1 * 0.7), vnoise(gp * 1.3 + t1 * 1.1 + 31.0), vnoise(gp * 1.3 + t1 * 0.9 + 77.0)) - 0.5) * 0.45 * color;
    }
    float Yg = clamp(luma(col), 0.0, 1.0);
    col += gc * u_f0.x * 0.34 * (0.3 + 2.8 * Yg * (1.0 - Yg));
  }
  // Poeira: pontinhos e manchas de formato irregular, quase sempre escuros, sorteados a cada quadro.
  if (u_f3.x > 0.0) {
    float cs = S / 13.0;
    vec2 cell = floor(px / cs);
    for (int k = 0; k < 2; k++) {
      vec2 key = cell + vec2(float(k) * 31.7, fr * 7.77 + u_seed);
      float h = hash12(key);
      if (h < u_f3.x * 0.11) {
        vec2 c = (cell + 0.15 + hash22(key + 1.1) * 0.7) * cs;
        float big = hash12(key + 2.2);
        float rad = (0.8 + 3.8 * big * big * big) * u_ref * 1.6;
        vec2 d = (px - c) / rad;
        float a = atan(d.y, d.x);
        float wob = 0.55 * (vnoise(vec2(a * 1.6 + h * 40.0, h * 9.0)) - 0.5);
        float dd = length(d) + wob;
        float m = 1.0 - smoothstep(0.55, 1.05, dd);
        if (m > 0.0) {
          float white = step(0.78, hash12(key + 3.3));
          col = mix(col, white > 0.5 ? vec3(0.92, 0.92, 0.88) : vec3(0.03), m * (0.7 + 0.3 * hash12(key + 4.4)));
        }
      }
    }
  }
  // Riscos: linhas finas na vertical, que falham e voltam ao longo da altura.
  for (int i = 0; i < 4; i++) {
    if (float(i) >= u_nsc) break;
    vec4 s = u_sc[i];
    float w = max(s.y * u_ref, 0.6);
    float dx = abs(px.x - s.x * u_res.x);
    float a = 1.0 - smoothstep(w * 0.3, w, dx);
    if (a > 0.0) {
      float along = vnoise(vec2(px.y / (S * 0.05), float(i) * 13.0 + floor(fr / 3.0)));
      a *= s.z * smoothstep(0.2, 0.45, along) * (0.6 + 0.4 * vnoise(vec2(px.y / (S * 0.008), fr + float(i))));
      col = s.w > 0.0 ? mix(col, vec3(0.93, 0.92, 0.88), a) : col * (1.0 - a * 0.85);
    }
  }
  // Fios de cabelo: uma curva escura e fina, presa perto da borda.
  for (int i = 0; i < 2; i++) {
    if (float(i) >= u_nhr) break;
    vec4 h = u_hr[i];
    vec4 h2 = u_hr2[i];
    vec2 p0 = h.xy * u_res;
    vec2 dir = vec2(cos(h.z), sin(h.z));
    vec2 nor = vec2(-dir.y, dir.x);
    float len = h.w * S;
    vec2 d = px - p0;
    float along = dot(d, dir);
    if (along > 0.0 && along < len) {
      float tt = along / len;
      float bend = h2.x * len * 0.18 * (sin(tt * 3.14159 * 1.3) + 0.4 * sin(tt * 9.0 + h.z));
      float perp = dot(d, nor) - bend;
      float w = 0.9 * u_ref + 0.4;
      float a = (1.0 - smoothstep(w * 0.25, w, abs(perp))) * h2.y * smoothstep(0.0, 0.08, tt) * (1.0 - smoothstep(0.9, 1.0, tt));
      col *= 1.0 - a * 0.9;
    }
  }
  // Vinheta ou janela arredondada do Super 8.
  vec2 cc = (v_uv - 0.5) * asp;
  float v = length((v_uv - 0.5) * vec2(asp.x / max(asp.x, asp.y), asp.y / max(asp.x, asp.y)) * 1.414);
  col *= 1.0 - u_f2.w * smoothstep(0.35, 1.3, v) * 0.9;
  if (u_f3.w > 0.0) {
    vec2 half_ = 0.5 * asp - vec2(0.018);
    float rad = 0.07;
    vec2 q = abs(cc) - half_ + rad;
    float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rad;
    float edge = 1.0 - smoothstep(-0.03, 0.004, dist);
    col = mix(col * vec3(0.12, 0.08, 0.06), col, mix(1.0, edge, u_f3.w));
  }
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

// ---------------------------------------------------------------------------------------------------------- Luz

const LIGHT_FRAG = `${COMMON}
uniform vec4 u_l0; // brilho colado, névoa, risco, raios
uniform vec4 u_l1; // luz vazando, duas cores, polícia, escurecer
uniform vec4 u_l2; // saturação, contraste, quente, vinheta
uniform float u_grain;
uniform sampler2D u_glow;
uniform float u_useGlow;

vec3 glowAt(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec3(0.0);
  return texture2D(u_glow, uv).rgb;
}
// Soma de luz: clareia sem estourar de uma vez.
vec3 addLight(vec3 c, vec3 l) { return 1.0 - (1.0 - clamp(c, 0.0, 1.0)) * (1.0 - clamp(l, 0.0, 1.0)); }
// O giroflex: dois lampejos seguidos e uma pausa (0 a 1), com a lâmpada apagando aos poucos.
float beacon(float t) {
  float p = fract(t);
  float a = exp(-pow((p - 0.10) / 0.055, 2.0));
  float b = exp(-pow((p - 0.27) / 0.055, 2.0));
  return max(a, b) + 0.18 * exp(-pow((p - 0.2) / 0.16, 2.0));
}

void main() {
  float S = min(u_res.x, u_res.y);
  vec2 asp = u_res / S;
  vec2 uv = v_uv;
  vec3 col = src(uv);
  // Cor: escurecer (puxa mais os meios-tons que os claros), contraste, saturação e quente.
  col *= 1.0 - u_l1.w * (1.0 - 0.45 * smoothstep(0.5, 1.0, luma(col)));
  col = (col - 0.5) * u_l2.y + 0.5;
  col = mix(vec3(luma(col)), col, u_l2.x);
  col += vec3(0.05, 0.012, -0.05) * u_l2.z;
  col = clamp(col, 0.0, 1.0);

  // Duas luzes coloridas: rosa de um lado e azul do outro, na luz que a cena já tem (a sombra continua sombra).
  if (u_l1.y > 0.0) {
    float sway = (vnoise(vec2(u_time * 0.35 + u_seed, 1.7)) - 0.5) * 0.22;
    float x = smoothstep(0.12, 0.88, uv.x + sway + (uv.y - 0.5) * 0.18);
    vec3 tint = mix(vec3(1.0, 0.16, 0.72), vec3(0.10, 0.46, 1.0), x);
    float Y = luma(col);
    vec3 lit = tint * (Y * 1.75 + 0.035);
    lit = mix(lit, vec3(1.0), smoothstep(0.62, 1.15, Y) * 0.6);
    // O que já é luz colorida e viva (um letreiro, o texto em neon) fica na cor dele.
    float mx = max(col.r, max(col.g, col.b));
    float vivid = (mx - min(col.r, min(col.g, col.b))) / max(mx, 0.001);
    float keep = smoothstep(0.35, 0.75, vivid) * smoothstep(0.35, 0.6, mx);
    col = mix(col, lit, u_l1.y * 0.72 * (1.0 - keep));
  }
  // Giroflex: cada lado pisca na sua vez.
  if (u_l1.z > 0.0) {
    float t = u_time * 1.55;
    float red = beacon(t);
    float blue = beacon(t + 0.5);
    float left = smoothstep(1.05, 0.0, uv.x);
    float right = smoothstep(-0.05, 1.0, uv.x);
    float Y = luma(col);
    vec3 r = vec3(1.0, 0.07, 0.06) * red * left;
    vec3 b = vec3(0.08, 0.22, 1.0) * blue * right;
    col += (r + b) * (Y * 1.5 + 0.09) * u_l1.z;
  }

  if (u_useGlow > 0.5) {
    if (u_l0.x > 0.0) col = addLight(col, glowAt(uv) * u_l0.x * 0.75);
    // Névoa: o brilho espalhado longe, em três voltas (cada pixel começa num ângulo próprio, sem desenhar círculos).
    if (u_l0.y > 0.0) {
      vec3 h = vec3(0.0);
      float wsum = 0.0;
      float a0 = hash12(gl_FragCoord.xy) * 6.2832;
      for (int i = 0; i < 21; i++) {
        float f = (float(i) + 0.5) / 21.0;
        float a = a0 + float(i) * 2.39996;
        float w = 1.0 - f * 0.75;
        h += glowAt(uv + vec2(cos(a), sin(a)) * sqrt(f) * 0.17 / asp) * w;
        wsum += w;
      }
      col = addLight(col, h / wsum * u_l0.y * 0.85);
    }
    // Risco da lente anamórfica: só o que é bem claro, espalhado na horizontal, azul.
    if (u_l0.z > 0.0) {
      float streak = 0.0;
      float j = hash12(gl_FragCoord.xy + 3.0) - 0.5;
      for (int i = -16; i <= 16; i++) {
        float f = (float(i) + j) / 16.0;
        float w = exp(-abs(f) * 3.2);
        vec2 q = uv + vec2(f * 0.46, 0.0);
        // Só a luz pequena risca (farol, lâmpada): numa parede clara, o que está em cima e embaixo é igual e se anula.
        float around = 0.5 * (luma(glowAt(q + vec2(0.0, 0.055))) + luma(glowAt(q - vec2(0.0, 0.055))));
        streak += max(0.0, luma(glowAt(q)) - around) * w;
      }
      col = addLight(col, (1.0 - exp(-streak * 0.75)) * vec3(0.22, 0.5, 1.0) * u_l0.z);
    }
    // Raios: a luz caminha do que é claro para longe da fonte, no alto (que anda devagar).
    if (u_l0.w > 0.0) {
      vec2 sun = vec2(0.5 + 0.32 * sin(u_time * 0.11 + u_seed), -0.18);
      vec2 dir = (sun - uv) * 0.72;
      vec3 r = vec3(0.0);
      float j = hash12(gl_FragCoord.xy + 9.0);
      for (int i = 0; i < 28; i++) {
        float f = (float(i) + j) / 28.0;
        r += glowAt(uv + dir * f) * (1.0 - f * 0.65);
      }
      // Feixes: a luz não chega por igual em todos os ângulos.
      vec2 d = (uv - sun) * asp;
      float ang = atan(d.x, d.y);
      float beams = 0.45 + 0.55 * vnoise(vec2(ang * 13.0 + u_seed, u_time * 0.25)) + 0.35 * vnoise(vec2(ang * 34.0, u_time * 0.4 + 7.0));
      col = addLight(col, r / 28.0 * beams * vec3(1.0, 0.9, 0.7) * u_l0.w * 1.35);
    }
  }
  // Luz vazando: manchas quentes que entram pelos lados, andam e mudam de tamanho.
  if (u_l1.x > 0.0) {
    vec2 q = (uv - 0.5) * asp;
    vec3 leak = vec3(0.0);
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float side = i == 1 ? 1.0 : -1.0;
      float t = u_time * (0.22 + 0.07 * fi) + u_seed * 0.37 + fi * 11.3;
      vec2 c = vec2(side * asp.x * (0.62 - 0.22 * vnoise(vec2(t, fi))), (vnoise(vec2(t * 0.8, fi + 5.0)) - 0.5) * asp.y * 1.5);
      vec2 e = (q - c) * vec2(1.5, 0.8);
      float wob = vnoise(q * 2.2 + vec2(t * 0.9, fi * 3.0)) * 0.22;
      float m = smoothstep(0.62, 0.0, length(e) - wob);
      vec3 tint = i == 0 ? vec3(1.0, 0.42, 0.08) : i == 1 ? vec3(1.0, 0.18, 0.30) : vec3(1.0, 0.72, 0.28);
      leak += tint * m * m * (0.55 + 0.6 * vnoise(vec2(t * 1.7, fi + 9.0)));
    }
    col = addLight(col, leak * u_l1.x * 0.85);
  }
  if (u_l2.w > 0.0) {
    vec2 cc = (uv - 0.5) * asp / length(asp * 0.5);
    col *= 1.0 - u_l2.w * smoothstep(0.35, 1.15, length(cc)) * 0.85;
  }
  // Um grão mínimo: degradê largo de luz sem faixas.
  col += (hash12(gl_FragCoord.xy + u_frame * 1.7) - 0.5) / 255.0 * u_grain;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

// ---------------------------------------------------------------------------------------------- brilho (2 passos)

/** Passo 1: em 1/4 do tamanho, só o que é claro, espalhado na horizontal. */
const BRIGHT_FRAG = `
precision highp float;
uniform sampler2D u_tex;
uniform float u_flip;
uniform vec2 u_step;   // um ponto do quadro pequeno, em coordenadas de textura (já com o espaçamento)
uniform float u_thr;
varying vec2 v_uv;
vec3 at(vec2 uv) {
  vec3 c = texture2D(u_tex, vec2(uv.x, u_flip > 0.5 ? 1.0 - uv.y : uv.y)).rgb;
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  return c * smoothstep(u_thr, u_thr + 0.25, l);
}
void main() {
  vec3 c = vec3(0.0);
  float wsum = 0.0;
  for (int i = -4; i <= 4; i++) {
    float f = float(i);
    float w = exp(-0.5 * f * f / 5.0);
    c += at(v_uv + vec2(u_step.x * f, 0.0)) * w;
    wsum += w;
  }
  gl_FragColor = vec4(c / wsum, 1.0);
}`;

/** Passo 2: espalha na vertical. */
const BLUR_V_FRAG = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_step;
varying vec2 v_uv;
void main() {
  vec3 c = vec3(0.0);
  float wsum = 0.0;
  for (int i = -4; i <= 4; i++) {
    float f = float(i);
    float w = exp(-0.5 * f * f / 5.0);
    c += texture2D(u_tex, v_uv + vec2(0.0, u_step.y * f)).rgb * w;
    wsum += w;
  }
  gl_FragColor = vec4(c / wsum, 1.0);
}`;

type Prog = { prog: WebGLProgram; loc: Map<string, WebGLUniformLocation | null> };

const FRAGS = { vhs: VHS_FRAG, retro: RETRO_FRAG, glitch: GLITCH_FRAG, hacker: HACKER_FRAG, film: FILM_FRAG, light: LIGHT_FRAG } as const;

/** As letras da chuva de código (números, hexadecimal e símbolos). */
const GLYPH_CHARS = '0123456789ABCDEF<>/=+*#%$&@?!:;{';

/**
 * Desenha os efeitos numa placa de vídeo (um contexto WebGL). Quem chama deixa o quadro de destino e a área (viewport)
 * escolhidos; o efeito lê a imagem de entrada de uma textura e escreve o quadro inteiro, sem transparência.
 */
export class EffectRenderer {
  private progs = new Map<string, Prog>();
  private fbo: { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number }[] = [];
  private glyphTex: WebGLTexture | null = null;
  private black: WebGLTexture;

  constructor(private gl: WebGLRenderingContext) {
    this.black = this.texture(1, 1, new Uint8Array([0, 0, 0, 0]));
  }

  private texture(w: number, h: number, data: Uint8Array | null): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return tex;
  }

  private program(key: string, vert: string, frag: string): Prog {
    let p = this.progs.get(key);
    if (!p) {
      const prog = compileProgram(this.gl, vert, frag);
      p = { prog, loc: new Map() };
      this.progs.set(key, p);
    }
    return p;
  }

  private u(p: Prog, name: string): WebGLUniformLocation | null {
    if (!p.loc.has(name)) p.loc.set(name, this.gl.getUniformLocation(p.prog, name));
    return p.loc.get(name)!;
  }

  /** Compila todos os programas agora (para a primeira prévia não engasgar). Devolve false se algum falhar. */
  warm(): boolean {
    try {
      for (const k of Object.keys(FRAGS) as (keyof typeof FRAGS)[]) this.program(k, QUAD_VERT, FRAGS[k]);
      this.program('bright', PLAIN_VERT, BRIGHT_FRAG);
      this.program('blurv', PLAIN_VERT, BLUR_V_FRAG);
      return true;
    } catch (e) {
      console.warn('Efeitos sem placa de vídeo:', e);
      return false;
    }
  }

  private target(i: number, w: number, h: number) {
    const gl = this.gl;
    let t = this.fbo[i];
    if (t && t.w === w && t.h === h) return t;
    if (!t) {
      t = this.fbo[i] = { fb: gl.createFramebuffer()!, tex: this.texture(1, 1, null), w: 0, h: 0 };
    }
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    t.w = w;
    t.h = h;
    return t;
  }

  /** O brilho em volta das luzes, em 1/4 do tamanho (dois passos). Devolve a textura, ou null se não couber. */
  private glow(src: WebGLTexture, flip: boolean, w: number, h: number, thr: number, outFb: WebGLFramebuffer | null, vp: Int32Array): WebGLTexture | null {
    const gl = this.gl;
    const gw = Math.max(8, Math.round(w / 4));
    const gh = Math.max(8, Math.round(h / 4));
    const a = this.target(0, gw, gh);
    const b = this.target(1, gw, gh);
    const S = Math.min(gw, gh);
    // Espaçamento do espalhar: proporcional ao quadro (o mesmo brilho em qualquer tamanho).
    const spread = Math.max(1, S / 120);
    const pb = this.program('bright', PLAIN_VERT, BRIGHT_FRAG);
    gl.useProgram(pb.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, a.fb);
    gl.viewport(0, 0, gw, gh);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src);
    gl.uniform1i(this.u(pb, 'u_tex'), 0);
    gl.uniform1f(this.u(pb, 'u_flip'), flip ? 1 : 0);
    gl.uniform2f(this.u(pb, 'u_step'), spread / gw, spread / gh);
    gl.uniform1f(this.u(pb, 'u_thr'), thr);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const pv = this.program('blurv', PLAIN_VERT, BLUR_V_FRAG);
    gl.useProgram(pv.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb);
    gl.bindTexture(gl.TEXTURE_2D, a.tex);
    gl.uniform1i(this.u(pv, 'u_tex'), 0);
    gl.uniform2f(this.u(pv, 'u_step'), spread / gw, spread / gh);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, outFb);
    gl.viewport(vp[0], vp[1], vp[2], vp[3]);
    return b.tex;
  }

  private glyphs(): WebGLTexture {
    if (this.glyphTex) return this.glyphTex;
    const cell = 48;
    const cv = new OffscreenCanvas(cell * GLYPH_CHARS.length, cell);
    const g = cv.getContext('2d')!;
    g.clearRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `700 ${Math.round(cell * 0.78)}px "Roboto Mono", "Consolas", monospace`;
    [...GLYPH_CHARS].forEach((ch, i) => g.fillText(ch, i * cell + cell / 2, cell * 0.54));
    const gl = this.gl;
    const tex = this.texture(1, 1, null);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const pre = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, pre);
    this.glyphTex = tex;
    return tex;
  }

  /**
   * Desenha o efeito do quadro `fr` lendo a imagem `src` (textura do tamanho `w`×`h`; `flip`: de ponta-cabeça, como o
   * quadro copiado da tela) no quadro de destino `outFb`, na área `vp` (x, y, largura, altura em pixels da placa).
   * `ref` é quantos pixels deste quadro valem um ponto de um quadro de 1080 no lado menor.
   */
  draw(fr: EffectFrame, src: WebGLTexture, flip: boolean, w: number, h: number, outFb: WebGLFramebuffer | null, vp: [number, number, number, number]): void {
    const gl = this.gl;
    const blend = gl.isEnabled(gl.BLEND);
    gl.disable(gl.BLEND);
    const vpi = new Int32Array(vp);
    const P = fr.params;
    const ref = Math.min(w, h) / 1080;
    // Brilho (antes do passo principal, que lê o resultado).
    const glowAmt = fr.type === 'retro' ? P.bloom : fr.type === 'hacker' ? P.glow : fr.type === 'film' ? P.halation : fr.type === 'light' ? P.bloom + P.haze + P.streak + P.rays : 0;
    const glowTex = glowAmt > 0.001 ? this.glow(src, flip, w, h, fr.type === 'film' ? 0.62 : fr.type === 'hacker' ? 0.35 : 0.55, outFb, vpi) : null;

    const p = this.program(fr.type, QUAD_VERT, FRAGS[fr.type]);
    gl.useProgram(p.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, outFb);
    gl.viewport(vp[0], vp[1], vp[2], vp[3]);
    gl.uniform4f(this.u(p, 'u_rect'), 0, 0, w, h);
    gl.uniform2f(this.u(p, 'u_size'), w, h);
    gl.uniform3f(this.u(p, 'u_turn'), 0, 0, 0);
    gl.uniform2f(this.u(p, 'u_res'), w, h);
    gl.uniform1f(this.u(p, 'u_ref'), ref);
    gl.uniform1f(this.u(p, 'u_frame'), fr.frame % 100000);
    gl.uniform1f(this.u(p, 'u_time'), fr.time % 10000);
    gl.uniform1f(this.u(p, 'u_seed'), fr.seed);
    gl.uniform1f(this.u(p, 'u_flip'), flip ? 1 : 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, glowTex ?? this.black);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src);
    gl.uniform1i(this.u(p, 'u_tex'), 0);
    gl.uniform1i(this.u(p, 'u_glow'), 1);
    gl.uniform1f(this.u(p, 'u_useGlow'), glowTex ? 1 : 0);
    const v4 = (n: string, a: number, b: number, c: number, d: number) => gl.uniform4f(this.u(p, n), a, b, c, d);
    const slices = (g: EffectFrame['glitch']) => {
      const s = g?.slices ?? [];
      const data = new Float32Array(32);
      s.slice(0, 8).forEach((x, i) => data.set([x.y0, x.y1, x.dx, 0], i * 4));
      gl.uniform4fv(this.u(p, 'u_sl[0]') ?? this.u(p, 'u_sl'), data);
      gl.uniform1f(this.u(p, 'u_nsl'), Math.min(8, s.length));
    };
    if (fr.type === 'vhs') {
      v4('u_v0', P.soft, P.smear, P.sharpen, P.chromaBlur);
      v4('u_v1', P.chromaShift, P.chromaNoise, P.lumaNoise, P.snow);
      v4('u_v2', P.jitter, P.wave, P.headSwitch, P.edge);
      v4('u_v3', P.sat, P.fade, P.warm, fr.tracking?.wobble ?? 0);
      const b = fr.tracking?.bands ?? [];
      v4('u_tb0', b[0]?.y ?? 0, b[0]?.h ?? 0, b[0]?.k ?? 0, 0);
      v4('u_tb1', b[1]?.y ?? 0, b[1]?.h ?? 0, b[1]?.k ?? 0, 0);
      gl.uniform1f(this.u(p, 'u_vl'), Math.max(0.5, Math.min(w, h) / 480));
    } else if (fr.type === 'retro') {
      v4('u_r0', P.curvature, P.mask, P.scan, P.lines);
      v4('u_r1', P.bloom, P.sat, P.fade, P.warm);
      v4('u_r2', P.contrast, P.aberration, P.grain, P.vignette);
      v4('u_r3', P.soft, P.tint, P.mono, P.flicker);
      gl.uniform3f(this.u(p, 'u_sh'), P.shadowR, P.shadowG, P.shadowB);
      gl.uniform3f(this.u(p, 'u_hi'), P.highR, P.highG, P.highB);
    } else if (fr.type === 'glitch') {
      const g = fr.glitch;
      v4('u_g0', g?.on ?? 0, g?.rgb ?? 0, g?.blocks ?? 0, P.blockSize);
      v4('u_g1', P.dct, P.corrupt, P.base, g?.seed ?? 0);
      slices(g);
    } else if (fr.type === 'hacker') {
      const g = fr.glitch;
      v4('u_h0', P.mono, P.hue, P.rain, P.darken);
      v4('u_h1', P.scan, P.glow, P.flicker, P.vignette);
      v4('u_g0', g?.on ?? 0, g?.rgb ?? 0, 0, 0);
      slices(g);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.glyphs());
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(this.u(p, 'u_glyphs'), 2);
    } else if (fr.type === 'light') {
      v4('u_l0', P.bloom, P.haze, P.streak, P.rays);
      v4('u_l1', P.leak, P.duo, P.police, P.dark);
      v4('u_l2', P.sat, P.contrast, P.warm, P.vignette);
      gl.uniform1f(this.u(p, 'u_grain'), fr.amount > 0 ? 1.5 : 0);
    } else if (fr.type === 'film') {
      const f = fr.film!;
      v4('u_f0', P.grain, P.grainSize, P.bw, P.sepia);
      v4('u_f1', P.warm, P.fade, P.contrast, P.sat);
      v4('u_f2', f.flicker, f.weaveX * (h / Math.max(w, 1)) * 1.0, f.weaveY + f.jump, P.vignette);
      v4('u_f3', P.dust, P.halation, P.soft, P.gate);
      const sc = new Float32Array(16);
      f.scratches.slice(0, 4).forEach((s, i) => sc.set([s.x, s.width, s.alpha, s.polarity], i * 4));
      gl.uniform4fv(this.u(p, 'u_sc[0]') ?? this.u(p, 'u_sc'), sc);
      gl.uniform1f(this.u(p, 'u_nsc'), Math.min(4, f.scratches.length));
      const hr = new Float32Array(8);
      const hr2 = new Float32Array(8);
      f.hairs.slice(0, 2).forEach((x, i) => {
        hr.set([x.x, x.y, x.angle, x.length], i * 4);
        hr2.set([x.curl, x.alpha, 0, 0], i * 4);
      });
      gl.uniform4fv(this.u(p, 'u_hr[0]') ?? this.u(p, 'u_hr'), hr);
      gl.uniform4fv(this.u(p, 'u_hr2[0]') ?? this.u(p, 'u_hr2'), hr2);
      gl.uniform1f(this.u(p, 'u_nhr'), Math.min(2, f.hairs.length));
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (blend) gl.enable(gl.BLEND);
  }

  dispose(): void {
    const gl = this.gl;
    for (const p of this.progs.values()) gl.deleteProgram(p.prog);
    for (const t of this.fbo) {
      gl.deleteFramebuffer(t.fb);
      gl.deleteTexture(t.tex);
    }
    if (this.glyphTex) gl.deleteTexture(this.glyphTex);
    gl.deleteTexture(this.black);
  }
}
