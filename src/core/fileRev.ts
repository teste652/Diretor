// Um arquivo da Mídia trocado por outro com o mesmo nome (a imagem salva por cima no editor de fotos, o vídeo gravado de
// novo no mesmo lugar). Quase tudo no Diretor guarda o que leu de um arquivo pelo caminho dele, então o caminho sozinho
// não diz mais qual conteúdo é. Aqui fica a marca do conteúdo de agora de cada arquivo que mudou: ela entra no endereço
// que a janela abre (media://), nas chaves dos trechos preparados e das miniaturas. Quem guarda algo por caminho escuta
// `onFileChanged` e esquece o que tinha.
//
// Um arquivo que nunca mudou não tem marca: as chaves de antes continuam as mesmas.

const revs = new Map<string, string>();
let count = 0;
/** Sobe a cada marca que muda: quem guarda uma conta feita com `fileKey` sabe que ela ficou velha. */
export const fileRevs = (): number => count;
const listeners = new Set<(path: string) => void>();

/** A marca do conteúdo de agora ('' se o arquivo não mudou desde que o Diretor o conhece). */
export const fileRev = (path: string): string => revs.get(path) ?? '';

/** O caminho com a marca: chave de tudo o que foi lido deste arquivo. */
export const fileKey = (path: string): string => {
  const r = revs.get(path);
  return r ? `${path}?${r}` : path;
};

/** Põe a marca. `tell` avisa quem guarda algo deste arquivo (sem isso, só vale para o que ainda vai ser lido). */
export function setFileRev(path: string, rev: string, tell = true): void {
  if (fileRev(path) === rev) return;
  count++;
  if (rev) revs.set(path, rev);
  else revs.delete(path);
  if (tell) reread(path);
}

/** Avisa quem guarda algo deste arquivo para ler de novo, com a mesma marca: ele tinha sumido do disco e voltou. */
export function reread(path: string): void {
  for (const fn of [...listeners]) fn(path);
}

/** Chamado com o caminho de cada arquivo que mudou no disco. Devolve como parar de escutar. */
export function onFileChanged(fn: (path: string) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
