// Ferramentas da V2 para qualquer IA ou script (MCP com token), Fase 6.
//
// Consultar: a Central, atrasados, o que vence na semana, o que espera o cliente, o dinheiro do processo.
// Operar: abrir processo, concluir etapa, mudar a data prevista (com motivo), criar a compra do processo.
// Montar: criar modelo de processo (com o pós-venda), campos próprios e regras "quando → então".
// As regras são as mesmas da tela: a data prometida ao cliente não muda por aqui (só por negociação
// aceita ou por quem tem a permissão), mudar prazo exige motivo e tudo fica no rastro como "MCP".
import { unidadeAtualId } from './db.mjs';
import { acaoNaEtapa, criarProcesso, emTransacao, lerProcesso, mudarPrazo, salvarModelo } from './processos.mjs';
import { criarCompraDoProcesso, dinheiroDoProcesso, sugestaoDeCompra } from './recursos.mjs';
import { salvarPosVendaDoModelo } from './carteira.mjs';
import { centralPara } from './central-gestao.mjs';
import { listarCampos, criarCampo, salvarValores, ENTIDADES as ENTIDADES_DE_CAMPO, TIPOS as TIPOS_DE_CAMPO } from './campos.mjs';
import { listarRegras, salvarRegra, GATILHOS, ACOES } from './regras.mjs';
import { criarDependencia } from './dependencias.mjs';
import { lancarHoras } from './horas.mjs';

const AUTOR = { autorNome: 'MCP', origem: 'api' };
const obj = (props, required = []) => ({ type: 'object', properties: props, required });
const S = { type: 'string' };

