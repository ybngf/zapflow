/**
 * Console de consulta CRM — cobre TODAS as APIs do catálogo.
 * Pergunta em português → roteia → resposta legível.
 * Camada intel: dossiê multi-API, vínculo CRM, typos, mapa mental.
 */
import { PUBLIC_API_CATALOG } from './api-catalog.mjs';
import { safeFetch } from './net-guard.mjs';
import { queryDataJudProcess } from './packs.mjs';
import {
  fixTypos,
  refuseIfNonsense,
  dossierCnpj,
  dossierDomain,
  attachProcessEntities,
  getMindMap,
} from './consult-intel.mjs';
import {
  decorateOpsResult,
  parseOpsCommand,
  runOpsCommand,
  answerBrainFollowup,
} from './consult-brain.mjs';
import { humanizeConsultPayload } from './humanize.mjs';
import { matchUtterance } from './consult-utterances.mjs';
import { db } from './db.mjs';
import {
  CONSULT_METHOD,
  getKnowledge,
  bumpKnowledgeHit,
  missAnswer,
  methodRefuse,
  attachMethodMeta,
  saveKnowledge,
} from './consult-method.mjs';
import {
  answerCrmIntel,
  enrichMatchesWithContext,
  buildClientContext,
  formatClientDossier,
} from './intel/context.mjs';
import { orchestrate } from './intel/orchestrator.mjs';
import { saveLearning, recallLearnings } from './intel/memory.mjs';
import { getLiveMindMap, rebuildKnowledgeGraph } from './intel/graph.mjs';
import { reindexConsultFts } from './intel/search.mjs';
import { reason, isCrmish, interpret } from './intel/reasoner.mjs';
import { groundContext, isFollowUpQuestion } from './intel/session-context.mjs';
import { meta, primeiraTag, textoCurto } from './texto-seguro.mjs';

function packOut(payload, step) {
  return humanizeConsultPayload(attachMethodMeta(payload, step));
}

function softRefuse(question, opts) {
  return methodRefuse(question, opts);
}

/** Intent do corpus → id da rota em ROUTES */
const INTENT_ROUTE_ID = {
  who_is: 'who_is',
  cnpj: 'cnpj',
  cep: 'cep',
  processo: 'datajud',
  dominio: 'dominio',
  dolar: 'cambio',
  euro: 'cambio',
  selic: 'taxas',
  ipca: 'taxas',
  bitcoin: 'coingecko',
  acoes: 'acoes',
  ddd: 'ddd',
  fipe: 'fipe',
  feriados: 'feriados',
  clima: 'clima',
  banco: 'banco',
  pix: 'pix',
  ncm: 'ncm',
  cnae: 'cnae',
  github: 'github',
  wikipedia: 'wikipedia',
  ip_geo: 'ip_geo',
  bin: 'bin',
  fuso: 'fuso',
  pais: 'pais',
  isbn: 'isbn',
  ean: 'ean',
  encurtar: 'encurtar',
  email_descartavel: 'email_descartavel',
  deputados: 'deputados',
  senado: 'senado',
  pncp: 'pncp',
  municipios: 'municipios',
  estados: 'estados',
  geo: 'geo',
  ml: 'ml',
  libras: 'libras',
  ssl: 'ssl',
  dns: 'dns',
};

const KNOWN_BRANDS = {
  korely: {
    name: 'Korely',
    blurb:
      'Produto do Matheus: kit de sistemas (Barbearia, Pet shop e Estética) — pagamento único R$ 97.',
    site: 'deidegraca.com.br',
    tags: ['SaaS', 'nicho local', 'pagamento único'],
  },
  notholy: {
    name: 'NotHoly',
    blurb:
      'Provedor BR de modelos de IA uncensored/abliterated pra segurança ofensiva (RE, pentest, malware, OSINT). Chat, CLI, VS Code e API compatível OpenAI/Anthropic — paga por token.',
    site: 'notholy.com',
    tags: ['IA', 'segurança ofensiva', 'API', 'pay-per-token'],
  },
};

const DOMAIN_TLDS = ['.com', '.com.br', '.io', '.app', '.ai', '.dev', '.net', '.co'];

async function fetchPageMeta(url) {
  const started = Date.now();
  try {
    // O nome vem da pergunta: só site público, conferindo cada redirecionamento.
    const { res: r, url: finalUrl } = await safeFetch(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html' },
      signal: AbortSignal.timeout(10000),
      maxBytes: 2 * 1024 * 1024,
    });
    const html = await r.text();
    // Leitura linear (texto-seguro): regex com [^>]+ volta atrás e trava o servidor com página hostil.
    const title = textoCurto(meta(html, 'og:title'), 160) || textoCurto(primeiraTag(html, 'title', { maiusculas: true })?.conteudo, 160);
    const desc = textoCurto(meta(html, 'og:description') || meta(html, 'description'), 320);
    return {
      ok: r.ok,
      ms: Date.now() - started,
      url: finalUrl,
      title: title.slice(0, 160),
      desc: desc.slice(0, 320),
    };
  } catch (err) {
    return { ok: false, ms: Date.now() - started, error: err.message, url };
  }
}

async function probeBrandOnline(subject) {
  const slug = fold(subject)
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 40);
  if (slug.length < 2) return { blocks: [], sources: [], sites: [], hint: null };

  const blocks = [];
  const sources = [];
  const sites = [];

  const candidates = [
    ...DOMAIN_TLDS.map((tld) => `${slug}${tld}`),
    `www.${slug}.com`,
  ];

  const dnsHits = await Promise.all(
    candidates.map(async (host) => {
      const dns = await hitCatalog('cat_dns_google', host.replace(/^www\./, ''));
      const answers = dns?.json?.Answer || [];
      const live = answers.some((a) => a.type === 1 || a.type === 28);
      return { host: host.replace(/^www\./, ''), live, dns };
    })
  );

  const liveHosts = [...new Set(dnsHits.filter((h) => h.live).map((h) => h.host))];
  for (const host of liveHosts.slice(0, 3)) {
    sites.push(host);
    const dns = dnsHits.find((h) => h.host === host)?.dns;
    if (dns) sources.push({ name: dns.toolName || 'DNS', ms: dns.ms, note: host });

    const pages = await Promise.all([
      fetchPageMeta(`https://${host}`),
      fetchPageMeta(`https://${host}/pt-br`),
      fetchPageMeta(`https://www.${host}`),
    ]);
    const page = pages.find((p) => p.ok && (p.title || p.desc)) || pages.find((p) => p.ok);
    if (page?.ok) {
      blocks.push(
        lines(
          `Site vivo · **${host}**`,
          page.title ? `Título: ${page.title}` : null,
          page.desc ? page.desc : null,
          `URL: ${page.url}`
        )
      );
      sources.push({ name: 'HTTP meta', ms: page.ms, note: host });
    } else {
      blocks.push(`Domínio **${host}** resolve DNS, mas a home não abriu agora.`);
    }

    const [rdapBr, rdapCom, ssl] = await Promise.all([
      hitCatalog('cat_registrobr', host),
      hitCatalog('cat_rdap_com', host),
      hitCatalog('cat_crtsh', host),
    ]);
    for (const r of [rdapBr, rdapCom, ssl]) {
      if (r?.ok) sources.push({ name: r.toolName, ms: r.ms, note: host });
    }
    const status =
      (Array.isArray(rdapBr?.json?.status) && rdapBr.json.status.join(', ')) ||
      rdapCom?.json?.status ||
      null;
    if (status) blocks.push(`RDAP · ${host}: ${Array.isArray(status) ? status.join(', ') : status}`);
  }

  // Wikipedia EN se PT falhou depois
  const wikiEn = await fetch(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(subject.replace(/\s+/g, '_'))}`,
    { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) }
  )
    .then(async (r) => ({ ok: r.ok, json: await r.json(), ms: 0 }))
    .catch(() => null);
  if (wikiEn?.ok && wikiEn.json?.extract) {
    blocks.push(
      lines(`Wikipedia EN · **${wikiEn.json.title}**`, clip(wikiEn.json.extract, 420))
    );
    sources.push({ name: 'Wikipedia EN', note: 'ok' });
  }

  // GitHub
  const gh = await hitCatalog('cat_github', slug);
  if (gh.ok && gh.json?.login) {
    blocks.push(
      lines(
        `GitHub · **${gh.json.login}**`,
        gh.json.bio || null,
        gh.json.html_url,
        gh.json.public_repos != null ? `${gh.json.public_repos} repos públicos` : null
      )
    );
    sources.push({ name: gh.toolName, ms: gh.ms, note: 'ok' });
  }

  // DuckDuckGo Instant Answer (público)
  try {
    const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(subject)}&format=json&no_html=1&skip_disambig=1`;
    const ddg = await fetch(ddgUrl, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(8000),
    });
    const ddgJson = await ddg.json();
    const abs = ddgJson?.AbstractText || ddgJson?.Abstract;
    const heading = ddgJson?.Heading;
    if (abs) {
      blocks.push(lines(`Web · **${heading || subject}**`, clip(abs, 420), ddgJson?.AbstractURL || null));
      sources.push({ name: 'DuckDuckGo', note: 'instant' });
    } else if (Array.isArray(ddgJson?.RelatedTopics) && ddgJson.RelatedTopics.length) {
      const tips = ddgJson.RelatedTopics.filter((t) => t.Text).slice(0, 3);
      if (tips.length) {
        blocks.push(
          'Pistas na web:\n' + tips.map((t) => `· ${clip(t.Text, 120)}`).join('\n')
        );
        sources.push({ name: 'DuckDuckGo', note: 'related' });
      }
    }
  } catch {
    /* ignore */
  }

  return {
    blocks,
    sources,
    sites,
    hint: liveHosts[0] || null,
  };
}

/** Tira palavrão / enchimento do assunto — “facebook porra” → facebook */
function cleanSubjectNoise(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/[?!.,;:]+$/g, '').trim();
  s = s.replace(/^(a|o|um|uma|the|porra|caralho|cacete)\s+/i, '').trim();
  // palavrão no fim / meio (PT + EN)
  s = s.replace(
    /\b(porra|caralho|cacete|merda|bosta|porras|pqp|vsf|fdp|tnc|hell|fuck|fucking|shit|damn|porra+|cara[ií]lho)\b/gi,
    ' '
  );
  s = s.replace(/\s{2,}/g, ' ').trim();
  s = s.replace(/^(a|o|um|uma|the)\s+/i, '').trim();
  return s;
}

