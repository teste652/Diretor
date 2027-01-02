import { settled } from '../core/attach';
import { findClip, videoKind } from '../core/model';
import { evalClipProp } from '../core/properties';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { connectBridge } from './bridgeClient';
import { chatRooms } from './chatRooms';
import { ChatPanel } from './ChatPanel';
import { initProxies, proxies } from './proxies';
import { initWaves, waves } from './waves';
import {
  analyze as analyzeLink,
  cancel as cancelDownload,
  downloads,
  enqueueCurrent,
  initDownloads,
  pendingCount,
  retry as retryDownload,
  switchQuality,
  updateSettings as updateDownloadSettings,
} from './downloads';
import { cancelExport, exportProject, exporterBusy, gpuBusyCheck, isExporting } from './exporter';
import { AudioPage } from './AudioPage';
import { ColorPage, colorActions } from './ColorPage';
import { MotionPage, motionActions, motionDelete } from './MotionPage';
import { scene3dPass } from './scene3dPass';
import { imagePool } from './images';
import { transitionPass } from './transitionPass';
import { effectPass } from './effectPass';
import { solving } from './solving';
import { tracking } from './tracking';
import { edgeTracking } from './edgeTracking';
import { edgeChecks } from './edgeCheckJob';
import { ExportPage, queueExport } from './ExportPage';
import { exportQueue, useExportQueue } from './exportQueue';
import { MediaPage } from './MediaPage';
import { CoverPage } from './CoverPage';
import { PlanPage } from './PlanPage';
import { studio } from './coverStudio';
import { LeftPanel, type LeftTab, importPaths, removeMediaFromProject } from './MediaPanel';
import { layersPick } from './LayersPanel';
import { MomentsPage } from './MomentsPage';
import { moments } from './momentsStudio';
import { PAGES, inKind, isEditing, pages, usePage } from './pages';
import { compareCompositors, Preview, previewPool, previewSettled, previewState, shuttle, togglePlay } from './Preview';
import { isPreviewFullscreen } from './FullscreenPreview';
import { frameZoomKey } from './frameZoom';
import { initRenderCache, renderCache } from './renderCache';
import { watchActivity } from './activity';
import { cutouts, initCutouts } from './cutouts';
import { erases, initErases } from './erases';
import { groupClipping, shadowKeeping, lumaMatte, maskBoxing, maskCropping, matteSharing } from '../core/render';
import { softMask } from '../core/mask';
import { loopPlay, marks, playback, session, setCompare, useSeamSelection, useSession } from './store';
import { addCaptionAtPlayhead, deleteMarkedRange, deleteSelectedKeyframeOrClip, splitAtCursor, Timeline } from './Timeline';
import { isTextEntry, withIn, withOut } from './timelineLogic';
import { mediaFileKind } from '../shared/mediaFiles';
import { isDrawingPath } from './drawings';
import { clearSelectionAndMarks, copySelection, cutSelection, duplicateSelection, freezeAtPlayhead, jumpEdit, jumpKeyframe, lastFrame, nudge, pasteAtPlayhead, pasteEffects, selectAll, trimAtCursor, zoomTimeline, groupSelection, ungroupSelection } from './editActions';
import { ShortcutsCard, shortcutsCard } from './shortcuts';
import { ScreenRecorder } from './ScreenRecorder';
import { CompareVideos } from './CompareVideos';
import { SeparateDialog } from './SeparateDialog';
import { SwapSoundDialog } from './SoundLane';
import { MapDialog } from './MapDialog';
import { StylesDialog } from './StylesDialog';
import { styles } from './stylesStudio';
import { ShortFilterDialog } from './ShortFilterDialog';
import { shortFilter } from './shortFilterStudio';
import { FormatButton, NewProjectModal } from './FormatPicker';
import { createNew, flush as flushProjects, initProjects, openProject, projects, refresh as refreshProjects, saveCopy, saveNow, showProjects, updateThumb, useProjects } from './projects';
import { defaultFps } from './projectFps';
import { ProjectsButton, ProjectsPage, SaveState } from './ProjectsPage';
import { initAppUpdate } from './appUpdate';
import { autonomy } from './autonomy';
import { initPhone, phoneStudio, phoneTimes } from './phoneStudio';
import { PhonePill } from './PhoneDialog';
import { UpdateButton } from './UpdateButton';
import { timelineView } from './timelineView';
import { PreviewDivider, TimelineDivider, useEditorPanels, type CompactPanel } from './EditorPanels';
import { KeyframeArea, kfArea } from './KeyframeArea';
import { voice } from './voice';
import { autoCaptions } from './autoCaptions';
import { loadStt } from './stt';
import { addPanel } from './AddPanel';
import { markWithTag } from './tags';
import { saveFrameImage } from './frameImage';
import { fileWatch, initFileWatch } from './fileWatch';
import { missingFiles } from '../core/missing';
import { MissingFilesHost, MissingPill, relinkMedia } from './MissingFiles';
import { OpenRequestCard } from './OpenRequest';
import { Icon, TextField, ToastHost, run, showToast } from './ui';

