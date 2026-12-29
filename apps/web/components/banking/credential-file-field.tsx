'use client';

import { useId, useRef, useState } from 'react';
import { api, errorMessage } from '../../lib/api';

type EnvironmentKey = 'HOMOLOGATION' | 'PRODUCTION';

export type CredentialFileMeta = {
  fieldKey: string; fileName: string; extension: string; mimeType: string; sizeBytes: number; sha256: string;
  status: string; validFrom: string | null; validTo: string | null; holder: string | null; issuer: string | null;
  serial: string | null; cnpj: string | null; icpBrasil: boolean; keyMatches: boolean; warnings: string[];
  uploadedAt: string; updatedAt: string; daysLeft: number | null;
};

type Props = {
  institution: string;
  serviceKey: string;
  environment: EnvironmentKey;
  field: { key: string; label: string; required: boolean; help: string | null; accept: string[] | null; maxBytes: number | null };
  existing: CredentialFileMeta | null;
  password: string;
  disabled?: boolean;
  onChanged: () => Promise<void> | void;
  onNotice: (text: string, kind: 'success' | 'error') => void;
};

const ghostButton = 'inline-flex cursor-pointer items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-bold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50';
const dangerButton = 'rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-300 hover:bg-red-400/20 disabled:opacity-50';
const fieldLabel = 'text-[11px] font-bold text-amber-100/70';

const formatBytes = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
const formatDate = (iso: string | null) => iso ? new Date(iso).toLocaleDateString('pt-BR') : '—';
const formatCnpj = (cnpj: string) => cnpj.length === 14 ? cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : cnpj;

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo selecionado.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      if (comma < 0) { reject(new Error('Não foi possível ler o arquivo selecionado.')); return; }
      resolve(result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}

function validityTone(file: CredentialFileMeta) {
  if (file.daysLeft !== null && file.daysLeft < 0) return 'text-red-300';
  if (file.status === 'EXPIRING' || (file.daysLeft !== null && file.daysLeft <= 30)) return 'text-amber-300';
  return 'text-emerald-300';
}

function validityText(file: CredentialFileMeta) {
  if (file.daysLeft !== null && file.daysLeft < 0) return `Certificado expirado em ${formatDate(file.validTo)}`;
  if (file.daysLeft !== null && file.daysLeft <= 30) return `Vence em ${file.daysLeft} dia(s) — validade até ${formatDate(file.validTo)}`;
  return `Certificado válido até ${formatDate(file.validTo)}${file.daysLeft !== null ? ` (${file.daysLeft} dias restantes)` : ''}`;
}

