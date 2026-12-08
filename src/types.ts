export interface ContactDossier {
  summary?: string;
  pain?: string;
  budget?: string;
  urgency?: string;
  nextStep?: string;
  lastIntent?: string;
  packInsight?: string;
  tags?: string[];
  updatedAt?: string;
}

/** Funil de oportunidade (V2). O Principal é o commercialStages de sempre. */
export interface Funil {
  id: string;
  nome: string;
  etapas: StageDef[];
  arquivado: boolean;
  principal: boolean;
  clientes: number;
}

export interface StageDef {
  id: string;
  label: string;
}

export interface CustomToolItem {
  id: string;
  name: string;
  description: string;
  method: string;
  url: string;
  headers: Record<string, string>;
  headers_json?: string;
  body_template: string;
  sample_input?: string;
  active: number;
  created_at?: string;
}

export interface ApiCatalogItem {
  id: string;
  name: string;
  category: string;
  method: string;
  url: string;
  headers?: Record<string, string>;
  bodyTemplate?: string;
  sampleInput: string;
  description: string;
  stable?: boolean;
  niches?: string[];
  modules?: string[];
  crmUse?: string;
  nicheLabels?: string[];
  moduleLabels?: string[];
  healthStatus?: string;
  lastCheckedMs?: number | null;
  validationNote?: string;
}

export interface NichePlaybook {
  id: string;
  name: string;
  color: string;
  promise: string;
  tracking: string[];
  stages: string[];
  modules: string[];
  apis: string[];
  kpis: string[];
  enrichment: string[];
  moduleDetails?: { id: string; label: string; blurb: string }[];
}

export interface Contact {
  id: string;
  transferido_para_nome?: string | null;
  funil_id?: string | null;
  transferido_em?: string | null;
  transferido_motivo?: string | null;
  recebido_de_nome?: string | null;
  recebido_em?: string | null;
  name: string;
  phone: string;
  stage: string;
  niche: string;
  deal_value: number;
  dossier: ContactDossier;
  recommended_product_id?: string | null;
  last_message_at?: string;
  created_at: string;
  email?: string;
  doc?: string;
  city?: string;
  notes?: string;
  origin_source?: string;
  origin_medium?: string;
  origin_campaign?: string;
  origin_content?: string;
  origin_term?: string;
  origin_gclid?: string;
  origin_ref?: string;
  origin_at?: string;
  sort_order?: number;
  updated_at?: string;
  /** Até quando regras e IA ficam pausadas neste contato (atendente assumiu). */
  ai_paused_until?: string | null;
  /** Número de WhatsApp da unidade por onde esta conversa acontece. */
  wa_numero_id?: string | null;
  /** Atendente responsável pela conversa (multiatendimento). Sem atendente = na fila. */
  atendente_id?: string | null;
  atendente_nome?: string | null;
  /** Setor do atendimento (Vendas, Financeiro…). Vazio = sem setor. */
  setor_id?: string | null;
  /** Quando o atendimento foi finalizado (reabre se o cliente escrever depois). */
  finalizada_em?: string | null;
}

export interface ChatMessage {
  id: string;
  contact_id: string;
  sender: 'client' | 'ai' | 'human' | 'system' | 'note'; // 'note' = nota interna, só a equipe vê
  agent_name?: string | null;
  body: string;
  meta?: {
    audioUrl?: string;
    imageUrl?: string;
    caption?: string;
    visionSummary?: string;
    transcription?: string;
    voiceProvider?: string;
    pix?: {
      brCode: string;
      qrDataUrl: string;
      amount: number;
      description: string;
      key: string;
    };
  };
  created_at: string;
}

export interface AgentItem {
  id: string;
  name: string;
  role: string;
  niche: string;
  system_prompt: string;
  tools: string[];
  skills?: string[];
  active: number;
  /** Quem criou (vazio = agente da unidade). */
  criado_por?: string | null;
  criado_por_nome?: string | null;
  /** A pessoa logada pode editar e apagar este agente. */
  podeMexer?: boolean;
  meu?: boolean;
}

export interface CompanyProfile {
  companyName: string;
  segment: string;
  whatWeDo: string;
  whoWeServe: string;
  differentials: string;
  toneOfVoice: string;
  blacklist: string[];
  forbiddenJargon: string[];
  serviceRules: string;
  businessHours: string;
  updatedAt?: string;
}

export interface AgentSkillItem {
  id: string;
  name: string;
  category: string;
  description: string;
  instructions: string;
  recommendedFor?: string[];
  sourceUrl?: string;
  importedAt?: string;
  criadoPor?: string | null;
  criadoPorNome?: string;
  podeMexer?: boolean;
  meu?: boolean;
}

