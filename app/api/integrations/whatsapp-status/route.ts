import {NextResponse} from 'next/server';
import {session} from '../../../../lib/auth';
import {sharedGateway,sharedGatewayEnabled} from '../../../../lib/jbc-shared-whatsapp';
export const dynamic='force-dynamic';
export async function GET(){
  const actor=await session();
  if(actor?.role!=='ADMIN')return NextResponse.json({error:'Acesso negado'},{status:403});
  if(!sharedGatewayEnabled())return NextResponse.json({mode:'independent',sharedEnabled:false},{headers:{'Cache-Control':'no-store'}});
  try{
    await sharedGateway({action:'status'});
    return NextResponse.json({mode:'isolated-test',sharedEnabled:true,officialNumberVerified:true},{headers:{'Cache-Control':'no-store'}});
  }catch{
    return NextResponse.json({mode:'isolated-test',sharedEnabled:true,officialNumberVerified:false},{status:503,headers:{'Cache-Control':'no-store'}});
  }
}
