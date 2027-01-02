// O espaço 3D (tela Motion 3D) desenhado pelo three.js numa placa de vídeo própria,
// fora da tela. É o mesmo desenho na prévia parada, na exportação, no cache de
// render (pelo renderFrame) e na prévia tocando (o compositor WebGL usa a imagem
// pronta como textura): a cena vem do src/core/scene3d.ts e volta daqui como uma
// imagem transparente do tamanho do quadro, que entra na ordem das camadas.
//
// - vídeo e imagem: um plano com o quadro (já com a cor do clipe) como textura;
// - imagem com volume: o mesmo plano na frente, a imagem espelhada atrás e, entre
//   os dois, a lateral no contorno da parte visível (src/core/alphaOutline.ts),
//   com a cor da beirada (ou a escolhida) e luz: um logo vira uma peça recortada. O título com volume que mantém o
//   próprio desenho (degradê, contornos) é feito do mesmo jeito;
// - título plano: o mesmo desenho do canvas comum (drawText) como textura;
// - texto 3D e forma 3D: o contorno com volume (ExtrudeGeometry), com material
//   fosco, brilho ou metal e uma luz de estúdio (RoomEnvironment);
// - forma plana: de uma cor só, a forma na cor exata, sem luz; com degradê, luzes,
//   quadriculado, contorno ou desfoque, a imagem do mesmo desenho do plano.
//
// Máscaras (src/core/mask.ts): no vídeo e na imagem a textura já vem recortada
// (render.ts); no título plano e na forma plana com máscara, a imagem dela sai
// recortada daqui; no volume (texto e forma 3D), o shader corta pela imagem da
// máscara no plano da camada. O recorte por outra camada vem pronto como uma
// imagem do quadro inteiro e o shader de cada camada o lê no pixel da tela.
//
// Com a câmera padrão e sem giro nem Z, cada camada cai nos mesmos pixels da tela
// Editar: ligar o 3D não muda a imagem.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { bleedColors, type Loop, sideWalls, traceAlpha } from '../core/alphaOutline';
import { shapeMoves } from '../core/backgrounds';
import { shapePolys } from '../core/shapePath';
import type { ImageClip, Layer3DClip, Material3D, ShapeClip, Solid3D, TitleClip, VideoClip } from '../core/model';
import { type MaskSet, masksAt } from '../core/mask';
import { hexRgb } from '../core/colorKey';
import { curlAt, splitLoop } from '../core/curl';
import { type Pt, roundSolid } from '../core/roundSolid';
import { plainGain, shineBand, type ShineLook, shineNormal } from '../core/shine';
import { clipFxAt, contentStamp, drawShine, drawText, imageFit, layoutText, maskImage, maskImageKey, paintShape, shapeBleed, textMargin, type VideoFrame, videoFit } from '../core/render';
import { type Camera3D, type Node3D, type Vec3, project, type Scene3D, apply, multiply, paintOrder } from '../core/scene3d';
import { textShapes } from './fonts3d';
import { fontsVersion } from './fonts';

/** Escala da imagem de um texto: arredondada para cima em degraus de 2^(1/4) (a mesma regra do compositor). */
function spriteScale(s: number): number {
  if (!(s > 0)) return 0;
  return 2 ** (Math.ceil(Math.log2(s) * 4 - 1e-9) / 4);
}

/**
 * Escala da imagem de um texto ou de uma forma com máscara no 3D, para a camada que aparece `s` vezes maior na tela.
 * Na prévia tocando em Média ou Leve (`k` < 1), em degraus de 2× em vez de 2^(1/4): a imagem fica até 2× maior que o
 * preciso (nunca menor, então não borra), e a câmera chegando perto não refaz as dezenas de faixas de um logo a cada
 * 19% de zoom, todas no mesmo quadro (eram trancos na prévia). Parada e no vídeo exportado, os degraus finos de sempre.
 */
function sceneSpriteScale(s: number, k: number): number {
  if (k >= 1 || !(s > 0)) return spriteScale(s);
  return 2 ** Math.ceil(Math.log2(s) - 1e-9);
}

/** Vista de edição (tela Motion 3D): outra câmera e as guias (chão, o quadro e a câmera da cena). */
export interface View3D {
  camera: Camera3D;
  /** Câmera ortográfica (Frente, Topo, Lado): quantos pixels do projeto cabem na altura da vista. */
  orthoHeight?: number;
  grid?: boolean;
  /** O retângulo do quadro no plano z = 0. */
  frame?: boolean;
  /** A câmera da cena, desenhada como um ícone (nas vistas de fora). */
  sceneCamera?: Camera3D;
  /** Fundo opaco (as vistas de fora não têm o resto do projeto atrás). */
  background?: number;
}

/** Os números do shader de máscara e recorte de cada material (src: `withFx`). */
interface Fx {
  fxMask: { value: THREE.Texture | null };
  fxMaskOn: { value: number };
  fxMaskCut: { value: number };
  /** Tamanho do plano da máscara (pixels do projeto), centrado na origem da camada. */
  fxPlane: { value: THREE.Vector2 };
  fxMatte: { value: THREE.Texture | null };
  fxMatteOn: { value: number };
  fxMatteInv: { value: number };
  /** Força do molde (o "Ver através" do Atrás da pessoa: 1 = esconde tudo). */
  fxMatteK: { value: number };
  /** Tamanho da imagem desenhada (o molde do recorte é lido no pixel da tela). */
  fxSize: { value: THREE.Vector2 };
  /** O vazio em volta das letras (e da forma) não conta: abaixo deste alfa, o ponto não existe (nem esconde a outra camada). */
  fxClear: { value: number };
  /** Presa no 3D do vídeo, só aparecendo dentro da superfície: do espaço 3D para os eixos dela e os quatro cantos. */
  fxInOn: { value: number };
  fxIn: { value: THREE.Matrix4 };
  fxInQuad: { value: THREE.Vector2[] };
  /** Cantos arredondados e borda suave (px da superfície). */
  fxInEdge: { value: THREE.Vector2 };
  /** Arco do título nos números da malha: meia largura do texto e quanto o meio sobe (0 = reto). */
  fxArc: { value: THREE.Vector2 };
  /** A curva dos cantos prontos na tela (−1 a 1): x do começo, x do fim e altura (0 = reta). */
  fxLine: { value: THREE.Vector3 };
  /** O degradê da lateral: a cor lá no fundo e a espessura (0 = uma cor só). */
  fxBack: { value: THREE.Vector4 };
  /** Quantos px da camada vale cada unidade da malha. */
  fxUnit: { value: THREE.Vector2 };
  /** Imagem curvada (src/core/curl.ts): a direção, quanto vira por px (0 = reta) e a espessura em que a malha está. */
  fxCurl: { value: THREE.Vector4 };
  /** A faixa que dobra (px) e quanto a luz marca a curva. */
  fxCurlAt: { value: THREE.Vector3 };
  /** Brilho de metal (src/core/shine.ts): a direção da faixa, o meio dela (px) e a força (0 = sem brilho). */
  fxShine: { value: THREE.Vector4 };
  /** O desvio do miolo, do brilho em volta e do risco (px), e a distância do risco. */
  fxShineWide: { value: THREE.Vector4 };
  /** A cor da luz. */
  fxShineColor: { value: THREE.Vector3 };
  /** A força do brilho em volta e a do risco. */
  fxShinePower: { value: THREE.Vector2 };
}

const FX_VERT = `attribute float fxFade;
varying float vFxFade;
varying vec2 vFxLocal;
varying float vFxZ;
varying vec3 vFxWorld;
varying float vFxTurn;
varying float vFxFace;
uniform vec2 fxArc;
uniform vec3 fxLine;
uniform vec2 fxUnit;
uniform vec4 fxCurl;
uniform vec3 fxCurlAt;
// A mesma conta do curlPoint (src/core/curl.ts): o caminho pela dobra e o ângulo nele.
vec3 fxPath(float s) {
  float a = fxCurl.z * (clamp(s, fxCurlAt.x, fxCurlAt.y) - fxCurlAt.x);
  float rest = min(s - fxCurlAt.x, 0.0) + max(s - fxCurlAt.y, 0.0);
  return vec3(sin(a) / fxCurl.z + rest * cos(a), (1.0 - cos(a)) / fxCurl.z + rest * sin(a), a);
}
`;
/** A luz do volume acompanha a dobra. */
const FX_NORMAL = `#include <beginnormal_vertex>
  if (fxCurl.z != 0.0) {
    float fxT = fxPath(dot(position.xy * fxUnit, fxCurl.xy)).z - fxPath(0.0).z;
    float fxD = dot(objectNormal.xy, fxCurl.xy);
    objectNormal.xy += (fxD * cos(fxT) - objectNormal.z * sin(fxT) - fxD) * fxCurl.xy;
    objectNormal.z = fxD * sin(fxT) + objectNormal.z * cos(fxT);
  }`;
/** Cada coluna sobe altura·4u(1−u): as pontas ficam no lugar, o meio sobe e as letras continuam em pé. */
const FX_ARC = `#include <begin_vertex>
  if (fxArc.y != 0.0) {
    float fxU = transformed.x / fxArc.x;
    transformed.y += fxArc.y * (1.0 - fxU * fxU);
  }
  vFxTurn = 0.0;
  if (fxCurl.z != 0.0) {
    float fxS = dot(transformed.xy * fxUnit, fxCurl.xy);
    vec3 fxP = fxPath(fxS);
    vec3 fxO = fxPath(0.0);
    vec2 fxG = fxP.xy - fxO.xy;
    float fxH = fxCurl.w + transformed.z;
    vFxTurn = fxP.z - fxO.z;
    float fxAlong = fxG.x * cos(fxO.z) + fxG.y * sin(fxO.z) - fxH * sin(vFxTurn);
    transformed.xy += (fxAlong - fxS) * fxCurl.xy / fxUnit;
    transformed.z = fxG.y * cos(fxO.z) - fxG.x * sin(fxO.z) + fxH * cos(vFxTurn) - fxCurl.w;
  }
  vFxFace = abs(normal.z);
  vFxLocal = position.xy;
  vFxZ = position.z;
  vFxFade = fxFade;
  vFxWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`;
