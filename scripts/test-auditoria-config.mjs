/**
 * Fase 5 (R17): mudança de cargo, pessoa, regras da empresa e configuração da unidade vai para a
 * auditoria com o antes e o depois — só dos campos que mudaram, e sem segredo nenhum.
 *   node scripts/test-auditoria-config.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
const ok = async (p, init) => {
  const r = await api(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const ultimo = async (caminho) => (await ok(`/api/rede/auditoria?busca=${encodeURIComponent(caminho)}&limite=5`)).itens.find((i) => i.caminho === caminho && i.status < 400);
try {
  const rede = await ok('/api/rede');
  const A = rede.unidadeAtual.id;
  const E = rede.unidadeAtual.empresaId || rede.empresas?.[0]?.id;
  assert.ok(E, 'empresa');

  // Cargo: só o que mudou.
  const cargos = (await ok('/api/rede/cargos')).cargos;
  const vend = cargos.find((c) => c.nome === 'Vendedor');
  await ok(`/api/rede/cargos/${vend.id}`, { method: 'PATCH', body: { ...vend, permissoes: { ...vend.permissoes, verValores: false } } });
  let reg = await ultimo(`/api/rede/cargos/${vend.id}`);
  assert.equal(reg.entidade, 'cargo');
  assert.deepEqual(Object.keys(reg.depois), ['verValores'], JSON.stringify(reg.depois));
  assert.equal(reg.antes.verValores, true);
  assert.equal(reg.depois.verValores, false);

  // Pessoa: acessos e desativar.
  const p = (await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Ivo', email: 'ivo@aud.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: vend.id }] } })).pessoa;
  const aten = cargos.find((c) => c.nome === 'Atendente');
  await ok(`/api/rede/pessoas/${p.id}/acessos`, { method: 'PUT', body: { acessos: [{ tipo: 'unidade', alvoId: A, cargoId: aten.id }] } });
  reg = await ultimo(`/api/rede/pessoas/${p.id}/acessos`);
  assert.equal(reg.entidade, 'pessoa');
  assert.match(JSON.stringify(reg.antes.acessos), new RegExp(vend.id));
  assert.match(JSON.stringify(reg.depois.acessos), new RegExp(aten.id));
  await ok(`/api/rede/pessoas/${p.id}/desativar`, { method: 'POST' });
  reg = await ultimo(`/api/rede/pessoas/${p.id}/desativar`);
  assert.deepEqual(reg.antes, { ativo: true });
  assert.deepEqual(reg.depois, { ativo: false });

  // Regras da empresa (padrão, com trava).
  await ok('/api/ajustes/empresa', { method: 'PATCH', body: { 'proposta.validade_dias': { valor: 21, travado: true } } });
  reg = await ultimo('/api/ajustes/empresa');
  assert.equal(reg.entidade, 'regras da empresa');
  assert.equal(reg.entidadeId ?? reg.entidade_id, E);
  assert.deepEqual(reg.depois['proposta.validade_dias'], { valor: 21, travado: true });

  // Configuração da unidade, com segredo: a chave nunca aparece.
  await ok('/api/settings/ai', { method: 'POST', body: { provider: 'openai', model: 'gpt-x', apiKey: 'sk-segredo-nao-pode-123' } });
  reg = await ultimo('/api/settings/ai');
  assert.equal(reg.entidade, 'configuração da unidade');
  assert.ok(reg.depois && Object.keys(reg.depois).length, 'tem o que mudou');
  assert.ok(!JSON.stringify(reg).includes('sk-segredo-nao-pode-123'), 'segredo fora da auditoria');

  // Nada mudou: registra a escrita, sem antes/depois.
  await ok(`/api/rede/cargos/${vend.id}`, { method: 'PATCH', body: { ...vend, permissoes: { ...vend.permissoes, verValores: false } } });
  const regs = (await ok(`/api/rede/auditoria?busca=${encodeURIComponent(`/api/rede/cargos/${vend.id}`)}&limite=5`)).itens;
  assert.equal(regs[0].antes, null);
  assert.equal(regs[0].depois, null);

  // A corrente continua íntegra.
  assert.equal((await ok('/api/rede/auditoria/verificar')).integra, true);
  console.log('ok — auditoria: cargo, pessoa, regras e configuração com antes/depois e sem segredos');
} finally {
  await stop();
}
