// yt-dlp de mentira para a tela Melhores momentos (DIRETOR_YTDLP): um vídeo de 10 min com gráfico, legenda com o tempo de
// cada palavra, comentários e miniaturas, no mesmo formato do de verdade. O trecho sai de um servidor local
// (DIRETOR_TESTE_VIDEO). O link com "semlegenda00" não tem legenda, gráfico nem comentários.
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const val = (f) => argv[argv.indexOf(f) + 1];
if (process.env.DIRETOR_YTDLP_LOG) appendFileSync(process.env.DIRETOR_YTDLP_LOG, JSON.stringify(argv) + '\n');
if (argv.includes('--version')) {
  console.log('2026.12.12');
  process.exit(0);
}
const sem = /semlegend/.test(argv.join(' '));
// Estilos: um vídeo curto de outro site ("/curto") e um longo que não é do YouTube ("/longo").
const curto = /\/curto/.test(argv.join(' '));
const id = sem ? 'semlegenda0' : curto ? 'curto000001' : 'simulado001';
const FALA = [
  [2, 'oi gente sejam muito bem vindos a mais um episódio do nosso podcast'],
  [120, 'eu perdi tudo em um único dia e foi a melhor coisa que me aconteceu porque naquela noite eu entendi que dinheiro nenhum compra a coragem de começar de novo'],
  [240, 'agora vamos falar do nosso patrocinador que ajuda muito a gente'],
  [360, 'ninguém te conta isso mas o primeiro cliente não compra o seu produto ele compra a sua certeza de que vai dar certo e isso muda tudo'],
  [480, 'a pergunta que eu mais escuto é quanto eu preciso para começar e a resposta é nada'],
];
const json3 = {
  events: FALA.map(([t, s]) => ({
    tStartMs: t * 1000,
    dDurationMs: 15000,
    segs: s.split(' ').map((w, i) => ({ utf8: `${i ? ' ' : ''}${w}`, ...(i ? { tOffsetMs: i * 450 } : {}) })),
  })),
};
const base = {
  id,
  title: curto ? 'Abertura com letras grandes' : sem ? 'Entrevista sem legenda' : 'Ele perdeu tudo e recomeçou do zero | Podcast',
  uploader: 'Canal de Teste',
  duration: curto ? 8 : 600,
  language: 'pt-BR',
  webpage_url: `https://www.youtube.com/watch?v=${id}`,
  extractor_key: 'Youtube',
  view_count: 2006542,
  like_count: 94853,
  comment_count: sem ? 0 : 2100,
  upload_date: '20261103',
  heatmap: sem ? null : Array.from({ length: 100 }, (_, i) => ({ start_time: i * 6, end_time: (i + 1) * 6, value: i === 0 ? 0.9 : i === 20 || i === 21 ? 1 : i === 60 ? 0.62 : 0.2 + (i % 5) * 0.03 })),
  automatic_captions: sem ? {} : { 'en-orig': [{ ext: 'json3' }], 'pt-orig': [{ ext: 'json3' }], pt: [{ ext: 'json3' }] },
  subtitles: { live_chat: [{ ext: 'json' }] },
  formats: [
    { format_id: 'sb0', format_note: 'storyboard', width: 320, height: 180, rows: 3, columns: 3, fps: 0.1, vcodec: 'none', acodec: 'none', fragments: Array.from({ length: 7 }, (_, i) => ({ url: `https://i.ytimg.com/sb/${id}/storyboard3_L3/M${i}.jpg?sigh=x` })) },
    { format_id: '18', width: 640, height: 360, vcodec: 'avc1', acodec: 'mp4a', protocol: 'http', filesize: 262_144_000, url: process.env.DIRETOR_TESTE_VIDEO },
  ],
};
const COMENTARIOS = [
  { text: '2:03 essa frase me quebrou, precisava ouvir isso hoje', like_count: 1700 },
  { text: 'o primeiro cliente compra a sua certeza, anotei no caderno', like_count: 944 },
  { text: 'Provérbios 2:05 resume o episódio', like_count: 300 },
  { text: 'Sou manicure e comecei a vender online por causa deste canal', like_count: 120 },
  { text: 'faz um episódio só sobre como achar o primeiro cliente', like_count: 80 },
];

if (argv.includes('--write-comments')) {
  await new Promise((r) => setTimeout(r, 400));
  console.log(JSON.stringify({ ...base, comments: sem ? [] : COMENTARIOS.map((c, i) => ({ id: `y${i}`, author: 'Fulana de Tal', author_id: 'UC1', parent: 'root', ...c })) }));
} else if (argv.includes('--write-auto-subs')) {
  writeFileSync(join(val('-P'), `fala.${val('--sub-langs')}.json3`), JSON.stringify(json3));
} else if (argv.includes('-J')) {
  await new Promise((r) => setTimeout(r, 300));
  console.log(JSON.stringify(base));
} else if (argv.includes('-j')) {
  // O pedaço: o endereço do arquivo e o nome do pronto, como o -o pedido.
  const nome = val('-o').replace(/%\(title\)[^ ]*B/, base.title.replace('|', '')).replace('%(id)s', id).replace('%(ext)s', 'mp4');
  console.log(JSON.stringify({ ...base.formats[1], id, duration: 600, filename: join(val('-P').replace(/^home:/, ''), nome) }));
} else if (argv.includes('--print-to-file')) {
  // O vídeo inteiro: anda um pouco, copia o arquivo (DIRETOR_TESTE_ARQUIVO) e diz onde ficou.
  console.log('DIRETOR_FORMATO 18 1000000');
  for (const k of [0.3, 0.7]) {
    console.log(`DIRETOR_PROGRESSO downloading ${k * 1e6} 1000000 NA 500000 1 NA NA`);
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log('DIRETOR_PROGRESSO finished 1000000 1000000 NA NA NA NA NA');
  const som = argv.includes('-x');
  const destino = join(val('-P').replace(/^home:/, ''), `${base.title.replace('|', '')} [${id}]${som ? ' (áudio).mp3' : '.mp4'}`);
  const arquivo = (curto && process.env.DIRETOR_TESTE_CURTO) || process.env.DIRETOR_TESTE_ARQUIVO;
  if (som) execFileSync(val('--ffmpeg-location'), ['-y', '-loglevel', 'error', '-i', arquivo, '-vn', destino]);
  else copyFileSync(arquivo, destino);
  appendFileSync(argv[argv.indexOf('--print-to-file') + 2], `${destino}\n`);
} else {
  console.error('ERROR: argumentos que o teste não conhece');
  process.exit(1);
}
