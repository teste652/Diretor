// O Diretor no celular: o que o site (src/phone/site), a caixa na Cloudflare (src/phone/worker.ts) e o Diretor do
// computador (src/main/phone.ts, src/renderer/phoneStudio.ts) dividem. Sem Electron e sem Node: roda nos três.
//
// O celular nunca fala com o computador. Ele grava pedidos na caixa; o Diretor busca de tempos em tempos, edita, gera um
// vídeo leve e põe na caixa, com o estado de cada projeto.

/** Uma marcação: o segundo do vídeo e o que a pessoa quer ali. */
export interface PhoneMark {
  n: number;
  at: number;
  text: string;
}

/**
 * edit: editar; video: gerar o vídeo leve de como o projeto está; restore: voltar para uma versão guardada;
 * cover: a capa de um instante; covers: as capas que a IA sugere; final: o vídeo em alta qualidade, para baixar;
 * talk: as marcações que o Claude de fora lê (a pessoa explica por áudio, no chat dele);
 * create: um projeto novo, com o que a pessoa mandou do celular; quick: cortes e um efeito pronto, sem a IA;
 * control: pausar, continuar ou cancelar um vídeo que está sendo gerado, ou excluir um vídeo ou uma capa da caixa.
 */
export type PhoneRequestKind = 'edit' | 'video' | 'restore' | 'cover' | 'covers' | 'final' | 'talk' | 'create' | 'quick' | 'control';
/** Os que não mexem no projeto: andam mesmo com o "Notebook sempre pronto" desligado, e o celular continua marcando. */
export const PHONE_SIDE: readonly PhoneRequestKind[] = ['cover', 'covers', 'final'];

/** Os formatos de um projeto criado no celular: os mesmos do Novo projeto no computador (PROJECT_FORMATS; um teste confere). */
export const PHONE_FORMATS = [
  { id: '9x16', ratio: '9:16', label: 'Vídeo curto', width: 1080, height: 1920 },
  { id: '16x9', ratio: '16:9', label: 'YouTube', width: 1920, height: 1080 },
  { id: '4x3', ratio: '9:16 com 4:3', label: 'Curto em 4:3', width: 1440, height: 1080 },
  { id: '1x1', ratio: '1:1', label: 'Quadrado', width: 1080, height: 1080 },
  { id: '4x5', ratio: '4:5', label: 'Retrato', width: 1080, height: 1350 },
] as const;
/** Os efeitos prontos do celular: poucos, e todos com um toque. `zoom`: nos cortes; os outros são modelos da galeria do Diretor. */
export const PHONE_EFFECTS = [
  { id: 'zoom', label: 'Zoom nos cortes' },
  { id: 'luz-cinema', label: 'Reflexo de cinema' },
  { id: 'luz-vazando', label: 'Luz vazando' },
  { id: 'glitch-leve', label: 'Glitch' },
  { id: 'vhs-caseira', label: 'Fita VHS' },
  { id: 'filme-super8', label: 'Super 8' },
  { id: 'filme-pb', label: 'Preto e branco' },
] as const;
/** O som do vídeo para baixar: os mesmos da tela Exportar (VOLUME_CHOICES; um teste confere). O primeiro é o de sempre. */
export const PHONE_VOLUMES = [
  { id: 'redes', label: 'Redes sociais' },
  { id: 'confortavel', label: 'Confortável' },
  { id: 'original', label: 'Original' },
] as const;
export type PhoneVolume = (typeof PHONE_VOLUMES)[number]['id'];
/** O volume no celular vai de 0 a isto: 100 é o som como veio (as contas em dB ficam em src/core/phoneSound.ts). */
export const PHONE_MAX_LEVEL = 150;
/** Músicas novas por vez. */
export const PHONE_MAX_ADDS = 3;
/** Uma música do projeto, para a barra dela no celular. */
export interface PhoneMusic {
  id: string;
  name: string;
  start: number;
  duration: number;
  level: number;
  /** Que segundo dela toca no começo, e quanto ela dura inteira. Sem isto, ela está em pedaços: só o volume e tirar. */
  from?: number;
  total?: number;
}
/** O que a pessoa mudou no som. */
export interface PhoneSoundEdit {
  /** O volume do som do vídeo. */
  video?: number;
  set?: { id: string; level?: number; start?: number; from?: number; gone?: true }[];
  /** Músicas novas: um arquivo do celular (em material/), uma dos Meus sons, ou um link. */
  add?: { file?: string; mine?: string; link?: string; name?: string; start: number; from?: number; level: number }[];
}
/** Os quatro primeiros: a tela Baixados. accept: o ok para a mudança da IA; direct: a escolha "Mudanças da IA". */
export const PHONE_ACTS = ['pause', 'resume', 'cancel', 'delete', 'accept', 'direct'] as const;
/** O alvo de um accept: só vale para a versão que a pessoa viu. */
export const phoneAskTarget = (version: number): string => `versao-${version}`;
export const PHONE_DIRECT = { on: 'aceitar-tudo', off: 'esperar-ok' } as const;
export type PhoneAct = (typeof PHONE_ACTS)[number];
/** O "projeto" de um pedido que ainda vai criar o dele. */
export const PHONE_NEW = 'novo';

