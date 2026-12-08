import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, getSetting, setSetting, uid, comUnidade, inicioDoDiaLocal } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const KEY_FILE = path.join(DATA_DIR, '.secret.key');

db.exec(`
  CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    active INTEGER NOT NULL DEFAULT 1,
    last_used_at TEXT,
    created_at TEXT NOT NULL
  );
`);

function getMasterKey() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(KEY_FILE)) {
    const raw = fs.readFileSync(KEY_FILE, 'utf8').trim();
    if (raw.length === 64) return Buffer.from(raw, 'hex');
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, key.toString('hex'), { mode: 0o600 });
  return key;
}

export function encryptSecret(plain) {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decryptSecret(value) {
  if (!value || typeof value !== 'string') return '';
  if (!value.startsWith('enc:v1:')) return value;
  const parts = value.split(':');
  if (parts.length !== 5) return '';
  try {
    const key = getMasterKey();
    const iv = Buffer.from(parts[2], 'base64');
    const tag = Buffer.from(parts[3], 'base64');
    const enc = Buffer.from(parts[4], 'base64');
    // Tag de 16 bytes fixa: sem isso dá para forjar o texto com uma tag curta.
    if (iv.length !== 12 || tag.length !== 16) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function maskSecret(plain) {
  const s = String(plain || '');
  if (!s) return '';
  if (s.length <= 4) return '••••';
  return `••••${s.slice(-4)}`;
}

export const CONNECTION_GROUPS = [
  {
    id: 'whatsapp',
    nome: 'WhatsApp',
    pergunta: 'Por onde o ZapFlow conversa no WhatsApp?',
    multiplo: true,
    provedores: [
      {
        id: 'meta',
        nome: 'API Oficial da Meta (Cloud API)',
        resumo: 'Conexão oficial do WhatsApp Business (Meta), com templates e webhook assinado.',
        oficial: true,
        recomendado: true,
        badge: 'Oficial Meta',
        ondePegar: { texto: 'Meta for Developers → WhatsApp → Configuração da API', link: 'https://developers.facebook.com/apps' },
        campos: [
          { id: 'phoneNumberId', rotulo: 'Phone Number ID', exemplo: '123456789012345' },
          { id: 'wabaId', rotulo: 'WhatsApp Business Account ID (WABA)', opcional: true, exemplo: '987654321098765' },
          { id: 'token', rotulo: 'Token de acesso permanente (System User)', secreto: true },
          { id: 'verifyToken', rotulo: 'Verify Token do webhook', dica: 'Qualquer senha/texto; cadastre o mesmo no Webhook da Meta em /api/whatsapp/webhook.' },
          { id: 'appSecret', rotulo: 'App Secret (validação HMAC)', secreto: true, opcional: true },
          { id: 'template', rotulo: 'Template padrão para 1ª mensagem', opcional: true, exemplo: 'hello_world' },
        ],
      },
      {
        id: 'baileys',
        nome: 'Baileys (QR Code local)',
        resumo: 'Conecta lendo o QR code com o celular, direto no servidor do ZapFlow. Sem mensalidade.',
        nativo: true,
        campos: [],
      },
      {
        id: 'evolution',
        nome: 'Evolution API',
        resumo: 'Gateway self-hosted ou contratado, baseado no WhatsApp Web.',
        ondePegar: { texto: 'Documentação da Evolution API', link: 'https://doc.evolution-api.com' },
        campos: [
          { id: 'url', rotulo: 'URL da Evolution', tipo: 'url', exemplo: 'https://evolution.seudominio.com' },
          { id: 'apiKey', rotulo: 'API key', secreto: true },
          { id: 'instancia', rotulo: 'Nome da instância', exemplo: 'zapflow' },
        ],
      },
      {
        id: 'zapi',
        nome: 'Z-API',
        resumo: 'Gateway por QR code em nuvem brasileira.',
        ondePegar: { texto: 'Painel da Z-API → Instâncias', link: 'https://app.z-api.io' },
        campos: [
          { id: 'instancia', rotulo: 'ID da instância' },
          { id: 'token', rotulo: 'Token da instância', secreto: true },
          { id: 'clientToken', rotulo: 'Client-Token (segurança)', secreto: true, opcional: true },
        ],
      },
      {
        id: 'uazapi',
        nome: 'UAZAPI',
        resumo: 'API de WhatsApp por instância.',
        ondePegar: { texto: 'Documentação UAZAPI', link: 'https://uazapi.dev' },
        campos: [
          { id: 'url', rotulo: 'URL base da UAZAPI', tipo: 'url', exemplo: 'https://free.uazapi.com' },
          { id: 'token', rotulo: 'Token da instância', secreto: true },
        ],
      },
      {
        id: 'ementaizap',
        nome: 'Ementai Zap',
        resumo: 'Gateway de WhatsApp com API key por número (Evolution Go por trás). Webhook assinado com HMAC. Não oficial: risco de banimento do número.',
        naoOficial: true,
        riscoBan: true,
        badge: 'Não oficial · Risco de ban',
        ondePegar: { texto: 'Painel do Ementai Zap → Instâncias → API key e Webhook', link: 'https://zap.ementai.com.br' },
        campos: [
          { id: 'url', rotulo: 'URL da API do Ementai Zap', tipo: 'url', opcional: true, exemplo: 'https://zap.ementai.com.br/api', dica: 'Deixe vazio para usar https://zap.ementai.com.br/api.' },
          { id: 'apiKey', rotulo: 'API key do número', secreto: true },
          { id: 'webhookSecret', rotulo: 'Segredo do webhook (HMAC)', secreto: true, opcional: true, dica: 'Com ele o ZapFlow confere a assinatura x-ementai-signature. Cadastre no Ementai Zap a URL do webhook mostrada abaixo.' },
        ],
      },
      {
        id: 'waha',
        nome: 'WAHA / WPPConnect',
        resumo: 'Servidor HTTP (Docker/self-hosted) conectado via WhatsApp Web.',
        ondePegar: { texto: 'Documentação WAHA', link: 'https://waha.devlike.pro' },
        campos: [
          { id: 'url', rotulo: 'URL do servidor WAHA', tipo: 'url', exemplo: 'http://127.0.0.1:3000' },
          { id: 'session', rotulo: 'Nome da sessão', exemplo: 'default' },
          { id: 'apiKey', rotulo: 'X-Api-Key', secreto: true, opcional: true },
        ],
      },
    ],
  },
  {
    id: 'ia',
    nome: 'IA',
    pergunta: 'Qual IA escreve respostas, propostas e análises?',
    multiplo: true,
    provedores: [
      {
        id: 'anthropic',
        nome: 'Claude (Anthropic)',
        resumo: 'Escreve como gente, segue bem os prompts dos agentes e o funil comercial.',
        ondePegar: { texto: 'Console da Anthropic → API keys', link: 'https://console.anthropic.com/settings/keys' },
        campos: [
          { id: 'chave', rotulo: 'Chave de API', secreto: true, exemplo: 'sk-ant-…' },
          { id: 'modelo', rotulo: 'Modelo', exemplo: 'claude-sonnet-5-5', sugestoes: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'] },
        ],
      },
      {
        id: 'openai',
        nome: 'ChatGPT (OpenAI)',
        resumo: 'Os modelos GPT pela API da OpenAI (usados no atendimento, propostas e Consulta).',
        ondePegar: { texto: 'OpenAI → API keys', link: 'https://platform.openai.com/api-keys' },
        campos: [
          { id: 'chave', rotulo: 'Chave de API', secreto: true, exemplo: 'sk-…' },
          { id: 'modelo', rotulo: 'Modelo', exemplo: 'gpt-5-mini', sugestoes: ['gpt-5-mini', 'gpt-5', 'gpt-5-nano'] },
        ],
      },
      {
        id: 'gemini',
        nome: 'Gemini (Google)',
        resumo: 'Gemini pelo Google AI Studio. Tem cota grátis para começar.',
        ondePegar: { texto: 'Google AI Studio → Get API key', link: 'https://aistudio.google.com/apikey' },
        campos: [
          { id: 'chave', rotulo: 'Chave de API', secreto: true, exemplo: 'AIza…' },
          { id: 'modelo', rotulo: 'Modelo', exemplo: 'gemini-flash-latest', sugestoes: ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-pro-latest'] },
        ],
      },
      {
        id: 'grok',
        nome: 'Grok (xAI)',
        resumo: 'Os modelos Grok pela API da xAI.',
        ondePegar: { texto: 'console.x.ai → API keys', link: 'https://console.x.ai' },
        campos: [
          { id: 'chave', rotulo: 'Chave de API', secreto: true, exemplo: 'xai-…' },
          { id: 'modelo', rotulo: 'Modelo', exemplo: 'grok-4.3', sugestoes: ['grok-4.3', 'grok-4.7'] },
        ],
      },
      {
        id: 'deepseek',
        nome: 'DeepSeek',
        resumo: 'Barato e bom em português para triagem e respostas rápidas.',
        ondePegar: { texto: 'DeepSeek → API keys', link: 'https://platform.deepseek.com/api_keys' },
        campos: [
          { id: 'chave', rotulo: 'Chave de API', secreto: true, exemplo: 'sk-…' },
          { id: 'modelo', rotulo: 'Modelo', exemplo: 'deepseek-chat', sugestoes: ['deepseek-chat', 'deepseek-reasoner'] },
        ],
      },
      {
        id: 'openrouter',
        nome: 'OpenRouter',
        resumo: 'Uma chave só para Claude, GPT, Gemini, Llama e centenas de modelos.',
        ondePegar: { texto: 'OpenRouter → Keys', link: 'https://openrouter.ai/settings/keys' },
        campos: [
          { id: 'chave', rotulo: 'Chave de API', secreto: true, exemplo: 'sk-or-…' },
          { id: 'modelo', rotulo: 'Modelo', exemplo: 'openai/gpt-5-mini', sugestoes: ['openai/gpt-5-mini', 'anthropic/claude-sonnet-5.5', 'google/gemini-flash-latest'] },
        ],
      },
      {
        id: 'ollama',
        nome: 'Ollama / Compatível OpenAI',
        resumo: 'Qualquer endpoint /chat/completions local ou próprio (Ollama, LM Studio, Groq, Together).',
        campos: [
          { id: 'url', rotulo: 'Endereço base', tipo: 'url', exemplo: 'http://127.0.0.1:11434/v1', opcional: true },
          { id: 'chave', rotulo: 'Chave de API', secreto: true, opcional: true, dica: 'Ollama e LM Studio não pedem chave.' },
          { id: 'modelo', rotulo: 'Modelo', exemplo: 'llama3.2' },
        ],
      },
    ],
  },
  {
    id: 'voz',
    nome: 'Voz',
    pergunta: 'Quem fala quando o ZapFlow manda áudio no WhatsApp?',
    multiplo: true,
    provedores: [
      {
        id: 'builtin',
        nome: 'Voz grátis PT-BR (embutida)',
        resumo: 'Vozes neurais em português prontas de fábrica, sem chave e sem custo.',
        campos: [
          { id: 'voz', rotulo: 'Voz padrão', exemplo: 'pt-BR-FranciscaNeural', sugestoes: ['pt-BR-FranciscaNeural', 'pt-BR-AntonioNeural', 'pt-BR-ThalitaNeural'] },
        ],
      },
      {
        id: 'elevenlabs',
        nome: 'ElevenLabs',
        resumo: 'A voz mais natural em português. Use uma voz da biblioteca ou clone a sua.',
        ondePegar: { texto: 'ElevenLabs → Developers → API Keys', link: 'https://elevenlabs.io/app/developers/api-keys' },
        campos: [
          { id: 'chave', rotulo: 'Chave de API', secreto: true, exemplo: 'sk_…' },
          { id: 'voz', rotulo: 'ID da voz', exemplo: 'JBFqnCBsd6RMkjVDRZzb' },
          { id: 'modelo', rotulo: 'Modelo', exemplo: 'eleven_multilingual_v2', sugestoes: ['eleven_multilingual_v2', 'eleven_flash_v2_5'], opcional: true },
        ],
      },
      {
        id: 'openai',
        nome: 'OpenAI TTS',
        resumo: 'Vozes prontas da OpenAI usando sua chave BYOK.',
        ondePegar: { texto: 'OpenAI → API keys', link: 'https://platform.openai.com/api-keys' },
        campos: [
          { id: 'chave', rotulo: 'Chave de API', secreto: true, opcional: true, dica: 'Se vazio, usa a chave OpenAI configurada em IA.' },
          { id: 'voz', rotulo: 'Voz', exemplo: 'coral', sugestoes: ['coral', 'nova', 'shimmer', 'alloy', 'onyx'] },
        ],
      },
      {
        id: 'voicestudio',
        nome: 'VoiceStudio Local',
        resumo: 'Serviço local de voz clonada na porta 3900.',
        campos: [
          { id: 'url', rotulo: 'Endereço do serviço', tipo: 'url', exemplo: 'http://127.0.0.1:3900' },
        ],
      },
    ],
  },
  {
    id: 'transcricao',
    nome: 'Transcrição',
    pergunta: 'Quem transforma os áudios recebidos em texto?',
    multiplo: true,
    provedores: [
      {
        id: 'groq',
        nome: 'Groq (Whisper)',
        resumo: 'Whisper large v3 turbo: transcreve áudio em menos de 1 segundo, quase de graça.',
        ondePegar: { texto: 'Groq Console → API Keys', link: 'https://console.groq.com/keys' },
        campos: [
          { id: 'chave', rotulo: 'Chave de API', secreto: true, exemplo: 'gsk_…' },
          { id: 'modelo', rotulo: 'Modelo', exemplo: 'whisper-large-v3-turbo', sugestoes: ['whisper-large-v3-turbo', 'whisper-large-v3'], opcional: true },
        ],
      },
      {
        id: 'elevenlabs',
        nome: 'ElevenLabs (Scribe)',
        resumo: 'Scribe v2: alta precisão em português com sotaque e ruído de fundo.',
        ondePegar: { texto: 'ElevenLabs → Developers → API Keys', link: 'https://elevenlabs.io/app/developers/api-keys' },
        campos: [
          { id: 'chave', rotulo: 'Chave de API', secreto: true, exemplo: 'sk_…' },
          { id: 'modelo', rotulo: 'Modelo', exemplo: 'scribe_v2', sugestoes: ['scribe_v2', 'scribe_v1'], opcional: true },
        ],
      },
      {
        id: 'openai',
        nome: 'OpenAI Whisper',
        resumo: 'Transcrição direto pela API da OpenAI.',
        ondePegar: { texto: 'OpenAI → API keys', link: 'https://platform.openai.com/api-keys' },
        campos: [
          { id: 'chave', rotulo: 'Chave de API', secreto: true, exemplo: 'sk-…' },
          { id: 'modelo', rotulo: 'Modelo', exemplo: 'gpt-4o-mini-transcribe', sugestoes: ['gpt-4o-mini-transcribe', 'whisper-1'], opcional: true },
        ],
      },
      {
        id: 'deepgram',
        nome: 'Deepgram',
        resumo: 'Nova-3 rápido com crédito inicial gratuito.',
        ondePegar: { texto: 'Deepgram Console → API Keys', link: 'https://console.deepgram.com' },
        campos: [
          { id: 'chave', rotulo: 'Chave de API', secreto: true },
          { id: 'modelo', rotulo: 'Modelo', exemplo: 'nova-3', opcional: true },
        ],
      },
    ],
  },
  {
    id: 'checkout',
    nome: 'Checkout',
    pergunta: 'Onde você recebe os pagamentos das propostas e pedidos?',
    multiplo: true,
    provedores: [
      {
        id: 'pix_manual',
        nome: 'Pix direto (EMVCo)',
        resumo: 'Sem intermediário: gera QR Code e copia-e-cola com sua chave Pix direto no CRM.',
        campos: [
          { id: 'chave', rotulo: 'Chave Pix', exemplo: 'e-mail, celular, CPF/CNPJ ou aleatória' },
          { id: 'nome', rotulo: 'Nome de quem recebe', exemplo: 'ZAPFLOW' },
          { id: 'cidade', rotulo: 'Cidade', exemplo: 'SAO PAULO' },
        ],
      },
      {
        id: 'mercadopago',
        nome: 'Mercado Pago',
        resumo: 'Pix na hora e cartão em até 12x com confirmação automática por webhook.',
        ondePegar: { texto: 'Suas integrações → Credenciais de produção', link: 'https://www.mercadopago.com.br/developers/panel/app' },
        campos: [
          { id: 'accessToken', rotulo: 'Access token', secreto: true, exemplo: 'APP_USR-…' },
          { id: 'webhookSecret', rotulo: 'Assinatura secreta do webhook', secreto: true, opcional: true },
        ],
      },
      {
        id: 'stripe',
        nome: 'Stripe',
        resumo: 'Cartão internacional, Apple Pay e Google Pay pelo Stripe Checkout.',
        ondePegar: { texto: 'Developers → API keys', link: 'https://dashboard.stripe.com/apikeys' },
        campos: [
          { id: 'secretKey', rotulo: 'Secret key', secreto: true, exemplo: 'sk_live_…' },
          { id: 'webhookSecret', rotulo: 'Signing secret do webhook', secreto: true, opcional: true, exemplo: 'whsec_…' },
          { id: 'moeda', rotulo: 'Moeda', exemplo: 'brl', opcional: true },
        ],
      },
      {
        id: 'asaas',
        nome: 'Asaas',
        resumo: 'Pix, boleto e cartão com emissão de nota integrada.',
        ondePegar: { texto: 'Integrações → Chave de API', link: 'https://www.asaas.com/customerApiAccessToken/index' },
        campos: [
          { id: 'apiKey', rotulo: 'Chave de API', secreto: true, exemplo: '$aact_…' },
          { id: 'sandbox', rotulo: 'Usar sandbox (teste)', tipo: 'booleano', opcional: true },
          { id: 'webhookToken', rotulo: 'Token do webhook', secreto: true, opcional: true },
        ],
      },
    ],
  },
  {
    id: 'email',
    nome: 'E-mail',
    pergunta: 'Por onde saem avisos e cópias de propostas por e-mail?',
    multiplo: true,
    provedores: [
      {
        id: 'smtp',
        nome: 'SMTP (seu e-mail)',
        resumo: 'Qualquer caixa de e-mail ou servidor SMTP: Gmail, Outlook, Zoho, Hostinger, o e-mail do seu domínio.',
        campos: [
          { id: 'host', rotulo: 'Servidor SMTP', exemplo: 'smtp.seudominio.com' },
          { id: 'porta', rotulo: 'Porta', opcional: true, exemplo: '587', dica: '587 usa STARTTLS; 465 usa SSL. Vazio = 587.' },
          { id: 'usuario', rotulo: 'Usuário', opcional: true, exemplo: 'avisos@seudominio.com' },
          { id: 'senha', rotulo: 'Senha', secreto: true, opcional: true, dica: 'No Gmail e no Outlook, use uma senha de app.' },
          { id: 'remetente', rotulo: 'Remetente', exemplo: 'ZapFlow <avisos@seudominio.com>' },
        ],
      },
      {
        id: 'resend',
        nome: 'Resend',
        resumo: 'Envia avisos e propostas pela API do Resend.',
        ondePegar: { texto: 'Resend → API Keys', link: 'https://resend.com/api-keys' },
        campos: [
          { id: 'apiKey', rotulo: 'API key', secreto: true, exemplo: 're_…' },
          { id: 'remetente', rotulo: 'Remetente', tipo: 'email', exemplo: 'ZapFlow <avisos@seudominio.com>' },
        ],
      },
    ],
  },
  {
    id: 'agenda',
    nome: 'Agenda & Meet',
    pergunta: 'Qual calendário sincroniza reuniões e gera links oficiais do Google Meet?',
    multiplo: false,
    provedores: [
      {
        id: 'google_calendar',
        nome: 'Google Calendar & Meet (OAuth2)',
        resumo: 'Conexão oficial com sua conta Google: cria eventos, gera link real do Google Meet, checa disponibilidade e sincroniza nos dois sentidos.',
        ondePegar: { texto: 'Google Cloud Console → APIs & Services → Credentials (OAuth 2.0)', link: 'https://console.cloud.google.com/apis/credentials' },
        nativo: true,
        campos: [],
      },
    ],
  },
  {
    id: 'mcp',
    nome: 'MCP Local',
    pergunta: 'Conecte Claude Code, Codex, Cursor ou OpenBot ao ZapFlow',
    multiplo: false,
    provedores: [
      {
        id: 'mcp_local',
        nome: 'Servidor MCP do ZapFlow',
        resumo: 'Expõe contatos, funil, propostas, agenda, pedidos e Consulta direto para agentes externos.',
        nativo: true,
        campos: [],
      },
    ],
  },
  {
    id: 'midia',
    nome: 'Mídia Paga & Analytics',
    pergunta: 'De quais plataformas de anúncios você quer importar campanhas e devolver conversões?',
    multiplo: true,
    provedores: [
      {
        id: 'google_ads',
        nome: 'Google Ads',
        resumo: 'Campanhas e desempenho diário via Google Ads. Conversões offline exigem ação configurada e conta elegível.',
        ondePegar: { texto: 'Google Ads API Center (OAuth + Developer Token)', link: 'https://ads.google.com/aw/apicenter' },
        campos: [
          { id: 'customerId', rotulo: 'Customer ID (sem hífens)', exemplo: '1234567890' },
          { id: 'conversionActionId', rotulo: 'ID da ação de conversão offline', opcional: true },
          { id: 'loginCustomerId', rotulo: 'MCC / Manager ID', opcional: true },
          { id: 'developerToken', rotulo: 'Developer Token', secreto: true },
          { id: 'clientId', rotulo: 'OAuth Client ID' },
          { id: 'clientSecret', rotulo: 'OAuth Client Secret', secreto: true },
          { id: 'refreshToken', rotulo: 'OAuth Refresh Token', secreto: true },
        ],
      },
      {
        id: 'meta_ads',
        nome: 'Meta Ads (Facebook / Instagram)',
        resumo: 'Leitura de campanhas da conta Meta. Importe o relatório para incluir custos.',
        ondePegar: { texto: 'Meta Business Suite → Usuários do Sistema', link: 'https://business.facebook.com/settings/system-users' },
        campos: [
          { id: 'adAccountId', rotulo: 'Ad Account ID (act_...)', exemplo: 'act_123456789' },
          { id: 'accessToken', rotulo: 'System User Access Token', secreto: true },
          { id: 'pixelId', rotulo: 'Pixel / Dataset ID (CAPI)', opcional: true },
        ],
      },
      {
        id: 'tiktok_ads',
        nome: 'TikTok Ads',
        resumo: 'Campanhas, anúncios e Events API do TikTok for Business.',
        ondePegar: { texto: 'TikTok for Business Developer Portal', link: 'https://business-api.tiktok.com/' },
        campos: [
          { id: 'advertiserId', rotulo: 'Advertiser ID' },
          { id: 'accessToken', rotulo: 'Access Token', secreto: true },
        ],
      },
      {
        id: 'microsoft_ads',
        nome: 'Microsoft Advertising (Bing)',
        resumo: 'Campanhas, palavras-chave e conversões offline (msclkid).',
        ondePegar: { texto: 'Microsoft Advertising Developer Portal', link: 'https://developers.ads.microsoft.com/' },
        campos: [
          { id: 'accountId', rotulo: 'Account ID' },
          { id: 'developerToken', rotulo: 'Developer Token', secreto: true },
          { id: 'refreshToken', rotulo: 'OAuth Refresh Token', secreto: true },
        ],
      },
      {
        id: 'ga4',
        nome: 'Google Analytics 4',
        resumo: 'Envio server-side de eventos comerciais (Measurement Protocol).',
        ondePegar: { texto: 'GA4 → Fluxos de dados → Measurement Protocol', link: 'https://analytics.google.com/' },
        campos: [
          { id: 'measurementId', rotulo: 'Measurement ID', exemplo: 'G-XXXXXXXXXX' },
          { id: 'apiSecret', rotulo: 'API Secret', secreto: true },
        ],
      },
      {
        id: 'webhooks_events',
        nome: 'Webhooks & API de Eventos',
        resumo: 'Dispara eventos comerciais assinados para seu data warehouse, n8n ou Make.',
        campos: [
          { id: 'endpointUrl', rotulo: 'URL HTTPS de destino', tipo: 'url', exemplo: 'https://hooks.seudominio.com/zapflow' },
          { id: 'signingSecret', rotulo: 'Segredo HMAC (opcional)', secreto: true, opcional: true },
        ],
      },
    ],
  },
  {
    id: 'apis_externas',
    nome: 'APIs & Dados Públicos',
    pergunta: 'Credenciais opcionais para ampliar limites de APIs externas e webhooks',
    multiplo: true,
    provedores: [
      {
        id: 'datajud_cnj',
        nome: 'CNJ DataJud (Chave própria)',
        resumo: 'Opcional: substitui a chave pública do CNJ (sujeita a HTTP 429) por sua credencial institucional.',
        ondePegar: { texto: 'Portal CNJ DataJud → API Pública', link: 'https://datajud-wiki.cnj.jus.br/api-publica/acesso/' },
        campos: [
          { id: 'apiKey', rotulo: 'APIKey DataJud', secreto: true, exemplo: 'cDZHYzl…' },
        ],
      },
      {
        id: 'webhook_padrao',
        nome: 'Webhook de Automação (n8n / Make / ERP)',
        resumo: 'URL padrão para disparos externos a partir da Consulta, Agentes e Fluxograma.',
        campos: [
          { id: 'url', rotulo: 'URL do Webhook', tipo: 'url', exemplo: 'https://n8n.seudominio.com/webhook/zapflow' },
          { id: 'token', rotulo: 'Bearer / Header Secret (opcional)', secreto: true, opcional: true },
        ],
      },
    ],
  },
];

export const API_V1_ROUTES = [
  { area: 'contatos', method: 'GET', path: '/api/v1/contacts', summary: 'Listar contatos e leads do CRM' },
  { area: 'contatos', method: 'POST', path: '/api/v1/contacts', summary: 'Criar ou atualizar contato' },
  { area: 'propostas', method: 'GET', path: '/api/v1/proposals', summary: 'Listar propostas comerciais' },
  { area: 'propostas', method: 'POST', path: '/api/v1/proposals', summary: 'Criar rascunho de proposta' },
  { area: 'propostas', method: 'PATCH', path: '/api/v1/proposals/:id', summary: 'Editar ou atualizar estado da proposta' },
  { area: 'propostas', method: 'POST', path: '/api/v1/proposals/:id/send', summary: 'Disparar proposta pelo WhatsApp' },
  { area: 'catalogo', method: 'GET', path: '/api/v1/products', summary: 'Listar produtos e serviços' },
  { area: 'agenda', method: 'GET', path: '/api/v1/meetings', summary: 'Listar reuniões agendadas' },
  { area: 'pedidos', method: 'GET', path: '/api/v1/orders', summary: 'Listar pedidos operacionais' },
  { area: 'consulta', method: 'POST', path: '/api/v1/consult', summary: 'Rodar pergunta na Consulta inteligente' },
  { area: 'agentes', method: 'GET', path: '/api/v1/agents', summary: 'Listar agentes configurados' },
  { area: 'sistema', method: 'GET', path: '/api/v1', summary: 'Mapa vivo da API e capacidades' },
];

const DEFAULT_SYSTEM_CONFIG = {
  operatorName: 'Operador ZapFlow',
  operatorEmail: 'operacao@zapflow.local',
  operatorRole: 'Responsável pela operação',
  operatorPhone: '',
  operatorBio: '',
  operatorAvatar: '',
  systemName: 'ZapFlow OS',
  appUrl: '',
  proposalValidityDays: 7,
  defaultNiche: 'geral',
  operators: [
    { id: 'op_owner', name: 'Operador ZapFlow', email: 'operacao@zapflow.local', role: 'owner', createdAt: new Date().toISOString() },
  ],
};

export const AVATARS_DIR = path.join(DATA_DIR, 'uploads', 'avatars');
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB

export function detectImageTypeFromMagic(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mime: 'image/png', ext: 'png' };
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  // WebP: RIFF....WEBP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

export function saveProfileAvatarFromDataUrl(dataUrl) {
  const raw = String(dataUrl || '').trim();
  const match = raw.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    return { ok: false, status: 400, error: 'Formato inválido. Envie uma imagem PNG, JPEG ou WebP.' };
  }
  const b64 = match[2].replace(/\s+/g, '');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) {
    return { ok: false, status: 400, error: 'Arquivo de imagem vazio.' };
  }
  if (buf.length > MAX_AVATAR_BYTES) {
    return { ok: false, status: 413, error: 'Imagem muito grande. O tamanho máximo permitido é 2 MB.' };
  }
  const detected = detectImageTypeFromMagic(buf);
  if (!detected) {
    return { ok: false, status: 400, error: 'Conteúdo do arquivo não corresponde a uma imagem PNG, JPEG ou WebP válida.' };
  }

  fs.mkdirSync(AVATARS_DIR, { recursive: true });
  const filename = `profile_${crypto.randomBytes(10).toString('hex')}.${detected.ext}`;
  const dest = path.join(AVATARS_DIR, filename);
  fs.writeFileSync(dest, buf, { mode: 0o600 });

  const current = readSystemConfig();
  if (current.operatorAvatar && current.operatorAvatar.startsWith('/api/uploads/avatars/')) {
    const prevName = path.basename(current.operatorAvatar);
    if (/^profile_[a-f0-9]+\.(png|jpg|webp)$/i.test(prevName)) {
      try {
        fs.unlinkSync(path.join(AVATARS_DIR, prevName));
      } catch {
        /* ignore */
      }
    }
  }

  const avatarUrl = `/api/uploads/avatars/${filename}`;
  const next = { ...current, operatorAvatar: avatarUrl };
  if (next.operators[0] && next.operators[0].id === 'op_owner') {
    next.operators[0] = { ...next.operators[0], avatar: avatarUrl };
  }
  setSetting('system_config', next);
  return { ok: true, avatarUrl, config: next, bytes: buf.length, mime: detected.mime };
}

export function removeProfileAvatar() {
  const current = readSystemConfig();
  if (current.operatorAvatar && current.operatorAvatar.startsWith('/api/uploads/avatars/')) {
    const prevName = path.basename(current.operatorAvatar);
    if (/^profile_[a-f0-9]+\.(png|jpg|webp)$/i.test(prevName)) {
      try {
        fs.unlinkSync(path.join(AVATARS_DIR, prevName));
      } catch {
        /* ignore */
      }
    }
  }
  const next = { ...current, operatorAvatar: '' };
  if (next.operators[0] && next.operators[0].id === 'op_owner') {
    next.operators[0] = { ...next.operators[0], avatar: '' };
  }
  setSetting('system_config', next);
  return { ok: true, config: next };
}

const DEFAULT_GUARDRAILS = {
  pausa: { ligado: false },
  modoTeste: { ligado: false, numeros: [] },
  limiteDia: { ligado: true, valor: 120 },
  espacamento: { ligado: true, minSeg: 45, maxSeg: 180 },
  horario: { ligado: true, inicio: '08:00', fim: '20:00', dias: [1, 2, 3, 4, 5] },
  iaPorConversa: { ligado: true, valor: 15 },
  iaPorDia: { ligado: true, valor: 300 },
  iaAtraso: { ligado: true, minSeg: 6, maxSeg: 18 },
  teto: { ligado: false, valorReais: 25 },
};

function readConnectionsStore() {
  return getSetting('garimpo_connections', { active: {}, providers: {} });
}

function writeConnectionsStore(store) {
  setSetting('garimpo_connections', store);
}

/** Backend-only: lê configuração descriptografada de um provedor de conexão. Jamais enviar ao frontend. */
export function getDecryptedConnectionConfig(groupId, providerId) {
  const store = readConnectionsStore();
  const saved = store.providers?.[groupId]?.[providerId];
  if (!saved || typeof saved !== 'object') return {};
  const g = CONNECTION_GROUPS.find((x) => x.id === groupId);
  const p = g?.provedores?.find((x) => x.id === providerId);
  const out = {};
  for (const [k, raw] of Object.entries(saved)) {
    const field = p?.campos?.find((c) => c.id === k);
    out[k] = field?.secreto ? decryptSecret(raw) : String(raw ?? '');
  }
  return out;
}

export function readSystemConfig() {
  const saved = getSetting('system_config', null);
  if (!saved) return { ...DEFAULT_SYSTEM_CONFIG };
  return {
    ...DEFAULT_SYSTEM_CONFIG,
    ...saved,
    operators: Array.isArray(saved.operators) && saved.operators.length ? saved.operators : DEFAULT_SYSTEM_CONFIG.operators,
  };
}

function readGuardrails() {
  const saved = getSetting('guardrails_config', null);
  if (!saved) return structuredClone(DEFAULT_GUARDRAILS);
  const merged = structuredClone(DEFAULT_GUARDRAILS);
  for (const k of Object.keys(merged)) {
    if (saved[k] && typeof saved[k] === 'object') {
      merged[k] = { ...merged[k], ...saved[k] };
    }
  }
  return merged;
}

function getBaseUrl(req) {
  const cfg = readSystemConfig();
  if (cfg.appUrl && cfg.appUrl.trim()) return cfg.appUrl.trim().replace(/\/+$/, '');
  const host = req?.get?.('host') || `127.0.0.1:${process.env.PORT || 4180}`;
  const proto = req?.protocol || 'http';
  return `${proto}://${host}`;
}

function buildConnectionsSummary(deps, req) {
  const store = readConnectionsStore();
  const aiCfg = getSetting('ai_config', {});
  const pixCfg = getSetting('pix_config', {});
  const voiceCfg = deps.getVoiceConfig();
  const waStatus = deps.getWhatsAppStatus();
  const base = getBaseUrl(req);

  const resumo = {};
  for (const g of CONNECTION_GROUPS) {
    let ativo = store.active?.[g.id] || null;
    const provedores = {};

    for (const p of g.provedores) {
      const savedFields = store.providers?.[g.id]?.[p.id];
      if (savedFields && Object.keys(savedFields).length > 0) {
        const masked = {};
        for (const c of p.campos) {
          const raw = savedFields[c.id];
          if (raw === undefined || raw === null || raw === '') continue;
          const plain = c.secreto ? decryptSecret(raw) : String(raw);
          masked[c.id] = {
            preenchido: Boolean(plain),
            mostra: c.secreto ? maskSecret(plain) : plain,
          };
        }
        if (Object.keys(masked).length > 0) provedores[p.id] = masked;
      }
    }

    // Sync native ZapFlow configs so existing setups appear connected immediately
    if (g.id === 'whatsapp') {
      if (!ativo && waStatus?.status === 'connected') ativo = 'baileys';
      if (waStatus?.status === 'connected') {
        provedores.baileys = { status: { preenchido: true, mostra: waStatus.connectedUser?.name || 'Conectado' } };
      }
    }
    if (g.id === 'ia' && aiCfg?.provider && aiCfg?.apiKey) {
      const mapped = aiCfg.provider;
      if (!provedores[mapped]) {
        provedores[mapped] = {
          chave: { preenchido: true, mostra: maskSecret(aiCfg.apiKey) },
          ...(aiCfg.model ? { modelo: { preenchido: true, mostra: aiCfg.model } } : {}),
        };
      }
      if (!ativo) ativo = mapped;
    }
    if (g.id === 'voz') {
      const eng = voiceCfg?.engine || 'builtin';
      if (!ativo) ativo = eng;
      if (eng === 'builtin' && !provedores.builtin) {
        provedores.builtin = {
          voz: { preenchido: true, mostra: voiceCfg?.defaultVoice || 'pt-BR-FranciscaNeural' },
        };
      } else if (eng === 'elevenlabs' && voiceCfg?.elevenLabsKey && !provedores.elevenlabs) {
        provedores.elevenlabs = {
          chave: { preenchido: true, mostra: maskSecret(voiceCfg.elevenLabsKey) },
          ...(voiceCfg.elevenLabsVoiceId ? { voz: { preenchido: true, mostra: voiceCfg.elevenLabsVoiceId } } : {}),
        };
      }
    }
    if (g.id === 'checkout' && pixCfg?.key) {
      if (!provedores.pix_manual) {
        provedores.pix_manual = {
          chave: { preenchido: true, mostra: pixCfg.key },
          nome: { preenchido: true, mostra: pixCfg.merchantName || 'ZAPFLOW' },
          cidade: { preenchido: true, mostra: pixCfg.city || 'SAO PAULO' },
        };
      }
      if (!ativo) ativo = 'pix_manual';
    }
    if (g.id === 'agenda') {
      const agenda = deps.getGoogleCalendarStatus?.();
      if (agenda?.connected) {
        ativo = 'google_calendar';
        provedores.google_calendar = { conta: { preenchido: true, mostra: agenda.email || 'Conta Google' } };
      }
    }
    if (g.id === 'mcp') {
      ativo = 'mcp_local';
      provedores.mcp_local = {
        endpoint: { preenchido: true, mostra: comUnidade(`${base}/mcp`) },
      };
    }

    resumo[g.id] = { ativo, provedores };
  }

  const webhooks = {
    mercadopago: [`${base}/api/webhooks/mercadopago`],
    stripe: [`${base}/api/webhooks/stripe`],
    asaas: [`${base}/api/webhooks/asaas`],
    evolution: [`${base}/api/webhooks/evolution`],
    meta: [`${base}/api/webhooks/meta`],
    zapi: [`${base}/api/webhooks/zapi`],
  };

  return { groups: CONNECTION_GROUPS, resumo, webhooks, base };
}

function syncToNativeConfig(groupId, providerId, plainValues) {
  if (groupId === 'ia') {
    const prev = getSetting('ai_config', { provider: 'openai', model: 'gpt-5-mini', apiKey: '', autoReply: false });
    setSetting('ai_config', {
      ...prev,
      provider: providerId,
      model: plainValues.modelo || prev.model || 'gpt-5-mini',
      // Chave e endereço andam juntos: endereço novo sem chave nova não herda a chave antiga.
      apiKey: plainValues.chave !== undefined ? plainValues.chave : (plainValues.url || '') === (prev.baseUrl || '') ? prev.apiKey : '',
      baseUrl: plainValues.chave !== undefined ? plainValues.url || '' : plainValues.url || prev.baseUrl || '',
    });
  } else if (groupId === 'checkout' && providerId === 'pix_manual') {
    const prev = getSetting('pix_config', { key: '', merchantName: 'ZAPFLOW', city: 'SAO PAULO' });
    setSetting('pix_config', {
      key: plainValues.chave ?? prev.key,
      merchantName: plainValues.nome || prev.merchantName || 'ZAPFLOW',
      city: plainValues.cidade || prev.city || 'SAO PAULO',
    });
  } else if (groupId === 'voz') {
    const prev = getSetting('voice_config', { engine: 'builtin', defaultVoice: 'pt-BR-FranciscaNeural' });
    setSetting('voice_config', {
      ...prev,
      engine: providerId,
      ...(plainValues.voz && providerId === 'builtin' ? { defaultVoice: plainValues.voz } : {}),
      ...(providerId === 'elevenlabs' ? { elevenLabsKey: plainValues.chave || prev.elevenLabsKey || '', elevenLabsVoiceId: plainValues.voz || prev.elevenLabsVoiceId || '' } : {}),
      ...(providerId === 'voicestudio' ? { voiceStudioUrl: plainValues.url || prev.voiceStudioUrl || 'http://127.0.0.1:3900' } : {}),
    });
  }
}

function hashApiKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey)).digest('hex');
}

