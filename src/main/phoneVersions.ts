// As versões de cada projeto que o celular vê: uma cópia do projeto antes e depois de cada pedido, para voltar com um toque.
// O desfazer do editor vive só na memória; isto fica em <dados do Diretor>/versoes/<projeto>.
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { parseProject } from '../core/model';
import { sha256Hex } from './phoneCloud';
import { writeAtomic } from './projects';
import type { PhoneVersion } from '../shared/phone';

interface Item {
  n: number;
  at: number;
  label: string;
  hash: string;
  video?: boolean;
  /** O tamanho do vídeo leve na caixa. */
  bytes?: number;
  /** Quantos segundos vale cada quadrinho da tira dele, que também está na caixa. */
  strip?: number;
}
interface Index {
  current: number | null;
  next: number;
  items: Item[];
}

/** Cópias guardadas por projeto, e quantas delas ficam com o vídeo na caixa. */
const KEEP = 12;
const KEEP_VIDEOS = 4;

/** O conteúdo que muda o vídeo: nome, revisão, etiquetas, thumb e o registro da IA não contam. */
export function projectHash(project: unknown): string {
  // Como o editor abre: o arquivo de uma versão antiga do Diretor e o mesmo projeto já aberto dão o mesmo resumo.
  let p: unknown = JSON.parse(JSON.stringify(project ?? {}));
  try {
    p = JSON.parse(JSON.stringify(parseProject(p)));
  } catch {
    /* não abre no editor: vale como está */
  }
  const { revision: _r, tags: _t, name: _n, cover: _c, aiSteps: _a, ...rest } = p as Record<string, unknown>;
  return sha256Hex(JSON.stringify(rest));
}

export class PhoneVersions {
  constructor(private root: () => string) {}

  private dir = (id: string) => join(this.root(), id);

  private index(id: string): Index {
    try {
      const r = JSON.parse(readFileSync(join(this.dir(id), 'index.json'), 'utf8')) as Index;
      if (Array.isArray(r.items) && Number.isInteger(r.next)) return r;
    } catch {
      /* ainda sem versões */
    }
    return { current: null, next: 1, items: [] };
  }

  private save(id: string, x: Index): void {
    mkdirSync(this.dir(id), { recursive: true });
    writeAtomic(join(this.dir(id), 'index.json'), JSON.stringify(x));
  }

  current(id: string): Item | null {
    const x = this.index(id);
    return x.items.find((v) => v.n === x.current) ?? null;
  }

  list(id: string): { current: number | null; versions: PhoneVersion[] } {
    const x = this.index(id);
    return { current: x.current, versions: x.items.map(({ n, at, label, video, strip }) => ({ n, at, label, ...(video ? { video, ...(strip ? { strip } : {}) } : {}) })) };
  }

  /** Guarda o projeto como a versão de agora. Igual à de agora: nada novo. */
  keep(id: string, project: unknown, label: string, refresh = true): { n: number; isNew: boolean } {
    const x = this.index(id);
    const hash = projectHash(project);
    const now = x.items.find((v) => v.n === x.current);
    if (now?.hash === hash) {
      // O vídeo é o mesmo, mas a thumb ou as etiquetas podem ter mudado: a cópia fica com as de agora.
      if (refresh) writeAtomic(join(this.dir(id), `${now.n}.json`), JSON.stringify(project));
      return { n: now.n, isNew: false };
    }
    const n = x.next;
    mkdirSync(this.dir(id), { recursive: true });
    writeAtomic(join(this.dir(id), `${n}.json`), JSON.stringify(project));
    x.items.push({ n, at: Date.now(), label: label.slice(0, 80), hash });
    x.current = n;
    x.next = n + 1;
    for (const old of x.items.splice(0, Math.max(0, x.items.length - KEEP))) rmSync(join(this.dir(id), `${old.n}.json`), { force: true });
    this.save(id, x);
    return { n, isNew: true };
  }

  read(id: string, n: number): unknown | null {
    if (!this.index(id).items.some((v) => v.n === n)) return null;
    try {
      return JSON.parse(readFileSync(join(this.dir(id), `${n}.json`), 'utf8'));
    } catch {
      return null;
    }
  }

  setCurrent(id: string, n: number): void {
    const x = this.index(id);
    if (!x.items.some((v) => v.n === n)) return;
    x.current = n;
    this.save(id, x);
  }

  /** O vídeo desta versão chegou à caixa. Devolve os números dos que já podem sair de lá. */
  videoSent(id: string, n: number, bytes: number, strip?: number): number[] {
    const x = this.index(id);
    const it = x.items.find((v) => v.n === n);
    if (it) Object.assign(it, { video: true, bytes, strip });
    const extra = x.items
      .filter((v) => v.video && v.n !== x.current && v.n !== n)
      .sort((a, b) => b.n - a.n)
      .slice(KEEP_VIDEOS - 1);
    for (const v of extra) delete v.video;
    this.save(id, x);
    return extra.map((v) => v.n);
  }

  /** Quanto os vídeos leves de todos os projetos ocupam na caixa. */
  total = (): number => this.projects().reduce((t, id) => t + this.index(id).items.reduce((a, v) => a + (v.video ? (v.bytes ?? 0) : 0), 0), 0);

  /** Os vídeos mais antigos que precisam sair para a soma de todos os projetos caber em `max` (o que acabou de chegar fica). */
  trim(max: number, keep?: { id: string; n: number }): { id: string; n: number }[] {
    const all = this.projects().flatMap((id) => this.index(id).items.filter((v) => v.video).map((v) => ({ id, n: v.n, at: v.at, bytes: v.bytes ?? 0 })));
    let total = all.reduce((t, v) => t + v.bytes, 0);
    const out: { id: string; n: number }[] = [];
    for (const v of all.sort((a, b) => a.at - b.at)) {
      if (total <= max) break;
      if (v.id === keep?.id && v.n === keep.n) continue;
      const x = this.index(v.id);
      delete x.items.find((i) => i.n === v.n)!.video;
      this.save(v.id, x);
      total -= v.bytes;
      out.push({ id: v.id, n: v.n });
    }
    return out;
  }

  /** A caixa foi apagada: nenhum vídeo está mais lá. */
  noVideos(ids: string[]): void {
    for (const id of ids) {
      const x = this.index(id);
      if (!x.items.some((v) => v.video)) continue;
      for (const v of x.items) delete v.video;
      this.save(id, x);
    }
  }

  /** Os projetos que têm versões. */
  projects(): string[] {
    try {
      return readdirSync(this.root());
    } catch {
      return [];
    }
  }

  forget(id: string): void {
    rmSync(this.dir(id), { recursive: true, force: true });
  }
}