function extractWhoSubject(raw) {
  const q = String(raw || '').trim();
  const l = fold(q);
  const m =
    q.match(
      /(?:quem|o\s*q(?:ue)?|como|what|who|whats|who'?s)\s+(?:é|e|is|are)?\s*(?:a|o|um|uma)?\s+(.+)$/i
    ) ||
    q.match(
      /(?:me\s+fala|fala|pesquisa|busca|info(?:rma[cç][aã]o)?|dados|ficha|dossi[eê])\s+(?:d[aeo]|sobre)\s+(.+)$/i
    );
  let subject = cleanSubjectNoise((m?.[1] || q).trim());
  if (fold(subject) === fold(cleanSubjectNoise(l)) || subject.length < 2) {
    const ut = matchUtterance(q);
    if (ut?.subject) subject = cleanSubjectNoise(ut.subject);
  }
  return subject;
}

async function runWhoIs(subjectRaw) {
  const subject = cleanSubjectNoise(subjectRaw);
  if (!subject || subject.length < 2) {
    return {
      ok: false,
      title: 'Quem / o quê',
      answer: 'Manda o nome (empresa, marca, pessoa pública). Ex: `quem é a Korely`.',
      sources: [],
    };
  }
  const key = fold(subject);
  const sources = [];
  const blocks = [];

  // 2. LEMBRAR — conhecimento salvo pela operação
  const saved = getKnowledge(subject);
  if (saved) {
    bumpKnowledgeHit(subject);
    blocks.push(
      lines(
        `**${saved.name}** (conhecimento salvo)`,
        saved.blurb || null,
        saved.site ? `Site: ${saved.site}` : null,
        saved.tags?.length ? `Tags: ${saved.tags.join(' · ')}` : null
      )
    );
    sources.push({ name: 'Conhecimento salvo', note: `${saved.hits || 1} hit(s)` });
  }

  const known =
    KNOWN_BRANDS[key] ||
    KNOWN_BRANDS[key.replace(/^a\s+/, '')] ||
    (saved
      ? {
          name: saved.name,
          blurb: saved.blurb,
          site: saved.site,
          tags: saved.tags,
        }
      : null);
  if (known && !saved) {
    blocks.push(
      lines(
        `**${known.name}** (na operação)`,
        known.blurb,
        known.site ? `Site: ${known.site}` : null,
        known.tags?.length ? `Tags: ${known.tags.join(' · ')}` : null
      )
    );
    sources.push({ name: 'Base local ZapFlow', note: 'marca conhecida' });
  }

  let products = [];
  let contacts = [];
  try {
    const like = `%${subject.replace(/[%_]/g, '')}%`;
    products = db
      .prepare(
        'SELECT id, name, category, price, description, pitch FROM products WHERE active = 1 AND (name LIKE ? OR description LIKE ? OR pitch LIKE ?) LIMIT 5'
      )
      .all(like, like, like);
    contacts = db
      .prepare(
        'SELECT id, name, phone, stage, niche FROM contacts WHERE name LIKE ? OR dossier_json LIKE ? LIMIT 5'
      )
      .all(like, like);
    if (products.length) {
      blocks.push(
        'No catálogo CRM:\n' +
          products
            .map(
              (p) =>
                `· **${p.name}** — ${p.category || '—'} · R$ ${Number(p.price || 0).toFixed(0)}${
                  p.pitch ? ` — ${clip(p.pitch, 70)}` : ''
                }`
            )
            .join('\n')
      );
      sources.push({ name: 'CRM · produtos', note: `${products.length} hit(s)` });
    }
    if (contacts.length) {
      blocks.push(
        'Na base de contatos:\n' +
          contacts
            .map((c) => `· **${c.name}** · ${c.phone || '—'}${c.stage ? ` · ${c.stage}` : ''}`)
            .join('\n')
      );
      sources.push({ name: 'CRM · contatos', note: `${contacts.length} hit(s)` });
    }
  } catch {
    /* db opcional */
  }

  const wikiKey = subject.replace(/\s+/g, '_');
  let wiki = await hitCatalog('cat_wikipedia', wikiKey);
  if (!wiki.ok || !wiki.json?.extract) {
    wiki = await hitCatalog('cat_wikipedia', subject);
  }
  if (wiki.ok && (wiki.json?.extract || wiki.json?.title)) {
    blocks.push(
      lines(
        `Wikipedia · **${wiki.json.title || subject}**`,
        clip(wiki.json.extract || wiki.json.description || '', 420)
      )
    );
    sources.push({ name: wiki.toolName, ms: wiki.ms, note: 'ok' });
  }

  // Varredura online: DNS · site · RDAP · GitHub · DDG (mesmo com hit local, completa o quadro)
  const online = await probeBrandOnline(subject);
  for (const b of online.blocks) blocks.push(b);
  for (const s of online.sources) sources.push(s);

  if (!blocks.length) {
    const ml = await hitCatalog('cat_ml_search', subject);
    if (ml.ok && (ml.json?.products || ml.json?.results)?.length) {
      const results = ml.json.products || ml.json.results;
      blocks.push(
        'Não achei ficha pronta. Achados de produto (demo):\n' +
          results
            .slice(0, 4)
            .map((x) => `· **${x.title}** — ${x.price != null ? `US$ ${x.price}` : '—'}`)
            .join('\n')
      );
      sources.push({ name: ml.toolName, ms: ml.ms, note: 'fallback' });
    }
  }

  if (!blocks.length) {
    return {
      ...missAnswer(subject, { tried: ['wiki', 'DNS', 'GitHub', 'web'] }),
      sources,
      // sem entidade de board / sem salvar — miss é miss
      entities: undefined,
      canSaveKnowledge: false,
      knowledgeDraft: undefined,
    };
  }

  const productHit = products[0] || null;
  const displayName = known?.name || productHit?.name || subject;
  const sites = [
    ...(known?.site ? [known.site] : []),
    ...(online.sites || []),
  ].filter((v, i, a) => v && a.indexOf(v) === i);
  const site = sites[0];

  return {
    ok: true,
    title: `Sobre · ${displayName}`,
    answer: blocks.join('\n\n'),
    sources,
    intent: 'who_is',
    entities: {
      kind: productHit ? 'product' : 'brand',
      name: displayName,
      fantasy: displayName,
      sites,
      cnae: productHit?.category || undefined,
    },
    data: {
      product: productHit || undefined,
      brand: known || undefined,
      blurb: known?.blurb || productHit?.pitch || productHit?.description || '',
      tags: known?.tags || [],
      probedDomains: online.sites || [],
    },
    actions: [
      {
        id: 'create_lead',
        label: 'Criar lead',
        payload: {
          name: displayName,
          note: `Consulta: quem é ${subject}`,
          productId: productHit?.id,
          site,
        },
      },
      {
        id: 'pipeline',
        label: 'Colocar na esteira',
        payload: { name: displayName, productId: productHit?.id },
      },
      ...(site
        ? [
            {
              id: 'copy',
              label: 'Copiar site',
              kind: 'copy',
              value: site.startsWith('http') ? site : `https://${site}`,
            },
          ]
        : []),
    ],
    suggestions: [
      'Abre a ficha',
      'Vira lead',
      'Colocar na esteira',
      site ? `consulta domínio ${site}` : `domínio ${fold(subject).replace(/\s+/g, '')}.com`,
    ].filter(Boolean),
    followUps: [
      'Abre a ficha',
      'Salvar conhecimento',
      'Vira lead',
      'Colocar na esteira',
      site ? 'Copia o site' : null,
      site ? `consulta o site` : null,
    ].filter(Boolean),
    canSaveKnowledge: true,
    knowledgeDraft: {
      name: displayName,
      blurb:
        known?.blurb ||
        productHit?.pitch ||
        productHit?.description ||
        blocks.find((b) => /Site vivo|Wikipedia|GitHub/.test(b))?.split('\n')[1] ||
        '',
      site: site || '',
      tags: known?.tags || [],
      payload: {
        sources: sources.map((s) => s.name).filter(Boolean),
        probedDomains: online.sites || [],
      },
    },
  };
}

const UA = 'ZapFlowOS/1.0 Consulta (+https://zapflow.local)';

async function hitCatalog(id, input = '') {
  const tool = PUBLIC_API_CATALOG.find((c) => c.id === id);
  if (!tool) return { ok: false, error: `Ferramenta ${id} não encontrada.` };
  const param = String(input ?? tool.sampleInput ?? '').trim();
  if (String(tool.url).includes('{{input}}') && !param) {
    return {
      ok: false,
      toolId: id,
      toolName: tool.name,
      error: `Falta o parâmetro. Exemplo: ${tool.sampleInput || '…'}`,
      needInput: true,
      sampleInput: tool.sampleInput || '',
    };
  }
  const url = tool.url.replaceAll('{{input}}', encodeURIComponent(param));
  const headers = { ...(tool.headers || {}), 'User-Agent': UA };
  if (id === 'cat_binlist') headers.Accept = 'application/json';
  if (id === 'cat_github' || id === 'cat_github_repos') headers.Accept = 'application/vnd.github+json';
  const started = Date.now();
  try {
    const opts = { method: tool.method, headers, signal: AbortSignal.timeout(20000) };
    if (tool.method !== 'GET' && tool.bodyTemplate) {
      opts.body = tool.bodyTemplate.replaceAll('{{input}}', param);
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
    }
    const r = await fetch(url, opts);
    const text = await r.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return {
      ok: r.ok,
      status: r.status,
      ms: Date.now() - started,
      url,
      toolId: id,
      toolName: tool.name,
      json,
      text: text.slice(0, 5000),
      error: r.ok ? undefined : `HTTP ${r.status}`,
      input: param,
    };
  } catch (err) {
    return {
      ok: false,
      toolId: id,
      toolName: tool.name,
      error: err.message,
      ms: Date.now() - started,
      input: param,
    };
  }
}

function onlyDigits(s) {
  return String(s || '').replace(/\D/g, '');
}

function fold(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

function clip(s, n = 90) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

function lines(...parts) {
  return parts.filter((p) => p != null && String(p).trim() !== '').join('\n');
}

function summarizeJson(json, depth = 0) {
  if (json == null) return 'Sem dados.';
  if (typeof json !== 'object') return String(json);
  if (Array.isArray(json)) {
    if (!json.length) return '(lista vazia)';
    const head = json.slice(0, 12);
    return head
      .map((item, i) => {
        if (item == null) return `· ${i + 1}. —`;
        if (typeof item !== 'object') return `· ${item}`;
        const name =
          item.name ||
          item.nome ||
          item.title ||
          item.titulo ||
          item.razao_social ||
          item.fullName ||
          item.sigla ||
          item.codigo ||
          item.code ||
          item.date ||
          item.data ||
          item.product_name ||
          null;
        const extra =
          item.descricao ||
          item.description ||
          item.uf ||
          item.state ||
          item.valor ||
          item.bid ||
          item.codigoMunicipio ||
          null;
        if (name && extra) return `· **${clip(name, 48)}** — ${clip(extra, 70)}`;
        if (name) return `· **${clip(String(name), 70)}**`;
        return `· ${clip(JSON.stringify(item), 100)}`;
      })
      .join('\n') + (json.length > head.length ? `\n… +${json.length - head.length} itens` : '');
  }
  if (depth > 1) return clip(JSON.stringify(json), 160);
  const keys = Object.keys(json).slice(0, 14);
  return keys
    .map((k) => {
      const v = json[k];
      if (v == null) return `**${k}**: —`;
      if (typeof v !== 'object') return `**${k}**: ${clip(String(v), 100)}`;
      if (Array.isArray(v)) return `**${k}**: ${v.length} item(ns)`;
      return `**${k}**: ${clip(JSON.stringify(v), 90)}`;
    })
    .join('\n');
}

function formatCnpj(j) {
  if (!j) return 'Sem dados.';
  const socios = (j.qsa || []).slice(0, 4).map((s) => s.nome_socio || s.nome).filter(Boolean);
  return lines(
    `**${j.razao_social || j.nome || 'Empresa'}**`,
    j.nome_fantasia ? `Fantasia: ${j.nome_fantasia}` : null,
    `CNPJ: ${j.cnpj || '—'} · Situação: ${j.descricao_situacao_cadastral || j.situacao || '—'}`,
    j.cnae_fiscal_descricao ? `CNAE: ${j.cnae_fiscal_descricao}` : null,
    j.municipio || j.uf ? `Local: ${[j.logradouro || j.street, j.municipio || j.cidade, j.uf].filter(Boolean).join(' · ')}` : null,
    socios.length ? `Sócios: ${socios.join(', ')}` : null,
    j.capital_social != null ? `Capital: ${j.capital_social}` : null
  );
}

function formatCep(j) {
  if (!j || j.erro) return 'CEP não encontrado.';
  const loc = j.location?.coordinates;
  return lines(
    `**${j.street || j.logradouro || 'Logradouro'}**`,
    [j.neighborhood || j.bairro, j.city || j.localidade, j.state || j.uf].filter(Boolean).join(' · '),
    `CEP ${j.cep || ''}`,
    j.ibge != null && j.ibge !== ''
      ? `IBGE: ${
          typeof j.ibge === 'object'
            ? [j.ibge.city, j.ibge.state].filter(Boolean).join(' / ') || j.ibge.code || j.ibge.id || '—'
            : j.ibge
        }`
      : null,
    loc ? `Geo: ${loc.latitude}, ${loc.longitude}` : null
  );
}

/** Rotas explícitas: keywords (já fold) → catalog id + extractor de input + formatter */
const ROUTES = [
  {
    id: 'coingecko',
    catalogId: 'cat_coingecko',
    test: (l) => /\b(bitcoin|ethereum|solana|cripto|crypto|coingecko|btc|eth)\b/.test(l),
    input: () => '',
    format: (r) => {
      const j = r.json || {};
      return lines(
        j.bitcoin ? `**Bitcoin**: R$ ${j.bitcoin.brl} · US$ ${j.bitcoin.usd}` : null,
        j.ethereum ? `**Ethereum**: R$ ${j.ethereum.brl} · US$ ${j.ethereum.usd}` : null,
        j.solana ? `**Solana**: R$ ${j.solana.brl} · US$ ${j.solana.usd}` : null
      );
    },
    title: 'Cripto (CoinGecko)',
  },
  {
    id: 'bin',
    catalogId: 'cat_binlist',
    test: (l) => /\bbin\b|bandeira do cartao|cartao comeca/.test(l),
    input: (_l, q, d) => d.slice(0, 8) || '45717360',
    format: (r) =>
      lines(
        `**${r.json?.scheme || 'Cartão'}** · ${r.json?.type || ''} · ${r.json?.brand || ''}`,
        `Banco: ${r.json?.bank?.name || '—'}`,
        `País: ${r.json?.country?.name || '—'}`
      ),
    title: 'BIN do cartão',
  },
  {
    id: 'cambio',
    catalogId: 'cat_cambio',
    test: (l) =>
      /\b(dolar|euro|cotacao|cambio)\b/.test(l) &&
      !/\b(bitcoin|ethereum|solana|cripto|crypto|btc|eth)\b/.test(l),
    input: () => '',
    format: (r) => {
      const j = r.json || {};
      return ['USDBRL', 'EURBRL', 'BTCBRL']
        .map((k) => j[k])
        .filter(Boolean)
        .map((x) => `**${x.name}**: R$ ${x.bid} (var ${x.pctChange}%)`)
        .join('\n');
    },
    title: 'Câmbio ao vivo',
  },
  {
    id: 'bcb_selic',
    catalogId: 'cat_bcb_selic',
    test: (l) => /\b(selic diaria|sgs 11|bcb.*selic|banco central.*selic)\b/.test(l),
    input: () => '',
    format: (r) =>
      Array.isArray(r.json)
        ? r.json.map((x) => `· ${x.data}: **${x.valor}%**`).join('\n')
        : summarizeJson(r.json),
    title: 'BCB · SELIC diária',
  },
  {
    id: 'bcb_ipca',
    catalogId: 'cat_bcb_ipca',
    test: (l) => /\b(ipca mensal|sgs 433|bcb.*ipca|banco central.*ipca)\b/.test(l),
    input: () => '',
    format: (r) =>
      Array.isArray(r.json)
        ? r.json.map((x) => `· ${x.data}: **${x.valor}%**`).join('\n')
        : summarizeJson(r.json),
    title: 'BCB · IPCA mensal',
  },
  {
    id: 'bcb_ptax',
    catalogId: 'cat_bcb_ptax',
    test: (l) => /\b(ptax|moedas oficiais|olinda)\b/.test(l),
    input: () => '',
    format: (r) => {
      const list = r.json?.value || r.json || [];
      return Array.isArray(list)
        ? list
            .slice(0, 15)
            .map((m) => `· **${m.simbolo || m.symbol}** — ${m.nomeFormatado || m.name}`)
            .join('\n')
        : summarizeJson(r.json);
    },
    title: 'BCB · Moedas PTAX',
  },
  {
    id: 'taxas',
    catalogId: 'cat_taxas',
    test: (l) => /\b(selic|cdi|ipca|taxas?)\b/.test(l) && !/\bptax\b/.test(l),
    input: () => '',
    format: (r) =>
      Array.isArray(r.json)
        ? r.json.map((t) => `**${t.nome}**: ${t.valor}%`).join('\n')
        : summarizeJson(r.json),
    title: 'Taxas (SELIC / CDI / IPCA)',
  },
  {
    id: 'datajud',
    catalogId: null,
    test: (l, q, d) =>
      d.length === 20 ||
      /\b(processo|datajud|cnj|andamento|tjsp|trf|tst|stj)\b/.test(l) ||
      /\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}/.test(q),
    input: (_l, q, d) => {
      const m = q.match(/\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}/);
      const num = m ? onlyDigits(m[0]) : d.length === 20 ? d : '';
      return num;
    },
    run: async (input) => {
      if (!input || input.length !== 20) {
        return {
          ok: false,
          title: 'Processo CNJ',
          answer: 'Manda o número CNJ completo (20 dígitos). Ex: `0000832-35.2018.4.01.3202`',
          sources: [],
        };
      }
      const dj = await queryDataJudProcess(input);
      if (!dj.ok) {
        return {
          ok: false,
          title: 'Processo CNJ',
          answer: dj.error || 'Não achei no DataJud público.',
          sources: [{ name: 'CNJ DataJud', note: 'pode dar timeout/429' }],
        };
      }
      const moves = (dj.movimentos || [])
        .slice(0, 8)
        .map((m) => `· ${String(m.data || '').slice(0, 10)} — ${m.traducao || m.nome}`)
        .join('\n');
      const linked = attachProcessEntities(dj);
      const matchLines = linked.matches.length
        ? `\nJá na base\n${linked.matches.map((m) => `· ${m.name} (${m.phone}) — ${m.reason}`).join('\n')}`
        : '\nNenhum cliente com esse processo ainda.';
      return {
        ok: true,
        title: `Processo · ${dj.tribunal}`,
        answer: lines(
          `Nº ${dj.numeroProcesso}`,
          `Classe: ${dj.classe}`,
          `Órgão: ${dj.orgaoJulgador}`,
          `Grau / Formato: ${[dj.grau, dj.formato].filter(Boolean).join(' · ') || '—'}`,
          dj.assuntos?.length ? `Assuntos: ${dj.assuntos.join(', ')}` : null,
          '',
          dj.resumoCliente,
          moves ? `\nMovimentações\n${moves}` : null,
          matchLines,
          '\nDataJud público não traz nomes das partes (LGPD).'
        ),
        sources: [{ name: 'CNJ DataJud' }],
        data: dj,
        entities: linked.entities,
        matches: linked.matches,
        actions: linked.actions,
      };
    },
  },
  {
    id: 'cnpj',
    catalogId: null,
    test: (l, _q, d) => d.length === 14 || /\bcnpj\b/.test(l) || /\bempresa\b/.test(l) && /\b\d{8,}/.test(d),
    input: (_l, q, d) => {
      if (d.length === 14) return d;
      const m = q.match(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/);
      return onlyDigits(m?.[0] || '');
    },
    run: async (input) => dossierCnpj(input, hitCatalog),
    title: 'Dossiê CNPJ',
  },
  {
    id: 'cep',
    catalogId: 'cat_cep',
    test: (l, q, d) =>
      /\bcep\b/.test(l) ||
      /\d{5}-\d{3}/.test(q) ||
      (d.length === 8 && !/\bbin|cnpj|processo|isbn|ean|barras|cartao\b/.test(l)),
    input: (_l, q, d) => {
      if (d.length === 8) return d;
      const m = q.match(/\d{5}-?\d{3}/);
      return onlyDigits(m?.[0] || '');
    },
    format: (r) => formatCep(r.json),
    fallbackIds: ['cat_viacep'],
    title: 'Consulta CEP',
  },
  {
    id: 'ddd',
    catalogId: 'cat_ddd',
    test: (l) => /\bddd\b/.test(l),
    input: (_l, q, d) => (q.match(/\b(\d{2})\b/) || [])[1] || d.slice(0, 2),
    format: (r) => {
      const cities = (r.json?.cities || []).slice(0, 16).join(', ');
      return lines(
        `Estado: **${r.json?.state || '—'}**`,
        cities ? `Cidades: ${cities}${(r.json?.cities || []).length > 16 ? '…' : ''}` : null
      );
    },
    title: 'Consulta DDD',
  },
  {
    id: 'dominio',
    catalogId: null,
    test: (l, q) =>
      /\b(dominio|registro\.br|whois|rdap)\b/.test(l) ||
      (/\b(site|dns|ssl)\b/.test(l) && /([a-z0-9-]+\.[a-z]{2,})/i.test(q)) ||
      /\b[a-z0-9-]+\.(?:com\.br|com|net|org|io|app)\b/.test(l) &&
        !/\b(github|wikipedia|httpbin|mercado)\b/.test(l),
    input: (_l, q) => {
      const m =
        q.match(/([a-z0-9-]+\.(?:com\.)?br)/i) ||
        q.match(/([a-z0-9-]+\.[a-z]{2,}(?:\.[a-z]{2,})?)/i);
      return (m?.[1] || '').toLowerCase();
    },
    run: async (input) => dossierDomain(input, hitCatalog),
    title: 'Dossiê domínio',
  },
  {
    id: 'banco',
    catalogId: 'cat_bancos',
    test: (l) => /\bbanco\b|\bcompe\b|codigo do banco/.test(l),
    input: (_l, q) => (q.match(/\b(\d{1,3})\b/) || [])[1] || '260',
    format: (r) =>
      lines(
        `**${r.json?.fullName || r.json?.name || 'Banco'}**`,
        `Código: ${r.json?.code} · ISPB: ${r.json?.ispb || '—'}`
      ),
    title: 'Banco (COMPE)',
  },
  {
    id: 'pix',
    catalogId: 'cat_pix_participantes',
    test: (l) => /\bpix\b|participantes.*(pix|banco)/.test(l),
    input: () => '',
    format: (r) => {
      const list = Array.isArray(r.json) ? r.json.slice(0, 15) : [];
      return list.map((p) => `· **${p.nome || p.name}** (${p.ispb || p.codigo_ispb || '—'})`).join('\n');
    },
    title: 'Participantes Pix',
  },
  {
    id: 'fipe_motos',
    catalogId: 'cat_fipe_motos',
    test: (l) => /\bfipe\b/.test(l) && /\bmoto/.test(l),
    input: () => '',
    format: (r) => summarizeJson(r.json),
    title: 'FIPE · Motos',
  },
  {
    id: 'fipe_caminhoes',
    catalogId: 'cat_fipe_caminhoes',
    test: (l) => /\bfipe\b/.test(l) && /\bcaminh/.test(l),
    input: () => '',
    format: (r) => summarizeJson(r.json),
    title: 'FIPE · Caminhões',
  },
  {
    id: 'fipe',
    catalogId: 'cat_fipe',
    test: (l) => /\bfipe\b|tabela fipe|marcas.*(carro|auto)/.test(l),
    input: () => '',
    format: (r) => summarizeJson(r.json),
    title: 'FIPE · Carros',
  },
  {
    id: 'feriados',
    catalogId: 'cat_feriados',
    test: (l) => /\bferiado/.test(l),
    input: (_l, q) => (q.match(/\b(20\d{2})\b/) || [])[1] || String(new Date().getFullYear()),
    format: (r) =>
      Array.isArray(r.json) ? r.json.map((f) => `· ${f.date} — ${f.name}`).join('\n') : summarizeJson(r.json),
    title: 'Feriados nacionais',
  },
  {
    id: 'clima',
    catalogId: 'cat_clima',
    test: (l) => /\bclima\b|\btemperatura\b|\bprevisao do tempo\b/.test(l),
    input: () => '',
    format: (r) => {
      const w = r.json?.current_weather;
      return w
        ? `Temperatura: **${w.temperature}°C** · Vento: ${w.windspeed} km/h · Código: ${w.weathercode}`
        : summarizeJson(r.json);
    },
    title: 'Clima (Open-Meteo)',
  },
  {
    id: 'cptec',
    catalogId: 'cat_cptec',
    test: (l) => /\bcptec\b|\binpe\b|cidade.*(clima|tempo|meteor)/.test(l),
    input: (_l, q) =>
      q
        .replace(/.*(cptec|inpe|cidade)\s*/i, '')
        .replace(/[?:]/g, '')
        .trim() || 'Sao Paulo',
    format: (r) => summarizeJson(r.json),
    title: 'CPTEC · Cidades',
  },
  {
    id: 'isbn',
    catalogId: 'cat_isbn',
    test: (l, _q, d) => /\bisbn\b/.test(l) || (d.length === 13 && /^97[89]/.test(d)),
    input: (_l, q, d) => onlyDigits((q.match(/\b97[89][\d-]{10,}\b/) || [])[0] || d),
    format: (r) =>
      lines(
        `**${r.json?.title || r.json?.titulo || 'Livro'}**`,
        (r.json?.authors || r.json?.autores || []).join(', ') || null,
        `Editora: ${r.json?.publisher || r.json?.editora || '—'}`
      ),
    title: 'ISBN',
  },
  {
    id: 'ean',
    catalogId: 'cat_ean',
    test: (l, _q, d) => /\bean\b|codigo de barras|barras/.test(l) || (d.length === 13 && !/^97[89]/.test(d)),
    input: (_l, _q, d) => (d.length >= 8 ? d : ''),
    format: (r) => {
      const p = r.json?.product;
      return p
        ? lines(`**${p.product_name || 'Produto'}**`, `Marca: ${p.brands || '—'}`, `Qtd: ${p.quantity || '—'}`)
        : 'Produto não encontrado.';
    },
    title: 'Código de barras (EAN)',
  },
  {
    id: 'github',
    catalogId: 'cat_github',
    test: (l) => /\bgithub\b/.test(l),
    input: (_l, q) => {
      const fromUrl = (q.match(/github\.com\/([a-z0-9-]+)/i) || [])[1];
      if (fromUrl) return fromUrl;
      const after = (q.match(/\bgithub\b\s+@?([a-z0-9-]{2,39})/i) || [])[1];
      if (after) return after;
      return (q.match(/@([a-z0-9-]{2,39})/i) || [])[1] || '';
    },
    format: (r) =>
      lines(
        `**${r.json?.name || r.json?.login}**`,
        `@${r.json?.login} · ${r.json?.bio || 'sem bio'}`,
        `Repos: ${r.json?.public_repos} · Seguidores: ${r.json?.followers}`
      ),
    title: 'GitHub',
  },
  {
    id: 'geo',
    catalogId: 'cat_geo',
    test: (l) => /\bendereco\b|\bgeocod|\bonde fica\b|\blocaliza|coordenad/.test(l),
    input: (_l, q) =>
      q.replace(/.*(endere[cç]o|onde fica|localiza|geocod|coordenad)\w*\s*(de|do|da)?\s*/i, '').trim() || q,
    format: (r) => {
      const hit = Array.isArray(r.json) ? r.json[0] : null;
      return hit ? lines(`**${hit.display_name}**`, `Lat: ${hit.lat} · Lon: ${hit.lon}`) : 'Endereço não encontrado.';
    },
    title: 'Geocodificação',
  },
  {
    id: 'ncm',
    catalogId: 'cat_ncm',
    test: (l) => /\bncm\b/.test(l),
    input: (_l, q) => q.replace(/.*\bncm\b/i, '').replace(/[:?]/g, '').trim() || 'computador',
    format: (r) => summarizeJson(r.json),
    title: 'Tabela NCM',
  },
  {
    id: 'cnae',
    catalogId: 'cat_cnae',
    test: (l) => /\bcnae\b/.test(l),
    input: (_l, q, d) => d || q.replace(/.*\bcnae\b/i, '').replace(/[:?\s]/g, '').trim() || '62015',
    format: (r) => summarizeJson(r.json),
    title: 'CNAE (IBGE)',
  },
  {
    id: 'cvm',
    catalogId: 'cat_cvm',
    test: (l) => /\bcvm\b|corretora/.test(l),
    input: () => '',
    format: (r) => summarizeJson(r.json),
    title: 'Corretoras CVM',
  },
  {
    id: 'estados',
    catalogId: 'cat_ibge_estados',
    test: (l) => /\bestados\b|\bufs\b|unidades federativas/.test(l),
    input: () => '',
    format: (r) =>
      Array.isArray(r.json)
        ? r.json
            .slice()
            .sort((a, b) => String(a.sigla).localeCompare(String(b.sigla)))
            .map((e) => `· **${e.sigla}** — ${e.nome}`)
            .join('\n')
        : summarizeJson(r.json),
    title: 'Estados (IBGE)',
  },
  {
    id: 'municipios',
    catalogId: 'cat_ibge_municipios',
    test: (l) => /\bmunicipio|\bcidades (de|do|da)?\s*[a-z]{2}\b|\bcidades de\b/.test(l),
    input: (_l, q) => {
      const uf = (q.match(/\b([A-Za-z]{2})\b/) || [])[1];
      return (uf || 'SP').toUpperCase();
    },
    format: (r) => {
      const list = Array.isArray(r.json) ? r.json : [];
      return (
        list
          .slice(0, 20)
          .map((m) => `· ${m.nome}`)
          .join('\n') + (list.length > 20 ? `\n… +${list.length - 20} municípios` : '')
      );
    },
    title: 'Municípios (IBGE)',
  },
  {
    id: 'nomes',
    catalogId: 'cat_ibge_nomes',
    test: (l) => /\bfrequencia de nome|\bnome ibge\b|\bcenso.*nome|\bnomes no brasil\b/.test(l) || /\bibge\b/.test(l) && /\bnome/.test(l),
    input: (_l, q) =>
      q
        .replace(/.*(nome|nomes|frequencia|ibge)\s*/i, '')
        .replace(/[?:]/g, '')
        .trim()
        .split(/\s+/)[0] || 'matheus',
    format: (r) => summarizeJson(r.json),
    title: 'Frequência de nomes (IBGE)',
  },
  {
    id: 'pncp',
    catalogId: 'cat_pncp',
    test: (l) => /\bpncp\b|licitac|compras publicas|pregao/.test(l),
    input: () => '',
    format: (r) => summarizeJson(r.json),
    title: 'PNCP · Licitações',
  },
  {
    id: 'deputados',
    catalogId: 'cat_camara_deputados',
    test: (l) => /\bdeputad/.test(l),
    input: () => '',
    format: (r) => {
      const list = r.json?.dados || r.json || [];
      return Array.isArray(list)
        ? list
            .slice(0, 12)
            .map((d) => `· **${d.nome}** — ${d.siglaPartido}/${d.siglaUf}`)
            .join('\n')
        : summarizeJson(r.json);
    },
    title: 'Deputados (Câmara)',
  },
  {
    id: 'pls',
    catalogId: 'cat_camara_pls',
    test: (l) => /\bprojetos? de lei\b|\bproposic|\b\bpls?\b/.test(l) && /\b(camara|lei|propos)/.test(l) || /\bproposicoes\b|\bpl\b/.test(l) && /\bcamara|lei\b/.test(l),
    input: () => '',
    format: (r) => {
      const list = r.json?.dados || r.json || [];
      return Array.isArray(list)
        ? list
            .slice(0, 10)
            .map((p) => `· **${p.siglaTipo} ${p.numero}/${p.ano}** — ${clip(p.ementa, 80)}`)
            .join('\n')
        : summarizeJson(r.json);
    },
    title: 'Projetos de Lei',
  },
  {
    id: 'senado',
    catalogId: 'cat_senado',
    test: (l) => /\bsenad/.test(l),
    input: () => '',
    format: (r) => summarizeJson(r.json),
    title: 'Senado Federal',
  },
  {
    id: 'webhook',
    catalogId: 'cat_webhook',
    test: (l) => /\bwebhook\b|\bn8n\b|\bmake\b/.test(l),
    input: (_l, q) => q.replace(/.*(webhook|n8n|make)\s*/i, '').trim() || 'teste',
    format: (r) =>
      r.ok
        ? `Webhook demo OK (httpbin).\nTroque a URL na Biblioteca pelo seu n8n/Make/ERP.\n\n${summarizeJson(r.json)}`
        : r.error || 'Falha no webhook demo.',
    title: 'Webhook (demo)',
  },
  {
    id: 'banks_all',
    catalogId: 'cat_banks_all',
    test: (l) => /\blista (de )?bancos\b|\btodos os bancos\b|\bbancos brasileiros\b/.test(l),
    input: () => '',
    format: (r) => {
      const list = Array.isArray(r.json) ? r.json.filter((b) => b.code != null).slice(0, 20) : [];
      return list.map((b) => `· **${b.code}** — ${b.fullName || b.name}`).join('\n') + '\n… (lista completa na API)';
    },
    title: 'Bancos (lista)',
  },
  {
    id: 'ip_geo',
    catalogId: 'cat_ip_geo',
    test: (l) => /\bip\b|geolocal|geoip|onde fica o ip/.test(l),
    input: (_l, q) => (q.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/) || [])[0] || '8.8.8.8',
    format: (r) =>
      lines(
        `**${r.json?.city || '—'}, ${r.json?.regionName || ''} — ${r.json?.country || ''}**`,
        `IP: ${r.json?.query} · ISP: ${r.json?.isp || '—'}`,
        r.json?.lat != null ? `Geo: ${r.json.lat}, ${r.json.lon}` : null
      ),
    title: 'Geolocalização por IP',
  },
  {
    id: 'acoes',
    catalogId: 'cat_awesome_acoes',
    test: (l) => /\b(acao|ações|acoes|ticker|petr4|vale3|itub4|b3)\b/.test(l),
    input: (_l, q) => {
      const t = (q.match(/\b([A-Z]{4}\d)\b/i) || [])[1];
      return (t || 'PETR4').toUpperCase();
    },
    format: (r) => {
      const meta = r.json?.chart?.result?.[0]?.meta;
      return meta
        ? lines(
            `**${meta.symbol}** · ${meta.exchangeName || 'B3'}`,
            `Preço: R$ ${meta.regularMarketPrice}`,
            meta.previousClose != null ? `Fech. ant.: R$ ${meta.previousClose}` : null,
            meta.currency ? `Moeda: ${meta.currency}` : null
          )
        : summarizeJson(r.json);
    },
    title: 'Ação B3',
  },
  {
    id: 'wikipedia',
    catalogId: 'cat_wikipedia',
    test: (l) => /\bwikipedia\b|\bwiki\b|\bresumo (sobre|de)\b/.test(l),
    input: (_l, q) =>
      q
        .replace(/.*(wikipedia|wiki|resumo (sobre|de))\s*/i, '')
        .trim()
        .replace(/\s+/g, '_') || 'São_Paulo',
    format: (r) =>
      lines(`**${r.json?.title || '—'}**`, r.json?.extract || r.json?.description || summarizeJson(r.json)),
    title: 'Wikipedia',
  },
  {
    id: 'dns',
    catalogId: 'cat_dns_google',
    test: (l) => /\bdns\b|\bresolve\b|\bip do (site|dominio)/.test(l),
    input: (_l, q) => (q.match(/([a-z0-9.-]+\.[a-z]{2,})/i) || [])[1] || 'google.com',
    format: (r) => {
      const ans = r.json?.Answer || [];
      return ans.length
        ? ans.map((a) => `· ${a.name} → **${a.data}** (TTL ${a.TTL})`).join('\n')
        : summarizeJson(r.json);
    },
    title: 'DNS',
  },
  {
    id: 'pais',
    catalogId: 'cat_restcountries_code',
    test: (l) => /\bpais\b|\bcountry\b|\brest countries\b|\bddi\b/.test(l),
    input: (_l, q) => {
      const raw = q.replace(/.*(pais|country|ddi)\s*(de|do|da)?\s*/i, '').trim();
      const map = {
        brasil: 'BR', brazil: 'BR', portugal: 'PT', argentina: 'AR', uruguai: 'UY',
        chile: 'CL', colombia: 'CO', mexico: 'MX', espanha: 'ES', franca: 'FR',
        alemanha: 'DE', italia: 'IT', japao: 'JP', china: 'CN', canada: 'CA',
        'estados unidos': 'US', eua: 'US', usa: 'US', 'reino unido': 'GB', uk: 'GB',
      };
      const k = fold(raw);
      if (map[k]) return map[k];
      if (/^[a-z]{2}$/i.test(raw)) return raw.toUpperCase();
      return 'BR';
    },
    format: (r) => {
      const c = Array.isArray(r.json) ? r.json[0] : r.json;
      if (!c) return 'País não encontrado.';
      const nome = c.nome?.abreviado || c.name?.common || c.name || '—';
      const iso = c.id?.['ISO-3166-1-ALPHA-2'] || c.cca2 || '—';
      const capital = c.governo?.capital?.nome || (Array.isArray(c.capital) ? c.capital.join(', ') : '—');
      const regiao = c.localizacao?.regiao?.nome || c.region || '—';
      const moedas = Array.isArray(c['unidades-monetarias'])
        ? c['unidades-monetarias'].map((m) => m.nome).join(', ')
        : c.currencies
          ? Object.keys(c.currencies).join(', ')
          : '—';
      const linguas = Array.isArray(c.linguas) ? c.linguas.map((l) => l.nome).join(', ') : '';
      return lines(
        `**${nome}** (${iso})`,
        `Região: ${regiao} · Capital: ${capital}`,
        `Moeda: ${moedas}${linguas ? ` · Idioma: ${linguas}` : ''}`
      );
    },
    title: 'País (IBGE)',
  },
  {
    id: 'fuso',
    catalogId: 'cat_worldtime',
    test: (l) => /\bfuso\b|\btimezone\b|\bhorario (em|de)\b|\bworldtime\b|\btimeapi\b/.test(l),
    input: (_l, q) => {
      const tz = (q.match(/([A-Za-z]+\/[A-Za-z_]+)/) || [])[1];
      return tz || 'America/Sao_Paulo';
    },
    format: (r) =>
      lines(
        `**${r.json?.timeZone || r.json?.timezone || '—'}**`,
        `Agora: ${r.json?.dateTime || r.json?.datetime || '—'}`,
        r.json?.dayOfWeek || r.json?.day_of_week
          ? `Dia: ${r.json?.dayOfWeek || r.json?.day_of_week}`
          : null
      ),
    title: 'Fuso horário',
  },
  {
    id: 'minhareceita',
    catalogId: 'cat_minhareceita',
    test: (l) => /\bminha receita\b/.test(l),
    input: (_l, q, d) => (d.length === 14 ? d : onlyDigits((q.match(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/) || [])[0] || '')),
    format: (r) => formatCnpj(r.json),
    title: 'Minha Receita · CNPJ',
  },
  {
    id: 'ssl',
    catalogId: 'cat_crtsh',
    test: (l) => /\bssl\b|\bcertificado\b|\bcrt\.sh\b/.test(l),
    input: (_l, q) => (q.match(/([a-z0-9.-]+\.[a-z]{2,})/i) || [])[1] || 'example.com',
    format: (r) => {
      const list = Array.isArray(r.json) ? r.json.slice(0, 8) : [];
      return list.length
        ? list.map((c) => `· ${c.common_name || c.name_value} — ${String(c.not_before || '').slice(0, 10)}`).join('\n')
        : summarizeJson(r.json);
    },
    title: 'Certificados SSL',
  },
  {
    id: 'libras',
    catalogId: 'cat_awesome_gbp',
    test: (l) => /\blibra\b|\bgbp\b/.test(l),
    input: () => '',
    format: (r) => {
      const x = r.json?.GBPBRL;
      return x ? `**${x.name}**: R$ ${x.bid} (var ${x.pctChange}%)` : summarizeJson(r.json);
    },
    title: 'Libra / Real',
  },
  {
    id: 'ml',
    catalogId: 'cat_ml_search',
    test: (l) =>
      /\bmercado livre\b|\bdummyjson\b|\bml\b.*\b(preco|produto)|preco de mercado|buscar produto/.test(l),
    input: (_l, q) =>
      q.replace(/.*(mercado livre|preco de mercado|dummyjson|buscar produto|produto)\s*/i, '').trim() ||
      'phone',
    format: (r) => {
      const results = r.json?.products || r.json?.results || [];
      return results.length
        ? results
            .slice(0, 5)
            .map((x) => `· **${x.title}** — ${x.price != null ? `US$ ${x.price}` : '—'}`)
            .join('\n')
        : summarizeJson(r.json);
    },
    title: 'Busca produto',
  },
  {
    id: 'email_descartavel',
    catalogId: 'cat_disposable_email',
    test: (l) => /\b(email|e-mail).*(descartavel|temporario|fake)|mailinator|kickbox/.test(l),
    input: (_l, q) => (q.match(/[\w.+-]+@[\w.-]+\.\w+/i) || [])[0] || 'teste@mailinator.com',
    format: (r) =>
      r.json?.disposable === true
        ? '⚠️ E-mail **descartável** — risco no cadastro.'
        : r.json?.disposable === false
          ? 'OK · E-mail parece permanente.'
          : summarizeJson(r.json),
    title: 'E-mail descartável?',
  },
  {
    id: 'encurtar',
    catalogId: 'cat_isgd',
    test: (l) => /\bencurtar\b|\blink curto\b|\bis\.gd\b/.test(l),
    input: (_l, q) => (q.match(/https?:\/\/\S+/i) || [])[0] || 'https://example.com',
    format: (r) => (r.json?.shorturl ? `**${r.json.shorturl}**` : summarizeJson(r.json)),
    title: 'Encurtar URL',
  },
  {
    id: 'nager',
    catalogId: 'cat_nager_holidays',
    test: (l) => /\bnager\b|feriados (internacionais|eua|usa|argentina)/.test(l),
    input: (_l, q) => (q.match(/\b(20\d{2})\b/) || [])[1] || '2026',
    format: (r) =>
      Array.isArray(r.json)
        ? r.json.slice(0, 12).map((f) => `· ${f.date} — ${f.localName || f.name}`).join('\n')
        : summarizeJson(r.json),
    title: 'Feriados (Nager)',
  },
  {
    id: 'who_is',
    catalogId: 'cat_wikipedia',
    test: (l) =>
      /\b(quem e|quem é|o que e|o que é|o q e|oq e|oq é|como e|como é|who is|what is|whats|who'?s)\b/.test(
        l
      ) ||
      /\b(me fala (d[aeo]|sobre)|conhece|ja ouviu falar|já ouviu falar|info sobre|dados d[aeo]|ficha d[aeo]|dossi[eê]\s+\w)\b/.test(
        l
      ),
    input: (_l, q) => extractWhoSubject(q),
    run: async (input) => runWhoIs(input),
    title: 'Quem / o quê',
  },
];