/** Um arquivo mandado do celular: na caixa, material/<pedido>/<file>. */
export interface PhoneFile {
  /** f1.mp4, f2.jpg... */
  file: string;
  /** O nome que ele tinha no celular. */
  name: string;
}

export interface PhoneRequest {
  id: string;
  /** Quando chegou à caixa (relógio da caixa). */
  at: number;
  project: string;
  kind: PhoneRequestKind;
  /** A versão que a pessoa estava vendo; restore: para qual voltar. */
  version?: number;
  /** edit e talk. No talk, o texto pode vir vazio: a pessoa vai falar. */
  marks?: PhoneMark[];
  /** Pedido para o vídeo todo; covers: o que a pessoa quer na capa. */
  general?: string;
  /** covers: quantas; ou a capa que a pessoa quer ajustar (o pedido dela vem em `general`). */
  count?: number;
  fix?: string;
  /** cover: o instante do vídeo, e se a legenda fica. */
  time?: number;
  captions?: boolean;
  /** Nome de um estilo guardado no Diretor. */
  style?: string;
  /** quick: os trechos que saem do vídeo, e um efeito pronto (sem from e to: no vídeo todo). */
  cuts?: [number, number][];
  fx?: { id: string; from?: number; to?: number };
  /** quick: a música e os volumes. */
  sound?: PhoneSoundEdit;
  /** create: o nome, o tamanho e o material. */
  name?: string;
  format?: string;
  files?: PhoneFile[];
  link?: string;
  /** create: a IA já faz a primeira edição, pelo pedido e pelo estilo. Sem isto, o projeto nasce só com o material, para a pessoa marcar antes. */
  auto?: true;
  /** final: como o som sai. */
  volume?: PhoneVolume;
  /** control: o que fazer com qual pedido, vídeo ou capa. */
  target?: string;
  act?: PhoneAct;
  /** edit que nasceu de um create: o material já está na linha do tempo, sem edição nenhuma. */
  fresh?: boolean;
}

export type PhoneStep =
  /** Na fila do Diretor. */
  | 'waiting'
  | 'opening'
  | 'editing'
  | 'rendering'
  | 'sending'
  | 'done'
  | 'failed'
  /** O uso da assinatura da IA acabou: tenta de novo sozinho. */
  | 'limit';

export interface PhoneAnswer {
  /** O número da marcação (0: o pedido geral). */
  n: number;
  ok: boolean;
  text: string;
}

