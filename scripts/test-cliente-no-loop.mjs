/**
 * V2 Fase 3: cliente no loop. Aprovação de entregas (WhatsApp e link), rodadas e limite,
 * negociações com efeitos reais, nota e NPS, status para o cliente, página pública segura.
 *   node scripts/test-cliente-no-loop.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, base, novoCliente } = await startTestServer({ env: { APP_URL: 'https://zapflow.exemplo.com' } });
const ok = async (p, init) => {
  const r = await api(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  await ok('/api/settings/auto-reply', { method: 'POST', body: { enabled: false } });
  const info = (await api('/api/whatsapp/webhook-info')).json;
  let n = 0;
  const TEL = '5531955554444';
  async function clienteDiz(texto) {
    n += 1;
    const url = `${base}${info.path}${info.path.includes('?') ? '&' : '?'}token=${encodeURIComponent(info.token)}`;
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: TEL, profile: { name: 'Carla' } }], messages: [{ from: TEL, id: `wamid.loop${n}`, text: { body: texto } }] } }] }] }) });
    assert.equal(r.status, 200);
    await espera(150);
  }
  const msgs = async (id) => ok(`/api/contacts/${id}/messages`);
  const tokenDa = (texto) => texto.match(/\/c\/([A-Za-z0-9_-]{30,})/)?.[1];

  const cli = await ok('/api/contacts', { method: 'POST', body: { name: 'Carla Souza', phone: TEL } });
  const modelo = await ok('/api/processos/modelos', {
    method: 'POST',
    body: { nome: 'Identidade visual', dias_uteis: false, etapas: [{ nome: 'Conceito', duracao_dias: 5, entregaveis: [{ nome: 'Logo', obrigatorio: true }] }, { nome: 'Manual', duracao_dias: 5, entregaveis: [{ nome: 'Manual da marca', obrigatorio: true }] }] },
  });
  const proc = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, modelo_id: modelo.id, inicio: hoje, prometido: '2027-12-01' } });
  const logo = proc.etapas[0].entregaveis[0];

  // ── Pedir aprovação ───────────────────────────────────────────────────
  assert.equal((await api(`/api/processos/${proc.id}/entregaveis/${logo.id}/aprovacao`, { method: 'POST', body: { link: 'javascript:alert(1)' } })).status, 400, 'link perigoso');
  let r = await ok(`/api/processos/${proc.id}/entregaveis/${logo.id}/aprovacao`, { method: 'POST', body: { link: 'https://drive.exemplo.com/logo' } });
  assert.equal(r.processo.etapas[0].status, 'bloqueada', 'etapa espera o cliente');
  assert.equal(r.processo.etapas[0].bloqueio_tipo, 'cliente');
  assert.match(r.link, /^https:\/\/zapflow\.exemplo\.com\/c\//);
  let m = (await msgs(cli.id)).at(-1);
  assert.match(m.body, /“Logo” \(Identidade visual\) está pronto/);
  assert.match(m.body, /APROVO/);
  assert.equal((await api(`/api/processos/${proc.id}/entregaveis/${logo.id}/aprovacao`, { method: 'POST', body: {} })).status, 409, 'já está com o cliente');
  assert.equal((await api(`/api/processos/${proc.id}/etapas/${proc.etapas[0].id}/acao`, { method: 'POST', body: { acao: 'concluir' } })).status, 409);
  assert.equal((await api(`/api/processos/${proc.id}/entregaveis/${logo.id}`, { method: 'POST', body: { entregue: false } })).status >= 400, true, 'não reabre com o cliente');

  // AJUSTE pelo WhatsApp (rodada 1 de 2).
  await clienteDiz('Ajuste: quero o azul mais escuro');
  let p = await ok(`/api/processos/${proc.id}`);
  let x = p.etapas[0].entregaveis[0];
  assert.equal(x.aprovacao, 'ajuste');
  assert.equal(x.status, 'pendente', 'volta para a equipe');
  assert.equal(x.rodadas, 1);
  assert.equal(p.etapas[0].status, 'andamento', 'destravou');
  m = (await msgs(cli.id)).at(-1);
  assert.match(m.body, /Anotado! A equipe vai ajustar "Logo"/);
  let tl = (await ok(`/api/contacts/${cli.id}/linha-do-tempo?limite=100`)).itens;
  assert.ok(tl.some((e) => e.tipo === 'entregavel.ajuste' && e.motivo === 'quero o azul mais escuro'));

  // Rodada 2 pelo link: GET não decide; POST decide uma vez.
  r = await ok(`/api/processos/${proc.id}/entregaveis/${logo.id}/aprovacao`, { method: 'POST', body: {} });
  const tk = tokenDa((await msgs(cli.id)).at(-1).body);
  assert.ok(tk, 'mensagem tem o link');
  let g = await fetch(`${base}/c/${tk}`);
  assert.equal(g.status, 200);
  let html = await g.text();
  assert.match(html, /Logo/);
  assert.match(html, /Aprovar/);
  assert.equal((await ok(`/api/processos/${proc.id}`)).etapas[0].entregaveis[0].aprovacao, 'aguardando', 'abrir o link não decide');
  assert.equal((await fetch(`${base}/c/naoexiste-naoexiste-naoexiste-123`)).status, 404);
  const post = (token, corpo) => fetch(`${base}/c/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: base }, body: new URLSearchParams(corpo).toString() });
  html = await (await post(tk, { decisao: 'ajuste', comentario: '' })).text();
  assert.match(html, /Conte o que você quer mudar/);
  html = await (await post(tk, { decisao: 'ajuste', comentario: 'fonte maior <script>alert(1)</script>' })).text();
  assert.match(html, /ajuste pedido/);
  assert.ok(!html.includes('<script>alert'), 'nada do cliente vira HTML');
  html = await (await post(tk, { decisao: 'aprovado' })).text();
  assert.match(html, /ajuste pedido/, 'segunda decisão não muda nada');
  x = (await ok(`/api/processos/${proc.id}`)).etapas[0].entregaveis[0];
  assert.equal(x.rodadas, 2);

  // Rodada 3 passa do limite (2): negociação de mudança de escopo em rascunho + aviso.
  await ok(`/api/processos/${proc.id}/entregaveis/${logo.id}/aprovacao`, { method: 'POST', body: {} });
  await clienteDiz('ajuste, troca o símbolo');
  let negs = (await ok(`/api/negociacoes?cliente=${cli.id}`)).negociacoes;
  assert.equal(negs.length, 1);
  assert.equal(negs[0].status, 'rascunho');
  assert.equal(negs[0].origem, 'ajuste_excedente');
  assert.match(negs[0].titulo, /rodada 3/);
  assert.ok((await ok('/api/avisos')).avisos.some((a) => a.tipo === 'ajuste' && /negociação NG-\d+ em rascunho/.test(a.texto)));

  // Agora aprova: etapa conclui sozinha e a nota é pedida.
  await ok(`/api/processos/${proc.id}/entregaveis/${logo.id}/aprovacao`, { method: 'POST', body: {} });
  await clienteDiz('Aprovado!');
  p = await ok(`/api/processos/${proc.id}`);
  assert.equal(p.etapas[0].entregaveis[0].aprovacao, 'aprovado');
  assert.equal(p.etapas[0].status, 'concluida', 'aprovou tudo: etapa concluída');
  await espera(200);
  m = (await msgs(cli.id)).at(-1);
  assert.match(m.body, /De 0 a 10, quanto você ficou satisfeito/);
  await clienteDiz('9 adorei o resultado');
  let av = await ok(`/api/contacts/${cli.id}/avaliacoes`);
  assert.equal(av.avaliacoes[0].nota, 9);
  assert.equal(av.avaliacoes[0].comentario, 'adorei o resultado');
  assert.equal(av.mediaEntregas, 9);
  await clienteDiz('10');
  assert.equal((await ok(`/api/contacts/${cli.id}/avaliacoes`)).avaliacoes.filter((a) => a.nota !== null).length, 1, 'número solto sem pergunta aberta não vira nota');

  // A equipe registra pelo cliente (aprovou por telefone), com canal.
  const manual = p.etapas[1].entregaveis[0];
  const pedido = await ok(`/api/processos/${proc.id}/entregaveis/${manual.id}/aprovacao`, { method: 'POST', body: {} });
  assert.equal((await api(`/api/processos/${proc.id}/validacoes/${pedido.validacao.id}/decidir`, { method: 'POST', body: { decisao: 'ajuste' } })).status, 400, 'ajuste da equipe pede o que mudar');
  await ok(`/api/processos/${proc.id}/validacoes/${pedido.validacao.id}/decidir`, { method: 'POST', body: { decisao: 'aprovado', quem: 'por telefone' } });
  p = await ok(`/api/processos/${proc.id}`);
  assert.equal(p.status, 'concluido', 'tudo aprovado: processo concluído');
  await espera(250);
  assert.ok((await ok(`/api/contacts/${cli.id}/avaliacoes`)).avaliacoes.some((a) => a.tipo === 'nps'), 'NPS pedido ao concluir');

  // ── Negociações ───────────────────────────────────────────────────────
  const proc2 = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, modelo_id: modelo.id, inicio: hoje, prometido: '2027-06-01' } });
  assert.equal((await api('/api/negociacoes', { method: 'POST', body: { cliente_id: cli.id, titulo: 'Nada' } })).status, 400, 'precisa mudar algo');
  assert.equal((await api('/api/negociacoes', { method: 'POST', body: { cliente_id: cli.id, titulo: 'X', dias_extra: 3 } })).status, 400, 'prazo pede processo');
  const extra = await ok('/api/negociacoes', {
    method: 'POST',
    body: { cliente_id: cli.id, processo_id: proc2.id, tipo: 'servico_extra', titulo: 'Papelaria', descricao: 'Cartão e timbrado', valor_cents: 90000, vencimento: '2027-02-10', nova_etapa: { nome: 'Papelaria', dias: 4 }, novo_prometido: '2027-06-10' },
  });
  assert.equal(extra.status, 'rascunho');
  const env = await ok(`/api/negociacoes/${extra.id}/enviar`, { method: 'POST', body: {} });
  m = (await msgs(cli.id)).at(-1);
  assert.match(m.body, /Papelaria/);
  assert.match(m.body, /R\$\s?900,00 a mais/);
  assert.match(m.body, /ACEITO/);
  assert.ok(env.link);
  assert.equal((await api(`/api/negociacoes/${extra.id}`, { method: 'PUT', body: { titulo: 'Y' } })).status, 409, 'enviada não muda');
  await clienteDiz('não entendi');
  assert.equal((await ok(`/api/negociacoes/${extra.id}`)).status, 'enviada', '"não entendi" não recusa');
  await clienteDiz('Aceito');
  const aceita = await ok(`/api/negociacoes/${extra.id}`);
  assert.equal(aceita.status, 'aceita');
  assert.equal(aceita.canalDecisao, 'whatsapp');
  p = await ok(`/api/processos/${proc2.id}`);
  assert.ok(p.etapas.some((e) => e.nome === 'Papelaria'), 'etapa nova no cronograma');
  assert.equal(p.resumo.prometido, '2027-06-10', 'nova data prometida');
  const fin = await ok('/api/finance/v3/entries?type=income');
  const lista = Array.isArray(fin) ? fin : fin.entries || fin.items || fin.rows || [];
  const parcela = lista.find((e) => e.origin_ref_id === extra.id);
  assert.ok(parcela, 'parcela do aditivo no Financeiro');
  assert.equal(parcela.amount_cents, 90000);
  assert.equal(parcela.due_date, '2027-02-10');
  assert.equal(parcela.contact_id, cli.id);
  assert.match((await msgs(cli.id)).at(-1).body, /Registramos o aceite/);

  // Recusa pelo link, com motivo.
  const prazo = await ok('/api/negociacoes', { method: 'POST', body: { cliente_id: cli.id, processo_id: proc2.id, tipo: 'prazo', titulo: 'Mais 5 dias', dias_extra: 5 } });
  await ok(`/api/negociacoes/${prazo.id}/enviar`, { method: 'POST', body: {} });
  const tk2 = tokenDa((await msgs(cli.id)).at(-1).body);
  html = await (await fetch(`${base}/c/${tk2}`)).text();
  assert.match(html, /Mais 5 dias/);
  html = await (await post(tk2, { decisao: 'recusada', motivo: 'Preciso no prazo' })).text();
  assert.match(html, /Recusada/);
  const recusada = await ok(`/api/negociacoes/${prazo.id}`);
  assert.equal(recusada.status, 'recusada');
  assert.equal(recusada.motivoRecusa, 'Preciso no prazo');

  // Desconto sem parcela que comporte → 409 e nada muda.
  const desc = await ok('/api/negociacoes', { method: 'POST', body: { cliente_id: cli.id, tipo: 'desconto', titulo: 'Desconto grande', valor_cents: -9999999 } });
  assert.equal((await api(`/api/negociacoes/${desc.id}/decidir`, { method: 'POST', body: { decisao: 'aceita' } })).status, 409);
  assert.equal((await ok(`/api/negociacoes/${desc.id}`)).status, 'rascunho', 'transação desfeita');
  const desc2 = await ok('/api/negociacoes', { method: 'POST', body: { cliente_id: cli.id, tipo: 'desconto', titulo: 'Desconto', valor_cents: -10000 } });
  const d2 = await ok(`/api/negociacoes/${desc2.id}/decidir`, { method: 'POST', body: { decisao: 'aceita', quem: 'combinado na reunião' } });
  assert.ok(d2.efeitos.some((e) => e.tipo === 'desconto'));

  // ── Status para o cliente ─────────────────────────────────────────────
  const st = await ok(`/api/processos/${proc2.id}/status-cliente`);
  assert.match(st.texto, /Como está “Identidade visual”/);
  assert.match(st.texto, /Entrega/);
  await ok(`/api/processos/${proc2.id}/status-cliente`, { method: 'POST', body: { texto: 'Status editado pela equipe' } });
  assert.equal((await msgs(cli.id)).at(-1).body, 'Status editado pela equipe');

  // ── Permissões ────────────────────────────────────────────────────────
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Fin', email: 'fin@t.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: cargos.find((c) => c.nome === 'Financeiro').id }] } });
  const finC = novoCliente();
  await finC.entrar('fin@t.local', 'SenhaForte123');
  assert.equal((await finC(`/api/processos/${proc2.id}/status-cliente`, { method: 'POST', body: {} })).status, 403, 'Financeiro não fala pelo processo');
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'At', email: 'at@t.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: cargos.find((c) => c.nome === 'Atendente').id }] } });
  const atC = novoCliente();
  await atC.entrar('at@t.local', 'SenhaForte123');
  const atNeg = await atC('/api/negociacoes', { method: 'POST', body: { cliente_id: cli.id, tipo: 'desconto', titulo: 'Z', valor_cents: -100 } });
  assert.equal(atNeg.status, 403, 'Atendente não cria negociação (mexe em dinheiro)');

  console.log('✅ Cliente no loop: aprovação por WhatsApp e link (rodadas, limite → negociação), nota e NPS, negociações com efeitos e transação, status, página pública segura, permissões.');
} finally {
  stop();
}
