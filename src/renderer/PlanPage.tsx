// Tela Roteiro (vídeo curto): a dúvida, a resposta e uma linha por bloco. Clicar em qualquer texto muda. A IA escreve aqui
// pelo chat (setShortPlan); a linha do tempo não muda.
import { useEffect } from 'react';
import { videoKind } from '../core/model';
import { editPlanRow, PLAN_BLOCKS, type PlanBlock, type PlanRow, planScriptText, planTimes, rowTimeText, type ShortPlan } from '../core/shortPlan';
import { fmtClock } from '../core/storyboard';
import { pages } from './pages';
import { proxies } from './proxies';
import { shortFilter, useShortFilter } from './shortFilterStudio';
import { session, useSession } from './store';
import { thumbFor, useThumbs } from './thumbs';
import { run, TextField } from './ui';
import { canvasUrl } from './StoryboardCard';
import './plan.css';

const CELLS = [
  { key: 'say', label: 'O que ele fala' },
  { key: 'show', label: 'O que aparece' },
  { key: 'text', label: 'Texto na tela' },
] as const;

const setPlan = (set: { [K in keyof ShortPlan]?: ShortPlan[K] | null }) => run([{ op: 'setShortPlan', set }], 'Roteiro do vídeo');

export function PlanPage() {
  const s = useSession();
  const { spec } = useShortFilter();
  const project = s.view;
  const plan = project.shortPlan ?? {};
  const rows = plan.rows ?? [];
  const short = videoKind(project) === 'curto';
  // O projeto virou longo (ou outro, longo, foi aberto): esta tela é só do curto.
  useEffect(() => void (!short && pages.set('editar')), [short]);
  useEffect(() => void shortFilter.loadSpec(), []);
  const speed = spec.roteiro_escrito?.palavras_por_segundo;
  const times = planTimes(rows, speed);
  return (
    <section className="panel plan-page" data-testid="plan-page">
      <div className="scroll">
        <header className="pl-head">
          <h2>Roteiro</h2>
          <p className="hint">{rows.length ? 'Clique em qualquer texto para mudar.' : 'Peça o roteiro no chat ou clique para escrever.'}</p>
          <button className="btn" disabled={!rows.length} title="Passa este roteiro pelo Filtro de Vídeos Curtos, antes de montar" onClick={() => shortFilter.show('nova', undefined, { text: planScriptText(rows, speed), title: project.name })} data-testid="plan-check">
            Conferir
          </button>
        </header>
        <div className="pl-promise">
          <label>
            Dúvida
            <TextField multiline value={plan.question ?? ''} placeholder="O que a pessoa vai querer saber?" onCommit={(v) => setPlan({ question: v })} testId="plan-question" />
          </label>
          <label>
            Resposta
            <TextField multiline value={plan.answer ?? ''} placeholder="O que o vídeo responde?" onCommit={(v) => setPlan({ answer: v })} testId="plan-answer" />
          </label>
        </div>
        {plan.missing && (
          <label className="pl-missing">
            Falta gravar ou criar
            <TextField multiline value={plan.missing} onCommit={(v) => setPlan({ missing: v })} testId="plan-missing" />
          </label>
        )}
        <div className="pl-table" role="table" aria-label="Roteiro">
          <div className="pl-row pl-cols" role="row">
            <span role="columnheader" aria-label="Parte" />
            {CELLS.map((c) => (
              <span key={c.key} role="columnheader">
                {c.label}
              </span>
            ))}
          </div>
          {PLAN_BLOCKS.flatMap((b) => {
            const own = rows.filter((r) => r.block === b.id);
            return (own.length ? own : [undefined]).map((r, i) => <Row key={`${b.id}${i}`} block={b} row={r} time={r ? rowTimeText(times.get(r.id)) : ''} />);
          })}
        </div>
      </div>
    </section>
  );
}

function Row({ block, row, time }: { block: { id: PlanBlock; label: string; hint: string }; row?: PlanRow; time: string }) {
  // As linhas de agora, e não as de quando a caixa foi aberta: a IA pode ter mudado outra enquanto isso.
  const edit = (key: 'say' | 'show' | 'text', v: string) => setPlan({ rows: editPlanRow(session.view.shortPlan?.rows ?? [], { id: row?.id, block: block.id }, { [key]: v }) });
  return (
    <div className={`pl-row${block.id === 'hook' ? ' hook' : ''}`} role="row" data-testid={`plan-row-${row?.id ?? block.id}`} data-block={block.id}>
      <div className="pl-part" role="rowheader" title={row?.why ?? block.hint}>
        <strong>{block.label}</strong>
        {time && <span>{time}</span>}
        {row?.from !== undefined && <Origin row={row} />}
      </div>
      {CELLS.map((c) => (
        <div key={c.key} role="cell" aria-label={c.label}>
          <TextField multiline value={row?.[c.key] ?? ''} placeholder={c.key === 'say' && row?.enters !== undefined ? '(continua a fala de cima)' : ' '} onCommit={(v) => edit(c.key, v)} testId={`plan-${c.key}-${row?.id ?? block.id}`} />
        </div>
      ))}
    </div>
  );
}

/** De onde sai a fala: a imagem daquele momento da gravação e o trecho. */
function Origin({ row }: { row: PlanRow }) {
  useThumbs();
  const m = session.view.media.find((x) => x.id === row.media && !x.still);
  const c = m && thumbFor(proxies.fallbackPath(m), Math.min((row.from! + row.to!) / 2, Math.max(0, m.duration - 0.1)));
  const range = `${fmtClock(row.from!)} a ${fmtClock(row.to!)}`;
  return (
    <span className="pl-origin" title={`Trecho da gravação${m ? ` ${m.name}` : ''}: ${range}`}>
      {c ? <img src={canvasUrl(c)} alt={range} /> : range}
    </span>
  );
}
