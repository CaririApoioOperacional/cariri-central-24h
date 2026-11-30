// Worker: comunicação restrita por HTTPS. Nunca controla a sessão WAHA remota.
export const sharedEnabled=()=>process.env.CARIRI_SHARED_WHATSAPP_ENABLED==='true' &&
  ['isolated-test','shared-current'].includes(process.env.CARIRI_SHARED_WHATSAPP_ENV||'');
export async function gateway(action){
  if(!sharedEnabled())throw Error('Compartilhamento desativado');
  const secret=process.env.CARIRI_SHARED_WHATSAPP_SECRET||'';
  const origin=new URL(process.env.CARIRI_SHARED_WHATSAPP_ORIGIN||'');
  if(secret.length<32||origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)
    throw Error('Configuração inválida');
  const r=await fetch(new URL('/integracao-whatsapp/gateway',origin),{
    method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},
    body:JSON.stringify(action),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(65000)
  });
  if(!r.ok)throw Error('Gateway indisponível');
  return r.json();
}
export function cutoverDate(status){
  if(status?.status!=='WORKING'||status.officialNumberVerified!==true||
     !/^55[1-9][0-9]{9,10}@c\.us$/.test(status.accountId||'')||
     !Number.isSafeInteger(status.changedAt)||status.changedAt<=0)return null;
  return new Date(status.changedAt*1000+1000);
}
export function sharedStatus(s){
  return ['PENDING','SENDING','SERVER','SUBMITTED','DELIVERED','READ','FAILED','UNKNOWN'].includes(s)?s:'UNKNOWN';
}
