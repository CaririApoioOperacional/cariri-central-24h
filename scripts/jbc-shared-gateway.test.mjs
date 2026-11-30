import test from 'node:test';
import assert from 'node:assert/strict';
import {cutoverDate,sharedStatus,sharedEnabled} from './jbc-shared-gateway.mjs';
const fixture={status:'WORKING',officialNumberVerified:true,accountId:'5588999990000@c.us',changedAt:1800000000};
test('only verified current account with positive cutover is usable',()=>{
  assert.equal(cutoverDate(fixture).getTime(),1800000001000);
  for(const s of [{...fixture,accountId:'5588999990000@lid'},{...fixture,status:'STOPPED'},{...fixture,officialNumberVerified:false},{...fixture,changedAt:0}]){
    assert.equal(cutoverDate(s),null);
  }
});
test('unknown delivery never maps to delivered',()=>{
  assert.equal(sharedStatus(undefined),'UNKNOWN');assert.equal(sharedStatus('OK'),'UNKNOWN');
  assert.equal(sharedStatus('SERVER'),'SERVER');assert.equal(sharedStatus('DELIVERED'),'DELIVERED');
});
test('independent is default and mode must be explicit',()=>{
  const oldEnabled=process.env.CARIRI_SHARED_WHATSAPP_ENABLED,oldMode=process.env.CARIRI_SHARED_WHATSAPP_ENV;
  try{
    delete process.env.CARIRI_SHARED_WHATSAPP_ENABLED;
    assert.equal(sharedEnabled(),false);
    process.env.CARIRI_SHARED_WHATSAPP_ENABLED='true';process.env.CARIRI_SHARED_WHATSAPP_ENV='shared-current';
    assert.equal(sharedEnabled(),true);
    process.env.CARIRI_SHARED_WHATSAPP_ENV='production';assert.equal(sharedEnabled(),false);
  }finally{
    if(oldEnabled===undefined)delete process.env.CARIRI_SHARED_WHATSAPP_ENABLED;else process.env.CARIRI_SHARED_WHATSAPP_ENABLED=oldEnabled;
    if(oldMode===undefined)delete process.env.CARIRI_SHARED_WHATSAPP_ENV;else process.env.CARIRI_SHARED_WHATSAPP_ENV=oldMode;
  }
});
