// CEP: máscara e busca do endereço (servidor: /api/mapa/cep, BrasilAPI → ViaCEP).
// Usado na ficha do cliente e no cadastro de unidades.

export function digitosDoCep(valor: string) {
  return String(valor || '').replace(/\D/g, '').slice(0, 8);
}

export function mascaraCep(valor: string) {
  const d = digitosDoCep(valor);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

export type EnderecoDoCep = { cidade: string; uf: string; endereco: string };

/** Busca cidade, UF e "rua, bairro" do CEP. Lança erro com mensagem pronta para a tela. */
export async function buscarCep(cep: string): Promise<EnderecoDoCep> {
  const d = digitosDoCep(cep);
  if (d.length !== 8) throw new Error('O CEP precisa ter 8 dígitos.');
  const r = await fetch(`/api/mapa/cep/${d}`);
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error || 'Não achei esse CEP.');
  return {
    cidade: String(out.cidade || ''),
    uf: String(out.uf || '').toUpperCase(),
    endereco: String(out.endereco || '').replace(/ · /g, ', '),
  };
}

/** Troca o campo só se estiver vazio ou ainda com o que o CEP anterior pôs: o que a pessoa digitou fica. */
export function podeTrocar(atual: string, doCepAnterior?: string) {
  return !String(atual || '').trim() || (doCepAnterior !== undefined && atual === doCepAnterior);
}
