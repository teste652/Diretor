// Medida de desempenho num projeto pesado (muitos efeitos, 3D, recorte, textos), no aplicativo de verdade.
// Em Linux sem tela: xvfb-run -a node scripts/bench.mjs   (depois de npm run build)
// Mede: exportação (tempo total e por etapa, do exportacao.log), prévia tocando (quadros por segundo e a maior
// travada) e a demora de um clique na régua e de uma edição com a prévia parada. Grava .bench-output/resultado.json.
//   BENCH_SO=export|previa|edicao   só uma das medidas
//   BENCH_NOME=antes                nome do resultado (resultado-antes.json), para comparar duas versões
//   BENCH_GUARDAR=1                 guarda o MP4 exportado (para comparar a imagem de duas versões)
// Sem placa de vídeo (contêiner), o desenho na placa é simulado pelo processador: os números servem para comparar
// duas versões na mesma máquina, não para dizer quanto leva no computador de alguém.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');
const electronPath = require('electron');
const FFMPEG = process.env.DIRETOR_FFMPEG || require('ffmpeg-static') || 'ffmpeg';

const out = resolve('.bench-output');
const media = join(out, 'midia');
const only = process.env.BENCH_SO ?? '';
const name = process.env.BENCH_NOME ?? '';
const SECONDS = Number(process.env.BENCH_SEGUNDOS ?? 10);
mkdirSync(media, { recursive: true });
for (const d of ['perfil', 'projetos', 'fontes']) rmSync(join(out, d), { recursive: true, force: true });

const ff = (...args) => execFileSync(FFMPEG, ['-y', '-loglevel', 'error', ...args]);
const fundo = join(media, 'fundo.mp4');
const pip = join(media, 'pip.mp4');
const logo = join(media, 'logo.png');
const musica = join(media, 'musica.mp3');
// A mídia é sempre a mesma (semente fixa): duas versões do app medem o mesmo projeto.
if (!existsSync(fundo))
  ff('-f', 'lavfi', '-i', `testsrc2=size=1080x1920:rate=60:duration=${SECONDS}`, '-f', 'lavfi', '-i', `sine=frequency=220:duration=${SECONDS}`, '-vf', 'noise=alls=6:allf=t:all_seed=7', '-shortest', '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', fundo);
if (!existsSync(pip))
  ff('-f', 'lavfi', '-i', `mandelbrot=size=1280x720:rate=30`, '-t', String(SECONDS), '-c:v', 'libx264', '-preset', 'fast', '-crf', '22', '-pix_fmt', 'yuv420p', '-an', pip);
if (!existsSync(logo))
  ff('-f', 'lavfi', '-i', 'color=c=black@0:size=2048x2048,format=rgba,drawbox=x=224:y=624:w=1600:h=800:color=0xff2bd6@1:t=fill,drawbox=x=424:y=824:w=1200:h=400:color=0x22e0ff@1:t=fill', '-frames:v', '1', logo);
if (!existsSync(musica)) ff('-f', 'lavfi', '-i', `anoisesrc=color=pink:duration=${SECONDS}:seed=7:amplitude=0.2`, '-c:a', 'libmp3lame', '-b:a', '128k', musica);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'CLAUDE_USER_DATA_DIR'));
Object.assign(env, {
  DIRETOR_BRIDGE_FILE: join(out, 'bridge.json'),
  DIRETOR_USER_DATA: join(out, 'perfil'),
  DIRETOR_PROJECTS_DIR: join(out, 'projetos'),
  DIRETOR_FONTS_DIR: join(out, 'fontes'),
  DIRETOR_CUTOUT_MODEL: resolve('tests', 'modelos', 'recorte-de-mentira.onnx'),
  DIRETOR_FFMPEG: FFMPEG,
});
const app = await _electron.launch({
  executablePath: electronPath,
  // BENCH_GPU=emulada: uma "placa de vídeo" simulada pelo processador, para conferir o caminho da placa (a imagem que
  // sai), não a velocidade dele. BENCH_GPU=real: a placa do computador.
  args: [
    'dist/main/main.cjs',
    ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    ...(process.env.BENCH_GPU === 'emulada'
      ? ['--use-angle=swiftshader', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--enable-unsafe-swiftshader']
      : process.env.BENCH_GPU
        ? []
        : ['--disable-gpu', '--enable-unsafe-swiftshader']),
  ],
  env,
});
if (process.env.BENCH_SAIDA) {
  app.process().stderr?.on('data', (d) => process.stderr.write(`[app] ${d}`));
  app.process().on('exit', (code, sig) => console.log(`[app] saiu: código ${code}, sinal ${sig}`));
}
const page = await app.firstWindow();
await page.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined);
await page.waitForFunction(() => !!window.__diretor);
const ev = (fn, arg) => page.evaluate(fn, arg);
const errors = [];
if (process.env.BENCH_RASTRO) page.on('console', (m) => m.text().startsWith('RASTRO') && console.log(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));