export interface WorkflowItem {
  id: string;
  name: string;
  description: string;
  nodes: any[];
  edges: any[];
  active: number;
  updated_at: string;
}

export interface ProductItem {
  id: string;
  name: string;
  category: string;
  price: number;
  stock: number;
  min_stock?: number;
  supplier_id?: string | null;
  supplier_name?: string | null;
  description: string;
  pitch: string;
}

export interface SupplierItem {
  id: string;
  name: string;
  phone: string;
  category: string;
  notes: string;
}

export interface OrderItem {
  id: string;
  contact_id?: string | null;
  customer_name: string;
  product_id?: string | null;
  item_name: string;
  quantity: number;
  total_amount: number;
  op_stage: string;
  notes: string;
  sort_order?: number;
  updated_at?: string;
  created_at: string;
}

export interface KanbanHistoryItem {
  id: string;
  board: 'commercial' | 'operational';
  entity_id: string;
  entity_name: string;
  from_stage: string | null;
  to_stage: string;
  from_position?: number | null;
  to_position?: number | null;
  actor: string;
  note: string;
  meta?: Record<string, any>;
  created_at: string;
}

export interface ExpenseItem {
  id: string;
  title: string;
  category: string;
  amount: number;
  created_at: string;
}

export interface DailyCloseData {
  date: string;
  ordersCount: number;
  totalSales: number;
  totalExpenses: number;
  netProfit: number;
  lowStock: (ProductItem & { supplier_phone?: string | null })[];
  summaryText: string;
}

export interface ProposalItem {
  id: string;
  contact_id: string;
  contact_name?: string;
  product_id?: string | null;
  doc_type?: 'proposta' | 'contrato' | 'aviso';
  template_id?: string | null;
  a4_json?: string;
  title: string;
  amount: number;
  content_md: string;
  status: string;
  created_at: string;
}

export interface MeetingItem {
  id: string;
  contact_id: string;
  contact_name?: string;
  contact_phone?: string;
  agent_id?: string | null;
  agent_name?: string | null;
  deal_id?: string | null;
  title: string;
  scheduled_at: string;
  end_at?: string | null;
  duration_minutes?: number;
  meet_url: string;
  meet_status?: 'none' | 'created' | 'manual' | 'unavailable';
  notes: string;
  status: 'scheduled' | 'done' | 'canceled' | string;
  attendees?: { email: string; displayName?: string; responseStatus?: string }[];
  google_event_id?: string | null;
  google_calendar_id?: string | null;
  google_html_link?: string | null;
  source?: 'zapflow' | 'google';
  confirmation_sent_at?: string | null;
  cancel_reason?: string | null;
  updated_at?: string | null;
}

export interface GoogleCalendarStatus {
  configured: boolean;
  connected: boolean;
  email: string | null;
  clientIdMasked: string;
  clientId: string;
  hasClientSecret: boolean;
  redirectUri: string;
  selectedCalendarId: string;
  selectedCalendarSummary: string;
  calendars: { id: string; summary: string; primary?: boolean; timeZone?: string; accessRole?: string }[];
  lastSyncAt: string | null;
  lastSyncError: string | null;
  missingForLiveOAuth: string | null;
  automation: {
    autoCreateMeet: boolean;
    autoSendConfirmation: boolean;
    autoSendReschedule: boolean;
    autoSendCancel: boolean;
    allowAgentsReadAvailability: boolean;
    allowAgentsSchedule: boolean;
    allowAgentsReschedule: boolean;
    allowAgentsCancel: boolean;
    workHoursStart: string;
    workHoursEnd: string;
    slotDurationMinutes: number;
    timezone: string;
  };
}

