// Tela "Exportar" (Shift+6): formatos prontos para cada rede, ajustes do arquivo,
// estimativa de tempo e tamanho, a fila e como o vídeo fica no celular, com as áreas
// que a interface de cada rede cobre.
import { useEffect, useMemo, useRef, useState } from 'react';
import { saveFrameAndTell } from './frameImage';
import { AUDIO_FORMATS, type AudioFormat, COMFORT_LUFS, COMFORT_MAX_BOOST_DB, exportDuration, frameCount, SOCIAL_LUFS, VOLUME_MODES, volumeMode, type VolumeMode } from '../core/export';
import {
  aspectMismatch,
  AUDIO_BITRATE,
  DEFAULT_SPEED,
  estimateAudioBytes,
  estimateAudioSeconds,
  estimateBytes,
  estimateSeconds,
  EXPORT_CONTENTS,
  type ExportContent,
  type ExportPreset,
  type ExportSettings,
  fileExtension,
  fitTransform,
  FRAME_PLACES,
  framePlace,
  type FramePlace,
  isReels43,
  fmtDuration,
  fmtFps,
  fmtSize,
  hasAudio,
  MAX_SIDE,
  MIN_SIDE,
  MP3_BITRATE,
  orientation,
  outputFormat,
  type Platform,
  PLATFORM_NAMES,
  PRESETS,
  presetFor,
  outputFps,
  SAFE_ZONES,
  safeFileName,
  shiftYOps,
  videoBitrate,
} from '../core/exportSettings';
import { findClip, PROJECT_FORMATS, PROJECT_FPS, type Project } from '../core/model';
import { formatMenu } from './FormatPicker';
import { type Covered, coveredTexts } from '../core/safeArea';
import { thickenOps, thinLines } from '../core/thinLines';
import { renderFrame } from '../core/render';
import { colorize } from './colorPass';
import { transition } from './transitionPass';
import { effect } from './effectPass';
import { compareWith } from './CompareVideos';
import { scene3d } from './scene3dPass';
import { imageGetter } from './images';
import type { ExportOutput } from './exporter';
import { exportQueue, type QueueItem, remainingSeconds, useExportQueue } from './exportQueue';
import { shortFilter } from './shortFilterStudio';
import { previewPool, previewSettled } from './Preview';
import { copyCredits, creditsOf } from './sounds';
import { fmtTime, parseClock, playback, session, useMarks, usePlayback, useSession } from './store';
import { markedRange } from './timelineLogic';
import { type ExportLook, projectRange, rangeLook } from '../core/exportRange';
import { blocksExport, missingDialog, useMissing } from './MissingFiles';
import { fileWatch } from './fileWatch';
import { isShort } from '../core/cover';
import { CoverPicks } from './CoverPicks';
import { Icon, run, showToast, TextField } from './ui';
import { chooseProjectFps } from './projectFps';

/** Nome do formato na fila: "TikTok", "YouTube", "1080×1080". */
function formatName(preset: ExportPreset, platform: Platform, w: number, h: number): string {
  if (preset === 'vertical') return PLATFORM_NAMES[platform];
  if (preset === 'custom') return `${w}×${h}`;
  return PRESETS[preset].label;
}

/** "O que exportar": o vídeo com o som, só a imagem ou só o som. */
const CONTENT_CHOICES: { id: ExportContent; label: string; tip: string; icon: keyof typeof Icon }[] = [
  { id: 'both', label: 'Vídeo e áudio', tip: 'O vídeo com o som, como na prévia (MP4).', icon: 'video' },
  { id: 'video', label: 'Só o vídeo', tip: 'Só a imagem, sem som (MP4). Bom para pôr outra trilha depois, em outro programa.', icon: 'mute' },
  { id: 'audio', label: 'Só o áudio', tip: 'Só o som do projeto (fala, música e efeitos, como na mixagem), em MP3 ou WAV.', icon: 'music' },
];

/** Onde o quadro 4:3 fica no vídeo do tamanho do Reels. */
const PLACE_CHOICES: { id: FramePlace; label: string; tip: string }[] = [
  { id: 'top', label: 'Em cima', tip: 'Logo abaixo das abas do app, longe da parte de baixo, onde os comentários abrem.' },
  { id: 'middle', label: 'No meio', tip: 'No meio da tela, com faixas iguais em cima e embaixo.' },
];

/** Volume do som que sai (também na tela Áudio). */
export const VOLUME_CHOICES: Record<VolumeMode, { label: string; note: string }> = {
  original: { label: 'Original', note: 'Sai igual ao que você ouve na linha do tempo, sem mexer em nada.' },
  confortavel: {
    label: 'Confortável',
    note: `−${Math.abs(COMFORT_LUFS)} LUFS, um pouco mais baixo que o Redes sociais: nem alto, nem baixo. Som baixo sobe no máximo ${COMFORT_MAX_BOOST_DB} dB, para o chiado não subir muito.`,
  },
  redes: {
    label: 'Redes sociais',
    note: `−${Math.abs(SOCIAL_LUFS)} LUFS, alto como uma música lançada: o melhor para ouvir no celular. Os picos são segurados para não distorcer.`,
  },
};

/** "Áudio MP3", "Áudio WAV". */
const audioFormatName = (f: AudioFormat) => `Áudio ${f.toUpperCase()}`;

/** Pasta escolhida, curta: "Vídeos › Diretor". */
export function shortDir(dir: string): string {
  const parts = dir.split(/[\\/]+/).filter(Boolean);
  return parts.length <= 2 ? dir : `${parts.at(-2)} › ${parts.at(-1)}`;
}

/** Pasta padrão (Vídeos\Diretor), pedida uma vez ao processo principal. */
let defaultDir: Promise<string> | null = null;
export const getDefaultDir = () => (defaultDir ??= window.diretor?.exportDefaultDir() ?? Promise.resolve(''));
/** O Quick Sync funciona aqui? (testado uma vez pelo processo principal). */
let qsvInfo: Promise<boolean> | null = null;
const getQsv = () => (qsvInfo ??= window.diretor?.exportEncoders().then((r) => r.qsv, () => false) ?? Promise.resolve(false));

