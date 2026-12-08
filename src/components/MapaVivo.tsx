// Mapa vivo (MapLibre): a porta de entrada da operação.
//
// Princípios:
//  • Cliente é um ponto. De longe, os pontos viram mapa de calor; de perto, cada
//    um aparece sozinho. Aguenta milhares sem pesar (uma camada de círculos só).
//  • A empresa é a única coisa grande: um marcador limpo com o nome e, de perto,
//    o prédio. Clicou, a câmera mergulha e você entra na operação.
//  • As setas (camada WebGL própria, src/lib/mapa-fluxo-gl.ts) levam o dinheiro
//    de cada região até a empresa.
//  • Tudo que pulsa pulsa no chão: o raio de atendimento é um anel de verdade no
//    mapa e acompanha zoom e inclinação.
//  • Camadas idempotentes aplicadas pelo pedido mais recente; troca de tema com
//    foto; o refresh de 30 s nunca mexe na câmera.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, CircleDashed, Crosshair, Flame, Minus, Moon, Mountain, Plus, Sun, X } from 'lucide-react';
import type * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { criarEstiloMapa, type TemaMapa } from '../lib/mapa-estilos';
import { CamadaFluxo, rgb, type Arco } from '../lib/mapa-fluxo-gl';

export type StatusPonto = 'cliente' | 'negociando';
export type PontoMapa = {
  id: string;
  lat: number;
  lng: number;
  status: StatusPonto;
  titulo: string;
  linhas: string[];
  /** R$ (venda, se fechou; valor da negociação, se não). */
  valor?: number;
  /** Unidade dona do cliente (a seta vai até ela). */
  unidadeId?: string;
  /** "Campinas/SP": para os avisos ao vivo. */
  local?: string;
};
export type UnidadeMapa = { id: string; lat: number; lng: number; nome: string; cor: string; raioKm: number; atual?: boolean };

type Props = {
  pontos: PontoMapa[];
  unidades: UnidadeMapa[];
  /** Clicou na empresa: a câmera mergulha e depois chama isto. */
  onEntrarUnidade?: (id: string) => void;
  onClicarUnidade?: (id: string) => void;
  focar?: { lat: number; lng: number; zoom: number; seq: number; pitch?: number; bearing?: number; duracao?: number } | null;
  /** Muda o número para reenquadrar nos pontos atuais (ex.: escolheu uma campanha). */
  enquadrarSeq?: number;
  /** Voltando de dentro da operação: o mapa começa colado no prédio e sobe. */
  saindoDe?: { lat: number; lng: number } | null;
  alturaMin?: number;
  /** Ocupa toda a altura do pai (a sala de controle). */
  preencher?: boolean;
  /** Painéis extras desenhados sobre o mapa. */
  children?: React.ReactNode;
  /** Botão "Abrir ficha do cliente" no cartão do ponto (só onde a ficha existe: dentro da unidade). */
  onAbrirPonto?: (p: PontoMapa) => void;
};

type Evento = { id: string; tipo: 'venda' | 'contato'; texto: string; quando: number };

const ZOOM_PREDIO = 13;
const CENTRO_BR: [number, number] = [-51.9, -14.2];
const PITCH = 45;
const BEARING = -12;
const COR_NEGOCIANDO = '#f59e0b';
const COR_CLIENTE = '#22c55e';

const SRC_PONTOS = 'zf-pontos';
const SRC_RAIOS = 'zf-raios';
const SRC_RAIOS_ROT = 'zf-raios-rot';
const SRC_UNIDADES = 'zf-unidades';
const SRC_PREDIOS = 'zf-predios';
const LYR_RAIO_FILL = 'zf-raio-fill';
const LYR_RAIO_LINHA = 'zf-raio-linha';
const LYR_RAIO_ROT = 'zf-raio-rot';
const LYR_CALOR = 'zf-calor';
const LYR_FLUXO = 'zf-fluxo';
const LYR_PT = 'zf-pt';
const LYR_PT_DEST = 'zf-pt-dest';
const LYR_PT_SEL = 'zf-pt-sel';
const LYR_PREDIO = 'zf-predio';
const LYR_UN_ALVO = 'zf-un-alvo';
const LYR_UN = 'zf-un';
const LYR_UN_NOME = 'zf-un-nome';
const ALVOS_EMPRESA = [LYR_UN_ALVO, LYR_UN, LYR_UN_NOME, LYR_PREDIO];

type DadosMapa = {
  pontos: GeoJSON.FeatureCollection;
  raios: GeoJSON.FeatureCollection;
  raiosRotulo: GeoJSON.FeatureCollection;
  unidades: GeoJSON.FeatureCollection;
  predios: GeoJSON.FeatureCollection;
};
type OpcoesMapa = { calor: boolean; raios: boolean; tema: TemaMapa; selId: string | null; destId: string | null };

