import test from 'node:test';
import assert from 'node:assert/strict';
import {planPreview} from './jbc-preview.mjs';
const address = {street:'',number:'',complement:'',district:'',city:'',state:'',cep:''};
const row = {externalId:'a',company:'Monitoramento',name:'Cliente teste',address,candidatePhones:['5588999990000']};
const make = clients => ({version:1,source:'jbc-financeiro',mode:'preview',revision:2,clients});
const allowedCompanies = new Set(['Monitoramento']);
test('não autoriza e não escreve', () => {
  const p = planPreview(make([row]), {allowedCompanies});
  assert.equal(p.writes,0);
  assert.equal(p.plans[0].candidatePhones[0].authorized,false);
});
test('sinaliza telefone compartilhado ou já cadastrado', () => {
  const p = planPreview(make([row,{...row,externalId:'b'}]), {allowedCompanies,existingPhones:new Set(row.candidatePhones)});
  assert.equal(p.plans[0].conflicts.length,1);
  assert.equal(p.plans[1].conflicts.length,1);
});
test('rejeita empresa fora do escopo e duplicidade', () => {
  assert.throws(()=>planPreview(make([{...row,company:'Outra'}]),{allowedCompanies}));
  assert.throws(()=>planPreview(make([row,row]),{allowedCompanies}));
});
test('ausência não revoga automaticamente', () => {
  const p=planPreview(make([]),{allowedCompanies,links:new Map([['a','central-a']])});
  assert.deepEqual(p.missingLinks,['a']);
  assert.equal(p.automaticRevocations,0);
});
