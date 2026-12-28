// Copiar e colar na linha do tempo (Ctrl+C, Ctrl+X, Ctrl+V e Ctrl+Alt+V): o que vai para a área de
// transferência (uma cópia funda dos clipes, com animação, máscara, cor e 3D) e o que "colar efeitos" leva de
// um clipe para outro. Puro: as operações pasteClips, insertClip e pasteEffects usam daqui.

import { type Clip, type Keyframe, type Layer3DFields, type MediaItem, type Project, canHaveVideoFx, isLayer3DKind, isMediaClip, newId } from './model';
import { isMaskKind } from './mask';
import { isSparseFor, propDef } from './properties';
import { round } from './time';

/** Cópia funda dos clipes `ids`, na ordem do projeto (a ordem de desenho continua a mesma ao colar). */
export function snapshotClips(p: Project, ids: readonly string[]): Clip[] {
  const want = new Set(ids);
  return p.clips.filter((c) => want.has(c.id)).map((c) => structuredClone(c));
}

/** As mídias que os clipes copiados usam: vão junto na cópia, para colar em outro projeto. */
export function snapshotMedia(p: Project, clips: readonly Clip[]): MediaItem[] {
  const want = new Set(clips.flatMap((c) => ('mediaId' in c ? [c.mediaId] : [])));
  return p.media.filter((m) => want.has(m.id)).map((m) => structuredClone(m));
}

/**
 * Os clipes colados com as ligações trocadas para os ids novos: a camada seguida, o recorte, as pontas da linha e o
 * vídeo em que a camada está presa. O que aponta para um clipe que não foi copiado e não existe em `p` sai (a linha fica
 * onde estava). `ids` e `media`: do id antigo para o novo.
 */
export function relinkClips(p: Project, clips: readonly Clip[], ids: ReadonlyMap<string, string>, media: ReadonlyMap<string, string>): Clip[] {
  const here = new Set(p.clips.map((c) => c.id));
  const to = (id: string) => ids.get(id) ?? (here.has(id) ? id : null);
  /** O vídeo em que a camada está presa: sem ele, vale outro clipe do mesmo arquivo. */
  const held = <T extends { videoId: string; solve: { mediaId: string } }>(g: T): T | undefined => {
    const mediaId = media.get(g.solve.mediaId) ?? g.solve.mediaId;
    const videoId = to(g.videoId);
    if (!videoId && !p.media.some((m) => m.id === mediaId)) return undefined;
    return { ...g, videoId: videoId ?? g.videoId, ...(mediaId !== g.solve.mediaId ? { solve: { ...g.solve, mediaId } } : {}) };
  };
  return clips.map((c) => {
    const q = { ...c, id: ids.get(c.id) ?? c.id } as Clip & Layer3DFields & { mediaId?: string };
    const put = <K extends keyof typeof q>(k: K, v: (typeof q)[K] | undefined) => {
      if (v === undefined) delete q[k];
      else q[k] = v;
    };
    if (q.mediaId) q.mediaId = media.get(q.mediaId) ?? q.mediaId;
    if (q.parentId) put('parentId', to(q.parentId) ?? undefined);
    if (q.matte) {
      const src = to(q.matte.clipId);
      put('matte', src ? { ...q.matte, clipId: src } : undefined);
    }
    if (q.pin) put('pin', held(q.pin));
    if (q.glue) put('glue', held(q.glue));
    // Uma frase virando a outra: a frase de antes colada junto, ou a que já está no projeto; sem ela, a frase entra sozinha.
    if (q.kind === 'title' && q.morph) {
      const from = to(q.morph.from);
      if (from) q.morph = { ...q.morph, from };
      else delete q.morph;
    }
    // Onda em círculo: as duas cenas coladas junto (sem uma delas, a operação tira a onda). Pontos que reagem: a onda colada.
    if (q.kind === 'shape' && q.wave) {
      const follow = q.wave.follow && to(q.wave.follow);
      q.wave = { ...q.wave, out: to(q.wave.out) ?? q.wave.out, in: to(q.wave.in) ?? q.wave.in };
      if (follow) q.wave.follow = follow;
      else delete q.wave.follow;
    }
    if (q.kind === 'shape' && q.shape.pattern?.react) {
      const at = to(q.shape.pattern.react.to);
      const { react, ...rest } = q.shape.pattern;
      q.shape = { ...q.shape, pattern: at ? { ...rest, react: { ...react, to: at } } : rest };
    }
    // O teclado segue o texto colado junto, ou o de antes, se ele estiver neste projeto.
    if (q.kind === 'shape' && q.shape.keyboard?.from) {
      const from = to(q.shape.keyboard.from);
      const { from: _f, ...rest } = q.shape.keyboard;
      q.shape = { ...q.shape, keyboard: from ? { ...rest, from } : rest };
    }
    // Uma conversa colada: cada pedaço dela com o id novo, e as fotos da Mídia deste projeto.
    const chat = c.kind === 'shape' ? c.group?.chat : undefined;
    if (q.kind === 'shape' && chat) {
      const parts: Record<string, string> = {};
      for (const [key, id] of Object.entries(chat.parts ?? {})) parts[key] = ids.get(id) ?? id;
      for (const [a, b] of ids) if (a.startsWith(`${c.id}_`) && b !== `${q.id}_${a.slice(c.id.length + 1)}`) parts[a.slice(c.id.length + 1)] ??= b;
      const pic = <T extends { photo?: string }>(x: T): T => (x.photo ? { ...x, photo: media.get(x.photo) ?? x.photo } : x);
      const { parts: _p, ...rest } = pic(chat);
      q.group = { ...q.group!, chat: { ...rest, messages: chat.messages.map(pic), ...(Object.keys(parts).length ? { parts } : {}) } };
    }
    if (q.kind === 'shape' && q.group?.clipBy) {
      const by = to(q.group.clipBy);
      const { clipBy: _b, ...rest } = q.group;
      q.group = by ? { ...rest, clipBy: by } : rest;
    }
    if (q.kind === 'shape' && (q.shape.linkA || q.shape.linkB)) {
      q.shape = { ...q.shape };
      for (const k of ['linkA', 'linkB'] as const) {
        const l = q.shape[k];
        const end = l && to(l.clipId);
        if (l && end) q.shape[k] = { ...l, clipId: end };
        else delete q.shape[k];
      }
    }
    return q;
  });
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

/** A cor principal de cada tipo de camada: a cor copiada de uma forma cola num título, e o contrário. */
const MAIN_COLOR: Partial<Record<Clip['kind'], string>> = { shape: 'shapeColor', title: 'textColor' };

/** A propriedade em que o valor copiado de `prop` entra no clipe `c` (a mesma, ou a cor principal dele). null: não serve. */
export function pasteProp(c: Clip, prop: string): string | null {
  if (propDef(prop)?.kinds.includes(c.kind)) return prop;
  return Object.values(MAIN_COLOR).includes(prop) ? (MAIN_COLOR[c.kind] ?? null) : null;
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
