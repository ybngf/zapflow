/**
 * Segurança: maiúscula e barra no fim da URL não passam por fora das travas.
 * Antes, /api/contacts/ (com barra) ou /api/Contacts caíam no mesmo handler de
 * /api/contacts, mas as travas de alcance, valores e agentes comparavam o caminho exato
 * e deixavam passar a lista inteira, a ficha de fora e o R$ escondido.
 * Também: erro fora da API não mostra a pilha do Express com o caminho da instalação.
 *   node scripts/test-seguranca-caminho.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente, base } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
try {
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const vendedor = cargos.find((c) => c.nome === 'Vendedor').permissoes;
  const criarCargo = async (nome, extra) =>
    (await ok('/api/rede/cargos', { method: 'POST', body: { nome, icone: 'handshake', cor: '#2563eb', permissoes: { ...vendedor, ...extra } } })).cargo;
  const meus = await criarCargo('Só meus (caminho)', { nivel: 4, alcance: { clientes: 'meus', propostas: 'meus', funil: 'meus' } });
  const semRs = await criarCargo('Sem R$ (caminho)', { nivel: 4, verValores: false });
  const pessoa = async (nome, email, cargoId) => {
    const r = await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId }] } });
    const c = novoCliente();
    await c.entrar(email, 'SenhaForte123');
    c.id = r.pessoa?.id || r.id || (await c('/api/auth/status')).json.user.id;
    return c;
  };
  const vera = await pessoa('Vera', 'vera@caminho.local', meus.id);
  const davi = await pessoa('Davi', 'davi@caminho.local', meus.id);
  const sol = await pessoa('Sol', 'sol@caminho.local', semRs.id);
  const doDavi = await ok('/api/contacts', { method: 'POST', body: { name: 'Cliente do Davi', phone: '5531977770001', deal_value: 4321 } });
  await ok(`/api/contacts/${doDavi.id}/vendedor`, { method: 'POST', body: { vendedor_id: davi.id, motivo: 'teste' } });

  // Controle: o caminho normal respeita o alcance.
  assert.ok(!(await ok('/api/contacts', undefined, vera)).some((c) => c.id === doDavi.id), 'lista normal sem o cliente do Davi');
  assert.equal((await vera(`/api/contacts/${doDavi.id}/carteira`)).status, 403, 'ficha normal: 403');

  const vazou = (r) => r.status < 300 && JSON.stringify(r.json || r.text || '').includes(doDavi.id);
  for (const p of ['/api/contacts/', '/api/Contacts', '/API/contacts', '/api/CONTACTS/', '/api/bootstrap/', '/api/Bootstrap']) {
    const r = await vera(p);
    assert.ok(!vazou(r), `${p} não traz o cliente do Davi (veio ${r.status})`);
  }
  for (const p of [`/api/contacts/${doDavi.id}/carteira/`, `/api/Contacts/${doDavi.id}/carteira`, `/api/contacts/${doDavi.id}/Carteira`, `/API/customers/${doDavi.id}/360`]) {
    const r = await vera(p);
    assert.ok(r.status >= 400, `${p} não abre a ficha de fora (veio ${r.status})`);
  }
  // Variante desconhecida de /api é 404 em JSON, não a página do app.
  const v = await vera('/API/contacts');
  assert.equal(v.status, 404);
  assert.ok(v.json && v.json.error, '404 em JSON');

  // Sem R$: nenhuma variante traz o valor.
  for (const p of ['/api/contacts', '/api/contacts/', '/api/Contacts']) {
    const r = await sol(p);
    assert.ok(!String(r.text || '').includes('4321'), `${p}: valor escondido (veio ${r.status})`);
  }

  // Escrita com caminho torto também não chega no handler.
  for (const p of [`/api/Contacts/${doDavi.id}`, `/api/contacts/${doDavi.id}/`]) {
    const r = await vera(p, { method: 'PUT', body: { name: 'Trocado' } });
    assert.ok(r.status >= 400, `PUT ${p} recusado (veio ${r.status})`);
  }
  assert.equal((await ok('/api/contacts')).find((c) => c.id === doDavi.id)?.name, 'Cliente do Davi', 'nome intacto');

  // Agentes: ferramenta HTTP só com quem gere agentes, com ou sem maiúscula.
  for (const p of ['/api/custom-tools', '/api/Custom-Tools', '/api/custom-tools/']) {
    const r = await vera(p, { method: 'POST', body: { name: 'x', url: 'https://exemplo.invalid' } });
    assert.ok(r.status >= 400, `POST ${p} recusado (veio ${r.status})`);
  }

  // Erro fora da API: sem pilha, sem caminho da instalação.
  const raw = await fetch(`${base}/%E0%A4%A`);
  const corpo = await raw.text();
  assert.ok(raw.status >= 400 && raw.status < 500, `URL malformada: 4xx (veio ${raw.status})`);
  assert.ok(!/\bat\s|node_modules|\/Users\/|\/home\/|\/app\//.test(corpo), `sem pilha no corpo: ${corpo.slice(0, 200)}`);

  console.log('ok: maiúscula e barra no fim não passam pelas travas; erro sem pilha');
} finally {
  await stop();
}
