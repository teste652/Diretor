// Trocar o formato do projeto aberto (o botão de formato no alto do editor e a tela Exportar): reenquadra o que está
// no quadro (src/core/reframe.ts) e, no vídeo em pé, tira textos, legendas e logos de baixo da interface do Reels,
// do Shorts e do TikTok (src/core/safeArea.ts). Tudo num passo só: um Ctrl+Z volta como estava.
// "Fazer uma cópia" deixa este projeto como está e abre uma cópia já no formato novo (as duas versões ficam na lista).

import { type Op, applyOps } from '../core/operations';
import type { Project } from '../core/model';
import { formatCopyName, formatLabel } from '../core/projectList';
import type { ReframeFit } from '../core/reframe';
import { FRAME_ZONE, isTallFormat, safeAreaMoves, safeAreaOps } from '../core/safeArea';
import { openCopy, projects } from './projects';
import { session } from './store';
import { showToast } from './ui';

/** As ops da troca: o formato (reenquadrando) e as camadas que precisam sair da área coberta. */
export function formatChangeOps(project: Project, width: number, height: number, fit: ReframeFit): { ops: Op[]; moved: number } {
  const op: Op = { op: 'setFormat', width, height, fit };
  const next = applyOps(project, [op]).project;
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return { ops: [op], moved: 0 };
  // Em pé: fora das faixas e dos botões da rede. Nos outros: só o título que ficou maior que o quadro novo.
  const moves = isTallFormat(width, height)
    ? safeAreaMoves(ctx, next, undefined, { before: project })
    : safeAreaMoves(ctx, next, FRAME_ZONE, { margin: 0.02, textsOnly: true, before: project });
  return { ops: [op, ...safeAreaOps(next, moves)], moved: moves.length };
}

const movedText = (n: number, tall: boolean) =>
  !n ? '' : tall ? ' Textos e logos ficaram fora da área do nome da conta e dos botões.' : ` ${n === 1 ? '1 título diminuiu' : `${n} títulos diminuíram`} para caber.`;

/** Troca o formato deste projeto (Ctrl+Z desfaz). */
export function changeFormat(width: number, height: number, fit: ReframeFit): boolean {
  const p = session.project;
  if (p.settings.width === width && p.settings.height === height) return true;
  const { ops, moved } = formatChangeOps(p, width, height, fit);
  const label = `Formato ${formatLabel(width, height)}`;
  const r = session.dispatch(ops, label, () =>
    confirm('Esta mudança vai direto para o projeto e o rascunho do Claude fica desatualizado: os seus ajustes nele serão perdidos. Para guardá-los, cancele e aceite o rascunho antes. Continuar?'),
  );
  if (!r.ok) {
    if (r.message) showToast(r.message, true);
    return false;
  }
  showToast(`${label}.${movedText(moved, isTallFormat(width, height))} Ctrl+Z desfaz.`, false, { ms: 6000 });
  return true;
}

/** Uma cópia deste projeto no formato novo, aberta na hora; este continua como está, na tela Projetos. */
export async function copyInFormat(width: number, height: number, fit: ReframeFit): Promise<boolean> {
  const p = session.project;
  const { ops } = formatChangeOps(p, width, height, fit);
  const copy = applyOps(p, ops).project;
  const ratio = formatLabel(width, height);
  const name = formatCopyName(p.name, ratio, projects.get().items.map((i) => i.name));
  const was = formatLabel(p.settings.width, p.settings.height);
  if (!(await openCopy({ ...copy, name }))) return false;
  showToast(`Cópia em ${ratio} aberta: “${name}”. O projeto em ${was} continua na tela Projetos.`, false, { ms: 7000 });
  return true;
}