const GENERIC_TOKENS = new Set([
  'que',
  'para',
  'pra',
  'com',
  'uma',
  'uns',
  'das',
  'dos',
  'pelo',
  'pela',
  'isso',
  'aqui',
  'tudo',
  'lista',
  'consulta',
  'consultar',
  'api',
  'apis',
  'dado',
  'dados',
  'publico',
  'publicos',
  'buscar',
  'busca',
  'mostrar',
  'quero',
  'pode',
  'posso',
  'fazer',
  'sobre',
]);

function isCrmAgendaQuestion(lower) {
  return /\b(agenda|reuni\w*|compromisso|marcar reun\w*|na agenda)\b/.test(lower);
}

function catalogKeywordHit(lower) {
  // Agenda CRM ≠ feriados/clima do catálogo
  if (isCrmAgendaQuestion(lower)) return null;
  const tokens = lower
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && !GENERIC_TOKENS.has(t));
  if (!tokens.length) return null;
  let best = null;
  for (const item of PUBLIC_API_CATALOG) {
    const hay = fold(`${item.id} ${item.name} ${item.category} ${item.description}`);
    let score = 0;
    for (const t of tokens) {
      if (hay.includes(t)) score += t.length > 4 ? 2 : 1;
    }
    if (!best || score > best.score) best = { item, score };
  }
  return best && best.score >= 3 ? best.item : null;
}

