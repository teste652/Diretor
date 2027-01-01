// O Diretor no celular: ver os projetos, assistir ao vídeo leve e marcar o que mudar. Sem linha do tempo e sem edição.
// Feito para um celular simples: nenhuma biblioteca, e a tela só muda o pedaço que mudou (o vídeo tocando não é refeito).
import { phoneClock, PHONE_MAX_GENERAL, PHONE_MAX_MARKS, PHONE_MAX_TEXT, PHONE_OFFLINE_MS, type PhoneJob, type PhoneMark, type PhoneProject, type PhoneRequest, type PhoneView } from '../../shared/phone';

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
  const busy = !!view?.projects.some((p) => p.job) || !!view?.inbox.length;
  if (!document.hidden) timer = window.setTimeout(() => void refresh(), busy ? 7000 : 20_000);
}

const pcOn = (): boolean => fresh && !offline && !!view && view.now - view.at < PHONE_OFFLINE_MS;

async function send(r: Omit<PhoneRequest, 'at' | 'id'>): Promise<boolean> {
  const id = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  for (let i = 0; i < 2; i++) {
    try {
      const res = await call('/api/requests', { ...r, id });
      if (res.ok) {
        // Aparece na hora, sem esperar a próxima consulta.
        view?.inbox.push({ id, project: r.project, kind: r.kind, at: view.now });
        void refresh();
        return true;
      }
      if (res.status === 401) {
        login = true;
        draw();
        return false;
      }
      toast(res.status === 429 ? 'Há pedidos demais esperando. Espere o notebook terminar alguns.' : 'O pedido não foi aceito. Tente de novo.');
      return false;
    } catch {
      /* tenta mais uma vez */
    }
  }
  toast('Sem internet. O pedido ficou guardado no celular: toque em Enviar quando ela voltar.');
  return false;
}

// ---------- as telas ----------
const route = (): string | null => /^#p\/([\w-]+)$/.exec(location.hash)?.[1] ?? null;
/** O pedido que está na vez deste projeto: o do notebook, ou o que ainda está na caixa. */
function jobOf(p: PhoneProject): PhoneJob | null {
  if (p.job) return p.job;
  const w = view?.inbox.find((x) => x.project === p.id);
  return w ? { id: w.id, project: p.id, kind: w.kind, at: w.at, step: 'waiting', marks: 0 } : null;
}

function jobText(j: PhoneJob): string {
  if (j.step === 'waiting') return !pcOn() ? 'Enviado. O notebook está desligado e faz quando voltar' : view?.alone ? 'Na fila do notebook' : 'Esperando: ligue “Editar sozinho” no Diretor';
  if (j.step === 'limit') return 'O uso do Claude acabou. O notebook tenta de novo sozinho';
  if (j.step === 'opening') return 'Abrindo o projeto';
  if (j.step === 'editing') return 'A IA está editando';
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
          : p.version
            ? h('span', { class: 's ok' }, p.changed ? 'Mudou no notebook' : 'Pronto para ver')
            : h('span', { class: 's' }, 'Ainda sem vídeo aqui');
    return h(
      'a',
      { class: 'card', href: `#p/${p.id}`, 'data-testid': 'phone-project' },
      p.thumb ? h('img', { src: `/api/thumb/${p.id}.jpg?v=${p.thumb}`, alt: '', loading: 'lazy' }) : h('span', { class: 'nothumb' }),
      h('span', { class: 'info' }, h('b', {}, p.name), h('small', {}, `${phoneClock(p.duration)}${p.version ? ` · versão ${p.version}` : ''}`), line),
    );
  });
  root.replaceChildren(
    h('header', {}, h('h1', {}, 'Projetos'), status()),
    h('main', { class: 'list' }, ...items, !items.length && h('p', { class: 'empty' }, fresh ? 'Nenhum projeto ainda. Eles aparecem aqui assim que o Diretor do notebook mandar.' : 'Carregando…')),
  );
}

