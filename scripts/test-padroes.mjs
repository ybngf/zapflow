/**
 * Fase 2: padrões da empresa (conexões herdadas pelas unidades).
 * - Unidade que já tem conexão continua com a dela; a nova, sem nada, herda.
 * - Assistente "subir para o padrão": a IA da unidade de origem vira padrão e as outras herdam.
 * - Editar o padrão (?nivel=empresa) muda todas as unidades que herdam; WhatsApp nunca herda.
 * - Unidade escolhe "própria" e passa a usar a dela; a resposta automática da IA continua da unidade.
 * - Quem não cuida da empresa inteira não mexe no padrão.
 *   node scripts/test-padroes.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const naUnidade = (u) => ok('/api/rede/unidade-atual', { method: 'POST', body: { unidadeId: u } });
const iaAtiva = async () => (await ok('/api/system/connections')).resumo.ia.ativo;
try {
  const rede = (await api('/api/rede')).json;
  const E = rede.empresaAtual.id;
  const A = rede.unidadeAtual.id;

  // Unidade A já tem IA própria.
  await ok('/api/system/connections/ia/openai', { method: 'POST', body: { fields: { chave: 'sk-teste-unidade-a', modelo: 'gpt-5-mini' } } });
  assert.equal(await iaAtiva(), 'openai');

  // Unidade B nasce sem nada; sem padrão, não tem IA.
  const B = (await ok('/api/rede/unidades', { method: 'POST', body: { empresaId: E, nome: 'Filial Sul' } })).unidade.id;
  await naUnidade(B);
  assert.equal(await iaAtiva(), null, 'sem padrão, a unidade nova não tem IA');
  assert.equal((await ok('/api/padroes/unidade')).grupos.ia.modo, 'herdar', 'unidade sem conexão herda');

  // Assistente: a IA da A vira padrão da empresa.
  const sub = await ok(`/api/padroes/empresa/${E}/subir`, { method: 'POST', body: { unidadeId: A, grupos: ['ia', 'whatsapp'] } });
  assert.deepEqual(sub.subidos, ['ia'], 'só grupos herdáveis e configurados sobem');
  assert.equal(await iaAtiva(), 'openai', 'B herdou a IA da empresa');
  const g = (await ok(`/api/padroes/empresa/${E}`)).grupos.find((x) => x.id === 'ia');
  assert.equal(g.padrao, 'openai');
  assert.ok(g.unidades.every((u) => u.modo === 'herdar'), 'A e B herdam (uma fonte só)');

  // Editar o padrão muda as duas.
  await ok(`/api/system/connections/ia/anthropic?nivel=empresa&empresa=${E}`, { method: 'POST', body: { fields: { chave: 'sk-ant-padrao', modelo: 'claude-sonnet-5-5' } } });
  assert.equal(await iaAtiva(), 'anthropic', 'B segue o padrão novo');
  await naUnidade(A);
  assert.equal(await iaAtiva(), 'anthropic', 'A também');
  // O padrão não aparece com chave aberta.
  const resumoPadrao = await ok(`/api/system/connections?nivel=empresa&empresa=${E}`);
  assert.ok(!JSON.stringify(resumoPadrao).includes('sk-ant-padrao'), 'chave mascarada');
  // WhatsApp nunca vira padrão.
  assert.equal((await api(`/api/system/connections/whatsapp/meta?nivel=empresa&empresa=${E}`, { method: 'POST', body: { fields: {} } })).status, 400);

  // B escolhe "própria": fica sem IA até configurar a dela; A continua no padrão.
  await naUnidade(B);
  await ok('/api/padroes/unidade/modo', { method: 'PUT', body: { grupo: 'ia', modo: 'propria' } });
  assert.equal(await iaAtiva(), null);
  await ok('/api/system/connections/ia/gemini', { method: 'POST', body: { fields: { chave: 'gm-teste-b', modelo: 'gemini-3-pro' } } });
  assert.equal(await iaAtiva(), 'gemini');
  await naUnidade(A);
  assert.equal(await iaAtiva(), 'anthropic', 'a própria da B não mexe na A');
  // Voltar a herdar: a B volta para o padrão, e a conexão dela fica guardada.
  await naUnidade(B);
  await ok('/api/padroes/unidade/modo', { method: 'PUT', body: { grupo: 'ia', modo: 'herdar' } });
  assert.equal(await iaAtiva(), 'anthropic');
  await ok('/api/padroes/unidade/modo', { method: 'PUT', body: { grupo: 'ia', modo: 'propria' } });
  assert.equal(await iaAtiva(), 'gemini', 'a própria estava guardada');
  assert.equal((await api('/api/padroes/unidade/modo', { method: 'PUT', body: { grupo: 'whatsapp', modo: 'herdar' } })).status, 400, 'WhatsApp é sempre da unidade');

  // Herdando a IA, a resposta automática continua da unidade (e não apaga a credencial própria guardada).
  await ok('/api/padroes/unidade/modo', { method: 'PUT', body: { grupo: 'ia', modo: 'herdar' } });
  await ok('/api/settings/ai', { method: 'POST', body: { autoReply: false } });
  let cfg = (await ok('/api/bootstrap')).aiConfig;
  assert.equal(cfg.autoReply, false, 'resposta automática desligada só na B');
  assert.equal(cfg.provider, 'anthropic', 'continua com a IA da empresa');
  await naUnidade(A);
  assert.notEqual((await ok('/api/bootstrap')).aiConfig.autoReply, false, 'a A não mudou');
  await naUnidade(B);
  await ok('/api/padroes/unidade/modo', { method: 'PUT', body: { grupo: 'ia', modo: 'propria' } });
  cfg = (await ok('/api/bootstrap')).aiConfig;
  assert.equal(cfg.provider, 'gemini', 'a credencial própria da B ficou guardada');
  assert.equal(cfg.autoReply, false);

  // Configurou antes de existir padrão: continua com a sua quando a empresa cria o padrão depois.
  const pixDe = async () => (await ok('/api/system/connections')).resumo.checkout.provedores.pix_manual?.chave?.mostra;
  await ok('/api/system/connections/checkout/pix_manual', { method: 'POST', body: { fields: { chave: 'pix-da-b@teste', nome: 'FILIAL SUL', cidade: 'CURITIBA' } } });
  await ok(`/api/system/connections/checkout/pix_manual?nivel=empresa&empresa=${E}`, { method: 'POST', body: { fields: { chave: 'pix-da-empresa@teste', nome: 'EMPRESA', cidade: 'SAO PAULO' } } });
  assert.equal(await pixDe(), 'pix-da-b@teste', 'a B não foi engolida pelo padrão novo');
  assert.equal((await ok('/api/padroes/unidade')).grupos.checkout.modo, 'propria');
  await naUnidade(A);
  assert.equal(await pixDe(), 'pix-da-empresa@teste', 'a A, sem Pix, herda o da empresa');
  assert.equal((await ok('/api/bootstrap')).pixConfig.key, 'pix-da-empresa@teste');

  // Trava: a empresa obriga todas a usarem o padrão da IA.
  await naUnidade(B);
  await ok(`/api/padroes/empresa/${E}/trava`, { method: 'PUT', body: { grupo: 'ia', travado: true } });
  assert.equal(await iaAtiva(), 'anthropic', 'travado: a B usa o padrão mesmo tendo a própria');
  const negado = await api('/api/padroes/unidade/modo', { method: 'PUT', body: { grupo: 'ia', modo: 'propria' } });
  assert.equal(negado.status, 403);
  assert.equal(negado.json.code, 'TRAVADO_PELA_EMPRESA');
  assert.equal((await ok('/api/padroes/unidade')).grupos.ia.travado, true);
  await ok(`/api/padroes/empresa/${E}/trava`, { method: 'PUT', body: { grupo: 'ia', travado: false } });
  assert.equal(await iaAtiva(), 'gemini', 'destravou: a B volta para a dela');
  assert.equal((await api(`/api/padroes/empresa/${E}/trava`, { method: 'PUT', body: { grupo: 'email', travado: true } })).status, 400, 'não trava sem padrão');
  assert.ok((await ok('/api/rede/padroes')).empresas.some((e) => e.id === E));

  // Quem é gestor de unidade (sem a empresa inteira) não mexe no padrão.
  const gestor = (await api('/api/rede/cargos')).json.cargos.find((c) => c.nome === 'Gestor de unidade');
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Gil', email: 'gil@pad.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: gestor.id }] } });
  const gil = novoCliente();
  await gil.entrar('gil@pad.local', 'SenhaForte123');
  assert.equal((await gil(`/api/padroes/empresa/${E}`)).status, 403);
  assert.equal((await gil(`/api/system/connections/ia/openai?nivel=empresa&empresa=${E}`, { method: 'POST', body: { fields: { chave: 'x', modelo: 'y' } } })).status, 403);
  assert.equal((await gil(`/api/padroes/empresa/${E}/trava`, { method: 'PUT', body: { grupo: 'ia', travado: true } })).status, 403);
  assert.equal((await ok('/api/rede/padroes', undefined, gil)).empresas.length, 0);
  assert.equal((await ok('/api/padroes/unidade', undefined, gil)).podeEmpresa, false);
  // Mas troca o modo da unidade dele.
  await ok('/api/padroes/unidade/modo', { method: 'PUT', body: { grupo: 'voz', modo: 'propria' } }, gil);

  // Ajustes da unidade (R5): o gestor muda endereço e meta da unidade dele, mas não o nome.
  let aj = await ok('/api/rede/unidade-atual/ajustes', undefined, gil);
  assert.equal(aj.unidade.id, A);
  assert.equal(aj.podeEditar, true);
  assert.equal(aj.podeRenomear, false);
  aj = await ok('/api/rede/unidade-atual/ajustes', { method: 'PATCH', body: { endereco: 'Rua das Flores, 100', cidade: 'Belo Horizonte', uf: 'mg', metaMes: 50000 } }, gil);
  assert.equal(aj.unidade.cidade, 'Belo Horizonte');
  assert.equal(aj.unidade.uf, 'MG');
  assert.equal(aj.unidade.metaMes, 50000);
  assert.equal((await gil('/api/rede/unidade-atual/ajustes', { method: 'PATCH', body: { nome: 'Outro nome' } })).status, 403, 'nome só o dono');
  assert.equal((await gil('/api/rede/unidade-atual/ajustes', { method: 'PATCH', body: { metaMes: -5 } })).status, 400);
  // Quem não gerencia a equipe vê a unidade, sem a meta, e não muda nada.
  const atend = (await api('/api/rede/cargos')).json.cargos.find((c) => c.nome === 'Atendente');
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Ada', email: 'ada@pad.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: atend.id }] } });
  const ada = novoCliente();
  await ada.entrar('ada@pad.local', 'SenhaForte123');
  const vistoPelaAda = await ok('/api/rede/unidade-atual/ajustes', undefined, ada);
  assert.equal(vistoPelaAda.podeEditar, false);
  assert.equal(vistoPelaAda.unidade.metaMes, null, 'a meta em R$ não vaza');
  assert.equal((await ada('/api/rede/unidade-atual/ajustes', { method: 'PATCH', body: { cidade: 'X' } })).status, 403);
  // Gestor não muda a unidade em que não está (a B): o pedido cai na unidade dele.
  assert.equal((await gil('/api/rede/unidade-atual', { method: 'POST', body: { unidadeId: B } })).status, 403);

  console.log('ok — padrões da empresa: herança, assistente, edição no nível da empresa e modo por unidade');
} finally {
  await stop();
}
