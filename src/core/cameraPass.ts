// Câmera atravessando (botão Efeitos → aba Atravessar, e a IA): a câmera da tela Motion 3D anda para dentro da cena e
// atravessa o que está no trecho, como uma câmera de verdade. O que está no meio só cresce; o que está em volta cresce
// e vai saindo pelas bordas (o de cima sobe, o de baixo desce, o do lado vai para o lado), e a câmera passa pelo ponto
// escolhido: o meio do quadro ou, pela IA, um vão (entre o V e o I de um logo, por exemplo).
//
// Para dar profundidade, cada camada vai para uma distância pela ordem das camadas: a principal (a escolhida ou a de
// baixo) fica no plano de sempre e a câmera passa por ela no fim; as que estão por cima dela ficam mais perto e passam
// pela câmera antes; os fundos (vídeo e fundos prontos) ficam longe e só aproximam um pouco. Cada uma é compensada
// (posição e tamanho) para o primeiro quadro ficar igual ao de antes.
//
// Vira operações comuns (o 3D ligado nas camadas, a posição delas e uma câmera com pontos de animação), num passo só
// de desfazer; depois dá para mexer em tudo à mão.

import { type Clip, findClip, findTrack, isBehind, isLayer3DKind, newId, type Project } from './model';
import type { Op } from './operations';
import { propDef } from './properties';
import { cameraDistance } from './scene3d';
import { round } from './time';

/** Os campos da operação cameraPass (botão Efeitos e IA). */
export type CameraPassSpec = {
  /** A camada principal: a câmera atravessa o plano dela no fim. Sem `at`/`duration`, o trecho é o dela. */
  clipId?: string;
  /** Onde a câmera começa a andar (segundos da linha do tempo). Sem: o começo da camada principal. */
  at?: number;
  /** Quanto tempo a câmera leva para atravessar (s). Sem: até o fim da camada principal. */
  duration?: number;
  /** Por onde a câmera passa, em px a partir do meio do quadro (como a Posição X/Y das camadas). Sem: o meio. */
  x?: number;
  y?: number;
  /** Id da câmera nova. */
  id?: string;
};

export const CAMERA_PASS_LABEL = 'Câmera atravessando';
/** Duração quando não há camada principal nem duração pedida (botão Efeitos sem nada escolhido). */
export const CAMERA_PASS_DEFAULT = 3;
export const CAMERA_PASS_MIN = 0.3;
export const CAMERA_PASS_MAX = 60;

/** Quanto a câmera anda além do plano principal (fração da distância): ela atravessa perto do fim, não no último quadro. */
const OVERSHOOT = 0.05;
/**
 * A curva da câmera: sai devagar, já chegando desde o começo, e vai ganhando velocidade até atravessar, sem parar no
 * fim. Na tela, o plano principal cresce 1,1× em 20% do tempo, 1,7× na metade, 4× em 75% e atravessa perto de 95%
 * (sobra um instante do outro lado, antes do corte).
 */
export const CAMERA_PASS_CURVE: [number, number, number, number] = [0.3, 0, 0.8, 0.85];
/** A camada mais de cima fica a esta fração da distância da câmera mais perto que a principal. */
const NEAR = 0.5;
/** As camadas embaixo da principal (só com a principal escolhida) vão até esta fração para longe. */
const FAR = 0.3;
/** Os fundos (vídeo, fundo pronto) ficam esta fração da distância atrás da principal: só aproximam um pouco. */
const BACK = 2.5;
/** Uma camada que termina até este tanto depois do fim ainda entra (e a câmera fica parada até ela acabar). */
const END_TOLERANCE = 0.5;

const EPS = 1e-6;
const endOf = (c: Clip) => c.start + c.duration;

/** O trecho da câmera: o pedido ou o da camada principal (ou 3 s a partir de `at`). */
export function cameraPassRange(p: Project, s: CameraPassSpec): { at: number; duration: number } {
  const main = s.clipId ? findClip(p, s.clipId) : undefined;
  const at = round(Math.max(0, s.at ?? main?.start ?? 0));
  const duration = round(s.duration ?? (main && endOf(main) - at > CAMERA_PASS_MIN ? endOf(main) - at : CAMERA_PASS_DEFAULT));
  return { at, duration };
}

/** Pode ser a camada principal (vídeo, título, imagem ou forma). */
export const canLeadCameraPass = (c: Clip): boolean => isLayer3DKind(c.kind);

/**
 * As camadas que a câmera atravessa no trecho, da de baixo para a de cima: as que aparecem nele e acabam até o fim
 * dele (o que continua depois fica como está). Ficam de fora as que já estão no 3D (já têm o lugar delas), as que
 * seguem outra camada, as que servem de recorte, o título preso pela borda (no 3D ele volta para o meio) e as faixas
 * escondidas ou travadas.
 */
export function cameraPassLayers(p: Project, s: CameraPassSpec): Clip[] {
  const { at, duration } = cameraPassRange(p, s);
  const end = at + duration;
  const mattes = new Set(p.clips.map((c) => (c as { matte?: { clipId?: string } }).matte?.clipId).filter(Boolean));
  const track = new Map(p.tracks.map((t, i) => [t.id, i]));
  const index = new Map(p.clips.map((c, i) => [c.id, i]));
  const key = (c: Clip) => (isBehind(c) ? 0 : 1) * 1e6 + (track.get(c.trackId) ?? 0) * 1e4 + (index.get(c.id) ?? 0);
  return p.clips
    .filter((c) => {
      if (!isLayer3DKind(c.kind) || (c as { threeD?: boolean }).threeD) return false;
      if (c.start >= end - EPS || endOf(c) <= at + EPS) return false;
      if (c.id !== s.clipId && endOf(c) > end + END_TOLERANCE + EPS) return false;
      const tr = findTrack(p, c.trackId);
      if (!tr || tr.hidden || tr.locked) return false;
      if (mattes.has(c.id) || (c as { parentId?: string }).parentId) return false;
      if (c.kind === 'title' && (c as { anchor?: string }).anchor) return false;
      return true;
    })
    .sort((a, b) => key(a) - key(b));
}

