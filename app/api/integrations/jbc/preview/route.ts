import {NextResponse} from 'next/server';
import {makeVerifier, MAX_BODY} from '../../../../../scripts/jbc-transport.mjs';
import {planPreview} from '../../../../../scripts/jbc-preview.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
let verify: ReturnType<typeof makeVerifier> | undefined;
let activeSecret: string | undefined;
const respond = (body: object, status = 200) => NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(req: Request) {
  // Esta rota só é habilitada explicitamente em homologação isolada.
  if (process.env.JBC_PREVIEW_ENABLED !== 'true' || process.env.JBC_INTEGRATION_ENV !== 'isolated-test')
    return respond({error:'not found'},404);
  const secret = process.env.JBC_INTEGRATION_SECRET || '';
  if (Buffer.byteLength(secret) < 32) return respond({error:'unavailable'},503);
  let scope: unknown;
  try { scope = JSON.parse(process.env.JBC_INTEGRATION_COMPANIES || '[]'); } catch { return respond({error:'unavailable'},503); }
  if (!Array.isArray(scope) || !scope.length || !scope.every(s=>typeof s==='string' && s.trim()))
    return respond({error:'unavailable'},503);
  if (!verify || activeSecret !== secret) { verify=makeVerifier({secret}); activeSecret=secret; }
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return respond({error:'unsupported media type'},415);
  const reader = req.body?.getReader();
  if (!reader) return respond({error:'invalid body'},400);
  const parts: Uint8Array[] = [];
  let size=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>MAX_BODY) { await reader.cancel(); return respond({error:'too large'},413); }
      parts.push(value);
    }
  } catch { return respond({error:'invalid body'},400); }
  const body=Buffer.concat(parts);
  if (!verify(body,req.headers)) return respond({error:'unauthorized'},401);
  try {
    const snapshot: unknown=JSON.parse(body.toString('utf8'));
    // Não consulta cadastros reais nesta fase; colisões internas apenas.
    return respond({...planPreview(snapshot,{allowedCompanies:new Set<string>(scope)}),existingDatabaseChecked:false});
  } catch { return respond({error:'invalid snapshot or scope'},400); }
}
