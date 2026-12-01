// Fase 1: validação e planejamento somente em memória. Não importa Prisma nem WAHA.
const text = (s, limit) => typeof s === 'string' && s.length <= limit;
const phone = s => typeof s === 'string' && /^55[1-9][0-9]{9,10}$/.test(s);
const addressKeys = ['street','number','complement','district','city','state','cep'];
export function planPreview(snapshot, {allowedCompanies, links = new Map(), existingPhones = new Set()} = {}) {
  if (!(allowedCompanies instanceof Set) || !allowedCompanies.size ||
      snapshot?.version !== 1 || snapshot.source !== 'jbc-financeiro' || snapshot.mode !== 'preview' ||
      !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
      !Array.isArray(snapshot.clients) || snapshot.clients.length > 10000)
    throw new Error('Envelope ou escopo inválido');
  const seen = new Set(), owners = new Map(), plans = [];
  for (const row of snapshot.clients) {
    if (!row || typeof row.externalId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(row.externalId) ||
        seen.has(row.externalId) || !allowedCompanies.has(row.company) ||
        !text(row.name, 300) || !row.name.trim() ||
        !row.address || addressKeys.some(k => !text(row.address[k], 500)) ||
        !Array.isArray(row.candidatePhones) || row.candidatePhones.length > 10 ||
        row.candidatePhones.some(p => !phone(p)) || (row.authorizedPhones !== undefined && (!Array.isArray(row.authorizedPhones) || row.authorizedPhones.length > 10 || row.authorizedPhones.some(p => !phone(p) || !row.candidatePhones.includes(p))))) throw new Error('Cadastro inválido ou fora do escopo');
    seen.add(row.externalId);
    const candidates = [...new Set(row.candidatePhones)];
    for (const p of candidates) {
      if (!owners.has(p)) owners.set(p, new Set());
      owners.get(p).add(row.externalId);
    }
    plans.push({externalId: row.externalId, action: links.has(row.externalId) ? 'REVIEW_UPDATE' : 'REVIEW_LINK_OR_CREATE',
      candidatePhones: candidates.map(p => ({phone: p, authorized: Array.isArray(row.authorizedPhones) && row.authorizedPhones.includes(p)})),
      requiresManualReview: true});
  }
  for (const plan of plans) {
    plan.conflicts = plan.candidatePhones.filter(({phone: p}) => existingPhones.has(p) || owners.get(p).size > 1)
      .map(({phone: p}) => p);
  }
  return {mode: 'preview', revision: snapshot.revision, plans, writes: 0,
    missingLinks: [...links.keys()].filter(id => !seen.has(id)), automaticRevocations: 0};
}
