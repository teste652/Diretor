// Tela "Mídia e Baixar": baixar vídeos da internet (YouTube, TikTok, Instagram...) e ver a mídia do projeto.
import { useEffect, useRef, useState } from 'react';
import {
  choiceKey,
  choiceLabel,
  caretForDigits,
  CLOCK_HINT,
  clockText,
  COOKIE_BROWSERS,
  type CookieBrowser,
  humanEta,
  humanSize,
  maskClock,
  parseClock,
  qualityOptions,
  retryOptions,
  sameChoice,
  sectionLabel,
} from '../core/download';
import {
  addToProject,
  analyze,
  cancel,
  clearAnalysis,
  clearFinished,
  currentSection,
  type DlItem,
  enqueueCurrent,
  initDownloads,
  isActive,
  remove,
  retry,
  setPiece,
  setQuality,
  stalledFor,
  statusText,
  switchQuality,
  updateSettings,
  updateTool,
  useDownloads,
} from './downloads';
import { MediaList } from './MediaPanel';
import { fmtTime, useSession } from './store';
import { Icon } from './ui';

const BROWSER_NAMES: Record<CookieBrowser, string> = { firefox: 'Firefox', chrome: 'Chrome', edge: 'Edge', brave: 'Brave', opera: 'Opera', vivaldi: 'Vivaldi' };

const SITE_NAMES: Record<string, string> = { Youtube: 'YouTube', YoutubeTab: 'YouTube', TikTok: 'TikTok', Instagram: 'Instagram', Twitter: 'X (Twitter)', Facebook: 'Facebook', Vimeo: 'Vimeo', Generic: 'Link direto' };
const siteName = (s: string) => SITE_NAMES[s] ?? s;

export function MediaPage() {
  return (
    <div className="media-page" data-testid="media-page">
      <section className="panel dl-panel">
        <div className="scroll dl-scroll">
          <DownloadForm />
          <DownloadList />
          <PhotoKeySection />
          <ToolFooter />
        </div>
      </section>
      <section className="panel media-lib">
        <div className="lib-head">
          <h3>Mídia do projeto</h3>
        </div>
        <div className="scroll">
          <MediaList />
        </div>
      </section>
    </div>
  );
}

