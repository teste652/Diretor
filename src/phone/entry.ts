// O que vai para a Cloudflare: a caixa com o site dentro. `phone:site` é montado por scripts/build-phone.mjs.
import site from 'phone:site';
import { type Env, handle } from './worker';

export default { fetch: (req: Request, env: Env): Promise<Response> => handle(req, env, site) };
