// Erros por palavra (WER): trocas + sobras + faltas, divididas pelas palavras do texto certo.
// Maiúsculas e pontuação não contam; acentos contam (um "e" no lugar de "é" é erro para quem lê).

export function normalizeWords(s) {
  return String(s ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\-\s]/gu, ' ')
    .replace(/(^|\s)['-]+|['-]+(?=\s|$)/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export function wer(ref, hyp) {
  const n = ref.length;
  const m = hyp.length;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1));
    prev = cur;
  }
  return { errors: prev[m], words: n };
}
