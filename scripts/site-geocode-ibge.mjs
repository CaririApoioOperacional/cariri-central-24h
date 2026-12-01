// CNEFE 2022: download only public municipality datasets; no client addresses are sent.
import {inflateRawSync} from "node:zlib";
import {parseAddress} from "./site-geocode.mjs";
const root="https://ftp.ibge.gov.br/Cadastro_Nacional_de_Enderecos_para_Fins_Estatisticos/Censo_Demografico_2022/Arquivos_CNEFE/CSV/Municipio/";
const uf={RO:11,AC:12,AM:13,RR:14,PA:15,AP:16,TO:17,MA:21,PI:22,CE:23,RN:24,PB:25,PE:26,AL:27,SE:28,BA:29,MG:31,ES:32,RJ:33,SP:35,PR:41,SC:42,RS:43,MS:50,MT:51,GO:52,DF:53};
const norm=s=>String(s??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\bav\.?\s+/g,"avenida ").replace(/\br\.?\s+/g,"rua ").replace(/[^a-z0-9]+/g," ").trim();
const clean=s=>String(s??"").trim();
const maxZip=32*1024*1024,maxCsv=128*1024*1024;
const catalogs=new Map(),cache=new Map();
async function get(url,max){
 const r=await fetch(url,{signal:AbortSignal.timeout(45000),redirect:"error",headers:{"User-Agent":"CARIRI-Central-24h/1.0 (CNEFE public datasets)"}});
 if(!r.ok||!r.body)throw Error("IBGE unavailable");
 const reader=r.body.getReader(),chunks=[];let size=0;
 try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error("IBGE file exceeds limit");}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
 return Buffer.concat(chunks,size);
}
async function municipality(city,state){
 const code=uf[state];if(!code)return null;
 const directory=root+code+"_"+state+"/";
 let entries=catalogs.get(state);
 if(!entries){const page=(await get(directory,2*1024*1024)).toString("utf8");
 entries=[...page.matchAll(/href="([0-9]{7}_[A-Z0-9_]+\.zip)"/gi)].map(m=>m[1]);if(!entries.length)throw Error("IBGE catalog unavailable");catalogs.set(state,entries);}
 const matches=entries.filter(f=>norm(f.slice(8,-4))===norm(city));
 return matches.length===1?directory+matches[0]:null;
}
export function csvFromZip(b){
 if(b.length<22||b.length>maxZip)throw Error("ZIP invalid");
 let e=b.length-22;for(;e>=Math.max(0,b.length-65557);e--)if(b.readUInt32LE(e)===0x06054b50&&e+22+b.readUInt16LE(e+20)===b.length)break;
 if(e<Math.max(0,b.length-65557))throw Error("ZIP directory missing");
 const count=b.readUInt16LE(e+10);let p=b.readUInt32LE(e+16),result=null;
 if(count>64)throw Error("ZIP too many files");
 for(let i=0;i<count;i++){
 if(p+46>b.length||b.readUInt32LE(p)!==0x02014b50)throw Error("ZIP entry invalid");
 const flags=b.readUInt16LE(p+8),method=b.readUInt16LE(p+10),packed=b.readUInt32LE(p+20),size=b.readUInt32LE(p+24),n=b.readUInt16LE(p+28),extra=b.readUInt16LE(p+30),comment=b.readUInt16LE(p+32),offset=b.readUInt32LE(p+42);
 const name=b.subarray(p+46,p+46+n).toString("utf8");p+=46+n+extra+comment;
 if(!/\.csv$/i.test(name))continue;
 if(result||flags&1||size>maxCsv||packed>maxZip||offset+30>b.length||b.readUInt32LE(offset)!==0x04034b50)throw Error("ZIP unsupported");
 const from=offset+30+b.readUInt16LE(offset+26)+b.readUInt16LE(offset+28);
 if(from+packed>b.length)throw Error("ZIP truncated");
 const data=b.subarray(from,from+packed);result=method===0?data:method===8?inflateRawSync(data,{maxOutputLength:maxCsv}):null;
 if(!result||result.length!==size)throw Error("ZIP extraction invalid");
 }
 if(!result)throw Error("CSV unavailable");
 const utf=result.toString("utf8");return utf.includes("\uFFFD")?new TextDecoder("windows-1252").decode(result):utf;
}
function fields(line){
 const out=[];let field="",quoted=false;
 for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'){if(quoted&&line[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(c===";"&&!quoted){out.push(field);field="";}else field+=c;}
 out.push(field);return out;
}
export function matchCsv(csv,parts){
 const first=csv.indexOf("\n");if(first<0)throw Error("CSV empty");
 const header=fields(csv.slice(0,first).trim().replace(/^\uFEFF/,"")).map(v=>v.trim().toUpperCase());
 const required=["NOM_TIPO_SEGLOGR","NOM_TITULO_SEGLOGR","NOM_SEGLOGR","NUM_ENDERECO","DSC_MODIFICADOR","CEP","LATITUDE","LONGITUDE","NV_GEO_COORD"];
 const cols=Object.fromEntries(required.map(k=>[k,header.indexOf(k)]));if(required.some(k=>cols[k]<0))throw Error("CNEFE schema mismatch");
 const street=norm(parts.street),number=norm(parts.number),cep=parts.cep;
 let hit=null,ambiguous=false;
 for(let begin=first+1;begin<csv.length;){
 const end=csv.indexOf("\n",begin),line=csv.slice(begin,end<0?csv.length:end).trimEnd();begin=end<0?csv.length:end+1;
 if(!line)continue;
 const v=fields(line),g=k=>clean(v[cols[k]]);
 const mod=g("DSC_MODIFICADOR");const num=g("NUM_ENDERECO");
 if(norm(num+(!mod||mod==="0"?"":mod))!==number)continue;
 if(norm([g("NOM_TIPO_SEGLOGR"),g("NOM_TITULO_SEGLOGR"),g("NOM_SEGLOGR")].filter(Boolean).join(" "))!==street)continue;
 if(cep&&g("CEP").replace(/\D/g,"")!==cep)continue;
 if(g("NV_GEO_COORD")!=="1")continue;
 const lat=Number(g("LATITUDE").replace(",",".")),lon=Number(g("LONGITUDE").replace(",","."));
 if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat< -34||lat>6||lon< -74||lon> -28)continue;
 if(!hit)hit={latitude:lat,longitude:lon};
 else if(Math.hypot(hit.latitude-lat,hit.longitude-lon)>0.00015)ambiguous=true;
 }
 return ambiguous?null:hit;
}
export async function locateIbge(address){
 const parts=parseAddress(address);if(!parts||!parts.cep)return {status:"REVIEW_ADDRESS"};
 try{
 const url=await municipality(parts.city,parts.state.toUpperCase());if(!url)return {status:"REVIEW_ADDRESS"};
 let csv=cache.get(url);if(!csv){csv=csvFromZip(await get(url,maxZip));cache.clear();cache.set(url,csv);}
 const hit=matchCsv(csv,parts);
 return hit?{status:"LOCATED",...hit,source:"IBGE_CNEFE_2022"}:{status:"REVIEW_ADDRESS"};
 }catch{return {status:"RETRY"};}
}
