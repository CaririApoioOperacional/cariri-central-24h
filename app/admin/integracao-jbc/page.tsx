import {redirect} from 'next/navigation';
import {session} from '../../../lib/auth';
import {prisma} from '../../../lib/prisma';
import {approveEnrollment,enrollmentEnabled} from '../../../lib/jbc-enrollment';

export const dynamic='force-dynamic';
type Row={externalId:string;name:string;company:string;address:Record<string,string>;candidatePhones:string[];authorizedPhones?:string[]};
async function approve(form:FormData){
  'use server';
  const id=form.get('id');
  if(typeof id!=='string'||form.get('confirm')!=='yes') redirect('/admin/integracao-jbc?result=review');
  let result='ok';
  try { await approveEnrollment(id); } catch { result='blocked'; }
  redirect('/admin/integracao-jbc?result='+result);
}
export default async function Page({searchParams}:{searchParams:Promise<{result?:string}>}){
  const user=await session();
  if(user?.role!=='ADMIN') redirect('/login');
  if(!enrollmentEnabled()) return <main style={{padding:24}}><h1>Integração JBC Financeiro</h1><p>Desativada neste ambiente.</p></main>;
  const {result}=await searchParams;
  const automatic=process.env.JBC_INTEGRATION_ENV==='shared-current';
  const proposals=await prisma.jbcEnrollmentProposal.findMany({where:{status:'PENDING',expiresAt:{gt:new Date()}},orderBy:{createdAt:'desc'},take:20});
  return <main style={{padding:24,maxWidth:1000,margin:'auto'}}>
    <h1>Integração JBC Financeiro</h1>
    <p><a href="/admin">Voltar à Administração</a> · <a href="https://jbcfinanceiro.up.railway.app/integracao-whatsapp">Gerenciar WhatsApp no JBC</a></p>
    <p>Inclusão e atualização de clientes</p>
    <p>{automatic?'Cadastros elegíveis e números explicitamente autorizados são sincronizados automaticamente pelo JBC. Confira abaixo somente pendências e propostas ainda em processamento.':'Confira todos os registros antes de aprovar.'} Telefones financeiros não são liberados automaticamente.</p>
    {result==='ok'&&<p role="status">Proposta aprovada.</p>}
    {result==='blocked'&&<p role="alert">Alteração bloqueada: confira conflitos, endereço, escopo ou validade. Nenhum registro parcial foi confirmado.</p>}
    {result==='review'&&<p role="alert">Confirme a revisão antes de aprovar.</p>}
    {!proposals.length&&<p>Nenhuma proposta disponível.</p>}
    {proposals.map(p=>{
      const rows=(p.payload as unknown as {clients:Row[]}).clients;
      return <section key={p.id} style={{border:'1px solid #888',padding:16,marginBlock:16,borderRadius:8}}>
        <h2>Proposta • {rows.length} cliente(s)</h2>
        <p>Revisão financeira: {p.revision} • Expira: {p.expiresAt.toISOString()}</p>
        <div style={{overflowX:'auto'}}><table style={{width:'100%'}}><thead><tr><th>Cliente</th><th>Empresa</th><th>Endereço</th><th>Telefones e autorização solicitada</th></tr></thead><tbody>
        {rows.map(row=><tr key={row.externalId}><td>{row.name}</td><td>{row.company}</td><td>{Object.values(row.address).filter(Boolean).join(', ')}</td><td>{row.candidatePhones.length?row.candidatePhones.map(phone=><div key={phone}>{phone} — {(row.authorizedPhones||[]).includes(phone)?'Autorizar':'Sem autorização'}</div>):'Sem telefone'}</td></tr>)}
        </tbody></table></div>
        {automatic?<p>Se a pendência persistir, confira o cadastro no JBC, endereço e eventuais conflitos de telefone ou cliente.</p>:<form action={approve}><input type="hidden" name="id" value={p.id}/><label><input type="checkbox" required name="confirm" value="yes"/> Revisei os dados e autorizo a inclusão ou atualização dos cadastros, autorizando exclusivamente os números marcados no JBC e preservando as demais autorizações existentes.</label><p><button type="submit">Aprovar sincronização</button></p></form>}
      </section>
    })}
  </main>;
}
