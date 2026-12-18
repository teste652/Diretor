// Qual cópia de cada vídeo está no cache (o proxy da prévia, o som decodificado), guardado
// no disco ao lado delas. O nome de cada cópia vem do caminho, do tamanho e da data do
// original: se o original sumir (apagado para liberar espaço, HD externo desligado), não
// dá mais para calcular o nome, e depois de reiniciar o Diretor (uma atualização, por
// exemplo) a cópia que ainda está no disco ficaria perdida. Com esta lista, a prévia e os
// rascunhos continuam com a cópia; só a exportação precisa do original.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const KNOWN_FILE = 'originais.json';

export interface KnownOriginals {
  /** A chave da última cópia feita deste original (undefined: nenhuma conhecida). */
  get(path: string): string | undefined;
  /** Guarda a chave da cópia deste original (e tira da lista as cópias que já saíram do disco). */
  set(path: string, key: string): void;
}

/** O mesmo arquivo com o caminho escrito de outro jeito (no Windows, maiúsculas e minúsculas não contam). */
export const originalId = (path: string, platform: string = process.platform): string => {
  const r = resolve(path);
  return platform === 'win32' ? r.toLowerCase() : r;
};

const KEY = /^[0-9a-f]{24}$/;

/**
 * `dir`: a pasta do cache (lida na hora: nos testes, a pasta de dados muda depois de abrir).
 * `alive`: a cópia desta chave ainda está no disco?
 */
export function knownOriginals(dir: () => string, alive: (key: string) => boolean): KnownOriginals {
  let from: string | null = null;
  let map = new Map<string, string>();

  const load = () => {
    const d = dir();
    if (d === from) return;
    from = d;
    map = new Map();
    try {
      const raw = JSON.parse(readFileSync(join(d, KNOWN_FILE), 'utf8')) as { items?: Record<string, unknown> };
      for (const [id, key] of Object.entries(raw?.items ?? {})) if (typeof key === 'string' && KEY.test(key)) map.set(id, key);
    } catch {
      /* ainda sem lista (ou estragada): começa vazia */
    }
  };

  return {
    get(path) {
      load();
      return map.get(originalId(path));
    },
    set(path, key) {
      if (!KEY.test(key)) return;
      load();
      const id = originalId(path);
      if (map.get(id) === key) return;
      map.set(id, key);
      for (const [other, k] of map) if (other !== id && !alive(k)) map.delete(other);
      const d = dir();
      const file = join(d, KNOWN_FILE);
      try {
        mkdirSync(d, { recursive: true });
        writeFileSync(`${file}.parte`, JSON.stringify({ v: 1, items: Object.fromEntries(map) }));
        renameSync(`${file}.parte`, file);
      } catch {
        /* só faz falta se o original sumir; na próxima cópia tenta de novo */
      }
    },
  };
}
