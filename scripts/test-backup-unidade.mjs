/**
 * Backup e restauração da unidade.
 * - O Gestor baixa o backup (gzip); o vendedor não.
 * - O arquivo não leva configuração com segredo (chave de API).
 * - Restaurar pede a senha; volta os dados como estavam; a chave de hoje fica.
 * - Arquivo que não é backup é recusado sem mexer em nada; backup de outra unidade só o dono.
 * - Dá para desfazer a restauração (cópia guardada antes).
 *   node scripts/test-backup-unidade.mjs
 */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente, base } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
try {
  const A = (await ok('/api/rede')).unidadeAtual.id;
  const cargos = (await ok('/api/rede/cargos')).cargos;
  const pessoa = async (nome, email, cargo) => {
    await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: cargos.find((c) => c.nome === cargo).id }] } });
    const c = novoCliente();
    await c.entrar(email, 'SenhaForte123');
    return c;
  };
  const gil = await pessoa('Gil Gestor', 'gil@bk.local', 'Gestor de unidade');
  const vera = await pessoa('Vera', 'vera@bk.local', 'Vendedor');
  assert.equal((await vera('/api/backup-unidade/arquivo')).status, 403, 'vendedor não baixa backup');

  // Estado A: um cliente e uma chave de API gravada.
  await ok('/api/contacts', { method: 'POST', body: { name: 'Cliente do backup', phone: '5531900003333' } });
  assert.equal((await ok('/api/settings/ai', { method: 'POST', body: { provider: 'openai', apiKey: 'sk-teste-123' } })).hasKey, true);

  const baixar = async (c) => {
    const r = await fetch(`${base}/api/backup-unidade/arquivo`, { headers: { Cookie: c.cookies(), Origin: base } });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition') || '', /\.zapflow-backup"/);
    return Buffer.from(await r.arrayBuffer());
  };
  const arquivo = await baixar(gil);
  const conteudo = JSON.parse(zlib.gunzipSync(arquivo).toString('utf8'));
  assert.equal(conteudo.formato, 'zapflow-backup-unidade');
  assert.ok(conteudo.tabelas.contacts.linhas.length >= 1);
  assert.ok(!JSON.stringify(conteudo).includes('sk-teste-123'), 'a chave de API não vai no arquivo');

  // Estado B: entra um cliente novo.
  const nomes = async () => (await ok('/api/contacts', undefined, gil)).map((c) => c.name).sort();
  const antes = await nomes();
  await ok('/api/contacts', { method: 'POST', body: { name: 'Cliente depois', phone: '5531900004444' } });
  assert.notDeepEqual(await nomes(), antes);

  const restaurar = (c, buf, senha) => fetch(`${base}/api/backup-unidade/restaurar`, { method: 'POST', headers: { Cookie: c.cookies(), Origin: base, 'Content-Type': 'application/octet-stream', 'X-Senha': encodeURIComponent(senha) }, body: buf });
  assert.equal((await restaurar(gil, arquivo, 'errada')).status, 401, 'pede a senha');
  assert.equal((await restaurar(vera, arquivo, 'SenhaForte123')).status, 403, 'vendedor não restaura');
  const lixo = await restaurar(gil, Buffer.from('não sou backup'), 'SenhaForte123');
  assert.equal(lixo.status, 400, 'arquivo que não é backup');
  assert.ok((await nomes()).includes('Cliente depois'), 'nada mudou com o arquivo ruim');
  // Backup "de outra unidade": o Gestor não restaura.
  const outra = zlib.gzipSync(Buffer.from(JSON.stringify({ ...conteudo, unidadeId: 'uni_outra', unidadeNome: 'Outra' })));
  assert.equal((await restaurar(gil, outra, 'SenhaForte123')).status, 409);

  const r = await restaurar(gil, arquivo, 'SenhaForte123');
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.deepEqual(await nomes(), antes, 'voltou como era');
  assert.ok(j.copiaAntes, 'guardou uma cópia do estado de antes');

  // Desfazer: volta o estado B.
  await ok('/api/backup-unidade/desfazer', { method: 'POST', body: { senha: 'SenhaForte123', copia: j.copiaAntes } }, gil);
  assert.ok((await nomes()).includes('Cliente depois'), 'desfez a restauração');
  // A chave de hoje continuou lá depois de restaurar e desfazer.
  assert.equal((await ok('/api/settings/ai', { method: 'POST', body: {} })).hasKey, true, 'a chave de API ficou');

  const aud = (await ok('/api/rede/auditoria?limite=50')).registros || (await ok('/api/rede/auditoria')).itens || [];
  if (Array.isArray(aud) && aud.length) assert.ok(aud.some((x) => /restaurar_backup|backup/.test(JSON.stringify(x))), 'restauração na auditoria');
  console.log('ok — backup da unidade: baixa sem segredo, restaura com senha, recusa arquivo errado e desfaz');
} finally {
  await stop();
}
