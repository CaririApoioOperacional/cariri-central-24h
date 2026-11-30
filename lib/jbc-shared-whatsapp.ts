// Cliente do gateway futuro. Não substitui WAHA atual nem inicia processos.
type Action={action:'status'}|{action:'contact';phone:string}|{action:'resolve_lid';chatId:string}|{action:'enqueue';id:string;chatId:string;body:string}|{action:'delivery';id:string};
export function sharedGatewayEnabled(){
  return process.env.CARIRI_SHARED_WHATSAPP_ENABLED==='true' &&
    ['isolated-test','shared-current'].includes(process.env.CARIRI_SHARED_WHATSAPP_ENV||'');
}
export async function sharedGateway(action:Action){
  if(!sharedGatewayEnabled())throw Error('Compartilhamento desativado');
  const secret=process.env.CARIRI_SHARED_WHATSAPP_SECRET||'';
  const origin=new URL(process.env.CARIRI_SHARED_WHATSAPP_ORIGIN||'');
  if(secret.length<32||origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)
    throw Error('Configuração inválida');
  const res=await fetch(new URL('/integracao-whatsapp/gateway',origin),{
    method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},
    body:JSON.stringify(action),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(65000)
  });
  if(!res.ok)throw Error('Gateway indisponível');
  const data=await res.json();
  if(action.action==='status'&&(data.status!=='WORKING'||data.officialNumberVerified!==true))
    throw Error('Sessão oficial não confirmada');
  return data;
}
