/**
 * Meu perfil (R13): cada pessoa cuida do que é dela.
 * - Nome, telefone e assinatura; telefone inválido recusado.
 * - Foto: só imagem de verdade; tira a foto.
 * - E-mail de login: pede a senha atual, recusa inválido e repetido; depois entra com o novo.
 * - Senha: pede a atual; derruba os outros aparelhos.
 * - A auditoria guarda o e-mail antes e depois (e nunca a senha).
 *   node scripts/test-perfil.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
try {
  const A = (await ok('/api/rede')).unidadeAtual.id;
  const cargos = (await ok('/api/rede/cargos')).cargos;
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Lia Lima', email: 'lia@perfil.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: cargos.find((c) => c.nome === 'Atendente').id }] } });
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Outra', email: 'outra@perfil.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: cargos.find((c) => c.nome === 'Atendente').id }] } });
  const lia = novoCliente();
  await lia.entrar('lia@perfil.local', 'SenhaForte123');
  const outroAparelho = novoCliente();
  await outroAparelho.entrar('lia@perfil.local', 'SenhaForte123');

  // Dados.
  let p = (await ok('/api/perfil', undefined, lia)).perfil;
  assert.equal(p.nome, 'Lia Lima');
  assert.equal((await lia('/api/perfil', { method: 'PATCH', body: { telefone: 'abc' } })).status, 400);
  p = (await ok('/api/perfil', { method: 'PATCH', body: { nome: 'Lia Souza Lima', telefone: '(31) 99999-0000', assinatura: 'Lia · Atendimento' } }, lia)).perfil;
  assert.equal(p.nome, 'Lia Souza Lima');
  assert.equal(p.assinatura, 'Lia · Atendimento');

  // Foto.
  assert.equal((await lia('/api/perfil/foto', { method: 'POST', body: { dataUrl: 'data:image/png;base64,' + Buffer.from('não sou imagem').toString('base64') } })).status, 400);
  await ok('/api/perfil/foto', { method: 'POST', body: { dataUrl: PNG } }, lia);
  assert.ok((await ok('/api/perfil', undefined, lia)).perfil.foto, 'tem foto');
  await ok('/api/perfil/foto', { method: 'DELETE' }, lia);
  assert.equal((await ok('/api/perfil', undefined, lia)).perfil.foto, null);

  // E-mail.
  assert.equal((await lia('/api/perfil/email', { method: 'POST', body: { email: 'lia.nova@perfil.local', senha: 'errada' } })).status, 401);
  assert.equal((await lia('/api/perfil/email', { method: 'POST', body: { email: 'nao-e-email', senha: 'SenhaForte123' } })).status, 400);
  assert.equal((await lia('/api/perfil/email', { method: 'POST', body: { email: 'OUTRA@perfil.local', senha: 'SenhaForte123' } })).status, 409, 'e-mail de outra pessoa');
  p = (await ok('/api/perfil/email', { method: 'POST', body: { email: 'Lia.Nova@perfil.local', senha: 'SenhaForte123' } }, lia)).perfil;
  assert.equal(p.email, 'lia.nova@perfil.local', 'guarda em minúsculas');
  const comNovo = novoCliente();
  assert.equal((await comNovo.entrar('lia.nova@perfil.local', 'SenhaForte123')).status, 200, 'entra com o novo');
  assert.notEqual((await novoCliente().entrar('lia@perfil.local', 'SenhaForte123')).status, 200, 'o antigo não entra mais');
  const aud = (await ok(`/api/rede/auditoria?busca=${encodeURIComponent('/api/perfil/email')}`)).itens.find((i) => i.status === 200);
  assert.equal(aud.antes.email, 'lia@perfil.local');
  assert.equal(aud.depois.email, 'lia.nova@perfil.local');
  assert.ok(!JSON.stringify(aud).includes('SenhaForte123'), 'senha fora da auditoria');

  // Senha: derruba os outros aparelhos, este continua.
  assert.equal((await lia('/api/auth/change-password', { method: 'POST', body: { currentPassword: 'errada', newPassword: 'OutraSenha456!' } })).status, 401);
  await ok('/api/auth/change-password', { method: 'POST', body: { currentPassword: 'SenhaForte123', newPassword: 'OutraSenha456!' } }, lia);
  assert.equal((await ok('/api/auth/status', undefined, lia)).authenticated, true, 'quem trocou continua');
  assert.equal((await ok('/api/auth/status', undefined, outroAparelho)).authenticated, false, 'o outro aparelho saiu');
  assert.equal((await novoCliente().entrar('lia.nova@perfil.local', 'OutraSenha456!')).status, 200);

  console.log('ok — perfil: dados, foto, e-mail (com senha) e senha, com auditoria');
} finally {
  await stop();
}
