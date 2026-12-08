import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Bot,
  Eye,
  EyeOff,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AgentItem, AgentSkillItem, BootstrapData, CompanyProfile } from '../types';
import { OperacaoFachada } from './OperacaoFachada';
import { FichaEmpresa } from './FichaEmpresa';

type RoomId = 'inbox' | 'kanban' | 'finance' | 'catalog' | 'skills' | 'gate';

interface OperationsRoomProps {
  data: BootstrapData;
  allAgentSkills: AgentSkillItem[];
  onNavigateTab: (tab: string, subTab?: string) => void;
  onOpenAgent: (agentId: string) => void;
  onRefreshBootstrap: () => Promise<void>;
  showToast: (msg: string) => void;
  /** Aba aberta (controlada pelo App, para o seletor de unidade abrir direto na Rede). */
  subTab: OpsSubTab;
  onSubTab: (t: OpsSubTab) => void;
  /** Tela da Rede (empresas, unidades, pessoas, cargos e auditoria). Nula se o cargo não gerencia a rede. */
  rede: React.ReactNode | null;
  /** Mapa vivo dos clientes da unidade. Nulo se o cargo não vê Clientes. */
  mapa?: React.ReactNode | null;
  /** O cargo vê só a Rede (sem painel): planta e ficha somem. */
  soRede?: boolean;
  /** Sair da operação de volta para o mapa (a câmera sai de dentro do prédio). */
  onVoltarAoMapa?: () => void;
}

export type OpsSubTab = 'planta' | 'ficha' | 'mapa' | 'empresas' | 'pessoas' | 'cargos' | 'auditoria';
const TITULO_SECAO: Partial<Record<OpsSubTab, [string, string]>> = {
  ficha: ['Ficha da empresa', 'O que seus agentes sabem sobre a empresa antes de falar com qualquer cliente.'],
  empresas: ['Empresas e unidades', 'Cada unidade tem o próprio banco: clientes, conversas e financeiro de uma nunca aparecem na outra.'],
  pessoas: ['Pessoas', 'Quem entra no sistema, em quais unidades e com qual cargo.'],
  cargos: ['Cargos', 'O que cada cargo pode ver e fazer. Toda pessoa da equipe tem um.'],
  auditoria: ['Auditoria', 'Tudo que a equipe fez, em ordem. Nada aqui pode ser alterado nem apagado.'],
};

interface RoomDef {
  id: RoomId;
  code: string;
  title: string;
  subtitle: string;
  dotColor: string;
  targetTab: string;
  targetSubTab?: string;
  /** Bounds on the 14x10 HQ grid */
  bounds: { u1: number; u2: number; v1: number; v2: number };
  /** Doorway opening on corridor edge */
  door: { u: number; v: number };
  /** Furniture-free entry waypoint inside the room */
  entryPos: { u: number; v: number };
  /** Where an agent stands inside this room (clear of furniture) */
  standPos: { u: number; v: number };
  /** Floating pill anchor in SVG coordinates */
  pillPos: { x: number; y: number };
}

const ROOMS: RoomDef[] = [
  {
    id: 'inbox',
    code: 'S01',
    title: 'Atendimento',
    subtitle: 'Conversas WhatsApp',
    dotColor: '#3b82f6',
    targetTab: 'inbox',
    bounds: { u1: 0, u2: 4.5, v1: 0, v2: 4.1 },
    door: { u: 2.25, v: 4.1 },
    entryPos: { u: 2.25, v: 3.55 },
    standPos: { u: 2.25, v: 2.75 },
    pillPos: { x: 465, y: 122 },
  },
  {
    id: 'kanban',
    code: 'S02',
    title: 'Comercial & Funil',
    subtitle: 'Kanban, Leads & Pedidos',
    dotColor: '#f59e0b',
    targetTab: 'kanban',
    bounds: { u1: 4.5, u2: 9.5, v1: 0, v2: 4.1 },
    door: { u: 7.0, v: 4.1 },
    entryPos: { u: 7.0, v: 3.65 },
    standPos: { u: 6.9, v: 3.25 },
    pillPos: { x: 705, y: 178 },
  },
  {
    id: 'finance',
    code: 'S03',
    title: 'Cofre Financeiro',
    subtitle: 'Caixa, Receita & Títulos',
    dotColor: '#22c55e',
    targetTab: 'cash',
    bounds: { u1: 9.5, u2: 14, v1: 0, v2: 4.1 },
    door: { u: 11.75, v: 4.1 },
    entryPos: { u: 11.75, v: 3.55 },
    standPos: { u: 11.45, v: 2.9 },
    pillPos: { x: 965, y: 262 },
  },
  {
    id: 'catalog',
    code: 'S04',
    title: 'Catálogo & Estoque',
    subtitle: 'Produtos, Insumos & Propostas',
    dotColor: '#8b5cf6',
    targetTab: 'catalog',
    bounds: { u1: 0, u2: 4.5, v1: 5.9, v2: 10 },
    door: { u: 2.25, v: 5.9 },
    entryPos: { u: 2.95, v: 6.45 },
    standPos: { u: 3.15, v: 7.85 },
    pillPos: { x: 245, y: 386 },
  },
  {
    id: 'skills',
    code: 'S05',
    title: 'Lab de IA & Skills',
    subtitle: 'Fluxos, Skills & 116 APIs',
    dotColor: '#06b6d4',
    targetTab: 'agents',
    targetSubTab: 'skills',
    bounds: { u1: 4.5, u2: 9.5, v1: 5.9, v2: 10 },
    door: { u: 7.0, v: 5.9 },
    entryPos: { u: 7.0, v: 6.65 },
    standPos: { u: 7.0, v: 8.3 },
    pillPos: { x: 472, y: 556 },
  },
  {
    id: 'gate',
    code: 'S06',
    title: 'Conexões & Rastreio',
    subtitle: 'Integrações & Entregas',
    dotColor: '#ef4444',
    targetTab: 'tracking',
    bounds: { u1: 9.5, u2: 14, v1: 5.9, v2: 10 },
    door: { u: 11.75, v: 5.9 },
    entryPos: { u: 12.65, v: 6.45 },
    standPos: { u: 12.55, v: 8.35 },
    pillPos: { x: 878, y: 572 },
  },
];

const AGENT_CLAY_PALETTE = [
  { main: '#3b7cf5', light: '#79a8ff', dark: '#1f4fb3', shape: 'visor' as const },
  { main: '#e28f52', light: '#f4ba8a', dark: '#a65c29', shape: 'ears' as const },
  { main: '#8ab06f', light: '#b8d4a2', dark: '#54733f', shape: 'tall' as const },
  { main: '#6366f1', light: '#a5b4fc', dark: '#3730a3', shape: 'round' as const },
  { main: '#c25468', light: '#e58c9b', dark: '#802d3c', shape: 'round' as const },
  { main: '#2f9688', light: '#6ac4b8', dark: '#1a6157', shape: 'visor' as const },
];

// Wide 14x10 isometric projection for multi-room HQ
const ISO_CX = 540;
const ISO_CY = 132;
const ISO_SX = 38;
const ISO_SY = 21;
const WALL_H = 56;

function iso(u: number, v: number, z = 0): { x: number; y: number } {
  return {
    x: ISO_CX + (u - v) * ISO_SX,
    y: ISO_CY + (u + v) * ISO_SY - z,
  };
}

