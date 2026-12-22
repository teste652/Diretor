// As máscaras do clipe escolhido por cima da prévia (tela Editar), na camada plana e na 3D (pela câmera da cena):
//
// - o contorno de cada máscara (a escolhida mais forte; clicar no contorno de outra escolhe ela);
// - mexendo na máscara: arrastar dentro dela move a máscara (não o clipe); retângulo e elipse têm as quatro alças
//   dos cantos; a máscara por pontos tem um ponto para cada canto ou curva: arrastar move o ponto (Shift+clique
//   escolhe vários, que andam juntos), dois cliques no ponto trocam canto por curva, botão direito apaga, dois cliques
//   na linha põem um ponto novo;
// - com a forma animada (o ◆ da forma), arrastar pontos (ou a forma inteira) grava a forma no instante da agulha: um
//   ponto de animação novo ali, ou o que já estava. A forma do ponto de animação de antes e a do de depois aparecem
//   apagadinhas, para seguir o movimento (rotoscopia);
// - desenhando: cada clique põe um ponto (Shift: em curva) e clicar no primeiro (ou Enter) fecha a forma.
//
// Tudo é feito no plano da camada (src/core/maskView.ts): o arraste na tela vira o arraste no plano, girado ou em
// perspectiva. Cada arraste vira uma edição só ao soltar (os números no instante da agulha; os pontos, na máscara).

import { useEffect, useRef, useState } from 'react';
import type { AnimProp, Clip, Keyframe, Project } from '../core/model';
import {
  type ClipMask,
  type MaskItem,
  type MaskKey,
  type MaskPoint,
  MASK_MODE_LABEL,
  maskAt,
  maskItems,
  maskOutline,
  maskPathProp,
  maskPropName,
  allMasksAt,
  MASK_POINT_LIMIT,
  pathPointsAt,
  ptsOf,
  shapeAnimated,
  contourPlaces,
  placeAtArc,
  placeNear,
  finalPxPerPlanePx,
} from '../core/mask';
import { type EdgeEdit, edgeEditInPlane, edgeEditWeight, edgeFalloff } from '../core/maskEdges';
import { EDGE_LOW } from '../core/edgeFollow';
import { edgeTracking, useEdgeTracking } from './edgeTracking';
import type { PlaneMap } from '../core/maskView';
import type { Op } from '../core/operations';
import { keyframeAt, propDef, shapeMark, sortedKeyframes } from '../core/properties';
import { maskBrush, maskDraw, maskEdit, useEdgeFocus, useMaskBrush } from './store';
import { run, showToast } from './ui';

/** O que vale na imagem enquanto se arrasta (até soltar): números de propriedades e/ou as máscaras. */
export type MaskLive = { clipId: string; values?: Record<string, number>; mask?: ClipMask; props?: Record<string, AnimProp> } | null;

type Corner = 'nw' | 'ne' | 'sw' | 'se';
const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];

interface Props {
  project: Project;
  clip: Clip;
  time: number;
  map: PlaneMap;
  /** Pixels da tela por pixel do projeto e onde o quadro começa no palco. */
  k: number;
  offX: number;
  offY: number;
  width: number;
  height: number;
  editing: boolean;
  index: number;
  drawing: { index: number; mode?: 'add' | 'subtract' | 'intersect'; person?: boolean; retouch?: 'add' | 'subtract' | 'intersect' } | null;
  locked: boolean;
  setLive: (live: MaskLive) => void;
  commitValues: (c: Clip, values: Record<string, number>, label: string) => void;
}

const lim = (name: string, v: number) => {
  const d = propDef(name)!;
  return Math.round(Math.min(d.max, Math.max(d.min, v)) * 10) / 10;
};
const pct = (v: number) => Math.round(Math.min(MASK_POINT_LIMIT, Math.max(-MASK_POINT_LIMIT, v)) * 100) / 100;