export function authenticateApiKey(req, res, next) {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return res.status(401).json({ ok: false, error: 'Envie Authorization: Bearer <sua_chave>.' });
  const hash = hashApiKey(token);
  const row = db.prepare('SELECT id, name, active FROM api_keys WHERE key_hash = ?').get(hash);
  if (!row || !row.active) return res.status(401).json({ ok: false, error: 'Chave inválida ou revogada.' });
  db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
  req.apiKeyActor = row.name;
  next();
}

export function registerSystemRoutes(app, deps) {
  // --- Conexões (Garimpo pattern adapted to ZapFlow) ---
  app.get('/api/system/connections', (req, res) => {
    res.json({ ok: true, ...buildConnectionsSummary(deps, req) });
  });

  app.post('/api/system/connections/:group/:provider', (req, res) => {
    const { group: groupId, provider: providerId } = req.params;
    const g = CONNECTION_GROUPS.find((x) => x.id === groupId);
    const p = g?.provedores.find((x) => x.id === providerId);
    if (!g || !p) return res.status(404).json({ ok: false, error: 'Provedor não encontrado.' });

    const body = req.body || {};
    const fields = body.fields && typeof body.fields === 'object' ? body.fields : body;
    const store = readConnectionsStore();
    if (!store.providers[groupId]) store.providers[groupId] = {};
    const existing = store.providers[groupId][providerId] || {};
    const nextStored = { ...existing };
    const plainValues = {};
    // O segredo foi dado para um endereço: trocou o endereço, informe o segredo de novo.
    const enderecoMudou = p.campos.some((c) => c.tipo === 'url' && !c.secreto && fields[c.id] !== undefined && fields[c.id] !== null && String(fields[c.id]).trim() !== '' && String(fields[c.id]).trim() !== String(existing[c.id] || ''));

    for (const c of p.campos) {
      const incoming = fields[c.id];
      if (c.tipo === 'booleano') {
        const val = incoming === true || incoming === 'true' || incoming === 'on' ? 'true' : 'false';
        nextStored[c.id] = val;
        plainValues[c.id] = val;
        continue;
      }
      if (incoming === undefined || incoming === null || String(incoming).trim() === '') {
        if (c.secreto && existing[c.id] && enderecoMudou) {
          delete nextStored[c.id];
        } else if (c.secreto && existing[c.id]) {
          plainValues[c.id] = decryptSecret(existing[c.id]);
        } else if (!c.secreto && existing[c.id]) {
          plainValues[c.id] = String(existing[c.id]);
        }
        continue;
      }
      const clean = String(incoming).trim();
      plainValues[c.id] = clean;
      nextStored[c.id] = c.secreto ? encryptSecret(clean) : clean;
    }

    const missing = p.campos.filter((c) => !c.opcional && c.tipo !== 'booleano' && !plainValues[c.id]);
    if (missing.length > 0 && p.campos.length > 0) {
      const aviso = enderecoMudou && missing.some((m) => m.secreto) ? ' Você trocou o endereço: a chave salva não vai para o endereço novo.' : '';
      return res.status(400).json({ ok: false, error: `Preencha: ${missing.map((m) => m.rotulo).join(', ')}.${aviso}` });
    }

    store.providers[groupId][providerId] = nextStored;
    if (body.activate !== false) {
      store.active[groupId] = providerId;
      syncToNativeConfig(groupId, providerId, plainValues);
    }
    writeConnectionsStore(store);
    res.json({ ok: true, ...buildConnectionsSummary(deps, req) });
  });

  app.post('/api/system/connections/:group/:provider/activate', (req, res) => {
    const { group: groupId, provider: providerId } = req.params;
    const g = CONNECTION_GROUPS.find((x) => x.id === groupId);
    const p = g?.provedores.find((x) => x.id === providerId);
    if (!g || !p) return res.status(404).json({ ok: false, error: 'Provedor não encontrado.' });

    const store = readConnectionsStore();
    store.active[groupId] = providerId;
    const saved = store.providers?.[groupId]?.[providerId] || {};
    const plainValues = {};
    for (const c of p.campos) {
      if (saved[c.id]) plainValues[c.id] = c.secreto ? decryptSecret(saved[c.id]) : String(saved[c.id]);
    }
    syncToNativeConfig(groupId, providerId, plainValues);
    writeConnectionsStore(store);
    res.json({ ok: true, ...buildConnectionsSummary(deps, req) });
  });

  app.delete('/api/system/connections/:group/:provider', (req, res) => {
    const { group: groupId, provider: providerId } = req.params;
    const store = readConnectionsStore();
    if (store.providers?.[groupId]) delete store.providers[groupId][providerId];
    if (store.active?.[groupId] === providerId) delete store.active[groupId];
    writeConnectionsStore(store);
    res.json({ ok: true, ...buildConnectionsSummary(deps, req) });
  });

  app.post('/api/system/connections/:group/:provider/test', async (req, res) => {
    const { group: groupId, provider: providerId } = req.params;
    try {
      if (groupId === 'midia') {
        const {runProviderTest} = await import('./tracking-adapters.mjs');
        const result = await runProviderTest(providerId);
        return res.json({...result,error:result.ok ? undefined : result.message});
      }
      if (groupId === 'whatsapp' && providerId === 'baileys') {
        const wa = deps.getWhatsAppStatus();
        if (wa.status === 'connected') return res.json({ ok: true, message: `Conectado como ${wa.connectedUser?.name || 'WhatsApp'}.` });
        return res.json({ ok: false, error: 'WhatsApp Baileys desconectado. Gere o QR Code para parear.' });
      }
      if (groupId === 'whatsapp' && providerId === 'ementaizap') {
        const { getEmentaiZapStatus } = await import('./whatsapp-dispatcher.mjs');
        return res.json(await getEmentaiZapStatus());
      }
      if (groupId === 'agenda' && providerId === 'google_calendar') {
        // O Google Agenda guarda as credenciais no próprio cadastro, não em Conexões.
        const { testGoogleCalendarConnection } = await import('./google-calendar.mjs');
        const out = await testGoogleCalendarConnection();
        return res.json(out.ok ? { ...out, message: `Conectado a "${out.calendarSummary}".` } : out);
      }
      if (groupId === 'email') {
        const { testarEmail } = await import('./email.mjs');
        return res.json(await testarEmail(providerId, req.authUser?.email));
      }
      if (groupId === 'ia') {
        const { testConsultAiConnection } = await import('./ai.mjs');
        const out = await testConsultAiConnection({ provider: providerId });
        return res.json(out);
      }
      if (groupId === 'voz') {
        const st = await deps.getVoiceStudioStatus();
        return res.json({ ok: Boolean(st?.online), message: st?.online ? `Motor pronto (${st.voices?.length || 0} vozes disponíveis).` : 'Motor de voz indisponível.' });
      }
      if (groupId === 'checkout' && providerId === 'pix_manual') {
        const pix = getSetting('pix_config', {});
        if (!pix?.key) return res.json({ ok: false, error: 'Informe sua chave Pix antes de testar.' });
        return res.json({ ok: true, message: `Pix direto válido para ${pix.merchantName || 'ZAPFLOW'} (${pix.key}).` });
      }
      if (groupId === 'mcp') {
        return res.json({ ok: true, message: `Servidor MCP local ativo com ${deps.mcpToolsCount} ferramentas.` });
      }
      const store = readConnectionsStore();
      const saved = store.providers?.[groupId]?.[providerId];
      if (!saved || Object.keys(saved).length === 0) {
        return res.json({ ok: false, error: 'Salve as credenciais antes de testar.' });
      }
      return res.json({ ok: true, message: 'Credenciais salvas e cifradas (AES-256) prontas para uso.' });
    } catch (err) {
      return res.json({ ok: false, error: err instanceof Error ? err.message : 'Falha no teste de conexão.' });
    }
  });

  // --- API e Chaves (Garimpo /chaves + /api/v1) ---
  app.get('/api/system/keys', (req, res) => {
    const keys = db.prepare('SELECT id, name, prefix, active, last_used_at, created_at FROM api_keys ORDER BY created_at DESC').all().map((k) => ({ ...k }));
    const base = getBaseUrl(req);
    const prompt = [
      `Você opera o CRM ZapFlow em ${base}.`,
      `1. Leia GET ${base}/api/v1 para descobrir todas as rotas disponíveis.`,
      `2. Consulte contatos, propostas, agenda e pedidos antes de agir.`,
      `3. Use sempre o header Authorization: Bearer <CHAVE>.`,
    ].join('\n');
    res.json({ ok: true, keys, base, routes: API_V1_ROUTES, prompt });
  });

  app.post('/api/system/keys', (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 80);
    if (!name) return res.status(400).json({ ok: false, error: 'Dê um nome para a chave (ex.: Claude Code, n8n).' });
    const rawKey = `zf_${crypto.randomBytes(24).toString('hex')}`;
    const prefix = rawKey.slice(0, 10);
    const id = uid('key');
    const now = new Date().toISOString();
    db.prepare('INSERT INTO api_keys (id, name, prefix, key_hash, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
      .run(id, name, prefix, hashApiKey(rawKey), now);
    res.status(201).json({
      ok: true,
      key: rawKey,
      record: { id, name, prefix, active: 1, last_used_at: null, created_at: now },
    });
  });

  app.post('/api/system/keys/:id/revoke', (req, res) => {
    const row = db.prepare('SELECT id FROM api_keys WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ ok: false, error: 'Chave não encontrada.' });
    db.prepare('UPDATE api_keys SET active = 0 WHERE id = ?').run(row.id);
    res.json({ ok: true });
  });

  app.get('/api/v1', (req, res) => {
    const base = getBaseUrl(req);
    res.json({
      name: readSystemConfig().systemName,
      version: '1.0.0',
      baseUrl: base,
      auth: 'Authorization: Bearer zf_...',
      openapi: `${base}/api/v1/openapi.json`,
      routes: API_V1_ROUTES,
    });
  });

  app.get('/api/v1/openapi.json', (req, res) => {
    const base = getBaseUrl(req);
    const paths = {};
    for (const r of API_V1_ROUTES) {
      if (!paths[r.path]) paths[r.path] = {};
      paths[r.path][r.method.toLowerCase()] = {
        summary: r.summary,
        tags: [r.area],
        responses: { '200': { description: 'Sucesso' } },
      };
    }
    res.json({
      openapi: '3.1.0',
      info: { title: `${readSystemConfig().systemName} API`, version: '1.0.0' },
      servers: [{ url: base }],
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
      security: [{ bearerAuth: [] }],
      paths,
    });
  });

  // Protected v1 read endpoints for external agents
  app.get('/api/v1/contacts', authenticateApiKey, (_req, res) => {
    const rows = db.prepare('SELECT * FROM contacts ORDER BY COALESCE(last_message_at, created_at) DESC').all().map((c) => ({ ...c }));
    res.json({ ok: true, contacts: rows });
  });
  app.get('/api/v1/proposals', authenticateApiKey, (_req, res) => {
    const rows = db.prepare('SELECT p.*, c.name as contact_name FROM proposals p LEFT JOIN contacts c ON c.id = p.contact_id ORDER BY p.created_at DESC').all().map((p) => ({ ...p }));
    res.json({ ok: true, proposals: rows });
  });
  app.get('/api/v1/products', authenticateApiKey, (_req, res) => {
    const rows = db.prepare('SELECT * FROM products ORDER BY created_at DESC').all().map((p) => ({ ...p }));
    res.json({ ok: true, products: rows });
  });
  app.get('/api/v1/meetings', authenticateApiKey, (_req, res) => {
    const rows = db.prepare('SELECT * FROM meetings ORDER BY scheduled_at ASC').all().map((m) => ({ ...m }));
    res.json({ ok: true, meetings: rows });
  });
  app.get('/api/v1/orders', authenticateApiKey, (_req, res) => {
    const rows = db.prepare('SELECT * FROM orders ORDER BY created_at DESC').all().map((o) => ({ ...o }));
    res.json({ ok: true, orders: rows });
  });
  app.get('/api/v1/agents', authenticateApiKey, (_req, res) => {
    const rows = db.prepare('SELECT id, name, role, niche, active, created_at FROM agents ORDER BY created_at ASC').all().map((a) => ({ ...a }));
    res.json({ ok: true, agents: rows });
  });

  // --- Conta e Sistema (Garimpo /conta) ---
  app.get('/api/system/config', (_req, res) => {
    res.json({
      ok: true,
      config: readSystemConfig(),
      database: { engine: 'SQLite local', path: 'data/crm.sqlite' },
    });
  });

  app.patch('/api/system/config', (req, res) => {
    const current = readSystemConfig();
    const b = req.body || {};
    const next = {
      ...current,
      ...(b.operatorName !== undefined ? { operatorName: String(b.operatorName).trim().slice(0, 80) || current.operatorName } : {}),
      ...(b.operatorEmail !== undefined ? { operatorEmail: String(b.operatorEmail).trim().slice(0, 120) || current.operatorEmail } : {}),
      ...(b.operatorRole !== undefined ? { operatorRole: String(b.operatorRole).trim().slice(0, 80) } : {}),
      ...(b.operatorPhone !== undefined ? { operatorPhone: String(b.operatorPhone).trim().slice(0, 40) } : {}),
      ...(b.operatorBio !== undefined ? { operatorBio: String(b.operatorBio).trim().slice(0, 240) } : {}),
      ...(b.systemName !== undefined ? { systemName: String(b.systemName).trim().slice(0, 60) || current.systemName } : {}),
      ...(b.appUrl !== undefined ? { appUrl: String(b.appUrl).trim().slice(0, 200) } : {}),
      ...(b.proposalValidityDays !== undefined ? { proposalValidityDays: Math.max(1, Math.min(365, Number(b.proposalValidityDays) || 7)) } : {}),
      ...(b.defaultNiche !== undefined ? { defaultNiche: String(b.defaultNiche).trim().slice(0, 40) || 'geral' } : {}),
    };
    if (next.operators[0] && next.operators[0].id === 'op_owner') {
      next.operators[0] = {
        ...next.operators[0],
        name: next.operatorName,
        email: next.operatorEmail,
        avatar: next.operatorAvatar || '',
      };
    }
    setSetting('system_config', next);
    res.json({ ok: true, config: next });
  });

  app.post('/api/system/profile/avatar', (req, res) => {
    const out = saveProfileAvatarFromDataUrl(req.body?.dataUrl);
    if (!out.ok) return res.status(out.status || 400).json({ ok: false, error: out.error });
    res.json(out);
  });

  app.delete('/api/system/profile/avatar', (_req, res) => {
    res.json(removeProfileAvatar());
  });

  app.get('/api/uploads/avatars/:filename', (req, res) => {
    const name = String(req.params.filename || '');
    if (!/^profile_[a-f0-9]+\.(png|jpg|webp)$/i.test(name)) {
      return res.status(400).json({ ok: false, error: 'Nome de arquivo inválido.' });
    }
    const fullPath = path.join(AVATARS_DIR, name);
    if (!fs.existsSync(fullPath)) return res.status(404).end();
    const ext = path.extname(name).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    fs.createReadStream(fullPath).pipe(res);
  });

  app.post('/api/system/operators', (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 80);
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 120);
    const role = String(req.body?.role || 'operador').trim().slice(0, 30);
    if (!name || !email) return res.status(400).json({ ok: false, error: 'Informe nome e e-mail.' });
    const current = readSystemConfig();
    if (current.operators.some((o) => o.email.toLowerCase() === email)) {
      return res.status(409).json({ ok: false, error: 'Este e-mail já está na equipe.' });
    }
    const next = {
      ...current,
      operators: [...current.operators, { id: uid('op'), name, email, role, createdAt: new Date().toISOString() }],
    };
    setSetting('system_config', next);
    res.status(201).json({ ok: true, config: next });
  });

  app.delete('/api/system/operators/:id', (req, res) => {
    const current = readSystemConfig();
    if (req.params.id === 'op_owner') return res.status(400).json({ ok: false, error: 'O titular não pode ser removido.' });
    const next = { ...current, operators: current.operators.filter((o) => o.id !== req.params.id) };
    setSetting('system_config', next);
    res.json({ ok: true, config: next });
  });

  // --- Travas Operacionais (Garimpo /travas) ---
  app.get('/api/system/guardrails', (_req, res) => {
    const desde = inicioDoDiaLocal();
    const sentToday = db.prepare("SELECT COUNT(*) as c FROM messages WHERE sender IN ('ai','human') AND created_at >= ?").get(desde)?.c || 0;
    const aiToday = db.prepare("SELECT COUNT(*) as c FROM messages WHERE sender = 'ai' AND created_at >= ?").get(desde)?.c || 0;
    res.json({
      ok: true,
      guardrails: readGuardrails(),
      metrics: { sentToday, aiToday },
    });
  });

  app.patch('/api/system/guardrails/:id', (req, res) => {
    const id = req.params.id;
    const current = readGuardrails();
    if (!current[id]) return res.status(404).json({ ok: false, error: 'Trava não encontrada.' });
    const patch = req.body || {};
    current[id] = { ...current[id], ...patch };
    setSetting('guardrails_config', current);
    res.json({ ok: true, guardrails: current });
  });

  // --- Onboarding (Garimpo /instalar) ---
  app.get('/api/system/onboarding', (req, res) => {
    const state = getSetting('onboarding_state', { completed: false, completedAt: null, skippedAt: null });
    const conn = buildConnectionsSummary(deps, req);
    const config = readSystemConfig();
    res.json({
      ok: true,
      state,
      config,
      checklist: {
        whatsapp: Boolean(conn.resumo.whatsapp?.ativo),
        ia: Boolean(conn.resumo.ia?.ativo),
        voz: Boolean(conn.resumo.voz?.ativo),
        checkout: Boolean(conn.resumo.checkout?.ativo),
      },
    });
  });

  app.post('/api/system/onboarding/complete', (req, res) => {
    const skipped = Boolean(req.body?.skipped);
    const now = new Date().toISOString();
    const state = {
      completed: !skipped,
      completedAt: skipped ? null : now,
      skippedAt: skipped ? now : null,
    };
    setSetting('onboarding_state', state);
    res.json({ ok: true, state });
  });
}
