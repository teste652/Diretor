import { LAST_IN } from '../core/time';
import { colorSummary } from '../core/color/grade';
import { bornWidth, thickenOps, thinLine } from '../core/thinLines';
import { groupMembers, groupOf, isGroup } from '../core/attach';
import { mapInfo } from '../core/mapInfo';
import { mapDialog } from './MapDialog';
import { MapSave, mapIsClear, onlyMap } from './MapSave';
import { ungroupSelection } from './editActions';
import { type CSSProperties, useDeferredValue, useEffect, useRef, useState } from 'react';
import { useSectionFold } from './sectionFold';
import { MorphSection } from './MorphPanel';
import {
  is3D,
  BLEND_MODES,
  type BlendMode,
  canHaveVideoFx,
  type Clip,
  clipLabel,
  COUNTER_STEP_MAX,
  findClip,
  GROUP_LOOK_KEYS,
  GROUP_LOOK_LABEL,
  IMAGE_FIT_LABEL,
  IMAGE_FITS,
  type EffectClip,
  type ImageClip,
  type ImageFit,
  type Layer3DClip,
  in3D,
  isLayer3DKind,
  isSoundClip,
  isVoiceAudio,
  PATTERN_LABEL,
  PATTERN_SIZE_MAX,
  PATTERN_SIZE_MIN,
  PATTERN_TYPES,
  type PatternType,
  type Project,
  sameAspect,
  type SfxClip,
  type ShapeClip,
  type TextStyle,
  type VideoClip,
  type VideoFxClip,
} from '../core/model';
import { COVERED_WHOLE, coverageReport, noticeableCovered } from '../core/coverage';
import { canDetachAudio, detachAudio, setVideosFront } from './editActions';
import { fontWeight } from '../core/fonts';
import { FX_EXTRAS, hasExtra } from '../core/textFx';
import { NEON_COLORS, NEON_LIMITS, type NeonStyle } from '../core/neon';
import { CaptionGallery, EmojiChoices, FontPicker, fontChange, weightsFor, WordChips, WordStyles } from './TextTemplates';
import { stayPut } from '../core/arrange';
import { type Op, type TrimEdge, applyOps, clampTrimDelta, presetsFor, swapFits } from '../core/operations';
import { clipLocalTime, colorToNum, editorPropsForKind, keyframeGroups, numToColor, type PropDef, propAtPlayhead, propDef, propsForKind } from '../core/properties';
import { isMaskKind } from '../core/mask';
import { BehindPersonSection, MaskSection, MatteSection } from './MaskPanel';
import { GlueSection } from './GluePanel';
import { StickSection, followTrim } from './StickPanel';
import { pages } from './pages';
import { draftTime, maskEdit, session, useCompare, usePlayback, useSeamSelection, useSession } from './store';
import { canFlip } from '../core/layerExtras';
import { ColorField, Icon, NumberField, TextField, run, showToast, toHex } from './ui';
import { DEFAULT_SCENE_LIGHT, SCENE_LIGHT_LIMITS, type SceneLight } from '../core/sceneLight';
import { ClipColorKeyField, ShineControls, Slider } from './ShinePanel';
import { partnerOf, seamAfter, transitionLabel } from '../core/transitions';
import { openSeam, TransitionPanel } from './TransitionPanel';
import { SegmentCurvePicker } from './CurvePicker';
import { isWave } from '../core/waves';
import { CurlSection } from './CurlPanel';
import { WavePanel } from './WavePanel';
import { AnimationGallery } from './AnimationGallery';
import { TextEffectsSection } from './TextEffects';
import { TextBoxSection } from './TextBoxPanel';
import { FitTextField } from './FitTextField';
import { FONT_SIZE_MAX } from '../core/textFit';
import { isKeyboard } from '../core/keyboard';
import { chatHome } from '../core/chat';
import { isChat } from '../core/chatInfo';
import { READY_SOUNDS } from '../core/audio/sounds';
import { ConversationSection } from './ConversationPanel';
import { KeyboardSection } from './KeyboardPanel';
import { MatchSection } from './MatchPanel';
import { SeparateSection } from './SeparateDialog';
import { hasSpeedCurve, normalizeSpeed, soundOdd, SPEED_MAX, SPEED_MIN, SPEED_PRESETS, speedAt, speedCurveFit, speedLabel, speedOf, toTimeline } from '../core/speed';
import { SPEED_SHAPES, speedShapeOps } from '../core/speedCurves';
import { kfArea } from './KeyframeArea';
import { pickSound, replaceSound, SoundLaneField } from './SoundLane';
import { tipOnce } from './tips';
import { ClipVolumeSlider, ManySounds } from './ClipVolume';
import { KeyframeNav } from './KeyframeNav';
import { cameraOf, EFFECT_PRESETS, effectName, effectPreset, effectTypeLabel, isEffectDate, isEffectTime } from '../core/effects';
import { effectGallery } from './EffectGallery';
import { ClickSection, ExtrasSection, LookRow, ShapeSection } from './LookPanel';
import { EraseSection } from './ErasePanel';
import { BendCard, FigureSection } from './FigurePanel';
import { figureInfo, figureOf, MOVE_LABEL, moveOfTag } from '../core/figureInfo';
import { EchoField } from './EchoPanel';
import { ToneField } from './TonePanel';
import { BeatsField, WordStartsField } from './BeatsPanel';
import { SceneZoomSection, SizeLimit } from './ZoomPanel';
import { MultiPanel } from './MultiPanel';
import { fxSummary, soundFxGallery } from './soundFx';
import { liveProps } from './liveProps';

const KIND_LABEL: Record<Clip['kind'], string> = { video: 'Vídeo', audio: 'Música', title: 'Título', caption: 'Legenda', image: 'Imagem', shape: 'Forma', camera: 'Câmera', effect: 'Efeito', sfx: 'Efeito de som' };


export function Inspector() {
  const root = useRef<HTMLDivElement>(null);
  useSectionFold(root);
  return (
    <div className="inspector" ref={root}>
      <MultiPanel />
      <SoundsOnTop />
      <InspectorBody />
    </div>
  );
}

function SoundsOnTop() {
  useSession();
  return <ManySounds time={draftTime(usePlayback().time)} />;
}

