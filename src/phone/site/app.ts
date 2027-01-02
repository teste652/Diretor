// O Diretor no celular: ver os projetos, andar pelo vídeo leve na linha do tempo e marcar o que mudar. A edição é no notebook.
// Feito para um celular simples: nenhuma biblioteca, e a tela só muda o pedaço que mudou (o vídeo tocando não é refeito).
import { PHONE_CELL, phoneClock, PHONE_EFFECTS, PHONE_FILE, PHONE_FORMATS, PHONE_MAX_ADDS, PHONE_MAX_COVERS, PHONE_MAX_CUTS, PHONE_MAX_FILES, PHONE_MAX_GENERAL, PHONE_MAX_LEVEL, PHONE_MAX_MARKS, PHONE_MAX_MATERIAL, PHONE_MAX_NAME, PHONE_MAX_TEXT, PHONE_NEW, PHONE_OFFLINE_MS, PHONE_PART, PHONE_DIRECT, PHONE_PLAN_QUIET_MS, PHONE_WORK_MS, phoneAskTarget, PHONE_SIDE, PHONE_VOLUMES, type PhoneAct, type PhoneAnswer, type PhoneAsk, type PhoneCover, type PhoneFinal, type PhoneJob, type PhoneMark, type PhoneProject, type PhoneRequest, type PhoneSoundEdit, phoneStripEvery, phoneTall, type PhoneView, type PhoneVolume } from '../../shared/phone';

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
  const since = ++reads;
  try {
    const r = await call('/api/state');
    offline = false;
    login = r.status === 401;
    if (r.ok) {
      view = (await r.json()) as PhoneView;
      fresh = true;
      write('estado', view);
      // O que acabou de sair daqui: uma leitura que começou antes de ele chegar à caixa não o mostra.
      for (const [id, x] of outgoing) {
        if (x.there !== undefined && x.there < since) outgoing.delete(id);
        else if (!view.inbox.some((y) => y.id === id)) view.inbox.push(x.item);
      }
    }
  } catch {
    offline = true;
  }
  welcome();
  draw();
  saveAlone();
  const busy = !!view?.projects.some((p) => p.job || p.side?.length || p.plan) || !!view?.inbox.length || !!view?.creating;
  // Quem acompanha uma edição vê cada etapa logo.
  const watching = location.hash === '#baixados' ? busy : !!open && !!view?.projects.some((p) => p.id === open!.id && (p.job || p.side?.length));
  if (!document.hidden) timer = window.setTimeout(() => void refresh(), watching ? 4000 : busy ? 7000 : 20_000);
}

const pcOn = (): boolean => fresh && !offline && !!view && view.now - view.at < PHONE_OFFLINE_MS;

const newId = (): string => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
/** Os pedidos a caminho da caixa. `there`: já chegaram, e a última leitura da caixa até ali foi esta. */
const outgoing = new Map<string, { item: PhoneView['inbox'][number]; there?: number }>();
let reads = 0;
/**
 * Devolve o número do pedido (null: não foi). A tela muda já no toque, sem esperar a internet: quem toca vê que valeu e
 * não toca de novo. Se o pedido não sair, ela volta.
 */
async function send(r: Omit<PhoneRequest, 'at' | 'id'>, id = newId()): Promise<string | null> {
  navigator.vibrate?.(12);
  const item = { id, project: r.project, kind: r.kind, at: view?.now ?? 0 };
  outgoing.set(id, { item });
  view?.inbox.push(item);
  draw();
  const ok = await post(r, id);
  if (ok) {
    outgoing.set(id, { item, there: reads });
    void refresh();
  } else {
    outgoing.delete(id);
    if (view) view.inbox = view.inbox.filter((x) => x.id !== id);
    draw();
  }
  return ok ? id : null;
}
async function post(r: Omit<PhoneRequest, 'at' | 'id'>, id: string): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    try {
      const res = await call('/api/requests', { ...r, id });
      if (res.ok) return true;
      if (res.status === 401) {
        login = true;
        return false;
      }
      toast(res.status === 429 ? 'Há pedidos demais esperando. Espere o notebook terminar alguns.' : 'O pedido não foi aceito. Tente de novo.');
      return false;
    } catch {
      /* tenta mais uma vez */
    }
  }
  toast(r.kind === 'edit' || r.kind === 'talk' ? 'Sem internet. O pedido ficou guardado no celular: toque de novo quando ela voltar.' : 'Sem internet. Toque de novo quando ela voltar.');
  return false;
}

/** O que a pessoa mandou fazer com um vídeo ou uma capa, até o notebook responder: a tela já mostra como vai ficar. */
const acts = new Map<string, { act: PhoneAct; by: string }>();
const actOf = (id: string): PhoneAct | undefined => {
  const a = acts.get(id);
  if (!a || view?.inbox.some((x) => x.id === a.by)) return a?.act;
  acts.delete(id);
  return undefined;
};
async function control(project: string, target: string, act: PhoneAct): Promise<void> {
  const by = newId();
  acts.set(target, { act, by });
  closeSheet();
  await send({ project, kind: 'control', target, act }, by);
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
  const w = view?.inbox.find((x) => x.project === p.id && x.kind !== 'talk' && x.kind !== 'control' && !PHONE_SIDE.includes(x.kind));
  return w ? { id: w.id, project: p.id, kind: w.kind, at: w.at, step: 'waiting', marks: 0 } : null;
}
/** As capas e o vídeo em alta qualidade que ainda estão sendo feitos. */
function sideOf(p: PhoneProject): PhoneJob[] {
  const on = p.side ?? [];
  const sent = (view?.inbox ?? []).filter((x) => x.project === p.id && PHONE_SIDE.includes(x.kind) && !on.some((j) => j.id === x.id));
  return [...on, ...sent.map((x): PhoneJob => ({ id: x.id, project: p.id, kind: x.kind, at: x.at, step: 'waiting', marks: 0, ...wanted.get(x.id) }))].flatMap((j) => {
    const act = actOf(j.id);
    return act === 'cancel' ? [] : [act === 'pause' || act === 'resume' ? { ...j, paused: act === 'pause' } : j];
  });
}
/** O som e a versão dos vídeos pedidos há pouco, até o notebook responder. */
const wanted = new Map<string, { volume: PhoneVolume; of: number }>();
const finalsOf = (p: PhoneProject): PhoneFinal[] => (p.finals ?? []).filter((f) => actOf(f.id) !== 'delete');
const coversOf = (p: PhoneProject): PhoneCover[] => (p.covers ?? []).filter((c) => actOf(c.id) !== 'delete');
/** De 0 a 100, do pedido até poder baixar: gerar é a maior parte, e mandar para a nuvem o fim. */
const finalPart = (j: PhoneJob): number => Math.round(j.step === 'rendering' ? (j.percent ?? 0) * 0.8 : j.step === 'sending' ? 80 + (j.percent ?? 0) * 0.2 : 0);
function sideText(j: PhoneJob): string {
  if (j.paused) return 'Pausado';
  if (j.step === 'waiting') return pcOn() ? 'Na fila do notebook' : 'O notebook está desligado e faz quando voltar';
  if (j.step === 'sending') return 'Mandando para cá';
  if (j.kind === 'final') return 'Gerando o vídeo';
  if (j.step === 'editing') return 'A IA está escolhendo as capas';
  return j.kind === 'covers' ? 'Procurando os melhores quadros' : 'Fazendo a capa';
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

/**
 * Quanto falta, de 0 a 1, pelas etapas: as que têm medida de verdade andam por ela; a IA não diz quanto falta, e a barra
 * espera no começo da etapa dela.
 */
function partOf(j: PhoneJob): number {
  const p = (j.percent ?? 0) / 100;
  if (j.kind === 'final') return finalPart(j) / 100;
  if (j.step === 'waiting' || j.step === 'limit') return 0;
  if (j.kind === 'covers') return j.step === 'editing' ? 0.5 : j.step === 'sending' ? 0.9 : 0.05 + 0.4 * p;
  const from = j.kind === 'edit' ? 0.6 : j.kind === 'quick' ? 0.2 : 0.05;
  return j.step === 'rendering' ? from + (0.9 - from) * p : j.step === 'sending' ? 0.92 : j.step === 'editing' ? 0.1 + Math.min(0.4, 0.1 * (j.log?.length ?? 0)) : 0.04;
}
/** A barrinha de uma espera. Andando, ela brilha: dá para ver que o notebook está trabalhando. */
function bar(j: PhoneJob): HTMLElement {
  const fill = h('i');
  fill.style.width = `${Math.round(Math.max(0.02, partOf(j)) * 100)}%`;
  return h('div', { class: `part${j.paused || j.step === 'waiting' || j.step === 'limit' ? ' still' : ''}`, role: 'progressbar', 'data-testid': 'phone-bar' }, fill);
}

function jobText(j: PhoneJob): string {
  if (j.step === 'waiting') return !pcOn() ? 'Enviado. O notebook está desligado e faz quando voltar' : view?.alone || j.kind === 'video' || j.kind === 'create' ? 'Na fila do notebook' : 'Esperando: ligue “Notebook sempre pronto” no Diretor';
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
          : planOf(p)
            ? h('span', { class: `s ${planOf(p)!.quiet ? 'warn' : 'work'}` }, planOf(p)!.text)
            : askOf(p)
            ? h('span', { class: 's warn' }, 'Esperando o seu ok')
            : !p.duration
            ? h('span', { class: 's' }, 'Projeto vazio')
            : p.version && !needVideo(p)
            ? h('span', { class: 's ok' }, p.changed ? 'Mudou no notebook' : 'Pronto para ver')
            : h('span', { class: 's' }, 'Ainda sem vídeo aqui');
    return h(
      'a',
      { class: 'card', href: `#p/${p.id}`, 'data-testid': 'phone-project' },
      p.thumb ? h('img', { src: `/api/thumb/${p.id}.jpg?v=${p.thumb}`, alt: '', loading: 'lazy' }) : h('span', { class: 'nothumb' }),
      h('span', { class: 'info' }, h('b', {}, p.name), h('small', {}, `${phoneClock(p.duration)}`), line, j ? bar(j) : planOf(p) && planBar(p)),
    );
  });
  const making = [...(view?.creating ?? []), ...(view?.inbox ?? []).filter((x) => x.kind === 'create' && !view?.creating?.some((j) => j.id === x.id)).map((x): PhoneJob => ({ ...x, step: 'waiting', marks: 0 }))];
  const failed = view?.createFailed && !seen(view.createFailed) ? view.createFailed : null;
  const coming: HTMLElement[] = making.map((j) => h('div', { class: 'card', 'data-testid': 'phone-creating' }, h('span', { class: 'nothumb' }), h('span', { class: 'info' }, h('b', {}, j.name ?? (sentNames.get(j.id) || 'Projeto novo')), h('span', { class: 's work' }, jobText(j)), bar(j))));
  // O que ainda está saindo daqui: tocar volta para a tela do envio.
  if (birth && !birth.there) {
    const now = makingNow();
    const line = bar({ id: birth.id, project: PHONE_NEW, kind: 'create', at: 0, step: 'sending', marks: 0 });
    line.querySelector('i')!.style.width = `${Math.round(Math.max(0.02, now.part) * 100)}%`;
    coming.unshift(h('a', { class: 'card', href: '#novo', 'data-testid': 'phone-sending' }, h('span', { class: 'nothumb' }), h('span', { class: 'info' }, h('b', {}, birth.name), h('span', { class: now.still ? 's bad' : 's work' }, now.text), line)));
  }
  if (failed) {
    const close = () => {
      write(`visto:${PHONE_NEW}`, failed.id);
      draw();
    };
    coming.push(h('div', { class: 'card' }, h('span', { class: 'info' }, h('b', {}, `${failed.name ?? 'O projeto'} não foi criado`), h('span', { class: 's bad' }, failed.note ?? 'Tente de novo.'), h('button', { class: 'btn small', type: 'button', onclick: close }, 'Entendi'))));
  }
  root.replaceChildren(
    h('header', {}, h('h1', {}, 'Projetos'), status(), view && h('button', { class: 'gear', type: 'button', 'aria-label': 'Mudanças da IA', 'data-testid': 'phone-settings', onclick: directSheet }, icon('gear'))),
    areas(false),
    h('div', { class: 'bottom' }, h('a', { class: 'btn pri', href: '#novo', 'data-testid': 'phone-new' }, 'Novo projeto')),
    h('main', { class: 'list' }, ...coming, ...items, !items.length && h('p', { class: 'empty' }, fresh ? 'Nenhum projeto ainda. Eles aparecem aqui assim que o Diretor do notebook mandar.' : 'Carregando…')),
  );
}

