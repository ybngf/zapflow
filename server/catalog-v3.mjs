// ============================================================================
// ZapFlow OS — Catálogo 3.0 | Produtos, Serviços, Composição, Estoque,
// Fornecedores, Reposição Inteligente, Compras e Automação Operacional.
// Agnóstico a segmento: funciona de loja online a serviços, agro ou food.
// ============================================================================

import { db, getSetting, setSetting, uid, aoAbrirUnidade, localDate, localDay, inicioDoDiaLocal, limitesDoDiaLocal } from './db.mjs';
import { createFinancialEntry } from './finance-v3.mjs';
import { getWhatsAppStatus, sendWhatsAppText } from './baileys.mjs';

export const ITEM_TYPES = [
  'physical',
  'service',
  'digital',
  'raw_material',
  'composite',
  'kit',
];

const DEFAULT_CATALOG_SETTINGS = {
  allowNegativeStock: false,
  reserveOnPendingOrder: true,
  dailyReportEnabled: false,
  dailyReportTime: '20:00',
  reportPhone: '',
  autoRestockEnabled: false,
  autoRestockMode: 'suggest_only', // 'suggest_only' | 'draft_po' | 'auto_send'
  autoRestockMaxValueBrl: 1500,
  autoRestockTime: '20:15',
};

// Tabela de conversão entre unidades compatíveis (dimensão -> unidade -> fator base)
const UNIT_GROUPS = {
  mass: { t: 1_000_000, kg: 1000, g: 1, mg: 0.001 },
  volume: { m3: 1_000_000, l: 1000, ml: 1 },
  length: { km: 1000, m: 1, cm: 0.01, mm: 0.001 },
};

export function normalizeUnit(unit = 'un') {
  return String(unit || 'un').trim().toLowerCase() || 'un';
}

export function getUnitGroup(unit) {
  const u = normalizeUnit(unit);
  for (const [group, map] of Object.entries(UNIT_GROUPS)) {
    if (Object.prototype.hasOwnProperty.call(map, u)) return group;
  }
  return null;
}

export function convertUnitQuantity(qty, fromUnit, toUnit) {
  const q = Number(qty || 0);
  const f = normalizeUnit(fromUnit);
  const t = normalizeUnit(toUnit);
  if (f === t) return q;
  const gFrom = getUnitGroup(f);
  const gTo = getUnitGroup(t);
  if (!gFrom || gFrom !== gTo) {
    const err = new Error(`Unidades incompatíveis para conversão: "${fromUnit}" → "${toUnit}".`);
    err.statusCode = 400;
    throw err;
  }
  const factorFrom = UNIT_GROUPS[gFrom][f];
  const factorTo = UNIT_GROUPS[gTo][t];
  return Number(((q * factorFrom) / factorTo).toFixed(6));
}

export function roundQty(v) {
  return Math.round(Number(v || 0) * 10000) / 10000;
}

export function roundMoney(v) {
  return Math.round(Number(v || 0) * 100) / 100;
}