function detectRoute(raw) {
  const q = String(raw || '').trim();
  const lower = fold(q);
  const digits = onlyDigits(q);
  // Bloqueia catálogo/corpus quando a pergunta é agenda CRM
  if (isCrmAgendaQuestion(lower)) return null;
  for (const route of ROUTES) {
    if (route.test(lower, q, digits)) return { route, q, lower, digits };
  }

  // Corpus / PT torto / EN → intent → rota
  const uttered = matchUtterance(q);
  if (uttered) {
    const routeId =
      INTENT_ROUTE_ID[uttered.id] ||
      (String(uttered.id).startsWith('auto_') ? uttered.id : null);
    if (routeId === 'who_is') {
      const route = ROUTES.find((r) => r.id === 'who_is');
      if (route) {
        return {
          route: {
            ...route,
            input: () => uttered.subject || extractWhoSubject(q),
          },
          q,
          lower,
          digits,
        };
      }
    } else if (routeId && !String(routeId).startsWith('auto_')) {
      const route = ROUTES.find((r) => r.id === routeId);
      if (route) return { route, q, lower, digits };
    } else if (uttered.catalogId) {
      const item = PUBLIC_API_CATALOG.find((c) => c.id === uttered.catalogId);
      if (item) {
        return {
          route: {
            id: `auto_${item.id}`,
            catalogId: item.id,
            test: () => true,
            input: () => item.sampleInput || '',
            format: (r) => summarizeJson(r.json) || r.text || (r.ok ? 'OK' : r.error),
            title: item.name,
          },
          q,
          lower,
          digits,
        };
      }
    }
  }

  const hit = catalogKeywordHit(lower);
  if (hit) {
    return {
      route: {
        id: `auto_${hit.id}`,
        catalogId: hit.id,
        test: () => true,
        input: () => hit.sampleInput || '',
        format: (r) => {
          if (r.ok && r.json == null && r.status === 200) {
            return `OK · ${hit.name}\nURL: ${r.url}\n_(resposta binária/imagem — abra a URL)_`;
          }
          return summarizeJson(r.json) || r.text || 'Sem corpo.';
        },
        title: hit.name,
      },
      q,
      lower,
      digits,
    };
  }
  return null;
}

