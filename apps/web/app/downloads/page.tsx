'use client';

import Link from '../../components/nav-link';
import { useState } from 'react';
import { AppShell, panelClass, secondaryButtonClass } from '../../components/app-shell';
import { PageHeader } from '../../components/ui';
import { CopyButton, GuidedWizard, HelpBox } from '../../components/interface';

function Command({ label, text }: { label: string; text: string }) {
  return <div className="mt-3">
    <div className="mb-1 flex items-center justify-between gap-2"><span className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</span>
      <CopyButton text={text} label="Copiar" copiedLabel="Copiado ✓" /></div>
    <pre className="overflow-x-auto rounded-xl bg-neutral-950 p-3 text-xs leading-relaxed text-emerald-200"><code>{text}</code></pre>
  </div>;
}

export default function DownloadsPage() {
  const [serverAddress, setServerAddress] = useState('https://SEU-DOMINIO-DA-API/api/v1');
  const [accessKey, setAccessKey] = useState('rmagt_COLE_A_CHAVE_AQUI');
  const windowsCommand = `.\\install-windows.ps1 -ApiUrl "${serverAddress}" -Token "${accessKey}"`;
  const manualCommand = `RM_API_URL=${serverAddress} RM_AGENT_TOKEN=${accessKey} node src/agent.js`;
  const removeCommand = 'Unregister-ScheduledTask -TaskName "RM Print Agent" -Confirm:$false';

  return <AppShell title="Downloads e ajuda">
    <PageHeader title="Impressão de pedidos" subtitle="Configure a impressão automática dos pedidos nas impressoras do restaurante em poucos passos, sem precisar de conhecimentos técnicos." />
    <div className="grid gap-4 xl:grid-cols-[2fr_1fr]">
      <div className="space-y-4">
        <HelpBox topic="printAgent" />
        <section className={panelClass} aria-labelledby="agent-title">
          <h3 id="agent-title" className="text-base font-bold text-slate-900">Instalação guiada do agente de impressão</h3>
          <p className="mt-2 text-sm text-slate-600">O agente de impressão é um programa leve que fica no computador do restaurante e envia cada pedido para a impressora do setor certo.</p>
          <div className="mt-4">
            <GuidedWizard title="Passo a passo" steps={[
              {
                title: 'Criar o agente',
                content: <div className="space-y-2">
                  <p>Em <Link href="/production" className="font-semibold text-brand-700 hover:underline">Setores e impressão</Link>, abra a seção de agentes e crie um agente com o nome do computador (por exemplo, “Computador do caixa”).</p>
                  <p>A chave de acesso aparece <strong>uma única vez</strong>. Copie e guarde-a em local seguro, como se fosse uma senha.</p>
                </div>,
              },
              {
                title: 'Informar endereço e chave',
                content: <div className="space-y-3">
                  <label className="block text-sm font-semibold text-slate-700">Endereço do sistema (fornecido pela equipe que hospeda o sistema)
                    <input value={serverAddress} onChange={event => setServerAddress(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" placeholder="Endereço do servidor do sistema" aria-label="Endereço do sistema" />
                  </label>
                  <label className="block text-sm font-semibold text-slate-700">Chave de acesso do agente
                    <input value={accessKey} onChange={event => setAccessKey(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" placeholder="Cole aqui a chave que começa com rmagt_" aria-label="Chave de acesso do agente" />
                  </label>
                  <p className="text-xs text-slate-500">Os dois valores ficam apenas neste navegador e são usados para montar as instruções de instalação abaixo.</p>
                </div>,
              },
              {
                title: 'Instalar no computador das impressoras',
                content: <div className="space-y-3">
                  <p>O computador precisa estar ligado à internet e às impressoras, com <strong>Node.js 20 ou superior</strong> instalado, e a pasta do agente copiada (peça à equipe responsável pela instalação do sistema).</p>
                  <p><strong>Windows (recomendado):</strong> abra o PowerShell <strong>como Administrador</strong> dentro da pasta do agente e execute:</p>
                  <Command label="Instalar no Windows" text={windowsCommand} />
                  <p><strong>Linux, macOS ou teste manual:</strong> dentro da pasta do agente, execute:</p>
                  <Command label="Executar manualmente" text={manualCommand} />
                  <details className="text-xs text-slate-500"><summary className="cursor-pointer">Para a equipe técnica (remoção e opções avançadas)</summary>
                    <Command label="Remover a tarefa" text={removeCommand} />
                    <p className="mt-2">O intervalo de consulta pode ser ajustado por <code className="rounded bg-slate-100 px-1">RM_POLL_INTERVAL_MS</code> (padrão 3000 ms). O instalador ainda não foi validado em Windows neste ambiente de desenvolvimento; teste em uma máquina de homologação antes de usar em produção.</p>
                  </details>
                </div>,
              },
              {
                title: 'Testar a impressão',
                content: <div className="space-y-2">
                  <p>Depois de instalar, a tela de agentes passa a mostrar “Agente conectado” e os pedidos da fila começam a ser impressos.</p>
                  <p>Use o botão de teste de impressão na tela de setores e impressão para confirmar que a impressora recebe o cupom.</p>
                </div>,
              },
            ]} />
          </div>
        </section>
        <section className={panelClass} aria-labelledby="printer-title">
          <h3 id="printer-title" className="text-base font-bold text-slate-900">Como informar o endereço da impressora</h3>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-700">
            <li><strong>Impressora de rede:</strong> informe o número de rede da impressora (ex.: 192.168.0.50), porta 9100.</li>
            <li><strong>Impressora ligada por cabo, compartilhada ou serial:</strong> informe o caminho do dispositivo no computador do agente — no Windows, <code className="rounded bg-slate-100 px-1">\\COMPUTADOR\IMPRESSORA</code> ou <code className="rounded bg-slate-100 px-1">COM3</code>; no Linux, <code className="rounded bg-slate-100 px-1">/dev/usb/lp0</code>.</li>
          </ul>
        </section>
      </div>
      <aside className="space-y-4">
        <section className={panelClass}>
          <h3 className="text-base font-bold text-slate-900">Problemas comuns</h3>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-slate-700">
            <li><strong>Agente sem contato:</strong> confira a internet do computador, se o programa está aberto e se a chave de acesso foi colada corretamente.</li>
            <li><strong>Nada imprime:</strong> verifique se a impressora do setor está ativa e com o endereço correto.</li>
            <li><strong>Impressão em falha:</strong> após 3 tentativas o trabalho fica como falho para reenvio manual. Se a impressora imprimiu mas a confirmação se perdeu, o cupom pode sair duplicado — confira o papel antes de reenviar.</li>
          </ul>
        </section>
        <section className={panelClass}>
          <h3 className="text-base font-bold text-slate-900">Outros arquivos</h3>
          <p className="mt-2 text-sm text-slate-600">O arquivo de produtos para balança é gerado em <Link href="/scale-file" className="font-semibold text-brand-700 hover:underline">Arquivo para balança</Link>.</p>
        </section>
      </aside>
    </div>
  </AppShell>;
}