export function CredentialFileField({ institution, serviceKey, environment, field, existing, password, disabled, onChanged, onNotice }: Props) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const accept = field.accept?.length ? field.accept : ['.pfx', '.p12'];
  const acceptAttribute = accept.join(',');
  const maxBytes = field.maxBytes ?? 512 * 1024;

  async function upload(file: File) {
    setError(null); setSuccess(null);
    const extension = /\.[A-Za-z0-9]+$/.exec(file.name)?.[0]?.toLowerCase() ?? '';
    if (!accept.includes(extension)) {
      setError(`Formato não aceito (${extension || 'sem extensão'}): envie um arquivo ${accept.join(' ou ')}.`);
      return;
    }
    if (file.size === 0) { setError('O arquivo selecionado está vazio.'); return; }
    if (file.size > maxBytes) { setError(`Arquivo muito grande (${formatBytes(file.size)}): o limite é ${formatBytes(maxBytes)}.`); return; }
    setUploading(true);
    try {
      const contentBase64 = await readAsBase64(file);
      const result = await api<{ file: CredentialFileMeta }>(`/rm-connect/bank-credentials/${institution}/${serviceKey}/files/${field.key}`, {
        method: 'POST',
        body: JSON.stringify({ environment, fileName: file.name, contentBase64, password: password.length > 0 ? password : undefined, replace: Boolean(existing) }),
      });
      const saved = result.file;
      const message = saved.daysLeft !== null && saved.daysLeft < 0
        ? `${saved.fileName} enviado, mas o certificado consta como expirado em ${formatDate(saved.validTo)}.`
        : `${saved.fileName} enviado e validado: certificado válido até ${formatDate(saved.validTo)}.`;
      setSuccess(message);
      onNotice(message, saved.daysLeft !== null && saved.daysLeft < 0 ? 'error' : 'success');
      await onChanged();
    } catch (failure) {
      const message = errorMessage(failure, 'Não foi possível enviar o arquivo do certificado');
      setError(message);
      onNotice(message, 'error');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function remove() {
    if (!existing) return;
    if (!window.confirm(`Remover o arquivo ${existing.fileName} deste campo (${environment === 'PRODUCTION' ? 'Produção' : 'Homologação'})?`)) return;
    setError(null); setSuccess(null); setRemoving(true);
    try {
      await api(`/rm-connect/bank-credentials/${institution}/${serviceKey}/files/${field.key}?environment=${environment}`, { method: 'DELETE' });
      setSuccess('Arquivo removido deste campo e ambiente.');
      onNotice('Arquivo do certificado removido.', 'success');
      await onChanged();
    } catch (failure) {
      const message = errorMessage(failure, 'Não foi possível remover o arquivo');
      setError(message);
      onNotice(message, 'error');
    } finally { setRemoving(false); }
  }

  const busy = uploading || removing;

  return <div className="sm:col-span-2 rounded-xl border border-amber-500/15 bg-black/30 p-3">
    <div className="flex flex-wrap items-baseline gap-x-2">
      <span className={fieldLabel}>{field.label}{field.required && <span className="text-amber-400"> *</span>}
        {existing && <span className="ml-1 text-emerald-300">(enviado)</span>}</span>
    </div>
    <p className="mt-0.5 text-[10px] leading-snug text-amber-100/45">Selecione o arquivo {accept.join(' ou ')} direto do computador (até {formatBytes(maxBytes)}). O servidor valida o conteúdo real, a senha do certificado e a validade — não é preciso converter para base64.</p>

    {existing && <div className="mt-2 rounded-lg border border-amber-500/20 bg-black/40 p-3 text-[11px] text-amber-100/75">
      <div className="flex flex-wrap items-center gap-2">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-amber-300" fill="none" stroke="currentColor" strokeWidth="1.7">
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M9 13h6M9 17h4" />
        </svg>
        <span className="min-w-0 break-all font-bold text-amber-50">{existing.fileName}</span>
        <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-200">{existing.extension.replace('.', '')}</span>
        <span className="text-[10px] text-amber-100/50">{formatBytes(existing.sizeBytes)}</span>
      </div>
      <p className={`mt-1.5 font-bold ${validityTone(existing)}`}>{validityText(existing)}</p>
      <dl className="mt-1.5 grid gap-x-3 gap-y-1 sm:grid-cols-2">
        {existing.holder && <div><dt className="inline font-bold text-amber-100/80">Titular: </dt><dd className="inline">{existing.holder}</dd></div>}
        {existing.issuer && <div><dt className="inline font-bold text-amber-100/80">Emissor: </dt><dd className="inline">{existing.issuer}</dd></div>}
        {existing.cnpj && <div><dt className="inline font-bold text-amber-100/80">CNPJ: </dt><dd className="inline">{formatCnpj(existing.cnpj)}</dd></div>}
        <div><dt className="inline font-bold text-amber-100/80">ICP-Brasil: </dt><dd className="inline">{existing.icpBrasil ? 'Sim' : 'Não identificado'}</dd></div>
        <div><dt className="inline font-bold text-amber-100/80">Chave privada confere: </dt><dd className="inline">{existing.keyMatches ? 'Sim' : 'Não'}</dd></div>
        <div><dt className="inline font-bold text-amber-100/80">Enviado em: </dt><dd className="inline">{new Date(existing.uploadedAt).toLocaleString('pt-BR')}</dd></div>
      </dl>
      <p className="mt-1 text-[10px] text-amber-100/35">Integridade SHA-256: <span title={existing.sha256} className="font-mono">{existing.sha256.slice(0, 16)}…</span></p>
      {existing.warnings.length > 0 && <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[10px] text-amber-300">
        {existing.warnings.map(warning => <li key={warning}>{warning}</li>)}
      </ul>}
    </div>}

    <div className="mt-2 flex flex-wrap items-center gap-2">
      <label htmlFor={inputId} aria-disabled={disabled || busy} className={`${ghostButton} ${disabled || busy ? 'pointer-events-none opacity-50' : ''}`}>
        {uploading ? 'Enviando e validando…' : existing ? 'Substituir arquivo' : 'Selecionar arquivo'}
      </label>
      <input ref={inputRef} id={inputId} type="file" accept={acceptAttribute} className="sr-only" disabled={disabled || busy}
        onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file); }} />
      {existing && <button type="button" onClick={() => void remove()} disabled={disabled || busy} className={dangerButton}>{removing ? 'Removendo…' : 'Remover arquivo'}</button>}
    </div>

    {error && <p role="alert" className="mt-2 rounded-lg border border-red-400/30 bg-red-500/10 p-2 text-[11px] text-red-200">{error}</p>}
    {success && <p role="status" className="mt-2 rounded-lg border border-emerald-400/25 bg-emerald-500/10 p-2 text-[11px] text-emerald-200">{success}</p>}
    {field.help && <span className="mt-1.5 block text-[10px] font-normal text-amber-100/40">{field.help}</span>}
  </div>;
}