async function executeRoute(match) {
  const { route, q, lower, digits } = match;
  if (route.run) return route.run(route.input(lower, q, digits));

  let input = route.input(lower, q, digits);
  let r = await hitCatalog(route.catalogId, input);
  if (!r.ok && route.fallbackIds) {
    for (const fid of route.fallbackIds) {
      const alt = await hitCatalog(fid, input);
      if (alt.ok) {
        r = alt;
        break;
      }
    }
  }
  if (r.needInput) {
    return {
      ok: false,
      title: route.title,
      answer: r.error,
      sources: [{ name: r.toolName }],
      suggestions: r.sampleInput ? [r.sampleInput] : [],
    };
  }
  return {
    ok: Boolean(r.ok),
    title: route.title,
    answer: r.ok ? route.format(r) || summarizeJson(r.json) || r.text : r.error || 'Falha na consulta.',
    sources: [{ name: r.toolName, toolId: r.toolId, ms: r.ms }],
    data: r.json,
    intent: route.id,
  };
}

function isHelpIntent(lower) {
  const l = String(lower || '').trim();
  if (!l) return false;
  if (/\b(ele|ela|dele|dela|cliente|lead|contato)\b/.test(l)) return false;
  if (/^(ajuda|help|lista|menu|capacidades|tudo|apis?|biblioteca)$/.test(l)) return true;
  if (/^(o que|oque)\b/.test(l) && /\b(consulta|consultar|perguntar|usar|fazer|pedir)\b/.test(l)) return true;
  if (/\bo que\b/.test(l) && /\b(da|dá|posso|pode|consigo)\b/.test(l)) return true;
  if (/o que (da|dá|pode) (pra|para)/.test(l)) return true;
  if (/lista (de )?(apis|ferramentas)|mostrar tudo|todas as apis|o que (eu )?posso/.test(l)) return true;
  return false;
}

