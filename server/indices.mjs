// Índices para base grande. Sem eles, abrir uma conversa varria todas as mensagens da unidade
// (com 200 mil mensagens, a cada 4 s, para cada pessoa com Conversas aberta), e a ficha do
// cliente varria propostas, pedidos, reuniões e lançamentos inteiros.
import { db, aoAbrirUnidade } from './db.mjs';

aoAbrirUnidade(() => {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_messages_contato ON messages (contact_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_messages_data ON messages (created_at);
    CREATE INDEX IF NOT EXISTS idx_contacts_ordem ON contacts (sort_order);
    CREATE INDEX IF NOT EXISTS idx_contacts_atendente ON contacts (atendente_id);
    CREATE INDEX IF NOT EXISTS idx_proposals_contato ON proposals (contact_id);
    CREATE INDEX IF NOT EXISTS idx_orders_contato ON orders (contact_id);
    CREATE INDEX IF NOT EXISTS idx_meetings_contato ON meetings (contact_id);
    CREATE INDEX IF NOT EXISTS idx_meetings_data ON meetings (scheduled_at);
    CREATE INDEX IF NOT EXISTS idx_fin_entries_contato ON fin_entries (contact_id);
  `);
});
