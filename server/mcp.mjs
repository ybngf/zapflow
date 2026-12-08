import crypto from 'node:crypto';
import { db, getSetting, uid } from './db.mjs';
import { generateProposalForContact } from './ai.mjs';
import { queryDataJudProcess, auditLeadWebsite } from './packs.mjs';
import { sendWhatsAppText } from './baileys.mjs';
import { moveKanbanCard } from './kanban.mjs';
import { createMeeting, getAvailability } from './google-calendar.mjs';
import { checkProductAvailability, listCatalogProducts } from './catalog-v3.mjs';
import { executarFerramentaV2, FERRAMENTAS_V2 } from './mcp-v2.mjs';

export const MCP_TOOLS = [
  {
    name: 'list_contacts',
    description: 'Lista contatos e leads do CRM com estágio no funil e valor do negócio.',
    inputSchema: { type: 'object', properties: { stage: { type: 'string' } } },
  },
  {
    name: 'get_contact_dossier',
    description: 'Lê o dossiê vivo completo e as últimas mensagens de um contato.',
    inputSchema: { type: 'object', properties: { contact_id: { type: 'string' } }, required: ['contact_id'] },
  },
  {
    name: 'send_whatsapp_message',
    description: 'Envia uma mensagem no WhatsApp (via Baileys se conectado) e registra na Inbox.',
    inputSchema: {
      type: 'object',
      properties: { contact_id: { type: 'string' }, text: { type: 'string' } },
      required: ['contact_id', 'text'],
    },
  },
  {
    name: 'move_pipeline_stage',
    description: 'Move um contato no funil Kanban (novo, qualificacao, proposta, reuniao, fechado).',
    inputSchema: {
      type: 'object',
      properties: { contact_id: { type: 'string' }, stage: { type: 'string' } },
      required: ['contact_id', 'stage'],
    },
  },
  {
    name: 'list_products',
    description: 'Lista produtos, serviços, preços e estoque vivo cadastrados no CRM.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'create_proposal',
    description: 'Gera uma proposta comercial personalizada para o contato com base no dossiê e catálogo.',
    inputSchema: {
      type: 'object',
      properties: { contact_id: { type: 'string' }, product_id: { type: 'string' } },
      required: ['contact_id'],
    },
  },
  {
    name: 'check_calendar_availability',
    description: 'Consulta disponibilidade de horários na Agenda e Google Calendar (dentro das permissões de agentes).',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD' },
        duration_minutes: { type: 'number' },
      },
      required: ['date'],
    },
  },
  {
    name: 'schedule_meeting',
    description: 'Agenda uma reunião na Agenda e gera link real do Google Meet no Google Calendar conectado (respeita permissões de agentes).',
    inputSchema: {
      type: 'object',
      properties: {
        contact_id: { type: 'string' },
        title: { type: 'string' },
        scheduled_at: { type: 'string' },
        duration_minutes: { type: 'number' },
        meet_url: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['contact_id', 'title', 'scheduled_at'],
    },
  },
  {
    name: 'query_datajud_process',
    description: 'Consulta processo real na API Pública DataJud (CNJ) e traduz movimentações.',
    inputSchema: { type: 'object', properties: { cnj_number: { type: 'string' } }, required: ['cnj_number'] },
  },
  {
    name: 'audit_lead_website',
    description: 'Faz auditoria técnica rápida do site de um lead para abordagem comercial.',
    inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  ...FERRAMENTAS_V2,
];

export async function handleMcpRequest(req, res) {
  const token = String(getSetting('mcp_token', '') || '');
  const auth = String(req.headers.authorization || '');
  // Só pelo header: token na URL (?token=) fica gravado em log de proxy e no histórico.
  const provided = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const valid =
    token && Buffer.byteLength(provided) === Buffer.byteLength(token) && crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(token));

  if (!valid) {
    return res.status(401).json({
      jsonrpc: '2.0',
      id: req.body?.id ?? null,
      error: { code: -32001, message: 'Token MCP inválido. Copie o token na aba Conexões -> MCP.' },
    });
  }

  const { id = null, method, params = {} } = req.body || {};

  if (method === 'initialize') {
    return res.json({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'zapflow-os-crm', version: '1.0.0' },
      },
    });
  }

  if (method === 'tools/list') {
    return res.json({ jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } });
  }

  if (method === 'tools/call') {
    const toolName = params.name;
    const args = params.arguments || {};
    try {
      let result;
      if (toolName === 'list_contacts') {
        result = args.stage
          ? db.prepare('SELECT * FROM contacts WHERE stage = ? ORDER BY last_message_at DESC').all(args.stage)
          : db.prepare('SELECT * FROM contacts ORDER BY last_message_at DESC').all();
      } else if (toolName === 'get_contact_dossier') {
        const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(args.contact_id);
        const messages = db.prepare('SELECT * FROM messages WHERE contact_id = ? ORDER BY created_at ASC').all(args.contact_id);
        result = { contact, dossier: contact ? JSON.parse(contact.dossier_json || '{}') : null, messages };
      } else if (toolName === 'send_whatsapp_message') {
        const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(args.contact_id);
        if (!contact) throw new Error('Contato não encontrado');
        const wa = await sendWhatsAppText(contact.phone, args.text);
        const now = new Date().toISOString();
        db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
          uid('msg'), contact.id, 'ai', 'Bot Externo (MCP)', args.text, JSON.stringify(wa), now
        );
        db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
        result = { ok: true, ...wa };
      } else if (toolName === 'move_pipeline_stage') {
        result = moveKanbanCard({
          board: 'commercial',
          entityId: args.contact_id,
          toStage: args.stage,
          actor: 'mcp',
        });
      } else if (toolName === 'list_products') {
        result = listCatalogProducts({ search: args.q || '', type: args.type || null, category: args.category || null });
      } else if (toolName === 'check_product_availability') {
        result = checkProductAvailability({ productId: args.product_id || null, query: args.query || '', quantity: Number(args.quantity) || 1 });
      } else if (toolName === 'create_proposal') {
        result = await generateProposalForContact(args.contact_id, args.product_id);
      } else if (toolName === 'check_calendar_availability') {
        result = await getAvailability({
          date: args.date,
          durationMinutes: args.duration_minutes || 30,
          actor: 'agent',
        });
      } else if (toolName === 'schedule_meeting') {
        result = await createMeeting(
          {
            contact_id: args.contact_id,
            title: args.title,
            scheduled_at: args.scheduled_at,
            duration_minutes: args.duration_minutes || 30,
            meet_url: args.meet_url || '',
            notes: args.notes || 'Agendado via MCP',
            attendees: args.attendees || [],
          },
          { actor: 'agent' }
        );
      } else if (toolName === 'query_datajud_process') {
        result = await queryDataJudProcess(args.cnj_number);
      } else if (toolName === 'audit_lead_website') {
        result = await auditLeadWebsite(args.url);
      } else if (FERRAMENTAS_V2.some((f) => f.name === toolName)) {
        result = await executarFerramentaV2(toolName, args);
      } else {
        throw new Error(`Ferramenta MCP desconhecida: ${toolName}`);
      }

      return res.json({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
      });
    } catch (err) {
      return res.json({
        jsonrpc: '2.0',
        id,
        error: { code: -32000, message: err.message },
      });
    }
  }

  return res.json({ jsonrpc: '2.0', id, error: { code: -32601, message: `Método não suportado: ${method}` } });
}
