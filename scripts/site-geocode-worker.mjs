import {PrismaClient} from "@prisma/client";
import {configuredEndpoint,locateExact} from "./site-geocode.mjs";
const db=new PrismaClient();
async function tick(){
 const endpoint=configuredEndpoint();
 if(!endpoint)return;
 const now=new Date();
 const row=await db.site.findFirst({where:{customer:{active:true},address:{not:null},latitude:null,longitude:null,OR:[{geocodeNextAt:null},{geocodeNextAt:{lte:now}}]},orderBy:[{geocodeNextAt:{sort:"asc",nulls:"first"}},{id:"asc"}]});
 if(!row)return;
 const result=await locateExact(row.address,endpoint);
 const data=result.status==="LOCATED"?{latitude:result.latitude,longitude:result.longitude,geocodeSource:"ADDRESS_AUTO",geocodeStatus:"LOCATED",geocodeNextAt:null}:{geocodeStatus:result.status,geocodeNextAt:new Date(Date.now()+(result.status==="RETRY"?300000:7*86400000))};
 const saved=await db.site.updateMany({where:{id:row.id,address:row.address,latitude:null,longitude:null,customer:{active:true}},data});
 if(saved.count)console.info("CARIRI_GEO: "+result.status);
}
let stopped=false;process.on("SIGTERM",()=>{stopped=true});process.on("SIGINT",()=>{stopped=true});
if(!configuredEndpoint())console.info("CARIRI_GEO: provedor automático não configurado; revisão manual disponível");
while(!stopped){try{await tick()}catch{console.error("CARIRI_GEO: consulta pendente")}await new Promise(r=>setTimeout(r,20000));}
await db.$disconnect();