/** A posição Z (px; positivo = mais perto da câmera) de cada camada que entra. */
export function cameraPassDepths(p: Project, s: CameraPassSpec, layers = cameraPassLayers(p, s)): Map<string, number> {
  const D = cameraDistance(p.settings.width, p.settings.height);
  const isBack = (c: Clip) => c.kind === 'video' || isBehind(c);
  const chosen = s.clipId ? layers.find((c) => c.id === s.clipId) : undefined;
  // Os fundos ficam longe; a principal escolhida (mesmo um vídeo) fica no plano de sempre.
  const front = layers.filter((c) => c === chosen || !isBack(c));
  const main = chosen ? front.indexOf(chosen) : 0;
  const out = new Map<string, number>();
  const above = front.length - 1 - main;
  front.forEach((c, i) => {
    if (i === main) out.set(c.id, 0);
    else if (i > main) out.set(c.id, (D * NEAR * (i - main)) / above);
    else out.set(c.id, (-D * FAR * (main - i)) / main);
  });
  for (const c of layers) {
    if (out.has(c.id)) continue;
    // A escala vai até 10×: um fundo já ampliado fica menos longe.
    const most = Math.max(1, ...scaleValues(c));
    const k = Math.min(1 + BACK, (propDef('scale')?.max ?? 10) / most);
    out.set(c.id, -D * (k - 1));
  }
  return out;
}

function scaleValues(c: Clip): number[] {
  const ap = c.props.scale;
  return ap ? [ap.value, ...ap.keyframes.map((k) => k.v)] : [1];
}

/** Os pontos da câmera: do lugar de sempre até passar do plano principal, em linha reta até o ponto (x, y). */
export function cameraPassKeys(p: Project, s: CameraPassSpec): { prop: 'x' | 'y' | 'z'; from: number; to: number }[] {
  const D = cameraDistance(p.settings.width, p.settings.height);
  const k = 1 + OVERSHOOT;
  return [
    { prop: 'x', from: 0, to: (s.x ?? 0) * k },
    { prop: 'y', from: 0, to: (s.y ?? 0) * k },
    { prop: 'z', from: 0, to: -D * k },
  ];
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Multiplica o valor fixo e os pontos de animação de uma propriedade (o tamanho e o lugar da compensação). */
function scaleProp(c: Clip, prop: 'x' | 'y' | 'scale', k: number): Op[] {
  const d = propDef(prop)!;
  const ap = c.props[prop];
  const clamp = (v: number) => Math.min(d.max, Math.max(d.min, r2(v)));
  const base = ap?.value ?? d.default;
  const ops: Op[] = [];
  // Com pontos de animação, o valor fixo não vale (e não pode ser mudado direto): só os pontos.
  if (!ap?.keyframes.length && base * k !== base) ops.push({ op: 'setProperty', clipId: c.id, prop, value: clamp(base * k) });
  for (const kf of ap?.keyframes ?? []) ops.push({ op: 'setKeyframe', clipId: c.id, prop, t: kf.t, v: clamp(kf.v * k), keyframeId: kf.id });
  return ops;
}

/** As operações comuns da câmera atravessando (as camadas no 3D, compensadas, e a câmera com os pontos). */
export function cameraPassOps(p: Project, s: CameraPassSpec): Op[] {
  const { at, duration } = cameraPassRange(p, s);
  const D = cameraDistance(p.settings.width, p.settings.height);
  const layers = cameraPassLayers(p, s);
  const depth = cameraPassDepths(p, s, layers);
  const ops: Op[] = [];
  for (const c of layers) {
    const z = r2(depth.get(c.id) ?? 0);
    ops.push({ op: 'updateClip', clipId: c.id, set: { threeD: true } });
    if (!z) continue;
    // Mais perto, a camada aparece maior e mais longe do meio: encolhida e puxada para o meio na mesma conta, o
    // primeiro quadro fica igual.
    const k = (D - z) / D;
    ops.push({ op: 'setProperty', clipId: c.id, prop: 'z', value: z });
    for (const prop of ['x', 'y', 'scale'] as const) ops.push(...scaleProp(c, prop, k));
  }
  // A câmera fica parada no fim (já do outro lado) até a última camada que entrou acabar.
  const hold = Math.max(at + duration, ...layers.map(endOf));
  const id = s.id ?? newId('cam');
  ops.push({ op: 'addClip', clip: { kind: 'camera', id, name: CAMERA_PASS_LABEL, start: at, duration: round(hold - at) } });
  for (const key of cameraPassKeys(p, s)) {
    ops.push({ op: 'setKeyframe', clipId: id, prop: key.prop, t: 0, v: r2(key.from), curve: [...CAMERA_PASS_CURVE], keyframeId: newId('kf') });
    ops.push({ op: 'setKeyframe', clipId: id, prop: key.prop, t: duration, v: r2(key.to), ease: 'linear', keyframeId: newId('kf') });
  }
  return ops;
}
