import {auditTime} from "./audit-time";
import {Prisma} from "@prisma/client";
import {prisma} from "./prisma";
import {distanceKm,freshPosition,validCoordinates,GPS_FRESH_MS} from "./proximity";
import {notifyEvent,phoneNumber} from "./waha";
import {loadTemplates,renderTemplate} from "./whatsapp-templates";
import {routeLink} from "./whatsapp-format.mjs";
export class DispatchError extends Error {}
export async function assignDispatch(eventId:string,technicianId:string|null,actor:string){
 const automatic=!technicianId;
 for(let attempt=0;attempt<3;attempt++){
 try{
 const assigned=await prisma.$transaction(async tx=>{
 const e=await tx.event.findUnique({where:{id:eventId},include:{site:{include:{customer:true}}}});
 if(!e||e.status!=="OPEN"||!e.site.customer.active)throw new DispatchError("Protocolo indisponível para despacho.");
 if(await tx.dispatch.count({where:{eventId,status:{notIn:["COMPLETED","CANCELLED"]}}}))throw new DispatchError("Já existe um despacho ativo.");
 const eligible=await tx.technician.findMany({where:{active:true,available:true,staff:{is:{active:true,role:"TECHNICIAN"}},dispatches:{none:{status:{notIn:["COMPLETED","CANCELLED"]}}},...(automatic?{locationUpdatedAt:{gte:new Date(Date.now()-GPS_FRESH_MS)}}:{id:technicianId!})}});
 if(automatic&&!validCoordinates(e.site.latitude,e.site.longitude))return null;
 const ranked=automatic?eligible.filter(t=>freshPosition(t)).map(t=>({t,km:distanceKm(e.site.latitude!,e.site.longitude!,t.latitude!,t.longitude!)})).sort((a,b)=>a.km-b.km||a.t.id.localeCompare(b.t.id)):eligible.map(t=>({t,km:null}));
 const selected=ranked[0];if(!selected){if(automatic)return null;throw new DispatchError("Técnico indisponível ou sem usuário ativo.");}
 const claimed=await tx.technician.updateMany({where:{id:selected.t.id,active:true,available:true,...(automatic?{locationUpdatedAt:{gte:new Date(Date.now()-GPS_FRESH_MS)}}:{})},data:{available:false}});if(claimed.count!==1)throw new DispatchError("Disponibilidade alterada. Atualize e tente novamente.");
 const changed=await tx.event.updateMany({where:{id:eventId,status:"OPEN"},data:{status:"DISPATCHED"}});if(changed.count!==1)throw new DispatchError("Protocolo já despachado.");
 const d=await tx.dispatch.create({data:{eventId,technicianId:selected.t.id}});
 await tx.audit.create({data:{eventId,action:(automatic?"DISPATCH_AUTO: ":"DISPATCH_SENT: ")+selected.t.name+(selected.km!==null?" • "+selected.km.toFixed(2)+" km em linha reta":""),actor}});
 const phone=phoneNumber(selected.t.phone||"");
 const baseMessage=renderTemplate(await loadTemplates(tx),"TECHNICIAN",{protocolo:e.protocol,data_hora:auditTime(d.createdAt)});
 const route=routeLink(e.site);
 const routeText=route.url?("\n\n*Traçar rota no Google Maps:*"+(route.approximate?"\nDestino pelo endereço cadastrado — confirme o local no mapa.":"")+"\n"+route.url):"\n\n*Rota:* local sem endereço ou coordenadas. Consulte a Central.";
 const details="\n\n*NOVO ACIONAMENTO OPERACIONAL*\n*Cliente:* "+e.site.customer.name.slice(0,200)+"\n*Estabelecimento:* "+e.site.name.slice(0,200)+"\n*Endereço:* "+(e.site.address||"Consulte o aplicativo").slice(0,400)+"\n*Natureza / informações:* "+(e.description||"Consulte a Central").slice(0,1300)+"\nEm caso de indício de crime, não intervenha; mantenha distância segura e informe a Central.";
 const message=baseMessage?baseMessage.slice(0,Math.max(0,3900-details.length-routeText.length))+details+routeText:null;
 if(message&&/^\d{12,15}$/.test(phone)){await tx.whatsAppOutgoing.create({data:{dispatchId:d.id,eventId,phone,dedupKey:"dispatch:"+d.id,body:message,status:"PENDING"}});}
 else if(message)await tx.audit.create({data:{eventId,action:"WHATSAPP_TECNICO_SEM_NUMERO_VALIDO",actor}});
 return {...d,technicianName:selected.t.name,distanceKm:selected.km};
 },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
 if(assigned)await notifyEvent(eventId,"DISPATCHED");return assigned;
 }catch(e:any){if(e?.code==="P2034"&&attempt<2)continue;throw e;}}
 return null;
}
export async function autoDispatch(eventId:string,actor:string){try{return await assignDispatch(eventId,null,actor);}catch{console.error("CARIRI: distribuição automática não concluída; verificar protocolo");return null;}}
