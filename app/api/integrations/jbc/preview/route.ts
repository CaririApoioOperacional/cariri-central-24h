import {NextResponse} from 'next/server';
import {makeVerifier, MAX_BODY} from '../../../../../scripts/jbc-transport.mjs';
import {prisma} from '../../../../../lib/prisma';
import {applySignedEnrollment} from '../../../../../lib/jbc-enrollment';
import {reconcileJbcClients,validateManifest} from '../../../../../lib/jbc-revocation';
import {planPreview} from '../../../../../scripts/jbc-preview.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
let verify: ReturnType<typeof makeVerifier> | undefined;
let activeSecret: string | undefined;
const respond = (body: object, status = 200) => NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(req: Request) {
  // Esta rota só é habilitada explicitamente em homologação isolada.
  if (process.env.JBC_PREVIEW_ENABLED !== 'true' || !['isolated-test','shared-current'].includes(process.env.JBC_INTEGRATION_ENV||''))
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
  const allowedCompanies=new Set<string>(scope);
  let snapshot: unknown;
  let preliminary: ReturnType<typeof planPreview>|undefined;
  let manifest: ReturnType<typeof validateManifest>|undefined;
  try {
    snapshot=JSON.parse(body.toString('utf8'));
    if((snapshot as {mode?:string})?.mode==='reconcile'){
      if(process.env.JBC_INTEGRATION_ENV!=='shared-current'||process.env.JBC_ENROLLMENT_ENABLED!=='true')return respond({error:'not found'},404);
      manifest=validateManifest(snapshot,allowedCompanies);
    }else preliminary=planPreview(snapshot,{allowedCompanies});
  } catch { return respond({error:'invalid snapshot or scope'},400); }
  // Banco isolado: chave única impede replay mesmo entre processos.
  // Nenhum registro operacional ou financeiro será alterado.
  try {
    const nonce=req.headers.get('x-jbc-nonce')!;
    const expiresAt=new Date((Number(req.headers.get('x-jbc-timestamp'))+121)*1000);
    await prisma.jbcIntegrationNonce.deleteMany({where:{expiresAt:{lt:new Date()}}});
    const claimed=await prisma.jbcIntegrationNonce.createMany({data:[{nonce,expiresAt}],skipDuplicates:true});
    if (claimed.count!==1) return respond({error:'unauthorized'},401);
    if(manifest)return respond(await reconcileJbcClients(manifest));
    if(!preliminary)return respond({error:'invalid snapshot'},400);
    const rows=preliminary.plans as Array<{externalId:string;candidatePhones:Array<{phone:string}>}>;
    const candidates=[...new Set(rows.flatMap(row=>row.candidatePhones.map(p=>p.phone)))];
    const existingPhones=new Set<string>();
    // Consulta somente telefones candidatos; também verifica formato nacional sem 55.
    for (let i=0;i<candidates.length;i+=500) {
      const batch=candidates.slice(i,i+500);
      const variants=[...new Set(batch.flatMap(p=>[p,p.slice(2),'+'+p]))];
      const matches=await prisma.whatsAppContact.findMany({where:{phone:{in:variants}},select:{phone:true}});
      for(const match of matches) {
        const digits=match.phone.replace(/[^0-9]/g,'');
        const normalized=digits.length===10||digits.length===11?'55'+digits:digits;
        existingPhones.add(normalized);
      }
    }
    const links=new Map<string,string>();
    const staleLinks:string[]=[];
    const companyConflicts:string[]=[];
    const requestedCompanies=new Map((snapshot as {clients:Array<{externalId:string;company:string}>}).clients.map(row=>[row.externalId,row.company]));
    const externalIds=rows.map(row=>row.externalId);
    for(let i=0;i<externalIds.length;i+=500) {
      const found=await prisma.jbcCustomerLink.findMany({where:{externalId:{in:externalIds.slice(i,i+500)}},select:{externalId:true,customerId:true,company:true}});
      const customers=await prisma.customer.findMany({where:{id:{in:found.map(row=>row.customerId)},active:true},select:{id:true}});
      const active=new Set(customers.map(row=>row.id));
      for(const row of found) {
        if(requestedCompanies.get(row.externalId)!==row.company) companyConflicts.push(row.externalId);
        else if(active.has(row.customerId)) links.set(row.externalId,row.customerId);
        else staleLinks.push(row.externalId);
      }
    }
    const result=planPreview(snapshot,{allowedCompanies,links,existingPhones});
    // Prévia apenas: a proposta expira e não cria cadastros até revisão humana.
    const proposalEnabled=process.env.JBC_ENROLLMENT_ENABLED==='true' && rows.length>0 && rows.length<=100 && staleLinks.length===0 && companyConflicts.length===0;
    const sourceRows=(snapshot as {clients:Array<{externalId:string;company:string;name:string;address:Record<string,string>;candidatePhones:string[];authorizedPhones?:string[]}>}).clients;
    const cleanPayload={version:1,source:'jbc-financeiro',mode:'preview',revision:result.revision,
      clients:sourceRows.map(r=>({externalId:r.externalId,company:r.company,name:r.name,
        address:{street:r.address.street,number:r.address.number,complement:r.address.complement,
          district:r.address.district,city:r.address.city,state:r.address.state,cep:r.address.cep},
        candidatePhones:[...new Set(r.candidatePhones)],authorizedPhones:[...new Set(r.authorizedPhones||[])]}))};
    if(proposalEnabled) await prisma.jbcEnrollmentProposal.deleteMany({where:{status:'PENDING',expiresAt:{lt:new Date()}}});
    const proposal=proposalEnabled
      ? await prisma.jbcEnrollmentProposal.create({data:{
          revision:result.revision,payload:cleanPayload,
          expiresAt:new Date(Date.now()+15*60*1000)
        },select:{id:true,expiresAt:true}})
      : null;
    let automatic=null;
    if(proposal && process.env.JBC_INTEGRATION_ENV==='shared-current'){
      try{automatic={status:'SYNCED',...(await applySignedEnrollment(proposal.id))};}
      catch{automatic={status:'REVIEW_REQUIRED'};}
    }
    return respond({...result,proposal,automatic,
      existingDatabaseChecked:true,existingPhoneFormatsChecked:['E164','E164_PLUS','NATIONAL'],
      staleLinks,companyConflicts,integrationMetadataWrites:proposal?2:1});
  } catch { return respond({error:'integration unavailable'},503); }
}
