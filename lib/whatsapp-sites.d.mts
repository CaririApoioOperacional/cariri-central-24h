type Conversation={phase:string;paused?:boolean;selectedSiteId?:string|null;offeredSiteIds?:string[]};
type Triage={department:string;phase:string;subtype:string|null;reply:string|null;request:boolean};
export function siteFlow<T extends Triage>(current:Conversation|null,next:T,body:string,sites:{id:string;label:string}[]):T&{selectedSiteId:string|null;offeredSiteIds:string[];siteId:string|null;values:Record<string,string>;requestBody:string|null};