/**
 * Atalhos da tela Editar (inspirados no Premiere, no DaVinci Resolve e no CapCut; a lista para a pessoa fica em
 * shortcuts.tsx). Devolve true quando a tecla foi usada.
 */
function editKey(e: KeyboardEvent, key: string, mod: boolean): boolean {
  const alt = e.altKey;
  const fps = session.view.settings.fps;
  if (e.code === 'Space') return togglePlay(), true;
  if (mod && !alt) {
    if (key === 'z') return e.shiftKey ? session.redo() : session.undo(), true;
    if (key === 'y') return session.redo(), true;
    // Cortar: Ctrl+D, Ctrl+B (CapCut) e Ctrl+K (Premiere). Com o mouse na linha do tempo, onde está a linha que segue
    // o mouse (o que está escolhido ali; sem nada escolhido, todas as faixas, ou só o áudio separado com o mouse na faixa
    // Áudio); fora dela, na agulha.
    if (key === 'd' || key === 'b' || key === 'k') return splitAtCursor(), true;
    if (key === 'c') return copySelection(), true;
    if (key === 'x') return cutSelection(), true;
    if (key === 'v') return pasteAtPlayhead(), true;
    if (key === 'j') return e.repeat || duplicateSelection(), true;
    if (key === 'a') return selectAll(), true;
    if (key === 'g') return e.shiftKey ? ungroupSelection() : groupSelection(), true;
    // Ctrl+Q (apagar antes) e Ctrl+P (apagar depois): nas duas pontas da fileira de letras, longe uma da outra para
    // não trocar sem querer (o Bruno achou Ctrl+Q e Ctrl+W perto demais). Esquerda = antes, direita = depois. Segurar
    // a tecla não apaga de novo.
    if ((key === 'q' || key === 'p') && e.ctrlKey && !e.shiftKey) {
      if (!e.repeat) trimAtCursor(key === 'q' ? 'start' : 'end');
      return true;
    }
    // Ctrl+W foi o "apagar depois" por um tempo: agora não apaga nada, só lembra a tecla nova. O menu do Electron
    // continua sem fechar a janela com ele (main.ts).
    if (key === 'w' && e.ctrlKey && !e.shiftKey) {
      if (!e.repeat) showToast('Apagar depois agora é Ctrl+P (Ctrl+Q continua apagando antes).');
      return true;
    }
    return false;
  }
  // Ctrl+Alt+V: colar só os efeitos (pela posição da tecla: o Alt muda a letra em alguns teclados).
  if (mod && alt) return e.code === 'KeyV' ? (pasteEffects(), true) : false;
  // Alt+K: a área de keyframes do clipe escolhido (como no CapCut; de novo fecha).
  if (alt) return e.code === 'KeyK' ? (kfArea.toggle(), true) : false;
  // Com Shift, o trecho marcado (antes do Delete comum, que tira o clipe selecionado).
  if (e.key === 'Delete' || e.key === 'Backspace') return e.shiftKey ? deleteMarkedRange() : deleteSelectedKeyframeOrClip(), true;
  if (e.shiftKey && key === 'z') return zoomTimeline('fit'), true;
  if (e.shiftKey && key === 'f') return freezeAtPlayhead(), true;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') return nudge((e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1 : 1 / fps)), true;
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') return jumpEdit(e.key === 'ArrowUp' ? -1 : 1), true;
  // [ e ]: o keyframe anterior ou o próximo do clipe escolhido (as setinhas ◀ ▶ do ◆ fazem isso por propriedade).
  if (e.key === '[' || e.key === ']') return jumpKeyframe(e.key === '[' ? -1 : 1), true;
  if (e.key === 'Home') return playback.seek(0), true;
  if (e.key === 'End') return playback.seek(lastFrame()), true;
  if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') return zoomTimeline('in'), true;
  if (e.key === '-' || e.code === 'NumpadSubtract') return zoomTimeline('out'), true;
  if (e.key === 'Escape') return clearSelectionAndMarks(), true;
  if (e.shiftKey) return false;
  // I e O marcam a agulha. No "Antes", primeiro a prévia volta para o "Depois", com a agulha no mesmo ponto do vídeo.
  if (key === 'i') return setCompare(false), marks.set(withIn(marks.get(), playback.get().time)), true;
  if (key === 'o') return setCompare(false), marks.set(withOut(marks.get(), playback.get().time)), true;
  // Q e W: como Ctrl+Q e Ctrl+P, na linha que segue o mouse (ou na agulha, com o mouse fora da linha do tempo).
  if (key === 'q') return trimAtCursor('start'), true;
  if (key === 'w') return trimAtCursor('end'), true;
  // T: os títulos prontos, no painel do Adicionar (de novo fecha).
  if (key === 't') return addPanel.toggle('titulos'), true;
  // M (como no Premiere e no Resolve): marca com etiqueta o clipe escolhido, o pedaço marcado ou a agulha.
  if (key === 'm') return markWithTag(), true;
  // J, K e L (como no Premiere e no Resolve): L toca e, de novo, acelera a prévia (2×, 4×, 8×); J toca ao contrário
  // (de novo, mais rápido para trás); K para. Pela posição da tecla, como o Alt+K.
  if (e.code === 'KeyK') return shuttle(0), true;
  if (e.code === 'KeyL') return shuttle(1), true;
  if (e.code === 'KeyJ') return shuttle(-1), true;
  return false;
}

