/**
 * ZapFlow Rastreamento 3.0 — Importador Inteligente Universal (CSV, XLSX, PDF)
 * Zero dependências externas: CSV auto-delimitado, XLSX via ZIP+XML nativo, PDF via extrator de texto validável.
 * Suporta prévia, validação, detecção de totais/duplicados/sobreposição, commit idempotente e desfazer (undo).
 */
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import {fileURLToPath} from 'node:url';
import { db, uid } from './db.mjs';
import { atributos, primeiraTag, tags } from './texto-seguro.mjs';

const MAX_BYTES = 10 * 1024 * 1024; // 10MB

const HEADER_ALIASES = {
  date: ['date', 'day', 'data', 'dia', 'inicio dos relatorios', 'reporting starts', 'periodo', 'period'],
  campaign: ['campaign', 'campaign name', 'campanha', 'nome da campanha'],
  ad_group: ['ad group', 'ad set', 'ad set name', 'grupo de anuncios', 'conjunto de anuncios', 'nome do conjunto de anuncios'],
  ad: ['ad', 'ad name', 'anuncio', 'nome do anuncio', 'criativo', 'creative'],
  keyword: ['keyword', 'palavra-chave', 'palavra chave', 'search keyword'],
  search_term: ['search term', 'termo de pesquisa', 'termo pesquisado', 'query'],
  spend: ['cost', 'spend', 'amount spent', 'custo', 'valor gasto', 'valor usado', 'investimento', 'gasto'],
  impressions: ['impressions', 'impressoes', 'impr'],
  clicks: ['clicks', 'cliques', 'link clicks', 'cliques no link', 'cliques (todos)'],
  conversions: ['conversions', 'conversoes', 'results', 'resultados', 'leads', 'all conv'],
  reported_revenue: ['conv value', 'conversion value', 'valor de conversao', 'purchase conversion value', 'receita', 'revenue', 'valor da conversao'],
  currency: ['currency', 'moeda', 'currency code'],
  status: ['status', 'estado', 'campaign state', 'status da campanha'],
};

function normHeader(h) {
  return String(h || '')
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseNumberFlexible(raw) {
  if (raw === null || raw === undefined) return 0;
  let s = String(raw).trim();
  if (!s || s === '--' || s === '-' || s.toLowerCase() === 'n/a') return 0;
  // Remove currency symbols and spaces
  s = s.replace(/[R$€£¥\s%]/g, '');
  // Detect BR format (1.234,56) vs US format (1,234.56)
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma) {
    s = s.replace(/,/g, '');
  } else if (lastComma >= 0) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

export function parseDateFlexible(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  if (/^\d{5}(?:\.0+)?$/.test(s)) return new Date(Date.UTC(1899,11,30)+Number(s)*86400000).toISOString().slice(0,10);
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return '';
}

function detectCurrency(textSample = '', rows = []) {
  const joined = `${textSample} ${rows.slice(0, 10).map((r) => Object.values(r).join(' ')).join(' ')}`;
  if (/R\$|BRL/i.test(joined)) return 'BRL';
  if (/USD|\$/i.test(joined)) return 'USD';
  if (/EUR|€/i.test(joined)) return 'EUR';
  return 'BRL';
}

function detectPlatform(filename = '', headers = [], sampleText = '') {
  const blob = `${filename} ${headers.join(' ')} ${sampleText}`.toLowerCase();
  if (/google|gclid|ad group|grupo de an|palavra-chave|search term|termo de pesquisa/.test(blob)) return 'google_ads';
  if (/meta|facebook|instagram|ad set|conjunto de an|valor usado|amount spent/.test(blob)) return 'meta_ads';
  if (/tiktok|ttclid/.test(blob)) return 'tiktok_ads';
  if (/bing|microsoft|msclkid/.test(blob)) return 'microsoft_ads';
  if (/ga4|analytics|session default channel/.test(blob)) return 'ga4';
  return 'other';
}

function parseCsvText(rawText) {
  const clean = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = clean.split('\n').filter((l) => l.trim().length > 0);
  if (!lines.length) return { headers: [], rows: [], delimiter: ',' };

  // Pula linhas de cabeçalho de metadados do Google Ads (ex: "Relatório de campanhas", "1 de nov - 30 de nov")
  let headerIdx = 0;
  for (let i = 0; i < Math.min(5, lines.length); i++) {
    const semi = (lines[i].match(/;/g) || []).length;
    const comma = (lines[i].match(/,/g) || []).length;
    const tab = (lines[i].match(/\t/g) || []).length;
    if (Math.max(semi, comma, tab) >= 2) {
      headerIdx = i;
      break;
    }
  }
  const hdrLine = lines[headerIdx];
  const counts = { ';': (hdrLine.match(/;/g) || []).length, ',': (hdrLine.match(/,/g) || []).length, '\t': (hdrLine.match(/\t/g) || []).length };
  const delimiter = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];

  const splitLine = (line) => {
    const cells = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = !inQuotes;
      } else if (ch === delimiter && !inQuotes) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  };

  const headers = splitLine(hdrLine);
  const rows = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const vals = splitLine(lines[i]);
    if (vals.every((v) => !v)) continue;
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = vals[idx] ?? ''; });
    rows.push(obj);
  }
  return { headers, rows, delimiter };
}

