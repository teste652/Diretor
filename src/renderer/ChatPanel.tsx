import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { analyzeRequest, type BriefContext, composeBriefedPrompt } from '../core/briefing';
import { allStyles, parseLibrary, removeStyle, rulesFor, saveStyle, type StyleLibrary, toggleStyle } from '../core/styleLibrary';
import { describeOp } from '../core/operations';
import type { Proposal } from '../core/session';
import { bridgeStats } from './bridgeClient';
import { codexOptions, EFFORTS, type Effort, MODELS, type ModelOption, modelLabel } from '../shared/aiModels';
import { AI_APP, AI_LABEL, type AiKind, chat, type ChatImage, readImage, useChat } from './chat';
import { playback, session, useSession } from './store';
import { stepFocus } from '../core/stepFocus';
import type { ProposalStep } from '../core/session';
import { COPIED, connectOutcome, type ClaudeStatus, keepOutcome, type Outcome, quitHint, setupMessage, setupView } from './claudeSetupText';
import { Icon, showToast } from './ui';
import { useVoice, voice } from './voice';
import { scopedMessage, SegmentBar, StoryboardCard } from './StoryboardCard';
import { storyboards, useStoryboards } from './storyboards';

const STEP_LABEL: Record<string, string> = { waiting: 'na fila', draft: 'em rascunho', accepted: 'aceita', discarded: 'descartada', invalid: 'inválida' };

type FeedRow = { key: string; time: number; node: ReactNode };

