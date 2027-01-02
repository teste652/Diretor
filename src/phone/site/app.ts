// O Diretor no celular: ver os projetos, andar pelo vídeo leve na linha do tempo e marcar o que mudar. A edição é no notebook.
// Feito para um celular simples: nenhuma biblioteca, e a tela só muda o pedaço que mudou (o vídeo tocando não é refeito).
import { PHONE_CELL, phoneClock, PHONE_EFFECTS, PHONE_FILE, PHONE_FORMATS, PHONE_MAX_CUTS, PHONE_MAX_FILES, PHONE_MAX_GENERAL, PHONE_MAX_MARKS, PHONE_MAX_MATERIAL, PHONE_MAX_NAME, PHONE_MAX_TEXT, PHONE_NEW, PHONE_OFFLINE_MS, PHONE_PART, PHONE_SIDE, type PhoneCover, type PhoneJob, type PhoneMark, type PhoneProject, type PhoneRequest, phoneStripEvery, phoneTall, type PhoneView } from '../../shared/phone';

// ---------- a tela, sem biblioteca ----------
type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k in el && k !== 'list') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}
const root = document.getElementById('app')!;
const toastEl = document.getElementById('toast')!;
let toastTimer = 0;
function toast(text: string): void {
  toastEl.textContent = text;
  toastEl.className = 'on';
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toastEl.className = ''), 4000);
}

const COLORS = ['#6fdc8c', '#6db7ff', '#ffd75e', '#c79bff', '#ff9ed2', '#62dfe0'];
const color = (n: number) => COLORS[(n - 1) % COLORS.length];
const badge = (n: number) => {
  const b = h('span', { class: 'n' }, String(n));
  b.style.background = color(n);
  return b;
};

// ---------- o que fica guardado no celular ----------
interface Draft {
  version: number | null;
  marks: PhoneMark[];
  general: string;
  style: string;
  /** As marcações já foram para o Claude de fora, neste pedido. */
  talked?: string;
}
const read = <T,>(key: string, none: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? none;
  } catch {
    return none;
  }
};
const write = (key: string, v: unknown): void => {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* sem espaço: vale até fechar */
  }
};
const draftOf = (p: PhoneProject): Draft => read(`pedido:${p.id}`, { version: p.version, marks: [], general: '', style: '' });
const size = (d: Draft) => d.marks.length + (d.general || d.style ? 1 : 0);
const saveDraft = (p: PhoneProject, d: Draft) => write(`pedido:${p.id}`, size(d) ? { ...d, version: d.version ?? p.version } : null);

// ---------- a caixa ----------
let view: PhoneView | null = read<PhoneView | null>('estado', null);
/** Nesta abertura o estado já veio da internet (o guardado pode estar velho). */
let fresh = false;
let login = false;
let offline = false;
let timer = 0;

