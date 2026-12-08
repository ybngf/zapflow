import { safeFetch } from './net-guard.mjs';
import { primeiraTag, textoCurto } from './texto-seguro.mjs';
// Pacotes de Superpoderes por Nicho (Advogado DataJud CNJ, Nutri, Agência/Site, Loja/Estoque, Imobiliária, Infoprodutor)

export const NICHE_PACKS = [
  {
    id: 'advogado',
    name: 'Advocacia · DataJud CNJ',
    tagline: 'Consulta real na API Pública do CNJ + tradução de juridiquês + resumo da causa',
    color: '#6366f1',
    tools: ['query_datajud_process', 'summarize_case'],
    sampleTrigger: 'Envie um nº CNJ (ex: 0000832-35.2018.4.01.3202)',
  },
  {
    id: 'nutricionista',
    name: 'Nutricionista & Clínicas',
    tagline: 'Anamnese guiada, cálculo de IMC/TMB, pacote de sessões e retorno automático',
    color: '#10b981',
    tools: ['nutri_assessment', 'schedule_return'],
    sampleTrigger: 'Calcula IMC/meta e sugere plano nutricional',
  },
  {
    id: 'agencia',
    name: 'Agência & Venda de Sites',
    tagline: 'Auditoria ao vivo do site do lead (HTTPS, mobile, título, CTA) + proposta comercial',
    color: '#f59e0b',
    tools: ['audit_lead_website', 'create_proposal'],
    sampleTrigger: 'Informe a URL do cliente (ex: https://exemplo.com.br)',
  },
  {
    id: 'loja',
    name: 'Lojas & Estoque Vivo',
    tagline: 'Consulta estoque real em tempo real, reserva unidade e fecha pedido no WhatsApp',
    color: '#ec4899',
    tools: ['check_stock', 'reserve_stock'],
    sampleTrigger: 'Verifica disponibilidade e reserva item do catálogo',
  },
  {
    id: 'imobiliaria',
    name: 'Imobiliária & Corretores',
    tagline: 'Qualifica compra/aluguel, bairro, faixa de valor e agenda visita no imóvel',
    color: '#06b6d4',
    tools: ['qualify_property'],
    sampleTrigger: 'Extrai bairro, quartos e faixa de valor no dossiê',
  },
  {
    id: 'infoprodutor',
    name: 'Infoprodutor & Mentoria',
    tagline: 'Qualifica momento do aluno, recomenda oferta certa e agenda call no Meet',
    color: '#a855f7',
    tools: ['match_offer', 'schedule_meet'],
    sampleTrigger: 'Direciona lead para mentoria ou curso ideal',
  },
];

// Chave pública oficial divulgada pelo CNJ na documentação do DataJud:
// https://datajud-wiki.cnj.jus.br/api-publica/acesso
const DATAJUD_PUBLIC_KEY =
  'APIKey cDZHYzlZa0JadVREZDJCendQbXY6SkJlTzNjLV9TRENyQk1RdnFKZGRQdw==';

const TRF_MAP = { '01': 'trf1', '02': 'trf2', '03': 'trf3', '04': 'trf4', '05': 'trf5', '06': 'trf6' };
const TJ_MAP = {
  '01': 'tjac', '02': 'tjal', '03': 'tjap', '04': 'tjam', '05': 'tjba', '06': 'tjce', '07': 'tjdft',
  '08': 'tjes', '09': 'tjgo', '10': 'tjma', '11': 'tjmt', '12': 'tjms', '13': 'tjmg', '14': 'tjpa',
  '15': 'tjpb', '16': 'tjpr', '17': 'tjpe', '18': 'tjpi', '19': 'tjrj', '20': 'tjrn', '21': 'tjrs',
  '22': 'tjro', '23': 'tjrr', '24': 'tjsc', '25': 'tjse', '26': 'tjsp', '27': 'tjto',
};

export function resolveDataJudAlias(cnjNumber) {
  const digits = String(cnjNumber || '').replace(/\D/g, '');
  if (digits.length !== 20) return null;
  const ramo = digits.slice(13, 14); // 4 = Federal, 5 = Trabalho, 8 = Estadual
  const trib = digits.slice(14, 16);
  if (ramo === '4' && TRF_MAP[trib]) return { alias: `api_publica_${TRF_MAP[trib]}`, tribunal: TRF_MAP[trib].toUpperCase(), digits };
  if (ramo === '5') return { alias: `api_publica_trt${Number(trib)}`, tribunal: `TRT${Number(trib)}`, digits };
  if (ramo === '8' && TJ_MAP[trib]) return { alias: `api_publica_${TJ_MAP[trib]}`, tribunal: TJ_MAP[trib].toUpperCase(), digits };
  return null;
}

export function translateLegalMove(moveName = '') {
  const m = moveName.toLowerCase();
  if (m.includes('conclus')) return 'O processo foi enviado para a mesa do juiz analisar e tomar uma decisão.';
  if (m.includes('juntada')) return 'Um novo documento ou petição foi anexado ao processo.';
  if (m.includes('intima')) return 'O tribunal enviou uma notificação oficial abrindo prazo para manifestação.';
  if (m.includes('senten') || m.includes('julg')) return 'O juiz publicou uma decisão/sentença sobre o pedido.';
  if (m.includes('audi')) return 'Houve movimentação ligada à audiência do processo.';
  if (m.includes('alvar') || m.includes('exped')) return 'O tribunal emitiu um documento oficial (como guia, ofício ou alvará).';
  if (m.includes('arquiv')) return 'O processo foi encerrado ou arquivado no tribunal.';
  return `Nova movimentação registrada no tribunal: "${moveName}".`;
}

