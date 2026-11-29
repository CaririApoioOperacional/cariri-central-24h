import {PrismaClient} from "@prisma/client";
const db=new PrismaClient();
const base=process.env.CARIRI_WHATSAPP_URL?.replace(/\/$/,""),key=process.env.CARIRI_WHATSAPP_KEY;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function api(path,body){return fetch(base+path,{method:body===undefined?"GET":"POST",headers:{"X-Api-Key":key,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});}
const id="default",lock=72424001;
async function tick(){if(!base||!key)return;
 await db.$transaction(async tx=>{
  const [l]=await tx.$queryRaw`SELECT pg_try_advisory_xact_lock(72424001) AS locked`;if(!l?.locked)return;
  const state=await tx.whatsAppConnectionState.upsert({where:{id},create:{id},update:{}});
  const now=new Date();let status="offline";
  try{const r=await api("/api/sessions/default");status=r.status===404?"MISSING":r.ok?(await r.json()).status||"UNKNOWN":"offline";}catch{}
  const patch={lastStatus:status,lastCheckedAt:now};
  if(status==="WORKING"){await tx.whatsAppConnectionState.update({where:{id},data:{...patch,wasWorking:true,lastConnectedAt:now,attempts:0,nextAttemptAt:null}});return;}
  if(!state.autoReconnect||!state.wasWorking||!["STOPPED","FAILED"].includes(status)||state.attempts>=3||state.nextAttemptAt&&state.nextAttemptAt>now){await tx.whatsAppConnectionState.update({where:{id},data:patch});return;}
  // Preserve the existing authenticated session; never logout, delete, create or re-pair automatically.
  // Do not restart when the provider is unreachable, already starting or requesting authorization.
  const attempts=state.attempts+1;
  await tx.whatsAppConnectionState.update({where:{id},data:{...patch,attempts,lastRecoveryAt:now,nextAttemptAt:new Date(now.getTime()+[60000,180000,600000][attempts-1])}});
  try{const r=await api("/api/sessions/default/"+(status==="STOPPED"?"start":"restart"),{});console.log("CARIRI: recuperação WhatsApp tentativa",attempts,"HTTP",r.status);}catch{console.error("CARIRI: recuperação WhatsApp sem resposta");}
 },{timeout:40000,maxWait:5000});
}
let running=true;process.on("SIGTERM",()=>{running=false});process.on("SIGINT",()=>{running=false});console.log("CARIRI: monitor de conexão WhatsApp iniciado");
while(running){try{await tick()}catch{console.error("CARIRI: falha temporária no monitor WhatsApp")}if(running)await wait(15000);}await db.$disconnect();