/**
 * Põe o projeto (o aceito, sem rascunho) na fila com estes ajustes. Usado pelo botão
 * da tela e pela IA no chat. Devolve o item ou um erro.
 */
let adding: Promise<unknown> = Promise.resolve();

export function queueExport(opts: Parameters<typeof addToQueue>[0]): ReturnType<typeof addToQueue> {
  // Um pedido de cada vez: o segundo só escolhe o nome do arquivo depois que o primeiro já reservou o dele.
  const next = adding.then(() => addToQueue(opts));
  adding = next.catch(() => undefined);
  return next;
}

async function addToQueue(opts: {
  project: Project;
  /** Só um trecho: de onde sai a imagem. */
  look?: ExportLook;
  settings: ExportSettings;
  platform: Platform;
  name: string;
  dir?: string;
  by?: 'claude' | 'codex' | null;
}): Promise<{ item: QueueItem; renamed: boolean } | { error: string }> {
  const api = window.diretor;
  if (!api) return { error: 'Exportação disponível apenas no aplicativo.' };
  const p = opts.project;
  if (!p.clips.length) return { error: 'O projeto está vazio.' };
  const s = opts.settings;
  const content = s.content;
  const audio = hasAudio(p);
  if (content === 'audio' && !audio) return { error: 'O projeto não tem som: não há áudio para exportar.' };
  // Som no arquivo (Só o vídeo sai sem) e se ele vai ser medido para acertar o volume.
  const sound = content !== 'video' && audio;
  const measure = sound && s.volume !== 'original';
  const fmt = outputFormat(p, s);
  const q = s.quality;
  const folder = opts.dir || exportQueue.prefs().dir || (await getDefaultDir());
  if (!folder) return { error: `Escolha a pasta onde salvar ${content === 'audio' ? 'o áudio' : 'o vídeo'}.` };
  const base = safeFileName(opts.name || p.name) + (s.draft && content !== 'audio' ? ' (rascunho)' : '');
  const ext = fileExtension(content, s.audioFormat);
  const format = content === 'audio' ? audioFormatName(s.audioFormat) : formatName(s.preset, opts.platform, fmt.width, fmt.height);
  // Nome repetido: "Vídeo (TikTok sem som).mp4" no Só o vídeo; no Só o áudio, "Vídeo (2).mp3", como no Windows.
  const tag = content === 'audio' ? undefined : content === 'video' ? `${format} sem som` : format;
  const free = await api.exportFreePath(folder, base, exportQueue.takenPaths(), tag, ext);
  if ('error' in free) return { error: free.error };
  const output = await outputFor(p, s);
  const frames = frameCount(p, fmt.fps);
  const duration = exportDuration(p);
  const item = exportQueue.add({
    label: `${base} · ${format}${content === 'video' ? ' · sem som' : ''}`,
    outPath: free.path,
    project: structuredClone(p),
    ...(opts.look ? { look: structuredClone(opts.look) } : {}),
    output,
    estimate:
      content === 'audio'
        ? { seconds: estimateAudioSeconds(duration, measure), bytes: estimateAudioBytes(duration, s.audioFormat, q) }
        : {
            seconds: estimateSeconds(frames, fmt.width, fmt.height, exportQueue.speed() ?? DEFAULT_SPEED, measure),
            bytes: estimateBytes(duration, fmt.width, fmt.height, fmt.fps, q, sound),
          },
    by: opts.by ?? null,
  });
  const fileName = free.path.split(/[\\/]/).pop() ?? '';
  return { item, renamed: fileName !== `${base}.${ext}` };
}

const FORMATS = ['vertical', 'youtube', 'youtube4k', 'custom'] as const;
const PLATFORMS = ['tiktok', 'reels', 'shorts'] as const;
const QUALITIES = ['alta', 'media', 'leve'] as const;

/** O vídeo que sai com estes ajustes: tamanho, qualidade, som e codificador. */
export async function outputFor(p: Project, s: ExportSettings): Promise<ExportOutput> {
  const fmt = outputFormat(p, s);
  const audio = s.content === 'audio';
  return {
    ...fmt,
    videoBitrate: videoBitrate(fmt.width, fmt.height, fmt.fps, s.quality),
    audioBitrate: audio ? MP3_BITRATE[s.quality] : AUDIO_BITRATE[s.quality],
    quickSync: !audio && s.quickSync && (await getQsv()),
    volume: s.content !== 'video' && hasAudio(p) ? s.volume : 'original',
    content: s.content,
    audioFormat: s.audioFormat,
    ...(s.draft && !audio ? { draft: true } : {}),
    place: framePlace(p, s, fmt),
  };
}

/**
 * Pedido da IA no chat (ferramenta export_video): entra na mesma fila, com os ajustes
 * da tela, mudando só o que ela pediu. Nunca sobrescreve (o formato entra no nome).
 * O "O que exportar" não vem da tela: sem `content`, sai o vídeo com o som.
 */