export async function queryDataJudProcess(cnjNumber) {
  const info = resolveDataJudAlias(cnjNumber);
  if (!info) {
    return { ok: false, error: 'Número CNJ inválido. Use os 20 dígitos (ex: 0000832-35.2018.4.01.3202).' };
  }
  const url = `https://api-publica.datajud.cnj.jus.br/${info.alias}/_search`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: DATAJUD_PUBLIC_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: { match: { numeroProcesso: info.digits } },
      }),
    });
    if (!res.ok) {
      return { ok: false, tribunal: info.tribunal, error: `DataJud retornou HTTP ${res.status}` };
    }
    const data = await res.json();
    const hit = data?.hits?.hits?.[0]?._source;
    if (!hit) {
      return {
        ok: false,
        tribunal: info.tribunal,
        error: 'Processo não encontrado no DataJud público (pode ser segredo de justiça ou ainda não indexado).',
      };
    }
    const movimentos = Array.isArray(hit.movimentos)
      ? [...hit.movimentos]
          .sort((a, b) => String(b.dataHora || '').localeCompare(String(a.dataHora || '')))
          .slice(0, 5)
          .map((mv) => ({
            data: mv.dataHora,
            nome: mv.nome,
            traducao: translateLegalMove(mv.nome),
          }))
      : [];
    return {
      ok: true,
      tribunal: hit.tribunal || info.tribunal,
      numeroProcesso: hit.numeroProcesso,
      classe: hit.classe?.nome || 'Não informada',
      orgaoJulgador: hit.orgaoJulgador?.nome || 'Não informado',
      assuntos: (hit.assuntos || []).map((a) => a.nome).filter(Boolean).slice(0, 4),
      ultimaAtualizacao: hit.dataHoraUltimaAtualizacao,
      movimentos,
      resumoCliente: movimentos[0]
        ? `Última atualização em ${String(movimentos[0].data || '').slice(0, 10)}: ${movimentos[0].traducao}`
        : 'Processo localizado, sem movimentações públicas listadas.',
    };
  } catch (err) {
    return { ok: false, tribunal: info.tribunal, error: `Falha ao consultar DataJud: ${err.message}` };
  }
}

export async function auditLeadWebsite(rawUrl) {
  let url = String(rawUrl || '').trim();
  if (!url) return { ok: false, error: 'Informe uma URL para auditar.' };
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const started = Date.now();
  try {
    // A URL pode vir de mensagem de cliente: só endereço público, conferindo cada redirecionamento.
    const { res, url: finalUrl } = await safeFetch(url, {
      headers: { 'User-Agent': 'ZapFlowOS-LeadAuditor/1.0' },
      signal: AbortSignal.timeout(8000),
      // Para ver título, viewport e link de WhatsApp, o começo da página basta.
      maxBytes: 512 * 1024,
    });
    const html = await res.text();
    const ms = Date.now() - started;
    // Leitura linear: a regex antiga travava o servidor com uma página de "<title>" sem fechar.
    const title = textoCurto(primeiraTag(html, 'title', { maiusculas: true })?.conteudo, 200);
    const hasViewport = /name=["']viewport["']/i.test(html);
    const hasHttps = finalUrl.startsWith('https://');
    const hasWhatsApp = /wa\.me|api\.whatsapp\.com|whatsapp/i.test(html);
    const hasMetaDesc = /name=["']description["']/i.test(html);
    const issues = [];
    if (!hasHttps) issues.push('Sem HTTPS seguro');
    if (!hasViewport) issues.push('Não está otimizado para celular (sem meta viewport)');
    if (!hasWhatsApp) issues.push('Sem botão ou link direto para WhatsApp');
    if (!hasMetaDesc) issues.push('Sem meta description (perde cliques no Google)');
    if (ms > 2200) issues.push(`Carregamento lento (${ms}ms)`);
    return {
      ok: true,
      url: finalUrl,
      status: res.status,
      loadMs: ms,
      title: title || '(Sem título)',
      checks: { hasHttps, hasViewport, hasWhatsApp, hasMetaDesc },
      issues,
      pitchHook:
        issues.length > 0
          ? `Olhei o site (${finalUrl}) e notei ${issues.length} ponto(s) que derrubam conversão: ${issues.join('; ')}.`
          : `O site (${finalUrl}) está rápido (${ms}ms) e com boa base técnica — podemos focar em oferta e funil de WhatsApp.`,
    };
  } catch (err) {
    return { ok: false, url, error: `Não consegui acessar o site: ${err.message}` };
  }
}

export function runNutriAssessment({ pesoKg, alturaCm, objetivo = 'emagrecimento' }) {
  const peso = Number(pesoKg);
  const alturaM = Number(alturaCm) / 100;
  if (!peso || !alturaM || alturaM <= 0) {
    return { ok: false, error: 'Informe peso (kg) e altura (cm) válidos.' };
  }
  const imc = Number((peso / (alturaM * alturaM)).toFixed(1));
  let faixa = 'Peso adequado';
  if (imc < 18.5) faixa = 'Abaixo do peso';
  else if (imc >= 25 && imc < 30) faixa = 'Sobrepeso';
  else if (imc >= 30) faixa = 'Obesidade';
  return {
    ok: true,
    imc,
    faixa,
    objetivo,
    sugestaoWhatsApp: `Anotei seus dados! Seu IMC inicial é ${imc} (${faixa}) com foco em ${objetivo}. Para montar um plano realista pra sua rotina (sem dieta maluca), o ideal é nossa avaliação inicial + acompanhamento trimestral. Quer ver os horários livres dessa semana?`,
  };
}
