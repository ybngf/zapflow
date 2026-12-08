import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Dumbbell,
  FileText,
  Flame,
  Github,
  GitBranch,
  Globe,
  GripVertical,
  ImagePlus,
  Inbox,
  KeyRound,
  Layers,
  MessagesSquare,
  Network,
  LayoutGrid,
  Users,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Mic,
  Moon,
  Package,
  PanelRightClose,
  PanelRightOpen,
  PawPrint,
  Pencil,
  Plug,
  Plus,
  Printer,
  QrCode,
  Radar,
  RefreshCw,
  Scissors,
  Search,
  Send,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Square,
  Stethoscope,
  Sun,
  Trash2,
  Truck,
  UserPlus,
  UsersRound,
  UtensilsCrossed,
  Video,
  Volume2,
  Wallet,
  Wrench,
  X,
  Menu,
  StickyNote,
  ChevronDown,
  ListChecks,
  Gauge,
  FileSignature,
  CalendarRange,
  LockKeyhole,
  Heart,
} from 'lucide-react';
import type { AgentSkillItem, BootstrapData, ChatMessage, Contact, OrderItem } from './types';
import { VoiceMessagePlayer } from './components/VoiceMessagePlayer';
import { ZapFlowLogo } from './components/ZapFlowLogo';
import { fecharCortina, pedirBoasVindas, telaPronta, trocarDeAmbiente, useEntradaDaTela } from './lib/animacoes';
import { TelaCarregando } from './components/BoasVindas';
import { marcarNovidadesVistas, novidadesPendentes } from './components/Novidades';
import { abrirPrimeiraConta, marcarPrimeiraConta, primeiraContaPendente, type FimPrimeiraConta } from './components/PrimeiraConta';
import { destaqueAtual, mostrarDestaque } from './components/Destaque';
import { emitZapFlowSync, subscribeZapFlowSync } from './lib/liveSync';
import { AGENT_SKILLS } from './agent-skills';
import type { SystemSubTab } from './components/ConnectionsHub';
import { AvisosSino } from './components/AvisosSino';
import { CronometroTopo } from './components/Horas';
import { copyToClipboard } from './lib/clipboard';
import { OnboardingWizard } from './components/OnboardingWizard';
import { AutoReplyPanel } from './components/AutoReplyPanel';
import { TextoWhatsapp, Selo, EtiquetaAutomatica, EtiquetaIa, rotuloDia, mesmoDia, hora as horaWa } from './components/WhatsAppChat';
import { AuthGate, type AuthUser } from './components/AuthGate';
import { RedeSwitcher } from './components/RedeSwitcher';
import { RedeModule } from './components/RedeModule';
import { CentralMultiempresa, EscolhaEntrada } from './components/CentralMultiempresa';
import { ChatInterno, useChatNaoLidas } from './components/ChatInterno';
import { GerenciarSetores, PainelCentral, TrilhoDeSetores, useCentralAtendimento, type SetorFiltro } from './components/CentralAtendimento';
import { MapaDaUnidade } from './components/MapaModule';
import { PainelUnidade } from './components/PainelUnidade';
import { MaisItens, useAosPoucos } from './components/ui/AosPoucos';
import { carregarEu, carregarRede, conversaPedida, definirEntrada, entradaDaSessao, entradaLembrada, entrarNaOperacao, pediuEntrarNaOperacao, podeNoCargo, temEspecialNoCargo, veValores as veValoresNoCargo, useEu, useRede, veCard, type Entrada } from './lib/rede';
import {
  openDailyCloseExecutiveReport,
  openDashboardExecutiveReport,
  openProposalsExecutiveReport,
} from './lib/executive-report-pdf';
import { restoreSavedThemeOnBoot } from './lib/pagecraft-themes';
import { carregarFotos } from './lib/fotos';
import { MeuPerfil } from './components/MeuPerfil';
import { FaixaVerComo } from './components/FaixaVerComo';
import { Avatar } from './components/ui/Kit';

// Cada tela pesada vira um arquivo JS separado, baixado só quando a tela é aberta.
// Antes tudo ia num JS único de ~1,25 MB no primeiro acesso.
// Depois de uma atualização os arquivos antigos somem: quem estava com o app aberto recarrega a
// página uma vez (em vez de ficar com a tela branca). Se mesmo assim falhar, o erro aparece.
function lazyNamed<M, K extends keyof M>(load: () => Promise<M>, key: K): M[K] {
  return React.lazy(async () => {
    try {
      const mod = await load();
      sessionStorage.removeItem('zf-chunk-reload');
      return { default: mod[key] as React.ComponentType<any> };
    } catch (err) {
      if (!sessionStorage.getItem('zf-chunk-reload')) {
        sessionStorage.setItem('zf-chunk-reload', '1');
        window.location.reload();
        return new Promise<never>(() => {});
      }
      throw err;
    }
  }) as unknown as M[K];
}
const WorkflowCanvas = lazyNamed(() => import('./components/WorkflowCanvas'), 'WorkflowCanvas');
const CustomersModule = lazyNamed(() => import('./components/CustomersModule'), 'CustomersModule');
const ProcessosModule = lazyNamed(() => import('./components/ProcessosModule'), 'ProcessosModule');
const GestaoModule = lazyNamed(() => import('./components/GestaoModule'), 'GestaoModule');
const ContratosModule = lazyNamed(() => import('./components/ContratosModule'), 'ContratosModule');
const MesaModule = lazyNamed(() => import('./components/MesaModule'), 'MesaModule');
const EquipeOperacao = lazyNamed(() => import('./components/EquipeOperacao'), 'EquipeOperacao');
const TrackingModule = lazyNamed(() => import('./components/TrackingModule'), 'TrackingModule');
const FinanceModule = lazyNamed(() => import('./components/FinanceModule'), 'FinanceModule');
const KanbanModule = lazyNamed(() => import('./components/KanbanModule'), 'KanbanModule');
const AgendaModule = lazyNamed(() => import('./components/AgendaModule'), 'AgendaModule');
const CatalogModule = lazyNamed(() => import('./components/CatalogModule'), 'CatalogModule');
const NicheCrmHub = lazyNamed(() => import('./components/NicheCrmHub'), 'NicheCrmHub');
const ConsultChat = lazyNamed(() => import('./components/ConsultChat'), 'ConsultChat');
const ProposalsModule = lazyNamed(() => import('./components/ProposalsModule'), 'ProposalsModule');
const OperationsRoom = lazyNamed(() => import('./components/OperationsRoom'), 'OperationsRoom');
import type { OpsSubTab } from './components/OperationsRoom';
// Andar da rede: a operação de todas as unidades (placar, fila, território) e o cadastro dela.
type RedeSecao = 'placar' | 'fila' | 'territorio' | 'empresas' | 'pessoas' | 'cargos' | 'auditoria';
const TITULO_REDE: Record<RedeSecao, [string, string]> = {
  placar: ['Placar das unidades', 'Cada unidade numa linha: quem está esperando, quanto fechou, a meta e se o WhatsApp está de pé. As que pedem atenção ficam em cima.'],
  fila: ['Fila da rede', 'Todas as conversas esperando resposta, de todas as unidades, da mais antiga para a mais nova.'],
  territorio: ['Território', 'Onde estão os clientes de cada unidade e a área que cada uma atende.'],
  empresas: ['Empresas e unidades', 'Abriu uma loja em outro lugar? Cadastre aqui. Cada unidade tem o próprio banco: clientes, conversas e financeiro de uma nunca aparecem na outra. Com duas ou mais, você ganha a Central multiempresa.'],
  pessoas: ['Pessoas', 'Quem entra no sistema, em quais unidades e com qual cargo.'],
  cargos: ['Cargos', 'O que cada cargo pode ver e fazer. Toda pessoa da equipe tem um.'],
  auditoria: ['Auditoria', 'Tudo que a equipe fez, em ordem. Nada aqui pode ser alterado nem apagado.'],
};
const PedagioModule = lazyNamed(() => import('./components/PedagioModule'), 'PedagioModule');
const ConnectionsHub = lazyNamed(() => import('./components/ConnectionsHub'), 'ConnectionsHub');
import {
  AudioWave,
  EnergyBar,
  LiquidWave,
  RingGauge,
  SegmentBlocks,
  SparkCurve,
  WeekPillBars,
} from './components/BentoWidgets';

type NavTab = 'mesa' | 'equipe' | 'dashboard' | 'gestao' | 'contratos' | 'inbox' | 'kanban' | 'proposals' | 'customers' | 'processos' | 'tracking' | 'cash' | 'workflow' | 'agents' | 'operations' | 'catalog' | 'meetings' | 'connections' | 'pedagio' | 'rede' | 'chat';
type AgentsSubTab = 'consulta' | 'mapa' | 'biblioteca' | 'conectadas' | 'agentes' | 'skills';
type ConnSubTab = 'wa' | 'voice' | 'ai' | 'mcp';
type CashSubTab = 'visao' | 'pix' | 'custos' | 'estoque' | 'previa';

const NAV_TABS: NavTab[] = [
  'mesa',
  'equipe',
  'dashboard',
  'gestao',
  'inbox',
  'kanban',
  'proposals',
  'contratos',
  'customers',
  'processos',
  'tracking',
  'cash',
  'workflow',
  'agents',
  'operations',
  'catalog',
  'meetings',
  'connections',
  'pedagio',
  'rede',
  'chat',
];
const AGENTS_SUBS: AgentsSubTab[] = ['consulta', 'mapa', 'biblioteca', 'conectadas', 'agentes', 'skills'];
const CONN_SUBS: ConnSubTab[] = ['wa', 'voice', 'ai', 'mcp'];
const CASH_SUBS: CashSubTab[] = ['visao', 'pix', 'custos', 'estoque', 'previa'];
const NAV_STORAGE_KEY = 'zapflow-nav';

function loadNavState(): {
  tab: NavTab;
  agentsSubTab: AgentsSubTab;
  connSubTab: ConnSubTab;
  cashSubTab: CashSubTab;
} {
  try {
    const raw = JSON.parse(localStorage.getItem(NAV_STORAGE_KEY) || '{}');
    return {
      tab: NAV_TABS.includes(raw.tab) ? raw.tab : 'mesa',
      agentsSubTab: AGENTS_SUBS.includes(raw.agentsSubTab) ? raw.agentsSubTab : 'consulta',
      connSubTab: CONN_SUBS.includes(raw.connSubTab) ? raw.connSubTab : 'wa',
      cashSubTab: CASH_SUBS.includes(raw.cashSubTab) ? raw.cashSubTab : 'visao',
    };
  } catch {
    return { tab: 'mesa', agentsSubTab: 'consulta', connSubTab: 'wa', cashSubTab: 'visao' };
  }
}

const OP_STAGES: { id: OrderItem['op_stage']; label: string }[] = [
  { id: 'recebido', label: 'Pedido recebido' },
  { id: 'preparo', label: 'Em preparo / execução' },
  { id: 'entrega', label: 'Em entrega / envio' },
  { id: 'concluido', label: 'Entregue / Concluído' },
];

const STAGES: { id: Contact['stage']; label: string }[] = [
  { id: 'novo', label: 'Novo' },
  { id: 'qualificacao', label: 'Em análise' },
  { id: 'proposta', label: 'Proposta' },
  { id: 'reuniao', label: 'Reunião' },
  { id: 'fechado', label: 'Fechado' },
];

const SCREEN_META: Record<NavTab, { overline: string; title: string; subtitle: string }> = {
  mesa: { overline: 'Meu dia', title: 'Minha mesa', subtitle: '' },
  equipe: { overline: 'Equipe', title: 'Calendário e mural', subtitle: '' },
  dashboard: { overline: 'Visão Geral', title: 'Painel da unidade', subtitle: '' },
  inbox: { overline: 'Atendimento', title: 'Conversas', subtitle: '' },
  kanban: { overline: 'Pipeline', title: 'Funil', subtitle: '' },
  proposals: { overline: 'Comercial', title: 'Propostas', subtitle: '' },
  customers: { overline: 'Carteira', title: 'Clientes', subtitle: '' },
  processos: { overline: 'Operação', title: 'Processos', subtitle: '' },
  gestao: { overline: 'Gestão', title: 'Central de gestão', subtitle: '' },
  contratos: { overline: 'Comercial', title: 'Contratos', subtitle: '' },
  tracking: { overline: 'Aquisição', title: 'Rastreamento', subtitle: '' },
  cash: { overline: 'Financeiro', title: 'Financeiro', subtitle: '' },
  workflow: { overline: 'Automação', title: 'Fluxograma', subtitle: '' },
  agents: { overline: 'Sistema', title: 'Consulta', subtitle: '' },
  operations: { overline: 'Unidade', title: 'Sala ao vivo', subtitle: '' },
  catalog: { overline: 'Ofertas', title: 'Catálogo', subtitle: '' },
  meetings: { overline: 'Compromissos', title: 'Agenda', subtitle: '' },
  connections: { overline: 'Sistema', title: 'Configurações', subtitle: '' },
  pedagio: { overline: 'Comunidade', title: 'Obrigado', subtitle: '' },
  rede: { overline: 'Equipe', title: 'Equipe', subtitle: '' },
  chat: { overline: 'Equipe', title: 'Chat da equipe', subtitle: '' },
};

/** Foto mandada pelo cliente chega borrada: ninguém é pego de surpresa por imagem imprópria na tela. */
function ImagemRecebida({ src, alt, borrada }: { src: string; alt: string; borrada: boolean }) {
  const [visivel, setVisivel] = useState(!borrada);
  if (!visivel) {
    return (
      <button type="button" className="chat-img-oculta" onClick={() => setVisivel(true)} aria-label="Mostrar imagem recebida">
        <img className="chat-img" src={src} alt="" aria-hidden="true" />
        <span>Ver imagem</span>
      </button>
    );
  }
  return (
    <a href={src} target="_blank" rel="noreferrer">
      <img className="chat-img" src={src} alt={alt} />
    </a>
  );
}

