import test from 'node:test';
import assert from 'node:assert/strict';
import {makeVerifier, MAX_BODY} from './jbc-transport.mjs';
const secret='test-secret-not-for-production-1234567890';
const body=Buffer.from('{"mode":"preview","source":"jbc-financeiro","name":"Prévia"}');
const headers=new Headers({'X-JBC-Timestamp':'1800000000','X-JBC-Nonce':'0123456789abcdef0123456789abcdef','X-JBC-Signature':'a7633259db5578271e3e8236f91cd065a2afdd14cdf986963064bcf47c7d2972'});
const verifier=()=>makeVerifier({secret,clock:()=>1800000000});
test('assinatura compatível com Python e replay bloqueado',()=>{
  const check=verifier(); assert.equal(check(body,headers),true); assert.equal(check(body,headers),false);
});
test('corpo alterado e assinatura inválida rejeitados',()=>{
  const check=verifier(); assert.equal(check(Buffer.concat([body,Buffer.from(' ')]),headers),false);
  const wrong=new Headers(headers); wrong.set('x-jbc-signature','0'.repeat(64)); assert.equal(check(body,wrong),false);
  assert.equal(check(body,headers),true);
});
test('timestamp vencido ou futuro, cabeçalhos ausentes e limite',()=>{
  assert.equal(makeVerifier({secret,clock:()=>1800000121})(body,headers),false);
  assert.equal(makeVerifier({secret,clock:()=>1799999879})(body,headers),false);
  assert.equal(verifier()(body,new Headers()),false);
  assert.equal(verifier()(Buffer.alloc(MAX_BODY+1),headers),false);
});
test('segredo curto e capacidade esgotada falham fechados',()=>{
  assert.throws(()=>makeVerifier({secret:'short'}));
  assert.equal(makeVerifier({secret,clock:()=>1800000000,maxNonces:0})(body,headers),false);
});