await ev(() => window.__diretor.createNew({ id: '9x16', label: 'Vídeo curto', hint: '', width: 1080, height: 1920 }, 60));
await page.waitForFunction(() => window.__diretor.projects.isOpen() && !window.__diretor.projects.isHome());
await ev((f) => window.__diretor.importPaths([f]), fundo);
await page.waitForFunction(() => window.__diretor.session.project.clips.some((c) => c.kind === 'video'));
await ev((files) => window.__diretor.importPaths(files, { timeline: 'never' }), [pip, logo, musica]);
await page.waitForFunction(() => window.__diretor.session.project.media.length === 4);

const built = await ev(([D, G]) => {
  const s = window.__diretor.session;
  const p = () => s.project;
  const med = (n) => p().media.find((m) => m.name.startsWith(n) || m.path.includes(n))?.id;
  const fails = [];
  const run = (ops, label) => {
    const r = s.dispatch(ops, label);
    if (!r.ok) fails.push(`${label}: ${r.message}`);
  };
  const v1 = p().clips.find((c) => c.kind === 'video').id;
  // Dois pedaços com transição no meio, cor no vídeo todo e um vídeo menor por cima, com máscara.
  run([{ op: 'splitClip', clipId: v1, at: D / 2 }], 'dividir');
  run([{ op: 'setTransition', at: D / 2, type: 'dissolve', duration: 0.6 }], 'transição');
  run([{ op: 'setColor', clipIds: 'all', set: { contrast: 12, saturation: 15 }, look: { id: 'cinema', amount: 70 } }], 'cor');
  run([{ op: 'addClip', clip: { kind: 'video', id: 'pip', mediaId: med('pip'), start: 1, duration: D - 2, row: 1 } }], 'vídeo por cima');
  run(
    [
      { op: 'setProperty', clipId: 'pip', prop: 'scale', value: 0.55 },
      { op: 'setProperty', clipId: 'pip', prop: 'y', value: -520 },
      { op: 'setMask', clipId: 'pip', template: 'circle', set: { maskFeather: 30 } },
    ],
    'vídeo por cima: lugar e máscara',
  );
  // Efeitos de vídeo, um atrás do outro e dois juntos no meio.
  run(
    [
      { op: 'addEffect', effect: 'vhs-caseira', at: 0, duration: 3 },
      { op: 'addEffect', effect: 'glitch-digital', at: 2.5, duration: 2 },
      { op: 'addEffect', effect: 'luz-vazando', at: 4.5, duration: 3 },
      { op: 'addEffect', effect: 'filme-super8', at: 7.5, duration: D - 7.5 },
    ],
    'efeitos',
  );
  // Logo grande em faixas 3D (como a abertura do GTA), todas filhas de uma câmera que anda.
  const strips = [];
  for (let i = 0; i < 16; i++) {
    strips.push({ op: 'addClip', clip: { kind: 'image', id: `faixa-${i}`, mediaId: med('logo'), start: 0.5, duration: 4, threeD: true } });
    strips.push({ op: 'setMask', clipId: `faixa-${i}`, template: 'rect', set: { maskW: 100, maskH: 2.4, maskY: -19 + i * 2.5 } });
    strips.push({ op: 'setKeyframe', clipId: `faixa-${i}`, prop: 'z', t: 0, v: -600 + i * 40, ease: 'easeOut' });
    strips.push({ op: 'setKeyframe', clipId: `faixa-${i}`, prop: 'z', t: 2.5, v: 0, ease: 'easeOut' });
    strips.push({ op: 'setKeyframe', clipId: `faixa-${i}`, prop: 'rotY', t: 0, v: -50 + i * 6, ease: 'easeOut' });
    strips.push({ op: 'setKeyframe', clipId: `faixa-${i}`, prop: 'rotY', t: 2.5, v: 0, ease: 'easeOut' });
  }
  run(strips, 'logo em faixas 3D');
  // Títulos: neon, letra a letra, holográfico, vidro, 3D com volume, onda.
  const title = (id, text, start, duration, y, style, extra = {}) => ({ op: 'addClip', clip: { kind: 'title', id, text, start, duration, style: { fontFamily: 'Anton', fontSize: 150, ...style }, ...extra } });
  run(
    [
      title('t-neon', 'NEON LIGADO', 0.5, 4, 0, { color: '#ffffff', neon: { color: '#ff2bd6', power: 120, size: 140 } }),
      title('t-sobe', 'LETRA A LETRA', 1, 3.5, 0, { color: '#ffe14d', stroke: '#000000', strokeWidth: 10 }),
      title('t-holo', 'HOLOGRAMA', 4.5, 3, 0, { color: '#9ef' }),
      title('t-vidro', 'VIDRO', 5, 3, 0, { fontSize: 260 }),
      title('t-3d', 'VOLUME 3D', 6, 3.5, 0, { color: '#ff7a00', fontSize: 220 }, { threeD: true, solid: { depth: 60, bevel: 4, material: 'metal' } }),
      title('t-onda', 'ONDA E ARCO-ÍRIS', 7.5, D - 7.5, 0, { color: '#ffffff', shadow: true }),
      title('t-atras', 'ATRÁS', 0, D, 0, { color: '#ffffff', fontSize: 400 }),
    ],
    'títulos',
  );
  const place = { 't-neon': -700, 't-sobe': 620, 't-holo': -640, 't-vidro': 380, 't-3d': 80, 't-onda': 700, 't-atras': -160 };
  run(
    Object.entries(place).map(([clipId, value]) => ({ op: 'setProperty', clipId, prop: 'y', value })),
    'lugar dos títulos',
  );
  run(
    [
      { op: 'textEffect', clipId: 't-neon', effect: 'neonOn' },
      { op: 'textEffect', clipId: 't-neon', effect: 'flicker' },
      { op: 'textEffect', clipId: 't-sobe', effect: 'letterRise' },
      { op: 'textEffect', clipId: 't-sobe', effect: 'letterFall' },
      { op: 'textEffect', clipId: 't-holo', effect: 'holo' },
      { op: 'textEffect', clipId: 't-holo', effect: 'glitchIn' },
      { op: 'textEffect', clipId: 't-vidro', effect: 'glass' },
      { op: 'textEffect', clipId: 't-onda', effect: 'wave' },
      { op: 'textEffect', clipId: 't-onda', effect: 'rainbow' },
    ],
    'efeitos de texto',
  );
  run(
    [
      { op: 'setKeyframe', clipId: 't-3d', prop: 'rotY', t: 0, v: -70, ease: 'easeOut' },
      { op: 'setKeyframe', clipId: 't-3d', prop: 'rotY', t: 3.5, v: 50, ease: 'easeOut' },
      { op: 'setKeyframe', clipId: 't-atras', prop: 'scale', t: 0, v: 0.8, ease: 'linear' },
      { op: 'setKeyframe', clipId: 't-atras', prop: 'scale', t: D, v: 1.1, ease: 'linear' },
    ],
    'animação',
  );
  // Recorte da pessoa (IA) no vídeo de fundo e o título grande atrás dela.
  const vids = p().clips.filter((c) => c.kind === 'video' && c.id !== 'pip');
  run(
    vids.map((c) => ({ op: 'updateClip', clipId: c.id, set: { cutout: true } })),
    'recorte',
  );
  run([{ op: 'setMatte', clipId: 't-atras', source: vids[0].id, mode: 'person' }], 'atrás da pessoa');
  // Legendas no karaokê, o tempo todo, e a música.
  const caps = [];
  for (let t = 0; t < D; t += 1.25) caps.push({ op: 'addClip', clip: { kind: 'caption', text: 'legenda de teste falando sem parar', start: t, duration: 1.25, preset: 'karaoke' } });
  run(caps, 'legendas');
  run([{ op: 'addClip', clip: { kind: 'audio', mediaId: med('musica'), start: 0, duration: D } }], 'música');
  // BENCH_GRANDE=110: mais 110 s de vídeo cortado, legendas, títulos animados e imagens 3D, para medir a linha do tempo
  // num projeto comprido (o do Bruno tem dezenas de camadas com keyframes).
  for (let t0 = D; t0 < D + G; t0 += 10) {
    const id = `v-${t0}`;
    run([{ op: 'addClip', clip: { kind: 'video', id, mediaId: med('fundo'), start: t0, duration: 10 } }], 'vídeo a mais');
    for (const at of [7.5, 5, 2.5]) run([{ op: 'splitClip', clipId: id, at: t0 + at }], 'corte a mais');
    const more = [];
    for (let t = t0; t < t0 + 10; t += 1.25) more.push({ op: 'addClip', clip: { kind: 'caption', text: 'legenda de teste falando sem parar', start: t, duration: 1.25, preset: 'karaoke' } });
    for (let t = t0, i = 0; t < t0 + 10; t += 2, i++) {
      const tid = `t-${t}`;
      more.push(title(tid, `TÍTULO ${t}`, t, 3, 0, { color: '#ffffff', stroke: '#000000', strokeWidth: 8 }));
      for (const [prop, v0, v1] of [['x', -300, 300], ['y', -600 + i * 200, -500 + i * 200], ['scale', 0.6, 1.1], ['rotZ', -8, 8]]) {
        more.push({ op: 'setKeyframe', clipId: tid, prop, t: 0, v: v0, ease: 'easeOut' });
        more.push({ op: 'setKeyframe', clipId: tid, prop, t: 1.5, v: v1, ease: 'easeInOut' });
        more.push({ op: 'setKeyframe', clipId: tid, prop, t: 3, v: v0, ease: 'easeOut' });
      }
    }
    for (const at of [0, 5]) {
      const iid = `i-${t0 + at}`;
      more.push({ op: 'addClip', clip: { kind: 'image', id: iid, mediaId: med('logo'), start: t0 + at, duration: 4.5, threeD: true } });
      more.push({ op: 'setProperty', clipId: iid, prop: 'scale', value: 0.25 });
      more.push({ op: 'setKeyframe', clipId: iid, prop: 'rotY', t: 0, v: -60, ease: 'easeOut' });
      more.push({ op: 'setKeyframe', clipId: iid, prop: 'rotY', t: 4, v: 60, ease: 'easeOut' });
    }
    more.push({ op: 'addEffect', effect: t0 % 20 ? 'glitch-digital' : 'vhs-caseira', at: t0 + 3, duration: 3 });
    run(more, 'camadas a mais');
  }
  return { fails, clips: p().clips.length, kinds: p().clips.reduce((a, c) => ((a[c.kind] = (a[c.kind] ?? 0) + 1), a), {}) };
}, [SECONDS, Number(process.env.BENCH_GRANDE ?? 0)]);
// BENCH_PROJETO=<arquivo .diretor.json>: mede um projeto de verdade no lugar do de teste (sem os sons: a mídia deles
// não vem junto, e o que se mede aqui é o desenho).
if (process.env.BENCH_PROJETO) {
  const real = JSON.parse(readFileSync(process.env.BENCH_PROJETO, 'utf8'));
  real.clips = real.clips.filter((c) => c.kind !== 'audio');
  real.media = [];
  real.audio = undefined;
  Object.assign(
    built,
    await ev((proj) => {
      const s = window.__diretor.session;
      s.load(proj, null);
      return { fails: [], clips: s.project.clips.length, kinds: s.project.clips.reduce((a, c) => ((a[c.kind] = (a[c.kind] ?? 0) + 1), a), {}), real: proj.name };
    }, real),
  );
}
console.log('projeto:', JSON.stringify(built));

