// As fotos das cenas prontas em recorte de papel: os quadrinhos e as imagens do estilo "Animação Nutshell". Saíram das
// próprias cenas (addScene), em 480 px; se um arranjo de figureScenes.ts mudar bastante, tire outras.
import type { SceneId } from '../core/figureScenes';
import caminho from './recorte/caminho.jpg?base64';
import casa from './recorte/casa.jpg?base64';
import conversa from './recorte/conversa.jpg?base64';
import pasto from './recorte/pasto.jpg?base64';
import batismo from './recorte/batismo.jpg?base64';
import ceuAberto from './recorte/ceuAberto.jpg?base64';
import vozDoCeu from './recorte/vozDoCeu.jpg?base64';
import povo from './recorte/povo.jpg?base64';
import rebanho from './recorte/rebanho.jpg?base64';
import referencia from './recorte/referencia.jpg?base64';

const url = (b64: string) => `data:image/jpeg;base64,${b64}`;
export const PAPER_COVERS: Record<SceneId, string> = { povo: url(povo), rebanho: url(rebanho), caminho: url(caminho), conversa: url(conversa), casa: url(casa), pasto: url(pasto), batismo: url(batismo), ceuAberto: url(ceuAberto), vozDoCeu: url(vozDoCeu) };
/** A imagem que representa o estilo (aprovada pelo Bruno em 2/jan/2027): é ela que a pessoa vê, e a IA compara o que fez com ela. */
export const PAPER_REFERENCE = url(referencia);