export function ChatPanel() {
  const s = useSession();
  const ch = useChat();
  const [tab, setTab] = useState<AiKind>('claude');
  const [text, setText] = useState('');
  const [images, setImages] = useState<ChatImage[]>([]);
  const [showDesktop, setShowDesktop] = useState(false);
  const [dragging, setDragging] = useState(false);
  // Imagens ainda sendo lidas: Enviar espera, para a imagem não ficar para a próxima mensagem.
  const [loadingImages, setLoadingImages] = useState(0);
  // Com um trecho marcado na linha do tempo, o que a pessoa escreve vale só para ele (dá para desligar).
  const [scoped, setScoped] = useState(true);
  const sbs = useStoryboards();
  // Pedido de criar um vídeo com lacunas: o resumo aparece antes de ir para a IA.
  const [pending, setPending] = useState<{ text: string; images: ChatImage[]; ctx: BriefContext; kind: AiKind } | null>(null);
  const [briefOn, setBriefOn] = useState(briefingEnabled);
  const [, force] = useState(0);
  const feedRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Procura o Claude Code e o Codex ao abrir e quando a pessoa volta para o Diretor (pode ter acabado de instalar).
  useEffect(() => {
    void chat.refresh();
    const back = () => {
      if (document.visibilityState === 'visible') void chat.refresh();
    };
    window.addEventListener('focus', back);
    const t = setInterval(() => force((n) => n + 1), 15_000);
    return () => {
      window.removeEventListener('focus', back);
      clearInterval(t);
    };
  }, []);

  // Ctrl+Shift+D (em qualquer lugar) ou o botão do microfone: grava e transcreve no próprio
  // Diretor (Whisper local). Um clique grava, outro transcreve para a caixa do chat.
  const v = useVoice();
  const speak = () => {
    boxRef.current?.focus();
    void voice.toggle(
      (t) => setText((cur) => (cur ? cur.replace(/\s+$/, '') + ' ' : '') + t),
      (msg) => showToast(msg, true),
    );
  };
  // O ditado do Windows continua como alternativa, no botão direito do microfone.
  const dictateWindows = async () => {
    boxRef.current?.focus();
    const r = await window.diretor?.voiceDictate();
    if (!r || r.error) showToast(r?.error ?? 'O ditado por voz só funciona no aplicativo.', true);
  };
  useEffect(() => {
    const on = () => speak();
    window.addEventListener('diretor:dictate', on);
    return () => window.removeEventListener('diretor:dictate', on);
  }, []);

  const convo = ch.convos[tab];
  const cli = ch.cli[tab];
  const running = !!convo.runId;
  const lastActivity = s.activity[s.activity.length - 1]?.id ?? 0;
  const lastEntry = convo.entries[convo.entries.length - 1]?.id ?? 0;
  const p = s.openProposal;
  const req = s.contextRequest;
  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight });
  }, [lastActivity, lastEntry, running, tab, p?.id, p?.current, p?.status, req?.status, sbs.version]);

  const connected = Date.now() - bridgeStats.lastDesktopCallAt < 180_000;

  const addFiles = async (list: Iterable<Blob>) => {
    // Copia a lista antes de esperar: o seletor de arquivos é limpo logo depois e a esvaziaria.
    const files = [...list];
    if (!files.length) return;
    setLoadingImages((n) => n + 1);
    const got: ChatImage[] = [];
    let skipped = 0;
    try {
      for (const f of files) {
        const img = await readImage(f).catch(() => null);
        if (img) got.push(img);
        else skipped++;
      }
    } finally {
      setLoadingImages((n) => n - 1);
    }
    if (skipped) showToast('Só dá para mandar imagens (PNG, JPG, WEBP ou GIF) que abram normalmente.', true);
    if (got.length) setImages((cur) => [...cur, ...got].slice(0, 8));
  };

  const send = async () => {
    const t = text.trim();
    if (running) {
      // Enquanto a IA trabalha, o que a pessoa escreve vira nota: ela lê na próxima consulta ao editor.
      if (!t) return;
      s.addNote(t);
      setText('');
      return;
    }
    if (!t && !images.length) return;
    if (loadingImages > 0) {
      showToast('Espere a imagem carregar.');
      return;
    }
    if (!cli) {
      showToast(`Instale o ${AI_APP[tab]} primeiro (botão acima).`, true);
      return;
    }
    // Pedido preso a um trecho marcado: é um ajuste pontual, não um vídeo novo (não passa pelo resumo).
    const sc = scoped && t ? scopedMessage(t) : null;
    if (briefOn && t && !sc) {
      const ctx = briefContext(s);
      if (analyzeRequest(t, { ...ctx, style: rulesFor(loadLibrary()) }).needed) {
        setPending({ text: t, images, ctx, kind: tab });
        setText('');
        setImages([]);
        return;
      }
    }
    setText('');
    setImages([]);
    if (sc) await chat.send(tab, sc.text, images, sc.shown);
    else await chat.send(tab, t, images);
  };
  const sendPending = async (finalText: string) => {
    if (!pending) return;
    const { kind, images: imgs } = pending;
    setPending(null);
    await chat.send(kind, finalText, imgs);
  };

  // Uma linha do tempo só: a conversa e o que acontece no editor (decisões, avisos), na ordem.
  // Os passos internos (ferramentas: "leu o projeto", "conferiu o editor"...) poluíam a conversa:
  // passos seguidos viram UMA linha discreta, com a lista completa no tooltip.
  const rows: FeedRow[] = [];
  let toolRun: typeof s.activity = [];
  const flushTools = () => {
    if (!toolRun.length) return;
    const last = toolRun[toolRun.length - 1];
    const text = toolRun.length > 1 ? `${last.text} · ${toolRun.length} passos` : last.text;
    rows.push({ key: `t${last.id}`, time: last.time, node: <div className="item tools" title={toolRun.map((a) => a.text).join('\n')}>{text}</div> });
    toolRun = [];
  };
  for (const a of s.activity.slice(-60)) {
    if (a.kind === 'tool') {
      toolRun.push(a);
      continue;
    }
    flushTools();
    rows.push({ key: `a${a.id}`, time: a.time, node: <div className={`item ${a.kind}`}>{a.text}</div> });
  }
  flushTools();
  rows.push(
    ...convo.entries.slice(-80).map((e) => ({
      key: `c${e.id}`,
      time: e.time,
      node: <ChatBubble kind={tab} e={e} />,
    })),
  );
  rows.sort((a, b) => a.time - b.time);

  const statusText = running
    ? `${AI_LABEL[tab]} está trabalhando…`
    : cli
      ? `${AI_LABEL[tab]} pronto`
      : cli === null
        ? `${AI_APP[tab]} não encontrado`
        : 'Procurando…';

  return (
    <div
      className={`panel chat-panel ${dragging ? 'dragging' : ''}`}
      id="editor-chat"
      data-testid="chat-panel"
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        void addFiles(e.dataTransfer.files);
      }}
    >
      <div className="assist-tabs">
        {(['claude', 'codex'] as AiKind[]).map((k) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)} data-testid={`ai-tab-${k}`}>
            {k === 'claude' ? Icon.chat : Icon.code} {AI_LABEL[k]}
          </button>
        ))}
      </div>
      <div className="status">
        <span data-testid="ai-status">{statusText}</span>
        {convo.entries.length > 0 && (
          <button className="btn ghost small" style={{ marginLeft: 'auto' }} onClick={() => {
              chat.reset(tab);
              storyboards.clear(tab);
            }} title="Começa uma conversa nova e apaga a antiga do computador (o projeto continua igual)" data-testid="ai-new">
            {Icon.newChat} Nova conversa
          </button>
        )}
      </div>
      {cli && <ModelBar key={tab} kind={tab} />}

      <div className="assist-scroll" ref={feedRef}>
        {/* O Claude Desktop continua funcionando: fica como alternativa, no alto, sem atrapalhar a conversa. */}
        {tab === 'claude' && (
          <div className="desktop-alt">
            <button className="btn ghost small" onClick={() => setShowDesktop((v) => !v)} data-testid="desktop-toggle">
              {showDesktop ? 'Fechar' : 'Usar pelo Claude Desktop'}
            </button>
            {connected && <span className="hint"> · Claude Desktop conectado</span>}
            {showDesktop && <ClaudeSetup />}
          </div>
        )}
        {cli === null && <InstallCard kind={tab} platform={ch.platform} />}
        {cli && convo.entries.length === 0 && (
          <p
            className="hint"
            style={{ padding: '0 14px' }}
            title="Ex.: “anima o título entrando de baixo”, “legenda do segundo 2 ao 5 dizendo…”. Ctrl+Shift+D para falar; cole ou arraste imagens."
          >
            {s.settings.autoApply ? 'Peça do seu jeito. A IA aplica na hora e Ctrl+Z desfaz.' : 'Peça do seu jeito. Tudo vem como rascunho para você ajustar.'}
          </p>
        )}
        {cli && convo.entries.length === 0 && (
          <div className="ai-suggestions" data-testid="ai-suggestions">
            <span className="hint">Por exemplo:</span>
            {suggestionsFor(s.view.clips.find((c) => c.id === s.selection.clipIds[0])?.kind, s.view.clips.length > 0).map((t) => (
              <button
                key={t}
                className="chip-btn ai-suggestion"
                title="Põe o pedido na caixa (você pode mudar antes de enviar)"
                onClick={() => {
                  setText(t);
                  boxRef.current?.focus();
                }}
              >
                {t}
              </button>
            ))}
          </div>
        )}
        <div className="feed">
          {rows.map((r) => (
            <Fragment key={r.key}>{r.node}</Fragment>
          ))}
          {running && (
            <div className="bubble assistant thinking" data-testid="ai-thinking">
              <span className="dots">
                <i />
                <i />
                <i />
              </span>
            </div>
          )}
        </div>

        {req?.status === 'pending' && (
          <div className="card stale">
            <span className="badge warn">Modo econômico</span>
            <h3>A IA quer ver mais do projeto</h3>
            <p>Para este pedido ela precisa de mais do que o modo econômico deixa. Só vão dados do projeto (texto e números); nenhuma imagem ou trecho de vídeo é enviado.</p>
            <div className="row">
              <button className="btn primary" onClick={() => s.answerContextRequest(true)}>
                Autorizar uma vez
              </button>
              <button className="btn" onClick={() => s.answerContextRequest(false)}>
                Recusar
              </button>
            </div>
          </div>
        )}

        {pending && !running && (
          <BriefCard
            key={pending.text}
            text={pending.text}
            ctx={pending.ctx}
            onSend={(t) => void sendPending(t)}
            onBack={() => {
              setText(pending.text);
              setImages(pending.images);
              setPending(null);
              boxRef.current?.focus();
            }}
          />
        )}

        <StoryboardCard kind={tab} />

        {p && <ProposalCard key={p.id} p={p} />}

      </div>

      <div className="composer chat-composer">
        <SegmentBar kind={tab} scoped={scoped} onScoped={setScoped} disabled={running} />
        {images.length > 0 && (
          <div className="attachments" data-testid="ai-attachments">
            {images.map((img, i) => (
              <div key={i} className="thumb">
                <img src={img.url} alt="" />
                <button title="Tirar" onClick={() => setImages((cur) => cur.filter((_, j) => j !== i))}>
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={boxRef}
          rows={2}
          data-testid="ai-input"
          placeholder={running ? `Nota para o ${AI_LABEL[tab]} (ele lê enquanto trabalha)…` : `Peça ao ${AI_LABEL[tab]}…`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            // Excel e Word copiam texto junto com uma imagem dele: nesse caso vale o texto.
            if (e.clipboardData.getData('text/plain')) return;
            const files = [...e.clipboardData.items].filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter((f): f is File => !!f);
            if (!files.length) return;
            e.preventDefault();
            void addFiles(files);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        {(v.download || v.phase !== 'idle') && (
          <p className="hint voice-hint" data-testid="voice-status">
            {v.download
              ? `Baixando o modelo de voz (uma vez só): arquivo ${v.download.index} de ${v.download.total}${v.download.totalBytes ? ` · ${Math.floor((v.download.gotBytes / v.download.totalBytes) * 100)}%` : ''}`
              : v.phase === 'recording'
                ? 'Gravando… clique no microfone (ou Ctrl+Shift+D) para transcrever.'
                : 'Transcrevendo…'}
          </p>
        )}
        <div className="composer-row">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            hidden
            onChange={(e) => {
              const files = e.target.files ? [...e.target.files] : [];
              e.target.value = '';
              void addFiles(files);
            }}
          />
          <button className="btn ghost icon" title="Mandar imagem (ou cole com Ctrl+V, ou arraste para cá)" onClick={() => fileRef.current?.click()} disabled={running} data-testid="ai-attach">
            {Icon.clip}
          </button>
          <button
            className={`btn icon ${v.phase === 'recording' ? 'rec' : 'ghost'}`}
            title={
              v.phase === 'recording'
                ? 'Parar e transcrever (Ctrl+Shift+D)'
                : 'Falar (Ctrl+Shift+D): grava e transcreve no próprio Diretor, sem sair do computador. Botão direito: ditado do Windows.'
            }
            disabled={v.phase === 'transcribing'}
            onClick={speak}
            onContextMenu={(e) => {
              e.preventDefault();
              void dictateWindows();
            }}
            data-testid="ai-mic"
          >
            {Icon.mic}
          </button>
          {/* Um clique liga ou desliga. Ligado (azul), a IA vê só o essencial e pede licença para ver mais. */}
          {/* Aplicar direto (pedido do Bruno): a IA não espera aprovação; Ctrl+Z desfaz. */}
          <button
            className={`btn ${s.settings.autoApply ? 'on' : ''}`}
            aria-pressed={s.settings.autoApply}
            onClick={() => {
              const on = !s.settings.autoApply;
              s.updateSettings({ autoApply: on });
              showToast(on ? 'Aplicar direto ligado: a edição da IA entra na hora e Ctrl+Z desfaz.' : 'Aplicar direto desligado: a edição da IA vira rascunho para você aceitar ou descartar.');
            }}
            title={
              s.settings.autoApply
                ? 'Ligado: a edição da IA entra na hora e Ctrl+Z desfaz. Clique para voltar ao rascunho com Aceitar/Descartar.'
                : 'Desligado: a edição da IA vira rascunho para você aceitar ou descartar. Clique para aplicar direto.'
            }
            data-testid="auto-apply"
          >
            Aplicar direto
          </button>
          <button
            className={`btn ${s.settings.economy ? 'on' : ''}`}
            aria-pressed={s.settings.economy}
            onClick={() => {
              const on = !s.settings.economy;
              s.updateSettings({ economy: on });
              showToast(on ? 'Modo econômico ligado: a IA vê só o essencial e pede licença para ver mais.' : 'Modo econômico desligado: a IA vê o projeto todo sem pedir licença, gastando mais do seu plano.');
            }}
            title={
              s.settings.economy
                ? 'Ligado: a IA vê só o essencial e pede licença para ver mais. Clique para desligar.'
                : 'Desligado: a IA vê o projeto todo sem pedir licença, gastando mais do seu plano. Clique para ligar.'
            }
            data-testid="eco-toggle"
          >
            Modo econômico
          </button>
          {/* Completar pedido: pedidos de criar um vídeo com lacunas passam por um resumo antes da IA. */}
          <button
            className={`btn ${briefOn ? 'on' : ''}`}
            aria-pressed={briefOn}
            onClick={() => {
              const on = !briefOn;
              setBriefOn(on);
              setBriefingEnabled(on);
              showToast(on ? 'Completar pedido ligado: pedidos de criar um vídeo mostram um resumo para você conferir antes da IA começar.' : 'Completar pedido desligado: tudo vai direto para a IA, do jeito que você escreveu.');
            }}
            title={
              briefOn
                ? 'Ligado: ao pedir um vídeo novo, o Diretor completa o que faltou (formato, duração, textos, fotos ou só vídeo...) e mostra o resumo antes de enviar. Clique para desligar.'
                : 'Desligado: tudo vai direto para a IA. Clique para o Diretor completar pedidos de vídeo novo antes de enviar.'
            }
            data-testid="brief-toggle"
          >
            Completar pedido
          </button>
          {/* Roteiro antes de montar: num vídeo novo, a IA mostra o plano em quadros para aprovar antes de editar. */}
          <button
            className={`btn ${sbs.on ? 'on' : ''}`}
            aria-pressed={sbs.on}
            onClick={() => {
              const on = !sbs.on;
              storyboards.setOn(on);
              showToast(on ? 'Roteiro antes ligado: num vídeo novo, a IA mostra o plano em quadros para você ajustar e aprovar antes de montar.' : 'Roteiro antes desligado: a IA monta o vídeo novo direto.');
            }}
            title={
              sbs.on
                ? 'Ligado: ao pedir um vídeo novo, a IA mostra o roteiro em quadros (o que entra em cada trecho) para você ajustar e aprovar antes de montar. Clique para desligar.'
                : 'Desligado: a IA monta o vídeo novo direto. Clique para ver o roteiro em quadros antes.'
            }
            data-testid="sb-toggle"
          >
            Roteiro antes
          </button>
          <span style={{ flex: 1 }} />
          {running ? (
            <button className="btn icon stop" title="Parar" onClick={() => chat.stop(tab)} data-testid="ai-stop">
              {Icon.stop}
            </button>
          ) : (
            <button className="btn primary icon" title="Enviar (Enter)" onClick={() => void send()} disabled={loadingImages > 0} data-testid="ai-send">
              {Icon.send}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const BRIEF_KEY = 'diretor.chat.completar';
function briefingEnabled(): boolean {
  try {
    return localStorage.getItem(BRIEF_KEY) !== 'off';
  } catch {
    return true;
  }
}
function setBriefingEnabled(on: boolean): void {
  try {
    localStorage.setItem(BRIEF_KEY, on ? 'on' : 'off');
  } catch {
    /* sem armazenamento */
  }
}

/** O que o resumo precisa saber do projeto (formato, Mídia e linha do tempo). */
function briefContext(s: ReturnType<typeof useSession>): BriefContext {
  const p = s.project;
  return {
    width: p.settings.width,
    height: p.settings.height,
    formatChosen: !!p.formatChosen,
    clipCount: p.clips.length,
    media: p.media.map((m) => ({ name: m.name, duration: m.duration, width: m.width, height: m.height, still: m.still, hasAudio: m.hasAudio })),
  };
}

/** Biblioteca de estilos (Dinâmico, Showreel, Logo com máscara e os da pessoa), guardada no computador. */
const STYLE_KEY = 'diretor.chat.estilos';
const LEGACY_STYLE_KEY = 'diretor.chat.estilo';
function loadLibrary(): StyleLibrary {
  try {
    return parseLibrary(JSON.parse(localStorage.getItem(STYLE_KEY) ?? 'null'), JSON.parse(localStorage.getItem(LEGACY_STYLE_KEY) ?? 'null'));
  } catch {
    return parseLibrary(null);
  }
}
function storeLibrary(lib: StyleLibrary): void {
  try {
    localStorage.setItem(STYLE_KEY, JSON.stringify(lib));
  } catch {
    /* sem armazenamento */
  }
}

const SOURCE_LABEL: Record<string, string> = { pedido: 'do seu pedido', projeto: 'do projeto', midia: 'da Mídia', padrao: 'suposição', resposta: 'sua resposta', estilo: 'estilo' };

/**
 * Resumo antes de enviar: o que o Diretor deduziu, as perguntas essenciais (no máximo 3, com
 * a opção recomendada já marcada) e cada item editável. Enviar manda o pedido + o resumo.
 */
function BriefCard({ text, ctx, onSend, onBack }: { text: string; ctx: BriefContext; onSend: (t: string) => void; onBack: () => void }) {
  const [lib, setLib] = useState(loadLibrary);
  const brief = useMemo(() => analyzeRequest(text, { ...ctx, style: rulesFor(lib) }), [text, ctx, lib]);
  const [naming, setNaming] = useState<string | null>(null);
  const changeLib = (next: StyleLibrary) => {
    setLib(next);
    storeLibrary(next);
  };
  const [answers, setAnswers] = useState<Record<string, string>>(() => Object.fromEntries(brief.questions.map((q) => [q.id, q.options[q.recommended].value])));
  const [other, setOther] = useState<Record<string, boolean>>({});
  const [edits, setEdits] = useState<Record<string, string>>({});
  return (
    <div className="card brief-card" data-testid="brief-card">
      <span className="badge">Completar pedido</span>
      <h3>Antes de enviar, confira o que a IA vai fazer</h3>
      <p className="hint">O que faltou no pedido eu completei. Os estilos ligados entram em todo vídeo novo. Ajuste o que quiser: a IA segue este resumo à risca.</p>
      <div className="brief-q" data-testid="brief-styles">
        <b>Estilos</b>
        <div className="brief-options">
          {allStyles(lib).map((st) => (
            <span key={st.id} className="brief-style">
              <button
                className={`chip-btn ${lib.selected.includes(st.id) ? 'on' : ''}`}
                aria-pressed={lib.selected.includes(st.id)}
                title={st.hint || st.rules.map((r) => r.label).join(', ')}
                onClick={() => changeLib(toggleStyle(lib, st.id))}
                data-testid={`brief-style-${st.id}`}
              >
                {st.name}
              </button>
              {!st.builtIn && (
                <button
                  className="brief-style-x"
                  title={`Apagar o estilo “${st.name}”`}
                  onClick={() => {
                    if (confirm(`Apagar o estilo “${st.name}”?`)) changeLib(removeStyle(lib, st.id));
                  }}
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
      </div>
      {brief.questions.map((q) => (
        <div key={q.id} className="brief-q" data-testid={`brief-q-${q.id}`}>
          <b>{q.question}</b>
          <span className="hint">{q.why}</span>
          <div className="brief-options">
            {q.options.map((o, i) => (
              <button
                key={o.label}
                className={`chip-btn ${!other[q.id] && answers[q.id] === o.value ? 'on' : ''}`}
                title={o.value}
                onClick={() => {
                  setOther((c) => ({ ...c, [q.id]: false }));
                  setAnswers((c) => ({ ...c, [q.id]: o.value }));
                }}
              >
                {o.label}
                {i === q.recommended ? ' ★' : ''}
              </button>
            ))}
            <button
              className={`chip-btn ${other[q.id] ? 'on' : ''}`}
              onClick={() => {
                setOther((c) => ({ ...c, [q.id]: true }));
                setAnswers((c) => ({ ...c, [q.id]: '' }));
              }}
            >
              Outra…
            </button>
          </div>
          {other[q.id] && (
            <input
              className="input"
              autoFocus
              placeholder="Escreva do seu jeito"
              value={answers[q.id] ?? ''}
              onChange={(e) => setAnswers((c) => ({ ...c, [q.id]: e.target.value }))}
            />
          )}
        </div>
      ))}
      <div className="brief-items">
        {brief.items.map((it) => (
          <label key={it.id} className="brief-item" data-testid={`brief-item-${it.id}`}>
            <span>
              {it.label} <i className={`brief-src ${it.source}`}>{SOURCE_LABEL[it.source]}</i>
            </span>
            <textarea className="input" rows={1} value={edits[it.id] ?? it.value} onChange={(e) => setEdits((c) => ({ ...c, [it.id]: e.target.value }))} title="Apague o texto para tirar este item do resumo" />
          </label>
        ))}
      </div>
      {brief.items.some((it) => it.source === 'estilo') &&
        (naming === null ? (
          <button
            className="btn small"
            style={{ alignSelf: 'flex-start' }}
            title="Guarda os itens de estilo deste resumo (com o que você mudou) como um estilo seu, para ligar com um clique nos próximos vídeos"
            onClick={() => setNaming('')}
            data-testid="brief-save-style"
          >
            Salvar como estilo…
          </button>
        ) : (
          <div className="row brief-name">
            <input className="input" autoFocus placeholder="Nome do estilo (ex.: Meu showreel)" value={naming} onChange={(e) => setNaming(e.target.value)} data-testid="brief-style-name" />
            <button
              className="btn small primary"
              disabled={!naming.trim()}
              onClick={() => {
                const rules = brief.items.filter((it) => it.source === 'estilo').map((it) => ({ id: it.id, label: it.label, value: edits[it.id] ?? it.value }));
                const next = saveStyle(lib, naming, rules, lib.selected);
                changeLib(next);
                setEdits((c) => Object.fromEntries(Object.entries(c).filter(([k]) => !k.startsWith('estilo-'))));
                setNaming(null);
                showToast(`Estilo “${naming.trim()}” guardado e ligado. Ele aparece nos próximos resumos.`);
              }}
              data-testid="brief-style-ok"
            >
              Guardar
            </button>
            <button className="btn small ghost" onClick={() => setNaming(null)}>
              Cancelar
            </button>
          </div>
        ))}
      <div className="row">
        <button className="btn primary" onClick={() => onSend(composeBriefedPrompt(text, brief, answers, edits))} data-testid="brief-send">
          Enviar com este resumo
        </button>
        <button className="btn" onClick={() => onSend(text)} title="Manda só o que você escreveu, sem o resumo" data-testid="brief-raw">
          Enviar como escrevi
        </button>
        <button className="btn ghost" onClick={onBack} title="Volta o pedido para a caixa de texto" data-testid="brief-back">
          Voltar e editar
        </button>
      </div>
    </div>
  );
}

/**
 * Modelo e raciocínio, sempre à vista no alto do chat, e o modelo que de fato respondeu
 * (o Claude Code informa em cada resposta). A troca vale a partir da próxima mensagem.
 */
function ModelBar({ kind }: { kind: AiKind }) {
  const ch = useChat();
  const pref = ch.prefs[kind];
  // Modelo que pode gastar créditos extras: só depois de a pessoa ler o aviso e confirmar.
  const [confirming, setConfirming] = useState<ModelOption | null>(null);
  const models = kind === 'codex' ? codexOptions(ch.codexModels) : MODELS[kind];
  const current = models.find((m) => m.id === pref.model) ?? models[0];
  const effort = EFFORTS.find((e) => e.id === pref.effort) ?? EFFORTS[1];
  const defaultIs = kind === 'claude' ? ch.defaultIs.claude : (ch.codexModel ?? undefined);
  const seen = kind === 'claude' ? ch.seen.claude : undefined;
  // Com o modelo do padrão já conhecido, a opção fica curta ("Padrão (Opus 5.5)") para caber inteira na caixa.
  const optionText = (m: ModelOption) => (m.id === 'default' && defaultIs ? `Padrão (${modelLabel(defaultIs)})` : m.label);
  const nextMessage = () => {
    if (chat.running(kind)) showToast('A troca vale a partir da próxima mensagem.');
  };
  const pickModel = (id: string) => {
    const m = models.find((x) => x.id === id);
    if (!m || m.id === pref.model) return setConfirming(null);
    if (m.credits) return setConfirming(m);
    setConfirming(null);
    chat.setPref(kind, { model: m.id });
    nextMessage();
  };
  return (
    <div className="model-bar" data-testid="ai-model-bar">
      <div className="model-row">
        <label className="model-field">
          <span>Modelo</span>
          <select className="input" value={confirming?.id ?? current.id} onChange={(e) => pickModel(e.target.value)} title={current.hint} data-testid="ai-model">
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {optionText(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="model-field">
          <span>Raciocínio</span>
          <select
            className="input"
            value={pref.effort}
            onChange={(e) => {
              chat.setPref(kind, { effort: e.target.value as Effort });
              nextMessage();
            }}
            title={effort.hint}
            data-testid="ai-effort"
          >
            {EFFORTS.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {confirming ? (
        <div className="model-warn" data-testid="ai-credits-warn">
          <p>
            O <b>{confirming.label}</b> é o modelo mais capaz, mas, dependendo do seu plano, cada mensagem gasta <b>créditos extras</b> da conta, e não o limite do plano. Pelo
            Diretor, o Claude Code não pergunta antes de cobrar.
          </p>
          <div className="row">
            <button
              className="btn primary small"
              onClick={() => {
                chat.setPref(kind, { model: confirming.id });
                setConfirming(null);
                nextMessage();
              }}
              data-testid="ai-credits-ok"
            >
              Usar o {confirming.label}
            </button>
            <button className="btn small" onClick={() => setConfirming(null)} data-testid="ai-credits-cancel">
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        // Só o que muda alguma coisa: o modelo que respondeu e o aviso de créditos (a explicação de cada um fica no tooltip).
        (seen || current.credits) && (
        <p className={`model-hint ${current.credits ? 'warn' : ''}`} data-testid="ai-model-hint" title={current.credits ? undefined : current.hint}>
          {seen && (
            <>
              Última resposta: <b data-testid="ai-model-seen">{modelLabel(seen)}</b>
              {current.credits ? ' · ' : ''}
            </>
          )}
          {current.credits ? `${current.label}: dependendo do plano, cada mensagem gasta créditos extras.` : ''}
        </p>
        )
      )}
    </div>
  );
}

function ChatBubble({ kind, e }: { kind: AiKind; e: import('./chat').ChatEntry }) {
  const [busy, setBusy] = useState(false);
  if (e.role === 'user')
    return (
      <div className="bubble user" data-testid="ai-msg-user">
        {e.images && e.images.length > 0 && (
          <div className="bubble-images">
            {e.images.map((u, i) => (
              <img key={i} src={u} alt="" />
            ))}
          </div>
        )}
        {e.text && <Markdown text={e.text} />}
      </div>
    );
  if (e.role === 'assistant')
    return (
      <div className="bubble assistant" data-testid="ai-msg-assistant">
        <Markdown text={e.text} />
      </div>
    );
  return (
    <div className={`bubble ${e.role}`} data-testid={`ai-msg-${e.role}`}>
      {e.text}
      {(e.git || e.login || (e.updateCodex && chat.get().platform === 'win32')) && (
        <div className="row" style={{ marginTop: 6 }}>
          <button
            className="btn small"
            disabled={busy}
            data-testid={e.git ? 'ai-install-git' : e.updateCodex ? 'ai-update-codex' : undefined}
            onClick={async () => {
              setBusy(true);
              const r = await window.diretor?.aiTerminal(kind, e.git ? 'git' : e.updateCodex ? 'update' : 'login');
              setBusy(false);
              if (r?.error) showToast(r.error, true);
            }}
          >
            {e.git ? 'Instalar o Git' : e.updateCodex ? 'Atualizar Codex' : 'Entrar na conta'}
          </button>
        </div>
      )}
    </div>
  );
}

/** O básico de Markdown que as respostas usam: parágrafos, listas, **negrito** e `código`. */
function Markdown({ text }: { text: string }) {
  const item = /^\s*(?:[-*•]|\d+[.)])\s+/;
  return (
    <>
      {text.split(/\n{2,}/).map((block, i) => {
        const lines = block.split('\n').filter((l) => l.trim());
        if (lines.length && lines.every((l) => item.test(l)))
          return (
            <ul key={i}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(item, ''))}</li>
              ))}
            </ul>
          );
        return (
          <p key={i}>
            {lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {inline(l.replace(/^#{1,6}\s+/, ''))}
              </Fragment>
            ))}
          </p>
        );
      })}
    </>
  );
}

function inline(s: string): ReactNode[] {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
      <strong key={i}>{part.slice(2, -2)}</strong>
    ) : part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
      <code key={i}>{part.slice(1, -1)}</code>
    ) : (
      part
    ),
  );
}

/** Sem o Claude Code (ou o Codex): um botão instala e já abre o login, numa janela do PowerShell. */
function InstallCard({ kind, platform }: { kind: AiKind; platform: string }) {
  const [opened, setOpened] = useState(false);
  const plan = kind === 'claude' ? 'Pro ou Max' : 'ChatGPT Plus ou maior';
  const open = async (action: 'install' | 'login') => {
    const r = await window.diretor?.aiTerminal(kind, action);
    if (r?.error) showToast(r.error, true);
    else setOpened(true);
  };
  return (
    <div className="card" data-testid="ai-install">
      <h3 style={{ marginTop: 0 }}>Instalar o {AI_APP[kind]}</h3>
      <p>
        O chat usa o {AI_APP[kind]} instalado neste computador, com a sua assinatura ({plan}). Não precisa de chave nem de pagar à parte.
      </p>
      {platform === 'win32' ? (
        <>
          <ol className="setup-steps">
            <li>Clique em Instalar. Abre uma janela azul que instala e depois pede para entrar na sua conta.</li>
            <li>Entre na conta e feche a janela.</li>
            <li>Volte para o Diretor: o chat aparece sozinho.</li>
          </ol>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => void open('install')} data-testid="ai-install-btn">
              Instalar
            </button>
            <button className="btn" onClick={() => void chat.refresh()}>
              Já instalei
            </button>
          </div>
          {opened && <p className="hint">Quando terminar na janela azul, volte aqui. Se não aparecer, clique em “Já instalei”.</p>}
        </>
      ) : (
        <p className="hint">
          Instale pelo terminal ({kind === 'claude' ? 'curl -fsSL https://claude.ai/install.sh | bash' : 'npm install -g @openai/codex'}), entre na conta e abra o Diretor de novo.
        </p>
      )}
    </div>
  );
}

/** 1:05 ou 0:07: onde a etapa começa, ao lado dela. */
function fmtStepTime(t: number): string {
  const sec = Math.floor(t);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

/**
 * Clicar numa etapa da proposta leva a prévia ao trecho dela (um pouco antes, para ver a mudança chegando)
 * e escolhe os clipes que ela mexe na linha do tempo. A etapa em rascunho já aparece aplicada na prévia.
 */
export function showStep(st: ProposalStep): void {
  const view = session.view;
  const where = stepFocus(st.ops.length ? st.ops : st.requested, view, session.project);
  if (!where) return;
  const fps = view.settings.fps;
  const lead = where.end - where.start > 1 ? 0 : Math.min(0.5, where.start);
  playback.set({ playing: false });
  playback.seek(Math.round((where.start - lead) * fps) / fps);
  if (where.clipIds.length) session.setSelection({ clipIds: where.clipIds });
}

function ProposalCard({ p }: { p: Proposal }) {
  const s = useSession();
  const step = p.steps[p.current];
  const stale = p.status === 'stale';
  // Trava curta quando a etapa muda: um clique duplo em Aceitar não decide a próxima etapa sem você vê-la.
  const [locked, setLocked] = useState(false);
  const [sentToChat, setSentToChat] = useState(false);
  // Proposta feita no chat do Diretor: "Refazer" já pede ao mesmo assistente (se ele não estiver ocupado).
  // Feita pelo Claude Desktop: só registra o pedido, e ele recebe na próxima consulta.
  const redo = async () => {
    s.requestRedo(p.id);
    const k = chat.ownerOf(p.id);
    if (k && chat.get().cli[k] && !chat.running(k)) setSentToChat(await chat.send(k, 'Refaça a proposta desatualizada com o contexto atual.'));
  };
  useEffect(() => {
    setLocked(true);
    const t = setTimeout(() => setLocked(false), 500);
    return () => clearTimeout(t);
  }, [p.id, step?.id, p.status]);
  return (
    <div className={`card ${stale ? 'stale' : 'draft'}`} data-testid="proposal-card">
      <div className="row">
        <span style={{ color: 'var(--accent)' }}>{Icon.spark}</span>
        {stale ? <span className="badge warn">Desatualizado</span> : <span className="badge">Rascunho</span>}
        <span className="hint" style={{ marginLeft: 'auto' }}>
          Etapa {Math.min(p.current + 1, p.steps.length)} de {p.steps.length}
        </span>
      </div>
      <h3>{p.title}</h3>
      {p.summary && <p>{p.summary}</p>}
      {stale && <p style={{ color: 'var(--warn)' }}>{p.staleReason}</p>}
      <div className="steps">
        {p.steps.map((st, i) => {
          const where = st.status === 'discarded' || st.status === 'invalid' ? null : stepFocus(st.ops.length ? st.ops : st.requested, s.view, s.project);
          return (
            <button
              type="button"
              key={st.id}
              className={`step ${st.status === 'draft' && !stale ? 'draft' : ''} ${where ? 'focusable' : ''}`}
              title={`${st.requested.map(describeOp).join(' · ')}${where ? '\nClique para ver este trecho na prévia.' : ''}`}
              disabled={!where}
              onClick={() => showStep(st)}
              data-testid="proposal-step"
            >
              <span>
                {i + 1}. {st.label}
                {st.manualOps.length > 0 && ' (ajustada)'}
              </span>
              <span className="st">
                {where && <span className="step-time">{fmtStepTime(where.start)}</span>}
                {STEP_LABEL[st.status]}
              </span>
            </button>
          );
        })}
      </div>
      {stale ? (
        <div className="row">
          <button className="btn primary" disabled={p.redoRequested || locked} onClick={() => void redo()}>
            {p.redoRequested ? 'Pedido registrado' : 'Refazer com contexto atual'}
          </button>
          <button className="btn" disabled={locked} onClick={() => s.discardStep(p.id)}>
            Descartar
          </button>
          {p.redoRequested && !sentToChat && <p className="hint" style={{ width: '100%', margin: '4px 0 0' }}>Se a IA estiver esperando, ela refaz sozinha. Se não, escreva “refaz” no chat.</p>}
        </div>
      ) : (
        step?.status === 'draft' && (
          <div className="decision">
            <button className="btn primary lg" disabled={locked} onClick={() => s.acceptStep(p.id)} data-testid="accept">
              Aceitar
            </button>
            <button
              className="btn lg"
              disabled={locked}
              onClick={() => {
                // Os ajustes à mão vão junto com o rascunho: pergunta antes.
                const n = step.manualMarks.length;
                if (n && !confirm(n === 1 ? 'Descartar também o seu ajuste neste rascunho?' : `Descartar também os seus ${n} ajustes neste rascunho?`)) return;
                s.discardStep(p.id);
              }}
              data-testid="discard"
            >
              Descartar
            </button>
            <button className={`btn lg ${s.adjustMode ? 'on' : 'outline-accent'}`} onClick={() => s.setAdjustMode(!s.adjustMode)} title="Edições à mão vão para o rascunho">
              {Icon.sliders} {s.adjustMode ? 'Ajustando…' : 'Ajustar na linha do tempo'}
            </button>
          </div>
        )
      )}
    </div>
  );
}

/** Liga o Claude Desktop ao Diretor com um clique, sem editar arquivo à mão. */
function ClaudeSetup() {
  const api = window.diretor;
  const [st, setSt] = useState<ClaudeStatus | null>(null);
  const [result, setResult] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const mac = /Mac/.test(navigator.userAgent);
  // A conferência pode demorar (o PowerShell, no Windows): vale só a resposta mais nova, e nenhuma
  // pedida antes do último Conectar (ela leu o arquivo antes da gravação).
  const asked = useRef(0);
  const shown = useRef(0);
  const refresh = (fresh = false) => {
    if (!api) return;
    const id = ++asked.current;
    api.claudeStatus(fresh).then(
      (next) => {
        if (id <= shown.current) return;
        shown.current = id;
        setSt(next);
        setResult((r) => keepOutcome(r, next));
      },
      () => undefined,
    );
  };
  // Confere de novo de tempos em tempos: o Claude pode ser fechado, aberto ou instalado com o cartão na tela.
  // E na hora em que a pessoa volta para o Diretor (por exemplo, depois de fechar o Claude Desktop).
  useEffect(() => {
    refresh();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 5000);
    const back = () => {
      if (document.visibilityState === 'visible') refresh(true);
    };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, []);
  if (!api || !st) return null;

  const view = setupView(st);
  const quit = quitHint(mac);
  const connect = async () => {
    setBusy(true);
    try {
      const reply = await api.connectClaude();
      shown.current = asked.current;
      setResult(connectOutcome(reply, st.claudeRunning, mac));
    } catch (e) {
      setResult({ tone: 'error', text: `Não consegui conectar: ${(e as Error).message}` });
    } finally {
      setBusy(false);
      refresh();
    }
  };
  const copy = async () => {
    await api.copyClaudeConfig();
    showToast(COPIED);
  };
  const done = result ? result.tone === 'ok' : view.kind === 'ready';
  const file = result?.file ?? (!result && view.kind === 'broken' ? view.file : undefined);
  const message = result ? result.text : setupMessage(view, mac);

  return (
    <div className={`card ${done ? 'draft' : ''}`} data-testid="claude-setup">
      <h3 style={{ marginTop: 0 }}>{done ? 'Claude Desktop configurado' : 'Conectar ao Claude Desktop'}</h3>
      <p data-testid="claude-setup-msg" style={result && result.tone !== 'ok' ? { color: 'var(--warn)' } : undefined}>
        {message}
      </p>
      {!result && view.kind === 'steps' && (
        <ol className="setup-steps">
          <li>Feche o Claude Desktop por completo ({quit}).</li>
          <li>Clique em Conectar.</li>
          <li>Abra o Claude Desktop de novo.</li>
        </ol>
      )}
      {!done && st.claudeRunning && view.kind === 'steps' && (
        <p style={{ color: 'var(--warn)' }} data-testid="claude-running">
          O Claude Desktop ainda está aberto. Feche ele {result ? `por completo (${quit}) ` : ''}antes de conectar: aberto, ele pode desfazer a
          mudança.
        </p>
      )}
      {!st.serverFound && <p style={{ color: 'var(--warn)' }}>O servidor do Claude não está na pasta do Diretor. Instale o Diretor de novo.</p>}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {!done && view.kind !== 'broken' && (
          <button className="btn primary" disabled={busy} onClick={() => void connect()} data-testid="claude-connect">
            {busy ? 'Conectando…' : 'Conectar'}
          </button>
        )}
        <button className="btn" onClick={() => void copy()} data-testid="claude-copy" title="Para colar à mão no claude_desktop_config.json">
          Copiar configuração
        </button>
        {file && (
          <button className="btn ghost" onClick={() => void api.showItem(file)}>
            Mostrar o arquivo
          </button>
        )}
      </div>
    </div>
  );
}

/** Pedidos de exemplo para a caixa vazia, pelo que está escolhido: ensinam o que a IA sabe fazer. */
export function suggestionsFor(kind: string | undefined, hasClips: boolean): string[] {
  if (kind === 'title' || kind === 'caption')
    return ['Faz esse texto subir suave no começo e sumir no fim', 'Deixa esse texto amarelo com contorno preto', 'Põe esse texto em 3D girando devagar'];
  if (kind === 'video') return ['Deixa esse vídeo com cor de cinema', 'Dá um zoom lento nesse vídeo', 'Congela o último quadro por 2 segundos'];
  if (kind === 'image' || kind === 'shape') return ['Faz isso entrar pela esquerda', 'Deixa isso pulsando devagar', 'Gira isso em 3D como um cartão'];
  if (hasClips) return ['Tira o trecho de 0:10 a 0:15', 'Põe Dissolver em todas as emendas', 'Exporta para o TikTok e para o YouTube'];
  return ['Busca fotos de praia e põe na mídia', 'Põe um título "Bem-vindo" no começo'];
}
