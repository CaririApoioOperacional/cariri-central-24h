// Only building-level matches with a number and a matching street and city are stored automatically.
const norm=s=>String(s??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\bav\.?\s+/g,"avenida ").replace(/\br\.?\s+/g,"rua ").replace(/[^a-z0-9]+/g," ").trim();
export function parseAddress(address){
 const parts=String(address??"").split(",").map(x=>x.trim()).filter(Boolean);
 if(parts.length<4)return null;
 const street=parts[0],number=parts[1],cep=parts.at(-1).replace(/\D/g,"");
 const hasCep=/^\d{5}-?\d{3}$/.test(parts.at(-1));
 const state=parts.at(hasCep?-2:-1),city=parts.at(hasCep?-3:-2);
 if(!street||!/^\d+[a-zA-Z]?$/.test(number)||!city||!/^[A-Z]{2}$/i.test(state))return null;
 return {street,number,city,state,cep:hasCep?cep:""};
}
const states={AC:"Acre",AL:"Alagoas",AP:"Amapá",AM:"Amazonas",BA:"Bahia",CE:"Ceará",DF:"Distrito Federal",ES:"Espírito Santo",GO:"Goiás",MA:"Maranhão",MT:"Mato Grosso",MS:"Mato Grosso do Sul",MG:"Minas Gerais",PA:"Pará",PB:"Paraíba",PR:"Paraná",PE:"Pernambuco",PI:"Piauí",RJ:"Rio de Janeiro",RN:"Rio Grande do Norte",RS:"Rio Grande do Sul",RO:"Rondônia",RR:"Roraima",SC:"Santa Catarina",SP:"São Paulo",SE:"Sergipe",TO:"Tocantins"};
export function exactHit(results,parts){
 if(!Array.isArray(results)||!parts)return null;
 const valid=[];
 for(const item of results){
  const a=item?.address||{},lat=Number(item?.lat),lon=Number(item?.lon);
  if(a.country_code!=="br"||norm(a.house_number)!==norm(parts.number)||norm(a.road||a.pedestrian||a.residential)!==norm(parts.street))continue;
  if(![a.city,a.town,a.village,a.municipality].some(v=>norm(v)===norm(parts.city)))continue;
  if(norm(a.state)!==norm(states[parts.state.toUpperCase()])&&String(a["ISO3166-2-lvl4"]||"").toUpperCase()!=="BR-"+parts.state.toUpperCase())continue;
  if(parts.cep&&a.postcode&&String(a.postcode).replace(/\D/g,"")!==parts.cep)continue;
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat< -34||lat>6||lon< -74||lon> -28)continue;
  valid.push({latitude:lat,longitude:lon});
 }
 // Ambiguous hits must be confirmed manually.
 if(!valid.length||valid.some(v=>Math.abs(v.latitude-valid[0].latitude)>0.0002||Math.abs(v.longitude-valid[0].longitude)>0.0002))return null;
 return valid[0];
}
export function configuredEndpoint(){
 const raw=process.env.CARIRI_GEOCODE_URL;
 if(!raw)return null;
 try{const u=new URL(raw);if(u.protocol!=="https:"||u.username||u.password||u.hostname==="nominatim.openstreetmap.org")return null;return u;}catch{return null;}
}
export async function locateExact(address,endpoint,fetcher=fetch){
 const parts=parseAddress(address);if(!parts)return {status:"REVIEW_ADDRESS"};
 if(!endpoint)return {status:"PROVIDER_REQUIRED"};
 const u=new URL(endpoint);u.searchParams.set("format","jsonv2");u.searchParams.set("limit","5");u.searchParams.set("addressdetails","1");u.searchParams.set("countrycodes","br");u.searchParams.set("street",parts.number+" "+parts.street);u.searchParams.set("city",parts.city);u.searchParams.set("state",states[parts.state.toUpperCase()]||parts.state);
 try{
  const r=await fetcher(u,{headers:{"User-Agent":"CARIRI-Central-24h/1.0","Accept-Language":"pt-BR",...(process.env.CARIRI_GEOCODE_TOKEN?{"Authorization":"Bearer "+process.env.CARIRI_GEOCODE_TOKEN}:{})},signal:AbortSignal.timeout(12000),redirect:"error"});
  if(!r.ok)return {status:"RETRY"};
  const hit=exactHit(await r.json(),parts);return hit?{status:"LOCATED",...hit}:{status:"REVIEW_ADDRESS"};
 }catch{return {status:"RETRY"};}
}
