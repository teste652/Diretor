// Na caixa do chat: o estilo escolhido (Mídia › Estilos, ou citado no pedido) que vai junto da próxima mensagem.
import { useEffect } from 'react';
import { blockLabel } from '../core/videoStyle';
import { styles, useStyles } from './stylesStudio';
import { Icon } from './ui';
import './styles-dialog.css';

export function StyleBar() {
  const { picks, asking, entries } = useStyles();
  // Os nomes dos estilos: para reconhecer "faz no estilo tal".
  useEffect(() => void styles.refresh(), []);
  if (!picks.length && !asking.length) return null;
  const open = asking.length > 0;
  return (
    <div className="style-bar" data-testid="style-bar" data-asking={open || undefined}>
      <div className="row">
        <button className="style-bar-name" title={open ? 'Fechar as partes' : 'Mudar o que vai deste estilo'} aria-expanded={open} onClick={() => styles.askParts(!open)} data-testid="style-bar-name">
          {Icon.spark}
          <span>{open ? 'O que usar do estilo?' : `Estilo: ${styles.label()}`}</span>
        </button>
        <button className="btn ghost icon" title="Tirar o estilo deste pedido" aria-label="Tirar o estilo deste pedido" onClick={styles.clearPicks} data-testid="style-bar-clear">
          ×
        </button>
      </div>
      {asking.map((id) => {
        const e = entries.find((x) => x.id === id);
        if (!e) return null;
        const mine = picks.find((p) => p.id === id)?.blocks ?? [];
        return (
          <div key={id} className="style-bar-parts" role="group" aria-label={e.name}>
            {asking.length > 1 && <small>{e.name}</small>}
            {e.blocks.map((b) => (
              <label key={b}>
                <input type="checkbox" checked={mine.includes(b)} onChange={(ev) => styles.toggle(id, b, ev.target.checked)} data-testid={`style-bar-${b}`} />
                {blockLabel(b)}
              </label>
            ))}
          </div>
        );
      })}
    </div>
  );
}