const FX_LINE = `#include <project_vertex>
  if (fxLine.z != 0.0) {
    // O fundo do volume sobe o mesmo que a frente dele: a lateral continua reta para trás.
    vec4 fxF = projectionMatrix * modelViewMatrix * vec4(transformed.xy, 0.0, 1.0);
    float fxV = (fxF.x / fxF.w - fxLine.x) / (fxLine.y - fxLine.x);
    gl_Position.y += fxLine.z * 4.0 * fxV * (1.0 - fxV) * gl_Position.w;
  }`;
const FX_FRAG = `uniform sampler2D fxMask;
uniform float fxMaskOn;
uniform float fxMaskCut;
uniform vec2 fxPlane;
uniform sampler2D fxMatte;
uniform float fxMatteOn;
uniform float fxMatteInv;
uniform float fxMatteK;
uniform vec2 fxSize;
uniform float fxClear;
uniform float fxInOn;
uniform mat4 fxIn;
uniform vec2 fxInQuad[4];
uniform vec2 fxInEdge;
uniform vec4 fxBack;
uniform vec2 fxUnit;
uniform vec4 fxCurl;
uniform vec3 fxCurlAt;
uniform vec4 fxShine;
uniform vec4 fxShineWide;
uniform vec3 fxShineColor;
uniform vec2 fxShinePower;
varying float vFxTurn;
varying float vFxFace;
varying vec2 vFxLocal;
varying float vFxZ;
varying float vFxFade;
varying vec3 vFxWorld;
// Quanto o ponto (nos eixos da superfície) está dentro dos quatro cantos, com eles arredondados.
float fxInside(vec2 p) {
  vec2 d1 = fxInQuad[1] - fxInQuad[0];
  vec2 d2 = fxInQuad[3] - fxInQuad[0];
  float turn = d1.x * d2.y - d1.y * d2.x < 0.0 ? -1.0 : 1.0;
  vec4 q;
  for (int i = 0; i < 4; i++) {
    vec2 a = fxInQuad[i];
    vec2 e = normalize((i == 3 ? fxInQuad[0] : i == 2 ? fxInQuad[3] : i == 1 ? fxInQuad[2] : fxInQuad[1]) - a);
    float d = fxInEdge.x - turn * dot(p - a, vec2(-e.y, e.x));
    if (i == 0) q.x = d; else if (i == 1) q.y = d; else if (i == 2) q.z = d; else q.w = d;
  }
  float out0 = max(max(q.x, q.y), max(q.z, q.w));
  float sd = min(out0, 0.0) + length(max(q, 0.0)) - fxInEdge.x;
  return clamp(0.5 - sd / max(fxInEdge.y, fwidth(sd)), 0.0, 1.0);
}
`;
/** A mistura é feita perto dos números da tela (raiz): o meio do degradê fica no meio das duas cores. */
const FX_COLOR = `#include <color_fragment>
  if (fxBack.w > 0.0) {
    vec3 fxC = mix(sqrt(max(diffuseColor.rgb, 0.0)), sqrt(fxBack.rgb), clamp(-vFxZ / fxBack.w, 0.0, 1.0));
    diffuseColor.rgb = fxC * fxC;
  }`;
const FX_APPLY = `#include <opaque_fragment>
  {
    float fxA = 1.0 - vFxFade;
    if (gl_FragColor.a < fxClear) discard;
    if (fxInOn > 0.5) {
      vec4 fxP = fxIn * vec4(vFxWorld, 1.0);
      fxA *= fxInside(vec2(fxP.x, -fxP.y));
    }
    if (fxMaskOn > 0.5) {
      vec2 fxUv = vFxLocal / fxPlane + 0.5;
      float fxM = (fxUv.x >= 0.0 && fxUv.x <= 1.0 && fxUv.y >= 0.0 && fxUv.y <= 1.0) ? texture2D(fxMask, fxUv).a : 0.0;
      fxA *= fxMaskCut > 0.5 ? 1.0 - fxM : fxM;
    }
    if (fxMatteOn > 0.5) {
      float fxT = texture2D(fxMatte, gl_FragCoord.xy / fxSize).a;
      fxA *= mix(1.0, fxMatteInv > 0.5 ? 1.0 - fxT : fxT, fxMatteK);
    }
    if (fxA < 0.004) discard;
    gl_FragColor.a *= fxA;
  }`;
/** Já nos números da tela (como o canvas comum): a luz que marca a curva da imagem e a faixa do brilho. */
const FX_LIGHT = `#include <colorspace_fragment>
  if (fxCurl.z != 0.0) {
    // A luz vem de cima, à esquerda e da frente; reta, a imagem sai com a cor exata.
    vec2 fxTo = fxCurl.xy * sin(vFxTurn) * (gl_FrontFacing ? -1.0 : 1.0);
    float fxL = cos(vFxTurn) + dot(fxTo, vec2(-0.55, 0.8));
    gl_FragColor.rgb = min(gl_FragColor.rgb * mix(1.0, clamp(fxL, 0.3, 1.3), fxCurlAt.z), vec3(1.0));
  }
  if (fxShine.w > 0.0) {
    float fxV = dot(vFxLocal * fxUnit, fxShine.xy) - fxShine.z;
    vec3 fxQ = vec3(fxV, fxV, fxV + fxShineWide.w) / fxShineWide.xyz;
    vec3 fxE = exp(-0.5 * fxQ * fxQ);
    float fxB = min(1.0, fxE.x + fxShinePower.x * fxE.y + fxShinePower.y * fxE.z) * fxShine.w * vFxFace;
    gl_FragColor.rgb += (1.0 - gl_FragColor.rgb) * fxB * fxShineColor;
  }`;

/**
 * O material com o recorte: a máscara no plano da própria camada (o volume) e o molde de outra camada no pixel da tela.
 * Desligados, o shader não muda nada.
 */
function withFx<M extends THREE.Material>(m: M): M {
  const fx: Fx = {
    fxMask: { value: null },
    fxMaskOn: { value: 0 },
    fxMaskCut: { value: 0 },
    fxPlane: { value: new THREE.Vector2(1, 1) },
    fxMatte: { value: null },
    fxMatteOn: { value: 0 },
    fxMatteInv: { value: 0 },
    fxMatteK: { value: 1 },
    fxSize: { value: new THREE.Vector2(1, 1) },
    fxClear: { value: 0 },
    fxInOn: { value: 0 },
    fxIn: { value: new THREE.Matrix4() },
    fxInQuad: { value: [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()] },
    fxInEdge: { value: new THREE.Vector2(0, 1) },
    fxArc: { value: new THREE.Vector2(1, 0) },
    fxLine: { value: new THREE.Vector3(0, 1, 0) },
    fxBack: { value: new THREE.Vector4(0, 0, 0, 0) },
    fxUnit: { value: new THREE.Vector2(1, 1) },
    fxCurl: { value: new THREE.Vector4(1, 0, 0, 0) },
    fxCurlAt: { value: new THREE.Vector3(0, 0, 0) },
    fxShine: { value: new THREE.Vector4(0, 0, 0, 0) },
    fxShineWide: { value: new THREE.Vector4(1, 1, 1, 0) },
    fxShineColor: { value: new THREE.Vector3(1, 1, 1) },
    fxShinePower: { value: new THREE.Vector2(0, 0) },
  };
  m.userData.fx = fx;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, fx);
    shader.vertexShader = FX_VERT + shader.vertexShader.replace('#include <beginnormal_vertex>', FX_NORMAL).replace('#include <begin_vertex>', FX_ARC).replace('#include <project_vertex>', FX_LINE);
    shader.fragmentShader = FX_FRAG + shader.fragmentShader.replace('#include <color_fragment>', FX_COLOR).replace('#include <opaque_fragment>', FX_APPLY).replace('#include <colorspace_fragment>', FX_LIGHT);
  };
  m.customProgramCacheKey = () => 'diretor-fx';
  return m;
}

const fxOf = (m: THREE.Material): Fx | undefined => m.userData.fx as Fx | undefined;

/** O contorno da parte visível de uma imagem e a cor da beirada espalhada (a textura da lateral). */
interface Outline {
  id: number;
  /** O tamanho da imagem lida. */
  w: number;
  h: number;
  loops: Loop[];
  /** null: a lateral tem cor escolhida e não lê a da beirada. */
  side: OffscreenCanvas | null;
  /** Impressão digital do alfa lido (imagem recortada pela máscara: refaz só quando muda). */
  hash: number;
  /** A do formato só (sem a opacidade de cada letra): o mesmo formato tem os mesmos contornos. */
  shape: number;
  /** Texto com letras entrando ou saindo: quanto falta para cada ponto dos contornos ficar opaco (0 a 1). */
  fades?: Float32Array[];
  /** Só no texto: onde a frente tapa a lateral (alfa: letra inteira 60%, letra meio transparente 100%). */
  veil?: OffscreenCanvas;
}

/** O volume de uma imagem 3D: a lateral e a imagem espelhada atrás. */
interface Body {
  key: string;
  walls: THREE.Mesh;
  back: THREE.Mesh;
  /** A lateral das letras meio transparentes. */
  soft?: THREE.Mesh;
  /** Só no texto: a frente e as laterais só na profundidade, para a letra sumir por igual, sem se ver por dentro. */
  veils?: { face: THREE.Mesh; walls: THREE.Mesh; soft?: THREE.Mesh };
  sideTex: THREE.Texture | null;
  outline: Outline;
}

/**
 * Pinta o texto de novo, pequeno (`w`×`h`), para ler o contorno: trazer da placa de vídeo a imagem grande parava tudo até
 * ela terminar o que estava desenhando, a cada quadro. `whole`: com todas as letras opacas. `faded`: há letras meio
 * transparentes (sem elas, os dois desenhos são o mesmo).
 */
interface SmallText {
  faded: boolean;
  paint(g: OffscreenCanvasRenderingContext2D, w: number, h: number, whole: boolean): void;
}