function InspectorBody() {
  const s = useSession();
  const pb = usePlayback();
  useCompare();
  const seam = useSeamSelection();
  const id = s.selection.clipIds[0];
  const c = id ? findClip(s.view, id) : undefined;
  if (!c && seam && seamAfter(s.view, seam)) return <TransitionPanel aId={seam} />;
  if (!c)
    return (
      <div className="empty inspector-empty" data-testid="inspector-empty">
        <p>Escolha um clipe para editar.</p>
        <ul className="hint tips-list">
          <li>
            <kbd>T</kbd> abre os títulos prontos (nome e cargo, contador, chamada...)
          </li>
          <li>Botão direito num clipe mostra o que dá para fazer com ele</li>
          <li>
            <kbd>F</kbd> mostra a prévia em tela cheia
          </li>
          <li>
            <kbd>?</kbd> mostra todos os atalhos
          </li>
        </ul>
      </div>
    );
  if (c.kind === 'video' && s.view.media.find((m) => m.id === c.mediaId)?.hasAudio)
    queueMicrotask(() => tipOnce('voz', 'Dica: na tela Áudio (Shift+3), a Voz recomendada limpa a voz num clique, e dá para cortar as respirações e pausas.'));
  const isDraft = s.draftInfo.clipIds.has(c.id);
  const set = (changes: Record<string, unknown>, label = 'Editar clipe') => run([{ op: 'updateClip', clipId: c.id, set: changes }], label);
  // Aparar pelo painel: mesmo comportamento das bordas na linha do tempo (limitado ao arquivo).
  const trim = (edge: TrimEdge, delta: number, label: string) => {
    const cur = findClip(session.view, c.id);
    if (!cur) return;
    const d = clampTrimDelta(session.view, cur, edge, delta);
    if (Math.abs(d) > 1e-6 && run([{ op: 'trimClip', clipId: c.id, edge, delta: d }], label)) followTrim(c.id);
  };
  // No "Antes" de um rascunho que corta, a agulha está no projeto gravado; o clipe é o do rascunho.
  const t = draftTime(pb.time);
  const local = clipLocalTime(c, t);
  // O volume tem a barrinha dele em Som (acima); na música, sobra só o que tiver pontos.
  // A Força do efeito fica na seção dele (com o losango): não repete na Animação à mão.
  const animProps = editorPropsForKind(c.kind).filter((d) => !(c.kind === 'effect' && d.name === 'amount'));

  if (isGroup(c))
    return (
      <div>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <strong>Grupo</strong>
          <button className="btn small" title="As camadas voltam a ser soltas e ficam onde estão (Ctrl+Shift+G)" onClick={ungroupSelection} data-testid="ungroup">
            Desagrupar
          </button>
        </div>
        <div className="field">
          <label>Nome</label>
          <TextField value={c.name} onCommit={(v) => v.trim() && set({ name: v.trim() }, 'Nome do grupo')} testId="group-name" />
        </div>
        {mapInfo(c) && (
          <div className="section" data-testid="map-section">
            <h4>Mapa</h4>
            <button className="btn small" title="Marca estados e cidades, escreve números, passa o scanner ou desenha rotas; o que já está no mapa não muda" onClick={() => mapDialog.set(c.id)} data-testid="map-more">
              {Icon.plus} Pôr mais coisas no mapa
            </button>
            <h4>Salvar em arquivo</h4>
            <MapSave clear={mapIsClear(s.view, c.id)} get={() => ({ project: onlyMap(s.view, c.id), id: c.id, name: c.name })} />
          </div>
        )}
        {figureOf(s.view, c) && <FigureSection key={`figure-${figureOf(s.view, c)!.id}`} root={figureOf(s.view, c)!} clip={c} time={t} />}
        {isChat(c) && <ConversationSection key={`chat-${c.id}`} clip={c} />}
        {isChat(c) ? (
          <details className="chat-layers">
            <summary>As {groupMembers(s.view, c.id).length} camadas da conversa</summary>
            <GroupMembers clip={c} />
          </details>
        ) : figureInfo(c) ? null : (
          <GroupMembers clip={c} />
        )}
        <PlacementSection clip={c} props={animProps} time={t} local={local} />
        <GroupSpace clip={c} time={t} />
        <StickSection clip={c} time={t} />
        <GroupPieceSection clip={c as ShapeClip} time={t} />
        <ExtrasSection clip={c} time={t} />
        <MaskSection clip={c} time={t} />
        <MatteSection clip={c} />
        <ClickSection key={`click-${c.id}`} clip={c} time={t} />
        {(keyframeGroups(c).length > 0 || s.selection.keyframe?.clipId === c.id) && (
          <div className="section">
            <h4 title="As animações do grupo e o ponto ◆ escolhido na linha do tempo">Animação à mão</h4>
            <Groups clip={c} />
            <SelectedKeyframe clip={c} />
          </div>
        )}
      </div>
    );
  if (isWave(c)) return <WavePanel clip={c} time={t} />;
  const inGroup = groupOf(s.view, c);
  const inChat = chatHome(s.view, c);
  return (
    <div>
      {inGroup && (
        <button className="btn small group-up" title="Escolher o grupo inteiro" onClick={() => session.setSelection({ clipIds: [inGroup.id] })} data-testid="group-up">
          ↑ {clipLabel(inGroup)}
        </button>
      )}
      {inChat && inChat.id !== inGroup?.id && (
        <button className="btn small group-up" title="Abrir a lista das mensagens" onClick={() => session.setSelection({ clipIds: [inChat.id] })} data-testid="chat-up">
          ↑ {clipLabel(inChat)}
        </button>
      )}
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <strong>{isVoiceAudio(s.view, c) ? 'Áudio' : isSoundClip(s.view, c) ? 'Som' : KIND_LABEL[c.kind]}</strong>
        {isDraft && (
          <span className="badge" title="O rascunho da IA mexe aqui. Se você mudar algo, o rascunho entra no vídeo e a sua mudança vem por cima (Ctrl+Z desfaz).">
            No rascunho
          </span>
        )}
      </div>

      {(c.kind === 'title' || c.kind === 'caption') && (
        <div className="field" style={{ gridTemplateColumns: '1fr' }}>
          <TextField multiline value={c.text} onCommit={(v) => set({ text: v }, 'Editar texto')} testId="clip-text" />
        </div>
      )}
      {isLayer3DKind(c.kind) && (
        <div className="field">
          <label title="O nome da camada na linha do tempo e na aba Camadas">Nome</label>
          <TextField value={c.name || clipLabel(c)} onCommit={(v) => set({ name: v.trim() }, 'Nome da camada')} testId="clip-name" />
        </div>
      )}
      <SwapMedia clip={c} />
      <div className="field">
        <label>Início (s)</label>
        <NumberField value={c.start} min={0} step={1 / 30} digits={3} onCommit={(v) => set({ start: v }, 'Mover clipe')} />
      </div>
      <div className="field">
        <label>{c.kind === 'video' || c.kind === 'audio' ? 'Duração (s)' : 'Fim (s)'}</label>
        {c.kind === 'video' || c.kind === 'audio' ? (
          <NumberField value={c.duration} min={0.04} step={1 / 30} digits={3} onCommit={(v) => trim('end', v - c.duration, 'Aparar fim')} />
        ) : (
          <NumberField value={c.start + c.duration} min={c.start + 0.04} step={1 / 30} digits={3} onCommit={(v) => trim('end', v - (c.start + c.duration), 'Editar fim')} />
        )}
      </div>
      {c.kind === 'video' && c.freeze && (
        <div className="field">
          <label>Quadro</label>
          <span className="hint" data-testid="clip-freeze" title="O mesmo quadro o tempo todo, sem som. Estique a borda na linha do tempo para durar mais.">
            Parado
          </span>
        </div>
      )}
      {(c.kind === 'video' || c.kind === 'audio') && !(c.kind === 'video' && c.freeze) && (
        <div className="field">
          <label>Corte inicial</label>
          <NumberField
            value={c.in}
            min={0}
            step={1 / 30}
            digits={3}
            title="Ponto de entrada no arquivo original (o clipe fica no lugar e o fim acompanha)"
            onCommit={(v) => trim('start', toTimeline(c, v) - c.start, 'Aparar início')}
          />
        </div>
      )}

      {animProps.length > 0 && <PlacementSection clip={c} props={animProps} time={t} local={local} />}
      <SceneZoomSection clip={c} time={t} />

      {(c.kind === 'video' || c.kind === 'audio') && !(c.kind === 'video' && c.freeze) && (
        <>
          {c.kind === 'audio' && <SoundLaneField clip={c} />}
          <SpeedField clip={c} />
          <SlipField clip={c} />
          <div className="field">
            <label>Som</label>
            <div className="row">
              {c.kind === 'video' && c.detachedAudio ? (
                <span className="hint" data-testid="clip-detached" title="O som deste vídeo virou um clipe na faixa Áudio, embaixo dele: cortar ou apagar um não corta o outro. Ctrl+Z (logo depois) junta de novo.">
                  Separado (faixa Áudio)
                </span>
              ) : (
                <button className={`btn ${c.muted ? 'on' : ''}`} onClick={() => set({ muted: !c.muted }, 'Mudo')} data-testid="clip-mute">
                  Mudo
                </button>
              )}
              {canDetachAudio(c) && (
                <button className="btn" title="O som vira um clipe próprio na faixa Áudio, embaixo do vídeo. Depois, os dois se movem, cortam e aparam separados: mexer num não corta o outro." onClick={() => detachAudio(c.id)} data-testid="clip-detach-audio">
                  Separar áudio
                </button>
              )}
            </div>
          </div>
          <div className="field">
            <label title="O volume só deste pedaço (o mesmo da linha amarela da tela Áudio). Com pontos ◆, ele muda com o tempo.">Volume</label>
            <ClipVolumeSlider clip={c} time={t} />
          </div>
          <div className="field">
            <label title="O som entra aos poucos no começo do pedaço (segundos)">Som entrando</label>
            <NumberField value={c.fadeIn} min={0} max={Math.min(10, c.duration - c.fadeOut)} step={0.1} digits={2} onCommit={(v) => set({ fadeIn: v }, 'Som entrando')} />
          </div>
          <div className="field">
            <label title="O som sai aos poucos no fim do pedaço (segundos)">Som saindo</label>
            <NumberField value={c.fadeOut} min={0} max={Math.min(10, c.duration - c.fadeIn)} step={0.1} digits={2} onCommit={(v) => set({ fadeOut: v }, 'Som saindo')} />
          </div>
          {s.view.media.find((m) => m.id === c.mediaId)?.hasAudio && <SoundFxField clip={c} />}
          {s.view.media.find((m) => m.id === c.mediaId)?.hasAudio && <ToneField clip={c} />}
          {s.view.media.find((m) => m.id === c.mediaId)?.hasAudio && <EchoField clip={c} />}
          {(c.kind === 'audio' || s.view.media.find((m) => m.id === c.mediaId)?.beats) && <BeatsField clip={c} />}
          <WordStartsField clip={c} />
        </>
      )}
      {c.kind === 'video' && (
        <div className="field">
          <label title="Filtros, temperatura, rodas e curvas ficam na tela Cor (Shift+4)">Cor</label>
          <div className="row">
            <span className="hint sum" data-testid="clip-color-summary" title={colorSummary(c, s.view) || undefined}>{colorSummary(c, s.view) || 'sem cor'}</span>
            <button className="btn small" title="Abrir na tela Cor (Shift+4)" onClick={() => pages.set('cor')} data-testid="open-color">
              Abrir
            </button>
          </div>
        </div>
      )}
      {c.kind === 'video' && <VideoOrder clip={c} project={s.view} />}
      {c.kind === 'image' && <ImageFitField clip={c} project={s.view} />}
      {c.kind === 'image' && <SeparateSection clip={c} />}
      {c.kind === 'video' && !c.freeze && !in3D(c) && (
        <div className="field">
          <label title="Um texto, uma imagem ou uma forma que anda junto com algo do vídeo (um produto, uma pessoa)">Seguir objeto</label>
          <div className="row wrap">
            <span className="hint sum">{c.mask ? 'pela máscara, abaixo' : 'texto que anda junto'}</span>
            <button
              className="btn small"
              title="Põe um quadro na prévia: arraste-o para cima do objeto e clique em Rastrear o objeto"
              onClick={() => {
                if (!c.mask && !run([{ op: 'setMask', clipId: c.id, template: 'rect' }], 'Máscara para seguir um objeto')) return;
                maskEdit.set(c.id);
                showToast('Arraste o quadro da prévia para cima do objeto e clique em “Rastrear o objeto”.', false, { ms: 7000, tip: true });
                setTimeout(() => document.querySelector('[data-testid=track-box]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
              }}
              data-testid="open-follow"
            >
              {c.mask ? 'Ver' : 'Começar'}
            </button>
          </div>
        </div>
      )}
      {c.kind === 'video' && partnerOf(s.view, c) && (
        <div className="field">
          <label title="Transição na emenda com o vídeo seguinte (Dissolver, Empurrar, Chicote...)">Transição no fim</label>
          <div className="row">
            <span className="hint sum" data-testid="clip-transition-summary">
              {c.transitionOut ? transitionLabel(c.transitionOut) : 'corte seco'}
            </span>
            <button className="btn small" onClick={() => openSeam(c.id)} data-testid="open-transition">
              {c.transitionOut ? 'Editar' : 'Escolher'}
            </button>
          </div>
        </div>
      )}
      {c.kind === 'title' && c.counter && <CounterSection clip={c} />}
      {(c.kind === 'title' || c.kind === 'caption') && <StyleSection clip={c} time={t} set={set} />}
      {(c.kind === 'title' || c.kind === 'caption') && <TextBoxSection key={`box-${c.id}`} clip={c} time={t} />}
      {(c.kind === 'title' || c.kind === 'caption') && <TextEffectsSection key={c.id} clip={c} time={t} />}
      {c.kind === 'title' && <MorphSection clip={c} />}
      {c.kind === 'shape' && figureOf(s.view, c) && <BendCard key={`bend-${c.id}`} root={figureOf(s.view, c)!} clip={c} />}
      {c.kind === 'shape' && (
        <>
          <ShapeSection clip={c} time={t} project={s.view} />
          <AnchorField clip={c} time={t} />
          {!c.shape.pattern && <ThinLineWarn clip={c} project={s.view} />}
          <ShapeExtras clip={c} time={t} set={set} />
        </>
      )}
      {c.kind === 'effect' && <EffectSection clip={c} time={t} />}
      {isLayer3DKind(c.kind) && (
        <div className="field">
          <label title="Como a camada se junta ao que está embaixo. Clarear e Somar: o preto some e o claro acende (luzes, brilhos). Multiplicar: o branco some. No 3D, a camada sai Normal.">Mistura</label>
          <select
            className="input"
            value={(c as Layer3DClip).blend ?? 'normal'}
            title={BLEND_MODES.find((b) => b.id === ((c as Layer3DClip).blend ?? 'normal'))?.hint}
            onChange={(e) => run([{ op: 'updateClip', clipId: c.id, set: { blend: e.target.value as BlendMode } }], `Mistura: ${BLEND_MODES.find((b) => b.id === e.target.value)?.label}`)}
            data-testid="clip-blend"
          >
            {BLEND_MODES.map((b) => (
              <option key={b.id} value={b.id} title={b.hint}>
                {b.label}
              </option>
            ))}
          </select>
        </div>
      )}
      <LookRow clip={c} prop="layerBlur" time={t} help="Deixa a borda macia como a do vídeo (perto de 1 px) ou a camada toda desfocada." testId="layer-blur" />
      {(c.kind === 'title' || c.kind === 'image' || c.kind === 'shape') && <SceneLightFields clip={c} />}
      {(c.kind === 'video' || c.kind === 'image') && (
        <ClipColorKeyField id={c.id} value={c.colorKey} onChange={(colorKey, label) => run([{ op: 'updateClip', clipId: c.id, set: { colorKey } }], label)} />
      )}
      {canHaveVideoFx(c) && <VideoFxField clip={c} />}
      {c.kind === 'video' && <EraseSection clip={c} time={t} />}
      {c.kind === 'sfx' && <SfxBlockField clip={c} />}
      {(isLayer3DKind(c.kind) || c.kind === 'camera') && (
        <div className="field">
          <label title="Posição Z, giro, câmera e texto com volume ficam na tela Motion 3D (Shift+5)">3D</label>
          <div className="row" style={{ minWidth: 0 }}>
            <span className="hint sum" data-testid="clip-3d-summary">
              {c.kind === 'camera' ? 'câmera da cena' : in3D(c) ? 'no espaço 3D' : 'plano'}
            </span>
            <button className="btn small" title="Abrir no Motion 3D (Shift+5)" onClick={() => pages.set('motion')} data-testid="open-motion">
              Abrir
            </button>
          </div>
        </div>
      )}

      {c.kind === 'image' && !c.behind && <CurlSection key={`curl-${c.id}`} clip={c} time={t} />}
      {isKeyboard(c) && <KeyboardSection key={`kb-${c.id}`} clip={c} />}
      <MatchSection key={`match-${c.id}`} clip={c} time={t} />
      <ExtrasSection key={`extras-${c.id}`} clip={c} time={t} />
      {(c.kind === 'shape' || c.kind === 'image') && !c.behind && <ClickSection key={`click-${c.id}`} clip={c} time={t} />}
      {c.kind !== 'audio' && presetsFor(c).length > 0 && <PresetPicker clip={c} />}

      {isMaskKind(c.kind) && <BehindPersonSection clip={c} time={t} />}
      <StickSection clip={c} time={t} />
      <GlueSection clip={c} time={t} />
      {isMaskKind(c.kind) && <MaskSection clip={c} time={t} />}
      {isMaskKind(c.kind) && <MatteSection clip={c} />}

      {(keyframeGroups(c).length > 0 || s.selection.keyframe?.clipId === c.id) && (
        <div className="section" data-testid="inspector-anim">
          <h4 title="As animações do clipe (entrada, saída...) e o ponto ◆ escolhido na linha do tempo">Animação à mão</h4>
          <Groups clip={c} />
          <SelectedKeyframe clip={c} />
        </div>
      )}
    </div>
  );
}

/** As camadas do grupo, para escolher uma com um clique. */
function GroupMembers({ clip: c }: { clip: Clip }) {
  const p = session.view;
  // Numa cena com personagens, a lista é de quem está nela; as partes de cada um aparecem ao escolher a pessoa.
  const list = groupMembers(p, c.id).filter((m) => figureInfo(c) || (figureOf(p, m) ?? m) === m);
  return (
    <div className="group-members" data-testid="group-members">
      {list.map((m) => (
        <button key={m.id} className="btn small" title="Escolher só esta camada" onClick={() => session.setSelection({ clipIds: [m.id] })}>
          {clipLabel(m) || KIND_LABEL[m.kind]}
        </button>
      ))}
    </div>
  );
}

/**
 * O grupo como uma peça só: o que vale para o desenho de todas as camadas dele juntas (a máscara, o molde, a sombra e o
 * rastro ficam nas seções de sempre, logo abaixo). Num projeto de antes, o que estava guardado no grupo e nunca
 * apareceu fica desligado até a pessoa escolher.
 */
function GroupPieceSection({ clip: c, time: t }: { clip: ShapeClip; time: number }) {
  const g = c.group!;
  const shapes = groupMembers(session.view, c.id).filter((m) => m.kind === 'shape' && !isGroup(m));
  const kept = GROUP_LOOK_KEYS.filter((k) => g.unused?.[k] !== undefined).map((k) => GROUP_LOOK_LABEL[k]);
  const look = (o: Partial<Extract<Op, { op: 'setGroupLook' }>>, label: string) => run([{ op: 'setGroupLook', clipId: c.id, ...o }], label);
  return (
    <div className="section" data-testid="group-piece">
      <h4 title="Tudo aqui vale para o grupo inteiro, como se as camadas dele fossem um desenho só">Grupo como peça só</h4>
      {kept.length > 0 && (
        <div className="group-kept" data-testid="group-kept">
          <p className="hint">
            Este grupo veio de um projeto de antes com {kept.join(', ')} que nunca {kept.length > 1 ? 'apareceram' : 'apareceu'} no vídeo. Para o vídeo não mudar sozinho, {kept.length > 1 ? 'continuam desligados' : 'continua desligado'}.
          </p>
          <div className="row wrap">
            <button className="btn small" title="Passa a valer no grupo inteiro (o vídeo muda)" onClick={() => look({ restore: 'on' }, 'Ligar o visual do grupo')} data-testid="group-kept-on">
              Ligar
            </button>
            <button className="btn small" title="Joga fora o que estava guardado (o vídeo fica como está)" onClick={() => look({ restore: 'drop' }, 'Apagar o visual antigo do grupo')} data-testid="group-kept-drop">
              Apagar
            </button>
          </div>
        </div>
      )}
      <div className="field">
        <label title="Uma forma de dentro do grupo vira a janela dele: ela continua aparecendo, e as outras camadas só aparecem dentro dela. Mudar a largura, a altura ou os cantos da forma muda o recorte.">Recortar pela forma</label>
        <select className="input" value={g.clipBy ?? ''} onChange={(e) => look({ clipBy: e.target.value || null }, e.target.value ? 'Recortar pela forma' : 'Tirar o recorte pela forma')} data-testid="group-clip-by">
          <option value="">Nenhuma</option>
          {shapes.map((m) => (
            <option key={m.id} value={m.id}>
              {(clipLabel(m) || m.id).slice(0, 40)}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label title="As camadas do grupo ficam seguidas: o texto de um cartão não aparece por cima do cartão da frente. Desligado, cada camada fica na ordem da faixa dela (os textos por cima das formas).">Juntas na ordem</label>
        <button className={`btn small ${g.together ? 'on' : ''}`} aria-pressed={!!g.together} style={{ justifySelf: 'start' }} onClick={() => look({ together: !g.together }, g.together ? 'Soltar na ordem' : 'Juntar na ordem')} data-testid="group-together">
          {g.together ? 'Sim' : 'Não'}
        </button>
      </div>
      <div className="field">
        <label title="Toca no quadro em que o grupo aparece, pela faixa Sons">Som ao aparecer</label>
        <div className="row">
          <select className="input" value={g.sound?.id ?? ''} onChange={(e) => look({ sound: e.target.value ? { ...g.sound, id: e.target.value } : null }, 'Som do grupo')} data-testid="group-sound">
            <option value="">Nenhum</option>
            {READY_SOUNDS.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
          {g.sound && (
            <div className="unit-field" title="0 dB é o volume normal">
              <NumberField value={g.sound.volume ?? 0} min={-40} max={12} step={1} digits={0} onCommit={(volume) => look({ sound: { ...g.sound!, volume } }, 'Volume do som do grupo')} testId="group-sound-volume" />
              <span>dB</span>
            </div>
          )}
        </div>
      </div>
      <div className="field">
        <label title="Como o grupo inteiro se junta ao que está embaixo. Clarear e Somar: o preto some e o claro acende. Multiplicar: o branco some.">Mistura</label>
        <select
          className="input"
          value={c.blend ?? 'normal'}
          title={BLEND_MODES.find((b) => b.id === (c.blend ?? 'normal'))?.hint}
          onChange={(e) => run([{ op: 'updateClip', clipId: c.id, set: { blend: e.target.value as BlendMode } }], `Mistura: ${BLEND_MODES.find((b) => b.id === e.target.value)?.label}`)}
          data-testid="group-blend"
        >
          {BLEND_MODES.map((b) => (
            <option key={b.id} value={b.id} title={b.hint}>
              {b.label}
            </option>
          ))}
        </select>
      </div>
      <LookRow clip={c} prop="shapeBlur" time={t} label="Desfoque" help="Desfoca o grupo inteiro de uma vez (o desenho de todas as camadas juntas)." testId="group-blur" />
      <SceneLightFields clip={c} />
      <VideoFxField clip={c} />
    </div>
  );
}

/**
 * O efeito de vídeo: os modelos do mesmo tipo (um clique troca), a Força (animável) e, na câmera, a data, a hora e o
 * número que aparecem na tela.
 */
function EffectSection({ clip: c, time: t }: { clip: EffectClip; time: number }) {
  const pr = effectPreset(c.effect.preset);
  const cam = cameraOf(c.effect);
  const amount = propDef('amount');
  if (!pr) return null;
  const setFx = (effect: Record<string, unknown>, label: string) => run([{ op: 'updateClip', clipId: c.id, set: { effect } }], label);
  const setCam = (camera: Record<string, unknown>, label: string) => setFx({ camera }, label);
  return (
    <div className="section" data-testid="effect-section">
      <h4 title="O efeito muda tudo o que está embaixo dele no trecho (vídeo, imagens e fundos). Textos e legendas ficam limpos por cima.">{effectTypeLabel(pr.type)}</h4>
      <div className="fx-variants" role="group" aria-label="Modelos do efeito">
        {EFFECT_PRESETS.filter((e) => e.type === pr.type).map((e) => (
          <button
            key={e.id}
            className={`chip-btn ${e.id === pr.id ? 'on' : ''}`}
            aria-pressed={e.id === pr.id}
            title={e.hint}
            onClick={() => e.id !== pr.id && setFx({ preset: e.id }, `Efeito: ${e.label}`)}
            data-testid={`effect-variant-${e.id}`}
          >
            {e.label}
          </button>
        ))}
        <button className="btn small" title="Ver todos os efeitos (troca este)" onClick={() => effectGallery.set(true)} data-testid="effect-open-gallery">
          Trocar…
        </button>
      </div>
      {amount && <PropRow clip={c} def={amount} time={t} label="Força (%)" testId="effect-amount" />}
      {pr.type === 'shine' && <ShineControls id={c.id} preset={c.effect.preset} shine={c.effect.shine} onChange={(shine, label) => setFx({ shine }, label)} />}
      {cam && (
        <>
          <div className="field">
            <label>Data</label>
            <input
              type="date"
              className="input"
              value={cam.date ?? ''}
              onChange={(e) => isEffectDate(e.target.value) && setCam({ date: e.target.value }, 'Data da câmera')}
              data-testid="effect-date"
            />
          </div>
          <div className="field">
            <label title="A hora no começo do efeito: o relógio anda com o vídeo.">Hora</label>
            <input
              type="time"
              className="input"
              value={cam.time ?? ''}
              onChange={(e) => isEffectTime(e.target.value) && setCam({ time: e.target.value }, 'Hora da câmera')}
              data-testid="effect-time"
            />
          </div>
          {cam.mode === 'cctv' && (
            <div className="field">
              <label>Câmera nº</label>
              <NumberField value={cam.cam ?? 1} min={1} max={99} step={1} digits={0} onCommit={(v) => setCam({ cam: Math.round(v) }, 'Número da câmera')} testId="effect-cam" />
            </div>
          )}
          <div className="field">
            <label>Na tela</label>
            <label className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={cam.showDate !== false} onChange={(e) => setCam({ showDate: e.target.checked }, e.target.checked ? 'Mostrar data e hora' : 'Esconder data e hora')} data-testid="effect-show-date" />
              Data e hora
            </label>
          </div>
        </>
      )}
    </div>
  );
}

const FIT_HINT: Record<ImageFit, string> = {
  fill: 'Cobre o quadro todo, sem borda preta (o que sobra da imagem fica fora do quadro).',
  fit: 'A imagem inteira dentro do quadro, ampliada se for pequena (pode sobrar faixa nos lados).',
  original: 'No tamanho do arquivo (só encolhe se for maior que o quadro): bom para logos e recortes.',
};

/** Encaixe da imagem no quadro: Preencher, Ajustar ou Original. */
function ImageFitField({ clip: c, project: p }: { clip: ImageClip; project: Project }) {
  const fit = c.fit ?? 'original';
  const m = p.media.find((x) => x.id === c.mediaId);
  // Menor que o quadro no tamanho original: sobra borda preta (e aparece mais quando a câmera anda).
  const small = fit === 'original' && !!m && (m.width < p.settings.width - 1 || m.height < p.settings.height - 1);
  return (
    <>
      <div className="field">
        <label title="Como a imagem entra no quadro">Encaixe</label>
        <div className="row wrap" role="group" aria-label="Encaixe da imagem">
          {IMAGE_FITS.map((f) => (
            <button
              key={f}
              className={`btn small ${fit === f ? 'on' : ''}`}
              aria-pressed={fit === f}
              title={FIT_HINT[f]}
              onClick={() => fit !== f && run([{ op: 'updateClip', clipId: c.id, set: { fit: f } }], `Imagem: ${IMAGE_FIT_LABEL[f]}`)}
              data-testid={`image-fit-${f}`}
            >
              {IMAGE_FIT_LABEL[f]}
            </button>
          ))}
        </div>
      </div>
      {small && m && (
        <p className="hint warn" data-testid="image-fit-warn">
          A imagem ({m.width}×{m.height}) é menor que o quadro ({p.settings.width}×{p.settings.height}): sobra borda preta em volta.
          {sameAspect(p, m) ? ' Preencher cobre o quadro todo.' : ' Preencher cobre o quadro todo, cortando um pouco das bordas da imagem.'}
        </p>
      )}
    </>
  );
}

/** Ordem do vídeo: atrás das imagens e formas (o padrão) ou na frente delas, e o aviso quando ele fica escondido. */
function VideoOrder({ clip: c, project }: { clip: VideoClip; project: Project }) {
  // A conta da cobertura roda depois de a edição aparecer (o resultado fica guardado por projeto).
  const p = useDeferredValue(project);
  let cover: { fraction: number; names: string } | null = null;
  try {
    const cv = noticeableCovered(coverageReport(p)).find((x) => x.clipId === c.id);
    if (cv) cover = { fraction: cv.fraction, names: cv.by.map((id) => p.clips.find((x) => x.id === id)).filter(Boolean).map((x) => `“${clipLabel(x!)}”`).join(', ') || 'imagens e formas' };
  } catch {
    /* sem aviso */
  }
  return (
    <>
      <div className="field">
        <label title="Na faixa Vídeo, o vídeo fica atrás das imagens e formas da faixa Gráficos. Na frente, ele passa por cima delas (os títulos e as legendas continuam por cima de tudo).">
          Ordem
        </label>
        <div className="row wrap" role="group" aria-label="Ordem do vídeo">
          <button className={`btn small ${!c.front ? 'on' : ''}`} aria-pressed={!c.front} onClick={() => setVideosFront(c.id, false)} data-testid="video-order-back">
            Atrás das imagens
          </button>
          <button className={`btn small ${c.front ? 'on' : ''}`} aria-pressed={!!c.front} onClick={() => setVideosFront(c.id, true)} data-testid="video-order-front">
            Na frente
          </button>
        </div>
      </div>
      {in3D(c) && (
        <p className="hint" data-testid="video-order-3d">
          No 3D, entre camadas 3D seguidas, quem está mais perto da câmera fica na frente (Posição Z, na tela Motion 3D).
        </p>
      )}
      {cover && (
        <p className="hint warn" data-testid="video-covered-warn">
          {cover.fraction >= COVERED_WHOLE ? 'Este vídeo não aparece: ele fica' : 'Em parte do tempo, este vídeo fica'} escondido atrás de {cover.names}.
          {cover.fraction >= COVERED_WHOLE ? ' Use “Na frente” (com uma máscara, se ele deve aparecer só numa área), ou deixe a imagem com um buraco transparente.' : ''}
        </p>
      )}
    </>
  );
}

/** "de 2,0 s a 4,0 s" (do começo do clipe), ou "" no clipe inteiro. */
const spanText = (from: number | undefined, to: number | undefined) =>
  from === undefined && to === undefined ? '' : ` · ${(from ?? 0).toFixed(1).replace('.', ',')} s a ${to === undefined ? 'fim' : `${to.toFixed(1).replace('.', ',')} s`}`;

/**
 * O efeito de vídeo de dentro do clipe (VHS, glitch...): só nele, o texto por cima fica limpo. O de agora (com o
 * trecho), a força, o botão que abre a galeria "dentro do clipe" e o Tirar. O trecho se ajusta na barrinha do clipe.
 */
function VideoFxField({ clip: c }: { clip: VideoFxClip }) {
  const fx = c.videoFx;
  return (
    <>
      <div className="field sfx-field">
        <label title="VHS, glitch, filme antigo... só dentro deste clipe: o texto por cima fica sem efeito. Para pegar tudo, ponha o efeito na faixa Efeitos (botão Efeitos).">Efeito no clipe</label>
        <div className="row">
          <span className="hint sum" data-testid="clip-videofx-summary">
            {fx ? `${effectName(fx.preset)}${spanText(fx.from, fx.to)}` : 'nenhum'}
          </span>
          <button className="btn small" title="Abrir os efeitos para pôr só neste clipe" onClick={() => effectGallery.openFor(c.id)} data-testid="clip-videofx-open">
            {fx ? 'Trocar' : 'Escolher'}
          </button>
          {fx && (
            <button className="btn small" title="Tira o efeito de dentro do clipe" onClick={() => run([{ op: 'updateClip', clipId: c.id, set: { videoFx: null } }], 'Tirar efeito do clipe')} data-testid="clip-videofx-off">
              Tirar
            </button>
          )}
        </div>
      </div>
      {fx && (
        <div className="field">
          <label title="Quanto do efeito (100 = o modelo como foi feito)">Força do efeito</label>
          <NumberField value={fx.amount} min={0} max={100} step={5} digits={0} onCommit={(v) => run([{ op: 'updateClip', clipId: c.id, set: { videoFx: { amount: Math.round(v) } } }], 'Força do efeito no clipe')} />
        </div>
      )}
      {fx && effectPreset(fx.preset)?.type === 'shine' && (
        <>
          <div className="fx-variants" role="group" aria-label="Modelos do brilho">
            {EFFECT_PRESETS.filter((e) => e.type === 'shine').map((e) => (
              <button
                key={e.id}
                className={`chip-btn ${e.id === fx.preset ? 'on' : ''}`}
                aria-pressed={e.id === fx.preset}
                title={e.hint}
                onClick={() => e.id !== fx.preset && run([{ op: 'updateClip', clipId: c.id, set: { videoFx: { preset: e.id } } }], `Brilho: ${e.label}`)}
                data-testid={`clip-shine-variant-${e.id}`}
              >
                {e.label}
              </button>
            ))}
          </div>
          <ShineControls id={c.id} preset={fx.preset} shine={fx.shine} onChange={(shine, label) => run([{ op: 'updateClip', clipId: c.id, set: { videoFx: { shine } } }], label)} />
        </>
      )}
    </>
  );
}

/** Um bloco da faixa Efeitos de som (pega todos os sons do trecho): o efeito e o botão que abre a galeria. */
function SfxBlockField({ clip: c }: { clip: SfxClip }) {
  return (
    <div className="field sfx-field">
      <label title="Este bloco pega todos os sons que tocam no trecho dele (vídeos, Áudio e Música). Para um som só, ponha o efeito dentro dele (botão direito no som).">Efeito de som</label>
      <div className="row">
        <span className="hint sum" data-testid="clip-soundfx-summary">
          {fxSummary(c.soundFx)}
        </span>
        <button
          className="btn small"
          title="Abrir os efeitos de som (troca o deste bloco, com a força e o Ouvir)"
          onClick={() => {
            session.setSelection({ clipIds: [c.id] });
            soundFxGallery.set(true);
          }}
          data-testid="clip-soundfx-open"
        >
          Trocar
        </button>
      </div>
    </div>
  );
}

/** Efeito de som do pedaço (eco, robô, esquilo...): o de agora e o botão que abre a galeria (com a força e o Ouvir). */
function SoundFxField({ clip: c }: { clip: Extract<Clip, { kind: 'video' | 'audio' }> }) {
  return (
    <div className="field sfx-field">
      <label title="Eco, robô, voz de esquilo, telefone, distorcido... só neste pedaço. Para só uma parte, marque o trecho na régua antes ou arraste as pontas da barrinha do efeito no clipe.">Efeito de som</label>
      <div className="row">
        <span className="hint sum" data-testid="clip-soundfx-summary">
          {fxSummary(c.soundFx)}
        </span>
        <button
          className="btn small"
          title="Abrir os efeitos de som"
          onClick={() => {
            session.setSelection({ clipIds: [c.id] });
            soundFxGallery.set(true);
          }}
          data-testid="clip-soundfx-open"
        >
          {c.soundFx ? 'Trocar' : 'Escolher'}
        </button>
      </div>
    </div>
  );
}

/**
 * Velocidade do vídeo ou da música (câmera lenta e acelerado): os atalhos mais usados e o número livre. O clipe
 * continua mostrando o mesmo trecho do arquivo, então a duração muda junto; num vídeo, o que vem depois anda junto e
 * as legendas de dentro dele acompanham a fala. O som acompanha sem mudar o tom; fora de 0,5× a 2× ele fica estranho,
 * e o painel avisa.
 */
function SpeedField({ clip: c }: { clip: Extract<Clip, { kind: 'video' | 'audio' }> }) {
  const sp = speedOf(c);
  const media = session.view.media.find((m) => m.id === c.mediaId);
  const audible = !!media?.hasAudio && !c.muted;
  const setSpeed = (v: number) => {
    const next = normalizeSpeed(v);
    if (Math.abs(next - sp) < 1e-9) return;
    run([{ op: 'updateClip', clipId: c.id, set: { speed: next } }], `Velocidade ${speedLabel(next)}`);
  };
  const what = c.kind === 'video' ? 'O vídeo' : 'A música';
  return (
    <>
      <div className="field">
        <label
          title={`${what} toca mais devagar (câmera lenta) ou mais rápido. A duração muda junto${c.kind === 'video' ? ' e o que vem depois anda junto' : ''}. O som acompanha sem mudar o tom.`}
        >
          Velocidade
        </label>
        <div className="row speed-row">
          <NumberField value={sp} min={SPEED_MIN} max={SPEED_MAX} step={0.05} digits={2} title={`De ${speedLabel(SPEED_MIN)} a ${speedLabel(SPEED_MAX)}`} onCommit={setSpeed} testId="clip-speed" />
          <span className="hint speed-unit">×</span>
        </div>
      </div>
      <div className="speed-presets" role="group" aria-label="Velocidades prontas">
        {SPEED_PRESETS.map((v) => (
          <button
            key={v}
            className={`chip-btn ${Math.abs(sp - v) < 1e-9 ? 'on' : ''}`}
            aria-pressed={Math.abs(sp - v) < 1e-9}
            title={v < 1 ? 'Câmera lenta' : v > 1 ? 'Acelerado' : 'Velocidade normal'}
            onClick={() => setSpeed(v)}
            data-testid={`clip-speed-${String(v).replace('.', '_')}`}
          >
            {speedLabel(v)}
          </button>
        ))}
      </div>
      {audible && soundOdd(sp) && (
        <p className="hint warn speed-warn" data-testid="clip-speed-warn">
          Em {speedLabel(sp)} o som fica estranho ({sp < 1 ? 'arrastado, com eco' : 'picotado'}). Se não precisar dele, ligue o Mudo.
        </p>
      )}
      {c.kind === 'video' && !c.freeze && <SpeedCurveField clip={c} audible={audible} />}
    </>
  );
}

/**
 * Curva de velocidade: a velocidade muda no meio do vídeo (corre, fica em câmera lenta, corre de novo) e o clipe
 * continua do mesmo tamanho na linha do tempo. As prontas põem os pontos; "Ajustar" abre o gráfico deles (o mesmo dos
 * keyframes), onde cada ponto sobe, desce e anda. O som do vídeo não segue a curva (fica na velocidade média).
 */
function SpeedCurveField({ clip: c, audible }: { clip: Extract<Clip, { kind: 'video' }>; audible: boolean }) {
  const pb = usePlayback();
  const on = hasSpeedCurve(c);
  const fit = speedCurveFit(c);
  const inside = pb.time >= c.start && pb.time <= c.start + c.duration;
  return (
    <>
      <div className="field">
        <label title="A velocidade muda no meio do vídeo: corre, fica em câmera lenta, corre de novo. O clipe continua do mesmo tamanho na linha do tempo; com mais velocidade, ele mostra mais do arquivo.">
          Mudar no meio
        </label>
        <div className="row wrap" data-testid="speed-curve">
          {SPEED_SHAPES.map((sh) => (
            <button key={sh.id} className="btn small" title={sh.hint} onClick={() => run(speedShapeOps(c, sh), `Velocidade: ${sh.label.toLowerCase()}`)} data-testid={`speed-curve-${sh.id}`}>
              {sh.label}
            </button>
          ))}
          {on && (
            <button
              className="btn small"
              title="Abre o gráfico da velocidade: arraste cada ponto para cima (mais rápido), para baixo (mais lento) ou para os lados (quando muda)"
              onClick={() => {
                kfArea.set(true);
                kfArea.showGraph('speed');
              }}
              data-testid="speed-curve-edit"
            >
              Ajustar a curva
            </button>
          )}
          {on && (
            <button className="btn small" title="Volta à velocidade igual o tempo todo (fica a média de agora)" onClick={() => run([{ op: 'clearKeyframes', clipId: c.id, prop: 'speed' }], 'Tirar a curva de velocidade')} data-testid="speed-curve-off">
              Tirar a curva
            </button>
          )}
        </div>
      </div>
      {on && (
        <p className="hint speed-warn" data-testid="speed-curve-now">
          {inside ? `Na agulha: ${speedLabel(speedAt(c, pb.time))}. ` : ''}Média do clipe: {speedLabel(speedOf(c))}.
        </p>
      )}
      {on && fit < 0.995 && (
        <p className="hint warn speed-warn" data-testid="speed-curve-fit">
          O arquivo acaba antes do que a curva pede: ela inteira ficou {Math.round((1 - fit) * 100)}% mais lenta para caber. Encurte o clipe ou baixe os pontos.
        </p>
      )}
      {on && audible && (
        <p className="hint warn speed-warn" data-testid="speed-curve-sound">
          O som deste vídeo não acompanha a curva (toca na velocidade média). Se não precisar dele, ligue o Mudo.
        </p>
      )}
    </>
  );
}

/** O grupo no espaço 3D: as camadas de dentro ficam 3D com ele, e o conjunto anda para a frente e gira inteiro. */
function GroupSpace({ clip: c, time: t }: { clip: Clip; time: number }) {
  const on = is3D(c);
  const row = (k: 'z' | 'rotX' | 'rotY', label: string) => <PropRow clip={c} def={propDef(k)!} time={t} label={label} testId={`prop-${k}`} />;
  return (
    <div className="section" data-testid="group-space">
      <div className="field">
        <label title="O grupo inteiro anda para perto e para longe da câmera e gira como uma peça só. As camadas de dentro ficam 3D também.">Em 3D</label>
        <button className={`btn small ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => run([{ op: 'updateClip', clipId: c.id, set: { threeD: !on } }], on ? 'Grupo plano' : 'Grupo em 3D')} data-testid="group-3d">
          {on ? 'Sim' : 'Não'}
        </button>
      </div>
      {on && row('z', 'Perto e longe (Z)')}
      {on && row('rotX', 'Giro X (°)')}
      {on && row('rotY', 'Giro Y (°)')}
    </div>
  );
}

/** Deslizar o conteúdo: outro pedaço do arquivo no mesmo lugar da linha do tempo, sem mexer na animação do clipe. */
function SlipField({ clip: c }: { clip: Extract<Clip, { kind: 'video' | 'audio' }> }) {
  const media = session.view.media.find((m) => m.id === c.mediaId);
  if (!media || media.still) return null;
  const last = Math.max(0, Math.floor((media.duration - c.duration * speedOf(c)) * 1000) / 1000);
  return (
    <div className="field">
      <label title="Em que segundo do arquivo o clipe começa. O clipe fica no mesmo lugar e com a mesma duração, e os keyframes não andam: só o conteúdo desliza.">Começo no arquivo</label>
      <div className="row speed-row">
        <NumberField value={c.in} min={0} max={last} step={1 / session.view.settings.fps} digits={2} title={`De 0 a ${last.toFixed(2).replace('.', ',')} s`} onCommit={(v) => Math.abs(v - c.in) > 5e-4 && run([{ op: 'updateClip', clipId: c.id, set: { in: v }, slip: true }], 'Deslizar o conteúdo')} testId="clip-slip" />
        <span className="hint speed-unit">s</span>
      </div>
    </div>
  );
}

/**
 * Tamanho e posição (logo abaixo do tempo do clipe): o Tamanho com a barrinha em %, a posição, o giro e a opacidade,
 * cada um com o ◆ que marca um keyframe no tempo da agulha.
 */
function PlacementSection({ clip: c, props, time: t, local }: { clip: Clip; props: PropDef[]; time: number; local: number }) {
  const sized = props.some((d) => d.name === 'scale');
  // O Tamanho vem primeiro (é o que mais se mexe); depois posição, giro e opacidade.
  const rows = sized ? [...props.filter((d) => d.name === 'scale'), ...props.filter((d) => d.name !== 'scale')] : props;
  return (
    <div className="section" data-testid="inspector-placement">
      <h4 title="Cada losango ◆ marca um keyframe no tempo da agulha. Com dois ou mais, o valor muda de um para o outro (animação).">
        {sized ? 'Tamanho e posição' : 'Posição'}
      </h4>
      {rows.map((d) =>
        d.name === 'scale' ? (
          <div key={d.name}>
            <SizeRow clip={c} time={t} />
            <StretchRows key={c.id} clip={c} time={t} />
            <FlipRow clip={c} />
            {(c.kind === 'video' || c.kind === 'image') && (
              <SizeLimit
                clip={c}
                time={t}
                onUse={(v) => {
                  const { keyframe } = propAtPlayhead(c, 'scale', t);
                  run([c.props.scale?.keyframes.length ? { op: 'setKeyframe', clipId: c.id, prop: 'scale', t: local, v, keyframeId: keyframe?.id } : { op: 'setProperty', clipId: c.id, prop: 'scale', value: v }], 'Tamanho sem borda preta');
                }}
              />
            )}
          </div>
        ) : (
          // O Giro Z é o "Giro" da tela (o mesmo da alça redonda na prévia; no 3D, o Giro Z da tela Motion 3D).
          <PropRow key={d.name} clip={c} def={d} time={t} {...(d.name === 'rotZ' ? { label: 'Giro', testId: 'prop-turn' } : { testId: `prop-${d.name}` })} />
        ),
      )}
      <p className="hint placement-hint" data-testid="placement-hint">
        ◆ marca um keyframe aqui ({local.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} s do clipe)
      </p>
    </div>
  );
}

/** Espelhar a camada no lugar: virada na horizontal ou de cabeça para baixo (vídeo, imagem e forma). */
export function FlipRow({ clip: c }: { clip: Clip }) {
  if (!canFlip(c.kind) || (isGroup(c) && !is3D(c))) return null;
  const f = c as { flipX?: boolean; flipY?: boolean };
  const flip = (k: 'flipX' | 'flipY') => run([{ op: 'updateClip', clipId: c.id, set: { [k]: !f[k] } }], 'Espelhar');
  return (
    <div className="row flip-row" data-testid="flip-row">
      <label>Espelhar</label>
      <button className={`btn small ${f.flipX ? 'on' : ''}`} title="Vira a camada na horizontal (a esquerda vai para a direita), no lugar dela" onClick={() => flip('flipX')} data-testid="flip-x">
        ↔ Horizontal
      </button>
      <button className={`btn small ${f.flipY ? 'on' : ''}`} title="Vira a camada de cabeça para baixo, no lugar dela" onClick={() => flip('flipY')} data-testid="flip-y">
        ↕ Vertical
      </button>
    </div>
  );
}

/** Esticar só na largura ou só na altura, recolhido até alguém precisar. */
export function StretchRows({ clip: c, time: t }: { clip: Clip; time: number }) {
  const [open, setOpen] = useState(false);
  if (!propDef('stretchX')!.kinds.includes(c.kind) || (isGroup(c) && !is3D(c)) || (c.kind === 'shape' && c.shape.points)) return null;
  const used = !!(c.props.stretchX || c.props.stretchY);
  if (!open && !used)
    return (
      <button className="btn ghost small stretch-open" title="Esticar a camada só na largura ou só na altura, com ◆ em cada uma" onClick={() => setOpen(true)} data-testid="stretch-open">
        Largura e altura separadas
      </button>
    );
  return (
    <>
      <PropRow clip={c} def={propDef('stretchX')!} time={t} label="Só a largura (%)" percent testId="prop-stretchX" />
      <PropRow clip={c} def={propDef('stretchY')!} time={t} label="Só a altura (%)" percent testId="prop-stretchY" />
    </>
  );
}

/** Teclas que a barrinha usa (sem passar para os atalhos do editor). */
const SIZE_SLIDER_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);
/** A barrinha do Tamanho vai até 400% (o número aceita até 1000%). */
const SIZE_SLIDER_MAX = 400;
/** As setinhas ◀ ▶ do Tamanho pulam só entre os keyframes dele. */
const SCALE_PROP = ['scale'];

/**
 * O Tamanho em %: a barrinha (arrastando, a prévia já mostra o tamanho novo; ao soltar, vira uma edição só), o número
 * e o ◆. Com keyframes, mexer cria ou muda o keyframe do tempo da agulha.
 */
export function SizeRow({ clip: c, time: t }: { clip: Clip; time: number }) {
  const ap = c.props.scale;
  const local = clipLocalTime(c, t);
  const { value, keyframe: kfHere } = propAtPlayhead(c, 'scale', t);
  const [drag, setDrag] = useState<number | null>(null);
  // Trocou de clipe no meio do arraste (ou a barrinha sumiu): a prévia não fica presa no tamanho do arraste.
  useEffect(() => () => liveProps.clear(c.id), [c.id]);
  const animated = !!ap?.keyframes.length;
  const save = (v: number) => {
    setDrag(null);
    liveProps.clear(c.id);
    if (Math.abs(v - value) < 1e-6) return;
    run([animated ? { op: 'setKeyframe', clipId: c.id, prop: 'scale', t: local, v, keyframeId: kfHere?.id } : { op: 'setProperty', clipId: c.id, prop: 'scale', value: v }], 'Tamanho');
  };
  const preview = (pct: number) => {
    const v = Math.round(pct) / 100;
    setDrag(v);
    liveProps.set({ clipId: c.id, values: { scale: v } });
  };
  const commit = () => {
    if (drag !== null) save(drag);
  };
  const shown = Math.round((drag ?? value) * 100);
  return (
    <div className="prop-row size-row" data-testid="prop-size">
      <label>Tamanho</label>
      <div className={`size-field ${animated ? 'animated' : ''}`}>
        <input
          className="size-range"
          type="range"
          min={1}
          max={SIZE_SLIDER_MAX}
          step={1}
          value={Math.min(SIZE_SLIDER_MAX, Math.max(1, shown))}
          aria-label="Tamanho"
          aria-valuetext={`${shown}%`}
          style={{ '--fill': (Math.min(SIZE_SLIDER_MAX, Math.max(1, shown)) - 1) / (SIZE_SLIDER_MAX - 1) } as React.CSSProperties}
          onChange={(e) => preview(Number(e.target.value))}
          onPointerUp={commit}
          onPointerCancel={commit}
          onKeyUp={commit}
          onBlur={commit}
          onKeyDown={(e) => SIZE_SLIDER_KEYS.has(e.key) && e.stopPropagation()}
          onDoubleClick={() => save(1)}
          title={
            animated
              ? 'Arraste para mudar o tamanho no tempo da agulha (cria um keyframe ali, se não houver). Clique duplo: 100%.'
              : 'Arraste para aumentar ou diminuir. Clique duplo volta a 100%. Para animar, ponha um ◆ aqui, mova a agulha e mude o tamanho.'
          }
          data-testid="prop-size-range"
        />
        <div className="unit-field size-number">
          <NumberField value={shown} min={0} max={1000} step={1} digits={0} onCommit={(pct) => save(pct / 100)} testId="prop-size-value" />
          <span>%</span>
        </div>
      </div>
      <KeyframeNav clip={c} props={SCALE_PROP} time={t} label="Tamanho" testId="prop-size-kf">
        <button
          className={`kf-btn ${kfHere ? 'has' : animated ? 'animated' : ''}`}
          title={kfHere ? 'Tirar o keyframe do tamanho neste tempo' : 'Marcar um keyframe do tamanho neste tempo (com dois, o tamanho muda de um para o outro)'}
          data-testid="prop-size-kf"
          onClick={() =>
            run(
              [kfHere ? { op: 'removeKeyframe', clipId: c.id, prop: 'scale', keyframeId: kfHere.id } : { op: 'setKeyframe', clipId: c.id, prop: 'scale', t: local, v: value, ease: 'easeInOut' }],
              kfHere ? 'Remover ponto' : 'Adicionar ponto',
            )
          }
        >
          <span className="dia" />
        </button>
      </KeyframeNav>
    </div>
  );
}

/**
 * Uma propriedade animável: o número no instante da agulha (com pontos, edita o ponto dali) e o losango que põe ou
 * tira um ponto nesse instante.
 */
export function PropRow({ clip: c, def: d, time: t, label, percent, testId }: { clip: Clip; def: PropDef; time: number; label?: string; /** Guardado de 0 a 1, mostrado em %. */ percent?: boolean; testId?: string }) {
  const k = percent ? 100 : 1;
  const ap = c.props[d.name];
  const local = clipLocalTime(c, t);
  // Valor e ponto do mesmo instante (o que a prévia mostra; com dois grupos no mesmo tempo, o último).
  const { value, keyframe: kfHere } = propAtPlayhead(c, d.name, t);
  return (
    <div className="prop-row" data-testid={testId}>
      <label>{label ?? d.label}</label>
      <NumberField
        value={value * k}
        min={d.min * k}
        max={d.max * k}
        step={d.step * k}
        digits={d.step * k < 1 ? 2 : 0}
        testId={testId ? `${testId}-value` : undefined}
        onCommit={(typed) => {
          const v = typed / k;
          run(
            [ap?.keyframes.length ? { op: 'setKeyframe', clipId: c.id, prop: d.name, t: local, v, keyframeId: kfHere?.id } : { op: 'setProperty', clipId: c.id, prop: d.name, value: v }],
            d.label,
          );
        }}
      />
      <KeyframeNav clip={c} props={[d.name]} time={t} label={label ?? d.label} testId={testId ? `${testId}-kf` : undefined}>
        <button
          className={`kf-btn ${kfHere ? 'has' : ap?.keyframes.length ? 'animated' : ''}`}
          title={kfHere ? 'Remover ponto neste tempo' : 'Adicionar ponto neste tempo'}
          data-testid={testId ? `${testId}-kf` : undefined}
          onClick={() =>
            run(
              [kfHere ? { op: 'removeKeyframe', clipId: c.id, prop: d.name, keyframeId: kfHere.id } : { op: 'setKeyframe', clipId: c.id, prop: d.name, t: local, v: value, ease: 'easeInOut' }],
              kfHere ? 'Remover ponto' : 'Adicionar ponto',
            )
          }
        >
          <span className="dia" />
        </button>
      </KeyframeNav>
    </div>
  );
}

function StyleSection({ clip: c, time: t, set }: { clip: Extract<Clip, { kind: 'title' | 'caption' }>; time: number; set: (ch: Record<string, unknown>, l?: string) => void }) {
  const [more, setMore] = useState(false);
  const st = c.style;
  const style = (patch: Partial<TextStyle>, label: string) => set({ style: patch }, label);
  const accentOn = c.kind === 'caption' && (c.preset === 'palavra' || c.preset === 'karaoke' || !!c.emphasis?.length);
  return (
    <div className="section">
      <h4>Estilo</h4>
      {c.kind === 'caption' && <CaptionGallery clip={c} />}
      {c.kind === 'caption' && c.preset === 'palavra' && (
        <div className="field" style={{ gridTemplateColumns: '1fr' }}>
          <WordChips clip={c} />
        </div>
      )}
      {c.kind === 'caption' && c.preset === 'emoji' && (
        <div className="field" style={{ gridTemplateColumns: '1fr' }}>
          <EmojiChoices clip={c} />
        </div>
      )}
      <div className="field font-field">
        <label>Fonte</label>
        <FontPicker value={st.fontFamily} onPick={(f) => style(fontChange(st, f), `Fonte: ${f}`)} />
      </div>
      <div className="field">
        <label title="Tamanho da letra (px) e o peso. Para animar o tamanho, use o Tamanho lá em cima, com o ◆.">Letra</label>
        <div className="row">
          <NumberField value={st.fontSize} min={6} max={FONT_SIZE_MAX} step={1} digits={0} onCommit={(v) => style({ fontSize: v }, 'Tamanho do texto')} />
          <select className="input" title="Peso" value={fontWeight(st.fontFamily, st.fontWeight)} onChange={(e) => style({ fontWeight: Number(e.target.value) }, 'Peso do texto')} data-testid="font-weight">
            {weightsFor(st.fontFamily).map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </div>
      </div>
      {c.kind === 'title' && <FitTextField clip={c} />}
      <div className="field">
        <label>Cor</label>
        <div className="row">
          {!c.props.textColor?.keyframes.length && <ColorField value={toHex(st.color)} onCommit={(v) => style({ color: v }, 'Cor do texto')} />}
          <button className={`btn ${st.caps ? 'on' : ''}`} title="CAIXA ALTA" onClick={() => style({ caps: !st.caps }, 'Caixa alta')} data-testid="text-caps">
            AA
          </button>
          <button className="btn ghost small" onClick={() => setMore(!more)} data-testid="style-more">
            {more ? 'Menos' : 'Mais'}
          </button>
        </div>
      </div>
      {c.kind === 'title' && <WordStyles key={c.id} clip={c} />}
      <div className="field">
        <label title="Faz diferença com o texto em mais de uma linha">Alinhar</label>
        <div className="row">
          {(
            [
              ['left', 'à esquerda', 'Esq.'],
              ['center', 'no centro', 'Centro'],
              ['right', 'à direita', 'Dir.'],
            ] as const
          ).map(([a, label, ico]) => (
            <button key={a} className={`btn small ${(st.align ?? 'center') === a ? 'on' : ''}`} title={`Alinhar ${label}`} onClick={() => style({ align: a }, `Alinhar ${label}`)} data-testid={`text-align-${a}`}>
              {ico}
            </button>
          ))}
        </div>
      </div>
      {c.kind === 'title' && <LookRow clip={c} prop="textColor" time={t} label="Cor no tempo" help="A cor do texto mudando: ponha um ◆ em cada instante e escolha a cor dele." testId="look-textColor" />}
      {c.kind === 'title' && (!!c.emphasis?.length || !!c.props.accentColor?.keyframes.length) && (
        <LookRow clip={c} prop="accentColor" time={t} label="Cor de destaque" help="A cor das palavras em destaque. Com ◆, ela muda no tempo." testId="look-accentColor" />
      )}
      <NeonFields clip={c} time={t} style={style} set={set} />
      {accentOn && (
        <div className="field">
          <label>Destaque</label>
          <ColorField value={toHex(st.accent || '#ffd400')} title="Cor da palavra destacada" onCommit={(v) => style({ accent: v }, 'Cor de destaque')} />
        </div>
      )}
      {more && (
        <>
          {c.kind === 'title' ? (
            <>
              <LookRow clip={c} prop="letterSpacing" time={t} help="Quanto as letras ficam afastadas (px)" testId="look-letterSpacing" />
              <LookRow clip={c} prop="wordSpacing" time={t} help="Quanto as palavras ficam afastadas, além do espaço normal (px)" testId="look-wordSpacing" />
            </>
          ) : (
            <div className="prop-row">
              <label title="Quanto as letras ficam afastadas (px)">Espaço entre letras</label>
              <NumberField value={st.letterSpacing ?? 0} min={-50} max={200} step={0.5} digits={1} onCommit={(letterSpacing) => style({ letterSpacing }, 'Espaço entre letras')} />
            </div>
          )}
          {c.kind === 'caption' && (
            <div className="prop-row">
              <label title="Quanto as palavras ficam afastadas, além do espaço normal (px)">Espaço entre palavras</label>
              <NumberField value={st.wordSpacing ?? 0} min={-100} max={500} step={0.5} digits={1} onCommit={(wordSpacing) => style({ wordSpacing }, 'Espaço entre palavras')} />
            </div>
          )}
          <div className="prop-row">
            <label title="Com o texto em mais de uma linha: 100% é o normal da fonte">Entre as linhas (%)</label>
            <NumberField value={Math.round((st.lineHeight ?? 1.2) * 100)} min={60} max={300} step={1} digits={0} onCommit={(v) => style({ lineHeight: v / 100 }, 'Espaço entre as linhas')} />
          </div>
          {c.kind === 'title' && (
            <AnchorField clip={c} time={t} />
          )}
          <div className="field">
            <label>Sombra das letras</label>
            <div className="row">
              <button className={`btn ${st.shadow ? 'on' : ''}`} aria-pressed={st.shadow} onClick={() => style({ shadow: !st.shadow }, 'Sombra')}>
                {st.shadow ? 'Com' : 'Sem'}
              </button>
            </div>
          </div>
          <div className="field">
            <label>Contorno</label>
            <div className="row stroke-row">
              <ColorField value={toHex(st.stroke || '#000000')} onCommit={(v) => style({ stroke: v }, 'Contorno')} />
              <button className={`btn ${st.stroke ? 'on' : ''}`} onClick={() => style(st.stroke ? { stroke: '' } : { stroke: '#000000', strokeWidth: Math.max(2, Math.round(st.fontSize * 0.08)) }, 'Contorno')} data-testid="text-stroke">
                {st.stroke ? 'Com' : 'Sem'}
              </button>
              {!!st.stroke && (
                <NumberField value={st.strokeWidth ?? 0} min={0} max={40} step={0.5} digits={1} title="Espessura do contorno" onCommit={(v) => style({ strokeWidth: v }, 'Espessura do contorno')} />
              )}
            </div>
          </div>
          <div className="field" title="Um segundo contorno, em volta do primeiro (como no logo do GTA VI).">
            <label>Contorno de fora</label>
            <div className="row stroke-row">
              <ColorField value={toHex(st.stroke2 || '#ffffff')} title="Cor do contorno de fora" onCommit={(v) => style({ stroke2: v }, 'Contorno de fora')} />
              <button
                className={`btn ${st.stroke2 ? 'on' : ''}`}
                onClick={() => style(st.stroke2 ? { stroke2: '' } : { stroke2: '#ffffff', stroke2Width: Math.max(2, Math.round(st.fontSize * 0.06)) }, 'Contorno de fora')}
                data-testid="text-stroke2"
              >
                {st.stroke2 ? 'Com' : 'Sem'}
              </button>
              {!!st.stroke2 && (
                <NumberField value={st.stroke2Width ?? 0} min={0} max={40} step={0.5} digits={1} title="Espessura do contorno de fora" onCommit={(v) => style({ stroke2Width: v }, 'Espessura do contorno de fora')} />
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * O ponto da camada que fica parado quando ela cresce ou gira (no texto, quando ele muda de tamanho). Trocar o ponto não
 * tira a camada do lugar: a posição anda junto.
 */
export function AnchorField({ clip: c, time: t }: { clip: Extract<Clip, { kind: 'title' | 'shape' }>; time: number }) {
  if (c.kind === 'shape' && (c.shape.type === 'path' || c.group)) return null;
  const pick = (v: string) => {
    const set: Op = { op: 'updateClip', clipId: c.id, set: { anchor: v === 'center' ? null : v } as never };
    run([set, ...stayPut(session.view, applyOps(session.view, [set]).project, c.id, Math.min(c.start + c.duration - LAST_IN, Math.max(c.start, t)))], 'Ponto preso');
  };
  return (
    <div className="field">
      <label title={c.kind === 'title' ? 'Que ponto do texto fica na Posição X: quando o texto muda de tamanho, ele cresce para o outro lado' : 'Que lado da forma fica parado quando ela cresce ou gira: uma barra presa embaixo cresce para cima'}>Ponto preso</label>
      <select className="input" value={c.anchor ?? 'center'} onChange={(e) => pick(e.target.value)} data-testid={`${c.kind}-anchor`}>
        <option value="center">O meio</option>
        <option value="left">A esquerda</option>
        <option value="right">A direita</option>
        {c.kind === 'shape' && <option value="top">Em cima</option>}
        {c.kind === 'shape' && <option value="bottom">Embaixo</option>}
      </select>
    </div>
  );
}

/** Neon do texto: um clique numa cor liga; ligado, aparecem o tubo, a força, o alcance e o acender piscando. */
function NeonFields({
  clip: c,
  time: t,
  style,
  set,
}: {
  clip: Extract<Clip, { kind: 'title' | 'caption' }>;
  time: number;
  style: (patch: Partial<TextStyle>, label: string) => void;
  set: (ch: Record<string, unknown>, l?: string) => void;
}) {
  const n = c.style.neon;
  const neon = (patch: Partial<NeonStyle>, label: string) => style({ neon: { color: NEON_COLORS[0].color, ...n, ...patch } }, label);
  const fx = c.textFx;
  const fxBtn = (slot: 'in' | 'loop', effect: string, label: string, title: string, testId = `neon-${slot}`) => {
    const on = fx?.[slot]?.effect === effect;
    return (
      <button className={`btn small ${on ? 'on' : ''}`} title={title} aria-pressed={on} onClick={() => set({ textFx: { [slot]: on ? null : { effect } } }, `Neon: ${label.toLowerCase()}`)} data-testid={testId}>
        {label}
      </button>
    );
  };
  return (
    <>
      <div className="field">
        <label title="A letra vira um tubo de luz que ilumina o vídeo em volta. Com o neon ligado, a sombra e o contorno do texto não aparecem.">Neon</label>
        <div className="row neon-row">
          {NEON_COLORS.map((x) => (
            <button
              key={x.id}
              className={`neon-dot ${n?.color.toLowerCase() === x.color ? 'on' : ''}`}
              style={{ '--neon': x.color } as CSSProperties}
              title={`Neon ${x.label.toLowerCase()}`}
              aria-label={`Neon ${x.label.toLowerCase()}`}
              onClick={() => neon({ color: x.color }, `Neon ${x.label.toLowerCase()}`)}
              data-testid={`neon-${x.id}`}
            />
          ))}
          {n && (
            <button className="btn small" title="Tira o neon do texto" onClick={() => set({ style: { neon: '' } }, 'Tirar o neon')} data-testid="neon-off">
              Tirar
            </button>
          )}
        </div>
      </div>
      {n && (
        <>
          <div className="field">
            <label>Cor da luz</label>
            <div className="row">
              <ColorField value={toHex(n.color)} title="Cor da luz do neon" onCommit={(v) => neon({ color: v }, 'Cor do neon')} />
              <button className={`btn small ${n.tube ? 'on' : ''}`} aria-pressed={!!n.tube} title="Só o tubo em volta das letras, com o meio vazado, como numa placa de bar" onClick={() => neon({ tube: !n.tube }, 'Neon só no contorno')} data-testid="neon-tube">
                Só o tubo
              </button>
            </div>
          </div>
          <div className="field" title="O meio da letra acesa: quase branco como num tubo de verdade, só a cor da luz ou a cor (ou o degradê) do próprio texto.">
            <label>Miolo</label>
            <select className="input" value={n.fill ?? 'white'} onChange={(e) => neon({ fill: e.target.value as NeonStyle['fill'] }, 'Miolo do neon')} data-testid="neon-fill">
              <option value="white">Branco</option>
              <option value="color">Cor da luz</option>
              <option value="text">Cor do texto</option>
            </select>
          </div>
          {c.kind === 'title' ? (
            <>
              <LookRow clip={c} prop="neonPower" time={t} label="Força (%)" help="Quanto a luz ilumina em volta das letras. Com o ◆, ela muda no tempo: o neon pulsando no ritmo." testId="look-neonPower" />
              <LookRow clip={c} prop="neonSize" time={t} label="Alcance (%)" help="Até onde a luz chega." testId="look-neonSize" />
            </>
          ) : (
            <>
              <Slider label="Força" help="Quanto a luz ilumina em volta das letras." value={n.power ?? 100} min={NEON_LIMITS.power[0]} max={NEON_LIMITS.power[1]} unit="%" onCommit={(v) => neon({ power: Math.round(v) }, 'Força do neon')} testId="neon-power" />
              <Slider label="Alcance" help="Até onde a luz chega." value={n.size ?? 100} min={NEON_LIMITS.size[0]} max={NEON_LIMITS.size[1]} unit="%" onCommit={(v) => neon({ size: Math.round(v) }, 'Alcance do neon')} testId="neon-size" />
            </>
          )}
          <div className="field">
            <label>Acender</label>
            <div className="row wrap">
              {fxBtn('in', 'neonOn', 'Ao acender', 'O letreiro pisca algumas vezes antes de firmar')}
              {fxBtn('in', 'neonWrite', 'Escrever', 'Uma linha de luz desenha cada letra e ela acende', 'neon-write')}
              {fxBtn('loop', 'flicker', 'Mau contato', 'De vez em quando uma letra falha')}
              <button className={`btn small ${n.unlit ? 'on' : ''}`} aria-pressed={!!n.unlit} title="Mostra o tubo escuro enquanto a luz não chega: antes de acender, nas piscadas e enquanto é escrito" onClick={() => neon({ unlit: !n.unlit }, 'Tubo apagado do neon')} data-testid="neon-unlit">
                Tubo apagado
              </button>
            </div>
          </div>
          {fx?.in?.effect !== 'typewriter' && hasExtra(fx?.in?.effect, 'wait') && (
            <div className="field" title="Quantos segundos depois do começo do texto a luz chega. Com o Tubo apagado ligado, o letreiro escuro aparece antes.">
              <label>Acender em</label>
              <div className="unit-field">
                <NumberField value={fx!.in!.wait ?? 0} min={0} max={FX_EXTRAS.wait.max} step={0.05} digits={2} onCommit={(v) => set({ textFx: { in: { wait: v } } }, 'Acender em')} testId="neon-wait" />
                <span>s</span>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}

/**
 * Contador: de onde o número sai e até onde vai (o primeiro e o último ponto do número; sem pontos, o número fixo) e
 * as casas depois da vírgula. Os pontos continuam na linha do tempo para mudar o tempo e a curva.
 */
function CounterSection({ clip: c }: { clip: Extract<Clip, { kind: 'title' }> }) {
  const ap = c.props.count;
  const kfs = ap?.keyframes ?? [];
  const first = kfs[0];
  const last = kfs.length > 1 ? kfs[kfs.length - 1] : undefined;
  const decimals = c.counter?.decimals ?? 0;
  const step = decimals ? 1 / 10 ** decimals : 1;
  const edit = (k: (typeof kfs)[number], v: number, label: string) => run([{ op: 'setKeyframe', clipId: c.id, prop: 'count', t: k.t, v, keyframeId: k.id }], label);
  return (
    <div className="section">
      <h4 title="O # do texto vira o número. Os pontos do número ficam na linha do tempo.">Contador</h4>
      <div className="field">
        <label>{last ? 'De · até' : 'Número'}</label>
        <div className="row counter-row">
          {first && last ? (
            <>
              <NumberField value={first.v} min={-1e9} max={1e9} step={step} digits={decimals} onCommit={(v) => edit(first, v, 'Contador: de')} testId="counter-from" />
              <NumberField value={last.v} min={-1e9} max={1e9} step={step} digits={decimals} onCommit={(v) => edit(last, v, 'Contador: até')} testId="counter-to" />
            </>
          ) : (
            <NumberField
              value={first?.v ?? ap?.value ?? 0}
              min={-1e9}
              max={1e9}
              step={step}
              digits={decimals}
              onCommit={(v) => run([first ? { op: 'setKeyframe', clipId: c.id, prop: 'count', t: first.t, v, keyframeId: first.id } : { op: 'setProperty', clipId: c.id, prop: 'count', value: v }], 'Contador')}
              testId="counter-to"
            />
          )}
        </div>
      </div>
      <div className="field">
        <label>Decimais</label>
        <select className="input" title="Casas depois da vírgula" value={decimals} onChange={(e) => run([{ op: 'updateClip', clipId: c.id, set: { counter: { decimals: Number(e.target.value) } } }], 'Contador: casas')} data-testid="counter-decimals">
          {[0, 1, 2].map((d) => (
            <option key={d} value={d}>
              {d ? `0,${'0'.repeat(d)}` : 'Nenhum'}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label title="O número pula de tanto em tanto: 100 mostra 100, 200, 300... 0 passa por todos. O último número aparece sempre certo.">Andar de</label>
        <NumberField
          value={c.counter?.step ?? 0}
          min={0}
          max={COUNTER_STEP_MAX}
          step={step}
          digits={decimals}
          onCommit={(v) => run([{ op: 'updateClip', clipId: c.id, set: { counter: { step: v } } }], v ? 'Contador em passos' : 'Contador sem passos')}
          testId="counter-step"
        />
      </div>
    </div>
  );
}

/** A cor nova escolhida no seletor (sem transparência) com a transparência que a antiga tinha (#rrggbbaa). */
function keepAlpha(old: string, v: string): string {
  const a = /^#[0-9a-f]{6}([0-9a-f]{2})$/i.exec(old)?.[1];
  return a && /^#[0-9a-f]{6}$/i.test(v) ? v + a : v;
}

/**
 * O resto da forma (fundos prontos usam tudo isso): degradê, quadriculado (grid, pontos, xadrez...), andando ou parado,
 * e "atrás do vídeo" (embaixo de tudo, um fundo).
 */
/** Luz da cena: a camada pega a luz e a cor do que está atrás, como escrita num vidro. */
function SceneLightFields({ clip: c }: { clip: Extract<Clip, { kind: 'title' | 'image' | 'shape' }> }) {
  const light = c.sceneLight;
  const set = (ch: Partial<SceneLight> | null, label: string) => run([{ op: 'updateClip', clipId: c.id, set: { sceneLight: ch } }], label);
  const row = (key: keyof SceneLight, label: string, help: string, unit?: string) => (
    <Slider
      label={label}
      help={help}
      value={unit ? light![key] : Math.round(light![key] * 100)}
      min={SCENE_LIGHT_LIMITS[key][0]}
      max={unit ? SCENE_LIGHT_LIMITS[key][1] : SCENE_LIGHT_LIMITS[key][1] * 100}
      unit={unit ?? '%'}
      onCommit={(v) => set({ [key]: unit ? v : v / 100 }, label)}
      onReset={() => set({ [key]: DEFAULT_SCENE_LIGHT[key] }, label)}
      testId={`light-${key}`}
    />
  );
  return (
    <>
      <div className="field">
        <label title="A camada pega a luz e a cor do que está atrás dela, como tinta escrita num vidro, espelho ou parede.">Luz da cena</label>
        <button className={`btn small ${light ? 'on' : ''}`} aria-pressed={!!light} onClick={() => set(light ? null : {}, light ? 'Tirar a luz da cena' : 'Luz da cena')} data-testid="scene-light">
          {light ? 'Ligada' : 'Desligada'}
        </button>
      </div>
      {light && (
        <>
          {row('ambient', 'Luz ambiente', 'A luz que a camada tem mesmo onde o fundo é escuro.')}
          {row('gain', 'Força', 'Quanto o brilho do fundo ilumina a camada.')}
          {row('tint', 'Cor do fundo', 'Quanto da cor do fundo entra na camada.')}
          {row('radius', 'Raio', 'Pequeno: segue cada reflexo. Grande: só a luz geral.', 'px')}
        </>
      )}
    </>
  );
}

function ShapeExtras({ clip: c, time: t, set }: { clip: Extract<Clip, { kind: 'shape' }>; time: number; set: (ch: Record<string, unknown>, l?: string) => void }) {
  const sh = c.shape;
  const pt = sh.pattern;
  const u = Math.min(session.view.settings.width, session.view.settings.height) / 1080;
  const moving = !!(pt?.moveX || pt?.moveY);
  // Uma linha não tem miolo para pintar.
  if (sh.points) return null;
  const behind = (
    <div className="field">
      <label title="A forma fica embaixo de tudo, até do vídeo: vira um fundo">Atrás do vídeo</label>
      <button className={`btn small ${c.behind ? 'on' : ''}`} onClick={() => set({ behind: !c.behind }, c.behind ? 'Forma na frente do vídeo' : 'Forma atrás do vídeo')} data-testid="shape-behind">
        {c.behind ? 'Sim' : 'Não'}
      </button>
    </div>
  );
  // O vidro mostra o que está atrás: degradê e quadriculado não aparecem nele.
  if (sh.glass) return behind;
  return (
    <>
      <div className="field">
        <label title="Duas cores, uma passando para a outra">Degradê</label>
        <div className="row">
          {sh.color2 ? <ColorField value={toHex(sh.color2)} title="Segunda cor" onCommit={(color2) => set({ shape: { color2: keepAlpha(sh.color2 ?? '', color2) } }, 'Segunda cor da forma')} /> : null}
          <button className={`btn small ${sh.color2 ? 'on' : ''}`} onClick={() => set({ shape: { color2: sh.color2 ? '' : '#ff4fa3' } }, sh.color2 ? 'Tirar degradê' : 'Degradê na forma')} data-testid="shape-gradient">
            {sh.color2 ? 'Tirar' : 'Pôr'}
          </button>
          {sh.color2 && (
            <button className={`btn small ${sh.radial ? 'on' : ''}`} aria-pressed={!!sh.radial} title="Do meio para fora, em vez de um lado para o outro" onClick={() => set({ shape: { radial: !sh.radial } }, sh.radial ? 'Degradê reto' : 'Degradê redondo')} data-testid="shape-radial">
              Redondo
            </button>
          )}
        </div>
      </div>
      {sh.color2 && (
        <div className="field">
          <label title="Uma terceira cor no meio do degradê">Cor do meio</label>
          <div className="row">
            {sh.color3 ? <ColorField value={toHex(sh.color3)} title="Cor do meio" onCommit={(color3) => set({ shape: { color3 } }, 'Cor do meio do degradê')} /> : null}
            <button className={`btn small ${sh.color3 ? 'on' : ''}`} onClick={() => set({ shape: { color3: sh.color3 ? '' : '#ffffff' } }, sh.color3 ? 'Tirar a cor do meio' : 'Cor do meio do degradê')} data-testid="shape-color3">
              {sh.color3 ? 'Tirar' : 'Pôr'}
            </button>
          </div>
        </div>
      )}
      {sh.color2 && !sh.radial && <LookRow clip={c} prop="shapeAngle" time={t} label="Direção (°)" testId="look-shapeAngle" />}
      <LookRow clip={c} prop="shapeRadialX" time={t} label="Centro X" help="Onde fica o meio do degradê redondo, a partir do meio da forma (px). Pode ficar fora da forma." testId="look-shapeRadialX" />
      <LookRow clip={c} prop="shapeRadialY" time={t} label="Centro Y" help="Para baixo é positivo (px a partir do meio da forma)." testId="look-shapeRadialY" />
      <LookRow clip={c} prop="shapeRadialReach" time={t} label="Alcance" help="Até onde o degradê redondo chega na última cor (px). 0: sozinho, metade do lado maior da forma." testId="look-shapeRadialReach" />
      <LookRow clip={c} prop="shapeColor3At" time={t} label="Lugar da cor do meio (%)" help="Em que ponto do caminho fica a cor do meio: 50 é bem no meio." testId="look-shapeColor3At" />
      <div className="field">
        <label title="Um desenho repetido por cima da cor: grid (quadrados), pontos, xadrez, listras...">Quadriculado</label>
        <select
          className="input"
          value={pt?.type ?? ''}
          onChange={(e) => {
            const type = e.target.value as PatternType | '';
            if (!type) set({ shape: { pattern: null } }, 'Tirar quadriculado');
            else if (type === 'paper') set({ shape: { pattern: { type, color: '#3b2410', size: Math.max(2, Math.round(2 * u)), width: 5 } } }, 'Textura de papel');
            else if (pt && pt.type !== 'paper') set({ shape: { pattern: { type } } }, `Quadriculado: ${PATTERN_LABEL[type]}`);
            else set({ shape: { pattern: { type, color: '#ffffff40', size: Math.round(80 * u), width: bornWidth(session.view, type, Math.max(1, Math.round(2 * u * 10) / 10), Math.round(80 * u)) } } }, `Quadriculado: ${PATTERN_LABEL[type]}`);
          }}
          data-testid="shape-pattern"
        >
          <option value="">Nenhum</option>
          {PATTERN_TYPES.map((t) => (
            <option key={t} value={t}>
              {PATTERN_LABEL[t]}
            </option>
          ))}
        </select>
      </div>
      {pt && (
        <>
          <div className="field">
            <label>Cor do quadriculado</label>
            <ColorField value={toHex(pt.color)} onCommit={(color) => set({ shape: { pattern: { color: keepAlpha(pt.color, color) } } }, 'Cor do quadriculado')} />
          </div>
          <div className="field">
            <label title={pt.type === 'paper' ? 'O tamanho do grão do papel (px)' : 'O tamanho de cada quadrado (px)'}>{pt.type === 'paper' ? 'Grão' : 'Tamanho'}</label>
            <div className="row">
              <NumberField value={pt.size} min={PATTERN_SIZE_MIN} max={PATTERN_SIZE_MAX} step={1} digits={0} onCommit={(size) => set({ shape: { pattern: { size } } }, 'Tamanho do quadriculado')} />
              {pt.type !== 'paper' && <button
                className={`btn small ${moving ? 'on' : ''}`}
                title="O quadriculado andando sem parar"
                onClick={() => set({ shape: { pattern: moving ? { moveX: 0, moveY: 0 } : { moveY: -Math.round(40 * u) } } }, moving ? 'Quadriculado parado' : 'Quadriculado andando')}
                data-testid="shape-pattern-move"
              >
                Andando
              </button>}
            </div>
          </div>
          <div className="field">
            <label title={pt.type === 'paper' ? 'Quanto a textura aparece (%)' : pt.type === 'dots' ? 'O tamanho de cada ponto (px)' : 'A espessura da linha (px)'}>{pt.type === 'paper' ? 'Força (%)' : pt.type === 'dots' ? 'Ponto' : 'Espessura'}</label>
            <NumberField value={pt.width} min={0.5} max={400} step={0.5} digits={1} onCommit={(width) => set({ shape: { pattern: { width } } }, 'Espessura do quadriculado')} testId="shape-pattern-width" />
          </div>
          <ThinLineWarn clip={c} project={session.view} />
          {pt.type === 'dots' && !is3D(c) && <DotsReact clip={c} time={t} set={set} />}
        </>
      )}
      {behind}
    </>
  );
}

/** Linha fina em vídeo em pé: sai serrilhada quando a rede comprime o vídeo. Um clique engrossa. */
function ThinLineWarn({ clip: c, project: p }: { clip: ShapeClip; project: Project }) {
  const thin = thinLine(p, c);
  if (!thin) return null;
  return (
    <div className="thin-line" data-testid="thin-line-warn">
      <p className="hint warn" title={thin.moving ? 'Zoom e movimento pioram o serrilhado. Engrossar ajuda; parada, a linha sai mais limpa ainda.' : 'O Instagram comprime o vídeo de novo, e linha fina se perde.'}>
        {thin.moving ? 'Linha fina em movimento: deve serrilhar no Instagram.' : 'Linha fina: pode serrilhar no Instagram.'}
      </p>
      <button className="btn small" onClick={() => run(thickenOps([thin]), 'Engrossar a linha')} data-testid="thin-line-fix">
        Engrossar para {String(thin.to).replace('.', ',')} px
      </button>
    </div>
  );
}

/** Pontos que se afastam de uma onda (ou de um círculo animado) que passa por eles. */
function DotsReact({ clip: c, time: t, set }: { clip: ShapeClip; time: number; set: (ch: Record<string, unknown>, l?: string) => void }) {
  const re = c.shape.pattern?.react;
  const sources = session.view.clips.filter((x): x is ShapeClip => x.kind === 'shape' && x.id !== c.id && !x.group && !x.threeD && (!!x.wave || x.shape.type === 'ellipse'));
  if (!re && !sources.length) return null;
  return (
    <>
      <div className="field">
        <label title="Os pontos perto da borda de uma Onda em círculo (ou de uma forma redonda que você anima) são empurrados para longe do centro, crescem e ficam mais fortes, enquanto ela passa">Reagir a</label>
        <select className="input" value={re?.to ?? ''} onChange={(e) => set({ shape: { pattern: { react: e.target.value ? { to: e.target.value } : null } } }, e.target.value ? 'Pontos reagindo' : 'Pontos parados')} data-testid="dots-react">
          <option value="">Nada</option>
          {sources.map((x) => (
            <option key={x.id} value={x.id}>
              {(x.wave ? 'Onda: ' : 'Círculo: ') + (clipLabel(x) || x.id).slice(0, 32)}
            </option>
          ))}
        </select>
      </div>
      {re && (
        <>
          <LookRow clip={c} prop="dotsBand" time={t} label="Largura da faixa" help="Até que distância da borda do círculo os pontos reagem (px)" testId="dots-band" />
          <LookRow clip={c} prop="dotsForce" time={t} label="Força" help="Quanto o ponto anda para longe do centro, no máximo (px). Negativo: puxa para o centro." testId="dots-force" />
          <LookRow clip={c} prop="dotsGrow" time={t} label="Aumento do ponto" help="Quanto o ponto cresce em cima da borda: 1 dobra o tamanho" testId="dots-grow" />
          <LookRow clip={c} prop="dotsGlow" time={t} label="Brilho a mais" help="Quanto de opacidade o ponto ganha em cima da borda (0 a 1)" testId="dots-glow" />
        </>
      )}
    </>
  );
}

const GROUP_LABEL: Record<string, string> = { entrada: 'Entrada', saida: 'Saída', 'mascara-entrada': 'Máscara (entrada)', 'mascara-saida': 'Máscara (saída)', rastreio: 'Rastreio' };

function Groups({ clip: c }: { clip: Clip }) {
  const groups = keyframeGroups(c);
  if (!groups.length) return null;
  return (
    <div style={{ marginTop: 10 }}>
      <div className="group-chip hint">
        <span>Grupo</span>
        <span>Início</span>
        <span>Duração</span>
      </div>
      {groups.map((g) => (
        <div className="group-chip" key={g.group}>
          <span className="name">{GROUP_LABEL[g.group] ?? (moveOfTag(g.group) ? g.group.replace(/^[a-z]+/, MOVE_LABEL[moveOfTag(g.group)!]) : g.group)}</span>
          <NumberField
            value={g.start}
            min={0}
            max={Math.max(0, c.duration - Math.max(0.01, g.end - g.start))}
            step={0.05}
            onCommit={(v) => run([{ op: 'retimeGroup', clipId: c.id, group: g.group, start: v, duration: Math.max(0.01, g.end - g.start) }], 'Mover animação')}
          />
          <NumberField
            value={g.end - g.start}
            min={0.01}
            max={Math.max(0.01, c.duration - g.start)}
            step={0.05}
            onCommit={(v) => run([{ op: 'retimeGroup', clipId: c.id, group: g.group, start: g.start, duration: v }], 'Duração da animação')}
          />
        </div>
      ))}
    </div>
  );
}

function SelectedKeyframe({ clip: c }: { clip: Clip }) {
  const s = useSession();
  const sel = s.selection.keyframe;
  if (!sel || sel.clipId !== c.id) return null;
  const k = c.props[sel.prop]?.keyframes.find((x) => x.id === sel.keyframeId);
  if (!k) return null;
  const d = propDef(sel.prop);
  const upd = (patch: Partial<{ t: number; v: number }>) =>
    run([{ op: 'setKeyframe', clipId: c.id, prop: sel.prop, keyframeId: k.id, t: patch.t ?? k.t, v: patch.v ?? k.v }], 'Editar ponto');
  return (
    <div className="card" style={{ margin: '10px 0' }} data-testid="inspector-keyframe">
      <strong>Ponto selecionado</strong> <span className="hint">({propsForKind(c.kind).find((d) => d.name === sel.prop)?.label})</span>
      <div className="field">
        <label>Tempo (s)</label>
        <NumberField value={k.t} min={0} max={c.duration} step={1 / 30} digits={3} onCommit={(t) => upd({ t })} />
      </div>
      <div className="field">
        <label>{d?.rgb ? 'Cor' : 'Valor'}</label>
        {d?.rgb ? <ColorField value={numToColor(k.v)} onCommit={(v) => upd({ v: colorToNum(v) ?? k.v })} /> : <NumberField value={k.v} min={d?.min} max={d?.max} step={d?.step ?? 0.1} onCommit={(v) => upd({ v })} />}
      </div>
      <div className="field curve-field">
        <label>Curva</label>
        <SegmentCurvePicker clip={c} prop={sel.prop} keyframeId={k.id} inline />
      </div>
      <button className="btn danger" onClick={() => run([{ op: 'removeKeyframe', clipId: c.id, prop: sel.prop, keyframeId: k.id }], 'Remover ponto')}>
        Remover ponto
      </button>
    </div>
  );
}

function PresetPicker({ clip: c }: { clip: Clip }) {
  return (
    <div className="section" data-testid="inspector-presets">
      <h4 title="Um clique anima (entrada, saída ou o tempo todo). Depois dá para ajustar o tempo em Animação à mão.">Animar</h4>
      <AnimationGallery clip={c} />
    </div>
  );
}

/** O arquivo do clipe, com a troca por outro da Mídia do mesmo tipo (fica tudo o que foi feito no clipe). */
function SwapMedia({ clip: c }: { clip: Clip }) {
  const s = useSession();
  if (c.kind !== 'video' && c.kind !== 'image' && c.kind !== 'audio') return null;
  const list = s.view.media.filter((m) => m.id === c.mediaId || swapFits(c, m));
  if (list.length < 2 && c.kind !== 'audio') return null;
  return (
    <div className="field">
      <label title="Troca o arquivo e mantém posição, keyframes, máscara, cor e efeitos">Arquivo</label>
      <select className="input" value={c.mediaId} onChange={(e) => (c.kind === 'audio' ? replaceSound(c.id, list.find((m) => m.id === e.target.value)!) : run([{ op: 'swapMedia', clipId: c.id, mediaId: e.target.value }], 'Trocar a mídia'))} data-testid="swap-media">
        {list.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      {c.kind === 'audio' && (
        <button className="btn small" title="Escolher outro arquivo do computador, no lugar deste" onClick={() => void pickSound(c)} data-testid="swap-sound-file">
          Trocar…
        </button>
      )}
    </div>
  );
}
