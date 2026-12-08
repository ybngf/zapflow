// Catálogo da empresa e preço por unidade (R19).
//
// - O catálogo da empresa mora na rede (rede_catalogo) e é copiado para cada unidade ativa,
//   ligado pelo catalogo_id no products da unidade. Vender, propor e pedir continuam lendo o
//   products da unidade, então nada do resto do sistema muda.
// - Nome, categoria, tipo e descrição são da empresa: só mudam na Central.
// - Preço: segue o da empresa. Se a regra "catalogo.preco_proprio" estiver liberada para a
//   unidade, ela pode pôr o dela (preco_proprio = 1) e voltar ao da empresa quando quiser.
//   Se a empresa travar em "não", o preço volta ao da empresa na próxima sincronização.
// - Estoque, fornecedor e custo continuam sendo da unidade. Produtos próprios da unidade
//   (sem catalogo_id) não mudam.
// - "Trazer de uma unidade": sobe os produtos ativos dela para o catálogo e liga, nas outras
//   unidades, os que têm o mesmo nome (em vez de duplicar).
import { db, naUnidade, uid, aoAbrirUnidade } from './db.mjs';
import { redeDb } from './rede.mjs';
import { podeEditarPadroes } from './padroes.mjs';
import { lerAjuste, aoMudarRegra } from './ajustes.mjs';
import { createCatalogProduct, ITEM_TYPES } from './catalog-v3.mjs';

redeDb.exec(`
  CREATE TABLE IF NOT EXISTS rede_catalogo (
    id TEXT PRIMARY KEY,
    empresa_id TEXT NOT NULL,
    nome TEXT NOT NULL,
    categoria TEXT NOT NULL DEFAULT 'Geral',
    tipo TEXT NOT NULL DEFAULT 'service',
    unidade_medida TEXT NOT NULL DEFAULT 'un',
    preco REAL NOT NULL DEFAULT 0,
    descricao TEXT NOT NULL DEFAULT '',
    ativo INTEGER NOT NULL DEFAULT 1,
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_rede_catalogo_empresa ON rede_catalogo(empresa_id);
`);

// Cada banco de unidade ganha o vínculo com o catálogo da empresa.
aoAbrirUnidade(() => {
  const cols = new Set(db.prepare('PRAGMA table_info(products)').all().map((c) => c.name));
  if (!cols.has('catalogo_id')) db.exec('ALTER TABLE products ADD COLUMN catalogo_id TEXT');
  if (!cols.has('preco_proprio')) db.exec('ALTER TABLE products ADD COLUMN preco_proprio INTEGER NOT NULL DEFAULT 0');
});

const TIPOS = ITEM_TYPES;
const erro = (status, msg) => Object.assign(new Error(msg), { status });
const agora = () => new Date().toISOString();
const dinheiro = (v) => Math.round(Math.max(0, Number(String(v ?? '').replace(',', '.')) || 0) * 100) / 100;
const chaveNome = (s) => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const unidadesDa = (empresaId) => redeDb.prepare("SELECT id, nome FROM rede_unidades WHERE empresa_id = ? AND status = 'ativa' ORDER BY principal DESC, criado_em").all(empresaId);
const empresaDaUnidade = (unidadeId) => redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id = ?').get(unidadeId)?.empresa_id || null;
const itemDoCatalogo = (id) => redeDb.prepare('SELECT * FROM rede_catalogo WHERE id = ?').get(id) || null;
const itensDa = (empresaId) => redeDb.prepare('SELECT * FROM rede_catalogo WHERE empresa_id = ? ORDER BY ativo DESC, categoria, nome').all(empresaId);

/** A unidade (a do contexto) pode ter preço próprio nos itens da empresa? */
const podePrecoProprio = () => Boolean(lerAjuste('catalogo.preco_proprio'));