export function initCatalogV3Schema() {
  const productAlters = [
    "ALTER TABLE products ADD COLUMN item_type TEXT NOT NULL DEFAULT 'physical'",
    "ALTER TABLE products ADD COLUMN sku TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE products ADD COLUMN barcode TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE products ADD COLUMN image_url TEXT NOT NULL DEFAULT ''",
    'ALTER TABLE products ADD COLUMN cost REAL NOT NULL DEFAULT 0',
    "ALTER TABLE products ADD COLUMN unit TEXT NOT NULL DEFAULT 'un'",
    'ALTER TABLE products ADD COLUMN track_stock INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE products ADD COLUMN reserved_stock REAL NOT NULL DEFAULT 0',
    'ALTER TABLE products ADD COLUMN lead_time_days INTEGER NOT NULL DEFAULT 2',
    "ALTER TABLE products ADD COLUMN availability TEXT NOT NULL DEFAULT 'available'",
    "ALTER TABLE products ADD COLUMN variants_json TEXT NOT NULL DEFAULT '[]'",
    'ALTER TABLE products ADD COLUMN updated_at TEXT',
  ];
  for (const sql of productAlters) {
    try { db.exec(sql); } catch {}
  }

  const supplierAlters = [
    "ALTER TABLE suppliers ADD COLUMN email TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE suppliers ADD COLUMN contact_name TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE suppliers ADD COLUMN payment_terms TEXT NOT NULL DEFAULT ''",
    'ALTER TABLE suppliers ADD COLUMN default_lead_time_days INTEGER NOT NULL DEFAULT 2',
    'ALTER TABLE suppliers ADD COLUMN min_order_value REAL NOT NULL DEFAULT 0',
    'ALTER TABLE suppliers ADD COLUMN authorized_auto_buy INTEGER NOT NULL DEFAULT 0',
    "ALTER TABLE suppliers ADD COLUMN availability_note TEXT NOT NULL DEFAULT ''",
    'ALTER TABLE suppliers ADD COLUMN updated_at TEXT',
  ];
  for (const sql of supplierAlters) {
    try { db.exec(sql); } catch {}
  }

  const orderAlters = [
    "ALTER TABLE orders ADD COLUMN stock_state TEXT NOT NULL DEFAULT 'none'",
    'ALTER TABLE orders ADD COLUMN variant_id TEXT',
    'ALTER TABLE orders ADD COLUMN unit_cost REAL NOT NULL DEFAULT 0',
    'ALTER TABLE orders ADD COLUMN total_cost REAL NOT NULL DEFAULT 0',
  ];
  for (const sql of orderAlters) {
    try { db.exec(sql); } catch {}
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS catalog_categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS product_components (
      id TEXT PRIMARY KEY,
      parent_product_id TEXT NOT NULL,
      component_product_id TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit TEXT NOT NULL DEFAULT 'un',
      waste_pct REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(parent_product_id, component_product_id),
      FOREIGN KEY (parent_product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (component_product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      variant_id TEXT,
      movement_type TEXT NOT NULL, -- 'in'|'out'|'reserve'|'release'|'consume'|'adjust'|'loss'|'return'
      quantity REAL NOT NULL,
      unit TEXT NOT NULL DEFAULT 'un',
      stock_before REAL NOT NULL DEFAULT 0,
      stock_after REAL NOT NULL DEFAULT 0,
      reserved_before REAL NOT NULL DEFAULT 0,
      reserved_after REAL NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      reference_type TEXT NOT NULL DEFAULT 'manual', -- 'order'|'purchase_order'|'manual'|'composition'
      reference_id TEXT,
      dedupe_key TEXT UNIQUE,
      notes TEXT NOT NULL DEFAULT '',
      actor TEXT NOT NULL DEFAULT 'owner',
      created_at TEXT NOT NULL,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_stock_mov_prod_at ON stock_movements(product_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_stock_mov_ref ON stock_movements(reference_type, reference_id);

    CREATE TABLE IF NOT EXISTS product_suppliers (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      supplier_id TEXT NOT NULL,
      purchase_price REAL NOT NULL DEFAULT 0,
      min_order_qty REAL NOT NULL DEFAULT 1,
      lead_time_days INTEGER NOT NULL DEFAULT 2,
      commercial_terms TEXT NOT NULL DEFAULT '',
      availability_status TEXT NOT NULL DEFAULT 'available', -- 'available'|'limited'|'unavailable'
      is_preferred INTEGER NOT NULL DEFAULT 0,
      last_quoted_at TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(product_id, supplier_id),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS order_item_snapshots (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL,
      product_id TEXT,
      variant_id TEXT,
      item_name TEXT NOT NULL,
      item_type TEXT NOT NULL DEFAULT 'physical',
      quantity REAL NOT NULL DEFAULT 1,
      unit TEXT NOT NULL DEFAULT 'un',
      unit_price REAL NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      composition_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_order_snap_order ON order_item_snapshots(order_id);

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      supplier_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft', -- 'draft'|'approved'|'sent'|'received'|'canceled'
      total_amount REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      auto_generated INTEGER NOT NULL DEFAULT 0,
      sent_via_whatsapp INTEGER NOT NULL DEFAULT 0,
      sent_at TEXT,
      received_at TEXT,
      finance_entry_id TEXT,
      created_by TEXT NOT NULL DEFAULT 'owner',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id TEXT PRIMARY KEY,
      purchase_order_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      quantity REAL NOT NULL,
      received_qty REAL NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT 'un',
      unit_cost REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id)
    );

    CREATE TABLE IF NOT EXISTS catalog_automation_runs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL, -- 'daily_report' | 'auto_restock'
      status TEXT NOT NULL DEFAULT 'ok',
      summary TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
  `);

  // Migração não-destrutiva: ajusta itens legados com stock < 0 para service + track_stock=0
  try {
    db.exec("UPDATE products SET item_type = 'service', track_stock = 0 WHERE stock < 0 AND item_type = 'physical'");
  } catch {}

  // Popula catalog_categories a partir das categorias já existentes nos produtos
  try {
    const existingCats = db.prepare("SELECT DISTINCT category FROM products WHERE category IS NOT NULL AND trim(category) != ''").all();
    const now = new Date().toISOString();
    const ins = db.prepare('INSERT OR IGNORE INTO catalog_categories (id, name, description, sort_order, created_at) VALUES (?, ?, ?, ?, ?)');
    existingCats.forEach((row, idx) => {
      ins.run(uid('cat'), String(row.category).trim(), '', idx, now);
    });
  } catch {}

  // Migra vínculo legado products.supplier_id -> product_suppliers sem duplicar
  try {
    const linked = db.prepare('SELECT id, supplier_id, cost, lead_time_days FROM products WHERE supplier_id IS NOT NULL AND supplier_id != ""').all();
    const now = new Date().toISOString();
    const insPS = db.prepare(
      `INSERT OR IGNORE INTO product_suppliers (id, product_id, supplier_id, purchase_price, min_order_qty, lead_time_days, is_preferred, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, 1, ?)`
    );
    for (const p of linked) {
      if (db.prepare('SELECT id FROM suppliers WHERE id = ?').get(p.supplier_id)) {
        insPS.run(uid('ps'), p.id, p.supplier_id, Number(p.cost || 0), Number(p.lead_time_days || 2), now);
      }
    }
  } catch {}
}

aoAbrirUnidade(initCatalogV3Schema);

// ============================================================================
// Configurações do Catálogo & Categorias Personalizadas
// ============================================================================

export function getCatalogSettings() {
  const saved = getSetting('catalog_settings', {}) || {};
  return { ...DEFAULT_CATALOG_SETTINGS, ...saved };
}

export function updateCatalogSettings(patch = {}) {
  const cur = getCatalogSettings();
  const next = {
    ...cur,
    ...(patch.allowNegativeStock !== undefined ? { allowNegativeStock: Boolean(patch.allowNegativeStock) } : {}),
    ...(patch.reserveOnPendingOrder !== undefined ? { reserveOnPendingOrder: Boolean(patch.reserveOnPendingOrder) } : {}),
    ...(patch.dailyReportEnabled !== undefined ? { dailyReportEnabled: Boolean(patch.dailyReportEnabled) } : {}),
    ...(patch.dailyReportTime !== undefined ? { dailyReportTime: String(patch.dailyReportTime || '20:00').slice(0, 5) } : {}),
    ...(patch.reportPhone !== undefined ? { reportPhone: String(patch.reportPhone || '').replace(/\D/g, '') } : {}),
    ...(patch.autoRestockEnabled !== undefined ? { autoRestockEnabled: Boolean(patch.autoRestockEnabled) } : {}),
    ...(patch.autoRestockMode !== undefined && ['suggest_only', 'draft_po', 'auto_send'].includes(patch.autoRestockMode)
      ? { autoRestockMode: patch.autoRestockMode }
      : {}),
    ...(patch.autoRestockMaxValueBrl !== undefined ? { autoRestockMaxValueBrl: Math.max(0, Number(patch.autoRestockMaxValueBrl) || 0) } : {}),
    ...(patch.autoRestockTime !== undefined ? { autoRestockTime: String(patch.autoRestockTime || '20:15').slice(0, 5) } : {}),
  };
  setSetting('catalog_settings', next);
  return next;
}

export function listCategories() {
  const rows = db.prepare('SELECT * FROM catalog_categories ORDER BY sort_order ASC, name ASC').all();
  const counts = db.prepare('SELECT category, COUNT(*) as c FROM products WHERE active = 1 GROUP BY category').all();
  const byName = new Map(counts.map((r) => [r.category, Number(r.c || 0)]));
  return rows.map((r) => ({ ...r, itemsCount: byName.get(r.name) || 0 }));
}

export function createCategory({ name, description = '' }) {
  const clean = String(name || '').trim().slice(0, 60);
  if (!clean) {
    const err = new Error('Nome da categoria é obrigatório.');
    err.statusCode = 400;
    throw err;
  }
  const existing = db.prepare('SELECT * FROM catalog_categories WHERE lower(name) = lower(?)').get(clean);
  if (existing) return existing;
  const id = uid('cat');
  const now = new Date().toISOString();
  const maxOrder = Number(db.prepare('SELECT COALESCE(MAX(sort_order), -1) as m FROM catalog_categories').get()?.m ?? -1) + 1;
  db.prepare('INSERT INTO catalog_categories (id, name, description, sort_order, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    clean,
    String(description || '').trim(),
    maxOrder,
    now
  );
  return db.prepare('SELECT * FROM catalog_categories WHERE id = ?').get(id);
}

export function renameCategory(categoryId, { name, description }) {
  const cur = db.prepare('SELECT * FROM catalog_categories WHERE id = ?').get(categoryId);
  if (!cur) {
    const err = new Error('Categoria não encontrada.');
    err.statusCode = 404;
    throw err;
  }
  const nextName = name !== undefined ? String(name).trim().slice(0, 60) : cur.name;
  if (!nextName) throw Object.assign(new Error('Nome inválido.'), { statusCode: 400 });
  const nextDesc = description !== undefined ? String(description).trim() : cur.description;
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE catalog_categories SET name = ?, description = ? WHERE id = ?').run(nextName, nextDesc, categoryId);
    if (nextName !== cur.name) {
      db.prepare('UPDATE products SET category = ? WHERE category = ?').run(nextName, cur.name);
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }
  return db.prepare('SELECT * FROM catalog_categories WHERE id = ?').get(categoryId);
}

export function deleteCategory(categoryId) {
  const cur = db.prepare('SELECT * FROM catalog_categories WHERE id = ?').get(categoryId);
  if (!cur) return { ok: true };
  const inUse = Number(db.prepare('SELECT COUNT(*) as c FROM products WHERE category = ? AND active = 1').get(cur.name)?.c || 0);
  if (inUse > 0) {
    const err = new Error(`Categoria "${cur.name}" possui ${inUse} item(ns) vinculado(s). Reclassifique-os antes de remover.`);
    err.statusCode = 409;
    throw err;
  }
  db.prepare('DELETE FROM catalog_categories WHERE id = ?').run(categoryId);
  return { ok: true };
}

// ============================================================================
// Composição (Fichas Técnicas / Receitas / Kits) + Custo & Capacidade
// ============================================================================

function hasCycle(parentId, targetComponentId, visited = new Set()) {
  if (parentId === targetComponentId) return true;
  if (visited.has(targetComponentId)) return false;
  visited.add(targetComponentId);
  const children = db.prepare('SELECT component_product_id FROM product_components WHERE parent_product_id = ?').all(targetComponentId);
  for (const ch of children) {
    if (hasCycle(parentId, ch.component_product_id, visited)) return true;
  }
  return false;
}

export function getProductComponents(productId) {
  const rows = db
    .prepare(
      `SELECT pc.*, p.name as component_name, p.unit as component_unit, p.cost as component_cost,
              p.stock as component_stock, p.reserved_stock as component_reserved,
              p.track_stock as component_track_stock, p.item_type as component_type
       FROM product_components pc
       INNER JOIN products p ON p.id = pc.component_product_id
       WHERE pc.parent_product_id = ?
       ORDER BY pc.created_at ASC`
    )
    .all(productId);

  return rows.map((r) => {
    let convertedQty = Number(r.quantity || 0);
    let conversionError = null;
    try {
      convertedQty = convertUnitQuantity(r.quantity, r.unit, r.component_unit);
    } catch (err) {
      conversionError = err.message;
    }
    const effectiveQty = roundQty(convertedQty * (1 + Number(r.waste_pct || 0) / 100));
    const lineCost = roundMoney(effectiveQty * Number(r.component_cost || 0));
    const available = Math.max(0, Number(r.component_stock || 0) - Number(r.component_reserved || 0));
    return {
      ...r,
      converted_qty: convertedQty,
      effective_qty: effectiveQty,
      line_cost: lineCost,
      component_available: roundQty(available),
      conversion_error: conversionError,
    };
  });
}

export function computeCompositeCost(productId, visited = new Set()) {
  if (visited.has(productId)) return 0;
  visited.add(productId);
  const comps = getProductComponents(productId);
  if (comps.length === 0) {
    const p = db.prepare('SELECT cost FROM products WHERE id = ?').get(productId);
    return roundMoney(Number(p?.cost || 0));
  }
  let total = 0;
  for (const c of comps) {
    const compUnitCost = ['composite', 'kit'].includes(c.component_type)
      ? computeCompositeCost(c.component_product_id, new Set(visited))
      : Number(c.component_cost || 0);
    total += Number(c.effective_qty || 0) * compUnitCost;
  }
  return roundMoney(total);
}

export function computeProductionCapacity(productId, visited = new Set()) {
  const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!prod) return null;
  if (visited.has(productId)) return { productId, producibleUnits: 0, bottleneck: null, components: [] };
  visited.add(productId);

  const comps = getProductComponents(productId);
  if (!['composite', 'kit'].includes(prod.item_type) || comps.length === 0) {
    if (!prod.track_stock || prod.stock < 0) {
      return { productId, productName: prod.name, unlimited: true, producibleUnits: null, bottleneck: null, components: [] };
    }
    const avail = Math.max(0, roundQty(Number(prod.stock || 0) - Number(prod.reserved_stock || 0)));
    return { productId, productName: prod.name, unlimited: false, producibleUnits: Math.floor(avail), bottleneck: null, components: [] };
  }

  let minUnits = Infinity;
  let bottleneck = null;
  const details = [];

  for (const c of comps) {
    if (c.conversion_error || c.effective_qty <= 0) {
      minUnits = 0;
      bottleneck = { productId: c.component_product_id, name: c.component_name, reason: c.conversion_error || 'Quantidade inválida' };
      continue;
    }
    let compAvail = c.component_available;
    if (['composite', 'kit'].includes(c.component_type)) {
      const subCap = computeProductionCapacity(c.component_product_id, new Set(visited));
      compAvail = subCap?.unlimited ? Infinity : Number(subCap?.producibleUnits ?? 0);
    } else if (!c.component_track_stock || Number(c.component_stock) < 0) {
      compAvail = Infinity;
    }

    const canMake = compAvail === Infinity ? Infinity : Math.floor(compAvail / c.effective_qty + 1e-9);
    details.push({
      componentId: c.component_product_id,
      componentName: c.component_name,
      requiredPerUnit: c.effective_qty,
      unit: c.component_unit,
      available: compAvail === Infinity ? null : roundQty(compAvail),
      maxUnitsFromComponent: canMake === Infinity ? null : canMake,
    });
    if (canMake < minUnits) {
      minUnits = canMake;
      bottleneck = {
        componentId: c.component_product_id,
        name: c.component_name,
        available: compAvail === Infinity ? null : roundQty(compAvail),
        requiredPerUnit: c.effective_qty,
        unit: c.component_unit,
      };
    }
  }

  return {
    productId,
    productName: prod.name,
    unlimited: minUnits === Infinity,
    producibleUnits: minUnits === Infinity ? null : Math.max(0, minUnits),
    bottleneck: minUnits === Infinity ? null : bottleneck,
    components: details,
  };
}

export function setProductComponents(parentProductId, components = []) {
  const parent = db.prepare('SELECT * FROM products WHERE id = ?').get(parentProductId);
  if (!parent) throw Object.assign(new Error('Produto pai não encontrado.'), { statusCode: 404 });

  const clean = [];
  for (const item of components || []) {
    const cid = String(item.component_product_id || '').trim();
    const qty = Number(item.quantity || 0);
    if (!cid || qty <= 0) continue;
    const comp = db.prepare('SELECT * FROM products WHERE id = ?').get(cid);
    if (!comp) throw Object.assign(new Error(`Componente não encontrado: ${cid}`), { statusCode: 404 });
    if (hasCycle(parentProductId, cid)) {
      throw Object.assign(new Error(`Composição circular detectada envolvendo "${comp.name}".`), { statusCode: 400 });
    }
    const unit = normalizeUnit(item.unit || comp.unit || 'un');
    // Valida compatibilidade de unidade imediatamente!
    convertUnitQuantity(qty, unit, comp.unit || 'un');
    clean.push({
      component_product_id: cid,
      quantity: qty,
      unit,
      waste_pct: Math.max(0, Math.min(100, Number(item.waste_pct || 0))),
      notes: String(item.notes || '').trim(),
    });
  }

  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM product_components WHERE parent_product_id = ?').run(parentProductId);
    const ins = db.prepare(
      'INSERT INTO product_components (id, parent_product_id, component_product_id, quantity, unit, waste_pct, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const c of clean) {
      ins.run(uid('cmp'), parentProductId, c.component_product_id, c.quantity, c.unit, c.waste_pct, c.notes, now);
    }
    if (clean.length > 0) {
      const nextCost = computeCompositeCost(parentProductId);
      const nextType = ['composite', 'kit'].includes(parent.item_type) ? parent.item_type : 'composite';
      db.prepare('UPDATE products SET cost = ?, item_type = ?, updated_at = ? WHERE id = ?').run(nextCost, nextType, now, parentProductId);
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }

  // Recalcula custos de produtos pais caso este produto seja componente de outro
  recalculateParentsCost(parentProductId);
  return getProductDetailed(parentProductId);
}

function recalculateParentsCost(componentProductId, visited = new Set()) {
  if (visited.has(componentProductId)) return;
  visited.add(componentProductId);
  const parents = db.prepare('SELECT parent_product_id FROM product_components WHERE component_product_id = ?').all(componentProductId);
  const now = new Date().toISOString();
  for (const row of parents) {
    const cost = computeCompositeCost(row.parent_product_id);
    db.prepare('UPDATE products SET cost = ?, updated_at = ? WHERE id = ?').run(cost, now, row.parent_product_id);
    recalculateParentsCost(row.parent_product_id, visited);
  }
}

// ============================================================================
// CRUD Completo de Produtos & Serviços
// ============================================================================

export function hydrateProduct(row) {
  if (!row) return null;
  let variants = [];
  try { variants = JSON.parse(row.variants_json || '[]'); } catch {}
  const trackStock = Number(row.track_stock ?? (Number(row.stock) < 0 ? 0 : 1)) === 1;
  const stock = trackStock ? roundQty(Number(row.stock || 0)) : -1;
  const reserved = trackStock ? roundQty(Number(row.reserved_stock || 0)) : 0;
  const available = trackStock ? roundQty(stock - reserved) : null;
  const price = roundMoney(Number(row.price || 0));
  const components = ['composite', 'kit'].includes(row.item_type) ? getProductComponents(row.id) : [];
  const effectiveCost = components.length > 0 ? computeCompositeCost(row.id) : roundMoney(Number(row.cost || 0));
  const marginBrl = roundMoney(price - effectiveCost);
  const marginPct = price > 0 ? Number(((marginBrl / price) * 100).toFixed(1)) : null;
  const capacity = ['composite', 'kit'].includes(row.item_type) && components.length > 0 ? computeProductionCapacity(row.id) : null;
  const suppliers = db
    .prepare(
      `SELECT ps.*, s.name as supplier_name, s.phone as supplier_phone, s.authorized_auto_buy
       FROM product_suppliers ps
       INNER JOIN suppliers s ON s.id = ps.supplier_id
       WHERE ps.product_id = ?
       ORDER BY ps.is_preferred DESC, ps.purchase_price ASC`
    )
    .all(row.id);

  const isLowStock =
    trackStock && !['composite', 'kit'].includes(row.item_type)
      ? available !== null && available <= Number(row.min_stock ?? 5)
      : false;

  return {
    ...row,
    price,
    cost: effectiveCost,
    marginBrl,
    marginPct,
    track_stock: trackStock ? 1 : 0,
    stock,
    reserved_stock: reserved,
    available_stock: available,
    is_low_stock: isLowStock,
    variants,
    components,
    production_capacity: capacity,
    suppliers,
  };
}

export function getProductDetailed(id) {
  const row = db
    .prepare('SELECT p.*, s.name as supplier_name FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?')
    .get(id);
  return hydrateProduct(row);
}

export function listCatalogProducts({ type = null, category = null, search = '', onlyLowStock = false, includeInactive = false } = {}) {
  const clauses = [];
  const params = [];
  if (!includeInactive) clauses.push('p.active = 1');
  if (type && type !== 'all') { clauses.push('p.item_type = ?'); params.push(type); }
  if (category && category !== 'all') { clauses.push('p.category = ?'); params.push(category); }
  if (search && search.trim()) {
    const pat = `%${search.trim().toLowerCase()}%`;
    clauses.push('(lower(p.name) LIKE ? OR lower(p.sku) LIKE ? OR lower(p.barcode) LIKE ? OR lower(p.category) LIKE ? OR lower(p.description) LIKE ?)');
    params.push(pat, pat, pat, pat, pat);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT p.*, s.name as supplier_name
       FROM products p
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       ${where}
       ORDER BY p.created_at DESC`
    )
    .all(...params);
  let hydrated = rows.map(hydrateProduct);
  if (onlyLowStock) hydrated = hydrated.filter((p) => p.is_low_stock);
  return hydrated;
}

export function createCatalogProduct(payload = {}, { actor = 'owner' } = {}) {
  const name = String(payload.name || '').trim();
  if (!name) throw Object.assign(new Error('Nome do item é obrigatório.'), { statusCode: 400 });
  const itemType = ITEM_TYPES.includes(payload.item_type) ? payload.item_type : Number(payload.stock) < 0 ? 'service' : 'physical';
  const category = String(payload.category || 'Geral').trim() || 'Geral';
  createCategory({ name: category });

  const defaultTrack = ['physical', 'raw_material'].includes(itemType) ? 1 : 0;
  const trackStock = payload.track_stock !== undefined ? (payload.track_stock ? 1 : 0) : defaultTrack;
  const stock = trackStock ? Math.max(0, Number(payload.stock ?? 0)) : -1;
  const minStock = trackStock ? Math.max(0, Number(payload.min_stock ?? 5)) : 0;
  const price = Math.max(0, roundMoney(Number(payload.price ?? 0)));
  const cost = Math.max(0, roundMoney(Number(payload.cost ?? 0)));
  const unit = normalizeUnit(payload.unit || (itemType === 'service' ? 'srv' : 'un'));
  const variants = Array.isArray(payload.variants)
    ? payload.variants
        .filter((v) => v && String(v.name || '').trim())
        .map((v) => ({
          id: v.id || uid('var'),
          name: String(v.name).trim(),
          sku: String(v.sku || '').trim(),
          price: roundMoney(Number(v.price ?? price)),
          cost: roundMoney(Number(v.cost ?? cost)),
          stock: trackStock ? Number(v.stock ?? 0) : -1,
          active: v.active !== false,
        }))
    : [];

  const id = uid('prod');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO products (
      id, name, category, price, stock, min_stock, supplier_id, description, pitch, active, created_at,
      item_type, sku, barcode, image_url, cost, unit, track_stock, reserved_stock, lead_time_days,
      availability, variants_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
  ).run(
    id,
    name,
    category,
    price,
    stock,
    minStock,
    payload.supplier_id || null,
    String(payload.description || '').trim(),
    String(payload.pitch || '').trim(),
    now,
    itemType,
    String(payload.sku || '').trim(),
    String(payload.barcode || '').trim(),
    String(payload.image_url || '').trim(),
    cost,
    unit,
    trackStock,
    Math.max(0, Number(payload.lead_time_days ?? 2)),
    ['available', 'out_of_stock', 'paused', 'on_demand'].includes(payload.availability) ? payload.availability : 'available',
    JSON.stringify(variants),
    now
  );

  // Registro inicial de estoque se > 0
  if (trackStock && stock > 0) {
    db.prepare(
      `INSERT INTO stock_movements (
        id, product_id, movement_type, quantity, unit, stock_before, stock_after,
        reserved_before, reserved_after, unit_cost, total_cost, reference_type,
        reference_id, notes, actor, created_at
      ) VALUES (?, ?, 'in', ?, ?, 0, ?, 0, 0, ?, ?, 'manual', ?, 'Saldo inicial no cadastro', ?, ?)`
    ).run(uid('smv'), id, stock, unit, stock, cost, roundMoney(stock * cost), id, actor, now);
  }

  // Vincula fornecedor inicial se informado
  if (payload.supplier_id && db.prepare('SELECT id FROM suppliers WHERE id = ?').get(payload.supplier_id)) {
    upsertProductSupplier({
      product_id: id,
      supplier_id: payload.supplier_id,
      purchase_price: cost,
      lead_time_days: Number(payload.lead_time_days ?? 2),
      is_preferred: true,
    });
  }

  // Composição inicial (se composite/kit)
  if (Array.isArray(payload.components) && payload.components.length > 0) {
    setProductComponents(id, payload.components);
  }

  return getProductDetailed(id);
}

export function updateCatalogProduct(id, patch = {}) {
  const cur = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!cur) throw Object.assign(new Error('Item não encontrado no catálogo.'), { statusCode: 404 });

  const nextName = patch.name !== undefined ? String(patch.name).trim() || cur.name : cur.name;
  const nextType = patch.item_type !== undefined && ITEM_TYPES.includes(patch.item_type) ? patch.item_type : cur.item_type;
  const nextCat = patch.category !== undefined ? String(patch.category).trim() || cur.category : cur.category;
  createCategory({ name: nextCat });

  const nextTrack = patch.track_stock !== undefined ? (patch.track_stock ? 1 : 0) : Number(cur.track_stock);
  const nextPrice = patch.price !== undefined ? Math.max(0, roundMoney(Number(patch.price))) : Number(cur.price);
  const nextCost = patch.cost !== undefined ? Math.max(0, roundMoney(Number(patch.cost))) : Number(cur.cost);
  const nextMinStock = patch.min_stock !== undefined ? Math.max(0, Number(patch.min_stock)) : Number(cur.min_stock);
  const nextUnit = patch.unit !== undefined ? normalizeUnit(patch.unit) : cur.unit;
  const nextStock = nextTrack ? (patch.stock !== undefined ? roundQty(Number(patch.stock)) : Number(cur.stock < 0 ? 0 : cur.stock)) : -1;
  const nextVariants =
    patch.variants !== undefined
      ? JSON.stringify(
          (Array.isArray(patch.variants) ? patch.variants : [])
            .filter((v) => v && String(v.name || '').trim())
            .map((v) => ({
              id: v.id || uid('var'),
              name: String(v.name).trim(),
              sku: String(v.sku || '').trim(),
              price: roundMoney(Number(v.price ?? nextPrice)),
              cost: roundMoney(Number(v.cost ?? nextCost)),
              stock: nextTrack ? Number(v.stock ?? 0) : -1,
              active: v.active !== false,
            }))
        )
      : cur.variants_json;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE products
     SET name = ?, category = ?, price = ?, stock = ?, min_stock = ?, supplier_id = ?, description = ?, pitch = ?,
         item_type = ?, sku = ?, barcode = ?, image_url = ?, cost = ?, unit = ?, track_stock = ?,
         lead_time_days = ?, availability = ?, variants_json = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextName,
    nextCat,
    nextPrice,
    nextStock,
    nextMinStock,
    patch.supplier_id !== undefined ? patch.supplier_id || null : cur.supplier_id,
    patch.description !== undefined ? String(patch.description).trim() : cur.description,
    patch.pitch !== undefined ? String(patch.pitch).trim() : cur.pitch,
    nextType,
    patch.sku !== undefined ? String(patch.sku).trim() : cur.sku,
    patch.barcode !== undefined ? String(patch.barcode).trim() : cur.barcode,
    patch.image_url !== undefined ? String(patch.image_url).trim() : cur.image_url,
    nextCost,
    nextUnit,
    nextTrack,
    patch.lead_time_days !== undefined ? Math.max(0, Number(patch.lead_time_days)) : Number(cur.lead_time_days || 2),
    patch.availability !== undefined && ['available', 'out_of_stock', 'paused', 'on_demand'].includes(patch.availability)
      ? patch.availability
      : cur.availability,
    nextVariants,
    now,
    id
  );

  if (Array.isArray(patch.components)) {
    setProductComponents(id, patch.components);
  } else if (patch.cost !== undefined) {
    recalculateParentsCost(id);
  }

  return getProductDetailed(id);
}

// ============================================================================
// Estoque Automatizado (Entradas, Saídas, Reservas, Consumo, Perdas, Devoluções)
// ============================================================================

export function recordStockMovement({
  product_id,
  variant_id = null,
  movement_type,
  quantity,
  unit = null,
  unit_cost = null,
  reference_type = 'manual',
  reference_id = null,
  dedupe_key = null,
  notes = '',
  actor = 'owner',
  skipTransaction = false,
} = {}) {
  const validTypes = ['in', 'out', 'reserve', 'release', 'consume', 'adjust', 'loss', 'return'];
  if (!validTypes.includes(movement_type)) {
    throw Object.assign(new Error(`Tipo de movimentação inválido: ${movement_type}`), { statusCode: 400 });
  }

  // Idempotência: protege contra baixas/entradas duplicadas
  if (dedupe_key) {
    const dup = db.prepare('SELECT * FROM stock_movements WHERE dedupe_key = ?').get(dedupe_key);
    if (dup) return { ok: true, deduplicated: true, movement: dup };
  }

  const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(product_id);
  if (!prod) throw Object.assign(new Error('Produto não encontrado.'), { statusCode: 404 });
  if (!prod.track_stock || Number(prod.stock) < 0) {
    return { ok: true, skipped: true, reason: 'Item sem controle de estoque (serviço/digital).' };
  }

  const rawQty = Number(quantity || 0);
  if (movement_type !== 'adjust' && rawQty <= 0) {
    throw Object.assign(new Error('Quantidade deve ser maior que zero.'), { statusCode: 400 });
  }

  const prodUnit = normalizeUnit(prod.unit || 'un');
  const qtyInProdUnit = unit ? convertUnitQuantity(rawQty, unit, prodUnit) : roundQty(rawQty);
  const settings = getCatalogSettings();

  const stockBefore = roundQty(Number(prod.stock || 0));
  const reservedBefore = roundQty(Number(prod.reserved_stock || 0));
  let stockAfter = stockBefore;
  let reservedAfter = reservedBefore;

  if (movement_type === 'in' || movement_type === 'return') {
    stockAfter = roundQty(stockBefore + qtyInProdUnit);
  } else if (movement_type === 'out' || movement_type === 'consume' || movement_type === 'loss') {
    stockAfter = roundQty(stockBefore - qtyInProdUnit);
    if (!settings.allowNegativeStock && stockAfter < 0) {
      throw Object.assign(
        new Error(`Estoque insuficiente para "${prod.name}": disponível ${roundQty(stockBefore - reservedBefore)} ${prodUnit}, solicitado ${qtyInProdUnit} ${prodUnit}.`),
        { statusCode: 409 }
      );
    }
  } else if (movement_type === 'reserve') {
    const available = roundQty(stockBefore - reservedBefore);
    if (!settings.allowNegativeStock && available < qtyInProdUnit) {
      throw Object.assign(
        new Error(`Estoque disponível insuficiente para reservar "${prod.name}": livre ${available} ${prodUnit}, solicitado ${qtyInProdUnit} ${prodUnit}.`),
        { statusCode: 409 }
      );
    }
    reservedAfter = roundQty(reservedBefore + qtyInProdUnit);
  } else if (movement_type === 'release') {
    reservedAfter = Math.max(0, roundQty(reservedBefore - qtyInProdUnit));
  } else if (movement_type === 'adjust') {
    // Em 'adjust', quantity representa o novo saldo absoluto desejado
    if (!settings.allowNegativeStock && qtyInProdUnit < 0) {
      throw Object.assign(new Error('Política de estoque negativo desativada.'), { statusCode: 409 });
    }
    stockAfter = roundQty(qtyInProdUnit);
  }

  const effectiveUnitCost = unit_cost !== null && unit_cost !== undefined ? roundMoney(Number(unit_cost)) : roundMoney(Number(prod.cost || 0));
  const deltaQty = movement_type === 'adjust' ? Math.abs(stockAfter - stockBefore) : qtyInProdUnit;
  const totalCost = roundMoney(deltaQty * effectiveUnitCost);
  const now = new Date().toISOString();
  const movId = uid('smv');

  const execBody = () => {
    db.prepare('UPDATE products SET stock = ?, reserved_stock = ?, updated_at = ? WHERE id = ?').run(
      stockAfter,
      reservedAfter,
      now,
      prod.id
    );
    db.prepare(
      `INSERT INTO stock_movements (
        id, product_id, variant_id, movement_type, quantity, unit, stock_before, stock_after,
        reserved_before, reserved_after, unit_cost, total_cost, reference_type, reference_id,
        dedupe_key, notes, actor, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      movId,
      prod.id,
      variant_id || null,
      movement_type,
      deltaQty,
      prodUnit,
      stockBefore,
      stockAfter,
      reservedBefore,
      reservedAfter,
      effectiveUnitCost,
      totalCost,
      reference_type,
      reference_id || null,
      dedupe_key || null,
      String(notes || '').trim(),
      actor,
      now
    );
  };

  if (skipTransaction) {
    execBody();
  } else {
    db.exec('BEGIN');
    try {
      execBody();
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }

  return {
    ok: true,
    movement: db.prepare('SELECT * FROM stock_movements WHERE id = ?').get(movId),
    stockAfter,
    reservedAfter,
    availableAfter: roundQty(stockAfter - reservedAfter),
  };
}

export function listStockMovements({ productId = null, type = null, limit = 80 } = {}) {
  const clauses = [];
  const params = [];
  if (productId) { clauses.push('m.product_id = ?'); params.push(productId); }
  if (type && type !== 'all') { clauses.push('m.movement_type = ?'); params.push(type); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT m.*, p.name as product_name, p.sku as product_sku
       FROM stock_movements m
       INNER JOIN products p ON p.id = m.product_id
       ${where}
       ORDER BY m.created_at DESC
       LIMIT ?`
    )
    .all(...params, Math.max(1, Math.min(300, Number(limit) || 80)));
}

// Resolve a árvore plana de itens que precisam ser reservados/consumidos para um produto
export function expandConsumptionTree(productId, multiplier = 1, visited = new Set()) {
  if (visited.has(productId)) return [];
  visited.add(productId);
  const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
  if (!prod) return [];

  const comps = getProductComponents(productId);
  if (['composite', 'kit'].includes(prod.item_type) && comps.length > 0) {
    const out = [];
    for (const c of comps) {
      const needed = roundQty(Number(c.effective_qty || 0) * multiplier);
      if (['composite', 'kit'].includes(c.component_type)) {
        out.push(...expandConsumptionTree(c.component_product_id, needed, new Set(visited)));
      } else {
        out.push({
          product_id: c.component_product_id,
          name: c.component_name,
          quantity: needed,
          unit: c.component_unit,
          unit_cost: Number(c.component_cost || 0),
          from_composition: true,
        });
      }
    }
    return out;
  }

  if (!prod.track_stock || Number(prod.stock) < 0) return [];
  return [
    {
      product_id: prod.id,
      name: prod.name,
      quantity: roundQty(multiplier),
      unit: prod.unit || 'un',
      unit_cost: Number(prod.cost || 0),
      from_composition: false,
    },
  ];
}

// Agrupa itens duplicados na árvore de consumo
function aggregateConsumptionItems(items) {
  const map = new Map();
  for (const it of items) {
    const cur = map.get(it.product_id);
    if (cur) {
      cur.quantity = roundQty(cur.quantity + it.quantity);
    } else {
      map.set(it.product_id, { ...it });
    }
  }
  return Array.from(map.values());
}

/**
 * Ciclo de vida completo de estoque para pedidos:
 * - 'created': cria snapshot de composição/custo + aplica reserva (se configurado) ou baixa imediata.
 * - 'confirmed': converte reserva em baixa definitiva (ou executa baixa se ainda não feita), idempotente.
 * - 'canceled': libera reserva se 'reserved', ou devolve estoque/insumos se 'deducted', idempotente.
 */
export function applyOrderStockLifecycle(order, event, { actor = 'system', skipTransaction = false } = {}) {
  if (!order?.id || !order.product_id) return { ok: true, skipped: true };
  const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(order.product_id);
  if (!prod) return { ok: true, skipped: true };

  const settings = getCatalogSettings();
  const qty = Math.max(1, Number(order.quantity || 1));
  const curState = order.stock_state || 'none';
  const now = new Date().toISOString();

  // Snapshot imutável de composição e custo no momento da venda
  const ensureSnapshot = () => {
    const existingSnap = db.prepare('SELECT * FROM order_item_snapshots WHERE order_id = ?').get(order.id);
    if (existingSnap) return existingSnap;
    const tree = aggregateConsumptionItems(expandConsumptionTree(prod.id, qty));
    const unitCost = ['composite', 'kit'].includes(prod.item_type) ? computeCompositeCost(prod.id) : roundMoney(Number(prod.cost || 0));
    const totalCost = roundMoney(unitCost * qty);
    const snapId = uid('osnp');
    db.prepare(
      `INSERT INTO order_item_snapshots (
        id, order_id, product_id, variant_id, item_name, item_type, quantity, unit,
        unit_price, unit_cost, total_cost, composition_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      snapId,
      order.id,
      prod.id,
      order.variant_id || null,
      order.item_name || prod.name,
      prod.item_type || 'physical',
      qty,
      prod.unit || 'un',
      roundMoney(Number(order.total_amount || 0) / qty),
      unitCost,
      totalCost,
      JSON.stringify(tree),
      now
    );
    db.prepare('UPDATE orders SET unit_cost = ?, total_cost = ? WHERE id = ?').run(unitCost, totalCost, order.id);
    return db.prepare('SELECT * FROM order_item_snapshots WHERE id = ?').get(snapId);
  };

  const runOps = () => {
    const snap = ensureSnapshot();
    const tree = JSON.parse(snap.composition_json || '[]');
    if (tree.length === 0) {
      return { ok: true, stockState: 'none', lowStockAlerts: [], unitCost: snap.unit_cost, totalCost: snap.total_cost };
    }

    let nextState = curState;
    const lowStockAlerts = [];
    // Pedido cancelado e reaberto precisa de movimentos novos: as chaves de dedupe ganham
    // o ciclo (quantos movimentos de cancelamento o pedido já teve). No 1º ciclo a chave é a de sempre.
    const cancelMoves = db
      .prepare("SELECT COUNT(*) AS c FROM stock_movements WHERE dedupe_key LIKE 'ord_cancel_%' AND dedupe_key LIKE ?")
      .get(`%:${order.id}:%`).c;
    const key = (base) => (cancelMoves ? `${base}:c${cancelMoves}` : base);

    if (event === 'created') {
      if (curState === 'reserved' || curState === 'deducted') {
        return { ok: true, deduplicated: true, stockState: curState, lowStockAlerts: [] };
      }
      const mode = settings.reserveOnPendingOrder ? 'reserve' : 'deduct';
      for (const item of tree) {
        const movType = mode === 'reserve' ? 'reserve' : item.from_composition ? 'consume' : 'out';
        const r = recordStockMovement({
          product_id: item.product_id,
          movement_type: movType,
          quantity: item.quantity,
          unit: item.unit,
          unit_cost: item.unit_cost,
          reference_type: item.from_composition ? 'composition' : 'order',
          reference_id: order.id,
          dedupe_key: key(`ord_${mode}:${order.id}:${item.product_id}`),
          notes:
            mode === 'reserve'
              ? `Reserva pedido #${order.id} (${order.customer_name})`
              : `Baixa pedido #${order.id} (${order.customer_name})`,
          actor,
          skipTransaction: true,
        });
        const pRow = db.prepare('SELECT id, name, stock, reserved_stock, min_stock, supplier_id FROM products WHERE id = ?').get(item.product_id);
        if (pRow && roundQty(pRow.stock - pRow.reserved_stock) <= Number(pRow.min_stock ?? 5)) {
          lowStockAlerts.push({
            productId: pRow.id,
            name: pRow.name,
            stock: roundQty(pRow.stock - pRow.reserved_stock),
            minStock: Number(pRow.min_stock ?? 5),
            supplierId: pRow.supplier_id,
          });
        }
        void r;
      }
      nextState = mode === 'reserve' ? 'reserved' : 'deducted';
    } else if (event === 'confirmed') {
      if (curState === 'deducted') {
        return { ok: true, deduplicated: true, stockState: 'deducted', lowStockAlerts: [] };
      }
      for (const item of tree) {
        if (curState === 'reserved') {
          recordStockMovement({
            product_id: item.product_id,
            movement_type: 'release',
            quantity: item.quantity,
            unit: item.unit,
            reference_type: 'order',
            reference_id: order.id,
            dedupe_key: key(`ord_rel_confirm:${order.id}:${item.product_id}`),
            notes: `Liberação de reserva na execução do pedido #${order.id}`,
            actor,
            skipTransaction: true,
          });
        }
        recordStockMovement({
          product_id: item.product_id,
          movement_type: item.from_composition ? 'consume' : 'out',
          quantity: item.quantity,
          unit: item.unit,
          unit_cost: item.unit_cost,
          reference_type: item.from_composition ? 'composition' : 'order',
          reference_id: order.id,
          dedupe_key: key(`ord_deduct:${order.id}:${item.product_id}`),
          notes: `Consumo confirmado pedido #${order.id} (${order.customer_name})`,
          actor,
          skipTransaction: true,
        });
      }
      nextState = 'deducted';
    } else if (event === 'canceled') {
      if (curState === 'released' || curState === 'returned' || curState === 'none') {
        return { ok: true, deduplicated: true, stockState: curState, stockRestored: false, lowStockAlerts: [] };
      }
      for (const item of tree) {
        if (curState === 'reserved') {
          recordStockMovement({
            product_id: item.product_id,
            movement_type: 'release',
            quantity: item.quantity,
            unit: item.unit,
            reference_type: 'order',
            reference_id: order.id,
            dedupe_key: key(`ord_cancel_rel:${order.id}:${item.product_id}`),
            notes: `Reserva liberada por cancelamento do pedido #${order.id}`,
            actor,
            skipTransaction: true,
          });
        } else if (curState === 'deducted') {
          recordStockMovement({
            product_id: item.product_id,
            movement_type: 'return',
            quantity: item.quantity,
            unit: item.unit,
            unit_cost: item.unit_cost,
            reference_type: 'order',
            reference_id: order.id,
            dedupe_key: key(`ord_cancel_ret:${order.id}:${item.product_id}`),
            notes: `Devolução de estoque por cancelamento do pedido #${order.id}`,
            actor,
            skipTransaction: true,
          });
        }
      }
      nextState = curState === 'reserved' ? 'released' : 'returned';
    }

    db.prepare('UPDATE orders SET stock_state = ? WHERE id = ?').run(nextState, order.id);
    return {
      ok: true,
      stockState: nextState,
      stockRestored: nextState === 'released' || nextState === 'returned',
      lowStockAlerts,
      unitCost: snap.unit_cost,
      totalCost: snap.total_cost,
    };
  };

  if (skipTransaction) {
    return runOps();
  }
  db.exec('BEGIN');
  try {
    const out = runOps();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }
}