async function call(path: string, body?: unknown): Promise<Response> {
  return fetch(path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

async function refresh(): Promise<void> {
  clearTimeout(timer);
  try {
    const r = await call('/api/state');
    offline = false;
    login = r.status === 401;
    if (r.ok) {
      view = (await r.json()) as PhoneView;
      fresh = true;
      write('estado', view);
    }
  } catch {
    offline = true;
  }
  draw();
  const busy = !!view?.projects.some((p) => p.job || p.side?.length) || !!view?.inbox.length || !!view?.creating;
  // Quem acompanha uma edição vê cada etapa logo.
  const watching = !!open && !!view?.projects.find((p) => p.id === open!.id)?.job;
  if (!document.hidden) timer = window.setTimeout(() => void refresh(), watching ? 4000 : busy ? 7000 : 20_000);
}

const pcOn = (): boolean => fresh && !offline && !!view && view.now - view.at < PHONE_OFFLINE_MS;

const newId = (): string => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
/** Devolve o número do pedido (null: não foi). */
async function send(r: Omit<PhoneRequest, 'at' | 'id'>, id = newId()): Promise<string | null> {
  for (let i = 0; i < 2; i++) {
    try {
      const res = await call('/api/requests', { ...r, id });
      if (res.ok) {
        // Aparece na hora, sem esperar a próxima consulta.
        view?.inbox.push({ id, project: r.project, kind: r.kind, at: view.now });
        void refresh();
        return id;
      }
      if (res.status === 401) {
        login = true;
        draw();
        return null;
      }
      toast(res.status === 429 ? 'Há pedidos demais esperando. Espere o notebook terminar alguns.' : 'O pedido não foi aceito. Tente de novo.');
      return null;
    } catch {
      /* tenta mais uma vez */
    }
  }
  toast(r.kind === 'edit' || r.kind === 'talk' ? 'Sem internet. O pedido ficou guardado no celular: toque de novo quando ela voltar.' : 'Sem internet. Toque de novo quando ela voltar.');
  return null;
}

// ---------- as telas ----------
/** #p/<projeto>: o vídeo e as marcações; #c/<projeto>: a capa. */
const route = (): { id: string; cover: boolean } | null => {
  const m = /^#([pc])\/([\w-]+)$/.exec(location.hash);
  return m && { id: m[2], cover: m[1] === 'c' };
};
/** O pedido que está na vez deste projeto: o do notebook, ou o que ainda está na caixa. */
function jobOf(p: PhoneProject): PhoneJob | null {
  if (p.job) return p.job;
  const w = view?.inbox.find((x) => x.project === p.id && x.kind !== 'talk' && !PHONE_SIDE.includes(x.kind));
  return w ? { id: w.id, project: p.id, kind: w.kind, at: w.at, step: 'waiting', marks: 0 } : null;
}
/** As capas e o vídeo em alta qualidade que ainda estão sendo feitos. */
function sideOf(p: PhoneProject): PhoneJob[] {
  const on = p.side ?? [];
  const sent = (view?.inbox ?? []).filter((x) => x.project === p.id && PHONE_SIDE.includes(x.kind) && !on.some((j) => j.id === x.id));
  return [...on, ...sent.map((x): PhoneJob => ({ id: x.id, project: p.id, kind: x.kind, at: x.at, step: 'waiting', marks: 0 }))];
}
function sideText(j: PhoneJob): string {
  const pct = j.percent ? ` · ${j.percent}%` : '';
  if (j.step === 'waiting') return pcOn() ? 'Na fila do notebook' : 'O notebook está desligado e faz quando voltar';
  if (j.step === 'sending') return `Mandando para cá${pct}`;
  if (j.step === 'editing') return 'A IA está escolhendo as capas';
  return j.kind === 'final' ? `Gerando em alta qualidade${pct}` : j.kind === 'covers' ? `Procurando os melhores quadros${pct}` : 'Fazendo a capa';
}
/** Deu errado, ou veio com um recado: aparece até a pessoa fechar. */
function sideNote(p: PhoneProject, kinds: PhoneRequest['kind'][]): Node | null {
  const j = p.sideLast;
  if (!j || !kinds.includes(j.kind) || read(`visto-lado:${p.id}`, '') === j.id) return null;
  const close = () => {
    write(`visto-lado:${p.id}`, j.id);
    draw();
  };
  return h('div', { class: 'note row', 'data-testid': 'phone-side-note' }, h('span', { class: j.step === 'failed' ? 'bad' : '' }, j.note ?? 'Não deu certo.'), h('button', { class: 'btn small', type: 'button', onclick: close }, 'Entendi'));
}

function jobText(j: PhoneJob): string {
  if (j.step === 'waiting') return !pcOn() ? 'Enviado. O notebook está desligado e faz quando voltar' : view?.alone || j.kind === 'video' || j.kind === 'create' ? 'Na fila do notebook' : 'Esperando: ligue “Editar sozinho” no Diretor';
  if (j.step === 'limit') return 'O uso do Claude acabou. O notebook tenta de novo sozinho';
  const pct = j.percent ? ` · ${j.percent}%` : '';
  if (j.kind === 'create') return j.step === 'rendering' ? `Baixando o link${pct}` : `Criando o projeto${pct}`;
  if (j.step === 'opening') return 'Abrindo o projeto';
  if (j.step === 'editing') return j.kind === 'quick' ? 'Cortando' : 'A IA está editando';
  if (j.step === 'rendering') return `Gerando o vídeo${j.percent ? ` · ${j.percent}%` : ''}`;
  return 'Mandando o vídeo para cá';
}

function status(): HTMLElement {
  const on = pcOn();
  return h('span', { class: `pc ${on ? 'on' : ''}` }, h('i'), offline ? 'Sem internet' : !fresh ? 'Conectando' : on ? 'Notebook ligado' : 'Notebook desligado');
}

function loginScreen(): void {
  root.replaceChildren(
    h(
      'main',
      { class: 'login' },
      h('img', { src: '/icon.png', alt: '', width: 72, height: 72 }),
      h('h1', {}, 'Ligue este celular'),
      h('p', {}, 'No notebook, abra o Diretor, vá na tela Projetos e clique em Celular. Depois aponte a câmera daqui para o QR code.'),
    ),
  );
}

function listScreen(): void {
  const items = (view?.projects ?? []).map((p) => {
    const j = jobOf(p);
    const d = size(draftOf(p));
    const line = j
      ? h('span', { class: 's work' }, jobText(j))
      : d
        ? h('span', { class: 's warn' }, d === 1 ? '1 pedido não enviado' : `${d} pedidos não enviados`)
        : p.last?.step === 'failed' && !seen(p.last)
          ? h('span', { class: 's bad' }, 'O último pedido não deu certo')
          : !p.duration
            ? h('span', { class: 's' }, 'Projeto vazio')
            : p.version && !needVideo(p)
            ? h('span', { class: 's ok' }, p.changed ? 'Mudou no notebook' : 'Pronto para ver')
            : h('span', { class: 's' }, 'Ainda sem vídeo aqui');
    return h(
      'a',
      { class: 'card', href: `#p/${p.id}`, 'data-testid': 'phone-project' },
      p.thumb ? h('img', { src: `/api/thumb/${p.id}.jpg?v=${p.thumb}`, alt: '', loading: 'lazy' }) : h('span', { class: 'nothumb' }),
      h('span', { class: 'info' }, h('b', {}, p.name), h('small', {}, `${phoneClock(p.duration)}`), line),
    );
  });
  const making = [...(view?.creating ?? []), ...(view?.inbox ?? []).filter((x) => x.kind === 'create' && !view?.creating?.some((j) => j.id === x.id)).map((x): PhoneJob => ({ ...x, step: 'waiting', marks: 0 }))];
  const failed = view?.createFailed && !seen(view.createFailed) ? view.createFailed : null;
  const coming = making.map((j) => h('div', { class: 'card', 'data-testid': 'phone-creating' }, h('span', { class: 'nothumb' }), h('span', { class: 'info' }, h('b', {}, j.name ?? (sentNames.get(j.id) || 'Projeto novo')), h('span', { class: 's work' }, jobText(j)))));
  if (failed) {
    const close = () => {
      write(`visto:${PHONE_NEW}`, failed.id);
      draw();
    };
    coming.push(h('div', { class: 'card' }, h('span', { class: 'info' }, h('b', {}, `${failed.name ?? 'O projeto'} não foi criado`), h('span', { class: 's bad' }, failed.note ?? 'Tente de novo.'), h('button', { class: 'btn small', type: 'button', onclick: close }, 'Entendi'))));
  }
  root.replaceChildren(
    h('header', {}, h('h1', {}, 'Projetos'), status()),
    h('div', { class: 'bottom' }, h('a', { class: 'btn pri', href: '#novo', 'data-testid': 'phone-new' }, 'Novo projeto')),
    h('main', { class: 'list' }, ...coming, ...items, !items.length && h('p', { class: 'empty' }, fresh ? 'Nenhum projeto ainda. Eles aparecem aqui assim que o Diretor do notebook mandar.' : 'Carregando…')),
  );
}

const seen = (j: PhoneJob): boolean => read(`visto:${j.project}`, '') === j.id;

/** A tela de um projeto aberta agora: o vídeo fica, só os pedaços de baixo são refeitos. */
let open: { id: string; cover: boolean; src: string; play: Player | null; below: HTMLElement; tools: HTMLElement; side: HTMLElement; title: HTMLElement; cutting?: 'cut' | 'fx' } | null = null;
/** O vídeo da tela e a linha do tempo dele. */
interface Player {
  video: HTMLVideoElement;
  stage: HTMLElement;
  bar: HTMLElement;
  /** O instante embaixo da agulha (o vídeo pode ainda estar chegando nele). */
  now(): number;
  seek(t: number): void;
}

const versionOf = (p: PhoneProject) => p.versions.find((v) => v.n === p.version);
const needVideo = (p: PhoneProject): boolean => !versionOf(p)?.video;
/** Um vídeo que ganhou a tira depois foi refeito para arrastar melhor: outro endereço, para não valer o guardado. */
const srcOf = (p: PhoneProject): string => (p.version && !needVideo(p) ? `/api/video/${p.id}/${p.version}.mp4${versionOf(p)?.strip ? '?tira' : ''}` : '');

function projectScreen(p: PhoneProject): void {
  root.classList.add('edit');
  const src = srcOf(p);
  if (!open || open.cover || open.id !== p.id || open.src !== src || !root.contains(open.below)) {
    const title = h('h1', {}, p.name);
    const side = h('button', { class: 'vers', type: 'button', onclick: () => versionsSheet(p.id) });
    const below = h('section', { class: 'below' });
    const tools = h('nav', { class: 'tools' });
    const play = src ? player(src, p, 0.1) : null;
    const stage = play?.stage ?? h('div', { class: 'stage novideo' }, p.thumb ? h('img', { src: `/api/thumb/${p.id}.jpg?v=${p.thumb}`, alt: '' }) : null);
    open = { id: p.id, cover: false, src, play, below, tools, side, title, cutting: open?.id === p.id ? open.cutting : undefined };
    root.replaceChildren(h('header', {}, h('button', { class: 'back', type: 'button', 'aria-label': 'Voltar', onclick: () => (location.hash = '') }, '‹'), title, side), stage, ...(play ? [play.bar] : []), below, tools);
  }
  open.title.textContent = p.name;
  open.side.textContent = 'Versões';
  open.side.hidden = !p.version;
  drawBelow(p);
}

/** O vídeo que está no celular agora, pronto para tocar, ou chegando. */
let held: { src: string; url?: string; stop: AbortController; done: Promise<string>; on: (part: number) => void } | null = null;
const KEPT = 'videos';
const KEEP_VIDEOS = 5;

/**
 * O vídeo inteiro no celular antes de tocar: nada trava no meio por causa da internet, e abrir de novo não baixa outra vez.
 * Uma queda no meio continua de onde parou.
 */
function whole(src: string, on: (part: number) => void): Promise<string> {
  if (held?.src === src) {
    held.on = on;
    return held.done;
  }
  held?.stop.abort();
  const old = held?.url;
  if (old) setTimeout(() => URL.revokeObjectURL(old), 1000);
  const stop = new AbortController();
  const me = { src, stop, on } as NonNullable<typeof held>;
  held = me;
  me.done = (async () => {
    const kept = await caches?.open(KEPT).catch(() => null);
    const hit = await kept?.match(src);
    let blob = hit && (await hit.blob());
    if (!blob) {
      const parts: BlobPart[] = [];
      let got = 0;
      let total = 0;
      for (let fails = 0; !total || got < total; ) {
        try {
          const r = await fetch(src, { signal: stop.signal, ...(got ? { headers: { range: `bytes=${got}-` } } : {}) });
          if (!r.ok || !r.body) throw new Error(String(r.status));
          total ||= Number(r.headers.get('content-length'));
          const reader = r.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            parts.push(value);
            got += value.length;
            fails = 0;
            me.on(total ? got / total : 0);
          }
          if (!total) break;
        } catch (e) {
          if (stop.signal.aborted || ++fails > 4) throw e;
          await new Promise((ok) => setTimeout(ok, 1500 * fails));
        }
      }
      blob = new Blob(parts, { type: 'video/mp4' });
      try {
        await kept?.put(src, new Response(blob));
        for (const k of (await kept?.keys())?.slice(0, -KEEP_VIDEOS) ?? []) await kept!.delete(k);
      } catch {
        /* celular sem espaço: vale até fechar */
      }
    }
    return (me.url = URL.createObjectURL(blob));
  })();
  me.done.catch(() => held === me && (held = null));
  return me.done;
}

/** Onde o vídeo estava, para a outra tela do mesmo projeto. */
let place: { id: string; src: string; at: number } | null = null;

/** `step`: quanto andam as setinhas do lado do relógio. */
function player(src: string, p: PhoneProject, step: number): Player {
  const video = h('video', { playsInline: true, preload: 'auto', poster: p.thumb ? `/api/thumb/${p.id}.jpg?v=${p.thumb}` : '', 'data-testid': 'phone-video' });
  const load = h('button', { class: 'load', type: 'button' });
  const stage = h('div', { class: 'stage loading' }, video, load);
  const bring = () => {
    load.disabled = true;
    load.textContent = 'Baixando o vídeo';
    whole(src, (part) => (load.textContent = `Baixando o vídeo · ${Math.round(part * 100)}%`)).then(
      (url) => {
        if (!root.contains(video) && open?.play?.video !== video) return;
        video.src = url;
        stage.classList.remove('loading');
      },
      () => {
        load.disabled = false;
        load.textContent = 'O vídeo não baixou. Toque para tentar de novo.';
      },
    );
  };
  load.addEventListener('click', bring);
  // Depois que esta tela está montada: o que já está no celular chega na hora.
  queueMicrotask(bring);

  const length = () => (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : p.duration || 1);
  const strip = versionOf(p)?.strip;
  const cells = h('div', { class: `cells${strip ? '' : ' plain'}` });
  const film = h('div', { class: 'film' }, cells, h('div', { class: 'cuts' }), h('div', { class: 'pins' }));
  // A rolagem é a do próprio navegador: corre lisa com o dedo, mesmo num celular simples.
  const roll = h('div', { class: 'roll', 'data-testid': 'phone-roll' }, h('i'), film, h('i'));
  /** Pontos da tela por segundo de vídeo. */
  let px = 1;
  const layout = () => {
    const every = strip ?? phoneStripEvery(length());
    px = PHONE_CELL.width / every;
    film.style.width = `${length() * px}px`;
    if (!strip) return void (cells.style.backgroundSize = `${PHONE_CELL.width}px 100%`);
    const tall = PHONE_CELL.height + PHONE_CELL.wave;
    const wide = PHONE_CELL.width * PHONE_CELL.cols;
    cells.replaceChildren(
      ...Array.from({ length: Math.ceil(length() / every / PHONE_CELL.cols) }, (_, row) => {
        const i = h('i');
        i.style.left = `${row * wide}px`;
        i.style.width = `${wide}px`;
        i.style.backgroundImage = `url(/api/strip/${p.id}/${p.version}.jpg)`;
        i.style.backgroundSize = `${wide}px auto`;
        i.style.backgroundPosition = `0 ${-row * tall}px`;
        return i;
      }),
    );
  };

  /** Para onde o dedo já foi e o vídeo ainda não: uma busca por vez, sempre a mais nova. */
  let want: number | null = null;
  const now = () => want ?? video.currentTime;
  const flush = () => {
    if (want === null || !video.readyState || video.seeking) return;
    const t = want;
    want = null;
    video.currentTime = t;
  };
  /** Onde este código deixou a linha do tempo: uma posição diferente desta é o dedo. */
  let put = 0;
  let byHand = 0;
  const follow = () => {
    const x = now() * px;
    if (Math.abs(roll.scrollLeft - x) >= 0.5) roll.scrollLeft = x;
    put = roll.scrollLeft;
  };
  const clock = h('b');
  const total = h('small');
  const say = (el: Element, text: string) => {
    if (el.textContent !== text) el.textContent = text;
  };
  const tell = () => {
    const at = now();
    if (video.readyState) place = { id: p.id, src, at };
    say(clock, fine(at));
    say(total, phoneClock(length()));
    const mark = document.querySelector<HTMLElement>('[data-mark-here]');
    if (mark) say(mark, `${mark.dataset.markHere} · ${phoneClock(at)}`);
  };
  const seek = (t: number) => {
    video.pause();
    want = Math.max(0, Math.min(length(), t));
    byHand = 0;
    follow();
    flush();
    tell();
  };
  roll.addEventListener(
    'scroll',
    () => {
      if (Math.abs(roll.scrollLeft - put) < 1) return;
      if (!video.paused) video.pause();
      put = roll.scrollLeft;
      byHand = performance.now();
      // O último quadro, e não o fim: no fim alguns celulares apagam a imagem.
      want = Math.max(0, Math.min(length() - 0.02, put / px));
      flush();
      tell();
    },
    { passive: true },
  );
  // Encostar o dedo já para o vídeo, como nos editores de celular.
  roll.addEventListener('pointerdown', () => video.pause());
  const run = () => {
    if (video.paused) return;
    const at = video.currentTime;
    // Cortando: o vídeo toca já sem os pedaços que vão sair.
    const out = open?.cutting && open.play?.video === video && quickOf(p).cuts.find(([a, b]) => at >= a - 0.05 && at < b - 0.05);
    if (out && !video.seeking) {
      if (out[1] >= length() - 0.1) video.pause();
      else video.currentTime = out[1];
    }
    follow();
    tell();
    requestAnimationFrame(run);
  };
  const toggle = () => {
    if (!video.src) return;
    if (!video.paused) return video.pause();
    if (now() >= length() - 0.05) want = 0;
    flush();
    video.play().catch(() => toast('O vídeo não abriu. Confira a internet.'));
  };
  stage.addEventListener('click', toggle);
  const play = h('button', { class: 'play', type: 'button', 'aria-label': 'Tocar ou pausar', 'data-testid': 'phone-play', onclick: toggle });
  const nudge = (d: number, label: string, text: string, testid: string) => h('button', { class: 'step', type: 'button', 'aria-label': label, 'data-testid': testid, onclick: () => seek(now() + d) }, text);
  const bar = h(
    'div',
    { class: 'bar' },
    h('div', { class: 'ctl' }, play, h('div', { class: 'clock' }, clock, total), h('div', { class: 'steps' }, nudge(-step, 'Um pouco antes', '‹', 'phone-cut-less'), nudge(step, 'Um pouco depois', '›', 'phone-cut-plus'))),
    h('div', { class: 'time' }, roll, h('i', { class: 'needle' })),
  );
  const settle = () => {
    layout();
    follow();
    flush();
    tell();
  };
  for (const e of ['loadedmetadata', 'durationchange']) video.addEventListener(e, settle);
  // A busca veio de outro lugar: a linha do tempo vai junto. Com o dedo nela, quem manda é o dedo.
  video.addEventListener('seeking', () => {
    if (want === null && performance.now() - byHand > 400) follow();
    tell();
  });
  video.addEventListener('seeked', () => {
    flush();
    tell();
  });
  for (const e of ['play', 'pause', 'ended']) video.addEventListener(e, () => bar.classList.toggle('playing', !video.paused));
  video.addEventListener('play', () => requestAnimationFrame(run));
  // Da tela do vídeo para a da capa (e de volta), continua no mesmo ponto.
  if (place?.id === p.id && place.src === src) want = place.at;
  layout();
  tell();
  // Só rola depois de estar na tela.
  requestAnimationFrame(follow);
  return { video, stage, bar, now, seek };
}

// ---------- cortar e efeitos ----------
/** O que vai sair do vídeo e o efeito, até a pessoa aplicar. Vale só para a versão em que foi feito. */
interface Quick {
  version: number;
  cuts: [number, number][];
  /** Onde começa o pedaço que ainda não tem fim. */
  from?: number;
  fx?: { id: string; from?: number; to?: number };
}
const quickOf = (p: PhoneProject): Quick => {
  const q = read<Quick | null>(`corte:${p.id}`, null);
  return q && q.version === p.version ? q : { version: p.version!, cuts: [] };
};
const fine = (t: number): string => `${phoneClock(t)},${Math.floor((t % 1) * 10)}`;
const lengthOf = (p: PhoneProject): number => Math.max(p.duration, Number.isFinite(open?.play?.video.duration) ? open!.play!.video.duration : 0);
/** Junta os que se encostam, na ordem do vídeo. */
const joined = (cuts: [number, number][]): [number, number][] => {
  const out: [number, number][] = [];
  for (const [a, b] of [...cuts].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && a <= last[1] + 0.1) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
};

/** Os pedaços que saem, em vermelho na linha do tempo. */
function drawCuts(p: PhoneProject, q: Quick | null): void {
  const el = open?.play?.bar.querySelector('.cuts');
  if (!el) return;
  const total = lengthOf(p) || 1;
  el.replaceChildren(
    ...(q?.cuts ?? []).map(([a, b]) => {
      const i = h('i');
      i.style.left = `${(a / total) * 100}%`;
      i.style.width = `${((b - a) / total) * 100}%`;
      return i;
    }),
  );
}

function quickPanel(p: PhoneProject, q: Quick): void {
  const el = open!.below;
  const save = (next: Quick) => {
    write(`corte:${p.id}`, next);
    draw();
  };
  const here = (then: (at: number) => void) => () => {
    const v = open?.play;
    if (!v?.video.readyState) return toast('Espere o vídeo terminar de baixar.');
    v.video.pause();
    then(Math.round(v.now() * 1000) / 1000);
  };
  const cut = (a: number, b: number) => {
    const cuts = joined([...q.cuts, [a, b]]);
    if (b - a < 0.1) return toast('O pedaço ficou curto demais. Ande um pouco no vídeo.');
    if (lengthOf(p) - cuts.reduce((t, c) => t + c[1] - c[0], 0) < 0.5) return toast('Assim não sobraria vídeo.');
    if (cuts.length > PHONE_MAX_CUTS) return toast(`São até ${PHONE_MAX_CUTS} cortes por vez.`);
    save({ ...q, cuts, from: undefined });
  };
  const btn = (label: Child[], onclick: () => void, testid: string, cls = 'btn') => h('button', { class: cls, type: 'button', 'data-testid': testid, onclick }, ...label);
  const gone = q.cuts.reduce((t, [a, b]) => t + b - a, 0);
  const close = () => {
    write(`corte:${p.id}`, null);
    open!.cutting = undefined;
    draw();
  };
  const apply = async (e: Event) => {
    const b = e.currentTarget as HTMLButtonElement;
    b.disabled = true;
    if (await send({ project: p.id, kind: 'quick', version: q.version, cuts: q.cuts, fx: q.fx })) return close();
    b.disabled = false;
  };
  const tab = (to: 'cut' | 'fx', label: string) =>
    h('button', { class: `chip${open!.cutting === to ? ' on' : ''}`, type: 'button', 'data-testid': `phone-tab-${to}`, onclick: () => ((open!.cutting = to), draw()) }, label);
  const fx = PHONE_EFFECTS.find((e) => e.id === q.fx?.id);
  const tabs = h('div', { class: 'chips' }, tab('cut', `Cortar${q.cuts.length ? ` · ${q.cuts.length}` : ''}`), tab('fx', `Efeitos${fx ? ' · 1' : ''}`));
  const foot = h('div', { class: 'foot' }, btn(['Cancelar'], close, 'phone-cut-cancel'), q.cuts.length || q.fx ? btn(['Aplicar'], () => undefined, 'phone-cut-go', 'btn pri') : '');
  if (open!.cutting === 'cut')
    el.replaceChildren(
      tabs,
      h('div', { class: 'foot-row' }, btn(['Tirar antes daqui'], here((at) => cut(0, at)), 'phone-cut-before'), btn(['Tirar depois daqui'], here((at) => cut(at, lengthOf(p))), 'phone-cut-after')),
      q.from === undefined
        ? btn(['Tirar um pedaço: começa aqui'], here((from) => save({ ...q, from })), 'phone-cut-from')
        : h('div', { class: 'foot-row' }, btn(['Desistir'], () => save({ ...q, from: undefined }), 'phone-cut-no', 'btn small'), btn([`De ${fine(q.from)} até aqui`], here((at) => cut(Math.min(q.from!, at), Math.max(q.from!, at))), 'phone-cut-to', 'btn pri wide')),
      ...q.cuts.map((c) => h('div', { class: 'file', 'data-testid': 'phone-cut-row' }, h('span', {}, `Sai de ${fine(c[0])} a ${fine(c[1])}`), h('button', { type: 'button', 'aria-label': 'Desfazer este corte', onclick: () => save({ ...q, cuts: q.cuts.filter((x) => x !== c) }) }, '×'))),
      q.cuts.length ? h('p', { class: 'hint' }, `Ficam ${fine(lengthOf(p) - gone)}. Toque o vídeo para ver como fica.`) : '',
      foot,
    );
  else
    el.replaceChildren(
      tabs,
      h('div', { class: 'chips' }, ...PHONE_EFFECTS.map((e) => h('button', { class: `chip${q.fx?.id === e.id ? ' on' : ''}`, type: 'button', 'data-testid': `phone-fx-${e.id}`, onclick: () => save({ ...q, fx: q.fx?.id === e.id ? undefined : { id: e.id } }) }, e.label))),
      q.fx && q.fx.id !== 'zoom'
        ? h(
            'div',
            { class: 'chips' },
            h('button', { class: `chip${q.fx.to === undefined ? ' on' : ''}`, type: 'button', onclick: () => save({ ...q, fx: { id: q.fx!.id } }) }, 'No vídeo todo'),
            h('button', { class: `chip${q.fx.to === undefined ? '' : ' on'}`, type: 'button', 'data-testid': 'phone-fx-here', onclick: here((from) => save({ ...q, fx: { id: q.fx!.id, from, to: from + 2 } })) }, q.fx.from === undefined ? 'Só 2 s daqui' : `Só 2 s, de ${fine(q.fx.from)}`),
          )
        : '',
      foot,
    );
  el.querySelector('[data-testid=phone-cut-go]')?.addEventListener('click', (e) => void apply(e));
}

/** As marcações em cima da linha do tempo, cada uma no segundo dela. */
function drawPins(p: PhoneProject, marks: PhoneMark[]): void {
  const pins = open?.play?.bar.querySelector('.pins');
  if (!pins) return;
  const total = lengthOf(p) || 1;
  pins.replaceChildren(
    ...marks.map((m) => {
      const b = h('button', { class: 'pin', type: 'button', 'aria-label': `Marcação ${m.n}`, onclick: () => open?.play?.seek(m.at) }, String(m.n));
      b.style.left = `${Math.min(100, (m.at / total) * 100)}%`;
      b.style.setProperty('--c', color(m.n));
      return b;
    }),
  );
}

const ICONS = {
  mark: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><path d="M12 6.8v5.4M9.3 9.5h5.4"/>',
  cut: '<circle cx="6" cy="6.5" r="2.8"/><circle cx="6" cy="17.5" r="2.8"/><path d="M8.3 8.2 20 17M8.3 15.8 20 7"/>',
  fx: '<path d="M11 4l1.9 5.1L18 11l-5.1 1.9L11 18l-1.9-5.1L4 11l5.1-1.9z"/><path d="M18.5 15.5v5M16 18h5"/>',
  ask: '<path d="M5 4.5h14a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-7L7.5 20v-3.5H5A1.5 1.5 0 0 1 3.5 15V6A1.5 1.5 0 0 1 5 4.5z"/><path d="M8 9h8M8 12.5h5"/>',
  cover: '<rect x="4" y="4" width="16" height="16" rx="2.5"/><circle cx="9" cy="9.5" r="1.6"/><path d="M4.5 17l5-4.5 3.5 3 2.5-2 4 3.5"/>',
  save: '<path d="M12 4v11M7.5 11l4.5 4.5L16.5 11M5 20h14"/>',
};
/** Um botão da fileira de baixo: o desenho e o nome. */
function tool(icon: keyof typeof ICONS, label: string, props: Record<string, unknown>): HTMLElement {
  const i = h('i');
  i.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[icon]}</svg>`;
  return props.href ? h('a', props, i, label) : h('button', { type: 'button', ...props }, i, label);
}

function drawBelow(p: PhoneProject): void {
  if (!open) return;
  const j = jobOf(p);
  const d = draftNow(p);
  const el = open.below;
  const last = p.last;
  const result = !j && last && !seen(last) ? last : null;
  // Com um pedido andando, o vídeo daqui vai mudar: marcar nele apontaria para o lugar errado do novo.
  const marking = !j && !result && !!open.play;
  const q = marking && open.cutting ? quickOf(p) : null;
  drawPins(p, marking && !q ? d.marks : []);
  drawCuts(p, q);
  const mark = tool('mark', 'Marcar', { class: 'pri', 'data-testid': 'phone-mark', onclick: () => markSheet(p.id, null) });
  const general = { 'data-testid': 'phone-general', onclick: () => generalSheet(p.id) };
  const cut = (to: 'cut' | 'fx') => () => {
    if (p.changed) return toast('O projeto mudou no notebook. Toque em Atualizar antes de cortar.');
    open!.cutting = to;
    draw();
  };
  const save = open.play && !j ? outTools(p) : [];
  root.classList.toggle('cutting', !!q);
  open.tools.replaceChildren(...(q ? [] : marking ? [mark, tool('cut', 'Cortar', { 'data-testid': 'phone-cut', onclick: cut('cut') }), tool('fx', 'Efeitos', { 'data-testid': 'phone-fx', onclick: cut('fx') }), tool('ask', 'Pedido', general), ...save] : save));
  if (j) return el.replaceChildren(workPanel(j), ...(size(d) ? [h('p', { class: 'hint' }, 'O que você escreveu continua guardado no celular.')] : []));
  if (result) {
    const [box, foot] = resultPanel(p, result);
    return el.replaceChildren(...[box, sideNote(p, ['final']), foot].filter((c): c is Node => !!c));
  }
  if (q) return quickPanel(p, q);
  const out: Child[] = [];
  if (!p.duration) out.push(h('div', { class: 'note' }, h('b', {}, 'Este projeto está vazio'), h('span', {}, 'Conte em “Pedido geral” o vídeo que você quer, e a IA monta.')));
  else if (!open.play)
    out.push(h('div', { class: 'note' }, h('b', {}, 'Este projeto ainda não tem vídeo no celular'), h('span', {}, 'O notebook gera um leve, de como ele está agora.')), h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-make-video', onclick: () => void send({ project: p.id, kind: 'video' }) }, 'Gerar o vídeo'));
  else {
    if (p.changed)
      out.push(h('div', { class: 'note row' }, h('span', {}, 'O projeto mudou no notebook depois deste vídeo.'), h('button', { class: 'btn small', type: 'button', onclick: () => void send({ project: p.id, kind: 'video' }) }, 'Atualizar')));
    out.push(sideNote(p, ['final']));
    if (!size(d)) out.push(h('p', { class: 'hint' }, 'Arraste a linha do tempo até o ponto e toque em Marcar. Serve também para música: diga qual, ou cole o link, e ela começa ali.'));
  }
  if (open.play && p.trail) out.push(h('p', { class: 'hint' }, 'O rastro ao andar só aparece no vídeo final.'));
  if (d.marks.length && d.version && p.version && d.version !== p.version) out.push(h('p', { class: 'hint' }, `Estas marcações foram feitas na versão ${d.version}.`));
  for (const m of d.marks)
    out.push(h('button', { class: 'mark', type: 'button', 'data-testid': 'phone-mark-row', onclick: () => markSheet(p.id, m) }, badge(m.n), h('span', {}, m.text || h('em', {}, 'Sem texto: explique por áudio'), h('small', {}, phoneClock(m.at)))));
  if (d.general || d.style) out.push(h('button', { class: 'mark', type: 'button', onclick: () => generalSheet(p.id) }, h('span', { class: 'n all' }, '★'), h('span', {}, d.general || 'Só o estilo', h('small', {}, d.style ? `No vídeo todo · estilo ${d.style}` : 'No vídeo todo'))));
  const n = size(d);
  if (d.talked) {
    out.push(
      h('p', { class: 'hint', 'data-testid': 'phone-talked' }, 'O Claude já recebeu as marcações. Cole no chat dele e explique cada número por áudio.'),
      h('div', { class: 'foot' }, h('button', { class: 'btn', type: 'button', 'data-testid': 'phone-clear', onclick: () => (write(`pedido:${p.id}`, null), draw()) }, 'Limpar'), h('button', { class: 'btn pri', type: 'button', onclick: () => void copy(talkText(p, d)).then(copied) }, 'Copiar de novo')),
    );
    return el.replaceChildren(...out.filter((c): c is Node => !!c));
  }
  if (d.marks.length) out.push(h('p', { class: 'hint' }, 'Enviar: o Diretor faz pelo que está escrito. Falar com o Claude: você explica por áudio no chat dele.'));
  // Sem vídeo não há a fileira de baixo: o pedido geral fica aqui.
  if (n || !open.play)
    out.push(
      h(
        'div',
        { class: 'foot' },
        !open.play && h('button', { class: 'btn', type: 'button', ...general }, 'Pedido geral'),
        n > 0 && h('button', { class: `btn${d.marks.length ? '' : ' pri'}`, type: 'button', 'data-testid': 'phone-send', onclick: (e: Event) => void submit(p, e.currentTarget as HTMLButtonElement) }, d.marks.length ? 'Enviar' : 'Enviar pedido'),
        d.marks.length > 0 && h('button', { class: 'btn pri wide', type: 'button', 'data-testid': 'phone-talk', onclick: (e: Event) => void talk(p, e.currentTarget as HTMLButtonElement) }, 'Falar com o Claude'),
      ),
    );
  el.replaceChildren(...out.filter((c): c is Node => !!c));
}

/** O rascunho de agora: as marcações que o Claude já atendeu saem sozinhas. */
function draftNow(p: PhoneProject): Draft {
  const d = draftOf(p);
  if (!d.talked || !fresh || p.talk?.id === d.talked || view?.inbox.some((x) => x.id === d.talked)) return d;
  write(`pedido:${p.id}`, null);
  return draftOf(p);
}

/** Copia já no toque: depois de esperar a internet, o navegador não deixa mais. */
async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = h('textarea', { value: text });
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  }
}
const copied = (ok: boolean) => toast(ok ? 'Copiado. Cole no chat do Claude e mande o áudio.' : 'Não deu para copiar. No chat, peça ao Claude para ler as marcações do celular.');
const talkText = (p: PhoneProject, d: Draft): string =>
  [`Diretor · projeto "${p.name}"${d.version ? `, versão ${d.version}` : ''}. Marquei no celular:`, ...d.marks.map((m) => `${m.n}. em ${phoneClock(m.at)}${m.text ? `: ${m.text}` : ''}`), ...(d.general ? [`No vídeo todo: ${d.general}`] : []), 'Leia as marcações no Diretor (get_phone_marks). Explico por áudio.'].join('\n');

async function talk(p: PhoneProject, b: HTMLButtonElement): Promise<void> {
  const d = draftOf(p);
  const ok = await copy(talkText(p, d));
  b.disabled = true;
  b.textContent = 'Enviando…';
  const id = await send({ project: p.id, kind: 'talk', ...(d.version ? { version: d.version } : {}), marks: d.marks, general: d.general });
  if (id) {
    saveDraft(p, { ...d, talked: id });
    copied(ok);
  }
  draw();
}

const mb = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1).replace('.', ',')} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
const download = (path: string, name: string): string => `${path}?baixar=${encodeURIComponent(name)}`;

/** Capa e vídeo em alta qualidade, para postar. */
function outTools(p: PhoneProject): HTMLElement[] {
  const j = sideOf(p).find((x) => x.kind === 'final');
  const ready = p.final?.version === p.version ? p.final : null;
  return [
    tool('cover', 'Capa', { href: `#c/${p.id}`, 'data-testid': 'phone-cover' }),
    j
      ? tool('save', j.percent ? `${j.percent}%` : 'Gerando', { class: 'work', 'data-testid': 'phone-final-work', onclick: () => finalSheet(p.id) })
      : tool('save', 'Baixar', { class: ready ? 'ok' : '', 'data-testid': ready ? 'phone-final-ready' : 'phone-final', onclick: () => finalSheet(p.id) }),
  ];
}