export interface UnifiedMetrics {
  asOf: string;
  windowDays: number;
  finance: {
    accountsBalanceBrl: number;
    receivedBrl: number;
    billedBrl: number;
    paidExpensesBrl: number;
    expensesBrl: number;
    arOpenBrl: number;
    arOpenCount: number;
    arOverdueBrl: number;
    arOverdueCount: number;
    apOpenBrl: number;
    apOpenCount: number;
    apOverdueBrl: number;
    apOverdueCount: number;
    operatingResultBrl: number;
    operatingMarginPct: number | null;
    cashFlowNetBrl: number;
    healthScore: number | null;
    aiCostBrl: number | null;
    negotiatedBrl: number;
    activitySeries7d: { date: string; label: string; receivedBrl: number; billedBrl: number; expensesBrl: number }[];
  };
  commercial: {
    totalContacts: number;
    negotiationCount: number;
    negotiationValueBrl: number;
    closedDealsCount: number;
    closedDealsValueBrl: number;
    lostDealsCount: number;
    conversionRatePct: number | null;
  };
  orders: {
    total: number;
    validCount: number;
    activeCount: number;
    completedCount: number;
    canceledCount: number;
    totalBrl: number;
    todayCount: number;
    todayBrl: number;
    completionRatePct: number | null;
  };
  proposals: {
    total: number;
    draft: number;
    sent: number;
    accepted: number;
    rejected: number;
    openValueBrl: number;
    acceptedValueBrl: number;
    winRatePct: number | null;
    dailySeries7d: { date: string; count: number }[];
  };
  conversations: {
    totalContacts: number;
    totalConversations: number;
    awaitingReplyCount: number;
    messagesToday: number;
    messagesPeriod: number;
  };
  agenda: {
    total: number;
    scheduledCount: number;
    upcomingCount: number;
    todayCount: number;
    doneCount: number;
    canceledCount: number;
    googleConnected: boolean;
    googleEmail: string | null;
    googleCalendarName: string | null;
  };
  catalog: {
    totalProducts: number;
    activeProducts: number;
    lowStockCount: number;
  };
  tracking: {
    contactsWithOrigin: number;
    totalContacts: number;
    sdkActive: boolean;
    coveragePct: number;
    leakagesCount: number;
  };
  system: {
    whatsappConnected: boolean;
    aiConfigured: boolean;
    voiceReady: boolean;
    googleCalendarConnected: boolean;
    activeAgentsCount: number;
    totalAgentsCount: number;
    customToolsCount: number;
    publicApisCount: number;
    systemHealthPct: number;
  };
  byContactFinancial: Record<
    string,
    { billedBrl: number; receivedBrl: number; openBrl: number; overdueCount: number; ordersCount: number; paymentStatus: string }
  >;
  byOrderFinancial: Record<
    string,
    { status: string; billedBrl: number; receivedBrl: number; openBrl: number }
  >;
  sidebar: {
    inboxAwaiting: number;
    inboxTotal: number;
    kanbanActive: number;
    proposals: number;
    customers: number;
    meetingsUpcoming: number;
    financeAlerts: number;
    catalog: number;
  };
}

export interface NichePack {
  id: string;
  name: string;
  tagline: string;
  color: string;
  tools: string[];
  sampleTrigger: string;
}

export interface WhatsAppStatus {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected';
  qrDataUrl: string | null;
  connectedUser: { id: string; name: string } | null;
  lastError: string | null;
}

export interface BootstrapData {
  contacts: Contact[];
  agents: AgentItem[];
  importedAgentSkills?: AgentSkillItem[];
  /** Gerencia os agentes de todos, as ferramentas e as automações. */
  gereAgentes?: boolean;
  companyProfile?: CompanyProfile;
  workflows: WorkflowItem[];
  products: ProductItem[];
  proposals: ProposalItem[];
  meetings: MeetingItem[];
  suppliers: SupplierItem[];
  orders: OrderItem[];
  expenses: ExpenseItem[];
  customTools: CustomToolItem[];
  apiCatalog: ApiCatalogItem[];
  nichePlaybooks?: NichePlaybook[];
  crmModules?: { id: string; label: string; blurb: string }[];
  commercialStages: StageDef[];
  funis?: Funil[];
  operationalStages: StageDef[];
  kanbanHistory?: KanbanHistoryItem[];
  dailyClose: DailyCloseData;
  unifiedMetrics?: UnifiedMetrics;
  /** Versão da lista de clientes (para a tela só baixar de novo quando mudou). */
  contatosVersao?: string;
  googleCalendar?: GoogleCalendarStatus;
  packs: NichePack[];
  activePacks: string[];
  whatsapp: WhatsAppStatus;
  voiceConfig: {
    engine: string;
    defaultVoice: string;
    elevenLabsKey: string;
    elevenLabsVoiceId: string;
    voiceStudioUrl: string;
    autoVoiceReply: boolean;
  };
  voiceStatus: {
    online: boolean;
    engine: string;
    voices: { id: string; name: string }[];
    detail: string;
  };
  pixConfig: {
    key: string;
    merchantName: string;
    city: string;
  };
  aiConfig: {
    provider: string;
    model: string;
    apiKey: string;
    baseUrl: string;
    autoReply: boolean;
    autoDossier: boolean;
    hasKey: boolean;
  };
  systemConfig?: {
    operatorName: string;
    operatorEmail: string;
    operatorRole?: string;
    operatorPhone?: string;
    operatorBio?: string;
    operatorAvatar?: string;
    systemName: string;
    appUrl?: string;
    proposalValidityDays?: number;
    defaultNiche?: string;
  };
  workspace: {
    businessName?: string;
    ownerName?: string;
    tone?: string;
  };
  mcp: {
    endpoint: string;
    token: string;
    toolsCount: number;
  };
}
