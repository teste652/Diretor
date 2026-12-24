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

const built = await ev((D) => {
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
  return { fails, clips: p().clips.length, kinds: p().clips.reduce((a, c) => ((a[c.kind] = (a[c.kind] ?? 0) + 1), a), {}) };
}, SECONDS);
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

// BENCH_PERFIL=1: grava o perfil de CPU da janela durante as medidas (abre no DevTools, aba Performance).
const cdp = process.env.BENCH_PERFIL ? await page.context().newCDPSession(page) : null;
if (cdp) {
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
  await cdp.send('Profiler.start');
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
    const r = await ev(async (outPath) => {
      const d = window.__diretor;
      const s = performance.now();
      const res = await d.exportProject(d.session.project, { outPath });
      return { ...res, wall: (performance.now() - s) / 1000 };
    }, mp4);
    const line = await lastLine();
    result.exportacao = {
      ok: r.ok,
      erro: r.error,
      codificador: r.encoder,
      quadros: r.frames,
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
      const one = { de: start, ate: end, ok: r.ok, erro: r.error, quadros: r.frames, msPorQuadro: r.frames ? Math.round((r.seconds * 1000) / r.frames) : null, etapasMsPorQuadro: perFrame(line), quadro: line?.quadro, nota: line?.quadroNota };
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

if (cdp) writeFileSync(join(out, `perfil${name ? '-' + name : ''}.cpuprofile`), JSON.stringify((await cdp.send('Profiler.stop')).profile));
if (errors.length) result.erros = errors.slice(0, 10);
writeFileSync(join(out, `resultado${name ? '-' + name : ''}.json`), JSON.stringify(result, null, 2));
await app.close();
