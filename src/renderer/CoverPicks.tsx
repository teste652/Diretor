// As capas sugeridas de um vídeo em pé: os momentos mais bonitos dele, achados sozinhos, e as com frase, pela IA.
// A pessoa também arrasta a tira do vídeo até o momento que quiser. Aparece na tela Exportar (baixar) e na Título e thumb (escolher e ajustar).
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { spokenIds } from '../core/coverPicks';
import { momentNow, MomentStrip, MomentView } from './CoverMoment';
import { picks } from './picksStudio';
import { ErrorLine, JobLine, useStudio } from './CoverStatus';
import { type CoverTile, studio } from './coverStudio';
import { useExportQueue } from './exportQueue';
import { pages } from './pages';
import { useSession } from './store';
import { Icon } from './ui';

export function CoverPicks({ inExport = false }: { inExport?: boolean }) {
  const s = useSession();
  const st = useSyncExternalStore(picks.subscribe, picks.get);
  const { job, cli } = useStudio();
  const exporting = useExportQueue().busy();
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'use' | null>(null);
  const empty = !s.project.clips.length;

  // Procura sozinho, um instante depois de a tela abrir (ou de o vídeo mudar), e nunca junto com uma exportação.
  useEffect(() => {
    if (empty || exporting) return;
    const t = setTimeout(() => void picks.ensure(), 500);
    return () => clearTimeout(t);
  }, [s.project.clips, s.project.tracks, s.loads, empty, exporting]);
  useEffect(() => () => picks.pause(), []);
  useEffect(() => void (cli ?? studio.check()), [cli]);

  const tiles = [...st.phrases, ...st.tiles];
  // Sem escolha, a primeira sugestão; 'momento' é o que a pessoa achou arrastando. O que está grande é o que sai.
  const cur = sel === 'momento' ? null : (tiles.find((t) => t.id === sel) ?? st.tiles[0] ?? null);
  const spoken = useMemo(() => spokenIds(s.project), [s.project]);
  const [captions, setCaptions] = useState(false);
  const hide = useMemo(() => (captions ? [] : spoken), [captions, spoken]);
  const act = async (what: 'save' | 'use', t: CoverTile = cur ?? { at: momentNow(s.project), hide }) => {
    if (busy) return;
    setBusy(what);
    if (what === 'save') await studio.saveTile(t);
    else if (await studio.useTile(t)) pages.set('capa');
    setBusy(null);
  };
  if (empty) return <p className="hint">Monte o vídeo antes: as capas saem dos momentos dele.</p>;
  const hasAi = !cli || !!cli.claude || !!cli.codex;
  return (
    <div className={`cv-picks ${inExport ? 'in-export' : ''}`} data-testid="cover-picks" data-state={st.status}>
      {inExport && job && <JobLine />}
      {inExport && <ErrorLine />}
      <MomentView project={s.project} hide={hide} tile={cur} />
      <div className="cv-choose">
        <MomentStrip project={s.project} strip={st.strip} tile={cur} onMove={() => setSel('momento')} />
        <div className="row wrap cv-acts">
          {inExport ? (
            <>
              <button className="btn small primary" disabled={!!busy} title="A imagem grande ao lado, do vídeo original, em 1080×1920 (PNG ou JPG)" onClick={() => void act('save')} data-testid="cover-pick-save">
                {Icon.export} {busy === 'save' ? 'Salvando…' : 'Baixar capa'}
              </button>
              <button className="btn small" disabled={!!busy} title="Abre na tela Título e thumb, para mudar o texto, a cor e o lugar" onClick={() => void act('use')} data-testid="cover-pick-use">
                {busy === 'use' ? 'Abrindo…' : 'Ajustar'}
              </button>
            </>
          ) : (
            <button className="btn small primary" disabled={!!busy} title={s.project.cover?.layers?.length ? 'Troca a capa de agora por esta (Ctrl+Z volta)' : undefined} onClick={() => void act('use')} data-testid="cover-pick-use">
              {busy === 'use' ? 'Abrindo…' : 'Usar esta'}
            </button>
          )}
          {!cur && spoken.length > 0 && (
            <button className={`btn small ${captions ? 'on' : ''}`} aria-pressed={captions} title="A legenda que aparece neste momento do vídeo" onClick={() => setCaptions(!captions)} data-testid="cover-captions">
              Legenda
            </button>
          )}
          <button
            className="btn small"
            disabled={!!job || !!busy || !hasAi || !st.frames.length}
            title={hasAi ? 'A IA escolhe três quadros e escreve uma frase curta em cada um (usa um pouco do seu plano)' : 'Precisa do Claude Code ou do Codex instalado'}
            onClick={() => void picks.ask().then((ok) => ok && setSel('frase1'))}
            data-testid="cover-pick-ask"
          >
            {Icon.spark} {st.phrases.length ? 'Outras frases' : 'Com frase, pela IA'}
          </button>
        </div>
      </div>
      <div className="cv-suggested">
        {st.status === 'error' ? (
          <p className="hint cv-warn">
            {st.error}{' '}
            <button className="btn small" onClick={() => void picks.again()}>
              Tentar de novo
            </button>
          </p>
        ) : st.status === 'idle' && exporting ? (
          <p className="hint">As sugestões aparecem quando a exportação terminar.</p>
        ) : (
          <div className="cv-tiles" role="radiogroup" aria-label="Capas sugeridas">
            {tiles.length
              ? tiles.map((t) => (
                  <button
                    key={t.id}
                    role="radio"
                    aria-checked={cur?.id === t.id}
                    className={`cv-tile ${cur?.id === t.id ? 'on' : ''}`}
                    title={t.why ?? `O vídeo em ${t.at.toFixed(1).replace('.', ',')} s, sem a legenda`}
                    onClick={() => setSel(t.id)}
                    onDoubleClick={() => void act('use', t)}
                    data-testid={`cover-tile-${t.id}`}
                  >
                    <img src={t.url} alt={t.lines ? t.lines.map((l) => l.text).join(' ') : `Quadro em ${t.at.toFixed(1)} s`} draggable={false} />
                  </button>
                ))
              : [0, 1, 2, 3].map((i) => <span key={i} className="cv-tile wait" />)}
          </div>
        )}
        {st.status === 'looking' && <p className="hint">Procurando os momentos mais bonitos… {Math.round(st.part * 100)}%</p>}
      </div>
    </div>
  );
}