interface Entry {
  group: THREE.Group;
  mesh: THREE.Mesh | null;
  /** Imagem com volume: a lateral e o verso. */
  body: Body | null;
  /** O que a geometria representa: mudou, refaz. */
  key: string;
  tex: THREE.Texture | null;
  /** Tamanho da imagem com que a textura foi criada. */
  texW?: number;
  texH?: number;
  /** Carimbo do conteúdo já na placa (contentStamp): igual e a mesma imagem, não sobe de novo. */
  texStamp?: number | null;
  /**
   * A textura anterior de uma imagem parada de outro tamanho (a cópia leve da prévia tocando ou a original da parada),
   * guardada na placa: tocar e pausar só troca uma pela outra, sem subir de novo.
   */
  spare?: { tex: THREE.Texture; w: number; h: number; stamp: number | null | undefined };
  /** O contorno lido da imagem recortada pela máscara, com o carimbo dela (igual, não lê de novo). */
  outlineOf?: { image: object; stamp: number | string; outline: Outline | null };
  sprite: OffscreenCanvas | null;
  /** A imagem com o brilho de metal pintado. */
  shine?: OffscreenCanvas;
  /** O texto com volume: pinta o mesmo desenho no tamanho em que o contorno é lido (ver SmallText). */
  small?: SmallText;
  used: number;
  /** O desenho (render) em que a camada apareceu pela última vez. */
  usedIn: number;
  /** A máscara do volume (texto e forma 3D) e a chave da imagem dela. */
  maskTex?: THREE.Texture;
  maskKey?: string;
  /** O molde do recorte por outra camada. */
  matteTex?: THREE.Texture;
}

const MAX_ENTRIES = 48;
/**
 * Camadas usadas nestes últimos desenhos ficam, mesmo passando do teto: um quadro pode desenhar a cena mais de uma vez
 * (o molde de um recorte por outra camada 3D é uma cena só com ela).
 */
const KEEP_RENDERS = 16;

/** Lado maior da imagem lida para achar o contorno: a do arquivo (uma vez só) e a recortada pela máscara (a cada mudança). */
const OUTLINE_SIZE = 768;
const OUTLINE_SIZE_MASKED = 256;
/** O texto com volume e o próprio desenho: um pouco maior, que as letras têm quinas. */
const OUTLINE_SIZE_TEXT = 1024;
/** Até onde (px da imagem lida) a cor da beirada é espalhada no texto: a lateral lê bem em cima do contorno. */
const BLEED_TEXT = 8;
/** No texto, só a letra já opaca tem lateral: na que ainda está aparecendo, ela se veria por dentro, através da frente. */
const SOLID_ALPHA = 245;
/** Contornos já lidos, por arquivo de imagem. */
const outlines = new Map<string, Outline>();
let outlineSeq = 0;

/** Lê o alfa e as cores da imagem num tamanho pequeno e acha o contorno (null: não deu para ler). */
/** Quanto falta para a letra do ponto (px) ficar opaca. Na beirada há uma camada só de tinta: lá o alfa é o da letra. */
function fadeAt(whole: Uint8Array, real: Uint8ClampedArray, w: number, h: number, x: number, y: number): number {
  let best = 0;
  let at = 0;
  for (let j = Math.max(0, Math.round(y - 1.5)); j <= Math.min(h - 1, Math.round(y + 0.5)); j++)
    for (let i = Math.max(0, Math.round(x - 1.5)); i <= Math.min(w - 1, Math.round(x + 0.5)); i++) {
      const k = j * w + i;
      if (whole[k] > best) [best, at] = [whole[k], k];
    }
  const f = best ? 1 - real[at * 4 + 3] / best : 0;
  return f < 0.02 ? 0 : f;
}

/** Onde a frente do texto tapa a lateral, e se a letra ali está meio transparente. */
function veilOf(whole: Uint8Array, real: Uint8ClampedArray | null, w: number, h: number): OffscreenCanvas {
  const cv = new OffscreenCanvas(w, h);
  const g = cv.getContext('2d')!;
  const d = g.createImageData(w, h);
  // Preto com alfa (o alfa é o byte de cima).
  const px = new Uint32Array(d.data.buffer);
  for (let i = 0; i < whole.length; i++) if (whole[i] >= 128) px[i] = real && real[i * 4 + 3] < whole[i] * 0.98 ? 0xff000000 : 0x99000000;
  g.putImageData(d, 0, 0);
  return cv;
}

function readOutline(image: TexImageSource | OffscreenCanvas, w: number, h: number, maxSide: number, side: boolean, reuse?: Outline | null, text?: SmallText): Outline | null {
  const k = Math.min(1, maxSide / Math.max(w, h));
  const tw = Math.max(1, Math.round(w * k));
  const th = Math.max(1, Math.round(h * k));
  try {
    const cv = new OffscreenCanvas(tw, th);
    const g = cv.getContext('2d', { willReadFrequently: true })!;
    const read = (whole: boolean) => {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, tw, th);
      if (text) text.paint(g, tw, th, whole);
      else g.drawImage(image as CanvasImageSource, 0, 0, tw, th);
      return g.getImageData(0, 0, tw, th);
    };
    // Letras meio transparentes: o contorno sai do desenho com todas opacas, e a opacidade de cada uma, do de verdade.
    const real = text?.faded ? read(false).data : null;
    const data = read(!!text?.faded);
    const alpha = new Uint8Array(tw * th);
    let shape = 2166136261 ^ tw ^ (th << 16);
    let hash = shape;
    for (let i = 0; i < alpha.length; i++) {
      alpha[i] = data.data[i * 4 + 3];
      shape = Math.imul(shape ^ alpha[i], 16777619);
      if (real) hash = Math.imul(hash ^ real[i * 4 + 3], 16777619);
    }
    hash = Math.imul(hash ^ shape, 16777619);
    const same = reuse && reuse.w === tw && reuse.h === th && (reuse.side || !side) ? reuse : null;
    if (same?.hash === hash) return same;
    // Só a opacidade das letras mudou: os contornos são os mesmos.
    const loops = same?.shape === shape ? same.loops : traceAlpha(alpha, tw, th, text ? { threshold: SOLID_ALPHA } : {});
    let fades: Float32Array[] | undefined;
    if (real) {
      const all = loops.map((l) => Float32Array.from({ length: l.length / 2 }, (_, i) => fadeAt(alpha, real, tw, th, l[i * 2] * tw, l[i * 2 + 1] * th)));
      if (all.some((f) => f.some((x) => x > 0))) fades = all;
    }
    const veil = text ? veilOf(alpha, real, tw, th) : undefined;
    if (side) {
      g.setTransform(1, 0, 0, 1, 0, 0);
      bleedColors(data.data, tw, th, undefined, text ? BLEED_TEXT : undefined);
      g.putImageData(data, 0, 0);
    }
    return { id: ++outlineSeq, w: tw, h: th, loops, side: side ? cv : null, hash, shape, ...(fades ? { fades } : {}), ...(veil ? { veil } : {}) };
  } catch (e) {
    console.warn('Contorno da imagem 3D não saiu:', e);
    return null;
  }
}

/** O quanto a camada encara a câmera (1 = de frente ou de costas, 0 = de lado), pelo eixo Z das duas matrizes. */
function facing(world: number[], camWorld: number[]): number {
  const n = Math.hypot(world[8], world[9], world[10]) || 1;
  const c = Math.hypot(camWorld[8], camWorld[9], camWorld[10]) || 1;
  return Math.min(1, Math.abs((world[8] * camWorld[8] + world[9] * camWorld[9] + world[10] * camWorld[10]) / (n * c)));
}

/** A frente e o verso da imagem com volume escurecem um pouco quando ela vira de lado (de frente, a cor exata). */
const FACE_SHADE = 0.3;

/** Quanto a lateral automática escurece a cor da frente (ou da beirada da imagem). */
const sideShade = (m: Material3D) => (m === 'metal' ? 0.8 : 0.62);

const MATERIAL: Record<Exclude<Material3D, 'cor'>, { roughness: number; metalness: number; clearcoat?: number }> = {
  fosco: { roughness: 0.85, metalness: 0 },
  brilho: { roughness: 0.28, metalness: 0, clearcoat: 1 },
  metal: { roughness: 0.3, metalness: 1 },
};

/** As peças do volume, além da frente. */
const bodyParts = (b: Body): THREE.Mesh[] => [b.walls, b.back, b.soft, b.veils?.face, b.veils?.walls, b.veils?.soft].filter((m): m is THREE.Mesh => !!m);

/** Depois de falhar, quanto tempo até tentar abrir o 3D de novo (ms); a última espera se repete. */
const RETRIES = [400, 1000, 2000, 5000, 10_000, 20_000];

class Scene3DPass {
  private canvas: OffscreenCanvas | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  /** O 3D parou: o motivo e a próxima tentativa. A placa cheia ou reiniciando volta sozinha, sem fechar o Diretor. */
  private broken: { why: string; timer: ReturnType<typeof setTimeout> } | null = null;
  /** Falhas seguidas, sem uma cena certa no meio: a espera cresce. */
  private falls = 0;
  private listeners = new Set<() => void>();
  /** Quantas cenas não saíram (quem não pode errar um quadro compara antes e depois: ver sure3d). */
  misses = 0;
  private scene = new THREE.Scene();
  private persp = new THREE.PerspectiveCamera();
  private ortho = new THREE.OrthographicCamera();
  private entries = new Map<string, Entry>();
  private plane = new THREE.PlaneGeometry(1, 1);
  /** O plano em faixas, para o texto que faz curva. */
  private strips = new THREE.PlaneGeometry(1, 1, 128, 1);
  /** O plano em quadradinhos, para a imagem curvada (a dobra pode ir para qualquer lado). */
  private grid = new THREE.PlaneGeometry(1, 1, 64, 64);
  /** Os planos de todos: nunca são liberados com a camada. */
  private shared = (g: THREE.BufferGeometry): boolean => g === this.plane || g === this.strips || g === this.grid;
  private measure = new OffscreenCanvas(1, 1).getContext('2d')!;
  private guides = new THREE.Group();
  private light: THREE.DirectionalLight | null = null;
  private guideKey = '';
  private stamp = 0;
  /** Quantas vezes a cena já foi desenhada (para não limpar as camadas em uso). */
  private renders = 0;
  /** Quem desenhou a última cena (para os testes). */
  last: 'gl' | null = null;

  private ensure(): boolean {
    if (this.broken) return false;
    const gl = this.renderer?.getContext();
    if (this.renderer && gl && !gl.isContextLost()) return true;
    return this.open();
  }

