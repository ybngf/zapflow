// Primeira conta: o nome da empresa digitado na instalação vale para a empresa da rede
// (antes ela continuava "Minha Empresa", criada antes de existir conta).
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

let falhas = 0;
async function caso(nome, f) {
  try {
    await f();
    console.log(`  ok  ${nome}`);
  } catch (e) {
    falhas += 1;
    console.log(`  FALHOU  ${nome}\n    ${e.message}`);
  }
}

{
  const { api, stop } = await startTestServer({ perfilDaEmpresa: { companyName: 'Clínica Viver Bem', segment: 'Saúde', whatWeDo: 'Consultas' } });
  try {
    await caso('a empresa da rede ganha o nome e o segmento da instalação', async () => {
      const r = await api('/api/rede');
      assert.equal(r.status, 200);
      assert.equal(r.json.empresas.length, 1);
      assert.equal(r.json.empresas[0].nome, 'Clínica Viver Bem');
      assert.equal(r.json.empresas[0].segmento, 'Saúde');
      assert.equal(r.json.empresaAtual.nome, 'Clínica Viver Bem');
    });
    await caso('a ficha da empresa continua salva', async () => {
      const r = await api('/api/bootstrap');
      assert.equal(r.json.companyProfile.companyName, 'Clínica Viver Bem');
    });
    await caso('com a 2ª unidade a pessoa passa a ter várias (a Central liga)', async () => {
      const rede = (await api('/api/rede')).json;
      const r = await api('/api/rede/unidades', { method: 'POST', body: { empresaId: rede.empresas[0].id, nome: 'Filial Centro' } });
      assert.equal(r.status, 200, r.text);
      const depois = (await api('/api/rede')).json;
      const ativas = depois.empresas.flatMap((e) => e.unidades).filter((u) => u.status === 'ativa');
      assert.equal(ativas.length, 2);
      assert.equal(depois.dono, true);
    });
  } finally {
    stop();
  }
}

{
  const { api, stop } = await startTestServer();
  try {
    await caso('sem nome na instalação, a empresa fica com o nome padrão', async () => {
      const r = await api('/api/rede');
      assert.equal(r.json.empresas[0].nome, 'Minha Empresa');
    });
  } finally {
    stop();
  }
}

{
  const { api, stop } = await startTestServer({ perfilDaEmpresa: { companyName: ' X ' } });
  try {
    await caso('nome curto demais (1 letra) não troca a empresa', async () => {
      const r = await api('/api/rede');
      assert.equal(r.json.empresas[0].nome, 'Minha Empresa');
    });
    await caso('a instalação não roda de novo (segunda conta é recusada)', async () => {
      const r = await api('/api/auth/setup', { method: 'POST', body: { name: 'Outra', email: 'outra@teste.local', password: 'SenhaForte123', companyProfile: { companyName: 'Invasora' } } });
      assert.equal(r.status, 403);
      assert.equal((await api('/api/rede')).json.empresas[0].nome, 'Minha Empresa');
    });
  } finally {
    stop();
  }
}

if (falhas) {
  console.log(`\n${falhas} caso(s) falharam.`);
  process.exit(1);
}
console.log('\nPrimeira conta: tudo certo.');
