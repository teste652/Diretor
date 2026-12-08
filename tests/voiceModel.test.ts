// Modelo de voz (Whisper local): a lista de arquivos, o caminho seguro e o download com retomada.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ensureVoiceModel, safeChildPath, VOICE_MODEL, voiceModelDir, voiceModelFiles, voiceModelUrl, type VoiceProgress } from '../src/main/voiceModel';

const bodyOf = (text: string) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(text));
      c.close();
    },
  });

const okRes = (text: string, headers: Record<string, string> = { 'content-length': String(text.length) }) =>
  ({ ok: true, status: 200, headers: new Headers(headers), body: bodyOf(text) }) as unknown as Response;

describe('Modelo de voz: arquivos e caminhos', () => {
  it('lista o que o pipeline q8 lê e monta a URL do espelho oficial', () => {
    const files = voiceModelFiles();
    expect(files).toContain('onnx/encoder_model_quantized.onnx');
    expect(files).toContain('onnx/decoder_model_merged_quantized.onnx');
    expect(files).toContain('tokenizer.json');
    expect(files).toHaveLength(7);
    expect(voiceModelUrl('config.json')).toBe(`https://huggingface.co/${VOICE_MODEL}/resolve/main/config.json`);
    expect(voiceModelDir('/dados')).toBe(join('/dados', 'modelos'));
  });

  it('caminho seguro: fica dentro da raiz; "..", absoluto, barra invertida e vazio são negados', () => {
    const root = resolve('/srv/modelos');
    expect(safeChildPath(root, 'a/b.json')).toBe(join(root, 'a', 'b.json'));
    expect(safeChildPath(root, '../fora.txt')).toBe(null);
    expect(safeChildPath(root, 'a/../../fora.txt')).toBe(null);
    expect(safeChildPath(root, '/etc/passwd')).toBe(null);
    expect(safeChildPath(root, 'a\\b')).toBe(null);
    expect(safeChildPath(root, '')).toBe(null);
    expect(safeChildPath(root, 'a\0b')).toBe(null);
  });
});

describe('Modelo de voz: download', () => {
  it('baixa o que falta com andamento, grava via .part e pula o que já existe', async () => {
    const ud = mkdtempSync(join(tmpdir(), 'diretor-voz-modelo-'));
    const rootDir = join(voiceModelDir(ud), ...VOICE_MODEL.split('/'));
    // Um arquivo já no disco: não é baixado de novo.
    mkdirSync(rootDir, { recursive: true });
    writeFileSync(join(rootDir, 'config.json'), '{"ja":"existe"}');
    const asked: string[] = [];
    const progress: VoiceProgress[] = [];
    const got = await ensureVoiceModel(
      ud,
      async (url) => {
        asked.push(url);
        return okRes(`conteudo de ${url.split('/').pop()}`);
      },
      (p) => progress.push(p),
    );
    expect(got).toEqual({ ok: true });
    expect(asked).toHaveLength(voiceModelFiles().length - 1);
    expect(asked.some((u) => u.includes('config.json') && !u.includes('_config'))).toBe(false);
    expect(readFileSync(join(rootDir, 'config.json'), 'utf8')).toBe('{"ja":"existe"}');
    expect(readFileSync(join(rootDir, 'tokenizer.json'), 'utf8')).toBe('conteudo de tokenizer.json');
    expect(existsSync(join(rootDir, 'onnx', 'encoder_model_quantized.onnx'))).toBe(true);
    // O último aviso de cada arquivo diz o total; nenhum .part sobra.
    expect(progress.at(-1)?.totalBytes).toBeGreaterThan(0);
    expect(readdirSync(rootDir).some((f) => f.endsWith('.part'))).toBe(false);
  });

  it('servidor com erro, resposta incompleta e rede fora devolvem erro claro, sem arquivo pela metade', async () => {
    const ud = mkdtempSync(join(tmpdir(), 'diretor-voz-erros-'));
    const rootDir = join(voiceModelDir(ud), ...VOICE_MODEL.split('/'));
    const e500 = await ensureVoiceModel(ud, async () => ({ ok: false, status: 503, headers: new Headers(), body: null }) as unknown as Response, () => undefined);
    expect(e500.ok).toBe(false);
    expect(!e500.ok && e500.error).toMatch(/503/);

    // O tamanho anunciado não bate: o .part é jogado fora.
    const curto = await ensureVoiceModel(ud, async (url) => okRes(`x de ${url.split('/').pop()}`, { 'content-length': '999999' }), () => undefined);
    expect(curto.ok).toBe(false);
    expect(!curto.ok && curto.error).toMatch(/incompleto/);
    expect(existsSync(join(rootDir, 'config.json'))).toBe(false);
    expect(!existsSync(rootDir) || readdirSync(rootDir).every((f) => !f.endsWith('.part'))).toBe(true);

    const rede = await ensureVoiceModel(
      ud,
      async () => {
        throw new Error('sem internet');
      },
      () => undefined,
    );
    expect(rede.ok).toBe(false);
    expect(!rede.ok && rede.error).toMatch(/sem internet/);
  });
});