export default function App() {
  const initialNav = useMemo(() => loadNavState(), []);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('zapflow-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  useEffect(() => {
    restoreSavedThemeOnBoot();
  }, []);
  // Trocou de unidade clicando no prédio dela no mapa: abre direto dentro da operação.
  const [entrarDireto] = useState(() => pediuEntrarNaOperacao());
  const [clienteParaAbrir, setClienteParaAbrir] = useState<string | null>(null);
  const [processoParaAbrir, setProcessoParaAbrir] = useState<string | null>(null);
  // Veio da Gestão de outra unidade (entrou nesta para abrir um processo ou cliente).
  useEffect(() => {
    const t = sessionStorage.getItem('zf-abrir-depois');
    if (!t) return;
    sessionStorage.removeItem('zf-abrir-depois');
    try {
      const ir = JSON.parse(t) as { tipo: string; id: string };
      if (ir.tipo === 'processo') setProcessoParaAbrir(ir.id);
      else if (ir.tipo === 'cliente') setClienteParaAbrir(ir.id);
    } catch {}
  }, []);
  const [tab, setTab] = useState<NavTab>(() => {
    if (entrarDireto) return 'operations';
    const qp = new URLSearchParams(window.location.search).get('tab');
    if (qp && NAV_TABS.includes(qp as NavTab)) return qp as NavTab;
    // Equipe é de passagem: entrar numa unidade sempre abre o trabalho do dia.
    return initialNav.tab === 'rede' ? 'mesa' : initialNav.tab;
  });
  const [dashDays, setDashDays] = useState<number>(30);
  const [systemSubTab, setSystemSubTab] = useState<SystemSubTab>('provedores');
  const [systemGroup, setSystemGroup] = useState<string>(() => {
    return new URLSearchParams(window.location.search).get('group') || 'whatsapp';
  });
  const [authChecked, setAuthChecked] = useState(false);
  const [authInitialized, setAuthInitialized] = useState(true);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [onboardingStart, setOnboardingStart] = useState<'perfil' | 'whatsapp'>('perfil');
  const [data, setData] = useState<BootstrapData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [consultPrompt, setConsultPrompt] = useState('');
  const [selectedContactId, setSelectedContactId] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [composerText, setComposerText] = useState('');
  const composerRef = useRef<HTMLInputElement>(null);
  const [sendMode, setSendMode] = useState<'human' | 'simulate_client' | 'nota'>('simulate_client');
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [newContactName, setNewContactName] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [showNewContact, setShowNewContact] = useState(false);
  const [showAutoReply, setShowAutoReply] = useState(false);

  const [newAgentName, setNewAgentName] = useState('');
  const [newAgentRole, setNewAgentRole] = useState('sdr');
  const [newAgentNiche, setNewAgentNiche] = useState('geral');
  const [newAgentPrompt, setNewAgentPrompt] = useState('');
  const [editingAgentId, setEditingAgentId] = useState<string | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [skillSearch, setSkillSearch] = useState('');
  const [skillCategoryFilter, setSkillCategoryFilter] = useState('Todas');
  const [skillsAgentFilter, setSkillsAgentFilter] = useState('todos');
  const [savingSkillAgents, setSavingSkillAgents] = useState<string[]>([]);
  const skillSavesInFlight = useRef(new Set<string>());
  const [skillSaveError, setSkillSaveError] = useState('');
  const [githubSkillUrl, setGithubSkillUrl] = useState('');
  const [githubSkillPreview, setGithubSkillPreview] = useState<AgentSkillItem | null>(null);
  const [githubSkillError, setGithubSkillError] = useState('');
  const [githubSkillBusy, setGithubSkillBusy] = useState(false);
  const [showGithubImport, setShowGithubImport] = useState(false);

  const [newProdName, setNewProdName] = useState('');
  const [newProdCat, setNewProdCat] = useState('Serviço');
  const [newProdPrice, setNewProdPrice] = useState('990');
  const [newProdStock, setNewProdStock] = useState('-1');
  const [newProdDesc, setNewProdDesc] = useState('');

  const [meetTitle, setMeetTitle] = useState('Reunião de alinhamento');
  const [meetDate, setMeetDate] = useState(() => new Date(Date.now() + 86400000).toISOString().slice(0, 16));
  const [meetContactId, setMeetContactId] = useState('');

  const [aiProvider, setAiProvider] = useState('openai');
  const [aiModel, setAiModel] = useState('gpt-5-mini');
  const [aiKey, setAiKey] = useState('');
  const [aiAutoReply, setAiAutoReply] = useState(true);

  // Bloco 1: Busca, Áudio & Pix
  const [contactSearch, setContactSearch] = useState('');
  const [sendingAudio, setSendingAudio] = useState(false);
  const [showPixBar, setShowPixBar] = useState(false);
  const [pixAmount, setPixAmount] = useState('');
  const [pixDesc, setPixDesc] = useState('');

  const [voiceEngine, setVoiceEngine] = useState('builtin');
  const [voiceDefault, setVoiceDefault] = useState('pt-BR-ThalitaMultilingualNeural');
  const [elevenKey, setElevenKey] = useState('');
  const [elevenVoiceId, setElevenVoiceId] = useState('');
  const [vsUrl, setVsUrl] = useState('http://127.0.0.1:3900');

  const [pixKey, setPixKey] = useState('');
  const [pixMerchant, setPixMerchant] = useState('ZAPFLOW');
  const [pixCity, setPixCity] = useState('SAO PAULO');

  // Bloco 2: Funil Operacional, Estoque, Fornecedores & Caixa
  const [funnelMode, setFunnelMode] = useState<'comercial' | 'operacional'>('comercial');
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [ordCustomer, setOrdCustomer] = useState('');
  const [ordProdId, setOrdProdId] = useState('');
  const [ordQty, setOrdQty] = useState('1');
  const [ordNotes, setOrdNotes] = useState('');

  const [newProdMinStock, setNewProdMinStock] = useState('5');
  const [newProdSupplierId, setNewProdSupplierId] = useState('');

  const [expTitle, setExpTitle] = useState('');
  const [expCat, setExpCat] = useState('Operacional');
  const [expAmount, setExpAmount] = useState('');

  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supCat, setSupCat] = useState('Fornecedor');
  const [ownerWhatsApp, setOwnerWhatsApp] = useState('');

  // Universal: Etapas editáveis, APIs Customizadas & Calendário Mensal
  const [editingStages, setEditingStages] = useState(false);
  const [newStageLabel, setNewStageLabel] = useState('');
  const [toolName, setToolName] = useState('');
  const [toolMethod, setToolMethod] = useState('GET');
  const [toolUrl, setToolUrl] = useState('');
  const [toolDesc, setToolDesc] = useState('');
  const [toolTestInput, setToolTestInput] = useState('');
  const [toolTestResult, setToolTestResult] = useState<string>('');

  // Organização limpa: sub-abas e formulários sob demanda
  const [agentsSubTab, setAgentsSubTab] = useState<AgentsSubTab>(initialNav.agentsSubTab);
  const [apiNicheFilter, setApiNicheFilter] = useState<string>('todos');
  const [apiSearch, setApiSearch] = useState('');
  const [apiCategory, setApiCategory] = useState('Todas');
  const [testingApiId, setTestingApiId] = useState<string | null>(null);
  const [apiTestOutput, setApiTestOutput] = useState<{
    id: string;
    name: string;
    ok: boolean;
    status?: number;
    ms?: number;
    preview: string;
  } | null>(null);
  const [showNewToolForm, setShowNewToolForm] = useState(false);
  const [showNewAgentForm, setShowNewAgentForm] = useState(false);
  const [showNewProdForm, setShowNewProdForm] = useState(false);
  const [cashSubTab, setCashSubTab] = useState<CashSubTab>(initialNav.cashSubTab);
  const [connSubTab, setConnSubTab] = useState<ConnSubTab>(initialNav.connSubTab);
  const [showNewExpForm, setShowNewExpForm] = useState(false);
  const [showNewSupForm, setShowNewSupForm] = useState(false);
  const [showNewMeetForm, setShowNewMeetForm] = useState(false);
  const [sidebarMiniPref, setSidebarMini] = useState(false);
  // Até 1024px a barra lateral vira gaveta: abre pelo botão de menu no topo, sempre inteira.
  const [telaEstreita, setTelaEstreita] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 1024px)').matches);
  const [menuAberto, setMenuAberto] = useState(false);
  const sidebarMini = sidebarMiniPref && !telaEstreita;
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1024px)');
    const mudou = () => {
      setTelaEstreita(mq.matches);
      if (!mq.matches) setMenuAberto(false);
    };
    mq.addEventListener('change', mudou);
    return () => mq.removeEventListener('change', mudou);
  }, []);
  useEffect(() => {
    if (!menuAberto) return;
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && setMenuAberto(false);
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [menuAberto]);
  const [showContactPanel, setShowContactPanel] = useState(true);
  // No celular a lista e a conversa ocupam a tela inteira, uma de cada vez.
  const [mobileConversationOpen, setMobileConversationOpen] = useState(false);
  const [recordingMic, setRecordingMic] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [openPanels, setOpenPanels] = useState<Record<string, boolean>>({});
  const [dragContactId, setDragContactId] = useState<string | null>(null);
  const [dragOrderId, setDragOrderId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<string | null>(null);
  const isOpen = (key: string) => Boolean(openPanels[key]);
  const togglePanel = (key: string) => setOpenPanels((prev) => ({ ...prev, [key]: !prev[key] }));

  // Atalhos rápidos configuráveis pelo usuário no rodapé da Sidebar
  const ALL_QUICK_ACTIONS = [
    { id: 'order', label: 'Novo pedido' },
    { id: 'contact', label: 'Novo contato' },
    { id: 'meeting', label: 'Nova reunião' },
    { id: 'pix', label: 'Pix & Caixa' },
    { id: 'api', label: 'Conectar API' },
  ];
  const [quickActionIds, setQuickActionIds] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('zapflow-quick-actions') || '[]');
      if (Array.isArray(saved) && saved.length > 0) return saved;
    } catch {}
    return ['order', 'contact'];
  });
  const toggleQuickAction = (id: string) => {
    setQuickActionIds((prev) => {
      const next = prev.includes(id) ? (prev.length > 1 ? prev.filter((x) => x !== id) : prev) : [...prev, id];
      localStorage.setItem('zapflow-quick-actions', JSON.stringify(next));
      return next;
    });
  };
  const runQuickAction = (id: string) => {
    if (id === 'order') {
      setTab('kanban');
      setShowNewOrder(true);
    } else if (id === 'contact') {
      setTab('inbox');
      setShowNewContact(true);
    } else if (id === 'meeting') {
      setTab('meetings');
      setShowNewMeetForm(true);
    } else if (id === 'pix') {
      setTab('cash');
      setCashSubTab('pix');
    } else if (id === 'api') {
      setTab('agents');
      setAgentsSubTab('conectadas');
      setShowNewToolForm(true);
    }
  };

  // Indicadores econômicos BCB/Câmbio carregados sob demanda via APIs integradas
  const [marketPulse, setMarketPulse] = useState<{ usd?: string; selic?: string; loading?: boolean }>({});
  const loadMarketPulse = async () => {
    setMarketPulse((p) => ({ ...p, loading: true }));
    try {
      const [rUsd, rSelic] = await Promise.all([
        fetch('/api/custom-tools/awesome-cambio/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: 'USD-BRL' }) }).then((r) => r.json()).catch(() => null),
        fetch('/api/custom-tools/brasilapi-taxas/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: '' }) }).then((r) => r.json()).catch(() => null),
      ]);
      let usd = '—';
      let selic = '—';
      try {
        const u = JSON.parse(rUsd?.preview || '{}');
        if (u?.USDBRL?.bid) usd = `R$ ${Number(u.USDBRL.bid).toFixed(2)}`;
      } catch {}
      try {
        const t = JSON.parse(rSelic?.preview || '[]');
        const s = Array.isArray(t) ? t.find((x: any) => String(x.nome).toUpperCase() === 'SELIC') : null;
        if (s?.valor) selic = `${s.valor}% a.a.`;
      } catch {}
      setMarketPulse({ usd, selic, loading: false });
      showToast('Indicadores financeiros atualizados ao vivo');
    } catch {
      setMarketPulse({ loading: false });
    }
  };

  const apiTargetLabel = (cat: string) => {
    if (cat.includes('Financeiro')) return 'Atua no Financeiro';
    if (cat.includes('Jurídico')) return 'Atua nas Conversas';
    if (cat.includes('Endereços') || cat.includes('Agenda')) return 'Atua na Agenda & Pedidos';
    if (cat.includes('Produtos') || cat.includes('Veículos')) return 'Atua no Catálogo';
    return 'Atua nos Agentes IA';
  };

  const startMicRecording = async () => {
    if (!selectedContactId) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('O microfone só funciona com HTTPS. Acesse o ZapFlow por um domínio com HTTPS (ou pelo próprio computador em 127.0.0.1).');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      recChunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) recChunksRef.current.push(e.data);
      };
      mediaRecRef.current = rec;
      rec.start();
      setRecordingMic(true);
      setRecSeconds(0);
      recTimerRef.current = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
    } catch {
      showToast('Permita o uso do microfone no navegador para gravar sua voz');
    }
  };

  const stopMicRecording = (send: boolean) => {
    const rec = mediaRecRef.current;
    if (recTimerRef.current) {
      clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    setRecordingMic(false);
    if (!rec) return;
    rec.onstop = async () => {
      rec.stream.getTracks().forEach((t) => t.stop());
      if (!send || recChunksRef.current.length === 0 || !selectedContactId) return;
      setUploadingMedia(true);
      try {
        const blob = new Blob(recChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        const dataUrl: string = await new Promise((resolve) => {
          const fr = new FileReader();
          fr.onloadend = () => resolve(String(fr.result || ''));
          fr.readAsDataURL(blob);
        });
        const r = await fetch(`/api/contacts/${selectedContactId}/audio-upload`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dataUrl, mode: sendMode }),
        });
        const out = await r.json();
        if (out.ok) {
          await loadMessages(selectedContactId);
          showToast('Seu áudio foi enviado na conversa!');
        }
      } finally {
        setUploadingMedia(false);
      }
    };
    rec.stop();
  };

  const handleUploadImageFile = async (file: File) => {
    if (!selectedContactId || !file.type.startsWith('image/')) return;
    setUploadingMedia(true);
    try {
      const dataUrl: string = await new Promise((resolve) => {
        const fr = new FileReader();
        fr.onloadend = () => resolve(String(fr.result || ''));
        fr.readAsDataURL(file);
      });
      const r = await fetch(`/api/contacts/${selectedContactId}/image-upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl, caption: composerText.trim(), mode: sendMode }),
      });
      const out = await r.json();
      if (out.ok) {
        setComposerText('');
        await loadMessages(selectedContactId);
        showToast(out.vision?.ok ? 'Foto analisada pela Visão IA!' : 'Foto enviada na conversa');
      }
    } finally {
      setUploadingMedia(false);
    }
  };

  const renderAgentAvatar = (name: string, idx: number) => {
    const palettes = [
      ['#6366f1', '#4338ca'],
      ['#0ea5e9', '#1d4ed8'],
      ['#10b981', '#047857'],
      ['#f97316', '#c2410c'],
    ];
    const [c1, c2] = palettes[idx % palettes.length];
    const initials = name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'ZF';
    return (
      <span
        className="agent-avatar-svg"
        style={{
          background: `linear-gradient(135deg, ${c1}, ${c2})`,
          color: '#ffffff',
          fontWeight: 800,
          fontSize: 13.5,
          letterSpacing: '-0.02em',
        }}
        title={name}
      >
        {initials}
      </span>
    );
  };

  const toggleTheme = () => {
    document.documentElement.classList.add('sem-transicao');
    setTheme((t) => (t === 'light' ? 'dark' : 'light'));
    requestAnimationFrame(() => {
      requestAnimationFrame(() => document.documentElement.classList.remove('sem-transicao'));
    });
  };

  const [calMonth, setCalMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [selectedDay, setSelectedDay] = useState(() => new Date().toISOString().slice(0, 10));

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('zapflow-theme', theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(
      NAV_STORAGE_KEY,
      JSON.stringify({ tab, agentsSubTab, connSubTab, cashSubTab }),
    );
  }, [tab, agentsSubTab, connSubTab, cashSubTab]);

  // A tela aberta fica na URL (?tab=...): o link pode ser compartilhado e o Voltar do navegador
  // volta para a tela anterior em vez de sair do app. A 1ª sincronização só corrige a URL.
  const firstNavSync = useRef(true);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('tab') !== tab) {
      url.searchParams.set('tab', tab);
      window.history[firstNavSync.current ? 'replaceState' : 'pushState']({ tab }, '', url);
    }
    firstNavSync.current = false;
  }, [tab]);

  useEffect(() => {
    const onPop = () => {
      const t = new URLSearchParams(window.location.search).get('tab');
      setTab(t && NAV_TABS.includes(t as NavTab) ? (t as NavTab) : 'dashboard');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const rede = useRede();
  const eu = useEu();
  // Recarrega as permissões a cada login (antes rodava só ao abrir a página: quem entrava
  // pela tela de login ficava sem cargo carregado e via o menu inteiro).
  useEffect(() => {
    if (!authUser) return;
    carregarEu().catch(() => {});
    carregarFotos(true);
  }, [authUser]);
  const [perfilAberto, setPerfilAberto] = useState(false);
  // Cada tela fica presa a um módulo do cargo. O servidor recusa de qualquer
  // jeito; aqui é só para não mostrar porta que não abre.
  const MODULO_DA_ABA: Partial<Record<NavTab, string[]>> = {
    dashboard: ['painel'],
    gestao: ['painel'],
    inbox: ['conversas'],
    kanban: ['funil'],
    proposals: ['propostas'],
    contratos: ['contratos'],
    customers: ['clientes'],
    processos: ['processos'],
    tracking: ['rastreamento'],
    meetings: ['agenda'],
    cash: ['financeiro'],
    catalog: ['catalogo'],
    agents: ['consulta', 'agentes'],
    workflow: ['agentes'],
    operations: ['painel'],
    connections: ['configuracoes'],
    pedagio: ['configuracoes'],
  };
  const podeRede = eu.dono || eu.gerenciaEquipe || eu.verAuditoria || rede.dono;
  // O andar da rede aparece para quem tem mais de uma unidade (ou é o dono) ou cuida do cadastro.
  const totalUnidades = rede.empresas.reduce((n, e) => n + e.unidades.filter((u) => u.status === 'ativa').length, 0);
  // Dono com mais de uma unidade tem a Central; quem não é dono e tem várias escolhe em qual entrar.
  const multiDono = rede.carregado && rede.dono && totalUnidades > 1;
  const escolheUnidade = rede.carregado && !rede.dono && totalUnidades > 1;
  // Sala ao vivo (mapa e planta com a equipe) é permissão do cargo; a Ficha da empresa é de quem edita as configurações.
  const veSala = temEspecialNoCargo(eu, 'ver_sala_ao_vivo');
  const veFicha = podeNoCargo(eu, 'configuracoes', 'editar');
  // Gestão é ferramenta de quem toca a unidade: o dono, quem gerencia a equipe e o Financeiro (a visão dele).
  const veGestao = !eu.carregado || eu.dono || eu.gerenciaEquipe || podeNoCargo(eu, 'financeiro');
  const podeAba = (t: NavTab) =>
    t === 'chat' || t === 'mesa' || t === 'equipe' ? true : t === 'rede' ? podeRede : t === 'operations' ? veSala || veFicha : t === 'gestao' ? veGestao : (MODULO_DA_ABA[t] || []).some((m) => podeNoCargo(eu, m));
  const chatNaoLidas = useChatNaoLidas(Boolean(authUser), true);
  // Mural sem ciência + convites sem resposta: o número em "Calendário e mural".
  const [equipePendentes, setEquipePendentes] = useState(0);
  useEffect(() => {
    if (!authUser) return;
    let vivo = true;
    const ler = () =>
      fetch('/api/equipe/pendentes', { credentials: 'include' })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => vivo && j && setEquipePendentes(Number(j.total || 0)))
        .catch(() => {});
    ler();
    const t = window.setInterval(ler, 60_000);
    return () => {
      vivo = false;
      window.clearInterval(t);
    };
  }, [authUser, tab]);
  // A Rede mora dentro de Sua Operação. Links antigos (?tab=rede) caem lá.
  // Sua Operação abre no mapa: a empresa aparece lá e um clique entra na operação (a planta).
  const [opsSubTab, setOpsSubTabCru] = useState<OpsSubTab>(() => (entrarDireto ? 'planta' : 'mapa'));
  const [saindoDaOperacao, setSaindoDaOperacao] = useState(false);
  const setOpsSubTab = (t: OpsSubTab) => {
    setSaindoDaOperacao(false);
    setOpsSubTabCru(t);
  };
  const entrarNaUnidade = (id: string) => {
    entrarNaOperacao(id, rede.unidadeAtual?.id, () => setOpsSubTab('planta')).catch((e) => showToast((e as Error).message));
  };
  // O que esta pessoa enxerga no andar da rede (a ordem é a da barra lateral).
  const [redeSecao, setRedeSecao] = useState<RedeSecao>(() => (localStorage.getItem('zf-rede-secao') as RedeSecao) || 'pessoas');
  // Quem acabou de criar a 2ª unidade continua na tela até sair dela: o assistente dos padrões
  // abre ali mesmo (antes a tela pulava para Pessoas e o assistente sumia junto).
  const naTelaDeEmpresas = tab === 'rede' && redeSecao === 'empresas';
  const secoesCadastro: RedeSecao[] = [
    ...(eu.gerenciaEquipe || rede.dono ? (['pessoas', 'cargos'] as RedeSecao[]) : []),
    ...(eu.dono || eu.verAuditoria ? (['auditoria'] as RedeSecao[]) : []),
    // Empresa de uma unidade só: é daqui que ela abre a segunda (e passa a ter a Central).
    ...(rede.dono && (!multiDono || naTelaDeEmpresas) ? (['empresas'] as RedeSecao[]) : []),
  ];
  const secoesRede = secoesCadastro;
  const temRail = podeAba('operations') || (podeAba('rede') && secoesRede.length > 0) || podeAba('connections') || podeAba('pedagio') || podeNoCargo(eu, 'consulta') || podeNoCargo(eu, 'agentes');
  const [filaUnidade, setFilaUnidade] = useState<string | undefined>();
  const irNaRede = (s: RedeSecao, unidade?: string) => {
    localStorage.setItem('zf-rede-secao', s);
    setRedeSecao(s);
    setFilaUnidade(unidade);
    setTab('rede');
  };
  const abrirRede = () => irNaRede(secoesCadastro[0] || secoesRede[0] || 'placar');
  // Seção que a pessoa não pode ver (cargo mudou, link antigo): cai na primeira que pode.
  useEffect(() => {
    if (tab === 'rede' && eu.carregado && rede.carregado && secoesRede.length && !secoesRede.includes(redeSecao)) setRedeSecao(secoesRede[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, redeSecao, eu.carregado, rede.carregado, secoesRede.join()]);
  // Gestão sem permissão (link antigo, atalho da mesa): volta para a Minha mesa.
  useEffect(() => {
    if (tab === 'gestao' && eu.carregado && !veGestao) setTab('mesa');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, eu.carregado, veGestao]);
  // Sem a Sala ao vivo: só a Ficha (se edita as configurações); sem nenhuma das duas, vai para a Minha mesa.
  useEffect(() => {
    if (tab !== 'operations' || !eu.carregado) return;
    if (!veSala && !veFicha) setTab('mesa');
    else if (!veSala && opsSubTab !== 'ficha') setOpsSubTab('ficha');
    else if (!veFicha && opsSubTab === 'ficha') setOpsSubTab('mapa');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, opsSubTab, eu.carregado, veSala, veFicha]);
  // Cargo sem painel não tem sala: vai para a rede.
  useEffect(() => {
    if (tab === 'operations' && eu.carregado && !podeNoCargo(eu, 'painel') && !veSala && !veFicha && secoesRede.length) setTab('rede');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, eu.carregado, secoesRede.join()]);
  // Entrada: escolha, Central ou empresa. Vale para esta aba até sair da conta.
  const [entrada, setEntradaCru] = useState<Entrada | null>(() => entradaDaSessao());
  const mudarEntrada = (e: Entrada) => {
    definirEntrada(e);
    setEntradaCru(e);
  };
  // Troca de ambiente com animação: a Central "sobe" um andar, a empresa "desce".
  const irPara = (e: 'central' | 'empresa', depois?: () => void) =>
    trocarDeAmbiente(e === 'central' ? 'para-central' : 'para-empresa', () => {
      mudarEntrada(e);
      depois?.();
    });
  // A camada de boas-vindas sai quando a tela de baixo já tem o que mostrar.
  useEffect(() => {
    if (data && entrada !== null) telaPronta();
  }, [data, entrada]);
  // O painel (e não a tela de carregando, a escolha ou a Central) está na tela.
  const mostraPainel =
    Boolean(authChecked && authUser && data) &&
    !(entrada === null && !rede.carregado) &&
    !(entrada === 'escolher' && (multiDono || escolheUnidade)) &&
    !(entrada === 'central' && multiDono);
  const entraNaTela = useEntradaDaTela(mostraPainel);
  // Fim dos primeiros passos (PrimeiraConta.tsx): leva a pessoa até o botão de verdade.
  const fimPrimeiraConta = (fim: FimPrimeiraConta) => {
    if (fim.depois === 'whatsapp') {
      setOnboardingStart('whatsapp');
      setShowOnboarding(true);
      return;
    }
    if (fim.depois === 'cadastrar') {
      irNaRede('empresas');
      mostrarDestaque({
        id: 'pc-cadastrar',
        alvo: 'nova-unidade',
        titulo: 'Clique em Unidade',
        texto: 'Para uma filial desta empresa. Se for uma empresa diferente, use Nova empresa, ali em cima.',
        aoClicar: 'espera',
      });
      return;
    }
    if (fim.escolha === 'varias') {
      mostrarDestaque({
        id: 'pc-depois',
        alvo: 'pessoas-e-cargos',
        titulo: 'Para cadastrar a outra unidade',
        texto: 'É aqui, em Abrir outra unidade. Com duas, a Central liga sozinha.',
      });
      return;
    }
    mostrarDestaque({
      id: 'pc-conexoes',
      alvo: 'configuracoes',
      titulo: 'O WhatsApp se conecta aqui',
      texto: 'Em Configurações, na aba Conexões. IA e Pix também ficam lá.',
      aoClicar: 'espera',
    });
  };
  const fimPrimeiraContaRef = useRef(fimPrimeiraConta);
  fimPrimeiraContaRef.current = fimPrimeiraConta;
  useEffect(() => {
    const ouvir = (e: Event) => fimPrimeiraContaRef.current((e as CustomEvent<FimPrimeiraConta>).detail);
    window.addEventListener('zapflow:primeira-conta', ouvir);
    return () => window.removeEventListener('zapflow:primeira-conta', ouvir);
  }, []);
  // Abriu Configurações pelo balão: o próximo é o botão que conecta o número.
  useEffect(() => {
    if (tab !== 'connections' || destaqueAtual() !== 'pc-conexoes') return;
    mostrarDestaque({
      id: 'pc-numero',
      alvo: 'novo-numero',
      titulo: 'Clique em Novo número',
      texto: 'Escolha entre o QR Code, para testar rápido, ou a API oficial da Meta.',
    });
  }, [tab]);
  // A segunda unidade saiu durante os primeiros passos: a Central ligou, e o balão leva até ela.
  useEffect(() => {
    if (!multiDono || destaqueAtual() !== 'pc-cadastrar') return;
    mostrarDestaque({
      id: 'pc-central',
      alvo: 'central',
      titulo: 'Pronto, a Central ligou',
      texto: 'Ela junta as unidades num lugar só: placar, fila, mapa e equipe.',
      acao: { rotulo: 'Abrir a Central', fazer: () => irPara('central') },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiDono]);

  // "Abrir na Central" de dentro de uma unidade (ex.: Regras de trabalho).
  useEffect(() => {
    const abrir = () => irPara('central');
    window.addEventListener('zapflow:abrir-central', abrir);
    return () => window.removeEventListener('zapflow:abrir-central', abrir);
  });

  useEffect(() => {
    if (authUser) carregarRede().catch(() => {});
  }, [authUser]);
  useEffect(() => {
    if (entrada || !rede.carregado) return;
    if (!multiDono && !escolheUnidade) return mudarEntrada('empresa');
    // O dono da rede entra sempre pelo Início da Central (de lá abre a unidade que quiser).
    if (multiDono) {
      try {
        sessionStorage.removeItem('zf-central-aba');
      } catch {}
      return mudarEntrada('central');
    }
    const lembrada = entradaLembrada();
    if (lembrada === 'empresa') mudarEntrada('empresa');
    else mudarEntrada('escolher');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entrada, rede.carregado, multiDono, escolheUnidade]);

  // Conversa pedida na fila da rede antes de trocar de unidade.
  useEffect(() => {
    const c = conversaPedida();
    if (c) {
      setSelectedContactId(c);
      setTab('inbox');
    }
  }, []);
  useEffect(() => {
    if (!eu.carregado || podeAba(tab)) return;
    const primeira = NAV_TABS.find((t) => podeAba(t));
    if (primeira) setTab(primeira);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eu, tab]);
  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  };

  const saveAgentSkill = async (agentId: string, skillId: string, enabled: boolean) => {
    if (skillSavesInFlight.current.has(agentId)) return;
    const agent = data?.agents.find(item => item.id === agentId);
    if (!agent) return;
    skillSavesInFlight.current.add(agentId);
    setSavingSkillAgents([...skillSavesInFlight.current]);
    setSkillSaveError('');
    const skills = enabled ? [...new Set([...(agent.skills || []), skillId])] : (agent.skills || []).filter(id => id !== skillId);
    try {
      const response = await fetch(`/api/agents/${encodeURIComponent(agentId)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ skills }),
      });
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error(`O servidor respondeu fora do formato da API (HTTP ${response.status}). Reinicie o servidor do ZapFlow com npm start e atualize a página.`);
      }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Erro HTTP ${response.status}`);
      if (!result.ok || !Array.isArray(result.skills)) throw new Error('O servidor não confirmou as skills salvas. Reinicie o servidor do ZapFlow e tente novamente.');
      setData(previous => previous ? { ...previous, agents: previous.agents.map(item => item.id === agentId ? { ...item, skills: result.skills } : item) } : previous);
      showToast(`Skill ${enabled ? 'vinculada a' : 'removida de'} ${agent.name}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível conectar ao servidor.';
      setSkillSaveError(message);
      showToast(`Falha ao salvar: ${message}`);
    } finally {
      skillSavesInFlight.current.delete(agentId);
      setSavingSkillAgents([...skillSavesInFlight.current]);
    }
  };

  // O fechamento do dia completo não vem no bootstrap (custava 1 s a cada recarga): busca na hora.
  const comFechamentoDoDia = async (abrir: (d: BootstrapData) => void) => {
    if (!data) return;
    try {
      const r = await fetch('/api/daily-close');
      const dailyClose = r.ok ? await r.json() : data.dailyClose;
      abrir({ ...data, dailyClose });
    } catch {
      abrir(data);
    }
  };
  const abrirFechamentoDoDia = () => comFechamentoDoDia(openDailyCloseExecutiveReport);

  const loadBootstrap = async (daysOverride?: number | unknown) => {
    const d = typeof daysOverride === 'number' ? daysOverride : dashDays;
    let json: BootstrapData;
    try {
      const res = await fetch(`/api/bootstrap?days=${d}`);
      if (res.status === 401) {
        setAuthUser(null);
        setData(null);
        return;
      }
      if (!res.ok) throw new Error(`o servidor respondeu ${res.status}`);
      json = await res.json();
    } catch (err) {
      // Sem isso, a primeira carga que falha deixa a tela presa em "Abrindo o caderno de operações..."
      setLoadError(err instanceof Error ? err.message : 'erro de rede');
      return;
    }
    setLoadError('');
    setData(json);
    versaoContatosRef.current = json.contatosVersao || '';
    setAiProvider(json.aiConfig.provider || 'openai');
    setAiModel(json.aiConfig.model || 'gpt-5-mini');
    setAiKey(json.aiConfig.apiKey || '');
    setAiAutoReply(json.aiConfig.autoReply !== false);
    if (json.voiceConfig) {
      setVoiceEngine(json.voiceConfig.engine || 'builtin');
      setVoiceDefault(json.voiceConfig.defaultVoice || 'pt-BR-FranciscaNeural');
      setElevenKey(json.voiceConfig.elevenLabsKey ? '••••••••' : '');
      setElevenVoiceId(json.voiceConfig.elevenLabsVoiceId || '');
      setVsUrl(json.voiceConfig.voiceStudioUrl || 'http://127.0.0.1:3900');
    }
    if (json.pixConfig) {
      setPixKey(json.pixConfig.key || '');
      setPixMerchant(json.pixConfig.merchantName || 'ZAPFLOW');
      setPixCity(json.pixConfig.city || 'SAO PAULO');
    }
    if (!selectedContactId && json.contacts.length > 0) {
      setSelectedContactId(json.contacts[0].id);
      setMeetContactId(json.contacts[0].id);
    }
  };

  useEffect(() => {
    if (data) loadBootstrap(dashDays);
  }, [dashDays]);

  useEffect(() => {
    return subscribeZapFlowSync(({ domains }) => {
      if (domains.includes('all') || domains.includes('dashboard') || domains.includes('agenda') || domains.includes('connections')) {
        loadBootstrap();
      }
    });
  }, [dashDays]);

  // Conversa aberta agora: resposta atrasada de outra conversa (troca rápida de contato) é descartada.
  const openContactRef = useRef(selectedContactId);
  // Versão da lista de clientes que está na tela (ver /api/contacts?versao=).
  const versaoContatosRef = useRef('');
  useEffect(() => {
    openContactRef.current = selectedContactId;
  }, [selectedContactId]);

  const loadMessages = async (cid: string) => {
    if (!cid) return;
    try {
      const res = await fetch(`/api/contacts/${cid}/messages?notas=1`);
      if (!res.ok) return; // mantém o que já está na tela em vez de quebrar o .map com um objeto de erro
      const list = await res.json();
      if (cid === openContactRef.current && Array.isArray(list)) setMessages(list);
    } catch {
      // Falha de rede: mantém as mensagens que já estão na tela.
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/auth/status');
        const st = await res.json();
        if (!active) return;
        setAuthInitialized(Boolean(st.initialized));
        // Conta nova que ainda não terminou os primeiros passos vê a primeira conta; quem atualizou
        // vê as novidades. As duas são tela inteira antes do painel.
        const verPrimeiraConta = new URLSearchParams(window.location.search).get('preview') === 'primeira-conta';
        if (st.authenticated && st.user) {
          if (verPrimeiraConta || primeiraContaPendente(st.user.id)) abrirPrimeiraConta(st.user.id, st.user.name || '', verPrimeiraConta);
          else if (novidadesPendentes(st.user.id)) fecharCortina(String(st.user.id));
        }
        setAuthUser(st.authenticated ? st.user : null);
      } catch {
        if (active) setAuthUser(null);
      } finally {
        if (active) setAuthChecked(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (authUser) {
      loadBootstrap();
    }
  }, [authUser]);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    definirEntrada(null);
    setEntradaCru(null);
    setAuthUser(null);
    setData(null);
  };

  useEffect(() => {
    // Só quem abre Conversas lê o histórico (os outros cargos levariam 403 à toa).
    if (selectedContactId && podeAba('inbox')) loadMessages(selectedContactId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedContactId, eu.carregado]);

  // Conversas ao vivo: com a aba Conversas aberta, busca mensagens e lista de contatos a cada 4 s
  // (e na hora em que a janela volta ao foco). Antes só atualizava com F5.
  useEffect(() => {
    if (tab !== 'inbox' || !authUser) return;
    let busy = false;
    let voltas = 0;
    const tick = async () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      try {
        const cid = openContactRef.current;
        // Pergunta só "mudou?" (204 = não). A cada ~1 min baixa inteira, por garantia.
        const versao = ++voltas % 15 === 0 ? '' : versaoContatosRef.current;
        const [contactsRes, msgsRes] = await Promise.all([
          fetch(versao ? `/api/contacts?versao=${encodeURIComponent(versao)}` : '/api/contacts'),
          cid ? fetch(`/api/contacts/${cid}/messages?notas=1`) : Promise.resolve(null),
        ]);
        if (contactsRes.status === 200) {
          versaoContatosRef.current = contactsRes.headers.get('X-Contatos-Versao') || '';
          const contacts = await contactsRes.json();
          if (Array.isArray(contacts)) setData((prev) => (prev ? { ...prev, contacts } : prev));
        }
        if (msgsRes?.ok && cid === openContactRef.current) {
          const list = await msgsRes.json();
          if (Array.isArray(list)) setMessages((prev) => (JSON.stringify(prev) === JSON.stringify(list) ? prev : list));
        }
      } catch {
        // rede caiu: tenta de novo no próximo ciclo
      } finally {
        busy = false;
      }
    };
    const iv = setInterval(tick, 4000);
    const onVisible = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      clearInterval(iv);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [tab, authUser]);

  useEffect(() => {
    if (tab !== 'connections') return;
    const iv = setInterval(async () => {
      try {
        const r = await fetch('/api/whatsapp/status');
        const wa = await r.json();
        setData((prev) => (prev ? { ...prev, whatsapp: wa } : prev));
      } catch {}
    }, 2500);
    return () => clearInterval(iv);
  }, [tab]);

  const selectedContact = useMemo(
    () => data?.contacts.find((c) => c.id === selectedContactId) || null,
    [data, selectedContactId]
  );

  // Multiatendimento: quem atende cada conversa, a fila e os números da unidade.
  const [filaFiltro, setFilaFiltro] = useState<'minhas' | 'fila' | 'todas'>('todas');
  const [numeroFiltro, setNumeroFiltro] = useState('');
  // Setores (como no Pulso): a Central de atendimento aparece no lugar da conversa.
  const [setorFiltro, setSetorFiltro] = useState<SetorFiltro>('all');
  const [centralAberta, setCentralAberta] = useState(true);
  const [gerindoSetores, setGerindoSetores] = useState(false);
  const { central, recarregar: recarregarCentral } = useCentralAtendimento(tab === 'inbox');
  const [atendimento, setAtendimento] = useState<{
    eu: string | null;
    veTodas: boolean;
    atendentes: { id: string; nome: string }[];
    setores: { id: string; nome: string; cor: string; membros: string[] }[];
    numeros: { id: string; nome: string; cor: string; status: string }[];
  }>({ eu: null, veTodas: true, atendentes: [], setores: [], numeros: [] });
  const carregarAtendimento = useCallback(() => {
    Promise.all([fetch('/api/conversas/atendentes').then((r) => (r.ok ? r.json() : null)), fetch('/api/conversas/numeros').then((r) => (r.ok ? r.json() : null))])
      .then(([a, n]) => setAtendimento({ eu: a?.eu || null, veTodas: a ? Boolean(a.veTodas) : true, atendentes: a?.atendentes || [], setores: a?.setores || [], numeros: n?.numeros || [] }))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (tab !== 'inbox') return;
    carregarAtendimento();
    setCentralAberta(true);
  }, [tab, carregarAtendimento]);
  async function mudarAtendimento(contactId: string, acao: 'assumir' | 'liberar' | 'transferir' | 'setor' | 'finalizar' | 'reabrir', userId?: string, setorId?: string | null) {
    const r = await fetch(`/api/conversas/${contactId}/atendimento`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao, userId, setorId }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return showToast(j.error || 'Não foi possível mudar o atendimento.');
    const setorNome = atendimento.setores.find((x) => x.id === setorId)?.nome;
    showToast(
      acao === 'assumir'
        ? 'Conversa com você.'
        : acao === 'liberar'
          ? 'Conversa devolvida para a fila.'
          : acao === 'setor'
            ? setorNome ? `Conversa na fila de ${setorNome}.` : 'Conversa sem setor.'
            : acao === 'finalizar'
              ? 'Atendimento finalizado. Se o cliente voltar a escrever, ele reabre.'
              : acao === 'reabrir'
                ? 'Atendimento reaberto.'
                : `Conversa transferida para ${j.atendenteNome}.`
    );
    // Finalizar pode ter mandado a mensagem de encerramento: ela aparece na conversa.
    await Promise.all([loadBootstrap(), recarregarCentral(), acao === 'finalizar' ? loadMessages(contactId) : null]);
  }
  // Distribuição automática: avisa quando chega conversa nova para mim.
  const minhasAntes = useRef<Set<string> | null>(null);
  useEffect(() => {
    const minhas = central?.eu?.minhas;
    if (!minhas) return;
    const agora = new Set(minhas.map((m) => m.id));
    const antes = minhasAntes.current;
    minhasAntes.current = agora;
    if (!antes || !central?.distribuicao?.ligada) return;
    const novas = minhas.filter((m) => !antes.has(m.id));
    if (novas.length === 1) showToast(`Conversa nova para você: ${novas[0].nome}`);
    else if (novas.length > 1) showToast(`${novas.length} conversas novas para você.`);
    if (novas.length) void loadBootstrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [central]);
  async function mudarDisponivel(disponivel: boolean) {
    await fetch('/api/conversas/presenca', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ disponivel }) });
    showToast(disponivel ? 'Você está disponível.' : 'Você está ausente.');
    await recarregarCentral();
  }

  const contatosDaCaixa = useMemo(() => {
    const eu = atendimento.eu;
    return (data?.contacts || []).filter((c) => {
      // Sem "ver as conversas de todos": só as minhas e as da fila.
      if (!atendimento.veTodas && c.atendente_id && c.atendente_id !== eu) return false;
      // Fila de setor com gente fixa: só quem atende nele.
      const setor = c.setor_id ? atendimento.setores.find((x) => x.id === c.setor_id) : null;
      if (!atendimento.veTodas && !c.atendente_id && setor && setor.membros.length && !setor.membros.includes(eu || '')) return false;
      if (numeroFiltro && c.wa_numero_id !== numeroFiltro) return false;
      if (setorFiltro === 'none' && setor) return false;
      if (setorFiltro !== 'all' && setorFiltro !== 'none' && c.setor_id !== setorFiltro) return false;
      return true;
    });
  }, [data, atendimento, numeroFiltro, setorFiltro]);
  const contagemFila = useMemo(
    () => ({
      minhas: contatosDaCaixa.filter((c) => c.atendente_id && c.atendente_id === atendimento.eu).length,
      fila: contatosDaCaixa.filter((c) => !c.atendente_id).length,
      todas: contatosDaCaixa.length,
    }),
    [contatosDaCaixa, atendimento.eu]
  );

  const filteredContacts = useMemo(() => {
    const list = contatosDaCaixa.filter((c) => (filaFiltro === 'minhas' ? c.atendente_id && c.atendente_id === atendimento.eu : filaFiltro === 'fila' ? !c.atendente_id : true));
    const q = contactSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.dossier?.pain || '').toLowerCase().includes(q)
    );
  }, [contatosDaCaixa, filaFiltro, atendimento.eu, contactSearch]);
  // A lista desenha 60 conversas e traz mais ao rolar (10 mil de uma vez travava a tela).
  const paginaConversas = useAosPoucos(filteredContacts, 60, [filaFiltro, contactSearch]);

  const handleSendAudio = async () => {
    if (!selectedContact || !composerText.trim()) {
      showToast('Digite o texto da mensagem para transformar em áudio');
      return;
    }
    setSendingAudio(true);
    try {
      const res = await fetch(`/api/contacts/${selectedContact.id}/send-audio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: composerText, voiceId: voiceDefault }),
      });
      const out = await res.json();
      if (!res.ok || !out.ok) {
        showToast(out.error || 'Falha ao gerar áudio');
        return;
      }
      setComposerText('');
      await Promise.all([loadMessages(selectedContact.id), loadBootstrap()]);
      showToast(`Áudio gerado (${out.provider}) e adicionado na conversa`);
    } finally {
      setSendingAudio(false);
    }
  };

  const handleSendPix = async () => {
    if (!selectedContact) return;
    if (!pixKey.trim()) {
      showToast('Cadastre sua chave Pix primeiro na aba Conexões');
      setTab('connections');
      return;
    }
    const res = await fetch(`/api/contacts/${selectedContact.id}/pix`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: Number(pixAmount || selectedContact.deal_value || 0),
        description: pixDesc || `Cobrança ${selectedContact.name}`,
      }),
    });
    const out = await res.json();
    if (!res.ok || !out.ok) {
      showToast(out.error || 'Falha ao gerar Pix');
      return;
    }
    setShowPixBar(false);
    setPixAmount('');
    setPixDesc('');
    await Promise.all([loadMessages(selectedContact.id), loadBootstrap()]);
    showToast('Cobrança Pix gerada com QR Code');
  };

  const handleSendMessage = async () => {
    if (!selectedContact || !composerText.trim()) return;
    const text = composerText;
    setSending(true);
    if (sendMode === 'nota') {
      // Nota interna: fica só para a equipe, não vai para o WhatsApp nem para a IA.
      try {
        const res = await fetch(`/api/contacts/${selectedContact.id}/notas`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ texto: text }),
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(out.error || `o servidor respondeu ${res.status}`);
        setComposerText((cur) => (cur === text ? '' : cur));
        await loadMessages(selectedContact.id);
        showToast('Nota interna salva. O cliente não vê.');
      } catch (err) {
        showToast(`Não deu para salvar a nota (${err instanceof Error ? err.message : 'erro de rede'}). O texto continua no campo.`);
      } finally {
        setSending(false);
      }
      return;
    }
    try {
      const res = await fetch(`/api/contacts/${selectedContact.id}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, mode: sendMode }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `o servidor respondeu ${res.status}`);
      // Só limpa depois de salvo, e só se a pessoa não começou a digitar outra coisa.
      setComposerText((cur) => (cur === text ? '' : cur));
      await Promise.all([loadMessages(selectedContact.id), loadBootstrap()]);
      if (out.simulated) showToast(`Respondido por ${out.aiReply?.agentName || 'Agente IA'}`);
      else showToast(out.sentViaWhatsApp ? 'Mensagem enviada no WhatsApp' : 'Salvo na conversa (ligue o QR para envio real)');
    } catch (err) {
      showToast(`Não foi possível enviar (${err instanceof Error ? err.message : 'erro de rede'}). O texto continua no campo.`);
    } finally {
      setSending(false);
    }
  };

  const apagarNota = async (contactId: string, notaId: string) => {
    try {
      const res = await fetch(`/api/contacts/${contactId}/notas/${notaId}`, { method: 'DELETE' });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `o servidor respondeu ${res.status}`);
      setMessages((cur) => cur.filter((m) => m.id !== notaId));
      showToast('Nota apagada');
    } catch (err) {
      showToast(`Não deu para apagar: ${err instanceof Error ? err.message : 'erro'}`);
    }
  };

  const handleGenerateProposal = async (contactId: string, productId?: string | null) => {
    const res = await fetch('/api/proposals/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contact_id: contactId, product_id: productId || undefined }),
    });
    const prop = await res.json();
    if (prop.id) {
      await loadBootstrap();
      showToast('Proposta montada e salva em Catálogo');
    }
  };

  // Follow-up não sai direto: vira rascunho no campo de mensagem para o atendente ajustar e enviar.
  const [draftingFollowup, setDraftingFollowup] = useState(false);
  const handleFollowup = async (contactId: string) => {
    setDraftingFollowup(true);
    try {
      const res = await fetch(`/api/contacts/${contactId}/followup/draft`, { method: 'POST' });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.text) throw new Error(out.error || `o servidor respondeu ${res.status}`);
      if (contactId !== openContactRef.current) return;
      setSendMode('human');
      setComposerText(String(out.text).replace(/\s*\n+\s*/g, ' '));
      requestAnimationFrame(() => composerRef.current?.focus());
      showToast(out.source === 'ia' ? 'A IA escreveu o follow-up. Ajuste e envie.' : 'Follow-up do modelo no campo. Ajuste e envie.');
    } catch (err) {
      showToast(`Não deu para montar o follow-up: ${err instanceof Error ? err.message : 'erro'}`);
    } finally {
      setDraftingFollowup(false);
    }
  };

  const handleMoveStage = async (contactId: string, stage: Contact['stage']) => {
    const prevContacts = data?.contacts || [];
    setData((prev) =>
      prev
        ? {
            ...prev,
            contacts: prev.contacts.map((c) => (c.id === contactId ? { ...c, stage } : c)),
          }
        : prev
    );
    try {
      const res = await fetch('/api/kanban/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ board: 'commercial', entityId: contactId, toStage: stage }),
      });
      const out = await res.json().catch(() => ({ ok: false }));
      if (!res.ok || !out.ok) throw new Error(out.error || 'Erro ao alterar etapa.');
      await loadBootstrap();
      emitZapFlowSync(['kanban', 'dashboard', 'finance']);
      if (out.paymentNotice) {
        showToast(out.paymentNotice);
      } else {
        const label = [...(data?.commercialStages || STAGES), ...(data?.funis || []).flatMap((f) => f.etapas)].find((s) => s.id === stage)?.label || stage;
        showToast(`Lead movido para ${label}`);
      }
    } catch (err: any) {
      setData((prev) => (prev ? { ...prev, contacts: prevContacts } : prev));
      showToast(`Erro ao mover etapa: ${err?.message || 'posição restaurada'}`);
    }
  };

  const handleMoveOrderStage = async (orderId: string, op_stage: string) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            orders: prev.orders.map((o) => (o.id === orderId ? { ...o, op_stage: op_stage as OrderItem['op_stage'] } : o)),
          }
        : prev
    );
    await fetch(`/api/orders/${orderId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op_stage }),
    });
    await loadBootstrap();
    const label = data?.operationalStages.find((s) => s.id === op_stage)?.label || op_stage;
    showToast(`Pedido movido para ${label}`);
  };

  const copyText = async (txt: string, label: string) => {
    const ok = await copyToClipboard(txt);
    showToast(ok ? `${label} copiado` : 'Não foi possível copiar');
  };

  if (!authChecked) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', color: 'var(--tinta-2)' }}>
        Verificando sessão segura...
      </div>
    );
  }

  const previewInstalacao = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('preview') === 'instalacao';
  if (previewInstalacao) {
    return <AuthGate preview initialized={false} onAuthenticated={() => window.location.assign('/')} />;
  }

  if (!authUser) {
    return (
      <AuthGate
        initialized={authInitialized}
        onAuthenticated={(u, opts) => {
          setAuthInitialized(true);
          pedirBoasVindas(u.name || '');
          if (!opts?.firstSetup && !primeiraContaPendente(u.id) && novidadesPendentes(u.id)) fecharCortina(String(u.id));
          setAuthUser(u);
          // Primeira instalação: a conta nova não vê "o que mudou", ela ganha os primeiros passos
          // (uma empresa ou várias). WhatsApp, IA e Pix ficam para quando ela quiser.
          if (opts?.firstSetup) {
            marcarNovidadesVistas(u.id);
            marcarPrimeiraConta(u.id);
            abrirPrimeiraConta(u.id, u.name || '');
          } else if (primeiraContaPendente(u.id)) {
            abrirPrimeiraConta(u.id, u.name || '');
          }
        }}
      />
    );
  }

  if (!data) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', color: 'var(--tinta-2)' }}>
        {loadError ? (
          <div role="alert" style={{ display: 'grid', gap: 12, justifyItems: 'center', textAlign: 'center' }}>
            <span>Não foi possível carregar os dados ({loadError}).</span>
            <button className="btn btn-acao" type="button" onClick={() => { setLoadError(''); loadBootstrap(); }}>
              Tentar de novo
            </button>
          </div>
        ) : (
          'Abrindo o caderno de operações...'
        )}
      </div>
    );
  }

  if (entrada === null && !rede.carregado) {
    return <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', color: 'var(--tinta-2)' }}>Abrindo…</div>;
  }
  if (entrada === 'escolher' && (multiDono || escolheUnidade)) {
    return <EscolhaEntrada nome={authUser.name || ''} onCentral={() => irPara('central')} onSair={handleLogout} />;
  }
  if (entrada === 'central' && multiDono) {
    return (
      <>
        <CentralMultiempresa
          nome={authUser.name || ''}
          onPerfil={() => setPerfilAberto(true)}
          onSair={handleLogout}
          onToast={showToast}
          onEntrarAqui={() => irPara('empresa')}
          onAbrirConversaAqui={(id) =>
            irPara('empresa', () => {
              setSelectedContactId(id);
              setTab('inbox');
            })
          }
        />
        <MeuPerfil aberto={perfilAberto} fechar={() => setPerfilAberto(false)} tema={theme} trocarTema={toggleTheme} sair={handleLogout} onToast={showToast} />
        {toast && <div className="aviso-flutuante">{toast}</div>}
      </>
    );
  }

  const commercialStages = data.commercialStages?.length ? data.commercialStages : STAGES;
  // Etapas de todos os funis (para dar nome a qualquer etapa) e as do funil de cada cliente.
  const todasEtapasComerciais = [...commercialStages, ...(data.funis || []).filter((f) => !f.principal).flatMap((f) => f.etapas)];
  const etapasDoContato = (c: Contact) => (c.funil_id ? data.funis?.find((f) => f.id === c.funil_id)?.etapas : null) || commercialStages;
  const operationalStages = data.operationalStages?.length ? data.operationalStages : OP_STAGES;
  const allAgentSkills = [...(data.importedAgentSkills || []), ...AGENT_SKILLS];
  const isNewSkill = (skill: AgentSkillItem) => {
    if (!skill.sourceUrl && !skill.importedAt) return false;
    if (!skill.importedAt) return true;
    const ageMs = Date.now() - new Date(skill.importedAt).getTime();
    return Number.isFinite(ageMs) && ageMs < 7 * 24 * 60 * 60 * 1000;
  };
  const skillCategories = ['Todas', ...Array.from(new Set(allAgentSkills.map((skill) => skill.category)))];
  const visibleAgentSkills = allAgentSkills.filter((skill) => {
    const matchesCategory = skillCategoryFilter === 'Todas' || skill.category === skillCategoryFilter;
    const query = skillSearch.trim().toLowerCase();
    return matchesCategory && (!query || `${skill.name} ${skill.description} ${skill.category}`.toLowerCase().includes(query));
  });
  const meta = tab === 'agents' && (agentsSubTab === 'agentes' || agentsSubTab === 'skills')
    ? { ...SCREEN_META[tab], title: 'Agentes' }
    : SCREEN_META[tab];
  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        'zapflow-crm': {
          url: data.mcp.endpoint,
          headers: { Authorization: `Bearer ${data.mcp.token}` },
        },
      },
    },
    null,
    2
  );

  const consultaStage = tab === 'agents' && agentsSubTab === 'consulta';
  const agentsStage = tab === 'agents' && (agentsSubTab === 'agentes' || agentsSubTab === 'skills');
  const operationsStage = tab === 'operations';

  return (
    <div className={`app-shell ${entraNaTela ? 'entra' : ''} ${menuAberto ? 'menu-aberto' : ''} ${sidebarMini ? 'sidebar-mini' : ''} ${consultaStage ? 'consulta-stage' : ''} ${agentsStage ? 'agents-stage' : ''} ${operationsStage ? 'operations-stage' : ''}`}>
      {telaEstreita && <button type="button" className="menu-fundo" aria-label="Fechar menu" tabIndex={-1} onClick={() => setMenuAberto(false)} />}
      <div
        className="sidebar-wrap"
        inert={telaEstreita && !menuAberto ? true : undefined}
        onClickCapture={(e) => {
          // Na gaveta, escolher um item do menu fecha a gaveta.
          if (telaEstreita && (e.target as HTMLElement).closest('.nav-item, .sb-rail-item, .sb-central, .sb-footer-btn')) setMenuAberto(false);
        }}
      >
        <button
          className="sb-mid-toggle"
          type="button"
          onClick={() => setSidebarMini((v) => !v)}
          aria-label={sidebarMini ? 'Expandir barra lateral' : 'Recolher barra lateral'}
          title={sidebarMini ? 'Expandir barra lateral' : 'Recolher barra lateral'}
        >
          {sidebarMini ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
        </button>

        <aside className={`sidebar ${sidebarMini ? 'mini' : ''}`} aria-label="Navegação principal">
          <div className="brand-bar">
            <div className="brand-left">
              <ZapFlowLogo
                size={42}
                title={sidebarMini ? 'Expandir menu' : 'ZapFlow OS'}
                onClick={() => sidebarMini && setSidebarMini(false)}
              />
              {!sidebarMini && (
                <div style={{ minWidth: 0 }}>
                  <div className="brand-sub">{data.companyProfile?.companyName || 'Operação local'}</div>
                  <div className="brand-word">
                    ZapFlow
                  </div>
                </div>
              )}
            </div>
          </div>

          {multiDono && (
            <button type="button" className="sb-central" data-guia="central" onClick={() => irPara('central')} title="Voltar para a Central multiempresa">
              <LayoutGrid size={15} aria-hidden />
              {!sidebarMini && <span>Central</span>}
              {!sidebarMini && <small>{totalUnidades} unidades</small>}
            </button>
          )}
          <RedeSwitcher mini={sidebarMini} onGerenciar={() => (multiDono ? irPara('central') : abrirRede())} />

          <nav className="nav-list" aria-label="Menu principal">
            {!sidebarMini && <p className="sb-secao">Meu trabalho</p>}
            <button
              className={`nav-item ${tab === 'mesa' ? 'active' : ''}`}
              type="button"
              title="Minha mesa: o meu dia"
              onClick={() => setTab('mesa')}
            >
              <span className="nav-item-left">
                <Sun size={17} />
                {!sidebarMini && 'Minha mesa'}
              </span>
            </button>
            <button
              hidden={!podeAba('inbox')}
              className={`nav-item ${tab === 'inbox' ? 'active' : ''}`}
              type="button"
              title="Conversas"
              onClick={() => setTab('inbox')}
            >
              <span className="nav-item-left">
                <MessageSquare size={17} />
                {!sidebarMini && 'Conversas'}
              </span>
              {!sidebarMini &&
                ((data.unifiedMetrics?.sidebar.inboxAwaiting ?? 0) > 0 ? (
                  <span className="nav-badge-red" title="Conversas aguardando resposta">
                    {data.unifiedMetrics?.sidebar.inboxAwaiting}
                  </span>
                ) : (
                  <span className="nav-count" title="Total de conversas">
                    {data.unifiedMetrics?.sidebar.inboxTotal ?? data.contacts.length}
                  </span>
                ))}
              {sidebarMini && (data.unifiedMetrics?.sidebar.inboxAwaiting ?? 0) > 0 && (
                <span className="nav-badge-dot">{data.unifiedMetrics?.sidebar.inboxAwaiting}</span>
              )}
            </button>
            <button
              hidden={!podeAba('meetings')}
              className={`nav-item ${tab === 'meetings' ? 'active' : ''}`}
              type="button"
              title="Agenda"
              onClick={() => setTab('meetings')}
            >
              <span className="nav-item-left">
                <Calendar size={17} />
                {!sidebarMini && 'Agenda'}
              </span>
              {!sidebarMini && (
                <span
                  className="nav-count"
                  title="Reuniões agendadas (clique para nova)"
                  onClick={(e) => {
                    e.stopPropagation();
                    setTab('meetings');
                    setShowNewMeetForm(true);
                  }}
                >
                  {data.unifiedMetrics?.sidebar.meetingsUpcoming ?? data.meetings.filter((m) => m.status === 'scheduled').length}
                </span>
              )}
            </button>
            <button
              hidden={!podeAba('kanban')}
              className={`nav-item ${tab === 'kanban' ? 'active' : ''}`}
              type="button"
              title="Funil & Pedidos"
              onClick={() => setTab('kanban')}
            >
              <span className="nav-item-left">
                <Layers size={17} />
                {!sidebarMini && 'Funil & Pedidos'}
              </span>
              {!sidebarMini && (
                <span className="nav-count" title="Negociações e pedidos ativos">
                  {data.unifiedMetrics?.sidebar.kanbanActive ?? (data.contacts.length + data.orders.length)}
                </span>
              )}
            </button>
            <button
              hidden={!podeAba('proposals')}
              className={`nav-item ${tab === 'proposals' ? 'active' : ''}`}
              type="button"
              title="Propostas"
              onClick={() => setTab('proposals')}
            >
              <span className="nav-item-left">
                <FileText size={17} />
                {!sidebarMini && 'Propostas'}
              </span>
              {!sidebarMini && <span className="nav-count">{data.unifiedMetrics?.sidebar.proposals ?? data.proposals.length}</span>}
            </button>
            <button
              hidden={!podeAba('contratos')}
              className={`nav-item ${tab === 'contratos' ? 'active' : ''}`}
              type="button"
              title="Contratos"
              onClick={() => setTab('contratos')}
            >
              <span className="nav-item-left">
                <FileSignature size={17} />
                {!sidebarMini && 'Contratos'}
              </span>
            </button>
            <button
              hidden={!podeAba('customers')}
              className={`nav-item ${tab === 'customers' ? 'active' : ''}`}
              type="button"
              title="Clientes"
              onClick={() => setTab('customers')}
            >
              <span className="nav-item-left">
                <UsersRound size={17} />
                {!sidebarMini && 'Clientes'}
              </span>
              {!sidebarMini && <span className="nav-count">{data.unifiedMetrics?.sidebar.customers ?? data.contacts.length}</span>}
            </button>
            <button
              hidden={!podeAba('processos')}
              className={`nav-item ${tab === 'processos' ? 'active' : ''}`}
              type="button"
              title="Processos"
              onClick={() => setTab('processos')}
            >
              <span className="nav-item-left">
                <ListChecks size={17} />
                {!sidebarMini && 'Processos'}
              </span>
            </button>
            <button
              hidden={!podeAba('tracking')}
              className={`nav-item ${tab === 'tracking' ? 'active' : ''}`}
              type="button"
              title="Rastreamento"
              onClick={() => setTab('tracking')}
            >
              <span className="nav-item-left">
                <Radar size={17} />
                {!sidebarMini && 'Rastreamento'}
              </span>
            </button>
            <button
              hidden={!podeAba('cash')}
              className={`nav-item ${tab === 'cash' ? 'active' : ''}`}
              type="button"
              title="Financeiro"
              onClick={() => setTab('cash')}
            >
              <span className="nav-item-left">
                <Wallet size={17} />
                {!sidebarMini && 'Financeiro'}
              </span>
              {!sidebarMini && (data.unifiedMetrics?.sidebar.financeAlerts ?? data.dailyClose.lowStock.length) > 0 && (
                <span className="nav-badge-red" title="Títulos vencidos e alertas de estoque">
                  {data.unifiedMetrics?.sidebar.financeAlerts ?? data.dailyClose.lowStock.length}
                </span>
              )}
              {sidebarMini && (data.unifiedMetrics?.sidebar.financeAlerts ?? data.dailyClose.lowStock.length) > 0 && (
                <span className="nav-badge-dot">{data.unifiedMetrics?.sidebar.financeAlerts ?? data.dailyClose.lowStock.length}</span>
              )}
            </button>
            <button
              hidden={!podeAba('catalog')}
              className={`nav-item ${tab === 'catalog' ? 'active' : ''}`}
              type="button"
              title="Catálogo"
              onClick={() => setTab('catalog')}
            >
              <span className="nav-item-left">
                <Package size={17} />
                {!sidebarMini && 'Catálogo'}
              </span>
              {!sidebarMini && <span className="nav-count">{data.unifiedMetrics?.sidebar.catalog ?? data.products.length}</span>}
            </button>

            {!sidebarMini && <p className="sb-secao">Equipe</p>}
            <button
              className={`nav-item ${tab === 'equipe' ? 'active' : ''}`}
              type="button"
              title="Calendário da equipe e mural de avisos"
              onClick={() => setTab('equipe')}
            >
              <span className="nav-item-left">
                <CalendarRange size={17} />
                {!sidebarMini && 'Calendário e mural'}
              </span>
              {!sidebarMini && equipePendentes > 0 && <span className="nav-badge-red" title="Avisos do mural e convites esperando você">{equipePendentes}</span>}
              {sidebarMini && equipePendentes > 0 && <span className="nav-badge-dot">{equipePendentes}</span>}
            </button>
            <button
              className={`nav-item ${tab === 'chat' ? 'active' : ''}`}
              type="button"
              title={chatNaoLidas ? `Chat da equipe: ${chatNaoLidas} não lidas` : 'Chat da equipe'}
              onClick={() => setTab('chat')}
            >
              <span className="nav-item-left">
                <MessagesSquare size={17} />
                {!sidebarMini && 'Chat da equipe'}
              </span>
              {!sidebarMini && chatNaoLidas > 0 && <span className="nav-badge-red">{chatNaoLidas > 99 ? '99+' : chatNaoLidas}</span>}
              {sidebarMini && chatNaoLidas > 0 && <span className="nav-badge-dot">{chatNaoLidas > 99 ? '99+' : chatNaoLidas}</span>}
            </button>
            <button
              hidden={!podeAba('gestao')}
              className={`nav-item ${tab === 'gestao' ? 'active' : ''}`}
              type="button"
              title="Central de gestão"
              onClick={() => setTab('gestao')}
            >
              <span className="nav-item-left">
                <Gauge size={17} />
                {!sidebarMini && 'Gestão'}
              </span>
            </button>
            <button
              hidden={!podeAba('dashboard')}
              className={`nav-item ${tab === 'dashboard' ? 'active' : ''}`}
              type="button"
              title="Dashboard"
              onClick={() => setTab('dashboard')}
            >
              <span className="nav-item-left">
                <LayoutDashboard size={17} />
                {!sidebarMini && 'Painel da unidade'}
              </span>
            </button>
          </nav>

          <div className="sb-divider" aria-hidden hidden={!temRail} />

          <div className="sb-rail" aria-label="Unidade e ferramentas" hidden={!temRail}>
            {!sidebarMini && <p className="sb-secao">Unidade e ferramentas</p>}
            <button
              hidden={!podeAba('operations')}
              className={`sb-rail-item ${tab === 'operations' ? 'active' : ''}`}
              type="button"
              title="Sala ao vivo: o mapa e a planta desta unidade"
              aria-expanded={!sidebarMini ? tab === 'operations' : undefined}
              onClick={() => {
                if (!veSala) setOpsSubTab('ficha');
                else if (tab !== 'operations' || !['mapa', 'planta'].includes(opsSubTab)) setOpsSubTab('mapa');
                setTab('operations');
              }}
            >
              <span className="sb-rail-ico"><Layers size={16} strokeWidth={1.75} /></span>
              {!sidebarMini && <span className="sb-rail-label">Sala ao vivo</span>}
              {!sidebarMini && <ChevronDown size={14} className={`sb-rail-seta ${tab === 'operations' ? 'is-aberta' : ''}`} aria-hidden />}
            </button>
            {!sidebarMini && tab === 'operations' && podeAba('operations') && (
              <div className="sb-sub" role="group" aria-label="Sala ao vivo">
                {(
                  [
                    { id: 'mapa', rotulo: 'Mapa da unidade', pode: veSala },
                    { id: 'ficha', rotulo: 'Ficha da empresa', pode: veFicha },
                  ] as { id: OpsSubTab; rotulo: string; pode: boolean }[]
                )
                  .filter((i) => i.pode)
                  .map((i) => {
                    const ativo = tab === 'operations' && (opsSubTab === i.id || (i.id === 'mapa' && opsSubTab === 'planta'));
                    return (
                      <button
                        key={i.id}
                        type="button"
                        className={`sb-sub-item ${ativo ? 'active' : ''}`}
                        aria-current={ativo ? 'page' : undefined}
                        onClick={() => {
                          setOpsSubTab(i.id);
                          setTab('operations');
                        }}
                      >
                        {i.rotulo}
                      </button>
                    );
                  })}
              </div>
            )}

            <button
              hidden={!podeAba('rede') || secoesRede.length === 0}
              className={`sb-rail-item ${tab === 'rede' ? 'active' : ''}`}
              type="button"
              title="Equipe: pessoas, cargos e auditoria"
              data-guia="pessoas-e-cargos"
              aria-expanded={!sidebarMini ? tab === 'rede' : undefined}
              onClick={() => irNaRede(secoesRede.includes(redeSecao) ? redeSecao : secoesRede[0])}
            >
              <span className="sb-rail-ico"><Users size={16} strokeWidth={1.75} /></span>
              {!sidebarMini && <span className="sb-rail-label">Pessoas e cargos</span>}
              {!sidebarMini && <ChevronDown size={14} className={`sb-rail-seta ${tab === 'rede' ? 'is-aberta' : ''}`} aria-hidden />}
            </button>
            {!sidebarMini && tab === 'rede' && (
              <div className="sb-sub" role="group" aria-label="Equipe">
                {secoesRede.map((sec) => (
                  <button key={sec} type="button" className={`sb-sub-item ${redeSecao === sec ? 'active' : ''}`} aria-current={redeSecao === sec ? 'page' : undefined} onClick={() => irNaRede(sec)}>
                    {{ placar: 'Placar', fila: 'Fila', territorio: 'Território', empresas: 'Abrir outra unidade', pessoas: 'Pessoas', cargos: 'Cargos', auditoria: 'Auditoria' }[sec]}
                  </button>
                ))}
              </div>
            )}

            <button
              hidden={!podeNoCargo(eu, 'consulta')}
              className={`sb-rail-item ${tab === 'agents' && agentsSubTab === 'consulta' ? 'active' : ''}`}
              type="button"
              title="Consulta"
              onClick={() => {
                setTab('agents');
                setAgentsSubTab('consulta');
                setShowNewToolForm(false);
              }}
            >
              <span className="sb-rail-ico">
                <Bot size={16} strokeWidth={1.75} />
              </span>
              {!sidebarMini && <span className="sb-rail-label">Consulta</span>}
            </button>

            <button
              hidden={!podeNoCargo(eu, 'agentes')}
              className={`sb-rail-item ${tab === 'agents' && (agentsSubTab === 'agentes' || agentsSubTab === 'skills') ? 'active' : ''}`}
              type="button"
              title="Agentes"
              onClick={() => {
                setTab('agents');
                setAgentsSubTab('agentes');
              }}
            >
              <span className="sb-rail-ico"><Bot size={16} strokeWidth={1.75} /></span>
              {!sidebarMini && <span className="sb-rail-label">Agentes</span>}
            </button>

            <button
              hidden={!podeAba('connections')}
              className={`sb-rail-item ${tab === 'connections' ? 'active' : ''}`}
              type="button"
              title="Configurações (Conexões, API, Travas e Tema)"
              data-guia="configuracoes"
              onClick={() => {
                setTab('connections');
              }}
            >
              <span className="sb-rail-ico">
                <Wrench size={16} strokeWidth={1.75} />
              </span>
              {!sidebarMini && <span className="sb-rail-label">Configurações</span>}
            </button>

            <button
              hidden={!podeAba('pedagio')}
              className={`sb-rail-item ${tab === 'pedagio' ? 'active' : ''}`}
              type="button"
              title="Obrigado"
              onClick={() => {
                setTab('pedagio');
              }}
            >
              <span className="sb-rail-ico">
                <Heart size={18} />
              </span>
              {!sidebarMini && <span className="sb-rail-label">Obrigado</span>}
            </button>
          </div>

          <div className="sb-divider" aria-hidden />

          {/* Só o "atualizar" sobrando não vale um bloco: o topo já tem o botão de atualizar. */}
          <div className={`sb-tools ${sidebarMini ? 'mini' : ''}`} aria-label="Ferramentas" hidden={!podeAba('workflow') && !podeNoCargo(eu, 'agentes')}>
            <button
              hidden={!podeAba('workflow')}
              className={`sb-tool ${tab === 'workflow' ? 'active' : ''}`}
              type="button"
              title="Fluxograma"
              aria-label="Fluxograma"
              onClick={() => setTab('workflow')}
            >
              <GitBranch size={16} strokeWidth={1.75} />
            </button>
            <button
              hidden={!podeNoCargo(eu, 'agentes')}
              className={`sb-tool ${tab === 'agents' ? 'active' : ''}`}
              type="button"
              title="Capacidades"
              aria-label="Capacidades"
              onClick={() => {
                setTab('agents');
                setAgentsSubTab('consulta');
              }}
            >
              <Sparkles size={16} strokeWidth={1.75} />
            </button>
            <button
              className="sb-tool"
              type="button"
              onClick={loadBootstrap}
              title="Atualizar"
              aria-label="Atualizar dados"
            >
              <RefreshCw size={15} strokeWidth={1.75} />
            </button>
          </div>

          {/* Atalhos rápidos configuráveis pelo usuário */}
          {!sidebarMini ? (
            <div className="sb-footer">
              <div className="sb-footer-head">
                <span>Atalhos</span>
                <button
                  className="sb-footer-edit"
                  type="button"
                  onClick={() => togglePanel('sb-quick-cfg')}
                >
                  {isOpen('sb-quick-cfg') ? 'OK' : 'Editar'}
                </button>
              </div>

              {isOpen('sb-quick-cfg') ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {ALL_QUICK_ACTIONS.map((qa) => (
                    <label key={qa.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, padding: '3px 4px', cursor: 'pointer' }}>
                      <input type="checkbox" checked={quickActionIds.includes(qa.id)} onChange={() => toggleQuickAction(qa.id)} />
                      <span>{qa.label}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <div className="sb-footer-actions">
                  {ALL_QUICK_ACTIONS.filter((qa) => quickActionIds.includes(qa.id)).map((qa, i) => (
                    <button
                      key={qa.id}
                      type="button"
                      className={`sb-footer-btn ${i === 0 ? 'primary' : ''}`}
                      onClick={() => runQuickAction(qa.id)}
                    >
                      <Plus size={14} strokeWidth={1.75} /> {qa.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <button
              className="sb-mini-cta"
              type="button"
              title="Novo pedido"
              aria-label="Novo pedido"
              onClick={() => runQuickAction(quickActionIds[0] || 'order')}
            >
              <Plus size={18} strokeWidth={1.75} />
            </button>
          )}
          {/* Você: abre o perfil (foto, nome, e-mail, senha, avisos e tema). */}
          <button type="button" className={`sb-voce ${sidebarMini ? 'is-mini' : ''}`} onClick={() => setPerfilAberto(true)} title="Meu perfil" aria-label="Abrir meu perfil">
            <Avatar nome={eu.pessoa?.nome || authUser.name || authUser.email} foto={eu.pessoa?.foto ?? null} id={eu.pessoa?.id} tamanho={32} />
            {!sidebarMini && (
              <span className="sb-voce-txt">
                <strong>{eu.pessoa?.nome || authUser.name}</strong>
                <small>Meu perfil · foto, e-mail e senha</small>
              </span>
            )}
          </button>
        </aside>
      </div>

      <main className={`main-area ${consultaStage ? 'consulta-stage-main' : ''}`}>
        {/* Topbar minimalista em 1 linha — sem subtítulo (Intellecta + Client Dashboard) */}
        <header className="moldura">
          <div className="topbar-left">
            {telaEstreita && (
              <button type="button" className="topbar-menu-btn" onClick={() => setMenuAberto(true)} aria-label="Abrir menu" aria-expanded={menuAberto}>
                <Menu size={18} />
                {(data.unifiedMetrics?.sidebar.inboxAwaiting ?? 0) > 0 && (
                  <span className="topbar-menu-ponto">{data.unifiedMetrics?.sidebar.inboxAwaiting}</span>
                )}
              </button>
            )}
            <h1 className="titulo-tela">{meta.title}</h1>
            <span className="topbar-pill-date">
              <Calendar size={12} /> {new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}
            </span>
          </div>

          <div className="topbar-theme-pill" role="group" aria-label="Alternar tema">
            <button
              className={`topbar-theme-btn ${theme === 'dark' ? 'on' : ''}`}
              type="button"
              onClick={() => theme !== 'dark' && toggleTheme()}
              title="Tema escuro"
              aria-label="Tema escuro"
            >
              <Moon size={14} />
            </button>
            <button
              className={`topbar-theme-btn ${theme === 'light' ? 'on' : ''}`}
              type="button"
              onClick={() => theme !== 'light' && toggleTheme()}
              title="Tema claro"
              aria-label="Tema claro"
            >
              <Sun size={14} />
            </button>
          </div>

          <div className="moldura-acoes">
            {podeAba('processos') && <CronometroTopo />}
            <AvisosSino
              onAbrir={(d) => {
                if (d.tipo === 'cliente') {
                  setClienteParaAbrir(d.id);
                  setTab('customers');
                } else if (d.tipo === 'processo') {
                  setProcessoParaAbrir(d.id);
                  setTab('processos');
                } else if (d.tipo === 'equipe') setTab('equipe');
                else setTab(podeAba('gestao') ? 'gestao' : 'mesa');
              }}
            />
            <button
              className="topbar-circle-btn"
              type="button"
              onClick={() => {
                if (tab === 'cash') abrirFechamentoDoDia();
                else if (tab === 'proposals') openProposalsExecutiveReport(data);
                else comFechamentoDoDia(openDashboardExecutiveReport);
              }}
              title="Relatório Executivo PDF (A4)"
              aria-label="Relatório Executivo PDF"
            >
              <Printer size={15} />
            </button>
            <button className="topbar-circle-btn" type="button" onClick={() => setTab('agents')} title={`${data.customTools.length} APIs conectadas`} aria-label="APIs">
              <Globe size={16} />
            </button>
            <button className="topbar-circle-btn" type="button" onClick={loadBootstrap} title="Atualizar" aria-label="Atualizar">
              <RefreshCw size={15} />
            </button>
            <button className="topbar-circle-btn" type="button" onClick={handleLogout} title={`Sair (${authUser.email})`} aria-label="Sair da conta">
              <LogOut size={15} />
            </button>
            <button
              className="topbar-profile-btn"
              type="button"
              onClick={() => setPerfilAberto(true)}
              title={`${eu.pessoa?.nome || authUser.name || 'Perfil'} · Meu perfil`}
              aria-label="Abrir meu perfil"
            >
              <Avatar nome={eu.pessoa?.nome || authUser.name || authUser.email} foto={eu.pessoa?.foto ?? null} id={eu.pessoa?.id} tamanho={30} />
            </button>
            <button
              className="btn btn-acao"
              type="button"
              style={{ minHeight: 38, padding: '6px 15px', fontSize: 13 }}
              onClick={() => {
                setTab('kanban');
                setShowNewOrder(true);
              }}
            >
              <Plus size={15} /> Novo pedido
            </button>
          </div>
        </header>

        <React.Suspense fallback={<TelaCarregando />}>
        {/* TELA 0: DASHBOARD — Fonte única unificada com o Financeiro 3.0 */}
        {tab === 'dashboard' && (
          <PainelUnidade
            data={data}
            dias={dashDays}
            onDias={setDashDays}
            pode={(m) => podeNoCargo(eu, m)}
            veValores={veValoresNoCargo(eu)}
            atendeFila={eu.dono || (eu.permissoes.especiais || []).includes('atender_fila')}
            ehDono={eu.dono}
            etapas={commercialStages}
            ir={{
              aba: (t) => NAV_TABS.includes(t as NavTab) && setTab(t as NavTab),
              conversa: (id) => {
                setSelectedContactId(id);
                setTab('inbox');
              },
              estoque: () => {
                setTab('cash');
                setCashSubTab('estoque');
              },
            }}
          />
        )}

        {/* TELA 1: CONVERSAS — Inbox Pro em 3 colunas (com painel direito recolhível + foto + gravar voz) */}
        {tab === 'inbox' && (
          <div className="miolo-flush">
            <div className={`prontuario-grid com-setores ${showContactPanel && !centralAberta ? '' : 'sem-ficha'} ${mobileConversationOpen ? 'mostra-conversa' : ''}`}>
              {/* COLUNA 1: Setores + lista de conversas */}
              <section className="prontuario-lista com-setores" aria-label="Lista de conversas">
                <TrilhoDeSetores
                  central={central}
                  filtro={setorFiltro}
                  mudar={setSetorFiltro}
                  centralAberta={centralAberta}
                  abrirCentral={() => {
                    setCentralAberta(true);
                    setMobileConversationOpen(true);
                  }}
                  abrirSetores={() => setGerindoSetores(true)}
                />
                {gerindoSetores && (
                  <GerenciarSetores
                    atendentes={atendimento.atendentes}
                    cores={central?.cores || ['#16a34a', '#2563eb', '#ea580c', '#ca8a04', '#9333ea']}
                    fechar={() => setGerindoSetores(false)}
                    mudou={() => {
                      carregarAtendimento();
                      void recarregarCentral();
                    }}
                    onToast={showToast}
                  />
                )}
                <div className="lista-miolo">
                <div className="inbox-list-head">
                  <div className="inbox-list-top">
                    <div className="fila-abas" role="tablist" aria-label="Quais conversas mostrar">
                      {(
                        [
                          ['minhas', 'Minhas'],
                          ['fila', 'Fila'],
                          ['todas', 'Todas'],
                        ] as const
                      ).filter(([id]) => id !== 'fila' || eu.dono || atendimento.veTodas || (eu.permissoes.especiais || []).includes('atender_fila')).map(([id, nome]) => (
                        <button key={id} type="button" role="tab" aria-selected={filaFiltro === id} className={`fila-aba ${filaFiltro === id ? 'on' : ''}`} onClick={() => setFilaFiltro(id)}>
                          {nome} <span className="num">{contagemFila[id]}</span>
                        </button>
                      ))}
                    </div>
                    <button
                      className="bento-arrow ar-trigger"
                      type="button"
                      onClick={() => setShowAutoReply(true)}
                      title="Respostas automáticas"
                      aria-label="Respostas automáticas"
                      style={{ marginLeft: 'auto' }}
                    >
                      <Bot size={15} />
                    </button>
                    <button
                      className="bento-arrow"
                      type="button"
                      onClick={() => setShowNewContact((v) => !v)}
                      title="Adicionar contato"
                      aria-label="Adicionar contato"
                    >
                      <Plus size={15} />
                    </button>
                  </div>
                  <div style={{ position: 'relative' }}>
                    <input
                      className="input"
                      placeholder="Buscar por nome ou telefone..."
                      value={contactSearch}
                      onChange={(e) => setContactSearch(e.target.value)}
                      style={{ paddingLeft: 34, minHeight: 38, fontSize: 13 }}
                    />
                    <Search size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--tinta-3)', pointerEvents: 'none' }} />
                  </div>
                  {atendimento.numeros.length > 1 && (
                    <div className="fila-numeros" role="group" aria-label="Filtrar por número">
                      <button type="button" className={`fila-numero ${!numeroFiltro ? 'on' : ''}`} aria-pressed={!numeroFiltro} onClick={() => setNumeroFiltro('')}>
                        Todos os números
                      </button>
                      {atendimento.numeros.map((n) => (
                        <button key={n.id} type="button" className={`fila-numero ${numeroFiltro === n.id ? 'on' : ''}`} aria-pressed={numeroFiltro === n.id} onClick={() => setNumeroFiltro(n.id)}>
                          <span className="fila-cor" style={{ background: n.cor }} aria-hidden="true" />
                          {n.nome}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {showNewContact && (
                  <div style={{ padding: 12, borderBottom: '1px solid var(--linha)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <input className="input" placeholder="Nome do cliente" value={newContactName} onChange={(e) => setNewContactName(e.target.value)} />
                    <input className="input mono" placeholder="5511999990000" value={newContactPhone} onChange={(e) => setNewContactPhone(e.target.value)} />
                    <button
                      className="btn btn-acao"
                      type="button"
                      onClick={async () => {
                        const r = await fetch('/api/contacts', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ name: newContactName, phone: newContactPhone }),
                        });
                        const created = await r.json();
                        if (created.id) {
                          setNewContactName('');
                          setNewContactPhone('');
                          setShowNewContact(false);
                          await loadBootstrap();
                          setSelectedContactId(created.id);
                          showToast('Contato salvo');
                        }
                      }}
                    >
                      Salvar contato
                    </button>
                  </div>
                )}

                <div className="inbox-list-scroll">
                  {paginaConversas.itens.map((c, idx) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`fio-item ${selectedContactId === c.id ? 'active' : ''}`}
                      onClick={() => {
                        setSelectedContactId(c.id);
                        setCentralAberta(false);
                        setMobileConversationOpen(true);
                        // No celular, a conversa aberta ocupa a tela: rola até ela para o campo de digitar ficar visível.
                        if (window.matchMedia('(max-width: 768px)').matches) {
                          requestAnimationFrame(() => document.querySelector('.prontuario-grid')?.scrollIntoView({ block: 'start' }));
                        }
                      }}
                    >
                      {renderAgentAvatar(c.name, idx)}
                      <div className="fio-body">
                        <div className="fio-top">
                          <strong style={{ fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</strong>
                          <span className="selo" style={{ fontSize: 10.5, padding: '2px 7px', flexShrink: 0 }}>
                            {todasEtapasComerciais.find((s) => s.id === c.stage)?.label || c.stage}
                          </span>
                        </div>
                        <span className="fio-preview">
                          {c.dossier?.pain || c.phone}
                        </span>
                        {(c.atendente_nome || (c.wa_numero_id && atendimento.numeros.length > 1)) && (
                          <span className="fio-atendimento">
                            {c.wa_numero_id && atendimento.numeros.length > 1 && (
                              <span className="fila-cor" style={{ background: atendimento.numeros.find((n) => n.id === c.wa_numero_id)?.cor || 'var(--tinta-3)' }} aria-hidden="true" />
                            )}
                            {c.wa_numero_id && atendimento.numeros.length > 1 ? atendimento.numeros.find((n) => n.id === c.wa_numero_id)?.nome : ''}
                            {c.atendente_nome ? `${c.wa_numero_id && atendimento.numeros.length > 1 ? ' · ' : ''}${c.atendente_id === atendimento.eu ? 'com você' : `com ${c.atendente_nome}`}` : ''}
                          </span>
                        )}
                      </div>
                    </button>
                  ))}
                  <MaisItens compacto resta={paginaConversas.resta} total={paginaConversas.total} passo={paginaConversas.passo} onMais={paginaConversas.mais} />
                </div>
                </div>
              </section>

              {/* COLUNA 2: Mensagens (ou a Central de atendimento) */}
              <section className="conversa-coluna" aria-label="Mensagens">
                {centralAberta ? (
                  <>
                    <button className="btn btn-quieto so-celular ca-voltar" type="button" onClick={() => setMobileConversationOpen(false)}>
                      ← Conversas
                    </button>
                    <PainelCentral
                      central={central}
                      mudarDisponivel={mudarDisponivel}
                      abrirSetores={() => setGerindoSetores(true)}
                      abrirConversa={(id) => {
                        setSelectedContactId(id);
                        setCentralAberta(false);
                        setMobileConversationOpen(true);
                      }}
                    />
                  </>
                ) : selectedContact ? (
                  <>
                    <div className="conversa-cabecalho">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <button className="btn btn-quieto so-celular" type="button" onClick={() => setMobileConversationOpen(false)}>
                          ← Conversas
                        </button>
                        <button
                          className="btn btn-quieto"
                          type="button"
                          style={{ minHeight: 34, padding: '4px 10px', fontSize: 12.5 }}
                          onClick={() => handleMoveStage(selectedContact.id, 'fechado')}
                        >
                          <Check size={14} /> Mover p/ Fechado
                        </button>
                        <span className="selo selo-ok" style={{ fontSize: 11.5 }}>
                          {todasEtapasComerciais.find((s) => s.id === selectedContact.stage)?.label || selectedContact.stage}
                        </span>
                        <div className="atendimento-barra">
                          {!selectedContact.atendente_id ? (
                            <>
                              <span className="selo">Na fila</span>
                              <button className="btn btn-acao" type="button" onClick={() => mudarAtendimento(selectedContact.id, 'assumir')}>
                                Assumir
                              </button>
                            </>
                          ) : selectedContact.atendente_id === atendimento.eu ? (
                            <>
                              <span className="selo selo-ok">Com você</span>
                              <select
                                className="input atendimento-transferir"
                                aria-label="Transferir conversa"
                                value=""
                                onChange={(e) => e.target.value && mudarAtendimento(selectedContact.id, 'transferir', e.target.value)}
                              >
                                <option value="">Transferir para…</option>
                                {atendimento.atendentes
                                  .filter((a) => a.id !== atendimento.eu)
                                  .map((a) => (
                                    <option key={a.id} value={a.id}>
                                      {a.nome}
                                    </option>
                                  ))}
                              </select>
                              <button className="btn btn-quieto" type="button" onClick={() => mudarAtendimento(selectedContact.id, 'liberar')}>
                                Devolver à fila
                              </button>
                            </>
                          ) : (
                            <>
                              <span className="selo">Com {selectedContact.atendente_nome}</span>

                              {atendimento.veTodas && (
                                <button className="btn btn-quieto" type="button" onClick={() => mudarAtendimento(selectedContact.id, 'assumir')}>
                                  Assumir
                                </button>
                              )}
                            </>
                          )}
                        </div>
                        {(atendimento.setores.length > 0 || selectedContact.setor_id) && (
                          <select
                            className="input atendimento-transferir"
                            aria-label="Setor da conversa"
                            value={selectedContact.setor_id || ''}
                            onChange={(e) => mudarAtendimento(selectedContact.id, 'setor', undefined, e.target.value || null)}
                          >
                            <option value="">Sem setor</option>
                            {atendimento.setores.map((x) => (
                              <option key={x.id} value={x.id}>
                                Setor: {x.nome}
                              </option>
                            ))}
                          </select>
                        )}
                        {selectedContact.finalizada_em && Date.parse(selectedContact.finalizada_em) >= Date.parse(selectedContact.last_message_at || '') ? (
                          <button className="btn btn-quieto" type="button" title="Finalizada. Reabra para voltar à fila." onClick={() => mudarAtendimento(selectedContact.id, 'reabrir')}>
                            Reabrir
                          </button>
                        ) : (
                          (!selectedContact.atendente_id || selectedContact.atendente_id === atendimento.eu || atendimento.veTodas) && (
                            <button className="btn btn-quieto" type="button" onClick={() => mudarAtendimento(selectedContact.id, 'finalizar')}>
                              <Check size={14} /> Finalizar
                            </button>
                          )
                        )}
                        {(() => {
                          const until = selectedContact.ai_paused_until;
                          const paused = Boolean(until && Date.parse(until) > Date.now());
                          const toggle = async () => {
                            const r = await fetch(`/api/contacts/${selectedContact.id}/automation`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ paused: !paused }),
                            });
                            if (!r.ok) return showToast('Não foi possível mudar a automação desta conversa.');
                            await loadBootstrap();
                            showToast(paused ? 'Conversa devolvida para a IA.' : 'IA e respostas automáticas pausadas nesta conversa.');
                          };
                          return (
                            <button
                              className={`btn ${paused ? 'btn-quieto selo-alerta' : 'btn-quieto'}`}
                              type="button"
                              style={{ minHeight: 34, padding: '4px 10px', fontSize: 12.5 }}
                              onClick={toggle}
                              title={paused ? 'Atendente na conversa: a IA não responde até esse horário.' : 'Parar a IA e as respostas automáticas nesta conversa.'}
                            >
                              {paused
                                ? `IA pausada até ${new Date(until!).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · Devolver para IA`
                                : 'Pausar IA'}
                            </button>
                          );
                        })()}
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <button className="btn" type="button" style={{ minHeight: 34, padding: '4px 11px', fontSize: 12.5 }} onClick={() => setShowPixBar((v) => !v)}>
                          <CreditCard size={14} /> Pix
                        </button>
                        <button className="btn" type="button" style={{ minHeight: 34, padding: '4px 11px', fontSize: 12.5 }} onClick={() => handleFollowup(selectedContact.id)} disabled={draftingFollowup} title="Monta uma mensagem de follow-up no campo abaixo para você revisar antes de enviar">
                          <Sparkles size={14} /> {draftingFollowup ? 'Escrevendo…' : 'Follow-up'}
                        </button>
                        <button className="btn btn-acao" type="button" style={{ minHeight: 34, padding: '4px 13px', fontSize: 12.5 }} onClick={() => handleGenerateProposal(selectedContact.id, selectedContact.recommended_product_id)}>
                          <FileText size={14} /> Proposta
                        </button>
                        <button
                          className="topbar-circle-btn"
                          type="button"
                          style={{ width: 34, height: 34 }}
                          onClick={() => setShowContactPanel((v) => !v)}
                          title={showContactPanel ? 'Esconder dados do cliente' : 'Mostrar dados do cliente'}
                          aria-label={showContactPanel ? 'Esconder dados do cliente' : 'Mostrar dados do cliente'}
                        >
                          {showContactPanel ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
                        </button>
                      </div>
                    </div>

                    {showPixBar && (
                      <div className="pix-drawer">
                        <div style={{ flex: '1 1 130px' }}>
                          <label className="rotulo">Valor (R$)</label>
                          <input
                            className="input mono"
                            type="number"
                            placeholder={String(selectedContact.deal_value || 150)}
                            value={pixAmount}
                            onChange={(e) => setPixAmount(e.target.value)}
                          />
                        </div>
                        <div style={{ flex: '2 1 200px' }}>
                          <label className="rotulo">Descrição</label>
                          <input
                            className="input"
                            placeholder={`Cobrança ${selectedContact.name}`}
                            value={pixDesc}
                            onChange={(e) => setPixDesc(e.target.value)}
                          />
                        </div>
                        <button className="btn btn-acao" type="button" onClick={handleSendPix}>
                          <QrCode size={15} /> Gerar Pix
                        </button>
                      </div>
                    )}

                    <div className="conversa-mensagens wa-chat">
                      {messages.map((m, idx) => {
                        const hhmm = horaWa(m.created_at);
                        const isClient = m.sender === 'client';
                        const quando = new Date(m.created_at);
                        const ant = messages[idx - 1];
                        const novoDia = !ant || !mesmoDia(new Date(ant.created_at), quando);
                        const primeira = novoDia || !ant || ant.sender === 'note' || (ant.sender === 'client') !== isClient;
                        const auto = Boolean((m.meta as any)?.automatica);
                        if (m.sender === 'note') {
                          const minha = (m.meta as any)?.autorId === authUser?.id;
                          return (
                            <React.Fragment key={m.id}>
                              {novoDia && !Number.isNaN(quando.getTime()) && <Selo forte>{rotuloDia(quando)}</Selo>}
                              <div className="nota-interna" role="note">
                                <div className="nota-interna-head">
                                  <StickyNote size={13} aria-hidden />
                                  <strong>Nota interna</strong>
                                  <span>{m.agent_name || 'Equipe'} · {hhmm}</span>
                                  {minha && (
                                    <button type="button" className="nota-interna-apagar" onClick={() => apagarNota(m.contact_id, m.id)} aria-label="Apagar nota" title="Apagar nota">
                                      <Trash2 size={13} />
                                    </button>
                                  )}
                                </div>
                                <div className="nota-interna-corpo">{m.body}</div>
                              </div>
                            </React.Fragment>
                          );
                        }
                        return (
                          <React.Fragment key={m.id}>
                          {novoDia && !Number.isNaN(quando.getTime()) && <Selo forte>{rotuloDia(quando)}</Selo>}
                          <div className={`msg-row ${m.sender} ${primeira ? 'is-first' : ''}`}>
                            <div className="msg-stack">
                              <div className={`balao ${m.sender}`}>
                                {(primeira || auto) && (
                                  <div className="balao-head">
                                    {auto && <EtiquetaAutomatica />}
                                    {m.sender === 'ai' && !auto && <EtiquetaIa />}
                                    <span className="balao-autor">
                                      {isClient ? selectedContact.name : auto ? '' : m.agent_name || 'Empresa'}
                                    </span>
                                  </div>
                                )}

                                {m.meta?.imageUrl ? (
                                  <div>
                                    {m.meta.caption && <div style={{ marginBottom: 4 }}>{m.meta.caption}</div>}
                                    <ImagemRecebida src={m.meta.imageUrl} alt={m.meta.caption || 'Foto enviada'} borrada={isClient} />
                                  </div>
                                ) : (m.meta as any)?.fileUrl ? (
                                  <div>
                                    <a href={(m.meta as any).fileUrl} download rel="noreferrer">
                                      {m.body}
                                    </a>
                                    {(m.meta as any).unverified && (
                                      <div className="arquivo-aviso">⚠️ Formato não confirmado. Só abra se conhecer quem mandou.</div>
                                    )}
                                  </div>
                                ) : m.meta?.audioUrl ? (
                                  <VoiceMessagePlayer
                                    src={m.meta.audioUrl}
                                    transcription={m.meta.transcription || m.body}
                                    voiceLabel={(m.agent_name || '').replace(/^Áudio\s*\(/i, '').replace(/\)$/, '')}
                                  />
                                ) : m.meta?.pix ? (
                                  <div>
                                    <strong>Cobrança Pix · R$ {Number(m.meta.pix.amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</strong>
                                    <div style={{ fontSize: 12.5, color: 'var(--tinta-2)' }}>{m.meta.pix.description}</div>
                                    <div className="pix-card">
                                      <img src={m.meta.pix.qrDataUrl} alt="QR Code Pix" width={96} height={96} style={{ display: 'block', borderRadius: 8 }} />
                                      <div style={{ flex: 1, minWidth: 150, display: 'flex', flexDirection: 'column', gap: 6 }}>
                                        <span className="rotulo" style={{ marginBottom: 0 }}>Pix Copia e Cola</span>
                                        <div className="codigo-bloco" style={{ maxHeight: 54, fontSize: 11 }}>{m.meta.pix.brCode}</div>
                                        <button className="btn" type="button" style={{ minHeight: 32, fontSize: 12 }} onClick={() => copyText(m.meta!.pix!.brCode, 'Código Pix')}>
                                          <Copy size={13} /> Copiar código Pix
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                ) : (
                                  <TextoWhatsapp texto={m.body} />
                                )}
                                <span className="msg-foot">
                                  {(m.meta as any)?.encaminhadaPara && <span className="msg-encaminhada">foi para {(m.meta as any).encaminhadaPara}</span>}
                                  {(m.meta as any)?.transferida && (m.meta as any)?.daUnidade && <span className="msg-encaminhada">de {(m.meta as any).daUnidade}</span>}
                                  {hhmm}
                                  {!isClient &&
                                    ((m.meta as any)?.sent ?? (m.meta as any)?.sentViaWhatsApp) === false ? (
                                    <span className="msg-nao-enviada" title={(m.meta as any)?.reason || 'Não enviada pelo WhatsApp.'}>
                                      <AlertTriangle size={13} aria-hidden="true" /> não enviada
                                    </span>
                                  ) : (
                                    !isClient && (auto ? <Check size={14} aria-label="enviada" /> : <CheckCheck size={14} className="wa-check" aria-label="enviada" />)
                                  )}
                                </span>
                              </div>
                            </div>
                          </div>
                          </React.Fragment>
                        );
                      })}
                    </div>

                    <div className="conversa-rodape">
                      <input
                        ref={imageInputRef}
                        type="file"
                        accept="image/*"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadImageFile(f);
                          e.target.value = '';
                        }}
                      />

                      {recordingMic ? (
                        <div className="rec-bar">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span className="rec-dot" />
                            <strong style={{ fontSize: 13.5 }}>Gravando sua voz</strong>
                            <span className="mono" style={{ fontSize: 13, color: '#ef4444', fontWeight: 700 }}>
                              {Math.floor(recSeconds / 60)}:{String(recSeconds % 60).padStart(2, '0')}
                            </span>
                          </div>
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button className="btn" type="button" style={{ minHeight: 34, padding: '4px 12px' }} onClick={() => stopMicRecording(false)}>
                              <X size={14} /> Cancelar
                            </button>
                            <button className="btn btn-acao" type="button" style={{ minHeight: 34, padding: '4px 14px' }} onClick={() => stopMicRecording(true)}>
                              <Square size={13} /> Enviar áudio
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className={`composer-bar ${sendMode === 'nota' ? 'modo-nota' : ''}`}>
                          {sendMode === 'nota' && <StickyNote size={17} className="composer-nota-ico" aria-hidden />}
                          <button
                            hidden={sendMode === 'nota'}
                            className="composer-ico-btn"
                            type="button"
                            disabled={uploadingMedia}
                            onClick={() => imageInputRef.current?.click()}
                            title="Enviar foto (ou cole print com Ctrl+V) para a IA reconhecer"
                            aria-label="Enviar foto"
                          >
                            <ImagePlus size={18} />
                          </button>
                          <input
                            ref={composerRef}
                            placeholder={
                              uploadingMedia
                                ? 'Processando mídia...'
                                : sendMode === 'nota'
                                  ? 'Nota interna: só a equipe vê, o cliente não recebe'
                                  : sendMode === 'simulate_client'
                                  ? 'Digite, cole uma foto (Ctrl+V) ou grave sua voz...'
                                  : 'Escreva no WhatsApp, envie foto ou grave sua voz...'
                            }
                            value={composerText}
                            onChange={(e) => setComposerText(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                            onPaste={(e) => {
                              if (sendMode === 'nota') return;
                              const item = Array.from(e.clipboardData?.items || []).find((i) => i.type.startsWith('image/'));
                              if (item) {
                                const file = item.getAsFile();
                                if (file) {
                                  e.preventDefault();
                                  handleUploadImageFile(file);
                                }
                              }
                            }}
                          />
                          <button
                            hidden={sendMode === 'nota'}
                            className="composer-ico-btn"
                            type="button"
                            disabled={uploadingMedia}
                            onClick={startMicRecording}
                            title="Gravar com o seu próprio microfone"
                            aria-label="Gravar sua voz"
                          >
                            <Mic size={17} />
                          </button>
                          <button
                            hidden={sendMode === 'nota'}
                            className="composer-ai-audio-btn"
                            type="button"
                            disabled={sendingAudio}
                            onClick={handleSendAudio}
                            title="Gerar nota de voz com a voz IA selecionada"
                          >
                            <Sparkles size={13} /> <span className="composer-ai-audio-label">{sendingAudio ? 'Gerando...' : 'Áudio IA'}</span>
                          </button>
                          <button
                            className="composer-send-btn"
                            type="button"
                            disabled={sending}
                            onClick={handleSendMessage}
                            title={sendMode === 'nota' ? 'Salvar nota interna' : 'Enviar mensagem'}
                            aria-label={sendMode === 'nota' ? 'Salvar nota interna' : 'Enviar mensagem'}
                          >
                            <Send size={16} />
                          </button>
                        </div>
                      )}

                      <div className="composer-meta">
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <button
                            type="button"
                            className={`composer-mode-pill ${sendMode === 'simulate_client' ? 'on' : ''}`}
                            onClick={() => setSendMode('simulate_client')}
                          >
                            Simular cliente
                          </button>
                          <button
                            type="button"
                            className={`composer-mode-pill ${sendMode === 'human' ? 'on' : ''}`}
                            onClick={() => setSendMode('human')}
                          >
                            WhatsApp real
                          </button>
                          <button
                            type="button"
                            className={`composer-mode-pill nota ${sendMode === 'nota' ? 'on' : ''}`}
                            onClick={() => setSendMode('nota')}
                            title="Recado para a equipe dentro da conversa. O cliente não vê."
                          >
                            <StickyNote size={11} aria-hidden /> Nota interna
                          </button>
                        </div>
                        <select
                          className="composer-voice-sel"
                          aria-label="Escolher voz IA"
                          value={voiceDefault}
                          onChange={async (e) => {
                            const nextVoice = e.target.value;
                            setVoiceDefault(nextVoice);
                            await fetch('/api/settings/voice', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ engine: voiceEngine, defaultVoice: nextVoice }),
                            });
                            showToast('Voz IA atualizada');
                          }}
                        >
                          {(data.voiceStatus?.voices || []).map((v) => (
                            <option key={v.id} value={v.id}>{v.name}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </>
                ) : (
                  <div style={{ margin: 'auto', padding: 24, color: 'var(--tinta-2)' }}>
                    Escolha uma conversa à esquerda para abrir.
                  </div>
                )}
              </section>

              {/* COLUNA 3: Perfil do Contato (recolhível via botão no cabeçalho do chat) */}
              {showContactPanel && !centralAberta && (
              <aside className="ficha-coluna" aria-label="Perfil do contato">
                {selectedContact && (
                  <>
                    <div className="ficha-perfil-head">
                      {renderAgentAvatar(selectedContact.name, 0)}
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ fontSize: 14.5, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {selectedContact.name}
                        </strong>
                        <span className="mono" style={{ fontSize: 11.5, color: 'var(--tinta-3)' }}>
                          {selectedContact.phone}
                        </span>
                      </div>
                    </div>

                    <div className="ficha-acoes-row">
                      <button className="btn" type="button" style={{ padding: 0, minHeight: 36 }} title="Cobrar Pix" onClick={() => setShowPixBar((v) => !v)}>
                        <QrCode size={15} />
                      </button>
                      <button className="btn" type="button" style={{ padding: 0, minHeight: 36 }} title="Agendar Meet" onClick={() => { setTab('meetings'); setMeetContactId(selectedContact.id); setShowNewMeetForm(true); }}>
                        <Video size={15} />
                      </button>
                      <button className="btn btn-acao" type="button" style={{ minHeight: 36, fontSize: 12.5, padding: '4px 10px' }} onClick={() => handleGenerateProposal(selectedContact.id, selectedContact.recommended_product_id)}>
                        Gerar proposta
                      </button>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div className="ficha-stat-row">
                        <span className="ficha-stat-left">
                          <span className="ficha-stat-ico" style={{ background: 'var(--pastel-menta-soft)', color: 'var(--pastel-menta-ink)' }}><Activity size={13} /></span>
                          Status
                        </span>
                        <span className="selo selo-ok" style={{ fontSize: 11 }}>
                          {todasEtapasComerciais.find((s) => s.id === selectedContact.stage)?.label || selectedContact.stage}
                        </span>
                      </div>
                      <div className="ficha-stat-row">
                        <span className="ficha-stat-left">
                          <span className="ficha-stat-ico" style={{ background: 'var(--pastel-azul-soft)', color: 'var(--pastel-azul-ink)' }}><Wallet size={13} /></span>
                          Negócio
                        </span>
                        <strong className="mono">R$ {(selectedContact.deal_value || 0).toLocaleString('pt-BR')}</strong>
                      </div>
                      <div className="ficha-stat-row">
                        <span className="ficha-stat-left">
                          <span className="ficha-stat-ico" style={{ background: 'var(--pastel-coral-soft)', color: 'var(--pastel-coral-ink)' }}><AlertTriangle size={13} /></span>
                          Urgência
                        </span>
                        <span style={{ fontSize: 12, fontWeight: 700, textAlign: 'right', maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {selectedContact.dossier?.urgency || 'Normal'}
                        </span>
                      </div>
                    </div>

                    <div className="gaveta-lista">
                      <div className={`gaveta ${isOpen('ficha-etapa') ? 'aberta' : ''}`}>
                        <button className="gaveta-cabeca" type="button" style={{ padding: '12px 14px' }} onClick={() => togglePanel('ficha-etapa')}>
                          <span className="gaveta-esquerda">
                            <Layers size={15} />
                            <strong style={{ fontSize: 13 }}>Alterar etapa</strong>
                          </span>
                          <ChevronRight size={15} className="gaveta-seta" />
                        </button>
                        {isOpen('ficha-etapa') && (
                          <div className="gaveta-corpo">
                            <select
                              className="select"
                              value={selectedContact.stage}
                              onChange={(e) => handleMoveStage(selectedContact.id, e.target.value as Contact['stage'])}
                            >
                              {etapasDoContato(selectedContact).map((s) => (
                                <option key={s.id} value={s.id}>{s.label}</option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>

                      <div className={`gaveta ${isOpen('ficha-leitura') ? 'aberta' : ''}`}>
                        <button className="gaveta-cabeca" type="button" style={{ padding: '12px 14px' }} onClick={() => togglePanel('ficha-leitura')}>
                          <span className="gaveta-esquerda">
                            <Sparkles size={15} />
                            <strong style={{ fontSize: 13 }}>Leitura da IA</strong>
                          </span>
                          <ChevronRight size={15} className="gaveta-seta" />
                        </button>
                        {isOpen('ficha-leitura') && (
                          <div className="gaveta-corpo">
                            <div style={{ fontSize: 12.5, color: 'var(--tinta-2)' }}>
                              <strong style={{ color: 'var(--tinta-1)' }}>Dor:</strong> {selectedContact.dossier?.pain || 'Em levantamento.'}
                            </div>
                            <div style={{ fontSize: 12.5, color: 'var(--tinta-2)' }}>
                              <strong style={{ color: 'var(--tinta-1)' }}>Orçamento:</strong> {selectedContact.dossier?.budget || 'A confirmar.'}
                            </div>
                            {selectedContact.dossier?.nextStep && (
                              <div className="selo selo-ok" style={{ borderRadius: 10, padding: '7px 10px', lineHeight: 1.4 }}>
                                <span><strong>Próximo:</strong> {selectedContact.dossier.nextStep}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <div className={`gaveta ${isOpen('ficha-oferta') ? 'aberta' : ''}`}>
                        <button className="gaveta-cabeca" type="button" style={{ padding: '12px 14px' }} onClick={() => togglePanel('ficha-oferta')}>
                          <span className="gaveta-esquerda">
                            <Package size={15} />
                            <strong style={{ fontSize: 13 }}>Oferta sugerida</strong>
                          </span>
                          <ChevronRight size={15} className="gaveta-seta" />
                        </button>
                        {isOpen('ficha-oferta') && (
                          <div className="gaveta-corpo">
                            {(() => {
                              const prod = data.products.find((p) => p.id === selectedContact.recommended_product_id) || data.products[0];
                              return prod ? (
                                <div className="oferta-card-pastel">
                                  <strong style={{ fontSize: 13.5 }}>{prod.name}</strong>
                                  <span className="mono" style={{ color: 'var(--pastel-lilas-ink)', fontWeight: 700, fontSize: 12.5 }}>
                                    R$ {prod.price.toLocaleString('pt-BR')}
                                  </span>
                                  <p style={{ fontSize: 12.5, color: 'var(--tinta-2)' }}>{prod.description}</p>
                                  <button className="btn btn-acao" type="button" onClick={() => handleGenerateProposal(selectedContact.id, prod.id)}>
                                    <FileText size={14} /> Montar proposta
                                  </button>
                                </div>
                              ) : (
                                <p style={{ color: 'var(--tinta-2)', fontSize: 12.5 }}>Cadastre um item em Catálogo.</p>
                              );
                            })()}
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </aside>
              )}
            </div>
          </div>
        )}

        {/* TELA 2: FUNIL & PEDIDOS — Kanban transacional com drag/reorder, histórico e sync real */}
        {tab === 'kanban' && (
          <KanbanModule
            data={data}
            setData={setData}
            funnelMode={funnelMode}
            setFunnelMode={setFunnelMode}
            showNewOrder={showNewOrder}
            setShowNewOrder={setShowNewOrder}
            ordCustomer={ordCustomer}
            setOrdCustomer={setOrdCustomer}
            ordProdId={ordProdId}
            setOrdProdId={setOrdProdId}
            ordQty={ordQty}
            setOrdQty={setOrdQty}
            ordNotes={ordNotes}
            setOrdNotes={setOrdNotes}
            reloadBootstrap={loadBootstrap}
            toast={showToast}
            openChat={(cid) => {
              setSelectedContactId(cid);
              setTab('inbox');
            }}
            openFinance={() => setTab('cash')}
            openInbox={() => setTab('inbox')}
          />
        )}

        {/* TELA 2B: FINANCEIRO 3.0 — Financial Intelligence & AI Cost Control */}
        {tab === 'cash' && (
          <FinanceModule
            bootstrapData={data}
            marketPulse={marketPulse}
            loadMarketPulse={loadMarketPulse}
            reloadBootstrap={loadBootstrap}
            toast={showToast}
            openConsult={(prompt) => {
              setConsultPrompt(prompt);
              setAgentsSubTab('consulta');
              setTab('agents');
            }}
            openConnections={() => {
              setSystemSubTab('provedores');
              setTab('connections');
            }}
            openExecutiveReport={abrirFechamentoDoDia}
          />
        )}

        {/* TELA 3: FLUXOGRAMA — Estrutura dominante: Mesa de desenho técnico */}
        {tab === 'workflow' && data.workflows[0] && (
          <div className="miolo-flush">
            <WorkflowCanvas
              workflow={data.workflows[0]}
              theme={theme}
              onSave={async (nodes, edges) => {
                await fetch(`/api/workflows/${data.workflows[0].id}`, {
                  method: 'PUT',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ nodes, edges }),
                });
                await loadBootstrap();
                showToast('Fluxograma salvo');
              }}
            />
          </div>
        )}

        {/* TELA 4: NICHOS + CAPACIDADES CRM (mapa → biblioteca → conectadas → agentes) */}
        {tab === 'agents' && (() => {
          const catalog = data.apiCatalog || [];
          const playbooks = data.nichePlaybooks || [];
          const nicheOptions = [
            { id: 'todos', label: 'Todos os nichos' },
            ...playbooks.map((p) => ({ id: p.id, label: p.name })),
          ];
          const categories = ['Todas', ...Array.from(new Set(catalog.map((item) => item.category)))];
          const filteredCatalog = catalog.filter((item) => {
            const matchCat = apiCategory === 'Todas' || item.category === apiCategory;
            const matchNiche =
              apiNicheFilter === 'todos' || (item.niches || []).includes(apiNicheFilter);
            const q = apiSearch.trim().toLowerCase();
            const matchQ =
              !q ||
              item.name.toLowerCase().includes(q) ||
              item.description.toLowerCase().includes(q) ||
              item.category.toLowerCase().includes(q) ||
              (item.crmUse || '').toLowerCase().includes(q) ||
              (item.moduleLabels || []).some((m) => m.toLowerCase().includes(q)) ||
              (item.nicheLabels || []).some((n) => n.toLowerCase().includes(q));
            return matchCat && matchNiche && matchQ;
          });
          const connectedUrls = new Set(data.customTools.map((t) => t.url));
          const connectedNames = new Set(
            data.customTools.map((t) => String(t.name || '').trim().toLowerCase()).filter(Boolean)
          );
          const catalogConnectedCount = catalog.filter((item) =>
            connectedNames.has(String(item.name || '').trim().toLowerCase()) ||
            connectedUrls.has(item.url)
          ).length;

          return (
            <div
              className={agentsSubTab === 'consulta' ? 'miolo-flush' : `miolo ${agentsSubTab === 'agentes' || agentsSubTab === 'skills' ? 'agent-reference-workspace' : ''}`}
              style={{ display: 'flex', flexDirection: 'column', gap: agentsSubTab === 'consulta' ? 10 : 14 }}
            >
              <div className="toolbar-linha" style={agentsSubTab === 'consulta' ? { padding: '0 4px' } : undefined}>
                <div className="segmentado" role="tablist" aria-label={agentsSubTab === 'agentes' || agentsSubTab === 'skills' ? 'Agentes e skills' : 'Consulta e capacidades'}>
                  {agentsSubTab === 'agentes' || agentsSubTab === 'skills' ? (
                    <>
                      <button type="button" className={agentsSubTab === 'agentes' ? 'active' : ''} onClick={() => setAgentsSubTab('agentes')}>
                        Agentes ({data.agents.length})
                      </button>
                      <button type="button" className={agentsSubTab === 'skills' ? 'active' : ''} onClick={() => setAgentsSubTab('skills')}>
                        Skills ({allAgentSkills.length})
                      </button>
                    </>
                  ) : (
                    <>
                  <button
                    type="button"
                    className={agentsSubTab === 'consulta' ? 'active' : ''}
                    onClick={() => setAgentsSubTab('consulta')}
                  >
                    Consulta
                  </button>
                  <button
                    type="button"
                    className={agentsSubTab === 'biblioteca' ? 'active' : ''}
                    onClick={() => setAgentsSubTab('biblioteca')}
                  >
                    Biblioteca ({catalog.length})
                  </button>
                  <button
                    type="button"
                    className={agentsSubTab === 'conectadas' ? 'active' : ''}
                    onClick={() => setAgentsSubTab('conectadas')}
                  >
                    Conectadas ({catalogConnectedCount})
                  </button>
                  <button
                    type="button"
                    className={agentsSubTab === 'mapa' ? 'active' : ''}
                    onClick={() => setAgentsSubTab('mapa')}
                  >
                    Nichos
                  </button>
                    </>
                  )}
                </div>

                {agentsSubTab === 'conectadas' && (
                  <button className="btn btn-acao" type="button" onClick={() => setShowNewToolForm((v) => !v)}>
                    <Plus size={15} /> {showNewToolForm ? 'Fechar' : 'Conectar API custom'}
                  </button>
                )}
                {agentsSubTab === 'agentes' && (
                  <button className="btn btn-acao" type="button" onClick={() => { setEditingAgentId(null); setNewAgentName(''); setNewAgentRole('sdr'); setNewAgentNiche('geral'); setNewAgentPrompt(''); setShowNewAgentForm((v) => !v); }}>
                    <Plus size={15} /> {showNewAgentForm ? 'Fechar' : 'Novo agente'}
                  </button>
                )}
                {agentsSubTab === 'skills' && (
                  <button className="btn btn-acao" type="button" onClick={() => { setGithubSkillError(''); setGithubSkillPreview(null); setShowGithubImport((v) => !v); }}>
                    <Github size={15} /> {showGithubImport ? 'Fechar importação' : 'Importar do GitHub'}
                  </button>
                )}
              </div>

              {agentsSubTab === 'consulta' && (
                <ConsultChat
                  initialPrompt={consultPrompt}
                  onConsumedPrompt={() => setConsultPrompt('')}
                  userProfile={{
                    name: data.systemConfig?.operatorName,
                    avatar: data.systemConfig?.operatorAvatar,
                  }}
                  onOpenConnections={(group) => {
                    if (group) setSystemGroup(group);
                    setSystemSubTab('provedores');
                    setTab('connections');
                  }}
                  onNavigateTab={(nextTab) => {
                    const validTabs = ['dashboard', 'inbox', 'kanban', 'proposals', 'customers', 'processos', 'tracking', 'meetings', 'cash', 'catalog', 'agents', 'workflow', 'connections'];
                    if (validTabs.includes(nextTab)) {
                      setTab(nextTab as typeof tab);
                    }
                  }}
                />
              )}

              {agentsSubTab === 'skills' && (
                <>
                  {skillSaveError && <div className="skill-save-error" role="alert">{skillSaveError}</div>}
                  <section className="skills-hero">
                    <div className="skills-hero-copy">
                      <h2>Skills</h2>
                      <p>
                      Biblioteca da equipe
                      </p>
                    </div>
                    <div className="skills-hero-count"><strong>{allAgentSkills.length}</strong><span>skills disponíveis</span></div>
                  </section>
                  <div className="skill-tools">
                    <input className="input" style={{ flex: '1 1 240px' }} value={skillSearch} onChange={(e) => setSkillSearch(e.target.value)} placeholder="Buscar por nome, categoria ou descrição" aria-label="Buscar skills" />
                    <select className="select" style={{ flex: '0 1 220px' }} value={skillCategoryFilter} onChange={(e) => setSkillCategoryFilter(e.target.value)} aria-label="Filtrar por categoria">
                      {skillCategories.map((category) => <option key={category}>{category}</option>)}
                    </select>
                    <select className="select" style={{ flex: '0 1 230px' }} value={skillsAgentFilter} onChange={(e) => setSkillsAgentFilter(e.target.value)} aria-label="Filtrar agente">
                      <option value="todos">Atribuições de todos os agentes</option>
                      {data.agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
                    </select>
                  </div>
                  {showGithubImport && (
                    <section className="folha" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div className="folha-titulo"><Github size={17} /> Importar uma Skill do GitHub</div>
                      <p style={{ margin: 0, color: 'var(--tinta-2)', fontSize: 13 }}>Cole o link GitHub de um arquivo `SKILL.md` (formato `/blob/branch/.../SKILL.md`). A skill será pré-visualizada antes de entrar na biblioteca.</p>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <input className="input mono" style={{ flex: '1 1 360px' }} value={githubSkillUrl} onChange={(e) => { setGithubSkillUrl(e.target.value); setGithubSkillPreview(null); setGithubSkillError(''); }} placeholder="https://github.com/owner/repo/blob/main/skills/.../SKILL.md" />
                        <button className="btn" type="button" disabled={githubSkillBusy || !githubSkillUrl.trim()} onClick={async () => {
                          setGithubSkillBusy(true); setGithubSkillError('');
                          try {
                            const response = await fetch('/api/agent-skills/preview-github', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: githubSkillUrl }) });
                            const result = await response.json();
                            if (!response.ok) throw new Error(result.error || 'Não foi possível ler o arquivo.');
                            setGithubSkillPreview(result);
                          } catch (error) { setGithubSkillError(error instanceof Error ? error.message : 'Falha ao consultar GitHub.'); }
                          finally { setGithubSkillBusy(false); }
                        }}>{githubSkillBusy ? 'Lendo…' : 'Pré-visualizar'}</button>
                      </div>
                      {githubSkillError && <p role="alert" style={{ margin: 0, color: 'var(--perigo, #b42318)' }}>{githubSkillError}</p>}
                      {githubSkillPreview && (
                        <div className="codigo-bloco" style={{ display: 'grid', gap: 8, maxHeight: 280, overflow: 'auto' }}>
                          <strong>{githubSkillPreview.name}</strong>
                          <span>{githubSkillPreview.description || 'Sem descrição no frontmatter.'}</span>
                          <span className="mono">{githubSkillPreview.sourceUrl}</span>
                          <pre style={{ margin: 0, whiteSpace: 'pre-wrap', font: 'inherit' }}>{githubSkillPreview.instructions.slice(0, 5000)}{githubSkillPreview.instructions.length > 5000 ? '\n… prévia limitada a 5.000 caracteres' : ''}</pre>
                          <button className="btn btn-acao" type="button" disabled={githubSkillBusy} onClick={async () => {
                            setGithubSkillBusy(true); setGithubSkillError('');
                            try {
                              const response = await fetch('/api/agent-skills/import-github', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: githubSkillUrl }) });
                              const result = await response.json();
                              if (!response.ok) throw new Error(result.error || 'Não foi possível importar.');
                              await loadBootstrap(); setGithubSkillPreview(null); setGithubSkillUrl(''); setShowGithubImport(false); showToast('Skill importada do GitHub');
                            } catch (error) { setGithubSkillError(error instanceof Error ? error.message : 'Falha ao importar skill.'); }
                            finally { setGithubSkillBusy(false); }
                          }}>Adicionar à biblioteca</button>
                        </div>
                      )}
                    </section>
                  )}
                  {!data.agents.length && <div className="folha">Crie um agente para associar skills.</div>}
                  <div className="skill-card-grid">
                    {visibleAgentSkills.map((skill) => (
                      <section className="skill-card" key={skill.id}>
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                          <div>
                            <div className="skill-card-badges">
                              <span className="skill-category">{skill.category}</span>
                              {isNewSkill(skill) && (
                                <span className="skill-new-badge" title="Skill recém-adicionada">
                                  <Sparkles size={11} /> Novo
                                </span>
                              )}
                            </div>
                            <strong className="skill-card-title">{skill.name}</strong>
                            <p className="skill-card-description">{skill.description}</p>
                          </div>
                          {skill.sourceUrl && (skill as AgentSkillItem).podeMexer !== false && (
                            <button className="btn btn-perigo" type="button" title="Remover skill importada" aria-label={`Remover ${skill.name}`} onClick={async () => {
                              if (!window.confirm(`Remover a skill “${skill.name}” da biblioteca e dos agentes associados?`)) return;
                              const response = await fetch(`/api/agent-skills/imported/${encodeURIComponent(skill.id)}`, { method: 'DELETE' });
                              if (response.ok) { await loadBootstrap(); showToast('Skill removida da biblioteca'); }
                            }}><Trash2 size={14} /></button>
                          )}
                        </div>
                        {data.agents.filter((agent) => skillsAgentFilter === 'todos' || agent.id === skillsAgentFilter).map((agent) => {
                          const currentSkills = agent.skills || [];
                          const assigned = currentSkills.includes(skill.id);
                          return (
                            <label key={agent.id} className={`skill-agent-chip ${assigned ? 'assigned' : ''} ${agent.podeMexer === false ? 'is-travado' : ''}`} title={agent.podeMexer === false ? 'Agente de outra pessoa: só ela (ou quem gerencia os agentes) muda' : undefined}>
                              <input
                                type="checkbox"
                                checked={assigned}
                                disabled={savingSkillAgents.includes(agent.id) || agent.podeMexer === false}
                                onChange={() => saveAgentSkill(agent.id, skill.id, !assigned)}
                              />
                              <span className="skill-agent-check">{savingSkillAgents.includes(agent.id) ? '…' : assigned ? '✓' : '+'}</span>{agent.name}
                            </label>
                          );
                        })}
                      </section>
                    ))}
                    {!visibleAgentSkills.length && <section className="folha" style={{ gridColumn: '1 / -1' }}>Nenhuma skill corresponde aos filtros.</section>}
                  </div>
                </>
              )}

              {agentsSubTab === 'mapa' && (
                <NicheCrmHub
                  playbooks={playbooks}
                  catalog={catalog}
                  onOpenModule={(moduleId) => setTab(moduleId as NavTab)}
                  onFocusNicheApis={(nicheId) => {
                    setApiNicheFilter(nicheId);
                    setAgentsSubTab('biblioteca');
                  }}
                />
              )}

              {/* SUB-ABA: BIBLIOTECA COM FILTRO POR NICHO + MÓDULO CRM */}
              {agentsSubTab === 'biblioteca' && (
                <>
                  {data.gereAgentes === false && (
                    <p className="aviso-travado" role="note">
                      <LockKeyhole size={14} aria-hidden /> As ferramentas chamam APIs com as chaves da empresa: só quem gerencia os agentes liga, testa ou apaga. Você pode usar as que já estão ligadas nos seus agentes.
                    </p>
                  )}
                  <div className="toolbar-linha">
                    <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: 420 }}>
                      <input
                        className="input"
                        placeholder="Buscar por uso no CRM (frete, CNPJ, funil, ROAS...)"
                        value={apiSearch}
                        onChange={(e) => setApiSearch(e.target.value)}
                        style={{ paddingLeft: 36 }}
                      />
                      <Search size={15} style={{ position: 'absolute', left: 12, top: 14, color: 'var(--tinta-3)', pointerEvents: 'none' }} />
                    </div>
                    <span className="selo selo-ok">{filteredCatalog.length} capacidades neste filtro</span>
                    <button
                      className="btn btn-acao"
                      type="button"
                      onClick={async () => {
                        const r = await fetch('/api/custom-tools/connect-catalog', { method: 'POST' });
                        const out = await r.json();
                        await loadBootstrap();
                        showToast(
                          out.ok
                            ? `Biblioteca ligada: +${out.added} · ${out.connected}/${out.catalog} no ar`
                            : out.error || 'Falha ao conectar catálogo'
                        );
                      }}
                    >
                      <Plus size={14} /> Conectar todas
                    </button>
                  </div>

                  <div className="chip-bar" role="group" aria-label="Filtrar por nicho">
                    {nicheOptions.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        className={`chip ${apiNicheFilter === n.id ? 'active' : ''}`}
                        onClick={() => setApiNicheFilter(n.id)}
                      >
                        {n.label}
                      </button>
                    ))}
                  </div>

                  <div className={`gaveta ${isOpen('api-cats') ? 'aberta' : ''}`}>
                    <button className="gaveta-cabeca" type="button" onClick={() => togglePanel('api-cats')}>
                      <span className="gaveta-esquerda">
                        <span className="gaveta-icone"><Layers size={15} /></span>
                        <div>
                          <strong style={{ fontSize: 14, display: 'block' }}>Filtrar por categoria</strong>
                          <span style={{ fontSize: 12, color: 'var(--tinta-3)' }}>Ativa: {apiCategory}</span>
                        </div>
                      </span>
                      <span className="gaveta-direita">
                        <span className="selo">{categories.length - 1} categorias</span>
                        <ChevronRight size={16} className="gaveta-seta" />
                      </span>
                    </button>
                    {isOpen('api-cats') && (
                      <div className="gaveta-corpo">
                        <div className="chip-bar" role="group" aria-label="Filtrar categoria de API">
                          {categories.map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              className={`chip ${apiCategory === cat ? 'active' : ''}`}
                              onClick={() => setApiCategory(cat)}
                            >
                              {cat}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {apiTestOutput && (
                    <section className="folha" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div className="folha-titulo">
                        <span>
                          Teste ao vivo: {apiTestOutput.name}{' '}
                          <span className={`selo ${apiTestOutput.ok ? 'selo-ok' : 'selo-alerta'} mono`}>
                            {apiTestOutput.ok ? `HTTP ${apiTestOutput.status} · ${apiTestOutput.ms}ms` : 'Falha'}
                          </span>
                        </span>
                        <button className="btn btn-quieto" type="button" onClick={() => setApiTestOutput(null)}>
                          Fechar
                        </button>
                      </div>
                      <div className="codigo-bloco" style={{ maxHeight: 200 }}>{apiTestOutput.preview}</div>
                    </section>
                  )}

                  <div className="api-grade">
                    {filteredCatalog.map((item, idx) => {
                      const alreadyConnected =
                        connectedNames.has(String(item.name || '').trim().toLowerCase()) ||
                        connectedUrls.has(item.url);
                      const isTesting = testingApiId === item.id;
                      const catIdx = Math.max(0, categories.indexOf(item.category) - 1) % 5;
                      const seloCat = ['selo-lilas', 'selo-ok', 'selo-info', 'selo-alerta', 'selo'][catIdx];
                      return (
                        <article key={item.id} className="api-card">
                          <div className="api-card-topo">
                            <div>
                              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
                                <span className="selo selo-info mono">{item.method}</span>
                                <span className={`selo ${seloCat}`}>{item.category}</span>
                                {item.healthStatus === 'verified' ? (
                                  <span className="selo selo-ok" title={item.lastCheckedMs ? `Verificada em ${item.lastCheckedMs}ms` : 'Verificada com dados reais'}>
                                    verificada
                                  </span>
                                ) : item.stable === false || (item.healthStatus && item.healthStatus !== 'unverified') ? (
                                  <span className="selo selo-alerta" title={item.validationNote || 'Instabilidade externa'}>
                                    {item.healthStatus === 'rate_limited' ? 'limite externo' : 'atenção externa'}
                                  </span>
                                ) : null}
                              </div>
                              <strong style={{ fontSize: 15, letterSpacing: '-0.015em' }}>{item.name}</strong>
                            </div>
                            <span className="mono" style={{ fontSize: 11, color: 'var(--tinta-3)' }}>#{idx + 1}</span>
                          </div>
                          <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--ok)' }}>
                            ↳ Usa em: {(item.moduleLabels || [apiTargetLabel(item.category)]).join(' · ')}
                          </span>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                            {(item.nicheLabels || []).map((n) => (
                              <span key={n} className="selo" style={{ fontSize: 10 }}>
                                {n}
                              </span>
                            ))}
                          </div>

                          <p style={{ fontSize: 14, color: 'var(--tinta-2)' }}>{item.crmUse || item.description}</p>
                          <div className="api-url">{item.url}</div>

                          <div style={{ display: 'flex', gap: 8, marginTop: 'auto', flexWrap: 'wrap' }}>
                            <button
                              className="btn"
                              type="button"
                              disabled={isTesting}
                              onClick={async () => {
                                setTestingApiId(item.id);
                                try {
                                  const r = await fetch(`/api/custom-tools/${item.id}/test`, {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ input: item.sampleInput }),
                                  });
                                  const out = await r.json();
                                  setApiTestOutput({
                                    id: item.id,
                                    name: item.name,
                                    ok: Boolean(out.ok),
                                    status: out.status,
                                    ms: out.ms,
                                    preview: out.preview || out.error || 'Sem retorno',
                                  });
                                  showToast(
                                    out.ok
                                      ? `${item.name}: HTTP ${out.status} (${out.ms}ms)`
                                      : `${item.name}: ${out.error || `HTTP ${out.status || 'falhou'}`}`
                                  );
                                } finally {
                                  setTestingApiId(null);
                                }
                              }}
                            >
                              <Globe size={14} /> {isTesting ? 'Testando...' : 'Testar ao vivo'}
                            </button>

                            <button
                              className={alreadyConnected ? 'btn' : 'btn btn-acao'}
                              type="button"
                              disabled={alreadyConnected}
                              onClick={async () => {
                                await fetch('/api/custom-tools', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({
                                    name: item.name,
                                    method: item.method,
                                    url: item.url,
                                    headers: item.headers || {},
                                    body_template: item.bodyTemplate || '',
                                    sample_input: item.sampleInput || '',
                                    description: item.description,
                                  }),
                                });
                                await loadBootstrap();
                                showToast(`${item.name} conectada aos seus agentes!`);
                              }}
                            >
                              {alreadyConnected ? (
                                <>
                                  <Check size={14} /> Conectada
                                </>
                              ) : (
                                <>
                                  <Plus size={14} /> Conectar
                                </>
                              )}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </>
              )}

              {/* SUB-ABA 2: APIS CONECTADAS + FORMULÁRIO CUSTOM SOB DEMANDA */}
              {agentsSubTab === 'conectadas' && (
                <>
                  {showNewToolForm && (
                    <section className="folha" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div className="folha-titulo">Conectar API ou Webhook próprio</div>
                      <div className="grade-3">
                        <div>
                          <label className="rotulo">Nome da ferramenta</label>
                          <input className="input" placeholder="Ex: Consultar ERP / Frete / Agenda" value={toolName} onChange={(e) => setToolName(e.target.value)} />
                        </div>
                        <div>
                          <label className="rotulo">Método</label>
                          <select className="select mono" value={toolMethod} onChange={(e) => setToolMethod(e.target.value)}>
                            <option value="GET">GET</option>
                            <option value="POST">POST</option>
                            <option value="PUT">PUT</option>
                          </select>
                        </div>
                        <div>
                          <label className="rotulo">Endpoint (use {'{{input}}'})</label>
                          <input className="input mono" placeholder="https://api.seusistema.com/{{input}}" value={toolUrl} onChange={(e) => setToolUrl(e.target.value)} />
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                        <div style={{ flex: '1 1 280px' }}>
                          <label className="rotulo">Quando o agente deve usar</label>
                          <input className="input" placeholder="Ex: Quando o cliente informar CEP, CNPJ ou número do pedido" value={toolDesc} onChange={(e) => setToolDesc(e.target.value)} />
                        </div>
                        <button
                          className="btn btn-acao"
                          type="button"
                          onClick={async () => {
                            if (!toolName || !toolUrl) return;
                            await fetch('/api/custom-tools', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ name: toolName, method: toolMethod, url: toolUrl, description: toolDesc }),
                            });
                            setToolName('');
                            setToolUrl('');
                            setToolDesc('');
                            setShowNewToolForm(false);
                            await loadBootstrap();
                            showToast('API conectada aos agentes');
                          }}
                        >
                          <Plus size={15} /> Salvar API
                        </button>
                      </div>
                    </section>
                  )}

                  <div className="api-grade">
                    {data.customTools.length === 0 ? (
                      <section className="folha" style={{ gridColumn: '1 / -1' }}>
                        <p style={{ color: 'var(--tinta-2)' }}>
                          Nenhuma API conectada ainda. Vá em "Biblioteca de APIs" para conectar com 1 clique ou clique em "Conectar API custom".
                        </p>
                      </section>
                    ) : (
                      data.customTools.map((t) => {
                        const pk = `tool-${t.id}`;
                        return (
                          <div key={t.id} className={`gaveta ${isOpen(pk) ? 'aberta' : ''}`}>
                            <button className="gaveta-cabeca" type="button" onClick={() => togglePanel(pk)}>
                              <span className="gaveta-esquerda">
                                <span className="selo selo-info mono">{t.method}</span>
                                <strong style={{ fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</strong>
                              </span>
                              <ChevronRight size={16} className="gaveta-seta" />
                            </button>
                            {isOpen(pk) && (
                              <div className="gaveta-corpo">
                                <div className="api-url">{t.url}</div>
                                {t.description && <p style={{ fontSize: 12.5, color: 'var(--tinta-2)' }}>{t.description}</p>}
                                <div style={{ display: 'flex', gap: 6, width: '100%', flexWrap: 'wrap' }}>
                                  <input
                                    className="input mono"
                                    style={{ flex: '1 1 160px' }}
                                    placeholder={t.sample_input ? `Ex: ${t.sample_input}` : 'Parâmetro ({{input}})'}
                                    value={toolTestInput}
                                    onChange={(e) => setToolTestInput(e.target.value)}
                                  />
                                  <button
                                    className="btn"
                                    type="button"
                                    onClick={async () => {
                                      const r = await fetch(`/api/custom-tools/${t.id}/test`, {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({
                                          input: toolTestInput.trim() || t.sample_input || '',
                                        }),
                                      });
                                      const out = await r.json();
                                      setToolTestResult(
                                        out.ok
                                          ? `HTTP ${out.status} (${out.ms}ms)\n${out.preview}`
                                          : `Erro: ${out.error || out.status}`
                                      );
                                    }}
                                  >
                                    <Globe size={14} /> Testar
                                  </button>
                                  <button
                                    className="btn btn-perigo"
                                    type="button"
                                    aria-label={`Remover ${t.name}`}
                                    onClick={async () => {
                                      await fetch(`/api/custom-tools/${t.id}`, { method: 'DELETE' });
                                      await loadBootstrap();
                                    }}
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                    {toolTestResult && <div className="codigo-bloco" style={{ gridColumn: '1 / -1' }}>{toolTestResult}</div>}
                  </div>
                </>
              )}

              {/* SUB-ABA 3: AGENTES CONFIGURADOS + FORMULÁRIO SOB DEMANDA */}
              {agentsSubTab === 'agentes' && (
                <>
                  {showNewAgentForm && (
                    <section className="folha" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div className="folha-titulo">{editingAgentId ? 'Editar agente' : 'Criar agente'}</div>
                      <div className="grade-2">
                        <div>
                          <label className="rotulo">Nome</label>
                          <input className="input" placeholder="Ex: Sofia · Atendimento e Orçamentos" value={newAgentName} onChange={(e) => setNewAgentName(e.target.value)} />
                        </div>
                        <div>
                          <label className="rotulo">Papel</label>
                          <select className="select" value={newAgentRole} onChange={(e) => setNewAgentRole(e.target.value)}>
                            <option value="sdr">Atendimento / Triagem</option>
                            <option value="closer">Oferta & Proposta</option>
                            <option value="marketing">Marketing & Campanhas</option>
                            <option value="followup">Follow-up</option>
                            <option value="support">Suporte / Pós-venda</option>
                          </select>
                        </div>
                        <div>
                          <label className="rotulo">Nicho</label>
                          <input className="input" placeholder="geral, saúde, jurídico…" value={newAgentNiche} onChange={(e) => setNewAgentNiche(e.target.value)} />
                        </div>
                      </div>
                      <div>
                        <label className="rotulo">Instruções do agente</label>
                        <textarea className="textarea" placeholder="Como este agente conversa, qualifica, consulta APIs e fecha..." value={newAgentPrompt} onChange={(e) => setNewAgentPrompt(e.target.value)} />
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button className="btn btn-acao" type="button" disabled={!newAgentName.trim() || !newAgentPrompt.trim()} onClick={async () => {
                          const editing = Boolean(editingAgentId);
                          const recommendedSkills = AGENT_SKILLS.filter((skill) => skill.recommendedFor.includes(newAgentRole)).map((skill) => skill.id);
                          const response = await fetch(editing ? `/api/agents/${editingAgentId}` : '/api/agents', {
                            method: editing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ name: newAgentName, role: newAgentRole, niche: newAgentNiche, system_prompt: newAgentPrompt, ...(!editing ? { skills: recommendedSkills } : {}) }),
                          });
                          const result = await response.json();
                          if (!response.ok) return showToast(result.error || 'Não foi possível salvar o agente');
                          setNewAgentName(''); setNewAgentPrompt(''); setNewAgentNiche('geral'); setEditingAgentId(null); setShowNewAgentForm(false);
                          await loadBootstrap(); showToast(editing ? 'Agente atualizado' : `Agente criado com ${recommendedSkills.length} skills recomendadas`);
                        }}>
                          <Check size={15} /> {editingAgentId ? 'Salvar alterações' : 'Criar agente'}
                        </button>
                        <button className="btn" type="button" onClick={() => { setShowNewAgentForm(false); setEditingAgentId(null); }}>Cancelar</button>
                      </div>
                    </section>
                  )}

                  <section className="agent-board-heading">
                    <div><span className="agent-board-kicker">SUA OPERAÇÃO · WHATSAPP</span><h2>Workspace<span className="agent-title-dot">.</span></h2></div>
                    <div className="agent-overview-strip">
                    <div className="agent-overview-primary"><strong>{data.agents.length}</strong><span>Agentes</span></div>
                    <div className="agent-overview-tile"><strong>{data.agents.filter(agent => agent.active).length}</strong><span>Ativos</span></div>
                    <div className="agent-overview-tile"><strong>{allAgentSkills.length}</strong><span>Skills</span></div>
                    </div>
                  </section>
                  <div className="agent-workbench">
                  <div className="agent-workbench-main">
                  <div className="agent-reference-section-title"><h3>Fichas da equipe</h3><span>{data.agents.length.toString().padStart(2, '0')} agentes</span><span className="agent-reference-pill">WhatsApp</span></div>
                  <div className="agent-folder-grid">
                    {data.agents.map((agent, idx) => (
                      <article className="agent-folder" key={agent.id}>
                        <button className="agent-folder-open" type="button" onClick={() => setSelectedAgentId(agent.id)} aria-label={`Abrir ficha de ${agent.name}`}>
                          <span className="agent-folder-top"><span className="agent-folder-avatar">{renderAgentAvatar(agent.name, idx)}</span><span className={`agent-card-status ${agent.active ? 'is-active' : ''}`}>{agent.active ? 'Ativo' : 'Pausado'}</span><ArrowUpRight size={17} /></span>
                          <span className="agent-folder-name">{agent.name.split(' · ')[0]}</span>
                          <span className="agent-folder-role">{agent.role} <i /> {agent.niche || 'geral'}</span>
                          <span className="agent-folder-prompt">{agent.system_prompt}</span>
                          <span className="agent-folder-footer"><span>{(agent.skills || []).length} skills vinculadas</span><span className={`agent-dono ${agent.meu ? 'is-meu' : ''}`}>{agent.meu ? 'Seu' : agent.criado_por_nome ? `De ${agent.criado_por_nome.split(' ')[0]}` : 'Da unidade'}</span></span>
                        </button>
                        {agent.podeMexer !== false && <div className="agent-folder-actions">
                          <button className="btn" type="button" onClick={() => { setEditingAgentId(agent.id); setNewAgentName(agent.name); setNewAgentRole(agent.role); setNewAgentNiche(agent.niche); setNewAgentPrompt(agent.system_prompt); setShowNewAgentForm(true); window.scrollTo({ top: 0, behavior: 'smooth' }); }}><Pencil size={14} /> Editar</button>
                          <button className="btn btn-perigo" type="button" onClick={async () => {
                            if (!window.confirm(`Excluir o agente “${agent.name}”? Essa ação não pode ser desfeita.`)) return;
                            await fetch(`/api/agents/${agent.id}`, { method: 'DELETE' });
                            if (selectedAgentId === agent.id) setSelectedAgentId(null);
                            await loadBootstrap(); showToast('Agente removido');
                          }}><Trash2 size={14} /> Excluir</button>
                        </div>}
                      </article>
                    ))}
                    {!data.agents.length && <section className="agent-empty-state"><Bot size={25} /><h3>Sua equipe começa aqui</h3><p>Crie o primeiro agente e configure as Skills que orientam as conversas.</p><button className="btn btn-acao" type="button" onClick={() => setShowNewAgentForm(true)}><Plus size={15} /> Criar agente</button></section>}
                  </div>
                  <div className="agent-reference-section-title"><h3>Da sua biblioteca</h3><button className="agent-text-link" type="button" onClick={() => setAgentsSubTab('skills')}>Ver todas as skills <ArrowUpRight size={14} /></button></div>
                  <div className="agent-library-preview">
                    {allAgentSkills.slice(0, 3).map((skill, index) => (
                      <button
                        key={skill.id}
                        type="button"
                        onClick={() => { setSkillSearch(skill.name); setAgentsSubTab('skills'); }}
                      >
                        <span className="agent-library-idx">{String(index + 1).padStart(2, '0')}</span>
                        <span className="agent-library-body">
                          <span className="agent-library-head">
                            <strong>{skill.name}</strong>
                            <span className="agent-library-cat">{skill.category}</span>
                          </span>
                          <small>{skill.description}</small>
                        </span>
                        <span className="agent-library-go" aria-hidden="true"><ArrowUpRight size={15} /></span>
                      </button>
                    ))}
                  </div>
                  </div>
                  <aside className="agent-team-summary">
                    <div className="agent-summary-heading"><span>Resumo da equipe</span><Bot size={19} /></div>
                    <div className="agent-summary-number"><strong>{data.agents.filter(agent => agent.active).length.toString().padStart(2, '0')}</strong><span>agentes ativos<br />na sua operação</span></div>
                    <div className="agent-summary-section"><span>Distribuição de skills</span>{data.agents.map((agent, index) => <button key={agent.id} type="button" onClick={() => setSelectedAgentId(agent.id)}>{renderAgentAvatar(agent.name, index)}<span>{agent.name.split(' · ')[0]}<small>{(agent.skills || []).length ? `${(agent.skills || []).length} habilidades vinculadas` : 'Sem skills vinculadas'}</small></span><ArrowUpRight size={14} /></button>)}</div>
                    <div className="agent-summary-note"><span>Biblioteca</span><strong>{allAgentSkills.length} habilidades disponíveis</strong><p>Abra uma ficha para definir as instruções que cada agente usa no atendimento.</p></div>
                    <button className="agent-summary-library" type="button" onClick={() => { setSkillSearch(''); setAgentsSubTab('skills'); }}>Explorar skills <ArrowUpRight size={17} /></button>
                  </aside>
                  </div>
                  {selectedAgentId && (() => {
                    const agent = data.agents.find((item) => item.id === selectedAgentId);
                    if (!agent) return null;
                    const assignedSkills = agent.skills || [];
                    return (
                      <div className="agent-detail-backdrop" onClick={() => setSelectedAgentId(null)}>
                        <aside className="agent-detail-panel" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Ficha do agente ${agent.name}`} onKeyDown={(event) => { if (event.key === 'Escape') setSelectedAgentId(null); }}>
                          <header className="agent-detail-head">
                            <button className="agent-detail-close" type="button" autoFocus onClick={() => setSelectedAgentId(null)} aria-label="Fechar ficha"><X size={19} /></button>
                            <div className="agent-detail-avatar">{renderAgentAvatar(agent.name, data.agents.findIndex((item) => item.id === agent.id))}</div>
                            <span className="agent-detail-overline">Perfil</span>
                            <h2>{agent.name}</h2>
                            <div className="agent-detail-badges"><span>{agent.role}</span><span>{agent.niche || 'geral'}</span><span className="agent-active-badge">{agent.active ? 'Ativo' : 'Pausado'}</span></div>
                          </header>
                          <div className="agent-detail-scroll">
                            {skillSaveError && <div className="skill-save-error" role="alert">{skillSaveError}</div>}
                            <div className="agent-profile-metrics"><div><span>Skills</span><strong>{assignedSkills.length}</strong><small>Vinculadas ao perfil</small></div><div><span>Especialidade</span><strong>{agent.niche || 'Geral'}</strong><small>Contexto de atendimento</small></div><div><span>Status</span><strong>{agent.active ? 'Ativo' : 'Pausado'}</strong><small>Configuração atual</small></div></div>
                            <section className="agent-detail-section"><div className="agent-detail-section-title"><span>Resumo</span><button className="btn" type="button" onClick={() => { setEditingAgentId(agent.id); setNewAgentName(agent.name); setNewAgentRole(agent.role); setNewAgentNiche(agent.niche); setNewAgentPrompt(agent.system_prompt); setShowNewAgentForm(true); setSelectedAgentId(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}><Pencil size={14} /> Editar perfil</button></div><p className="agent-detail-prompt">{agent.system_prompt}</p></section>
                            <section className="agent-detail-section"><div className="agent-detail-section-title"><span>Skills da ficha</span><span className="agent-detail-count">{assignedSkills.length} selecionadas</span></div><p className="agent-detail-hint">Ligue uma Skill para incluí-la nas instruções deste agente no WhatsApp.</p><div className="agent-detail-skills">{allAgentSkills.map((skill) => {
                              const assigned = assignedSkills.includes(skill.id);
                              return <label className={`agent-detail-skill ${assigned ? 'on' : ''}`} key={skill.id}><input type="checkbox" checked={assigned} disabled={savingSkillAgents.includes(agent.id)} onChange={() => saveAgentSkill(agent.id, skill.id, !assigned)} /><span className="agent-detail-skill-mark">{savingSkillAgents.includes(agent.id) ? '…' : assigned ? '✓' : '+'}</span><span><strong>{skill.name}</strong><small>{skill.category}</small></span></label>;
                            })}</div></section>
                            <div className="agent-detail-actions"><button className="btn btn-acao" type="button" onClick={() => { setSkillsAgentFilter(agent.id); setAgentsSubTab('skills'); setSelectedAgentId(null); }}>Abrir biblioteca de Skills</button>{agent.podeMexer !== false && <button className="btn btn-perigo" type="button" onClick={async () => { if (!window.confirm(`Excluir o agente “${agent.name}”? Essa ação não pode ser desfeita.`)) return; await fetch(`/api/agents/${agent.id}`, { method: 'DELETE' }); setSelectedAgentId(null); await loadBootstrap(); showToast('Agente removido'); }}><Trash2 size={15} /> Excluir agente</button>}</div>
                          </div>
                        </aside>
                      </div>
                    );
                  })()}
                </>
              )}
            </div>
          );
        })()}

        {/* TELA 5: CATÁLOGO 3.0 — Cards do topo preservados + Estoque, Composição, Fornecedores & Reposição */}
        {tab === 'catalog' && (
          <CatalogModule
            bootstrapData={data}
            reloadBootstrap={loadBootstrap}
            toast={showToast}
            openProposals={() => setTab('proposals')}
            openConsult={(prompt) => {
              setConsultPrompt(prompt);
              setAgentsSubTab('consulta');
              setTab('agents');
            }}
          />
        )}

        {/* TELA 6: AGENDA — Google Calendar, Google Meet, disponibilidade e histórico */}
        {tab === 'meetings' && (
          <AgendaModule
            data={data}
            initialContactId={meetContactId}
            initialShowNew={showNewMeetForm}
            onConsumedShowNew={() => setShowNewMeetForm(false)}
            reloadBootstrap={loadBootstrap}
            toast={showToast}
            openGoogleSettings={() => {
              setSystemGroup('agenda');
              setSystemSubTab('provedores');
              setTab('connections');
            }}
          />
        )}

        {tab === 'proposals' && (
          <ProposalsModule
            proposals={data.proposals}
            contacts={data.contacts}
            products={data.products}
            whatsappConnected={data.whatsapp.status === 'connected'}
            pixKey={data.pixConfig?.key}
            refresh={loadBootstrap}
            openContact={(id) => {
              setSelectedContactId(id);
              setTab('inbox');
            }}
            openWhatsAppSetup={() => {
              setTab('connections');
              setSystemSubTab('provedores');
              setSystemGroup('whatsapp');
            }}
            onExportReport={() => openProposalsExecutiveReport(data)}
          />
        )}

        {tab === 'connections' && (
          <ConnectionsHub
            subTab={systemSubTab}
            onSubTabChange={setSystemSubTab}
            initialGroup={systemGroup}
            data={data}
            mcpSnippet={mcpSnippet}
            refreshBootstrap={loadBootstrap}
            onOpenOnboarding={() => {
              setOnboardingStart('perfil');
              setShowOnboarding(true);
            }}
            onToast={showToast}
          />
        )}

        {tab === 'customers' && (
          <CustomersModule
            data={data}
            reload={loadBootstrap}
            toast={showToast}
            openChat={(id) => {
              setSelectedContactId(id);
              setTab('inbox');
            }}
            newOrderFor={(name) => {
              setOrdCustomer(name);
              setFunnelMode('operacional');
              setShowNewOrder(true);
              setTab('kanban');
            }}
            openProposals={() => setTab('proposals')}
            abrirClienteId={clienteParaAbrir}
            onAbriuCliente={() => setClienteParaAbrir(null)}
          />
        )}

        {tab === 'mesa' && (
          <MesaModule
            onToast={showToast}
            ir={{
              cliente: (id: string) => {
                setClienteParaAbrir(id);
                setTab('customers');
              },
              processo: (id: string) => {
                setProcessoParaAbrir(id);
                setTab('processos');
              },
              conversa: (id: string) => {
                setSelectedContactId(id);
                setTab('inbox');
              },
              aba: (t: string) => {
                if (NAV_TABS.includes(t as NavTab)) setTab(t as NavTab);
              },
            }}
          />
        )}

        {tab === 'equipe' && <EquipeOperacao onToast={showToast} />}

        {tab === 'contratos' && (
          <ContratosModule
            abrirCliente={(id: string) => {
              setClienteParaAbrir(id);
              setTab('customers');
            }}
            abrirProcesso={(id: string) => {
              setProcessoParaAbrir(id);
              setTab('processos');
            }}
            abrirPropostas={() => setTab('proposals')}
          />
        )}

        {tab === 'gestao' && (
          <GestaoModule
            unidadeAtualId={rede.unidadeAtual?.id || null}
            multi={totalUnidades > 1}
            abrir={(ir: { tipo: 'processo' | 'cliente'; id: string }) => {
              if (ir.tipo === 'processo') {
                setProcessoParaAbrir(ir.id);
                setTab('processos');
              } else {
                setClienteParaAbrir(ir.id);
                setTab('customers');
              }
            }}
          />
        )}

        {tab === 'processos' && (
          <ProcessosModule
            abrirProcessoId={processoParaAbrir}
            onAbriuProcesso={() => setProcessoParaAbrir(null)}
            products={data.products}
            abrirCliente={(id) => {
              setClienteParaAbrir(id);
              setTab('customers');
            }}
          />
        )}

        {tab === 'operations' && (
          <OperationsRoom
            data={data}
            allAgentSkills={allAgentSkills}
            onNavigateTab={(nextTab, subTab) => {
              if (NAV_TABS.includes(nextTab as NavTab)) {
                setTab(nextTab as NavTab);
                if (nextTab === 'agents' && subTab && AGENTS_SUBS.includes(subTab as AgentsSubTab)) {
                  setAgentsSubTab(subTab as AgentsSubTab);
                }
              }
            }}
            onOpenAgent={(agentId) => {
              setSelectedAgentId(agentId);
              setAgentsSubTab('agentes');
              setTab('agents');
            }}
            onRefreshBootstrap={loadBootstrap}
            showToast={showToast}
            subTab={opsSubTab}
            onSubTab={setOpsSubTab}
            onVoltarAoMapa={() => {
              setOpsSubTabCru('mapa');
              setSaindoDaOperacao(true);
            }}
            rede={null}
            mapa={
              eu.carregado && veSala && podeNoCargo(eu, 'clientes') ? (
                <MapaDaUnidade
                  onEntrar={() => setOpsSubTab('planta')}
                  onEntrarOutra={entrarNaUnidade}
                  saindo={saindoDaOperacao}
                  onAbrirCliente={
                    podeNoCargo(eu, 'clientes')
                      ? (id) => {
                          setClienteParaAbrir(id);
                          setTab('customers');
                        }
                      : undefined
                  }
                />
              ) : null
            }
            soRede={eu.carregado && !podeNoCargo(eu, 'painel')}
          />
        )}

        {tab === 'chat' && (
          <div className="pg-chat">
            <ChatInterno soDaUnidade />
          </div>
        )}

        {tab === 'rede' && podeAba('rede') && secoesRede.includes(redeSecao) && (
          <div className="pg">
            <header className="pg-topo">
              <div>
                <h1>{TITULO_REDE[redeSecao][0]}</h1>
                <p>{TITULO_REDE[redeSecao][1]}</p>
              </div>
            </header>
            <div className="pg-corpo">
              {(['empresas', 'pessoas', 'cargos', 'auditoria'] as RedeSecao[]).includes(redeSecao) && (
                <RedeModule key={redeSecao} secao={redeSecao as 'empresas' | 'pessoas' | 'cargos' | 'auditoria'} onToast={showToast} soDaUnidade={redeSecao !== 'empresas'} />
              )}
            </div>
          </div>
        )}

        {tab === 'pedagio' && <PedagioModule />}

        {showAutoReply && <AutoReplyPanel onClose={() => setShowAutoReply(false)} onToast={showToast} />}

        {tab === 'tracking' && (
          <TrackingModule
            toast={showToast}
            openChat={(id) => {
              setSelectedContactId(id);
              setTab('inbox');
            }}
            openConsult={(prompt) => {
              setConsultPrompt(prompt);
              setAgentsSubTab('consulta');
              setTab('agents');
            }}
            openConnections={() => {
              setSystemGroup('midia');
              setSystemSubTab('provedores');
              setTab('connections');
            }}
          />
        )}
        </React.Suspense>
      </main>

      {showOnboarding && (
        <OnboardingWizard
          data={data}
          initialStep={onboardingStart}
          onClose={() => setShowOnboarding(false)}
          onFinishTo={(dest) => {
            setShowOnboarding(false);
            setTab(dest);
          }}
          refreshBootstrap={loadBootstrap}
          onToast={showToast}
        />
      )}

      <FaixaVerComo />
      <MeuPerfil
        aberto={perfilAberto}
        fechar={() => setPerfilAberto(false)}
        tema={theme}
        trocarTema={toggleTheme}
        abrirConfiguracoes={() => {
          setPerfilAberto(false);
          setSystemSubTab('configuracoes');
          setTab('connections');
        }}
        sair={handleLogout}
        onToast={showToast}
      />
      {toast && <div className="aviso-flutuante">{toast}</div>}
    </div>
  );
}