function DownloadForm() {
  const d = useDownloads();
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    initDownloads();
    inputRef.current?.focus();
  }, []);
  const a = d.analysis;
  const info = a?.info ?? null;
  const tool = d.tool;
  const busyTool = tool?.busy;
  const options = info ? qualityOptions(info.resolutions) : [];
  const video = d.settings.mode === 'video';
  // Só um pedaço (não vale para transmissão ao vivo). Link direto não diz quanto dura: o "até" começa vazio.
  const canPiece = !!info && !info.isLive;
  const piece = canPiece && d.piece.on;
  const sec = currentSection();
  const pieceError = piece && 'error' in sec ? sec.error : null;
  const chosenPiece = piece && 'section' in sec ? sec.section : null;

  const paste = async () => {
    const clip = (await window.diretor?.readClipboardText()) ?? '';
    if (!clip.trim()) return;
    setText(clip.trim());
    void analyze(clip);
  };

  const chooseFolder = async () => {
    const f = await window.diretor?.downloadChooseFolder(d.settings.dest);
    if (f) updateSettings({ dest: f });
  };

  const start = () => {
    if (enqueueCurrent()) {
      clearAnalysis();
      setText('');
      inputRef.current?.focus();
    }
  };

  return (
    <div className="dl-form">
      <h2>{Icon.download} Baixar vídeos da internet</h2>
      <p className="hint" title="YouTube, TikTok, Instagram (Reels), X/Twitter, Facebook, Vimeo e mais de mil sites. O vídeo chega em MP4, pronto para editar.">YouTube, TikTok, Instagram e mais.</p>

      <div className="dl-link">
        <input
          ref={inputRef}
          className="input xl"
          data-testid="dl-url"
          placeholder="Cole aqui o link do vídeo (Ctrl+V) e aperte Enter"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && text.trim()) void analyze(text);
          }}
          onPaste={(e) => {
            // Colou um link: já busca, sem precisar apertar Enter.
            const pasted = e.clipboardData.getData('text').trim();
            if (pasted && !text.trim()) setTimeout(() => void analyze(pasted), 0);
          }}
        />
        <button className="btn xl" onClick={() => void paste()} title="Colar o link copiado e buscar">
          Colar
        </button>
        <button className="btn xl primary" data-testid="dl-search" disabled={!text.trim() || !!a?.loading} onClick={() => void analyze(text)}>
          Buscar
        </button>
      </div>

      <div className="dl-login">
        <label htmlFor="dl-cookies">Vídeo que pede login (Instagram, idade):</label>
        <select
          id="dl-cookies"
          className="input"
          value={d.settings.cookies ?? ''}
          onChange={(e) => updateSettings({ cookies: (e.target.value || null) as CookieBrowser | null })}
          title="O baixador usa a conta que já está conectada nesse navegador. Nada é guardado pelo Diretor."
        >
          <option value="">Não usar login</option>
          {COOKIE_BROWSERS.map((b) => (
            <option key={b} value={b}>
              Usar o login do {BROWSER_NAMES[b]}
            </option>
          ))}
        </select>
      </div>

      {busyTool && (
        <div className="dl-note" data-testid="dl-tool-busy">
          <span className="dots">
            <i />
            <i />
            <i />
          </span>
          {busyTool === 'installing' ? 'Preparando o baixador (só na primeira vez)' : 'Atualizando o baixador'}
          {tool?.total ? ` · ${Math.floor(((tool.received ?? 0) / tool.total) * 100)}% de ${humanSize(tool.total)}` : '…'}
        </div>
      )}

      {a?.loading && !busyTool && (
        <div className="dl-note" data-testid="dl-loading">
          <span className="dots">
            <i />
            <i />
            <i />
          </span>
          Lendo o link…
        </div>
      )}

      {a?.error && (
        <div className="dl-error" data-testid="dl-error">
          <p>{a.error}</p>
          {a.update && (
            <button className="btn" onClick={() => void updateTool()} disabled={!!busyTool}>
              Atualizar o baixador
            </button>
          )}
        </div>
      )}

      {info && (
        <div className="dl-found" data-testid="dl-found">
          <div className="dl-video">
            {a?.thumb ? <img src={a.thumb} alt="" /> : <div className="thumb-empty">{Icon.image}</div>}
            <div className="dl-video-text">
              <div className="dl-title" data-testid="dl-title">
                {info.title}
              </div>
              <div className="dl-meta">{[info.uploader, info.duration ? (info.duration >= 3600 ? clockText(info.duration) : fmtTime(info.duration)) : null, siteName(info.site)].filter(Boolean).join(' · ')}</div>
              {info.fromPlaylist && <div className="dl-warn">Esse link é de uma playlist: vou baixar só o primeiro vídeo.</div>}
              {info.isLive && <div className="dl-warn">É uma transmissão ao vivo: o download só funciona direito depois que ela terminar.</div>}
              {a?.login && (
                <div className="dl-note-login" data-testid="dl-login-used" title="Só este vídeo usa o login; os outros continuam sem.">
                  Esse vídeo pede conta (restrição de idade ou login): vou baixar com a conta conectada no {BROWSER_NAMES[a.login]}.
                </div>
              )}
            </div>
          </div>

          <div className="dl-options">
            <div className="opt">
              <label>Formato</label>
              <div className="seg" role="radiogroup">
                <button className={video ? 'on' : ''} role="radio" aria-checked={video} onClick={() => updateSettings({ mode: 'video' })}>
                  Vídeo (MP4)
                </button>
                <button className={!video ? 'on' : ''} role="radio" aria-checked={!video} data-testid="dl-mode-audio" onClick={() => updateSettings({ mode: 'audio' })}>
                  Só áudio (MP3)
                </button>
              </div>
            </div>
            <div className="opt">
              <label htmlFor="dl-quality">Qualidade do vídeo</label>
              <select id="dl-quality" className="input lg" disabled={!video} value={d.res ?? ''} onChange={(e) => setQuality(e.target.value ? Number(e.target.value) : null)}>
                {options.map((o) => (
                  <option key={o.label} value={o.res ?? ''}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="opt wide">
              <label>Salvar em</label>
              <div className="row">
                <input className="input lg" readOnly value={d.settings.dest} title={d.settings.dest} data-testid="dl-dest" />
                <button className="btn lg" onClick={() => void chooseFolder()}>
                  Escolher…
                </button>
              </div>
            </div>
            {canPiece && (
              <div className="opt wide">
                <label>Quanto baixar</label>
                <div className="seg" role="radiogroup">
                  <button className={!piece ? 'on' : ''} role="radio" aria-checked={!piece} data-testid="dl-whole" onClick={() => setPiece({ on: false })}>
                    Vídeo inteiro{info.duration ? ` (${clockText(info.duration)})` : ''}
                  </button>
                  <button
                    className={piece ? 'on' : ''}
                    role="radio"
                    aria-checked={piece}
                    data-testid="dl-piece"
                    title="Baixa só o pedaço que você escolher, bem mais rápido que o vídeo inteiro"
                    onClick={() => setPiece({ on: true })}
                  >
                    Só um pedaço
                  </button>
                </div>
                {piece && (
                  <div className="dl-piece" title={`${CLOCK_HINT} Pode começar 1 ou 2 segundos antes do começo escolhido.`}>
                    <span>Do</span>
                    <ClockInput testId="dl-from" value={d.piece.from} onChange={(from) => setPiece({ from })} />
                    <span>até</span>
                    <ClockInput testId="dl-to" value={d.piece.to} onChange={(to) => setPiece({ to })} />
                    <span className={`dl-piece-len ${pieceError ? 'err' : ''}`} data-testid="dl-piece-len">
                      {pieceError ?? (chosenPiece ? `Pedaço de ${humanEta(chosenPiece.end - chosenPiece.start)}` : 'É o vídeo inteiro')}
                    </span>
                  </div>
                )}
              </div>
            )}
            {video && (
              <label className="check wide">
                <input type="checkbox" checked={d.settings.addToProject} onChange={(e) => updateSettings({ addToProject: e.target.checked })} />
                Pôr na mídia do projeto quando terminar (num projeto vazio, já entra na linha do tempo)
              </label>
            )}
          </div>

          <div className="row">
            <button className="btn xl primary dl-go" data-testid="dl-start" disabled={!d.settings.dest || !!pieceError} onClick={start}>
              {Icon.download} Baixar {chosenPiece ? 'pedaço do ' : ''}
              {video ? 'vídeo' : 'áudio'}
            </button>
            <button className="btn xl ghost" onClick={() => (clearAnalysis(), setText(''))}>
              Limpar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Caixa de horário (horas:minutos:segundos). Os números entram pela direita, como num cronômetro, e os dois
 * pontos aparecem sozinhos (13000 vira 1:30:00). Ao entrar nela, tudo fica selecionado para digitar por cima.
 * Ao sair, "1h30" ou "0:90:00" vira "1:30:00".
 */
function ClockInput({ value, onChange, testId }: { value: string; onChange: (v: string) => void; testId: string }) {
  // Entrou clicando: seleciona tudo ao soltar o botão (o Chromium tira a seleção feita no foco quando solta).
  const pickAll = useRef(false);
  return (
    <input
      className="input lg dl-clock"
      data-testid={testId}
      placeholder="0:00:00"
      value={value}
      onFocus={(e) => e.currentTarget.select()}
      onMouseDown={(e) => {
        pickAll.current = document.activeElement !== e.currentTarget;
      }}
      onMouseUp={(e) => {
        if (!pickAll.current) return;
        pickAll.current = false;
        e.preventDefault();
        e.currentTarget.select();
      }}
      onKeyDown={(e) => {
        // Apagar em cima dos dois pontos apaga o número do lado (os dois pontos voltam sozinhos).
        const el = e.currentTarget;
        const at = el.selectionStart;
        if (at === null || at !== el.selectionEnd) return;
        if (e.key === 'Backspace' && el.value[at - 1] === ':') el.setSelectionRange(at - 1, at - 1);
        else if (e.key === 'Delete' && el.value[at] === ':') el.setSelectionRange(at + 1, at + 1);
      }}
      onChange={(e) => {
        const el = e.currentTarget;
        const typed = el.value;
        const masked = maskClock(typed);
        const shown = masked ?? value; // passou de 6 números: a tecla não entra
        if (shown !== typed) {
          // O cursor fica com os mesmos números à direita dele (a máscara cresce pela esquerda).
          const after = typed.slice(el.selectionStart ?? typed.length).replace(/\D/g, '').length;
          el.value = shown;
          const at = caretForDigits(shown, after);
          el.setSelectionRange(at, at);
        }
        if (masked !== null) onChange(masked);
      }}
      onBlur={() => {
        const s = parseClock(value);
        if (s !== null) onChange(clockText(s));
      }}
    />
  );
}

/** A hora atual, renovada a cada `everyMs` (0: parada). Para mostrar há quanto tempo um download não anda. */
function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!everyMs) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

function DownloadList() {
  const d = useDownloads();
  const now = useNow(d.items.some(isActive) ? 5000 : 0);
  if (!d.items.length) return null;
  const finished = d.items.some((it) => !isActive(it) && it.status !== 'queued');
  return (
    <div className="dl-list" data-testid="dl-list">
      <div className="dl-list-head">
        <h3>Downloads</h3>
        {finished && (
          <button className="btn small ghost" onClick={clearFinished}>
            Limpar a lista
          </button>
        )}
      </div>
      {d.items.map((it) => (
        <DownloadRow key={it.id} it={it} now={now} />
      ))}
    </div>
  );
}

function DownloadRow({ it, now }: { it: DlItem; now: number }) {
  const active = isActive(it);
  const indeterminate = active && it.fraction === 0 && it.status !== 'processing';
  const stalled = active ? stalledFor(it, now) : 0;
  // Depois de um erro, de cancelar ou de "Trocar qualidade": baixar de novo no mesmo item, na qualidade escolhida aqui.
  const canRetry = it.status === 'error' || it.status === 'cancelled';
  const current = { mode: it.mode, res: it.res };
  const options = canRetry ? retryOptions(it.resolutions, current) : [];
  const [pick, setPick] = useState<string | null>(null);
  const chosen = options.find((o) => o.key === (pick ?? choiceKey(current))) ?? null;
  const changed = !!chosen && !sameChoice(chosen, current);
  const again = () => {
    retry(it.id, chosen ?? undefined);
    setPick(null);
  };
  return (
    <div className={`dl-item ${it.status}${stalled ? ' stalled' : ''}`} data-testid="dl-item" data-status={it.status} data-stalled={stalled ? 'true' : undefined}>
      {it.thumb ? <img src={it.thumb} alt="" /> : <div className="thumb-empty">{it.mode === 'audio' ? Icon.volume : Icon.image}</div>}
      <div className="dl-item-body">
        <div className="dl-title">{it.title}</div>
        <div className="dl-sub">
          {it.mode === 'audio' ? `Só áudio (MP3)${it.section ? ` · ${sectionLabel(it.section)}` : ''}` : `Vídeo MP4 · ${it.qualityLabel}`}
          {it.added && <span className="badge soft">Na mídia do projeto</span>}
        </div>
        {(active || it.status === 'queued') && (
          <div className={`progress ${indeterminate ? 'indeterminate' : ''}`}>
            <div style={{ width: `${Math.round(it.fraction * 100)}%` }} />
          </div>
        )}
        <div className={`dl-status ${it.status === 'error' ? 'err' : ''}`} data-testid="dl-status">
          {statusText(it)}
        </div>
        {stalled > 0 && (
          <div className="dl-warn" data-testid="dl-stalled">
            Parado há {humanEta(stalled)}: o site parou de mandar o vídeo (acontece mais nas qualidades altas). Espere um pouco ou clique em “Trocar qualidade”.
          </div>
        )}
        {it.status === 'error' && it.kept && (
          <div className="dl-kept" data-testid="dl-kept">
            O que já foi baixado ficou guardado: “Tentar de novo” continua de onde parou.
          </div>
        )}
        {it.addNote && <div className="dl-warn">{it.addNote}</div>}
        {canRetry && (
          <div className="dl-retry">
            <label htmlFor={`dl-retry-${it.id}`}>Baixar de novo em</label>
            <select id={`dl-retry-${it.id}`} className="input" data-testid="dl-retry-choice" value={chosen?.key ?? ''} onChange={(e) => setPick(e.target.value)}>
              {options.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <div className="dl-actions">
        {(active || it.status === 'queued') && (
          <>
            <button
              className={`btn ${stalled ? 'primary' : ''}`}
              data-testid="dl-switch"
              title="Para este download e deixa escolher outra qualidade (ou só o áudio), sem colar o link de novo"
              onClick={() => void switchQuality(it.id)}
            >
              {it.mode === 'audio' ? 'Trocar formato' : 'Trocar qualidade'}
            </button>
            <button className="btn" data-testid="dl-cancel" onClick={() => void cancel(it.id)}>
              Cancelar
            </button>
          </>
        )}
        {it.status === 'done' && it.path && (
          <>
            {it.mode === 'video' && !it.added && !it.adding && (
              <button className="btn primary" onClick={() => void addToProject(it.id)}>
                Pôr no projeto
              </button>
            )}
            <button className="btn" onClick={() => window.diretor?.showItem(it.path!)}>
              Mostrar na pasta
            </button>
          </>
        )}
        {(it.status === 'error' || it.status === 'cancelled') && (
          <>
            {it.update && (
              <button className="btn" onClick={() => void updateTool()}>
                Atualizar o baixador
              </button>
            )}
            <button className={`btn ${changed ? 'primary' : ''}`} data-testid="dl-retry" onClick={again}>
              {!changed || !chosen ? 'Tentar de novo' : chosen.mode === 'audio' ? 'Baixar só o áudio' : `Baixar em ${choiceLabel(chosen)}`}
            </button>
          </>
        )}
        {!active && it.status !== 'queued' && (
          <button className="btn icon ghost" title="Tirar da lista (o arquivo continua na pasta)" onClick={() => remove(it.id)}>
            ×
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Fotos para a IA: o chat busca fotos gratuitas sozinho (Openverse, sem chave). Com uma chave
 * gratuita do Pexels colada aqui, a busca usa o Pexels (fotos de banco, melhores para vídeo).
 * A chave fica salva só neste computador.
 */
function PhotoKeySection() {
  const s = useSession();
  const [show, setShow] = useState(false);
  const key = s.settings.pexelsKey;
  return (
    <div className="dl-form" data-testid="photo-key">
      <h2>{Icon.spark} Fotos para a IA</h2>
      <p className="hint">
        Peça no chat (ex.: “põe uma foto de barbearia escura”) e a IA busca em bancos de imagens gratuitos, baixa e importa na Mídia. Sem chave, ela usa o
        Openverse (imagens de licença aberta). Com uma chave gratuita do Pexels, as fotos vêm do Pexels (uso livre, sem crédito obrigatório).
      </p>
      <div className="dl-link">
        <input
          className="input"
          type={show ? 'text' : 'password'}
          placeholder="Chave de API do Pexels (opcional)"
          value={key}
          onChange={(e) => s.updateSettings({ pexelsKey: e.target.value.trim() })}
          data-testid="pexels-key"
          autoComplete="off"
          spellCheck={false}
        />
        <button className="btn" onClick={() => setShow(!show)} title={show ? 'Esconder a chave' : 'Mostrar a chave'}>
          {show ? Icon.eyeOff : Icon.eye}
        </button>
        <button
          className="btn"
          title="Abre pexels.com/api no navegador: entre (ou crie uma conta gratuita) e copie a sua chave (API key)."
          onClick={() => void window.diretor?.openUrl('https://www.pexels.com/api/')}
        >
          Pegar a chave
        </button>
      </div>
      <p className="hint">{key ? 'Chave guardada neste computador. A busca da IA usa o Pexels.' : 'Sem chave: a busca da IA usa o Openverse.'}</p>
    </div>
  );
}

function ToolFooter() {
  const d = useDownloads();
  const t = d.tool;
  if (!t) return null;
  return (
    <div className="dl-footer">
      <span>
        {t.unsupported
          ? 'Baixador indisponível neste sistema.'
          : t.installed
            ? `Baixador: yt-dlp ${t.version ?? ''}`.trim()
            : ''}
      </span>
      {t.error && <span className="err">{t.error}</span>}
      {t.installed && (
        <button className="btn small" disabled={!!t.busy || d.items.some(isActive)} onClick={() => void updateTool()} title="Os sites mudam com frequência; o baixador também se atualiza sozinho uma vez por dia.">
          {t.busy === 'updating' ? 'Atualizando…' : 'Atualizar o baixador'}
        </button>
      )}
    </div>
  );
}
