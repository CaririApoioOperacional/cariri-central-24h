import {PrismaClient} from "@prisma/client";
import {configuredEndpoint,locateExact} from "./site-geocode.mjs";
import {locateIbge} from "./site-geocode-ibge.mjs";
const db=new PrismaClient();
async function tick(){
 const endpoint=configuredEndpoint();
 const now=new Date();
 const row=await db.site.findFirst({where:{customer:{active:true},address:{not:null},latitude:null,longitude:null,OR:[{geocodeNextAt:null},{geocodeNextAt:{lte:now}}]},orderBy:[{geocodeNextAt:{sort:"asc",nulls:"first"}},{id:"asc"}]});
 if(!row)return;
 const result=endpoint?await locateExact(row.address,endpoint):await locateIbge(row.address);
 const data=result.status==="LOCATED"?{latitude:result.latitude,longitude:result.longitude,geocodeSource:"ADDRESS_AUTO",geocodeStatus:result.source==="IBGE_CNEFE_2022"?"LOCATED_IBGE":"LOCATED",geocodeNextAt:null}:{geocodeStatus:result.status,geocodeNextAt:new Date(Date.now()+(result.status==="RETRY"?300000:7*86400000))};
 const saved=await db.site.updateMany({where:{id:row.id,address:row.address,latitude:null,longitude:null,customer:{active:true}},data});
 if(saved.count)console.info("CARIRI_GEO: "+result.status);
}
let stopped=false;process.on("SIGTERM",()=>{stopped=true});process.on("SIGINT",()=>{stopped=true});
if(!configuredEndpoint())console.info("CARIRI_GEO: base pública IBGE CNEFE 2022 habilitada; consulta local por endereço");
while(!stopped){try{await tick()}catch{console.error("CARIRI_GEO: consulta pendente")}await new Promise(r=>setTimeout(r,20000));}
await db.$disconnect();