/** Põe um item da empresa no products da unidade do contexto (cria, liga pelo nome ou atualiza). */
function aplicarNaUnidade(item) {
  const liberado = podePrecoProprio();
  let p = db.prepare('SELECT * FROM products WHERE catalogo_id = ?').get(item.id);
  if (!p) {
    // Já existe um produto da unidade com o mesmo nome e sem vínculo: liga, em vez de duplicar.
    const mesmo = db
      .prepare('SELECT * FROM products WHERE catalogo_id IS NULL')
      .all()
      .find((x) => chaveNome(x.name) === chaveNome(item.nome));
    if (mesmo) {
      const proprio = liberado && Math.abs(Number(mesmo.price) - item.preco) > 0.004 ? 1 : 0;
      db.prepare('UPDATE products SET catalogo_id = ?, preco_proprio = ? WHERE id = ?').run(item.id, proprio, mesmo.id);
      p = db.prepare('SELECT * FROM products WHERE id = ?').get(mesmo.id);
    } else {
      if (!item.ativo) return;
      const criado = createCatalogProduct({ name: item.nome, category: item.categoria, item_type: item.tipo, unit: item.unidade_medida, price: item.preco, description: item.descricao, stock: 0 });
      db.prepare('UPDATE products SET catalogo_id = ?, preco_proprio = 0 WHERE id = ?').run(item.id, criado.id);
      return;
    }
  }
  const manter = liberado && Number(p.preco_proprio) === 1;
  db.prepare('UPDATE products SET name = ?, category = ?, description = ?, price = ?, preco_proprio = ?, active = ?, updated_at = ? WHERE id = ?').run(
    item.nome,
    item.categoria,
    item.descricao,
    manter ? Number(p.price) : item.preco,
    manter ? 1 : 0,
    item.ativo ? 1 : 0,
    agora(),
    p.id
  );
}

/** Leva o catálogo (um item ou todos) para as unidades ativas da empresa. */
export function sincronizarCatalogo(empresaId, itemId = null) {
  const itens = itemId ? [itemDoCatalogo(itemId)].filter(Boolean) : itensDa(empresaId);
  for (const u of unidadesDa(empresaId)) {
    try {
      naUnidade(u.id, () => {
        for (const it of itens) aplicarNaUnidade(it);
      });
    } catch (e) {
      console.error(`[catálogo] ${u.id}:`, e?.message || e);
    }
  }
}

/** A tabela da Central: cada item com o preço em cada unidade. */
export function visaoDoCatalogo(empresaId) {
  const unidades = unidadesDa(empresaId);
  const precos = {};
  const soDaUnidade = {};
  for (const u of unidades) {
    try {
      naUnidade(u.id, () => {
        for (const p of db.prepare('SELECT catalogo_id, price, preco_proprio FROM products WHERE catalogo_id IS NOT NULL').all()) {
          precos[p.catalogo_id] = { ...(precos[p.catalogo_id] || {}), [u.id]: { preco: Number(p.price), proprio: Number(p.preco_proprio) === 1 } };
        }
        soDaUnidade[u.id] = db.prepare('SELECT COUNT(*) n FROM products WHERE catalogo_id IS NULL AND active = 1').get().n;
        u.liberado = podePrecoProprio();
      });
    } catch {}
  }
  return {
    unidades: unidades.map((u) => ({ id: u.id, nome: u.nome, produtosProprios: soDaUnidade[u.id] || 0, precoProprioLiberado: Boolean(u.liberado) })),
    itens: itensDa(empresaId).map((i) => ({
      id: i.id,
      nome: i.nome,
      categoria: i.categoria,
      tipo: i.tipo,
      preco: i.preco,
      descricao: i.descricao,
      ativo: Boolean(i.ativo),
      unidades: precos[i.id] || {},
    })),
  };
}

function lerCorpo(b, atual = null) {
  const nome = String(b?.nome ?? atual?.nome ?? '').trim().slice(0, 120);
  if (nome.length < 2) throw erro(400, 'Dê um nome ao item.');
  const tipo = TIPOS.includes(b?.tipo) ? b.tipo : atual?.tipo || 'service';
  return {
    nome,
    categoria: String(b?.categoria ?? atual?.categoria ?? 'Geral').trim().slice(0, 60) || 'Geral',
    tipo,
    unidade_medida: String(b?.unidade_medida ?? atual?.unidade_medida ?? (tipo === 'service' ? 'srv' : 'un')).slice(0, 10),
    preco: b?.preco !== undefined ? dinheiro(b.preco) : Number(atual?.preco ?? 0),
    descricao: String(b?.descricao ?? atual?.descricao ?? '').trim().slice(0, 2000),
  };
}

