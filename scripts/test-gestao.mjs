/**
 * V2 Fase 6: Central de gestão + IA. Visões com a origem de cada número (atrasado, esperando o
 * cliente, gargalo), corte por cargo, escopo de várias unidades, "perguntar" por regras e pela IA,
 * resumo do processo, a IA montando modelos (sugere; a pessoa cria) e as ferramentas MCP novas.
 * A IA aqui é a falsa de teste (ZAPFLOW_IA_FALSA=1, só vale com NODE_ENV=test).
 *   node scripts/test-gestao.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const diasDe = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// ── 1) Sem IA: regras ──
{
  const { api, base, stop, novoCliente } = await startTestServer();
  const ok = async (p, init, c = api) => {
    const r = await c(p, init);
    assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
    return r.json;
  };
  try {
    const modelo = await ok('/api/processos/modelos', { method: 'POST', body: { nome: 'Obra', dias_uteis: false, etapas: [{ nome: 'Demolição', duracao_dias: 2 }, { nome: 'Acabamento', duracao_dias: 3 }] } });
    const ana = await ok('/api/contacts', { method: 'POST', body: { name: 'Ana Souza', phone: '5531911112222' } });
    const beto = await ok('/api/contacts', { method: 'POST', body: { name: 'Beto Lima', phone: '5531933334444' } });
    // Atrasado: começou há 20 dias; a Demolição era para 18 dias atrás.
    const pa = await ok('/api/processos', { method: 'POST', body: { cliente_id: ana.id, modelo_id: modelo.id, inicio: diasDe(hoje, -20) } });
    // Esperando o cliente: travado por "cliente".
    const pb = await ok('/api/processos', { method: 'POST', body: { cliente_id: beto.id, modelo_id: modelo.id } });
    const pbEt = (await ok(`/api/processos/${pb.id}`)).etapas[0];
    await ok(`/api/processos/${pb.id}/etapas/${pbEt.id}/acao`, { method: 'POST', body: { acao: 'bloquear', tipo: 'cliente', motivo: 'Mandar a planta aprovada' } });

    let g = await ok('/api/gestao');
    assert.equal(g.escopo, 'unidade');
    assert.equal(g.operacional.numeros.ativos, 2);
    assert.equal(g.operacional.numeros.atrasados, 1);
    assert.equal(g.operacional.listas.atrasados[0].ir.id, pa.id, 'o número abre a origem');
    assert.match(g.operacional.listas.atrasados[0].texto, /Demolição: 18 dia/);
    assert.equal(g.operacional.numeros.esperandoCliente, 1);
    assert.match(g.operacional.listas.esperandoCliente[0].texto, /Mandar a planta/);
    const garg = g.operacional.gargalos.find((x) => x.etapa === 'Demolição');
    assert.ok(garg && garg.modelo === 'Obra' && garg.atrasos === 1 && garg.travas === 1, 'gargalo: Obra › Demolição');
    assert.ok(g.financeira && g.contratual && g.carteira && g.qualidade && g.equipes, 'dono vê todas as visões');
    assert.equal(g.executiva.processosAtivos, 2);
    assert.ok(g.equipes.pessoas.some((p) => p.atrasadas >= 1));

    // Escopo de todas as unidades.
    const rede = await ok('/api/gestao?escopo=rede');
    assert.ok(rede.unidades.length >= 1);
    assert.ok(rede.operacional.listas.atrasados.every((i) => i.unidadeId), 'na rede, cada item diz a unidade');

    // Perguntar sem IA: responde por regras, com o link da origem.
    const resp = await ok('/api/gestao/perguntar', { method: 'POST', body: { pergunta: 'O que está travando?' } });
    assert.equal(resp.fonte, 'regras');
    assert.ok(resp.resposta.includes(`[[processo:${pb.id}`), 'cita o processo travado');
    assert.match(resp.aviso, /Sem IA configurada/);
    const resp2 = await ok('/api/gestao/perguntar', { method: 'POST', body: { pergunta: 'quem está atrasado?' } });
    assert.ok(resp2.resposta.includes(`[[processo:${pa.id}`));
    assert.equal((await api('/api/gestao/perguntar', { method: 'POST', body: { pergunta: '  ' } })).status, 400);

    // Resumo do processo (regras): próximo passo é cobrar o cliente.
    const rs = await ok(`/api/processos/${pb.id}/resumo-ia`, { method: 'POST' });
    assert.equal(rs.fonte, 'regras');
    assert.match(rs.resumo, /Próximo passo: cobrar o cliente/);
    const rsA = await ok(`/api/processos/${pa.id}/resumo-ia`, { method: 'POST' });
    assert.match(rsA.resumo, /Atrasada: Demolição/);

    // IA monta modelos sem IA configurada: explica.
    const semIa = await api('/api/construtor/ia-modelos', { method: 'POST', body: { descricao: 'Instalamos ar-condicionado em casas e escritórios.' } });
    assert.equal(semIa.status, 409);
    assert.match(semIa.json.error, /Sem IA configurada/);

    // ── Cargo: Vendedor vê operação mas não dinheiro nem contratos completos ──
    const unidade = (await api('/api/rede')).json.unidadeAtual.id;
    const cargos = (await api('/api/rede/cargos')).json.cargos;
    await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Vera', email: 'vera@t.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: cargos.find((c) => c.nome === 'Vendedor').id }] } });
    const vera = novoCliente();
    await vera.entrar('vera@t.local', 'SenhaForte123');
    const gv = await ok('/api/gestao', undefined, vera);
    assert.ok(gv.operacional, 'vendedor vê a operação');
    assert.equal(gv.financeira, undefined, 'vendedor não vê dinheiro');
    assert.equal(gv.executiva.contratadoCents, undefined, 'nem no resumo');
    assert.equal(gv.executiva.margemPct, undefined);
    const pv = await ok('/api/gestao/perguntar', { method: 'POST', body: { pergunta: 'qual a margem?' } }, vera);
    assert.doesNotMatch(pv.resposta, /contratado/, 'pergunta não vaza o que o cargo não vê');
    assert.equal((await vera(`/api/processos/${pa.id}/resumo-ia`, { method: 'POST' })).status, 200);

    // ── MCP ──
    const info = await ok('/api/mcp/info');
    const mcp = async (method, params) => {
      const r = await fetch(`${base}/mcp${new URL(info.endpoint).search}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${info.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      return r.json();
    };
    const lista = await mcp('tools/list', {});
    for (const n of ['zapflow_central', 'listar_atrasados', 'esperando_cliente', 'mudar_prazo', 'concluir_etapa', 'criar_modelo_processo', 'criar_compra_do_processo']) assert.ok(lista.result.tools.some((t) => t.name === n), `MCP tem ${n}`);
    const atr = JSON.parse((await mcp('tools/call', { name: 'listar_atrasados', arguments: {} })).result.content[0].text);
    assert.equal(atr.atrasados[0].ir.id, pa.id);
    const paEt = (await ok(`/api/processos/${pa.id}`)).etapas[0];
    const semMotivo = await mcp('tools/call', { name: 'mudar_prazo', arguments: { processo_id: pa.id, etapa_id: paEt.id, data: diasDe(hoje, 2) } });
    assert.match(semMotivo.error.message, /motivo/);
    const mud = await mcp('tools/call', { name: 'mudar_prazo', arguments: { processo_id: pa.id, etapa_id: paEt.id, data: diasDe(hoje, 2), motivo: 'Chuva atrasou' } });
    assert.ok(mud.result, JSON.stringify(mud.error));
    g = await ok('/api/gestao');
    assert.ok(!g.operacional.listas.atrasados.some((i) => i.ir.id === pa.id && /Demolição/.test(i.texto)), 'nova data tirou a Demolição do atraso');
    const evs = (await ok(`/api/processos/${pa.id}`)).eventos;
    assert.ok(evs.some((e) => e.autor?.nome === 'MCP' && /Chuva/.test(e.motivo || e.resumo)), 'rastro diz que foi o MCP');
    const cm = JSON.parse((await mcp('tools/call', { name: 'criar_modelo_processo', arguments: { nome: 'Manutenção', etapas: [{ nome: 'Visita', duracao_dias: 1 }], pos_venda: [{ tipo: 'revisao', titulo: 'Revisar', dias: 90 }] } })).result.content[0].text);
    assert.equal(cm.nome, 'Manutenção');
    assert.equal(cm.posVenda[0].dias, 90);
    const fim = JSON.parse((await mcp('tools/call', { name: 'concluir_etapa', arguments: { processo_id: pb.id, etapa_id: pbEt.id } })).result?.content[0].text || '{}');
    void fim;
    // Campos e regras pelo MCP.
    const tool = async (name, args) => {
      const r = await mcp('tools/call', { name, arguments: args });
      assert.ok(!r.error && !r.result?.isError, `${name}: ${JSON.stringify(r)}`);
      return JSON.parse(r.result.content[0].text);
    };
    const campo = await tool('criar_campo', { entidade: 'processo', nome: 'Metragem', tipo: 'numero' });
    assert.equal(campo.nome || campo.campo?.nome, 'Metragem');
    const campoId = campo.id || campo.campo?.id;
    assert.ok((await tool('listar_campos', { entidade: 'processo' })).campos.some((c) => c.id === campoId));
    const vals = await tool('preencher_campos', { entidade: 'processo', id: pa.id, valores: { [campoId]: 120 } });
    assert.ok(JSON.stringify(vals).includes('120'));
    const regra = await tool('criar_regra', { nome: 'Avisar ao concluir', gatilho: { tipo: 'processo.concluido' }, acoes: [{ tipo: 'avisar', para: 'responsavel', texto: 'Terminou {processo}' }] });
    assert.equal(regra.nome, 'Avisar ao concluir');
    assert.ok((await tool('listar_regras', {})).regras.some((r) => r.id === regra.id));
    const ruim = await mcp('tools/call', { name: 'criar_regra', arguments: { nome: 'x', gatilho: { tipo: 'nao_existe' }, acoes: [] } });
    assert.ok(ruim.error || ruim.result?.isError, 'regra inválida é recusada');
    const dep = await tool('criar_dependencia', { processo_id: pa.id, etapa_id: (await ok(`/api/processos/${pa.id}`)).etapas.at(-1).id, depende_processo_id: pb.id });
    assert.equal(dep.espera.length, 1);
    console.log('  regras: visões, origem, gargalo, cargo, perguntar, resumo, MCP ok');
  } finally {
    stop();
  }
}

// ── 2) Com a IA falsa de teste ──
{
  const { api, stop } = await startTestServer({ env: { ZAPFLOW_IA_FALSA: '1' } });
  const ok = async (p, init) => {
    const r = await api(p, init);
    assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
    return r.json;
  };
  try {
    assert.equal((await api('/api/construtor/ia-modelos', { method: 'POST', body: { descricao: 'curto' } })).status, 400);
    const sug = await ok('/api/construtor/ia-modelos', { method: 'POST', body: { descricao: 'Instalamos ar-condicionado em casas e escritórios, da visita ao teste.' } });
    assert.equal(sug.modelos[0].nome, 'Instalação de ar-condicionado');
    assert.equal(sug.modelos[0].etapas.length, 4);
    assert.equal(sug.modelos[0].etapas[0].entregaveis[0].nome, 'Fotos do local');
    assert.equal((await ok('/api/processos/modelos')).modelos.length, 0, 'a IA só sugere: nada foi criado');

    const cli = await ok('/api/contacts', { method: 'POST', body: { name: 'Caio', phone: '5531955556666' } });
    const m = await ok('/api/processos/modelos', { method: 'POST', body: sug.modelos[0] });
    const p = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, modelo_id: m.id } });
    const et = (await ok(`/api/processos/${p.id}`)).etapas[0];
    await ok(`/api/processos/${p.id}/etapas/${et.id}/acao`, { method: 'POST', body: { acao: 'bloquear', tipo: 'fornecedor', motivo: 'Peça em falta' } });
    const r = await ok('/api/gestao/perguntar', { method: 'POST', body: { pergunta: 'o que está travando?' } });
    assert.equal(r.fonte, 'ia');
    assert.ok(r.resposta.includes(`[[processo:${p.id}`), 'a IA recebeu as origens e citou');
    const rs = await ok(`/api/processos/${p.id}/resumo-ia`, { method: 'POST' });
    assert.equal(rs.fonte, 'ia');
    console.log('  IA: monta modelos (só sugere), pergunta com origem, resumo ok');
  } finally {
    stop();
  }
}
console.log('✅ Gestão: Central com origem e gargalos, corte por cargo, rede, perguntar (regras e IA), resumo do processo, IA monta modelos, MCP da V2.');
