// Tela Projetos: "Espaço usado" — quanto as cópias do Diretor ocupam (proxies da prévia, som dos
// vídeos, trechos renderizados), o teto e os botões de limpar (src/main/cacheSpace.ts).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CACHE_LIMITS_GB } from '../core/cacheSpace';
import { fmtBytes } from '../core/proxy';
import type { CacheInfo } from '../main/cacheSpace';

export function CacheSpaceButton() {
  const [info, setInfo] = useState<CacheInfo | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => {
    void window.diretor?.cacheInfo?.().then(setInfo, () => undefined);
  }, []);
  useEffect(load, [load]);
  if (!window.diretor?.cacheInfo) return null;
  return (
    <>
      <button
        type="button"
        className="ph-space-btn"
        onClick={() => setOpen(true)}
        title="Cópias que o Diretor guarda para a prévia e o som ficarem rápidos. Clique para ver e limpar."
        data-testid="cache-space"
      >
        Espaço usado{info ? `: ${fmtBytes(info.total)}` : ''}
      </button>
      {open && (
        <CacheDialog
          info={info}
          onInfo={setInfo}
          onClose={() => {
            setOpen(false);
            load();
          }}
        />
      )}
    </>
  );
}

function CacheDialog({ info, onInfo, onClose }: { info: CacheInfo | null; onInfo: (i: CacheInfo) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    // Abre com o número de agora (a prévia pode ter feito cópias desde que a tela abriu).
    void window.diretor?.cacheInfo?.().then(onInfo, () => undefined);
  }, [onInfo]);
  const clean = async (mode: 'orphans' | 'all') => {
    setBusy(true);
    setConfirmAll(false);
    try {
      const r = await window.diretor!.cacheClean(mode);
      if ('error' in r) setDone(r.error);
      else {
        onInfo(r.info);
        setDone(r.freed > 0 ? `Liberou ${fmtBytes(r.freed)}.` : 'Nada para apagar.');
      }
    } finally {
      setBusy(false);
    }
  };
  const setLimit = async (gb: number | null) => {
    setBusy(true);
    try {
      onInfo(await window.diretor!.cacheSetLimit(gb));
    } finally {
      setBusy(false);
    }
  };
  const row = (label: string, bytes: number, title: string, testid: string) => (
    <div className="cs-row" title={title} data-testid={testid}>
      <span>{label}</span>
      <strong>{fmtBytes(bytes)}</strong>
    </div>
  );
  // Passa do teto só por causa das cópias que não podem sair (o resto caberia).
  const overLimit = !!info && info.limitGb !== null && info.total > info.limitGb * 1024 ** 3 && info.total - info.missing <= info.limitGb * 1024 ** 3;
  return (
    <dialog
      ref={ref}
      className="ph-confirm cs-dialog"
      aria-labelledby="cs-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
      data-testid="cache-dialog"
    >
      <div className="ph-confirm-box">
        <strong id="cs-title" className="ph-confirm-title">
          Espaço usado pelo Diretor
        </strong>
        {!info ? (
          <p>Medindo…</p>
        ) : (
          <>
            <div className="cs-rows">
              {row('Cópias leves dos vídeos (prévia)', info.proxies, 'Os vídeos em 540p que a prévia toca. O vídeo final sai sempre do original.', 'cache-proxies')}
              {row('Som dos vídeos', info.sound, 'O som de cada vídeo, sem perda, que a prévia toca e a exportação usa.', 'cache-sound')}
              {row('Som com efeito, voz ou velocidade', info.variants, 'Cópias do som com Voz recomendada, efeitos de som ou outra velocidade.', 'cache-variants')}
              {row('Trechos renderizados', info.render + info.parts, 'Pedaços pesados da linha do tempo já prontos para a prévia tocar liso.', 'cache-render')}
              {info.cutouts > 0 && row('Recortes da pessoa', info.cutouts, 'O contorno da pessoa, quadro a quadro, para o texto passar por trás dela. Se sair, é refeito quando precisar.', 'cache-cutouts')}
              <div className="cs-row cs-total" data-testid="cache-total">
                <span>Total</span>
                <strong>{fmtBytes(info.total)}</strong>
              </div>
              {info.missing > 0 && (
                <p className="cs-note" title="Sem essas cópias, a prévia desses projetos fica sem imagem e sem som. Elas são liberadas quando nenhum projeto usar mais o vídeo." data-testid="cache-missing">
                  {fmtBytes(info.missing)} são de vídeos que não estão mais no computador, mas seus projetos ainda usam. Os botões abaixo não apagam essa parte
                  {overLimit ? ', e por isso o total passa do teto' : ''}.
                </p>
              )}
            </div>
            <label className="cs-limit" title="Passando do teto, saem primeiro as cópias usadas há mais tempo (nunca as do projeto aberto).">
              <span>Teto</span>
              <select
                className="input"
                value={info.limitGb === null ? 'none' : String(info.limitGb)}
                disabled={busy}
                onChange={(e) => void setLimit(e.target.value === 'none' ? null : Number(e.target.value))}
                data-testid="cache-limit"
              >
                {CACHE_LIMITS_GB.map((gb) => (
                  <option key={String(gb)} value={gb === null ? 'none' : String(gb)}>
                    {gb === null ? 'Sem teto' : `${gb} GB`}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {done && (
          <p className="cs-done" data-testid="cache-done">
            {done}
          </p>
        )}
        {confirmAll ? (
          <div className="cs-confirm" data-testid="cache-all-confirm">
            <p>Apagar todas as cópias, menos as do projeto aberto{info && info.missing > 0 ? ` e os ${fmtBytes(info.missing)} de vídeos que não estão mais no computador` : ''}? A prévia refaz quando precisar (num vídeo longo demora).</p>
            <div className="ph-confirm-actions">
              <button type="button" className="btn lg" onClick={() => setConfirmAll(false)}>
                Cancelar
              </button>
              <button type="button" className="btn lg danger-fill" onClick={() => void clean('all')} data-testid="cache-all-ok">
                Apagar tudo
              </button>
            </div>
          </div>
        ) : (
          <div className="ph-confirm-actions cs-actions">
            <button
              type="button"
              className="btn lg"
              disabled={busy || !info}
              onClick={() => void clean('orphans')}
              title="Cópias de vídeos que não estão em nenhum projeto, efeitos de som que nenhum clipe usa mais e trechos que não servem mais."
              data-testid="cache-orphans"
            >
              Apagar o que não está em projetos{info && info.orphans > 0 ? ` (${fmtBytes(info.orphans)})` : ''}
            </button>
            <button type="button" className="btn lg" disabled={busy || !info} onClick={() => setConfirmAll(true)} data-testid="cache-all">
              Apagar tudo
            </button>
            <button type="button" className="btn lg primary" onClick={onClose} data-testid="cache-close">
              Fechar
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}