function readZipEntries(buffer) {
  const entries = new Map();
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65558); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return entries;
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  const cdCount = buffer.readUInt16LE(eocd + 10);
  let pos = cdOffset;
  for (let i = 0; i < cdCount && pos + 46 <= buffer.length; i++) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(pos + 10);
    const compSize = buffer.readUInt32LE(pos + 20);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    const name = buffer.toString('utf8', pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;
    if (!['xl/sharedStrings.xml','xl/worksheets/sheet1.xml'].includes(name)) continue;
    if (localOffset + 30 > buffer.length) continue;
    const lNameLen = buffer.readUInt16LE(localOffset + 26);
    const lExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const slice = buffer.subarray(dataStart, dataStart + compSize);
    try {
      if (method === 0) entries.set(name, slice);
      else if (method === 8) entries.set(name, zlib.inflateRawSync(slice,{maxOutputLength:MAX_BYTES * 3}));
    } catch {}
  }
  return entries;
}

/** Linhas da primeira planilha de um .xlsx (leitura em JS, com limite: sem processo externo). */
export function gradeDoXlsx(buffer) {
  const entries = readZipEntries(buffer);
  const ssXml = entries.get('xl/sharedStrings.xml')?.toString('utf8') || '';
  const shared = [];
  // Leitura linear (texto-seguro): a regex preguiçosa travava o servidor com tag sem fechar.
  for (const si of tags(ssXml, 'si')) {
    const txt = tags(si.conteudo, 't').map((t) => t.conteudo).join('');
    shared.push(txt.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"'));
  }
  const sheetXml = entries.get('xl/worksheets/sheet1.xml')?.toString('utf8') || '';
  if (!sheetXml) return { headers: [], rows: [] };

  const grid = [];
  for (const linha of tags(sheetXml, 'row')) {
    const rowCells = [];
    for (const cel of tags(linha.conteudo, 'c')) {
      const at = atributos(cel.attrs);
      const type = at.t || '';
      const letters = /^([A-Z]{1,3})\d+$/.exec(at.r || '')?.[1];
      const index = letters ? [...letters].reduce((n,c) => n*26+c.charCodeAt(0)-64,0)-1 : rowCells.length;
      if (index < 0 || index >= 16384) continue;
      const inner = cel.conteudo || '';
      const vMatch = primeiraTag(inner, 'v') || primeiraTag(inner, 't');
      let val = vMatch ? vMatch.conteudo : '';
      if (type === 's' && shared[Number(val)] !== undefined) val = shared[Number(val)];
      rowCells[index] = String(val).trim();
    }
    if (rowCells.some(Boolean)) grid.push(rowCells);
  }
  return grid;
}

function parseXlsxBuffer(buffer) {
  const grid = gradeDoXlsx(buffer);
  if (!grid.length) return { headers: [], rows: [] };
  const headers = grid[0];
  const rows = grid.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = r[i] ?? ''; });
    return obj;
  });
  return { headers:headers.filter(Boolean), rows };
}