/** Baixar: qual vídeo é, em que qualidade, e o botão do momento (gerar, esperar ou baixar). */
function finalSheet(id: string): void {
  const p = find(id);
  if (!p?.version) return;
  const j = sideOf(p).find((x) => x.kind === 'final');
  const ready = p.final?.version === p.version ? p.final : null;
  const latest = p.version === Math.max(...p.versions.map((v) => v.n));
  openSheet(
    h('b', {}, 'Baixar o vídeo para postar'),
    h('span', { 'data-testid': 'phone-final-what' }, `Melhor qualidade${p.out ? `: ${p.out.width}×${p.out.height}, ${Math.round(p.out.fps)} quadros por segundo` : ''}.`),
    h('small', {}, `É o mesmo vídeo que está na tela, ${latest ? 'com a última edição' : `na versão ${p.version}, a que você escolheu`}. Aqui você assiste a uma cópia leve, só para não travar. O que baixa é feito do original.`),
    p.changed && h('small', { class: 'bad' }, 'O projeto mudou no notebook depois deste vídeo. Para levar a mudança, feche e toque em Atualizar antes.'),
    j && h('p', { class: 'working' }, sideText(j)),
    h(
      'div',
      { class: 'foot' },
      h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Fechar'),
      ready
        ? h('a', { class: 'btn pri wide', href: download(`/api/final/${p.id}/${ready.id}.mp4`, `${p.name}.mp4`), download: `${p.name}.mp4`, 'data-testid': 'phone-final-get', onclick: () => setTimeout(closeSheet, 300) }, `Baixar · ${mb(ready.bytes)}`)
        : !j && h('button', { class: 'btn pri wide', type: 'button', 'data-testid': 'phone-final-go', onclick: () => (closeSheet(), void askFinal(p)) }, 'Gerar no notebook'),
    ),
  );
}

