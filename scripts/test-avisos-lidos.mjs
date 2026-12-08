// Sino: "Marcar todos como lidos" marca todos (antes só os 100 mais novos, e o número não descia),
// clicar num aviso desconta 1, e ninguém marca o aviso que não enxerga.
//   node scripts/test-avisos-lidos.mjs
import assert from 'node:assert/strict';
process.env.NODE_ENV = 'test';
process.env.ZAPFLOW_TEST_MEMORY = '1';
const { db } = await import('../server/db.mjs');
const { criarAviso, registerAvisosRoutes } = await import('../server/avisos.mjs');
const { redeDb } = await import('../server/rede.mjs');
// Só o que o teste precisa da tabela de login (quem é dono): a Ana não é.
redeDb.exec('CREATE TABLE IF NOT EXISTS auth_users (id TEXT PRIMARY KEY, dono INTEGER NOT NULL DEFAULT 0)');

// As rotas de verdade, chamadas sem servidor HTTP.
const rotas = {};
const app = new Proxy({}, { get: (_, metodo) => (caminho, f) => (rotas[`${String(metodo).toUpperCase()} ${caminho}`] = f) });
registerAvisosRoutes(app);
const chamar = (rota, req) =>
  new Promise((ok) => {
    const res = { status: () => res, json: (j) => ok(j) };
    rotas[rota]({ body: {}, ...req }, res);
  });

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

for (let i = 0; i < 250; i += 1)
  criarAviso({ chave: `teste:${i}`, tipo: 'atraso', titulo: `Aviso ${i}`, responsavelId: i < 3 ? 'usr_ana' : 'usr_outro' });

const dono = { authType: 'token' }; // integração vê todos
const ana = { authType: 'session', authUser: { id: 'usr_ana' }, permissoes: { especiais: [] } };

await caso('começa com 250 não lidos para quem vê todos e 3 para a Ana', async () => {
  assert.equal((await chamar('GET /api/avisos', dono)).naoLidos, 250);
  assert.equal((await chamar('GET /api/avisos', ana)).naoLidos, 3);
});

await caso('clicar num aviso desconta 1', async () => {
  const { avisos } = await chamar('GET /api/avisos', ana);
  const r = await chamar('POST /api/avisos/lidos', { ...ana, body: { ids: [avisos[0].id] } });
  assert.equal(r.naoLidos, 2);
  assert.equal(r.avisos.find((a) => a.id === avisos[0].id).lido, true);
});

await caso('a Ana não marca o aviso de outra pessoa', async () => {
  const deOutro = db.prepare("SELECT id FROM avisos WHERE responsavel_id = 'usr_outro' LIMIT 1").get().id;
  await chamar('POST /api/avisos/lidos', { ...ana, body: { ids: [deOutro] } });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM avisos_lidos WHERE aviso_id = ? AND user_id = 'usr_ana'").get(deOutro).n, 0);
});

await caso('marcar todos zera o número, mesmo com mais de 100 avisos', async () => {
  const r = await chamar('POST /api/avisos/lidos', dono);
  assert.equal(r.naoLidos, 0);
  assert.equal((await chamar('GET /api/avisos', dono)).naoLidos, 0);
});

await caso('lido é por pessoa: o "todos" de um não lê pela Ana', async () => {
  assert.equal((await chamar('GET /api/avisos', ana)).naoLidos, 2);
  assert.equal((await chamar('POST /api/avisos/lidos', ana)).naoLidos, 0);
});

if (falhas) {
  console.log(`\n${falhas} caso(s) falharam.`);
  process.exit(1);
}
console.log('\nAvisos lidos: tudo certo.');
process.exit(0);