const semMovimento = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

/** Polígono de um círculo no chão (km). */
function circulo(lng: number, lat: number, raioKm: number, lados = 64, giro = 0): GeoJSON.Polygon {
  const anel: [number, number][] = [];
  const dLat = raioKm / 110.574;
  const dLng = raioKm / (111.32 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= lados; i += 1) {
    const a = giro + (i / lados) * Math.PI * 2;
    anel.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return { type: 'Polygon', coordinates: [anel] };
}

/** Número estável de 0 a 1 a partir de um texto (o mesmo cliente cai sempre no mesmo lugar). */
function sorte(t: string, sal: number) {
  let h = 2166136261 ^ sal;
  for (let i = 0; i < t.length; i += 1) h = Math.imul(h ^ t.charCodeAt(i), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}

/**
 * Clientes que só têm cidade caem todos no centro dela. Espalha cada grupo numa
 * mancha orgânica (mais denso no meio, como uma cidade de verdade), proporcional
 * ao tamanho do grupo, para cada um continuar sendo um ponto.
 */
function espalhar(pontos: PontoMapa[]): (PontoMapa & { x: number; y: number })[] {
  const porLugar = new Map<string, number>();
  const chave = (p: PontoMapa) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
  for (const p of pontos) porLugar.set(chave(p), (porLugar.get(chave(p)) || 0) + 1);
  return pontos.map((p) => {
    const n = porLugar.get(chave(p)) || 1;
    if (n === 1) return { ...p, x: p.lng, y: p.lat };
    const raio = Math.min(0.32, 0.018 * Math.sqrt(n)); // graus: ~2 km por poucos, até ~35 km
    const r = raio * Math.pow(sorte(p.id, 1), 0.75);
    const a = sorte(p.id, 2) * Math.PI * 2;
    return { ...p, x: p.lng + (r * Math.cos(a)) / Math.cos((p.lat * Math.PI) / 180), y: p.lat + r * Math.sin(a) };
  });
}

/** Uma seta por região (cidade) até a empresa dona dos clientes de lá. */
function montarArcos(pontos: PontoMapa[], unidades: UnidadeMapa[]): Arco[] {
  const sede = new Map(unidades.map((u) => [u.id, u]));
  const unica = unidades.length === 1 ? unidades[0] : null;
  const grupos = new Map<string, { lng: number; lat: number; n: number; clientes: number; u: UnidadeMapa }>();
  for (const p of pontos) {
    const u = (p.unidadeId && sede.get(p.unidadeId)) || unica;
    if (!u) continue;
    const k = `${u.id}|${p.lat.toFixed(2)},${p.lng.toFixed(2)}`;
    let g = grupos.get(k);
    if (!g) grupos.set(k, (g = { lng: p.lng, lat: p.lat, n: 0, clientes: 0, u }));
    g.n += 1;
    g.clientes += p.status === 'cliente' ? 1 : 0;
  }
  const lista = [...grupos.values()].filter((g) => Math.hypot(g.lng - g.u.lng, g.lat - g.u.lat) > 0.02);
  const max = Math.max(1, ...lista.map((g) => g.n));
  const amb = rgb(COR_NEGOCIANDO);
  const verde = rgb(COR_CLIENTE);
  return lista
    .sort((a, b) => b.n - a.n)
    .slice(0, 400)
    .map((g) => {
      const c = Math.min(1, (g.clientes / g.n) * 1.6);
      return { de: [g.lng, g.lat], para: [g.u.lng, g.u.lat], cor: [amb[0] + (verde[0] - amb[0]) * c, amb[1] + (verde[1] - amb[1]) * c, amb[2] + (verde[2] - amb[2]) * c], peso: Math.sqrt(g.n / max) };
    });
}

/** Quantos km cabem em `px` pixels agora, naquela latitude (pulso no chão com tamanho legível). */
function kmNaTela(map: maplibregl.Map, lat: number, px: number) {
  return (px * 40075 * Math.cos((lat * Math.PI) / 180)) / (512 * Math.pow(2, map.getZoom()));
}

function fonte(map: maplibregl.Map, id: string, data: GeoJSON.FeatureCollection) {
  const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
  if (src) src.setData(data);
  else map.addSource(id, { type: 'geojson', data });
}
function camada(map: maplibregl.Map, spec: maplibregl.LayerSpecification, visivel: boolean) {
  if (!map.getLayer(spec.id)) map.addLayer(spec);
  map.setLayoutProperty(spec.id, 'visibility', visivel ? 'visible' : 'none');
}

function aplicarCamadas(map: maplibregl.Map, d: DadosMapa, o: OpcoesMapa, fluxo: CamadaFluxo) {
  const escuro = o.tema === 'noturno';
  const halo = escuro ? '#0b0d10' : '#ffffff';
  const tinta = escuro ? '#f1f5f9' : '#0f172a';
  const corSel = escuro ? '#ffffff' : '#0b0d10';
  fonte(map, SRC_RAIOS, d.raios);
  fonte(map, SRC_RAIOS_ROT, d.raiosRotulo);
  fonte(map, SRC_PONTOS, d.pontos);
  fonte(map, SRC_PREDIOS, d.predios);
  fonte(map, SRC_UNIDADES, d.unidades);

  // 1. Raio de atendimento: um círculo discreto no chão.
  camada(map, { id: LYR_RAIO_FILL, type: 'fill', source: SRC_RAIOS, paint: { 'fill-color': ['get', 'cor'], 'fill-opacity': 0.05 } }, o.raios);
  camada(map, { id: LYR_RAIO_LINHA, type: 'line', source: SRC_RAIOS, paint: { 'line-color': ['get', 'cor'], 'line-width': 1.2, 'line-opacity': 0.55 } }, o.raios);
  camada(
    map,
    {
      id: LYR_RAIO_ROT,
      type: 'symbol',
      source: SRC_RAIOS_ROT,
      minzoom: 8,
      layout: { 'text-field': ['get', 'rotulo'], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-anchor': 'bottom', 'text-offset': [0, -0.3] },
      paint: { 'text-color': ['get', 'cor'], 'text-halo-color': halo, 'text-halo-width': 1.4 },
    },
    o.raios
  );
  map.setPaintProperty(LYR_RAIO_ROT, 'text-halo-color', halo);

  // 2. Calor: de longe é ele que mostra onde a carteira está; some quando os pontos ficam legíveis.
  camada(
    map,
    {
      id: LYR_CALOR,
      type: 'heatmap',
      source: SRC_PONTOS,
      maxzoom: 13,
      paint: {
        // Peso baixo: uma cidade com poucos clientes fica morna; só onde a carteira se concentra fica vermelho.
        'heatmap-weight': ['case', ['==', ['get', 'cliente'], 1], 0.12, 0.08],
        'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 3, 0.6, 7, 1, 11, 1.6, 14, 2.4],
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 3, 10, 6, 20, 9, 28, 13, 38],
        'heatmap-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.85, 9, 0.75, 11, 0.35, 12.5, 0],
        'heatmap-color': [
          'interpolate',
          ['linear'],
          ['heatmap-density'],
          0,
          'rgba(0,0,0,0)',
          0.12,
          'rgba(13,148,136,0.28)',
          0.35,
          'rgba(132,204,22,0.5)',
          0.6,
          'rgba(250,204,21,0.68)',
          0.82,
          'rgba(249,115,22,0.8)',
          1,
          'rgba(239,68,68,0.88)',
        ],
      },
    },
    o.calor
  );

  // 3. Setas do dinheiro (WebGL próprio).
  fluxo.aditivo = escuro;
  fluxo.arcosVisiveis = true;
  if (!map.getLayer(LYR_FLUXO)) map.addLayer(fluxo);

  // 4. Cada cliente é um ponto.
  camada(
    map,
    {
      id: LYR_PT,
      type: 'circle',
      source: SRC_PONTOS,
      paint: {
        'circle-color': ['case', ['==', ['get', 'cliente'], 1], COR_CLIENTE, COR_NEGOCIANDO],
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 1.8, 7, 2.8, 10, 3.6, 13, 5, 16, 7],
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.75, 9, 0.95],
        'circle-stroke-color': halo,
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9, 0, 11, 1.2],
        'circle-pitch-alignment': 'map',
      },
    },
    true
  );
  map.setPaintProperty(LYR_PT, 'circle-stroke-color', halo);
  const filtroDest: maplibregl.FilterSpecification = ['==', ['get', 'id'], o.destId ?? ''];
  const filtroSel: maplibregl.FilterSpecification = ['==', ['get', 'id'], o.selId ?? ''];
  camada(map, { id: LYR_PT_DEST, type: 'circle', source: SRC_PONTOS, filter: filtroDest, paint: { 'circle-color': 'rgba(0,0,0,0)', 'circle-radius': 10, 'circle-stroke-color': corSel, 'circle-stroke-width': 1.5, 'circle-stroke-opacity': 0.7 } }, true);
  camada(map, { id: LYR_PT_SEL, type: 'circle', source: SRC_PONTOS, filter: filtroSel, paint: { 'circle-color': 'rgba(0,0,0,0)', 'circle-radius': 11, 'circle-stroke-color': corSel, 'circle-stroke-width': 2.5 } }, true);
  map.setFilter(LYR_PT_DEST, filtroDest);
  map.setFilter(LYR_PT_SEL, filtroSel);
  map.setPaintProperty(LYR_PT_DEST, 'circle-stroke-color', corSel);
  map.setPaintProperty(LYR_PT_SEL, 'circle-stroke-color', corSel);

  // 5. A empresa: de longe um marcador limpo com o nome; de perto, o prédio.
  camada(
    map,
    {
      id: LYR_PREDIO,
      type: 'fill-extrusion',
      source: SRC_PREDIOS,
      minzoom: ZOOM_PREDIO - 1,
      paint: {
        'fill-extrusion-color': ['get', 'cor'],
        'fill-extrusion-height': ['get', 'altura'],
        'fill-extrusion-base': 0,
        'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], ZOOM_PREDIO - 1, 0, ZOOM_PREDIO, 0.92] as maplibregl.PropertyValueSpecification<number>,
        'fill-extrusion-vertical-gradient': true,
      },
    },
    true
  );
  const somePerto = ['interpolate', ['linear'], ['zoom'], ZOOM_PREDIO + 0.5, 1, ZOOM_PREDIO + 1.5, 0] as maplibregl.DataDrivenPropertyValueSpecification<number>;
  // Área de clique generosa e invisível em volta do marcador.
  camada(map, { id: LYR_UN_ALVO, type: 'circle', source: SRC_UNIDADES, paint: { 'circle-radius': 22, 'circle-color': '#000000', 'circle-opacity': 0.001 } }, true);
  camada(
    map,
    {
      id: LYR_UN,
      type: 'circle',
      source: SRC_UNIDADES,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 5.5, 10, 7.5],
        'circle-color': ['get', 'cor'],
        'circle-stroke-color': tinta,
        'circle-stroke-width': 2.5,
        'circle-opacity': somePerto,
        'circle-stroke-opacity': somePerto,
      },
    },
    true
  );
  map.setPaintProperty(LYR_UN, 'circle-stroke-color', tinta);
  camada(
    map,
    {
      id: LYR_UN_NOME,
      type: 'symbol',
      source: SRC_UNIDADES,
      layout: {
        'text-field': ['get', 'rotulo'],
        'text-font': ['Noto Sans Bold'],
        'text-size': 12.5,
        'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
        'text-radial-offset': 1,
        'text-justify': 'auto',
        'text-allow-overlap': false,
        'symbol-sort-key': ['case', ['get', 'atual'], 0, 1],
      },
      paint: { 'text-color': tinta, 'text-halo-color': halo, 'text-halo-width': 2 },
    },
    true
  );
  map.setPaintProperty(LYR_UN_NOME, 'text-color', tinta);
  map.setPaintProperty(LYR_UN_NOME, 'text-halo-color', halo);
}