// BENCH_QUADRO=placa|processador: onde a exportação monta o quadro (sem isto, o app escolhe pela placa que achou).
if (process.env.BENCH_QUADRO) await ev((v) => (window.__diretorExportCanvas = v), process.env.BENCH_QUADRO);
const settle = () => ev(() => window.__diretor.previewSettled());
const result = { quando: new Date().toISOString(), segundos: SECONDS, projeto: built, gpu: await ev(() => window.__diretor.previewState.gpu()) };
// O preparo sozinho dos trechos pesados concorre com as medidas: fica parado.
await ev(() => window.__diretor.renderCache.setAuto(false));
const first = await ev(async () => {
  const s = performance.now();
  window.__diretor.playback.seek(1);
  await window.__diretor.previewSettled();
  return Math.round(performance.now() - s);
});
console.log('primeiro quadro parado (ms):', first);
result.primeiroQuadroMs = first;
// Parado, sem ninguém mexer: a prévia não deveria desenhar nada (cada desenho a mais é uma travada no app).
const idle = async (ms) =>
  ev(async (ms) => {
    const d = window.__diretor;
    const draws0 = d.previewState.draws;
    let worst = 0;
    let last = performance.now();
    let on = true;
    const tick = (now) => {
      worst = Math.max(worst, now - last);
      last = now;
      if (on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    await new Promise((r) => setTimeout(r, ms));
    on = false;
    return { desenhos: d.previewState.draws - draws0, maiorTravadaMs: Math.round(worst) };
  }, ms);
if (process.env.BENCH_RASTRO)
  await ev(() => {
    // Quem pediu cada desenho (para achar o que redesenha a prévia sem ninguém mexer).
    const st = window.__diretor.previewState;
    let n = st.draws;
    window.__rastro = {};
    Object.defineProperty(st, 'draws', {
      get: () => n,
      set: (v) => {
        n = v;
        const k = (new Error().stack ?? '').split('\n').slice(2, 7).map((l) => l.trim().replace(/\(.*[\\/]/, '(')).join(' < ');
        window.__rastro[k] = (window.__rastro[k] ?? 0) + 1;
        console.log(`RASTRO ${Math.round(performance.now())} ${k}`);
      },
    });
  });
result.parada8s = await idle(8000);
if (process.env.BENCH_RASTRO) console.log('rastro:', JSON.stringify(await ev(() => window.__rastro), null, 1));
console.log('parada por 8 s:', JSON.stringify(result.parada8s));
await page.screenshot({ path: join(out, `projeto${name ? '-' + name : ''}.png`), timeout: 20_000 }).catch((e) => console.log('sem foto:', String(e).split('\n')[0]));

// BENCH_DESENHOS=1: conta cada drawImage do canvas comum por quem chamou e pelos tamanhos (de onde vem, para onde
// vai), com o tempo somado. Com `npx vite build --minify false` antes, os nomes das funções saem legíveis.
if (process.env.BENCH_DESENHOS)
  await ev(() => {
    const seen = (window.__desenhos = {});
    for (const C of [OffscreenCanvasRenderingContext2D, CanvasRenderingContext2D]) {
      const real = C.prototype.drawImage;
      C.prototype.drawImage = function (src, ...rest) {
        const s = performance.now();
        const r = real.call(this, src, ...rest);
        const ms = performance.now() - s;
        const who = (new Error().stack ?? '')
          .split('\n')
          .slice(2, 6)
          .map((l) => l.trim().replace(/^at /, '').replace(/ \(.*$/, ''))
          .join(' < ');
        const key = `${who} | ${src.width ?? src.videoWidth}x${src.height ?? src.videoHeight} → ${this.canvas.width}x${this.canvas.height}${rest.length > 4 ? ' (pedaço)' : ''}`;
        const o = (seen[key] ??= { n: 0, ms: 0 });
        o.n++;
        o.ms += ms;
        // No rastro, a mesma imagem copiada de novo para um canvas à toa: só a cópia, sem o desenho que a primeira espera.
        if (who.includes('averageShots') && !window.__copiando) {
          window.__copiando = true;
          const junk = (window.__lixo ??= new OffscreenCanvas(this.canvas.width, this.canvas.height).getContext('2d'));
          const s2 = performance.now();
          junk.drawImage(src, ...rest);
          const again = (seen[`SÓ A CÓPIA, de novo | ${key}`] ??= { n: 0, ms: 0 });
          again.n++;
          again.ms += performance.now() - s2;
          window.__copiando = false;
        }
        return r;
      };
    }
  });

// BENCH_PERFIL=1: grava o perfil de CPU da janela durante as medidas (abre no DevTools, aba Performance).
const cdp = process.env.BENCH_PERFIL ? await page.context().newCDPSession(page) : null;
// Na medida da linha do tempo, um perfil para cada gesto (perfil-linha-<gesto>.cpuprofile).
if (cdp) {
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
  if (only !== 'linha') await cdp.send('Profiler.start');
}

if (!only || only === 'edicao') {
  // Clique na régua (quadro parado novo) e uma edição no mesmo quadro (mudar a posição de um título).
  const seek = [];
  const edit = [];
  for (const t of [1.5, 3, 5, 6.5, 8.5, 2, 7]) {
    const a = await ev(async (t) => {
      const s = performance.now();
      window.__diretor.playback.seek(t);
      await window.__diretor.previewSettled();
      return performance.now() - s;
    }, t);
    seek.push(Math.round(a));
    const b = await ev(async () => {
      const s = performance.now();
      window.__diretor.session.dispatch([{ op: 'setProperty', clipId: 't-onda', prop: 'x', value: Math.round(Math.random() * 40) }]);
      await window.__diretor.previewSettled();
      return performance.now() - s;
    });
    edit.push(Math.round(b));
  }
  const mid = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  result.parado = { cliqueMs: seek, cliqueMediana: mid(seek), edicaoMs: edit, edicaoMediana: mid(edit) };
  console.log('parado:', JSON.stringify(result.parado));
}

// Quanto custa cada desenho da prévia parada, o rápido e o inteiro, num trecho pesado (BENCH_SO=desenhos: só isto).
const drawCosts = async () => {
  await ev(() => window.__diretor.playback.seek(3));
  await settle();
  await ev(() => (window.__diretor.previewState.log.length = 0));
  for (let i = 0; i < 4; i++) {
    await ev((i) => void window.__diretor.session.dispatch([{ op: 'setProperty', clipId: 't-neon', prop: 'x', value: i * 9 }]), i);
    await settle();
  }
  // Mexendo sem parar (um número arrastado): só desenhos rápidos, um atrás do outro.
  for (let i = 0; i < 6; i++) {
    await ev(async (i) => {
      window.__diretor.session.dispatch([{ op: 'setProperty', clipId: 't-neon', prop: 'x', value: 40 + i * 9 }]);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, i);
  }
  await settle();
  result.desenhos = await ev(() => window.__diretor.previewState.log);
  console.log('desenhos (trecho pesado):', JSON.stringify(result.desenhos));
};
if (only === 'desenhos') await drawCosts();

// BENCH_SO=fotos: fotos da linha do tempo (rolada para baixo, faixas baixas, alta, mapa), em .bench-output/foto-*.png.
if (only === 'fotos') {
  const foto = async (n) => {
    await ev(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.screenshot({ path: join(out, `foto-${n}.png`), timeout: 30_000 }).catch((e) => console.log('sem foto', n, String(e).split('\n')[0]));
  };
  await ev(() => window.__diretor.renderCache.setAuto(false));
  await ev(() => window.__diretor.playback.seek(12));
  await settle();
  await foto('1-normal');
  await ev(() => (document.querySelector('.tl-body').scrollTop = 260));
  await foto('2-rolada');
  await page.click('[data-testid=timeline-dense]');
  await ev(() => (document.querySelector('.tl-body').scrollTop = 0));
  await foto('3-baixas');
  await page.click('[data-testid=timeline-tall]');
  await foto('4-alta');
  const map = await page.locator('[data-testid=timeline-map] .tl-map-area').boundingBox();
  if (map) await page.mouse.click(map.x + map.width * 0.6, map.y + map.height * 0.8);
  await foto('5-mapa');
  await page.click('[data-testid=timeline-fit]');
  await foto('6-tudo');
  console.log('mapa:', JSON.stringify(map), JSON.stringify(await ev(() => ({ top: document.querySelector('.tl-body').scrollTop, left: document.querySelector('.tl-scroll').scrollLeft, maxY: document.querySelector('.tl-body').style.getPropertyValue('--tl-max-y'), ruler: document.querySelector('.tl-scroll .ruler').getBoundingClientRect().top, body: document.querySelector('.tl-body').getBoundingClientRect().top }))));
}

if (only === 'linha') {
  // A linha do tempo com o mouse de verdade: cada passo espera a tela pintar, então "msPorPasso" é o tempo que a
  // pessoa espera a cada movimento (16,7 = liso em 60 Hz). As outras colunas dizem onde o tempo foi.
  const m = await page.context().newCDPSession(page);
  await m.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await m.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
  const frame = () => ev(() => new Promise((r) => requestAnimationFrame(() => r())));
  const box = async (sel) => {
    const b = await page.locator(sel).first().boundingBox();
    if (!b) throw new Error(`não achei ${sel}`);
    return b;
  };
  result.linha = {};
  const measure = async (label, steps, step, before, after) => {
    await settle();
    await before?.();
    const draws0 = await ev(() => window.__diretor.previewState.draws);
    const m0 = await metrics();
    if (cdp) await cdp.send('Profiler.start');
    // BENCH_TRACO=1: o rastro do navegador (pintura, layout, estilo) de cada gesto, em traco-linha-<gesto>.json.
    const traced = process.env.BENCH_TRACO ? [] : null;
    if (traced) {
      m.on('Tracing.dataCollected', (d) => traced.push(...d.value));
      await m.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'cc', 'blink'] } });
    }
    const times = [];
    for (let i = 0; i < steps; i++) {
      const s = Date.now();
      await step(i);
      await frame();
      times.push(Date.now() - s);
    }
    const m1 = await metrics();
    if (traced) {
      const done = new Promise((r) => m.once('Tracing.tracingComplete', r));
      await m.send('Tracing.end');
      await done;
      m.removeAllListeners('Tracing.dataCollected');
      writeFileSync(join(out, `traco-linha-${label}.json`), JSON.stringify(traced));
    }
    if (cdp) writeFileSync(join(out, `perfil-linha-${label}.cpuprofile`), JSON.stringify((await cdp.send('Profiler.stop')).profile));
    await after?.();
    const sorted = [...times].sort((a, b) => a - b);
    const per = (k) => Math.round(((m1[k] - m0[k]) * 1000 * 10) / steps) / 10;
    const r = {
      msPorPasso: Math.round((times.reduce((a, b) => a + b, 0) / steps) * 10) / 10,
      pior: sorted[sorted.length - 1],
      script: per('ScriptDuration'),
      estilo: per('RecalcStyleDuration'),
      layout: per('LayoutDuration'),
      tarefa: per('TaskDuration'),
      desenhosDaPrevia: (await ev(() => window.__diretor.previewState.draws)) - draws0,
      escalaDaPrevia: await ev(() => window.__diretor.previewState.scale ?? 1),
    };
    result.linha[label] = r;
    console.log(`linha ${label}:`, JSON.stringify(r));
  };
  const N = 30;
  const scroll = await box('.tl-scroll');
  const ruler = await box('.tl-scroll .ruler');
  const y0 = ruler.y + ruler.height / 2;
  const xa = scroll.x + 60;
  const xb = scroll.x + scroll.width - 80;
  const lerp = (i) => xa + ((xb - xa) * (i + 1)) / N;
  await page.screenshot({ path: join(out, `linha${name ? '-' + name : ''}.png`), timeout: 20_000 }).catch(() => {});
  // 1) Passar o mouse por cima das faixas (a linha que segue o mouse).
  const lane = await box('.tl-scroll .lane');
  await measure('passarOMouse', N, (i) => page.mouse.move(lerp(i), lane.y + 10));
  // 2) Arrastar a agulha pela régua.
  await measure('arrastarAgulha', N, (i) => page.mouse.move(lerp(i), y0), async () => { await page.mouse.move(xa, y0); await page.mouse.down(); }, () => page.mouse.up());
  // 3) Mover um título para o lado e soltar; 4) esticar a ponta dele.
  const pick = await ev(() => {
    const el = [...document.querySelectorAll('.tl-scroll .clip[data-clip]')].find((e) => /^t-/.test(e.dataset.clip) && e.getBoundingClientRect().width > 60);
    return el?.dataset.clip ?? null;
  });
  if (pick) {
    // As faixas de baixo ficam fora da área: rola até o título aparecer.
    await ev((id) => document.querySelector(`.tl-scroll .clip[data-clip="${id}"]`).scrollIntoView({ block: 'center' }), pick);
    await frame();
    const c = await box(`.tl-scroll .clip[data-clip="${pick}"]`);
    const cy = c.y + c.height / 2;
    await measure('moverClipe', N, (i) => page.mouse.move(c.x + c.width / 2 + (i + 1) * 6, cy), async () => { await page.mouse.move(c.x + c.width / 2, cy); await page.mouse.down(); }, () => page.mouse.up());
    const where = (id) => ev((id) => { const c = window.__diretor.session.project.clips.find((x) => x.id === id); return [c.start, c.duration]; }, id);
    console.log('  movido:', pick, JSON.stringify(await where(pick)));
    await ev(() => window.__diretor.session.undo());
    console.log('  desfeito:', JSON.stringify(await where(pick)));
    const c2 = await box(`.tl-scroll .clip[data-clip="${pick}"]`);
    await measure('esticarPonta', N, (i) => page.mouse.move(c2.x + c2.width - 2 + (i + 1) * 3, cy), async () => { await page.mouse.move(c2.x + c2.width - 2, cy); await page.mouse.down(); }, () => page.mouse.up());
    console.log('  esticado:', JSON.stringify(await where(pick)));
    await ev(() => window.__diretor.session.undo());
    // 5) Clicar em clipes diferentes (trocar a seleção e o painel de propriedades).
    const ids = await ev(() => [...document.querySelectorAll('.tl-scroll .clip[data-clip]')].filter((e) => e.getBoundingClientRect().width > 30).slice(0, 40).map((e) => e.dataset.clip));
    await measure('selecionar', Math.min(12, ids.length), async (i) => {
      const b = await page.locator(`.tl-scroll .clip[data-clip="${ids[(i * 3) % ids.length]}"]`).first().boundingBox();
      if (b) await page.mouse.click(b.x + Math.min(20, b.width / 2), b.y + b.height / 2);
    });
  }
  // 6) Rolar para o lado e 7) zoom com Ctrl + roda.
  await page.mouse.move(scroll.x + scroll.width / 2, lane.y + 10);
  await measure('zoom', 12, (i) => { return (async () => { await page.keyboard.down('Control'); await page.mouse.wheel(0, i < 6 ? -120 : 120); await page.keyboard.up('Control'); })(); });
  await measure('rolarParaOLado', N, (i) => page.mouse.wheel(i < N / 2 ? 240 : -240, 0));
  await drawCosts();
  // 8) Uma edição pelo painel (mudar um número) com a agulha num trecho leve e num pesado.
  for (const [label, t] of [['editarTrechoPesado', 3], ['editarTrechoLeve', SECONDS + 4]]) {
    await ev((t) => window.__diretor.playback.seek(t), t);
    await measure(label, 10, (i) => ev((i) => void window.__diretor.session.dispatch([{ op: 'setProperty', clipId: 't-onda', prop: 'x', value: i * 7 }]), i));
  }
}

if (!only || only === 'previa') {
  result.previa = {};
  for (const quality of ['full', 'half', 'quarter']) {
    await ev((q) => window.__diretor.proxies.setQuality?.(q), quality);
    await ev(() => window.__diretor.playback.seek(0));
    await settle();
    const r = await ev(async (D) => {
      const d = window.__diretor;
      const gaps = [];
      let last = performance.now();
      let on = true;
      const tick = (now) => {
        gaps.push(now - last);
        last = now;
        if (on) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      const draws0 = d.previewState.draws;
      const t0 = performance.now();
      d.playback.set({ playing: true });
      // Toca o projeto inteiro (ou 25 s de relógio, se ele não andar).
      while (performance.now() - t0 < 25_000 && d.playback.get().playing && d.playback.get().time < D - 0.2) await new Promise((r) => setTimeout(r, 50));
      const wall = (performance.now() - t0) / 1000;
      const reached = d.playback.get().time;
      d.playback.set({ playing: false });
      on = false;
      gaps.sort((a, b) => a - b);
      return {
        quadrosPorSegundo: Math.round(((d.previewState.draws - draws0) / wall) * 10) / 10,
        segundosDeRelogio: Math.round(wall * 10) / 10,
        chegouEm: Math.round(reached * 100) / 100,
        maiorTravadaMs: Math.round(gaps[gaps.length - 1] ?? 0),
        travadaP95Ms: Math.round(gaps[Math.floor(gaps.length * 0.95)] ?? 0),
        desenhadoPor: d.previewState.drawnBy,
      };
    }, SECONDS);
    result.previa[quality] = r;
    console.log(`prévia ${quality}:`, JSON.stringify(r));
    await settle();
  }
}

if (!only || only === 'export') {
  const log = join(env.DIRETOR_USER_DATA, 'exportacao.log');
  const lastLine = async () => {
    for (let i = 0; i < 40 && !existsSync(log); i++) await new Promise((r) => setTimeout(r, 100));
    const last = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').pop() : '';
    return last.includes('{') ? JSON.parse(last.slice(last.indexOf('{'))) : null;
  };
  const perFrame = (line) => (line ? Object.fromEntries(Object.entries(line.msTotal).map(([k, v]) => [k, Math.round((v / line.quadrosMedidos) * 10) / 10])) : null);
  if (process.env.BENCH_COMPLETO) {
    // O projeto inteiro, como o botão Exportar.
    const mp4 = join(out, `saida${name ? '-' + name : ''}.mp4`);
    rmSync(mp4, { force: true });
    rmSync(log, { force: true });
    // BENCH_RASCUNHO=1: como a chave "Rascunho rápido" da tela Exportar (720p, metade dos quadros, sem rastro).
    const r = await ev(
      async ({ outPath, draft }) => {
        const d = window.__diretor;
        const st = d.session.project.settings;
        const k = Math.min(1, 720 / Math.min(st.width, st.height));
        const even = (n) => Math.round(n / 2) * 2;
        const output = draft
          ? { width: even(st.width * k), height: even(st.height * k), fps: st.fps > 30 ? st.fps / 2 : st.fps, videoBitrate: 4_000_000, audioBitrate: 160_000, quickSync: false, volume: 'original', draft: true }
          : undefined;
        // A previsão do tempo que falta em alguns pontos: pelo peso dos quadros e contando todos iguais.
        const marks = [];
        let since = 0;
        const s = performance.now();
        const onProgress = (p) => {
          if (p.phase !== 'frames') return;
          since ||= performance.now();
          const share = p.frame / p.total;
          const at = [0.02, 0.05, 0.1, 0.25, 0.5].find((x) => share >= x && !marks.some((m) => m.em === x));
          if (!at) return;
          const el = (performance.now() - since) / 1000;
          marks.push({ em: at, passou: Math.round(el), faltaPeloPeso: p.work ? Math.round((el * (1 - p.work)) / p.work) : null, faltaIgual: Math.round((el * (1 - share)) / share) });
        };
        const res = await d.exportProject(d.session.project, { outPath, output, onProgress });
        const end = (performance.now() - since) / 1000;
        return { ...res, wall: (performance.now() - s) / 1000, previsao: marks.map((m) => ({ ...m, faltavaDeVerdade: Math.round(end - m.passou) })) };
      },
      { outPath: mp4, draft: !!process.env.BENCH_RASCUNHO },
    );
    const line = await lastLine();
    result.exportacao = {
      ok: r.ok,
      erro: r.error,
      codificador: r.encoder,
      quadros: r.frames,
      previsao: r.previsao,
      segundosTotais: Math.round(r.wall * 10) / 10,
      segundosDosQuadros: r.seconds ? Math.round(r.seconds * 10) / 10 : null,
      msPorQuadro: r.frames ? Math.round((r.seconds * 1000) / r.frames) : null,
      etapasMsPorQuadro: perFrame(line),
      porSegundo: line?.porSegundo,
      videos: line?.videos,
    };
    console.log('exportação:', JSON.stringify({ ...result.exportacao, porSegundo: undefined }));
    if (!process.env.BENCH_GUARDAR) rmSync(mp4, { force: true });
  } else {
    // Só alguns trechos (meio segundo cada), no tamanho cheio: o mesmo caminho da exportação, em poucos minutos.
    const spans = (process.env.BENCH_TRECHOS ?? '1-1.5,2.6-3.1,5-5.5,8-8.5').split(',').map((x) => x.split('-').map(Number));
    result.trechos = [];
    let frames = 0;
    let seconds = 0;
    for (const [i, [start, end]] of spans.entries()) {
      rmSync(log, { force: true });
      const r = await ev(
        async ({ start, end, key }) => {
          const d = window.__diretor;
          return d.exportProject(d.session.project, { cache: { key, range: { start, end }, resolve: (m) => m.path } });
        },
        { start, end, key: String(i).padStart(32, 'b') },
      );
      const line = await lastLine();
      frames += r.frames ?? 0;
      seconds += r.seconds ?? 0;
      const one = { de: start, ate: end, ok: r.ok, erro: r.error, quadros: r.frames, msPorQuadro: r.frames ? Math.round((r.seconds * 1000) / r.frames) : null, etapasMsPorQuadro: perFrame(line), quadro: line?.quadro, nota: line?.quadroNota, amostra: line?.amostra };
      result.trechos.push(one);
      console.log('trecho:', JSON.stringify(one));
      if (process.env.BENCH_GUARDAR && r.outPath) execFileSync('cp', [r.outPath, join(out, `trecho-${i}${name ? '-' + name : ''}.mp4`)]);
    }
    if (process.env.BENCH_COMPARAR) {
      // O mesmo trecho montado no processador e na placa, no mesmo projeto aberto (as mesmas sementes dos efeitos):
      // a imagem tem de sair igual, a menos da suavização das bordas.
      result.comparacao = [];
      for (const [i, [start, end]] of spans.entries()) {
        const files = [];
        for (const where of ['processador', 'placa']) {
          const r = await ev(
            async ({ start, end, key, where }) => {
              const d = window.__diretor;
              window.__diretorExportCanvas = where;
              return d.exportProject(d.session.project, { cache: { key, range: { start, end }, resolve: (m) => m.path } });
            },
            { start, end, key: `${where === 'placa' ? 'c' : 'd'}${String(i).padStart(31, 'b')}`, where },
          );
          const line = await lastLine();
          const copy = join(out, `comparar-${i}-${where}.mp4`);
          if (r.outPath) execFileSync('cp', [r.outPath, copy]);
          files.push({ copy, quadro: line?.quadro, nota: line?.quadroNota });
        }
        const err = spawnSync(FFMPEG, ['-hide_banner', '-i', files[0].copy, '-i', files[1].copy, '-lavfi', 'psnr', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
        const one = { de: start, ate: end, psnr: /average:([\d.]+|inf)/.exec(err)?.[1], menor: /min:([\d.]+|inf)/.exec(err)?.[1], montados: files.map((f) => f.quadro), nota: files[1].nota };
        result.comparacao.push(one);
        console.log('comparação:', JSON.stringify(one));
      }
    }
    result.exportacao = { quadros: frames, msPorQuadro: frames ? Math.round((seconds * 1000) / frames) : null };
    console.log('exportação (trechos):', JSON.stringify(result.exportacao));
  }
}

if (process.env.BENCH_DESENHOS) {
  const rows = Object.entries(await ev(() => window.__desenhos)).sort((a, b) => b[1].ms - a[1].ms);
  console.log('drawImage:', rows.reduce((a, [, v]) => a + v.n, 0), 'chamadas,', Math.round(rows.reduce((a, [, v]) => a + v.ms, 0)), 'ms');
  for (const [k, v] of rows.slice(0, 14)) console.log(`  ${String(v.n).padStart(6)} × ${String(Math.round(v.ms)).padStart(7)} ms  ${k}`);
}
if (cdp && only !== 'linha') writeFileSync(join(out, `perfil${name ? '-' + name : ''}.cpuprofile`), JSON.stringify((await cdp.send('Profiler.stop')).profile));
if (errors.length) result.erros = errors.slice(0, 10);
writeFileSync(join(out, `resultado${name ? '-' + name : ''}.json`), JSON.stringify(result, null, 2));
await app.close();
