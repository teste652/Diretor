// A conta Cloudflare da pessoa, do jeito que o Diretor usa para pôr a caixa do celular no ar (src/phone/worker.ts): acha a
// conta, cria o lugar dos arquivos (R2), manda o programa da caixa e liga o endereço dele.
import { createHash, randomBytes } from 'node:crypto';

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export const SCRIPT = 'diretor-celular';
const BUCKET = 'diretor-celular';
const COMPAT = '2026-06-01';

export const sha256Hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** O que deu errado, com o que a pessoa faz para resolver (a tela mostra o botão certo). */
export class CloudError extends Error {
  constructor(
    message: string,
    readonly fix: 'token' | 'r2' | null = null,
    readonly code = 0,
  ) {
    super(message);
  }
}

export class PhoneCloud {
  constructor(
    private token: string,
    private fetch: Fetch,
    private base = 'https://api.cloudflare.com/client/v4',
  ) {}

  private async call<T>(method: string, path: string, body?: unknown, multipart?: { type: string; bytes: ArrayBuffer }): Promise<T> {
    let r: Response;
    try {
      r = await this.fetch(`${this.base}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.token}`, ...(multipart ? { 'content-type': multipart.type } : body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: multipart ? multipart.bytes : body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new CloudError('Não consegui falar com a Cloudflare. Confira a internet e tente de novo.');
    }
    const j = (await r.json().catch(() => null)) as { success?: boolean; result?: T; errors?: { code?: number; message?: string }[] } | null;
    if (r.ok && j?.success !== false) return (j?.result ?? null) as T;
    const e = j?.errors?.[0];
    const code = e?.code ?? r.status;
    if (path.includes('/r2/') && (code === 10042 || /enable r2/i.test(e?.message ?? ''))) throw new CloudError('O R2 ainda não está ativo na sua conta da Cloudflare.', 'r2', code);
    if (r.status === 401 || r.status === 403 || code === 9109 || code === 10000 || code === 6003) throw new CloudError('A Cloudflare não aceitou o código. Crie outro pelo botão e cole de novo.', 'token', code);
    throw new CloudError(`A Cloudflare respondeu com erro: ${e?.message ?? `código ${r.status}`}`, null, code);
  }

  accounts(): Promise<{ id: string; name: string }[]> {
    return this.call<{ id: string; name: string }[]>('GET', '/accounts').then((a) => (a ?? []).map(({ id, name }) => ({ id, name })));
  }

  /** Põe a caixa no ar (ou atualiza a que já está). Devolve o endereço. */
  async deploy(account: string, script: string, pcHash: string): Promise<string> {
    const at = `/accounts/${account}`;
    await this.call('POST', `${at}/r2/buckets`, { name: BUCKET }).catch((e: unknown) => {
      if (!(e instanceof CloudError) || (e.code !== 10004 && !/already exists/i.test(e.message))) throw e;
    });
    const form = new FormData();
    const metadata = {
      main_module: 'worker.js',
      compatibility_date: COMPAT,
      bindings: [
        { type: 'r2_bucket', name: 'BUCKET', bucket_name: BUCKET },
        { type: 'secret_text', name: 'PC_HASH', text: pcHash },
      ],
    };
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('worker.js', new Blob([script], { type: 'application/javascript+module' }), 'worker.js');
    const packed = new Response(form);
    await this.call('PUT', `${at}/workers/scripts/${SCRIPT}`, undefined, { type: packed.headers.get('content-type')!, bytes: await packed.arrayBuffer() });
    let sub = await this.call<{ subdomain?: string } | null>('GET', `${at}/workers/subdomain`).then(
      (r) => r?.subdomain,
      (e: unknown) => {
        if (e instanceof CloudError && e.fix) throw e;
        return undefined;
      },
    );
    // Conta que nunca usou o Workers: ganha um endereço só dela (sem o nome da pessoa).
    if (!sub) sub = (await this.call<{ subdomain: string }>('PUT', `${at}/workers/subdomain`, { subdomain: `diretor-${randomBytes(4).toString('hex')}` })).subdomain;
    await this.call('POST', `${at}/workers/scripts/${SCRIPT}/subdomain`, { enabled: true, previews_enabled: false });
    return `https://${SCRIPT}.${sub}.workers.dev`;
  }

  async remove(account: string): Promise<void> {
    await this.call('DELETE', `/accounts/${account}/workers/scripts/${SCRIPT}`).catch(() => undefined);
    await this.call('DELETE', `/accounts/${account}/r2/buckets/${BUCKET}`).catch(() => undefined);
  }
}
