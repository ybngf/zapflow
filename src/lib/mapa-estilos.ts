import type { StyleSpecification } from "maplibre-gl";

const SOURCE_URL = "https://tiles.openfreemap.org/planet";
const GLYPHS_URL = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";

export type TemaMapa = "noturno" | "claro";

export function criarEstiloMapa(tema: TemaMapa): StyleSpecification {
  if (tema === "claro") return estiloClean();
  return estiloNoturno();
}

/** Noturno da sala de controle: o oceano mais escuro que a terra (o continente vira
 * silhueta), as cidades acesas de leve e as estradas quase sumidas. Quem brilha são os dados. */
function estiloNoturno(): StyleSpecification {
  const TINTA = "#07080b";
  const z = (...pares: number[]) => ["interpolate", ["linear"], ["zoom"], ...pares] as unknown as number;
  return {
    version: 8,
    name: "ZapFlow Sala",
    glyphs: GLYPHS_URL,
    sources: { openmaptiles: { type: "vector", url: SOURCE_URL } },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": "#0c0e12" } },
      {
        id: "cidade-mancha",
        type: "fill",
        source: "openmaptiles",
        "source-layer": "landuse",
        filter: ["in", "class", "residential", "commercial", "industrial", "retail", "suburb", "neighbourhood"],
        paint: { "fill-color": "#141a20", "fill-opacity": z(4, 0.5, 9, 0.8, 14, 0.55) },
      },
      { id: "park", type: "fill", source: "openmaptiles", "source-layer": "park", minzoom: 9, paint: { "fill-color": "#0d1412", "fill-opacity": 0.8 } },
      { id: "water", type: "fill", source: "openmaptiles", "source-layer": "water", paint: { "fill-color": "#040507" } },
      {
        id: "costa-brilho",
        type: "line",
        source: "openmaptiles",
        "source-layer": "water",
        paint: { "line-color": "#2dd4bf", "line-width": z(3, 1.2, 10, 3, 15, 5), "line-blur": z(3, 2, 10, 4), "line-opacity": z(3, 0.16, 10, 0.1, 15, 0.06) },
      },
      {
        id: "costa",
        type: "line",
        source: "openmaptiles",
        "source-layer": "water",
        paint: { "line-color": "#24524b", "line-width": z(3, 0.5, 12, 1), "line-opacity": 0.55 },
      },
      { id: "waterway", type: "line", source: "openmaptiles", "source-layer": "waterway", minzoom: 8, paint: { "line-color": "#0a1418", "line-width": z(8, 0.6, 15, 2.5) } },
      { id: "aeroway", type: "fill", source: "openmaptiles", "source-layer": "aeroway", minzoom: 11, paint: { "fill-color": "#12151a" } },
      {
        id: "estado-limite",
        type: "line",
        source: "openmaptiles",
        "source-layer": "boundary",
        filter: ["all", ["==", "admin_level", 4], ["!=", "maritime", 1]],
        paint: { "line-color": "#27313a", "line-width": z(3, 0.6, 8, 1.1), "line-dasharray": [2, 2] },
      },
      {
        id: "pais-limite",
        type: "line",
        source: "openmaptiles",
        "source-layer": "boundary",
        filter: ["all", ["==", "admin_level", 2], ["!=", "maritime", 1]],
        paint: { "line-color": "#3a4652", "line-width": z(3, 1, 8, 1.6) },
      },
      {
        id: "road-minor",
        type: "line",
        source: "openmaptiles",
        "source-layer": "transportation",
        minzoom: 12,
        filter: ["in", "class", "minor", "service"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#1a2026", "line-width": z(12, 0.5, 15, 1.6, 18, 5) },
      },
      {
        id: "road-secondary",
        type: "line",
        source: "openmaptiles",
        "source-layer": "transportation",
        minzoom: 9,
        filter: ["in", "class", "tertiary", "secondary"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#1f272e", "line-width": z(9, 0.5, 14, 2, 18, 7) },
      },
      {
        id: "road-primary",
        type: "line",
        source: "openmaptiles",
        "source-layer": "transportation",
        filter: ["in", "class", "primary", "trunk", "motorway"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#26323a", "line-width": z(4, 0.4, 9, 0.9, 14, 3, 18, 9), "line-opacity": z(4, 0.5, 9, 0.85) },
      },
      {
        id: "building-3d",
        type: "fill-extrusion",
        source: "openmaptiles",
        "source-layer": "building",
        minzoom: 14,
        paint: {
          "fill-extrusion-color": "#151a20",
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 10],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.9,
        },
      },
      {
        id: "road-label",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "transportation_name",
        minzoom: 14,
        layout: { "symbol-placement": "line", "text-field": ["coalesce", ["get", "name:pt"], ["get", "name"]], "text-font": ["Noto Sans Regular"], "text-size": 10.5 },
        paint: { "text-color": "#56616c", "text-halo-color": TINTA, "text-halo-width": 1.4 },
      },
      {
        id: "estado-label",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "place",
        filter: ["==", "class", "state"],
        maxzoom: 7,
        layout: {
          "text-field": ["coalesce", ["get", "name:pt"], ["get", "name"]],
          "text-font": ["Noto Sans Regular"],
          "text-size": z(3, 9, 6, 11),
          "text-transform": "uppercase",
          "text-letter-spacing": 0.35,
          "text-max-width": 7,
        },
        paint: { "text-color": "#3b4651", "text-halo-color": TINTA, "text-halo-width": 1 },
      },
      {
        id: "cidade-label",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "place",
        filter: ["==", "class", "city"],
        layout: {
          "text-field": ["coalesce", ["get", "name:pt"], ["get", "name"]],
          "text-font": ["Noto Sans Regular"],
          "text-size": 11.5,
          "text-transform": "uppercase",
          "text-letter-spacing": 0.14,
          "text-max-width": 8,
        },
        paint: { "text-color": "#8a95a1", "text-halo-color": TINTA, "text-halo-width": 1.6 },
      },
      {
        id: "vila-label",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "place",
        filter: ["==", "class", "town"],
        minzoom: 8,
        layout: {
          "text-field": ["coalesce", ["get", "name:pt"], ["get", "name"]],
          "text-font": ["Noto Sans Regular"],
          "text-size": 10.5,
          "text-transform": "uppercase",
          "text-letter-spacing": 0.14,
          "text-max-width": 8,
        },
        paint: { "text-color": "#5e6874", "text-halo-color": TINTA, "text-halo-width": 1.6 },
      },
      {
        id: "bairro-label",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "place",
        filter: ["in", "class", "suburb", "neighbourhood"],
        minzoom: 12,
        layout: {
          "text-field": ["coalesce", ["get", "name:pt"], ["get", "name"]],
          "text-font": ["Noto Sans Regular"],
          "text-size": 10,
          "text-transform": "uppercase",
          "text-letter-spacing": 0.14,
          "text-max-width": 8,
        },
        paint: { "text-color": "#4f5965", "text-halo-color": TINTA, "text-halo-width": 1.6 },
      },
    ],
  };
}

/** Estilo Clean (inspirado na referência clara): fundo cinza-papel, ruas brancas e avenidas amarelas suaves. */
function estiloClean(): StyleSpecification {
  return {
    version: 8,
    name: "Garimpo Clean",
    glyphs: GLYPHS_URL,
    sources: {
      openmaptiles: {
        type: "vector",
        url: SOURCE_URL,
      },
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": "#eff1f5" } },
      { id: "park", type: "fill", source: "openmaptiles", "source-layer": "park", paint: { "fill-color": "#e2ece2" } },
      {
        id: "landcover",
        type: "fill",
        source: "openmaptiles",
        "source-layer": "landcover",
        filter: ["in", "class", "wood", "grass"],
        paint: { "fill-color": "#e6eee5", "fill-opacity": 0.7 },
      },
      { id: "water", type: "fill", source: "openmaptiles", "source-layer": "water", paint: { "fill-color": "#cfe0f2" } },
      {
        id: "waterway",
        type: "line",
        source: "openmaptiles",
        "source-layer": "waterway",
        paint: { "line-color": "#c6daf0", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.8, 15, 3] },
      },
      {
        id: "building-2d",
        type: "fill",
        source: "openmaptiles",
        "source-layer": "building",
        minzoom: 13,
        paint: { "fill-color": "#e2e6ec", "fill-outline-color": "#d6dce5" },
      },
      {
        id: "building-3d",
        type: "fill-extrusion",
        source: "openmaptiles",
        "source-layer": "building",
        minzoom: 14,
        paint: {
          "fill-extrusion-color": "#dce1e8",
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 10],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.85,
        },
      },
      {
        id: "road-minor",
        type: "line",
        source: "openmaptiles",
        "source-layer": "transportation",
        minzoom: 11,
        filter: ["in", "class", "minor", "service"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.8, 14, 2.8, 17, 6.5] },
      },
      {
        id: "road-secondary",
        type: "line",
        source: "openmaptiles",
        "source-layer": "transportation",
        minzoom: 9,
        filter: ["in", "class", "tertiary", "secondary"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1.2, 14, 4.2, 17, 9] },
      },
      {
        id: "road-primary-casing",
        type: "line",
        source: "openmaptiles",
        "source-layer": "transportation",
        filter: ["in", "class", "primary", "trunk", "motorway"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#e6c365", "line-width": ["interpolate", ["linear"], ["zoom"], 4, 1.4, 10, 4.4, 14, 7.8, 17, 13] },
      },
      {
        id: "road-primary",
        type: "line",
        source: "openmaptiles",
        "source-layer": "transportation",
        filter: ["in", "class", "primary", "trunk", "motorway"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#fce39a", "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.9, 10, 2.8, 14, 5.6, 17, 10] },
      },
      {
        id: "boundary",
        type: "line",
        source: "openmaptiles",
        "source-layer": "boundary",
        filter: ["<=", "admin_level", 4],
        paint: { "line-color": "#c7ced9", "line-width": 1, "line-dasharray": [3, 2] },
      },
      {
        id: "road-label",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "transportation_name",
        minzoom: 13,
        layout: {
          "symbol-placement": "line",
          "text-field": ["coalesce", ["get", "name:pt"], ["get", "name"]],
          "text-font": ["Noto Sans Regular"],
          "text-size": 11,
        },
        paint: { "text-color": "#5b6472", "text-halo-color": "#ffffff", "text-halo-width": 1.6 },
      },
      {
        id: "place-label",
        type: "symbol",
        source: "openmaptiles",
        "source-layer": "place",
        filter: ["in", "class", "city", "town", "suburb", "neighbourhood", "state"],
        layout: {
          "text-field": ["coalesce", ["get", "name:pt"], ["get", "name"]],
          "text-font": ["Noto Sans Regular"],
          "text-size": ["match", ["get", "class"], "city", 14, "state", 13, "town", 12, 11],
        },
        paint: { "text-color": "#374151", "text-halo-color": "#ffffff", "text-halo-width": 1.8 },
      },
    ],
  };
}
