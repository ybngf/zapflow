// Transferir a demanda de um cliente para outra unidade da mesma empresa (V2, Fase 2).
//
// Decisão do Matheus: "se for mais perto do cliente pode transferir a demanda".
// - O ZapFlow sugere a unidade mais perto (pelo mapa), mas quem transfere escolhe qualquer uma da empresa.
// - A unidade de destino recebe o cliente com os dados, as notas internas e (se o ajuste deixar) a conversa.
//   Se ela já tem esse telefone, junta no cliente que já existe, sem duplicar.
// - Nada some na origem: o cliente fica lá marcado "transferido", com o histórico e os contratos/processos
//   que já existiam (eles são da operação de quem fez).
// - Motivo obrigatório; vira evento nas duas linhas do tempo e aviso na unidade de destino.
// - Pode ou não pode transferir é ajuste (transferencia.permitida), que a empresa pode travar.
import { db, uid, unidadeAtualId, naUnidade } from './db.mjs';
import { redeDb, ehDono } from './rede.mjs';
import { lerAjuste } from './ajustes.mjs';
import { registrarEvento, autorDaRequisicao } from './rastro.mjs';
import { localizar, pontoDaUnidade } from './mapa.mjs';
import { getValidStages } from './kanban.mjs';
import { criarAviso } from './avisos.mjs';

for (const sql of [
  'ALTER TABLE contacts ADD COLUMN transferido_para TEXT',
  'ALTER TABLE contacts ADD COLUMN transferido_para_nome TEXT',
  'ALTER TABLE contacts ADD COLUMN transferido_em TEXT',
  'ALTER TABLE contacts ADD COLUMN transferido_motivo TEXT',
  'ALTER TABLE contacts ADD COLUMN recebido_de TEXT',
  'ALTER TABLE contacts ADD COLUMN recebido_de_nome TEXT',
  'ALTER TABLE contacts ADD COLUMN recebido_em TEXT',
]) {
  try {
    db.exec(sql);
  } catch {}
}

const MAX_MENSAGENS = 500;
const COLUNAS = ['name', 'phone', 'stage', 'niche', 'deal_value', 'dossier_json', 'email', 'doc', 'city', 'notes', 'origin_source', 'origin_medium', 'origin_campaign', 'origin_content', 'origin_term', 'origin_gclid', 'origin_ref', 'origin_at', 'cep', 'geo_lat', 'geo_lng', 'geo_precisao', 'geo_chave', 'geo_cidade', 'geo_uf'];

const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });

function unidade(id) {
  return redeDb.prepare("SELECT u.*, e.nome empresa_nome FROM rede_unidades u JOIN rede_empresas e ON e.id = u.empresa_id WHERE u.id = ?").get(id) || null;
}