export function MaskOverlay(props: Props) {
  const { project: p, clip: c, time, map, k, offX, offY, editing, index, drawing, locked, setLive, commitValues } = props;
  const { pw, ph } = map;
  const items = maskItems((c as { mask?: ClipMask }).mask);
  // Todas as máscaras (as da pessoa também, que não recortam a camada mas se mexem igual).
  const all = allMasksAt(c, time);
  const set = all.length ? { items: all } : null;
  /** O instante do clipe na agulha (onde a forma animada ganha o ponto de animação). */
  const localT = Math.min(Math.max(time - c.start, 0), c.duration);
  /** Os pontos escolhidos (Shift+clique) da máscara por pontos que está sendo mexida. */
  const [picked, setPicked] = useState<number[]>([]);
  useEffect(() => setPicked([]), [c.id, index]);
  // O painel (Seguir a borda) usa os pontos escolhidos.
  useEffect(() => maskBrush.setPicked({ clipId: c.id, index, points: picked }), [picked, c.id, index]);
  const brushState = useMaskBrush();
  const focusEdit = useEdgeFocus();
  useEdgeTracking();
  const toScreen = (u: number, v: number) => {
    const q = map.toFrame(u, v);
    return q ? { x: offX + q.x * k, y: offY + q.y * k } : null;
  };
  const svgRef = useRef<SVGSVGElement>(null);
  /** O ponteiro em pixels do desenho (com o zoom da prévia, a tela mostra o desenho maior). */
  const local = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    const sx = r.width / Math.max(1, props.width);
    const sy = r.height / Math.max(1, props.height);
    return { x: (e.clientX - r.left) / (sx || 1), y: (e.clientY - r.top) / (sy || 1) };
  };
  /** O ponto do plano sob o ponteiro. */
  const planeAt = (e: { clientX: number; clientY: number }) => {
    const q = local(e);
    return map.fromFrame((q.x - offX) / k, (q.y - offY) / k);
  };

  // ---------- arrastar ----------
  // O último valor posto ao vivo (o arraste grava esse ao soltar).
  const liveNow = useRef<MaskLive>(null);
  const pushLive = (l: MaskLive) => {
    liveNow.current = l;
    setLive(l);
  };
  const drag = useRef<{
    mode: 'move' | Corner | 'point';
    i: number;
    /** Os pontos que andam (arrastando pontos, ou a forma animada inteira). */
    points?: number[];
    /** Os pontos da forma no começo do arraste (em % da caixa). */
    fromPts?: MaskPoint[];
    start: { u: number; v: number };
    from: Record<MaskKey, number>;
    moved: boolean;
  } | null>(null);
  const boxOf = (i: number) => {
    const g = maskAt(c, time, i)!;
    return { X: g.cx * 100, Y: g.cy * 100, W: g.w * 100, H: g.h * 100, Radius: g.radius * 100, Feather: g.feather };
  };
  const down = (e: React.PointerEvent, mode: 'move' | Corner | 'point', i: number, point?: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (locked) return;
    if (i !== index) maskEdit.set(c.id, i);
    const at = planeAt(e);
    if (!at) return;
    const fromPts = pathPointsAt(c, i, localT);
    let points: number[] | undefined;
    if (mode === 'point' && point !== undefined) {
      // Shift+clique: escolhe (ou tira da escolha) sem arrastar.
      if (e.shiftKey) {
        setPicked((cur) => (cur.includes(point) ? cur.filter((j) => j !== point) : [...cur, point]));
        return;
      }
      points = i === index && picked.includes(point) ? picked : [point];
      if (!(i === index && picked.includes(point))) setPicked([point]);
    } else if (mode === 'move' && fromPts && shapeAnimated(c, i)) {
      // A forma animada: arrastar dentro anda com todos os pontos (um ponto de animação da forma na agulha).
      mode = 'point';
      points = fromPts.map((_, j) => j);
    }
    drag.current = { mode, i, points, fromPts, start: at, from: boxOf(i), moved: false };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  /** A forma `points` da máscara `i` ao vivo: na animada, no ponto de animação da agulha; na parada, nos pontos dela. */
  const liveShape = (i: number, it: MaskItem, points: MaskPoint[]): MaskLive => {
    if (!shapeAnimated(c, i)) return { clipId: c.id, mask: withItem(c, i, { ...it, points }) };
    const prop = maskPathProp(i);
    const ap = c.props[prop];
    const pts = ptsOf(points);
    const here = keyframeAt(ap, localT);
    const keyframes: Keyframe[] = here
      ? ap.keyframes.map((k) => (k === here ? { ...k, pts, v: shapeMark(pts) } : k))
      : sortedKeyframes([...ap.keyframes, { id: 'ao-vivo', t: localT, v: shapeMark(pts), ease: 'linear', pts }]);
    return { clipId: c.id, props: { [prop]: { ...ap, keyframes } } };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const at = planeAt(e);
    if (!at) return;
    const f = d.from;
    const name = (key: MaskKey) => maskPropName(d.i, key);
    if (d.mode === 'point') {
      const it = items[d.i];
      if (!it?.points || !d.points || !d.fromPts) return;
      const bw = Math.max(1e-6, (f.W / 100) * pw);
      const bh = Math.max(1e-6, (f.H / 100) * ph);
      // Os pontos andam o quanto o mouse andou (o ponto pego não pula para a ponta do mouse).
      const du = ((at.u - d.start.u) / bw) * 100;
      const dv = ((at.v - d.start.v) / bh) * 100;
      if (Math.abs(du) + Math.abs(dv) > 0.01) d.moved = true;
      const points = d.fromPts.map((pt, j) => (d.points!.includes(j) ? { ...pt, x: pct(pt.x + du), y: pct(pt.y + dv) } : pt));
      pushLive(liveShape(d.i, it, points));
      return;
    }
    const du = ((at.u - d.start.u) / pw) * 100;
    const dv = ((at.v - d.start.v) / ph) * 100;
    if (Math.abs(du) + Math.abs(dv) > 0.05) d.moved = true;
    let values: Record<string, number>;
    if (d.mode === 'move') values = { [name('X')]: lim(name('X'), f.X + du), [name('Y')]: lim(name('Y'), f.Y + dv) };
    else {
      // O canto oposto fica parado.
      let l = f.X - f.W / 2;
      let r = f.X + f.W / 2;
      let t = f.Y - f.H / 2;
      let b = f.Y + f.H / 2;
      const nu = (at.u / pw - 0.5) * 100;
      const nv = (at.v / ph - 0.5) * 100;
      if (d.mode === 'nw' || d.mode === 'sw') l = Math.min(r - 1, nu);
      else r = Math.max(l + 1, nu);
      if (d.mode === 'nw' || d.mode === 'ne') t = Math.min(b - 1, nv);
      else b = Math.max(t + 1, nv);
      values = { [name('X')]: lim(name('X'), (l + r) / 2), [name('Y')]: lim(name('Y'), (t + b) / 2), [name('W')]: lim(name('W'), r - l), [name('H')]: lim(name('H'), b - t) };
    }
    pushLive({ clipId: c.id, values });
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const live = liveNow.current;
    pushLive(null);
    if (!d.moved || !live) return;
    if (d.mode === 'point' && live.props) {
      const pts = Object.values(live.props)[0]?.keyframes.find((k) => Math.abs(k.t - localT) < 1e-3)?.pts;
      // Sem keyframeId: o ponto de animação que já está neste instante é editado; sem um, entra um novo.
      if (pts) run([{ op: 'setKeyframe', clipId: c.id, prop: maskPathProp(d.i), t: localT, v: 0, pts }], 'Forma da máscara neste instante');
      return;
    }
    if (d.mode === 'point' && live.mask) {
      const it = maskItems(live.mask)[d.i];
      if (it?.points) run([{ op: 'setMask', clipId: c.id, index: d.i, points: it.points }], 'Mover ponto da máscara');
      return;
    }
    if (live.values) commitValues(c, live.values, d.mode === 'move' ? 'Mover a máscara' : 'Tamanho da máscara');
  };

  const editPoints = (i: number, points: MaskPoint[], label: string) => run([{ op: 'setMask', clipId: c.id, index: i, points }], label);
  const toggleSmooth = (i: number, j: number) => {
    const it = items[i];
    if (!it?.points || locked) return;
    const smooth = !it.points[j].smooth;
    editPoints(
      i,
      it.points.map((pt, n) => (n === j ? { x: pt.x, y: pt.y, ...(smooth ? { smooth: true } : {}) } : pt)),
      smooth ? 'Ponto da máscara em curva' : 'Ponto da máscara em canto',
    );
  };
  const removePoint = (i: number, j: number) => {
    const it = items[i];
    if (!it?.points || locked || it.points.length <= 3) return;
    // Sai de todos os instantes da forma animada também.
    if (run([{ op: 'removeMaskPoint', clipId: c.id, index: i, point: j }], 'Apagar ponto da máscara')) setPicked([]);
  };
  /** Dois cliques na linha da máscara por pontos: um ponto novo no lado mais perto. */
  const insertPoint = (e: React.MouseEvent, i: number) => {
    const it = items[i];
    const g = maskAt(c, time, i);
    const at = planeAt(e);
    if (!it?.points || !g || !at || locked) return;
    const bw = Math.max(1e-6, g.w * pw);
    const bh = Math.max(1e-6, g.h * ph);
    const bx = pw / 2 + g.cx * pw;
    const by = ph / 2 + g.cy * ph;
    const P = (pathPointsAt(c, i, localT) ?? it.points).map((pt) => ({ u: bx + (pt.x / 100) * bw, v: by + (pt.y / 100) * bh }));
    let best = 0;
    let bestD = Infinity;
    for (let j = 0; j < P.length; j++) {
      const a = P[j];
      const b = P[(j + 1) % P.length];
      const dx = b.u - a.u;
      const dy = b.v - a.v;
      const l2 = dx * dx + dy * dy || 1;
      const s = Math.min(1, Math.max(0, ((at.u - a.u) * dx + (at.v - a.v) * dy) / l2));
      const dd = Math.hypot(at.u - (a.u + s * dx), at.v - (a.v + s * dy));
      if (dd < bestD) {
        bestD = dd;
        best = j;
      }
    }
    // Entra em todos os instantes da forma animada (na mesma fração daquele lado); aqui, onde clicou.
    if (run([{ op: 'addMaskPoint', clipId: c.id, index: i, after: best, x: pct(((at.u - bx) / bw) * 100), y: pct(((at.v - by) / bh) * 100), t: localT }], 'Novo ponto na máscara')) setPicked([]);
  };

  // ---------- pincel da borda ----------
  const LIVE_ID = 'pincel-ao-vivo';
  const brushItem = items[index];
  // O pincel vale mesmo com a faixa travada: ele não move o vídeo, só põe um ajuste na borda (escolhido no painel).
  const brush = editing && !drawing && brushState && brushState.clipId === c.id && brushState.index === index && brushItem?.shape === 'path' ? brushState : null;
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const stroke = useRef<{ arcs: number[]; L: number } | null>(null);
  /** O ajuste que o traço de agora vira (null: o traço não passou perto da borda). */
  const strokeEdit = (): EdgeEdit | null => {
    const st = stroke.current;
    const g = maskAt(c, time, index);
    if (!st || !st.arcs.length || !g || !brush) return null;
    const cp = contourPlaces(g, pw, ph);
    const a0 = st.arcs[0];
    // Desenrola a volta: cada comprimento fica a menos de meio contorno do primeiro.
    const un = st.arcs.map((a) => a0 + ((((a - a0) % st.L) + st.L * 1.5) % st.L) - st.L / 2);
    const lo = Math.min(...un);
    const hi = Math.max(...un);
    const size = brush.size;
    const r1 = (v: number) => Math.round(v * 1000) / 1000;
    // O traço guarda px do vídeo final (como o painel mostra): o comprimento do contorno vem em px do plano.
    const kf = finalPxPerPlanePx(c, time);
    const when =
      brush.when === 'all'
        ? {}
        : brush.when === 'range' && brush.from !== undefined && brush.to !== undefined
          ? { from: r1(Math.max(0, Math.min(brush.from, brush.to) - c.start)), to: r1(Math.min(c.duration, Math.max(brush.from, brush.to) - c.start)) }
          : brush.when === 'frame' || brush.when === 'range'
          ? { from: r1(localT), to: r1(localT) }
          : { from: r1(Math.max(0, localT - 0.25)), to: r1(Math.min(c.duration, localT + 0.25)), fade: 0.12 };
    return {
      id: LIVE_ID,
      at: r1(placeAtArc(cp, (lo + hi) / 2)),
      span: r1(((hi - lo) / 2) * kf),
      blend: r1(Math.max(1, size)),
      push: brush.mode === 'hide' ? brush.strength : brush.mode === 'show' ? -brush.strength : 0,
      soft: brush.mode === 'soft' ? brush.strength : 0,
      ...when,
      px: 'final',
    };
  };
  const brushSample = (e: React.PointerEvent): boolean => {
    const at = planeAt(e);
    const g = maskAt(c, time, index);
    if (!at || !g || !brush) return false;
    const cp = contourPlaces(g, pw, ph);
    const q = placeNear(cp, at.u, at.v);
    // Tamanho do pincel em px do vídeo final; a distância vem em px do plano.
    if (!q || q.dist * finalPxPerPlanePx(c, time) > brush.size * 1.5 + 4) return false;
    const L = cp.cum[cp.cum.length - 1];
    if (!stroke.current) stroke.current = { arcs: [], L };
    stroke.current.arcs.push(q.arc);
    return true;
  };
  const brushLive = () => {
    const e = strokeEdit();
    if (!e || !brushItem) return;
    // O clipe daqui já vem com o traço ao vivo anterior: troca ele pelo de agora.
    pushLive({ clipId: c.id, mask: withItem(c, index, { ...brushItem, edits: [...(brushItem.edits ?? []).filter((x) => x.id !== LIVE_ID), e] }) });
  };
  const brushDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    stroke.current = null;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (brushSample(e)) brushLive();
    else stroke.current = { arcs: [], L: 1 };
  };
  const brushMove = (e: React.PointerEvent) => {
    setCursor(local(e));
    if (!stroke.current) return;
    if (brushSample(e)) brushLive();
  };
  const brushUp = () => {
    const was = stroke.current;
    const ed = strokeEdit();
    stroke.current = null;
    pushLive(null);
    if (!ed) {
      if (was) showToast('O traço ficou longe da borda: passe o pincel em cima da linha tracejada da máscara.', true);
      return;
    }
    const { id: _id, px: _px, ...edit } = ed;
    const label = edit.push > 0 ? 'Pincel da borda: esconder mais' : edit.push < 0 ? 'Pincel da borda: mostrar mais' : 'Pincel da borda: suavizar';
    run([{ op: 'setEdgeEdit', clipId: c.id, index, edit }], label);
  };
  /** Quantos px da tela vale 1 px do plano (perto do meio da máscara). */
  const screenPerPlane = (() => {
    const a = toScreen(pw / 2, ph / 2);
    const b = toScreen(pw / 2 + 10, ph / 2);
    return a && b ? Math.hypot(b.x - a.x, b.y - a.y) / 10 : k;
  })();

  // ---------- desenhar ----------
  const [drawn, setDrawn] = useState<{ u: number; v: number; smooth: boolean }[]>([]);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const drawnRef = useRef(drawn);
  drawnRef.current = drawn;
  useEffect(() => setDrawn([]), [drawing?.index, c.id]);
  const finish = (pts = drawnRef.current) => {
    if (!drawing || pts.length < 3) return;
    const target = items[drawing.index];
    // Refazendo uma máscara por pontos, os pontos ficam na caixa dela; numa nova, a caixa é o plano inteiro.
    const g = target?.shape === 'path' ? maskAt(c, time, drawing.index) : null;
    const bw = g ? Math.max(1e-6, g.w * pw) : pw;
    const bh = g ? Math.max(1e-6, g.h * ph) : ph;
    const bx = g ? pw / 2 + g.cx * pw : pw / 2;
    const by = g ? ph / 2 + g.cy * ph : ph / 2;
    const points = pts.map((q) => ({ x: pct(((q.u - bx) / bw) * 100), y: pct(((q.v - by) / bh) * 100), ...(q.smooth ? { smooth: true } : {}) }));
    const ops: Op[] = [
      // Desenhar de novo recomeça a forma: a animação da antiga sai.
      ...(target?.shape === 'path' && shapeAnimated(c, drawing.index) ? [{ op: 'clearKeyframes' as const, clipId: c.id, prop: maskPathProp(drawing.index) }] : []),
      {
        op: 'setMask',
        clipId: c.id,
        index: drawing.index,
        points,
        ...(drawing.index > 0 ? { mode: drawing.mode ?? target?.mode ?? 'add' } : {}),
        ...(drawing.person && !target ? { person: true } : {}),
        ...(drawing.retouch && !target ? { retouch: drawing.retouch } : {}),
      },
    ];
    maskDraw.set(null);
    setDrawn([]);
    const label = drawing.person && !target ? 'Recorte da pessoa' : target ? 'Máscara por pontos' : drawing.index > 0 ? `Máscara ${drawing.index + 1} por pontos` : 'Máscara por pontos';
    if (run(ops, label)) maskEdit.set(c.id, drawing.index);
  };
  useEffect(() => {
    if (!drawing) return;
    // Enquanto desenha, Enter, Esc e Backspace são do desenho (não apagam o clipe nem tocam o vídeo).
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (e.key === 'Enter') finish();
      else if (e.key === 'Escape') {
        maskDraw.set(null);
        setDrawn([]);
      } else if (e.key === 'Backspace' || e.key === 'Delete') setDrawn((d) => d.slice(0, -1));
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  const addPoint = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const at = planeAt(e);
    if (!at) return;
    const pts = drawnRef.current;
    const first = pts[0] && toScreen(pts[0].u, pts[0].v);
    const q = local(e);
    if (pts.length >= 3 && first && Math.hypot(q.x - first.x, q.y - first.y) <= 10) return finish(pts);
    setDrawn([...pts, { u: at.u, v: at.v, smooth: e.shiftKey || e.altKey }]);
  };

  // ---------- desenho ----------
  const pathD = (flat: number[]) => {
    let d = '';
    for (let j = 0; j < flat.length; j += 2) {
      const q = toScreen(flat[j], flat[j + 1]);
      if (!q) return '';
      d += `${j ? 'L' : 'M'}${q.x.toFixed(1)},${q.y.toFixed(1)}`;
    }
    return d ? `${d}Z` : '';
  };
  const sel = set?.items[index] ? index : -1;
  const selItem = sel >= 0 ? items[sel] : undefined;
  const g = sel >= 0 ? set!.items[sel] : null;
  const box = g ? { l: pw / 2 + (g.cx - g.w / 2) * pw, r: pw / 2 + (g.cx + g.w / 2) * pw, t: ph / 2 + (g.cy - g.h / 2) * ph, b: ph / 2 + (g.cy + g.h / 2) * ph } : null;
  const shownPoints = g && selItem?.shape === 'path' ? (g.points ?? []) : [];
  const pointsOnScreen = g ? shownPoints.map((pt) => toScreen(pw / 2 + g.cx * pw + (pt.x / 100) * g.w * pw, ph / 2 + g.cy * ph + (pt.y / 100) * g.h * ph)) : [];
  // A forma animada: a do ponto de animação de antes e a do de depois, apagadinhas (para seguir o movimento).
  const onion: { d: string; side: 'prev' | 'next' }[] = [];
  if (editing && !drawing && sel >= 0 && selItem?.shape === 'path' && shapeAnimated(c, sel)) {
    const keys = sortedKeyframes(c.props[maskPathProp(sel)].keyframes);
    const prev = keys.filter((k) => k.t < localT - 1e-3).at(-1);
    const next = keys.find((k) => k.t > localT + 1e-3);
    for (const [k, side] of [
      [prev, 'prev'],
      [next, 'next'],
    ] as const) {
      const gk = k && maskAt(c, c.start + k.t, sel);
      const d = gk ? pathD(maskOutline(gk, pw, ph)) : '';
      if (d) onion.push({ d, side });
    }
  }
  const drawnScreen = drawn.map((q) => toScreen(q.u, q.v));
  // Seguir a borda pronto: a confiança de cada ponto neste quadro (vermelho: perdendo precisão; amarelo: atenção).
  const edgeJob = sel >= 0 ? edgeTracking.forMask(c.id, sel) : undefined;
  const edgeFrame = (() => {
    const tr = edgeJob?.state === 'done' ? edgeJob.track : undefined;
    if (!tr || tr.count !== shownPoints.length) return null;
    let best = -1;
    for (let f = 0; f < tr.frames.length; f++) if (best < 0 || Math.abs(tr.frames[f].t - localT) < Math.abs(tr.frames[best].t - localT)) best = f;
    return best >= 0 && Math.abs(tr.frames[best].t - localT) < 0.6 / Math.max(1, p.settings.fps) ? { conf: tr.conf[best], active: tr.active } : null;
  })();
  const confClass = (j: number) => {
    if (!edgeFrame || !edgeFrame.active[j]) return '';
    const v = edgeFrame.conf[j] ?? 1;
    return v < EDGE_LOW ? 'edge-low' : v < 0.7 ? 'edge-mid' : 'edge-ok';
  };

  return (
    <>
      <svg
        ref={svgRef}
        className={`mask-overlay ${editing ? 'editing' : ''} ${drawing ? 'drawing' : ''}`}
        width={props.width}
        height={props.height}
        data-testid="mask-overlay"
        onContextMenu={(e) => editing && e.preventDefault()}
      >
        {drawing && (
          <rect
            className="mask-draw-catcher"
            x={0}
            y={0}
            width={props.width}
            height={props.height}
            onPointerDown={addPoint}
            onPointerMove={(e) => setHover(local(e))}
            onPointerLeave={() => setHover(null)}
            onDoubleClick={() => finish()}
            data-testid="mask-draw"
          />
        )}
        {onion.map((o) => (
          <path key={o.side} className={`mask-onion ${o.side}`} d={o.d} data-testid={`mask-onion-${o.side}`} />
        ))}
        {set?.items.map((gi, i) => {
          const d = pathD(maskOutline(gi, pw, ph));
          if (!d) return null;
          const on = i === sel;
          return (
            <path
              key={i}
              className={`mask-shape ${on ? 'on' : 'other'} ${gi.mode && gi.mode !== 'add' ? gi.mode : ''} ${items[i]?.person ? 'person' : ''}`}
              d={d}
              fillRule="evenodd"
              onPointerDown={editing && !drawing ? (e) => down(e, 'move', i) : undefined}
              onPointerMove={move}
              onPointerUp={up}
              onDoubleClick={editing && !drawing && items[i]?.shape === 'path' ? (e) => insertPoint(e, i) : undefined}
              data-testid={on ? 'mask-body' : `mask-outline-${i}`}
            >
              {set.items.length > 1 && <title>{items[i]?.person ? `Pessoa (máscara ${i + 1})` : `Máscara ${i + 1}${i > 0 ? ` (${MASK_MODE_LABEL[gi.mode ?? 'add']})` : ''}`}</title>}
            </path>
          );
        })}
        {editing && !drawing && box && selItem && selItem.shape !== 'path' &&
          CORNERS.map((corner) => {
            const q = toScreen(corner.endsWith('w') ? box.l : box.r, corner.startsWith('n') ? box.t : box.b);
            if (!q) return null;
            return (
              <rect
                key={corner}
                className={`mask-handle ${corner}`}
                x={q.x - 6}
                y={q.y - 6}
                width={12}
                height={12}
                rx={3}
                onPointerDown={(e) => down(e, corner, sel)}
                onPointerMove={move}
                onPointerUp={up}
                data-testid={`mask-handle-${corner}`}
              />
            );
          })}
        {editing &&
          !drawing &&
          pointsOnScreen.map((q, j) =>
            q ? (
              <circle
                key={j}
                className={`mask-point ${selItem?.points?.[j]?.smooth ? 'smooth' : ''} ${picked.includes(j) && picked.length > 1 ? 'picked' : ''} ${confClass(j)}`}
                cx={q.x}
                cy={q.y}
                r={selItem?.points?.[j]?.smooth ? 6 : 5}
                onPointerDown={(e) => down(e, 'point', sel, j)}
                onPointerMove={move}
                onPointerUp={up}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  toggleSmooth(sel, j);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  removePoint(sel, j);
                }}
                data-testid={`mask-point-${j}`}
              >
                <title>Arraste para mover · Shift+clique: escolher vários · dois cliques: curva ou canto · botão direito: apagar</title>
              </circle>
            ) : null,
          )}
        {editing && !drawing && sel >= 0 && selItem?.shape === 'path' && (selItem.edits?.length ?? 0) > 0 && g && (
          <EditMarks g={g} edits={selItem.edits!.map((e) => edgeEditInPlane(e, finalPxPerPlanePx(c, time)))} localT={localT} focus={focusEdit} pw={pw} ph={ph} toScreen={toScreen} />
        )}
        {brush && (
          <rect
            className="mask-brush-catcher"
            x={0}
            y={0}
            width={props.width}
            height={props.height}
            onPointerDown={brushDown}
            onPointerMove={brushMove}
            onPointerUp={brushUp}
            onPointerLeave={() => setCursor(null)}
            data-testid="mask-brush"
          />
        )}
        {brush && cursor && (
          <circle className={`mask-brush-cursor ${brush.mode}`} cx={cursor.x} cy={cursor.y} r={Math.max(3, (brush.size / finalPxPerPlanePx(c, time)) * screenPerPlane)} pointerEvents="none" data-testid="mask-brush-cursor" />
        )}
        {drawing && (
          <g className="mask-drawn">
            {drawnScreen.length > 0 && (
              <polyline
                points={[...drawnScreen, ...(hover ? [hover] : [])]
                  .filter(Boolean)
                  .map((q) => `${q!.x.toFixed(1)},${q!.y.toFixed(1)}`)
                  .join(' ')}
              />
            )}
            {drawnScreen.map((q, j) =>
              q ? <circle key={j} className={`mask-point ${drawn[j].smooth ? 'smooth' : ''} ${j === 0 && drawn.length >= 3 ? 'close' : ''}`} cx={q.x} cy={q.y} r={j === 0 && drawn.length >= 3 ? 8 : 5} /> : null,
            )}
          </g>
        )}
      </svg>
      {drawing && (
        <div className="mask-draw-hint" data-testid="mask-draw-hint">
          {drawn.length < 3 ? 'Clique para pôr os pontos da máscara' : 'Clique no 1º ponto (ou Enter) para fechar'} · Shift+clique: ponto em curva · Backspace desfaz · Esc cancela
        </div>
      )}
    </>
  );
}

