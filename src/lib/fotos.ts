// Fotos da equipe (do "Meu perfil"), carregadas uma vez e usadas por todo Avatar.
// O Avatar procura pelo id (quando tem) ou pelo nome; sem foto, fica com as iniciais.
import { useSyncExternalStore } from 'react';

type Foto = { id: string; nome: string; foto: string };
let porId = new Map<string, string>();
let porNome = new Map<string, string>();
let versao = 0;
const ouvintes = new Set<() => void>();
let carregando: Promise<void> | null = null;

export function carregarFotos(forcar = false) {
  if (carregando && !forcar) return carregando;
  carregando = fetch('/api/perfil/fotos')
    .then((r) => (r.ok ? r.json() : { fotos: [] }))
    .then((j) => {
      const lista: Foto[] = Array.isArray(j.fotos) ? j.fotos : [];
      porId = new Map(lista.map((f) => [f.id, f.foto]));
      porNome = new Map(lista.map((f) => [f.nome.trim().toLowerCase(), f.foto]));
      versao += 1;
      ouvintes.forEach((f) => f());
    })
    .catch(() => {});
  return carregando;
}

export function fotoDe(id?: string | null, nome?: string | null): string | null {
  if (id && porId.has(id)) return porId.get(id) || null;
  if (nome) return porNome.get(nome.trim().toLowerCase()) || null;
  return null;
}

/** Re-renderiza quando as fotos chegam ou mudam. */
export function useFotos() {
  return useSyncExternalStore(
    (f) => {
      ouvintes.add(f);
      return () => ouvintes.delete(f);
    },
    () => versao
  );
}
