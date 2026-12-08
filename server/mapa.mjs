// Mapa vivo: onde estão os clientes da unidade, por estado e por cidade, e
// de qual campanha cada um veio. E a visão de águia do dono: todas as
// empresas e unidades num mapa só.
//
// Onde fica cada cliente (do mais preciso para o menos):
//   0. coordenada geocodificada do endereço (rua e número) ou marcada à mão.
//      Quando o lead tem CEP ou endereço, uma fila em segundo plano descobre a
//      coordenada (BrasilAPI/ViaCEP para o CEP, OpenStreetMap para rua e número,
//      no máximo 1 consulta por segundo) e guarda no próprio contato.
//   1. CEP   → cidade (cache local; consulta a BrasilAPI uma vez por CEP)
//   2. cidade cadastrada ("Belo Horizonte/MG", "Belo Horizonte - MG" ou só o nome)
//   3. DDD do telefone → região do DDD (a capital, se o DDD tem uma)
// Base de municípios e estados: server/dados (ver FONTES.md).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, naUnidade } from './db.mjs';
import { ehDono, idsDasUnidadesAtivas, obterUnidade, redeDb, unidadesPermitidas } from './rede.mjs';
import { permissoesNaUnidade, pode } from './permissoes.mjs';
import { formatarNumero, listarNumeros } from './wa-numeros.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ler = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'dados', f), 'utf8'));
const BASE = ler('municipios-br.json').municipios.map(([ibge, nome, uf, lat, lng, ddd, capital]) => ({ ibge, nome, uf, lat, lng, ddd, capital: Boolean(capital) }));
export const ESTADOS = ler('estados-br.json');

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const porNome = new Map(); // "belo horizonte" → [municípios]
for (const m of BASE) {
  const k = semAcento(m.nome);
  if (!porNome.has(k)) porNome.set(k, []);
  porNome.get(k).push(m);
}
// DDD → ponto da região: a capital, se o DDD tem uma; senão o centro dos municípios do DDD.
const porDdd = new Map();
for (const m of BASE) {
  if (!m.ddd) continue;
  if (!porDdd.has(m.ddd)) porDdd.set(m.ddd, []);
  porDdd.get(m.ddd).push(m);
}
const PONTO_DO_DDD = new Map(
  [...porDdd.entries()].map(([ddd, lista]) => {
    const capital = lista.find((m) => m.capital);
    if (capital) return [ddd, { lat: capital.lat, lng: capital.lng, uf: capital.uf, cidade: capital.nome }];
    const lat = lista.reduce((s, m) => s + m.lat, 0) / lista.length;
    const lng = lista.reduce((s, m) => s + m.lng, 0) / lista.length;
    const uf = lista[0].uf;
    return [ddd, { lat, lng, uf, cidade: null }];
  })
);

// Faixas de CEP por estado (Correios).
const FAIXAS_CEP = [
  [1000, 19999, 'SP'], [20000, 28999, 'RJ'], [29000, 29999, 'ES'], [30000, 39999, 'MG'], [40000, 48999, 'BA'], [49000, 49999, 'SE'],
  [50000, 56999, 'PE'], [57000, 57999, 'AL'], [58000, 58999, 'PB'], [59000, 59999, 'RN'], [60000, 63999, 'CE'], [64000, 64999, 'PI'],
  [65000, 65999, 'MA'], [66000, 68899, 'PA'], [68900, 68999, 'AP'], [69000, 69299, 'AM'], [69300, 69399, 'RR'], [69400, 69899, 'AM'],
  [69900, 69999, 'AC'], [70000, 72799, 'DF'], [72800, 72999, 'GO'], [73000, 73699, 'DF'], [73700, 76799, 'GO'], [76800, 76999, 'RO'],
  [77000, 77999, 'TO'], [78000, 78899, 'MT'], [79000, 79999, 'MS'], [80000, 87999, 'PR'], [88000, 89999, 'SC'], [90000, 99999, 'RS'],
];
export function ufDoCep(cep) {
  const d = String(cep || '').replace(/\D/g, '');
  if (d.length !== 8) return null;
  const n = Number(d.slice(0, 5));
  return FAIXAS_CEP.find(([a, b]) => n >= a && n <= b)?.[2] || null;
}