async function askFinal(p: PhoneProject): Promise<void> {
  if (await send({ project: p.id, kind: 'final', version: p.version! })) toast('O notebook vai gerar o vídeo em alta qualidade. Quando o Baixar ficar verde, está pronto.');
  draw();
}

// ---------- a capa ----------
/** A capa que a pessoa acabou de pedir: abre sozinha quando chega. */
let awaited = '';
let withCaptions = false;

function coverScreen(p: PhoneProject): void {
  const src = srcOf(p);
  if (!src) return void (location.hash = `#p/${p.id}`);
  root.classList.add('edit');
  if (!open || !open.cover || open.id !== p.id || open.src !== src || !root.contains(open.below)) {
    const title = h('h1', {}, 'Capa');
    const below = h('section', { class: 'below' });
    // Um quadro por toque: a capa é uma imagem só.
    const play = player(src, p, 1 / 30);
    const here = h('button', { class: 'btn pri', type: 'button', 'data-mark-here': 'Capa daqui', 'data-testid': 'phone-cover-here', onclick: () => void askCover(p.id) }, `Capa daqui · ${phoneClock(play.now())}`);
    open = { id: p.id, cover: true, src, play, below, tools: h('nav'), side: h('span'), title };
    root.replaceChildren(h('header', {}, h('button', { class: 'back', type: 'button', 'aria-label': 'Voltar', onclick: () => (location.hash = `#p/${p.id}`) }, '‹'), title), play.stage, play.bar, h('section', { class: 'below picker' }, here), below);
  }
  const jobs = sideOf(p).filter((j) => j.kind !== 'final');
  const covers = p.covers ?? [];
  // Só refaz quando algo muda: as imagens não piscam a cada consulta.
  const now = JSON.stringify([jobs, covers, p.sideLast?.id, read(`visto-lado:${p.id}`, ''), p.captions, pcOn()]);
  if (open.below.dataset.now === now) return;
  open.below.dataset.now = now;
  const keep = h('input', { type: 'checkbox', checked: withCaptions, onchange: () => (withCaptions = keep.checked), 'data-testid': 'phone-cover-captions' });
  open.below.replaceChildren(
    ...[
      p.captions && h('label', { class: 'check' }, keep, 'Deixar a legenda na capa'),
      phoneTall(p) && h('button', { class: 'btn', type: 'button', disabled: jobs.some((j) => j.kind === 'covers'), 'data-testid': 'phone-cover-ideas', onclick: () => ideasSheet(p.id) }, 'Pedir sugestões à IA'),
      ...jobs.map((j) => h('p', { class: 'working', 'data-testid': 'phone-cover-work' }, sideText(j))),
      sideNote(p, ['cover', 'covers']),
      covers.length > 0
        ? h(
            'div',
            { class: 'covers' },
            ...covers.map((c) => {
              const b = h('button', { type: 'button', 'data-testid': 'phone-cover-tile', 'aria-label': `Capa de ${phoneClock(c.time)}`, onclick: () => coverSheet(p, c) }, h('img', { src: `/api/cover/${p.id}/${c.id}-p.jpg`, alt: '', loading: 'lazy' }));
              b.style.aspectRatio = `${c.width} / ${c.height}`;
              return b;
            }),
          )
        : !jobs.length && h('p', { class: 'hint' }, 'Arraste até a imagem de que gostou. A capa sai do vídeo original, em alta qualidade.'),
    ].filter((c): c is HTMLElement => !!c),
  );
  const got = covers.find((c) => c.id === awaited);
  if (got) {
    awaited = '';
    coverSheet(p, got);
  }
}

