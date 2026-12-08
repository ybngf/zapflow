// Nota interna: recado da equipe dentro da conversa de um cliente.
//
// - Fica numa tabela própria, longe de `messages`. Assim nunca entra no
//   histórico que a IA lê, nunca sai pelo WhatsApp e não conta como mensagem.
// - Aparece no meio da conversa, na hora em que foi escrita, só para a equipe.
// - Quem pode abrir a conversa pode ler e escrever notas (o porteiro do
//   multiatendimento, em atendimento.mjs, vale para estas rotas também).
// - Apagar: quem escreveu ou quem vê todas as conversas.
import { db, uid } from './db.mjs';
import { veTodasAsConversas } from './atendimento.mjs';

const MAX_NOTA = 4000;

db.exec(`
  CREATE TABLE IF NOT EXISTS notas_internas (
    id TEXT PRIMARY KEY,
    contact_id TEXT NOT NULL,
    autor_id TEXT,
    autor_nome TEXT NOT NULL DEFAULT '',
    corpo TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_notas_internas_contato ON notas_internas (contact_id, created_at);
`);

/** Notas de uma conversa no mesmo formato das mensagens (sender 'note'), para a tela juntar na linha do tempo. */
export function notasComoMensagens(contactId) {
  return db
    .prepare('SELECT * FROM notas_internas WHERE contact_id = ? ORDER BY created_at ASC')
    .all(contactId)
    .map((n) => ({
      id: n.id,
      contact_id: n.contact_id,
      sender: 'note',
      agent_name: n.autor_nome,
      body: n.corpo,
      meta: { autorId: n.autor_id },
      created_at: n.created_at,
    }));
}

export function registerNotasInternasRoutes(app) {
  app.post('/api/contacts/:id/notas', (req, res) => {
    if (req.authType !== 'session' || !req.authUser) return res.status(403).json({ error: 'Só a equipe, logada, escreve nota interna.' });
    const contato = db.prepare('SELECT id FROM contacts WHERE id = ?').get(req.params.id);
    if (!contato) return res.status(404).json({ error: 'Contato não encontrado' });
    const corpo = String(req.body?.texto || '').trim();
    if (!corpo) return res.status(400).json({ error: 'A nota está vazia.' });
    if (corpo.length > MAX_NOTA) return res.status(400).json({ error: `A nota passa de ${MAX_NOTA} caracteres.` });
    const nota = { id: uid('nota'), created_at: new Date().toISOString() };
    db.prepare('INSERT INTO notas_internas (id, contact_id, autor_id, autor_nome, corpo, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      nota.id,
      contato.id,
      req.authUser.id,
      req.authUser.name || '',
      corpo,
      nota.created_at
    );
    res.status(201).json({ ok: true, id: nota.id });
  });

  app.delete('/api/contacts/:id/notas/:notaId', (req, res) => {
    if (req.authType !== 'session' || !req.authUser) return res.status(403).json({ error: 'Só a equipe, logada, mexe em nota interna.' });
    const nota = db.prepare('SELECT * FROM notas_internas WHERE id = ? AND contact_id = ?').get(req.params.notaId, req.params.id);
    if (!nota) return res.status(404).json({ error: 'Nota não encontrada.' });
    if (nota.autor_id !== req.authUser.id && !veTodasAsConversas(req)) {
      return res.status(403).json({ error: 'Só quem escreveu apaga esta nota.' });
    }
    db.prepare('DELETE FROM notas_internas WHERE id = ?').run(nota.id);
    res.json({ ok: true });
  });
}
