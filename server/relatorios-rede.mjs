/**
 * Relatórios da rede, para a Central: cada unidade mês a mês.
 *
 * Por mês: receita e despesa pagas (financeiro), vendas fechadas (funil),
 * clientes novos e conversas que chegaram. Cada número só vai para quem tem
 * o cargo certo naquela unidade: sem financeiro, receita e despesa vêm vazias;
 * sem funil nem financeiro, o valor das vendas vem vazio (a quantidade fica).
 */
import { db, naUnidade } from './db.mjs';
import { obterUnidade, unidadesPermitidas } from './rede.mjs';
import { permissoesNaUnidade, pode } from './permissoes.mjs';
import { unidadeFormatada } from './mapa.mjs';
import { FECHADO } from './operacao.mjs';

/** 'AAAA-MM' dos últimos `n` meses, do mais antigo para o atual. */
export function ultimosMeses(n, hoje = new Date()) {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - (n - 1 - i), 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
}

function mesesDaUnidade(meses) {
  const desde = `${meses[0]}-01`;
  const mapa = (sql, ...args) => new Map(db.prepare(sql).all(...args).map((r) => [r.mes, r]));
  const fin = mapa(
    `SELECT substr(paid_at, 1, 7) mes,
            SUM(CASE WHEN entry_type = 'income' THEN MAX(0, paid_cents - refunded_cents) ELSE 0 END) receita,
            SUM(CASE WHEN entry_type = 'expense' THEN MAX(0, paid_cents - refunded_cents) ELSE 0 END) despesa
     FROM fin_entries WHERE paid_at IS NOT NULL AND paid_at >= ? AND status != 'canceled' GROUP BY mes`,
    desde
  );
  const vendas = mapa(
    `SELECT substr(COALESCE(updated_at, created_at), 1, 7) mes, COUNT(*) qtd, COALESCE(SUM(deal_value), 0) valor
     FROM contacts WHERE stage IN ${FECHADO} AND COALESCE(updated_at, created_at) >= ? GROUP BY mes`,
    desde
  );
  const novos = mapa('SELECT substr(created_at, 1, 7) mes, COUNT(*) qtd FROM contacts WHERE created_at >= ? GROUP BY mes', desde);
  const conversas = mapa("SELECT substr(created_at, 1, 7) mes, COUNT(DISTINCT contact_id) qtd FROM messages WHERE sender = 'client' AND created_at >= ? GROUP BY mes", desde);
  return meses.map((mes) => {
    const f = fin.get(mes);
    const receita = (f?.receita || 0) / 100;
    const despesa = (f?.despesa || 0) / 100;
    return {
      mes,
      receita,
      despesa,
      resultado: receita - despesa,
      vendas: vendas.get(mes)?.qtd || 0,
      vendasValor: vendas.get(mes)?.valor || 0,
      novos: novos.get(mes)?.qtd || 0,
      conversas: conversas.get(mes)?.qtd || 0,
    };
  });
}

export function registerRelatoriosRedeRoutes(app) {
  app.get('/api/rede/relatorios', (req, res) => {
    if (req.authType !== 'session' || !req.authUser) return res.status(403).json({ error: 'Disponível só para quem está logado.' });
    const n = [3, 6, 12].includes(Number(req.query.meses)) ? Number(req.query.meses) : 6;
    const meses = ultimosMeses(n);
    const unidades = [];
    for (const id of unidadesPermitidas(req.authUser)) {
      const perm = permissoesNaUnidade(req.authUser.id, id);
      const fin = pode(perm, 'financeiro');
      const painel = pode(perm, 'painel');
      if (!fin && !painel) continue;
      const u = obterUnidade(id);
      if (!u) continue;
      const valores = fin || pode(perm, 'funil');
      const serie = naUnidade(id, () => mesesDaUnidade(meses)).map((m) => ({
        ...m,
        ...(fin ? {} : { receita: null, despesa: null, resultado: null }),
        ...(valores ? {} : { vendasValor: null }),
        ...(painel ? {} : { vendas: null, novos: null, conversas: null }),
      }));
      unidades.push({ ...unidadeFormatada(u), serie });
    }
    res.json({ ok: true, meses, unidades });
  });
}
