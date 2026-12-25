// Seção Máscara do painel da tela Editar: a galeria de máscaras prontas (cada uma desenhada como fica) e o desenho
// por pontos; com a máscara posta, a lista das máscaras da camada (até 4, cada uma somando, subtraindo ou cruzando
// com as de cima), a forma, o inverter, os números com o losango (animáveis), as animações da máscara e o rastreio.
// Na prévia, as máscaras do clipe escolhido aparecem com alças e pontos para arrastar (MaskOverlay.tsx), também numa
// camada 3D. E a seção do recorte por outra camada (track matte).

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { groupMembers, groupOf, isGroup } from '../core/attach';
import { cutouts, useCutouts } from './cutouts';
import { EdgeBrushBox, EdgeCheckBox, EdgeFollowBox } from './EdgeTools';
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
  MAX_MASKS,
  canHavePerson,
  hasPerson,
  isPersonMatte,
  TRACK_MATTE_MODES,
} from '../core/mask';
import { type Op, planeAspect } from '../core/operations';
import { clipLocalTime, evalClipProp, keyframeAt, propDef } from '../core/properties';
import { CutoutBrushBox } from './CutoutBrush';
import { type CutoutTune, TUNE_FILL_MAX } from '../core/cutoutTune';
import { keyView } from './keyView';
import { Slider } from './ShinePanel';
import { KeyframeNav } from './KeyframeNav';
import { AnimationGallery } from './AnimationGallery';
import { PropRow } from './Inspector';
import { maskDraw, maskEdit, playback, session, useMaskDraw, useMaskEdit, useMaskIndex } from './store';
import { run } from './ui';
import { ShapeFollowBox, TrackingBox } from './TrackingPanel';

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

/**
 * Começa a desenhar a máscara `index` por pontos na prévia (a agulha precisa estar em cima do clipe). `person`: a nova
 * é o recorte da pessoa.
 */
function startDrawing(c: Clip, t: number, index: number, mode?: MaskMode, person?: boolean, retouch?: MaskMode): void {
  if (t < c.start || t >= c.start + c.duration) {
    playback.seek(Math.min(c.start + c.duration - 1 / 30, Math.max(c.start, t)));
  }
  maskEdit.set(c.id, Math.min(index, Math.max(0, maskCount(c) - 1)));
  maskDraw.set({ clipId: c.id, index, ...(mode ? { mode } : {}), ...(person ? { person: true } : {}), ...(retouch ? { retouch } : {}) });
}

/** Escolhe o vídeo (ou a imagem) e começa a contornar a pessoa nele, como uma máscara por pontos nova. */
export function startPersonDrawing(src: Clip, t: number): void {
  session.setSelection({ clipIds: [src.id] });
  const n = maskCount(src);
  startDrawing(src, t, n, n ? 'add' : undefined, true);
}