const seen = (j: PhoneJob): boolean => read(`visto:${j.project}`, '') === j.id;

type Panel = 'cut' | 'music' | 'fx';
/** A tela de um projeto aberta agora: o vídeo fica, só os pedaços de baixo são refeitos. */
let open: { id: string; cover: boolean; src: string; play: Player | null; below: HTMLElement; tools: HTMLElement; side: HTMLElement; title: HTMLElement; cutting?: Panel; song?: string; asking?: boolean } | null = null;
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
    open = { id: p.id, cover: false, src, play, below, tools, side, title, ...(open?.id === p.id ? { cutting: open.cutting, song: open.song, asking: open.asking } : {}) };
    root.replaceChildren(h('header', {}, h('button', { class: 'back', type: 'button', 'aria-label': 'Voltar', onclick: back }, '‹'), title, side), stage, ...(play ? [play.bar, tools] : [tools]), below);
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
  const film = h('div', { class: 'film' }, cells, h('div', { class: 'cuts' }), h('div', { class: 'pins' }), h('div', { class: 'songs' }));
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
  for (const e of ['play', 'pause', 'seeking', 'timeupdate']) video.addEventListener(e, () => hear(video));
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
  /** O volume do vídeo, o que mudou em cada música, e as novas. */
  video?: number;
  songs?: Record<string, { level?: number; start?: number; from?: number; gone?: true }>;
  add?: NewSong[];
}
interface NewSong {
  key: string;
  name: string;
  /** f1.mp3: um arquivo daqui, que só existe com a página aberta. */
  file?: string;
  mine?: string;
  link?: string;
  start: number;
  from: number;
  level: number;
  total?: number;
}
const quickOf = (p: PhoneProject): Quick => {
  const q = read<Quick | null>(`corte:${p.id}`, null);
  if (q?.version !== p.version) return { version: p.version!, cuts: [] };
  return { ...q, add: q!.add?.filter((a) => !a.file || soundFiles.has(a.key)) } as Quick;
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
  // Só refaz quando algo muda: a consulta de cada poucos segundos não tira o controle de baixo do dedo.
  const now = JSON.stringify([q, open!.cutting, open!.song, p.sound, view?.sounds, lengthOf(p)]);
  if (el.dataset.now === now) return;
  el.dataset.now = now;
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
    for (const a of q.add ?? []) soundFiles.delete(a.key);
    if (open) open.cutting = open.song = undefined;
    draw();
  };
  const sound = soundEdit(q);
  const apply = async (e: Event) => {
    const b = e.currentTarget as HTMLButtonElement;
    b.disabled = true;
    open?.play?.video.pause();
    const id = newId();
    try {
      for (const a of q.add ?? []) if (a.file) await sendFile(id, a.file, soundFiles.get(a.key)!.from, new AbortController().signal, (n) => (b.textContent = `Mandando a música · ${Math.floor((n / soundFiles.get(a.key)!.from.size) * 100)}%`));
      if (await send({ project: p.id, kind: 'quick', version: q.version, cuts: q.cuts, fx: q.fx, ...(sound ? { sound } : {}) }, id)) return close();
    } catch {
      toast('A música não subiu. Confira a internet e toque de novo.');
    }
    b.disabled = false;
    b.textContent = 'Aplicar';
  };
  const tab = (to: Panel, label: string) =>
    h('button', { class: `chip${open!.cutting === to ? ' on' : ''}`, type: 'button', 'data-testid': `phone-tab-${to}`, onclick: () => ((open!.cutting = to), draw()) }, label);
  const fx = PHONE_EFFECTS.find((e) => e.id === q.fx?.id);
  const tabs = h('div', { class: 'chips' }, tab('cut', `Cortar${q.cuts.length ? ` · ${q.cuts.length}` : ''}`), tab('music', `Música${sound ? ' · ✓' : ''}`), tab('fx', `Efeitos${fx ? ' · 1' : ''}`));
  const foot = h('div', { class: 'foot' }, btn(['Cancelar'], close, 'phone-cut-cancel'), q.cuts.length || q.fx || sound ? btn(['Aplicar'], () => undefined, 'phone-cut-go', 'btn pri') : '');
  if (open!.cutting === 'music') el.replaceChildren(...[tabs, ...musicTab(p, q, save, here), foot].filter((c): c is Node => !!c));
  else if (open!.cutting === 'cut')
    el.replaceChildren(
      tabs,
      h('div', { class: 'foot-row' }, btn(['Tirar antes daqui'], here((at) => cut(0, at)), 'phone-cut-before'), btn(['Tirar depois daqui'], here((at) => cut(at, lengthOf(p))), 'phone-cut-after')),
      q.from === undefined
        ? btn(['Tirar um pedaço: começa aqui'], here((from) => save({ ...q, from })), 'phone-cut-from')
        : h('div', { class: 'foot-row' }, btn(['Desistir'], () => save({ ...q, from: undefined }), 'phone-cut-no', 'btn small'), btn([`De ${fine(q.from)} até aqui`], here((at) => cut(Math.min(q.from!, at), Math.max(q.from!, at))), 'phone-cut-to', 'btn pri wide')),
      ...q.cuts.map((c) => h('div', { class: 'file', 'data-testid': 'phone-cut-row' }, h('span', {}, `Sai de ${fine(c[0])} a ${fine(c[1])}`), h('button', { type: 'button', 'aria-label': 'Desfazer este corte', onclick: () => save({ ...q, cuts: q.cuts.filter((x) => x !== c) }) }, '×'))),
      q.cuts.length ? h('p', { class: 'hint' }, `Ficam ${fine(lengthOf(p) - gone)}`) : '',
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

// ---------- a música ----------
/** As músicas escolhidas neste celular, para tocar junto do vídeo antes de irem para o notebook. */
const soundFiles = new Map<string, { from: File; el: HTMLAudioElement; at: number }>();
/** Uma música como ela está na tela: a do projeto com o que a pessoa mudou, ou uma nova. */
interface Song {
  id: string;
  name: string;
  start: number;
  duration: number;
  level: number;
  from?: number;
  total?: number;
  fresh: boolean;
}
function songsOf(p: PhoneProject, q: Quick | null): Song[] {
  const end = lengthOf(p);
  const old = (p.sound?.music ?? []).flatMap((m): Song[] => {
    const c = q?.songs?.[m.id] ?? {};
    if (c.gone) return [];
    const start = c.start ?? m.start;
    const from = c.from ?? m.from;
    // A mesma conta do notebook (soundOps): a que ia até o fim continua indo.
    const want = m.start + m.duration >= end - 0.1 ? end - start : Math.min(m.duration, end - start);
    return [{ ...m, ...c, start, from, duration: m.total === undefined ? m.duration : Math.min(want, m.total - (from ?? 0)), fresh: false }];
  });
  const add = (q?.add ?? []).map((a): Song => ({ id: a.key, name: a.name, start: a.start, level: a.level, from: a.from, total: a.total, duration: Math.min(end - a.start, a.total ? a.total - a.from : end), fresh: true }));
  return [...old, ...add].sort((a, b) => a.start - b.start);
}
function soundEdit(q: Quick): PhoneSoundEdit | undefined {
  const set = Object.entries(q.songs ?? {}).map(([id, c]) => ({ id, ...c }));
  const add = (q.add ?? []).map(({ key: _k, total: _t, ...a }) => a);
  return q.video !== undefined || set.length || add.length ? { ...(q.video !== undefined ? { video: q.video } : {}), ...(set.length ? { set } : {}), ...(add.length ? { add } : {}) } : undefined;
}

/** Uma barra para cada música, embaixo do vídeo. As que tocam ao mesmo tempo ficam uma embaixo da outra. */
function drawSongs(p: PhoneProject, q: Quick | null, on: boolean): void {
  const el = open?.play?.bar.querySelector<HTMLElement>('.songs');
  if (!el) return;
  const songs = songsOf(p, q);
  const now = JSON.stringify([songs, q && open!.song, on, lengthOf(p)]);
  if (el.dataset.now === now) return;
  el.dataset.now = now;
  const total = lengthOf(p) || 1;
  const rows: number[] = [];
  el.replaceChildren(
    ...songs.map((s) => {
      let row = rows.findIndex((end) => end <= s.start + 0.05);
      if (row < 0) row = rows.length;
      rows[row] = s.start + s.duration;
      const b = h('button', { class: `song${s.fresh ? ' fresh' : ''}${q && open!.song === s.id ? ' on' : ''}${s.level ? '' : ' off'}`, type: 'button', disabled: !on, 'aria-label': `Música ${s.name}`, 'data-testid': 'phone-song', onclick: () => pickSong(p, s.id) }, h('span', {}, `♪ ${s.name}`));
      b.style.left = `${(s.start / total) * 100}%`;
      b.style.width = `${(s.duration / total) * 100}%`;
      b.style.top = `${row * 30}px`;
      return b;
    }),
  );
  el.style.height = `${rows.length * 30}px`;
}
function pickSong(p: PhoneProject, id: string | undefined): void {
  if (p.changed) return toast('O projeto mudou no notebook. Toque em Atualizar antes.');
  open!.cutting = 'music';
  open!.song = id;
  draw();
}

/** Um controle de arrastar: o número anda com o dedo, e só ao soltar a tela guarda. */
function slider(label: string, value: number, max: number, text: (v: number) => string, set: (v: number) => void, testid: string, step = 1): HTMLElement {
  const shown = h('b', {}, text(value));
  const input = h('input', { type: 'range', min: '0', max: String(max), step: String(step), 'aria-label': label, 'data-testid': testid, oninput: () => (shown.textContent = text(Number(input.value))), onchange: () => set(Number(input.value)) });
  input.value = String(value);
  return h('label', { class: 'slide' }, h('span', {}, label), input, shown);
}
const percent = (v: number) => `${v}%`;

function musicTab(p: PhoneProject, q: Quick, save: (q: Quick) => void, here: (then: (at: number) => void) => () => void): Child[] {
  const songs = songsOf(p, q);
  const s = songs.find((x) => x.id === open!.song);
  const change = (c: { level?: number; start?: number; from?: number; gone?: true }) => {
    if (!s) return;
    if (!s.fresh) return save({ ...q, songs: { ...q.songs, [s.id]: { ...q.songs?.[s.id], ...c } } });
    if (c.gone) soundFiles.delete(s.id);
    save({ ...q, add: c.gone ? q.add!.filter((a) => a.key !== s.id) : q.add!.map((a) => (a.key === s.id ? { ...a, ...c } : a)) });
  };
  return [
    h(
      'div',
      { class: 'chips' },
      h('button', { class: 'chip', type: 'button', 'data-testid': 'phone-music-add', onclick: here((at) => addSheet(p, at)) }, '+ Pôr aqui'),
      ...songs.map((x) => h('button', { class: `chip name${x === s ? ' on' : ''}`, type: 'button', onclick: () => pickSong(p, x === s ? undefined : x.id) }, `♪ ${x.name}`)),
    ),
    s && slider('Música', s.level, Math.max(100, s.level), percent, (level) => change({ level }), 'phone-music-level'),
    p.sound?.video !== undefined && slider('Vídeo', q.video ?? p.sound.video, PHONE_MAX_LEVEL, percent, (video) => save({ ...q, video }), 'phone-video-level'),
    s && s.from !== undefined && !!s.total && s.total > 3 && slider('Trecho', s.from, Math.floor(s.total - 1), phoneClock, (from) => change({ from }), 'phone-music-from', 0.5),
    s && h('div', { class: 'foot-row' }, (s.fresh || s.from !== undefined) && h('button', { class: 'btn small', type: 'button', 'data-testid': 'phone-music-here', onclick: here((start) => change({ start: Math.min(start, Math.max(0, lengthOf(p) - 0.5)) })) }, 'Começa aqui'), h('button', { class: 'btn small bad', type: 'button', 'data-testid': 'phone-music-gone', onclick: () => change({ gone: true }) }, 'Tirar')),
  ];
}

/** De onde vem a música: do celular, dos Meus sons do notebook ou de um link. */
function addSheet(p: PhoneProject, at: number): void {
  const q = quickOf(p);
  if ((q.add?.length ?? 0) >= PHONE_MAX_ADDS) return toast(`São até ${PHONE_MAX_ADDS} músicas por vez.`);
  const put = (a: Partial<NewSong> & { name: string }, key = newId()) => {
    write(`corte:${p.id}`, { ...q, add: [...(q.add ?? []), { key, start: Math.min(at, Math.max(0, lengthOf(p) - 0.5)), from: 0, level: 50, ...a }] });
    closeSheet();
    pickSong(p, key);
  };
  const input = h('input', { type: 'file', accept: 'audio/*', hidden: true, 'data-testid': 'phone-music-file' });
  input.addEventListener('change', () => {
    const from = input.files?.[0];
    if (!from) return;
    const ext = /\.([a-z0-9]+)$/i.exec(from.name)?.[1].toLowerCase() ?? '';
    const n = Math.max(0, ...(q.add ?? []).map((a) => Number(/\d+/.exec(a.file ?? '')?.[0] ?? 0))) + 1;
    const file = [ext, TYPES[from.type]].map((e) => `f${n}.${e}`).find((x) => PHONE_FILE.test(x));
    if (!file) return toast(`O Diretor não abre ${from.name}.`);
    const key = newId();
    const el = new Audio(URL.createObjectURL(from));
    el.preload = 'auto';
    el.addEventListener('loadedmetadata', () => {
      const now = quickOf(p);
      if (!Number.isFinite(el.duration) || !now.add?.some((a) => a.key === key)) return;
      write(`corte:${p.id}`, { ...now, add: now.add.map((a) => (a.key === key ? { ...a, total: el.duration } : a)) });
      draw();
    });
    soundFiles.set(key, { from, el, at: 0 });
    put({ name: from.name.replace(/\.[a-z0-9]{2,5}$/i, ''), file }, key);
  });
  const link = h('input', { type: 'url', placeholder: 'Link da música', 'aria-label': 'Link da música', 'data-testid': 'phone-music-link' });
  const byLink = () => {
    const url = link.value.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) return toast('O link precisa começar com https://');
    put({ name: 'Música do link', link: url });
  };
  const mine = view?.sounds ?? [];
  openSheet(
    h('b', {}, `Pôr música em ${phoneClock(at)}`),
    h('button', { class: 'btn', type: 'button', 'data-testid': 'phone-music-phone', onclick: () => input.click() }, 'Do celular'),
    input,
    mine.length > 0 && h('small', {}, 'Meus sons'),
    mine.length > 0 && h('div', { class: 'chips scroll' }, ...mine.map((m) => h('button', { class: 'chip name', type: 'button', 'data-testid': 'phone-music-mine', onclick: () => put({ name: m.name, mine: m.id, ...(m.secs ? { total: m.secs } : {}) }) }, m.name))),
    h('div', { class: 'foot-row' }, link, h('button', { class: 'btn small', type: 'button', 'data-testid': 'phone-music-link-go', onclick: byLink }, 'Pôr')),
    h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Cancelar'),
  );
}

