import {auditTime} from "../../../../lib/audit-time";
import {NextResponse} from "next/server";
import {session} from "../../../../lib/auth";
import {prisma} from "../../../../lib/prisma";
import {allowedDepartments,isDepartment} from "../../../../lib/whatsapp-triage";
import {newProtocol} from "../../../../lib/protocol";
import {timingSafeEqual} from "crypto";
export async function GET(req:Request){const s=await session();if(!s||!["ADMIN","CENTRAL","SUPERVISOR"].includes(s.role))return NextResponse.json({error:"Acesso negado"},{status:403});const allowed=allowedDepartments(s.role);const url=new URL(req.url);const selected=url.searchParams.get("department")||"CENTRAL";if(!isDepartment(selected)||!allowed.includes(selected))return NextResponse.json({error:"Acesso negado"},{status:403});const dept=selected==="DIVERSE"?{OR:[{department:"DIVERSE"},{department:null}]}:{department:selected};const archive=url.searchParams.get("archive")==="1";const rows=await prisma.whatsAppInbox.findMany({where:{...dept,closedAt:archive?{not:null}:null},orderBy:{createdAt:"desc"},take:200});const phones=[...new Set(rows.map(m=>m.phone))];const conversations=await prisma.whatsAppConversation.findMany({where:{phone:{in:phones},department:selected}});const counts=await Promise.all(allowed.map(async d=>({department:d,count:(await prisma.whatsAppInbox.groupBy({by:["phone"],where:{...(d==="DIVERSE"?{OR:[{department:"DIVERSE"},{department:null}]}:{department:d}),closedAt:null,eventId:null}})).length})));return NextResponse.json({rows,conversations,counts,allowed},{headers:{"Cache-Control":"no-store"}})}
export async function PATCH(req:Request){const s=await session();if(!s||!["ADMIN","CENTRAL","SUPERVISOR"].includes(s.role)||req.headers.get("sec-fetch-site")==="cross-site")return NextResponse.json({error:"Acesso negado"},{status:403});const b=await req.json();try{const event=await prisma.$transaction(async tx=>{const m=await tx.whatsAppInbox.findUnique({where:{id:b.id}});if(!m||m.department!=="CENTRAL"||!m.request||m.closedAt||!m.siteId||m.eventId)throw Error("Mensagem sem vínculo válido ou já processada");const site=await tx.site.findUnique({where:{id:m.siteId},include:{customer:true}});if(!site?.customer.active)throw Error("Cliente inativo");const contacts=await tx.whatsAppContact.findMany({where:{customerId:site.customerId,authorized:true}});if(!contacts.some(c=>phoneNumber(c.phone)===m.phone&&(!c.siteId||c.siteId===site.id)))throw Error("Contato não está mais autorizado");const e=await tx.event.create({data:{protocol:newProtocol(),siteId:m.siteId,origin: (m.category==="Alarmes"||m.category==="Disparo de alarme")?"ALARM":m.category==="Evento de câmera"?"CAMERA":m.category==="Evento de equipamento"?"EQUIPMENT":"CUSTOMER",description:[m.category,m.body].filter(Boolean).join(" — ")}});const claim=await tx.whatsAppInbox.updateMany({where:{id:m.id,eventId:null},data:{eventId:e.id}});if(claim.count!==1)throw Error("Mensagem já processada");await tx.whatsAppOutgoing.updateMany({where:{sourceInboxId:m.id,eventId:null},data:{eventId:e.id}});await tx.audit.create({data:{eventId:e.id,action:"EVENT_CREATED_WHATSAPP",actor:s.name}});return e});await notifyEvent(event.id,"RECEIVED");const dispatch=b.autoDispatch===true?await autoDispatch(event.id,s.name):null;return NextResponse.json({...event,autoDispatch:dispatch})}catch(e:any){return NextResponse.json({error:e.message},{status:409})}}

import {notifyEvent,phoneNumber} from "../../../../lib/waha";

import {autoDispatch} from "../../../../lib/dispatch";

export async function POST(req:Request){
 const s=await session();if(!s||!["ADMIN","CENTRAL","SUPERVISOR"].includes(s.role)||req.headers.get("sec-fetch-site")==="cross-site")return NextResponse.json({error:"Acesso negado"},{status:403});
 const b=await req.json().catch(()=>null);if(!b||typeof b.id!=="string"||typeof b.body!=="string"||!b.body.trim()||b.body.length>3000||typeof b.key!=="string"||!/^[-a-f0-9]{36}$/i.test(b.key))return NextResponse.json({error:"Mensagem inválida"},{status:400});
 try{const row=await prisma.$transaction(async tx=>{
 const m=await tx.whatsAppInbox.findUnique({where:{id:b.id}});
 if(!m||m.closedAt||m.department!=="CENTRAL"||!m.siteId||!/^\d{12,15}$/.test(m.phone))throw Error("Conversa Central inválida");
 await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${m.phone})::bigint)`;
 const c=await tx.whatsAppConversation.findUnique({where:{phone:m.phone}});
 if(!c||c.department!=="CENTRAL"||!c.paused)throw Error("Assuma o atendimento antes de responder");
 const site=await tx.site.findUnique({where:{id:m.siteId},include:{customer:{include:{contacts:true}}}});
 if(!site?.customer.active||!site.customer.contacts.some(x=>x.authorized&&(!x.siteId||x.siteId===site.id)&&phoneNumber(x.phone)===m.phone))throw Error("Contato não autorizado");
 const key="manual:"+m.id+":"+s.id+":"+b.key;
 const existing=await tx.whatsAppOutgoing.findUnique({where:{dedupKey:key}});if(existing)return existing;
 const now=new Date();
 return tx.whatsAppOutgoing.create({data:{phone:m.phone,body:b.body.trim()+"\n\nRegistro da Central: "+auditTime(now),createdAt:now,dedupKey:key,operator:s.name,sourceInboxId:m.id,eventId:m.eventId,department:"CENTRAL",conversationPhone:m.phone,requiresAuthorized:true,status:"PENDING"}});
 });return NextResponse.json({id:row.id,status:row.status},{status:201});}catch(e:any){return NextResponse.json({error:e.message||"Falha ao registrar resposta"},{status:409});}
}
