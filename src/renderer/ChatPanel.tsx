import { Fragment, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { analyzeRequest, type BriefContext, composeBriefedPrompt, isCreationRequest } from '../core/briefing';
import { appliedSince, type Flow, type FlowView, flowSteps, flowView, scrollForCard } from '../core/chatFlow';
import { allStyles, parseLibrary, removeStyle, rulesFor, saveStyle, type StyleLibrary, toggleStyle } from '../core/styleLibrary';
import { describeOp } from '../core/operations';
import type { Proposal } from '../core/session';
import { tagNotes, withTagNotes } from '../core/tags';
import { type Project, projectDuration } from '../core/model';
import { activityInTab, proposalInTab } from './chatScope';
import { peekProjects, stepsChangePrompt, stepWhere } from '../core/stepChange';
import { PartViewer, type ViewerPart } from './PartViewer';
import { bridgeStats } from './bridgeClient';
import { chosenModelLabel, codexOptions, EFFORTS, type Effort, MODELS, type ModelOption, modelLabel } from '../shared/aiModels';
import { AI_APP, AI_LABEL, type AiKind, chat, type ChatImage, readImage, useChat } from './chat';
import { chatRooms } from './chatRooms';
import { playback, session, useMarks, useSession } from './store';
import { markedRange } from './timelineLogic';
import { fmtClock } from '../core/storyboard';
import { COPIED, connectOutcome, type ClaudeStatus, keepOutcome, type Outcome, quitHint, setupMessage, setupView } from './claudeSetupText';
import { Icon, showToast } from './ui';
import { useVoice, voice } from './voice';
import { scopedMessage, SegmentBar, StoryboardCard } from './StoryboardCard';
import { storyboards, useStoryboards } from './storyboards';
import { clock, outside, useOutside } from './outside';
import { StyleBar } from './StyleBar';
import { styles } from './stylesStudio';

const STEP_LABEL: Record<string, string> = { waiting: 'na fila', draft: 'em rascunho', accepted: 'aceita', discarded: 'descartada', invalid: 'inválida' };

type FeedRow = { key: string; time: number; node: ReactNode };

/** Uma conversa por projeto: trocar de projeto troca o painel inteiro. */
export function ChatPanel() {
  return <ProjectChat key={useChat().room} />;
}

/** Como o useState, mas o valor fica com a conversa do projeto: o que estava escrito na caixa volta quando ele abre de novo. */
function useKept<T>(name: string, initial: T) {
  const [panel] = useState(() => chatRooms.current().panel);
  const [value, set] = useState<T>(() => (name in panel ? (panel[name] as T) : initial));
  panel[name] = value;
  return [value, set] as const;
}

/** Na conversa aparece o que a pessoa escreveu e uma linha com o estilo que foi junto. */
const withStyle = (shown: string, st: { label: string } | null) => (st ? `${shown}\n\n✓ **Estilo:** ${st.label}`.trim() : shown);

function ProjectChat() {
  const s = useSession();
  const ch = useChat();
  const [tab, setTab] = useKept<AiKind>('tab', 'claude');
  const [text, setText] = useKept('text', '');
  const [images, setImages] = useKept<ChatImage[]>('images', []);
  const [showDesktop, setShowDesktop] = useState(false);
  const [dragging, setDragging] = useState(false);
  // Imagens ainda sendo lidas: Enviar espera, para a imagem não ficar para a próxima mensagem.
  const [loadingImages, setLoadingImages] = useState(0);
  // Com um trecho marcado na linha do tempo, o que a pessoa escreve vale só para ele (dá para desligar).
  const [scoped, setScoped] = useState(true);
  // O trecho marcado (clique num trecho do roteiro, I e O): a caixa diz que o que for escrito vale só para ele.
  const seg = markedRange(useMarks());
  const sbs = useStoryboards();
  const out = useOutside();
  // Pedido de criar um vídeo com lacunas: o resumo aparece antes de ir para a IA.
  const [pending, setPending] = useKept<{ text: string; images: ChatImage[]; ctx: BriefContext; kind: AiKind } | null>('pending', null);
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
  // Diretor (Parakeet local). Um clique grava, outro transcreve para a caixa do chat.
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
  // "Pedir algo nesta etiqueta" (menu da etiqueta na linha do tempo): o começo do pedido entra na caixa.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ text: string; handled: boolean }>).detail;
      d.handled = true;
      setText((cur) => (cur ? cur.replace(/\s+$/, '') + ' ' : '') + d.text);
      // Foco já, para a primeira tecla não cair na linha do tempo (Espaço tocaria o vídeo); o cursor vai para o fim depois.
      boxRef.current?.focus();
      requestAnimationFrame(() => {
        const el = boxRef.current;
        if (el) el.setSelectionRange(el.value.length, el.value.length);
      });
    };
    window.addEventListener('diretor:chat-insert', on);
    return () => window.removeEventListener('diretor:chat-insert', on);
  }, []);

  const convo = ch.convos[tab];
  const cli = ch.cli[tab];
  const running = !!convo.runId;
  const lastActivity = s.activity[s.activity.length - 1]?.id ?? 0;
  const lastEntry = convo.entries[convo.entries.length - 1]?.id ?? 0;
  const open = s.openProposal;
  // A proposta pertence ao chat que a enviou (ou ao Claude Desktop, dentro da aba Claude).
  const owners = { ownerOf: chat.ownerOf };
  const p = open && proposalInTab(open.id, tab, owners) ? open : undefined;
  const req = s.contextRequest;

  // Pedido de vídeo novo em andamento (por conversa): guia as etapas e diz o que fazer agora.
  const [flows, setFlows] = useKept<Partial<Record<AiKind, Flow>>>('flows', {});
  const flow = flows[tab] ?? null;
  const startFlow = (kind: AiKind, brief: boolean, at = Date.now()) =>
    setFlows((f) => ({ ...f, [kind]: { steps: flowSteps({ brief, storyboard: storyboards.get().on, autoApply: session.settings.autoApply }), startedAt: at } }));
  const endFlow = (kind: AiKind) =>
    setFlows((f) => {
      const next = { ...f };
      delete next[kind];
      return next;
    });
  const sb = storyboards.forTab(tab);
  const sbState = sb && sb.status !== 'discarded' && (sb.status === 'pending' || (flow && sb.createdAt >= flow.startedAt)) ? sb.status : null;
  const briefWaiting = !!pending && !running && pending.kind === tab;
  const step = p?.steps[p.current];
  const guide: FlowView | null = flowView({
    flow,
    briefPending: briefWaiting,
    running,
    storyboard: sbState,
    ...(sbState === 'pending' && sb?.preview ? { storyboardShots: true } : {}),
    proposal: p ? (p.status === 'stale' ? 'stale' : step?.status === 'draft' ? 'draft' : null) : null,
    proposalStep: p ? { current: Math.min(p.current + 1, p.steps.length), total: p.steps.length } : undefined,
    contextRequest: req?.status === 'pending',
    applied: flow ? appliedSince(s.activity, sbState === 'approved' && sb?.approvedAt ? sb.approvedAt : flow.startedAt) : 0,
    ai: AI_LABEL[tab],
    ...(sb && !sb.owner && sbState ? { outside: true, storyboardSent: !!sb.sent } : {}),
  });
  // Roteiro que chegou sem pedido de vídeo novo registrado (ex.: Completar pedido desligado): vira um.
  useEffect(() => {
    if (sb?.status === 'pending' && !flow) startFlow(tab, false, sb.createdAt);
  }, [sb?.id, sb?.status, flow, tab]);
  // Roteiro descartado (sem pedir outro): o pedido acabou. Vídeo montado: a barra some sozinha depois de um tempo.
  useEffect(() => {
    if (flow && !running && sb?.status === 'discarded' && sb.createdAt >= flow.startedAt) endFlow(tab);
  }, [sb?.status, running, flow, tab]);
  useEffect(() => {
    if (guide?.turn !== 'done') return;
    const t = setTimeout(() => endFlow(tab), 15_000);
    return () => clearTimeout(t);
  }, [guide?.turn, tab]);

  // Rolagem automática. Quando aparece algo que pede uma ação sua (resumo, roteiro, rascunho,
  // licença), o chat desce (ou sobe) com animação até ele e o destaca. Sem nada pendente, segue
  // a conversa, a não ser que você tenha subido para ler uma mensagem antiga.
  const targetKey = guide?.target
    ? guide.target === 'brief'
      ? `brief:${pending?.text}`
      : guide.target === 'storyboard'
        ? `sb:${sb?.id}`
        : guide.target === 'proposal'
          ? `p:${p?.id}:${p?.current}:${p?.status}`
          : 'ctx'
    : null;
  const lastTarget = useRef<string | null>(null);
  const atBottom = useRef(true);
  // Onde está o cartão que pede a sua ação: na tela, acima ou abaixo (o guia mostra "Ver ↑/↓" quando saiu da tela).
  const [targetAt, setTargetAt] = useState<'in' | 'above' | 'below'>('in');
  const measureTarget = () => {
    const box = feedRef.current;
    const el = guide?.target ? box?.querySelector<HTMLElement>(`[data-flow-target="${guide.target}"]`) : null;
    if (!box || !el) return setTargetAt('in');
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setTargetAt(r.bottom < b.top + 48 ? 'above' : r.top > b.bottom - 48 ? 'below' : 'in');
  };
  const measuring = useRef(0);
  const goToTarget = (animate: boolean) => {
    const box = feedRef.current;
    const t = guide?.target;
    if (!box || !t) return;
    const el = box.querySelector<HTMLElement>(`[data-flow-target="${t}"]`);
    if (!el) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const top = scrollForCard({ top: r.top - b.top + box.scrollTop, bottom: r.bottom - b.top + box.scrollTop }, { scrollTop: box.scrollTop, height: box.clientHeight, reserved: 0 });
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollTo({ top, behavior: calm ? 'auto' : 'smooth' });
    setTargetAt('in');
    if (animate && !calm) highlight(el);
  };
  useEffect(() => {
    measureTarget();
  }, [targetKey, tab]);
  useEffect(() => {
    const box = feedRef.current;
    if (!box) return;
    if (targetKey && targetKey !== lastTarget.current) {
      lastTarget.current = targetKey;
      // Espera o cartão terminar de aparecer (altura certa) antes de rolar.
      setTimeout(() => goToTarget(true), 60);
      return;
    }
    const left = !!lastTarget.current && !targetKey;
    lastTarget.current = targetKey;
    if (targetKey) return; // um cartão esperando você: a tela não sai dele com mensagens novas
    if (left || atBottom.current) {
      atBottom.current = true;
      box.scrollTo({ top: box.scrollHeight, behavior: left ? 'smooth' : 'auto' });
    }
  }, [targetKey, lastActivity, lastEntry, running, tab, sbs.version]);

  const connected = Date.now() - bridgeStats.lastDesktopCallAt < 180_000;
  // A pessoa escolheu o Claude Desktop (o Claude de fora, ligado pelo conector): as mensagens da aba Claude vão para ele.
  const toOutside = tab === 'claude' && outside.goesOutside();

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
    if (toOutside) {
      // Para o Claude de fora: a mensagem fica na caixa dele (ele lê ao consultar o Diretor), e o Claude daqui não roda.
      if (images.length) return showToast('Imagens vão só para o Claude do Diretor. Para o Claude Desktop, mande a imagem pela conversa com ele.', true);
      if (!t || styles.notice(t)) return;
      const sc = scoped ? scopedMessage(t) : null;
      const st = await styles.take({ image: false });
      // Citou uma etiqueta: o pedido leva junto onde ela fica.
      outside.tell('message', withTagNotes(session.project, sc ? sc.text : t, t) + (st ? `\n\n${st.text}` : ''), {}, withStyle(sc ? sc.shown : t, st));
      setText('');
      atBottom.current = true;
      return;
    }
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
    // "Faz no estilo tal" sem dizer quais partes: elas aparecem na caixa para escolher, e o pedido vai no próximo Enviar.
    if (t && styles.notice(t)) return;
    // Pedido preso a um trecho marcado: é um ajuste pontual, não um vídeo novo (não passa pelo resumo).
    const sc = scoped && t ? scopedMessage(t) : null;
    // Pedido que cita uma etiqueta da linha do tempo: também é ajuste pontual, e leva junto onde ela fica.
    const tagged = t ? tagNotes(session.project, t) : null;
    if (briefOn && t && !sc && !tagged) {
      const ctx = briefContext(s);
      if (analyzeRequest(t, { ...ctx, style: rulesFor(loadLibrary()) }).needed) {
        setPending({ text: t, images, ctx, kind: tab });
        startFlow(tab, true);
        setText('');
        setImages([]);
        return;
      }
    }
    setText('');
    setImages([]);
    atBottom.current = true;
    // Vídeo novo sem o resumo: as etapas começam no roteiro (ou na montagem). Um pedido depois do
    // vídeo pronto encerra as etapas; no meio delas (ex.: respondendo a uma pergunta da IA), continuam.
    if (!sc && !tagged && t && isCreationRequest(t) && (!flow || guide?.turn === 'done')) startFlow(tab, false);
    else if (flow && guide?.turn === 'done') endFlow(tab);
    const st = await styles.take({ image: images.length < 8 });
    const all = st?.image ? [...images, st.image] : images;
    const plus = [tagged, st?.text].filter(Boolean).join('\n\n');
    const asked = sc ? sc.text : t;
    if (sc || plus) await chat.send(tab, plus ? `${asked}\n\n${plus}`.trim() : asked, all, withStyle(sc ? sc.shown : t, st));
    else await chat.send(tab, t, all);
  };
  const sendPending = async (finalText: string) => {
    if (!pending) return;
    const { kind, images: imgs, text: asked } = pending;
    setPending(null);
    atBottom.current = true;
    // Na conversa aparece o que você escreveu e uma linha sobre o resumo (a IA recebe tudo).
    const items = (finalText.match(/^- \*\*/gm) ?? []).length;
    const shown = finalText === asked ? asked : `${asked}\n\n✓ **Com o resumo do pedido** (${items} itens que você conferiu)`;
    const st = await styles.take({ image: imgs.length < 8 });
    if (st) await chat.send(kind, `${finalText}\n\n${st.text}`, st.image ? [...imgs, st.image] : imgs, withStyle(shown, st));
    else await chat.send(kind, finalText, imgs, finalText === asked ? undefined : shown);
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
    if (!activityInTab(a, tab, owners)) continue;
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

  const seenModel = tab === 'claude' ? ch.seen.claude : undefined;

  return (
    <div
      className={`panel chat-panel ${dragging ? 'dragging' : ''}`}
      id="editor-chat"
      data-testid="chat-panel"
      // Sem a linha de status: trabalhando, o aviso aparece na conversa; sem o programa, o cartão de instalar.
      data-ai={running ? 'busy' : cli ? 'ready' : cli === null ? 'missing' : 'searching'}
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
        {/* Nova conversa: só o ícone, no canto das abas (a dica diz o que faz). */}
        <button
          className="btn ghost icon ai-new"
          disabled={convo.entries.length === 0}
          onClick={() => {
            chat.reset(tab);
            storyboards.clear(tab);
            endFlow(tab);
          }}
          title={convo.entries.length ? 'Nova conversa: começa do zero e apaga a antiga do computador (o projeto continua igual)' : 'Nova conversa (esta já está vazia)'}
          aria-label="Nova conversa"
          data-testid="ai-new"
        >
          {Icon.newChat}
        </button>
      </div>
      {guide && <FlowGuide v={guide} at={targetAt} onGo={() => goToTarget(true)} />}

      <div
        className="assist-scroll"
        ref={feedRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          if (guide?.target && !measuring.current)
            measuring.current = requestAnimationFrame(() => {
              measuring.current = 0;
              measureTarget();
            });
        }}
      >
        {/* O Claude Desktop continua funcionando: fica como alternativa, no alto, sem atrapalhar a conversa. */}
        {tab === 'claude' && (
          <div className="desktop-alt">
            <button className="btn ghost small" onClick={() => setShowDesktop((v) => !v)} data-testid="desktop-toggle">
              {showDesktop ? 'Fechar' : 'Usar pelo Claude Desktop'}
            </button>
            {connected && <span className="hint"> · Claude Desktop conectado{out.listening > 0 ? ' (ouvindo)' : ''}</span>}
            {showDesktop && <ClaudeSetup />}
          </div>
        )}
        {cli === null && <InstallCard kind={tab} platform={ch.platform} />}
        {cli === undefined && (
          <p className="hint" style={{ padding: '0 14px' }} data-testid="ai-searching">
            Procurando o {AI_APP[tab]} neste computador…
          </p>
        )}
        {cli && convo.entries.length === 0 && !briefWaiting && (
          <p
            className="hint"
            style={{ padding: '0 14px' }}
            title="Ex.: “anima o título entrando de baixo”, “legenda do segundo 2 ao 5 dizendo…”. Ctrl+Shift+D para falar; cole ou arraste imagens."
          >
            {s.settings.autoApply ? 'Peça do seu jeito. A IA aplica na hora e Ctrl+Z desfaz.' : 'Peça do seu jeito. Tudo vem como rascunho para você ajustar.'}
          </p>
        )}
        {cli && convo.entries.length === 0 && !briefWaiting && (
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
            <div className="bubble assistant thinking" data-testid="ai-thinking" role="status">
              <span className="dots" aria-hidden>
                <i />
                <i />
                <i />
              </span>
              <span className="thinking-text">{AI_LABEL[tab]} está trabalhando…</span>
            </div>
          )}
        </div>

        {req?.status === 'pending' && (
          <div className="card stale" data-flow-target="context">
            <span className="badge warn">Modo econômico</span>
            <h3>A IA quer ver mais do projeto</h3>
            <p>Para este pedido ela precisa de mais do que o modo econômico deixa. Só vão dados do projeto (texto e números); nenhuma imagem ou trecho de vídeo é enviado.</p>
            <div className="row card-actions">
              <button className="btn primary next-action" onClick={() => s.answerContextRequest(true)}>
                Autorizar uma vez
              </button>
              <button className="btn" onClick={() => s.answerContextRequest(false)}>
                Recusar
              </button>
            </div>
          </div>
        )}

        {briefWaiting && pending && (
          <BriefCard
            key={pending.text}
            text={pending.text}
            ctx={pending.ctx}
            onSend={(t) => void sendPending(t)}
            onBack={() => {
              setText(pending.text);
              setImages(pending.images);
              setPending(null);
              endFlow(pending.kind);
              boxRef.current?.focus();
            }}
          />
        )}

        <StoryboardCard kind={tab} />

        {p && <ProposalCard key={p.id} p={p} kind={tab} />}

      </div>

      <div className={`composer chat-composer ${guide?.turn === 'you' && guide.target ? 'waiting' : ''}`}>
        {/* Para quem vai o que você escreve: um clique troca entre o Claude do Diretor e o Claude Desktop. Fica no canto, sempre à vista. */}
        {tab === 'claude' && (
          <button
            className={`ai-route ${toOutside ? 'outside' : ''}`}
            onClick={() => outside.setRoute(toOutside ? 'here' : 'outside')}
            title={
              toOutside
                ? 'O que você escreve vai para o Claude Desktop (o Claude do app, ligado ao Diretor). Ele recebe quando consultar o Diretor. Clique para voltar ao Claude do Diretor.'
                : `O que você escreve vai para o Claude que roda aqui dentro do Diretor. Clique para mandar para o Claude Desktop${out.listening > 0 ? ' (ele está esperando você)' : ''}.`
            }
            data-route={toOutside ? 'outside' : 'here'}
            data-testid="ai-route"
          >
            {out.listening > 0 && !toOutside && <i className="ai-route-dot" aria-hidden />}
            {toOutside ? 'Claude Desktop' : 'Claude Diretor'}
            <span aria-hidden>⇄</span>
          </button>
        )}
        <SegmentBar kind={tab} scoped={scoped} onScoped={setScoped} disabled={running && !toOutside} />
        <StyleBar />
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
          placeholder={
            toOutside
              ? seg && scoped
                ? `Como você quer o trecho ${fmtClock(seg[0])}–${fmtClock(seg[1])}? (vai para o Claude Desktop)`
                : 'Mensagem para o Claude Desktop…'
              : running
                ? `Nota para o ${AI_LABEL[tab]} (ele lê enquanto trabalha)…`
                : seg && scoped
                  ? `Como você quer o trecho ${fmtClock(seg[0])}–${fmtClock(seg[1])}? Escreva do seu jeito…`
                  : `Peça ao ${AI_LABEL[tab]}…`
          }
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
              ? `Baixando o modelo de voz (uma vez só)${v.download.totalBytes ? `: ${Math.floor((v.download.gotBytes / v.download.totalBytes) * 100)}% de ${Math.round(v.download.totalBytes / 1e6)} MB` : '…'}`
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
          {/* Pedido (como a IA trata o que você pede) e Modelo (modelo e raciocínio): dois menus, no lugar
              da barra de modelo no alto e do antigo botão Opções. */}
          <PedidoMenu
            briefOn={briefOn}
            onBrief={(on) => {
              setBriefOn(on);
              setBriefingEnabled(on);
            }}
          />
          {cli && <ModelMenu key={tab} kind={tab} seen={seenModel} />}
          <span style={{ flex: 1 }} />
          {running && !toOutside ? (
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

/**
 * Um menu que abre para cima, a partir de um botão da barra da caixa de texto: fecha com Esc ou
 * com um clique fora dele (inclusive no outro menu). Nunca passa do alto do painel do chat: com
 * pouco espaço, ele rola por dentro.
 */
function usePopup() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!open || !menu) return;
    const fit = () => {
      const panel = menu.closest('.chat-panel')?.getBoundingClientRect();
      const base = (menu.offsetParent as HTMLElement | null)?.getBoundingClientRect();
      if (panel && base) menu.style.maxHeight = `${Math.max(140, Math.floor(base.top - panel.top - 12))}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return { open, setOpen, ref, menuRef };
}

/**
 * Pedido: como a IA trata o que você pede, num menu que abre para cima, cada chave dizendo o que
 * faz e o botão contando quantas estão ligadas. Antes era o botão "Opções".
 */
function PedidoMenu({ briefOn, onBrief }: { briefOn: boolean; onBrief: (on: boolean) => void }) {
  const s = useSession();
  const sbs = useStoryboards();
  const { open, setOpen, ref, menuRef } = usePopup();
  const opts = [
    {
      id: 'auto-apply',
      name: 'Aplicar direto',
      on: s.settings.autoApply,
      set: (on: boolean) => s.updateSettings({ autoApply: on }),
      what: 'A edição da IA entra na hora e Ctrl+Z desfaz. Desligado, ela vira rascunho para você aceitar ou descartar.',
    },
    {
      id: 'eco-toggle',
      name: 'Modo econômico',
      on: s.settings.economy,
      set: (on: boolean) => s.updateSettings({ economy: on }),
      what: 'A IA vê só o essencial do projeto e pede licença para ver mais. Gasta menos do seu plano.',
    },
    {
      id: 'brief-toggle',
      name: 'Completar pedido',
      on: briefOn,
      set: onBrief,
      what: 'Num vídeo novo, mostra um resumo com o que faltou no pedido (formato, duração, textos...) para você conferir antes de enviar.',
    },
    {
      id: 'sb-toggle',
      name: 'Roteiro antes',
      on: sbs.on,
      set: (on: boolean) => storyboards.setOn(on),
      what: 'Num vídeo novo, a IA mostra o plano em quadros para você ajustar e aprovar antes de montar.',
    },
  ];
  const onCount = opts.filter((o) => o.on).length;
  return (
    <span className="chat-options" ref={ref}>
      <button
        className={`btn ghost chat-options-btn ${open ? 'on' : ''}`}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((v) => !v)}
        title={`Pedido: como a IA trata o que você pede. Ligadas: ${opts.filter((o) => o.on).map((o) => o.name).join(', ') || 'nenhuma'}.`}
        data-testid="chat-options"
      >
        {Icon.sliders}
        <span className="chat-options-label">Pedido</span>
        <span className="chat-options-count" aria-label={`${onCount} de ${opts.length} ligadas`}>
          {onCount}
        </span>
      </button>
      {open && (
        <div className="chat-options-menu" ref={menuRef} role="group" aria-label="Pedido" data-testid="chat-options-menu">
          <div className="chat-menu-head">
            <b>Pedido</b>
            <span>
              {onCount} de {opts.length} ligadas
            </span>
          </div>
          {opts.map((o) => (
            <button key={o.id} className={`chat-opt ${o.on ? 'on' : ''}`} aria-pressed={o.on} onClick={() => o.set(!o.on)} data-testid={o.id}>
              <span className="chat-opt-text">
                <b>{o.name}</b>
                <span>{o.what}</span>
              </span>
              <span className={`switch ${o.on ? 'on' : ''}`} aria-hidden>
                <i />
              </span>
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

/**
 * O guia do chat, fixo acima da conversa: as etapas do vídeo novo (Resumo, Roteiro, Montagem,
 * Revisão) e, em destaque, o que fazer agora. Clicar leva até o cartão onde está o botão.
 */
function FlowGuide({ v, at, onGo }: { v: FlowView; at: 'in' | 'above' | 'below'; onGo: () => void }) {
  return (
    <div className={`flow-guide ${v.turn}`} data-testid="flow-guide" data-turn={v.turn}>
      {v.steps && (
        <ol className="flow-steps" data-testid="flow-steps">
          {v.steps.map((st, i) => (
            <li key={st.id} className={st.state} aria-current={st.state === 'current' ? 'step' : undefined} data-step={st.id}>
              <span className="flow-dot">{st.state === 'done' ? Icon.check : i + 1}</span>
              <span className="flow-label">{st.label}</span>
            </li>
          ))}
        </ol>
      )}
      <button type="button" className="flow-now" onClick={onGo} disabled={!v.target} title={v.target ? 'Mostrar onde clicar' : undefined} data-testid="flow-now">
        <span className="flow-icon" aria-hidden>
          {v.turn === 'ai' ? <span className="flow-spin" /> : v.turn === 'done' ? Icon.check : Icon.next}
        </span>
        <span className="flow-text" role="status" aria-live="polite">
          <b>{v.title}</b>
          <span>{v.detail}</span>
        </span>
        {v.target && at !== 'in' && (
          <span className="flow-go" data-testid="flow-go">
            Ver {at === 'above' ? '↑' : '↓'}
          </span>
        )}
      </button>
    </div>
  );
}

/** Quando o chat leva você ao próximo passo: o cartão sobe e brilha, e o botão principal pulsa. */
function highlight(card: HTMLElement): void {
  if (typeof card.animate !== 'function') return;
  card.animate(
    [
      { transform: 'translateY(16px)', boxShadow: '0 0 0 0 rgba(169, 216, 255, 0)' },
      { transform: 'translateY(0)', boxShadow: '0 0 0 3px rgba(169, 216, 255, 0.6)', offset: 0.35 },
      { transform: 'translateY(0)', boxShadow: '0 0 0 0 rgba(169, 216, 255, 0)' },
    ],
    { duration: 1400, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
  );
  card.querySelector<HTMLElement>('.next-action')?.animate(
    [{ boxShadow: '0 0 0 0 rgba(169, 216, 255, 0.75)' }, { boxShadow: '0 0 0 10px rgba(169, 216, 255, 0)' }],
    { duration: 1000, delay: 500, iterations: 3, easing: 'ease-out' },
  );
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
 * Para ler fácil no painel estreito: o pedido no alto, seções curtas, os itens como texto
 * (clique para editar) e os botões presos embaixo enquanto o cartão está na tela.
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
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="card brief-card" data-testid="brief-card" data-flow-target="brief">
      <div className="row">
        <span className="badge">Completar pedido</span>
        <button className="btn small ghost brief-back" onClick={onBack} title="Volta o pedido para a caixa de texto, para você reescrever" data-testid="brief-back">
          {Icon.pencil} Voltar e editar
        </button>
      </div>
      <h3>Confira antes de enviar</h3>
      <blockquote className="brief-request" title={text}>
        {text}
      </blockquote>
      {brief.questions.length > 0 && (
        <section className="brief-section">
          <h4>Responda {brief.questions.length === 1 ? 'esta pergunta' : `estas ${brief.questions.length} perguntas`}</h4>
          {brief.questions.map((q) => (
            <div key={q.id} className="brief-q" data-testid={`brief-q-${q.id}`}>
              <b>{q.question}</b>
              <span className="hint">{q.why}</span>
              <div className="brief-options">
                {q.options.map((o, i) => (
                  <button
                    key={o.label}
                    className={`chip-btn ${!other[q.id] && answers[q.id] === o.value ? 'on' : ''}`}
                    title={`${o.value}${i === q.recommended ? '\n★ Recomendado' : ''}`}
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
        </section>
      )}
      <section className="brief-section" data-testid="brief-styles">
        <h4>Regras de estilo</h4>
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
      </section>
      <section className="brief-section">
        <h4>O que a IA vai fazer</h4>
        <p className="hint">Completei o que faltou no pedido. Clique num item para mudar; apague o texto para tirar.</p>
        <div className="brief-items">
          {brief.items.map((it) => {
            const value = edits[it.id] ?? it.value;
            const changed = it.id in edits && edits[it.id] !== it.value;
            return (
              <div key={it.id} className={`brief-item ${!value.trim() ? 'off' : ''}`} data-testid={`brief-item-${it.id}`}>
                <span className="brief-item-head">
                  <b>{it.label}</b>
                  <i className={`brief-src ${changed ? 'resposta' : it.source}`}>{changed ? 'editado' : SOURCE_LABEL[it.source]}</i>
                </span>
                {editing === it.id ? (
                  <textarea
                    className="input"
                    rows={1}
                    autoFocus
                    value={value}
                    onChange={(e) => setEdits((c) => ({ ...c, [it.id]: e.target.value }))}
                    onBlur={() => setEditing(null)}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Escape') {
                        e.preventDefault();
                        setEditing(null);
                      }
                    }}
                    title="Apague o texto para tirar este item do resumo"
                  />
                ) : (
                  <button type="button" className="brief-value" onClick={() => setEditing(it.id)} title="Clique para mudar">
                    <span>{value.trim() || 'Fora do resumo (clique para escrever de novo)'}</span>
                    {Icon.pencil}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>
      {brief.items.some((it) => it.source === 'estilo') &&
        (naming === null ? (
          <button
            className="btn small ghost"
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
      <div className="card-actions">
        <button className="btn primary next-action" onClick={() => onSend(composeBriefedPrompt(text, brief, answers, edits))} data-testid="brief-send">
          Enviar com este resumo {Icon.send}
        </button>
        <button className="btn small ghost" onClick={() => onSend(text)} title="Manda só o que você escreveu, sem o resumo" data-testid="brief-raw">
          Enviar como escrevi
        </button>
      </div>
    </div>
  );
}

/** Setinha do botão Modelo: o menu abre para cima. */
const CARET = (
  <svg className="menu-caret" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="m6 15 6-6 6 6" />
  </svg>
);

/**
 * Modelo: mostra o modelo e o raciocínio da próxima mensagem (ex.: "Opus 5.5 · Normal") e abre um
 * menu com os dois. Escolher qualquer um já vale e fecha o menu. Um modelo que pode gastar
 * créditos extras (o Fable) mostra o aviso dentro do menu, que só fecha em "Usar o …" ou Cancelar.
 * O modelo que respondeu por último fica no menu e na dica do botão.
 */
function ModelMenu({ kind, seen }: { kind: AiKind; seen?: string }) {
  const ch = useChat();
  const pref = ch.prefs[kind];
  const { open, setOpen, ref, menuRef } = usePopup();
  const [confirming, setConfirming] = useState<ModelOption | null>(null);
  useEffect(() => {
    if (!open) setConfirming(null);
  }, [open]);
  const models = kind === 'codex' ? codexOptions(ch.codexModels) : MODELS[kind];
  const current = models.find((m) => m.id === pref.model) ?? models[0];
  const effort = EFFORTS.find((e) => e.id === pref.effort) ?? EFFORTS[1];
  const defaultIs = kind === 'claude' ? ch.defaultIs.claude : (ch.codexModel ?? undefined);
  const name = chosenModelLabel(current, defaultIs, seen);
  const answered = seen ? modelLabel(seen) : '';
  // A troca vale a partir da próxima mensagem: com a IA trabalhando, avisa.
  const close = (changed: boolean) => {
    setOpen(false);
    if (changed && chat.running(kind)) showToast('A troca vale a partir da próxima mensagem.');
  };
  const pickModel = (m: ModelOption) => {
    if (m.id === pref.model) return close(false);
    if (m.credits) return setConfirming(m);
    chat.setPref(kind, { model: m.id });
    close(true);
  };
  const pickEffort = (id: Effort) => {
    if (id !== pref.effort) chat.setPref(kind, { effort: id });
    close(id !== pref.effort);
  };
  const tip = [
    `Modelo e raciocínio da próxima mensagem: ${current.id === 'default' ? `${current.label}${defaultIs ? ` (${modelLabel(defaultIs)})` : ''}` : current.label}, raciocínio ${effort.label}.`,
    answered && `Última resposta: ${answered}.`,
    current.credits && 'Dependendo do plano, cada mensagem gasta créditos extras.',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span className="chat-options model-menu-wrap" ref={ref}>
      <button
        className={`btn ghost chat-options-btn model-btn ${open ? 'on' : ''} ${current.credits ? 'warn' : ''}`}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((v) => !v)}
        title={tip}
        aria-label={`Modelo: ${name}, raciocínio ${effort.label}`}
        data-testid="ai-model-btn"
      >
        <span className="model-btn-name" data-testid="ai-model-name">
          {name}
        </span>
        <span className="model-btn-effort"> · {effort.label}</span>
        {CARET}
      </button>
      {open && (
        <div className="chat-options-menu model-menu" ref={menuRef} role="group" aria-label="Modelo e raciocínio" data-testid="ai-model-menu">
          {confirming ? (
            <div className="model-warn" data-testid="ai-credits-warn">
              <p>
                O <b>{confirming.label}</b> é o modelo mais capaz, mas, dependendo do seu plano, cada mensagem gasta <b>créditos extras</b> da conta, e não o limite do plano.
                Pelo Diretor, o Claude Code não pergunta antes de cobrar.
              </p>
              <div className="row">
                <button
                  className="btn primary small"
                  onClick={() => {
                    chat.setPref(kind, { model: confirming.id });
                    close(true);
                  }}
                  data-testid="ai-credits-ok"
                >
                  Usar o {confirming.label}
                </button>
                <button className="btn small" onClick={() => close(false)} data-testid="ai-credits-cancel">
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="chat-menu-head">
                <b>Modelo</b>
                {answered && (
                  <span title="Modelo que deu a última resposta" data-testid="ai-model-hint">
                    Última resposta: <b data-testid="ai-model-seen">{answered}</b>
                  </span>
                )}
              </div>
              <div className="model-list" role="radiogroup" aria-label="Modelo">
                {models.map((m) => {
                  const on = m.id === current.id;
                  // Os modelos do Codex têm todos a mesma frase: só o padrão explica.
                  const hint = kind === 'claude' || m.id === 'default' ? m.hint : '';
                  return (
                    <button
                      key={m.id}
                      role="radio"
                      aria-checked={on}
                      className={`chat-opt model-opt ${on ? 'on' : ''}`}
                      onClick={() => pickModel(m)}
                      title={m.hint}
                      data-testid={`ai-model-opt-${m.id}`}
                    >
                      <span className="chat-opt-text">
                        <b>
                          {m.label}
                          {m.id === 'default' && defaultIs && <i className="model-opt-now"> · {modelLabel(defaultIs)}</i>}
                          {m.credits && <i className="model-opt-credits"> · créditos extras</i>}
                        </b>
                        {hint && <span>{hint}</span>}
                      </span>
                      <span className="model-opt-check" aria-hidden>
                        {on && Icon.check}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="chat-menu-head">
                <b>Raciocínio</b>
              </div>
              <div className="effort-row" role="radiogroup" aria-label="Raciocínio">
                {EFFORTS.map((x) => (
                  <button
                    key={x.id}
                    role="radio"
                    aria-checked={x.id === effort.id}
                    className={`effort-opt ${x.id === effort.id ? 'on' : ''}`}
                    onClick={() => pickEffort(x.id)}
                    title={x.hint}
                    data-testid={`ai-effort-${x.id}`}
                  >
                    {x.label}
                  </button>
                ))}
              </div>
              <p className="effort-hint">{effort.hint}</p>
            </>
          )}
        </div>
      )}
    </span>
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
        {e.outside !== undefined && <OutsideRead id={e.outside} />}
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

/** Embaixo do que foi mandado ao Claude de fora: se ele já leu. */
function OutsideRead({ id }: { id: number }) {
  useOutside();
  const ev = outside.inbox.get(id);
  return (
    <span className="outside-read" data-testid="outside-read" data-read={ev?.readAt ? 'yes' : 'no'}>
      {ev?.readAt ? `Para o Claude Desktop · leu às ${clock(ev.readAt)}` : 'Para o Claude Desktop · ele recebe quando consultar o Diretor'}
    </span>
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

/** Os ajustes escritos nas partes de cada rascunho (por etapa): ficam enquanto o Diretor estiver aberto. */
const stepNotes = new Map<string, Record<string, string>>();
/** O que a pessoa escreveu na caixa de cada rascunho (o rascunho todo), enquanto não manda. */
const draftAsks = new Map<string, string>();

// Uma etapa do Claude de fora que entrou porque a pessoa editou com ela aberta: ele fica sabendo pela caixa dele, como
// no Aceitar, e lê o contexto de novo antes do próximo pedido (ele não viu a edição).
let editAcceptSeen = session.editAccepted;
session.subscribe(() => {
  const e = session.editAccepted;
  if (!e || e === editAcceptSeen) return;
  editAcceptSeen = e;
  if (!outside.owns(e.proposalId)) return;
  outside.tell(
    'proposal_accepted',
    `O usuário começou a editar à mão com o rascunho aberto: a etapa "${e.label}" da proposta ${e.proposalId} ("${e.title}") entrou no projeto e a edição dele ("${e.edit}") veio por cima. Leia get_context antes do próximo pedido.`,
    { proposalId: e.proposalId },
  );
});

/** As partes do rascunho que dá para ver tocando: cada etapa no trecho dela (a da fila, como fica quando entrar). */
function proposalParts(p: Proposal, view: Project, saved: Project): ViewerPart[] {
  const parts: ViewerPart[] = [];
  const queued = peekProjects(view, p);
  p.steps.forEach((st, i) => {
    if (st.status === 'discarded' || st.status === 'invalid') return;
    const shown = st.status === 'waiting' ? queued.get(i) : view;
    if (!shown) return;
    const where = stepWhere(st, shown, saved);
    const dur = projectDuration(shown);
    // Sem trecho certo (ex.: a cor do vídeo todo): o vídeo inteiro.
    const start = where ? where.start : 0;
    const end = where ? Math.max(where.end, Math.min(start + 0.5, dur)) : dur;
    if (!(dur > 0)) return;
    parts.push({
      id: st.id,
      title: `${i + 1}. ${st.label}`,
      start,
      end: Math.min(end, dur),
      hint: st.status === 'waiting' ? 'ainda na fila: é como fica quando entrar' : st.status === 'accepted' ? 'já aceita' : where ? undefined : 'vale para o vídeo todo',
      peek: st.status === 'waiting' ? { project: shown, base: view, stepId: st.id, label: st.label } : null,
      clipIds: st.status === 'waiting' ? [] : (where?.clipIds ?? []),
    });
  });
  return parts;
}

function ProposalCard({ p, kind }: { p: Proposal; kind: AiKind }) {
  const s = useSession();
  const step = p.steps[p.current];
  const stale = p.status === 'stale';
  // Trava curta quando a etapa muda: um clique duplo em Aceitar não decide a próxima etapa sem você vê-la.
  const [locked, setLocked] = useState(false);
  const [sentToChat, setSentToChat] = useState(false);
  // A parte aberta em tela grande (o vídeo dela tocando) e os ajustes escritos embaixo de cada uma.
  const [viewing, setViewing] = useState<string | null>(null);
  const [notes, setNotesState] = useState<Record<string, string>>(() => stepNotes.get(p.id) ?? {});
  const setNotes = (next: Record<string, string>) => {
    stepNotes.set(p.id, next);
    setNotesState(next);
  };
  // A caixa do cartão: um pedido escrito para o rascunho todo, sem precisar achar a parte (a IA acha).
  const [wish, setWishState] = useState(() => draftAsks.get(p.id) ?? '');
  const setWish = (text: string) => {
    if (text) draftAsks.set(p.id, text);
    else draftAsks.delete(p.id);
    setWishState(text);
  };
  // Para onde foi o último pedido da caixa (o aviso embaixo dela some quando a pessoa volta a escrever).
  const [wishSent, setWishSent] = useState<'outside' | 'here' | null>(null);
  const view = s.view;
  const saved = s.project;
  const parts = useMemo(() => (stale ? [] : proposalParts(p, view, saved)), [p, p.version, view, saved, stale]);
  const asks = p.steps.map((st, index) => ({ st, index, ask: (notes[st.id] ?? '').trim() })).filter((a) => a.ask && parts.some((x) => x.id === a.st.id));
  // Proposta feita no chat do Diretor: "Refazer" já pede ao mesmo assistente (se ele não estiver ocupado).
  // Feita pelo Claude Desktop: só registra o pedido, e ele recebe na próxima consulta.
  const fromOutside = outside.owns(p.id);
  const owner = chat.ownerOf(p.id) ?? kind;
  const busy = !fromOutside && chat.running(owner);
  const redo = async () => {
    s.requestRedo(p.id);
    if (fromOutside) {
      outside.tell('proposal_redo', `Refaça a proposta desatualizada ${p.id} ("${p.title}") com o contexto atual: leia get_context e chame propose_edit com replaces="${p.id}" e um requestId novo.`, { proposalId: p.id });
      return setSentToChat(true);
    }
    const k = chat.ownerOf(p.id);
    if (k && chat.get().cli[k] && !chat.running(k)) setSentToChat(await chat.send(k, 'Refaça a proposta desatualizada com o contexto atual.'));
  };
  // Aceitar e Descartar uma etapa do Claude de fora: ele fica sabendo pela caixa dele, mesmo sem estar esperando.
  const decide = (accept: boolean) => {
    const label = step?.label ?? '';
    const ok = accept ? s.acceptStep(p.id) : s.discardStep(p.id);
    if (ok && fromOutside)
      outside.tell(
        accept ? 'proposal_accepted' : 'proposal_discarded',
        `O usuário ${accept ? 'aceitou' : 'descartou'} ${stale ? 'a proposta desatualizada' : `a etapa "${label}"`} da proposta ${p.id} ("${p.title}") no Diretor.`,
        { proposalId: p.id },
      );
  };
  // Projeto que a IA começou e ainda é só dela: todas as etapas de uma vez.
  const acceptAll = () => {
    const n = s.acceptAll(p.id);
    if (n && fromOutside) outside.tell('proposal_accepted', `O usuário aceitou tudo: ${n} etapas da proposta ${p.id} ("${p.title}") entraram no projeto no Diretor.`, { proposalId: p.id });
  };
  // As partes com ajuste escrito e o que foi escrito na caixa do cartão vão para a IA num pedido só: ela manda o
  // rascunho de novo, mudando só o que foi pedido.
  const adjust = async () => {
    const general = wish.trim();
    if (!asks.length && !general) return;
    const prompt = stepsChangePrompt(
      p,
      asks.map((a) => {
        const part = parts.find((x) => x.id === a.st.id);
        return { index: a.index, ask: a.ask, where: part ? { start: part.start, end: part.end } : null };
      }),
      general
        ? {
            ask: general,
            at: playback.get().time,
            spans: p.steps.map((st) => {
              const part = parts.find((x) => x.id === st.id);
              return part ? { start: part.start, end: part.end } : null;
            }),
          }
        : null,
    );
    const shown = [
      general ? `Mudar o rascunho: ${general}` : '',
      asks.length ? `Ajustar ${asks.length === 1 ? 'a parte' : `${asks.length} partes`} do rascunho: ${asks.map((a) => `${a.index + 1}. ${a.ask}`).join(' · ')}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const toOutside = fromOutside || (!chat.ownerOf(p.id) && kind === 'claude' && outside.goesOutside());
    const sent = () => {
      setNotes({});
      setWish('');
      if (general) setWishSent(toOutside ? 'outside' : 'here');
    };
    if (toOutside) {
      outside.tell('proposal_adjust', prompt, { proposalId: p.id }, shown);
      return sent();
    }
    if (!chat.get().cli[owner]) return showToast(`Instale o ${AI_APP[owner]} primeiro.`, true);
    if (busy) return showToast(`Espere o ${AI_LABEL[owner]} terminar a resposta.`);
    if (await chat.send(owner, prompt, [], shown)) sent();
  };
  useEffect(() => {
    setLocked(true);
    const t = setTimeout(() => setLocked(false), 500);
    return () => clearTimeout(t);
  }, [p.id, step?.id, p.status]);
  // A parte aberta sumiu (aceita e descartada, rascunho refeito): fecha a tela grande.
  useEffect(() => {
    if (viewing && !parts.some((x) => x.id === viewing)) setViewing(null);
  }, [viewing, parts]);
  return (
    <div className={`card ${stale ? 'stale' : 'draft'}`} data-testid="proposal-card" data-flow-target="proposal">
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
      {!stale && parts.length > 0 && <p className="hint">Clique numa parte para ver ela tocando e escrever o ajuste.</p>}
      <div className="steps">
        {p.steps.map((st, i) => {
          const part = parts.find((x) => x.id === st.id);
          const note = (notes[st.id] ?? '').trim();
          return (
            <div key={st.id} className="step-wrap">
              <button
                type="button"
                className={`step ${st.status === 'draft' && !stale ? 'draft' : ''} ${part ? 'focusable' : ''}`}
                title={`${st.requested.map(describeOp).join(' · ')}${part ? '\nClique para ver esta parte tocando e escrever o ajuste.' : ''}`}
                disabled={!part}
                onClick={() => setViewing(st.id)}
                data-testid="proposal-step"
              >
                <span>
                  {i + 1}. {st.label}
                </span>
                <span className="st">
                  {part && <span className="step-time">{fmtStepTime(part.start)}</span>}
                  {STEP_LABEL[st.status]}
                </span>
              </button>
              {note && part && (
                <p className="step-note" title={note} data-testid="step-note">
                  ✎ {note}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {viewing && (
        <PartViewer
          parts={parts}
          id={viewing}
          ratio={s.view.settings.width / s.view.settings.height}
          label="Parte"
          placeholder="Não é isso? Escreva o ajuste desta parte"
          note={(id) => notes[id] ?? ''}
          onNote={(id, text) => setNotes({ ...notes, [id]: text })}
          onPick={(id) => {
            // Ao fechar, a agulha fica no começo da parte e os clipes dela ficam escolhidos (para ajustar à mão).
            const last = id === null ? parts.find((x) => x.id === viewing) : undefined;
            setViewing(id);
            if (!last) return;
            playback.set({ playing: false });
            playback.seek(last.start);
            if (last.clipIds?.length) session.setSelection({ clipIds: last.clipIds });
          }}
        />
      )}
      {!stale && asks.length > 0 && (
        <div className="row card-actions">
          <button className="btn primary next-action" onClick={() => void adjust()} disabled={busy} title="A IA refaz só as partes em que você escreveu um ajuste e manda o rascunho de novo" data-testid="steps-adjust">
            Refazer {asks.length === 1 ? 'a parte' : `as ${asks.length} partes`} com o ajuste {Icon.next}
          </button>
        </div>
      )}
      {stale ? (
        <div className="row decision">
          <button className="btn primary next-action" disabled={p.redoRequested || locked} onClick={() => void redo()}>
            {p.redoRequested ? 'Pedido registrado' : 'Refazer com contexto atual'}
          </button>
          <button className="btn" disabled={locked} onClick={() => decide(false)}>
            Descartar
          </button>
          {p.redoRequested && !sentToChat && <p className="hint" style={{ width: '100%', margin: '4px 0 0' }}>Se a IA estiver esperando, ela refaz sozinha. Se não, escreva “refaz” no chat.</p>}
          {p.redoRequested && fromOutside && <p className="hint" style={{ width: '100%', margin: '4px 0 0' }}>Pedido enviado ao Claude Desktop.</p>}
        </div>
      ) : (
        step?.status === 'draft' && (
          <div className="decision">
            <button className={`btn lg ${asks.length ? '' : 'primary next-action'}`} disabled={locked} onClick={() => decide(true)} data-testid="accept">
              Aceitar
            </button>
            <button className="btn lg" disabled={locked} onClick={() => decide(false)} data-testid="discard">
              Descartar
            </button>
            {s.canAcceptAll(p) && (
              <button
                className="btn accept-all"
                disabled={locked}
                onClick={acceptAll}
                title="Este projeto foi criado pela IA e ainda só tem o que ela fez: aceita todas as etapas de uma vez (cada uma continua no Ctrl+Z)"
                data-testid="accept-all"
              >
                Aceitar tudo ({p.steps.filter((x) => x.status === 'draft' || x.status === 'waiting').length} etapas)
              </button>
            )}
            {/* Mexer você mesmo: qualquer mudança na linha do tempo aceita o rascunho e vem por cima (Ctrl+Z desfaz). */}
            <p
              className="hint draft-edit-hint"
              title="Apague, corte, mova ou mude o que quiser na linha do tempo. O rascunho entra no vídeo e a sua mudança vem por cima. Ctrl+Z desfaz."
              data-testid="draft-edit-hint"
            >
              Ou edite você mesmo na linha do tempo: o rascunho entra junto.
            </p>
            {/* Ou escrever o que quer diferente, sem achar a parte: a IA refaz o rascunho mudando só aquilo. */}
            <div className="draft-ask" data-testid="draft-ask">
              <textarea
                className="input"
                rows={1}
                placeholder="Quer mudar algo? Escreva aqui"
                title="Escreva o que quer diferente no vídeo (ex.: “a frase do barco maior”). A IA refaz o rascunho mudando só isso. Enter manda."
                value={wish}
                onChange={(e) => {
                  setWish(e.target.value);
                  setWishSent(null);
                }}
                onKeyDown={(e) => {
                  // Enter manda, Shift+Enter pula linha (como o chat).
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void adjust();
                  }
                }}
                data-testid="draft-ask-input"
              />
              <button
                className="btn primary icon"
                disabled={!wish.trim() || busy}
                onClick={() => void adjust()}
                title={busy ? `Espere o ${AI_LABEL[owner]} terminar a resposta` : 'Mandar para a IA: ela refaz o rascunho com a sua mudança'}
                data-testid="draft-ask-send"
              >
                {Icon.send}
              </button>
            </div>
            {wishSent && (
              <p className="hint draft-ask-sent" data-testid="draft-ask-sent">
                {wishSent === 'outside' ? 'Pedido enviado ao Claude Desktop.' : 'Pedido enviado: a IA vai mandar o rascunho de novo.'}
              </p>
            )}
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