async function askCover(id: string): Promise<void> {
  const p = find(id);
  if (!p?.version || !open?.play) return;
  if (!open.play.video.readyState) return toast('Espere o vídeo terminar de baixar.');
  open.play.video.pause();
  awaited = (await send({ project: id, kind: 'cover', version: p.version, time: open.play.now(), ...(p.captions && withCaptions ? { captions: true } : {}) })) ?? '';
  draw();
}

function ideasSheet(id: string): void {
  const p = find(id);
  if (!p?.version) return;
  const field = h('textarea', { rows: 3, maxLength: PHONE_MAX_TEXT, placeholder: 'Como você quer a capa? Pode deixar vazio.', 'data-testid': 'phone-cover-wish' });
  const go = async () => {
    closeSheet();
    await send({ project: id, kind: 'covers', version: p.version!, general: field.value.trim() });
    draw();
  };
  openSheet(
    h('b', {}, 'Sugestões da IA'),
    h('small', {}, 'A IA olha o vídeo, escolhe os melhores quadros e escreve a frase da capa.'),
    field,
    h('div', { class: 'foot' }, h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Cancelar'), h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-cover-ask', onclick: () => void go() }, 'Pedir')),
  );
}

function coverSheet(p: PhoneProject, c: PhoneCover): void {
  const name = `${p.name} - capa ${phoneClock(c.time).replace(/:/g, '.')}.jpg`;
  const path = `/api/cover/${p.id}/${c.id}.jpg`;
  openSheet(
    h('img', { class: 'big-cover', src: path, alt: c.text ?? '', 'data-testid': 'phone-cover-big' }),
    c.why && h('span', {}, c.why),
    h('small', {}, `${phoneClock(c.time)} do vídeo · ${c.width}×${c.height}`),
    h('div', { class: 'foot' }, h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Fechar'), h('a', { class: 'btn pri', href: download(path, name), download: name, 'data-testid': 'phone-cover-get' }, 'Baixar capa')),
  );
}

async function submit(p: PhoneProject, b: HTMLButtonElement): Promise<void> {
  const d = draftOf(p);
  const empty = d.marks.find((m) => !m.text);
  if (empty) return toast(`A marcação ${empty.n} está sem texto. Escreva o pedido ou explique por áudio no Claude.`);
  b.disabled = true;
  b.textContent = 'Enviando…';
  const ok = await send({ project: p.id, kind: 'edit', ...(d.version ? { version: d.version } : {}), marks: d.marks, general: d.general, style: d.style });
  if (ok) {
    write(`pedido:${p.id}`, null);
    open?.play?.video.pause();
  }
  draw();
}

function workPanel(j: PhoneJob): HTMLElement {
  const steps: [PhoneJob['step'][], string][] = [
    [['waiting', 'limit', 'opening'], 'Na fila'],
    [['editing'], 'Editando'],
    [['rendering', 'sending'], 'Vídeo'],
  ];
  const at = steps.findIndex(([s]) => s.includes(j.step));
  const shown = j.kind === 'edit' || j.kind === 'quick' ? steps : [steps[0], steps[2]];
  return h(
    'div',
    { class: 'work-panel', 'data-testid': 'phone-work' },
    h('b', {}, j.kind === 'restore' ? 'Voltando de versão' : j.kind === 'video' ? 'Preparando o vídeo' : 'Pedido enviado'),
    h('span', {}, jobText(j)),
    j.shot && h('figure', {}, h('img', { src: `/api/cover/${j.project}/agora.jpg?v=${j.shot.v}`, alt: '', 'data-testid': 'phone-shot' }), h('figcaption', {}, `Como está ficando · ${phoneClock(j.shot.at)}`)),
    j.log && h('ul', { 'data-testid': 'phone-log' }, ...j.log.map((l) => h('li', {}, l))),
    h('ol', {}, ...shown.map((s) => h('li', { class: steps.indexOf(s) < at ? 'done' : steps.indexOf(s) === at ? 'now' : '' }, s[1]))),
    h('small', {}, 'Pode fechar o celular. O notebook continua sozinho.'),
  );
}

function resultPanel(p: PhoneProject, j: PhoneJob): Node[] {
  const done = () => {
    write(`visto:${p.id}`, j.id);
    draw();
  };
  const bad = j.step === 'failed';
  const prev = (j.kind === 'edit' || j.kind === 'quick') && !j.fresh && !bad && !!j.from && j.from !== p.version && p.versions.some((v) => v.n === j.from) ? j.from : null;
  return [
    h(
      'div',
      { class: 'result', 'data-testid': 'phone-result' },
      h('b', { class: bad ? 'bad' : '' }, bad ? 'O pedido não deu certo' : j.kind === 'edit' && j.version === j.from ? 'Nada mudou no vídeo' : `Versão ${j.version ?? p.version} pronta`),
      ...(j.answers ?? []).map((a) => h('div', { class: 'answer' }, a.n ? badge(a.n) : h('span', { class: 'n all' }, '★'), h('span', {}, !a.ok && h('b', { class: 'bad' }, 'Não deu: '), a.text))),
      j.note && h('p', {}, j.note),
      prev !== null && h('small', {}, `A versão ${prev} continua guardada.`),
    ),
    h('div', { class: 'foot' }, prev !== null && h('button', { class: 'btn', type: 'button', 'data-testid': 'phone-back-version', onclick: () => void restore(p, prev) }, `Voltar para a ${prev}`), h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-more', onclick: done }, bad ? 'Entendi' : 'Pedir mais')),
  ];
}

async function restore(p: PhoneProject, n: number): Promise<void> {
  if (await send({ project: p.id, kind: 'restore', version: n })) closeSheet();
  if (p.last) write(`visto:${p.id}`, p.last.id);
  draw();
}

// ---------- as folhas que sobem de baixo ----------
let sheet: HTMLElement | null = null;
function openSheet(...children: Child[]): void {
  closeSheet();
  sheet = h('div', { class: 'sheet-back', onclick: (e: Event) => e.target === sheet && closeSheet() }, h('div', { class: 'sheet', role: 'dialog' }, ...children));
  document.body.append(sheet);
}
function closeSheet(): void {
  sheet?.remove();
  sheet = null;
}
const find = (id: string): PhoneProject | undefined => view?.projects.find((p) => p.id === id);

function markSheet(id: string, edit: PhoneMark | null): void {
  const p = find(id);
  if (!p || !open?.play) return;
  if (!open.play.video.readyState) return toast('Espere o vídeo terminar de baixar.');
  open.play.video.pause();
  const d = draftOf(p);
  if (!edit && d.marks.length >= PHONE_MAX_MARKS) return toast(`São até ${PHONE_MAX_MARKS} marcações por pedido.`);
  const at = edit?.at ?? open.play.now();
  const field = h('textarea', { rows: 4, maxLength: PHONE_MAX_TEXT, placeholder: 'O que mudar aqui? Para uma música, diga qual ou cole o link. Pode deixar vazio e explicar por áudio no Claude.', 'data-testid': 'phone-mark-text' });
  field.value = edit?.text ?? '';
  const save = (text: string | null) => {
    const marks = d.marks.filter((m) => m !== d.marks.find((x) => edit && x.n === edit.n));
    if (text !== null) marks.push({ n: 0, at, text });
    // Os números seguem a ordem do vídeo.
    marks.sort((a, b) => a.at - b.at).forEach((m, i) => (m.n = i + 1));
    saveDraft(p, { ...d, version: d.marks.length ? d.version : p.version, marks, talked: undefined });
    closeSheet();
    draw();
  };
  openSheet(
    h('b', {}, `${edit ? `Marcação ${edit.n}` : 'Marcar'} em ${phoneClock(at)}`),
    field,
    h('div', { class: 'foot' }, edit ? h('button', { class: 'btn', type: 'button', onclick: () => save(null) }, 'Apagar') : h('button', { class: 'btn', type: 'button', 'data-testid': 'phone-mark-only', onclick: () => save('') }, 'Só marcar'), h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-mark-save', onclick: () => save(field.value.trim()) }, 'Salvar')),
  );
  field.focus();
}

function generalSheet(id: string): void {
  const p = find(id);
  if (!p) return;
  const d = draftOf(p);
  const field = h('textarea', { rows: 6, maxLength: PHONE_MAX_GENERAL, placeholder: 'Conte como quer a edição do vídeo todo.', 'data-testid': 'phone-general-text' });
  field.value = d.general;
  let style = d.style;
  const chips = (view?.styles ?? []).map((s) => {
    const c = h('button', { class: `chip${s === style ? ' on' : ''}`, type: 'button' }, s);
    c.addEventListener('click', () => {
      style = style === s ? '' : s;
      for (const x of chips) x.classList.toggle('on', x.textContent === style);
    });
    return c;
  });
  openSheet(
    h('b', {}, 'Pedido para o vídeo todo'),
    field,
    chips.length > 0 && h('small', {}, 'Estilo (se quiser)'),
    chips.length > 0 && h('div', { class: 'chips' }, ...chips),
    h('div', { class: 'foot' }, h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Cancelar'), h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-general-save', onclick: () => (saveDraft(p, { ...d, general: field.value.trim(), style, talked: undefined }), closeSheet(), draw()) }, 'Salvar')),
  );
  field.focus();
}

function versionsSheet(id: string): void {
  const p = find(id);
  if (!p) return;
  const busy = !!jobOf(p);
  const day = (t: number) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  openSheet(
    h('b', {}, 'Versões guardadas'),
    h('small', {}, 'Cada pedido seu cria uma versão nova, e as de antes ficam aqui. Dá para voltar para qualquer uma.'),
    h(
      'div',
      { class: 'versions' },
      ...[...p.versions].reverse().map((v) =>
        h('div', { class: 'version' }, h('span', {}, h('b', {}, `Versão ${v.n}`), h('small', {}, `${day(v.at)} · ${v.label}`)), v.n === p.version ? h('em', {}, 'na tela') : h('button', { class: 'btn small', type: 'button', disabled: busy, onclick: () => void restore(p, v.n) }, 'Voltar para ela')),
      ),
    ),
    h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Fechar'),
  );
}

// ---------- um projeto novo ----------
interface NewForm {
  name: string;
  format: string;
  general: string;
  style: string;
  link: string;
}
const blank = (): NewForm => ({ name: '', format: PHONE_FORMATS[0].id, general: '', style: '', link: '' });
/** Os arquivos escolhidos só existem com a página aberta; `sent`: os que já subiram, para uma nova tentativa não repetir. */
let picked: { id: string; files: { file: string; from: File }[]; sent: Set<string>; next: number } = { id: newId(), files: [], sent: new Set(), next: 1 };
let uploading = false;
/** O nome dos que acabaram de sair daqui, até o notebook responder. */
const sentNames = new Map<string, string>();
const TYPES: Record<string, string> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/3gpp': '3gp', 'video/x-matroska': 'mkv', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav' };

