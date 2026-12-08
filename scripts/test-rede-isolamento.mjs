/**
 * ZapFlow Rede, Fase 0: uma unidade nunca enxerga dado de outra.
 *
 * Monta 2 empresas (A com as unidades A1 e A2, B com B1), planta dados-isca
 * ("CANARIO_...") em A2, B1 e na principal, e varre todas as rotas do servidor
 * de dentro da A1: como dono e como uma atendente que só tem acesso à A1.
 * Nenhuma resposta pode trazer isca de outra unidade, nenhuma escrita na A1
 * pode mexer nas outras, e nenhum acesso ao banco pode escapar sem unidade.
 *   node scripts/test-rede-isolamento.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Todas as rotas que o servidor registra (app.get/post/put/patch/delete com caminho literal).
function rotasDoServidor() {
  const arquivos = [];
  const andar = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      if (f.isDirectory()) andar(path.join(d, f.name));
      else if (f.name.endsWith('.mjs')) arquivos.push(path.join(d, f.name));
    }
  };
  andar(path.join(ROOT, 'server'));
  const rotas = new Set();
  for (const f of arquivos) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/app\.(get|post|put|patch|delete)\(\s*['`]([^'`$]+)['`]/g)) rotas.add(`${m[1].toUpperCase()} ${m[2]}`);
  }
  return [...rotas].sort();
}

const { api, base, stop, novoCliente, terminal } = await startTestServer({ guardarTerminal: true, env: { ZAPFLOW_LIMITE_API: '5000' } });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zapflow-rede-teste-'));
try {
  // ─── Montagem da rede ────────────────────────────────────────────────
  const rede0 = await api('/api/rede');
  assert.equal(rede0.status, 200);
  assert.equal(rede0.json.dono, true, 'quem criou a instalação é dono da rede');
  const principal = rede0.json.unidadeAtual;
  assert.equal(principal.principal, true);

  const empA = await api('/api/rede/empresas', { method: 'POST', body: { nome: 'Empresa A', segmento: 'Clínica', unidade: { nome: 'A1', cidade: 'Belo Horizonte', uf: 'MG' } } });
  assert.equal(empA.status, 200, empA.text);
  const A1 = empA.json.unidade.id;
  const a2 = await api('/api/rede/unidades', { method: 'POST', body: { empresaId: empA.json.empresa.id, nome: 'A2', uf: 'SP', copiarDe: principal.id } });
  assert.equal(a2.status, 200, a2.text);
  const A2 = a2.json.unidade.id;
  const empB = await api('/api/rede/empresas', { method: 'POST', body: { nome: 'Empresa B', unidade: { nome: 'B1', uf: 'RJ' } } });
  assert.equal(empB.status, 200, empB.text);
  const B1 = empB.json.unidade.id;

  const na = (u) => ({ 'x-zapflow-unidade': u });

  // Unidade nova nasce limpa: sem os clientes de exemplo da principal.
  const contatosB1 = await api('/api/contacts', { headers: na(B1) });
  assert.equal(contatosB1.status, 200, contatosB1.text);
  assert.equal(contatosB1.json.length, 0, 'unidade nova sem clientes de exemplo');
  const contatosPrincipal = await api('/api/contacts');
  assert.ok(contatosPrincipal.json.length >= 2, 'a principal continua com os exemplos de sempre');

  // ─── Iscas ───────────────────────────────────────────────────────────
  const isca = {};
  for (const [rotulo, u] of [['B1', B1], ['A2', A2], ['P', principal.id]]) {
    const marca = `CANARIO_${rotulo}_${Math.random().toString(36).slice(2, 8)}`;
    isca[rotulo] = { marca, unidade: u };
    const c = await api('/api/contacts', { method: 'POST', headers: na(u), body: { name: `${marca} cliente`, phone: `55219${String(Date.now()).slice(-8)}` } });
    assert.equal(c.status, 200, c.text);
    isca[rotulo].contato = c.json.id;
    const p = await api('/api/products', { method: 'POST', headers: na(u), body: { name: `${marca} produto`, price: 10, stock: 5 } });
    assert.equal(p.status, 200, p.text);
    isca[rotulo].produto = p.json.id || p.json.product?.id;
    const s = await api('/api/suppliers', { method: 'POST', headers: na(u), body: { name: `${marca} fornecedor`, phone: '5511900000000' } });
    assert.equal(s.status, 200, s.text);
    isca[rotulo].fornecedor = s.json.id;
    const o = await api('/api/orders', { method: 'POST', headers: na(u), body: { contact_id: c.json.id, customer_name: `${marca} pedido`, item_name: `${marca} item`, total_amount: 50 } });
    assert.equal(o.status, 200, o.text);
    const e = await api('/api/expenses', { method: 'POST', headers: na(u), body: { title: `${marca} despesa`, amount: 7 } });
    assert.equal(e.status, 200, e.text);
  }
  const marcas = Object.values(isca).map((i) => i.marca);

  // Na própria unidade a isca aparece (prova de que a varredura enxergaria um vazamento).
  assert.ok((await api('/api/bootstrap', { headers: na(B1) })).text.includes(isca.B1.marca), 'B1 enxerga os próprios dados');

  // ─── Atendente que só tem acesso à A1 ────────────────────────────────
  const senha = 'SenhaForte123';
  // Cargo com tudo liberado: aqui o teste é de isolamento entre unidades, não de permissão.
  const cargoTotal = await api('/api/rede/cargos', {
    method: 'POST',
    body: {
      nome: 'Tudo na unidade',
      icone: 'star',
      cor: '#16a34a',
      permissoes: {
        modulos: Object.fromEntries(['painel', 'conversas', 'clientes', 'funil', 'propostas', 'catalogo', 'financeiro', 'agenda', 'rastreamento', 'consulta', 'agentes', 'configuracoes'].map((m) => [m, ['ver', 'criar', 'editar', 'apagar']])),
        especiais: ['exportar', 'conectar_whatsapp', 'ver_auditoria'],
      },
    },
  });
  assert.equal(cargoTotal.status, 200, cargoTotal.text);
  const nova = await api('/api/rede/pessoas', { method: 'POST', body: { nome: 'Atendente A1', email: 'atendente.a1@teste.local', senha, acessos: [{ tipo: 'unidade', alvoId: A1, cargoId: cargoTotal.json.cargo.id }] } });
  assert.equal(nova.status, 200, nova.text);
  const atendente = novoCliente();
  assert.equal((await atendente.entrar('atendente.a1@teste.local', senha)).status, 200);

  const redeAtendente = await atendente('/api/rede');
  assert.equal(redeAtendente.json.unidadeAtual.id, A1, 'sem escolher nada, a atendente cai na única unidade dela');
  assert.equal(redeAtendente.json.dono, false);
  const visiveis = redeAtendente.json.empresas.flatMap((e) => e.unidades.map((u) => u.id));
  assert.deepEqual(visiveis, [A1], 'a atendente só vê a A1 na lista');

  for (const u of [A2, B1, principal.id]) {
    assert.equal((await atendente('/api/bootstrap', { headers: na(u) })).status, 403, 'pedir outra unidade pelo cabeçalho: 403');
    assert.equal((await atendente(`/api/contacts?u=${u}`)).status, 403, 'pedir outra unidade por ?u=: 403');
    assert.equal((await atendente('/api/rede/unidade-atual', { method: 'POST', body: { unidadeId: u } })).status, 403, 'trocar para outra unidade: 403');
  }
  assert.equal((await atendente('/api/rede/empresas', { method: 'POST', body: { nome: 'Invasora' } })).status, 403, 'só o dono cria empresa');
  assert.equal((await atendente('/api/rede/pessoas')).status, 403, 'só o dono vê as pessoas');
  assert.equal((await atendente('/api/auth/audit')).status, 403, 'só o dono vê o registro de acessos');
  assert.equal((await atendente('/api/contacts', { headers: na('uni_inexistente') })).status, 404, 'unidade inexistente: 404');

  // Dono dentro da A1 (pelo cookie, como no navegador).
  const donoNaA1 = novoCliente();
  await donoNaA1.entrar('admin@teste.local', 'SenhaForte123');
  assert.equal((await donoNaA1('/api/rede/unidade-atual', { method: 'POST', body: { unidadeId: A1 } })).status, 200);
  assert.equal((await donoNaA1('/api/rede')).json.unidadeAtual.id, A1);

  // ─── Varredura ───────────────────────────────────────────────────────
  const rotas = rotasDoServidor();
  const fora = (r) => /^\w+ \/api\/auth\//.test(r) || r === 'GET /api/health' || r.includes('{*');
  const trocarParametros = (p) =>
    p
      .replace(/\/products\/:id/, `/products/${isca.B1.produto}`)
      .replace(/\/suppliers\/:id/, `/suppliers/${isca.B1.fornecedor}`)
      .replace(/:id|:contactId|:entityId/g, isca.B1.contato)
      .replace(/:[a-zA-Z]+/g, 'x');

  const vazamentos = [];
  let chamadas = 0;
  async function chamar(cliente, quem, metodo, caminho) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const r = await cliente(caminho, { method: metodo, body: metodo === 'GET' ? undefined : {}, signal: ctrl.signal });
      chamadas += 1;
      const achou = marcas.filter((m) => r.text.includes(m));
      if (achou.length) vazamentos.push(`${quem} ${metodo} ${caminho} → ${achou.join(', ')}`);
    } catch (err) {
      if (err.name !== 'AbortError') throw err;
      chamadas += 1; // demorou (chamada externa): sem resposta, sem vazamento
    } finally {
      clearTimeout(t);
    }
  }

  const gets = rotas.filter((r) => r.startsWith('GET ') && !fora(r));
  const escritas = rotas.filter((r) => !r.startsWith('GET ') && !fora(r));
  // Visões da rede inteira, que existem justamente para o dono enxergar todas as
  // unidades. Quem não é dono vê nelas só as próprias unidades (a atendente
  // passa por elas na varredura abaixo).
  const visaoDaRede = /^\/api\/rede\/(auditoria|pessoas|operacao\/fila)/;
  for (const r of gets) {
    const caminho = trocarParametros(r.slice(4));
    if (!visaoDaRede.test(caminho)) await chamar(donoNaA1, 'dono@A1', 'GET', caminho);
    await chamar(atendente, 'atendente@A1', 'GET', caminho);
  }
  // A auditoria da atendente (ela tem "ver auditoria" na A1) também é varrida.
  await chamar(atendente, 'atendente@A1', 'GET', '/api/rede/auditoria?limite=500');
  // Escritas como atendente, com os ids da B1 nos parâmetros: nada pode chegar na B1.
  for (const r of escritas) {
    const [metodo, p] = r.split(' ');
    await chamar(atendente, 'atendente@A1', metodo, trocarParametros(p));
  }
  assert.deepEqual(vazamentos, [], `dado de outra unidade apareceu na A1:\n${vazamentos.join('\n')}`);
  console.log(`   varridas ${gets.length} rotas GET (como dono e como atendente) e ${escritas.length} de escrita: ${chamadas} chamadas, 0 vazamentos.`);

  // As escritas da varredura (inclusive DELETE com ids da B1) não mexeram na B1.
  const b1Depois = await api('/api/bootstrap', { headers: na(B1) });
  for (const trecho of [`${isca.B1.marca} cliente`, `${isca.B1.marca} produto`, `${isca.B1.marca} fornecedor`]) {
    assert.ok(b1Depois.text.includes(trecho), `a B1 continua com "${trecho}"`);
  }

  // A atendente escreve na A1 e o dado fica só na A1.
  const daA1 = await atendente('/api/contacts', { method: 'POST', body: { name: 'Cliente da A1', phone: '5531999998888' } });
  assert.equal(daA1.status, 200, daA1.text);
  assert.ok((await api('/api/contacts', { headers: na(A1) })).json.some((c) => c.id === daA1.json.id));
  for (const u of [A2, B1, principal.id]) assert.ok(!(await api('/api/contacts', { headers: na(u) })).json.some((c) => c.id === daA1.json.id));

  // ─── Banco de unidade nova = mesmo esquema da principal ───────────────
  const baixar = async (u) => {
    const r = await fetch(`${base}/api/rede/unidades/${u}/exportar`, { headers: { Cookie: api.cookies() } });
    assert.equal(r.status, 200, `exportar ${u}`);
    const arq = path.join(tmp, `${u}.sqlite`);
    fs.writeFileSync(arq, Buffer.from(await r.arrayBuffer()));
    return arq;
  };
  const esquema = (arq) => {
    const d = new DatabaseSync(arq, { readOnly: true });
    const objs = d.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
    const out = objs.map((o) => `${o.type}:${o.name}`);
    for (const o of objs.filter((x) => x.type === 'table')) {
      out.push(`${o.name}(${d.prepare(`PRAGMA table_info("${o.name}")`).all().map((c) => c.name).sort().join(',')})`);
    }
    d.close();
    return out;
  };
  const esquemaPrincipal = esquema(await baixar(principal.id));
  const esquemaB1 = esquema(await baixar(B1));
  assert.ok(esquemaPrincipal.length > 60, 'a exportação traz o banco inteiro');
  assert.deepEqual(
    esquemaB1.filter((x) => !esquemaPrincipal.includes(x)).concat(esquemaPrincipal.filter((x) => !esquemaB1.includes(x)).map((x) => `falta: ${x}`)),
    [],
    'unidade nova tem exatamente as mesmas tabelas, colunas e índices da principal'
  );
  const exportada = new DatabaseSync(path.join(tmp, `${B1}.sqlite`), { readOnly: true });
  assert.ok(exportada.prepare('SELECT name FROM contacts').all().some((c) => c.name.includes(isca.B1.marca)), 'a exportação da B1 traz os dados da B1');
  assert.ok(!exportada.prepare('SELECT name FROM contacts').all().some((c) => marcas.filter((m) => m !== isca.B1.marca).some((m) => c.name.includes(m))), 'e só os da B1');
  exportada.close();

  // ─── Nenhum acesso ao banco escapou sem unidade ──────────────────────
  const avisos = terminal().split('\n').filter((l) => l.includes('[unidade]'));
  assert.deepEqual(avisos, [], 'todo acesso ao banco aconteceu dentro de uma unidade');

  // ─── Arquivar ────────────────────────────────────────────────────────
  assert.equal((await api(`/api/rede/unidades/${principal.id}/arquivar`, { method: 'POST' })).status, 400, 'a principal não arquiva');
  assert.equal((await api(`/api/rede/unidades/${B1}/arquivar`, { method: 'POST' })).status, 200);
  assert.equal((await api('/api/contacts', { headers: na(B1) })).status, 404, 'unidade arquivada não abre');
  assert.equal((await api(`/api/rede/unidades/${B1}/reativar`, { method: 'POST' })).status, 200);
  assert.ok((await api('/api/contacts', { headers: na(B1) })).text.includes(isca.B1.marca), 'reativada, volta com os dados intactos');

  console.log('✅ Cada unidade só enxerga e altera os próprios dados.');
} finally {
  stop();
  fs.rmSync(tmp, { recursive: true, force: true });
}