function helpAnswer() {
  return {
    ok: true,
    title: 'Consulta',
    answer: lines(
      'Pergunta em português. Eu puxo dado público e amarro no CRM.',
      '',
      'Empresa → CNPJ',
      'Endereço → CEP ou rua',
      'Justiça → número do processo',
      'Site → domínio',
      'Dinheiro → dólar, SELIC, ação, bitcoin',
      '',
      'Depois disso dá pra seguir no mesmo assunto: sócios, telefone, lead, esteira.',
      'Pra trocar, manda outro dado. Sem cardápio gigante aqui.'
    ),
    sources: [],
    suggestions: [],
    intent: 'help',
  };
}

function answerFromOpsContext(question, context = {}) {
  const entities = context.entities || {};
  const company = context.data?.company || {};
  const matches = Array.isArray(context.matches) ? context.matches : [];
  if (!entities || (!entities.cnpj && !entities.sites?.length && !entities.processNumber && !entities.name)) {
    return null;
  }

  // Camada brain primeiro (resumo, capital, risco, próximos passos…)
  const brain = answerBrainFollowup(question, context);
  if (brain) return brain;

  const l = fold(question);
  const name = entities.fantasy || entities.name || 'esta operação';

  const pack = (title, answer) => ({
    ok: true,
    title,
    answer,
    intent: 'ops_context',
    entities,
    data: context.data,
    matches,
    actions: context.actions || [],
    followUps: decorateOpsResult({ entities, data: context.data, matches }).followUps,
    sources: [{ name: 'Contexto da operação aberta', note: 'ok' }],
  });

  if (/\bsocio|sócio|quadro|diretor|pessoas|quem (manda|controla|e o dono|é o dono)\b/.test(l)) {
    const socios = company.socios || [];
    if (!socios.length) {
      return pack(`Sócios · ${name}`, 'As fontes públicas não trouxeram quadro societário.');
    }
    return pack(
      `Sócios · ${name}`,
      lines(
        name,
        ...socios.map((s) => `· ${s.nome}${s.qual ? ` — ${s.qual}` : ''}`)
      )
    );
  }

  if (/\b(telefone|whatsapp|email|e-mail|contato|fone|celular|zap)\b/.test(l)) {
    return pack(
      `Contatos · ${name}`,
      lines(
        (entities.phones || []).length
          ? `Telefone: ${(entities.phones || []).join(' · ')}`
          : 'Telefone público: não veio',
        (entities.emails || []).length
          ? `E-mail: ${(entities.emails || []).join(' · ')}`
          : 'E-mail público: não veio',
        (entities.sites || []).length ? `Site: ${(entities.sites || []).join(' · ')}` : null
      )
    );
  }

  if (/\b(endereco|endereço|onde fica|cep|cidade|local|mapa)\b/.test(l)) {
    return pack(
      `Endereço · ${name}`,
      lines(
        entities.address || 'Endereço não informado',
        [entities.city, entities.uf].filter(Boolean).join(' / ') || null,
        entities.cep ? `CEP ${entities.cep}` : null
      )
    );
  }

  if (/\b(cnae|atividade|natureza|porte|abertura|ramo|segmento)\b/.test(l)) {
    return pack(
      `Atividade · ${name}`,
      lines(
        entities.cnae ? `CNAE: ${entities.cnae}` : null,
        company.natureza ? `Natureza: ${company.natureza}` : null,
        company.porte ? `Porte: ${company.porte}` : null,
        company.abertura ? `Abertura: ${company.abertura}` : null,
        (company.secundarias || []).length
          ? `Secundárias:\n${company.secundarias
              .slice(0, 5)
              .map((s) => `· ${s}`)
              .join('\n')}`
          : null
      )
    );
  }

  if (/\b(base|crm|ficha|cliente|ja (ta|está|esta)|já (ta|está|esta))\b/.test(l)) {
    if (!matches.length) {
      return pack(
        `CRM · ${name}`,
        'Não está na base. Dá pra criar lead ou colocar na esteira — é só pedir.'
      );
    }
    return pack(
      `CRM · ${name}`,
      lines(
        'Na base:',
        ...matches.map((m) => `· ${m.name} · ${m.phone}${m.stage ? ` · ${m.stage}` : ''} — ${m.reason}`)
      )
    );
  }

  if (/\b(cnpj|documento)\b/.test(l) && entities.cnpj) {
    return pack(`CNPJ · ${name}`, `${entities.cnpj} · ${entities.situation || '—'}`);
  }

  if (!detectRoute(question)) {
    return {
      ok: true,
      title: `Sobre · ${name}`,
      answer: lines(
        `Ainda em **${name}**.`,
        'Sócios, site, contato, lead, esteira — ou manda outro CNPJ/domínio/processo pra trocar.'
      ),
      intent: 'chat_react',
      entities,
      data: context.data,
      matches,
      actions: context.actions || [],
      followUps: decorateOpsResult({ entities, data: context.data, matches }).followUps,
      sources: [],
    };
  }
  return null;
}

