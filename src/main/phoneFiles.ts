// O que o celular baixa, além do vídeo leve: as capas e o vídeo em alta qualidade de cada projeto. Aqui fica só a lista do que
// está na caixa (os arquivos moram lá), para mostrar no celular e para a soma não passar do teto.
import type { PhoneCover, PhoneFinal } from '../shared/phone';

interface Files {
  covers: (PhoneCover & { bytes: number })[];
  /** Do mais novo para o mais antigo. */
  finals?: PhoneFinal[];
  /** Nas listas gravadas até a 0.1.698 era um só por projeto. */
  final?: PhoneFinal;
}

/** Capas e vídeos em alta guardados por projeto: o novo tira o mais antigo. */
const KEEP_COVERS = 12;
const KEEP_FINALS = 4;

export const coverKeys = (project: string, id: string): string[] => [`cover/${project}/${id}.jpg`, `cover/${project}/${id}-p.jpg`];
export const finalKey = (project: string, id: string): string => `final/${project}/${id}.mp4`;

export class PhoneFiles {
  constructor(
    private load: () => Record<string, Files> | null,
    private store: (all: Record<string, Files>) => void,
  ) {}
  private all: Record<string, Files> | null = null;
  private get = (): Record<string, Files> => {
    if (this.all) return this.all;
    this.all = this.load() ?? {};
    for (const f of Object.values(this.all)) {
      if (f.final) f.finals = [f.final, ...(f.finals ?? [])];
      delete f.final;
    }
    return this.all;
  };
  private of = (id: string): Files => (this.get()[id] ??= { covers: [] });

  list(id: string): { covers?: PhoneCover[]; finals?: PhoneFinal[] } {
    const f = this.get()[id];
    return { ...(f?.covers.length ? { covers: f.covers.map(({ bytes: _b, look: _l, ...c }) => c) } : {}), ...(f?.finals?.length ? { finals: f.finals } : {}) };
  }
  /** Uma capa, com o jeito como foi montada. */
  cover = (id: string, file: string): PhoneCover | undefined => this.get()[id]?.covers.find((c) => c.id === file);
  projects = (): string[] => Object.keys(this.get());
  total = (): number => Object.values(this.get()).reduce((t, f) => t + (f.finals ?? []).reduce((a, x) => a + x.bytes, 0) + f.covers.reduce((a, c) => a + c.bytes, 0), 0);

  /** As capas novas entram na frente. Devolve os arquivos das que saem. */
  addCovers(id: string, made: (PhoneCover & { bytes: number })[]): string[] {
    const f = this.of(id);
    f.covers = [...made, ...f.covers.filter((c) => !made.some((m) => m.id === c.id))];
    const old = f.covers.splice(KEEP_COVERS);
    this.store(this.get());
    return old.flatMap((c) => coverKeys(id, c.id));
  }

  addFinal(id: string, final: PhoneFinal): void {
    const f = this.of(id);
    f.finals = [final, ...(f.finals ?? [])];
    this.store(this.get());
  }

  /** Tira da lista o vídeo ou a capa com este número. Devolve os arquivos dele. */
  remove(id: string, file: string): string[] {
    const f = this.get()[id];
    const out = f?.finals?.some((x) => x.id === file) ? [finalKey(id, file)] : f?.covers.some((x) => x.id === file) ? coverKeys(id, file) : [];
    if (!out.length) return out;
    f.finals = f.finals?.filter((x) => x.id !== file);
    f.covers = f.covers.filter((x) => x.id !== file);
    this.store(this.get());
    return out;
  }

  /** Abre lugar para `bytes` dentro de `max`, com `other` já ocupado: saem os vídeos que passam do limite deste projeto e depois os mais antigos de todos. */
  makeRoom(max: number, other: number, bytes: number, project?: string): string[] {
    const out: string[] = [];
    for (const f of project ? (this.get()[project]?.finals ?? []).slice(KEEP_FINALS - 1) : []) out.push(...this.remove(project!, f.id));
    const old = this.projects()
      .flatMap((id) => (this.get()[id].finals ?? []).map((f) => ({ id, f })))
      .sort((a, b) => a.f.at - b.f.at);
    for (const { id, f } of old) {
      if (other + this.total() + bytes <= max) break;
      out.push(...this.remove(id, f.id));
    }
    return out;
  }

  forget(id: string): void {
    delete this.get()[id];
    this.store(this.get());
  }
  clear(): void {
    this.all = {};
  }
}
