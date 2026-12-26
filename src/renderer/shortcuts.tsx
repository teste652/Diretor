// Atalhos do editor (inspirados no Premiere, no DaVinci Resolve e no CapCut) e o cartão que mostra todos eles
// (tecla ? ou Ver › Atalhos do teclado, na linha do tempo). Cada atalho em duas ou três palavras: sem texto demais.

import { useEffect, useSyncExternalStore } from 'react';

export interface Shortcut {
  keys: string[];
  label: string;
  /** Explicação maior, só ao parar o mouse. */
  tip?: string;
}

export const SHORTCUT_GROUPS: { title: string; items: Shortcut[] }[] = [
  {
    title: 'Cortar',
    items: [
      {
        keys: ['Ctrl+B', 'Ctrl+D'],
        label: 'Cortar no mouse',
        tip: 'Com o mouse em cima da linha do tempo, corta na linha que segue o mouse (fora dela, na agulha). Com um clipe escolhido, corta só ele; sem nada escolhido, todas as faixas (com o mouse na faixa Áudio, só o áudio separado; fora dela, ele fica inteiro).',
      },
      {
        keys: ['Ctrl+Q'],
        label: 'Apagar antes',
        tip: 'Apaga do começo do vídeo (todos os pedaços dele) até a linha do mouse (fora da linha do tempo, até a agulha) e fecha o buraco; a música e o áudio separado ficam no lugar. Com o mouse na faixa Áudio, apaga só no áudio. Q sozinho também; o botão fica ao lado do Cortar.',
      },
      {
        keys: ['Ctrl+P'],
        label: 'Apagar depois',
        tip: 'Apaga da linha do mouse (fora da linha do tempo, da agulha) até o fim do vídeo (todos os pedaços dele) e fecha o buraco; a música e o áudio separado ficam no lugar. Com o mouse na faixa Áudio, apaga só no áudio. Longe do Ctrl+Q para não trocar sem querer. W sozinho também; o botão fica ao lado do Cortar.',
      },
      { keys: ['Delete'], label: 'Apagar clipes selecionados' },
      { keys: ['I', 'O'], label: 'Marcar trecho' },
      { keys: ['Shift+Delete'], label: 'Apagar trecho' },
    ],
  },
  {
    title: 'Copiar',
    items: [
      { keys: ['Ctrl+C'], label: 'Copiar' },
      { keys: ['Ctrl+X'], label: 'Recortar' },
      { keys: ['Ctrl+V'], label: 'Colar na agulha' },
      { keys: ['Ctrl+J'], label: 'Duplicar', tip: 'Título, imagem e forma: a cópia fica por cima, no mesmo lugar. Vídeo, som e legenda: logo depois.' },
      {
        keys: ['Ctrl+Alt+V'],
        label: 'Colar efeitos',
        tip: 'Cor, máscara, 3D e animações do clipe copiado, sem o texto nem o vídeo.',
      },
      { keys: ['Ctrl+A'], label: 'Escolher tudo' },
      { keys: ['Ctrl+G'], label: 'Agrupar', tip: 'As camadas escolhidas andam, crescem, giram e somem juntas. Ctrl+Shift+G desagrupa. Na prévia, um clique pega o grupo e dois cliques pegam a camada de dentro.' },
      { keys: ['Ctrl+clique'], label: 'Escolher vários', tip: 'Ctrl ou Shift + clique alterna a escolha. Também dá para arrastar uma caixa a partir de uma área vazia.' },
      { keys: ['Esc'], label: 'Soltar' },
      { keys: ['Botão direito'], label: 'Ações do clipe', tip: 'Copiar, colar efeitos, cortar, congelar, apagar... com o atalho de cada uma.' },
      { keys: ['Alt+arrastar'], label: 'Mover sem ímã', tip: 'Sem o Alt, o clipe trava na agulha e na ponta de outro clipe (continuando a arrastar, passa) e encaixa no zero; a agulha arrastada gruda nas pontas dos clipes.' },
      {
        keys: ['Arrastar a agulha'],
        label: 'Agulha junto com o mouse',
        tip: 'Pegue em qualquer ponto da linha (a seta vira ↔) ou na régua e arraste: ela corre junto e gruda no começo e no fim dos clipes.',
      },
      {
        keys: ['Dois cliques'],
        label: 'Fechar espaço vazio',
        tip: 'Num espaço vazio entre dois clipes, o de depois (e os seguintes da mesma faixa) volta e gruda no de antes. Na linha de baixo da faixa Vídeo, as legendas e os títulos vêm junto; a música e o áudio separado ficam no lugar.',
      },
    ],
  },
  {
    title: 'Tocar e andar',
    items: [
      { keys: ['Espaço'], label: 'Tocar / pausar' },
      {
        keys: ['L', 'K', 'J'],
        label: 'Tocar, parar, ao contrário',
        tip: 'L de novo acelera a prévia (2×, 4×, 8×) e J de novo volta mais rápido. Só a conferida muda: o vídeo exportado fica igual. K ou Espaço param.',
      },
      { keys: ['←', '→'], label: 'Um quadro' },
      { keys: ['Shift+←', 'Shift+→'], label: 'Um segundo' },
      { keys: ['F'], label: 'Prévia em tela cheia', tip: 'Em tela cheia, as setas pulam 10 segundos e o tocar/pausar fica no meio da barra. Esc ou S sai da tela cheia.' },
      {
        keys: ['Roda na prévia'],
        label: 'Zoom no vídeo',
        tip: 'A roda do mouse ou a pinça do touchpad em cima da prévia aproximam onde está o cursor, sem o quadro crescer. O botão do meio arrasta; o 100% no canto volta ao inteiro. Pausado, o quadro fica na qualidade máxima.',
      },
      {
        keys: ['↑', '↓'],
        label: 'Pular de corte',
        tip: 'Vai para o corte anterior (↑) ou o seguinte (↓).',
      },
      {
        keys: ['[', ']'],
        label: 'Pular de keyframe',
        tip: 'Vai para o keyframe anterior ([) ou o próximo (]) do clipe escolhido, de qualquer propriedade (sem nada escolhido, de todos os clipes). As setinhas ◀ ▶ ao lado de cada ◆ pulam só os daquela propriedade.',
      },
      { keys: ['Home', 'End'], label: 'Começo / fim' },
    ],
  },
  {
    title: 'Mais',
    items: [
      {
        keys: ['M'],
        label: 'Marcar com etiqueta',
        tip: 'Uma setinha no quadro da agulha: na régua ou, com um clipe escolhido, presa nele. No pedido à IA, é só dizer “na etiqueta 1”. Botão direito na etiqueta: nome e cor.',
      },
      {
        keys: ['Shift+F'],
        label: 'Congelar quadro',
        tip: '3 s do quadro da agulha, parado e sem som. Estique a borda para durar mais.',
      },
      {
        keys: ['T'],
        label: 'Títulos prontos',
        tip: 'Chamada, nome e cargo, contador, etiqueta... Um clique põe na agulha.',
      },
      {
        keys: ['Alt+K'],
        label: 'Área de keyframes',
        tip: 'Os pontos de animação do clipe escolhido, grandes: tempo, valor e curva. Clique no nome (ex.: Posição X) para ver o gráfico da curva. Pinça ou Ctrl+roda dá zoom. Esc fecha. Botão direito num losango também abre.',
      },
      { keys: ['Ctrl+Z'], label: 'Desfazer' },
      { keys: ['Ctrl+Y'], label: 'Refazer' },
      { keys: ['+', '−'], label: 'Zoom', tip: 'Aproxima ou afasta a linha do tempo. Com ou sem Ctrl. A pinça do touchpad e Ctrl + roda do mouse também.' },
      { keys: ['Shift+Z'], label: 'Ver tudo' },
      {
        keys: ['Ctrl+0'],
        label: 'Tela no tamanho normal',
        tip: 'Se a interface inteira encolheu ou cresceu, volta ao tamanho padrão.',
      },
      { keys: ['Shift+1…7'], label: 'Trocar de tela' },
      { keys: ['Ctrl+S'], label: 'Salvar agora', tip: 'O projeto já se salva sozinho a cada mudança; isto só não espera.' },
      { keys: ['Ctrl+Shift+S'], label: 'Salvar uma cópia' },
      { keys: ['Ctrl+O'], label: 'Abrir projeto de outra pasta' },
      { keys: ['Ctrl+Shift+D'], label: 'Falar com a IA' },
    ],
  },
];

