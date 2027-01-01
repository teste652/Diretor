// O que o celular baixa, além do vídeo leve: as capas e o vídeo em alta qualidade de cada projeto. Aqui fica só a lista do que
// está na caixa (os arquivos moram lá), para mostrar no celular e para a soma não passar do teto.
import type { PhoneCover, PhoneFinal } from '../shared/phone';

interface Files {
  covers: (PhoneCover & { bytes: number })[];
  final?: PhoneFinal;
}

/** Capas guardadas por projeto. O vídeo em alta é um só: o novo toma o lugar do antigo. */
const KEEP_COVERS = 12;

export const coverKeys = (project: string, id: string): string[] => [`cover/${project}/${id}.jpg`, `cover/${project}/${id}-p.jpg`];
export const finalKey = (project: string, id: string): string => `final/${project}/${id}.mp4`;

export class PhoneFiles {
  constructor(
    private load: () => Record<string, Files> | null,
    private store: (all: Record<string, Files>) => void,
  ) {}
  private all: Record<string, Files> | null = null;
  private get = (): Record<string, Files> => (this.all ??= this.load() ?? {});
  private of = (id: string): Files => (this.get()[id] ??= { covers: [] });

  list(id: string): { covers?: PhoneCover[]; final?: PhoneFinal } {
    const f = this.get()[id];
    return { ...(f?.covers.length ? { covers: f.covers.map(({ bytes: _b, ...c }) => c) } : {}), ...(f?.final ? { final: f.final } : {}) };
  }
  projects = (): string[] => Object.keys(this.get());
  total = (): number => Object.values(this.get()).reduce((t, f) => t + (f.final?.bytes ?? 0) + f.covers.reduce((a, c) => a + c.bytes, 0), 0);

  /** As capas novas entram na frente. Devolve os arquivos das que saem. */
  addCovers(id: string, made: (PhoneCover & { bytes: number })[]): string[] {
    const f = this.of(id);
    f.covers = [...made, ...f.covers.filter((c) => !made.some((m) => m.id === c.id))];
    const old = f.covers.splice(KEEP_COVERS);
    this.store(this.get());
    return old.flatMap((c) => coverKeys(id, c.id));
  }

  setFinal(id: string, final: PhoneFinal): void {
    this.of(id).final = final;
    this.store(this.get());
  }

  /** Abre lugar para `bytes` dentro de `max`, com `other` já ocupado: sai o vídeo em alta deste projeto e depois os mais antigos. */
  makeRoom(max: number, other: number, bytes: number, project?: string): string[] {
    const out: string[] = [];
    const drop = (id: string) => {
      const f = this.get()[id];
      if (!f?.final) return;
      out.push(finalKey(id, f.final.id));
      delete f.final;
    };
    if (project) drop(project);
    const old = this.projects().filter((id) => this.get()[id].final).sort((a, b) => this.get()[a].final!.at - this.get()[b].final!.at);
    for (const id of old) {
      if (other + this.total() + bytes <= max) break;
      drop(id);
    }
    if (out.length) this.store(this.get());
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