export const FERRAMENTAS_V2 = [
  { name: 'zapflow_central', description: 'Resumo da Central de gestão da unidade: processos, contratos, dinheiro, qualidade e carteira, com as listas de origem (ids de processo e cliente).', inputSchema: obj({ visao: { type: 'string', enum: ['executiva', 'operacional', 'contratual', 'financeira', 'qualidade', 'carteira', 'equipes'] } }) },
  { name: 'listar_atrasados', description: 'Processos atrasados e em risco, com a etapa e quantos dias.', inputSchema: obj({}) },
  { name: 'vence_esta_semana', description: 'Etapas e entregas previstas para os próximos 7 dias.', inputSchema: obj({}) },
  { name: 'esperando_cliente', description: 'O que está parado esperando o cliente (aprovação, material, pagamento) e o que está travado por fornecedor ou equipe.', inputSchema: obj({}) },
  { name: 'ver_processo', description: 'Um processo com etapas, prazos, travas, entregáveis e o histórico.', inputSchema: obj({ processo_id: S }, ['processo_id']) },
  { name: 'dinheiro_do_processo', description: 'Vendido, recebido, a receber, custo real e margem de um processo.', inputSchema: obj({ processo_id: S }, ['processo_id']) },
  { name: 'abrir_processo', description: 'Abre um processo para um cliente, a partir de um modelo (as datas saem do modelo).', inputSchema: obj({ cliente_id: S, modelo_id: S, titulo: S, inicio: { type: 'string', description: 'AAAA-MM-DD; vazio = hoje' } }, ['cliente_id']) },
  { name: 'concluir_etapa', description: 'Conclui uma etapa (as regras valem: entregáveis obrigatórios, aprovação do cliente, compra pendente).', inputSchema: obj({ processo_id: S, etapa_id: S }, ['processo_id', 'etapa_id']) },
  { name: 'mudar_prazo', description: 'Muda a data prevista de uma etapa, com motivo obrigatório. A data prometida ao cliente não muda por aqui.', inputSchema: obj({ processo_id: S, etapa_id: S, data: { type: 'string', description: 'AAAA-MM-DD' }, motivo: S }, ['processo_id', 'etapa_id', 'data', 'motivo']) },
  { name: 'criar_compra_do_processo', description: 'Cria a compra ligada ao processo (e à etapa). Sem itens, usa a sugestão do que falta do fornecedor indicado.', inputSchema: obj({ processo_id: S, supplier_id: S, etapa_id: S, previsto_em: S, itens: { type: 'array', items: obj({ product_id: S, quantidade: { type: 'number' }, custo_unit_cents: { type: 'number' } }, ['product_id', 'quantidade']) } }, ['processo_id', 'supplier_id']) },
  { name: 'listar_campos', description: 'Lista os campos próprios da empresa (cliente, processo, contrato) com tipo e opções.', inputSchema: obj({ entidade: { type: 'string', enum: ['cliente', 'processo', 'contrato'] } }) },
  { name: 'criar_campo', description: 'Cria um campo próprio (ex.: "Tamanho do imóvel" no processo). Tipos: texto, numero, data, lista (com opcoes), sim_nao.', inputSchema: obj({ entidade: { type: 'string', enum: ['cliente', 'processo', 'contrato'] }, nome: S, tipo: { type: 'string', enum: ['texto', 'numero', 'data', 'lista', 'sim_nao'] }, opcoes: { type: 'array', items: S }, obrigatorio: { type: 'boolean' } }, ['entidade', 'nome', 'tipo']) },
  { name: 'preencher_campos', description: 'Preenche campos próprios de um cliente, processo ou contrato. valores: { campo_id: valor }.', inputSchema: obj({ entidade: { type: 'string', enum: ['cliente', 'processo', 'contrato'] }, id: S, valores: { type: 'object' } }, ['entidade', 'id', 'valores']) },
  { name: 'listar_regras', description: 'Lista as regras "quando → então" da unidade e o que cada gatilho e ação aceita.', inputSchema: obj({}) },
  { name: 'criar_regra', description: 'Cria uma regra "quando → então". gatilho: { tipo, modelo_id?, etapa?, trava?, campo_id?, valor?, dias? }. acoes (até 5): { tipo: avisar|mensagem|atividade|funil|processo, para?, texto?, etapa?, modelo_id? }. Use listar_regras para ver os tipos.', inputSchema: obj({ nome: S, ativa: { type: 'boolean' }, gatilho: { type: 'object' }, acoes: { type: 'array', items: { type: 'object' } } }, ['nome', 'gatilho', 'acoes']) },
  { name: 'criar_dependencia', description: 'Faz uma etapa de um processo esperar outro processo (de qualquer cliente), inteiro ou uma etapa dele. A etapa trava e destrava sozinha.', inputSchema: obj({ processo_id: S, etapa_id: S, depende_processo_id: S, depende_etapa_id: S }, ['processo_id', 'etapa_id', 'depende_processo_id']) },
  { name: 'lancar_horas', description: 'Lança horas trabalhadas de uma pessoa (user id) num dia, ligadas ou não a um processo. As extras são calculadas sozinhas.', inputSchema: obj({ pessoa_id: S, data: { type: 'string', description: 'AAAA-MM-DD' }, minutos: { type: 'number' }, processo_id: S, etapa_id: S, descricao: S }, ['pessoa_id', 'data', 'minutos']) },
  { name: 'criar_modelo_processo', description: 'Cria um modelo de processo (etapas com duração em dias e entregáveis) e, se vier, o pós-venda.', inputSchema: obj({ nome: S, descricao: S, dias_uteis: { type: 'boolean' }, etapas: { type: 'array', items: obj({ nome: S, duracao_dias: { type: 'number' }, entregaveis: { type: 'array', items: S } }, ['nome']) }, pos_venda: { type: 'array', items: obj({ tipo: S, titulo: S, dias: { type: 'number' }, mensagem: S }, ['titulo', 'dias']) } }, ['nome', 'etapas']) },
];

const exigir = (v, nome) => {
  if (!v) throw new Error(`Informe ${nome}.`);
  return String(v);
};