// ============================================================================
// Fornecedores Unificados (tabela suppliers) & Múltiplos Fornecedores por Item
// ============================================================================

export function listSuppliersDetailed() {
  const sups = db.prepare('SELECT * FROM suppliers ORDER BY created_at DESC').all();
  const links = db
    .prepare(
      `SELECT ps.*, p.name as product_name, p.unit as product_unit, p.stock as product_stock, p.min_stock as product_min_stock
       FROM product_suppliers ps
       INNER JOIN products p ON p.id = ps.product_id`
    )
    .all();
  const bySup = new Map();
  for (const l of links) {
    const arr = bySup.get(l.supplier_id) || [];
    arr.push(l);
    bySup.set(l.supplier_id, arr);
  }
  const poCounts = db
    .prepare("SELECT supplier_id, COUNT(*) as total, SUM(CASE WHEN status IN ('draft','approved','sent') THEN 1 ELSE 0 END) as open_count, COALESCE(SUM(total_amount),0) as volume FROM purchase_orders WHERE status != 'canceled' GROUP BY supplier_id")
    .all();
  const poBySup = new Map(poCounts.map((r) => [r.supplier_id, r]));

  return sups.map((s) => {
    const items = bySup.get(s.id) || [];
    const po = poBySup.get(s.id) || { total: 0, open_count: 0, volume: 0 };
    return {
      ...s,
      authorized_auto_buy: Number(s.authorized_auto_buy || 0) === 1,
      products: items,
      productsCount: items.length,
      purchaseOrdersCount: Number(po.total || 0),
      openPurchaseOrders: Number(po.open_count || 0),
      totalPurchasedBrl: roundMoney(Number(po.volume || 0)),
    };
  });
}