/** Começa um retoque do recorte automático: um contorno que soma, tira ou cerca o que a IA achou. */
function startRetouch(src: Clip, t: number, retouch: MaskMode): void {
  session.setSelection({ clipIds: [src.id] });
  const n = maskCount(src);
  startDrawing(src, t, n, n ? 'add' : undefined, true, retouch);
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
  const person = canHavePerson(c.kind);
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
              {drawingHere && !drawingHere.person ? 'Desenhando… (Esc cancela)' : 'Desenhar por pontos'}
            </button>
            {person && (
              <button
                className={`btn small ${drawingHere?.person ? 'on' : ''}`}
                title="Contorne a pessoa clicando em volta dela na prévia. Ela não some: um texto com “Atrás da pessoa” passa por trás dela."
                onClick={() => (drawingHere ? maskDraw.set(null) : startDrawing(c, t, 0, undefined, true))}
                data-testid="mask-person-new"
              >
                {drawingHere?.person ? 'Contornando… (Esc cancela)' : 'Recortar pessoa'}
              </button>
            )}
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
                    title={
                      m.person
                        ? 'O recorte da pessoa: não esconde nada do vídeo; o texto com “Atrás da pessoa” passa por trás dela'
                        : i === 0
                          ? 'A 1ª máscara (a base)'
                          : `${MASK_MODE_LABEL[m.mode ?? 'add']} com as de cima`
                    }
                    onClick={() => (editing ? maskEdit.set(c.id, i) : maskEdit.setIndex(i))}
                    data-testid={`mask-item-${i}`}
                  >
                    {i + 1} · {m.retouch ? RETOUCH_NAME[m.retouch] : m.person ? 'Pessoa' : SHAPE_LABEL[m.shape]}
                    {i > 0 && !m.person && <small> {MASK_MODE_LABEL[m.mode ?? 'add'].toLowerCase()}</small>}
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
                    {person && (
                      <button
                        className="btn small"
                        title="Contorne a pessoa na prévia (ela não some): o texto com “Atrás da pessoa” passa por trás dela"
                        onClick={() => startDrawing(c, t, items.length, 'add', true)}
                        data-testid="mask-add-person"
                      >
                        + Pessoa
                      </button>
                    )}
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
                  {!it.person && (
                    <button
                      className={`btn small ${it.invert ? 'on' : ''}`}
                      aria-pressed={!!it.invert}
                      title="Mostra o que fica fora da forma e esconde o de dentro"
                      onClick={() => setThis({ invert: !it.invert }, it.invert ? 'Máscara normal' : 'Inverter a máscara')}
                      data-testid="mask-invert"
                    >
                      Inverter
                    </button>
                  )}
                  {person && !it.retouch && (
                    <button
                      className={`btn small ${it.person ? 'on' : ''}`}
                      aria-pressed={!!it.person}
                      title={
                        it.person
                          ? 'Volta a ser uma máscara comum (recorta o vídeo)'
                          : 'Esta máscara marca a pessoa: o vídeo fica inteiro, e o texto com “Atrás da pessoa” passa por trás dela'
                      }
                      onClick={() => setThis({ person: !it.person }, it.person ? 'Máscara comum' : 'Recorte da pessoa')}
                      data-testid="mask-person"
                    >
                      Pessoa
                    </button>
                  )}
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
              {!it.retouch && items.slice(0, sel).some((x) => !!x.person === !!it.person && !x.retouch) && (
                <div className="field">
                  <label title={it.person ? 'Como esta entra no recorte da pessoa de cima' : 'Como esta máscara entra nas de cima'}>Com as de cima</label>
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
                      {drawingHere?.index === sel ? 'Desenhando… (Esc cancela)' : it.person ? 'Contornar de novo' : 'Desenhar de novo'}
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
              {it.person && !it.retouch && sel === items.findIndex((x) => x.person && !x.retouch) && (
                <div data-testid="person-edge-feather">
                  <PropRow clip={c} def={propDef('personEdgeFeather')!} time={t} label="Degradê atrás" testId="person-edge-feather-value" />
                  <p className="hint" title="Os números da borda são px do vídeo final, com qualquer zoom no vídeo: 1 a 2 px tiram o serrilhado sem halo.">
                    Só a letra atrás perde opacidade. Em px do vídeo final.
                  </p>
                  {it.shape === 'path' && (
                    <details data-testid="person-edge-regions">
                      <summary>Ajustar encontro com a letra</summary>
                      <p
                        className="hint"
                        data-testid="person-edge-regions-hint"
                        title="Em px do vídeo final. Contorno geral anda a borda inteira. Lado esquerdo, Lado direito e Topo esticam a forma inteira: puxam com força cheia na beirada daquele lado e caem em linha reta até zero no lado oposto da caixa da forma. Para corrigir só um trecho (o alto do Y), use o Pincel da borda."
                      >
                        + esconde mais da letra, − aproxima do cabelo. Lados e Topo esticam a forma inteira.
                      </p>
                      <PropRow clip={c} def={propDef('personEdgeOffset')!} time={t} label="Contorno geral" testId="person-edge-offset" />
                      <PropRow clip={c} def={propDef('personEdgeLeft')!} time={t} label="Lado esquerdo" testId="person-edge-left" />
                      <PropRow clip={c} def={propDef('personEdgeTop')!} time={t} label="Topo" testId="person-edge-top" />
                      <PropRow clip={c} def={propDef('personEdgeRight')!} time={t} label="Lado direito" testId="person-edge-right" />
                    </details>
                  )}
                </div>
              )}
              {it.shape === 'path' && !threeD && (
                <>
                  {c.kind === 'video' && !c.freeze && <ShapeFollowBox clip={c} index={sel} time={t} />}
                  <EdgeBrushBox clip={c} index={sel} time={t} />
                  <EdgeFollowBox clip={c} index={sel} time={t} />
                </>
              )}
              {it.person && <PersonUsers clip={c} />}
            </>
          )}
          {sel === 0 && it?.shape !== 'path' && c.kind === 'video' && !c.freeze && !threeD && <TrackingBox clip={c as Layer3DClip & { kind: 'video' }} time={t} />}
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
  // Atrás da pessoa usa o mesmo recorte: a seção dele cuida (e o vídeo da pessoa não é molde).
  if (isPersonMatte(matte)) return null;
  const users = view.clips.filter((x) => (x as { matte?: ClipMatte }).matte?.clipId === c.id && !isPersonMatte((x as { matte?: ClipMatte }).matte));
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
  // Um grupo inteiro também serve de molde; não o grupo em que a camada está, nem uma camada de dentro deste grupo.
  const inside = new Set(isGroup(c) ? groupMembers(view, c.id).map((m) => m.id) : []);
  const around = new Set<string>();
  for (let g = groupOf(view, c); g && !around.has(g.id); g = groupOf(view, g)) around.add(g.id);
  const candidates = view.clips.filter((x) => x.id !== c.id && isMaskKind(x.kind) && !(x as { matte?: ClipMatte }).matte && !inside.has(x.id) && !around.has(x.id));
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
              {isGroup(x) ? 'Grupo' : (KIND_LABEL[x.kind] ?? x.kind)}: {(clipLabel(x) || x.id).slice(0, 40)}
            </option>
          ))}
        </select>
      </div>
      {matte && (
        <div className="field">
          <label>Mostrar</label>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {TRACK_MATTE_MODES.map((m) => (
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

const nameOf = (x: Clip) => (clipLabel(x) || x.id).slice(0, 24);

/** No recorte da pessoa: quem fica atrás dela (e leva até lá). */
function PersonUsers({ clip: c }: { clip: Clip }) {
  const users = session.view.clips.filter((x) => {
    const m = (x as { matte?: ClipMatte }).matte;
    return isPersonMatte(m) && m!.clipId === c.id;
  });
  if (!users.length)
    return (
      <p className="hint" data-testid="person-users" title="Escolha o título (ou a imagem, a forma) e ligue “Atrás da pessoa” nele">
        Ninguém atrás da pessoa ainda.
      </p>
    );
  return (
    <div className="field" data-testid="person-users">
      <label title="Estas camadas passam por trás da pessoa">Atrás dela</label>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {users.map((u) => (
          <button key={u.id} className="btn small" onClick={() => session.setSelection({ clipIds: [u.id] })} data-testid={`person-goto-${u.id}`}>
            {nameOf(u)}
          </button>
        ))}
      </div>
    </div>
  );
}

const cutoutOps = (c: Clip, on: boolean): Op[] => [{ op: 'updateClip', clipId: c.id, set: { cutout: on } }];

const RETOUCH: { mode: MaskMode; label: string; tip: string }[] = [
  { mode: 'add', label: '+ Pôr', tip: 'Contorne na prévia o que a IA deixou de fora (a mão, um objeto na mão)' },
  { mode: 'subtract', label: '− Tirar', tip: 'Contorne na prévia o que a IA pegou a mais (uma sombra)' },
  { mode: 'intersect', label: 'Cercar', tip: 'Faça uma cerca folgada em volta da pessoa certa: fora dela, ninguém conta' },
];
const RETOUCH_NAME: Record<MaskMode, string> = { add: 'É pessoa', subtract: 'Não é pessoa', intersect: 'Cerca' };

/** Como a IA olha o vídeo e como a borda é tratada (src/core/cutoutTune.ts). */
function TuneControls({ clip: c }: { clip: Clip & { kind: 'video' } }) {
  const id = `${c.id}#recorte`;
  const kv = useSyncExternalStore(keyView.subscribe, keyView.get);
  const [picking, setPicking] = useState<'hair' | 'skip' | null>(null);
  useEffect(() => () => keyView.release(id), [id]);
  const tune = c.cutoutTune ?? {};
  const set = (change: { [K in keyof CutoutTune]?: CutoutTune[K] | null }, label: string) => run([{ op: 'updateClip', clipId: c.id, set: { cutoutTune: change } }], label);
  const slider = (key: 'light' | 'firm' | 'trim' | 'fill', label: string, help: string, max: number, unit: string, step = 1) => (
    <Slider label={label} help={help} value={tune[key] ?? 0} min={0} max={max} step={step} unit={unit} onCommit={(v) => set({ [key]: v }, label)} onReset={() => set({ [key]: null }, label)} testId={`cutout-${key}`} />
  );
  const color = (key: 'hair' | 'skip', label: string, help: string) => {
    const cur = tune[key];
    const on = kv.picking?.id === id && picking === key;
    return (
      <>
        <div className="field">
          <label title={help}>{label}</label>
          <div className="shine-colors">
            {cur && (
              <span className="shine-swatch" style={{ background: cur.color }} title={cur.color}>
                <button aria-label={`Tirar ${label}`} onClick={() => set({ [key]: null }, `Tirar ${label.toLowerCase()}`)} data-testid={`cutout-${key}-remove`}>
                  ×
                </button>
              </span>
            )}
            <button
              className={`btn small ${on ? 'on' : ''}`}
              title="Conta-gotas: clique aqui e depois na cor, na prévia. Esc cancela."
              onClick={() => {
                if (on) return keyView.cancelPick();
                setPicking(key);
                keyView.startPick(id, (hex) => set({ [key]: { color: hex, tol: cur?.tol ?? 25 } }, label));
              }}
              data-testid={`cutout-${key}-pick`}
            >
              {on ? 'Clique na prévia…' : cur ? 'Trocar' : 'Escolher'}
            </button>
          </div>
        </div>
        {cur && <Slider label="Tolerância" help="Quanto a cor pode mudar e ainda contar." value={cur.tol} min={1} max={100} onCommit={(v) => set({ [key]: { color: cur.color, tol: Math.round(v) } }, 'Tolerância da cor')} testId={`cutout-${key}-tol`} />}
      </>
    );
  };
  return (
    <>
      <div className="field">
        <label title="A IA olha só o pedaço que aparece, no tamanho do vídeo final, indo e voltando no tempo. O cabelo sai fio a fio, mesmo com muito zoom. Demora mais para preparar (uma vez só).">Capricho</label>
        <button className={`btn small ${tune.fine ? 'on' : ''}`} aria-pressed={!!tune.fine} onClick={() => set({ fine: !tune.fine }, tune.fine ? 'Recorte normal' : 'Recorte no capricho')} data-testid="cutout-fine">
          {tune.fine ? 'Ligado' : 'Desligado'}
        </button>
      </div>
      {slider('firm', 'Borda firme', 'Tira o meio-termo transparente da borda. Use quando a letra aparece por cima do cabelo.', 100, '%')}
      {slider('trim', 'Tirar franja', 'Tira o véu meio transparente em volta do cabelo solto: a letra chega mais perto do cabelo. Use quando a letra some antes de encostar nele.', 100, '%')}
      {slider('fill', 'Fechar vãos', 'Fecha buracos pequenos no meio do cabelo (px do vídeo final).', TUNE_FILL_MAX, 'px', 0.5)}
      <details open={!!(tune.light || tune.hair || tune.skip) || undefined}>
        <summary>Cena escura e cor da borda</summary>
        {slider('light', 'Clarear só para a IA', 'Para cena escura: a IA vê o vídeo mais claro e acha melhor a pessoa. O vídeo final não muda.', 100, '%')}
        {color('hair', 'Cor do cabelo', 'Perto da borda, esta cor conta como pessoa: segura os fios que a IA quase não viu.')}
        {color('skip', 'Cor do fundo', 'Perto da borda, esta cor não conta como pessoa: tira a franja da parede ou das folhas.')}
      </details>
    </>
  );
}

/** O recorte automático do vídeo da pessoa: como ele está, a borda e os retoques. */
function CutoutBox({ clip: c, time: t }: { clip: Clip & { kind: 'video' }; time: number }) {
  useCutouts();
  const drawing = useMaskDraw();
  const st = cutouts.state(session.view, c);
  const items = maskItems(c.mask);
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const retry = (label: string) => (
    <button className="btn small" onClick={() => cutouts.retry(session.view)} data-testid="cutout-retry">
      {label}
    </button>
  );
  return (
    <div data-testid="cutout-box">
      {st && st.phase !== 'ready' && (
        <div className="field">
          <span className={st.phase === 'failed' ? 'hint bad' : 'hint'} title={st.phase === 'failed' ? st.error : undefined} data-testid="cutout-state">
            {st.phase === 'download'
              ? `Baixando a IA ${pct(st.progress)} (só na primeira vez)`
              : st.phase === 'working'
                ? `Recortando a pessoa ${pct(st.progress)}`
                : st.phase === 'cancelled'
                  ? 'Recorte parado.'
                  : `Não deu certo: ${st.error}`}
          </span>
          {st.phase === 'download' || st.phase === 'working' ? (
            <button className="btn small" onClick={() => cutouts.cancel()} data-testid="cutout-cancel">
              Parar
            </button>
          ) : (
            retry(st.phase === 'failed' ? 'Tentar de novo' : 'Continuar')
          )}
        </div>
      )}
      {st?.phase === 'ready' && (
        <p className="hint" title="IA: Robust Video Matting, de Shanchuan Lin (licença GPL-3.0), rodando neste computador" data-testid="cutout-state">
          Pessoa recortada pela IA.
        </p>
      )}
      <PropRow clip={c} def={propDef('personEdgeOffset')!} time={t} label="Contorno" testId="cutout-offset" />
      <PropRow clip={c} def={propDef('personEdgeFeather')!} time={t} label="Borda suave" testId="cutout-feather" />
      <CutoutBrushBox clip={c} time={t} />
      <TuneControls clip={c} />
      <div className="field">
        <label title="Para um pedaço grande: contorne com pontos na prévia">Contornar</label>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {items.length < MAX_MASKS &&
            RETOUCH.map((r) => {
              const on = drawing?.clipId === c.id && drawing.retouch === r.mode;
              return (
                <button
                  key={r.mode}
                  className={`btn small ${on ? 'on' : ''}`}
                  title={r.tip}
                  onClick={() => (on ? maskDraw.set(null) : startRetouch(c, t, r.mode))}
                  data-testid={`cutout-retouch-${r.mode}`}
                >
                  {on ? 'Desenhando… (Esc cancela)' : r.label}
                </button>
              );
            })}
          {items.map(
            (m, i) =>
              m.retouch && (
                <button
                  key={i}
                  className="btn small"
                  title="Mexer neste retoque (os pontos aparecem na prévia)"
                  onClick={() => {
                    session.setSelection({ clipIds: [c.id] });
                    maskEdit.set(c.id, i);
                  }}
                  data-testid={`cutout-retouch-item-${i}`}
                >
                  {i + 1} · {RETOUCH_NAME[m.retouch]}
                </button>
              ),
          )}
        </div>
      </div>
    </div>
  );
}

/** O vídeo (ou imagem) que a camada deve usar ao ligar o "Atrás da pessoa": o que tem a pessoa e está na agulha. */
function personSourceFor(c: Clip, t: number, list: Clip[]): Clip | undefined {
  const at = (x: Clip) => t >= x.start && t < x.start + x.duration;
  const over = (x: Clip) => at(x) || (x.start < c.start + c.duration && c.start < x.start + x.duration);
  return list.find((x) => hasPerson(x) && at(x)) ?? list.find((x) => hasPerson(x) && over(x)) ?? list.find((x) => x.kind === 'video' && at(x)) ?? list.find(over) ?? list[0];
}

/**
 * Atrás da pessoa: a camada some onde está a pessoa do vídeo (o recorte da pessoa, uma máscara por pontos marcada como
 * pessoa), como se passasse por trás dela. O "Ver através" deixa um pouco dela por cima da pessoa (animável).
 */
export function BehindPersonSection({ clip: c, time: t }: { clip: Clip; time: number }) {
  const view = session.view;
  const matte = (c as { matte?: ClipMatte }).matte;
  // Com o recorte por outra camada ligado, uma coisa ou outra (é o mesmo recorte).
  if (matte && !isPersonMatte(matte)) return null;
  // Quem é molde de outra camada não aparece sozinho: não faz sentido ficar atrás de alguém.
  if (view.clips.some((x) => (x as { matte?: ClipMatte }).matte?.clipId === c.id && !isPersonMatte((x as { matte?: ClipMatte }).matte))) return null;
  const list = view.clips.filter((x) => x.id !== c.id && canHavePerson(x.kind));
  if (!list.length && !matte) return null;
  const on = isPersonMatte(matte);
  const src = on ? view.clips.find((x) => x.id === matte!.clipId) : undefined;
  // Um clique só: num vídeo em que ninguém marcou a pessoa, a IA acha sozinha.
  const turnOn = () => {
    const pick = personSourceFor(c, t, list);
    if (!pick) return;
    run([...(pick.kind === 'video' && !hasPerson(pick) ? cutoutOps(pick, true) : []), { op: 'setMatte', clipId: c.id, source: pick.id, mode: 'person' }], 'Atrás da pessoa');
  };
  const auto = src?.kind === 'video' && !!src.cutout;
  const personIndex = src ? maskItems((src as { mask?: ClipMask }).mask).findIndex((x) => x.person && !x.retouch) : -1;
  return (
    <div className="section" data-testid="behind-person">
      <h4 title="A camada passa por trás da pessoa do vídeo: some onde ela está">Atrás da pessoa</h4>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button
          className={`btn small ${on ? 'on' : ''}`}
          aria-pressed={on}
          title={on ? 'Volta para a frente da pessoa' : 'Esta camada passa por trás da pessoa do vídeo'}
          onClick={() => (on ? run([{ op: 'setMatte', clipId: c.id, remove: true }], 'Na frente da pessoa') : turnOn())}
          data-testid="behind-person-toggle"
        >
          Atrás da pessoa
        </button>
        {on && src?.kind === 'video' && (
          <button
            className={`btn small ${auto ? 'on' : ''}`}
            aria-pressed={auto}
            title={auto ? 'Volta para o contorno feito à mão' : 'A IA acha a pessoa em cada quadro, com os fios do cabelo. Na primeira vez, o Diretor baixa a IA (15 MB)'}
            onClick={() => run(cutoutOps(src, !auto), auto ? 'Contorno à mão' : 'Recortar a pessoa sozinho')}
            data-testid="behind-person-auto"
          >
            Recortar sozinho
          </button>
        )}
        {on && src && !auto && personIndex < 0 && (
          <button className="btn small" title="Contorne a pessoa no vídeo, clicando em volta dela na prévia" onClick={() => startPersonDrawing(src, t)} data-testid="behind-person-draw">
            Marcar a pessoa
          </button>
        )}
        {on && src && !auto && personIndex >= 0 && (
          <button
            className="btn small"
            title="Vai para o vídeo com os pontos da pessoa ligados (ande com a agulha e arraste os pontos)"
            onClick={() => {
              session.setSelection({ clipIds: [src.id] });
              maskEdit.set(src.id, personIndex);
            }}
            data-testid="behind-person-edit"
          >
            Mexer na pessoa
          </button>
        )}
      </div>
      {on && list.length > 1 && (
        <div className="field">
          <label title="O vídeo (ou a imagem) onde está a pessoa">Pessoa de</label>
          <select className="input" value={matte!.clipId} onChange={(e) => run([{ op: 'setMatte', clipId: c.id, source: e.target.value }], 'Atrás da pessoa')} data-testid="behind-person-source">
            {list.map((x) => (
              <option key={x.id} value={x.id}>
                {KIND_LABEL[x.kind] ?? x.kind}: {(clipLabel(x) || x.id).slice(0, 34)}
                {hasPerson(x) ? '' : ' (sem pessoa)'}
              </option>
            ))}
          </select>
        </div>
      )}
      {on && <PropRow clip={c} def={propDef('matteSee')!} time={t} label="Ver através" testId="behind-person-see" />}
      {on && auto && <CutoutBox clip={src} time={t} />}
      {on && src && !auto && personIndex < 0 && <p className="hint">Falta marcar a pessoa no vídeo.</p>}
      {on && src && (auto || personIndex >= 0) && <EdgeCheckBox layer={c} time={t} />}
    </div>
  );
}
