import { type RefObject, useEffect } from 'react';

/**
 * Seções do painel de Propriedades que abrem e fecham com um clique no nome (o painel de um título passa de 5 telas
 * de rolagem). O que foi fechado fica guardado pelo nome da seção e vale para todos os clipes e projetos. Feito por
 * fora das seções (um ouvinte só, na raiz do painel) porque elas estão espalhadas por dezenas de componentes.
 */
const KEY = 'diretor.secoes';
const HEAD = '.section > h4:first-child';

function load(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

const nameOf = (h: Element) => (h.textContent ?? '').trim().slice(0, 60);

export function useSectionFold(root: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const closed = load();
    const apply = () => {
      for (const h of el.querySelectorAll(HEAD)) {
        const shut = closed.has(nameOf(h));
        const sec = h.parentElement!;
        if (sec.hasAttribute('data-closed') !== shut) sec.toggleAttribute('data-closed', shut);
        if (h.getAttribute('aria-expanded') !== String(!shut)) h.setAttribute('aria-expanded', String(!shut));
      }
    };
    const onClick = (e: MouseEvent) => {
      const t = e.target as Element;
      const h = t.closest(HEAD);
      // Um botão ou campo dentro do título da seção continua fazendo o que faz.
      if (!h || !el.contains(h) || t.closest('button, input, select, a, label')) return;
      const name = nameOf(h);
      if (!name) return;
      if (closed.has(name)) closed.delete(name);
      else closed.add(name);
      try {
        localStorage.setItem(KEY, JSON.stringify([...closed]));
      } catch {
        // Sem lugar para guardar: vale só até fechar o app.
      }
      apply();
    };
    // Trocar de clipe recria as seções: as fechadas continuam fechadas.
    const mo = new MutationObserver(apply);
    mo.observe(el, { childList: true, subtree: true });
    el.addEventListener('click', onClick);
    apply();
    return () => {
      mo.disconnect();
      el.removeEventListener('click', onClick);
    };
  }, [root]);
}
