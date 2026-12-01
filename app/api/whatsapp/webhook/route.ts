import {NextResponse} from "next/server";
import {createHmac,timingSafeEqual} from "crypto";
import {prisma} from "../../../../lib/prisma";
import {phoneNumber,ackStatus,waha} from "../../../../lib/waha";
import {autoDispatch} from "../../../../lib/dispatch";
import {newProtocol} from "../../../../lib/protocol";
import {sharedGateway,sharedGatewayEnabled} from "../../../../lib/jbc-shared-whatsapp";
import {decideTriage} from "../../../../lib/whatsapp-triage";
import {siteFlow} from "../../../../lib/whatsapp-sites.mjs";
import {loadTemplates,renderTemplate} from "../../../../lib/whatsapp-templates";
export async function POST(req:Request){
const shared=sharedGatewayEnabled();
const secret=shared?process.env.CARIRI_SHARED_WEBHOOK_HMAC:process.env.CARIRI_WHATSAPP_HMAC;if(!secret)return NextResponse.json({error:"Indisponível"},{status:503});const length=Number(req.headers.get("content-length")||0);if(length>1048576)return NextResponse.json({error:"Corpo excede limite"},{status:413});const raw=await req.text();if(Buffer.byteLength(raw)>1048576)return NextResponse.json({error:"Corpo excede limite"},{status:413});const a=Buffer.from(req.headers.get("x-webhook-hmac")||""),b=Buffer.from(createHmac("sha512",secret).update(raw).digest("hex"));if(a.length!==b.length||!timingSafeEqual(a,b))return NextResponse.json({error:"Assinatura inválida"},{status:401});let d:any;try{d=JSON.parse(raw)}catch{return NextResponse.json({error:"JSON inválido"},{status:400});}if(d.session!=="default")return NextResponse.json({ignored:true});const m=d.payload||{};
let accountId:string|null=null;
if(shared){
  // A assinatura exclusiva distingue a sessão JBC da sessão antiga da Central.
  if(d.event!=="message"||m.fromMe)return NextResponse.json({ignored:true});
  let state:any;try{state=await sharedGateway({action:"status"})}catch{return NextResponse.json({error:"Conexão compartilhada indisponível"},{status:503});}
  if(typeof state.accountId!=="string"||d.me?.id!==state.accountId||!Number.isSafeInteger(state.changedAt))return NextResponse.json({ignored:true});
  if(!Number.isSafeInteger(m.timestamp)||m.timestamp<=state.changedAt)return NextResponse.json({ignored:true});
  accountId=state.accountId;
}
if(d.event==="message.ack"&&m.fromMe&&typeof m.id==="string"){const status=ackStatus(m.ack,m.ackName);const allowed:Record<string,string[]>={SERVER:["PENDING","SUBMITTED","UNKNOWN"],DELIVERED:["PENDING","SUBMITTED","UNKNOWN","SERVER"],READ:["PENDING","SUBMITTED","UNKNOWN","SERVER","DELIVERED"],FAILED:["PENDING","SUBMITTED","UNKNOWN","SERVER"]};if(allowed[status])await prisma.$transaction(async tx=>{await tx.whatsAppOutgoing.updateMany({where:{externalId:m.id,status:{in:allowed[status]}},data:{status}});if(["DELIVERED","READ"].includes(status))await tx.whatsAppOutgoing.updateMany({where:{externalId:m.id,deliveredConfirmedAt:null},data:{deliveredConfirmedAt:new Date()}});});return NextResponse.json({ok:true});}if(d.event!=="message"||m.fromMe||typeof m.from!=="string"||!/^\d{5,30}@(c\.us|lid)$/.test(m.from)||typeof m.id!=="string")return NextResponse.json({ignored:true});let phone=m.from.endsWith("@c.us")?phoneNumber(m.from.split("@")[0]):m.from; if(m.from.endsWith("@lid")){try{const q=shared?await sharedGateway({action:"resolve_lid",chatId:m.from}):await (async()=>{const r=await waha("/api/default/lids/"+encodeURIComponent(m.from));return r.ok?await r.json():null})();if(q){if(typeof q.pn==="string"&&/^\d{10,15}@c\.us$/.test(q.pn))phone=phoneNumber(q.pn.split("@")[0]);}}catch{}}const messageId=accountId?"jbc:"+accountId+":"+m.id:m.id;const body=typeof m.body==="string"&&m.body.trim()?m.body.slice(0,4000):"[Mensagem não textual — verificar no WhatsApp]";let openedEventId:string|null=null;try{await prisma.$transaction(async tx=>{await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${phone})::bigint)`;if(await tx.whatsAppInbox.findUnique({where:{externalId:messageId}}))return;const current=await tx.whatsAppConversation.findUnique({where:{phone}});const prior=current&&current.sourceAccount===accountId?current:null;
const contacts=await tx.whatsAppContact.findMany({where:{authorized:true,customer:{active:true}},include:{customer:{include:{sites:true}}}});
const matches=contacts.filter(c=>phoneNumber(c.phone)===phone);
const c=matches.length===1?matches[0]:null;
const sites=c?c.customer.sites.filter(s=>!c.siteId||s.id===c.siteId).map(s=>({id:s.id,label:c.customer.name+" — "+s.name+(s.address?" ("+s.address+")":"")})):[];
const next=siteFlow(prior,decideTriage(prior,body,!!c),body,sites);
const templates=await loadTemplates(tx);
let activeEventId=next.department==="CENTRAL"&&next.phase==="ACTIVE"&&next.siteId===prior?.selectedSiteId?prior?.activeEventId||null:null;
let linkedEventId:string|null=null;
let supplemental=false;
if(next.request&&next.siteId&&c){
 if(next.requestBody&&prior?.phase==="INCIDENT_SELECT"){
  const e=await tx.event.create({data:{protocol:newProtocol(),siteId:next.siteId,origin:next.subtype==="Disparo de alarme"?"ALARM":"CUSTOMER",description:next.requestBody}});
  activeEventId=e.id;linkedEventId=e.id;openedEventId=e.id;
  next.values={...next.values,protocolo:e.protocol};
  await tx.audit.create({data:{eventId:e.id,action:"EVENT_CREATED_WHATSAPP_AUTO: "+(next.subtype||""),actor:"WhatsApp cliente autorizado"}});
 }else if(activeEventId){
  const e=await tx.event.findUnique({where:{id:activeEventId}});
  if(e&&e.siteId===next.siteId&&!["COMPLETED","CANCELLED"].includes(e.status)){
   linkedEventId=e.id;supplemental=true;
   // Serialize concurrent additions by updating the event row; preserve prior description.
   await tx.$executeRaw`UPDATE "Event" SET "description"=concat(coalesce("description",''), ${"\n\nInformação adicional do cliente: "+body}), "updatedAt"=NOW() WHERE id=${e.id}`;
   await tx.audit.create({data:{eventId:e.id,action:"CLIENT_WHATSAPP_ADDITIONAL: "+body,actor:"WhatsApp cliente autorizado"}});
   next.request=false;
   if(!prior?.paused){next.reply="TRIAGE_INCIDENT_ADDITIONAL";next.values={protocolo:e.protocol};}
  }else{
   activeEventId=null;next.request=false;next.phase="CENTRAL_MENU";next.reply="TRIAGE_CENTRAL";next.selectedSiteId=null;next.offeredSiteIds=[];next.siteId=null;
  }
 }
}
const reply=next.reply?renderTemplate(templates,next.reply,next.values):null;
if((next.reply?.startsWith("TRIAGE_SITE_")||next.reply==="TRIAGE_INCIDENT_MENU")&&!reply){next.phase=prior?.phase||"CENTRAL_MENU";next.selectedSiteId=prior?.selectedSiteId||null;next.offeredSiteIds=prior?.offeredSiteIds||[];next.siteId=null;next.request=false;}if(next.reply==="TRIAGE_MAIN"&&!reply)next.phase="NEW";if(next.reply==="TRIAGE_CENTRAL"&&!reply){next.phase="MAIN";next.department="DIVERSE";}await tx.whatsAppConversation.upsert({where:{phone},create:{phone,department:next.department,phase:next.phase,subtype:next.subtype,activeEventId,selectedSiteId:next.selectedSiteId,offeredSiteIds:next.offeredSiteIds,sourceAccount:accountId},update:{department:next.department,phase:next.phase,subtype:next.subtype,activeEventId,selectedSiteId:next.selectedSiteId,offeredSiteIds:next.offeredSiteIds,sourceAccount:accountId,...(current&&current.sourceAccount!==accountId?{paused:false}:{})}});const incoming=await tx.whatsAppInbox.create({data:{externalId:messageId,phone,body:next.requestBody||body,department:next.department,category:next.subtype,request:next.request,contactName:c?c.name||c.customer.name:null,siteId:next.department==="CENTRAL"?next.siteId:null,eventId:linkedEventId}});
if(supplemental&&linkedEventId){const d=await tx.dispatch.findFirst({where:{eventId:linkedEventId,status:{in:["SENT","ACCEPTED","EN_ROUTE","ON_SITE"]},technician:{active:true,staff:{is:{active:true,role:"TECHNICIAN"}}}},include:{technician:true,event:true},orderBy:{createdAt:"desc"}});if(d){const phone=phoneNumber(d.technician.phone||"");if(/^\d{12,15}$/.test(phone))await tx.whatsAppOutgoing.create({data:{phone,eventId:linkedEventId,dispatchId:d.id,sourceInboxId:incoming.id,dedupKey:"dispatch-additional:"+d.id+":"+incoming.id,body:"*CARIRI • CENTRAL 24h*\n*INFORMAÇÃO ADICIONAL DO ATENDIMENTO*\n*Protocolo:* "+d.event.protocol+"\n*Informação adicional do cliente:*\n"+body.slice(0,3300)+"\n*Registro:* "+new Date().toLocaleString("pt-BR",{timeZone:"America/Fortaleza"}),status:"PENDING"}});}}
if(reply)await tx.whatsAppOutgoing.create({data:{phone,body:reply,chatId:m.from,dedupKey:"reply:"+messageId,sourceInboxId:incoming.id,department:next.department,conversationPhone:phone,autoReply:true,requiresAuthorized:next.department==="CENTRAL",status:"PENDING"}});});}catch(e:any){if(e?.code==="P2002")return NextResponse.json({ok:true,duplicate:true});throw e;}if(openedEventId){try{await autoDispatch(openedEventId,"WhatsApp automático");}catch{console.error("CARIRI: despacho automático pendente");}}return NextResponse.json({ok:true});}
