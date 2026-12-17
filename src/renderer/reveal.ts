/**
 * Rola `box` (uma área com rolagem de cima para baixo) só o necessário para `el` aparecer inteiro, deslizando. Já à
 * vista: não mexe. Feito à mão (e não com scrollIntoView) para não rolar os painéis de fora junto.
 */
export function scrollToShow(box: HTMLElement, el: HTMLElement, pad = 10, padBottom = pad): void {
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const above = r.top - (b.top + pad); // < 0: o começo está escondido em cima
  const below = r.bottom - (b.bottom - padBottom); // > 0: o fim está escondido embaixo
  let delta = below > 0 ? below : 0;
  // Escondido em cima, ou mais alto que a área: o começo dele fica à vista.
  if (above - delta < 0) delta = above;
  const top = Math.max(0, Math.min(box.scrollTop + delta, box.scrollHeight - box.clientHeight));
  if (Math.abs(top - box.scrollTop) >= 1) box.scrollTo({ top, behavior: 'smooth' });
}

/**
 * Depois de pôr um clipe pela Mídia (o + do cartão): a linha do tempo rola para cima ou para baixo até ele. A faixa
 * Música é a última e, com a linha do tempo baixa, ficava escondida embaixo: parecia que o áudio não tinha entrado.
 * Tenta por alguns quadros, porque o Editar pode estar abrindo agora (o + da tela Mídia e Baixar leva para lá).
 */
export function revealClip(clipId: string, frames = 30): void {
  requestAnimationFrame(() => {
    const clip = document.querySelector<HTMLElement>(`.timeline .clip[data-clip="${CSS.escape(clipId)}"]`);
    const body = clip?.closest<HTMLElement>('.tl-body');
    if (!clip || !body) {
      if (frames > 0) revealClip(clipId, frames - 1);
      return;
    }
    // Embaixo, a barra de rolagem de lado (10 px) cobre o fim da última faixa.
    scrollToShow(body, clip, 8, 18);
  });
}