function newScreen(): void {
  if (root.querySelector('.new')) return;
  const f = { ...blank(), ...read<Partial<NewForm>>('novo', {}) };
  const keep = () => write('novo', f);
  const name = h('input', { type: 'text', value: f.name, maxLength: PHONE_MAX_NAME, placeholder: 'Nome do projeto', 'aria-label': 'Nome do projeto', 'data-testid': 'phone-new-name', oninput: () => ((f.name = name.value), keep()) });
  const general = h('textarea', { rows: 4, maxLength: PHONE_MAX_GENERAL, value: f.general, placeholder: 'Conte o vídeo que você quer. Pode deixar vazio e pedir depois.', 'aria-label': 'O que você quer', 'data-testid': 'phone-new-general', oninput: () => ((f.general = general.value), keep()) });
  const link = h('input', { type: 'url', value: f.link, placeholder: 'Link de um vídeo (se quiser)', 'aria-label': 'Link de um vídeo', 'data-testid': 'phone-new-link', oninput: () => ((f.link = link.value), keep()) });
  const one = <T,>(items: readonly T[], label: (t: T) => string, value: (t: T) => string, now: () => string, pick: (v: string) => void) => {
    const all = items.map((i) => {
      const b = h('button', { class: `chip${value(i) === now() ? ' on' : ''}`, type: 'button' }, label(i));
      b.addEventListener('click', () => {
        pick(value(i));
        keep();
        items.forEach((x, n) => all[n].classList.toggle('on', value(x) === now()));
      });
      return b;
    });
    return h('div', { class: 'chips' }, ...all);
  };
  // Os mesmos formatos do Novo projeto no computador: o desenho, a proporção e o nome.
  const about = h('small', { 'data-testid': 'phone-new-about' });
  const formats = h('div', { class: 'formats' });
  const drawFormats = () => {
    about.textContent = PHONE_FORMATS.find((x) => x.id === f.format)?.hint ?? '';
    formats.replaceChildren(
      ...PHONE_FORMATS.map((x) => {
        const box = h('i', { class: x.id === '4x3' ? 'in43' : '' });
        // O 4:3 sai em pé, com o quadro dentro.
        const [w, t] = x.id === '4x3' ? [9, 16] : [x.width, x.height];
        box.style.width = `${Math.round((28 * w) / Math.max(w, t))}px`;
        box.style.height = `${Math.round((28 * t) / Math.max(w, t))}px`;
        return h('button', { class: x.id === f.format ? 'on' : '', type: 'button', 'data-testid': `phone-format-${x.id}`, onclick: () => ((f.format = x.id), keep(), drawFormats()) }, h('span', {}, box), h('b', {}, x.ratio), h('small', {}, x.label));
      }),
    );
  };
  if (!PHONE_FORMATS.some((x) => x.id === f.format)) f.format = PHONE_FORMATS[0].id;
  drawFormats();
  const styles = view?.styles ?? [];
  const list = h('div', { class: 'files' });
  const total = () => picked.files.reduce((t, x) => t + x.from.size, 0);
  const drawFiles = () =>
    list.replaceChildren(
      ...picked.files.map((x) =>
        h('div', { class: 'file', 'data-testid': 'phone-new-file' }, h('span', {}, x.from.name), h('small', {}, mb(x.from.size)), h('button', { type: 'button', 'aria-label': `Tirar ${x.from.name}`, onclick: () => !uploading && ((picked.files = picked.files.filter((y) => y !== x)), drawFiles()) }, '×')),
      ),
    );
  const input = h('input', { type: 'file', multiple: true, accept: 'video/*,image/*,audio/*', hidden: true, 'data-testid': 'phone-new-input' });
  input.addEventListener('change', () => {
    for (const from of input.files ?? []) {
      const ext = /\.([a-z0-9]+)$/i.exec(from.name)?.[1].toLowerCase() ?? '';
      const file = [ext, TYPES[from.type]].map((e) => `f${picked.next}.${e}`).find((n) => PHONE_FILE.test(n));
      if (!file) toast(`O Diretor não abre ${from.name}.`);
      else if (picked.files.length >= PHONE_MAX_FILES) toast(`São até ${PHONE_MAX_FILES} arquivos por projeto.`);
      else if (total() + from.size > PHONE_MAX_MATERIAL) toast('Os arquivos somam mais de 1,5 GB. Mande menos, ou passe os grandes pelo notebook.');
      else {
        picked.files.push({ file, from });
        picked.next++;
      }
    }
    input.value = '';
    drawFiles();
  });
  const go = h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-new-go' }, 'Criar projeto');
  const say = h('p', { class: 'working', hidden: true, 'data-testid': 'phone-new-progress' });
  go.addEventListener('click', () => void create(f, go, say));
  drawFiles();
  root.replaceChildren(
    h('header', {}, h('button', { class: 'back', type: 'button', 'aria-label': 'Voltar', onclick: () => (location.hash = '') }, '‹'), h('h1', {}, 'Novo projeto')),
    h(
      'main',
      { class: 'below new' },
      name,
      formats,
      about,
      general,
      styles.length > 0 && h('small', {}, 'Estilo (se quiser)'),
      styles.length > 0 && one(styles, (s) => s, (s) => s, () => f.style, (v) => (f.style = f.style === v ? '' : v)),
      h('button', { class: 'btn', type: 'button', onclick: () => !uploading && input.click() }, 'Vídeos e fotos do celular'),
      input,
      list,
      link,
      say,
      h('div', { class: 'foot' }, go),
    ),
  );
}