const WELL_KNOWN_SITES = {
  facebook: 'facebook.com',
  face: 'facebook.com',
  fb: 'facebook.com',
  instagram: 'instagram.com',
  insta: 'instagram.com',
  ig: 'instagram.com',
  whatsapp: 'whatsapp.com',
  google: 'google.com',
  youtube: 'youtube.com',
  linkedin: 'linkedin.com',
  twitter: 'x.com',
  x: 'x.com',
  tiktok: 'tiktok.com',
  notholy: 'notholy.com',
  korely: 'deidegraca.com.br',
};

function parseSiteQuestion(raw) {
  const q = String(raw || '').trim();
  const l = fold(q);
  const m =
    l.match(
      /^(?:qual\s+)?(?:(?:e|é)\s+)?(?:o\s+)?(?:site|dominio|domínio|url|link)\s+(?:oficial\s+)?(?:d[aeo]|do|da)\s+(.+)$/
    ) ||
    l.match(/^(?:site|dominio|domínio|url)\s+(?:d[aeo]|do|da)\s+(.+)$/) ||
    l.match(/^onde\s+(?:fica|acho)\s+(?:o\s+)?(?:site|dominio|domínio)\s+(?:d[aeo])?\s*(.+)$/);
  if (!m?.[1]) return null;
  const subject = cleanSubjectNoise(m[1]);
  if (subject.length < 2) return null;
  return subject;
}