export function createOrUpdateSupplier(payload = {}, supplierId = null) {
  const name = String(payload.name || '').trim();
  const phone = String(payload.phone || '').replace(/\D/g, '') || String(payload.phone || '').trim();
  if (!supplierId && (!name || !phone)) {
    throw Object.assign(new Error('Nome e WhatsApp/telefone do fornecedor são obrigatórios.'), { statusCode: 400 });
  }
  const now = new Date().toISOString();
  if (!supplierId) {
    const id = uid('sup');
    db.prepare(
      `INSERT INTO suppliers (
        id, name, phone, category, notes, created_at, email, contact_name, payment_terms,
        default_lead_time_days, min_order_value, authorized_auto_buy, availability_note, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      name,
      phone,
      String(payload.category || 'Insumos').trim(),
      String(payload.notes || '').trim(),
      now,
      String(payload.email || '').trim(),
      String(payload.contact_name || '').trim(),
      String(payload.payment_terms || '').trim(),
      Math.max(0, Number(payload.default_lead_time_days ?? 2)),
      Math.max(0, roundMoney(Number(payload.min_order_value ?? 0))),
      payload.authorized_auto_buy ? 1 : 0,
      String(payload.availability_note || '').trim(),
      now
    );
    return listSuppliersDetailed().find((s) => s.id === id);
  }

  const cur = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId);
  if (!cur) throw Object.assign(new Error('Fornecedor não encontrado.'), { statusCode: 404 });
  db.prepare(
    `UPDATE suppliers
     SET name = ?, phone = ?, category = ?, notes = ?, email = ?, contact_name = ?,
         payment_terms = ?, default_lead_time_days = ?, min_order_value = ?,
         authorized_auto_buy = ?, availability_note = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    payload.name !== undefined ? String(payload.name).trim() || cur.name : cur.name,
    payload.phone !== undefined ? String(payload.phone).replace(/\D/g, '') || cur.phone : cur.phone,
    payload.category !== undefined ? String(payload.category).trim() : cur.category,
    payload.notes !== undefined ? String(payload.notes).trim() : cur.notes,
    payload.email !== undefined ? String(payload.email).trim() : cur.email,
    payload.contact_name !== undefined ? String(payload.contact_name).trim() : cur.contact_name,
    payload.payment_terms !== undefined ? String(payload.payment_terms).trim() : cur.payment_terms,
    payload.default_lead_time_days !== undefined ? Math.max(0, Number(payload.default_lead_time_days)) : cur.default_lead_time_days,
    payload.min_order_value !== undefined ? Math.max(0, roundMoney(Number(payload.min_order_value))) : cur.min_order_value,
    payload.authorized_auto_buy !== undefined ? (payload.authorized_auto_buy ? 1 : 0) : cur.authorized_auto_buy,
    payload.availability_note !== undefined ? String(payload.availability_note).trim() : cur.availability_note,
    now,
    supplierId
  );
  return listSuppliersDetailed().find((s) => s.id === supplierId);
}

export function upsertProductSupplier({
  product_id,
  supplier_id,
  purchase_price = 0,
  min_order_qty = 1,
  lead_time_days = 2,
  commercial_terms = '',
  availability_status = 'available',
  is_preferred = false,
}) {
  if (!product_id || !supplier_id) {
    throw Object.assign(new Error('Produto e fornecedor são obrigatórios.'), { statusCode: 400 });
  }
  const now = new Date().toISOString();
  if (is_preferred) {
    db.prepare('UPDATE product_suppliers SET is_preferred = 0 WHERE product_id = ?').run(product_id);
    db.prepare('UPDATE products SET supplier_id = ? WHERE id = ?').run(supplier_id, product_id);
  }
  const existing = db.prepare('SELECT id FROM product_suppliers WHERE product_id = ? AND supplier_id = ?').get(product_id, supplier_id);
  if (existing) {
    db.prepare(
      `UPDATE product_suppliers
       SET purchase_price = ?, min_order_qty = ?, lead_time_days = ?, commercial_terms = ?,
           availability_status = ?, is_preferred = ?, last_quoted_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      Math.max(0, roundMoney(Number(purchase_price))),
      Math.max(0.01, Number(min_order_qty || 1)),
      Math.max(0, Number(lead_time_days ?? 2)),
      String(commercial_terms || '').trim(),
      ['available', 'limited', 'unavailable'].includes(availability_status) ? availability_status : 'available',
      is_preferred ? 1 : 0,
      now,
      now,
      existing.id
    );
  } else {
    db.prepare(
      `INSERT INTO product_suppliers (
        id, product_id, supplier_id, purchase_price, min_order_qty, lead_time_days,
        commercial_terms, availability_status, is_preferred, last_quoted_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      uid('ps'),
      product_id,
      supplier_id,
      Math.max(0, roundMoney(Number(purchase_price))),
      Math.max(0.01, Number(min_order_qty || 1)),
      Math.max(0, Number(lead_time_days ?? 2)),
      String(commercial_terms || '').trim(),
      ['available', 'limited', 'unavailable'].includes(availability_status) ? availability_status : 'available',
      is_preferred ? 1 : 0,
      now,
      now
    );
  }
  return getProductDetailed(product_id);
}

export function removeProductSupplier(productId, supplierId) {
  db.prepare('DELETE FROM product_suppliers WHERE product_id = ? AND supplier_id = ?').run(productId, supplierId);
  return getProductDetailed(productId);
}

// ============================================================================
// Reposição Inteligente & Pedidos de Compra Agrupados por Fornecedor
// ============================================================================

export function computeRestockSuggestions({ lookbackDays = 14 } = {}) {
  const days = Math.max(1, Math.min(90, Number(lookbackDays) || 14));
  const sinceIso = new Date(Date.now() - days * 86400 * 1000).toISOString();

  const products = db
    .prepare("SELECT * FROM products WHERE active = 1 AND track_stock = 1 AND stock >= 0 AND item_type NOT IN ('service','digital','composite','kit')")
    .all();

  const consumptionRows = db
    .prepare(
      `SELECT product_id, COALESCE(SUM(quantity), 0) as qty, COUNT(DISTINCT substr(created_at, 1, 10)) as active_days
       FROM stock_movements
       WHERE movement_type IN ('out','consume','loss') AND created_at >= ?
       GROUP BY product_id`
    )
    .all(sinceIso);
  const consMap = new Map(consumptionRows.map((r) => [r.product_id, { qty: Number(r.qty || 0), activeDays: Number(r.active_days || 0) }]));

  const incomingRows = db
    .prepare(
      `SELECT poi.product_id, COALESCE(SUM(poi.quantity - poi.received_qty), 0) as qty
       FROM purchase_order_items poi
       INNER JOIN purchase_orders po ON po.id = poi.purchase_order_id
       WHERE po.status IN ('draft','approved','sent')
       GROUP BY poi.product_id`
    )
    .all();
  const incomingMap = new Map(incomingRows.map((r) => [r.product_id, Number(r.qty || 0)]));

  const suggestions = [];
  for (const p of products) {
    const stock = roundQty(Number(p.stock || 0));
    const reserved = roundQty(Number(p.reserved_stock || 0));
    const available = roundQty(stock - reserved);
    const minStock = roundQty(Number(p.min_stock ?? 5));
    const incoming = roundQty(incomingMap.get(p.id) || 0);
    const projectedPosition = roundQty(available + incoming);

    const cons = consMap.get(p.id) || { qty: 0, activeDays: 0 };
    const hasConsumptionHistory = cons.qty > 0;
    const avgDailyConsumption = hasConsumptionHistory ? roundQty(cons.qty / days) : null;

    // Fornecedores disponíveis para este item (preferido -> menor preço -> fornecedor legado)
    const supLinks = db
      .prepare(
        `SELECT ps.*, s.name as supplier_name, s.phone as supplier_phone, s.authorized_auto_buy
         FROM product_suppliers ps
         INNER JOIN suppliers s ON s.id = ps.supplier_id
         WHERE ps.product_id = ? AND ps.availability_status != 'unavailable'
         ORDER BY ps.is_preferred DESC, ps.purchase_price ASC`
      )
      .all(p.id);

    let chosenSup = supLinks[0] || null;
    if (!chosenSup && p.supplier_id) {
      const s = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(p.supplier_id);
      if (s) {
        chosenSup = {
          supplier_id: s.id,
          supplier_name: s.name,
          supplier_phone: s.phone,
          purchase_price: Number(p.cost || 0),
          min_order_qty: 1,
          lead_time_days: Number(p.lead_time_days || s.default_lead_time_days || 2),
          authorized_auto_buy: s.authorized_auto_buy,
        };
      }
    }

    const leadTime = Number(chosenSup?.lead_time_days ?? p.lead_time_days ?? 2);
    const daysOfCover =
      avgDailyConsumption && avgDailyConsumption > 0 ? Number((Math.max(0, available) / avgDailyConsumption).toFixed(1)) : null;

    // Demanda durante o prazo de entrega + margem de segurança (estoque mínimo)
    const demandDuringLead = avgDailyConsumption ? roundQty(avgDailyConsumption * leadTime) : 0;
    const targetLevel = Math.max(minStock * 2, roundQty(minStock + demandDuringLead + (avgDailyConsumption ? avgDailyConsumption * 3 : 0)));
    const needsReorder =
      projectedPosition <= minStock ||
      (daysOfCover !== null && daysOfCover <= leadTime + 1);

    if (!needsReorder) continue;

    let suggestedQty = Math.max(1, Math.ceil(targetLevel - projectedPosition));
    const minOrderQty = Number(chosenSup?.min_order_qty || 1);
    if (suggestedQty < minOrderQty) suggestedQty = minOrderQty;

    const unitCost = roundMoney(Number(chosenSup?.purchase_price || p.cost || 0));
    const estimatedTotalBrl = roundMoney(suggestedQty * unitCost);
    const urgency =
      available <= 0 || (daysOfCover !== null && daysOfCover <= leadTime)
        ? 'critical'
        : available <= minStock
          ? 'high'
          : 'medium';

    const reasons = [];
    if (available <= 0) reasons.push('Estoque disponível zerado');
    else if (available <= minStock) reasons.push(`Disponível (${available} ${p.unit}) ≤ mínimo (${minStock} ${p.unit})`);
    if (reserved > 0) reasons.push(`${reserved} ${p.unit} reservado(s) em pedidos pendentes`);
    if (daysOfCover !== null) reasons.push(`Cobertura estimada: ${daysOfCover} dia(s) para prazo de entrega de ${leadTime} dia(s)`);
    if (incoming > 0) reasons.push(`${incoming} ${p.unit} já em pedido de compra aberto`);
    if (!hasConsumptionHistory) reasons.push('Baseado no estoque mínimo (sem histórico recente de consumo)');

    suggestions.push({
      productId: p.id,
      productName: p.name,
      sku: p.sku || '',
      itemType: p.item_type,
      unit: p.unit || 'un',
      stock,
      reserved,
      available,
      minStock,
      incoming,
      consumptionWindowQty: cons.qty,
      avgDailyConsumption,
      daysOfCover,
      leadTimeDays: leadTime,
      suggestedQty,
      unitCost,
      estimatedTotalBrl,
      urgency,
      reason: reasons.join(' · '),
      supplierId: chosenSup?.supplier_id || null,
      supplierName: chosenSup?.supplier_name || 'Sem fornecedor vinculado',
      supplierPhone: chosenSup?.supplier_phone || '',
      supplierAuthorizedAutoBuy: Boolean(chosenSup?.authorized_auto_buy),
    });
  }

  // Ordena por urgência -> menor cobertura -> maior déficit
  const rank = { critical: 0, high: 1, medium: 2 };
  suggestions.sort((a, b) => rank[a.urgency] - rank[b.urgency] || (a.daysOfCover ?? 999) - (b.daysOfCover ?? 999));

  // Agrupa por fornecedor
  const grouped = new Map();
  for (const s of suggestions) {
    const key = s.supplierId || '__sem_fornecedor__';
    if (!grouped.has(key)) {
      grouped.set(key, {
        supplierId: s.supplierId,
        supplierName: s.supplierName,
        supplierPhone: s.supplierPhone,
        authorizedAutoBuy: s.supplierAuthorizedAutoBuy,
        items: [],
        estimatedTotalBrl: 0,
      });
    }
    const g = grouped.get(key);
    g.items.push(s);
    g.estimatedTotalBrl = roundMoney(g.estimatedTotalBrl + s.estimatedTotalBrl);
  }

  return {
    asOf: new Date().toISOString(),
    lookbackDays: days,
    totalItemsToRestock: suggestions.length,
    totalEstimatedBrl: roundMoney(suggestions.reduce((acc, s) => acc + s.estimatedTotalBrl, 0)),
    suggestions,
    bySupplier: Array.from(grouped.values()),
  };
}

export function listPurchaseOrders({ status = null } = {}) {
  const where = status && status !== 'all' ? 'WHERE po.status = ?' : '';
  const params = status && status !== 'all' ? [status] : [];
  const orders = db
    .prepare(
      `SELECT po.*, s.name as supplier_name, s.phone as supplier_phone
       FROM purchase_orders po
       LEFT JOIN suppliers s ON s.id = po.supplier_id
       ${where}
       ORDER BY po.created_at DESC`
    )
    .all(...params);
  const items = db
    .prepare(
      `SELECT poi.*, p.name as product_name, p.sku as product_sku
       FROM purchase_order_items poi
       LEFT JOIN products p ON p.id = poi.product_id`
    )
    .all();
  const byPo = new Map();
  for (const it of items) {
    const arr = byPo.get(it.purchase_order_id) || [];
    arr.push(it);
    byPo.set(it.purchase_order_id, arr);
  }
  return orders.map((o) => ({ ...o, items: byPo.get(o.id) || [] }));
}

export function createPurchaseOrder({ supplier_id, items = [], notes = '', auto_generated = false, actor = 'owner' } = {}) {
  const sup = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplier_id);
  if (!sup) throw Object.assign(new Error('Fornecedor não encontrado.'), { statusCode: 404 });
  if (!Array.isArray(items) || items.length === 0) {
    throw Object.assign(new Error('Inclua pelo menos um item no pedido de compra.'), { statusCode: 400 });
  }

  const poId = uid('po');
  const now = new Date().toISOString();
  let totalAmount = 0;

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO purchase_orders (id, supplier_id, status, total_amount, notes, auto_generated, created_by, created_at, updated_at)
       VALUES (?, ?, 'draft', 0, ?, ?, ?, ?, ?)`
    ).run(poId, sup.id, String(notes || '').trim(), auto_generated ? 1 : 0, actor, now, now);

    const insItem = db.prepare(
      'INSERT INTO purchase_order_items (id, purchase_order_id, product_id, quantity, received_qty, unit, unit_cost, total_cost) VALUES (?, ?, ?, ?, 0, ?, ?, ?)'
    );
    for (const raw of items) {
      const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(raw.product_id);
      if (!prod) continue;
      const qty = Math.max(0.01, roundQty(Number(raw.quantity || 1)));
      const unitCost = roundMoney(Number(raw.unit_cost ?? prod.cost ?? 0));
      const lineTotal = roundMoney(qty * unitCost);
      totalAmount = roundMoney(totalAmount + lineTotal);
      insItem.run(uid('poi'), poId, prod.id, qty, normalizeUnit(raw.unit || prod.unit || 'un'), unitCost, lineTotal);
    }
    db.prepare('UPDATE purchase_orders SET total_amount = ? WHERE id = ?').run(totalAmount, poId);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }

  return listPurchaseOrders().find((o) => o.id === poId);
}

export async function sendPurchaseOrderToSupplier(poId) {
  const po = listPurchaseOrders().find((o) => o.id === poId);
  if (!po) throw Object.assign(new Error('Pedido de compra não encontrado.'), { statusCode: 404 });
  if (po.status === 'canceled' || po.status === 'received') {
    throw Object.assign(new Error(`Pedido de compra #${po.id} já está ${po.status}.`), { statusCode: 409 });
  }
  const lines = po.items.map(
    (it) => `- ${it.product_name}: ${it.quantity} ${it.unit}${it.unit_cost > 0 ? ` (ref. R$ ${it.unit_cost.toFixed(2)})` : ''}`
  );
  const msg = [
    `Olá ${po.supplier_name}! Pedido de reposição #${po.id}:`,
    '',
    ...lines,
    po.total_amount > 0 ? `\nValor estimado: R$ ${po.total_amount.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : '',
    po.notes ? `Obs.: ${po.notes}` : '',
    '\nPode confirmar disponibilidade e previsão de entrega?',
  ]
    .filter(Boolean)
    .join('\n');

  const wa = await sendWhatsAppText(po.supplier_phone, msg);
  const now = new Date().toISOString();
  db.prepare(
    "UPDATE purchase_orders SET status = 'sent', sent_via_whatsapp = ?, sent_at = ?, updated_at = ? WHERE id = ?"
  ).run(wa?.sentViaWhatsApp ? 1 : 0, now, now, poId);

  return { ok: true, purchaseOrder: listPurchaseOrders().find((o) => o.id === poId), message: msg, ...wa };
}

/**
 * Recebimento de pedido de compra:
 * - Atualiza estoque de cada item (idempotente por dedupe_key)
 * - Atualiza custo unitário do item e recalcula custos de produtos compostos
 * - Gera 1 única obrigação financeira (A Pagar) em fin_entries sem duplicar despesas!
 */
// Outros módulos (ex.: Recursos do processo) reagem quando uma compra chega ou é cancelada.
const ouvintesDeCompra = [];
export function aoMudarCompra(fn) {
  ouvintesDeCompra.push(fn);
}
function avisarCompra(poId, mudanca, actor) {
  for (const fn of ouvintesDeCompra) {
    try {
      fn({ poId, mudanca, actor });
    } catch (e) {
      console.warn('[compras] ouvinte falhou:', e.message);
    }
  }
}

export function receivePurchaseOrder(poId, { dueDate = null, markPaid = false, actor = 'owner' } = {}) {
  const po = listPurchaseOrders().find((o) => o.id === poId);
  if (!po) throw Object.assign(new Error('Pedido de compra não encontrado.'), { statusCode: 404 });
  if (po.status === 'received') {
    return { ok: true, deduplicated: true, purchaseOrder: po };
  }
  if (po.status === 'canceled') {
    throw Object.assign(new Error('Pedido de compra cancelado não pode ser recebido.'), { statusCode: 409 });
  }

  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    for (const it of po.items) {
      recordStockMovement({
        product_id: it.product_id,
        movement_type: 'in',
        quantity: it.quantity,
        unit: it.unit,
        unit_cost: it.unit_cost,
        reference_type: 'purchase_order',
        reference_id: po.id,
        dedupe_key: `po_recv:${po.id}:${it.id}`,
        notes: `Recebimento OC #${po.id} (${po.supplier_name})`,
        actor,
        skipTransaction: true,
      });
      db.prepare('UPDATE purchase_order_items SET received_qty = quantity WHERE id = ?').run(it.id);
      if (Number(it.unit_cost) > 0) {
        db.prepare('UPDATE products SET cost = ?, updated_at = ? WHERE id = ?').run(it.unit_cost, now, it.product_id);
        recalculateParentsCost(it.product_id);
      }
    }
    db.prepare("UPDATE purchase_orders SET status = 'received', received_at = ?, updated_at = ? WHERE id = ?").run(now, now, po.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }

  // Integra obrigação financeira (sem duplicar despesa se já existir!)
  let finEntryId = po.finance_entry_id;
  if (!finEntryId && Number(po.total_amount) > 0) {
    const existingFin = db.prepare("SELECT id FROM fin_entries WHERE origin_type = 'restock' AND origin_ref_id = ?").get(po.id);
    if (existingFin) {
      finEntryId = existingFin.id;
    } else {
      const created = createFinancialEntry(
        {
          entry_type: 'expense',
          status: markPaid ? 'paid' : 'pending',
          title: `Compra de reposição #${po.id} · ${po.supplier_name}`,
          description: po.items.map((i) => `${i.quantity} ${i.unit} ${i.product_name}`).join(', '),
          category_id: 'cat_suppliers',
          category_name: 'Fornecedores & Reposição',
          cost_type: 'direct',
          supplier_id: po.supplier_id,
          origin_type: 'restock',
          origin_ref_id: po.id,
          amount: po.total_amount,
          competence_date: localDay(now),
          due_date: dueDate || localDay(now),
        },
        { actor }
      );
      finEntryId = created?.entries?.[0]?.id || created?.entry?.id || null;
    }
    if (finEntryId) {
      db.prepare('UPDATE purchase_orders SET finance_entry_id = ? WHERE id = ?').run(finEntryId, po.id);
    }
  }

  avisarCompra(po.id, 'recebida', actor);
  return { ok: true, purchaseOrder: listPurchaseOrders().find((o) => o.id === po.id), financeEntryId: finEntryId };
}

