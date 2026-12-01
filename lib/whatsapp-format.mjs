export function highlightTemplate(source,brand,signature){
 const institutions=new Set([brand,signature,"CARIRI MONITORAMENTO","CARIRI • CENTRAL 24h","CARIRI MONITORAMENTO • CENTRAL 24h"].flatMap(v=>String(v||"").split("\n")).map(v=>v.trim()).filter(Boolean));
 return source.split("\n").map(line=>{
  if(!line.trim()||line.trim().startsWith("*"))return line;
  if(institutions.has(line.trim()))return "*"+line.trim()+"*";
  const label=line.match(/^(Protocolo|Estabelecimento(?: selecionado)?|Local confirmado!?|Natureza(?: \/ informações)?|Cliente|Endereço|Situação|Atualização|Resultado|Registro(?: da Central)?|Novo acionamento|Informação adicional do cliente|Observação):\s*(.*)$/i);
  if(label)return "*"+label[1]+":*"+(label[2]?" "+label[2]:"");
  const menu=line.match(/^(\d+\s+[–—-]\s+)(.+)$/);
  if(menu&&!menu[2].includes("*"))return "*"+line+"*";
  if(["Como podemos ajudar?","Qual a natureza do atendimento de pronta resposta?","Confirma que o atendimento é para este local?","Selecione o estabelecimento para o qual deseja atendimento:","Digite o número correspondente.","Identificamos seu estabelecimento cadastrado:","NOVO ACIONAMENTO OPERACIONAL","INFORMAÇÃO ADICIONAL DO ATENDIMENTO"].includes(line.trim()))return "*"+line.trim()+"*";
  return line;
 }).join("\n");
}
export function routeLink(site){
 const lat=site.latitude,lon=site.longitude;
 const valid=typeof lat==="number"&&typeof lon==="number"&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180;
 const address=typeof site.address==="string"?site.address.trim().slice(0,400):"";
 const destination=valid?lat+","+lon:address;
 if(!destination)return {url:null,approximate:false};
 return {url:"https://www.google.com/maps/dir/?api=1&destination="+encodeURIComponent(destination)+"&travelmode=driving",approximate:!valid};
}