export function App() {
  const s = useSession();
  const page = usePage();
  const [tab, setTab] = useState<LeftTab>('media');
  const [compactEditorPanel, setCompactEditorPanel] = useState<CompactPanel>('chat');
  const [compactOtherChat, setCompactOtherChat] = useState(false);
  const editing = page === 'editar';
  const compactPanel = editing ? compactEditorPanel : compactOtherChat ? 'chat' : null;
  const editorPanels = useEditorPanels(compactPanel);
  const home = useProjects().home;
  const appRef = useRef<HTMLDivElement>(null);
  // Com a tela Projetos à vista, o editor (montado embaixo dela) não recebe foco nem cliques.
  useEffect(() => {
    appRef.current?.toggleAttribute('inert', home);
  }, [home]);

  useEffect(() => setCompactOtherChat(false), [page]);
  useEffect(() => connectBridge(), []);
  // Tela Projetos e o salvar sozinho.
  useEffect(() => initProjects(), []);
  // Depois do initProjects: ao abrir depois de uma atualização, reabre o projeto em que a pessoa estava.
  useEffect(() => initAppUpdate(), []);
  // Os pedidos do celular: a fila anda com a pessoa longe do computador.
  useEffect(() => initPhone(), []);
  // Os downloads avisam o andamento em qualquer tela (a aba mostra quantos estão baixando).
  useEffect(() => initDownloads(), []);
  // Arquivo da Mídia trocado por outro com o mesmo nome: conferido ao abrir o projeto e ao voltar para a janela.
  useEffect(() => initFileWatch(() => exporterBusy() === 'export'), []);
  // Prévia leve: pede os proxies dos vídeos do projeto (e de cada vídeo que entrar).
  useEffect(() => initProxies(), []);
  // Trechos pesados: preparados sozinhos, com a pessoa parada (o play e a edição fazem o preparo esperar).
  useEffect(() => watchActivity(), []);
  useEffect(() => initRenderCache(), []);
  // Recorte automático da pessoa: o que falta para o projeto aberto é feito em segundo plano.
  useEffect(() => initCutouts(), []);
  useEffect(() => initErases(), []);
  useEffect(() => initWaves(), []);
  // Ctrl+(+) e Ctrl+(−) também dão zoom na linha do tempo, como + e − sozinhos. O processo principal
  // intercepta essas teclas (senão o menu padrão do Electron daria zoom na página inteira) e avisa aqui;
  // o Ctrl+0, que volta a página ao tamanho normal, ele resolve sozinho.
  useEffect(
    () =>
      window.diretor?.onZoomKey((dir) => {
        // Com o print grande ou o vídeo de uma parte aberto, o zoom é dentro do quadro dele.
        if (frameZoomKey(dir)) return;
        if (pages.get() !== 'editar' || isTextEntry(document.activeElement as HTMLInputElement | null)) return;
        zoomTimeline(dir);
      }),
    [],
  );
  // Fora das telas de edição e de áudio, o vídeo não fica tocando escondido.
  useEffect(() => {
    if (page !== 'editar' && page !== 'audio' && page !== 'motion' && page !== 'cor' && playback.get().playing) playback.set({ playing: false });
  }, [page]);

  // Arrastar arquivos do Explorer para a janela (fora do chat, que tem o seu): importa e põe na linha do tempo.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const over = (e: DragEvent) => {
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      const api = window.diretor;
      const all = [...(e.dataTransfer?.files ?? [])].map((f) => api?.pathForFile(f) ?? '');
      // Um projeto (.diretor.json) arrastado abre, como o Abrir arquivo.
      const proj = all.find((p) => /\.json$/i.test(p));
      if (proj) return void openProject(proj);
      const paths = all.filter((p) => mediaFileKind(p) !== null);
      if (!paths.length) return showToast('Arraste um vídeo, uma música, uma imagem, um desenho SVG ou um projeto do Diretor.', true);
      void (async () => {
        // Na tela Projetos, os arquivos arrastados começam um projeto novo (o tamanho segue o primeiro vídeo; o FPS é o último escolhido).
        if (projects.isHome() || !projects.isOpen()) {
          if (!(await createNew(null, defaultFps()))) return;
        } else if (pages.get() !== 'editar' && pages.get() !== 'midia') pages.set('editar');
        const ok = await importPaths(paths, { timeline: 'always' });
        // O desenho dá o aviso dele (quantos pedaços, o que não veio).
        if (ok && !paths.every(isDrawingPath)) showToast(paths.length > 1 ? `${paths.length} arquivos importados.` : 'Importado.');
      })();
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);

  // A seleção leva ao painel de propriedades (escolher na aba Camadas fica nela).
  const selKey = s.selection.clipIds.join(',');
  useEffect(() => {
    const fromLayers = layersPick.take();
    if (selKey && selKey !== fromLayers) setTab('props');
  }, [selKey]);
  // Uma emenda selecionada (transição) também abre o painel de propriedades.
  const seam = useSeamSelection();
  useEffect(() => {
    if (seam) setTab('props');
  }, [seam]);

  useEffect(() => {
    let dictatePending = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isPreviewFullscreen()) return;
      const el = e.target as HTMLElement;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      // Salvar e abrir valem até dentro de um campo: o campo é confirmado antes (blur).
      // Ctrl+S grava agora (o projeto já se salva sozinho), Ctrl+Shift+S salva uma cópia e Ctrl+O abre um arquivo.
      if (mod && !e.altKey && (key === 's' || key === 'o')) {
        e.preventDefault();
        if (key === 's' && projects.isHome()) return;
        if (el instanceof HTMLElement && el !== document.body) el.blur();
        setTimeout(() => void (key === 's' ? (e.shiftKey ? saveCopy() : saveNow()) : openProject()), 0);
        return;
      }
      // Na tela Projetos, as teclas são dela (Enter abre o cartão, Esc volta para o projeto aberto).
      if (projects.isHome()) return;
      // Ctrl+Shift+D: falar com a IA (vale em qualquer lugar, até com o cursor num campo). O ditado abre
      // quando o Ctrl é solto: com ele apertado, o Windows recebe Ctrl+Windows+H, que não abre nada.
      if (mod && e.shiftKey && key === 'd' && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) dictatePending = true;
        return;
      }
      // Num campo de texto as teclas são do texto; um controle deslizante em foco (zoom, volume) não segura os atalhos.
      if (isTextEntry(el as HTMLInputElement)) return;
      // ? (ou Ctrl+/): o cartão com todos os atalhos, em qualquer tela.
      if (e.key === '?' || (mod && e.code === 'Slash')) {
        e.preventDefault();
        shortcutsCard.toggle();
        return;
      }
      // Shift+1, Shift+2...: troca de tela (pelo código da tecla, que não muda com o layout do teclado).
      const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
      if (digit && e.shiftKey && !mod && !e.altKey) {
        const target = pages.byKey(Number(digit), videoKind(session.project));
        if (target) (e.preventDefault(), pages.set(target));
        return;
      }
      // Nas telas Título e thumb, Roteiro e Melhores momentos: desfazer e refazer (as setas e o Delete são da thumb).
      if (pages.get() === 'capa' || pages.get() === 'roteiro' || pages.get() === 'momentos') {
        if (mod && key === 'z' && !e.shiftKey) (e.preventDefault(), session.undo());
        else if (mod && (key === 'y' || (e.shiftKey && key === 'z'))) (e.preventDefault(), session.redo());
        return;
      }
      // Na tela Áudio: tocar, desfazer e refazer.
      if (pages.get() === 'audio') {
        if (e.code === 'Space') (e.preventDefault(), togglePlay());
        else if (mod && key === 'z' && !e.shiftKey) (e.preventDefault(), session.undo());
        else if (mod && (key === 'y' || (e.shiftKey && key === 'z'))) (e.preventDefault(), session.redo());
        return;
      }
      // Na tela Cor: desfazer, refazer e andar um quadro (o Antes e o Depois acompanham).
      if (pages.get() === 'cor') {
        // Com um controle de cor em foco, as setas ajustam o controle (a agulha fica parada).
        const onColorSlider = (el as HTMLElement | null)?.classList?.contains('cs-range') ?? false;
        if (onColorSlider && (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'ArrowDown')) return;
        if (e.code === 'Space' && !isTextEntry(el as HTMLInputElement)) (e.preventDefault(), togglePlay());
        else if (mod && key === 'z' && !e.shiftKey) (e.preventDefault(), session.undo());
        else if (mod && (key === 'y' || (e.shiftKey && key === 'z'))) (e.preventDefault(), session.redo());
        else if (e.key === 'ArrowRight') (e.preventDefault(), playback.seek(playback.get().time + 1 / session.view.settings.fps));
        else if (e.key === 'ArrowLeft') (e.preventDefault(), playback.seek(playback.get().time - 1 / session.view.settings.fps));
        else if (!mod && (e.key === '[' || e.key === ']')) (e.preventDefault(), jumpKeyframe(e.key === '[' ? -1 : 1));
        return;
      }
      // Na tela Motion 3D: tocar, desfazer, refazer, andar um quadro e apagar o ponto ou a camada.
      if (pages.get() === 'motion') {
        if (e.code === 'Space') (e.preventDefault(), togglePlay());
        else if (mod && key === 'z' && !e.shiftKey) (e.preventDefault(), session.undo());
        else if (mod && (key === 'y' || (e.shiftKey && key === 'z'))) (e.preventDefault(), session.redo());
        else if (e.key === 'ArrowRight') (e.preventDefault(), playback.seek(playback.get().time + 1 / session.view.settings.fps));
        else if (e.key === 'ArrowLeft') (e.preventDefault(), playback.seek(playback.get().time - 1 / session.view.settings.fps));
        else if (!mod && (e.key === '[' || e.key === ']')) (e.preventDefault(), jumpKeyframe(e.key === '[' ? -1 : 1));
        else if (e.key === 'Delete' || e.key === 'Backspace') {
          if (!motionDelete()) deleteSelectedKeyframeOrClip();
        }
        return;
      }
      // As teclas de edição só valem na tela de edição (lá estão a prévia e a linha do tempo).
      if (pages.get() !== 'editar') return;
      if (editKey(e, key, mod)) e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (!dictatePending || (e.key !== 'Control' && e.key !== 'Meta')) return;
      dictatePending = false;
      window.dispatchEvent(new Event('diretor:dictate'));
    };
    const onBlur = () => (dictatePending = false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Fechar/recarregar com algo que se perderia (uma gravação que falhou) ou
  // exportando: o processo principal pergunta antes. Antes disso, ele já pediu para gravar o que faltava.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const unsaved = projects.isOpen() && session.dirty;
      if (!unsaved && !isExporting() && !exportQueue.busy() && !pendingCount()) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Avisos curtos da sessão (ex.: Ctrl+Z com rascunho aberto).
  useEffect(() => {
    if (s.hint) showToast(s.hint.text);
  }, [s.hint?.at]);

  // Versão instalada, para dizer qual versão de teste está aberta.
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    window.diretor?.appInfo().then((i) => i.packaged && setVersion(i.version), () => undefined);
  }, []);

  const dockLeft = async () => {
    try {
      if (await window.diretor?.dockWindowLeft()) return;
      showToast('A tela não tem espaço para encaixar o Diretor à esquerda.', true);
    } catch {
      showToast('O Diretor não conseguiu mover a janela.', true);
    }
  };

  return (
    <>
    <div className={`app page-${page}`} ref={appRef}>
      <div className="titlebar">
        <div className="titlebar-brand">
          <span className="brand">Diretor</span>
          {version && <span className="version" data-testid="app-version">{version}</span>}
          {/* Procurar atualização, o andamento do download e o reiniciar (na tela Projetos também). */}
          <UpdateButton place="editor" />
        </div>
        <PageTabs />
        <div className="titlebar-project">
          <ProjectsButton />
          <div className="nodrag projname-box">
            <TextField value={s.project.name} testId="project-name" onCommit={(v) => v.trim() && run([{ op: 'renameProject', name: v }], 'Renomear projeto')} />
          </div>
          <FormatButton />
          <SaveState />
          <span className="spacer" />
          <MissingPill />
          <ExportButton />
        </div>
        <button
          type="button"
          className="btn ghost icon dock-left"
          title="Encaixar o Diretor à esquerda"
          aria-label="Encaixar o Diretor à esquerda"
          data-testid="dock-window-left"
          onClick={() => void dockLeft()}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M11 4v16" />
            <path d="M5 7h3v10H5z" fill="currentColor" stroke="none" />
          </svg>
        </button>
      </div>

      {/* As telas dividem o mesmo chat (à direita). A de edição fica montada mesmo escondida:
          prévia, linha do tempo e zoom continuam onde estavam quando a pessoa volta. */}
      <div
        className={`main on-${page}${editorPanels.compact ? ' is-compact' : ''}`}
        data-compact-panel={compactPanel ?? 'none'}
        ref={editorPanels.ref}
        style={editorPanels.style}
      >
        <div className="compact-controls">
          {editing && (
            <button type="button" className="btn small" aria-pressed={compactPanel === 'library'}
              aria-controls="editor-library" data-testid="compact-library"
              onClick={() => setCompactEditorPanel(compactPanel === 'library' ? null : 'library')}>
              {Icon.folder} Mídia e propriedades
            </button>
          )}
          <button type="button" className="btn small" aria-pressed={compactPanel === 'chat'}
            aria-controls="editor-chat" data-testid="compact-chat"
            onClick={() => {
              if (editing) setCompactEditorPanel(compactPanel === 'chat' ? null : 'chat');
              else setCompactOtherChat(!compactOtherChat);
            }}>
            {Icon.chat} Chat
          </button>
        </div>
        {page === 'capa' && <CoverPage />}
        {page === 'roteiro' && <PlanPage />}
        {page === 'momentos' && <MomentsPage />}
        {page === 'midia' && <MediaPage />}
        {page === 'exportar' && <ExportPage />}
        {page === 'audio' && <AudioPage />}
        {page === 'cor' && <ColorPage />}
        {page === 'motion' && <MotionPage />}
        <LeftPanel tab={tab} setTab={setTab} />
        <PreviewDivider {...editorPanels.propsFor('left')} />
        <Preview />
        <PreviewDivider {...editorPanels.propsFor('right')} />
        <ChatPanel />
      </div>

      {/* A divisória entre a área de cima e a linha do tempo (arrastar muda a altura da linha do tempo). */}
      {editing && <TimelineDivider />}
      <Timeline />
      {page === 'editar' && <KeyframeArea />}
      <ShortcutsCard />
      <ScreenRecorder />
      <CompareVideos />
      <MapDialog />
      <StylesDialog />
      <ShortFilterDialog />
      <SeparateDialog />
      <SwapSoundDialog />
    </div>
    {home && <ProjectsPage version={version} />}
    {/* Fora do editor (que fica sem foco atrás da tela Projetos): a janela de formatos e os avisos valem nas duas. */}
    <NewProjectModal />
    <OpenRequestCard />
    <PhonePill />
    <MissingFilesHost onRemove={removeMediaFromProject} />
    <ToastHost />
    </>
  );
}

