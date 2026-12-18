// Seção Máscara do painel da tela Editar: a galeria de máscaras prontas (cada uma desenhada como fica) e o desenho
// por pontos; com a máscara posta, a lista das máscaras da camada (até 4, cada uma somando, subtraindo ou cruzando
// com as de cima), a forma, o inverter, os números com o losango (animáveis), as animações da máscara e o rastreio.
// Na prévia, as máscaras do clipe escolhido aparecem com alças e pontos para arrastar (MaskOverlay.tsx), também numa
// camada 3D. E a seção do recorte por outra camada (track matte).

import { useEffect, useRef } from 'react';
import { type Clip, clipLabel, type Layer3DClip, in3D } from '../core/model';
import {
  type ClipMask,
  type ClipMatte,
  isMaskKind,
  MASK_KEYS,
  MASK_MODE_LABEL,
  MASK_MODES,
  MASK_TEMPLATES,
  type MaskGeom,
  type MaskKey,
  type MaskMode,
  type MaskShape,
  type MaskTemplate,
  maskCount,
  maskCoverage,
  maskItems,
  maskPathProp,
  maskPropsOf,
  MATTE_MODE_LABEL,
  MATTE_MODES,
  MAX_MASKS,
} from '../core/mask';
import { type Op, planeAspect } from '../core/operations';
import { clipLocalTime, keyframeAt, propDef } from '../core/properties';
import { KeyframeNav } from './KeyframeNav';
import { AnimationGallery } from './AnimationGallery';
import { PropRow } from './Inspector';
import { maskDraw, maskEdit, playback, session, useMaskDraw, useMaskEdit, useMaskIndex } from './store';
import { run } from './ui';
import { TrackingBox } from './TrackingPanel';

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

const SHAPE_LABEL: Record<MaskShape, string> = { rect: 'Retângulo', ellipse: 'Círculo', path: 'Pontos' };

/**
 * O ◆ da forma da máscara por pontos: liga a animação da forma (a forma de agora vira o 1º keyframe). Com ela ligada,
 * arrastar pontos na prévia grava a forma no instante da agulha, e a forma anda de um keyframe ao outro.
 */
function ShapeKeyRow({ clip: c, index, time: t }: { clip: Clip; index: number; time: number }) {
  const prop = maskPathProp(index);
  const ap = c.props[prop];
  const local = clipLocalTime(c, t);
  const here = keyframeAt(ap, local);
  const n = ap?.keyframes.length ?? 0;
  return (
    <div className="prop-row" data-testid="mask-shape-row">
      <label title="Anima a forma ponto por ponto: ponha o ◆ aqui, ande com a agulha e arraste os pontos na prévia (cada lugar vira um keyframe)">Animar a forma</label>
      <span className="hint" data-testid="mask-shape-count">
        {n ? `${n} keyframe${n > 1 ? 's' : ''}` : 'parada'}
      </span>
      <KeyframeNav clip={c} props={[prop]} time={t} label="Forma dos pontos" testId="mask-shape-kf">
        <button
          className={`kf-btn ${here ? 'has' : n ? 'animated' : ''}`}
          title={here ? 'Tirar o keyframe da forma neste tempo' : 'Keyframe da forma neste tempo (a forma de agora)'}
          data-testid="mask-shape-kf"
          onClick={() =>
            run(
              [here ? { op: 'removeKeyframe', clipId: c.id, prop, keyframeId: here.id } : { op: 'setKeyframe', clipId: c.id, prop, t: local, v: 0 }],
              here ? 'Tirar keyframe da forma' : 'Keyframe da forma',
            )
          }
        >
          <span className="dia" />
        </button>
      </KeyframeNav>
    </div>
  );
}
const KEY_LABEL: Record<MaskKey, string> = { X: 'Posição X', Y: 'Posição Y', W: 'Largura', H: 'Altura', Radius: 'Cantos', Feather: 'Borda suave' };

/** Começa a desenhar a máscara `index` por pontos na prévia (a agulha precisa estar em cima do clipe). */
function startDrawing(c: Clip, t: number, index: number, mode?: MaskMode): void {
  if (t < c.start || t >= c.start + c.duration) {
    playback.seek(Math.min(c.start + c.duration - 1 / 30, Math.max(c.start, t)));
  }
  maskEdit.set(c.id, Math.min(index, Math.max(0, maskCount(c) - 1)));
  maskDraw.set({ clipId: c.id, index, ...(mode ? { mode } : {}) });
}