let open = false;
const listeners = new Set<() => void>();
export const shortcutsCard = {
  get: () => open,
  set(v: boolean) {
    if (v === open) return;
    open = v;
    for (const fn of listeners) fn();
  },
  toggle: () => shortcutsCard.set(!open),
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/** O cartão de atalhos: quatro colunas, a tecla e o que ela faz. Esc, clicar fora ou ? fecham. */
export function ShortcutsCard() {
  const isOpen = useSyncExternalStore(shortcutsCard.subscribe, shortcutsCard.get);
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        shortcutsCard.set(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen]);
  if (!isOpen) return null;
  return (
    <div className="modal-bg" onPointerDown={(e) => e.target === e.currentTarget && shortcutsCard.set(false)} data-testid="shortcuts-card">
      <div className="keys-card" role="dialog" aria-label="Atalhos">
        <div className="keys-head">
          <strong>Atalhos</strong>
          <button className="btn ghost icon" title="Fechar (Esc)" onClick={() => shortcutsCard.set(false)}>
            ✕
          </button>
        </div>
        <div className="keys-grid">
          {SHORTCUT_GROUPS.map((g) => (
            <section key={g.title}>
              <h4>{g.title}</h4>
              {g.items.map((it) => (
                <div className="keys-row" key={it.label} title={it.tip}>
                  <span className="keys">
                    {it.keys.map((k) => (
                      <kbd key={k}>{k}</kbd>
                    ))}
                  </span>
                  <span>{it.label}</span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