export function dddDoTelefone(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  if (d.length < 10) return null;
  const ddd = Number(d.slice(0, 2));
  return PONTO_DO_DDD.has(ddd) ? ddd : null;
}

/** Acha o município pelo texto ("Cidade/UF", "Cidade - UF" ou "Cidade"). */
export function acharCidade(texto, ufDica = null) {
  const bruto = String(texto || '').trim();
  if (!bruto) return null;
  const m = bruto.match(/^(.*?)\s*(?:[/,-]|\s)\s*([A-Za-z]{2})$/);
  let nome = bruto;
  let uf = ufDica;
  if (m && ESTADOS[m[2].toUpperCase()]) {
    nome = m[1];
    uf = m[2].toUpperCase();
  }
  const lista = porNome.get(semAcento(nome));
  if (!lista) return null;
  if (uf) return lista.find((c) => c.uf === uf) || null;
  // Nome repetido em vários estados e sem pista: fica com a capital, se houver; senão não chuta.
  return lista.length === 1 ? lista[0] : lista.find((c) => c.capital) || null;
}

// ─── CEP → cidade (cache) ───────────────────────────────────────────────────
db.exec('CREATE TABLE IF NOT EXISTS geo_cep (cep TEXT PRIMARY KEY, cidade TEXT, uf TEXT, consultado_em TEXT NOT NULL)');
try {
  db.exec('ALTER TABLE contacts ADD COLUMN cep TEXT');
} catch {}
for (const col of ['geo_lat REAL', 'geo_lng REAL', 'geo_precisao TEXT', 'geo_chave TEXT', 'geo_cidade TEXT', 'geo_uf TEXT']) {
  try {
    db.exec(`ALTER TABLE contacts ADD COLUMN ${col}`);
  } catch {}
}
db.exec('CREATE TABLE IF NOT EXISTS geo_endereco (chave TEXT PRIMARY KEY, resultado TEXT, consultado_em TEXT NOT NULL)');

const dossieDe = (c) => {
  try {
    return JSON.parse(c.dossier_json || '{}') || {};
  } catch {
    return {};
  }
};
/** O endereço que o contato tem hoje (coluna CEP, ficha do cliente e cidade). */
export function enderecoDoContato(c) {
  const d = dossieDe(c);
  const cep = String(c.cep || d.cep || '').replace(/\D/g, '');
  const rua = String(d.address || '').trim();
  const cidade = String(c.city || '').trim();
  const uf = String(d.state || '').trim().toUpperCase().slice(0, 2);
  return { cep: cep.length === 8 ? cep : '', rua, cidade, uf };
}
/** Chave do endereço: muda quando o endereço muda (aí geocodifica de novo). */
export function chaveDoEndereco(e) {
  if (!e.cep && !e.rua) return '';
  return semAcento(`${e.cep}|${e.rua}|${e.cidade}|${e.uf}`);
}

