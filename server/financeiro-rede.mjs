/**
 * Financeiro da rede, para a Central: o caixa de cada unidade lado a lado.
 *
 * Reaproveita o cálculo financeiro de cada unidade (o mesmo da tela Financeiro
 * dela), rodando no banco de cada uma. Só entram as unidades em que o cargo da
 * pessoa vê o financeiro. Nada aqui grava em banco de unidade além do que o
 * próprio cálculo já faz (marcar como vencido o que passou da data).
 */
import { localDate, naUnidade } from './db.mjs';
import { computeFinancialOverview } from './finance-v3.mjs';
import { obterUnidade, unidadesPermitidas } from './rede.mjs';
import { permissoesNaUnidade, pode } from './permissoes.mjs';
import { unidadeFormatada } from './mapa.mjs';
import { dividirRateios } from './rateios.mjs';

function financeiroDaUnidade(dias) {
  const o = computeFinancialOverview({ days: dias, period: 'daily' });
  const s = o.summary;
  const hoje = localDate();
  return {
    entrou: s.receivedBrl || 0,
    saiu: s.paidExpensesBrl || 0,
    caixa: s.cashFlowNetBrl || 0,
    resultado: s.operatingResultBrl || 0,
    margem: s.operatingMarginPct ?? null,
    aReceber: s.arOpenBrl || 0,
    aReceberVencido: s.arOverdueBrl || 0,
    aPagar: s.apOpenBrl || 0,
    aPagarVencido: s.apOverdueBrl || 0,
    saldoContas: s.accountsBalanceBrl || 0,
    saude: s.healthScore ?? null,
    // Só o que já aconteceu (até hoje), dia a dia.
    serie: (o.cashflowSeries || []).filter((d) => d.date <= hoje).map((d) => ({ dia: d.date, entrou: d.realizedInBrl || 0, saiu: d.realizedOutBrl || 0 })),
    despesas: (o.expenseBreakdown || []).slice(0, 6).map((d) => ({ categoria: d.category, valor: d.amountBrl || 0 })),
  };
}

export function registerFinanceiroRedeRoutes(app) {
  app.get('/api/rede/financeiro', (req, res) => {
    if (req.authType !== 'session' || !req.authUser) return res.status(403).json({ error: 'Disponível só para quem está logado.' });
    const dias = [7, 30, 90].includes(Number(req.query.dias)) ? Number(req.query.dias) : 30;
    const unidades = [];
    for (const id of unidadesPermitidas(req.authUser)) {
      if (!pode(permissoesNaUnidade(req.authUser.id, id), 'financeiro')) continue;
      const u = obterUnidade(id);
      if (!u) continue;
      try {
        unidades.push({ ...unidadeFormatada(u), ...naUnidade(id, () => financeiroDaUnidade(dias)) });
      } catch (err) {
        console.error(`[financeiro-rede] ${id}:`, err?.message || err);
        unidades.push({ ...unidadeFormatada(u), erro: 'Não deu para ler o financeiro desta unidade agora.' });
      }
    }
    // Rateio dos custos da empresa (R18). O critério "receita" precisa do recebido de todas as
    // unidades que entram, inclusive as que esta pessoa não vê (só o número, não sai na resposta).
    const recebido = new Map(unidades.filter((u) => !u.erro).map((u) => [u.id, u.entrou]));
    const recebidoDe = (id) => {
      if (!recebido.has(id)) {
        try {
          recebido.set(id, naUnidade(id, () => financeiroDaUnidade(dias).entrou));
        } catch {
          recebido.set(id, 0);
        }
      }
      return recebido.get(id);
    };
    const fatias = dividirRateios([...new Set(unidades.map((u) => u.empresaId).filter(Boolean))], dias, recebidoDe);
    for (const u of unidades) {
      if (u.erro) continue;
      u.rateios = fatias.get(u.id) || [];
      u.rateio = Math.round(u.rateios.reduce((a, r) => a + r.valor, 0) * 100) / 100;
    }
    res.json({ ok: true, dias, unidades });
  });
}
