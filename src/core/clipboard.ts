// Copiar e colar na linha do tempo (Ctrl+C, Ctrl+X, Ctrl+V e Ctrl+Alt+V): o que vai para a área de
// transferência (uma cópia funda dos clipes, com animação, máscara, cor e 3D) e o que "colar efeitos" leva de
// um clipe para outro. Puro: as operações pasteClips, insertClip e pasteEffects usam daqui.

import { type Clip, type Keyframe, type Layer3DFields, type Project, canHaveVideoFx, isLayer3DKind, isMediaClip, newId } from './model';
import { isMaskKind } from './mask';
import { isSparseFor, propDef } from './properties';
import { round } from './time';

/** Cópia funda dos clipes `ids`, na ordem do projeto (a ordem de desenho continua a mesma ao colar). */
export function snapshotClips(p: Project, ids: readonly string[]): Clip[] {
  const want = new Set(ids);
  return p.clips.filter((c) => want.has(c.id)).map((c) => structuredClone(c));
}

/** Início do primeiro e fim do último clipe copiado (s). */
export function clipsSpan(clips: readonly { start: number; duration: number }[]): { origin: number; span: number } {
  if (!clips.length) return { origin: 0, span: 0 };
  const origin = Math.min(...clips.map((c) => c.start));
  const end = Math.max(...clips.map((c) => c.start + c.duration));
  return { origin, span: round(end - origin) };
}

/** Os mesmos pontos com ids novos (um clipe colado não divide ids de ponto com o original). */
export function freshKeyframeIds(props: Record<string, { value: number; keyframes: Keyframe[] }>): Record<string, { value: number; keyframes: Keyframe[] }> {
  return Object.fromEntries(
    Object.entries(props).map(([k, ap]) => [
      k,
      {
        value: ap.value,
        keyframes: ap.keyframes.map((kf) => ({ ...kf, id: newId('kf') })),
      },
    ]),
  );
}

/** Grupos de animação presos ao fim do clipe (saídas): ao colar num clipe de outro tamanho, continuam no fim. */
const endAnchored = (g: string | undefined) => !!g && /saida$/.test(g);

/**
 * O clipe `target` com os efeitos de `source`: posição, escala, opacidade e as animações delas, a máscara, o 3D
 * (giro, profundidade) e, de vídeo para vídeo, a cor. O som (volume), o texto, o tempo e o arquivo não mudam, e os
 * pontos do rastreio (que só valem para o vídeo rastreado) ficam de fora. As animações de saída continuam no fim do
 * clipe; as outras contam do começo, e o que passaria do fim fica no fim. O resultado ainda passa pelo normalizeClip.
 */
export function withEffects(target: Clip, source: Clip): Clip {
  const out = structuredClone(target) as Clip & Layer3DFields & { color?: unknown };
  const src = source as Clip & Layer3DFields & { color?: unknown };
  const shared = (name: string) => name !== 'volume' && !!propDef(name)?.kinds.includes(target.kind) && !!propDef(name)?.kinds.includes(source.kind);
  const colorToo = target.kind === 'video' && source.kind === 'video';
  // O que pode vir: o que os dois tipos têm (a cor só entre vídeos). O do alvo que a origem não tem volta ao padrão.
  // O número do contador é conteúdo (como o texto), não efeito: fica o de cada um.
  const carries = (name: string) => shared(name) && propDef(name)!.group !== 'counter' && (propDef(name)!.group !== 'color' || colorToo);
  for (const name of Object.keys(out.props)) {
    if (!carries(name)) continue;
    const d = propDef(name)!;
    if (isSparseFor(d, target.kind)) delete out.props[name];
    else out.props[name] = { value: d.default, keyframes: [] };
  }
  for (const [name, ap] of Object.entries(source.props)) {
    if (!carries(name)) continue;
    const keyframes = ap.keyframes
      .filter((k) => k.group !== 'rastreio')
      .map((k) => {
        const t = endAnchored(k.group) ? target.duration - (source.duration - k.t) : k.t;
        return {
          ...structuredClone(k),
          id: newId('kf'),
          t: round(Math.min(target.duration, Math.max(0, t))),
        };
      });
    out.props[name] = { value: ap.value, keyframes };
  }
  if (isMaskKind(target.kind)) {
    if (src.mask) out.mask = structuredClone(src.mask);
    else delete out.mask;
  }
  if (isLayer3DKind(target.kind) && isLayer3DKind(source.kind)) {
    if (src.threeD) out.threeD = true;
    else delete out.threeD;
  }
  if (colorToo) {
    if (src.color) out.color = structuredClone(src.color);
    else delete out.color;
  }
  // Efeito de som (eco, robô...): passa entre pedaços com som (vídeo e música).
  // O trecho de dentro do clipe não passa (os clipes têm tempos diferentes): o efeito colado pega o clipe inteiro.
  if (isMediaClip(target) && isMediaClip(source)) {
    const o = out as typeof out & { soundFx?: unknown; tone?: unknown };
    if (source.soundFx) o.soundFx = { preset: source.soundFx.preset, amount: source.soundFx.amount };
    else delete o.soundFx;
    if (source.tone) o.tone = { ...source.tone };
    else delete o.tone;
  }
  // Efeito de vídeo dentro do clipe: passa entre vídeo, imagem e forma.
  if (canHaveVideoFx(target) && canHaveVideoFx(source)) {
    const o = out as typeof out & { videoFx?: unknown };
    if (source.videoFx) {
      const { from: _a, to: _b, ...whole } = source.videoFx;
      o.videoFx = structuredClone(whole);
    } else delete o.videoFx;
  }
  // Efeitos de texto passam entre títulos e legendas.
  const textOut = out as Clip & { textFx?: unknown };
  const textSrc = source as Clip & { textFx?: unknown };
  if ((target.kind === 'title' || target.kind === 'caption') && (source.kind === 'title' || source.kind === 'caption')) {
    if (textSrc.textFx) textOut.textFx = structuredClone(textSrc.textFx);
    else delete textOut.textFx;
  }
  return out;
}

/** O que um ponto de animação copiado leva: o valor e a curva de cada propriedade naquele instante. */
export type KeyframeCopy = Record<string, Pick<Keyframe, 'v' | 'ease' | 'curve' | 'group' | 'pts'>>;

/** Os pontos do clipe `c` no instante `t` (relativo ao clipe), um por propriedade; os do rastreio ficam de fora. */
export function keyframesAt(c: Clip, t: number): KeyframeCopy {
  const out: KeyframeCopy = {};
  for (const [name, ap] of Object.entries(c.props)) {
    const k = ap.keyframes.find((x) => Math.abs(x.t - t) < 1e-3 && x.group !== 'rastreio');
    if (k)
      out[name] = {
        v: k.v,
        ease: k.ease,
        ...(k.curve ? { curve: [...k.curve] as Keyframe['curve'] } : {}),
        ...(k.group ? { group: k.group } : {}),
        ...(k.pts ? { pts: k.pts.map(([x, y]) => [x, y] as [number, number]) } : {}),
      };
  }
  return out;
}