const seen = (j: PhoneJob): boolean => read(`visto:${j.project}`, '') === j.id;

/** A tela de um projeto aberta agora: o vídeo fica, só os pedaços de baixo são refeitos. */
let open: { id: string; src: string; video: HTMLVideoElement | null; bar: HTMLElement | null; below: HTMLElement; side: HTMLElement; title: HTMLElement } | null = null;

const needVideo = (p: PhoneProject): boolean => !p.versions.find((v) => v.n === p.version)?.video;

function projectScreen(p: PhoneProject): void {
  const src = p.version && !needVideo(p) ? `/api/video/${p.id}/${p.version}.mp4` : '';
  if (!open || open.id !== p.id || open.src !== src || !root.contains(open.below)) {
    const title = h('h1', {}, p.name);
    const side = h('button', { class: 'vers', type: 'button', onclick: () => versionsSheet(p.id) });
    const below = h('section', { class: 'below' });
    let video: HTMLVideoElement | null = null;
    let bar: HTMLElement | null = null;
    let stage: HTMLElement;
    if (src) {
      ({ video, bar, stage } = player(src, p));
    } else {
      stage = h('div', { class: 'stage novideo' }, p.thumb ? h('img', { src: `/api/thumb/${p.id}.jpg?v=${p.thumb}`, alt: '' }) : null);
    }
    open = { id: p.id, src, video, bar, below, side, title };
    root.replaceChildren(h('header', {}, h('button', { class: 'back', type: 'button', 'aria-label': 'Voltar', onclick: () => (location.hash = '') }, '‹'), title, side), stage, ...(bar ? [bar] : []), below);
  }
  open.title.textContent = p.name;
  open.side.textContent = p.version ? `versão ${p.version}` : '';
  open.side.hidden = !p.version;
  drawBelow(p);
}

function player(src: string, p: PhoneProject): { video: HTMLVideoElement; bar: HTMLElement; stage: HTMLElement } {
  const video = h('video', { src, playsInline: true, preload: 'metadata', poster: p.thumb ? `/api/thumb/${p.id}.jpg?v=${p.thumb}` : '', 'data-testid': 'phone-video' });
  const play = h('button', { class: 'play', type: 'button', 'aria-label': 'Tocar ou pausar' });
  const toggle = () => void (video.paused ? video.play().catch(() => toast('O vídeo não abriu. Confira a internet.')) : video.pause());
  const stage = h('div', { class: 'stage' }, video, play);
  stage.addEventListener('click', toggle);
  const fill = h('i', { class: 'fill' });
  const knob = h('i', { class: 'knob' });
  const pins = h('div', { class: 'pins' });
  const clock = h('span', { class: 'clock' });
  const track = h('div', { class: 'track', role: 'slider', 'aria-label': 'Posição no vídeo' }, h('i', { class: 'line' }), fill, knob, pins);
  const bar = h('div', { class: 'bar' }, track, clock);
  const length = () => (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : p.duration || 1);
  const tick = () => {
    const at = video.currentTime;
    const x = `${Math.min(100, (at / length()) * 100)}%`;
    fill.style.width = x;
    knob.style.left = x;
    clock.textContent = `${phoneClock(at)} / ${phoneClock(length())}`;
    const mark = document.querySelector<HTMLElement>('[data-mark-here]');
    if (mark) mark.textContent = `Marcar aqui · ${phoneClock(at)}`;
  };
  const state = () => stage.classList.toggle('playing', !video.paused);
  for (const e of ['timeupdate', 'seeking', 'loadedmetadata', 'durationchange']) video.addEventListener(e, tick);
  for (const e of ['play', 'pause', 'ended']) video.addEventListener(e, state);
  let dragging = false;
  const seek = (e: PointerEvent) => {
    const r = track.getBoundingClientRect();
    video.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * length();
    tick();
  };
  track.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('.pin')) return;
    dragging = true;
    track.setPointerCapture(e.pointerId);
    seek(e);
  });
  track.addEventListener('pointermove', (e) => dragging && seek(e));
  for (const e of ['pointerup', 'pointercancel'] as const) track.addEventListener(e, () => (dragging = false));
  tick();
  return { video, bar, stage };
}