export async function consultQuery(question, context = null) {
  const raw = String(question || '').trim();
  if (!raw) return { ok: false, answer: 'Manda a pergunta.', sources: [] };

  const { question: q, corrected, from } = fixTypos(raw);
  const helpish = fold(q);

  // Salvar aprendizado (memória permanente ≠ knowledge de marca)
  if (
    /\b(salvar|salva|grava|registre|registrar)\s+(um\s+)?(aprendizado|learning|memoria|memória|insight)\b/.test(
      helpish
    ) ||
    /^aprendizado\s*:/.test(helpish)
  ) {
    const body =
      q.replace(
        /^(?:salvar|salva|grava|registre|registrar)\s+(?:um\s+)?(?:aprendizado|learning|memoria|memória|insight)\s*:?\s*/i,
        ''
      ).replace(/^aprendizado\s*:\s*/i, '') || q;
    const saved = saveLearning({
      title: body.slice(0, 80),
      body,
      origin: 'consulta',
      confidence: 0.7,
      subject: context?.entities?.fantasy || context?.entities?.name || '',
      contactId: context?.matches?.[0]?.id || context?.entities?.contactId || null,
      sourceRefs: context?.entities ? [{ type: 'focus', name: context.entities.name }] : [],
      context: { question: q },
    });
    try {
      rebuildKnowledgeGraph();
      reindexConsultFts();
    } catch {
      /* ok */
    }
    return packOut({
      ok: saved.ok,
      title: 'Aprendizado',
      answer: saved.ok
        ? lines(`Salvei o aprendizado: ${saved.learning.title}.`, 'Isso fica na memória permanente da Consulta.')
        : saved.error || 'Não deu pra salvar.',
      intent: 'learning_save',
      learningId: saved.id,
      question: q,
      corrected: Boolean(corrected),
    });
  }

  // Grounding + cruzamentos / ops 3.0 / follow-up → Reasoning Engine antes do orchestrator
  {
    const grounded = groundContext(q, context);
    context = grounded.context;
    const ctx = context;
    const interp = interpret(q, ctx);
    const multiHop = (interp.goals || []).some((g) =>
      [
        'origin_funnel',
        'proposals_no_reply',
        'response_conversion',
        'opportunities',
        'full_ops',
        'without_purchase',
        'objections',
        'learnings',
        'stale',
        'campaign_sales',
        'meetings',
        'tracking',
        'utm_contact',
        'agent_messages',
        'agent_perf',
        'period_compare',
        'campaign_agent_orders',
        'followup_focus',
        'ops_autonomous',
        'agent_intel',
        'compare_agents',
        'journey',
        'recovery',
        'purchase_intent',
      ].includes(g)
    );
    const follow = grounded.followUp || isFollowUpQuestion(q, context);
    if (multiHop || follow || (interp.goals || []).length >= 2 || isCrmAgendaQuestion(fold(q))) {
      try {
        const reasoned = await reason(q, { context: ctx });
        if (reasoned) {
          return packOut({
            ...reasoned,
            question: q,
            corrected: Boolean(corrected),
            data: {
              ...(reasoned.data || {}),
              investigationFocus:
                reasoned.investigationFocus || reasoned.data?.investigationFocus,
            },
          });
        }
      } catch (err) {
        console.warn('[reasoner-early]', err.message);
      }
    }
  }

  // Orquestração multi-agente (só quando o reasoner não fechou o caso)
  const orch = await orchestrate(q, { context });
  if (orch) {
    return packOut({
      ...orch,
      question: q,
      corrected: Boolean(corrected),
    });
  }

  // Inteligência CRM (funil, leads parados, campanhas, ficha de cliente) — dados reais
  const crmIntel = answerCrmIntel(q);
  if (crmIntel) {
    if (Array.isArray(crmIntel.matches) && crmIntel.matches.length) {
      crmIntel.matches = enrichMatchesWithContext(crmIntel.matches);
    }
    const mem = recallLearnings(q, 3, {contactId:crmIntel.matches?.length===1 ? crmIntel.matches[0].id : null});
    if (mem.length) {
      crmIntel.answer = lines(
        crmIntel.answer,
        '',
        'Memória relacionada:',
        ...mem.map((L) => `· ${L.title} (${Math.round((L.confidence || 0) * 100)}%)`)
      );
      crmIntel.data = { ...(crmIntel.data || {}), learnings: mem };
    }
    return packOut({
      ...crmIntel,
      question: q,
      corrected: Boolean(corrected),
    });
  }

  // Foco aberto + pergunta de jornada do match CRM
  if (context?.matches?.[0]?.id && /\b(jornada|historico|histórico|conversas?|o que (ele|ela) falou|origem|de onde veio)\b/.test(helpish)) {
    const ctx = buildClientContext(context.matches[0].id);
    if (ctx) {
      return packOut({
        ok: true,
        title: `Jornada · ${ctx.contact.name}`,
        answer: formatClientDossier(ctx),
        intent: 'crm_intel',
        entities: context.entities,
        matches: enrichMatchesWithContext(context.matches),
        actions: context.actions || [],
        data: { ...(context.data || {}), client: ctx },
        sources: [{ name: 'CRM ZapFlow', note: 'sqlite' }],
        question: q,
        corrected: Boolean(corrected),
      });
    }
  }

  // “qual o site do X” → URL direta (não board teatral)
  const siteSubject = parseSiteQuestion(q);
  if (siteSubject) {
    const key = fold(siteSubject).replace(/[^a-z0-9]+/g, '');
    let host = WELL_KNOWN_SITES[key] || null;
    if (!host && context?.entities?.sites?.[0]) {
      const focusName = fold(context.entities.fantasy || context.entities.name || '');
      if (focusName.includes(key) || key.includes(focusName.replace(/[^a-z0-9]+/g, ''))) {
        host = context.entities.sites[0];
      }
    }
    if (!host) {
      const online = await probeBrandOnline(siteSubject);
      host = online.hint || online.sites?.[0] || null;
    }
    if (host) {
      const url = host.startsWith('http') ? host : `https://${host}`;
      return packOut({
        ok: true,
        title: `Site · ${siteSubject}`,
        answer: lines(`Site de **${siteSubject}**: \`${host.replace(/^https?:\/\//, '')}\``, url),
        intent: 'site_answer',
        copyValue: url,
        entities: {
          kind: 'brand',
          name: siteSubject,
          fantasy: siteSubject,
          sites: [host.replace(/^https?:\/\//, '').replace(/\/.*$/, '')],
        },
        actions: [
          { id: 'copy', label: 'Copiar site', kind: 'copy', value: url },
          {
            id: 'create_lead',
            label: 'Criar lead',
            payload: { name: siteSubject, site: host },
          },
        ],
        suggestions: ['Abre a ficha', 'Consulta o site', 'Vira lead'],
        followUps: ['Abre a ficha', 'Consulta o site', 'Vira lead'],
        sources: [{ name: 'Site lookup', note: 'direto' }],
        question: q,
        corrected: Boolean(corrected),
      });
    }
  }

  // Comandos NL com foco aberto (lead / esteira / copiar / domínio…)
  if (context?.entities) {
    const cmd = parseOpsCommand(q, context);
    if (cmd?.type === 'save_knowledge') {
      const draft = context.knowledgeDraft || {
        name: context.entities.fantasy || context.entities.name,
        blurb: context.data?.blurb || context.data?.brand?.blurb || '',
        site: (context.entities.sites || [])[0] || '',
        tags: context.data?.tags || context.data?.brand?.tags || [],
        payload: { from: 'consulta', kind: context.entities.kind },
      };
      const saved = saveKnowledge(draft);
      return packOut(
        {
          ok: Boolean(saved.ok),
          title: saved.ok ? 'Conhecimento' : 'Falha',
          answer: saved.ok
            ? lines(
                `Salvei **${draft.name}** no conhecimento da Consulta.`,
                draft.site ? `Site: ${draft.site}` : null,
                'Da próxima vez que alguém perguntar, eu já lembro.'
              )
            : saved.error || 'Não deu pra salvar.',
          intent: 'ops_command',
          entities: context.entities,
          data: context.data,
          matches: context.matches || [],
          actions: context.actions || [],
          knowledgeId: saved.id,
          question: q,
          corrected: Boolean(corrected),
        },
        'aprender'
      );
    }
    if (cmd?.type === 'lookup_domain') {
      const out = decorateOpsResult(await dossierDomain(cmd.domain, hitCatalog));
      return packOut({
        ...out,
        question: q,
        corrected: Boolean(corrected),
      });
    }
    if (cmd?.type === 'lookup_cep') {
      const r = await hitCatalog('cat_cep', onlyDigits(cmd.cep));
      const alt = !r.ok ? await hitCatalog('cat_viacep', onlyDigits(cmd.cep)) : null;
      const hit = r.ok ? r : alt;
      return packOut({
        ok: Boolean(hit?.ok),
        title: `CEP · ${context.entities.fantasy || context.entities.name || cmd.cep}`,
        answer: hit?.ok ? formatCep(hit.json) : hit?.error || 'CEP sem resposta.',
        intent: 'ops_context',
        entities: context.entities,
        data: context.data,
        matches: context.matches || [],
        actions: context.actions || [],
        sources: hit ? [{ name: hit.toolName, ms: hit.ms, note: hit.ok ? 'ok' : hit.error }] : [],
        question: q,
      });
    }
    if (cmd?.type === 'open_ficha') {
      return packOut({
        ok: true,
        title: cmd.title || `Ficha · ${context.entities.fantasy || context.entities.name}`,
        answer: cmd.answer,
        intent: 'open_ficha',
        entities: context.entities,
        matches: context.matches || [],
        actions: context.actions || [],
        data: context.data,
        followUps: context.followUps || ['Vira lead', 'Colocar na esteira', 'Copia o site'],
        sources: [{ name: 'Ficha aberta', note: 'contexto' }],
        question: q,
        corrected: Boolean(corrected),
      });
    }

    if (cmd && (cmd.type === 'crm' || cmd.type === 'copy' || cmd.type === 'say')) {
      const ran = runOpsCommand(cmd);
      if (ran) {
        return packOut({
          ...ran,
          entities: context.entities,
          matches: context.matches || [],
          actions: context.actions || [],
          data: context.data,
          question: q,
          corrected: Boolean(corrected),
        });
      }
    }

    const contextual = answerFromOpsContext(q, context);
    const hasHardRoute =
      detectRoute(q) &&
      !/\b(socio|sócio|telefone|whatsapp|email|endereco|endereço|cnae|atividade|base|crm|ficha|dossi[eê]|abre|abrir|mostra|resumo|onde fica|cep|cidade|capital|situacao|situação|risco|proximo|próximo|tudo|completo|secundari|natureza|vira lead|esteira|copia|contato|zap|dela|dele|dessa|deste)\b/.test(
        helpish
      );
    if (contextual && !hasHardRoute) {
      return packOut({ ...contextual, question: q, corrected: Boolean(corrected) });
    }
  }

  // “abre a ficha da Korely” sem foco ainda → monta ficha e abre board
  {
    const openNamed = q.match(
      /\b(?:abre|abrir|mostra|mostrar|exibe|exibir|traz|puxa)\s+(?:a\s+|o\s+)?(?:ficha|dossi[eê]|board|painel)\s+(?:d[aeo]|sobre)\s+(.+)$/i
    );
    if (openNamed?.[1]) {
      const subject = cleanSubjectNoise(openNamed[1]);
      if (subject.length >= 2 && !/^(ela|ele|dessa|deste|disso|daí|dai)$/i.test(subject)) {
        const out = await runWhoIs(subject);
        return packOut({
          ...out,
          title: `Ficha · ${out.entities?.fantasy || subject}`,
          answer: lines(
            `Ficha de **${out.entities?.fantasy || subject}** aberta.`,
            out.answer
          ),
          intent: 'open_ficha',
          question: q,
          corrected: Boolean(corrected),
        });
      }
    }
  }

  if (/\bmapa mental\b|\bmind ?map\b|\bmapa da (consulta|operacao|operação|inteligencia|inteligência)\b/.test(helpish)) {
    try {
      rebuildKnowledgeGraph();
    } catch {
      /* ok */
    }
    const map = getLiveMindMap({ limit: 60 });
    const byType = map.stats?.byType || {};
    return packOut({
      ok: true,
      title: map.title || 'Mapa de inteligência',
      answer: lines(
        `Grafo vivo: **${map.stats?.nodes || 0} nós** · **${map.stats?.edges || 0} arestas**`,
        ...Object.entries(byType).map(([t, n]) => `· ${t}: ${n}`),
        '',
        'Exemplos de nós:',
        ...(map.nodes || [])
          .filter((n) => n.type !== 'hub')
          .slice(0, 12)
          .map((n) => `· [${n.type}] ${n.label}${n.blurb ? ` — ${String(n.blurb).slice(0, 60)}` : ''}`)
      ),
      intent: 'mindmap',
      data: { mindmap: map },
      sources: [{ name: 'Knowledge graph', note: 'sqlite' }],
      question: q,
      corrected: Boolean(corrected),
    });
  }

  if (isHelpIntent(helpish) && !context?.entities?.contactId) {
    const help = helpAnswer();
    return packOut({ ...help, question: q });
  }

  // Reasoning Engine antes de refuse — NL CRM/investigação sem regex novo
  const matchPreview = detectRoute(q);
  if (!matchPreview || isCrmish(q)) {
    try {
      const reasoned = await reason(q, { context });
      if (reasoned && (isCrmish(q) || reasoned.matches?.length || (reasoned.confidence || 0) >= 0.45)) {
        return packOut({
          ...reasoned,
          question: q,
          corrected: Boolean(corrected),
        });
      }
    } catch (err) {
      console.warn('[reasoner]', err.message);
    }
  }

  const refused = refuseIfNonsense(q);
  if (refused && !isCrmish(q)) return packOut({ ...refused, question: q });

  const match = matchPreview || detectRoute(q);
  if (!match) {
    if (context?.entities) {
      const fallback = answerFromOpsContext(q, context);
      if (fallback) return packOut({ ...fallback, question: q });
    }
    if (isCrmish(q)) {
      return packOut({
        ok: true,
        title: 'CRM',
        answer: lines(
          'Consultei o que deu no CRM e não fechei um achado sólido.',
          'Tenta nome do lead, “leads sem resposta”, “visão geral do funil” ou “diagnóstico do CRM”.'
        ),
        intent: 'crm_miss',
        sources: [{ name: 'CRM ZapFlow', note: 'sem match' }],
        question: q,
        corrected: Boolean(corrected),
      });
    }
    return packOut({
      ...softRefuse(q, { corrected: Boolean(corrected), from }),
      question: q,
      corrected: Boolean(corrected),
    });
  }

  try {
    let out = await executeRoute(match);
    if (out?.entities) out = decorateOpsResult(out);
    const prefix = corrected ? `Corrigido: “${from}” → “${q}”\n\n` : '';
    return packOut({
      ...out,
      answer: prefix + (out.answer || ''),
      question: q,
      corrected: Boolean(corrected),
      intent: out.intent || match.route.id,
    });
  } catch (err) {
    return packOut({
      ok: false,
      answer: err.message || 'Falha na consulta.',
      sources: [],
      question: q,
    });
  }
}

export { getMindMap, applyConsultAction } from './consult-intel.mjs';

export const CONSULT_SUGGESTIONS = [
  { label: 'CEP', prompt: 'CEP 01310-100' },
  { label: 'CNPJ', prompt: 'CNPJ 19131243000197' },
  { label: 'Processo', prompt: 'processo 00008323520184013202' },
  { label: 'Dólar', prompt: 'dólar hoje' },
  { label: 'SELIC', prompt: 'SELIC' },
  { label: 'DDD', prompt: 'DDD 11' },
  { label: 'Municípios', prompt: 'municípios SP' },
  { label: 'Domínio', prompt: 'domínio google.com.br' },
  { label: 'FIPE', prompt: 'FIPE carros' },
  { label: 'Pix', prompt: 'pix participantes' },
  { label: 'NCM', prompt: 'NCM computador' },
  { label: 'Deputados', prompt: 'deputados' },
  { label: 'Feriados', prompt: 'feriados 2026' },
  { label: 'Tudo', prompt: 'o que dá pra consultar' },
];

export function consultCoverage() {
  const routed = new Set(ROUTES.map((r) => r.catalogId).filter(Boolean));
  routed.add('cat_receitaws');
  routed.add('cat_viacep');
  routed.add('cat_datajud_tjsp');
  routed.add('cat_datajud_trf1');
  routed.add('cat_datajud_tst');
  routed.add('cat_datajud_stj');
  const missing = PUBLIC_API_CATALOG.filter((c) => !routed.has(c.id)).map((c) => c.id);
  return { total: PUBLIC_API_CATALOG.length, routed: routed.size, missing };
}