// Ganchos para o teste de ponta a ponta (scripts/e2e.mjs).
/** Onde a camada está na tela no instante `t`, com o que ela recebe do vídeo e dos grupos (para os testes). */
const placeOnScreen = (id: string, t: number) => {
  const p = session.view;
  const c = settled(p, findClip(p, id)!, t).c;
  return { x: evalClipProp(c, 'x', t), y: evalClipProp(c, 'y', t), scale: evalClipProp(c, 'scale', t), rotZ: evalClipProp(c, 'rotZ', t) };
};
window.__diretor = { autonomy, phoneStudio, phoneTimes, moments, styles, shortFilter, session, playback, placeOnScreen, maskBoxing, groupClipping, shadowKeeping, gpuBusyCheck, maskCropping, matteSharing, lumaMatte, softMask, saveFrameImage, fileWatch, missingFiles, relinkMedia, voice, autoCaptions, loadStt, importPaths, exportProject, cancelExport, exportQueue, queueExport, saveNow, saveCopy, openProject, projects, chatRooms, createNew, showProjects, flushProjects, refreshProjects, updateThumb, addCaptionAtPlayhead, previewSettled, pages, proxies, previewPool, renderCache, previewState, compareCompositors, waves, colorActions, transitionPass, effectPass, motionActions, scene3dPass, imagePool, tracking, solving, edgeTracking, edgeChecks, cutouts, erases, timelineView, marks, loopPlay, downloads, downloadsActions: { analyze: analyzeLink, enqueueCurrent, cancel: cancelDownload, retry: retryDownload, switchQuality, updateSettings: updateDownloadSettings } };

