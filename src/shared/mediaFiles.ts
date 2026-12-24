// Arquivos de mídia do computador: os tipos que o Diretor importa (os mesmos do Adicionar mídia
// e do arrastar para a janela). Sem nada do Node: a janela usa também.

export const VIDEO_EXTENSIONS = ['mp4', 'm4v', 'mov', 'webm'];
export const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'];
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];

/** Desenho: não vai para a Mídia, vira camadas (src/core/svgImport.ts). */
export const DRAWING_EXTENSIONS = ['svg'];

export type MediaFileKind = 'video' | 'audio' | 'image' | 'drawing';

/** O tipo pelo final do nome (vídeo, som, imagem ou desenho); null se o Diretor não importa esse arquivo. */
export function mediaFileKind(path: string): MediaFileKind | null {
  const ext = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
  if (VIDEO_EXTENSIONS.includes(ext)) return 'video';
  if (AUDIO_EXTENSIONS.includes(ext)) return 'audio';
  if (IMAGE_EXTENSIONS.includes(ext)) return 'image';
  if (DRAWING_EXTENSIONS.includes(ext)) return 'drawing';
  return null;
}

/** Os tipos aceitos, para as mensagens e as instruções da IA. */
export const ACCEPTED_MEDIA = `vídeo (${VIDEO_EXTENSIONS.join(', ')}), imagem (${IMAGE_EXTENSIONS.join(', ')}), som (${AUDIO_EXTENSIONS.join(', ')}) ou desenho (${DRAWING_EXTENSIONS.join(', ')})`;

const isWindowsPath = (s: string) => /^[a-zA-Z]:[\\/]|^[\\/]{2}[^\\/]/.test(s);
const windowsKey = (s: string) => {
  const t = s.replace(/\//g, '\\');
  const unc = t.startsWith('\\\\') ? '\\\\' : '';
  return (unc + t.slice(unc.length).replace(/\\+/g, '\\')).toLowerCase();
};

/** O mesmo arquivo? Caminhos do Windows (C:\ ou \\rede) não diferenciam maiúsculas nem o tipo da barra. */
export function sameMediaPath(a: string, b: string): boolean {
  if (isWindowsPath(a) && isWindowsPath(b)) return windowsKey(a) === windowsKey(b);
  return a === b;
}