/** As setinhas das marcações em cima da barra. */
function drawPins(p: PhoneProject, marks: PhoneMark[]): void {
  const pins = open?.bar?.querySelector('.pins');
  if (!pins || !open?.video) return;
  const total = Number.isFinite(open.video.duration) && open.video.duration > 0 ? open.video.duration : p.duration || 1;
  pins.replaceChildren(
    ...marks.map((m) => {
      const b = h('button', { class: 'pin', type: 'button', 'aria-label': `Marcação ${m.n}`, onclick: () => goTo(m.at) }, String(m.n));
      b.style.left = `${Math.min(100, (m.at / total) * 100)}%`;
      b.style.setProperty('--c', color(m.n));
      return b;
    }),
  );
}

function goTo(at: number): void {
  if (!open?.video) return;
  open.video.pause();
  open.video.currentTime = at;
  scrollTo({ top: 0, behavior: 'smooth' });
}

function drawBelow(p: PhoneProject): void {
  if (!open) return;
  const j = jobOf(p);
  const d = draftOf(p);
  const el = open.below;
  const last = p.last;
  const result = !j && last && !seen(last) ? last : null;
  // Com um pedido andando, o vídeo daqui vai mudar: marcar nele apontaria para o lugar errado do novo.
  const marking = !j && !result && !!open.video;
  drawPins(p, marking ? d.marks : []);
  if (j) return el.replaceChildren(workPanel(j), ...(size(d) ? [h('p', { class: 'hint' }, 'O que você escreveu continua guardado no celular.')] : []));
  if (result) return el.replaceChildren(...resultPanel(p, result));
  const out: Child[] = [];
  if (!open.video)
    out.push(h('div', { class: 'note' }, h('b', {}, 'Este projeto ainda não tem vídeo no celular'), h('span', {}, 'O notebook gera um leve, de como ele está agora.')), h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-make-video', onclick: () => void send({ project: p.id, kind: 'video' }) }, 'Gerar o vídeo'));
  else {
    if (p.changed)
      out.push(h('div', { class: 'note row' }, h('span', {}, 'O projeto mudou no notebook depois deste vídeo.'), h('button', { class: 'btn small', type: 'button', onclick: () => void send({ project: p.id, kind: 'video' }) }, 'Atualizar')));
    const here = h('button', { class: 'btn pri', type: 'button', 'data-mark-here': '', 'data-testid': 'phone-mark', onclick: () => markSheet(p.id, null) }, `Marcar aqui · ${phoneClock(open.video.currentTime)}`);
    out.push(here);
  }
  if (open.video && p.trail) out.push(h('p', { class: 'hint' }, 'O rastro ao andar só aparece no vídeo final.'));
  if (d.marks.length && d.version && p.version && d.version !== p.version) out.push(h('p', { class: 'hint' }, `Estas marcações foram feitas na versão ${d.version}.`));
  for (const m of d.marks)
    out.push(h('button', { class: 'mark', type: 'button', 'data-testid': 'phone-mark-row', onclick: () => markSheet(p.id, m) }, badge(m.n), h('span', {}, m.text, h('small', {}, phoneClock(m.at)))));
  if (d.general || d.style) out.push(h('button', { class: 'mark', type: 'button', onclick: () => generalSheet(p.id) }, h('span', { class: 'n all' }, '★'), h('span', {}, d.general || 'Só o estilo', h('small', {}, d.style ? `No vídeo todo · estilo ${d.style}` : 'No vídeo todo'))));
  const n = size(d);
  out.push(
    h(
      'div',
      { class: 'foot' },
      h('button', { class: 'btn', type: 'button', 'data-testid': 'phone-general', onclick: () => generalSheet(p.id) }, 'Pedido geral'),
      n > 0 && h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-send', onclick: (e: Event) => void submit(p, e.currentTarget as HTMLButtonElement) }, n === 1 ? 'Enviar pedido' : `Enviar ${n} pedidos`),
    ),
  );
  el.replaceChildren(...out.filter((c): c is Node => !!c));
}

async function submit(p: PhoneProject, b: HTMLButtonElement): Promise<void> {
  const d = draftOf(p);
  b.disabled = true;
  b.textContent = 'Enviando…';
  const ok = await send({ project: p.id, kind: 'edit', ...(d.version ? { version: d.version } : {}), marks: d.marks, general: d.general, style: d.style });
  if (ok) {
    write(`pedido:${p.id}`, null);
    open?.video?.pause();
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
  const shown = j.kind === 'edit' ? steps : [steps[0], steps[2]];
  return h(
    'div',
    { class: 'work-panel', 'data-testid': 'phone-work' },
    h('b', {}, j.kind === 'restore' ? 'Voltando de versão' : j.kind === 'video' ? 'Preparando o vídeo' : 'Pedido enviado'),
    h('span', {}, jobText(j)),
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
  const prev = j.kind === 'edit' && !bad && !!j.from && j.from !== p.version && p.versions.some((v) => v.n === j.from) ? j.from : null;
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
  if (!p || !open?.video) return;
  open.video.pause();
  const d = draftOf(p);
  if (!edit && d.marks.length >= PHONE_MAX_MARKS) return toast(`São até ${PHONE_MAX_MARKS} marcações por pedido.`);
  const at = edit?.at ?? open.video.currentTime;
  const field = h('textarea', { rows: 4, maxLength: PHONE_MAX_TEXT, placeholder: 'O que mudar aqui? Para falar, use o microfone do teclado.', 'data-testid': 'phone-mark-text' });
  field.value = edit?.text ?? '';
  const save = (text: string | null) => {
    const marks = d.marks.filter((m) => m !== d.marks.find((x) => edit && x.n === edit.n));
    if (text) marks.push({ n: 0, at, text });
    // Os números seguem a ordem do vídeo.
    marks.sort((a, b) => a.at - b.at).forEach((m, i) => (m.n = i + 1));
    saveDraft(p, { ...d, version: d.marks.length ? d.version : p.version, marks });
    closeSheet();
    draw();
  };
  openSheet(
    h('b', {}, `${edit ? `Marcação ${edit.n}` : 'Marcar'} em ${phoneClock(at)}`),
    field,
    h('div', { class: 'foot' }, edit ? h('button', { class: 'btn', type: 'button', onclick: () => save(null) }, 'Apagar') : h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Cancelar'), h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-mark-save', onclick: () => (field.value.trim() ? save(field.value.trim()) : toast('Escreva o que mudar.')) }, 'Salvar')),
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
    h('div', { class: 'foot' }, h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Cancelar'), h('button', { class: 'btn pri', type: 'button', 'data-testid': 'phone-general-save', onclick: () => (saveDraft(p, { ...d, general: field.value.trim(), style }), closeSheet(), draw()) }, 'Salvar')),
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
    h(
      'div',
      { class: 'versions' },
      ...[...p.versions].reverse().map((v) =>
        h('div', { class: 'version' }, h('span', {}, h('b', {}, `Versão ${v.n}`), h('small', {}, `${day(v.at)} · ${v.label}`)), v.n === p.version ? h('em', {}, 'agora') : h('button', { class: 'btn small', type: 'button', disabled: busy, onclick: () => void restore(p, v.n) }, 'Voltar para ela')),
      ),
    ),
    h('button', { class: 'btn', type: 'button', onclick: closeSheet }, 'Fechar'),
  );
}

// ---------- tudo junto ----------
function draw(): void {
  if (login) {
    open = null;
    closeSheet();
    return loginScreen();
  }
  const id = route();
  const p = id ? find(id) : undefined;
  if (p) return projectScreen(p);
  open = null;
  if (id && fresh) location.hash = '';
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