/** Os trechos da borda com ajuste local, por cima do contorno: o escolhido no painel mais forte. */
function EditMarks(props: {
  g: NonNullable<ReturnType<typeof maskAt>>;
  edits: EdgeEdit[];
  localT: number;
  focus: string | null;
  pw: number;
  ph: number;
  toScreen: (u: number, v: number) => { x: number; y: number } | null;
}) {
  const { g, edits, localT, focus, pw, ph, toScreen } = props;
  const cp = contourPlaces(g, pw, ph);
  const m = cp.poly.length / 2;
  const L = cp.cum[m];
  if (!(L > 0)) return null;
  return (
    <g className="mask-edge-edits" pointerEvents="none">
      {edits.map((e) => {
        const now = edgeEditWeight(e, localT);
        if (now <= 0 && e.id !== focus) return null;
        // O comprimento do meio do ajuste e os vértices onde ele tem força.
        const center = (() => {
          let best = 0;
          let bd = Infinity;
          for (let k = 0; k < m; k++) {
            const d = Math.abs(cp.where[k] - e.at);
            if (d < bd) {
              bd = d;
              best = k;
            }
          }
          return cp.cum[best];
        })();
        let d = '';
        for (let k = 0; k <= m; k++) {
          const kk = k % m;
          let dist = Math.abs(cp.cum[kk] - center);
          dist = Math.min(dist, L - dist);
          const w = edgeFalloff(dist, e.span, e.blend);
          const q = w > 0.05 ? toScreen(cp.poly[kk * 2], cp.poly[kk * 2 + 1]) : null;
          if (!q) {
            if (d && !d.endsWith(' ')) d += ' ';
            continue;
          }
          d += `${d && !d.endsWith(' ') ? 'L' : 'M'}${q.x.toFixed(1)},${q.y.toFixed(1)}`;
        }
        if (!d.trim()) return null;
        const kind = e.push > 0 ? 'hide' : e.push < 0 ? 'show' : 'soft';
        return <path key={e.id} className={`mask-edge-edit ${kind} ${e.id === focus ? 'focus' : ''} ${now <= 0 ? 'off' : ''}`} d={d.trim()} data-testid={`mask-edge-edit-${e.id}`} />;
      })}
    </g>
  );
}

/** As máscaras do clipe com a de `i` trocada. */
function withItem(c: Clip, i: number, it: MaskItem): ClipMask {
  const items = maskItems((c as { mask?: ClipMask }).mask);
  items[i] = it;
  const [first, ...rest] = items;
  const { mode: _m, ...base } = first;
  return { ...base, ...(rest.length ? { more: rest } : {}) };
}