/**
 * As áreas (Título e thumb ou, no vídeo curto, Roteiro; Melhores momentos, Mídia e Baixar e Editar). Dentro do Editar, ao lado dele, os modos: Áudio, Cor e Motion
 * 3D. Exportar é o botão azul da direita. Cada uma tem um Shift+número, e a que tem download em andamento mostra quantos.
 */
function PageTabs() {
  const page = usePage();
  const kind = videoKind(useSession().project);
  const cover = useSyncExternalStore(studio.subscribe, studio.get);
  const mm = useSyncExternalStore(moments.subscribe, moments.get);
  const d = useSyncExternalStore(downloads.subscribe, downloads.get);
  const busy = d.items.filter((it) => it.status === 'starting' || it.status === 'downloading' || it.status === 'processing' || it.status === 'queued').length;
  const editing = isEditing(page);
  const tab = (p: (typeof PAGES)[number]) => (
    <button
      key={p.id}
      className={`page-tab${p.inEdit ? ' mode' : ''}${page === p.id ? ' active' : ''}${p.id === 'editar' && editing ? ' inside' : ''}`}
      data-testid={`page-${p.id}`}
      title={`${p.hint} (Shift+${p.key})`}
      aria-current={page === p.id ? 'page' : undefined}
      onClick={() => pages.set(p.id)}
    >
      {p.id === 'capa' ? Icon.image : p.id === 'roteiro' ? Icon.pencil : p.id === 'momentos' ? Icon.spark : p.id === 'midia' ? Icon.download : p.id === 'editar' ? Icon.scissors : null}
      {p.id === 'momentos' ? (
        <>
          <span className="tab-long">{p.label}</span>
          <span className="tab-short">Momentos</span>
        </>
      ) : (
        p.label
      )}
      {p.id === 'capa' && cover.job && page !== 'capa' && <span className="page-badge">…</span>}
      {p.id === 'momentos' && mm.busy && page !== 'momentos' && <span className="page-badge">…</span>}
      {p.id === 'midia' && busy > 0 && <span className="page-badge">{busy}</span>}
    </button>
  );
  return (
    <nav className="pages nodrag" aria-label="Telas">
      {PAGES.filter((p) => ['capa', 'roteiro', 'momentos', 'midia'].includes(p.id) && inKind(p.id, kind)).map(tab)}
      <div className={`page-edit${editing ? ' open' : ''}`}>{PAGES.filter((p) => p.id === 'editar' || (editing && p.inEdit)).map(tab)}</div>
    </nav>
  );
}

/** O Exportar do alto abre a tela Exportar (formatos e fila). Exportando, mostra o andamento em qualquer tela. */
function ExportButton() {
  const here = usePage() === 'exportar';
  const q = useExportQueue();
  const run = q.running();
  const exporting = run ? `${Math.floor((run.frame / Math.max(1, run.total)) * 100)}%` : q.busy() ? '…' : null;
  return (
    <button
      className={`btn ${here ? 'on' : 'primary'}`}
      title="Formatos para cada rede, fila e como fica no celular (Shift+6)"
      aria-current={here ? 'page' : undefined}
      onClick={() => {
        // Já na tela: o botão que exporta é o grande, embaixo dos ajustes.
        if (here) document.querySelector<HTMLElement>('[data-testid=export-go]')?.focus();
        else pages.set('exportar');
      }}
      data-testid="export-top"
    >
      {Icon.export} Exportar
      {exporting && (
        <span className="page-badge" data-testid="export-badge">
          {exporting}
        </span>
      )}
    </button>
  );
}