/** Um pedido, como o celular acompanha. */
export interface PhoneJob {
  id: string;
  project: string;
  kind: PhoneRequestKind;
  at: number;
  step: PhoneStep;
  /** Quantas marcações vieram. */
  marks: number;
  /** 0 a 100, no vídeo e na procura das capas. */
  percent?: number;
  answers?: PhoneAnswer[];
  /** O recado da IA, ou o que deu errado. */
  note?: string;
  /** A versão que saiu deste pedido, e a de antes. */
  version?: number;
  from?: number;
  /** limit: quando tenta de novo. */
  retryAt?: number;
  endedAt?: number;
  /** create: o nome do projeto que vai nascer. */
  name?: string;
  fresh?: boolean;
  /** final: o som pedido, a versão do vídeo, e se a pessoa pausou. */
  volume?: PhoneVolume;
  of?: number;
  paused?: boolean;
  /** O que a IA já fez nesta edição, e uma imagem de como está ficando (/api/cover/<projeto>/agora.jpg?v=<shot.v>, no instante `at`). */
  log?: string[];
  shot?: { v: number; at: number };
}

export interface PhoneVersion {
  n: number;
  at: number;
  label: string;
  /** O vídeo leve desta versão está na caixa. */
  video?: boolean;
  /** E a tira dele (/api/strip/<projeto>/<n>.jpg): quantos segundos cada quadrinho vale. */
  strip?: number;
}

/** Os quadrinhos da linha do tempo do celular, em pontos da tela: a imagem tem `cols` por linha, com o som embaixo de cada um. */
export const PHONE_CELL = { width: 44, height: 56, wave: 18, cols: 10 };
/** Quantos segundos cada quadrinho vale. Um vídeo longo fica com até 300, para a imagem não pesar no celular. */
export const phoneStripEvery = (duration: number): number => (duration <= 30 ? 0.5 : Math.max(1, duration / 300));
/** Quadros entre os pontos de parada do vídeo leve: perto um do outro, arrastar mostra a imagem na hora. */
export const PHONE_GOP = 15;

/** Uma capa pronta na caixa: /api/cover/<projeto>/<id>.jpg (e -p.jpg, a miniatura). */
export interface PhoneCover {
  id: string;
  at: number;
  /** O instante do vídeo. */
  time: number;
  width: number;
  height: number;
  /** A frase da capa, e por que a IA escolheu. */
  text?: string;
  why?: string;
  /** Como ela foi montada (fica no computador, para um ajuste partir daqui). */
  look?: { hide: string[]; lines?: { text: string; color: string }[]; place?: 'cima' | 'meio' | 'baixo' };
}

/** O vídeo em alta qualidade na caixa: /api/final/<projeto>/<id>.mp4. */
export interface PhoneFinal {
  id: string;
  version: number;
  at: number;
  bytes: number;
  volume?: PhoneVolume;
}

/** O pedido que o Claude de fora vai entregando em partes. */
export interface PhonePlan {
  /** A última notícia dele (relógio do computador). */
  at: number;
  /** Vazio: ele está mexendo, e não disse em que partes. */
  items: { text: string; done?: boolean }[];
}
/** Sem notícia por este tempo, o celular para de dizer que a IA está trabalhando. */
export const PHONE_PLAN_QUIET_MS = 40 * 60_000;
/** Sem a lista das partes, o aviso some sozinho depois deste tempo. */
export const PHONE_WORK_MS = 6 * 60_000;
export const PHONE_MAX_PLAN = 12;

/** A mudança da IA que espera o ok. */
export interface PhoneAsk {
  from: number;
  answers?: PhoneAnswer[];
  note?: string;
}