export function cancelPurchaseOrder(poId) {
  const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId);
  if (!po) throw Object.assign(new Error('Pedido de compra não encontrado.'), { statusCode: 404 });
  if (po.status === 'received') {
    throw Object.assign(new Error('Pedido de compra já recebido não pode ser cancelado.'), { statusCode: 409 });
  }
  db.prepare("UPDATE purchase_orders SET status = 'canceled', updated_at = ? WHERE id = ?").run(new Date().toISOString(), poId);
  avisarCompra(poId, 'cancelada', 'owner');
  return { ok: true };
}

// ============================================================================
// Automação Operacional (Relatório Diário + Rotina de Reposição com Limites)
// ============================================================================

export function buildDailyOperationsReport(dateIso = null) {
  const day = String(dateIso || localDate()).slice(0, 10);
  const [ini, fim] = limitesDoDiaLocal(day);
  const soldRows = db
    .prepare(
      `SELECT o.product_id, o.item_name, SUM(o.quantity) as qty, SUM(o.total_amount) as revenue,
              SUM(o.total_cost) as total_cost, COUNT(*) as orders_count
       FROM orders o
       WHERE o.op_stage != 'cancelado' AND o.created_at >= ? AND o.created_at < ?
       GROUP BY o.product_id, o.item_name
       ORDER BY revenue DESC`
    )
    .all(ini, fim);

  const consumedRows = db
    .prepare(
      `SELECT m.product_id, p.name as product_name, m.unit, SUM(m.quantity) as qty, SUM(m.total_cost) as total_cost
       FROM stock_movements m
       INNER JOIN products p ON p.id = m.product_id
       WHERE m.movement_type IN ('out','consume','loss') AND m.created_at >= ? AND m.created_at < ?
       GROUP BY m.product_id, p.name, m.unit
       ORDER BY qty DESC`
    )
    .all(ini, fim);

  const restock = computeRestockSuggestions({ lookbackDays: 14 });
  const totalRevenue = roundMoney(soldRows.reduce((s, r) => s + Number(r.revenue || 0), 0));
  const totalOrdersCost = roundMoney(soldRows.reduce((s, r) => s + Number(r.total_cost || 0), 0));
  const totalConsumedCost = roundMoney(consumedRows.reduce((s, r) => s + Number(r.total_cost || 0), 0));

  const lines = [
    `RELATÓRIO OPERACIONAL DO CATÁLOGO (${day})`,
    `• Vendido hoje: R$ ${totalRevenue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} (${soldRows.reduce((s, r) => s + Number(r.orders_count || 0), 0)} pedido(s))`,
    `• Custo dos pedidos: R$ ${totalOrdersCost.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
    `• Itens críticos p/ reposição: ${restock.totalItemsToRestock} (estimativa R$ ${restock.totalEstimatedBrl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })})`,
  ];
  if (soldRows.length > 0) {
    lines.push('', 'Mais vendidos:');
    for (const r of soldRows.slice(0, 6)) {
      lines.push(`- ${r.item_name}: ${r.qty} un. (R$ ${Number(r.revenue).toFixed(2)})`);
    }
  }
  if (consumedRows.length > 0) {
    lines.push('', 'Insumos / estoque consumidos:');
    for (const c of consumedRows.slice(0, 6)) {
      lines.push(`- ${c.product_name}: ${roundQty(c.qty)} ${c.unit}`);
    }
  }

  return {
    date: day,
    totalRevenueBrl: totalRevenue,
    totalOrdersCostBrl: totalOrdersCost,
    totalConsumedCostBrl: totalConsumedCost,
    soldProducts: soldRows.map((r) => ({
      ...r,
      revenue: roundMoney(r.revenue),
      total_cost: roundMoney(r.total_cost),
      marginBrl: roundMoney(Number(r.revenue || 0) - Number(r.total_cost || 0)),
    })),
    consumedItems: consumedRows.map((c) => ({ ...c, qty: roundQty(c.qty), total_cost: roundMoney(c.total_cost) })),
    criticalRestockCount: restock.totalItemsToRestock,
    restockSummary: restock,
    summaryText: lines.join('\n'),
  };
}

export async function runOperationalRoutine({ sendReport = false, executeAutoRestock = false, actor = 'automation' } = {}) {
  const settings = getCatalogSettings();
  const report = buildDailyOperationsReport();
  const now = new Date().toISOString();
  const generatedPOs = [];
  const blockedPOs = [];

  if (executeAutoRestock && settings.autoRestockMode !== 'suggest_only') {
    for (const group of report.restockSummary.bySupplier) {
      if (!group.supplierId) continue;
      if (settings.autoRestockMode === 'auto_send' && !group.authorizedAutoBuy) {
        blockedPOs.push({ supplierName: group.supplierName, reason: 'Fornecedor não autorizado para compra automática.' });
        continue;
      }
      if (settings.autoRestockMaxValueBrl > 0 && group.estimatedTotalBrl > settings.autoRestockMaxValueBrl) {
        blockedPOs.push({
          supplierName: group.supplierName,
          estimatedTotalBrl: group.estimatedTotalBrl,
          reason: `Valor (R$ ${group.estimatedTotalBrl.toFixed(2)}) excede o limite automático configurado (R$ ${settings.autoRestockMaxValueBrl.toFixed(2)}).`,
        });
        continue;
      }
      const po = createPurchaseOrder({
        supplier_id: group.supplierId,
        items: group.items.map((it) => ({
          product_id: it.productId,
          quantity: it.suggestedQty,
          unit: it.unit,
          unit_cost: it.unitCost,
        })),
        notes: `Gerado pela rotina de reposição (${report.date})`,
        auto_generated: true,
        actor,
      });
      if (settings.autoRestockMode === 'auto_send' && getWhatsAppStatus()?.status === 'connected') {
        await sendPurchaseOrderToSupplier(po.id);
      }
      generatedPOs.push(po);
    }
  }

  let reportSent = false;
  if (sendReport && settings.reportPhone && getWhatsAppStatus()?.status === 'connected') {
    const wa = await sendWhatsAppText(settings.reportPhone, report.summaryText);
    reportSent = Boolean(wa?.sentViaWhatsApp);
  }

  const runId = uid('crun');
  const summary = `Vendido: R$ ${report.totalRevenueBrl.toFixed(2)} · Críticos: ${report.criticalRestockCount} · OCs criadas: ${generatedPOs.length} · Bloqueadas: ${blockedPOs.length}`;
  db.prepare(
    'INSERT INTO catalog_automation_runs (id, kind, status, summary, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    runId,
    executeAutoRestock ? 'auto_restock' : 'daily_report',
    'ok',
    summary,
    JSON.stringify({ generatedPOIds: generatedPOs.map((p) => p.id), blockedPOs, reportSent }),
    now
  );

  return { ok: true, runId, summary, report, generatedPOs, blockedPOs, reportSent };
}

export function listAutomationRuns(limit = 20) {
  return db
    .prepare('SELECT * FROM catalog_automation_runs ORDER BY created_at DESC LIMIT ?')
    .all(Math.max(1, Math.min(100, Number(limit) || 20)))
    .map((r) => ({ ...r, payload: JSON.parse(r.payload_json || '{}') }));
}

// ============================================================================
// Inteligência Analítica para Agentes e Consulta (Reasoning Engine)
// ============================================================================

export function analyzeCatalogSales({ days = 1 } = {}) {
  const d = Math.max(1, Math.min(365, Number(days) || 1));
  const since =
    d === 1
      ? inicioDoDiaLocal()
      : new Date(Date.now() - d * 86400 * 1000).toISOString();

  const rows = db
    .prepare(
      `SELECT o.product_id, o.item_name, SUM(o.quantity) as units_sold,
              SUM(o.total_amount) as revenue_brl, SUM(o.total_cost) as cost_brl,
              COUNT(*) as orders_count
       FROM orders o
       WHERE o.op_stage != 'cancelado' AND o.created_at >= ?
       GROUP BY o.product_id, o.item_name
       ORDER BY units_sold DESC, revenue_brl DESC`
    )
    .all(since);

  const items = rows.map((r) => {
    const rev = roundMoney(r.revenue_brl);
    const cost = roundMoney(r.cost_brl);
    const profit = roundMoney(rev - cost);
    const marginPct = rev > 0 ? Number(((profit / rev) * 100).toFixed(1)) : null;
    return {
      productId: r.product_id,
      name: r.item_name,
      unitsSold: Number(r.units_sold || 0),
      ordersCount: Number(r.orders_count || 0),
      revenueBrl: rev,
      costBrl: cost,
      profitBrl: profit,
      marginPct,
    };
  });

  const totalRevenueBrl = roundMoney(items.reduce((s, i) => s + i.revenueBrl, 0));
  const totalCostBrl = roundMoney(items.reduce((s, i) => s + i.costBrl, 0));
  return {
    days: d,
    totalOrders: items.reduce((s, i) => s + i.ordersCount, 0),
    totalUnitsSold: items.reduce((s, i) => s + i.unitsSold, 0),
    totalRevenueBrl,
    totalCostBrl,
    grossProfitBrl: roundMoney(totalRevenueBrl - totalCostBrl),
    items,
  };
}

export function analyzeCatalogMargins({ days = 30 } = {}) {
  const products = listCatalogProducts();
  const sales = analyzeCatalogSales({ days });
  const salesById = new Map(sales.items.map((i) => [i.productId, i]));

  const ranked = products
    .filter((p) => p.price > 0 && p.item_type !== 'raw_material')
    .map((p) => {
      const s = salesById.get(p.id);
      return {
        productId: p.id,
        name: p.name,
        category: p.category,
        itemType: p.item_type,
        price: p.price,
        cost: p.cost,
        marginBrl: p.marginBrl,
        marginPct: p.marginPct,
        unitsSold: s?.unitsSold || 0,
        revenueBrl: s?.revenueBrl || 0,
      };
    });

  const highestMargin = [...ranked].sort((a, b) => (b.marginPct ?? -999) - (a.marginPct ?? -999)).slice(0, 10);
  const highVolumeLowMargin = ranked
    .filter((r) => r.unitsSold > 0 && r.marginPct !== null && r.marginPct < 30)
    .sort((a, b) => b.unitsSold - a.unitsSold);

  return {
    days,
    totalEvaluated: ranked.length,
    highestMargin,
    highVolumeLowMargin,
  };
}

export function analyzeSupplierConditions({ productId = null } = {}) {
  const where = productId ? 'WHERE ps.product_id = ?' : '';
  const params = productId ? [productId] : [];
  const rows = db
    .prepare(
      `SELECT ps.*, p.name as product_name, p.unit as product_unit,
              s.name as supplier_name, s.phone as supplier_phone, s.payment_terms, s.authorized_auto_buy
       FROM product_suppliers ps
       INNER JOIN products p ON p.id = ps.product_id
       INNER JOIN suppliers s ON s.id = ps.supplier_id
       ${where}
       ORDER BY ps.product_id, ps.purchase_price ASC, ps.lead_time_days ASC`
    )
    .all(...params);
  return { count: rows.length, offers: rows };
}

export function checkProductAvailability({ productId = null, query = '', quantity = 1 } = {}) {
  let prod = productId ? getProductDetailed(productId) : null;
  if (!prod && query) {
    const matches = listCatalogProducts({ search: query });
    prod = matches[0] || null;
  }
  if (!prod) return { ok: false, found: false, message: 'Produto ou serviço não encontrado no catálogo.' };

  const qty = Math.max(1, Number(quantity || 1));
  const settings = getCatalogSettings();

  if (prod.availability === 'paused') {
    return { ok: true, found: true, available: false, reason: 'Item pausado no catálogo.', product: prod };
  }
  if (!prod.track_stock && !['composite', 'kit'].includes(prod.item_type)) {
    return {
      ok: true,
      found: true,
      available: true,
      unlimited: true,
      price: prod.price,
      product: { id: prod.id, name: prod.name, item_type: prod.item_type, price: prod.price, unit: prod.unit, variants: prod.variants },
    };
  }
  if (['composite', 'kit'].includes(prod.item_type) && prod.components.length > 0) {
    const cap = computeProductionCapacity(prod.id);
    const canProduce = cap.unlimited || Number(cap.producibleUnits ?? 0) >= qty || settings.allowNegativeStock;
    return {
      ok: true,
      found: true,
      available: canProduce,
      producibleUnits: cap.producibleUnits,
      bottleneck: cap.bottleneck,
      price: prod.price,
      cost: prod.cost,
      product: { id: prod.id, name: prod.name, item_type: prod.item_type, price: prod.price, unit: prod.unit },
    };
  }
  const availQty = Number(prod.available_stock ?? 0);
  const okQty = availQty >= qty || settings.allowNegativeStock;
  return {
    ok: true,
    found: true,
    available: okQty,
    availableStock: availQty,
    reservedStock: prod.reserved_stock,
    requestedQuantity: qty,
    price: prod.price,
    unit: prod.unit,
    product: { id: prod.id, name: prod.name, item_type: prod.item_type, price: prod.price, unit: prod.unit, variants: prod.variants },
  };
}