async function create(f: NewForm, go: HTMLButtonElement, say: HTMLElement): Promise<void> {
  if (!f.name.trim()) return toast('Dê um nome ao projeto.');
  if (f.link.trim() && !/^https?:\/\/\S+$/i.test(f.link.trim())) return toast('O link precisa começar com https://');
  go.disabled = uploading = true;
  say.hidden = false;
  // A tela apagada pararia o envio.
  const awake = await navigator.wakeLock?.request('screen').catch(() => null);
  const mine = picked;
  const total = mine.files.reduce((t, x) => t + x.from.size, 0);
  let before = 0;
  try {
    for (const x of mine.files) {
      if (!mine.sent.has(x.file)) await sendFile(mine.id, x.file, x.from, (n) => (say.textContent = `Mandando para o notebook · ${Math.floor(((before + n) / total) * 100)}%. Deixe esta tela aberta.`));
      mine.sent.add(x.file);
      before += x.from.size;
    }
    const files = mine.files.map((x) => ({ file: x.file, name: x.from.name }));
    const id = await send({ project: PHONE_NEW, kind: 'create', name: f.name.trim(), format: f.format, general: f.general.trim(), style: f.style, link: f.link.trim(), files }, mine.id);
    if (!id) return;
    sentNames.set(id, f.name.trim());
    write('novo', null);
    picked = { id: newId(), files: [], sent: new Set(), next: 1 };
    if (location.hash === '#novo') location.hash = '';
    else draw();
  } catch (e) {
    toast(e instanceof Error && e.message === 'full' ? 'Ainda há arquivos esperando o notebook buscar. Tente de novo quando ele estiver ligado.' : 'O envio parou. Confira a internet e toque em Criar projeto: ele continua de onde parou.');
  } finally {
    void awake?.release();
    go.disabled = uploading = false;
    say.hidden = true;
  }
}

