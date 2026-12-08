import React, { useState } from 'react';
import { Eye, LogOut } from 'lucide-react';
import { Avatar } from './ui/Kit';
import { sairDoVerComo, useEu } from '../lib/rede';

/** Faixa fixa enquanto o "ver como" está ligado: de quem é a tela, só leitura, e o botão de sair. */
export function FaixaVerComo() {
  const eu = useEu();
  const [saindo, setSaindo] = useState(false);
  if (!eu.verComo) return null;
  const cargo = eu.permissoes.nivel ? `nível ${eu.permissoes.nivel}` : '';
  return (
    <div className="vc-faixa" role="status">
      <span className="vc-olho" aria-hidden>
        <Eye size={15} />
      </span>
      <Avatar nome={eu.verComo.nome} id={eu.verComo.id} tamanho={26} />
      <span className="vc-txt">
        <span>
          Vendo como <b>{eu.verComo.nome}</b>
        </span>
        <small>
          {cargo && `${cargo} · `}só leitura: nada que você clicar será gravado
        </small>
      </span>
      <button
        className="vc-sair"
        type="button"
        disabled={saindo}
        onClick={() => {
          setSaindo(true);
          sairDoVerComo();
        }}
      >
        <LogOut size={14} /> Voltar para {eu.verComo.por.nome.split(' ')[0]}
      </button>
    </div>
  );
}
