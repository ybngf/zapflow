// A IA dentro da V2 (Fase 6): um só lugar para chamar o provedor da empresa (BYOK).
//
// - perguntarIA: texto livre (Central, resumo do processo).
// - montarModelos: "descreva sua empresa" → modelos de processo para a pessoa revisar.
//   A IA sugere, a pessoa decide (P10): nada aqui grava; a tela cria o que a pessoa aprovar.
//
// Em teste (NODE_ENV=test com ZAPFLOW_IA_FALSA=1) responde uma IA falsa, para testar o caminho
// todo sem chave nem internet. Fora de teste a variável é ignorada.
import { callBYOK } from './ai.mjs';

const falsa = () => process.env.NODE_ENV === 'test' && process.env.ZAPFLOW_IA_FALSA === '1';
const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });

function respostaFalsa(recurso, pergunta) {
  if (recurso === 'modelos') {
    return JSON.stringify({
      modelos: [
        {
          nome: 'Instalação de ar-condicionado',
          descricao: 'Da visita técnica ao teste final.',
          dias_uteis: true,
          etapas: [
            { nome: 'Visita técnica', duracao_dias: 1, entregaveis: ['Fotos do local'] },
            { nome: 'Compra do material', duracao_dias: 3, entregaveis: [] },
            { nome: 'Instalação', duracao_dias: 1, entregaveis: ['Termo de instalação'] },
            { nome: 'Teste e entrega', duracao_dias: 1, entregaveis: [] },
          ],
          pos_venda: [{ tipo: 'retorno', titulo: 'Ligar para saber se está gelando bem', dias: 7, mensagem: 'Oi {primeiro_nome}! O ar está gelando bem?' }, { tipo: 'revisao', titulo: 'Oferecer a limpeza', dias: 180 }],
        },
      ],
    });
  }
  const marcador = String(pergunta).match(/\[\[(processo|cliente):[^\]]+\]\]/);
  return `IA de teste: o principal ponto é ${marcador ? marcador[0] : 'nenhum'}. Próximo passo: resolver a trava.`;
}

/** { ok, texto } ou { ok:false, motivo } (sem chave, provedor fora, etc.). */
export async function perguntarIA({ recurso, sistema, pergunta, maxTokens = 700, temperatura = 0.3 }) {
  if (falsa()) return { ok: true, texto: respostaFalsa(recurso, pergunta) };
  try {
    const r = await callBYOK({ system: sistema, messages: [{ role: 'user', content: pergunta }], maxTokens, temperature: temperatura, telemetry: { module: 'v2', feature: recurso } });
    if (r.ok && r.text) return { ok: true, texto: String(r.text).trim() };
    return { ok: false, motivo: r.noKey ? 'Sem IA configurada (Configurações › Conexões): respondi pelas regras.' : `A IA não respondeu (${r.error || 'erro'}): respondi pelas regras.` };
  } catch (e) {
    return { ok: false, motivo: `A IA não respondeu (${e.message}): respondi pelas regras.` };
  }
}

function extrairJson(texto) {
  const t = String(texto || '').replace(/```(?:json)?/gi, '').trim();
  const i = t.indexOf('{');
  const f = t.lastIndexOf('}');
  if (i < 0 || f <= i) return null;
  try {
    return JSON.parse(t.slice(i, f + 1));
  } catch {
    return null;
  }
}

const TIPOS_PV = ['retorno', 'garantia', 'revisao', 'recompra', 'upsell', 'outro'];
const txt = (v, n) => String(v ?? '').trim().slice(0, n);

/** Limpa o que a IA devolveu para o formato do modelo (sem confiar em nada dela). */
export function limparSugestao(bruto) {
  const lista = Array.isArray(bruto?.modelos) ? bruto.modelos : [];
  return lista.slice(0, 6).map((m) => ({
    nome: txt(m?.nome, 120) || 'Modelo sem nome',
    descricao: txt(m?.descricao, 500),
    dias_uteis: m?.dias_uteis !== false,
    etapas: (Array.isArray(m?.etapas) ? m.etapas : [])
      .slice(0, 30)
      .map((e) => ({
        nome: txt(e?.nome, 120),
        duracao_dias: Math.min(365, Math.max(0, Math.round(Number(e?.duracao_dias) || 1))),
        paralela: false,
        entregaveis: (Array.isArray(e?.entregaveis) ? e.entregaveis : []).slice(0, 10).map((x) => ({ nome: txt(x?.nome ?? x, 160), obrigatorio: true })).filter((x) => x.nome),
      }))
      .filter((e) => e.nome),
    pos_venda: (Array.isArray(m?.pos_venda) ? m.pos_venda : [])
      .slice(0, 10)
      .map((p) => ({ tipo: TIPOS_PV.includes(p?.tipo) ? p.tipo : 'outro', titulo: txt(p?.titulo, 200), dias: Math.min(3650, Math.max(0, Math.round(Number(p?.dias) || 0))), mensagem: txt(p?.mensagem, 1000) }))
      .filter((p) => p.titulo),
  })).filter((m) => m.etapas.length);
}

export async function montarModelos(descricao) {
  const d = txt(descricao, 2000);
  if (d.length < 15) throw erro(400, 'Conte um pouco mais da empresa: o que vende e como o trabalho anda, do fechamento à entrega.');
  const r = await perguntarIA({
    recurso: 'modelos',
    maxTokens: 1800,
    sistema:
      'Você monta modelos de processo para o ZapFlow, um sistema de operação sem nicho. A partir da descrição da empresa, proponha de 1 a 4 modelos ' +
      '(um por tipo de trabalho que ela vende). Cada modelo: etapas em ordem, com duração realista em dias e entregáveis concretos; e o pós-venda (retorno, garantia, revisão, recompra) em dias depois do fim. ' +
      'Responda SÓ com JSON neste formato: {"modelos":[{"nome":"","descricao":"","dias_uteis":true,"etapas":[{"nome":"","duracao_dias":1,"entregaveis":[""]}],"pos_venda":[{"tipo":"retorno|garantia|revisao|recompra|upsell|outro","titulo":"","dias":7,"mensagem":"pode usar {primeiro_nome} e {processo}"}]}]}. Português do Brasil.',
    pergunta: d,
  });
  if (!r.ok) throw erro(409, r.motivo.replace(': respondi pelas regras.', '.'));
  const modelos = limparSugestao(extrairJson(r.texto));
  if (!modelos.length) throw erro(502, 'A IA não devolveu um modelo que eu consiga usar. Tente descrever de novo, com as etapas que você já faz.');
  return { modelos };
}