  /** Abre a placa de vídeo para o 3D (de novo, se ela caiu). */
  private open(): boolean {
    this.disposeRenderer();
    try {
      const cv = new OffscreenCanvas(16, 16);
      const r = new THREE.WebGLRenderer({ canvas: cv, alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: true, powerPreference: 'default' });
      r.setPixelRatio(1);
      r.outputColorSpace = THREE.SRGBColorSpace;
      r.toneMapping = THREE.NoToneMapping;
      r.setClearColor(0x000000, 0);
      // Empate de distância (camadas no mesmo plano): vale a ordem das camadas, como no canvas comum.
      const order = (o: { object: THREE.Object3D }) => (o.object.userData.order as number) ?? 0;
      r.setOpaqueSort((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || (Math.abs(a.z - b.z) > 1e-3 ? a.z - b.z : 0) || order(a) - order(b) || a.id - b.id);
      r.setTransparentSort((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || (Math.abs(a.z - b.z) > 1e-3 ? b.z - a.z : 0) || order(a) - order(b) || a.id - b.id);
      // Luz de estúdio para o volume (o metal reflete o ambiente) e uma luz de cima à esquerda para desenhar as bordas.
      const pmrem = new THREE.PMREMGenerator(r);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      this.scene.environmentIntensity = 0.9;
      pmrem.dispose();
      if (!this.light) {
        this.light = new THREE.DirectionalLight(0xffffff, 1.8);
        this.light.position.set(-0.55, 0.9, 1);
        this.scene.add(this.light, this.light.target);
      }
      this.scene.add(this.guides);
      if (r.getContext().isContextLost()) throw new Error('a placa de vídeo caiu ao abrir');
      this.canvas = cv;
      this.renderer = r;
      return true;
    } catch (e) {
      console.warn('3D sem placa de vídeo:', e);
      this.fail(e);
      return false;
    }
  }

  private fail(e: unknown): void {
    this.disposeRenderer();
    clearTimeout(this.broken?.timer);
    const wait = RETRIES[Math.min(this.falls++, RETRIES.length - 1)];
    this.broken = { why: e instanceof Error ? e.message : String(e), timer: setTimeout(() => this.retry(), wait) };
    this.tell();
  }

  /** Tenta agora (o botão do aviso, a exportação esperando). true: o 3D voltou. */
  retry(): boolean {
    if (!this.broken) return true;
    clearTimeout(this.broken.timer);
    if (!this.open()) return false;
    this.broken = null;
    this.tell();
    return true;
  }

  /** O 3D parou? O motivo, para o aviso da prévia (null: tudo certo). */
  problem = (): string | null => this.broken?.why ?? null;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  private tell(): void {
    for (const fn of this.listeners) fn();
  }

  private disposeRenderer(): void {
    for (const e of this.entries.values()) this.drop(e);
    this.entries.clear();
    try {
      this.renderer?.dispose();
      // Devolve a memória da placa na hora (o contexto antigo ficaria até a limpeza do navegador).
      this.renderer?.forceContextLoss();
    } catch {
      /* contexto perdido */
    }
    this.renderer = null;
    this.canvas = null;
    this.guideKey = '';
  }

  /** O 3D funciona neste computador? */
  available(): boolean {
    return this.ensure();
  }

  private drop(e: Entry): void {
    this.scene.remove(e.group);
    if (e.mesh) {
      if (!this.shared(e.mesh.geometry)) e.mesh.geometry.dispose();
      for (const m of [e.mesh.material].flat()) m.dispose();
    }
    this.setBody(e, null);
    e.tex?.dispose();
    e.spare?.tex.dispose();
    e.maskTex?.dispose();
    e.matteTex?.dispose();
  }

  /** Troca o volume da imagem (null tira), liberando o antigo. */
  private setBody(e: Entry, b: Body | null): void {
    const old = e.body;
    if (old === b) return;
    if (old) {
      for (const part of bodyParts(old)) {
        e.group.remove(part);
        if (!this.shared(part.geometry)) part.geometry.dispose();
        for (const m of [part.material].flat()) m.dispose();
      }
      (old.veils?.face.material as THREE.MeshBasicMaterial | undefined)?.map?.dispose();
      old.sideTex?.dispose();
    }
    e.body = b;
    if (b) e.group.add(...bodyParts(b));
  }

  /** O contorno da imagem: o do arquivo é lido uma vez; o recortado pela máscara, de novo só quando o recorte muda. */
  private outlineFor(e: Entry, image: TexImageSource | OffscreenCanvas, side: boolean, text?: string): Outline | null {
    const { w, h } = sourceSize(image);
    if (!w || !h) return null;
    if (typeof HTMLImageElement !== 'undefined' && image instanceof HTMLImageElement) {
      const key = `${image.src}|${w}x${h}`;
      let o = outlines.get(key);
      if (!o) {
        // (Lida uma vez para todas as camadas com esta imagem: a cor da beirada vem sempre junto.)
        const read = readOutline(image, w, h, OUTLINE_SIZE, true);
        if (!read) return null;
        o = read;
        if (outlines.size >= 24) outlines.delete(outlines.keys().next().value!);
        outlines.set(key, o);
      }
      return o;
    }
    // Recortada pela máscara: lida de novo só quando o recorte muda (o mesmo canvas com o mesmo carimbo é o mesmo desenho).
    const stamp = text ?? contentStamp(image);
    const was = e.outlineOf;
    if (stamp !== null && was && was.image === image && was.stamp === stamp && (was.outline?.side || !side)) return was.outline;
    const o = readOutline(image, w, h, text ? OUTLINE_SIZE_TEXT : OUTLINE_SIZE_MASKED, side, e.body?.outline, text ? e.small : undefined);
    e.outlineOf = stamp === null ? undefined : { image, stamp, outline: o };
    return o;
  }

  /** O volume de uma imagem 3D de `fit.w`×`fit.h` px (null: a imagem não tem parte visível). `text`: a chave do desenho de um texto. */
  private imageBody(e: Entry, image: TexImageSource | OffscreenCanvas, fit: { w: number; h: number }, solid: Solid3D, text?: string, curled = false): Body | null {
    const outline = this.outlineFor(e, image, !solid.side, text);
    if (!outline || !outline.loops.length) return null;
    const key = JSON.stringify([outline.id, fit.w, fit.h, solid.depth, solid.material, solid.side ?? '', solid.sideBack ?? '', ...(curled ? ['curva'] : [])]);
    let b = e.body;
    if (!b || b.key !== key) {
      const fades = outline.fades;
      const wallsOf = (soft: boolean) => {
        const pick = outline.loops.map((_, i) => i).filter((i) => !!fades?.[i].some((x) => x > 0) === soft);
        const m = sideWalls(pick.map((i) => (curled ? splitLoop(outline.loops[i], 1 / 64) : outline.loops[i])), fit.w, fit.h, solid.depth);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2));
        // Cada parede são 6 vértices: a, b, b, a, b, a (alphaOutline.ts).
        if (soft) geo.setAttribute('fxFade', new THREE.BufferAttribute(Float32Array.from(pick.flatMap((i) => [...fades![i]].flatMap((a, k, f) => { const n = f[(k + 1) % f.length]; return [a, n, n, a, n, a]; }))), 1));
        return geo;
      };
      let sideTex: THREE.Texture | null = null;
      if (!solid.side) {
        sideTex = new THREE.Texture(outline.side! as never);
        sideTex.colorSpace = THREE.SRGBColorSpace;
        sideTex.generateMipmaps = false;
        sideTex.minFilter = THREE.LinearFilter;
        sideTex.magFilter = THREE.LinearFilter;
        sideTex.needsUpdate = true;
      }
      // A lateral: a cor escolhida, ou a da beirada da imagem um pouco mais escura (como a do texto 3D).
      const mat = () => this.fade(solid.side ? this.lit(new THREE.Color(solid.side), solid.material) : this.lit(new THREE.Color(1, 1, 1).multiplyScalar(sideShade(solid.material)), solid.material, sideTex), solid);
      const walls = new THREE.Mesh(wallsOf(false), mat());
      const soft = fades ? new THREE.Mesh(wallsOf(true), mat()) : undefined;
      let veils: Body['veils'];
      if (outline.veil) {
        const veil = (geo: THREE.BufferGeometry, map: THREE.Texture | null = null) => new THREE.Mesh(geo, withFx(new THREE.MeshBasicMaterial({ map, colorWrite: false, alphaTest: map ? 0.5 : 0 })));
        const map = new THREE.Texture(outline.veil as never);
        map.generateMipmaps = false;
        map.minFilter = THREE.LinearFilter;
        map.needsUpdate = true;
        veils = { face: veil(this.plane, map), walls: veil(walls.geometry), ...(soft ? { soft: veil(soft.geometry) } : {}) };
      }
      const back = new THREE.Mesh(this.plane, withFx(new THREE.MeshBasicMaterial({ map: e.tex, side: THREE.BackSide, transparent: true })));
      b = { key, walls, back, sideTex, outline, ...(soft ? { soft } : {}), ...(veils ? { veils } : {}) };
      this.setBody(e, b);
    }
    // O verso é a mesma imagem (a textura pode ter sido trocada por outra de outro tamanho), atrás da espessura.
    const backMat = b.back.material as THREE.MeshBasicMaterial;
    if (backMat.map !== e.tex) {
      backMat.map = e.tex;
      backMat.needsUpdate = true;
    }
    b.back.scale.set(fit.w, fit.h, 1);
    b.back.position.z = -solid.depth;
    b.veils?.face.scale.set(fit.w, fit.h, 1);
    return b;
  }

  private entry(id: string): Entry {
    let e = this.entries.get(id);
    if (!e) {
      const group = new THREE.Group();
      group.matrixAutoUpdate = false;
      this.scene.add(group);
      e = { group, mesh: null, body: null, key: '', tex: null, sprite: null, used: 0, usedIn: 0 };
      this.entries.set(id, e);
    }
    e.used = ++this.stamp;
    e.usedIn = this.renders;
    return e;
  }

  private setMesh(e: Entry, mesh: THREE.Mesh, key: string): void {
    if (e.mesh) {
      e.group.remove(e.mesh);
      if (!this.shared(e.mesh.geometry)) e.mesh.geometry.dispose();
      for (const m of [e.mesh.material].flat()) m.dispose();
    }
    e.mesh = mesh;
    e.key = key;
    e.group.add(mesh);
  }