function temaInicial(): TemaMapa {
  try {
    const t = localStorage.getItem('zf-mapa-tema');
    if (t === 'claro' || t === 'noturno') return t;
  } catch {}
  return 'noturno';
}

export function MapaVivo({ pontos, unidades, onEntrarUnidade, onClicarUnidade, focar, enquadrarSeq = 0, saindoDe = null, alturaMin = 560, preencher = false, children, onAbrirPonto }: Props) {
  const palcoRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mlRef = useRef<typeof maplibregl | null>(null);
  const fotoRef = useRef<HTMLImageElement | null>(null);
  const fluxoRef = useRef<CamadaFluxo>(new CamadaFluxo(LYR_FLUXO));
  const temaAplicado = useRef<TemaMapa>('noturno');
  const anteriores = useRef<Map<string, StatusPonto> | null>(null);
  const estreou = useRef(false);

  const [pronto, setPronto] = useState(false);
  const [erroMapa, setErroMapa] = useState<string | null>(null);
  const [tema, setTemaEstado] = useState<TemaMapa>(temaInicial);
  const [inclinado, setInclinado] = useState(true);
  const [calor, setCalor] = useState(true);
  const [raios, setRaios] = useState(true);
  const [selId, setSelId] = useState<string | null>(null);
  const [destId, setDestId] = useState<string | null>(null);
  const [entrando, setEntrando] = useState<string | null>(null);
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [, setRelogio] = useState(0);

  const setTema = (t: TemaMapa) => {
    setTemaEstado(t);
    try {
      localStorage.setItem('zf-mapa-tema', t);
    } catch {}
  };

  const espalhados = useMemo(() => espalhar(pontos), [pontos]);
  const arcos = useMemo(() => montarArcos(pontos, unidades), [pontos, unidades]);
  const temRaio = unidades.some((u) => u.raioKm > 0);

  const dadosMapa = useMemo<DadosMapa>(() => {
    const fc = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });
    return {
      pontos: fc(espalhados.map((p) => ({ type: 'Feature', properties: { id: p.id, cliente: p.status === 'cliente' ? 1 : 0 }, geometry: { type: 'Point', coordinates: [p.x, p.y] } }))),
      raios: fc(unidades.filter((u) => u.raioKm > 0).map((u) => ({ type: 'Feature', properties: { cor: u.cor }, geometry: circulo(u.lng, u.lat, u.raioKm) }))),
      raiosRotulo: fc(unidades.filter((u) => u.raioKm > 0).map((u) => ({ type: 'Feature', properties: { cor: u.cor, rotulo: `${u.raioKm.toLocaleString('pt-BR')} km de atendimento` }, geometry: { type: 'Point', coordinates: [u.lng, u.lat + u.raioKm / 111.32] } }))),
      unidades: fc(unidades.map((u) => ({ type: 'Feature', properties: { id: u.id, rotulo: u.nome, cor: u.cor, atual: !!u.atual }, geometry: { type: 'Point', coordinates: [u.lng, u.lat] } }))),
      predios: fc(unidades.map((u) => ({ type: 'Feature' as const, properties: { id: u.id, cor: u.cor, altura: 90 }, geometry: circulo(u.lng, u.lat, 0.045, 8, Math.PI / 8) }))),
    };
  }, [espalhados, unidades]);

  function entrar(id: string) {
    const map = mapRef.current;
    const u = unidades.find((x) => x.id === id);
    if (!map || !u) return;
    if (!onEntrarUnidade) return onClicarUnidade?.(id);
    setEntrando(u.nome);
    setSelId(null);
    const fim = () => window.setTimeout(() => onEntrarUnidade(id), 300);
    if (semMovimento()) return fim();
    map.once('moveend', fim);
    map.flyTo({ center: [u.lng, u.lat], zoom: 17.2, pitch: 60, bearing: map.getBearing() + 40, duration: 2000, curve: 1.5, essential: true });
  }

  // Eventos do mapa são registrados uma vez: leem sempre o mais recente.
  const cbRef = useRef({ setSelId, setDestId, entrar });
  cbRef.current = { setSelId, setDestId, entrar };

  // Cria o mapa uma vez.
  useEffect(() => {
    let cancelado = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      try {
        const mod = await import('maplibre-gl');
        const ML = ((mod as unknown as { default?: typeof maplibregl }).default || mod) as typeof maplibregl;
        if (cancelado || !containerRef.current) return;
        ML.setWorkerUrl(workerUrl);
        mlRef.current = ML;
        const inicial = temaInicial();
        temaAplicado.current = inicial;
        const map = new ML.Map({
          container: containerRef.current,
          style: criarEstiloMapa(inicial),
          center: saindoDe ? [saindoDe.lng, saindoDe.lat] : CENTRO_BR,
          zoom: saindoDe ? 17.2 : 3.2,
          pitch: saindoDe ? 60 : 0,
          maxPitch: 70,
          attributionControl: { compact: true },
        });
        fluxoRef.current.semMovimento = !!semMovimento();
        map.on('load', () => {
          if (cancelado) return;
          map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
          setPronto(true);
          map.resize();
        });
        map.on('error', (e) => console.warn('[mapa]', e?.error?.message ?? e));
        timer = setTimeout(() => {
          if (!cancelado && !map.loaded()) setErroMapa('O mapa não carregou. Recarregue a página ou confira a internet.');
        }, 12_000);
        map.on('click', LYR_PT, (e) => {
          const id = e.features?.[0]?.properties?.id as string | undefined;
          if (id) cbRef.current.setSelId(id);
        });
        for (const l of ALVOS_EMPRESA) {
          map.on('click', l, (e) => {
            const id = e.features?.[0]?.properties?.id as string | undefined;
            if (id) cbRef.current.entrar(id);
          });
        }
        map.on('click', (e) => {
          const alvo = map.queryRenderedFeatures(e.point, { layers: [LYR_PT, ...ALVOS_EMPRESA].filter((l) => map.getLayer(l)) });
          if (!alvo.length) cbRef.current.setSelId(null);
        });
        for (const l of [LYR_PT, ...ALVOS_EMPRESA]) {
          map.on('mouseenter', l, () => (map.getCanvas().style.cursor = 'pointer'));
          map.on('mouseleave', l, () => (map.getCanvas().style.cursor = ''));
        }
        map.on('mousemove', LYR_PT, (e) => {
          const id = e.features?.[0]?.properties?.id as string | undefined;
          if (id) cbRef.current.setDestId(id);
        });
        map.on('mouseleave', LYR_PT, () => cbRef.current.setDestId(null));
        mapRef.current = map;
        if (import.meta.env.DEV) (window as unknown as { __mapaZapflow?: unknown }).__mapaZapflow = map;
      } catch (e) {
        setErroMapa('Não foi possível carregar o mapa.');
        console.error(e);
      }
    })();
    return () => {
      cancelado = true;
      if (timer) clearTimeout(timer);
      mapRef.current?.remove();
      mapRef.current = null;
      setPronto(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fora da tela ou aba escondida: para de animar.
  useEffect(() => {
    const fluxo = fluxoRef.current;
    let visivel = true;
    const atualizar = () => fluxo.pausar(document.hidden || !visivel);
    const io = new IntersectionObserver(([e]) => {
      visivel = e.isIntersecting;
      atualizar();
    });
    if (palcoRef.current) io.observe(palcoRef.current);
    document.addEventListener('visibilitychange', atualizar);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', atualizar);
    };
  }, []);

  // Camadas: guarda o pedido mais recente; se o estilo ainda carrega, aplica quando ficar pronto.
  const pedidoRef = useRef<{ d: DadosMapa; o: OpcoesMapa } | null>(null);
  pedidoRef.current = { d: dadosMapa, o: { calor, raios, tema, selId, destId } };
  useEffect(() => {
    const map = mapRef.current;
    if (!pronto || !map) return;
    const aplicar = () => {
      const p = pedidoRef.current;
      if (p && temaAplicado.current === p.o.tema) aplicarCamadas(map, p.d, p.o, fluxoRef.current);
    };
    if (map.isStyleLoaded()) aplicar();
    else map.once('idle', aplicar);
  }, [pronto, dadosMapa, calor, raios, selId, destId]);

  // Setas e o pulso do raio vão direto para a camada WebGL.
  useEffect(() => {
    fluxoRef.current.setArcos(arcos);
  }, [arcos]);
  useEffect(() => {
    fluxoRef.current.setFarois(raios ? unidades.filter((u) => u.raioKm > 0).map((u) => ({ lng: u.lng, lat: u.lat, cor: rgb(u.cor), duracao: 3.6, raioPx: 0, raioKm: u.raioKm })) : []);
  }, [unidades, raios]);

  // Ao vivo: compara com a leitura anterior. Contato novo e venda viram onda no chão e aviso.
  useEffect(() => {
    const atual = new Map(pontos.map((p) => [p.id, p.status]));
    const antes = anteriores.current;
    anteriores.current = atual;
    const map = mapRef.current;
    if (!antes || !map) return;
    const fluxo = fluxoRef.current;
    const sede = new Map(unidades.map((u) => [u.id, u]));
    // Troca de filtro ou de escopo não é novidade: centenas de pontos "novos" de uma vez são só outra visão.
    let inéditos = 0;
    for (const p of pontos) if (!antes.has(p.id)) inéditos += 1;
    if (inéditos > 40) return;
    const novos: Evento[] = [];
    for (const p of pontos) {
      const era = antes.get(p.id);
      const virouCliente = p.status === 'cliente' && era !== 'cliente';
      if (era && !virouCliente) continue;
      const u = (p.unidadeId && sede.get(p.unidadeId)) || (unidades.length === 1 ? unidades[0] : null);
      const cor = rgb(virouCliente ? COR_CLIENTE : COR_NEGOCIANDO);
      // Uma importação de milhares não vira milhares de ondas: só as primeiras de cada leitura.
      const onda = novos.length < 25;
      if (onda) fluxo.pulsar({ lng: p.lng, lat: p.lat, cor, duracao: 2.4, raioPx: 0, raioKm: kmNaTela(map, p.lat, 46) });
      if (virouCliente) {
        if (u && onda) fluxo.pulsar({ lng: u.lng, lat: u.lat, cor, duracao: 2.2, raioPx: 0, raioKm: kmNaTela(map, u.lat, 40), atraso: 1.2 });
        novos.push({ id: `v${p.id}${Date.now()}`, tipo: 'venda', texto: `Venda${p.valor ? ` de ${brl(p.valor)}` : ''}${p.local ? ` · ${p.local}` : ''}`, quando: Date.now() });
      } else {
        novos.push({ id: `c${p.id}${Date.now()}`, tipo: 'contato', texto: `Contato novo${p.local ? ` · ${p.local}` : ''}`, quando: Date.now() });
      }
    }
    if (novos.length) setEventos((e) => [...novos.slice(-3).reverse(), ...e].slice(0, 3));
  }, [pontos, unidades]);
  useEffect(() => {
    if (!eventos.length) return;
    const t = setInterval(() => setRelogio((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [eventos.length]);

  // Tema: foto do mapa atual por cima, estilo novo por baixo; a foto some quando o novo terminar.
  useEffect(() => {
    const map = mapRef.current;
    if (!pronto || !map || temaAplicado.current === tema) return;
    temaAplicado.current = tema;
    const foto = fotoRef.current;
    const trocar = () => {
      map.once('style.load', () => {
        if (pedidoRef.current) aplicarCamadas(map, pedidoRef.current.d, { ...pedidoRef.current.o, tema }, fluxoRef.current);
        map.once('idle', () => {
          if (!foto) return;
          foto.style.transition = 'opacity 280ms ease';
          foto.style.opacity = '0';
          setTimeout(() => (foto.style.display = 'none'), 300);
        });
      });
      map.setStyle(criarEstiloMapa(tema), { diff: false });
    };
    map.once('render', () => {
      try {
        if (foto) {
          foto.src = map.getCanvas().toDataURL('image/jpeg', 0.9);
          foto.style.transition = 'none';
          foto.style.opacity = '1';
          foto.style.display = 'block';
        }
      } catch {
        /* sem foto: troca direto */
      }
      requestAnimationFrame(trocar);
    });
    map.triggerRepaint();
  }, [pronto, tema]);

  // Inclinar: olha o mapa em perspectiva ou de cima.
  useEffect(() => {
    const map = mapRef.current;
    if (!pronto || !map || !estreou.current) return;
    map.easeTo({ pitch: inclinado ? PITCH : 0, bearing: inclinado ? BEARING : 0, duration: 500 });
  }, [pronto, inclinado]);

  function enquadrar(duracao: number) {
    const map = mapRef.current;
    const ML = mlRef.current;
    if (!map || !ML) return;
    const cam = inclinado ? { pitch: PITCH, bearing: BEARING } : { pitch: 0, bearing: 0 };
    const coords: [number, number][] = [...pontos.map((p) => [p.lng, p.lat] as [number, number]), ...unidades.map((u) => [u.lng, u.lat] as [number, number])];
    if (!coords.length) return void map.flyTo({ center: CENTRO_BR, zoom: 3.4, ...cam, duration: duracao });
    const b = new ML.LngLatBounds(coords[0], coords[0]);
    for (const c of coords) b.extend(c);
    if (b.getNorthEast().distanceTo(b.getSouthWest()) < 2000) return void map.flyTo({ center: coords[0], zoom: 11, ...cam, duration: duracao });
    const alvo = map.cameraForBounds(b, { padding: { top: 80, bottom: 60, left: 40, right: 60 }, maxZoom: 12, bearing: cam.bearing });
    if (!alvo) return;
    map.flyTo({ ...alvo, zoom: Math.min(12, (alvo.zoom ?? 4) + (inclinado ? 0.35 : 0)), ...cam, duration: duracao, essential: true });
  }

  // Estreia: voa do Brasil (ou sobe de dentro do prédio) até os dados e as setas se desenham.
  // Depois não reenquadra sozinho: o refresh de 30 s não mexe na câmera.
  useEffect(() => {
    const map = mapRef.current;
    if (!pronto || !map || estreou.current || (!pontos.length && !unidades.length)) return;
    estreou.current = true;
    const lento = !semMovimento();
    map.once('moveend', () => fluxoRef.current.revelar(lento ? 1.4 : 0));
    enquadrar(lento ? (saindoDe ? 2200 : 2000) : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pronto, pontos, unidades]);

  // Pedido de fora para reenquadrar (filtro, campanha).
  useEffect(() => {
    if (pronto && enquadrarSeq && estreou.current) enquadrar(700);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enquadrarSeq]);

  useEffect(() => {
    if (!pronto || !focar || !mapRef.current) return;
    const cam = focar.pitch !== undefined ? { pitch: focar.pitch, bearing: focar.bearing ?? mapRef.current.getBearing() } : {};
    mapRef.current.flyTo({ center: [focar.lng, focar.lat], zoom: focar.zoom, ...cam, duration: semMovimento() ? 0 : focar.duracao ?? 700, curve: 1.5, essential: true });
  }, [pronto, focar]);

  // Voa até o cliente selecionado.
  const sel = useMemo(() => espalhados.find((p) => p.id === selId) || null, [espalhados, selId]);
  useEffect(() => {
    const map = mapRef.current;
    if (!pronto || !map || !sel) return;
    map.flyTo({ center: [sel.x, sel.y], zoom: Math.min(Math.max(map.getZoom(), 12.5), 15), duration: 600, essential: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pronto, selId]);
  useEffect(() => {
    if (selId && !sel) setSelId(null);
  }, [selId, sel]);

  function darZoom(delta: number) {
    const map = mapRef.current;
    if (map) map.zoomTo(Math.max(2, Math.min(18, map.getZoom() + delta)), { duration: 220 });
  }

  const haQuando = (t: number) => {
    const s = Math.round((Date.now() - t) / 1000);
    return s < 45 ? 'agora' : s < 3600 ? `há ${Math.round(s / 60)} min` : `há ${Math.round(s / 3600)} h`;
  };

  return (
    <div className={`mapa-vivo ${preencher ? 'is-preencher' : ''}`}>
      <div ref={palcoRef} className={`mapa-palco ${tema === 'noturno' ? 'noturno' : ''}`} style={preencher ? undefined : { height: `clamp(460px, 66vh, ${Math.max(alturaMin, 620)}px)` }}>
        <div ref={containerRef} className="mapa-vivo-canvas" role="region" aria-label="Mapa com clientes e unidades" />
        <img ref={fotoRef} alt="" aria-hidden="true" className="mapa-foto" />
        {!pronto && <div className="mapa-vivo-aviso">{erroMapa ?? 'Carregando o mapa…'}</div>}
        {pronto && !pontos.length && !unidades.length && <div className="mapa-dica">Nenhum cliente com local ainda. Cadastre CEP ou cidade para eles aparecerem aqui.</div>}

        {eventos.length > 0 && (
          <ol className="mapa-ao-vivo" aria-live="polite" aria-label="Acontecendo agora">
            {eventos.map((e) => (
              <li key={e.id} className={e.tipo}>
                <i aria-hidden="true" />
                <span>{e.texto}</span>
                <small>{haQuando(e.quando)}</small>
              </li>
            ))}
          </ol>
        )}

        {sel && (
          <div className="mapa-cartao" role="dialog" aria-label={sel.titulo}>
            <div className="mapa-cartao-topo">
              <span className={`mapa-cartao-selo ${sel.status}`}>{sel.status === 'cliente' ? 'Cliente' : 'Em negociação'}</span>
              <button type="button" aria-label="Fechar" onClick={() => setSelId(null)}>
                <X size={15} />
              </button>
            </div>
            <strong>{sel.titulo}</strong>
            {sel.linhas.map((l, i) => (
              <span key={i}>{l}</span>
            ))}
            {onAbrirPonto && (
              <button type="button" className="mapa-cartao-ficha" onClick={() => onAbrirPonto(sel)}>
                Abrir ficha do cliente <ArrowUpRight size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {entrando && (
          <div className="mapa-entrando" role="status">
            <span>Entrando na operação</span>
            <strong>{entrando}</strong>
          </div>
        )}

        {children}

        <div className="mapa-legenda" aria-hidden="true">
          <span>
            <i className="mapa-legenda-ponto" style={{ background: COR_NEGOCIANDO }} /> negociando
          </span>
          <span>
            <i className="mapa-legenda-ponto" style={{ background: COR_CLIENTE }} /> cliente
          </span>
          {arcos.length > 0 && (
            <span>
              <i className="mapa-legenda-fluxo" /> vindo para a empresa
            </span>
          )}
        </div>

        <div className="mapa-controles" role="toolbar" aria-label="Controles do mapa">
          <div className="mapa-controles-grupo">
            <button type="button" onClick={() => darZoom(1)} aria-label="Aproximar" title="Aproximar">
              <Plus size={16} />
            </button>
            <button type="button" onClick={() => darZoom(-1)} aria-label="Afastar" title="Afastar">
              <Minus size={16} />
            </button>
          </div>
          <div className="mapa-controles-grupo">
            <button type="button" onClick={() => enquadrar(650)} aria-label="Ver todos" title="Ver todos">
              <Crosshair size={16} />
            </button>
            <button type="button" aria-pressed={inclinado} onClick={() => setInclinado((v) => !v)} aria-label="Inclinar o mapa" title={inclinado ? 'Olhar de cima' : 'Inclinar'}>
              <Mountain size={16} />
            </button>
            <button type="button" aria-pressed={calor} onClick={() => setCalor((v) => !v)} aria-label="Mapa de calor" title="Mapa de calor">
              <Flame size={16} />
            </button>
            {temRaio && (
              <button type="button" aria-pressed={raios} onClick={() => setRaios((v) => !v)} aria-label="Raio de atendimento" title="Raio de atendimento">
                <CircleDashed size={16} />
              </button>
            )}
            <button type="button" onClick={() => setTema(tema === 'noturno' ? 'claro' : 'noturno')} aria-label={tema === 'noturno' ? 'Mapa claro' : 'Mapa escuro'} title={tema === 'noturno' ? 'Mapa claro' : 'Mapa escuro'}>
              {tema === 'noturno' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
