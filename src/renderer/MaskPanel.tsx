// Seção Máscara do painel da tela Editar: a galeria de máscaras prontas (cada uma desenhada como fica), e, com a
// máscara posta, a forma, o inverter, os números com o losango (animáveis), as animações da máscara e o rastreio.
// Na prévia, a máscara do clipe escolhido aparece com alças para arrastar (Preview.tsx).

import { useEffect, useRef } from 'react';
import { type Clip, type Layer3DClip, in3D } from '../core/model';
import { type ClipMask, MASK_PROPS, MASK_TEMPLATES, type MaskGeom, type MaskTemplate, maskCoverage } from '../core/mask';
import { planeAspect } from '../core/operations';
import { propDef } from '../core/properties';
import { AnimationGallery } from './AnimationGallery';
import { PropRow } from './Inspector';
import { maskEdit, session, useMaskEdit } from './store';
import { run } from './ui';
import { TrackingBox } from './TrackingPanel';

const LABEL: Record<string, string> = { maskX: 'Posição X', maskY: 'Posição Y', maskW: 'Largura', maskH: 'Altura', maskRadius: 'Cantos', maskFeather: 'Borda suave' };

/** Desenha a máscara pronta num quadrinho: a camada (um degradê) recortada pela forma, e o resto escuro. */
function drawTemplate(cv: HTMLCanvasElement, tpl: MaskTemplate, aspect: number): void {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 72;
  const h = cv.clientHeight || 40;
  cv.width = Math.round(w * dpr);
  cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const W = cv.width;
  const H = cv.height;
  ctx.fillStyle = '#0f1216';
  ctx.fillRect(0, 0, W, H);
  // O plano da camada no meio do quadrinho, na proporção dela.
  const pw = Math.min(W * 0.92, H * 0.92 * aspect);
  const ph = pw / aspect;
  const ox = (W - pw) / 2;
  const oy = (H - ph) / 2;
  const v = { maskX: 0, maskY: 0, maskW: 60, maskH: 60, maskRadius: 0, maskFeather: 0, ...tpl.values(aspect) };
  const g: MaskGeom = {
    shape: tpl.shape,
    invert: tpl.invert === true,
    cx: v.maskX / 100,
    cy: v.maskY / 100,
    w: v.maskW / 100,
    h: v.maskH / 100,
    radius: v.maskRadius / 100,
    // A borda suave em pixels do quadrinho (a camada de verdade tem uns 1280 px).
    feather: (v.maskFeather * pw) / 1280,
  };
  const img = ctx.createImageData(Math.max(1, Math.round(pw)), Math.max(1, Math.round(ph)));
  const iw = img.width;
  const ih = img.height;
  for (let j = 0; j < ih; j++)
    for (let i = 0; i < iw; i++) {
      const a = maskCoverage(g, i + 0.5, j + 0.5, iw, ih);
      const m = g.invert ? 1 - a : a;
      const o = (j * iw + i) * 4;
      // Degradê azul (a camada) onde a máscara mostra; cinza bem escuro onde ela esconde.
      const r = 60 + (120 * i) / iw;
      img.data[o] = r * m + 30 * (1 - m);
      img.data[o + 1] = (150 + (60 * j) / ih) * m + 34 * (1 - m);
      img.data[o + 2] = 230 * m + 40 * (1 - m);
      img.data[o + 3] = 255;
    }
  ctx.putImageData(img, Math.round(ox), Math.round(oy));
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.strokeRect(Math.round(ox) + 0.5, Math.round(oy) + 0.5, iw - 1, ih - 1);
}

function TemplateTile({ tpl, aspect, onPick }: { tpl: MaskTemplate; aspect: number; onPick: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawTemplate(ref.current, tpl, aspect);
  }, [tpl, aspect]);
  return (
    <button className="anim-tile mask-tile" title={tpl.hint} onClick={onPick} data-testid={`mask-tpl-${tpl.id}`}>
      <canvas ref={ref} />
      <span>{tpl.label}</span>
    </button>
  );
}

export function MaskSection({ clip: c, time: t }: { clip: Clip; time: number }) {
  const mask = (c as { mask?: ClipMask }).mask;
  const aspect = Math.min(4, Math.max(0.25, planeAspect(session.view, c)));
  const editing = useMaskEdit() === c.id;
  const threeD = in3D(c);
  const pick = (tpl: MaskTemplate) => {
    // Recém-posta, a máscara já mostra as alças na prévia.
    if (run([{ op: 'setMask', clipId: c.id, template: tpl.id }], `Máscara: ${tpl.label}`) && !threeD) maskEdit.set(c.id);
  };
  const unsupported3d = threeD && (c.kind === 'title' || c.kind === 'shape');
  return (
    <div className="section" data-testid="mask-section">
      <h4>Máscara</h4>
      {!mask ? (
        <>
          <div className="anim-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
            {MASK_TEMPLATES.map((tpl) => (
              <TemplateTile key={tpl.id} tpl={tpl} aspect={aspect} onPick={() => pick(tpl)} />
            ))}
          </div>
          <p className="hint">Clique numa forma para recortar o clipe.</p>
        </>
      ) : (
        <>
          <div className="field">
            <label>Forma</label>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <button className={`btn small ${mask.shape === 'rect' ? 'on' : ''}`} onClick={() => run([{ op: 'setMask', clipId: c.id, shape: 'rect' }], 'Máscara: retângulo')} data-testid="mask-rect">
                Retângulo
              </button>
              <button className={`btn small ${mask.shape === 'ellipse' ? 'on' : ''}`} onClick={() => run([{ op: 'setMask', clipId: c.id, shape: 'ellipse' }], 'Máscara: círculo')} data-testid="mask-ellipse">
                Círculo
              </button>
              <button
                className={`btn small ${mask.invert ? 'on' : ''}`}
                aria-pressed={!!mask.invert}
                title="Mostra o que fica fora da forma e esconde o de dentro"
                onClick={() => run([{ op: 'setMask', clipId: c.id, invert: !mask.invert }], mask.invert ? 'Máscara normal' : 'Inverter a máscara')}
                data-testid="mask-invert"
              >
                Inverter
              </button>
              <button className="btn small danger" onClick={() => run([{ op: 'setMask', clipId: c.id, remove: true }], 'Tirar a máscara')} data-testid="mask-remove">
                Tirar
              </button>
            </div>
          </div>
          {MASK_PROPS.filter((k) => k !== 'maskRadius' || mask.shape === 'rect').map((k) => (
            <PropRow key={k} clip={c} def={propDef(k)!} time={t} label={LABEL[k]} testId={`mask-prop-${k}`} />
          ))}
          {!threeD && (
            <div className="field">
              <label>Na prévia</label>
              <button
                className={`btn small ${editing ? 'on' : ''}`}
                aria-pressed={editing}
                title="Liga as alças da máscara na prévia: arrastar dentro dela move a máscara (e não o clipe)"
                onClick={() => maskEdit.set(editing ? null : c.id)}
                data-testid="mask-edit"
              >
                {editing ? 'Mexendo na máscara' : 'Mexer na máscara'}
              </button>
            </div>
          )}
          {unsupported3d && <p className="hint">No 3D, a máscara só vale em vídeo e imagem.</p>}
          {c.kind === 'video' && !c.freeze && !threeD && <TrackingBox clip={c as Layer3DClip & { kind: 'video' }} time={t} />}
          <h4 style={{ margin: '12px 0 6px', fontSize: 12, color: 'var(--muted)' }}>ANIMAR A MÁSCARA</h4>
          <AnimationGallery clip={c} mask columns={4} />
        </>
      )}
    </div>
  );
}
