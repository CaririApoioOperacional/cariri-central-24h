import {prisma} from './prisma';
type Manifest={revision:number;companies:string[];clients:{externalId:string;company:string}[]};
export function validateManifest(input:unknown,allowed:Set<string>):Manifest{
 const m=input as {version?:unknown;source?:unknown;mode?:unknown;revision?:unknown;companies?:unknown;clients?:unknown;complete?:unknown};
 if(!m||m.version!==1||m.source!=='jbc-financeiro'||m.mode!=='reconcile'||m.complete!==true||!Number.isSafeInteger(m.revision)||(m.revision as number)<0||!Array.isArray(m.companies)||!m.companies.length||m.companies.length>1000||!m.companies.every(c=>typeof c==='string'&&allowed.has(c))||new Set(m.companies).size!==m.companies.length||!Array.isArray(m.clients)||m.clients.length>10000)throw Error('Manifesto inválido');
 const companies=new Set<string>(m.companies);
 const ids=new Set<string>();
 const clients=m.clients.map(c=>{
  if(!c||typeof c.externalId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(c.externalId)||ids.has(c.externalId)||!companies.has(c.company))throw Error('Cadastro inválido');
  ids.add(c.externalId);return {externalId:c.externalId,company:c.company as string};
 });
 return {revision:m.revision as number,companies:[...companies],clients};
}
export async function reconcileJbcClients(m:Manifest){
 const present=new Map(m.clients.map(c=>[c.externalId,c.company]));
 const revoked=await prisma.$transaction(async tx=>{
  const links=await tx.jbcCustomerLink.findMany({where:{company:{in:m.companies},operationalStatus:{in:['ACTIVE','JBC_DELETED']},lastRevision:{lte:m.revision}}});
  let count=0;
  for(const link of links){
   // Identidade estável; nunca confundir cadastros pelo nome ou telefone.
   if(present.has(link.externalId))continue;
   if(link.operationalStatus==='ACTIVE'&&link.lastRevision===m.revision)continue;
   const changed=await tx.customer.updateMany({where:{id:link.customerId,active:true},data:{active:false}});
   const contacts=await tx.whatsAppContact.updateMany({where:{customerId:link.customerId,authorized:true},data:{authorized:false}});
   if(link.operationalStatus==='JBC_DELETED'&&!changed.count&&!contacts.count)continue;
   await tx.jbcCustomerLink.update({where:{externalId:link.externalId},data:{operationalStatus:'JBC_DELETED',lastRevision:m.revision,reviewedBy:'JBC_SYNC',reviewedAt:new Date()}});
   await tx.jbcIntegrationAudit.create({data:{externalId:link.externalId,action:'REVOKE_JBC_DELETION',revision:m.revision,actor:'JBC_SYNC',reason:'Cadastro ausente no estado completo do JBC; histórico preservado'}});
   count++;
  }
  return count;
 },{isolationLevel:'Serializable',timeout:30000});
 return {mode:'reconcile',revision:m.revision,revoked};
}
