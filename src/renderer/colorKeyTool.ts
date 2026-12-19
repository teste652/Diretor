// Ferramenta da IA inspect_color_key: mostra a escolha por cor de um brilho (Ver máscara) num instante, com o tamanho
// dela, e lê a cor de verdade em pontos do quadro (o conta-gotas da IA). Trabalha numa cópia: o projeto não muda.

import { colorKeyErrors, mergeColorKey, normalizeColorKey, rgbHex } from '../core/colorKey';
import { effectPreset, shineOf } from '../core/effects';
import { canHaveColorKey, canHaveVideoFx, type Clip, findClip, type Project } from '../core/model';
import { applyOps, OpValidationError } from '../core/operations';
import { clipShineOf, colorKeyViewId, type KeyView } from '../core/render';
import type { ColorKeyInput } from '../shared/visualReference';
import { renderProjectFrames } from './visualReference';

const SIDE = 720;
const PANEL = 560;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** O brilho que vale no instante (o de dentro de um clipe ou um bloco). */
function shineAt(p: Project, t: number): Clip | undefined {
  return p.clips.find(
    (c) =>
      t >= c.start - 1e-6 && t < c.start + c.duration - 1e-6 && ((c.kind === 'effect' && effectPreset(c.effect.preset)?.type === 'shine') || !!clipShineOf(c)),
  );
}

/** A cópia com a escolha pedida no brilho do alvo (ou com um brilho novo só para ver). */
function withKey(p: Project, c: Clip, key: Record<string, unknown>): Project {
  if (c.kind === 'effect') {
    const cur = c.effect.shine?.key;
    return applyOps(p, [{ op: 'updateClip', clipId: c.id, set: { effect: { shine: { area: 'key', key: cur ? mergeColorKey(cur, key) : key } } } }]).project;
  }
  const cur = clipShineOf(c);
  if (cur)
    return applyOps(p, [{ op: 'updateClip', clipId: c.id, set: { videoFx: { shine: { area: 'key', key: cur.key ? mergeColorKey(cur.key, key) : key } } } }])
      .project;
  return applyOps(p, [{ op: 'addShine', clipId: c.id, key }]).project;
}