/** As músicas novas daqui tocam junto com o vídeo, no volume escolhido, para a pessoa acertar antes de mandar. */
function hear(video: HTMLVideoElement): void {
  const p = open?.play?.video === video ? find(open.id) : undefined;
  const q = p && open!.cutting ? quickOf(p) : null;
  // Com música já misturada no vídeo, abaixar aqui abaixaria ela também: aí só dá para ouvir depois de aplicar.
  const k = q?.video !== undefined && p?.sound?.video && !p.sound.music?.length ? Math.min(1, (q.video / p.sound.video) ** 2) : 1;
  if (video.volume !== k) video.volume = k;
  for (const [key, f] of soundFiles) {
    const a = q?.add?.find((x) => x.key === key);
    const want = a ? a.from + video.currentTime - a.start : -1;
    if (!a || video.paused || video.seeking || want < a.from || want >= (f.el.duration || 0)) {
      if (!f.el.paused) f.el.pause();
      continue;
    }
    f.el.volume = Math.min(1, (a.level / 100) ** 2);
    const off = Math.abs(f.el.currentTime - want);
    // Acertar toda hora faria a música soluçar num celular simples.
    if (f.el.paused || (off > 0.25 && performance.now() - f.at > 1500)) {
      f.el.currentTime = want;
      f.at = performance.now();
      if (f.el.paused) void f.el.play().catch(() => undefined);
    }
  }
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
  gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  mark: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><path d="M12 6.8v5.4M9.3 9.5h5.4"/>',
  cut: '<circle cx="6" cy="6.5" r="2.8"/><circle cx="6" cy="17.5" r="2.8"/><path d="M8.3 8.2 20 17M8.3 15.8 20 7"/>',
  music: '<path d="M9 17.5V5.5l10-2v12"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>',
  fx: '<path d="M11 4l1.9 5.1L18 11l-5.1 1.9L11 18l-1.9-5.1L4 11l5.1-1.9z"/><path d="M18.5 15.5v5M16 18h5"/>',
  ask: '<path d="M5 4.5h14a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-7L7.5 20v-3.5H5A1.5 1.5 0 0 1 3.5 15V6A1.5 1.5 0 0 1 5 4.5z"/><path d="M8 9h8M8 12.5h5"/>',
  cover: '<rect x="4" y="4" width="16" height="16" rx="2.5"/><circle cx="9" cy="9.5" r="1.6"/><path d="M4.5 17l5-4.5 3.5 3 2.5-2 4 3.5"/>',
  save: '<path d="M12 4v11M7.5 11l4.5 4.5L16.5 11M5 20h14"/>',
};
/** Um botão da fileira de baixo: o desenho e o nome. */
function icon(name: keyof typeof ICONS): HTMLElement {
  const i = h('i');
  i.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return i;
}
function tool(name: keyof typeof ICONS, label: string, props: Record<string, unknown>): HTMLElement {
  return props.href ? h('a', props, icon(name), label) : h('button', { type: 'button', ...props }, icon(name), label);
}