/** Sobe os produtos ativos de uma unidade para o catálogo e liga nas outras. */
function trazerDaUnidade(empresaId, unidadeId) {
  if (!unidadesDa(empresaId).some((u) => u.id === unidadeId)) throw erro(400, 'Escolha uma unidade ativa desta empresa.');
  const existentes = new Map(itensDa(empresaId).map((i) => [chaveNome(i.nome), i]));
  const produtos = naUnidade(unidadeId, () => db.prepare('SELECT * FROM products WHERE active = 1 AND catalogo_id IS NULL ORDER BY name').all());
  let novos = 0;
  const t = agora();
  for (const p of produtos) {
    let item = existentes.get(chaveNome(p.name));
    if (!item) {
      const id = uid('cat');
      redeDb
        .prepare('INSERT INTO rede_catalogo (id, empresa_id, nome, categoria, tipo, unidade_medida, preco, descricao, ativo, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
        .run(id, empresaId, p.name, p.category || 'Geral', TIPOS.includes(p.item_type) ? p.item_type : 'service', p.unit || 'un', Number(p.price) || 0, p.description || '', t, t);
      item = itemDoCatalogo(id);
      existentes.set(chaveNome(p.name), item);
      novos += 1;
    }
    // Na unidade de origem, o produto vira o item da empresa (mesmo preço, então sem preço próprio).
    naUnidade(unidadeId, () => db.prepare('UPDATE products SET catalogo_id = ?, preco_proprio = 0 WHERE id = ?').run(item.id, p.id));
  }
  sincronizarCatalogo(empresaId);
  return { trazidos: produtos.length, novos };
}

// ─── Guarda na unidade: o que é da empresa não muda por aqui ──────────────────────
export function guardaDoCatalogo(req, res, next) {
  const m = req.path.replace(/\/+$/, '').match(/^\/api\/(?:catalog\/v3\/)?products\/([^/]+)$/i);
  if (!m || !['PATCH', 'PUT', 'DELETE'].includes(req.method)) return next();
  let p;
  try {
    p = db.prepare('SELECT * FROM products WHERE id = ?').get(decodeURIComponent(m[1]));
  } catch {
    return next();
  }
  if (!p?.catalogo_id) return next();
  if (req.method === 'DELETE') return res.status(409).json({ ok: false, error: 'Este item é do catálogo da empresa. Quem cuida da empresa o desativa na Central › Catálogo.', code: 'ITEM_DA_EMPRESA' });
  const b = req.body || {};
  const mudou = (campo, atual) => b[campo] !== undefined && String(b[campo]).trim() !== String(atual ?? '').trim();
  if (mudou('name', p.name) || mudou('category', p.category) || mudou('description', p.description)) {
    return res.status(409).json({ ok: false, error: 'Nome, categoria e descrição deste item são da empresa: mudam na Central › Catálogo.', code: 'ITEM_DA_EMPRESA' });
  }
  if (b.price !== undefined && Math.abs(Number(b.price) - Number(p.price)) > 0.004) {
    if (!podePrecoProprio()) return res.status(403).json({ ok: false, error: 'A empresa não liberou preço próprio por unidade para os itens do catálogo dela.', code: 'PRECO_DA_EMPRESA' });
    // Depois que a rota gravar, marca o preço como da unidade.
    res.on('finish', () => {
      if (res.statusCode < 400) {
        try {
          db.prepare('UPDATE products SET preco_proprio = 1 WHERE id = ?').run(p.id);
        } catch {}
      }
    });
  }
  return next();
}

export function registerCatalogoEmpresaRoutes(app) {
  const responder = (res, fn, status = 200) => {
    try {
      res.status(status).json({ ok: true, ...fn() });
    } catch (e) {
      res.status(e.status || 500).json({ ok: false, error: e.message || 'Falha no catálogo.' });
    }
  };
  const exigir = (req, empresaId) => {
    if (req.authType !== 'session' || !req.authUser) throw erro(403, 'Disponível só para quem está logado.');
    if (!redeDb.prepare("SELECT 1 FROM rede_empresas WHERE id = ? AND status = 'ativa'").get(empresaId)) throw erro(404, 'Empresa não encontrada.');
    if (!podeEditarPadroes(req.authUser, empresaId)) throw erro(403, 'Só o dono ou quem cuida da empresa inteira mexe no catálogo dela.');
  };
  const doItem = (req) => {
    const it = itemDoCatalogo(req.params.id);
    if (!it || it.empresa_id !== req.params.empresa) throw erro(404, 'Item não encontrado.');
    return it;
  };

  app.get('/api/rede/catalogo/:empresa', (req, res) => responder(res, () => (exigir(req, req.params.empresa), visaoDoCatalogo(req.params.empresa))));
  app.post('/api/rede/catalogo/:empresa', (req, res) =>
    responder(
      res,
      () => {
        exigir(req, req.params.empresa);
        const c = lerCorpo(req.body);
        if (itensDa(req.params.empresa).some((i) => chaveNome(i.nome) === chaveNome(c.nome))) throw erro(409, 'Já existe um item com esse nome no catálogo da empresa.');
        const id = uid('cat');
        const t = agora();
        redeDb
          .prepare('INSERT INTO rede_catalogo (id, empresa_id, nome, categoria, tipo, unidade_medida, preco, descricao, ativo, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
          .run(id, req.params.empresa, c.nome, c.categoria, c.tipo, c.unidade_medida, c.preco, c.descricao, t, t);
        sincronizarCatalogo(req.params.empresa, id);
        return { id, ...visaoDoCatalogo(req.params.empresa) };
      },
      201
    )
  );
  app.patch('/api/rede/catalogo/:empresa/:id', (req, res) =>
    responder(res, () => {
      exigir(req, req.params.empresa);
      const it = doItem(req);
      const c = lerCorpo(req.body, it);
      const ativo = req.body?.ativo === undefined ? it.ativo : req.body.ativo ? 1 : 0;
      redeDb
        .prepare('UPDATE rede_catalogo SET nome = ?, categoria = ?, tipo = ?, unidade_medida = ?, preco = ?, descricao = ?, ativo = ?, atualizado_em = ? WHERE id = ?')
        .run(c.nome, c.categoria, c.tipo, c.unidade_medida, c.preco, c.descricao, ativo, agora(), it.id);
      sincronizarCatalogo(req.params.empresa, it.id);
      return visaoDoCatalogo(req.params.empresa);
    })
  );
  app.post('/api/rede/catalogo/:empresa/trazer', (req, res) =>
    responder(res, () => {
      exigir(req, req.params.empresa);
      const r = trazerDaUnidade(req.params.empresa, String(req.body?.unidadeId || ''));
      return { ...r, ...visaoDoCatalogo(req.params.empresa) };
    })
  );
  // Na unidade: voltar ao preço da empresa num item.
  app.post('/api/catalog/v3/products/:id/preco-da-empresa', (req, res) =>
    responder(res, () => {
      const p = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
      if (!p?.catalogo_id) throw erro(404, 'Este item não é do catálogo da empresa.');
      const it = itemDoCatalogo(p.catalogo_id);
      if (!it) throw erro(404, 'Item da empresa não encontrado.');
      db.prepare('UPDATE products SET price = ?, preco_proprio = 0, updated_at = ? WHERE id = ?').run(it.preco, agora(), p.id);
      return { preco: it.preco };
    })
  );
}

// Liberou ou travou o preço próprio: os preços das unidades se ajustam na hora.
aoMudarRegra((empresaId, chaves) => {
  if (empresaId && chaves.includes('catalogo.preco_proprio')) sincronizarCatalogo(empresaId);
});

/** Unidade nova (ou reativada): recebe o catálogo da empresa. */
export function catalogoParaUnidadeNova(unidadeId) {
  const e = empresaDaUnidade(unidadeId);
  if (e && itensDa(e).length) sincronizarCatalogo(e);
}