export interface PhoneProject {
  id: string;
  name: string;
  width: number;
  height: number;
  duration: number;
  updatedAt: number;
  /** Marca da miniatura (muda quando ela muda; 0: sem miniatura). */
  thumb: number;
  /** O pedido do celular que criou o projeto (só os últimos). */
  born?: string;
  /** A versão de agora (null: nunca foi ao celular). */
  version: number | null;
  /** O projeto mudou no computador depois do vídeo da versão de agora. */
  changed?: boolean;
  versions: PhoneVersion[];
  /** O volume do som do vídeo (sem ele, o vídeo não tem som) e as músicas. */
  sound?: { video?: number; music?: PhoneMusic[] };
  /** O pedido em andamento ou na fila. */
  job?: PhoneJob;
  /** O último que terminou. */
  last?: PhoneJob;
  /** Tem legenda (a capa sai sem ela, e a pessoa pode pôr de volta). */
  captions?: boolean;
  covers?: PhoneCover[];
  /** Os vídeos em alta qualidade que estão na caixa, do mais novo para o mais antigo. */
  finals?: PhoneFinal[];
  /** Capas e vídeo final na fila ou sendo feitos, e o último deles que não deu certo (ou veio com um recado). */
  side?: PhoneJob[];
  sideLast?: PhoneJob;
  /** As marcações que o Claude de fora ainda não atendeu. */
  talk?: { id: string; marks: number };
  /** Uma mudança da IA esperando o ok da pessoa: a versão de agora já tem a mudança, e `from` é a de antes dela. */
  ask?: PhoneAsk;
  /** O Claude de fora ainda está neste vídeo: o que já entrou e o que falta. */
  plan?: PhonePlan;
}

export interface PhoneState {
  /** Quando o Diretor mandou (relógio da caixa). */
  at: number;
  /** "Notebook sempre pronto" ligado: os pedidos andam sem ninguém no computador. */
  alone: boolean;
  /** "Mudanças da IA": true, aceitar tudo que ela fizer; false, esperar o ok da pessoa. */
  direct?: boolean;
  /** Os estilos guardados no Diretor. */
  styles: string[];
  /** As músicas dos Meus sons. */
  sounds?: { id: string; name: string; secs: number }[];
  projects: PhoneProject[];
  /** Projetos que ainda estão sendo criados, e o último que não deu certo. */
  creating?: PhoneJob[];
  createFailed?: PhoneJob;
}

/** O que o celular recebe: o estado, a hora da caixa e os pedidos que o Diretor ainda não buscou. */
export interface PhoneView extends PhoneState {
  now: number;
  inbox: { id: string; project: string; kind: PhoneRequestKind; at: number }[];
}

/** Sem notícia do Diretor por este tempo, o celular mostra o computador como desligado (ele avisa a cada minuto). */
export const PHONE_OFFLINE_MS = 150_000;
/** De quanto em quanto tempo o Diretor procura pedidos. */
export const PHONE_POLL_MS = 10_000;
export const PHONE_MAX_MARKS = 40;
export const PHONE_MAX_CUTS = 20;
export const PHONE_MAX_TEXT = 1500;
export const PHONE_MAX_GENERAL = 6000;
export const PHONE_MAX_NAME = 80;
/** O material de um projeto novo: quantos arquivos, e quanto cabe na caixa até o computador buscar. */
export const PHONE_MAX_FILES = 20;
export const PHONE_MAX_MATERIAL = 1_500_000_000;
/** Quantas capas a pessoa pode pedir à IA de uma vez. */
export const PHONE_MAX_COVERS = 6;
/** As partes em que o celular manda um arquivo (o R2 pede 5 MB no mínimo). */
export const PHONE_PART = 8 << 20;
export const PHONE_FILE = /^f\d{1,2}\.(?:mp4|mov|m4v|webm|mkv|3gp|jpg|jpeg|png|webp|mp3|m4a|aac|wav|ogg|opus)$/;
/** Pedidos esperando na caixa. */
export const PHONE_MAX_INBOX = 50;