export async function exportFromChat(params: Record<string, unknown>, by: 'claude' | 'codex' | null): Promise<unknown> {
  const invalid = (message: string) => ({ error: 'invalid_param', message });
  const p = session.project;
  if (!p.clips.length) return { error: 'empty_project', message: 'O projeto está vazio: não há o que exportar.' };
  const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null | undefined => (v === undefined ? undefined : list.includes(v as T) ? (v as T) : null);
  const format = oneOf(params.format, FORMATS);
  const platform = oneOf(params.platform, PLATFORMS);
  const quality = oneOf(params.quality, QUALITIES);
  const content = oneOf(params.content, EXPORT_CONTENTS);
  const audioFormat = oneOf(params.audioFormat, AUDIO_FORMATS);
  const place = oneOf(params.place, FRAME_PLACES);
  const volume = params.volume === undefined ? undefined : volumeMode(params.volume);
  if (format === null) return invalid(`format: ${FORMATS.join(', ')}.`);
  if (platform === null) return invalid(`platform: ${PLATFORMS.join(', ')}.`);
  if (quality === null) return invalid(`quality: ${QUALITIES.join(', ')}.`);
  if (content === null) return invalid(`content: ${EXPORT_CONTENTS.join(', ')}.`);
  if (audioFormat === null) return invalid(`audioFormat: ${AUDIO_FORMATS.join(', ')}.`);
  if (place === null) return invalid(`place: ${FRAME_PLACES.join(', ')}.`);
  if (volume === null) return invalid(`volume: ${VOLUME_MODES.join(', ')}.`);
  if (content === 'audio' && !hasAudio(p)) return { error: 'no_audio', message: 'O projeto não tem som: não há áudio para exportar.' };
  // O FPS é o do projeto, escolhido pela pessoa: a exportação nunca sai em outro.
  if (params.fps !== undefined)
    return invalid(`O vídeo sai sempre no FPS do projeto (${fmtFps(outputFps(p))}). Só a pessoa troca, na linha do tempo ou na tela Exportar.`);
  const preset = format ?? presetFor(p);
  const size = { width: 0, height: 0 };
  if (preset === 'custom') {
    for (const k of ['width', 'height'] as const) {
      const v = params[k];
      if (v === undefined) continue;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < MIN_SIDE || v > MAX_SIDE) return invalid(`${k} vai de ${MIN_SIDE} a ${MAX_SIDE}.`);
      size[k] = Math.round(v);
    }
  } else if (params.width !== undefined || params.height !== undefined) {
    return invalid('width e height só valem com format "custom".');
  }
  for (const k of ['loudness', 'quickSync', 'draft'] as const) if (params[k] !== undefined && typeof params[k] !== 'boolean') return invalid(`${k} deve ser true ou false.`);
  if (params.name !== undefined && (typeof params.name !== 'string' || !params.name.trim())) return invalid('name deve ser um texto (sem extensão).');
  const prefs = exportQueue.prefs();
  // loudness (antigo): true = o volume das redes; false = como está.
  const legacy = typeof params.loudness === 'boolean' ? (params.loudness ? 'redes' : 'original') : undefined;
  const settings: ExportSettings = {
    content: content ?? 'both',
    audioFormat: audioFormat ?? prefs.audioFormat,
    preset,
    ...size,
    quality: quality ?? prefs.quality,
    quickSync: (params.quickSync as boolean | undefined) ?? prefs.quickSync,
    volume: volume ?? legacy ?? prefs.volume,
    place: place ?? prefs.place,
    draft: params.draft === true,
  };
  const r = await queueExport({ project: p, settings, platform: platform ?? prefs.platform, name: (params.name as string | undefined) ?? p.name, by });
  if ('error' in r) return { error: 'export_failed', message: r.error };
  const it = r.item;
  const ahead = exportQueue.items().filter((x) => x.id !== it.id && (x.state === 'running' || x.state === 'waiting')).length;
  const o = it.output;
  const output =
    o.content === 'audio'
      ? o.audioFormat === 'wav'
        ? 'WAV 48 kHz, 16 bits, estéreo'
        : `MP3 ${o.audioBitrate / 1000} kbps, 48 kHz, estéreo`
      : `${o.width}x${o.height}, ${fmtFps(o.fps)} fps${o.content === 'video' ? ', sem som' : ''}`;
  return {
    queued: true,
    name: it.label,
    file: it.outPath,
    renamed: r.renamed || undefined,
    output,
    volume: o.content === 'video' ? undefined : o.volume,
    videosAhead: ahead,
    estimate: fmtDuration(it.estimate.seconds),
    size: `~${fmtSize(it.estimate.bytes)}`,
    draftLeftOut: session.openProposal?.status === 'active' ? 'O rascunho aberto não entrou: só o que já foi aceito.' : undefined,
    next: 'A fila segue sozinha e o Diretor avisa o usuário quando o vídeo ficar pronto; export_status mostra o andamento.',
  };
}

/** Andamento da fila para a IA (ferramenta export_status). */
export function exportStatusForChat(): unknown {
  return {
    items: exportQueue.items().map((it) => ({
      name: it.label,
      file: it.outPath,
      state: it.state,
      percent: it.state === 'done' ? 100 : it.state === 'running' ? Math.floor((it.frame / Math.max(1, it.total)) * 100) : 0,
      remaining: it.state === 'running' ? (remainingSeconds(it) === null ? undefined : fmtDuration(remainingSeconds(it)!)) : undefined,
      warning: it.result?.warning,
      error: it.state === 'failed' ? it.result?.error : undefined,
    })),
  };
}