  /**
   * Plano com textura (vídeo, imagem, título plano) de `w`×`h` px. Com `crop`, a imagem é só esse pedaço do plano
   * (frações a partir do canto de cima à esquerda).
   */
  private texturedPlane(e: Entry, key: string, image: TexImageSource | OffscreenCanvas, w: number, h: number, crop?: VideoFrame['crop']): THREE.Mesh {
    const size = sourceSize(image);
    // A textura do three.js guarda o tamanho da primeira imagem: outro tamanho (proxy, cor, texto novo) pede outra textura.
    if (e.tex && (e.texW !== size.w || e.texH !== size.h)) {
      const spare = e.spare;
      // Imagem parada: a textura fica guardada (a da cópia leve ou a da original) para a próxima troca.
      e.spare = typeof e.texStamp === 'number' ? { tex: e.tex, w: e.texW!, h: e.texH!, stamp: e.texStamp } : undefined;
      if (!e.spare) e.tex.dispose();
      e.tex = null;
      e.key = '';
      if (spare && spare.w === size.w && spare.h === size.h) {
        e.tex = spare.tex;
        e.texW = spare.w;
        e.texH = spare.h;
        e.texStamp = spare.stamp;
      } else spare?.tex.dispose();
    }
    if (!e.tex) e.texStamp = undefined;
    if (!e.mesh || e.key !== key || !e.tex) {
      const tex = e.tex ?? new THREE.Texture();
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      e.tex = tex;
      e.texW = size.w;
      e.texH = size.h;
      const mat = withFx(new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, transparent: true }));
      this.setMesh(e, new THREE.Mesh(this.plane, mat), key);
    }
    const tex = e.tex!;
    // A mesma imagem parada (arquivo, ou o recorte dela que não mudou) já está na placa: subir 2048×2048 px de novo a
    // cada quadro, em várias camadas, travava a prévia tocando. Vídeo e canvas sem carimbo sobem sempre.
    const stamp = contentStamp(image);
    if (stamp === null || tex.image !== image || e.texStamp !== stamp) {
      tex.image = image as never;
      tex.needsUpdate = true;
      // Sobe já para a placa: a próxima camada pode reaproveitar o mesmo canvas (a cor devolve um canvas só).
      this.renderer!.initTexture(tex);
      e.texStamp = stamp;
    }
    // Só um pedaço do plano na imagem: a malha continua do tamanho do plano inteiro e a textura vai só no lugar do
    // pedaço (fora dele, a borda do pedaço, transparente ou a beirada da própria imagem, se estende). Assim a imagem
    // sai igual à de antes: a camada com opacidade cheia grava a profundidade no plano inteiro, e uma malha só do
    // pedaço deixaria aparecer o que antes ficava escondido atrás dela. O v do three.js sobe: o pedaço de cima fica no
    // v alto.
    if (crop) {
      tex.repeat.set(1 / crop.w, 1 / crop.h);
      tex.offset.set(-crop.x / crop.w, -(1 - crop.y - crop.h) / crop.h);
    } else {
      tex.repeat.set(1, 1);
      tex.offset.set(0, 0);
    }
    e.mesh!.scale.set(w, h, 1);
    return e.mesh!;
  }

  private titleSprite(e: Entry, c: TitleClip, scene: Scene3D, q: number, k: number, solid = false): THREE.Mesh | null {
    const L = layoutText(this.measure, sceneProject(scene), c, scene.time);
    const s = c.style;
    const margin = textMargin(s, L);
    const bw = L.width + margin * 2;
    const bh = L.height + margin * 2;
    const w = Math.max(1, Math.ceil(bw * q));
    const h = Math.max(1, Math.ceil(bh * q));
    if (w > 8192 || h > 8192) return null;
    // A máscara do título: no plano dele (a caixa do texto, como na tela Editar), no meio da imagem.
    const set = masksAt(c, scene.time);
    const pw = L.width + s.fontSize * 0.9;
    const ph = L.height + s.fontSize * 0.4;
    // A chave sem pintar a máscara: o texto que não mudou não precisa da imagem dela.
    const mk = set ? maskImageKey(set, pw, ph, q) : null;
    const key = JSON.stringify(['t', L.lines, L.emphasis ?? null, L.words ?? null, s, q, k, scene.width, fontsVersion(), L.fx?.key ?? null, mk ?? '', set?.cut ?? false, ...(L.box ? [L.box] : [])]);
    if (e.key === key && e.mesh) {
      e.mesh.scale.set(w / q, h / q, 1);
      return e.mesh;
    }
    const m = set ? maskImage(set, pw, ph, q) : null;
    const cv = e.sprite && e.sprite.width === w && e.sprite.height === h ? e.sprite : new OffscreenCanvas(w, h);
    e.sprite = cv;
    // `tw`×`th`: o tamanho da imagem (a da textura, ou uma pequena para ler o contorno).
    const paint = (g: OffscreenCanvasRenderingContext2D, tw: number, th: number, whole: boolean) => {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, tw, th);
      g.setTransform((q * tw) / w, 0, 0, (q * th) / h, 0, 0);
      // No 3D o giro vem da matriz da camada: a imagem do texto sai sem giro.
      // No 3D não há o que está atrás do texto: o vazado sai como texto comum (sem o quadro).
      drawText(g, c, { ...L, cx: bw / 2, cy: bh / 2, scale: 1, stretch: undefined, opacity: 1, turn: 0, frame: undefined, glide: false, whole }, (k * tw) / w);
      if (set) cutSprite(g, set, m, (bw - pw) / 2, (bh - ph) / 2, pw, ph);
    };
    paint(cv.getContext('2d')!, w, h, false);
    e.small = solid ? { faded: !!L.fx?.faded, paint } : undefined;
    // A imagem é um canvas guardado: troca a chave antes de subir (o plano é refeito com a textura nova).
    e.key = '';
    return this.texturedPlane(e, key, cv, w / q, h / q);
  }

  /**
   * Forma plana com máscara, ou com o que uma cor lisa não mostra (degradê, luzes, quadriculado, contorno, desfoque):
   * a imagem da forma, do mesmo desenho da tela Editar (recortada pela máscara, se houver), num plano. Um fundo pronto
   * no 3D (a câmera atravessando) fica igual ao plano; o que anda com o tempo é pintado no tempo `local` do clipe.
   */
  private shapeSprite(e: Entry, c: ShapeClip, set: MaskSet | null, q: number, local: number): THREE.Mesh | null {
    const sw = c.shape.width;
    const sh = c.shape.height;
    const pad = 2 + Math.ceil(shapeBleed(c) * q);
    const w = Math.max(1, Math.ceil(sw * q) + pad * 2);
    const h = Math.max(1, Math.ceil(sh * q) + pad * 2);
    if (w > 8192 || h > 8192) return null;
    const at = shapeMoves(c.shape) ? Math.round(local * 1000) / 1000 : 0;
    // A chave sem pintar a máscara: a forma que não mudou não precisa da imagem dela.
    const key = JSON.stringify(['sm', c.shape, q, set ? (maskImageKey(set, sw, sh, q) ?? '') : '', set?.cut ?? false, at]);
    if (e.key === key && e.mesh) return e.mesh;
    const m = set ? maskImage(set, sw, sh, q) : null;
    const cv = e.sprite && e.sprite.width === w && e.sprite.height === h ? e.sprite : new OffscreenCanvas(w, h);
    e.sprite = cv;
    const g = cv.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, w, h);
    paintShape(g, c, pad, pad, sw * q, sh * q, 1, at);
    g.setTransform(q, 0, 0, q, 0, 0);
    if (set) cutSprite(g, set, m, pad / q, pad / q, sw, sh);
    g.setTransform(1, 0, 0, 1, 0, 0);
    e.key = '';
    return this.texturedPlane(e, key, cv, w / q, h / q);
  }

  /** Material do volume (fosco, brilho e metal com luz; `cor` sem) na cor `c`, com a textura `map` (multiplicada pela cor). */
  private lit(c: THREE.Color, material: Material3D, map: THREE.Texture | null = null): THREE.Material {
    if (material === 'cor') {
      const plain = withFx(new THREE.MeshBasicMaterial({ color: c, map }));
      plain.userData.volume = true;
      return plain;
    }
    const m = MATERIAL[material];
    return withFx(
      m.clearcoat
        ? new THREE.MeshPhysicalMaterial({ color: c, map, roughness: m.roughness, metalness: m.metalness, clearcoat: m.clearcoat, clearcoatRoughness: 0.12 })
        : new THREE.MeshStandardMaterial({ color: c, map, roughness: m.roughness, metalness: m.metalness }),
    );
  }

  /** A lateral em degradê até a cor do fundo, se escolhida. */
  private fade(m: THREE.Material, solid: Solid3D): THREE.Material {
    if (solid.sideBack) {
      const c = new THREE.Color(solid.sideBack);
      fxOf(m)!.fxBack.value.set(c.r, c.g, c.b, solid.depth);
    }
    return m;
  }

  /** [frente, lateral] de um texto ou forma com volume: a lateral na cor escolhida ou na da frente, mais escura. */
  private solidMaterials(color: string, solid: Solid3D): THREE.Material[] {
    const face = new THREE.Color(solidColor(color));
    // As laterais um pouco mais escuras: o volume aparece mesmo com a luz de frente. (Na borda arredondada a luz já faz
    // isso, e a peça continua de uma cor só.)
    const { material } = solid;
    const side = solid.side ? new THREE.Color(solid.side) : solid.round ? face.clone() : face.clone().multiplyScalar(sideShade(material));
    return [this.lit(face, material), this.fade(this.lit(side, material), solid)];
  }

  private extrude(e: Entry, key: string, shapes: THREE.Shape[], solid: Solid3D, color: string, maxBevel: number): THREE.Mesh {
    const { depth, bevel } = solid;
    if (e.mesh && e.key === key) return e.mesh;
    if (solid.round && bevel > 0 && depth > 0.02) {
      const mesh = new THREE.Mesh(roundGeometry(shapes, depth, bevel), this.solidMaterials(color, solid));
      this.setMesh(e, mesh, key);
      return mesh;
    }
    const b = Math.max(0, Math.min(bevel, maxBevel));
    const geo = new THREE.ExtrudeGeometry(shapes, {
      depth: Math.max(0.01, depth - b * 2),
      bevelEnabled: b > 0,
      bevelThickness: b,
      bevelSize: b * 0.7,
      bevelOffset: -b * 0.7,
      bevelSegments: 3,
      curveSegments: 10,
    });
    // A frente fica no plano da camada (onde o texto plano estaria) e o volume vai para trás.
    geo.translate(0, 0, -(Math.max(0.01, depth - b * 2) + b));
    const mesh = new THREE.Mesh(geo, this.solidMaterials(color, solid));
    this.setMesh(e, mesh, key);
    return mesh;
  }

  /** O desenho importado como formas com furos (no 3D, y cresce para cima). */
  private pathOutlines(c: ShapeClip): THREE.Shape[] {
    const all = new THREE.ShapePath();
    for (const l of shapePolys(c.shape)) if (l.pts.length > 2) all.subPaths.push(new THREE.Path(l.pts.map(([x, y]) => new THREE.Vector2(x, -y))));
    return all.toShapes();
  }

  private shapeOutline(c: ShapeClip): THREE.Shape {
    const { width: w, height: h, radius, type } = c.shape;
    const s = new THREE.Shape();
    if (type === 'ellipse') {
      s.absellipse(0, 0, w / 2, h / 2, 0, Math.PI * 2, false, 0);
      return s;
    }
    const r = Math.max(0, Math.min(radius, w / 2, h / 2));
    const x = -w / 2;
    const y = -h / 2;
    s.moveTo(x + r, y);
    s.lineTo(x + w - r, y);
    if (r) s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
    s.lineTo(x + w, y + h - r);
    if (r) s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
    s.lineTo(x + r, y + h);
    if (r) s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
    s.lineTo(x, y + r);
    if (r) s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
    return s;
  }

  /** O brilho de metal de dentro do clipe neste instante (null: não tem, ou não é agora). */
  private shineOf(c: Layer3DClip, scene: Scene3D): ShineLook | null {
    return clipFxAt(sceneProject(scene), c, scene.time)?.shine ?? null;
  }

  /**
   * A imagem (ou o quadro do vídeo) com a faixa do brilho pintada nela, como na camada plana: a faixa segue a textura e
   * a escolha por cor, e vai junto quando a camada inclina. As larguras são px do quadro, com o Tamanho da camada.
   */
  private shineImage(e: Entry, f: VideoFrame, look: ShineLook, fit: { w: number; h: number }, scene: Scene3D, k: number, world: number[]): OffscreenCanvas {
    const size = sourceSize(f.image as TexImageSource);
    const zoom = worldScale(world);
    const crop = f.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    const plane = { w: fit.w * crop.w, h: fit.h * crop.h };
    // Do tamanho em que aparece na tela, sem passar do da imagem.
    const s = Math.min(1, (plane.w * Math.max(0.05, layerMag(world, scene) * k)) / size.w);
    const w = Math.max(1, Math.round(size.w * s));
    const h = Math.max(1, Math.round(size.h * s));
    const cv = e.shine && e.shine.width === w && e.shine.height === h ? e.shine : new OffscreenCanvas(w, h);
    e.shine = cv;
    const g = cv.getContext('2d', { willReadFrequently: true })!;
    g.clearRect(0, 0, w, h);
    g.imageSmoothingQuality = 'high';
    g.drawImage(f.image, 0, 0, w, h);
    const px = w / plane.w / zoom;
    drawShine(g, look, 0, 0, w, h, px, scene.width * scene.height * px * px);
    return cv;
  }

  /** A malha de uma camada neste instante (null: ainda sem quadro, sem imagem ou sem fonte). */
  private meshFor(c: Layer3DClip, scene: Scene3D, source: (c: VideoClip | ImageClip) => VideoFrame | null, k: number, world: number[]): THREE.Mesh | null {
    const e = this.entry(c.id);
    if (c.kind === 'video' || c.kind === 'image') {
      const f = source(c);
      if (!f || !f.width || !f.height) return null;
      const fit = c.kind === 'video' ? videoFit(sceneProject(scene), f) : imageFit(sceneProject(scene), f, c.fit);
      const light = this.shineOf(c, scene);
      const lit = light && this.shineImage(e, f, light, fit, scene, k, world);
      const front = this.texturedPlane(e, `${c.kind}`, lit ?? (f.image as TexImageSource), fit.w, fit.h, f.crop);
      // Imagem com volume: a lateral e o verso; a frente só de um lado (de costas aparece o verso, atrás da espessura).
      const solid = c.kind === 'image' && c.solid && c.solid.depth > 0 ? c.solid : null;
      this.setBody(e, solid ? this.imageBody(e, f.image as TexImageSource, fit, solid, undefined, !!curlAt(c, scene.time, fit.w, fit.h)) : null);
      const mat = front.material as THREE.MeshBasicMaterial;
      const side = e.body ? THREE.FrontSide : THREE.DoubleSide;
      if (mat.side !== side) {
        mat.side = side;
        mat.needsUpdate = true;
      }
      if (!e.body) mat.color.setScalar(1);
      return front;
    }
    if (c.kind === 'shape') {
      // Uma linha não tem volume: continua plana.
      const solid = c.solid && c.solid.depth > 0 && !(c.shape.type === 'path' && c.shape.hollow) ? c.solid : null;
      const key = JSON.stringify(['s', c.shape, solid]);
      if (solid) return this.extrude(e, key, c.shape.type === 'path' ? this.pathOutlines(c) : [this.shapeOutline(c)], solid, c.shape.color, Math.min(c.shape.width, c.shape.height) / 4);
      const set = masksAt(c, scene.time);
      if (set || !plainShape(c.shape)) return this.shapeSprite(e, c, set, sceneSpriteScale(Math.max(0.05, layerMag(world, scene) * k), k), scene.time - c.start);
      if (e.mesh && e.key === key) return e.mesh;
      const mat = withFx(new THREE.MeshBasicMaterial({ color: new THREE.Color(c.shape.color), side: THREE.DoubleSide, transparent: true }));
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(this.shapeOutline(c), 32), mat);
      this.setMesh(e, mesh, key);
      return mesh;
    }
    // Título: com volume, as letras da fonte embutida; plano, a imagem do mesmo desenho da tela Editar.
    const solid = c.solid && c.solid.depth > 0 ? c.solid : null;
    const q = () => sceneSpriteScale(Math.max(0.05, layerMag(world, scene) * k), k);
    if (solid?.drawn) {
      // Com volume e o próprio desenho: a imagem do texto na frente e a lateral no contorno dela. Sem a sombra, que
      // entraria no contorno.
      const front = this.titleSprite(e, { ...c, style: { ...c.style, shadow: false } }, scene, q(), k, true);
      this.setBody(e, front && e.sprite ? this.imageBody(e, e.sprite, { w: front.scale.x, h: front.scale.y }, solid, e.key) : null);
      const mat = front?.material as THREE.MeshBasicMaterial | undefined;
      const face = e.body ? THREE.FrontSide : THREE.DoubleSide;
      if (mat && mat.side !== face) {
        mat.side = face;
        mat.needsUpdate = true;
      }
      return front;
    }
    this.setBody(e, null);
    if (solid) {
      const L = layoutText(this.measure, sceneProject(scene), c, scene.time);
      const key = JSON.stringify(['x', L.lines, c.style.fontSize, c.style.align, c.style.color, c.style.fontFamily, c.style.fontWeight, solid, fontsVersion()]);
      if (e.mesh && e.key === key) return e.mesh;
      const ts = textShapes(L.lines, c.style.fontSize, L.lineHeight, c.style.align, c.style.fontFamily, c.style.fontWeight);
      if (ts) return this.extrude(e, key, ts.shapes, solid, c.style.color, c.style.fontSize * 0.05);
    }
    // Escala da imagem do texto: o tamanho em que ele aparece na tela (com a distância da câmera), sem borrar.
    const flat = this.titleSprite(e, c, scene, q(), k);
    // O material pode ser o do texto com volume, que só tem a frente.
    const mat = flat?.material as THREE.MeshBasicMaterial | undefined;
    if (mat && mat.side !== THREE.DoubleSide) {
      mat.side = THREE.DoubleSide;
      mat.needsUpdate = true;
    }
    return flat;
  }

  /**
   * A máscara do volume (texto e forma 3D) e o molde do recorte por outra camada nos materiais da malha. `cw`×`ch`:
   * o tamanho da imagem desenhada. Devolve se algum dos dois está ligado (o material precisa ser transparente).
   */
  private setFx(e: Entry, meshes: THREE.Mesh[], n: Node3D, scene: Scene3D, k: number, cw: number, ch: number, view: View3D | undefined, occluder: boolean): boolean {
    const c = n.clip;
    const mesh = meshes[0];
    // Vídeo, imagem, título plano e forma plana já vêm recortados na imagem: só o volume usa a máscara do shader.
    const solid = (c.kind === 'title' || c.kind === 'shape') && !!c.solid && c.solid.depth > 0 && !(mesh.material instanceof THREE.MeshBasicMaterial);
    let maskOn = false;
    let plane: [number, number] = [1, 1];
    let cut = false;
    if (solid) {
      const set = masksAt(c, scene.time);
      if (set) {
        if (c.kind === 'shape') plane = [c.shape.width, c.shape.height];
        else {
          const L = layoutText(this.measure, sceneProject(scene), c, scene.time);
          plane = [L.width + c.style.fontSize * 0.9, L.height + c.style.fontSize * 0.4];
        }
        const mq = Math.min(2, Math.max(0.25, k));
        const mk = maskImageKey(set, plane[0], plane[1], mq);
        // A imagem da máscara só é pedida quando muda (a textura já na placa vale enquanto a chave for a mesma).
        const m = mk && e.maskKey !== mk ? maskImage(set, plane[0], plane[1], mq) : null;
        if (m) {
          e.maskTex = canvasTexture(e.maskTex, m.image);
          e.maskKey = m.key;
        }
        if (mk && e.maskKey === mk && e.maskTex) {
          maskOn = true;
          cut = set.cut;
        }
      }
    }
    // O molde vale na câmera da cena (nas vistas de edição da tela Motion 3D, a camada aparece inteira).
    const matte = !view ? n.matte : undefined;
    if (matte) e.matteTex = canvasTexture(e.matteTex, matte.image);
    // Texto, forma, foto com fundo transparente: são uma imagem com vazio em volta, e só o que se vê esconde quem está atrás.
    const clear = !solid;
    const inside = !view ? n.inside : undefined;
    // O arco vale em qualquer vista; a curva dos cantos prontos é da imagem, só na câmera da cena.
    const line = !view ? n.line : undefined;
    const curl = curlAt(c, scene.time, mesh.scale.x, mesh.scale.y);
    const flat = (part: THREE.Mesh) => this.shared(part.geometry);
    for (const part of meshes) if (flat(part)) part.geometry = curl ? this.grid : n.arc || line ? this.strips : this.plane;
    // O brilho da forma é calculado ponto a ponto: vale na plana e na com volume (na frente e nas costas dela).
    const look = c.kind === 'shape' ? this.shineOf(c, scene) : null;
    const [nx, ny] = look ? shineNormal(look.s) : [0, 0];
    const band = look && shineBand(look, ...shapeReach(c as ShapeClip, nx, ny), 1 / worldScale(n.world));
    const half = n.arc && c.kind === 'title' ? layoutText(this.measure, sceneProject(scene), { ...c, textFx: undefined }, scene.time).width / 2 : 1;
    // O raio não passa do meio do lado menor.
    const short = inside ? Math.min(...inside.corners.map((a, i) => Math.hypot(a[0] - inside.corners[(i + 1) % 4][0], a[1] - inside.corners[(i + 1) % 4][1]))) / 2 : 0;
    for (const [m, part] of meshes.flatMap((part) => [part.material].flat().map((m) => [m, part] as const))) {
      const fx = fxOf(m);
      if (!fx) continue;
      fx.fxMaskOn.value = maskOn ? 1 : 0;
      fx.fxMask.value = maskOn ? e.maskTex! : null;
      fx.fxMaskCut.value = cut ? 1 : 0;
      fx.fxPlane.value.set(plane[0], plane[1]);
      fx.fxMatteOn.value = matte ? 1 : 0;
      fx.fxMatte.value = matte ? e.matteTex! : null;
      fx.fxMatteInv.value = matte?.invert ? 1 : 0;
      fx.fxMatteK.value = matte?.strength ?? 1;
      fx.fxSize.value.set(cw, ch);
      fx.fxClear.value = occluder ? 0.5 : clear ? 0.004 : 0;
      fx.fxInOn.value = inside ? 1 : 0;
      const unit = flat(part);
      if (unit) fx.fxUnit.value.set(part.scale.x, part.scale.y);
      else fx.fxUnit.value.set(1, 1);
      if (curl) {
        fx.fxCurl.value.set(curl.dir[0], curl.dir[1], curl.bend, part.position.z);
        fx.fxCurlAt.value.set(curl.from, curl.to, curl.shade);
      } else fx.fxCurl.value.z = 0;
      if (look && band) {
        const rgb = hexRgb(look.s.color) ?? [255, 255, 255];
        fx.fxShine.value.set(nx, -ny, band.center, look.strength * plainGain(look.s));
        fx.fxShineWide.value.set(band.core, band.halo, band.streak, band.gap);
        fx.fxShinePower.value.set(look.s.halo / 100, look.s.streak / 100);
        fx.fxShineColor.value.set(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
      } else fx.fxShine.value.w = 0;
      fx.fxArc.value.set(half / (unit ? part.scale.x : 1), (n.arc ?? 0) / (unit ? part.scale.y : 1));
      if (line) fx.fxLine.value.set((line[0] / scene.width) * 2 - 1, (line[1] / scene.width) * 2 - 1, (line[2] / scene.height) * 2);
      else fx.fxLine.value.set(0, 1, 0);
      if (inside) {
        fx.fxIn.value.fromArray(inside.toSurface);
        inside.corners.forEach(([x, y], i) => fx.fxInQuad.value[i].set(x, y));
        fx.fxInEdge.value.set(Math.min(inside.radius, short), inside.feather);
      }
    }
    return maskOn || !!matte || !!inside;
  }

  private setCamera(cam: Camera3D, aspect: number, orthoHeight?: number): THREE.Camera {
    const c = orthoHeight ? this.ortho : this.persp;
    if (orthoHeight) {
      this.ortho.left = (-orthoHeight * aspect) / 2;
      this.ortho.right = (orthoHeight * aspect) / 2;
      this.ortho.top = orthoHeight / 2;
      this.ortho.bottom = -orthoHeight / 2;
    } else {
      this.persp.fov = cam.fovY;
      this.persp.aspect = aspect;
    }
    const pc = c as THREE.PerspectiveCamera | THREE.OrthographicCamera;
    pc.near = cam.near;
    pc.far = cam.far;
    pc.updateProjectionMatrix();
    c.matrixAutoUpdate = false;
    c.matrix.fromArray(cam.world);
    c.matrixWorldNeedsUpdate = true;
    return c;
  }

  private setGuides(scene: Scene3D, view: View3D | undefined): void {
    const key = view ? JSON.stringify([scene.width, scene.height, view.grid, view.frame, view.sceneCamera?.world, view.sceneCamera?.fovY]) : '';
    if (key === this.guideKey) return;
    this.guideKey = key;
    for (const ch of [...this.guides.children]) {
      this.guides.remove(ch);
      const o = ch as THREE.Mesh;
      o.geometry?.dispose();
      for (const m of [o.material].flat()) (m as THREE.Material | undefined)?.dispose();
    }
    if (!view) return;
    const { width: W, height: H } = scene;
    if (view.grid) {
      const size = Math.max(W, H) * 6;
      const grid = new THREE.GridHelper(size, 24, 0x5a6b7d, 0x2f3a46);
      grid.position.y = -H / 2;
      (grid.material as THREE.Material).transparent = true;
      (grid.material as THREE.Material).opacity = 0.7;
      grid.userData.order = -1;
      this.guides.add(grid);
    }
    if (view.frame) {
      const pts = [new THREE.Vector3(-W / 2, -H / 2, 0), new THREE.Vector3(W / 2, -H / 2, 0), new THREE.Vector3(W / 2, H / 2, 0), new THREE.Vector3(-W / 2, H / 2, 0)];
      const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: 0x7cc4ff, dashSize: 24, gapSize: 16 }));
      line.computeLineDistances();
      this.guides.add(line);
    }
    if (view.sceneCamera) {
      // A câmera da cena: uma pirâmide do corpo até o quadro que ela vê, a um terço do caminho.
      const cam = view.sceneCamera;
      const d = cam.focal * 0.35;
      const hh = (H / 2) * 0.35;
      const hw = (W / 2) * 0.35;
      const c0 = new THREE.Vector3(0, 0, 0);
      const corners = [new THREE.Vector3(-hw, -hh, -d), new THREE.Vector3(hw, -hh, -d), new THREE.Vector3(hw, hh, -d), new THREE.Vector3(-hw, hh, -d)];
      const segs: THREE.Vector3[] = [];
      for (let i = 0; i < 4; i++) segs.push(c0, corners[i], corners[i], corners[(i + 1) % 4]);
      // O "teto" da câmera (para saber o lado de cima).
      segs.push(new THREE.Vector3(-hw * 0.4, hh * 1.1, -d), new THREE.Vector3(0, hh * 1.45, -d), new THREE.Vector3(0, hh * 1.45, -d), new THREE.Vector3(hw * 0.4, hh * 1.1, -d));
      const icon = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(segs), new THREE.LineBasicMaterial({ color: 0xf5c542 }));
      icon.matrixAutoUpdate = false;
      icon.matrix.fromArray(cam.world);
      this.guides.add(icon);
    }
  }

  /**
   * Desenha a cena em `width`×`height` pixels (o quadro do projeto vezes `k`). Devolve um canvas reaproveitado:
   * desenhe-o logo, antes de pedir outra cena. null: sem placa de vídeo (a cena sai plana).
   */
  render(scene: Scene3D, width: number, height: number, source: (c: VideoClip | ImageClip) => VideoFrame | null, k: number, view?: View3D): OffscreenCanvas | null {
    if (!this.ensure()) {
      this.misses++;
      return null;
    }
    const r = this.renderer!;
    this.renders++;
    try {
      r.setSize(width, height, false);
      const shown = new Set<string>();
      const cam = view?.camera ?? scene.camera;
      const drawn: { i: number; parts: THREE.Mesh[]; quad: [Vec3, Vec3, Vec3, Vec3] }[] = [];
      const place = (n: Node3D, i: number, occluder = false) => {
        if (n.opacity <= 0) return;
        const mesh = this.meshFor(n.clip, scene, source, k, n.world);
        if (!mesh) return;
        const e = this.entries.get(n.clip.id)!;
        shown.add(n.clip.id);
        e.group.matrix.fromArray(n.world);
        e.group.matrixWorldNeedsUpdate = true;
        e.group.visible = true;
        const meshes = e.body ? [mesh, ...bodyParts(e.body)] : [mesh];
        const fx = this.setFx(e, meshes, n, scene, k, width, height, view, occluder);
        if (e.body) {
          // Virando de lado, a frente e o verso escurecem um pouco (de frente, ficam exatamente como a imagem plana).
          const shade = n.clip.kind === 'title' ? 1 : 1 - FACE_SHADE * (1 - facing(n.world, cam.world));
          (mesh.material as THREE.MeshBasicMaterial).color.setScalar(shade);
          (e.body.back.material as THREE.MeshBasicMaterial).color.setScalar(shade);
        }
        const veils = e.body?.veils;
        const soft = e.body?.soft;
        const veiled = new Set<THREE.Material>();
        meshes.forEach((part) => (part.userData.order = i));
        if (veils) {
          // A camada inteira ou só algumas letras meio transparentes. No mesmo plano: a profundidade antes da lateral, e a
          // frente por último.
          const all = n.opacity < 1;
          veils.face.visible = all || !!soft;
          veils.walls.visible = all;
          (veils.face.material as THREE.MeshBasicMaterial).alphaTest = all ? 0.3 : 0.8;
          [veils.face, veils.walls, veils.soft, e.body!.walls, soft, mesh].forEach((part, step) => part && (part.userData.order = i + step / 10));
          for (const v of [veils.face, veils.walls, veils.soft]) if (v) veiled.add(v.material as THREE.Material);
        }
        // Os cantos da frente da camada, na cena.
        mesh.updateMatrix();
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const bb = mesh.geometry.boundingBox!;
        const place = multiply(n.world, mesh.matrix.elements);
        drawn.push({
          i,
          parts: [...meshes, ...(veils ? [veils.face, veils.walls, veils.soft] : [])].filter((x): x is THREE.Mesh => !!x),
          quad: [apply(place, [bb.min.x, bb.min.y, bb.max.z]), apply(place, [bb.max.x, bb.min.y, bb.max.z]), apply(place, [bb.max.x, bb.max.y, bb.max.z]), apply(place, [bb.min.x, bb.max.y, bb.max.z])],
        });
        for (const m of meshes.flatMap((part) => [part.material].flat())) {
          m.opacity = n.opacity;
          const basic = m instanceof THREE.MeshBasicMaterial && !m.userData.volume;
          // Plano com textura ou forma plana: transparente (bordas do texto, opacidade); volume: só com opacidade.
          const clear = basic || n.opacity < 1 || fx || m === soft?.material;
          if (m.transparent !== clear) {
            m.transparent = clear;
            m.needsUpdate = true;
          }
          m.depthWrite = !basic || n.opacity >= 1 || veiled.has(m);
          // Camadas no mesmo plano: a de cima ganha (sem piscar entre as duas).
          m.polygonOffset = true;
          m.polygonOffsetFactor = 0;
          m.polygonOffsetUnits = -i * 4;
          if (occluder) {
            m.depthWrite = true;
            m.colorWrite = false;
          } else if (!veiled.has(m)) m.colorWrite = true;
        }
      };
      const camera = this.setCamera(cam, scene.width / scene.height, view?.orthoHeight);
      // Quem só esconde: a distância dela fica guardada, sem cor, e o resto da cena é desenhado por cima disso.
      const over = scene.occluders ?? [];
      if (over.length) {
        over.forEach((n, i) => place(n, i, true));
        for (const [id, e] of this.entries) if (!shown.has(id)) e.group.visible = false;
        this.scene.background = null;
        r.render(this.scene, camera);
        shown.clear();
        drawn.length = 0;
      }
      scene.nodes.forEach((n, i) => place(n, over.length + i));
      const rank = paintOrder(drawn.map((x) => x.quad), cam, scene.width, scene.height);
      drawn.forEach((x, k) => x.parts.forEach((part) => (part.renderOrder = rank[k])));
      for (const [id, e] of this.entries) if (!shown.has(id)) e.group.visible = false;
      this.setGuides(scene, view);
      this.scene.background = view?.background !== undefined ? new THREE.Color(view.background) : null;
      r.autoClear = !over.length;
      try {
        r.render(this.scene, camera);
      } finally {
        r.autoClear = true;
      }
      // A placa caiu no meio do desenho: o canvas ficou vazio, e a cena sairia sem as letras.
      if (r.getContext().isContextLost()) throw new Error('a placa de vídeo caiu no meio do desenho');
      this.last = 'gl';
      this.falls = 0;
      // Limpa as camadas que não aparecem há mais tempo. Nunca as dos últimos desenhos: uma cena com mais camadas que o
      // teto (o logo partido em dezenas de faixas) refazia malha e textura de parte delas a cada quadro, e travava.
      if (this.entries.size > MAX_ENTRIES) {
        const old = [...this.entries.entries()]
          .filter(([, e]) => e.usedIn < this.renders - KEEP_RENDERS)
          .sort((a, b) => a[1].used - b[1].used)
          .slice(0, this.entries.size - MAX_ENTRIES);
        for (const [id, e] of old) {
          this.drop(e);
          this.entries.delete(id);
        }
      }
      return this.canvas;
    } catch (e) {
      console.warn('Cena 3D não desenhou:', e);
      this.misses++;
      this.fail(e);
      return null;
    }
  }
}