/** Um arquivo para a caixa, em partes: uma falha repete só a parte. */
async function sendFile(id: string, name: string, from: File, on: (bytes: number) => void): Promise<void> {
  const at = `/api/material/${id}/${name}`;
  const call = async (path: string, o: { method: string; body?: BodyInit; type?: string }): Promise<Response> => {
    for (let n = 0; ; n++) {
      let status = 0;
      try {
        const r = await fetch(path, { method: o.method, headers: { 'content-type': o.type ?? 'application/json' }, body: o.body });
        if (r.ok) return r;
        status = r.status;
      } catch {
        /* sem internet: tenta de novo */
      }
      if (status === 413) throw new Error('full');
      if (n >= 5 || (status && status < 500)) throw new Error('parou');
      await new Promise((ok) => setTimeout(ok, 1500 * 2 ** n));
    }
  };
  const { id: up } = (await (await call(`${at}?bytes=${from.size}`, { method: 'POST' })).json()) as { id: string };
  const where = `${at}?envio=${encodeURIComponent(up)}`;
  const parts: unknown[] = [];
  on(0);
  for (let pos = 0; pos < from.size; pos += PHONE_PART) {
    const r = await call(`${where}&parte=${parts.length + 1}`, { method: 'PUT', body: from.slice(pos, pos + PHONE_PART), type: 'application/octet-stream' });
    parts.push(await r.json());
    on(Math.min(from.size, pos + PHONE_PART));
  }
  await call(where, { method: 'POST', body: JSON.stringify({ parts }) });
}

// ---------- tudo junto ----------
function draw(): void {
  root.className = '';
  if (login) {
    open = null;
    closeSheet();
    return loginScreen();
  }
  if (location.hash === '#novo') {
    open = null;
    return newScreen();
  }
  const r = route();
  const p = r ? find(r.id) : undefined;
  if (p) return r!.cover ? coverScreen(p) : projectScreen(p);
  open = null;
  if (r && fresh) location.hash = '';
  listScreen();
}

async function pair(code: string): Promise<void> {
  history.replaceState(null, '', '/');
  root.replaceChildren(h('main', { class: 'login' }, h('p', {}, 'Ligando este celular…')));
  try {
    const r = await call('/api/pair', { code });
    if (r.ok) toast('Celular ligado.');
    else toast('Este QR code já foi usado ou venceu. Gere outro no Diretor.');
  } catch {
    toast('Sem internet. Aponte a câmera de novo quando ela voltar.');
  }
  await refresh();
}

addEventListener('hashchange', () => {
  closeSheet();
  scrollTo(0, 0);
  draw();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(timer);
  else void refresh();
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => undefined);
const code = /^#ligar=([0-9a-f]{32})$/.exec(location.hash)?.[1];
if (code) void pair(code);
else {
  draw();
  void refresh();
}