// Ler o texto do PDF (pdftotext / swift) leva segundos: antes rodava síncrono e o servidor
// inteiro parava (todas as unidades) enquanto isso. Agora roda em paralelo ao resto, um por vez.
let filaDoPdf = Promise.resolve();
function rodar(command, args, input) {
  return new Promise((resolve) => {
    const child = execFile(command, args, { encoding: 'utf8', timeout: 20000, killSignal: 'SIGKILL', maxBuffer: 5 * 1024 * 1024 }, (err, stdout) => resolve(err ? '' : String(stdout || '')));
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}
export function textoDoPdf(buffer) {
  const vez = filaDoPdf.then(async () => {
    const commands = [['pdftotext', ['-layout', '-', '-']]];
    if (process.platform === 'darwin') commands.push(['/usr/bin/swift', [fileURLToPath(new URL('./tracking_pdf.swift', import.meta.url))]]);
    for (const [command, args] of commands) {
      const out = await rodar(command, args, buffer);
      if (out) return out;
    }
    return '';
  });
  filaDoPdf = vez.catch(() => '');
  return vez;
}

function parsePdfBuffer(buffer, textoExtraido = '') {
  if (textoExtraido) {
    const lines = textoExtraido.split(/\r?\n/).map(line=>line.trim()).filter(line=>/\t| {2,}|;/.test(line));
    if (lines.length >= 2) return {...parseCsvText(lines.map(line=>line.replace(/ {2,}/g,'\t')).join('\n')),requiresHumanReview:true};
  }
  // Extração conservadora de texto de PDF para revisão humana (nunca inventa dados)
  const raw = buffer.toString('latin1');
  const strings = [...raw.matchAll(/\(([^()]{2,180})\)/g)].map((m) => m[1].replace(/\\([()\\])/g, '$1').trim()).filter(Boolean);
  const lines = strings.join('\n').split('\n').filter((l) => l.length > 2);
  // Tenta extrair linhas tabulares com separação por múltiplos espaços ou ';'
  const tabular = lines.filter((l) => /\s{2,}|;|\t/.test(l));
  if (tabular.length >= 2) {
    const csvGuess = tabular.map((l) => l.replace(/\s{2,}/g, ';')).join('\n');
    const parsed = parseCsvText(csvGuess);
    return { ...parsed, requiresHumanReview: true };
  }
  return { headers: ['Campanha', 'Custo', 'Cliques', 'Conversoes'], rows: [], requiresHumanReview: true, extractedLines: lines.slice(0, 40) };
}

export function autoMapHeaders(headers = [], overrideMapping = null) {
  const mapping = {};
  const normalized = headers.filter(Boolean).map((h) => ({ raw: h, norm: normHeader(h) }));
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const exact = normalized.find((h) => aliases.includes(h.norm));
    if (exact) { mapping[field] = exact.raw; continue; }
    const partial = normalized.find((h) => aliases.some((a) => h.norm.includes(a)));
    if (partial) mapping[field] = partial.raw;
  }
  if (overrideMapping && typeof overrideMapping === 'object') {
    for (const [k, v] of Object.entries(overrideMapping)) {
      if (!(k in HEADER_ALIASES)) continue;
      if (headers.includes(v)) mapping[k] = v;
      else delete mapping[k];
    }
  }
  return mapping;
}

function isTotalRow(campaignName = '') {
  const n = normHeader(campaignName);
  return !n || /^(total|total geral|account total|grand total|resumo|summary|subtotal)/.test(n);
}

export function previewReportImport({ filename = 'relatorio.csv', contentBase64 = '', rawText = '', overrideMapping = null, platformOverride = null, pdfText = '' }) {
  const buf = contentBase64 ? Buffer.from(String(contentBase64), 'base64') : Buffer.from(String(rawText || ''), 'utf8');
  if (buf.length > MAX_BYTES) throw new Error('Arquivo excede o limite máximo de 10MB.');
  if (buf.length === 0) throw new Error('Arquivo vazio.');

  const fileHash = crypto.createHash('sha256').update(buf).digest('hex');
  const lower = String(filename).toLowerCase();
  const format = lower.endsWith('.xlsx') ? 'xlsx' : lower.endsWith('.pdf') ? 'pdf' : 'csv';

  let parsed;
  if (format === 'xlsx') parsed = parseXlsxBuffer(buf);
  else if (format === 'pdf') parsed = parsePdfBuffer(buf, pdfText);
  else {
    const encoding = buf[0]===0xff && buf[1]===0xfe ? 'utf-16le' : buf[0]===0xfe && buf[1]===0xff ? 'utf-16be' : 'utf-8';
    let decoded;
    try { decoded = new TextDecoder(encoding,{fatal:true}).decode(buf); }
    catch { decoded = new TextDecoder('windows-1252').decode(buf); }
    parsed = parseCsvText(decoded);
  }

  const headers = parsed.headers || [];
  const rawRows = parsed.rows || [];
  const mapping = autoMapHeaders(headers, overrideMapping);
  const platform = platformOverride || detectPlatform(filename, headers, rawRows.slice(0, 5).map((r) => JSON.stringify(r)).join(' '));
  let currency = detectCurrency(filename, rawRows);
  const language = headers.some((h) => /campanha|custo|cliques|impressoes|valor/i.test(normHeader(h))) ? 'pt-BR' : 'en';

  const existingHash = db.prepare("SELECT id, created_at FROM report_imports WHERE file_hash = ? AND status = 'committed' LIMIT 1").get(fileHash);
  const warnings = [];
  if (existingHash) warnings.push(`Arquivo idêntico já importado em ${existingHash.created_at.slice(0, 10)} (${existingHash.id}).`);
  if (parsed.requiresHumanReview) warnings.push('Relatório PDF detectado: revise cuidadosamente os valores extraídos antes de confirmar.');

  const validRecords = [];
  let invalidRows = 0;
  let skippedTotals = 0;
  let duplicateRows = 0;
  const seenKeys = new Set();
  const dates = [];

  for (const row of rawRows) {
    const campName = mapping.campaign ? String(row[mapping.campaign] || '').trim() : '';
    if (isTotalRow(campName)) { skippedTotals++; continue; }
    const dateVal = mapping.date ? parseDateFlexible(row[mapping.date]) : '';
    const spend = mapping.spend ? parseNumberFlexible(row[mapping.spend]) : 0;
    const impressions = mapping.impressions ? Math.round(parseNumberFlexible(row[mapping.impressions])) : 0;
    const clicks = mapping.clicks ? Math.round(parseNumberFlexible(row[mapping.clicks])) : 0;
    const conversions = mapping.conversions ? parseNumberFlexible(row[mapping.conversions]) : 0;
    const reportedRevenue = mapping.reported_revenue ? parseNumberFlexible(row[mapping.reported_revenue]) : 0;
    const adGroup = mapping.ad_group ? String(row[mapping.ad_group] || '').trim() : '';
    const ad = mapping.ad ? String(row[mapping.ad] || '').trim() : '';
    const keyword = mapping.keyword ? String(row[mapping.keyword] || '').trim() : '';
    const searchTerm = mapping.search_term ? String(row[mapping.search_term] || '').trim() : '';

    if (!campName || (spend === 0 && impressions === 0 && clicks === 0 && conversions === 0 && reportedRevenue === 0)) {
      invalidRows++;
      continue;
    }
    const rowKey = `${campName.toLowerCase()}|${dateVal}|${adGroup}|${ad}|${keyword}|${searchTerm}`;
    if (seenKeys.has(rowKey)) { duplicateRows++; continue; }
    seenKeys.add(rowKey);
    if (dateVal) dates.push(dateVal);

    validRecords.push({
      campaign: campName,
      date: dateVal,
      adGroup,
      ad,
      keyword,
      searchTerm,
      spend: Number(spend.toFixed(2)),
      impressions,
      clicks,
      conversions: Number(conversions.toFixed(2)),
      reportedRevenue: Number(reportedRevenue.toFixed(2)),
      currency: (mapping.currency && row[mapping.currency]) || currency,
    });
  }

  const currencies = new Set(validRecords.map(r => String(r.currency).toUpperCase()));
  if (currencies.size > 1) throw new Error('Separe o relatório por moeda para manter os totais comparáveis.');
  if (currencies.size === 1) currency = [...currencies][0];
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Moeda inválida no relatório.');
  validRecords.forEach(r=>{ r.currency = currency; });
  dates.sort();
  const granularity = dates.length > 0 ? 'daily' : 'aggregate';
  const periodStart = dates[0] || '';
  if (!periodStart) warnings.push('Relatório sem data: o período de referência é desconhecido.');
  const periodEnd = dates[dates.length - 1] || periodStart;

  // Detecta períodos sobrepostos com importações anteriores
  const overlapping = db
    .prepare(
      `SELECT id, filename, period_start, period_end, granularity FROM report_imports
       WHERE status = 'committed' AND platform = ? AND period_start <= ? AND period_end >= ?`
    )
    .all(platform, periodEnd, periodStart);
  if (overlapping.length > 0) {
    warnings.push(`Período sobreposto a ${overlapping.length} importação(ões) anterior(es) de ${platform}.`);
    if (overlapping.some((o) => o.granularity !== granularity)) {
      warnings.push('Mistura de relatório diário e agregado detectada: o ZapFlow prioriza métricas diárias para evitar dupla contabilização.');
    }
  }

  return {
    ok: true,
    filename,
    fileHash,
    format,
    platform,
    language,
    currency,
    granularity,
    periodStart,
    periodEnd,
    headers,
    mapping,
    requiresHumanReview: Boolean(parsed.requiresHumanReview),
    stats: {
      totalRows: rawRows.length,
      validRows: validRecords.length,
      invalidRows,
      skippedTotals,
      duplicateRows,
      totalSpend: Number(validRecords.reduce((s, r) => s + r.spend, 0).toFixed(2)),
      totalClicks: validRecords.reduce((s, r) => s + r.clicks, 0),
      totalConversions: Number(validRecords.reduce((s, r) => s + r.conversions, 0).toFixed(2)),
    },
    warnings,
    previewRows: validRecords.slice(0, 25),
    allValidRecords: validRecords,
  };
}

function atomic(work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function refreshDimensions(campaignId) {
  const columns = ['spend','impressions','clicks','conversions','reported_revenue'];
  const sums = columns.map(c => `COALESCE(SUM(${c}),0)`).join(',');
  db.prepare(`UPDATE campaign_dimensions SET (${columns.join(',')}) =
    (SELECT ${sums} FROM campaign_metrics m WHERE m.dim_id=campaign_dimensions.id
    AND (m.granularity='daily' OR NOT EXISTS (SELECT 1 FROM campaign_metrics d WHERE d.dim_id=m.dim_id AND d.granularity='daily')))
    WHERE campaign_id=? AND import_id IS NOT NULL`).run(campaignId);
}

export function commitReportImport(args) { return atomic(() => commitReportRows(args)); }

function commitReportRows({ reviewedPdf = false, filename, contentBase64 = '', rawText = '', overrideMapping = null, platformOverride = null, allowDuplicateFile = false, pdfText = '' }) {
  const prev = previewReportImport({ filename, contentBase64, rawText, overrideMapping, platformOverride, pdfText });
  if (prev.requiresHumanReview && !reviewedPdf) throw new Error('Revise e confirme os valores extraídos do PDF.');
  if (!allowDuplicateFile) {
    const dup = db.prepare("SELECT id FROM report_imports WHERE file_hash = ? AND status = 'committed' LIMIT 1").get(prev.fileHash);
    if (dup) throw new Error(`Este arquivo já foi importado (${dup.id}). Marque "permitir reimportação" ou desfaça a importação anterior.`);
  }
  if (!prev.allValidRecords.length) {
    throw new Error('Nenhum registro válido encontrado no relatório após validação.');
  }

  const importId = uid('imp');
  const now = new Date().toISOString();
  const affectedCampaignIds = new Set();

  for (const rec of prev.allValidRecords) {
    // Reutiliza campanha existente pelo nome/utm_campaign e plataforma, ou cria independente
    let camp = db
      .prepare(`SELECT id FROM campaigns WHERE (LOWER(name) = LOWER(?) OR LOWER(utm_campaign) = LOWER(?)) AND (provider = ? OR provider = 'manual') AND currency=? AND account_id IS NULL LIMIT 1`)
      .get(rec.campaign, rec.campaign, prev.platform,rec.currency);
    if (!camp) {
      const cid = uid('cmp');
      db.prepare(
        `INSERT INTO campaigns (id, provider, name, objective, status, spend, currency, start_date, end_date, utm_source, utm_medium, utm_campaign, data_source, is_paid, created_at, updated_at)
         VALUES (?, ?, ?, 'leads', 'active', 0, ?, ?, ?, ?, 'cpc', ?, 'import', 1, ?, ?)`
      ).run(
        cid,
        prev.platform,
        rec.campaign,
        rec.currency,
        prev.periodStart,
        prev.periodEnd,
        prev.platform === 'google_ads' ? 'google' : prev.platform === 'meta_ads' ? 'meta' : prev.platform,
        rec.campaign,
        now,
        now
      );
      camp = { id: cid };
    }
    affectedCampaignIds.add(camp.id);

    // Dimensões opcionais (ad_group, ad, keyword, search_term)
    const upsertDim = (dimType, name) => {
      if (!name) return null;
      const existing = db
        .prepare('SELECT id FROM campaign_dimensions WHERE campaign_id = ? AND dim_type = ? AND LOWER(name) = LOWER(?) LIMIT 1')
        .get(camp.id, dimType, name);
      if (existing) {
        db.prepare(
          `UPDATE campaign_dimensions SET spend = spend + ?, impressions = impressions + ?, clicks = clicks + ?, conversions = conversions + ?, reported_revenue = reported_revenue + ?, updated_at = ? WHERE id = ?`
        ).run(rec.spend, rec.impressions, rec.clicks, rec.conversions, rec.reportedRevenue, now, existing.id);
        return existing.id;
      }
      const did = uid('dim');
      db.prepare(
        `INSERT INTO campaign_dimensions (id, campaign_id, dim_type, name, status, spend, impressions, clicks, conversions, reported_revenue, import_id, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`
      ).run(did, camp.id, dimType, name, rec.spend, rec.impressions, rec.clicks, rec.conversions, rec.reportedRevenue, importId, now);
      return did;
    };

    const dimId =
      upsertDim('search_term', rec.searchTerm) ||
      upsertDim('keyword', rec.keyword) ||
      upsertDim('ad', rec.ad) ||
      upsertDim('ad_group', rec.adGroup) ||
      null;

    const mDate = rec.date || prev.periodEnd;
    // Idempotência: evita duplicar mesma campanha + data + dimensão + granularidade
    const dupMetric = db
      .prepare(`SELECT * FROM campaign_metrics WHERE campaign_id = ? AND COALESCE(dim_id,'') = COALESCE(?,'') AND metric_date = ? AND granularity = ? AND source = 'import' LIMIT 1`)
      .get(camp.id, dimId || '', mDate, prev.granularity);
    if (dupMetric) {
      db.prepare('INSERT OR IGNORE INTO report_metric_history(metric_id,replaced_by,snapshot) VALUES(?,?,?)').run(dupMetric.id,importId,JSON.stringify(dupMetric));
      db.prepare(
        `UPDATE campaign_metrics SET spend = ?, impressions = ?, clicks = ?, conversions = ?, reported_revenue = ?, import_id = ? WHERE id = ?`
      ).run(rec.spend, rec.impressions, rec.clicks, rec.conversions, rec.reportedRevenue, importId, dupMetric.id);
    } else {
      db.prepare(
        `INSERT INTO campaign_metrics (id, campaign_id, dim_id, metric_date, granularity, source, currency, spend, impressions, clicks, conversions, reported_revenue, import_id, created_at)
         VALUES (?, ?, ?, ?, ?, 'import', ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(uid('cm'), camp.id, dimId, mDate, prev.granularity, rec.currency, rec.spend, rec.impressions, rec.clicks, rec.conversions, rec.reportedRevenue, importId, now);
    }
  }

  db.prepare(
    `INSERT INTO report_imports (id, filename, file_hash, format, platform, language, currency, granularity, period_start, period_end, mapping_json, valid_rows, invalid_rows, duplicate_rows, warnings_json, affected_campaigns_json, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'committed', ?)`
  ).run(
    importId,
    prev.filename,
    prev.fileHash,
    prev.format,
    prev.platform,
    prev.language,
    prev.currency,
    prev.granularity,
    prev.periodStart,
    prev.periodEnd,
    JSON.stringify(prev.mapping),
    prev.stats.validRows,
    prev.stats.invalidRows,
    prev.stats.duplicateRows,
    JSON.stringify(prev.warnings),
    JSON.stringify([...affectedCampaignIds]),
    now
  );

  for (const id of affectedCampaignIds) refreshDimensions(id);
  return {
    ok: true,
    importId,
    affectedCampaigns: [...affectedCampaignIds],
    stats: prev.stats,
    warnings: prev.warnings,
  };
}

export function revertReportImport(importId) {
  return atomic(() => revertRows(importId));
}

function revertRows(importId) {
  const imp = db.prepare('SELECT * FROM report_imports WHERE id = ?').get(importId);
  if (!imp) throw new Error('Importação não encontrada.');
  if (imp.status === 'reverted') return { ok: true, alreadyReverted: true };
  let deletedMetrics = 0;
  for (const metric of db.prepare('SELECT id FROM campaign_metrics WHERE import_id=?').all(importId)) {
    let prior = importId;
    let previous;
    while (prior) {
      const entry = db.prepare('SELECT snapshot FROM report_metric_history WHERE metric_id=? AND replaced_by=?').get(metric.id,prior);
      if (!entry) { previous = null; break; }
      previous = JSON.parse(entry.snapshot);
      prior = previous.import_id;
      if (db.prepare('SELECT status FROM report_imports WHERE id=?').get(prior)?.status !== 'reverted') break;
    }
    if (previous) {
      db.prepare('UPDATE campaign_metrics SET spend=?,impressions=?,clicks=?,conversions=?,reported_revenue=?,import_id=? WHERE id=?')
        .run(previous.spend,previous.impressions,previous.clicks,previous.conversions,previous.reported_revenue,previous.import_id,metric.id);
    } else {
      deletedMetrics += db.prepare('DELETE FROM campaign_metrics WHERE id=?').run(metric.id).changes;
    }
  }
  let deletedDims = 0;
  for (const id of JSON.parse(imp.affected_campaigns_json)) {
    refreshDimensions(id);
    deletedDims += db.prepare(`DELETE FROM campaign_dimensions WHERE campaign_id=? AND import_id IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM campaign_metrics WHERE dim_id=campaign_dimensions.id)`).run(id).changes;
  }
  db.prepare("UPDATE report_imports SET status = 'reverted', reverted_at = ? WHERE id = ?").run(new Date().toISOString(), importId);
  return { ok: true, importId, deletedMetrics, deletedDims };
}
