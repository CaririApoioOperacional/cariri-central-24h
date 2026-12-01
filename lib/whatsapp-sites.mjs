export function siteFlow(current,next,body,sites){
 const value=body.trim();
 const ordered=[...sites].sort((a,b)=>a.label.localeCompare(b.label,"pt-BR")||a.id.localeCompare(b.id));
 const ids=ordered.map(s=>s.id), selected=current?.selectedSiteId||null;
 const find=id=>ordered.find(s=>s.id===id);
 const result={...next,selectedSiteId:null,offeredSiteIds:[],siteId:null,values:{}};
 if(next.department!=="CENTRAL")return result;
 const sameOffer=JSON.stringify(ids)===JSON.stringify(current?.offeredSiteIds||[]);
 const show=()=>{
  result.request=false;result.selectedSiteId=null;result.offeredSiteIds=ids;
  if(!ids.length){result.phase="CENTRAL_MENU";result.reply="TRIAGE_SITE_NONE";return result;}
  if(ids.length===1){result.phase="SITE_CONFIRM";result.selectedSiteId=ids[0];result.reply="TRIAGE_SITE_CONFIRM";result.values={estabelecimento:ordered[0].label};return result;}
  result.phase="SITE_SELECT";result.reply="TRIAGE_SITE_PICK";result.values={locais:ordered.map((s,i)=>(i+1)+" – "+s.label).join("\n")};return result;
 };
 const confirm=site=>{
  result.phase="SITE_CONFIRM";result.request=false;result.selectedSiteId=site.id;result.offeredSiteIds=ids;
  result.reply=ids.length===1?"TRIAGE_SITE_CONFIRM":"TRIAGE_SITE_CONFIRM_MULTI";result.values={estabelecimento:site.label};return result;
 };
 if(current?.paused){
  result.selectedSiteId=selected;result.offeredSiteIds=current.offeredSiteIds||[];
  result.siteId=current.phase==="ACTIVE"&&find(selected)?selected:null;
  result.request=!!result.siteId&&next.request;return result;
 }
 if(current?.phase==="SITE_SELECT"||current?.phase==="SITE_CONFIRM"){
  if(!sameOffer)return show();
  if(current.phase==="SITE_SELECT"){
   const n=/^[1-9]\d*$/.test(value)?Number(value):0;return n>0&&n<=ordered.length?confirm(ordered[n-1]):show();
  }
  const site=find(selected);if(!site)return show();
  if(value==="2"&&ids.length>1)return show();
  if(value!=="1")return confirm(site);
  result.phase="ACTIVE";result.request=false;result.selectedSiteId=site.id;result.offeredSiteIds=ids;result.siteId=site.id;
  result.reply="TRIAGE_SITE_DESCRIPTION";result.values={estabelecimento:site.label,solicitacao:next.subtype==="Alarmes"?"Descreva a situação relacionada ao sistema de alarme.":next.subtype==="Apoio Operacional"?"Descreva o apoio operacional necessário.":"Descreva sua solicitação."};return result;
 }
 if(next.phase==="ACTIVE"){
  if(current?.phase!=="ACTIVE"||!find(selected))return show();
  result.selectedSiteId=selected;result.offeredSiteIds=ids;result.siteId=selected;
  return result;
 }
 return result;
}