function drawBelow(p: PhoneProject): void {
  if (!open) return;
  const j = jobOf(p);
  const d = draftNow(p);
  const el = open.below;
  const last = p.last;
  const wait = !j && !planOf(p) ? askOf(p) : undefined;
  if (!wait) open.asking = undefined;
  const result = !j && !wait && !planOf(p) && last && !seen(last) ? last : null;
  // Com um pedido andando, o vídeo daqui vai mudar: marcar nele apontaria para o lugar errado do novo.
  const marking = !j && !result && !!open.play && (!wait || !!open.asking);
  const q = marking && open.cutting ? quickOf(p) : null;
  drawPins(p, marking && !q ? d.marks : []);
  drawCuts(p, q);
  drawSongs(p, q, marking);
  if (!q) delete el.dataset.now;
  const mark = tool('mark', 'Marcar', { class: 'pri', 'data-testid': 'phone-mark', onclick: () => markSheet(p.id, null) });
  const general = { 'data-testid': 'phone-general', onclick: () => generalSheet(p.id) };
  const cut = (to: Panel) => () => {
    if (p.changed) return toast('O projeto mudou no notebook. Toque em Atualizar antes de cortar.');
    open!.cutting = to;
    draw();
  };
  const save = open.play && !j ? outTools(p) : [];
  root.classList.toggle('cutting', !!q);
  open.tools.replaceChildren(...(q ? [] : wait ? (marking ? [mark, tool('ask', 'Pedido', general)] : []) : marking ? [mark, tool('cut', 'Cortar', { 'data-testid': 'phone-cut', onclick: cut('cut') }), tool('music', 'Música', { 'data-testid': 'phone-music', onclick: cut('music') }), tool('fx', 'Efeitos', { 'data-testid': 'phone-fx', onclick: cut('fx') }), tool('ask', 'Pedido', general), ...save] : save));
  if (j) return el.replaceChildren(workPanel(j));
  if (result) {
    const [box, foot] = resultPanel(p, result);
    return el.replaceChildren(...[box, sideNote(p, ['final']), foot].filter((c): c is Node => !!c));
  }
  if (wait && !open.asking) return el.replaceChildren(...askPanel(p, wait));
  if (q) return quickPanel(p, q);
  const out: Child[] = [!j && planPanel(p)];
  if (!p.duration) out.push(h('div', { class: 'note' }, h('b', {}, 'Este projeto está vazio'), h('span', {}, 'Conte em “Pedido geral” o vídeo que você quer, e a IA monta.')));
  else if (!open.play)
    out.push(h('div', { class: 'note' }, h('b', {}, 'Este projeto ainda não tem vídeo no celular')), h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-make-video', onclick: () => void send({ project: p.id, kind: 'video' }) }, 'Gerar o vídeo'));
  else {
    if (p.changed)
      out.push(h('div', { class: 'note row' }, h('span', {}, 'O projeto mudou no notebook depois deste vídeo.'), h('button', { class: 'btn small', type: 'button', onclick: () => void send({ project: p.id, kind: 'video' }) }, 'Atualizar')));
    out.push(sideNote(p, ['final']));
  }
  if (d.marks.length && d.version && p.version && d.version !== p.version) out.push(h('p', { class: 'hint' }, `Estas marcações foram feitas na versão ${d.version}.`));
  for (const m of d.marks)
    out.push(h('button', { class: 'mark', type: 'button', 'data-testid': 'phone-mark-row', onclick: () => markSheet(p.id, m) }, badge(m.n), h('span', {}, m.text || h('em', {}, 'Sem texto: explique por áudio'), h('small', {}, phoneClock(m.at)))));
  if (d.general || d.style) out.push(h('button', { class: 'mark', type: 'button', onclick: () => generalSheet(p.id) }, h('span', { class: 'n all' }, '★'), h('span', {}, d.general || 'Só o estilo', h('small', {}, d.style ? `No vídeo todo · estilo ${d.style}` : 'No vídeo todo'))));
  const n = size(d);
  if (d.talked) {
    out.push(
      h('p', { class: 'hint', 'data-testid': 'phone-talked' }, 'Cole no chat do Claude e explique por áudio.'),
      h('div', { class: 'foot' }, h('button', { class: 'btn', type: 'button', 'data-testid': 'phone-clear', onclick: () => (write(`pedido:${p.id}`, null), draw()) }, 'Limpar'), h('button', { class: 'btn pri', type: 'button', onclick: () => void copy(talkText(p, d)).then(copied) }, 'Copiar de novo')),
    );
    return el.replaceChildren(...out.filter((c): c is Node => !!c));
  }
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
  return [
    tool('cover', 'Capa', { href: `#c/${p.id}`, 'data-testid': 'phone-cover' }),
    j
      ? tool('save', j.paused ? 'Pausado' : `${finalPart(j)}%`, { class: 'work', href: '#baixados', 'data-testid': 'phone-final-work' })
      : tool('save', 'Baixar', { class: finalsOf(p).some((f) => f.version === p.version) ? 'ok' : '', 'data-testid': 'phone-final', onclick: () => finalSheet(p.id) }),
  ];
}

const volumeName = (v?: PhoneVolume): string => PHONE_VOLUMES.find((x) => x.id === v)?.label ?? '';
/** Baixar: com que som, e um botão só. Sai sempre na melhor qualidade, sem dizer. O vídeo desce sozinho quando fica pronto. */
function finalSheet(id: string): void {
  const p = find(id);
  if (!p?.version) return;
  let volume = read<PhoneVolume>('som', PHONE_VOLUMES[0].id);
  const foot = h('div', { class: 'foot' });
  const chips = h('div', { class: 'chips three' });
  const show = () => {
    chips.replaceChildren(
      ...PHONE_VOLUMES.map((v) => h('button', { class: `chip${v.id === volume ? ' on' : ''}`, type: 'button', 'data-testid': `phone-volume-${v.id}`, onclick: () => ((volume = v.id), write('som', volume), show()) }, v.label)),
    );
    const ready = finalsOf(p).find((f) => f.version === p.version && (f.volume ?? PHONE_VOLUMES[0].id) === volume);
    foot.replaceChildren(
      h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Cancelar'),
      ready ? getFinal(p, ready, `Baixar · ${mb(ready.bytes)}`) : h('button', { class: 'btn pri wide', type: 'button', 'data-testid': 'phone-final-go', onclick: () => void askFinal(p, volume) }, 'Baixar'),
    );
  };
  show();
  openSheet(
    h('b', {}, 'Baixar o vídeo para postar'),
    chips,
    p.changed && h('small', { class: 'bad', 'data-testid': 'phone-final-old' }, 'O projeto mudou no notebook. Para levar a mudança, toque em Atualizar antes.'),
    foot,
  );
}

async function askFinal(p: PhoneProject, volume: PhoneVolume): Promise<void> {
  const same = sideOf(p).find((j) => j.kind === 'final' && j.volume === volume && j.of === p.version);
  location.hash = '#baixados';
  gallery = 'videos';
  if (same) return;
  const id = newId();
  wanted.set(id, { volume, of: p.version! });
  write('sozinhos', [...read<string[]>('sozinhos', []), id].slice(-10));
  await send({ project: p.id, kind: 'final', version: p.version!, volume }, id);
}

// ---------- os baixados ----------
/** O que já desceu para este celular. */
const savedIds = (): string[] => read('baixados', []);
const markSaved = (id: string): void => write('baixados', [...savedIds().filter((x) => x !== id), id].slice(-200));
const finalPath = (p: PhoneProject, f: PhoneFinal): [string, string] => {
  const name = `${p.name}${f.volume && f.volume !== PHONE_VOLUMES[0].id ? ` - ${volumeName(f.volume)}` : ''}.mp4`;
  return [download(`/api/final/${p.id}/${f.id}.mp4`, name), name];
};
function getFinal(p: PhoneProject, f: PhoneFinal, label: string): HTMLElement {
  const [href, name] = finalPath(p, f);
  return h('a', { class: 'btn pri wide', href, download: name, 'data-testid': 'phone-final-get', onclick: () => (markSaved(f.id), setTimeout(() => (closeSheet(), draw()), 300)) }, label);
}
/** O vídeo que a pessoa pediu daqui desce sozinho quando fica pronto, com o Diretor aberto no celular. */
function saveAlone(): void {
  const ids = read<string[]>('sozinhos', []);
  if (!ids.length || !fresh || !view || document.hidden) return;
  const waiting = new Set([...view.inbox.map((x) => x.id), ...view.projects.flatMap((p) => (p.side ?? []).map((j) => j.id))]);
  const left = ids.filter((id) => waiting.has(id));
  if (left.length === ids.length) return;
  write('sozinhos', left);
  for (const p of view.projects)
    for (const f of finalsOf(p))
      if (ids.includes(f.id) && !waiting.has(f.id)) {
        const [href, name] = finalPath(p, f);
        const a = h('a', { href, download: name });
        document.body.append(a);
        a.click();
        a.remove();
        markSaved(f.id);
        toast(`Baixando ${p.name} para o celular.`);
      }
  draw();
}

/** Excluir pede um segundo toque no mesmo botão. */
function removeButton(p: PhoneProject, id: string, testid: string): HTMLElement {
  const b = h('button', { class: 'btn bad', type: 'button', 'data-testid': testid }, 'Excluir');
  b.addEventListener('click', () => {
    if (b.classList.contains('sure')) return void control(p.id, id, 'delete');
    b.classList.add('sure');
    b.textContent = 'Excluir mesmo?';
  });
  return b;
}

let gallery: 'videos' | 'covers' = 'videos';
/** Projetos ou Baixados, logo embaixo do título. */
function areas(saved: boolean): HTMLElement {
  const job = (view?.projects ?? []).flatMap(sideOf).find((j) => j.kind === 'final' && !j.paused);
  return h('nav', { class: 'areas' }, h('a', { class: saved ? '' : 'on', href: '#', onclick: (e: Event) => (e.preventDefault(), home()) }, 'Projetos'), h('a', { class: saved ? 'on' : '', href: '#baixados', 'data-testid': 'phone-saved' }, `Baixados${job ? ` · ${finalPart(job)}%` : ''}`));
}

const more = (onclick: () => void): HTMLElement => h('button', { class: 'more', type: 'button', 'aria-label': 'Opções', 'data-testid': 'phone-more-menu', onclick: (e: Event) => (e.stopPropagation(), onclick()) }, '⋮');
function savedScreen(): void {
  const projects = view?.projects ?? [];
  const had = savedIds();
  const tab = (to: typeof gallery, label: string) => h('button', { class: `chip${gallery === to ? ' on' : ''}`, type: 'button', 'data-testid': `phone-saved-${to}`, onclick: () => ((gallery = to), draw()) }, label);
  const thumb = (p: PhoneProject) => (p.thumb ? h('img', { src: `/api/thumb/${p.id}.jpg?v=${p.thumb}`, alt: '' }) : h('span', { class: 'nothumb' }));
  const tiles: { at: number; el: HTMLElement }[] = [];
  const add = (at: number, testid: string, onclick: () => void, ...children: Child[]) => tiles.push({ at, el: h('div', { class: 'tile', 'data-testid': testid, onclick }, ...children, more(onclick)) });
  if (gallery === 'videos')
    for (const p of projects) {
      for (const j of sideOf(p).filter((x) => x.kind === 'final')) {
        add(Number.MAX_SAFE_INTEGER - j.at, 'phone-saved-job', () => jobSheet(p, j), h('div', { class: 'pic wait' }, thumb(p), h('b', {}, `${finalPart(j)}%`)), bar(j), h('span', {}, p.name), h('small', {}, sideText(j)));
      }
      const bad = p.sideLast;
      if (bad?.kind === 'final' && bad.step === 'failed' && read(`visto-lado:${p.id}`, '') !== bad.id) add(bad.endedAt ?? bad.at, 'phone-saved-bad', () => badSheet(p, bad), h('div', { class: 'pic wait' }, thumb(p)), h('span', {}, p.name), h('small', { class: 'bad' }, 'Não deu certo'));
      for (const f of finalsOf(p)) add(f.at, 'phone-saved-video', () => finalMenu(p, f), h('div', { class: 'pic' }, thumb(p), had.includes(f.id) && h('em', {}, '✓')), h('span', {}, p.name), h('small', {}, [volumeName(f.volume), mb(f.bytes)].filter(Boolean).join(' · ')));
    }
  else for (const p of projects) for (const c of coversOf(p)) add(c.at, 'phone-saved-cover', () => coverSheet(p, c), h('div', { class: 'pic' }, h('img', { src: `/api/cover/${p.id}/${c.id}-p.jpg`, alt: '', loading: 'lazy' }), had.includes(c.id) && h('em', {}, '✓')), h('span', {}, p.name));
  // Só refaz quando algo muda: as imagens não piscam a cada consulta.
  const now = JSON.stringify([gallery, had, fresh, pcOn(), offline, projects.map((p) => [p.id, p.name, p.thumb, sideOf(p), finalsOf(p), coversOf(p), p.sideLast?.id, read(`visto-lado:${p.id}`, '')])]);
  const old = root.querySelector<HTMLElement>('.saved');
  if (old?.dataset.now === now) return;
  const grid = h('main', { class: `saved${gallery === 'covers' ? ' caps' : ''}` }, ...tiles.sort((a, b) => b.at - a.at).map((t) => t.el));
  grid.dataset.now = now;
  if (!tiles.length) grid.append(h('p', { class: 'empty' }, gallery === 'videos' ? 'Nenhum vídeo ainda. Abra um projeto e toque em Baixar.' : 'Nenhuma capa ainda. Abra um projeto e toque em Capa.'));
  const y = scrollY;
  root.replaceChildren(h('header', {}, h('h1', {}, 'Baixados'), status()), areas(true), h('div', { class: 'chips kinds' }, tab('videos', 'Vídeos'), tab('covers', 'Capas')), grid);
  scrollTo(0, y);
}

/** Os três pontinhos de um vídeo que ainda está sendo feito. */
function jobSheet(p: PhoneProject, j: PhoneJob): void {
  openSheet(
    h('b', {}, p.name),
    h('small', {}, [volumeName(j.volume), sideText(j)].filter(Boolean).join(' · ')),
    h('button', { class: 'btn', type: 'button', 'data-testid': 'phone-job-pause', onclick: () => void control(p.id, j.id, j.paused ? 'resume' : 'pause') }, j.paused ? 'Continuar' : 'Pausar'),
    h('button', { class: 'btn bad', type: 'button', 'data-testid': 'phone-job-cancel', onclick: () => void control(p.id, j.id, 'cancel') }, 'Cancelar o vídeo'),
    h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Fechar'),
  );
}
function badSheet(p: PhoneProject, j: PhoneJob): void {
  const ok = () => {
    write(`visto-lado:${p.id}`, j.id);
    closeSheet();
    draw();
  };
  openSheet(h('b', {}, p.name), h('span', { class: 'bad' }, j.note ?? 'Não deu certo.'), h('button', { class: 'btn', type: 'button', onclick: ok }, 'Tirar da lista'));
}
/** Os três pontinhos de um vídeo pronto. */
function finalMenu(p: PhoneProject, f: PhoneFinal): void {
  const day = new Date(f.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  openSheet(
    h('b', {}, p.name),
    h('small', {}, [volumeName(f.volume), mb(f.bytes), day].filter(Boolean).join(' · ')),
    h('div', { class: 'foot' }, getFinal(p, f, savedIds().includes(f.id) ? 'Baixar de novo' : 'Baixar')),
    removeButton(p, f.id, 'phone-saved-delete'),
    h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Fechar'),
  );
}

// ---------- a capa ----------
/** A capa que a pessoa acabou de pedir: abre sozinha quando chega. */
let awaited = '';
/** A imagem do instante pedido, tirada do vídeo leve: aparece no lugar da capa até a de verdade chegar. */
let awaitedPic = '';
let withCaptions = false;

function coverScreen(p: PhoneProject): void {
  const src = srcOf(p);
  if (!src) return swap(`#p/${p.id}`);
  root.classList.add('edit');
  if (!open || !open.cover || open.id !== p.id || open.src !== src || !root.contains(open.below)) {
    const title = h('h1', {}, 'Capa');
    const below = h('section', { class: 'below' });
    // Um quadro por toque: a capa é uma imagem só.
    const play = player(src, p, 1 / 30);
    const here = h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-cover-here', onclick: () => void askCover(p.id) });
    open = { id: p.id, cover: true, src, play, below, tools: h('nav'), side: h('span'), title };
    root.replaceChildren(h('header', {}, h('button', { class: 'back', type: 'button', 'aria-label': 'Voltar', onclick: back }, '‹'), title), play.stage, play.bar, h('section', { class: 'below picker' }, here), below);
  }
  const jobs = sideOf(p).filter((j) => j.kind !== 'final');
  const covers = coversOf(p);
  // Uma capa por vez: o botão espera a que está sendo feita, e um toque repetido não pede outra.
  const making = jobs.find((j) => j.kind === 'cover');
  const here = root.querySelector<HTMLButtonElement>('[data-testid=phone-cover-here]')!;
  here.disabled = !!making;
  here.classList.toggle('making', !!making);
  if (making) delete here.dataset.markHere;
  else here.dataset.markHere = 'Capa daqui';
  here.textContent = making ? 'Fazendo a capa…' : `Capa daqui · ${phoneClock(open.play!.now())}`;
  // Só refaz quando algo muda: as imagens não piscam a cada consulta.
  const now = JSON.stringify([jobs, covers, p.sideLast?.id, read(`visto-lado:${p.id}`, ''), p.captions, pcOn()]);
  if (open.below.dataset.now === now) return;
  open.below.dataset.now = now;
  const ideas = phoneTall(p) && h('button', { class: 'btn', type: 'button', disabled: jobs.some((j) => j.kind === 'covers'), 'data-testid': 'phone-cover-ideas', onclick: () => ideasSheet(p.id) }, 'Pedir sugestões à IA');
  const keep = h('input', { type: 'checkbox', checked: withCaptions, onchange: () => (withCaptions = keep.checked), 'data-testid': 'phone-cover-captions' });
  open.below.replaceChildren(
    ...[
      p.captions && h('label', { class: 'check' }, keep, 'Deixar a legenda na capa'),
      // Com uma capa sendo feita, o lugar dela vem logo embaixo do botão.
      !making && ideas,
      ...jobs.map((j) =>
        h(
          'div',
          { class: 'note row', 'data-testid': 'phone-cover-work' },
          h('div', { class: 'going' }, h('p', { class: 'working' }, sideText(j)), bar(j)),
          j !== making && h('button', { class: 'btn small', type: 'button', 'data-testid': 'phone-cover-stop', onclick: () => void control(p.id, j.id, 'cancel') }, 'Cancelar'),
        ),
      ),
      sideNote(p, ['cover', 'covers']),
      covers.length > 0 || making
        ? h(
            'div',
            { class: 'covers' },
            making && coming(p, making),
            ...covers.map((c) => {
              const b = h('button', { type: 'button', 'data-testid': 'phone-cover-tile', 'aria-label': `Capa de ${phoneClock(c.time)}`, onclick: () => coverSheet(p, c) }, h('img', { src: `/api/cover/${p.id}/${c.id}-p.jpg`, alt: '', loading: 'lazy' }));
              b.style.aspectRatio = `${c.width} / ${c.height}`;
              return b;
            }),
          )
        : null,
      making && ideas,
    ].filter((c): c is HTMLElement => !!c),
  );
  const got = covers.find((c) => c.id === awaited);
  if (got) {
    awaited = '';
    coverSheet(p, got);
  }
}

/** O lugar da capa que está sendo feita. */
function coming(p: PhoneProject, j: PhoneJob): HTMLElement {
  const tile = h('button', { type: 'button', class: 'coming', 'aria-label': 'Desistir desta capa', 'data-testid': 'phone-cover-coming', onclick: () => void control(p.id, j.id, 'cancel') }, awaited === j.id && awaitedPic && h('img', { src: awaitedPic, alt: '' }), h('b', {}, '×'));
  tile.style.aspectRatio = phoneTall(p) ? '9 / 16' : `${p.width} / ${p.height}`;
  return tile;
}
/** O quadro que está na tela agora, pequeno. */
function picture(video: HTMLVideoElement): string {
  const c = document.createElement('canvas');
  c.width = 240;
  c.height = Math.round((240 * video.videoHeight) / Math.max(1, video.videoWidth));
  try {
    c.getContext('2d')!.drawImage(video, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  } catch {
    return '';
  }
}

async function askCover(id: string): Promise<void> {
  const p = find(id);
  if (!p?.version || !open?.play) return;
  if (!open.play.video.readyState) return toast('Espere o vídeo terminar de baixar.');
  if (sideOf(p).some((j) => j.kind === 'cover')) return;
  open.play.video.pause();
  awaited = newId();
  awaitedPic = picture(open.play.video);
  await send({ project: id, kind: 'cover', version: p.version, time: open.play.now(), ...(p.captions && withCaptions ? { captions: true } : {}) }, awaited);
}

function ideasSheet(id: string): void {
  const p = find(id);
  if (!p?.version) return;
  const field = h('textarea', { rows: 3, maxLength: PHONE_MAX_TEXT, placeholder: 'Como você quer a capa? Pode deixar vazio.', 'data-testid': 'phone-cover-wish' });
  let count = Math.min(PHONE_MAX_COVERS, Math.max(1, read('quantas', 3)));
  const shown = h('b', { 'data-testid': 'phone-cover-count' }, String(count));
  const by = (d: number) => () => {
    count = Math.min(PHONE_MAX_COVERS, Math.max(1, count + d));
    shown.textContent = String(count);
    write('quantas', count);
  };
  const go = async () => {
    unsent.delete(`capas:${id}`);
    closeSheet();
    await send({ project: id, kind: 'covers', version: p.version!, general: field.value.trim(), count });
  };
  openSheet(
    h('b', {}, 'Sugestões da IA'),
    field,
    h('div', { class: 'count' }, h('span', {}, 'Quantas capas'), h('button', { type: 'button', 'aria-label': 'Menos uma', 'data-testid': 'phone-cover-fewer', onclick: by(-1) }, '−'), shown, h('button', { type: 'button', 'aria-label': 'Mais uma', 'data-testid': 'phone-cover-more', onclick: by(1) }, '+')),
    h('div', { class: 'foot' }, h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Cancelar'), h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-cover-ask', onclick: () => void go() }, 'Pedir')),
  );
  keepText(`capas:${id}`, field);
}

/** A capa está quase: a pessoa diz o detalhe, e a ajustada entra ao lado desta. */
function fixSheet(p: PhoneProject, c: PhoneCover): void {
  const field = h('textarea', { rows: 3, maxLength: PHONE_MAX_TEXT, placeholder: 'O que mudar nesta capa?', 'data-testid': 'phone-cover-fix-text' });
  const go = async () => {
    const wish = field.value.trim();
    if (!wish) return field.focus();
    const id = newId();
    awaited = `${id}-1`;
    unsent.delete(`ajuste:${c.id}`);
    closeSheet();
    location.hash = `#c/${p.id}`;
    await send({ project: p.id, kind: 'covers', version: p.version!, general: wish, fix: c.id }, id);
  };
  openSheet(
    h('b', {}, 'Ajustar a capa'),
    field,
    h('div', { class: 'foot' }, h('button', { class: 'btn', type: 'button', onclick: () => coverSheet(p, c) }, 'Cancelar'), h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-cover-fix-go', onclick: () => void go() }, 'Pedir')),
  );
  keepText(`ajuste:${c.id}`, field);
  field.focus();
}

function coverSheet(p: PhoneProject, c: PhoneCover): void {
  const name = `${p.name} - capa ${phoneClock(c.time).replace(/:/g, '.')}.jpg`;
  const path = `/api/cover/${p.id}/${c.id}.jpg`;
  openSheet(
    h('img', { class: 'big-cover', src: path, alt: c.text ?? '', 'data-testid': 'phone-cover-big' }),
    c.why && h('span', {}, c.why),
    h('small', {}, `${phoneClock(c.time)} do vídeo · ${c.width}×${c.height}`),
    h(
      'div',
      { class: 'foot' },
      removeButton(p, c.id, 'phone-cover-delete'),
      h('button', { class: 'btn', type: 'button', 'data-testid': 'phone-cover-fix', onclick: () => fixSheet(p, c) }, 'Ajustar'),
      location.hash === '#baixados' && h('a', { class: 'btn', href: `#c/${p.id}`, 'data-testid': 'phone-cover-change' }, 'Trocar'),
    ),
    h('div', { class: 'foot' }, h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Fechar'), h('a', { class: 'btn pri', href: download(path, name), download: name, 'data-testid': 'phone-cover-get', onclick: () => (markSaved(c.id), setTimeout(draw, 300)) }, savedIds().includes(c.id) ? 'Baixar de novo' : 'Baixar capa')),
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
  return h(
    'div',
    { class: 'work-panel', 'data-testid': 'phone-work' },
    h('b', {}, j.kind === 'restore' ? 'Voltando de versão' : j.kind === 'video' ? 'Preparando o vídeo' : 'Pedido enviado'),
    h('span', {}, jobText(j)),
    bar(j),
    j.shot && h('figure', {}, h('img', { src: `/api/cover/${j.project}/agora.jpg?v=${j.shot.v}`, alt: '', 'data-testid': 'phone-shot' }), h('figcaption', {}, `Como está ficando · ${phoneClock(j.shot.at)}`)),
    j.log && h('ul', { 'data-testid': 'phone-log' }, ...j.log.map((l) => h('li', {}, l))),
  );
}

/** O Claude de fora ainda está neste vídeo: quantas partes entraram, e se ele parou de dar notícia. */
function planOf(p: PhoneProject): { text: string; quiet: boolean; done: number; total: number } | null {
  if (!p.plan || read(`parado:${p.id}`, 0) === p.plan.at) return null;
  const items = p.plan.items;
  const done = items.filter((x) => x.done).length;
  const silent = (view?.now ?? Date.now()) - p.plan.at;
  if (!items.length) return silent < PHONE_WORK_MS ? { text: 'IA trabalhando', quiet: false, done: 0, total: 1 } : null;
  if (done === items.length) return null;
  const quiet = silent > PHONE_PLAN_QUIET_MS;
  const min = Math.round(silent / 60_000);
  return { text: quiet ? `Sem notícia da IA há ${min < 90 ? `${min} min` : `${Math.round(min / 60)} h`}` : `IA trabalhando · ${done} de ${items.length}`, quiet, done, total: items.length };
}
function planBar(p: PhoneProject): HTMLElement {
  const { done, total, quiet } = planOf(p)!;
  return h('div', { class: `parts${quiet ? ' quiet' : ''}` }, ...Array.from({ length: total }, (_, i) => h('i', { class: i < done ? 'ok' : i === done ? 'now' : '' })));
}
function planPanel(p: PhoneProject): HTMLElement | null {
  const now = planOf(p);
  if (!now) return null;
  const next = p.plan!.items.findIndex((x) => !x.done);
  return h('div', { class: 'plan', 'data-testid': 'phone-plan' }, h('b', { class: now.quiet ? 'quiet' : '' }, now.text), planBar(p), h('ul', {}, ...p.plan!.items.map((x, i) => h('li', { class: x.done ? 'ok' : i === next && !now.quiet ? 'now' : '' }, x.text))), p.last?.note && h('p', {}, p.last.note), now.quiet && h('button', { class: 'btn small', type: 'button', 'data-testid': 'phone-plan-ok', onclick: () => (write(`parado:${p.id}`, p.plan!.at), draw()) }, 'Entendi'));
}

/** O que a IA respondeu, marcação por marcação. */
const said = (j: { answers?: PhoneAnswer[]; note?: string }): Child[] => [...(j.answers ?? []).map((a) => h('div', { class: 'answer' }, a.n ? badge(a.n) : h('span', { class: 'n all' }, '★'), h('span', {}, !a.ok && h('b', { class: 'bad' }, 'Não deu: '), a.text))), j.note && h('p', {}, j.note)];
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
      ...said(j),
    ),
    h('div', { class: 'foot' }, prev !== null && h('button', { class: 'btn', type: 'button', 'data-testid': 'phone-back-version', onclick: () => void restore(p, prev) }, `Voltar para a ${prev}`), h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-more', onclick: done }, 'Entendi')),
  ];
}

const askOf = (p: PhoneProject): PhoneAsk | undefined => (accepted.get(p.id) === p.version ? undefined : p.ask);
/** "Esperar meu ok": a mudança está no vídeo daqui, e só fica no projeto se a pessoa aceitar. */
function askPanel(p: PhoneProject, a: PhoneAsk): Node[] {
  const change = () => {
    open!.asking = true;
    draw();
  };
  return [
    h('div', { class: 'result', 'data-testid': 'phone-ask' }, h('b', {}, `Versão ${p.version} esperando o seu ok`), ...said(a)),
    h(
      'div',
      { class: 'foot three' },
      h('button', { class: 'btn', type: 'button', 'data-testid': 'phone-ask-no', onclick: () => void answerAsk(p, a, false) }, 'Recusar'),
      h('button', { class: 'btn', type: 'button', 'data-testid': 'phone-ask-change', onclick: change }, 'Pedir mudança'),
      h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-ask-yes', onclick: () => void answerAsk(p, a, true) }, 'Aceitar'),
    ),
  ];
}
async function answerAsk(p: PhoneProject, a: PhoneAsk, yes: boolean): Promise<void> {
  if (!yes) return restore(p, a.from);
  const version = p.version!;
  accepted.set(p.id, version);
  if (p.last) write(`visto:${p.id}`, p.last.id);
  if (!(await send({ project: p.id, kind: 'control', act: 'accept', target: phoneAskTarget(version) }))) accepted.delete(p.id);
  draw();
}

/** A versão que a pessoa aceitou aqui, até o notebook saber. */
const accepted = new Map<string, number>();
/** A escolha feita aqui vale na tela até o notebook buscar. */
let chosen: { on: boolean; by: string } | null = null;
const directNow = (): boolean => (chosen && view?.inbox.some((x) => x.id === chosen!.by) ? chosen.on : view?.direct !== false);

/** "Mudanças da IA": a mesma escolha do computador. */
function directSheet(): void {
  const now = directNow();
  const item = (on: boolean, label: string) => h('button', { class: `btn pick${on === now ? ' on' : ''}`, type: 'button', 'aria-pressed': String(on === now), 'data-testid': on ? 'phone-direct-on' : 'phone-direct-off', onclick: () => void setDirect(on) }, label);
  openSheet(h('b', {}, 'Mudanças da IA'), item(true, 'Aceitar tudo que a IA fizer'), item(false, 'Esperar meu ok'));
}
async function setDirect(on: boolean): Promise<void> {
  closeSheet();
  if (on === directNow()) return;
  const by = newId();
  chosen = { on, by };
  if (!(await send({ project: PHONE_NEW, kind: 'control', act: 'direct', target: on ? PHONE_DIRECT.on : PHONE_DIRECT.off }, by))) chosen = null;
  else toast(pcOn() ? 'Mudou no computador também.' : 'O notebook está desligado. Muda lá quando ele voltar.');
}

async function restore(p: PhoneProject, n: number): Promise<void> {
  if (await send({ project: p.id, kind: 'restore', version: n })) closeSheet();
  if (p.last) write(`visto:${p.id}`, p.last.id);
  draw();
}

// ---------- as folhas que sobem de baixo ----------
let sheet: HTMLElement | null = null;
/** O que a folha guarda quando a pessoa sai dela sem escolher (o voltar, um toque fora): o texto escrito não se perde. */
let onLeave: (() => void) | null = null;
function openSheet(...children: Child[]): void {
  closeSheet();
  sheet = h('div', { class: 'sheet-back', onclick: (e: Event) => e.target === sheet && leaveSheet() }, h('div', { class: 'sheet', role: 'dialog' }, ...children));
  document.body.append(sheet);
  settle();
}
function closeSheet(): void {
  sheet?.remove();
  sheet = onLeave = null;
  setTimeout(settle);
}
function leaveSheet(): void {
  const keep = onLeave;
  closeSheet();
  keep?.();
}
/** O que foi escrito numa folha de pedido e ainda não foi mandado. */
const unsent = new Map<string, string>();
const keepText = (key: string, field: HTMLTextAreaElement): void => {
  field.value = unsent.get(key) ?? '';
  onLeave = () => unsent.set(key, field.value);
};

// ---------- o voltar do celular ----------
/**
 * Cada tela, painel e folha aberta tem a sua entrada no histórico: o voltar do Android (e a setinha do alto) fecha só o de
 * cima. `n`: quantas entradas há antes desta (0: a lista). `layer`: quantas coisas estão abertas por cima da tela.
 */
interface Place {
  n: number;
  layer: number;
}
const here = (): Place => (history.state as Place | null) ?? { n: 1, layer: 0 };
const layers = (): number => (root.classList.contains('cutting') ? 1 : 0) + (open?.asking ? 1 : 0) + (sheet ? 1 : 0);
let last = here();
/** Um passo que a própria página deu, para tirar a entrada do que já fechou. */
let moving = 0;
function settle(): void {
  if (moving) return;
  const { n, layer } = here();
  const want = layers();
  for (let i = 1; i <= want - layer; i++) history.pushState((last = { n: n + i, layer: layer + i }), '');
  if (want >= layer) return;
  moving = window.setTimeout(() => (moving = 0), 600);
  history.go(want - layer);
}
/** Troca a tela de agora por outra, sem deixar a de agora para trás. */
const swap = (hash: string): void => {
  history.replaceState(here(), '', hash);
  closeSheet();
  scrollTo(0, 0);
  draw();
};
const back = (): void => (here().n > 0 ? history.back() : void (location.hash = ''));
const home = (): void => (here().n > 0 ? history.go(-here().n) : void (location.hash = ''));
addEventListener('popstate', () => {
  const ours = moving > 0;
  clearTimeout(moving);
  moving = 0;
  // Um endereço novo entra sem marca.
  if (!history.state) history.replaceState({ n: last.n + 1, layer: 0 }, '');
  last = here();
  if (!ours)
    while (layers() > last.layer) {
      if (sheet) leaveSheet();
      else {
        if (open) open.cutting = open.song = open.asking = undefined;
        draw();
      }
    }
  settle();
});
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
  onLeave = () => {
    const text = field.value.trim();
    if (text && text !== edit?.text) save(text);
  };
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
  const save = () => {
    saveDraft(p, { ...d, general: field.value.trim(), style, talked: undefined });
    closeSheet();
    draw();
  };
  openSheet(
    h('b', {}, 'Pedido para o vídeo todo'),
    field,
    chips.length > 0 && h('small', {}, 'Estilo (se quiser)'),
    chips.length > 0 && h('div', { class: 'chips' }, ...chips),
    h('div', { class: 'foot' }, h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Cancelar'), h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-general-save', onclick: save }, 'Salvar')),
  );
  onLeave = () => {
    if (field.value.trim() !== d.general || style !== d.style) save();
  };
  field.focus();
}

