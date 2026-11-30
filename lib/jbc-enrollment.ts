import {prisma} from './prisma';
import {session} from './auth';
import {planPreview} from '../scripts/jbc-preview.mjs';

export const enrollmentEnabled=()=>process.env.JBC_PREVIEW_ENABLED==='true' &&
  process.env.JBC_ENROLLMENT_ENABLED==='true' && process.env.JBC_INTEGRATION_ENV==='isolated-test';
type Row={externalId:string;company:string;name:string;address:Record<string,string>;candidatePhones:string[]};
const normalize=(p:string)=>{const d=p.replace(/[^0-9]/g,'');return d.length===10||d.length===11?'55'+d:d;};
export async function approveEnrollment(id:string) {
  if(!enrollmentEnabled()) throw new Error('Integração desativada');
  const admin=await session();
  if(admin?.role!=='ADMIN') throw new Error('Acesso negado');
  if(!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Proposta inválida');
  const companies:unknown=JSON.parse(process.env.JBC_INTEGRATION_COMPANIES||'[]');
  if(!Array.isArray(companies)||!companies.length||!companies.every(c=>typeof c==='string'&&c.trim()))
    throw new Error('Escopo inválido');
  return prisma.$transaction(async tx=>{
    const p=await tx.jbcEnrollmentProposal.findUnique({where:{id}});
    if(!p) throw new Error('Proposta inexistente');
    if(p.status==='APPROVED') return {alreadyApproved:true,count:0};
    if(p.status!=='PENDING'||p.expiresAt<=new Date()) throw new Error('Proposta expirada');
    const snap=p.payload as unknown as {clients:Row[];revision:number};
    planPreview(snap,{allowedCompanies:new Set<string>(companies)});
    if(snap.revision!==p.revision||!snap.clients.length||snap.clients.length>100)
      throw new Error('Proposta inválida');
    const claimed=await tx.jbcEnrollmentProposal.updateMany({where:{id,status:'PENDING',expiresAt:{gt:new Date()}},
      data:{status:'APPROVED',reviewedBy:admin.id,reviewedAt:new Date(),payload:{revision:p.revision,clientCount:snap.clients.length}}});
    if(claimed.count!==1) throw new Error('Proposta já revisada');
    // Revalidação dentro da transação. Não vincula nem sobrescreve registros anteriores.
    const linked=await tx.jbcCustomerLink.count({where:{externalId:{in:snap.clients.map(r=>r.externalId)}}});
    if(linked) throw new Error('Cliente já vinculado; revisão manual necessária');
    const contacts=await tx.whatsAppContact.findMany({take:10001,select:{phone:true}});
    if(contacts.length>10000) throw new Error('Base excede limite da homologação');
    const phones=new Set(contacts.map(c=>normalize(c.phone)));
    const names=new Set<string>();
    for(const row of snap.clients){
      const name=row.name.trim(), key=name.toLocaleLowerCase('pt-BR');
      if(names.has(key)||await tx.customer.findFirst({where:{name:{equals:name,mode:'insensitive'}},select:{id:true}}))
        throw new Error('Nome existente ou duplicado; revisão manual necessária');
      names.add(key);
      const a=row.address;
      if(!a.street.trim()||!a.city.trim()||!a.state.trim()) throw new Error('Endereço incompleto');
      const candidates=[...new Set(row.candidatePhones)];
      for(const phone of candidates){
        if(phones.has(phone)) throw new Error('Telefone em conflito; revisão manual necessária');
        phones.add(phone);
      }
      const customer=await tx.customer.create({data:{name,active:true}});
      const address=[a.street,a.number,a.complement,a.district,a.city,a.state,a.cep].filter(v=>v.trim()).join(', ');
      const site=await tx.site.create({data:{name:'Unidade principal',address,customerId:customer.id}});
      await tx.jbcCustomerLink.create({data:{externalId:row.externalId,company:row.company,customerId:customer.id,reviewedBy:admin.id}});
      await tx.jbcSiteLink.create({data:{externalSiteId:row.externalId+':principal',externalClientId:row.externalId,siteId:site.id,reviewedBy:admin.id}});
      if(candidates.length) await tx.whatsAppContact.createMany({data:candidates.map(phone=>({
        phone,name,customerId:customer.id,siteId:site.id,authorized:false
      }))});
    }
    // Não envia mensagens nem autoriza telefone. Erro em qualquer linha desfaz o lote.
    return {alreadyApproved:false,count:snap.clients.length};
  },{isolationLevel:'Serializable',timeout:30000});
}