let ultimaConsultaOsm = 0;
async function pegarJson(url, opcoes = {}) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(6000), ...opcoes });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
/** OpenStreetMap pede no máximo 1 consulta por segundo: as chamadas fazem fila. */
async function osm(params) {
  const espera = ultimaConsultaOsm + 1100 - Date.now();
  ultimaConsultaOsm = Math.max(Date.now(), ultimaConsultaOsm + 1100);
  if (espera > 0) await new Promise((r) => setTimeout(r, espera));
  const q = new URLSearchParams({ ...params, format: 'json', limit: '1' });
  const o = await pegarJson(`https://nominatim.openstreetmap.org/search?${q}`, { headers: { 'User-Agent': 'ZapFlow/1.0 (CRM local)' } });
  const lat = Number(o?.[0]?.lat);
  const lng = Number(o?.[0]?.lon);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

/**
 * Coordenada de um endereço. Do mais preciso para o menos:
 * rua + número (OSM) → rua do CEP (OSM) → coordenada do CEP (BrasilAPI).
 * Só aceita ponto a menos de ~60 km do centro da cidade (evita rua homônima em outro estado).
 * Devolve null quando não acha nada melhor que a cidade (aí vale o centro do município).
 */
export async function geocodificar(e) {
  const chave = chaveDoEndereco(e);
  if (!chave) return null;
  const salvo = db.prepare('SELECT resultado FROM geo_endereco WHERE chave = ?').get(chave);
  if (salvo) return salvo.resultado ? JSON.parse(salvo.resultado) : null;
  if (process.env.NODE_ENV === 'test') return null;
  let rua = '', nomeCidade = e.cidade.replace(/\s*[/-]\s*[A-Za-z]{2}$/, ''), uf = e.uf, cepLat = NaN, cepLng = NaN;
  if (e.cep) {
    const b = await pegarJson(`https://brasilapi.com.br/api/cep/v2/${e.cep}`);
    if (b?.city) {
      rua = b.street || '';
      nomeCidade = b.city;
      uf = b.state || uf;
      cepLat = Number(b.location?.coordinates?.latitude);
      cepLng = Number(b.location?.coordinates?.longitude);
    } else {
      const v = await pegarJson(`https://viacep.com.br/ws/${e.cep}/json/`);
      if (v && !v.erro && v.localidade) ({ logradouro: rua = '', localidade: nomeCidade, uf } = v);
    }
  }
  uf = String(uf || ufDoCep(e.cep) || '').toUpperCase().slice(0, 2);
  const cidade = nomeCidade ? acharCidade(nomeCidade, uf || null) : null;
  const perto = (p) => p && (!cidade || Math.hypot(p.lat - cidade.lat, p.lng - cidade.lng) < 0.6);
  const numero = (e.rua.match(/(?:^|[\s,])(\d{1,5})(?=\b)/) || [])[1] || '';
  const ruaDoTexto = e.rua.replace(/,?\s*(?:n[º°o.]*\s*)?\d{1,5}.*$/i, '').trim();
  const logradouro = ruaDoTexto || rua;
  const pais = ESTADOS[uf] || !uf ? 'Brasil' : '';
  let resultado = null;
  if (logradouro && nomeCidade) {
    const p = await osm({ street: `${numero ? `${numero} ` : ''}${logradouro}`, city: nomeCidade, ...(uf && ESTADOS[uf] ? { state: uf } : {}), ...(pais ? { country: pais } : {}) });
    if (perto(p)) resultado = { ...p, precisao: numero ? 'endereco' : 'rua' };
    else if (numero) {
      const q = await osm({ street: logradouro, city: nomeCidade, ...(pais ? { country: pais } : {}) });
      if (perto(q)) resultado = { ...q, precisao: 'rua' };
    }
  }
  if (!resultado && Number.isFinite(cepLat) && Number.isFinite(cepLng) && (cepLat || cepLng) && perto({ lat: cepLat, lng: cepLng })) resultado = { lat: cepLat, lng: cepLng, precisao: 'cep' };
  if (resultado) resultado = { ...resultado, cidade: cidade?.nome || nomeCidade || null, uf: cidade?.uf || uf || null };
  db.prepare('INSERT OR REPLACE INTO geo_endereco (chave, resultado, consultado_em) VALUES (?, ?, ?)').run(chave, resultado ? JSON.stringify(resultado) : null, new Date().toISOString());
  return resultado;
}

function gravarGeo(id, chave, g) {
  db.prepare('UPDATE contacts SET geo_lat = ?, geo_lng = ?, geo_precisao = ?, geo_chave = ?, geo_cidade = ?, geo_uf = ? WHERE id = ?').run(
    g?.lat ?? null,
    g?.lng ?? null,
    g?.precisao ?? null,
    chave,
    g?.cidade ?? null,
    g?.uf ?? null,
    id
  );
}

/**
 * Fila em segundo plano: contatos com CEP ou endereço que ainda não têm coordenada
 * (ou cujo endereço mudou). Roda no contexto da unidade de quem chamou; uma por unidade.
 */
const filasRodando = new Set();
export function geocodificarPendentes(unidadeId, limite = 300) {
  const k = unidadeId || 'principal';
  if (filasRodando.has(k) || process.env.NODE_ENV === 'test') return;
  filasRodando.add(k);
  (async () => {
    try {
      const candidatos = db
        .prepare("SELECT id, cep, city, dossier_json, geo_chave, geo_precisao FROM contacts WHERE (cep IS NOT NULL AND cep != '') OR dossier_json LIKE '%\"address\"%' OR dossier_json LIKE '%\"cep\"%'")
        .all();
      let feitos = 0;
      for (const c of candidatos) {
        if (feitos >= limite) break;
        if (c.geo_precisao === 'manual') continue;
        const e = enderecoDoContato(c);
        const chave = chaveDoEndereco(e);
        if (!chave || chave === c.geo_chave) continue;
        gravarGeo(c.id, chave, await geocodificar(e));
        feitos += 1;
      }
    } catch (err) {
      console.warn('[mapa] geocodificação:', err?.message || err);
    } finally {
      filasRodando.delete(k);
    }
  })();
}

/** Cidade do CEP: do cache, ou da BrasilAPI (uma vez por CEP). Nos testes não sai para a internet. */
export async function cidadeDoCep(cep) {
  const d = String(cep || '').replace(/\D/g, '');
  if (d.length !== 8) return null;
  const salvo = db.prepare('SELECT cidade, uf FROM geo_cep WHERE cep = ?').get(d);
  if (salvo) return salvo.cidade ? salvo : null;
  if (process.env.NODE_ENV === 'test') return null;
  try {
    const r = await fetch(`https://brasilapi.com.br/api/cep/v1/${d}`, { signal: AbortSignal.timeout(4000) });
    const j = r.ok ? await r.json() : null;
    const cidade = j?.city ? String(j.city).slice(0, 80) : null;
    const uf = j?.state ? String(j.state).slice(0, 2).toUpperCase() : null;
    db.prepare('INSERT OR REPLACE INTO geo_cep (cep, cidade, uf, consultado_em) VALUES (?, ?, ?, ?)').run(d, cidade, uf, new Date().toISOString());
    return cidade ? { cidade, uf } : null;
  } catch {
    return null;
  }
}

/** Onde fica o cliente, e com que precisão. Nunca consulta a internet (só o cache de CEP). */
export function localizar(c) {
  if (Number.isFinite(c.geo_lat) && Number.isFinite(c.geo_lng) && c.geo_precisao) {
    const vale = c.geo_precisao === 'manual' || c.geo_chave === chaveDoEndereco(enderecoDoContato(c));
    if (vale) return { lat: c.geo_lat, lng: c.geo_lng, uf: c.geo_uf || null, cidade: c.geo_cidade || null, precisao: c.geo_precisao };
  }
  const d = c.dossier_json ? dossieDe(c) : {};
  const cep = String(c.cep || d.cep || '').replace(/\D/g, '');
  const ufCep = ufDoCep(cep);
  if (cep) {
    const g = db.prepare('SELECT cidade, uf FROM geo_cep WHERE cep = ?').get(cep);
    const cidade = g?.cidade ? acharCidade(g.cidade, g.uf || ufCep) : null;
    if (cidade) return { lat: cidade.lat, lng: cidade.lng, uf: cidade.uf, cidade: cidade.nome, precisao: 'cep' };
  }
  const ddd = dddDoTelefone(c.phone);
  const pontoDdd = ddd ? PONTO_DO_DDD.get(ddd) : null;
  const cidade = acharCidade(c.city, ufCep || (d.state && ESTADOS[String(d.state).toUpperCase()] ? String(d.state).toUpperCase() : null) || pontoDdd?.uf || null);
  if (cidade) return { lat: cidade.lat, lng: cidade.lng, uf: cidade.uf, cidade: cidade.nome, precisao: 'cidade' };
  if (ufCep) return { lat: ESTADOS[ufCep].lat, lng: ESTADOS[ufCep].lng, uf: ufCep, cidade: null, precisao: 'estado' };
  if (pontoDdd) return { lat: pontoDdd.lat, lng: pontoDdd.lng, uf: pontoDdd.uf, cidade: pontoDdd.cidade, precisao: 'ddd', ddd };
  return null;
}

/** Ponto da unidade: coordenada cadastrada, senão a cidade, senão o CEP, senão o estado. */
export function pontoDaUnidade(u) {
  if (Number.isFinite(u.lat) && Number.isFinite(u.lng) && (u.lat || u.lng)) return { lat: u.lat, lng: u.lng, precisao: 'exata' };
  const cidade = acharCidade(u.cidade, u.uf || ufDoCep(u.cep));
  if (cidade) return { lat: cidade.lat, lng: cidade.lng, precisao: 'cidade' };
  const uf = u.uf || ufDoCep(u.cep);
  if (uf && ESTADOS[uf]) return { lat: ESTADOS[uf].lat, lng: ESTADOS[uf].lng, precisao: 'estado' };
  return null;
}

const FECHADO = new Set(['fechado', 'ganho', 'cliente']);

/** O mapa da unidade aberta (roda no contexto da unidade). */
export function mapaDaUnidade(visivel = null) {
  const contatos = db
    .prepare('SELECT id, name, phone, city, cep, stage, deal_value, origin_campaign, origin_source, wa_numero_id, atendente_nome, vendedor_id, atendente_id, setor_id, created_at, dossier_json, geo_lat, geo_lng, geo_precisao, geo_chave, geo_cidade, geo_uf FROM contacts')
    .all()
    .filter((c) => !visivel || visivel(c));
  const vendas = new Map(db.prepare('SELECT contact_id, SUM(total_amount) total, COUNT(*) n FROM orders WHERE contact_id IS NOT NULL GROUP BY contact_id').all().map((r) => [r.contact_id, r]));
  const gastos = new Map();
  try {
    for (const c of db.prepare("SELECT name, utm_campaign, spend FROM campaigns").all()) {
      for (const k of [c.utm_campaign, c.name]) if (k) gastos.set(semAcento(k), (gastos.get(semAcento(k)) || 0) + Number(c.spend || 0));
    }
  } catch {}

  const clientes = [];
  const porEstado = {};
  const campanhas = new Map();
  let semLocal = 0;
  for (const c of contatos) {
    const loc = localizar(c);
    const venda = vendas.get(c.id);
    const fechado = FECHADO.has(c.stage) || Boolean(venda?.n);
    const campanha = String(c.origin_campaign || '').trim() || null;
    if (campanha) {
      const k = semAcento(campanha);
      if (!campanhas.has(k)) campanhas.set(k, { nome: campanha, clientes: 0, fechados: 0, receita: 0, gasto: gastos.get(k) || 0, estados: {} });
      const cp = campanhas.get(k);
      cp.clientes += 1;
      cp.fechados += fechado ? 1 : 0;
      cp.receita += Number(venda?.total || 0);
      if (loc) cp.estados[loc.uf] = (cp.estados[loc.uf] || 0) + 1;
    }
    if (!loc) {
      semLocal += 1;
      continue;
    }
    const e = (porEstado[loc.uf || 'EX'] ||= { clientes: 0, fechados: 0, receita: 0, pipeline: 0 });
    e.clientes += 1;
    e.fechados += fechado ? 1 : 0;
    e.receita += Number(venda?.total || 0);
    if (!fechado) e.pipeline += Number(c.deal_value || 0);
    clientes.push({
      id: c.id,
      nome: c.name,
      etapa: c.stage,
      fechado,
      valor: Number(c.deal_value || 0),
      receita: Number(venda?.total || 0),
      campanha,
      origem: c.origin_source || null,
      numeroId: c.wa_numero_id || null,
      atendente: c.atendente_nome || null,
      endereco: enderecoDoContato(c).rua || null,
      ...loc,
    });
  }
  const numeros = listarNumeros().map((n) => {
    const f = formatarNumero(n);
    return { id: f.id, nome: f.nome, cor: f.cor, status: f.status };
  });
  return {
    clientes,
    porEstado,
    campanhas: [...campanhas.values()].sort((a, b) => b.clientes - a.clientes),
    semLocal,
    total: contatos.length,
    numeros,
  };
}

export function unidadeFormatada(u) {
  const empresa = redeDb.prepare('SELECT id, nome, cor FROM rede_empresas WHERE id = ?').get(u.empresa_id) || {};
  const ponto = pontoDaUnidade({ lat: u.lat, lng: u.lng, cidade: u.cidade, uf: u.uf, cep: u.cep });
  return { id: u.id, nome: u.nome, principal: Boolean(u.principal), cidade: u.cidade || '', uf: u.uf || '', raioKm: Number(u.raio_km || 0), empresaId: empresa.id, empresa: empresa.nome, cor: empresa.cor || '#16a34a', ponto };
}

export function registerMapaRoutes(app) {
  // Mapa da unidade aberta.
  app.get('/api/mapa', async (req, res) => {
    // Import na hora: alcance → setores → inbound → mapa fecharia um ciclo na carga.
    const { clienteVisivel } = await import('./alcance.mjs');
    const u = obterUnidade(req.unidadeId);
    // Só os clientes no alcance do cargo (o dono e quem vê a unidade toda: todos).
    res.json({ ok: true, unidade: u ? unidadeFormatada(u) : null, ...mapaDaUnidade((c) => clienteVisivel(req, c)) });
    geocodificarPendentes(req.unidadeId);
  });

  // Onde fica um CEP (para pôr a empresa no mapa): endereço, cidade e, quando dá, a coordenada da rua.
  // Tenta a BrasilAPI e, se ela falhar, o ViaCEP; a coordenada vem da BrasilAPI ou do OpenStreetMap.
  app.get('/api/mapa/cep/:cep', async (req, res) => {
    const d = String(req.params.cep || '').replace(/\D/g, '');
    if (d.length !== 8) return res.status(400).json({ error: 'O CEP precisa ter 8 dígitos.' });
    const pegarJson = async (url, opcoes = {}) => {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(6000), ...opcoes });
        return r.ok ? await r.json() : null;
      } catch {
        return null;
      }
    };
    let rua = '', bairro = '', nomeCidade = '', uf = '', lat = NaN, lng = NaN;
    const b = await pegarJson(`https://brasilapi.com.br/api/cep/v2/${d}`);
    if (b?.city) {
      ({ street: rua = '', neighborhood: bairro = '', city: nomeCidade, state: uf } = b);
      lat = Number(b.location?.coordinates?.latitude);
      lng = Number(b.location?.coordinates?.longitude);
    } else {
      const v = await pegarJson(`https://viacep.com.br/ws/${d}/json/`);
      if (v && !v.erro && v.localidade) ({ logradouro: rua = '', bairro = '', localidade: nomeCidade, uf } = v);
    }
    uf = String(uf || '').toUpperCase().slice(0, 2);
    if (!nomeCidade) {
      // Sem internet ou CEP desconhecido: ao menos o estado pela faixa do CEP.
      const ufFaixa = ufDoCep(d);
      if (!ufFaixa) return res.status(404).json({ error: 'Não achei esse CEP.' });
      return res.json({ cep: d, endereco: '', cidade: '', uf: ufFaixa, lat: null, lng: null, precisao: 'estado' });
    }
    const cidade = acharCidade(String(nomeCidade), uf);
    let exato = Number.isFinite(lat) && Number.isFinite(lng) && Boolean(lat || lng);
    if (!exato && rua) {
      const q = new URLSearchParams({ street: rua, city: String(nomeCidade), state: uf, country: 'Brasil', format: 'json', limit: '1' });
      const o = await pegarJson(`https://nominatim.openstreetmap.org/search?${q}`, { headers: { 'User-Agent': 'ZapFlow/1.0 (CRM local)' } });
      const la = Number(o?.[0]?.lat);
      const ln = Number(o?.[0]?.lon);
      // Só aceita se cair perto da cidade (evita rua homônima em outro lugar).
      if (Number.isFinite(la) && Number.isFinite(ln) && (!cidade || Math.hypot(la - cidade.lat, ln - cidade.lng) < 0.6)) {
        lat = la;
        lng = ln;
        exato = true;
      }
    }
    res.json({
      cep: d,
      endereco: [rua, bairro].filter(Boolean).join(' · ').slice(0, 160),
      cidade: cidade?.nome || String(nomeCidade).slice(0, 80),
      uf,
      lat: exato ? lat : cidade?.lat ?? null,
      lng: exato ? lng : cidade?.lng ?? null,
      precisao: exato ? 'exata' : 'cidade',
    });
  });

  // Corrige onde o cliente está: CEP, rua e número, cidade/UF, ou um ponto marcado à mão no mapa.
  app.patch('/api/mapa/clientes/:id/local', async (req, res) => {
    const c = db.prepare('SELECT id, dossier_json FROM contacts WHERE id = ?').get(req.params.id);
    if (!c) return res.status(404).json({ error: 'Cliente não encontrado.' });
    const b = req.body || {};
    const agora = new Date().toISOString();
    const lat = Number(b.lat);
    const lng = Number(b.lng);
    if (b.lat !== undefined || b.lng !== undefined) {
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 85 || Math.abs(lng) > 180) return res.status(400).json({ error: 'Coordenada inválida.' });
      const cidade = b.cidade ? String(b.cidade).trim().slice(0, 80) : null;
      const uf = b.uf ? String(b.uf).toUpperCase().slice(0, 2) : null;
      db.prepare("UPDATE contacts SET geo_lat = ?, geo_lng = ?, geo_precisao = 'manual', geo_chave = NULL, geo_cidade = ?, geo_uf = ?, updated_at = ? WHERE id = ?").run(lat, lng, cidade, uf, agora, c.id);
    } else {
      const cep = String(b.cep ?? '').replace(/\D/g, '');
      if (cep && cep.length !== 8) return res.status(400).json({ error: 'CEP precisa ter 8 dígitos.' });
      const uf = b.uf ? String(b.uf).toUpperCase().slice(0, 2) : undefined;
      if (uf && !ESTADOS[uf]) return res.status(400).json({ error: 'UF inválida.' });
      const dossie = dossieDe(c);
      if (b.endereco !== undefined) dossie.address = String(b.endereco || '').trim().slice(0, 200);
      if (b.cep !== undefined) dossie.cep = cep;
      if (uf !== undefined) dossie.state = uf;
      const cidade = b.cidade !== undefined ? String(b.cidade || '').trim().slice(0, 80) : undefined;
      db.prepare('UPDATE contacts SET cep = ?, city = COALESCE(?, city), dossier_json = ?, geo_precisao = CASE WHEN geo_precisao = ? THEN NULL ELSE geo_precisao END, updated_at = ? WHERE id = ?').run(
        cep || null,
        cidade === undefined ? null : cidade,
        JSON.stringify(dossie),
        'manual',
        agora,
        c.id
      );
      if (cep) await cidadeDoCep(cep);
      const atual = db.prepare('SELECT id, cep, city, dossier_json FROM contacts WHERE id = ?').get(c.id);
      const e = enderecoDoContato(atual);
      const chave = chaveDoEndereco(e);
      if (chave) gravarGeo(c.id, chave, await geocodificar(e));
    }
    const atual = db.prepare('SELECT * FROM contacts WHERE id = ?').get(c.id);
    res.json({ ok: true, local: localizar(atual) });
  });

  // Visão de águia: todas as empresas e unidades (só o dono).
  app.get('/api/rede/aguia', (req, res) => {
    if (req.authType !== 'session' || !req.authUser) return res.status(403).json({ error: 'Disponível só para quem está logado.' });
    // O dono vê todas; o gestor de várias unidades, as dele em que o cargo vê clientes.
    const minhas = new Set(unidadesPermitidas(req.authUser).filter((id) => ehDono(req.authUser) || pode(permissoesNaUnidade(req.authUser.id, id), 'clientes')));
    const desde = new Date(Date.now() - 30 * 86400_000).toISOString();
    const unidades = [];
    const pontos = [];
    const porEstado = {};
    for (const id of idsDasUnidadesAtivas().filter((x) => minhas.has(x))) {
      const u = obterUnidade(id);
      if (!u) continue;
      const base = unidadeFormatada(u);
      const dados = naUnidade(id, () => {
        geocodificarPendentes(id);
        const mapa = mapaDaUnidade();
        const q = (sql, ...a) => db.prepare(sql).get(...a);
        const conversas30 = q('SELECT COUNT(DISTINCT contact_id) n FROM messages WHERE created_at >= ?', desde).n;
        const novos30 = q('SELECT COUNT(*) n FROM contacts WHERE created_at >= ?', desde).n;
        const receita30 = q('SELECT COALESCE(SUM(total_amount), 0) v FROM orders WHERE created_at >= ?', desde).v;
        const pedidos30 = q('SELECT COUNT(*) n FROM orders WHERE created_at >= ?', desde).n;
        const pipeline = q("SELECT COALESCE(SUM(deal_value), 0) v FROM contacts WHERE stage NOT IN ('fechado', 'ganho', 'cliente', 'perdido')").v;
        const fila = q('SELECT COUNT(*) n FROM contacts WHERE atendente_id IS NULL AND last_message_at >= ?', desde).n;
        return { mapa, conversas30, novos30, receita30, pedidos30, pipeline, fila };
      });
      const equipe = redeDb
        .prepare(
          `SELECT COUNT(DISTINCT a.user_id) n FROM rede_acessos a JOIN auth_users p ON p.id = a.user_id AND p.ativo = 1
           WHERE (a.tipo = 'unidade' AND a.alvo_id = ?) OR (a.tipo = 'empresa' AND a.alvo_id = ?)`
        )
        .get(id, u.empresa_id).n;
      for (const [uf, e] of Object.entries(dados.mapa.porEstado)) {
        const t = (porEstado[uf] ||= { clientes: 0, fechados: 0, receita: 0, pipeline: 0 });
        for (const k of Object.keys(t)) t[k] += e[k];
      }
      // Pontos dos clientes de todas as unidades, com a cor da empresa (limite para o mapa não pesar).
      for (const c of dados.mapa.clientes) if (pontos.length < 20000) pontos.push({ id: `${id}:${c.id}`, campanha: c.campanha, precisao: c.precisao, lat: c.lat, lng: c.lng, uf: c.uf, cidade: c.cidade || null, unidadeId: id, fechado: c.fechado, valor: c.fechado ? c.receita || c.valor : c.valor, cor: base.cor });
      unidades.push({
        ...base,
        clientes: dados.mapa.total,
        semLocal: dados.mapa.semLocal,
        novos30: dados.novos30,
        conversas30: dados.conversas30,
        pedidos30: dados.pedidos30,
        receita30: dados.receita30,
        pipeline: dados.pipeline,
        fila: dados.fila,
        equipe,
        numeros: dados.mapa.numeros.length,
        numerosNoAr: dados.mapa.numeros.filter((n) => n.status === 'connected').length,
        estados: Object.keys(dados.mapa.porEstado).length,
        campanhas: dados.mapa.campanhas.slice(0, 5),
      });
    }
    const total = (k) => unidades.reduce((s, u) => s + Number(u[k] || 0), 0);
    res.json({
      ok: true,
      empresas: redeDb.prepare("SELECT COUNT(*) n FROM rede_empresas WHERE status = 'ativa'").get().n,
      unidades,
      porEstado,
      pontos,
      totais: { clientes: total('clientes'), novos30: total('novos30'), conversas30: total('conversas30'), receita30: total('receita30'), pipeline: total('pipeline'), fila: total('fila'), equipe: total('equipe'), numerosNoAr: total('numerosNoAr'), numeros: total('numeros') },
    });
  });
}
