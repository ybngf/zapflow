// Tipos e chamadas da V2 (processos, modelos e cabine do cliente).

export type Saude = 'em_dia' | 'em_risco' | 'atrasado' | 'pausado' | 'concluido' | 'cancelado';
export type StatusEtapa = 'nao_iniciada' | 'andamento' | 'bloqueada' | 'concluida' | 'pulada';
export type TipoTrava = 'cliente' | 'fornecedor' | 'equipe' | 'pagamento' | 'outro' | 'dependencia';

export type Entregavel = {
  id: string;
  nome: string;
  obrigatorio: boolean;
  status: 'pendente' | 'entregue';
  evidencia: string;
  entregue_em: string | null;
  entregue_por: string;
  /** Aprovação do cliente: '' (não pedida), aguardando, aprovado, ajuste. */
  aprovacao?: '' | 'aguardando' | 'aprovado' | 'ajuste';
  rodadas?: number;
  limite_rodadas?: number | null;
};
export type Validacao = { id: string; entregavelId: string; entregavel: string; rodada: number; link: string; pedidoEm: string; pedidoPor: string; decisao: '' | 'aprovado' | 'ajuste' | 'cancelado'; comentario: string; canal: string | null; decididoEm: string | null; decididoPor: string | null };
export type Etapa = {
  id: string;
  ordem: number;
  nome: string;
  status: StatusEtapa;
  duracao_dias: number;
  paralela: boolean;
  responsavel_id: string | null;
  responsavel_nome: string;
  data_inicio_planejada: string | null;
  data_planejada: string | null;
  data_inicio_prevista: string | null;
  data_prevista: string | null;
  prevista_fixada: string | null;
  data_realizada: string | null;
  data_comprometida: string | null;
  espera_cliente_dias: number;
  bloqueio_tipo: TipoTrava | '';
  bloqueio_motivo: string;
  bloqueado_em: string | null;
  pular_motivo: string;
  atrasada: boolean;
  estouraPromessa: boolean;
  entregaveis: Entregavel[];
};
export type Trava = { processoId: string; processo: string; etapaId: string | null; etapa: string; tipo: string; tipoNome: string; motivo: string; desde: string | null; dias: number };
export type Resumo = {
  saude: Saude;
  atrasadas: { etapaId: string; nome: string; prevista: string; dias: number }[];
  travas: Trava[];
  falta: { etapas: number; entregaveis: number; entregaveisObrigatorios: number; proxima: { etapaId: string; nome: string; prevista: string; status: StatusEtapa } | null };
  progresso: number;
  inicio: string;
  fimPrevisto: string;
  fimPlanejado: string;
  prometido: string | null;
};
export type Evento = { id: string; tipo: string; resumo: string; motivo: string; autor: { id: string | null; nome: string }; em: string };
export type Processo = {
  id: string;
  numero: string;
  titulo: string;
  status: 'planejado' | 'execucao' | 'pausado' | 'concluido' | 'cancelado';
  cliente_id: string;
  cliente: { id: string; name: string; phone: string } | null;
  contrato: { id: string; numero: string | null; title: string } | null;
  modelo: { id: string; nome: string; versao: number; desatualizado: boolean } | null;
  responsavel_id: string | null;
  responsavel_nome: string;
  dias_uteis: boolean;
  inicio: string;
  pausa_motivo: string;
  pausa_tipo: string;
  etapas: Etapa[];
  resumo: Resumo;
  eventos: Evento[];
};
export type ProcessoResumo = Resumo & {
  id: string;
  numero: string;
  titulo: string;
  status: Processo['status'];
  clienteId: string;
  cliente: string;
  responsavel: string;
  responsavelId: string | null;
  contratoId: string | null;
  diasUteis: boolean;
  etapas: { id: string; nome: string; status: StatusEtapa; inicio: string | null; fim: string | null; planejada: string | null; comprometida: string | null; paralela: boolean }[];
};
export type EtapaDeModelo = { nome: string; duracao_dias: number; paralela?: boolean; responsavel_id?: string | null; entregaveis: { nome: string; obrigatorio: boolean }[] };
export type Modelo = {
  id: string;
  nome: string;
  descricao: string;
  dias_uteis: boolean;
  versao: number;
  arquivado: boolean;
  etapas: EtapaDeModelo[];
  produtos: { id: string; name: string }[];
  emUso: number;
  versaoAntiga: number;
};
export type Cabine = {
  cliente: { id: string; name: string; phone: string; stage: string };
  jornada: { etapa: string; etapas: { id: string; nome: string }[] };
  funil: { id: string; nome: string };
  saude: Saude | null;
  travado: (Trava & { nome?: string; prevista?: string }) | null;
  travas: Trava[];
  falta: { etapas: number; entregaveis: number; reunioes: number; aReceberCents: number | null } | null;
  processos: ProcessoResumo[] | null;
  dinheiro: { contratadoCents: number; recebidoCents: number; aReceberCents: number; vencidoCents: number } | null;
  reunioes: { id: string; title: string; scheduled_at: string }[];
};
export type Pessoa = { id: string; nome: string };
export type Impacto = { etapaId: string; nome: string; de: string; para: string; comprometida: string | null };

export async function chamar<T>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const r = await fetch(url, {
    method: init?.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(out.error || 'Não foi possível concluir.'), { status: r.status });
  return out as T;
}

export const SAUDE: Record<Saude, { nome: string; tom: string }> = {
  em_dia: { nome: 'Em dia', tom: 'ok' },
  em_risco: { nome: 'Em risco', tom: 'risco' },
  atrasado: { nome: 'Atrasado', tom: 'atraso' },
  pausado: { nome: 'Pausado', tom: 'pausa' },
  concluido: { nome: 'Concluído', tom: 'feito' },
  cancelado: { nome: 'Cancelado', tom: 'neutro' },
};
export const STATUS_ETAPA: Record<StatusEtapa, string> = {
  nao_iniciada: 'Não iniciada',
  andamento: 'Em andamento',
  bloqueada: 'Travada',
  concluida: 'Concluída',
  pulada: 'Pulada',
};
export const TRAVAS: { id: TipoTrava; nome: string }[] = [
  { id: 'cliente', nome: 'Cliente' },
  { id: 'fornecedor', nome: 'Fornecedor' },
  { id: 'equipe', nome: 'Equipe' },
  { id: 'pagamento', nome: 'Pagamento' },
  { id: 'outro', nome: 'Outro' },
];

export const dataBr = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
export const dataCurta = (iso?: string | null) => {
  if (!iso) return '—';
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}`;
};
export const reais = (c: number) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const hojeIso = () => new Date().toLocaleDateString('en-CA');