function distanciaKm(a, b) {
  const rad = (g) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

function lerCliente(id) {
  const c = db.prepare('SELECT * FROM contacts WHERE id = ?').get(String(id || ''));
  if (!c) throw erro(404, 'Cliente não encontrado.');
  return { ...c };
}

/** Para onde dá para mandar: unidades ativas da mesma empresa (o dono vê as de todas), da mais perto para a mais longe. */
export function opcoesDeTransferencia(clienteId, user) {
  const c = lerCliente(clienteId);
  const origem = unidade(unidadeAtualId());
  const dono = user ? ehDono(user) : true;
  const local = localizar(c);
  const unidades = redeDb
    .prepare("SELECT u.*, e.nome empresa_nome FROM rede_unidades u JOIN rede_empresas e ON e.id = u.empresa_id WHERE u.status = 'ativa' AND e.status = 'ativa' AND u.id != ?")
    .all(origem.id)
    .filter((u) => dono || u.empresa_id === origem.empresa_id)
    .map((u) => {
      const ponto = pontoDaUnidade(u);
      const km = local && ponto ? Math.round(distanciaKm(local, ponto)) : null;
      return { id: u.id, nome: u.nome, empresa: u.empresa_nome, mesmaEmpresa: u.empresa_id === origem.empresa_id, cidade: u.cidade, uf: u.uf, distanciaKm: km, dentroDoRaio: km !== null && km <= Number(u.raio_km || 0) };
    })
    .sort((a, b) => (a.distanciaKm ?? Infinity) - (b.distanciaKm ?? Infinity) || a.nome.localeCompare(b.nome));
  const kmOrigem = local ? (pontoDaUnidade(origem) ? Math.round(distanciaKm(local, pontoDaUnidade(origem))) : null) : null;
  const processosAbertos = db.prepare("SELECT COUNT(*) n FROM processos WHERE cliente_id = ? AND status NOT IN ('concluido','cancelado')").get(c.id).n;
  const contratosAtivos = db.prepare("SELECT COUNT(*) n FROM fin_contracts WHERE contact_id = ? AND kind = 'client' AND status = 'active'").get(c.id).n;
  return {
    permitido: lerAjuste('transferencia.permitida'),
    copiaConversa: lerAjuste('transferencia.copiar_conversa'),
    jaTransferido: c.transferido_para ? { unidade: c.transferido_para_nome, em: c.transferido_em, motivo: c.transferido_motivo } : null,
    cliente: { id: c.id, nome: c.name, cidade: local?.cidade || c.city || null, uf: local?.uf || null, precisao: local?.precisao || null },
    origem: { id: origem.id, nome: origem.nome, distanciaKm: kmOrigem },
    maisPerto: unidades.find((u) => u.distanciaKm !== null && (kmOrigem === null || u.distanciaKm < kmOrigem))?.id || null,
    unidades,
    pendencias: { processosAbertos: Number(processosAbertos), contratosAtivos: Number(contratosAtivos) },
  };
}

export function transferirCliente(clienteId, { unidadeId, motivo }, req) {
  if (!lerAjuste('transferencia.permitida')) throw erro(403, 'Esta unidade não transfere clientes (ajuste da empresa ou da unidade).');
  const texto = String(motivo || '').trim().slice(0, 500);
  if (!texto) throw erro(400, 'Diga o motivo da transferência (fica no histórico das duas unidades).');
  const c = lerCliente(clienteId);
  if (c.transferido_para) throw erro(409, `Este cliente já foi transferido para ${c.transferido_para_nome}.`);
  const origem = unidade(unidadeAtualId());
  const destino = unidade(String(unidadeId || ''));
  if (!destino || destino.status !== 'ativa') throw erro(404, 'Unidade de destino não encontrada.');
  if (destino.id === origem.id) throw erro(400, 'O cliente já está nesta unidade.');
  const dono = req?.authType !== 'session' || ehDono(req?.authUser);
  if (destino.empresa_id !== origem.empresa_id && !dono) throw erro(403, 'Só o dono transfere entre empresas diferentes.');

  const autor = autorDaRequisicao(req);
  const copiaConversa = lerAjuste('transferencia.copiar_conversa');
  const notas = db.prepare('SELECT autor_nome, corpo, created_at FROM notas_internas WHERE contact_id = ? ORDER BY created_at').all(c.id).map((n) => ({ ...n }));
  const mensagens = copiaConversa
    ? db
        .prepare('SELECT sender, agent_name, body, meta_json, created_at FROM messages WHERE contact_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(c.id, MAX_MENSAGENS)
        .map((m) => ({ ...m }))
        .reverse()
    : [];
  const t = new Date().toISOString();

  // 1) Destino: cria (ou junta) o cliente. Roda no banco da outra unidade.
  const recebido = naUnidade(destino.id, () => {
    const existente = db.prepare('SELECT id, name FROM contacts WHERE phone = ?').get(c.phone);
    const etapas = new Set(getValidStages('commercial').map((s) => s.id));
    let id = existente?.id;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!id) {
        id = uid('cnt');
        const dados = Object.fromEntries(COLUNAS.map((k) => [k, c[k] ?? null]));
        dados.stage = etapas.has(c.stage) ? c.stage : 'novo';
        const cols = [...COLUNAS, 'id', 'last_message_at', 'created_at', 'recebido_de', 'recebido_de_nome', 'recebido_em'];
        db.prepare(`INSERT INTO contacts (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(
          ...COLUNAS.map((k) => dados[k] ?? (['name', 'phone', 'stage', 'niche', 'dossier_json'].includes(k) ? '' : k === 'deal_value' ? 0 : null)),
          id,
          c.last_message_at || t,
          t,
          origem.id,
          origem.nome,
          t
        );
        const msg = db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        for (const m of mensagens) {
          let meta = {};
          try {
            meta = JSON.parse(m.meta_json || '{}');
          } catch {}
          delete meta.waId; // o id do WhatsApp é da conversa da outra unidade
          msg.run(uid('msg'), id, m.sender, m.agent_name, m.body, JSON.stringify({ ...meta, transferida: true, daUnidade: origem.nome }), m.created_at);
        }
      } else {
        db.prepare('UPDATE contacts SET recebido_de = ?, recebido_de_nome = ?, recebido_em = ? WHERE id = ?').run(origem.id, origem.nome, t, id);
      }
      const nota = db.prepare('INSERT INTO notas_internas (id, contact_id, autor_id, autor_nome, corpo, created_at) VALUES (?, ?, ?, ?, ?, ?)');
      nota.run(uid('nota'), id, autor.autorId, autor.autorNome || 'Sistema', `Recebido de ${origem.nome}. Motivo: ${texto}`, t);
      for (const n of notas) nota.run(uid('nota'), id, null, `${n.autor_nome || 'Equipe'} (${origem.nome})`, n.corpo, n.created_at);
      registrarEvento({ clienteId: id, entidade: { tipo: 'cliente', id }, tipo: 'cliente.recebido', resumo: `Recebido de ${origem.nome}${existente ? ' (já era cliente daqui: juntou no cadastro)' : ''}`, motivo: texto, autor });
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    criarAviso({ chave: `recebido:${id}:${t}`, tipo: 'transferencia', titulo: `Cliente recebido: ${c.name}`, texto: `Veio de ${origem.nome}. Motivo: ${texto}`, clienteId: id });
    return { id, juntou: Boolean(existente) };
  });

  // 2) Origem: marca, sem apagar nada.
  db.prepare('UPDATE contacts SET transferido_para = ?, transferido_para_nome = ?, transferido_em = ?, transferido_motivo = ?, updated_at = ? WHERE id = ?').run(destino.id, destino.nome, t, texto, t, c.id);
  registrarEvento({ clienteId: c.id, entidade: { tipo: 'cliente', id: c.id }, tipo: 'cliente.transferido', resumo: `Transferido para ${destino.nome}`, motivo: texto, autor });

  return { ok: true, destino: { id: destino.id, nome: destino.nome }, clienteNoDestino: recebido.id, juntou: recebido.juntou, mensagens: recebido.juntou ? 0 : mensagens.length, notas: notas.length };
}

export function registerTransferenciaRoutes(app) {
  const responder = (res, fn) => {
    try {
      res.json(fn());
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.message || 'Falha na transferência.' });
    }
  };
  app.get('/api/contacts/:id/transferir', (req, res) => responder(res, () => opcoesDeTransferencia(req.params.id, req.authType === 'session' ? req.authUser : null)));
  app.post('/api/contacts/:id/transferir', (req, res) => responder(res, () => transferirCliente(req.params.id, { unidadeId: req.body?.unidade_id, motivo: req.body?.motivo }, req)));
}
