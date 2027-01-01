// Galeria de som. Duas abas trazem sons novos (os prontos e os da internet, SoundLibrary.tsx); as outras são os efeitos de
// som (botão "Efeitos de som" da linha do tempo e da tela Áudio, e "Escolher" em
// Propriedades): três abas (Vozes, Lugares, Distorção). Um clique põe o efeito dentro do pedaço escolhido (com um
// trecho marcado, só nele) ou, sem nada escolhido, num bloco da faixa Efeitos de som que pega todos os sons (ver
// soundTargets), e já toca uns segundos com ele. Arrastar um cartão até a linha do tempo põe onde soltar (fxDrag.ts).
// Embaixo, a força e o Ouvir.

import { type RefObject, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { SOUND_FX, SOUND_FX_GROUPS, type SoundFxGroup, soundFxPreset } from '../core/audio/soundFx';
import { beginFxDrag } from './fxDrag';
import { applySoundFx, commonFx, listenSoundFx, soundFxGallery, soundTargets, soundUnder, stopSample, useFxBusy, useSampleState } from './soundFx';
import { MySounds, ReadySounds, WebSounds } from './SoundLibrary';
import { fmtTime, useSession } from './store';
import './sound-fx.css';

type Tab = SoundFxGroup | 'meus' | 'prontos' | 'internet';
let lastTab: Tab = 'vozes';
const TABS: ({ id: Tab; label: string } | null)[] = [{ id: 'meus', label: 'Meus sons' }, { id: 'prontos', label: 'Sons prontos' }, { id: 'internet', label: 'Da internet' }, null, ...SOUND_FX_GROUPS];

export function SoundFxGallery({ anchor }: { anchor: RefObject<HTMLElement | null> }) {
  const isOpen = useSyncExternalStore(soundFxGallery.subscribe, soundFxGallery.get);
  // Só a galeria do botão que está na tela (a da linha do tempo ou a da tela Áudio).
  if (!isOpen || !anchor.current?.isConnected) return null;
  return <SoundFxPop anchor={anchor} />;
}

function SoundFxPop({ anchor }: { anchor: RefObject<HTMLElement | null> }) {
  const s = useSession();
  const box = useRef<HTMLDivElement>(null);
  const { clips, range, block, lane } = soundTargets(s.view);
  const cur = block ? block.soundFx : commonFx(clips);
  const [tab, setTab] = useState<Tab>(() => soundFxGallery.wanted() ?? soundFxPreset(cur?.preset)?.group ?? lastTab);
  const sounds = tab === 'meus' || tab === 'prontos' || tab === 'internet';
  const [amount, setAmount] = useState<number | null>(null);
  const [pos, setPos] = useState<{ left: number; bottom?: number; top?: number } | null>(null);
  const busy = useFxBusy(s.view, clips, block);
  const sample = useSampleState();
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      const w = box.current?.offsetWidth ?? 600;
      const h = box.current?.offsetHeight ?? 220;
      if (!a) return;
      const left = Math.max(8, Math.min(a.left, window.innerWidth - w - 8));
      // Em cima do botão (linha do tempo); sem lugar em cima (tela Áudio, botão no alto), embaixo dele.
      setPos(a.top - h - 6 >= 8 ? { left, bottom: window.innerHeight - a.top + 6 } : { left, top: a.bottom + 6 });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchor, tab]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (box.current?.contains(t) || anchor.current?.contains(t)) return;
      // Clicar na linha do tempo (escolher outro pedaço, mexer a agulha) não fecha: a galeria segue o escolhido.
      if ((t as HTMLElement).closest?.('.timeline, .audio-main')) return;
      soundFxGallery.set(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        soundFxGallery.set(false);
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      stopSample();
    };
  }, [anchor]);
  // Trocou de pedaço ou de efeito: a força mostrada volta a ser a gravada.
  useEffect(() => setAmount(null), [cur?.preset, cur?.amount, block?.id, clips.map((c) => c.id).join()]);

  const pick = (id: string | null) => {
    const r = applySoundFx(id === null ? null : { preset: id });
    if (r) void listenSoundFx(r.clipId, r.fx);
  };
  const commitAmount = (v: number) => {
    if (!cur || v === cur.amount) return;
    const r = applySoundFx({ amount: v });
    if (r) void listenSoundFx(r.clipId, r.fx);
  };
  const where = block
    ? `No bloco da faixa Efeitos de som: pega todos os sons de ${fmtTime(block.start)} a ${fmtTime(block.start + block.duration)}.`
    : lane
      ? `Por fora: um bloco na faixa Efeitos de som pega todos os sons de ${fmtTime(lane[0])} a ${fmtTime(lane[1])}. Para um pedaço só, escolha ele ou arraste o efeito até ele.`
      : range
        ? `Só no trecho marcado (${fmtTime(range[0])} a ${fmtTime(range[1])}), dentro ${clips.length > 1 ? `dos ${clips.length} pedaços escolhidos` : `do pedaço “${clips[0].name}”`}.`
        : clips.length > 1
          ? `Dentro dos ${clips.length} pedaços escolhidos.`
          : `Dentro do pedaço “${clips[0].name}”.`;
  const listenClip = block ? soundUnder(s.view, block) : clips.length === 1 ? clips[0] : null;
  const listenFx = block ? block.soundFx : (listenClip?.soundFx ?? null);
  const shown = amount ?? cur?.amount ?? 0;
  const d = soundFxPreset(cur?.preset);
  return (
    <div className="title-pop sfx-pop" ref={box} style={pos ? pos : { visibility: 'hidden' }} data-testid="sound-fx-gallery">
      <div className="anim-tabs">
        {TABS.map((g) =>
          g === null ? (
            <i key="gap" className="tab-gap" />
          ) : (
            <button
              key={g.id}
              className={`chip-btn ${tab === g.id ? 'on' : ''}`}
              onClick={() => {
                lastTab = g.id;
                setTab(g.id);
              }}
              data-testid={`sfx-tab-${g.id}`}
            >
              {g.label}
            </button>
          ),
        )}
        {!sounds && (
          <span className="hint sfx-where" title={where} data-testid="sfx-where">
            {where}
          </span>
        )}
      </div>
      {tab === 'meus' ? (
        <MySounds />
      ) : tab === 'prontos' ? (
        <ReadySounds />
      ) : tab === 'internet' ? (
        <WebSounds />
      ) : (
        <>
          <div className="sfx-grid">
            <button
              className={`sfx-tile ${clips.length && cur === undefined ? 'on' : ''}`}
              disabled={!clips.length && !block}
              title={block ? 'Apaga este bloco de efeito.' : 'O som como foi gravado.'}
              onClick={() => pick(null)}
              data-testid="sfx-none"
            >
              <i className="sfx-ico none">∅</i>
              <span>Sem efeito</span>
            </button>
            {SOUND_FX.filter((x) => x.group === tab).map((x) => (
              <button
                key={x.id}
                className={`sfx-tile ${cur?.preset === x.id ? 'on' : ''}`}
                title={`${x.hint}\nArraste para a linha do tempo: em cima de um som, só nele; na faixa Efeitos de som, em todos.`}
                onClick={() => pick(x.id)}
                onPointerDown={(e) => beginFxDrag(e, 'sound', x.id, () => soundFxGallery.set(false))}
                data-testid={`sfx-${x.id}`}
              >
                <i className="sfx-ico">{x.icon}</i>
                <span>{x.label}</span>
              </button>
            ))}
          </div>
          <div className="sfx-foot">
            {d ? (
              <>
                <label className="sfx-amount" title={`Quanto de ${d.label.toLowerCase()} (solte para ouvir)`}>
                  <span>Força</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={shown}
                    onChange={(e) => setAmount(Number(e.currentTarget.value))}
                    onPointerUp={(e) => commitAmount(Number(e.currentTarget.value))}
                    onKeyUp={(e) => commitAmount(Number(e.currentTarget.value))}
                    data-testid="sfx-amount"
                  />
                  <b>{shown}%</b>
                </label>
                <span className="hint sfx-desc">{d.hint}</span>
              </>
            ) : (
              <span className="hint sfx-desc">{cur === null ? 'Os pedaços escolhidos têm efeitos diferentes.' : 'Clique num efeito para pôr e ouvir.'}</span>
            )}
            <span style={{ flex: 1 }} />
            {busy > 0 && (
              <span className="hint sfx-busy" title="Enquanto isso, a prévia toca o som original; a exportação espera ficar pronto." data-testid="sfx-busy">
                Preparando o efeito…
              </span>
            )}
            <button
              className="btn small"
              disabled={!listenClip}
              title="Toca uns segundos do pedaço com o efeito (a partir da agulha, se ela está nele)"
              onClick={() => (sample === 'idle' ? listenClip && void listenSoundFx(listenClip.id, listenFx) : stopSample())}
              data-testid="sfx-listen"
            >
              {sample === 'loading' ? 'Preparando…' : sample === 'playing' ? '■ Parar' : '▶ Ouvir'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