export function ExportPage() {
  const s = useSession();
  const q = useExportQueue();
  const prefs = q.prefs();
  const project = s.project;
  const { width: W, height: H } = project.settings;
  // O formato começa no que combina com o projeto (e volta a ele quando o projeto muda de tamanho).
  const [preset, setPreset] = useState<ExportPreset>(() => presetFor(project));
  useEffect(() => setPreset(presetFor(session.project)), [W, H]);
  const [name, setName] = useState(project.name || 'Vídeo');
  useEffect(() => setName(project.name || 'Vídeo'), [project.name]);
  const [dir, setDir] = useState(prefs.dir);
  useEffect(() => {
    if (!prefs.dir) void getDefaultDir().then(setDir);
    else setDir(prefs.dir);
  }, [prefs.dir]);
  const [qsv, setQsv] = useState<boolean | null>(null);
  useEffect(() => void getQsv().then(setQsv), []);

  // Trecho marcado com I e O na tela Editar: dá para exportar só ele (para mandar um pedaço para aprovar).
  // Aqui também se digita o começo e o fim: o que foi digitado vale nesta tela e não mexe nas marcas.
  const marked = markedRange(useMarks());
  const total = exportDuration(project);
  const [onlyRange, setOnlyRange] = useState(false);
  const [typed, setTyped] = useState<[number, number] | null>(null);
  useEffect(() => setTyped(null), [marked?.[0], marked?.[1]]);
  const [from, to] = typed ?? marked ?? [0, total];
  const range: [number, number] = [Math.min(from, total), Math.min(to, total)];
  const toExport = useMemo(() => (onlyRange && range[1] > range[0] ? projectRange(project, range[0], range[1]) : project), [project, onlyRange, range[0], range[1]]);
  // (O trecho que é o vídeo todo sai como o vídeo todo.)
  const useRange = toExport !== project;
  // Rascunho rápido: vale só para este clique (não fica guardado, para um vídeo de publicar nunca sair em rascunho sem querer).
  const [draft, setDraft] = useState(false);
  const settings: ExportSettings = { ...prefs, preset, draft: draft && prefs.content !== 'audio' };
  const content = prefs.content;
  const audioOnly = content === 'audio';
  const fmt = outputFormat(project, settings);
  const audio = hasAudio(toExport);
  // Som no arquivo (Só o vídeo sai sem) e se ele vai ser medido para acertar o volume.
  const sound = content !== 'video' && audio;
  const measure = sound && prefs.volume !== 'original';
  // Só o áudio num projeto sem som: não há o que exportar.
  const noSound = audioOnly && !audio;
  const ext = fileExtension(content, prefs.audioFormat);
  const duration = exportDuration(toExport);
  const frames = frameCount(toExport, fmt.fps);
  const seconds = audioOnly ? estimateAudioSeconds(duration, measure) : estimateSeconds(frames, fmt.width, fmt.height, q.speed() ?? DEFAULT_SPEED, measure);
  const bytes = audioOnly ? estimateAudioBytes(duration, prefs.audioFormat, prefs.quality) : estimateBytes(duration, fmt.width, fmt.height, fmt.fps, prefs.quality, sound);
  // Projeto 4:3 no tamanho do Reels: as faixas são de propósito, e dá para escolher a altura do quadro.
  const place = framePlace(project, settings, fmt);
  const reels43 = !audioOnly && isReels43(project) && fmt.height > fmt.width;
  const mismatch = !audioOnly && !reels43 && aspectMismatch(W, H, fmt.width, fmt.height);
  // O formato pronto do projeto com a proporção desta saída (para trocar o projeto em vez de sair com faixas).
  const sameRatio = mismatch ? PROJECT_FORMATS.find((f) => Math.abs(f.width / f.height - fmt.width / fmt.height) < 0.01) : undefined;
  const empty = project.clips.length === 0;
  const credits = creditsOf(project).length;
  const busy = q.busy();
  const tall = fmt.height > fmt.width;
  const net = PLATFORM_NAMES[prefs.platform];
  const thinNet = prefs.platform === 'reels' ? 'Instagram' : net;
  const covered = useMemo(
    () => {
      const ctx = tall && !audioOnly ? document.createElement('canvas').getContext('2d') : null;
      return ctx ? coveredTexts(ctx, project, fmt.width, fmt.height, prefs.platform, place) : [];
    },
    [project, fmt.width, fmt.height, prefs.platform, tall, audioOnly, place],
  );
  const thin = useMemo(() => (tall && !audioOnly ? thinLines(project) : []), [project, tall, audioOnly]);
  const wav = audioOnly && prefs.audioFormat === 'wav';
  const fixable = covered.filter((w) => w.shiftPx !== null);
  // Um clique leva os textos da faixa de cima ou de baixo para logo fora dela (Ctrl+Z desfaz).
  const fixTexts = () => {
    const ops = fixable.flatMap((w) => {
      const c = findClip(session.project, w.clipId);
      return c ? shiftYOps(c, w.shiftPx!) : [];
    });
    if (!ops.length) return;
    if (run(ops, `Tirar textos da área coberta do ${net}`))
      showToast(`${fixable.length === 1 ? 'O texto foi' : `${fixable.length} textos foram`} para a área livre do ${net}. Ctrl+Z desfaz.`);
  };

  // Falta um arquivo que está no vídeo: ele não sai sem ele (melhor saber aqui do que no meio da fila).
  useMissing();
  const lost = blocksExport(toExport, audioOnly);

  const go = async () => {
    if (empty) return showToast('O projeto está vazio: importe um vídeo antes de exportar.', true);
    if (noSound) return showToast('O projeto não tem som: não há áudio para exportar.', true);
    await fileWatch.check();
    if (blocksExport(toExport, audioOnly).length) return missingDialog.set(true);
    if (session.openProposal?.status === 'active' && !confirm('Há um rascunho pendente. A exportação usa só o que já foi aceito. Continuar?')) return;
    const r = await queueExport({
      project: useRange ? projectRange(session.project, range[0], range[1]) : session.project,
      ...(useRange ? { look: rangeLook(session.project, range[0], range[1]) } : {}),
      settings,
      platform: prefs.platform,
      name: useRange ? `${name} (trecho)` : name,
      dir,
    });
    if ('error' in r) return showToast(r.error, true);
    if (r.renamed) showToast(`Já existe um vídeo com esse nome: este vai como ${r.item.outPath.split(/[\\/]/).pop()}.`);
  };
  const chooseDir = async () => {
    const d = await window.diretor?.exportChooseDir(dir);
    if (d) q.setPrefs({ dir: d });
  };

  const fpsText = `${fmtFps(outputFps(project))} fps`;
  const cards: { id: ExportPreset; title: string; sub: string; shape: 'tall' | 'wide' | 'wide4k' | 'square' }[] = [
    { id: 'vertical', title: PRESETS.vertical.label, sub: `1080×1920 · em pé · ${fpsText}`, shape: 'tall' },
    { id: 'youtube', title: PRESETS.youtube.label, sub: `1920×1080 · deitado · ${fpsText}`, shape: 'wide' },
    { id: 'youtube4k', title: PRESETS.youtube4k.label, sub: `3840×2160 · deitado · ${fpsText}`, shape: 'wide4k' },
    { id: 'custom', title: 'Personalizado', sub: `Tamanho à mão · ${fpsText}`, shape: 'square' },
  ];

  return (
    <div className="export-page" data-testid="export-page">
      <section className="panel export-main">
        <div className="scroll export-scroll">
          <h3 className="ex-h">O que exportar</h3>
          <div className="seg ex-content" role="radiogroup" aria-label="O que exportar">
            {CONTENT_CHOICES.map((c) => (
              <button key={c.id} className={content === c.id ? 'on' : ''} role="radio" aria-checked={content === c.id} onClick={() => q.setPrefs({ content: c.id })} title={c.tip} data-testid={`export-content-${c.id}`}>
                {Icon[c.icon]}
                <span>{c.label}</span>
              </button>
            ))}
          </div>
          {audioOnly ? (
            <>
              <h3 className="ex-h">Formato do áudio</h3>
              <div className="ex-formats">
                {AUDIO_FORMATS.map((f) => (
                  <button
                    key={f}
                    className={`ex-format ${prefs.audioFormat === f ? 'on' : ''}`}
                    onClick={() => q.setPrefs({ audioFormat: f })}
                    data-testid={`export-audio-${f}`}
                    aria-pressed={prefs.audioFormat === f}
                  >
                    <span className="ex-audio-ico">{f === 'mp3' ? Icon.music : Icon.wave}</span>
                    <span className="ex-format-text">
                      <b>{f.toUpperCase()}</b>
                      <small>{f === 'mp3' ? `Toca em qualquer lugar · ${MP3_BITRATE[prefs.quality] / 1000} kbps` : 'Sem perda · para outro editor ou estúdio'}</small>
                    </span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <h3 className="ex-h">Formato</h3>
              <div className="ex-formats">
                {cards.map((c) => (
                  <button key={c.id} className={`ex-format ${preset === c.id ? 'on' : ''}`} onClick={() => setPreset(c.id)} data-testid={`export-preset-${c.id}`} aria-pressed={preset === c.id}>
                    <span className={`ex-shape ${c.shape}`} />
                    <span className="ex-format-text">
                      <b>{c.title}</b>
                      <small>{c.sub}</small>
                    </span>
                  </button>
                ))}
              </div>
              {preset === 'custom' && <CustomFields project={project} prefs={prefs} />}
              {reels43 && (
                <div className="ex-fps" data-testid="export-place">
                  <h3 className="ex-h">Lugar do 4:3</h3>
                  <div className="seg" role="radiogroup" aria-label="Lugar do 4:3 na tela do celular">
                    {PLACE_CHOICES.map((c) => (
                      <button key={c.id} className={place === c.id ? 'on' : ''} role="radio" aria-checked={place === c.id} title={c.tip} onClick={() => q.setPrefs({ place: c.id })} data-testid={`export-place-${c.id}`}>
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <FpsChoice project={project} />
            </>
          )}
          <div className={`ex-bottom ${audioOnly ? 'solo' : ''}`}>
            {!audioOnly && (
              <div className={`ex-phone-col ${tall ? '' : 'wide'}`}>
                <h3 className="ex-h">{tall ? 'Como fica no celular' : 'Como fica'}</h3>
                <PhonePreview project={project} outW={fmt.width} outH={fmt.height} platform={prefs.platform} place={place} />
              </div>
            )}
            <div className="ex-queue-col">
              {isShort(project.settings) && !audioOnly && (
                <div className="ex-cover" data-testid="export-cover">
                  <h3 className="ex-h" title="Os momentos mais bonitos do vídeo, sem a legenda. A capa aparece no seu perfil; no feed, o vídeo já abre tocando.">
                    Capa <small>não precisa exportar o vídeo antes</small>
                  </h3>
                  <CoverPicks inExport />
                </div>
              )}
              <div className="ex-queue-head">
                <h3 className="ex-h" title="Pode continuar editando ou trocar de tela: a fila segue sozinha e avisa quando cada vídeo ficar pronto.">Fila</h3>
                {q.items().some((it) => it.state !== 'running' && it.state !== 'waiting') && (
                  <button className="btn ghost small" onClick={() => q.clearFinished()}>
                    Limpar prontos
                  </button>
                )}
              </div>
              <QueueList />
            </div>
          </div>
        </div>
      </section>

      <section className="panel export-side">
        <div className="scroll export-side-scroll">
          <h3 className="ex-h">Ajustes</h3>
          <label className="ex-label" htmlFor="ex-name">
            Nome do arquivo
          </label>
          <div className="ex-name">
            <input id="ex-name" className="input" value={name} onChange={(e) => setName(e.target.value)} data-testid="export-name" spellCheck={false} />
            <span data-testid="export-ext">.{ext}</span>
          </div>
          <label className="ex-label">Pasta</label>
          <div className="ex-dir" title={dir}>
            <span>{dir ? shortDir(dir) : '…'}</span>
            <button className="btn small" onClick={chooseDir}>
              Escolher
            </button>
          </div>
          <label className="ex-label">Qualidade</label>
          <div className="seg ex-quality" role="radiogroup" aria-label="Qualidade" title={wav ? 'O WAV sai sem perda: a qualidade não muda nada.' : undefined}>
            {(['alta', 'media', 'leve'] as const).map((k) => (
              <button
                key={k}
                className={prefs.quality === k ? 'on' : ''}
                role="radio"
                aria-checked={prefs.quality === k}
                disabled={wav}
                onClick={() => q.setPrefs({ quality: k })}
                data-testid={`export-quality-${k}`}
              >
                {k === 'alta' ? 'Alta' : k === 'media' ? 'Média' : 'Leve'}
              </button>
            ))}
          </div>
          <Switch
            on={onlyRange && !empty}
            disabled={empty}
            onChange={setOnlyRange}
            label={marked ? `Só um trecho (marcado: ${fmtTime(marked[0])} a ${fmtTime(marked[1])})` : 'Só um trecho'}
            note="Bom para mandar um pedaço para aprovar. O projeto não muda."
            testId="export-range"
          />
          {onlyRange && !empty && (
            <div className="ex-range">
              <RangeField label="Começo" value={range[0]} fps={project.settings.fps} onSet={(v) => setTyped([Math.min(v, total), range[1]])} valid={(v) => v < range[1]} testId="export-range-from" />
              <RangeField label="Fim" value={range[1]} fps={project.settings.fps} onSet={(v) => setTyped([range[0], Math.min(v, total)])} valid={(v) => v > range[0]} testId="export-range-to" />
            </div>
          )}
          {!audioOnly && (
            <Switch
              on={draft}
              onChange={setDraft}
              label="Rascunho rápido"
              note="Para conferir a montagem, não para publicar: sai em 720p, com metade dos quadros por segundo e sem o Rastro ao andar. Bem mais rápido em projeto pesado."
              testId="export-draft"
            />
          )}
          {!audioOnly && (
            <Switch
              on={prefs.quickSync && qsv !== false}
              disabled={qsv === false}
              onChange={(v) => q.setPrefs({ quickSync: v })}
              label="Quick Sync (bem mais rápido)"
              note={qsv === false ? 'O Quick Sync do processador Intel não funciona neste computador: o vídeo sai pelo processador.' : 'Usa o Quick Sync do processador Intel. Se falhar, ou se a placa de vídeo já estiver ocupada desenhando (vídeo com muitos grupos e formas), o Diretor troca sozinho para o processador.'}
              testId="export-qsv"
            />
          )}
          <label className="ex-label">Volume do som</label>
          <div className="seg ex-volume" role="radiogroup" aria-label="Volume do som">
            {VOLUME_MODES.map((v) => (
              <button
                key={v}
                className={prefs.volume === v ? 'on' : ''}
                role="radio"
                aria-checked={prefs.volume === v}
                disabled={!sound}
                onClick={() => q.setPrefs({ volume: v })}
                title={VOLUME_CHOICES[v].note}
                data-testid={`export-volume-${v}`}
              >
                {VOLUME_CHOICES[v].label}
              </button>
            ))}
          </div>
          <p className="hint ex-volume-note" data-testid="export-volume-note">
            {sound ? VOLUME_CHOICES[prefs.volume].note : content === 'video' ? 'Só o vídeo: o arquivo sai sem som.' : 'O projeto não tem som.'}
          </p>
          {thin.length > 0 && (
            <div className="ex-warn" title={thin.some((l) => l.moving) ? 'Zoom e movimento pioram o serrilhado. Engrossar ajuda; parada, a linha sai mais limpa ainda.' : 'A rede comprime o vídeo de novo, e linha fina se perde.'} data-testid="export-thin-lines">
              {thin.some((l) => l.moving) ? `Linhas finas em movimento: devem serrilhar no ${thinNet}.` : `Linhas finas: podem serrilhar no ${thinNet}.`}
              <button className="btn small ex-fix" onClick={() => run(thickenOps(thin), 'Engrossar as linhas') && showToast('Linhas engrossadas. Ctrl+Z desfaz.')} data-testid="export-thin-fix">
                Engrossar
              </button>
            </div>
          )}
          <div className="ex-estimate" data-testid="export-estimate" title={q.speed() ? undefined : 'Fica mais certo depois da primeira exportação.'}>
            Tempo estimado: <b>{fmtDuration(seconds)}</b> · Tamanho: <b>~{fmtSize(bytes)}</b>
          </div>
          <div className="ex-summary" data-testid="export-summary">
            {audioOnly ? (
              <>
                Sai assim: <b>{prefs.audioFormat.toUpperCase()}</b> · {wav ? '16 bits' : <b>{MP3_BITRATE[prefs.quality] / 1000} kbps</b>} · estéreo · 48 kHz · só o som · duração <b>{fmtTime(duration)}</b>
              </>
            ) : (
              <>
                Sai assim: <b>{fmt.width}×{fmt.height}</b> · {orientation(fmt.width, fmt.height)} · H.264 · <b>{fmtFps(fmt.fps)} fps</b>
                {sound ? ` · som AAC ${AUDIO_BITRATE[prefs.quality] / 1000} kbps` : ' · sem som'} · duração <b>{fmtTime(duration)}</b>
              </>
            )}
          </div>
          {lost.length > 0 && (
            <div className="ex-warn" data-testid="export-missing">
              {lost.length === 1 ? `“${lost[0].media.name}” foi apagado ou mudou de pasta no computador: o vídeo não sai sem ele.` : `${lost.length} arquivos do vídeo foram apagados ou mudaram de pasta no computador: ele não sai sem eles.`}
              <button className="btn small ex-fix" onClick={() => missingDialog.set(true)} data-testid="export-missing-fix">
                Resolver
              </button>
            </div>
          )}
          {noSound && (
            <div className="ex-warn" data-testid="export-no-sound">
              O projeto não tem som: não há áudio para exportar. Escolha Vídeo e áudio ou Só o vídeo.
            </div>
          )}
          {mismatch && (
            <div className="ex-warn" data-testid="export-bars">
              O projeto é {orientation(W, H)} ({W}×{H}): neste formato ele fica inteiro no meio, com faixas pretas {fmt.height / fmt.width > H / W ? 'em cima e embaixo' : 'dos lados'}.
              {sameRatio && (
                <button className="btn small ex-fix" onClick={() => formatMenu.set(true, sameRatio.id)} title="Muda o formato do projeto (ou faz uma cópia nele) e reenquadra o vídeo, sem faixas pretas." data-testid="export-change-format">
                  Trocar o projeto para {sameRatio.id.replace('x', ':')}
                </button>
              )}
            </div>
          )}
          {covered.length > 0 && (
            <div className="ex-warn" data-testid="export-covered">
              {summarizeWarnings(covered, prefs.platform)}
              {fixable.length > 0 && (
                <button className="btn small ex-fix" onClick={fixTexts} data-testid="export-fix-texts">
                  Mover para a área livre
                </button>
              )}
              {covered.some((w) => w.held) && (
                <p className="hint" data-testid="export-covered-held">
                  O que está dentro de um grupo fica no lugar, para não desmontar o desenho. Se precisar, mova o grupo.
                </p>
              )}
            </div>
          )}
          {credits > 0 && (
            <div className="ex-warn" data-testid="export-credits">
              {credits === 1 ? 'Um arquivo da internet pede' : `${credits} arquivos da internet pedem`} crédito na descrição do vídeo.
              <button className="btn small ex-fix" onClick={() => void copyCredits()} data-testid="export-copy-credits">
                Copiar créditos
              </button>
            </div>
          )}
        </div>
        <div className="ex-foot">
          <button className="btn primary lg ex-go" onClick={() => void go()} disabled={empty || noSound} data-testid="export-go">
            {Icon.export} {busy ? 'Pôr na fila' : 'Exportar'}
          </button>
          {busy && <p className="hint ex-go-hint">Entra na fila depois do atual.</p>}
          <button
            className="btn ghost ex-still"
            onClick={() => void saveFrameAndTell()}
            disabled={empty}
            title="O quadro onde está a agulha, em PNG ou JPG e no tamanho do projeto. Bom para a capa (thumbnail) do vídeo."
            data-testid="export-still"
          >
            {Icon.snapshot} Salvar quadro como imagem
          </button>
          <button
            className="btn ghost ex-still"
            onClick={() => shortFilter.show('nova')}
            title="Filtro de Vídeos Curtos: dá nota a cada critério (ideia, hook, primeira prova...) com o segundo que justifica, um veredito e até três correções. Também avalia um vídeo da Mídia ou um link."
            data-testid="export-filter"
          >
            {Icon.spark} Avaliar antes de postar
          </button>
        </div>
      </section>
    </div>
  );
}

/** Um tempo digitado ("8,5" ou "0:08.50"). O que não dá para usar volta ao de antes, com o motivo. */
function RangeField(p: { label: string; value: number; fps: number; onSet: (v: number) => void; valid: (v: number) => boolean; testId: string }) {
  return (
    <label className="ex-range-field" title="Em segundos (8,5) ou minutos e segundos (1:02,5)">
      <span>{p.label}</span>
      <TextField
        value={fmtTime(p.value, p.fps)}
        onCommit={(text) => {
          const v = parseClock(text);
          if (v === null) return showToast('Não entendi esse tempo: use 8,5 ou 1:02,5.', true);
          if (!p.valid(v)) return showToast('O fim precisa vir depois do começo.', true);
          p.onSet(v);
        }}
        testId={p.testId}
      />
    </label>
  );
}

export function Switch(p: { on: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string; note?: string; testId: string }) {
  return (
    <div className={`ex-switch ${p.disabled ? 'disabled' : ''}`}>
      <div className="ex-switch-text" title={p.note}>
        <span>{p.label}</span>
      </div>
      <button className={`switch ${p.on ? 'on' : ''}`} role="switch" aria-checked={p.on} aria-label={p.label} disabled={p.disabled} onClick={() => p.onChange(!p.on)} data-testid={p.testId}>
        <i />
      </button>
    </div>
  );
}

function CustomFields({ project, prefs }: { project: Project; prefs: ReturnType<typeof exportQueue.prefs> }) {
  const num = (v: string) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n > 0 ? Math.max(MIN_SIDE, Math.min(MAX_SIDE, n)) : 0;
  };
  return (
    <div className="ex-custom" data-testid="export-custom">
      <label>
        <span>Largura</span>
        <input className="input" inputMode="numeric" placeholder={String(project.settings.width)} defaultValue={prefs.width || ''} onBlur={(e) => exportQueue.setPrefs({ width: num(e.target.value) })} data-testid="export-width" title="Vazio: o tamanho do projeto. Tamanho ímpar vira par (o H.264 exige)." />
      </label>
      <span className="ex-x">×</span>
      <label>
        <span>Altura</span>
        <input className="input" inputMode="numeric" placeholder={String(project.settings.height)} defaultValue={prefs.height || ''} onBlur={(e) => exportQueue.setPrefs({ height: num(e.target.value) })} data-testid="export-height" title="Vazio: o tamanho do projeto. Tamanho ímpar vira par (o H.264 exige)." />
      </label>
    </div>
  );
}

/**
 * O FPS do projeto, em destaque antes de exportar: o vídeo sai nele em qualquer formato. Trocar aqui troca o
 * projeto todo (o mesmo seletor da linha do tempo; Ctrl+Z desfaz). Projeto antigo em "Auto" mostra o FPS que
 * veio do primeiro vídeo até a pessoa escolher.
 */
function FpsChoice({ project }: { project: Project }) {
  const chosen = project.fpsChosen ? project.settings.fps : null;
  const out = outputFps(project);
  const note = chosen
    ? 'Do projeto: não muda sozinho.'
    : `Auto: ${fmtFps(out)} fps, do primeiro vídeo. Escolha para travar.`;
  return (
    <div className="ex-fps" data-testid="export-fps" title="O mesmo FPS da linha do tempo. Trocar aqui troca o projeto todo; Ctrl+Z desfaz.">
      <h3 className="ex-h">Quadros por segundo</h3>
      <div className="seg" role="radiogroup" aria-label="Quadros por segundo do projeto">
        {PROJECT_FPS.map((f) => (
          <button key={f} className={chosen === f ? 'on' : ''} role="radio" aria-checked={chosen === f} onClick={() => chooseProjectFps(f)} data-testid={`export-fps-${f}`}>
            {f} FPS
          </button>
        ))}
      </div>
      <span className={`hint ${chosen ? '' : 'ex-fps-auto'}`} data-testid="export-fps-note">
        {note}
      </span>
    </div>
  );
}

const WHERE_TEXT = { topo: 'no alto, embaixo das abas do app', rodapé: 'na faixa de baixo, embaixo do nome e da descrição do post', botões: 'embaixo dos botões da direita' } as const;

function PhonePreview({ project, outW, outH, platform, place }: { project: Project; outW: number; outH: number; platform: Platform; place: FramePlace }) {
  const pb = usePlayback();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tall = outH > outW;
  const { width: W, height: H, fps } = project.settings;
  const duration = exportDuration(project);

  // Desenha o quadro da agulha como ele sai neste formato (com faixas pretas, se for o caso).
  useEffect(() => {
    let alive = true;
    const draw = () => {
      const cv = canvasRef.current;
      const pool = previewPool.current;
      if (!alive || !cv || !pool) return;
      const dpr = window.devicePixelRatio || 1;
      const cw = Math.max(1, Math.round(cv.clientWidth * dpr));
      const ch = Math.max(1, Math.round(cv.clientHeight * dpr));
      if (cv.width !== cw || cv.height !== ch) {
        cv.width = cw;
        cv.height = ch;
      }
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      const fit = fitTransform(W, H, cw, ch, place);
      renderFrame(ctx, project, playback.get().time, { getVideoFrame: (c) => pool.frame(c), getImage: imageGetter(project), colorize, transition, scene3d, effect, scale: fit.scale, offset: { x: fit.x, y: fit.y } });
    };
    draw();
    void previewSettled().then(draw);
    return () => {
      alive = false;
    };
  }, [pb.time, project, outW, outH, W, H, place]);

  const zone = SAFE_ZONES[platform];
  const pct = (n: number) => `${n * 100}%`;

  return (
    <div className="ex-phone-wrap">
      <div className={`ex-phone ${tall ? 'tall' : 'wide'}`} style={{ aspectRatio: `${outW} / ${outH}` }} data-testid="export-phone">
        <canvas ref={canvasRef} />
        {tall && (
          <div className="ex-safe" aria-hidden>
            <div className="ex-band top" style={{ height: pct(zone.top) }} />
            <div className="ex-band bottom" style={{ height: pct(zone.bottom) }}>
              <i style={{ width: '42%' }} />
              <i style={{ width: '70%' }} />
              <i style={{ width: '55%' }} />
            </div>
            <div className="ex-rail" style={{ left: pct(zone.rail.x0), top: pct(zone.rail.y0), height: pct(zone.rail.y1 - zone.rail.y0) }}>
              <b />
              <b />
              <b />
              <b />
            </div>
          </div>
        )}
      </div>
      <div className="ex-scrub-row">
        <input
          type="range"
          className="ex-scrub"
          min={0}
          max={Math.max(0, duration - 1 / fps)}
          step={1 / fps}
          value={Math.min(pb.time, Math.max(0, duration - 1 / fps))}
          onChange={(e) => playback.seek(Number(e.target.value))}
          aria-label="Quadro mostrado"
          title="Escolha o quadro para conferir"
        />
        <span className="ex-time">{fmtTime(pb.time)}</span>
      </div>
      {tall && (
        <>
          <div className="seg ex-platforms" role="radiogroup" aria-label="Rede">
            {(['tiktok', 'reels', 'shorts'] as const).map((p) => (
              <button key={p} className={platform === p ? 'on' : ''} role="radio" aria-checked={platform === p} onClick={() => exportQueue.setPrefs({ platform: p })} data-testid={`export-platform-${p}`} title="Áreas aproximadas: mudam com o app e o aparelho.">
                {PLATFORM_NAMES[p]}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** "3 textos ficam na faixa de baixo…" ou o texto de cada um, se forem poucos. */
function summarizeWarnings(list: Covered[], platform: Platform): string {
  const net = PLATFORM_NAMES[platform];
  const rail = list.some((w) => w.where === 'botões') ? ' Embaixo dos botões, o jeito é deixar o texto mais curto.' : '';
  if (list.length > 2) {
    const count = (k: Covered['where']) => list.filter((w) => w.where === k).length;
    const where = (['rodapé', 'topo', 'botões'] as const).reduce((a, b) => (count(b) > count(a) ? b : a));
    return `${list.length} textos ficam embaixo da interface do ${net} (a maioria ${WHERE_TEXT[where]}).${rail}`;
  }
  return list.map((w) => `"${w.text.length > 28 ? `${w.text.slice(0, 27)}…` : w.text}" (${fmtTime(w.at)}) fica ${WHERE_TEXT[w.where]} no ${net}.`).join(' ') + rail;
}

function QueueList() {
  const q = useExportQueue();
  const items = q.items();
  // Com um vídeo saindo, o "falta ~1 min" anda mesmo sem quadro novo.
  const [, tick] = useState(0);
  const running = items.some((it) => it.state === 'running');
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [running]);
  if (!items.length) return <div className="ex-empty">Nada na fila ainda.</div>;
  return (
    <div className="ex-queue" data-testid="export-queue">
      {items.map((it) => (
        <QueueRow key={it.id} it={it} />
      ))}
    </div>
  );
}

function QueueRow({ it }: { it: QueueItem }) {
  const pct = it.state === 'done' ? 100 : Math.floor((it.frame / Math.max(1, it.total)) * 100);
  let status: string;
  if (it.state === 'waiting') status = 'na fila';
  else if (it.state === 'running') {
    if (it.phase === 'checking') status = 'conferindo os vídeos';
    else if (it.phase === 'measuring') status = 'medindo o volume';
    else if (it.phase === 'audio') status = 'gravando o som';
    else if (it.phase === 'finishing') status = 'finalizando o MP4';
    else {
      const left = remainingSeconds(it);
      status = `${pct}%${left !== null ? ` · falta ${fmtDuration(left)}` : ''}`;
    }
  } else if (it.state === 'done') status = 'pronto';
  else if (it.state === 'failed') status = 'falhou';
  else status = 'cancelado';
  return (
    <div className={`ex-item ${it.state}`} data-testid="export-item" data-state={it.state}>
      <div className="ex-item-head">
        <b title={it.outPath}>
          {it.label}
          {it.by && <small className="ex-by"> · pelo {it.by === 'codex' ? 'Codex' : 'Claude'}</small>}
        </b>
        <span className="ex-item-status">
          {status}
          {it.state === 'done' && (
            <>
              {' · '}
              <button className="link" onClick={() => window.diretor?.showItem(it.outPath)}>
                Abrir pasta
              </button>
              {!it.outPath.match(/\.(mp3|wav)$/i) && (
                <>
                  {' · '}
                  <button className="link" title="Escolha outro vídeo e veja em que trechos os dois são diferentes" onClick={() => void compareWith(it.outPath)} data-testid="export-compare">
                    Comparar
                  </button>
                </>
              )}
            </>
          )}
        </span>
      </div>
      <div className="ex-bar">
        <i style={{ width: `${it.state === 'waiting' ? 0 : pct}%` }} />
      </div>
      {it.state === 'done' && it.result?.warning && <p className="ex-item-note warn">{it.result.warning}</p>}
      {it.state === 'done' && it.result?.encoder === 'qsv' && <p className="ex-item-note">Codificado pelo Quick Sync.</p>}
      {it.state === 'failed' && <p className="ex-item-note error">{it.result?.error}</p>}
      <div className="ex-item-actions">
        {(it.state === 'running' || it.state === 'waiting') && (
          <button className="btn small" onClick={() => exportQueue.cancel(it.id)} data-testid="export-cancel">
            Cancelar
          </button>
        )}
        {(it.state === 'failed' || it.state === 'cancelled') && (
          <button className="btn small" onClick={() => exportQueue.retry(it.id)}>
            Tentar de novo
          </button>
        )}
        {(it.state === 'done' || it.state === 'failed' || it.state === 'cancelled') && (
          <button className="btn ghost small" onClick={() => exportQueue.remove(it.id)}>
            Tirar da lista
          </button>
        )}
      </div>
    </div>
  );
}