export function MaskSection({ clip: c, time: t }: { clip: Clip; time: number }) {
  const mask = (c as { mask?: ClipMask }).mask;
  const items = maskItems(mask);
  const aspect = Math.min(4, Math.max(0.25, planeAspect(session.view, c)));
  const editing = useMaskEdit() === c.id;
  const drawing = useMaskDraw();
  const drawingHere = drawing?.clipId === c.id ? drawing : null;
  const sel = Math.min(useMaskIndex(), Math.max(0, items.length - 1));
  const it = items[sel];
  const threeD = in3D(c);
  const pick = (tpl: MaskTemplate) => {
    // Recém-posta, a máscara já mostra as alças na prévia.
    if (run([{ op: 'setMask', clipId: c.id, template: tpl.id }], `Máscara: ${tpl.label}`)) maskEdit.set(c.id, 0);
  };
  const setThis = (o: Partial<Extract<Op, { op: 'setMask' }>>, label: string) => run([{ op: 'setMask', clipId: c.id, index: sel, ...o }], label);
  const add = (shape: MaskShape) => {
    const index = items.length;
    if (shape === 'path') return startDrawing(c, t, index, 'add');
    if (run([{ op: 'setMask', clipId: c.id, index, shape, mode: 'add' }], `Máscara ${index + 1}`)) maskEdit.set(c.id, index);
  };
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
          <div className="row" style={{ marginTop: 6 }}>
            <button
              className={`btn small ${drawingHere ? 'on' : ''}`}
              title="Clique nos cantos da forma na prévia, um por um (Shift+clique: ponto em curva). Bom para a tela de uma TV, uma janela, um objeto torto."
              onClick={() => (drawingHere ? maskDraw.set(null) : startDrawing(c, t, 0))}
              data-testid="mask-draw-new"
            >
              {drawingHere ? 'Desenhando… (Esc cancela)' : 'Desenhar por pontos'}
            </button>
          </div>
          <p className="hint">Clique numa forma pronta, ou desenhe a sua ponto por ponto na prévia.</p>
        </>
      ) : (
        <>
          {items.length > 1 || items.length < MAX_MASKS ? (
            <div className="field">
              <label title="Uma camada pode ter até 4 máscaras: cada uma soma, subtrai ou cruza com as de cima">Máscaras</label>
              <div className="mask-list" data-testid="mask-list">
                {items.map((m, i) => (
                  <button
                    key={i}
                    className={`btn small ${i === sel ? 'on' : ''}`}
                    aria-pressed={i === sel}
                    title={i === 0 ? 'A 1ª máscara (a base)' : `${MASK_MODE_LABEL[m.mode ?? 'add']} com as de cima`}
                    onClick={() => (editing ? maskEdit.set(c.id, i) : maskEdit.setIndex(i))}
                    data-testid={`mask-item-${i}`}
                  >
                    {i + 1} · {SHAPE_LABEL[m.shape]}
                    {i > 0 && <small> {MASK_MODE_LABEL[m.mode ?? 'add'].toLowerCase()}</small>}
                  </button>
                ))}
                {items.length < MAX_MASKS && (
                  <>
                    <button className="btn small" title="Mais uma máscara: um retângulo que soma com as de cima" onClick={() => add('rect')} data-testid="mask-add-rect">
                      + Retângulo
                    </button>
                    <button className="btn small" title="Mais uma máscara: um círculo que soma com as de cima" onClick={() => add('ellipse')} data-testid="mask-add-ellipse">
                      + Círculo
                    </button>
                    <button className="btn small" title="Mais uma máscara desenhada ponto por ponto na prévia" onClick={() => add('path')} data-testid="mask-add-path">
                      + Pontos
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : null}
          {it && (
            <>
              <div className="field">
                <label>Forma</label>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <button className={`btn small ${it.shape === 'rect' ? 'on' : ''}`} onClick={() => setThis({ shape: 'rect' }, 'Máscara: retângulo')} data-testid="mask-rect">
                    Retângulo
                  </button>
                  <button className={`btn small ${it.shape === 'ellipse' ? 'on' : ''}`} onClick={() => setThis({ shape: 'ellipse' }, 'Máscara: círculo')} data-testid="mask-ellipse">
                    Círculo
                  </button>
                  <button
                    className={`btn small ${it.shape === 'path' ? 'on' : ''}`}
                    title="Vira uma máscara por pontos (a forma de agora vira os pontos): arraste cada ponto na prévia"
                    onClick={() => {
                      if (it.shape !== 'path' && setThis({ shape: 'path' }, 'Máscara por pontos')) maskEdit.set(c.id, sel);
                    }}
                    data-testid="mask-path"
                  >
                    Pontos
                  </button>
                  <button
                    className={`btn small ${it.invert ? 'on' : ''}`}
                    aria-pressed={!!it.invert}
                    title="Mostra o que fica fora da forma e esconde o de dentro"
                    onClick={() => setThis({ invert: !it.invert }, it.invert ? 'Máscara normal' : 'Inverter a máscara')}
                    data-testid="mask-invert"
                  >
                    Inverter
                  </button>
                  <button
                    className="btn small danger"
                    title={items.length > 1 ? `Tira a máscara ${sel + 1} (as outras ficam)` : 'Tira a máscara'}
                    onClick={() => run([items.length > 1 ? { op: 'setMask', clipId: c.id, index: sel, remove: true } : { op: 'setMask', clipId: c.id, remove: true }], 'Tirar a máscara')}
                    data-testid="mask-remove"
                  >
                    Tirar
                  </button>
                </div>
              </div>
              {sel > 0 && (
                <div className="field">
                  <label title="Como esta máscara entra nas de cima">Com as de cima</label>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    {MASK_MODES.map((m) => (
                      <button
                        key={m}
                        className={`btn small ${(it.mode ?? 'add') === m ? 'on' : ''}`}
                        title={m === 'add' ? 'Mostra também o que esta forma cobre' : m === 'subtract' ? 'Esconde o que esta forma cobre (um furo)' : 'Mostra só onde esta forma e as de cima cobrem'}
                        onClick={() => setThis({ mode: m }, `Máscara ${sel + 1}: ${MASK_MODE_LABEL[m].toLowerCase()}`)}
                        data-testid={`mask-mode-${m}`}
                      >
                        {MASK_MODE_LABEL[m]}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {it.shape === 'path' && (
                <div className="field">
                  <label>Pontos</label>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <button
                      className={`btn small ${drawingHere?.index === sel ? 'on' : ''}`}
                      title="Apaga os pontos desta máscara e desenha de novo na prévia"
                      onClick={() => (drawingHere ? maskDraw.set(null) : startDrawing(c, t, sel))}
                      data-testid="mask-redraw"
                    >
                      {drawingHere?.index === sel ? 'Desenhando… (Esc cancela)' : 'Desenhar de novo'}
                    </button>
                    <span className="hint">{it.points?.length ?? 0} pontos</span>
                  </div>
                </div>
              )}
              {it.shape === 'path' && <ShapeKeyRow clip={c} index={sel} time={t} />}
              {maskPropsOf(sel)
                .filter((name, j) => MASK_KEYS[j] !== 'Radius' || it.shape !== 'ellipse')
                .map((name, j) => {
                  const key = MASK_KEYS[maskPropsOf(sel).indexOf(name)];
                  return <PropRow key={name} clip={c} def={propDef(name)!} time={t} label={key === 'Radius' && it.shape === 'path' ? 'Cantos (arredonda)' : KEY_LABEL[key]} testId={`mask-prop-${name}`} />;
                })}
              <div className="field">
                <label>Na prévia</label>
                <button
                  className={`btn small ${editing ? 'on' : ''}`}
                  aria-pressed={editing}
                  title={
                    it.shape === 'path'
                      ? 'Liga os pontos na prévia: arraste um ponto; dois cliques no ponto: curva ou canto; botão direito: apagar; dois cliques na linha: ponto novo; arrastar dentro move a máscara'
                      : 'Liga as alças da máscara na prévia: arrastar dentro dela move a máscara (e não o clipe)'
                  }
                  onClick={() => maskEdit.set(editing ? null : c.id, sel)}
                  data-testid="mask-edit"
                >
                  {editing ? 'Mexendo na máscara' : 'Mexer na máscara'}
                </button>
              </div>
              {editing && it.shape === 'path' && (
                <p className="hint" data-testid="mask-points-hint">
                  {c.props[maskPathProp(sel)]?.keyframes.length
                    ? 'Ande com a agulha e arraste os pontos: vira keyframe da forma.'
                    : 'Arraste os pontos na prévia. Shift+clique escolhe vários.'}
                </p>
              )}
            </>
          )}
          {sel === 0 && c.kind === 'video' && !c.freeze && !threeD && <TrackingBox clip={c as Layer3DClip & { kind: 'video' }} time={t} />}
          {sel === 0 && (
            <>
              <h4 style={{ margin: '12px 0 6px', fontSize: 12, color: 'var(--muted)' }}>ANIMAR A MÁSCARA</h4>
              <AnimationGallery clip={c} mask columns={4} />
            </>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Recorte por outra camada (track matte): esta camada aparece só onde a outra tem imagem (Alfa) ou é clara (Luz). A
 * outra some da imagem e vira o molde. Numa camada que é molde de outra, diz de quem e leva até ela.
 */
export function MatteSection({ clip: c }: { clip: Clip }) {
  const view = session.view;
  const matte = (c as { matte?: ClipMatte }).matte;
  const users = view.clips.filter((x) => (x as { matte?: ClipMatte }).matte?.clipId === c.id);
  if (users.length) {
    return (
      <div className="section" data-testid="matte-section">
        <h4>Recorte por outra camada</h4>
        <p className="hint" data-testid="matte-source-note">
          Esta camada é o molde de {users.map((u) => `“${clipLabel(u) || u.id}”`).join(', ')}: ela não aparece sozinha, só recorta. Mexa nela (posição, máscara, 3D) para mudar o
          recorte.
        </p>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {users.map((u) => (
            <button key={u.id} className="btn small" onClick={() => session.setSelection({ clipIds: [u.id] })} data-testid={`matte-goto-${u.id}`}>
              Ver “{(clipLabel(u) || u.id).slice(0, 24)}”
            </button>
          ))}
        </div>
      </div>
    );
  }
  const candidates = view.clips.filter((x) => x.id !== c.id && isMaskKind(x.kind) && !(x as { matte?: ClipMatte }).matte);
  const set = (o: Partial<Extract<Op, { op: 'setMatte' }>>, label: string) => run([{ op: 'setMatte', clipId: c.id, ...o }], label);
  return (
    <div className="section" data-testid="matte-section">
      <h4 title="Como o Track Matte do After Effects: esta camada aparece só dentro da outra">Recorte por outra camada</h4>
      <div className="field">
        <label title="A camada que serve de molde (ela some da imagem)">Molde</label>
        <select
          className="input"
          value={matte?.clipId ?? ''}
          onChange={(e) => (e.target.value ? set({ source: e.target.value }, 'Recorte por outra camada') : set({ remove: true }, 'Tirar o recorte'))}
          data-testid="matte-source"
        >
          <option value="">Nenhum</option>
          {candidates.map((x) => (
            <option key={x.id} value={x.id}>
              {KIND_LABEL[x.kind] ?? x.kind}: {(clipLabel(x) || x.id).slice(0, 40)}
            </option>
          ))}
        </select>
      </div>
      {matte && (
        <div className="field">
          <label>Mostrar</label>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {MATTE_MODES.map((m) => (
              <button
                key={m}
                className={`btn small ${matte.mode === m ? 'on' : ''}`}
                title={m === 'alpha' ? 'Onde o molde tem imagem (o formato dele)' : 'Onde o molde é claro (branco mostra, preto esconde)'}
                onClick={() => set({ mode: m }, `Recorte por ${MATTE_MODE_LABEL[m].toLowerCase()}`)}
                data-testid={`matte-mode-${m}`}
              >
                {MATTE_MODE_LABEL[m]}
              </button>
            ))}
            <button
              className={`btn small ${matte.invert ? 'on' : ''}`}
              aria-pressed={!!matte.invert}
              title="Mostra o contrário: onde o molde não cobre"
              onClick={() => set({ invert: !matte.invert }, matte.invert ? 'Recorte normal' : 'Inverter o recorte')}
              data-testid="matte-invert"
            >
              Inverter
            </button>
          </div>
        </div>
      )}
      <p className="hint">
        {matte
          ? 'A camada molde some da imagem e só recorta esta. Para mudar o formato, escolha o molde e mexa nele (uma máscara por pontos nele, por exemplo).'
          : 'Escolha uma camada para esta aparecer só dentro dela (ex.: um vídeo só dentro da tela de uma TV desenhada por pontos numa forma).'}
      </p>
    </div>
  );
}

const KIND_LABEL: Partial<Record<Clip['kind'], string>> = { video: 'Vídeo', title: 'Título', image: 'Imagem', shape: 'Forma' };