function pts(coords: Array<[number, number, number?]>): string {
  return coords
    .map(([u, v, z = 0]) => {
      const p = iso(u, v, z);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');
}

/** Draw a clean extruded architectural wall segment with thickness */
function IsoWall({
  u1,
  v1,
  u2,
  v2,
  h = WALL_H,
  t = 0.22,
}: {
  u1: number;
  v1: number;
  u2: number;
  v2: number;
  h?: number;
  t?: number;
}) {
  const isHorizontal = Math.abs(v1 - v2) < 0.01;
  const aU1 = isHorizontal ? u1 : u1 - t / 2;
  const aU2 = isHorizontal ? u2 : u1 + t / 2;
  const aV1 = isHorizontal ? v1 - t / 2 : v1;
  const aV2 = isHorizontal ? v1 + t / 2 : v2;

  return (
    <g>
      {/* Front-left face (v = aV2) */}
      <polygon
        points={pts([[aU1, aV2, 0], [aU2, aV2, 0], [aU2, aV2, h], [aU1, aV2, h]])}
        fill="var(--ops-wall-l-b)"
        stroke="var(--ops-line)"
        strokeWidth="0.7"
      />
      {/* Front-right face (u = aU2) */}
      <polygon
        points={pts([[aU2, aV1, 0], [aU2, aV2, 0], [aU2, aV2, h], [aU2, aV1, h]])}
        fill="var(--ops-wall-r-b)"
        stroke="var(--ops-line)"
        strokeWidth="0.7"
      />
      {/* Top cap */}
      <polygon
        points={pts([[aU1, aV1, h], [aU2, aV1, h], [aU2, aV2, h], [aU1, aV2, h]])}
        fill="var(--ops-wall-cap)"
        stroke="var(--ops-line)"
        strokeWidth="0.7"
      />
    </g>
  );
}

function defaultRoomForAgent(agent: AgentItem, idx: number): RoomId {
  const role = (agent.role || '').toLowerCase();
  const niche = (agent.niche || '').toLowerCase();
  if (role.includes('sdr') || role.includes('triagem')) return 'inbox';
  if (role.includes('closer') || role.includes('venda')) return 'kanban';
  if (role.includes('follow') || role.includes('market')) return 'catalog';
  if (niche.includes('adv') || niche.includes('jurid') || role.includes('niche')) return 'skills';
  if (role.includes('support') || role.includes('suporte')) return 'gate';
  const cycle: RoomId[] = ['inbox', 'kanban', 'catalog', 'skills', 'finance', 'gate'];
  return cycle[idx % cycle.length];
}

function patrolRoomsForAgent(agent: AgentItem): RoomId[] {
  const role = (agent.role || '').toLowerCase();
  if (role.includes('sdr')) return ['inbox', 'kanban', 'skills', 'gate'];
  if (role.includes('closer')) return ['kanban', 'catalog', 'finance', 'inbox'];
  if (role.includes('follow')) return ['catalog', 'inbox', 'kanban', 'gate'];
  return ['skills', 'finance', 'gate', 'kanban'];
}

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
}

interface AgentSimState {
  room: RoomId;
  u: number;
  v: number;
  waypoints: Array<{ u: number; v: number }>;
  pinned?: boolean;
}

export const OperationsRoom: React.FC<OperationsRoomProps> = ({
  data,
  allAgentSkills,
  onNavigateTab,
  onOpenAgent,
  onRefreshBootstrap,
  showToast,
  subTab: subTabPedida,
  onSubTab: setSubTab,
  rede,
  mapa = null,
  soRede = false,
  onVoltarAoMapa,
}) => {
  const subTab: OpsSubTab = subTabPedida === 'mapa' && !mapa ? 'planta' : subTabPedida;
  const naSala = subTab === 'mapa' || subTab === 'planta';
  const [liveMotion, setLiveMotion] = useState(true);
  // A fachada encolhe quando o conteúdo rola, para dar espaço.
  const [compacto, setCompacto] = useState(false);
  useEffect(() => setCompacto(false), [subTab]);
  const [showLabels, setShowLabels] = useState(true);
  const [showBubbles, setShowBubbles] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<RoomId | null>(null);

  // Company Profile form state
  const [profile, setProfile] = useState<CompanyProfile>(() => ({
    companyName: data.companyProfile?.companyName || '',
    segment: data.companyProfile?.segment || '',
    whatWeDo: data.companyProfile?.whatWeDo || '',
    whoWeServe: data.companyProfile?.whoWeServe || '',
    differentials: data.companyProfile?.differentials || '',
    toneOfVoice: data.companyProfile?.toneOfVoice || '',
    blacklist: data.companyProfile?.blacklist || [],
    forbiddenJargon: data.companyProfile?.forbiddenJargon || [],
    serviceRules: data.companyProfile?.serviceRules || '',
    businessHours: data.companyProfile?.businessHours || '',
    updatedAt: data.companyProfile?.updatedAt || '',
  }));
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    if (!data.companyProfile) return;
    setProfile({
      companyName: data.companyProfile.companyName || '',
      segment: data.companyProfile.segment || '',
      whatWeDo: data.companyProfile.whatWeDo || '',
      whoWeServe: data.companyProfile.whoWeServe || '',
      differentials: data.companyProfile.differentials || '',
      toneOfVoice: data.companyProfile.toneOfVoice || '',
      blacklist: Array.isArray(data.companyProfile.blacklist) ? data.companyProfile.blacklist : [],
      forbiddenJargon: Array.isArray(data.companyProfile.forbiddenJargon) ? data.companyProfile.forbiddenJargon : [],
      serviceRules: data.companyProfile.serviceRules || '',
      businessHours: data.companyProfile.businessHours || '',
      updatedAt: data.companyProfile.updatedAt || '',
    });
  }, [data.companyProfile]);

  const saveCompanyProfile = async () => {
    setSavingProfile(true);
    try {
      const res = await fetch('/api/company-profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Falha ao salvar ficha da empresa.');
      await onRefreshBootstrap();
      showToast('Ficha da empresa salva e aplicada aos agentes');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao salvar ficha da empresa');
    } finally {
      setSavingProfile(false);
    }
  };

  const displayCompany = (data.companyProfile?.companyName || profile.companyName || '').trim();

  // Real metrics derived from ZapFlow bootstrap & unifiedMetrics
  const metrics = useMemo(() => {
    const um = data.unifiedMetrics;
    const awaitingReply = um?.conversations.awaitingReplyCount ?? 0;
    const openDeals = um?.commercial.negotiationCount ?? data.contacts.filter((c) => c.stage !== 'fechado').length;
    const activeOrders = um?.orders.activeCount ?? data.orders.filter((o) => o.op_stage !== 'concluido').length;
    const balance = um?.finance.accountsBalanceBrl ?? 0;
    const financeAlerts = um?.sidebar.financeAlerts ?? 0;
    const productsCount = um?.catalog.totalProducts ?? data.products.length;
    const lowStock = um?.catalog.lowStockCount ?? 0;
    const proposalsCount = um?.proposals.total ?? data.proposals.length;
    const workflowsCount = data.workflows.length;
    const activeAgentsCount = data.agents.filter((a) => a.active).length;
    const waConnected = Boolean(data.whatsapp?.status === 'connected');
    const trackingCount = um?.tracking.contactsWithOrigin ?? 0;
    const apisCount = data.apiCatalog?.length || data.customTools?.length || 116;

    return {
      awaitingReply,
      openDeals,
      activeOrders,
      balance,
      financeAlerts,
      productsCount,
      lowStock,
      proposalsCount,
      workflowsCount,
      activeAgentsCount,
      waConnected,
      trackingCount,
      apisCount,
      skillsCount: allAgentSkills.length,
    };
  }, [data, allAgentSkills.length]);

  const roomMetrics = useMemo<Record<RoomId, { metric: string; detail: string; alert?: boolean; alertText?: string }>>(() => ({
    inbox: {
      metric: metrics.awaitingReply > 0 ? `${metrics.awaitingReply} aguardando` : 'Inbox em dia',
      detail: metrics.waConnected ? 'WhatsApp conectado' : 'WhatsApp em modo local',
      alert: metrics.awaitingReply > 0,
      alertText: `${metrics.awaitingReply} conversa(s) aguardando resposta`,
    },
    kanban: {
      metric: `${metrics.openDeals + metrics.activeOrders} em andamento`,
      detail: `${metrics.openDeals} leads · ${metrics.activeOrders} pedidos`,
    },
    finance: {
      metric: formatBRL(metrics.balance),
      detail: metrics.financeAlerts > 0 ? `${metrics.financeAlerts} alertas financeiros` : 'Saldo disponível',
      alert: metrics.financeAlerts > 0,
      alertText: `${metrics.financeAlerts} pendência(s) no financeiro`,
    },
    catalog: {
      metric: `${metrics.productsCount} itens · ${metrics.proposalsCount} prop.`,
      detail: metrics.lowStock > 0 ? `${metrics.lowStock} com estoque baixo` : 'Estoque monitorado',
      alert: metrics.lowStock > 0,
      alertText: `${metrics.lowStock} item(ns) com estoque baixo`,
    },
    skills: {
      metric: `${metrics.skillsCount} skills · ${metrics.apisCount} APIs`,
      detail: `${metrics.workflowsCount} fluxo(s) ativo(s)`,
    },
    gate: {
      metric: metrics.waConnected ? 'Operação online' : 'Modo local',
      detail: `${metrics.trackingCount} origens rastreadas`,
    },
  }), [metrics]);

  const totalAlerts = useMemo(
    () => ROOMS.filter((r) => roomMetrics[r.id].alert).length,
    [roomMetrics]
  );

  // Agent spatial positions + corridor waypoints
  const [simMap, setSimMap] = useState<Record<string, AgentSimState>>({});

  useEffect(() => {
    setSimMap((prev) => {
      const next: Record<string, AgentSimState> = {};
      const slotCount: Record<string, number> = {};
      data.agents.forEach((agent, idx) => {
        const existing = prev[agent.id];
        if (existing) {
          next[agent.id] = existing;
          return;
        }
        const room = defaultRoomForAgent(agent, idx);
        const rDef = ROOMS.find((r) => r.id === room) || ROOMS[0];
        const slot = slotCount[room] || 0;
        slotCount[room] = slot + 1;
        next[agent.id] = {
          room,
          u: rDef.standPos.u + (slot ? (slot % 2 === 1 ? 0.95 : -0.95) : 0),
          v: rDef.standPos.v + (slot ? 0.5 : 0),
          waypoints: [],
        };
      });
      return next;
    });
  }, [data.agents]);

  // Smooth 60fps kinematic walking loop (no CSS transition teleport on depth re-sort!)
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    const SPEED = 1.9; // isometric floor units per second

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      setSimMap((prev) => {
        let moved = false;
        const next: Record<string, AgentSimState> = {};
        for (const [id, st] of Object.entries(prev)) {
          if (st.waypoints.length === 0) {
            next[id] = st;
            continue;
          }
          const target = st.waypoints[0];
          const du = target.u - st.u;
          const dv = target.v - st.v;
          const dist = Math.hypot(du, dv);
          const step = SPEED * dt;
          moved = true;
          if (dist <= step || dist < 0.02) {
            next[id] = {
              ...st,
              u: target.u,
              v: target.v,
              waypoints: st.waypoints.slice(1),
            };
          } else {
            next[id] = {
              ...st,
              u: st.u + (du / dist) * step,
              v: st.v + (dv / dist) * step,
            };
          }
        }
        return moved ? next : prev;
      });

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const nearestDoorU = (u: number): number => {
    const doors = [2.25, 7.0, 11.75];
    return doors.reduce((best, cur) => (Math.abs(cur - u) < Math.abs(best - u) ? cur : best), doors[0]);
  };

  /** Always route from the agent's ACTUAL (curU, curV) through real doorways — never cuts walls! */
  const buildDoorwayPath = (curU: number, curV: number, toRoom: RoomId, targetU: number, targetV: number) => {
    const rTo = ROOMS.find((r) => r.id === toRoom);
    if (!rTo) return [{ u: targetU, v: targetV }];

    // Already inside destination room? Walk directly on clear floor
    const { u1, u2, v1, v2 } = rTo.bounds;
    if (curU >= u1 && curU <= u2 && curV >= v1 && curV <= v2) {
      return [{ u: targetU, v: targetV }];
    }

    const waypoints: Array<{ u: number; v: number }> = [];
    const exitDoorU = nearestDoorU(curU);

    if (curV < 4.1) {
      // Currently in Top Wing → exit through its doorway to corridor
      waypoints.push({ u: exitDoorU, v: 3.55 });
      waypoints.push({ u: exitDoorU, v: 4.1 });
      waypoints.push({ u: exitDoorU, v: 5.0 });
    } else if (curV > 5.9) {
      // Currently in Bottom Wing → exit through its doorway to corridor
      waypoints.push({ u: exitDoorU, v: 6.45 });
      waypoints.push({ u: exitDoorU, v: 5.9 });
      waypoints.push({ u: exitDoorU, v: 5.0 });
    } else {
      // Already in Corridor → align with center line
      waypoints.push({ u: curU, v: 5.0 });
    }

    // Walk along corridor to destination room's doorway
    waypoints.push({ u: rTo.door.u, v: 5.0 });
    waypoints.push({ u: rTo.door.u, v: rTo.door.v });
    waypoints.push({ u: rTo.entryPos.u, v: rTo.entryPos.v });
    waypoints.push({ u: targetU, v: targetV });
    return waypoints;
  };

  // Autonomous patrol between rooms via the central corridor
  useEffect(() => {
    if (!liveMotion || data.agents.length === 0) return;
    const interval = window.setInterval(() => {
      const activeAgents = data.agents.filter((a) => a.active);
      if (!activeAgents.length) return;
      const chosen = activeAgents[Math.floor(Math.random() * activeAgents.length)];
      setSimMap((prev) => {
        const cur = prev[chosen.id];
        if (!cur || cur.pinned || cur.waypoints.length > 0) return prev;
        const routes = patrolRoomsForAgent(chosen);
        const nextRoom = routes[(routes.indexOf(cur.room) + 1) % routes.length];
        const rDef = ROOMS.find((r) => r.id === nextRoom) || ROOMS[0];
        const others = Object.entries(prev).filter(([id, s]) => id !== chosen.id && s.room === nextRoom).length;
        const targetU = rDef.standPos.u + (others ? (others % 2 === 1 ? 0.75 : -0.75) : 0);
        const targetV = rDef.standPos.v + (others ? 0.3 : 0);
        const path = buildDoorwayPath(cur.u, cur.v, nextRoom, targetU, targetV);
        return {
          ...prev,
          [chosen.id]: {
            ...cur,
            room: nextRoom,
            waypoints: path,
            pinned: false,
          },
        };
      });
    }, 5800);
    return () => window.clearInterval(interval);
  }, [liveMotion, data.agents]);

  const moveAgentToRoom = (agentId: string, roomId: RoomId) => {
    const rDef = ROOMS.find((r) => r.id === roomId);
    if (!rDef) return;
    setSimMap((prev) => {
      const cur = prev[agentId];
      const others = Object.entries(prev).filter(([id, s]) => id !== agentId && s.room === roomId).length;
      const targetU = rDef.standPos.u + (others ? (others % 2 === 1 ? 0.75 : -0.75) : 0);
      const targetV = rDef.standPos.v + (others ? 0.3 : 0);
      const curU = cur?.u ?? rDef.standPos.u;
      const curV = cur?.v ?? rDef.standPos.v;
      const path = buildDoorwayPath(curU, curV, roomId, targetU, targetV);
      return {
        ...prev,
        [agentId]: {
          ...(cur || { u: curU, v: curV }),
          room: roomId,
          waypoints: path,
          pinned: true,
        },
      };
    });
  };

  const resetPositions = () => {
    const fresh: Record<string, AgentSimState> = {};
    const slotCount: Record<string, number> = {};
    data.agents.forEach((agent, idx) => {
      const rm = defaultRoomForAgent(agent, idx);
      const rDef = ROOMS.find((r) => r.id === rm) || ROOMS[0];
      const slot = slotCount[rm] || 0;
      slotCount[rm] = slot + 1;
      fresh[agent.id] = {
        room: rm,
        u: rDef.standPos.u + (slot ? 1.0 : 0),
        v: rDef.standPos.v + (slot ? 0.5 : 0),
        waypoints: [],
        pinned: false,
      };
    });
    setSimMap(fresh);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const activityTextFor = (agent: AgentItem, roomId: RoomId): string => {
    if (!agent.active) return 'Pausado';
    const skillsCount = (agent.skills || []).length;
    switch (roomId) {
      case 'inbox':
        return metrics.awaitingReply > 0 ? `Triando ${metrics.awaitingReply} conversa(s)` : 'Inbox monitorado';
      case 'kanban':
        return `Movendo ${metrics.openDeals + metrics.activeOrders} cards`;
      case 'finance':
        return `Caixa ${formatBRL(metrics.balance)}`;
      case 'catalog':
        return `${metrics.productsCount} itens no catálogo`;
      case 'skills':
        return skillsCount > 0 ? `${skillsCount} skill(s) ativas` : `${metrics.apisCount} APIs conectadas`;
      case 'gate':
        return metrics.waConnected ? 'Conexões online' : 'Checando integrações';
      default:
        return 'Em operação';
    }
  };

  const sortedAgents = useMemo(() => {
    return data.agents
      .map((agent, idx) => {
        const sim = simMap[agent.id] || {
          room: defaultRoomForAgent(agent, idx),
          ...ROOMS[0].standPos,
          waypoints: [],
        };
        return { agent, idx, sim, depth: sim.u + sim.v };
      })
      .sort((a, b) => a.depth - b.depth);
  }, [data.agents, simMap]);

  const renderAgentCharacter = ({ agent, idx, sim }: { agent: AgentItem; idx: number; sim: AgentSimState }) => {
    const pos = iso(sim.u, sim.v, 0);
    const pal = AGENT_CLAY_PALETTE[idx % AGENT_CLAY_PALETTE.length];
    const isSelected = selectedAgentId === agent.id;
    const shortName = agent.name.split(' · ')[0];
    const activity = activityTextFor(agent, sim.room);
    const walking = sim.waypoints.length > 0;

    return (
      <g
        key={agent.id}
        className={`ops-agent-hit ops-agent-walk ${agent.active ? 'is-active' : 'is-paused'} ${isSelected ? 'is-selected' : ''}`}
        transform={`translate(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)})`}
        onClick={(e) => {
          e.stopPropagation();
          setSelectedAgentId(agent.id);
          setSelectedRoomId(null);
        }}
      >
        {isSelected && (
          <ellipse cx="0" cy="2" rx="24" ry="12" fill="none" stroke={pal.main} strokeWidth="2.2" strokeDasharray="4 3" />
        )}
        <ellipse cx="0" cy="2" rx="17" ry="8.5" fill="rgba(15, 23, 42, 0.22)" />

        <g className={walking ? 'ops-agent-waddle' : agent.active && liveMotion ? 'ops-agent-bob' : ''} style={{ animationDelay: `${(idx % 5) * 0.4}s` }}>
          <ellipse className={walking ? 'ops-foot-l' : ''} cx="-6" cy="-1" rx="4.5" ry="3" fill={pal.dark} />
          <ellipse className={walking ? 'ops-foot-r' : ''} cx="6" cy="-1" rx="4.5" ry="3" fill={pal.dark} />

          {pal.shape === 'tall' ? (
            <path
              d="M -13 -5 C -14 -22, -12 -46, 0 -48 C 12 -46, 14 -22, 13 -5 C 11 1, -11 1, -13 -5 Z"
              fill={`url(#opsAgentGrad${idx % AGENT_CLAY_PALETTE.length})`}
            />
          ) : pal.shape === 'ears' ? (
            <g>
              <ellipse cx="-7" cy="-44" rx="4.5" ry="10" transform="rotate(-24 -7 -44)" fill={`url(#opsAgentGrad${idx % AGENT_CLAY_PALETTE.length})`} />
              <ellipse cx="7" cy="-44" rx="4.5" ry="10" transform="rotate(24 7 -44)" fill={`url(#opsAgentGrad${idx % AGENT_CLAY_PALETTE.length})`} />
              <rect x="-16" y="-40" width="32" height="36" rx="16" fill={`url(#opsAgentGrad${idx % AGENT_CLAY_PALETTE.length})`} />
            </g>
          ) : (
            <rect
              x="-16"
              y="-40"
              width="32"
              height="36"
              rx="16"
              fill={`url(#opsAgentGrad${idx % AGENT_CLAY_PALETTE.length})`}
            />
          )}

          {pal.shape === 'visor' ? (
            <rect x="-9" y="-30" width="18" height="6.5" rx="3.2" fill="#0f172a" opacity="0.82" />
          ) : (
            <g fill="#0f172a" opacity="0.78">
              <circle cx="-5" cy="-28" r="1.9" />
              <circle cx="5" cy="-28" r="1.9" />
            </g>
          )}

          <circle
            cx="12"
            cy="-38"
            r="3.8"
            fill={agent.active ? '#22c55e' : '#94a3b8'}
            stroke="#ffffff"
            strokeWidth="1.5"
          />
        </g>

        {showBubbles ? (
          <g transform="translate(0, -64)">
            <rect x="-62" y="-16" width="124" height="30" rx="9" className="ops-agent-bubble-bg" />
            <text x="0" y="-4" textAnchor="middle" className="ops-agent-bubble-name">{shortName}</text>
            <text x="0" y="8" textAnchor="middle" className="ops-agent-bubble-task">{activity.slice(0, 22)}</text>
          </g>
        ) : (
          <g transform="translate(0, -54)">
            <rect x="-28" y="-10" width="56" height="17" rx="8.5" className="ops-agent-tag-bg" />
            <text x="0" y="2" textAnchor="middle" className="ops-agent-tag-name">{shortName}</text>
          </g>
        )}
      </g>
    );
  };

  const topWingAgents = sortedAgents.filter((a) => a.sim.v < 4.1);
  const corridorAgents = sortedAgents.filter((a) => a.sim.v >= 4.1 && a.sim.v <= 5.9);
  const bottomWingAgents = sortedAgents.filter((a) => a.sim.v > 5.9);

  const agentInRoom = (roomId: RoomId) =>
    sortedAgents.some((a) => a.agent.active && a.sim.room === roomId && a.sim.waypoints.length === 0);

  const selectedAgent = selectedAgentId ? data.agents.find((a) => a.id === selectedAgentId) || null : null;
  const selectedRoom = selectedRoomId ? ROOMS.find((r) => r.id === selectedRoomId) || null : null;

  const kanbanCols = useMemo(() => {
    const stages = ['novo', 'qualificacao', 'proposta', 'fechado'];
    return stages.map((st) => Math.min(3, Math.max(1, data.contacts.filter((c) => c.stage === st).length)));
  }, [data.contacts]);

  if (!naSala) {
    const [titulo, sobre] = TITULO_SECAO[subTab] || ['Sua Operação', ''];
    return (
      <div className="pg" key={subTab}>
        <header className="pg-topo">
          <div>
            <h1>{titulo}</h1>
            {sobre && <p>{sobre}</p>}
          </div>
        </header>
        {subTab === 'ficha' ? (
          soRede ? null : <FichaEmpresa perfil={profile} setPerfil={setProfile} original={data.companyProfile} salvando={savingProfile} onSalvar={saveCompanyProfile} />
        ) : (
          rede
        )}
      </div>
    );
  }

  return (
    <div className={`op-palco ${compacto ? 'is-compacto' : ''}`} data-theme="dark">
      <OperacaoFachada
        data={data}
        aba={subTab}
        temMapa={Boolean(mapa)}
        agentesAtivos={metrics.activeAgentsCount}
        alertas={totalAlerts}
        onVoltarAoMapa={() => (onVoltarAoMapa ? onVoltarAoMapa() : setSubTab('mapa'))}
        onIr={(t) => onNavigateTab(t)}
      />
      <div
        className="op-conteudo"
        key={subTab}
        onScroll={(e) => {
          const y = (e.target as HTMLElement).scrollTop;
          if (e.target !== e.currentTarget) return;
          setCompacto((c) => (c ? y > 8 : y > 56));
        }}
      >
      {subTab === 'mapa' ? (
        <div className="op-mapa">{mapa}</div>
      ) : (
      <>

      {/* Interactive Multi-Room Isometric Stage */}
      <div
        className={`ops-room-stage ${dragging ? 'is-dragging' : ''}`}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button, .ops-station-pill, .ops-agent-hit, .ops-inspector, .ops-room-floor')) return;
          setDragging(true);
          dragOrigin.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
        }}
        onPointerMove={(e) => {
          if (!dragging || !dragOrigin.current) return;
          const dx = e.clientX - dragOrigin.current.x;
          const dy = e.clientY - dragOrigin.current.y;
          setPan({ x: Math.max(-280, Math.min(280, dragOrigin.current.px + dx)), y: Math.max(-200, Math.min(200, dragOrigin.current.py + dy)) });
        }}
        onPointerUp={() => {
          setDragging(false);
          dragOrigin.current = null;
        }}
        onPointerLeave={() => {
          setDragging(false);
          dragOrigin.current = null;
        }}
      >
        <div
          className="ops-room-camera"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
        >
          <svg
            className="ops-iso-svg"
            viewBox="0 0 1240 690"
            role="img"
            aria-label="Planta baixa isométrica de 6 salas da operação ZapFlow"
          >
            <defs>
              <linearGradient id="opsFloorTop" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="var(--ops-floor-a)" />
                <stop offset="100%" stopColor="var(--ops-floor-b)" />
              </linearGradient>
              <linearGradient id="opsMetalFront" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#cfd4dc" />
                <stop offset="100%" stopColor="#77808e" />
              </linearGradient>
              <linearGradient id="opsMetalSide" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#8992a0" />
                <stop offset="100%" stopColor="#5e6775" />
              </linearGradient>
              <linearGradient id="opsWoodTop" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#c4956a" />
                <stop offset="100%" stopColor="#9e6f47" />
              </linearGradient>
              <linearGradient id="opsGlass" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="rgba(167, 243, 208, 0.55)" />
                <stop offset="100%" stopColor="rgba(147, 197, 253, 0.25)" />
              </linearGradient>
              <filter id="opsDropShadow" x="-15%" y="-15%" width="130%" height="135%">
                <feDropShadow dx="0" dy="22" stdDeviation="20" floodColor="#0f172a" floodOpacity="0.22" />
              </filter>
              <filter id="opsSoftShadow" x="-30%" y="-30%" width="160%" height="160%">
                <feDropShadow dx="0" dy="5" stdDeviation="4" floodColor="#0f172a" floodOpacity="0.2" />
              </filter>
              {AGENT_CLAY_PALETTE.map((pal, i) => (
                <radialGradient key={i} id={`opsAgentGrad${i}`} cx="34%" cy="28%" r="72%">
                  <stop offset="0%" stopColor={pal.light} />
                  <stop offset="55%" stopColor={pal.main} />
                  <stop offset="100%" stopColor={pal.dark} />
                </radialGradient>
              ))}
            </defs>

            {/* === 1. HQ BASE SLAB === */}
            <g filter="url(#opsDropShadow)">
              <polygon points={pts([[0, 10, 0], [14, 10, 0], [14, 10, -22], [0, 10, -22]])} fill="var(--ops-slab-l)" />
              <polygon points={pts([[14, 0, 0], [14, 10, 0], [14, 10, -22], [14, 0, -22]])} fill="var(--ops-slab-r)" />
              <polygon points={pts([[0, 0, 0], [14, 0, 0], [14, 10, 0], [0, 10, 0]])} fill="url(#opsFloorTop)" stroke="var(--ops-line)" strokeWidth="1" />
            </g>

            {/* === 2. CENTRAL CORRIDOR FLOOR STRIP (v: 4.1..5.9) === */}
            <polygon
              points={pts([[0.15, 4.1, 0.6], [13.85, 4.1, 0.6], [13.85, 5.9, 0.6], [0.15, 5.9, 0.6]])}
              fill="var(--ops-corridor)"
            />
            {/* Subtle corridor guide line */}
            <line
              x1={iso(1.1, 5.0, 1).x}
              y1={iso(1.1, 5.0, 1).y}
              x2={iso(12.9, 5.0, 1).x}
              y2={iso(12.9, 5.0, 1).y}
              stroke="var(--ops-grid)"
              strokeWidth="1.2"
              strokeDasharray="6 6"
              opacity="0.55"
            />

            {/* === 3. CLICKABLE ROOM FLOOR ZONES (with live alert / selection glow) === */}
            {ROOMS.map((rm) => {
              const info = roomMetrics[rm.id];
              const isSelected = selectedRoomId === rm.id;
              const { u1, u2, v1, v2 } = rm.bounds;
              const fill = isSelected
                ? 'var(--ops-room-selected)'
                : info.alert
                  ? 'var(--ops-room-alert)'
                  : 'transparent';
              return (
                <g
                  key={rm.id}
                  className="ops-room-floor"
                  onClick={() => {
                    setSelectedRoomId(rm.id);
                    setSelectedAgentId(null);
                  }}
                >
                  <polygon
                    points={pts([[u1 + 0.12, v1 + 0.12, 1], [u2 - 0.12, v1 + 0.12, 1], [u2 - 0.12, v2 - 0.12, 1], [u1 + 0.12, v2 - 0.12, 1]])}
                    fill={fill}
                    stroke={isSelected ? rm.dotColor : info.alert ? 'rgba(239,68,68,0.45)' : 'var(--ops-line)'}
                    strokeWidth={isSelected ? '1.8' : '0.8'}
                  />
                  {/* Subtle floor room code watermark */}
                  {(() => {
                    const p = iso(u1 + 0.7, v2 - 0.45, 1.5);
                    return (
                      <text x={p.x} y={p.y} className="ops-room-code">
                        {rm.code}
                      </text>
                    );
                  })()}
                </g>
              );
            })}

            {/* === 4. BACK ARCHITECTURAL WALLS (Top Wing outer & dividers) === */}
            {/* Back-right perimeter wall (v = 0) */}
            <IsoWall u1={0} v1={0} u2={14} v2={0} h={WALL_H + 14} />
            {/* Back-left perimeter wall (u = 0) */}
            <IsoWall u1={0} v1={0} u2={0} v2={10} h={WALL_H + 14} />

            {/* Top wing internal room dividers */}
            <IsoWall u1={4.5} v1={0} u2={4.5} v2={4.1} h={WALL_H} />
            <IsoWall u1={9.5} v1={0} u2={9.5} v2={4.1} h={WALL_H} />

            {/* === 4B. TOP WING WALL SIGNAGE (on back wall v = 0.14) === */}
            {showLabels && (
              <g className="ops-wall-signs">
                {[
                  { u: 0.7, text: 'S01 · ATENDIMENTO', color: '#3b82f6' },
                  { u: 5.1, text: 'S02 · COMERCIAL & FUNIL', color: '#f59e0b' },
                  { u: 10.1, text: 'S03 · COFRE FINANCEIRO', color: '#22c55e' },
                ].map((s, si) => {
                  const p = iso(s.u, 0.14, 58);
                  return (
                    <g key={si} transform={`translate(${p.x.toFixed(1)}, ${p.y.toFixed(1)}) skewY(28.9)`}>
                      <circle cx="0" cy="-3" r="3.2" fill={s.color} />
                      <text x="8" y="0" className="ops-wall-sign-txt">{s.text}</text>
                    </g>
                  );
                })}
              </g>
            )}

            {/* === 5. TOP WING FURNITURE (inside S01, S02, S03) === */}
            {/* S01: Atendimento WhatsApp — Grounded dual-monitor command desk + live typing bars */}
            <g className="ops-station-obj" onClick={() => { setSelectedRoomId('inbox'); setSelectedAgentId(null); }}>
              <polygon points={pts([[1.0, 0.85, 1.2], [3.4, 0.85, 1.2], [3.4, 1.85, 1.2], [1.0, 1.85, 1.2]])} fill="rgba(15,23,42,0.14)" />
              {/* Desk legs */}
              <line x1={iso(1.12, 1.75, 0).x} y1={iso(1.12, 1.75, 0).y} x2={iso(1.12, 1.75, 24).x} y2={iso(1.12, 1.75, 24).y} stroke="#5c3d24" strokeWidth="3.5" />
              <line x1={iso(3.28, 1.75, 0).x} y1={iso(3.28, 1.75, 0).y} x2={iso(3.28, 1.75, 24).x} y2={iso(3.28, 1.75, 24).y} stroke="#5c3d24" strokeWidth="3.5" />
              <line x1={iso(3.28, 0.95, 0).x} y1={iso(3.28, 0.95, 0).y} x2={iso(3.28, 0.95, 24).x} y2={iso(3.28, 0.95, 24).y} stroke="#472f1b" strokeWidth="3.5" />
              {/* Tabletop */}
              <polygon points={pts([[1.0, 0.9, 25], [3.4, 0.9, 25], [3.4, 1.8, 25], [1.0, 1.8, 25]])} fill="url(#opsWoodTop)" stroke="#7c5230" strokeWidth="0.8" />
              <polygon points={pts([[1.0, 1.8, 20], [3.4, 1.8, 20], [3.4, 1.8, 25], [1.0, 1.8, 25]])} fill="#855834" />
              <polygon points={pts([[3.4, 0.9, 20], [3.4, 1.8, 20], [3.4, 1.8, 25], [3.4, 0.9, 25]])} fill="#6e4729" />
              {/* Monitor stands + screens */}
              <line x1={iso(1.7, 1.1, 25).x} y1={iso(1.7, 1.1, 25).y} x2={iso(1.7, 1.1, 32).x} y2={iso(1.7, 1.1, 32).y} stroke="#475569" strokeWidth="3" />
              <line x1={iso(2.7, 1.1, 25).x} y1={iso(2.7, 1.1, 25).y} x2={iso(2.7, 1.1, 32).x} y2={iso(2.7, 1.1, 32).y} stroke="#475569" strokeWidth="3" />
              <polygon points={pts([[1.25, 1.05, 31], [2.1, 1.05, 31], [2.1, 1.05, 55], [1.25, 1.05, 55]])} fill="#1e293b" stroke="#0f172a" strokeWidth="1" />
              <polygon points={pts([[2.28, 1.05, 31], [3.13, 1.05, 31], [3.13, 1.05, 55], [2.28, 1.05, 55]])} fill="#1e293b" stroke="#0f172a" strokeWidth="1" />
              {/* Animated chat activity bars on monitors */}
              <line className="ops-monitor-bar" x1={iso(1.38, 1.07, 46).x} y1={iso(1.38, 1.07, 46).y} x2={iso(1.96, 1.07, 46).x} y2={iso(1.96, 1.07, 46).y} stroke="#4ade80" strokeWidth="2.2" />
              <line className="ops-monitor-bar ops-delay-1" x1={iso(1.38, 1.07, 39).x} y1={iso(1.38, 1.07, 39).y} x2={iso(1.82, 1.07, 39).x} y2={iso(1.82, 1.07, 39).y} stroke="#94a3b8" strokeWidth="1.8" />
              <line className="ops-monitor-bar ops-delay-2" x1={iso(2.4, 1.07, 46).x} y1={iso(2.4, 1.07, 46).y} x2={iso(2.98, 1.07, 46).x} y2={iso(2.98, 1.07, 46).y} stroke="#60a5fa" strokeWidth="2.2" />
              <line className="ops-monitor-bar" x1={iso(2.4, 1.07, 39).x} y1={iso(2.4, 1.07, 39).y} x2={iso(2.86, 1.07, 39).x} y2={iso(2.86, 1.07, 39).y} stroke="#94a3b8" strokeWidth="1.8" />
              {(() => {
                const p = iso(2.2, 1.05, 65);
                return (
                  <g className="ops-obj-num">
                    <rect x={p.x - 16} y={p.y - 11} width="32" height="18" rx="9" fill={metrics.awaitingReply > 0 ? '#ef4444' : '#3b82f6'} />
                    <text x={p.x} y={p.y + 2} textAnchor="middle">{metrics.awaitingReply}</text>
                  </g>
                );
              })()}
            </g>

            {/* S02: Comercial & Funil — Animated Kanban Wall + Grounded Conference Table */}
            <g className="ops-station-obj" onClick={() => { setSelectedRoomId('kanban'); setSelectedAgentId(null); }}>
              <polygon points={pts([[5.2, 0.22, 14], [8.8, 0.22, 14], [8.8, 0.22, 54], [5.2, 0.22, 54]])} fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.4" />
              {[
                { u1: 5.4, col: '#93c5fd', count: kanbanCols[0] },
                { u1: 6.25, col: '#fde047', count: kanbanCols[1] },
                { u1: 7.1, col: '#c4b5fd', count: kanbanCols[2] },
                { u1: 7.95, col: '#86efac', count: kanbanCols[3] },
              ].map((k, ci) => (
                <g key={ci}>
                  {Array.from({ length: k.count }).map((_, cIdx) => {
                    const cz = 40 - cIdx * 9.5;
                    return (
                      <polygon
                        key={cIdx}
                        className={ci === 1 && cIdx === 0 ? 'ops-kanban-pulse' : ''}
                        points={pts([[k.u1, 0.24, cz], [k.u1 + 0.65, 0.24, cz], [k.u1 + 0.65, 0.24, cz + 7], [k.u1, 0.24, cz + 7]])}
                        fill={k.col}
                      />
                    );
                  })}
                </g>
              ))}
              {/* Grounded conference table with shadow & 4 legs */}
              <polygon points={pts([[5.85, 1.45, 1.2], [8.15, 1.45, 1.2], [8.15, 2.45, 1.2], [5.85, 2.45, 1.2]])} fill="rgba(15,23,42,0.12)" />
              <line x1={iso(6.0, 2.35, 0).x} y1={iso(6.0, 2.35, 0).y} x2={iso(6.0, 2.35, 20).x} y2={iso(6.0, 2.35, 20).y} stroke="#64748b" strokeWidth="3" />
              <line x1={iso(8.0, 2.35, 0).x} y1={iso(8.0, 2.35, 0).y} x2={iso(8.0, 2.35, 20).x} y2={iso(8.0, 2.35, 20).y} stroke="#64748b" strokeWidth="3" />
              <line x1={iso(8.0, 1.55, 0).x} y1={iso(8.0, 1.55, 0).y} x2={iso(8.0, 1.55, 20).x} y2={iso(8.0, 1.55, 20).y} stroke="#475569" strokeWidth="3" />
              <polygon points={pts([[5.85, 1.45, 21], [8.15, 1.45, 21], [8.15, 2.45, 21], [5.85, 2.45, 21]])} fill="var(--ops-table-top)" stroke="var(--ops-line)" strokeWidth="0.9" />
              <polygon points={pts([[5.85, 2.45, 17], [8.15, 2.45, 17], [8.15, 2.45, 21], [5.85, 2.45, 21]])} fill="var(--ops-slab-l)" />
              <polygon points={pts([[8.15, 1.45, 17], [8.15, 2.45, 17], [8.15, 2.45, 21], [8.15, 1.45, 21]])} fill="var(--ops-slab-r)" />
              {(() => {
                const p = iso(7.0, 0.25, 62);
                return (
                  <g className="ops-obj-num">
                    <rect x={p.x - 18} y={p.y - 11} width="36" height="18" rx="9" fill="#f59e0b" />
                    <text x={p.x} y={p.y + 2} textAnchor="middle">{metrics.openDeals + metrics.activeOrders}</text>
                  </g>
                );
              })()}
            </g>

            {/* S03: Cofre Financeiro — Metallic Vault with SPINNING WHEEL when agent is working! */}
            <g className="ops-station-obj" onClick={() => { setSelectedRoomId('finance'); setSelectedAgentId(null); }}>
              <polygon points={pts([[10.4, 0.55, 1.2], [12.45, 0.55, 1.2], [12.45, 2.05, 1.2], [10.4, 2.05, 1.2]])} fill="rgba(15,23,42,0.16)" />
              <polygon points={pts([[10.5, 0.55, 52], [12.3, 0.55, 52], [12.3, 1.95, 52], [10.5, 1.95, 52]])} fill="#b8c0cc" stroke="#64748b" strokeWidth="0.9" />
              <polygon points={pts([[10.5, 1.95, 0], [12.3, 1.95, 0], [12.3, 1.95, 52], [10.5, 1.95, 52]])} fill="url(#opsMetalSide)" stroke="#475569" strokeWidth="0.9" />
              <polygon points={pts([[12.3, 0.55, 0], [12.3, 1.95, 0], [12.3, 1.95, 52], [12.3, 0.55, 52]])} fill="url(#opsMetalFront)" stroke="#475569" strokeWidth="0.9" />
              {(() => {
                const c = iso(12.32, 1.25, 27);
                const top = iso(11.4, 1.25, 62);
                const vaultActive = agentInRoom('finance');
                return (
                  <g>
                    <g transform={`translate(${c.x.toFixed(1)}, ${c.y.toFixed(1)})`}>
                      <g className={vaultActive ? 'ops-vault-spin' : ''}>
                        <ellipse cx="0" cy="0" rx="9" ry="11" fill="#64748b" stroke="#334155" strokeWidth="1.8" />
                        <line x1="-7" y1="-4" x2="7" y2="4" stroke="#cbd5e1" strokeWidth="1.8" />
                        <line x1="-7" y1="4" x2="7" y2="-4" stroke="#cbd5e1" strokeWidth="1.8" />
                        <ellipse cx="0" cy="0" rx="3.2" ry="4" fill="#e2e8f0" />
                      </g>
                    </g>
                    <circle cx={c.x - 9} cy={c.y - 16} r="2.6" className="ops-led-blink" fill={vaultActive ? '#22c55e' : metrics.financeAlerts > 0 ? '#ef4444' : '#22c55e'} />
                    <g className="ops-obj-num">
                      <rect x={top.x - 28} y={top.y - 11} width="56" height="18" rx="9" fill={metrics.financeAlerts > 0 ? '#ef4444' : '#22c55e'} />
                      <text x={top.x} y={top.y + 2} textAnchor="middle">{formatBRL(metrics.balance).replace(/\s/g, '')}</text>
                    </g>
                  </g>
                );
              })()}
            </g>

            {/* === 5B. TOP WING AGENTS (properly occluded BEHIND the v=4.1 corridor wall!) === */}
            {topWingAgents.map(renderAgentCharacter)}

            {/* === 6. CORRIDOR WALLS WITH OPEN DOORWAYS (Top Wing v = 4.1) === */}
            {/* S01 wall segments around doorway u=2.25 */}
            <IsoWall u1={0} v1={4.1} u2={1.45} v2={4.1} h={WALL_H - 12} />
            <IsoWall u1={3.05} v1={4.1} u2={6.2} v2={4.1} h={WALL_H - 12} />
            {/* S02/S03 wall segments around doorways u=7.0 and u=11.75 */}
            <IsoWall u1={7.8} v1={4.1} u2={10.95} v2={4.1} h={WALL_H - 12} />
            <IsoWall u1={12.55} v1={4.1} u2={14} v2={4.1} h={WALL_H - 12} />

            {/* === 6B. CORRIDOR AGENTS (in front of v=4.1 wall, BEHIND v=5.9 wall!) === */}
            {corridorAgents.map(renderAgentCharacter)}

            {/* === 7. CORRIDOR WALLS WITH OPEN DOORWAYS (Bottom Wing v = 5.9) === */}
            <IsoWall u1={0} v1={5.9} u2={1.45} v2={5.9} h={WALL_H - 16} />
            <IsoWall u1={3.05} v1={5.9} u2={6.2} v2={5.9} h={WALL_H - 16} />
            <IsoWall u1={7.8} v1={5.9} u2={10.95} v2={5.9} h={WALL_H - 16} />
            <IsoWall u1={12.55} v1={5.9} u2={14} v2={5.9} h={WALL_H - 16} />

            {/* Bottom wing internal dividers */}
            <IsoWall u1={4.5} v1={5.9} u2={4.5} v2={10} h={WALL_H - 16} />
            <IsoWall u1={9.5} v1={5.9} u2={9.5} v2={10} h={WALL_H - 16} />

            {/* === 8. BOTTOM WING FURNITURE (grounded 3D inside S04, S05, S06) === */}
            {/* S04: Catálogo & Estoque — 4-post grounded metal shelving + boxes */}
            <g className="ops-station-obj" onClick={() => { setSelectedRoomId('catalog'); setSelectedAgentId(null); }}>
              <polygon points={pts([[0.55, 6.45, 1.2], [2.4, 6.45, 1.2], [2.4, 7.2, 1.2], [0.55, 7.2, 1.2]])} fill="rgba(15,23,42,0.14)" />
              {[
                [0.58, 6.48],
                [2.38, 6.48],
                [0.58, 7.15],
                [2.38, 7.15],
              ].map(([pu, pv], pi) => (
                <line key={pi} x1={iso(pu, pv, 0).x} y1={iso(pu, pv, 0).y} x2={iso(pu, pv, 46).x} y2={iso(pu, pv, 46).y} stroke="#64748b" strokeWidth="2.4" />
              ))}
              <polygon points={pts([[0.58, 6.48, 22], [2.38, 6.48, 22], [2.38, 7.15, 22], [0.58, 7.15, 22]])} fill="#94a3b8" stroke="#64748b" strokeWidth="0.7" />
              {[0.72, 1.32, 1.88].map((bu, bi) => (
                <g key={bi}>
                  <polygon points={pts([[bu, 6.55, 36], [bu + 0.4, 6.55, 36], [bu + 0.4, 7.05, 36], [bu, 7.05, 36]])} fill="#deb887" stroke="#9e764a" strokeWidth="0.6" />
                  <polygon points={pts([[bu, 7.05, 23], [bu + 0.4, 7.05, 23], [bu + 0.4, 7.05, 36], [bu, 7.05, 36]])} fill="#c49a6c" />
                  <polygon points={pts([[bu + 0.4, 6.55, 23], [bu + 0.4, 7.05, 23], [bu + 0.4, 7.05, 36], [bu + 0.4, 6.55, 36]])} fill="#a87e51" />
                </g>
              ))}
              <polygon points={pts([[0.58, 6.48, 44], [2.38, 6.48, 44], [2.38, 7.15, 44], [0.58, 7.15, 44]])} fill="#cbd5e1" stroke="#64748b" strokeWidth="0.7" />
              <polygon points={pts([[0.65, 8.5, 18], [1.35, 8.5, 18], [1.35, 9.15, 18], [0.65, 9.15, 18]])} fill="#deb887" stroke="#9e764a" strokeWidth="0.6" />
              <polygon points={pts([[0.65, 9.15, 0], [1.35, 9.15, 0], [1.35, 9.15, 18], [0.65, 9.15, 18]])} fill="#c49a6c" />
              <polygon points={pts([[1.35, 8.5, 0], [1.35, 9.15, 0], [1.35, 9.15, 18], [1.35, 8.5, 18]])} fill="#a87e51" />
              {(() => {
                const p = iso(1.5, 6.8, 56);
                return (
                  <g className="ops-obj-num">
                    <rect x={p.x - 16} y={p.y - 11} width="32" height="18" rx="9" fill="#8b5cf6" />
                    <text x={p.x} y={p.y + 2} textAnchor="middle">{metrics.productsCount}</text>
                  </g>
                );
              })()}
            </g>

            {/* S05: Lab de IA & Skills — Grounded Bookcase + Grounded Terminal with live data pulse */}
            <g className="ops-station-obj" onClick={() => { setSelectedRoomId('skills'); setSelectedAgentId(null); }}>
              <polygon points={pts([[4.95, 6.3, 1.2], [6.55, 6.3, 1.2], [6.55, 7.05, 1.2], [4.95, 7.05, 1.2]])} fill="rgba(15,23,42,0.16)" />
              <polygon points={pts([[4.95, 6.3, 46], [6.5, 6.3, 46], [6.5, 7.0, 46], [4.95, 7.0, 46]])} fill="#262b33" />
              <polygon points={pts([[4.95, 7.0, 0], [6.5, 7.0, 0], [6.5, 7.0, 46], [4.95, 7.0, 46]])} fill="#1f242c" />
              <polygon points={pts([[6.5, 6.3, 0], [6.5, 7.0, 0], [6.5, 7.0, 46], [6.5, 6.3, 46]])} fill="#151920" />
              {['#3b82f6', '#22c55e', '#f59e0b', '#8b5cf6', '#06b6d4'].map((col, bIdx) => {
                const bu = 5.1 + bIdx * 0.26;
                return (
                  <polygon
                    key={bIdx}
                    points={pts([[bu, 7.02, 22], [bu + 0.18, 7.02, 22], [bu + 0.18, 7.02, 38], [bu, 7.02, 38]])}
                    fill={col}
                  />
                );
              })}
              <polygon points={pts([[7.5, 6.45, 1.2], [8.9, 6.45, 1.2], [8.9, 7.25, 1.2], [7.5, 7.25, 1.2]])} fill="rgba(15,23,42,0.12)" />
              <line x1={iso(7.6, 7.2, 0).x} y1={iso(7.6, 7.2, 0).y} x2={iso(7.6, 7.2, 21).x} y2={iso(7.6, 7.2, 21).y} stroke="#64748b" strokeWidth="2.6" />
              <line x1={iso(8.8, 7.2, 0).x} y1={iso(8.8, 7.2, 0).y} x2={iso(8.8, 7.2, 21).x} y2={iso(8.8, 7.2, 21).y} stroke="#64748b" strokeWidth="2.6" />
              <polygon points={pts([[7.5, 6.45, 22], [8.9, 6.45, 22], [8.9, 7.25, 22], [7.5, 7.25, 22]])} fill="var(--ops-table-top)" stroke="var(--ops-line)" strokeWidth="0.8" />
              <polygon points={pts([[7.75, 6.6, 26], [8.65, 6.6, 26], [8.65, 6.6, 46], [7.75, 6.6, 46]])} fill="#1e293b" />
              <line className="ops-monitor-bar" x1={iso(7.88, 6.62, 39).x} y1={iso(7.88, 6.62, 39).y} x2={iso(8.52, 6.62, 39).x} y2={iso(8.52, 6.62, 39).y} stroke="#22d3ee" strokeWidth="2.2" />
              <line className="ops-monitor-bar ops-delay-1" x1={iso(7.88, 6.62, 33).x} y1={iso(7.88, 6.62, 33).y} x2={iso(8.34, 6.62, 33).x} y2={iso(8.34, 6.62, 33).y} stroke="#a78bfa" strokeWidth="1.8" />
              {(() => {
                const p = iso(5.75, 6.65, 58);
                return (
                  <g className="ops-obj-num">
                    <rect x={p.x - 16} y={p.y - 11} width="32" height="18" rx="9" fill="#06b6d4" />
                    <text x={p.x} y={p.y + 2} textAnchor="middle">{metrics.skillsCount}</text>
                  </g>
                );
              })()}
            </g>

            {/* S06: Conexões & Rastreio — Grounded Security Gate + Live Radar Ping */}
            <g className="ops-station-obj" onClick={() => { setSelectedRoomId('gate'); setSelectedAgentId(null); }}>
              <polygon points={pts([[10.2, 6.85, 1.2], [12.0, 6.85, 1.2], [12.0, 7.4, 1.2], [10.2, 7.4, 1.2]])} fill="rgba(15,23,42,0.14)" />
              <polygon points={pts([[10.25, 6.85, 38], [10.6, 6.85, 38], [10.6, 7.35, 38], [10.25, 7.35, 38]])} fill="#d1d5db" />
              <polygon points={pts([[10.25, 7.35, 0], [10.6, 7.35, 0], [10.6, 7.35, 38], [10.25, 7.35, 38]])} fill="url(#opsMetalSide)" />
              <polygon points={pts([[10.6, 6.85, 0], [10.6, 7.35, 0], [10.6, 7.35, 38], [10.6, 6.85, 38]])} fill="url(#opsMetalFront)" />
              <polygon points={pts([[10.6, 7.1, 10], [11.6, 7.1, 10], [11.6, 7.1, 34], [10.6, 7.1, 34]])} fill="url(#opsGlass)" stroke="#6ee7b7" strokeWidth="1" />
              <polygon points={pts([[11.6, 6.85, 38], [11.95, 6.85, 38], [11.95, 7.35, 38], [11.6, 7.35, 38]])} fill="#d1d5db" />
              <polygon points={pts([[11.6, 7.35, 0], [11.95, 7.35, 0], [11.95, 7.35, 38], [11.6, 7.35, 38]])} fill="url(#opsMetalSide)" />
              <polygon points={pts([[11.95, 6.85, 0], [11.95, 7.35, 0], [11.95, 7.35, 38], [11.95, 6.85, 38]])} fill="url(#opsMetalFront)" />
              {(() => {
                const led = iso(10.42, 7.1, 39);
                const top = iso(11.1, 7.1, 49);
                return (
                  <g>
                    <circle cx={led.x} cy={led.y} r="7" className="ops-radar-ring" stroke={metrics.waConnected ? '#22c55e' : '#f59e0b'} fill="none" />
                    <circle cx={led.x} cy={led.y} r="3.2" fill={metrics.waConnected ? '#22c55e' : '#f59e0b'} />
                    <g className="ops-obj-num">
                      <rect x={top.x - 18} y={top.y - 11} width="36" height="18" rx="9" fill="#0f172a" stroke="#475569" strokeWidth="1" />
                      <text x={top.x} y={top.y + 2} textAnchor="middle">{metrics.apisCount}</text>
                    </g>
                  </g>
                );
              })()}
            </g>

            {/* === 8B. BOTTOM WING AGENTS (in front of v=5.9 wall, BEHIND front curb!) === */}
            {bottomWingAgents.map(renderAgentCharacter)}

            {/* Front low cutaway perimeter curb */}
            <IsoWall u1={0} v1={10} u2={14} v2={10} h={16} t={0.2} />
            <IsoWall u1={14} v1={0} u2={14} v2={10} h={16} t={0.2} />

            {/* === 8C. BOTTOM WING WALL SIGNAGE + COMPANY FACADE PLAQUE (AFTER FRONT CURB SO NEVER CLIPPED!) === */}
            {showLabels && (
              <g className="ops-wall-signs">
                {[
                  { u: 0.55, text: 'S04 · CATÁLOGO', color: '#8b5cf6' },
                  { u: 5.05, text: 'S05 · LAB IA & SKILLS', color: '#06b6d4' },
                  { u: 10.05, text: 'S06 · CONEXÕES', color: '#ef4444' },
                ].map((s, si) => {
                  const p = iso(s.u, 10.14, 5);
                  return (
                    <g key={si} transform={`translate(${p.x.toFixed(1)}, ${p.y.toFixed(1)}) skewY(28.9)`}>
                      <circle cx="0" cy="-3" r="3.2" fill={s.color} />
                      <text x="8" y="0" className="ops-wall-sign-txt">{s.text}</text>
                    </g>
                  );
                })}
              </g>
            )}

            {/* Architectural Company Name Plaque on the front-right HQ facade */}
            {displayCompany && (() => {
              const p = iso(14.16, 7.8, 4);
              return (
                <g transform={`translate(${p.x.toFixed(1)}, ${p.y.toFixed(1)}) skewY(-28.9)`} className="ops-facade-sign">
                  <text x="0" y="0" className="ops-facade-sign-txt">
                    {displayCompany.toUpperCase().slice(0, 22)}
                  </text>
                </g>
              );
            })()}
            {/* === 11. 2 PEDREIROS DO LADO DE FORA (EM CONSTRUÇÃO · @mongarde_) === */}
            <g className="ops-builders-zone">
              {/* Cones de obra + pilha de tijolos fora da planta */}
              {[
                { x: 1005, y: 470 },
                { x: 1138, y: 505 },
              ].map((cone, ci) => (
                <g key={ci} transform={`translate(${cone.x}, ${cone.y})`}>
                  <ellipse cx="0" cy="4" rx="10" ry="5" fill="rgba(15,23,42,0.22)" />
                  <polygon points="-7,4 7,4 3,-12 -3,-12" fill="#f97316" stroke="#c2410c" strokeWidth="0.8" />
                  <polygon points="-4.5,-4 4.5,-4 3.6,-8 -3.6,-8" fill="#ffffff" />
                </g>
              ))}

              {/* Pilha de tijolos */}
              <g transform="translate(1070, 522)">
                <rect x="-14" y="-8" width="12" height="7" rx="1" fill="#c2593f" stroke="#7c2d12" strokeWidth="0.7" />
                <rect x="0" y="-8" width="12" height="7" rx="1" fill="#b44d34" stroke="#7c2d12" strokeWidth="0.7" />
                <rect x="-7" y="-15" width="12" height="7" rx="1" fill="#d4684d" stroke="#7c2d12" strokeWidth="0.7" />
              </g>

              {/* Pedreiro 1 */}
              <a href="https://x.com/mongarde_" target="_blank" rel="noreferrer" className="ops-builder-link">
                <g transform="translate(1038, 494)">
                  <g className="ops-agent-bob">
                    <ellipse cx="0" cy="4" rx="17" ry="8" fill="rgba(15,23,42,0.24)" />
                    <ellipse cx="-6" cy="0" rx="5" ry="3.2" fill="#451a03" />
                    <ellipse cx="6" cy="0" rx="5" ry="3.2" fill="#451a03" />
                    <rect x="-15" y="-36" width="30" height="34" rx="14" fill="#f97316" stroke="#c2410c" strokeWidth="1" />
                    <rect x="-13" y="-22" width="26" height="3.5" rx="1.5" fill="#fef08a" />
                    <rect x="-13" y="-14" width="26" height="3.5" rx="1.5" fill="#fef08a" />
                    <circle cx="-4.5" cy="-28" r="1.8" fill="#1c1917" />
                    <circle cx="4.5" cy="-28" r="1.8" fill="#1c1917" />
                    <path d="M -15 -34 C -15 -47, 15 -47, 15 -34 Z" fill="#facc15" stroke="#ca8a04" strokeWidth="1" />
                    <rect x="-18" y="-35" width="36" height="3.8" rx="2" fill="#eab308" />
                    <line x1="15" y1="-18" x2="24" y2="-24" stroke="#78716c" strokeWidth="2.2" />
                    <polygon points="22,-26 29,-27 26,-21" fill="#cbd5e1" />

                    {/* Balão de fala Pedreiro 1 */}
                    <g transform="translate(18, -78)">
                      <rect x="-112" y="-24" width="224" height="42" rx="12" className="ops-builder-bubble" />
                      <polygon points="-22,18 -12,18 -17,26" className="ops-builder-bubble-tail" />
                      <text x="0" y="-7" textAnchor="middle" className="ops-builder-text">
                        Estamos construindo para você!
                      </text>
                      <text x="0" y="9" textAnchor="middle" className="ops-builder-sub">
                        Fique de olho no X do Matheus...
                      </text>
                    </g>
                  </g>
                </g>
              </a>

              {/* Pedreiro 2 */}
              <a href="https://x.com/mongarde_" target="_blank" rel="noreferrer" className="ops-builder-link">
                <g transform="translate(1108, 534)">
                  <g className="ops-agent-bob" style={{ animationDelay: '0.65s' }}>
                    <ellipse cx="0" cy="4" rx="17" ry="8" fill="rgba(15,23,42,0.24)" />
                    <ellipse cx="-6" cy="0" rx="5" ry="3.2" fill="#451a03" />
                    <ellipse cx="6" cy="0" rx="5" ry="3.2" fill="#451a03" />
                    <rect x="-15" y="-36" width="30" height="34" rx="14" fill="#ea580c" stroke="#9a3412" strokeWidth="1" />
                    <rect x="-13" y="-22" width="26" height="3.5" rx="1.5" fill="#fde047" />
                    <rect x="-13" y="-14" width="26" height="3.5" rx="1.5" fill="#fde047" />
                    <circle cx="-4.5" cy="-28" r="1.8" fill="#1c1917" />
                    <circle cx="4.5" cy="-28" r="1.8" fill="#1c1917" />
                    <path d="M -15 -34 C -15 -47, 15 -47, 15 -34 Z" fill="#facc15" stroke="#ca8a04" strokeWidth="1" />
                    <rect x="-18" y="-35" width="36" height="3.8" rx="2" fill="#eab308" />
                    <rect x="-24" y="-23" width="12" height="5" rx="2" transform="rotate(-18 -18 -20)" fill="#e0f2fe" stroke="#38bdf8" strokeWidth="0.9" />

                    {/* Balão de fala Pedreiro 2 */}
                    <g transform="translate(-14, 46)">
                      <rect x="-118" y="-20" width="236" height="42" rx="12" className="ops-builder-bubble is-highlight" />
                      <polygon points="8,-20 18,-20 13,-28" className="ops-builder-bubble-tail" />
                      <text x="0" y="-3" textAnchor="middle" className="ops-builder-handle">
                        É @mongarde_
                      </text>
                      <text x="0" y="13" textAnchor="middle" className="ops-builder-sub">
                        as novas atualizações prometem!
                      </text>
                    </g>
                  </g>
                </g>
              </a>
            </g>
          </svg>
        </div>

        {/* Floating Contextual Inspector */}
        {(selectedAgent || selectedRoom) && (
          <aside className="ops-inspector" role="complementary" aria-label="Inspetor da operação">
            <div className="ops-inspector-head">
              <div>
                <span className="ops-inspector-kicker">
                  {selectedAgent ? 'AGENTE EM OPERAÇÃO' : `${selectedRoom?.code} · SALA DO SISTEMA`}
                </span>
                <h3>{selectedAgent ? selectedAgent.name : selectedRoom?.title}</h3>
              </div>
              <button
                type="button"
                className="ops-inspector-close"
                aria-label="Fechar inspetor"
                onClick={() => { setSelectedAgentId(null); setSelectedRoomId(null); }}
              >
                <X size={16} />
              </button>
            </div>

            {selectedAgent && (() => {
              const sim = simMap[selectedAgent.id];
              const currentRm = ROOMS.find((r) => r.id === sim?.room);
              const linkedSkills = allAgentSkills.filter((sk) => (selectedAgent.skills || []).includes(sk.id));
              return (
                <div className="ops-inspector-body">
                  <div className="ops-inspector-tags">
                    <span className={`ops-badge ${selectedAgent.active ? 'ok' : ''}`}>
                      {selectedAgent.active ? 'Ativo' : 'Pausado'}
                    </span>
                    <span className="ops-badge">{selectedAgent.role}</span>
                    <span className="ops-badge">{selectedAgent.niche || 'geral'}</span>
                  </div>

                  <div className="ops-inspector-box">
                    <span>Sala atual</span>
                    <strong>{currentRm ? `${currentRm.code} · ${currentRm.title}` : 'S01 · Atendimento'}</strong>
                    <small>{sim ? activityTextFor(selectedAgent, sim.room) : 'Em operação'}</small>
                  </div>

                  <div className="ops-inspector-section">
                    <span className="ops-inspector-label">Mandar agente para sala</span>
                    <div className="ops-dispatch-grid">
                      {ROOMS.map((rm) => (
                        <button
                          key={rm.id}
                          type="button"
                          className={`ops-dispatch-btn ${sim?.room === rm.id ? 'active' : ''}`}
                          onClick={() => moveAgentToRoom(selectedAgent.id, rm.id)}
                        >
                          <i style={{ background: rm.dotColor }} />
                          <span>{rm.title}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="ops-inspector-section">
                    <span className="ops-inspector-label">Skills vinculadas ({linkedSkills.length})</span>
                    {linkedSkills.length ? (
                      <div className="ops-skill-chips">
                        {linkedSkills.map((sk) => (
                          <span key={sk.id} className="ops-skill-mini">
                            <Sparkles size={10} /> {sk.name}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="ops-inspector-muted">Nenhuma skill vinculada ainda.</p>
                    )}
                  </div>

                  <button
                    type="button"
                    className="btn btn-acao ops-inspector-cta"
                    onClick={() => onOpenAgent(selectedAgent.id)}
                  >
                    Abrir ficha em Agentes <ArrowUpRight size={15} />
                  </button>
                </div>
              );
            })()}

            {selectedRoom && (() => {
              const info = roomMetrics[selectedRoom.id];
              const agentsHere = data.agents.filter((a) => simMap[a.id]?.room === selectedRoom.id);
              return (
                <div className="ops-inspector-body">
                  <p className="ops-inspector-muted">{selectedRoom.subtitle}</p>
                  <div className={`ops-inspector-box ${info.alert ? 'is-alert' : ''}`}>
                    <span>Indicador em tempo real</span>
                    <strong>{info.metric}</strong>
                    <small>{info.alertText || info.detail}</small>
                  </div>

                  <div className="ops-inspector-section">
                    <span className="ops-inspector-label">Agentes nesta sala ({agentsHere.length})</span>
                    {agentsHere.length ? (
                      <div className="ops-here-list">
                        {agentsHere.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            className="ops-here-item"
                            onClick={() => { setSelectedAgentId(a.id); setSelectedRoomId(null); }}
                          >
                            <Bot size={14} />
                            <span>{a.name.split(' · ')[0]}</span>
                            <small>{a.role}</small>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="ops-inspector-muted">Sala vazia no momento. Clique em um agente para enviá-lo aqui.</p>
                    )}
                  </div>

                  <button
                    type="button"
                    className="btn btn-acao ops-inspector-cta"
                    onClick={() => onNavigateTab(selectedRoom.targetTab, selectedRoom.targetSubTab)}
                  >
                    Abrir {selectedRoom.title} <ArrowUpRight size={15} />
                  </button>
                </div>
              );
            })()}
          </aside>
        )}
      </div>

      {/* Bottom HUD Bar */}
      <footer className="ops-room-hud">
        <div className="ops-hud-group">
          <button
            type="button"
            className={`ops-hud-btn ${liveMotion ? 'active' : ''}`}
            onClick={() => setLiveMotion((v) => !v)}
            title={liveMotion ? 'Pausar circulação dos agentes' : 'Retomar circulação dos agentes'}
          >
            {liveMotion ? <Pause size={14} /> : <Play size={14} />}
            <span>{liveMotion ? 'Ao vivo' : 'Pausado'}</span>
          </button>
          <button
            type="button"
            className={`ops-hud-btn ${showLabels ? 'active' : ''}`}
            onClick={() => setShowLabels((v) => !v)}
          >
            {showLabels ? <Eye size={14} /> : <EyeOff size={14} />}
            <span>Salas</span>
          </button>
          <button
            type="button"
            className={`ops-hud-btn ${showBubbles ? 'active' : ''}`}
            onClick={() => setShowBubbles((v) => !v)}
          >
            <Activity size={14} />
            <span>Atividade</span>
          </button>
        </div>

        <div className="ops-hud-agents">
          {data.agents.map((agent, idx) => {
            const pal = AGENT_CLAY_PALETTE[idx % AGENT_CLAY_PALETTE.length];
            const active = selectedAgentId === agent.id;
            return (
              <button
                key={agent.id}
                type="button"
                className={`ops-hud-agent-chip ${active ? 'active' : ''}`}
                onClick={() => {
                  setSelectedAgentId(active ? null : agent.id);
                  setSelectedRoomId(null);
                }}
              >
                <i style={{ background: pal.main }} />
                <span>{agent.name.split(' · ')[0]}</span>
              </button>
            );
          })}
        </div>

        <div className="ops-hud-group">
          <button type="button" className="ops-hud-icon" aria-label="Diminuir zoom" onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.1).toFixed(2)))}>
            <ZoomOut size={14} />
          </button>
          <span className="ops-hud-zoom">{Math.round(zoom * 100)}%</span>
          <button type="button" className="ops-hud-icon" aria-label="Aumentar zoom" onClick={() => setZoom((z) => Math.min(1.4, +(z + 0.1).toFixed(2)))}>
            <ZoomIn size={14} />
          </button>
          <button type="button" className="ops-hud-icon" aria-label="Resetar visão" title="Resetar posições e câmera" onClick={resetPositions}>
            <RotateCcw size={14} />
          </button>
          <button type="button" className="ops-hud-icon" aria-label="Centralizar câmera" title="Centralizar" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>
            <Maximize2 size={14} />
          </button>
        </div>
      </footer>
      </>
      )}
      </div>
    </div>
  );
};