function versionsSheet(id: string): void {
  const p = find(id);
  if (!p) return;
  const busy = !!jobOf(p);
  const day = (t: number) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  openSheet(
    h('b', {}, 'Versões guardadas'),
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
  auto: boolean;
}
const blank = (): NewForm => ({ name: '', format: PHONE_FORMATS[0].id, general: '', style: '', link: '', auto: false });
/** Os arquivos escolhidos só existem com a página aberta; `sent`: os que já subiram, para uma nova tentativa não repetir. */
let picked: { id: string; files: { file: string; from: File }[]; sent: Set<string>; next: number } = { id: newId(), files: [], sent: new Set(), next: 1 };
/** O projeto que está saindo daqui: a tela dele aparece no toque e fica até ele nascer no notebook. `stopped`: o envio parou. */
let birth: { id: string; name: string; sent: number; total: number; stopped?: string; /** A internet falhou, e o pedaço vai de novo sozinho. */ shaky?: boolean; there?: true; form: NewForm } | null = null;
let quitSending: (() => void) | null = null;
/** O nome dos que acabaram de sair daqui, até o notebook responder. */
const sentNames = new Map<string, string>();
const TYPES: Record<string, string> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/3gpp': '3gp', 'video/x-matroska': 'mkv', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav' };

function newScreen(): void {
  if (root.querySelector('.new')) return;
  const f = { ...blank(), ...read<Partial<NewForm>>('novo', {}) };
  const keep = () => write('novo', f);
  const name = h('input', { type: 'text', value: f.name, maxLength: PHONE_MAX_NAME, placeholder: 'Nome do projeto', 'aria-label': 'Nome do projeto', 'data-testid': 'phone-new-name', oninput: () => ((f.name = name.value), keep()) });
  const general = h('textarea', { rows: 4, maxLength: PHONE_MAX_GENERAL, value: f.general, placeholder: 'Conte o vídeo que você quer', 'aria-label': 'O que você quer', 'data-testid': 'phone-new-general', oninput: () => ((f.general = general.value), keep()) });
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
  const formats = h('div', { class: 'formats' });
  const drawFormats = () => {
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
        h('div', { class: 'file', 'data-testid': 'phone-new-file' }, h('span', {}, x.from.name), h('small', {}, mb(x.from.size)), h('button', { type: 'button', 'aria-label': `Tirar ${x.from.name}`, onclick: () => ((picked.files = picked.files.filter((y) => y !== x)), drawFiles()) }, '×')),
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
  const go = h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-new-go', onclick: () => start(f) }, 'Criar projeto');
  drawFiles();
  root.replaceChildren(
    h('header', {}, h('button', { class: 'back', type: 'button', 'aria-label': 'Voltar', onclick: back }, '‹'), h('h1', {}, 'Novo projeto')),
    h(
      'main',
      { class: 'below new' },
      name,
      formats,
      h('small', {}, 'Quem edita'),
      h('div', { class: 'who', 'data-testid': 'phone-new-who' }, one([false, true], (a) => (a ? 'IA edita sozinha' : 'Eu marco antes'), String, () => String(f.auto), (v) => (f.auto = v === 'true'))),
      general,
      styles.length > 0 && h('small', {}, 'Estilo (se quiser)'),
      styles.length > 0 && one(styles, (s) => s, (s) => s, () => f.style, (v) => (f.style = f.style === v ? '' : v)),
      h('button', { class: 'btn', type: 'button', onclick: () => input.click() }, 'Vídeos e fotos do celular'),
      input,
      list,
      link,
      h('div', { class: 'foot' }, go),
    ),
  );
}

function start(f: NewForm): void {
  const name = f.name.trim();
  const link = f.link.trim();
  if (!name) return toast('Dê um nome ao projeto.');
  if (link && !/^https?:\/\/\S+$/i.test(link)) return toast('O link precisa começar com https://');
  if (f.auto && !f.general.trim() && !f.style) return toast('Para a IA editar sozinha, conte o vídeo que você quer ou escolha um estilo.');
  // O teclado aberto encolheria a tela nova.
  (document.activeElement as HTMLElement | null)?.blur();
  navigator.vibrate?.(12);
  birth = { id: picked.id, name, sent: 0, total: picked.files.reduce((t, x) => t + x.from.size, 0), form: { ...f, name, link, general: f.general.trim() } };
  scrollTo(0, 0);
  draw();
  void create();
}

/** Manda o material e o pedido. Um envio que parou continua daqui, sem repetir o que já foi. */
async function create(): Promise<void> {
  const m = birth!;
  const f = m.form;
  delete m.stopped;
  draw();
  const stop = new AbortController();
  quitSending = () => stop.abort();
  // A tela apagada pararia o envio.
  const awake = await navigator.wakeLock?.request('screen').catch(() => null);
  const mine = picked;
  let before = 0;
  try {
    for (const x of mine.files) {
      if (!mine.sent.has(x.file))
        await sendFile(
          mine.id,
          x.file,
          x.from,
          stop.signal,
          (n) => {
            m.sent = before + n;
            m.shaky = false;
            drawMaking();
          },
          () => {
            m.shaky = true;
            drawMaking();
          },
        );
      mine.sent.add(x.file);
      m.sent = before += x.from.size;
    }
    drawMaking();
    stop.signal.throwIfAborted();
    const files = mine.files.map((x) => ({ file: x.file, name: x.from.name }));
    // O que a pessoa já escreveu espera no pedido do projeto, junto com as marcações que ela vai fazer.
    if (!f.auto && (f.general || f.style)) write('nascendo', Object.fromEntries([...Object.entries(read<Record<string, unknown>>('nascendo', {})).slice(-9), [m.id, { general: f.general, style: f.style }]]));
    const id = await send({ project: PHONE_NEW, kind: 'create', name: f.name, format: f.format, general: f.general, style: f.style, link: f.link, files, ...(f.auto ? { auto: true as const } : {}) }, mine.id);
    if (!id) throw new Error('pedido');
    sentNames.set(id, f.name);
    m.there = true;
    write('novo', null);
    picked = { id: newId(), files: [], sent: new Set(), next: 1 };
  } catch (e) {
    if (stop.signal.aborted) birth = null;
    else m.stopped = e instanceof Error && e.message === 'full' ? 'Ainda há arquivos esperando o notebook buscar. Tente de novo quando ele estiver ligado.' : 'O envio parou. Ele continua de onde estava.';
  } finally {
    quitSending = null;
    void awake?.release();
    draw();
  }
}

/** Do envio até o projeto abrir: quanto já andou e o que está acontecendo. */
function makingNow(): { part: number; text: string; still?: boolean } {
  const m = birth!;
  if (m.stopped) return { part: m.total ? (0.8 * m.sent) / m.total : 0, text: m.stopped, still: true };
  if (!m.there) {
    if (m.shaky) return { part: (0.8 * m.sent) / m.total, text: 'A internet falhou. Tentando de novo', still: true };
    if (m.total && m.sent < m.total) return { part: (0.8 * m.sent) / m.total, text: `Mandando para o notebook · ${Math.floor((m.sent / m.total) * 100)}%` };
    return { part: m.total ? 0.8 : 0.1, text: 'Mandando o pedido' };
  }
  const j = view?.creating?.find((x) => x.id === m.id);
  return j && j.step !== 'waiting' ? { part: j.step === 'rendering' ? 0.85 + 0.1 * ((j.percent ?? 0) / 100) : 0.9, text: jobText(j) } : { part: 0.82, text: pcOn() ? 'Na fila do notebook' : 'O notebook está desligado e cria quando voltar', still: true };
}
/** Só a barra e o texto mudam a cada pedaço enviado: nada mais é redesenhado. */
function drawMaking(): void {
  const el = root.querySelector<HTMLElement>('[data-testid=phone-making]');
  if (!el || !birth) return;
  const now = makingNow();
  el.querySelector('p')!.textContent = now.text;
  el.querySelector('.part')!.classList.toggle('still', !!now.still);
  el.querySelector<HTMLElement>('.part i')!.style.width = `${Math.max(2, Math.round(now.part * 1000) / 10)}%`;
  el.querySelector('small')!.textContent = birth.total && !birth.there ? `${mb(birth.sent)} de ${mb(birth.total)}` : '';
}
function makingScreen(): void {
  const m = birth!;
  const key = `${m.id}:${m.stopped ? 'parou' : m.there ? 'foi' : 'indo'}`;
  const now = root.querySelector<HTMLElement>('[data-testid=phone-making]');
  if (now?.dataset.key === key) return drawMaking();
  root.replaceChildren(
    h('header', {}, h('button', { class: 'back', type: 'button', 'aria-label': 'Voltar', onclick: back }, '‹'), h('h1', {}, m.name)),
    h(
      'main',
      { class: 'making', 'data-testid': 'phone-making', 'data-key': key },
      h('h2', {}, m.stopped ? 'O envio parou' : 'Criando o seu projeto'),
      h('div', { class: 'part', role: 'progressbar' }, h('i')),
      h('p', { 'data-testid': 'phone-new-progress' }),
      h('small', {}),
      !m.there && !m.stopped && m.total > 0 && h('small', { class: 'warn' }, 'Deixe esta tela aberta até terminar de mandar.'),
      h(
        'div',
        { class: 'foot' },
        !m.there && h('button', { class: 'btn', type: 'button', 'data-testid': 'phone-making-stop', onclick: () => (quitSending ? quitSending() : ((birth = null), draw())) }, 'Cancelar'),
        m.stopped && h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-making-again', onclick: () => void create() }, 'Continuar'),
      ),
    ),
  );
  drawMaking();
}
/** O projeto nasceu no notebook: o que a pessoa escreveu passa para ele, e a tela de espera dá lugar a ele. */
function welcome(): void {
  if (!view || !fresh) return;
  const notes = read<Record<string, { general: string; style: string }>>('nascendo', {});
  for (const p of view.projects) {
    const n = p.born && notes[p.born];
    if (!n) continue;
    saveDraft(p, { ...draftOf(p), general: n.general, style: n.style });
    delete notes[p.born!];
    write('nascendo', Object.keys(notes).length ? notes : null);
  }
  if (!birth?.there) return;
  const id = birth.id;
  const p = view.projects.find((x) => x.born === id);
  if (!p && view.createFailed?.id !== id) return;
  birth = null;
  if (location.hash === '#novo') p ? swap(`#p/${p.id}`) : home();
}

/** Os arquivos que pararam no meio: o envio aberto na caixa e as partes que já chegaram. */
const halves = new Map<string, { up: string; parts: unknown[] }>();
/** Um arquivo para a caixa, em partes: uma falha repete só a parte. */
async function sendFile(id: string, name: string, from: File, stop: AbortSignal, on: (bytes: number) => void, again?: () => void): Promise<void> {
  const at = `/api/material/${id}/${name}`;
  /** O XMLHttpRequest conta os bytes que já saíram: a barra anda o tempo todo, e não só no fim de cada parte. */
  const once = (path: string, o: { method: string; body?: Blob | string; type?: string; at?: number }) =>
    new Promise<{ status: number; text: string }>((done) => {
      const x = new XMLHttpRequest();
      const quit = () => x.abort();
      const end = (status: number) => {
        stop.removeEventListener('abort', quit);
        done({ status, text: status ? x.responseText : '' });
      };
      x.open(o.method, path);
      x.setRequestHeader('content-type', o.type ?? 'application/json');
      if (o.at !== undefined) x.upload.onprogress = (e) => on(o.at! + e.loaded);
      x.onload = () => end(x.status);
      x.onerror = x.onabort = () => end(0);
      stop.addEventListener('abort', quit);
      x.send(o.body);
    });
  const call = async (path: string, o: Parameters<typeof once>[1]): Promise<unknown> => {
    for (let n = 0; ; n++) {
      stop.throwIfAborted();
      const { status, text } = await once(path, o);
      stop.throwIfAborted();
      if (status >= 200 && status < 300) return JSON.parse(text);
      if (status === 413) throw new Error('full');
      // A caixa não reconhece mais este envio: a próxima tentativa começa outro.
      if (status && status < 500) halves.delete(at);
      if (n >= 5 || (status && status < 500)) throw new Error('parou');
      again?.();
      await new Promise((ok) => setTimeout(ok, 1500 * 2 ** n));
    }
  };
  const old = halves.get(at);
  const { up, parts } = old ?? { up: ((await call(`${at}?bytes=${from.size}`, { method: 'POST' })) as { id: string }).id, parts: [] };
  halves.set(at, { up, parts });
  const where = `${at}?envio=${encodeURIComponent(up)}`;
  const from0 = Math.min(from.size, parts.length * PHONE_PART);
  on(from0);
  for (let pos = from0; pos < from.size; pos += PHONE_PART) {
    parts.push(await call(`${where}&parte=${parts.length + 1}`, { method: 'PUT', body: from.slice(pos, pos + PHONE_PART), type: 'application/octet-stream', at: pos }));
    on(Math.min(from.size, pos + PHONE_PART));
  }
  await call(where, { method: 'POST', body: JSON.stringify({ parts }) });
  halves.delete(at);
}

// ---------- tudo junto ----------
function draw(): void {
  root.className = '';
  // O painel abre e fecha por aqui.
  setTimeout(settle);
  if (login) {
    open = null;
    closeSheet();
    return loginScreen();
  }
  if (location.hash === '#baixados') {
    open = null;
    return savedScreen();
  }
  if (location.hash === '#novo') {
    open = null;
    return birth ? makingScreen() : newScreen();
  }
  const r = route();
  const p = r ? find(r.id) : undefined;
  if (p) return r!.cover ? coverScreen(p) : projectScreen(p);
  open = null;
  if (r && fresh) home();
  listScreen();
}

async function pair(code: string): Promise<void> {
  history.replaceState({ n: 0, layer: 0 }, '', '/');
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
if (!code && !history.state) {
  // Aberto direto numa tela: a lista fica atrás dela.
  const at = location.hash;
  history.replaceState({ n: 0, layer: 0 }, '', location.pathname);
  if (at.length > 1) history.pushState({ n: 1, layer: 0 }, '', at);
}
last = here();
if (code) void pair(code);
else {
  draw();
  settle();
  void refresh();
}
