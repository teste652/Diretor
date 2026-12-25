// O menu do botão direito dos cartões (projetos e arquivos da Mídia): abre onde se clicou, sem passar da borda da janela,
// e fecha com um clique fora, com o Esc ou ao trocar de janela.
import { useEffect, useRef } from 'react';

export type MenuItem = { label: string; act: () => void; testId: string; disabled?: boolean; danger?: boolean; title?: string } | 'line';

/** `height`: a altura aproximada do menu (para ele caber inteiro perto do fim da janela). */
export function ContextMenu(props: { x: number; y: number; height: number; label: string; testId: string; items: MenuItem[]; onClose: () => void }) {
  const { onClose } = props;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', onClose);
    ref.current?.querySelector('button')?.focus();
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);
  const x = Math.max(8, Math.min(props.x, window.innerWidth - 220));
  const y = Math.max(8, Math.min(props.y, window.innerHeight - props.height));
  return (
    <div className="ctx-menu ph-menu" role="menu" aria-label={props.label} style={{ left: x, top: y }} ref={ref} data-testid={props.testId}>
      {props.items.map((it, i) =>
        it === 'line' ? (
          <hr key={i} />
        ) : (
          <button
            key={it.testId}
            type="button"
            role="menuitem"
            className={it.danger ? 'danger' : undefined}
            title={it.title}
            data-testid={it.testId}
            disabled={it.disabled}
            onClick={() => {
              onClose();
              it.act();
            }}
          >
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}
