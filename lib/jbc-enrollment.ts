import {prisma} from './prisma';
import {session} from './auth';
import {planPreview} from '../scripts/jbc-preview.mjs';

export const enrollmentEnabled=()=>process.env.JBC_PREVIEW_ENABLED==='true' &&
  process.env.JBC_ENROLLMENT_ENABLED==='true' && ['isolated-test','shared-current'].includes(process.env.JBC_INTEGRATION_ENV||'');
type Row={externalId:string;company:string;name:string;address:Record<string,string>;candidatePhones:string[];authorizedPhones?:string[]};
const normalize=(p:string)=>{const d=p.replace(/[^0-9]/g,'');return d.length===10||d.length===11?'55'+d:d;};
export async function approveEnrollment(id:string) {
  const admin=await session();
  if(admin?.role!=='ADMIN') throw new Error('Acesso negado');
  return applyEnrollment(id,admin.id);
}
// Invocado exclusivamente pela rota que verifica a assinatura HMAC do JBC.
export async function applySignedEnrollment(id:string) {
  if(process.env.JBC_INTEGRATION_ENV!=='shared-current') throw new Error('Sincronização automática indisponível');
  return applyEnrollment(id,'JBC_SYNC');
}
async function applyEnrollment(id:string,actor:string) {
  if(!enrollmentEnabled()) throw new Error('Integração desativada');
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
      data:{status:'APPROVED',reviewedBy:actor,reviewedAt:new Date(),payload:{revision:p.revision,clientCount:snap.clients.length}}});
    if(claimed.count!==1) throw new Error('Proposta já revisada');
    // Transação única, sem apagar cadastros, atendimentos ou contatos.
    const contacts=await tx.whatsAppContact.findMany({take:10001,select:{phone:true,customerId:true}});
    if(contacts.length>10000) throw new Error('Base excede limite da integração');
    const owners=new Map<string,Set<string>>();
    for(const contact of contacts){
      const phone=normalize(contact.phone);
      if(!owners.has(phone))owners.set(phone,new Set());
      owners.get(phone)!.add(contact.customerId);
    }
    const names=new Set<string>();
    let created=0,updated=0;
    for(const row of snap.clients){
      const name=row.name.trim(), key=name.toLocaleLowerCase('pt-BR');
      const link=await tx.jbcCustomerLink.findUnique({where:{externalId:row.externalId}});
      if(link&&(link.company!==row.company||link.operationalStatus!=='ACTIVE'))
        throw new Error('Vínculo fora do escopo ou suspenso');
      if(link&&link.lastRevision>=snap.revision)continue;
      if(names.has(key)||await tx.customer.findFirst({where:{name:{equals:name,mode:'insensitive'},...(link?{id:{not:link.customerId}}:{})},select:{id:true}}))
        throw new Error('Nome existente ou duplicado; revisão manual necessária');
      names.add(key);
      const a=row.address;
      if(!a.street.trim()||!a.city.trim()||!a.state.trim()) throw new Error('Endereço incompleto');
      const address=[a.street,a.number,a.complement,a.district,a.city,a.state,a.cep].filter(v=>v.trim()).join(', ');
      const candidates=[...new Set(row.candidatePhones)];
      for(const phone of candidates){
        const known=owners.get(phone);
        if(known&&(!link||known.size!==1||!known.has(link.customerId)))
          throw new Error('Telefone em conflito; revisão manual necessária');
      }
      let customerId:string,siteId:string;
      if(link){
        const customer=await tx.customer.findUnique({where:{id:link.customerId}});
        const siteLink=await tx.jbcSiteLink.findUnique({where:{externalSiteId:row.externalId+':principal'}});
        if(!customer?.active||!siteLink||siteLink.externalClientId!==row.externalId)
          throw new Error('Vínculo operacional inválido');
        const site=await tx.site.findUnique({where:{id:siteLink.siteId}});
        if(!site||site.customerId!==customer.id)throw new Error('Estabelecimento inválido');
        if(site.address!==address&&site.geocodeSource!=='ADDRESS_AUTO'&&(site.latitude!==null||site.longitude!==null))
          throw new Error('Endereço com geolocalização exige revisão manual na Central');
        customerId=customer.id;siteId=site.id;
        await tx.customer.update({where:{id:customerId},data:{name}});
        await tx.site.update({where:{id:siteId},data:{address,...(site.address!==address?{latitude:null,longitude:null,geocodeSource:null,geocodeStatus:'PENDING',geocodeNextAt:null}:{})}});
        await tx.jbcCustomerLink.update({where:{externalId:row.externalId},data:{lastRevision:snap.revision,reviewedBy:actor,reviewedAt:new Date()}});
        updated++;
      }else{
        const customer=await tx.customer.create({data:{name,active:true}});
        const site=await tx.site.create({data:{name:'Unidade principal',address,customerId:customer.id,geocodeStatus:'PENDING'}});
        customerId=customer.id;siteId=site.id;
        await tx.jbcCustomerLink.create({data:{externalId:row.externalId,company:row.company,customerId,lastRevision:snap.revision,reviewedBy:actor}});
        await tx.jbcSiteLink.create({data:{externalSiteId:row.externalId+':principal',externalClientId:row.externalId,siteId,reviewedBy:actor}});
        created++;
      }
      // Contatos anteriores, autorizações e vínculos de unidades são preservados.
      for(const phone of candidates){
        const authorized=(row.authorizedPhones||[]).includes(phone);
        if(owners.has(phone)){
          if(authorized)await tx.whatsAppContact.updateMany({where:{customerId,phone,siteId},data:{authorized:true}});
          continue;
        }
        await tx.whatsAppContact.create({data:{phone,name,customerId,siteId,authorized}});
        owners.set(phone,new Set([customerId]));
      }
      await tx.jbcIntegrationAudit.create({data:{externalId:row.externalId,action:link?'UPDATE':'CREATE',revision:snap.revision,actor:actor}});
    }
    // Não envia mensagens; autoriza apenas os números explicitamente revisados. Erro em qualquer linha desfaz o lote.
    return {alreadyApproved:false,count:snap.clients.length,created,updated};
  },{isolationLevel:'Serializable',timeout:30000});
}
