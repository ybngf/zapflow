// Backup e restauração da unidade inteira (fica no Meu perfil de quem pode: dono e gestor).
import React, { useEffect, useRef, useState } from 'react';
import { DatabaseBackup, Download, RotateCcw, Upload } from 'lucide-react';

type Estado = { unidade: { id: string; nome: string } | null; copias: string[] };
type Resultado = { tabelas: number; linhas: number; feitoEm: string; copiaAntes: string };

const quando = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
};
const tamanho = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export function BackupUnidade() {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [senha, setSenha] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [feito, setFeito] = useState<Resultado | null>(null);
  const [desfeito, setDesfeito] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch('/api/backup-unidade', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setEstado({ unidade: j.unidade, copias: j.copias || [] }))
      .catch(() => {});
  }, []);
  if (!estado) return null;
  const nome = estado.unidade?.nome || 'esta unidade';

  const restaurar = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!arquivo || !senha) return;
    setOcupado(true);
    setErro('');
    try {
      const r = await fetch('/api/backup-unidade/restaurar', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Senha': encodeURIComponent(senha) },
        body: arquivo,
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Não restaurou.');
      setFeito(j);
      setArquivo(null);
      if (input.current) input.current.value = '';
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não restaurou.');
    } finally {
      setOcupado(false);
    }
  };
  const desfazer = async () => {
    if (!feito || !senha) return;
    setOcupado(true);
    setErro('');
    try {
      const r = await fetch('/api/backup-unidade/desfazer', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ senha, copia: feito.copiaAntes }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Não desfez.');
      setDesfeito(true);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não desfez.');
    } finally {
      setOcupado(false);
    }
  };

  return (
    <section className="mp-bloco mp-backup">
      <h3>
        <DatabaseBackup size={14} /> Backup da unidade
      </h3>
      <p className="mp-nota">
        Um arquivo com tudo de <b>{nome}</b>: clientes, conversas, funil, propostas, contratos, processos, financeiro, agenda e configurações. Chaves de API e senhas não vão no arquivo; fotos e áudios também não.
      </p>
      <div className="mp-acoes mp-acoes-esq">
        <a className="pg-btn" href="/api/backup-unidade/arquivo" download>
          <Download size={14} /> Baixar backup agora
        </a>
        <button className="pg-btn is-quieto" type="button" onClick={() => input.current?.click()} disabled={ocupado}>
          <Upload size={14} /> Restaurar de um arquivo
        </button>
        <input
          ref={input}
          type="file"
          accept=".zapflow-backup,application/gzip"
          hidden
          onChange={(e) => {
            setArquivo(e.target.files?.[0] || null);
            setFeito(null);
            setDesfeito(false);
            setErro('');
          }}
        />
      </div>

      {arquivo && (
        <form className="mp-backup-confirma" onSubmit={restaurar}>
          <p>
            <b>Isto troca todos os dados de {nome}</b> pelos do arquivo <i>{arquivo.name}</i> ({tamanho(arquivo.size)}). O que entrou depois do backup some. Antes de trocar, guardo uma cópia de agora para você poder voltar.
          </p>
          <label className="mp-campo">
            <span>Confirme com a sua senha</span>
            <input className="input" type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} />
          </label>
          <div className="mp-acoes mp-acoes-esq">
            <button className="pg-btn is-perigo" type="submit" disabled={!senha || ocupado}>
              {ocupado ? 'Restaurando…' : 'Restaurar a unidade'}
            </button>
            <button className="pg-btn is-quieto" type="button" onClick={() => (setArquivo(null), input.current && (input.current.value = ''))}>
              Cancelar
            </button>
          </div>
        </form>
      )}

      {feito && (
        <div className="mp-backup-feito" role="status">
          <p>
            {desfeito ? (
              <>Voltou como estava antes da restauração.</>
            ) : (
              <>
                Restaurado: {feito.linhas.toLocaleString('pt-BR')} registros em {feito.tabelas} tabelas, do backup de {quando(feito.feitoEm)}.
              </>
            )}
          </p>
          <div className="mp-acoes mp-acoes-esq">
            <button className="pg-btn" type="button" onClick={() => window.location.reload()}>
              Recarregar a tela
            </button>
            {!desfeito && (
              <button className="pg-btn is-quieto" type="button" onClick={desfazer} disabled={ocupado || !senha}>
                <RotateCcw size={14} /> Desfazer a restauração
              </button>
            )}
          </div>
        </div>
      )}
      {erro && (
        <p className="proposal-error" role="alert">
          {erro}
        </p>
      )}
    </section>
  );
}