/**
 * Tamanho de uma imagem para a textura. O vídeo não diz o tamanho em `width` (o three.js lê dali): o elemento (fora da
 * tela) ganha o tamanho do quadro para a textura nascer certa.
 */
function sourceSize(img: TexImageSource | OffscreenCanvas): { w: number; h: number } {
  if (typeof HTMLVideoElement !== 'undefined' && img instanceof HTMLVideoElement) {
    if (img.width !== img.videoWidth) img.width = img.videoWidth;
    if (img.height !== img.videoHeight) img.height = img.videoHeight;
    return { w: img.videoWidth, h: img.videoHeight };
  }
  if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) return { w: img.naturalWidth, h: img.naturalHeight };
  const o = img as { width: number; height: number };
  return { w: o.width, h: o.height };
}

/**
 * A textura de um canvas que muda (sem mipmaps, como as outras imagens daqui). O three.js reserva a textura no tamanho
 * da primeira imagem: com outro tamanho (a janela ou a qualidade da prévia mudou), a antiga não aceita a nova e ficava
 * com o desenho velho (o texto aparecia na frente da pessoa, ou com o buraco fora do lugar). Aí entra outra textura.
 */
function canvasTexture(old: THREE.Texture | undefined, image: CanvasImageSource): THREE.Texture {
  const { width, height } = image as OffscreenCanvas;
  let tex = old;
  if (!tex || tex.userData.w !== width || tex.userData.h !== height) {
    tex?.dispose();
    tex = new THREE.Texture();
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.userData = { w: width, h: height };
  }
  tex.image = image as never;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Recorta a imagem de uma camada (no contexto `g`, na escala do projeto) pelas máscaras dela: a imagem das máscaras vai
 * sobre o plano (`x`, `y`, `pw`×`ph`). Sem imagem (sem canvas), a camada some como num plano ainda sem quadro.
 */
function cutSprite(g: OffscreenCanvasRenderingContext2D, set: MaskSet, m: { image: OffscreenCanvas } | null, x: number, y: number, pw: number, ph: number): void {
  if (!m) return;
  g.save();
  g.globalCompositeOperation = set.cut ? 'destination-out' : 'destination-in';
  g.drawImage(m.image, x, y, pw, ph);
  g.restore();
  g.globalCompositeOperation = 'source-over';
}

/** Quanto a camada aparece aumentada na tela: o tamanho dela vezes o da distância da câmera. */
function layerMag(world: number[], scene: Scene3D): number {
  const sx = Math.max(Math.hypot(world[0], world[1], world[2]), Math.hypot(world[4], world[5], world[6]));
  const o = project(scene.camera, scene.width, scene.height, apply(world, [0, 0, 0]));
  return sx * (o ? Math.min(4, Math.max(0.25, scene.camera.focal / o.depth)) : 1);
}

/** A forma é só uma cor lisa (sem degradê, luzes, quadriculado, contorno, desfoque nem vazada): vai como malha. */
function plainShape(sh: ShapeClip['shape']): boolean {
  // Cor com transparência ("#ff000040"): a malha de uma cor só não a entende (saía branca e opaca); vai como imagem.
  if (seeThrough(sh.color)) return false;
  return sh.type !== 'path' && !sh.color2 && !sh.rim && !sh.lights && !sh.pattern && !sh.keyboard && !sh.hollow && !(sh.blur && sh.blur > 0) && !(sh.stroke && (sh.strokeWidth ?? 0) > 0);
}

/** A cor tem transparência própria ("#rrggbbaa", "#rgba", rgba(), hsla(), transparent)? */
const seeThrough = (color: string): boolean => /^#(?:[0-9a-f]{4}|[0-9a-f]{8})$/i.test(color.trim()) || /^(rgba|hsla)\(/i.test(color.trim()) || color.trim().toLowerCase() === 'transparent';
/** A cor sem a transparência dela, para o material do volume (que só entende a cor). */
const solidColor = (color: string): string => {
  const c = color.trim();
  return /^#[0-9a-f]{8}$/i.test(c) ? c.slice(0, 7) : /^#[0-9a-f]{4}$/i.test(c) ? c.slice(0, 4) : c;
};

/** O volume com a borda arredondada de cada pedaço do desenho, com a frente no plano da camada. */
function roundGeometry(shapes: THREE.Shape[], depth: number, radius: number): THREE.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const face: number[] = [];
  const side: number[] = [];
  const pt = (v: THREE.Vector2): Pt => [v.x, v.y];
  const vec = (l: Pt[]) => l.map(([x, y]) => new THREE.Vector2(x, y));
  for (const s of shapes) {
    const { shape, holes } = s.extractPoints(24);
    const m = roundSolid(shape.map(pt), holes.map((h) => h.map(pt)), depth, radius, (outer, inner) => THREE.ShapeUtils.triangulateShape(vec(outer), inner.map(vec)));
    const from = position.length / 3;
    for (const v of m.position) position.push(v);
    for (const v of m.normal) normal.push(v);
    for (const i of m.face) face.push(i + from);
    for (const i of m.side) side.push(i + from);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geo.setIndex([...face, ...side]);
  geo.addGroup(0, face.length, 0);
  geo.addGroup(face.length, side.length, 1);
  return geo;
}

/** Quanto a camada cresce no espaço 3D (o Tamanho dela vezes o de quem ela segue). */
const worldScale = (m: number[]): number => Math.max(1e-6, Math.sqrt(Math.hypot(m[0], m[1], m[2]) * Math.hypot(m[4], m[5], m[6])));

/** De onde até onde a forma vai na direção (`nx`, `ny`), a partir do meio dela (px, y para baixo). */
function shapeReach(c: ShapeClip, nx: number, ny: number): [number, number] {
  const { type, width: w, height: h, radius } = c.shape;
  if (type === 'path') {
    const at = shapePolys(c.shape).flatMap((l) => l.pts.map(([x, y]) => x * nx + y * ny));
    if (at.length) return [Math.min(...at), Math.max(...at)];
  }
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const half = type === 'ellipse' ? Math.hypot((w / 2) * nx, (h / 2) * ny) : (w / 2 - r) * Math.abs(nx) + (h / 2 - r) * Math.abs(ny) + r;
  return [-half, half];
}

/** O projeto da cena (o layoutText precisa do tamanho do quadro e das propriedades do clipe). */
function sceneProject(scene: Scene3D) {
  return scene.project;
}

export const scene3dPass = new Scene3DPass();

/** O gancho `scene3d` do renderFrame. null: o 3D parou (cada camada solta sai plana, ver flatWithout3D). */
export const scene3d = (scene: Scene3D, width: number, height: number, source: (c: VideoClip | ImageClip) => VideoFrame | null, k: number) =>
  scene3dPass.render(scene, width, height, source, k);

const WAITS = [0, 300, 800, 2000, 4000, 8000];
const NO_3D = 'O 3D do Diretor parou (a placa de vídeo ficou sem memória ou reiniciou) e não voltou a tempo, então as letras em 3D sairiam fora do lugar. Feche outros programas pesados, ou feche e abra o Diretor, e tente de novo.';

/**
 * Um quadro que precisa sair certo (exportação, trecho pronto, rascunho da IA, imagem salva): se o 3D falhar no meio,
 * espera ele voltar e desenha o mesmo quadro de novo. Não voltou: erro, nunca um quadro com as letras fora do lugar.
 */
export async function sure3d(draw: () => void, stopped: () => boolean = () => false): Promise<void> {
  for (const ms of [...WAITS, -1]) {
    const before = scene3dPass.misses;
    draw();
    if (scene3dPass.misses === before || stopped()) return;
    if (ms < 0) break;
    await new Promise((ok) => setTimeout(ok, ms));
    scene3dPass.retry();
  }
  throw new Error(`${NO_3D}${scene3dPass.problem() ? ` (${scene3dPass.problem()})` : ''}`);
}