export async function executarFerramentaV2(nome, a = {}) {
  const central = (visao) => {
    const c = centralPara({ authType: 'mcp', unidadeId: unidadeAtualId() }, { escopo: 'unidade' });
    return visao ? c[visao] ?? null : c;
  };
  switch (nome) {
    case 'zapflow_central':
      return central(a.visao || null);
    case 'listar_atrasados': {
      const op = central('operacional');
      return { atrasados: op.listas.atrasados, emRisco: op.listas.emRisco, gargalos: op.gargalos };
    }
    case 'vence_esta_semana':
      return { entregas: central('operacional').listas.entregasSemana };
    case 'esperando_cliente': {
      const op = central('operacional');
      return { esperandoCliente: op.listas.esperandoCliente, travados: op.listas.travados };
    }
    case 'ver_processo':
      return lerProcesso(exigir(a.processo_id, 'processo_id'));
    case 'dinheiro_do_processo':
      return dinheiroDoProcesso(exigir(a.processo_id, 'processo_id'));
    case 'abrir_processo':
      return emTransacao(() => criarProcesso({ clienteId: exigir(a.cliente_id, 'cliente_id'), modeloId: a.modelo_id || null, titulo: a.titulo || '', inicio: a.inicio || null }, AUTOR));
    case 'concluir_etapa':
      return emTransacao(() => acaoNaEtapa(exigir(a.processo_id, 'processo_id'), exigir(a.etapa_id, 'etapa_id'), { acao: 'concluir' }, AUTOR));
    case 'mudar_prazo': {
      const motivo = String(a.motivo || '').trim();
      if (!motivo) throw new Error('Mudar prazo exige motivo.');
      return emTransacao(() => mudarPrazo(exigir(a.processo_id, 'processo_id'), exigir(a.etapa_id, 'etapa_id'), { campo: 'prevista', data: exigir(a.data, 'data'), motivo }, AUTOR, { podePrometido: false }));
    }
    case 'criar_compra_do_processo': {
      const pid = exigir(a.processo_id, 'processo_id');
      const sid = exigir(a.supplier_id, 'supplier_id');
      let itens = Array.isArray(a.itens) ? a.itens : [];
      if (!itens.length) {
        const sug = sugestaoDeCompra(pid).fornecedores.find((f) => f.fornecedorId === sid);
        if (!sug) throw new Error('Nada a comprar desse fornecedor para este processo: informe os itens.');
        itens = sug.itens.map((i) => ({ product_id: i.productId, quantidade: i.quantidade, custo_unit_cents: i.custoUnitCents }));
      }
      return emTransacao(() => criarCompraDoProcesso(pid, { supplier_id: sid, itens, etapa_id: a.etapa_id || null, previsto_em: a.previsto_em || null, observacao: 'criada via MCP' }, AUTOR));
    }
    case 'criar_modelo_processo': {
      const etapas = (Array.isArray(a.etapas) ? a.etapas : []).map((e) => ({ nome: e?.nome, duracao_dias: Number(e?.duracao_dias ?? 1), entregaveis: (e?.entregaveis || []).map((x) => ({ nome: String(x?.nome ?? x) })) }));
      const m = emTransacao(() => salvarModelo(null, { nome: a.nome, descricao: a.descricao || '', dias_uteis: a.dias_uteis !== false, etapas }));
      const posVenda = Array.isArray(a.pos_venda) && a.pos_venda.length ? salvarPosVendaDoModelo(m.id, a.pos_venda) : [];
      return { ...m, posVenda };
    }
    case 'listar_campos':
      return { campos: listarCampos(a.entidade || null), tipos: TIPOS_DE_CAMPO, entidades: Object.keys(ENTIDADES_DE_CAMPO) };
    case 'criar_campo':
      return criarCampo({ entidade: a.entidade, nome: a.nome, tipo: a.tipo, opcoes: a.opcoes, obrigatorio: Boolean(a.obrigatorio) });
    case 'preencher_campos':
      return salvarValores(exigir(a.entidade, 'entidade'), exigir(a.id, 'id'), a.valores || {}, { authType: 'bearer', authUser: null });
    case 'listar_regras':
      return { regras: listarRegras(), gatilhos: GATILHOS, acoes: ACOES };
    case 'criar_regra':
      return salvarRegra(null, { nome: a.nome, ativa: a.ativa !== false, gatilho: a.gatilho || {}, acoes: a.acoes || [] });
    case 'criar_dependencia':
      return emTransacao(() => criarDependencia(exigir(a.processo_id, 'processo_id'), exigir(a.etapa_id, 'etapa_id'), { depende_processo_id: exigir(a.depende_processo_id, 'depende_processo_id'), depende_etapa_id: a.depende_etapa_id || null }, AUTOR));
    case 'lancar_horas':
      return lancarHoras(exigir(a.pessoa_id, 'pessoa_id'), { data: a.data, minutos: a.minutos, processo_id: a.processo_id || null, etapa_id: a.etapa_id || null, descricao: a.descricao || '', origem: 'api' }, AUTOR);
    default:
      throw new Error(`Ferramenta desconhecida: ${nome}`);
  }
}
