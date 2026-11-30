// Autenticação da prévia. Nenhuma alteração em WAHA ou no banco.
import {createHash, createHmac, timingSafeEqual} from 'node:crypto';
export const PATH = '/api/integrations/jbc/preview';
export const MAX_BODY = 2 * 1024 * 1024;
export function makeVerifier({secret, clock = () => Math.floor(Date.now()/1000), maxNonces = 10000} = {}) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) throw new Error('Segredo inválido');
  const nonces = new Map();
  return (body, headers) => {
    if (!Buffer.isBuffer(body) || body.length > MAX_BODY) return false;
    const ts = headers.get('x-jbc-timestamp') || '';
    const nonce = headers.get('x-jbc-nonce') || '';
    const sig = headers.get('x-jbc-signature') || '';
    if (!/^[0-9]{10}$/.test(ts) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return false;
    const now = clock(), sent = Number(ts);
    if (Math.abs(now-sent) > 120) return false;
    const digest = createHash('sha256').update(body).digest('hex');
    const canonical = ['v1','POST',PATH,ts,nonce,digest].join('\n');
    const expected = createHmac('sha256',secret).update(canonical).digest();
    if (!timingSafeEqual(expected,Buffer.from(sig,'hex'))) return false;
    for (const [key, expiry] of nonces) if (expiry < now) nonces.delete(key);
    if (nonces.has(nonce) || nonces.size >= maxNonces) return false;
    nonces.set(nonce,sent+120);
    return true;
  };
}
