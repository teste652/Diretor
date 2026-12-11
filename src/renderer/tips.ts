// Dicas de primeira vez: uma frase no momento em que a dúvida aparece (o primeiro ponto de animação, a tela de
// Motion 3D...), mostrada uma vez só por instalação. Sem manual: a pessoa aprende fazendo.
import { showToast } from './ui';

const KEY = 'diretor.dicas';

function load(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

/** Já mostrada (ou o armazenamento não existe, como nos testes de unidade). */
export function tipSeen(id: string): boolean {
  if (typeof localStorage === 'undefined') return true;
  return load().has(id);
}

/** Marca a dica como vista sem mostrar (a pessoa já descobriu sozinha). */
export function markTip(id: string): void {
  if (typeof localStorage === 'undefined') return;
  const s = load();
  if (s.has(id)) return;
  s.add(id);
  try {
    localStorage.setItem(KEY, JSON.stringify([...s]));
  } catch {
    // sem espaço: a dica pode voltar, não é grave
  }
}

/** Mostra a dica se ainda não foi vista. Devolve true se mostrou. */
export function tipOnce(id: string, text: string): boolean {
  if (tipSeen(id)) return false;
  markTip(id);
  showToast(text, false, { ms: 9000, tip: true });
  return true;
}