export async function inspectColorKey(project: Project, input: ColorKeyInput, signal: AbortSignal): Promise<unknown> {
  const t = input.time;
  const target = input.clipId !== undefined ? findClip(project, input.clipId) : shineAt(project, t);
  if (!target)
    return input.clipId !== undefined
      ? { error: 'not_found', message: `Clipe "${input.clipId}" não existe.` }
      : { error: 'invalid_param', message: 'Nenhum brilho neste instante: passe clipId (o vídeo, imagem ou forma) e, para testar, key.' };
  const isBlock = target.kind === 'effect';
  if (isBlock ? effectPreset(target.effect.preset)?.type !== 'shine' : !canHaveVideoFx(target))
    return { error: 'invalid_param', message: 'clipId: um vídeo, imagem ou forma, ou um bloco de brilho da faixa Efeitos.' };
  if (!(t >= target.start - 1e-6 && t < target.start + target.duration - 1e-6))
    return { error: 'out_of_range', message: `O clipe aparece de ${r1(target.start)} a ${r1(target.start + target.duration)} s: escolha um instante dentro.` };
  // Sem brilho (ou com of: 'clip'), num vídeo ou imagem: o Selecionar por cor do próprio clipe (o mesmo conta-gotas).
  if (input.of === 'clip' && (isBlock || !canHaveColorKey(target)))
    return { error: 'invalid_param', message: 'of: "clip" só vale para vídeo ou imagem (o Selecionar por cor do clipe).' };
  const clipKey = !isBlock && canHaveColorKey(target) && (input.of === 'clip' || (input.of !== 'shine' && !clipShineOf(target)));
  let p = project;
  if (input.key) {
    const { invert: _inv, ...rest } = input.key;
    const errs = colorKeyErrors(rest, 'key', true);
    if (errs.length) return { error: 'invalid_param', message: errs.join(' ') };
    try {
      p = clipKey ? applyOps(project, [{ op: 'updateClip', clipId: target.id, set: { colorKey: input.key } }]).project : withKey(project, target, input.key);
    } catch (e) {
      if (e instanceof OpValidationError) return { error: 'invalid_param', message: e.message };
      throw e;
    }
  }
  const c = findClip(p, target.id)!;
  const shine = c.kind === 'effect' ? shineOf(c.effect) : clipShineOf(c);
  const own = clipKey && (c.kind === 'video' || c.kind === 'image') ? (c.colorKey ?? null) : null;
  const key = own ?? shine?.key ?? null;
  if (!shine && !own) return { error: 'invalid_param', message: 'Este clipe não tem brilho nem Selecionar por cor: passe key para testar uma escolha por cor nele.' };
  const viewId = own ? colorKeyViewId(c.id) : c.id;
  const plainView: KeyView = { id: viewId, mode: 'plain' };
  const maskView: KeyView = { id: viewId, mode: 'mask' };
  const plain = await renderProjectFrames(p, [t], signal, [], SIDE, { keyView: plainView });
  const mask = await renderProjectFrames(p, [t], signal, [], SIDE, { keyView: maskView });
  const a = plain.frames[0];
  const b = mask.frames[0];
  // As cores de verdade nos pontos pedidos (média de 3×3 pixels, sem a faixa de luz).
  const pctx = a.getContext('2d', { willReadFrequently: true })!;
  const picks = (input.pick ?? []).map(({ x, y }) => {
    const px = Math.min(a.width - 2, Math.max(1, Math.round((x / 100) * a.width)));
    const py = Math.min(a.height - 2, Math.max(1, Math.round((y / 100) * a.height)));
    const d = pctx.getImageData(px - 1, py - 1, 3, 3).data;
    let r = 0;
    let g = 0;
    let bl = 0;
    for (let i = 0; i < 36; i += 4) ((r += d[i]), (g += d[i + 1]), (bl += d[i + 2]));
    return { x, y, color: rgbHex(r / 9, g / 9, bl / 9) };
  });
  // Folha: o quadro sem a faixa e o Ver máscara lado a lado.
  const s = PANEL / Math.max(a.width, a.height);
  const w = Math.round(a.width * s);
  const h = Math.round(a.height * s);
  const sheet = document.createElement('canvas');
  sheet.width = w * 2 + 24;
  sheet.height = h + 32;
  const ctx = sheet.getContext('2d')!;
  ctx.fillStyle = '#22262c';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.fillStyle = '#e8edf3';
  ctx.font = '13px sans-serif';
  ctx.fillText(`Quadro em ${r1(t)} s (sem a luz)`, 8, 17);
  ctx.fillText('Ver máscara: a área fica, o resto escurece', w + 16, 17);
  ctx.drawImage(a, 8, 24, w, h);
  ctx.drawImage(b, w + 16, 24, w, h);
  ctx.strokeStyle = '#ffd54a';
  ctx.lineWidth = 2;
  for (const pk of picks) {
    ctx.beginPath();
    ctx.arc(8 + (pk.x / 100) * w, 24 + (pk.y / 100) * h, 6, 0, Math.PI * 2);
    ctx.stroke();
  }
  const st = maskView.stats;
  const used = key ?? (input.key ? normalizeColorKey(input.key) : null);
  return {
    clipId: c.id,
    time: t,
    ...(own ? { use: 'colorKey (Selecionar por cor do clipe)' } : { use: 'brilho', area: shine!.area }),
    ...(used ? { key: used } : {}),
    coverage: st ? `${r1(st.fraction * 100)}% do quadro` : 'sem área',
    ...(st?.box ? { box: { x: r1(st.box.x * 100), y: r1(st.box.y * 100), w: r1(st.box.w * 100), h: r1(st.box.h * 100), unit: '% do quadro' } } : {}),
    ...(picks.length ? { picks } : {}),
    ...(plain.mediaErrors?.length ? { mediaErrors: plain.mediaErrors } : {}),
    hint: 'À direita, o que fica claro é onde a luz passa. Pegou o fundo junto: diminua tolerance ou tire a cor dele de colors. Faltou um pedaço: ponha a cor dele em colors (leia com pick) ou aumente tolerance. Buracos: fillHoles true; pontinhos soltos: minArea maior.',
    png: sheet.toDataURL('image/png').slice('data:image/png;base64,'.length),
  };
}