/** Ids de projeto e de pedido: viram nome de arquivo e endereço. */
export const PHONE_ID = /^[A-Za-z0-9_-]{4,64}$/;

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '');
const version = (v: unknown): number | undefined => (Number.isInteger(v) && (v as number) >= 1 && (v as number) < 1e6 ? (v as number) : undefined);

const seconds = (x: unknown): number => (typeof x === 'number' && x >= 0 && x < 86_400 ? Math.round(x * 1000) / 1000 : NaN);
const level = (x: unknown): number => (typeof x === 'number' && x >= 0 && x <= PHONE_MAX_LEVEL ? Math.round(x) : NaN);
const num = <K extends string>(key: K, n: number): Partial<Record<K, number>> => (Number.isNaN(n) ? {} : ({ [key]: n } as Record<K, number>));
function cleanSound(raw: unknown): PhoneSoundEdit | undefined {
  const s = raw as PhoneSoundEdit | null | undefined;
  if (!s || typeof s !== 'object') return undefined;
  const set = (Array.isArray(s.set) ? s.set.slice(0, 50) : []).flatMap((x): NonNullable<PhoneSoundEdit['set']> => {
    if (typeof x?.id !== 'string' || !x.id || x.id.length > 80) return [];
    const r = { id: x.id, ...num('level', level(x.level)), ...num('start', seconds(x.start)), ...num('from', seconds(x.from)), ...(x.gone === true ? { gone: true as const } : {}) };
    return Object.keys(r).length > 1 ? [r] : [];
  });
  const add = (Array.isArray(s.add) ? s.add.slice(0, PHONE_MAX_ADDS) : []).flatMap((x): NonNullable<PhoneSoundEdit['add']> => {
    const start = seconds(x?.start);
    const link = text(x?.link, 2000);
    const from = typeof x?.file === 'string' && PHONE_FILE.test(x.file) ? { file: x.file } : typeof x?.mine === 'string' && PHONE_ID.test(x.mine) ? { mine: x.mine } : /^https?:\/\/\S+$/i.test(link) ? { link } : null;
    const name = text(x?.name, 120);
    return from && !Number.isNaN(start) ? [{ ...from, start, level: num('level', level(x.level)).level ?? 50, ...num('from', seconds(x.from)), ...(name ? { name } : {}) }] : [];
  });
  const r = { ...num('video', level(s.video)), ...(set.length ? { set } : {}), ...(add.length ? { add } : {}) };
  return Object.keys(r).length ? r : undefined;
}

/** Confere um pedido vindo do celular (na caixa e de novo no computador: ele vem da internet). null: não vale. */
export function cleanPhoneRequest(raw: unknown, at: number): PhoneRequest | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  if (typeof r.id !== 'string' || !PHONE_ID.test(r.id) || typeof r.project !== 'string' || !PHONE_ID.test(r.project)) return null;
  const base = { id: r.id, at, project: r.project };
  const v = version(r.version);
  if (r.kind === 'video') return { ...base, kind: 'video' };
  if (r.kind === 'restore') return v ? { ...base, kind: 'restore', version: v } : null;
  if (r.kind === 'cover') {
    const s = Number(r.time);
    return Number.isFinite(s) && s >= 0 && s < 86_400 ? { ...base, kind: 'cover', time: Math.round(s * 1000) / 1000, ...(v ? { version: v } : {}), ...(r.captions === true ? { captions: true } : {}) } : null;
  }
  if (r.kind === 'covers') {
    const wish = text(r.general, PHONE_MAX_TEXT);
    const count = Number(r.count);
    return { ...base, kind: 'covers', ...(v ? { version: v } : {}), ...(Number.isInteger(count) && count >= 1 && count <= PHONE_MAX_COVERS ? { count } : {}), ...(wish && typeof r.fix === 'string' && PHONE_ID.test(r.fix) ? { fix: r.fix } : {}), ...(wish ? { general: wish } : {}) };
  }
  if (r.kind === 'quick') {
    const cuts = (Array.isArray(r.cuts) ? r.cuts.slice(0, PHONE_MAX_CUTS) : []).map((c): [number, number] => [seconds(c?.[0]), seconds(c?.[1])]).filter(([a, b]) => b > a);
    const f = r.fx as PhoneRequest['fx'] | undefined;
    const [from, to] = [seconds(f?.from), seconds(f?.to)];
    const fx = PHONE_EFFECTS.some((e) => e.id === f?.id) ? { id: f!.id, ...(to > from ? { from, to } : {}) } : undefined;
    const sound = cleanSound(r.sound);
    const files = (sound?.add ?? []).flatMap((x): PhoneFile[] => (x.file ? [{ file: x.file, name: x.name ?? x.file }] : []));
    return v && (cuts.length || fx || sound) ? { ...base, kind: 'quick', version: v, ...(sound ? { sound } : {}), ...(files.length ? { files } : {}), ...(cuts.length ? { cuts } : {}), ...(fx ? { fx } : {}) } : null;
  }
  if (r.kind === 'final') {
    const volume = PHONE_VOLUMES.find((x) => x.id === r.volume)?.id;
    return { ...base, kind: 'final', ...(v ? { version: v } : {}), ...(volume ? { volume } : {}) };
  }
  if (r.kind === 'control') {
    const act = PHONE_ACTS.find((x) => x === r.act);
    return act && typeof r.target === 'string' && PHONE_ID.test(r.target) ? { ...base, kind: 'control', act, target: r.target } : null;
  }
  if (r.kind === 'create') {
    const name = text(r.name, PHONE_MAX_NAME).replace(/\s+/g, ' ');
    const general = text(r.general, PHONE_MAX_GENERAL);
    const style = text(r.style, 120);
    const link = text(r.link, 2000);
    const files: PhoneFile[] = [];
    for (const f of Array.isArray(r.files) ? r.files.slice(0, PHONE_MAX_FILES) : []) {
      const file = (f as PhoneFile | null)?.file;
      if (typeof file === 'string' && PHONE_FILE.test(file) && !files.some((x) => x.file === file)) files.push({ file, name: text((f as PhoneFile).name, 120) || file });
    }
    if (!name || !PHONE_FORMATS.some((f) => f.id === r.format)) return null;
    return { ...base, project: PHONE_NEW, kind: 'create', name, format: r.format as string, ...(general ? { general } : {}), ...(style ? { style } : {}), ...(r.auto === true && (general || style) ? { auto: true as const } : {}), ...(/^https?:\/\/\S+$/i.test(link) ? { link } : {}), ...(files.length ? { files } : {}) };
  }
  const talk = r.kind === 'talk';
  if (r.kind !== 'edit' && !talk) return null;
  const marks: PhoneMark[] = [];
  for (const m of Array.isArray(r.marks) ? r.marks.slice(0, PHONE_MAX_MARKS) : []) {
    const t = text((m as PhoneMark | null)?.text, PHONE_MAX_TEXT);
    const s = Number((m as PhoneMark | null)?.at);
    if ((t || talk) && Number.isFinite(s) && s >= 0 && s < 86_400) marks.push({ n: marks.length + 1, at: Math.round(s * 1000) / 1000, text: t });
  }
  const general = text(r.general, PHONE_MAX_GENERAL);
  const style = text(r.style, 120);
  if (!marks.length && !general && !style) return null;
  return { ...base, kind: talk ? 'talk' : 'edit', ...(v ? { version: v } : {}), ...(marks.length ? { marks } : {}), ...(general ? { general } : {}), ...(style ? { style } : {}) };
}

/** Em pé, no formato do Reels, TikTok e Shorts: a capa sai em 1080×1920 e a IA sabe sugerir. */
export const phoneTall = (p: { width: number; height: number }): boolean => p.height / p.width >= 1.5;

/** 0:04, 12:31. */
export function phoneClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds + 1e-6));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
}
