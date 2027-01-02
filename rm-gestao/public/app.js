import { applyTheme, loadTheme, randomTheme, saveTheme, THEMES } from './theme.mjs';

const state = {
  user: null,
  csrf: '',
  screen: 'dashboard',
  clientId: null,
  theme: loadTheme(localStorage),
  competence: new Date().toISOString().slice(0, 7),
};
let randomCount = 0;

const root = document.documentElement;
applyTheme(root, state.theme);

const app = document.getElementById('app');

function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function money(v) {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
function fmtDate(v) {
  if (!v) return '—';
  return String(v).slice(0, 10).split('-').reverse().join('/');
}
function badge(text, tone = '') {
  return `<span class="badge ${tone}">${esc(text)}</span>`;
}

async function ensureSession() {
  const res = await fetch('/api/me', { credentials: 'same-origin' });
  if (!res.ok) {
    state.user = null;
    state.csrf = '';
    renderLogin();
    return false;
  }
  const me = await res.json();
  state.user = me.user;
  state.csrf = me.csrf;
  return true;
}

async function api(path, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const headers = { ...(opts.headers || {}) };
  let body = opts.body;
  if (body !== undefined && typeof body !== 'string') {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(body);
  }
  if (method !== 'GET' && method !== 'HEAD') headers['x-csrf-token'] = state.csrf;
  const res = await fetch(`/api${path}`, { method, headers, body, credentials: 'same-origin' });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json().catch(() => null) : await res.text();
  if (!res.ok) {
    if (opts.revalidate !== false) await ensureSession();
    throw new Error(data && data.message ? data.message : `Falha na requisição (${res.status})`);
  }
  return data;
}

function setTheme(theme) {
  state.theme = theme;
  applyTheme(root, theme);
  saveTheme(localStorage, theme);
  renderThemeBar();
}

function renderThemeBar() {
  const bar = document.getElementById('theme-bar');
  if (!bar) return;
  const mode = state.theme.mode;
  bar.innerHTML = `
    <div class="themes">
      <button class="btn ghost ${mode === 'light' ? 'active' : ''}" data-theme-btn="light" title="Tema claro">Claro</button>
      <button class="btn ghost ${mode === 'dark' ? 'active' : ''}" data-theme-btn="dark" title="Tema escuro">Escuro</button>
      <button class="btn ghost ${mode === 'random' ? 'active' : ''}" data-theme-btn="random" title="Cores aleatórias">Cores aleatórias</button>
    </div>`;
  bar.querySelectorAll('[data-theme-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.themeBtn;
      if (target === 'random') {
        randomCount += 1;
        const base = randomCount % 2 === 0 ? 'light' : 'dark';
        setTheme(randomTheme(base, Math.random));
      } else {
        const t = THEMES[target];
        setTheme({ mode: target, vars: t.vars });
      }
    });
  });
}

function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.className = `toast ${isError ? 'error' : ''} show`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.className = 'toast'; }, 3500);
}

function renderLogin() {
  app.innerHTML = `
    <div class="login card">
      <h1 style="color:var(--accent);margin-top:0">RM Gestão Empresarial</h1>
      <p class="hint">Acesse com o usuário administrador criado na primeira execução (ou definido em RM_GESTAO_ADMIN_USER / RM_GESTAO_ADMIN_PASSWORD).</p>
      <form id="login-form">
        <div class="field"><label>Usuário</label><input name="username" autocomplete="username" required /></div>
        <div class="field"><label>Senha</label><input name="password" type="password" autocomplete="current-password" required /></div>
        <button class="btn" type="submit">Entrar</button>
        <div class="error" id="login-error"></div>
      </form>
      <div id="login-theme" style="margin-top:14px"></div>
    </div>`;
  const themeHost = document.getElementById('login-theme');
  const fill = () => {
    themeHost.innerHTML = `<div class="themes">
      <button class="btn ghost" data-t="light">Claro</button>
      <button class="btn ghost" data-t="dark">Escuro</button>
      <button class="btn ghost" data-t="random">Cores aleatórias</button></div>`;
    themeHost.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.t === 'random') { randomCount += 1; setTheme(randomTheme(randomCount % 2 === 0 ? 'light' : 'dark', Math.random)); }
      else setTheme({ mode: b.dataset.t, vars: THEMES[b.dataset.t].vars });
    }));
  };
  fill();
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const out = await api('/login', { method: 'POST', body: { username: fd.get('username'), password: fd.get('password') }, revalidate: false });
      state.user = out.user;
      state.csrf = out.csrf;
      renderShell();
    } catch (err) {
      document.getElementById('login-error').textContent = err.message;
    }
  });
}

const NAV = [
  ['dashboard', 'Painel'],
  ['clients', 'Clientes'],
  ['contracts', 'Contratos'],
  ['fees', 'Mensalidades'],
  ['boletos', 'Boletos'],
  ['negotiations', 'Negociações'],
  ['banks', 'Bancos'],
  ['charges', 'Cobranças'],
  ['finance', 'Financeiro'],
  ['reports', 'Relatórios'],
  ['settings', 'Configurações'],
  ['audit', 'Auditoria'],
];

function renderShell() {
  app.innerHTML = `
    <div class="shell">
      <aside>
        <h1>RM Gestão</h1>
        <div class="hint" style="margin-bottom:8px">${esc(state.user.name || state.user.username)} · ${esc(state.user.role)}</div>
        ${NAV.map(([k, label]) => `<button data-nav="${k}" class="${state.screen === k ? 'active' : ''}">${label}</button>`).join('')}
        <div style="margin-top:auto;padding-top:12px">
          <button data-nav="logout" class="btn ghost" style="width:100%">Sair</button>
        </div>
      </aside>
      <main>
        <header class="top">
          <strong id="screen-title"></strong>
          <div id="theme-bar"></div>
        </header>
        <div id="toast" class="toast"></div>
        <div id="content"></div>
      </main>
    </div>`;
  app.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', async () => {
    const k = b.dataset.nav;
    if (k === 'logout') {
      try { await api('/logout', { method: 'POST' }); } catch { /* ignore */ }
      state.user = null;
      renderLogin();
      return;
    }
    state.screen = k;
    state.clientId = null;
    renderShell();
  }));
  renderThemeBar();
  renderScreen();
}

async function renderScreen() {
  const titleEl = document.getElementById('screen-title');
  const content = document.getElementById('content');
  const title = (NAV.find(([k]) => k === state.screen) || [, ''])[1];
  if (titleEl) titleEl.textContent = title;
  if (!content) return;
  content.innerHTML = '<p class="hint">Carregando…</p>';
  try {
    const view = await SCREENS[state.screen]();
    content.innerHTML = view.html;
    if (view.bind) await view.bind(content);
  } catch (err) {
    content.innerHTML = `<div class="card"><div class="error">${esc(err.message)}</div></div>`;
  }
}

function options(items, valueKey, labelKey, selected) {
  return items.map((i) => `<option value="${esc(i[valueKey])}" ${String(i[valueKey]) === String(selected) ? 'selected' : ''}>${esc(i[labelKey])}</option>`).join('');
}

const SCREENS = {
  async dashboard() {
    const d = await api(`/dashboard?competence=${encodeURIComponent(state.competence)}`);
    const kpi = (label, value) => `<div class="card kpi"><div class="label">${esc(label)}</div><div class="value">${value}</div></div>`;
    return {
      html: `
        <div class="grid">
          ${kpi('Clientes ativos', d.clients_active)}
          ${kpi('Mensalidades em aberto', `${d.fees.open + d.fees.overdue} · ${money(d.fees.open_amount)}`)}
          ${kpi('Recebido na competência', money(d.fees.paid_amount))}
          ${kpi('Resultado', money(d.result))}
          ${kpi('Boletos', `${d.boletos.total} total · ${d.boletos.paid} pagos`)}
          ${kpi('Despesas pagas', money(d.payables_paid))}
        </div>
        <div class="card">
          <h3 style="margin-top:0">Mensalidades em atraso</h3>
          ${d.overdue.length ? `<table><thead><tr><th>Cliente</th><th>Competência</th><th>Vencimento</th><th>Valor</th></tr></thead><tbody>
            ${d.overdue.map((o) => `<tr><td>${esc(o.razao_social)}</td><td>${esc(o.competence)}</td><td>${fmtDate(o.due_date)}</td><td>${money(o.total)}</td></tr>`).join('')}
          </tbody></table>` : '<p class="hint">Nenhuma mensalidade em atraso.</p>'}
        </div>
        <div class="card">
          <h3 style="margin-top:0">Últimos meses</h3>
          <table><thead><tr><th>Competência</th><th>Recebido</th><th>Em aberto</th></tr></thead><tbody>
            ${d.monthly.map((m) => `<tr><td>${esc(m.competence)}</td><td>${money(m.received)}</td><td>${money(m.open)}</td></tr>`).join('') || '<tr><td colspan="3">Sem lançamentos</td></tr>'}
          </tbody></table>
        </div>`,
    };
  },

  async clients() {
    if (state.clientId) return clientDetail();
    const { items } = await api('/clients');
    return {
      html: `
        <div class="card">
          <h3 style="margin-top:0">Novo cliente</h3>
          <form id="client-form">
            <div class="row">
              <div class="field"><label>CNPJ ou CPF</label><input name="cpf_cnpj" required /></div>
              <div class="field"><label>Razão social</label><input name="razao_social" required /></div>
              <div class="field"><label>Nome fantasia</label><input name="nome_fantasia" /></div>
            </div>
            <div class="row">
              <div class="field"><label>E-mail financeiro</label><input name="email_financeiro" type="email" /></div>
              <div class="field"><label>WhatsApp</label><input name="whatsapp" /></div>
              <div class="field"><label>Dia de vencimento</label><input name="due_day" type="number" min="1" max="28" value="10" /></div>
              <div class="field"><label>Valor mensal</label><input name="monthly_value" type="number" step="0.01" min="0" /></div>
            </div>
            <div class="row">
              <div class="field"><label>Cidade</label><input name="cidade" /></div>
              <div class="field"><label>UF</label><input name="estado" maxlength="2" /></div>
              <div class="field"><label>Responsável</label><input name="responsavel" /></div>
            </div>
            <div class="row">
              <button type="button" class="btn ghost" id="lookup-cnpj">Consultar CNPJ</button>
              <button type="submit" class="btn">Cadastrar cliente</button>
            </div>
            <div class="error" id="client-error"></div>
          </form>
        </div>
        <div class="card">
          <h3 style="margin-top:0">Clientes (${items.length})</h3>
          ${items.length ? `<table><thead><tr><th>Código</th><th>Razão social</th><th>CNPJ/CPF</th><th>Mensal</th><th>Status</th><th></th></tr></thead><tbody>
            ${items.map((c) => `<tr>
              <td>${esc(c.code)}</td><td>${esc(c.razao_social)}</td><td>${esc(c.cpf_cnpj)}</td><td>${money(c.monthly_value)}</td>
              <td>${badge(c.status === 'active' ? 'Ativo' : c.status, c.status === 'active' ? 'ok' : '')}</td>
              <td><button class="btn ghost" data-client="${c.id}">Abrir</button></td></tr>`).join('')}
          </tbody></table>` : '<p class="hint">Nenhum cliente cadastrado.</p>'}
        </div>`,
      bind: (el) => {
        const form = el.querySelector('#client-form');
        el.querySelector('#lookup-cnpj').addEventListener('click', async () => {
          try {
            const r = await api(`/lookup/cnpj/${encodeURIComponent(form.cpf_cnpj.value)}`);
            if (r.razao_social) form.razao_social.value = r.razao_social;
            if (r.nome_fantasia) form.nome_fantasia.value = r.nome_fantasia;
            if (r.email) form.email_financeiro.value = r.email;
            if (r.whatsapp || r.telefone) form.whatsapp.value = r.whatsapp || r.telefone;
            if (r.cidade) form.cidade.value = r.cidade;
            if (r.estado) form.estado.value = r.estado;
            toast('Dados do CNPJ preenchidos.');
          } catch (err) { el.querySelector('#client-error').textContent = err.message; }
        });
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const body = Object.fromEntries(new FormData(form).entries());
          try {
            const created = await api('/clients', { method: 'POST', body });
            state.clientId = created.id;
            renderScreen();
          } catch (err) { el.querySelector('#client-error').textContent = err.message; }
        });
        el.querySelectorAll('[data-client]').forEach((b) => b.addEventListener('click', () => { state.clientId = Number(b.dataset.client); renderScreen(); }));
      },
    };
  },

  async contracts() {
    const [{ items: clients }, { items: templates }, { items: clauses }, { items: contracts }] = await Promise.all([
      api('/clients'), api('/contract-templates'), api('/clauses'), api('/contracts'),
    ]);
    return {
      html: `
        <div class="card">
          <h3 style="margin-top:0">Gerar contrato</h3>
          <form id="contract-form">
            <div class="row">
              <div class="field"><label>Cliente</label><select name="client_id" required>${options(clients, 'id', 'razao_social')}</select></div>
              <div class="field"><label>Modelo</label><select name="template_id" required>${options(templates, 'id', 'name')}</select></div>
              <div class="field"><label>Início</label><input name="start_date" type="date" required /></div>
              <div class="field"><label>Meses</label><input name="months" type="number" min="1" value="12" /></div>
              <div class="field"><label>Valor mensal (opcional)</label><input name="monthly_value" type="number" step="0.01" min="0" /></div>
            </div>
            <fieldset style="border:1px solid var(--border);border-radius:8px;margin-bottom:10px">
              <legend class="hint">Cláusulas</legend>
              ${clauses.map((c) => `<label style="display:flex;gap:6px;align-items:center;margin:4px 0"><input type="checkbox" name="clause_ids" value="${c.id}" style="width:auto" /> ${esc(c.category)} — ${esc(c.title)}</label>`).join('')}
            </fieldset>
            <button class="btn" type="submit">Gerar contrato</button>
            <div class="error" id="contract-error"></div>
          </form>
        </div>
        <div class="card">
          <h3 style="margin-top:0">Contratos (${contracts.length})</h3>
          ${contracts.length ? `<table><thead><tr><th>Número</th><th>Cliente</th><th>Valor</th><th>Vigência</th><th>Status</th><th></th></tr></thead><tbody>
            ${contracts.map((c) => `<tr><td>${esc(c.number)}</td><td>${esc(c.razao_social)}</td><td>${money(c.monthly_value)}</td>
              <td>${fmtDate(c.start_date)} a ${fmtDate(c.end_date)}</td><td>${badge(c.status, c.status === 'active' ? 'ok' : '')}</td>
              <td><a class="btn ghost" href="/api/contracts/${c.id}/pdf" target="_blank" rel="noopener">PDF</a></td></tr>`).join('')}
          </tbody></table>` : '<p class="hint">Nenhum contrato gerado.</p>'}
        </div>`,
      bind: (el) => {
        const form = el.querySelector('#contract-form');
        const today = new Date().toISOString().slice(0, 10);
        form.start_date.value = today;
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const body = {
            client_id: Number(form.client_id.value), template_id: Number(form.template_id.value),
            start_date: form.start_date.value, months: Number(form.months.value || 12),
            clause_ids: [...form.querySelectorAll('input[name="clause_ids"]:checked')].map((i) => Number(i.value)),
          };
          if (form.monthly_value.value) body.monthly_value = Number(form.monthly_value.value);
          try { await api('/contracts/generate', { method: 'POST', body }); toast('Contrato gerado.'); renderScreen(); }
          catch (err) { el.querySelector('#contract-error').textContent = err.message; }
        });
      },
    };
  },

  async fees() {
    const { items } = await api(`/fees?competence=${encodeURIComponent(state.competence)}`);
    const statusTone = { paid: 'ok', overdue: 'danger', open: 'warn', cancelled: '' };
    const statusLabel = { paid: 'Paga', overdue: 'Vencida', open: 'Aberta', cancelled: 'Cancelada', negotiated: 'Negociada' };
    return {
      html: `
        <div class="card">
          <div class="row">
            <div class="field"><label>Competência</label><input id="competence" value="${esc(state.competence)}" placeholder="AAAA-MM" /></div>
            <button class="btn ghost" id="filter-fees">Filtrar</button>
            <button class="btn" id="generate-fees">Gerar mensalidades da competência</button>
          </div>
        </div>
        <div class="card">
          <h3 style="margin-top:0">Mensalidades (${items.length})</h3>
          ${items.length ? `<table><thead><tr><th>Cliente</th><th>Competência</th><th>Vencimento</th><th>Valor</th><th>Status</th><th>Ações</th></tr></thead><tbody>
            ${items.map((f) => `<tr><td>${esc(f.razao_social)}</td><td>${esc(f.competence)}</td><td>${fmtDate(f.due_date)}</td><td>${money(f.total)}</td>
              <td>${badge(statusLabel[f.status] || f.status, statusTone[f.status] || '')}</td>
              <td>
                ${['open', 'overdue', 'negotiated'].includes(f.status) ? `<button class="btn ghost" data-pay="${f.id}">Marcar paga</button> <button class="btn ghost" data-boleto="${f.id}">Gerar boleto</button>` : ''}
              </td></tr>`).join('')}
          </tbody></table>` : '<p class="hint">Sem mensalidades nessa competência.</p>'}
        </div>`,
      bind: (el) => {
        el.querySelector('#filter-fees').addEventListener('click', () => { state.competence = el.querySelector('#competence').value.trim(); renderScreen(); });
        el.querySelector('#generate-fees').addEventListener('click', async () => {
          try { const r = await api('/fees/generate', { method: 'POST', body: { competence: el.querySelector('#competence').value.trim() } }); toast(`${r.created} mensalidade(s) gerada(s).`); renderScreen(); }
          catch (err) { toast(err.message, true); }
        });
        el.querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', async () => {
          try { await api(`/fees/${b.dataset.pay}/pay`, { method: 'PUT', body: {} }); toast('Mensalidade marcada como paga.'); renderScreen(); }
          catch (err) { toast(err.message, true); }
        }));
        el.querySelectorAll('[data-boleto]').forEach((b) => b.addEventListener('click', async () => {
          try {
            const created = await api('/boletos', { method: 'POST', body: { fee_id: Number(b.dataset.boleto) } });
            await api(`/boletos/${created.id}/issue`, { method: 'POST', body: {} });
            toast(`Boleto #${created.id} emitido.`);
            state.screen = 'boletos';
            renderShell();
          } catch (err) { toast(err.message, true); }
        }));
      },
    };
  },

  async boletos() {
    const [{ items }, { items: clients }] = await Promise.all([api('/boletos'), api('/clients')]);
    const statusTone = { paid: 'ok', issued: 'warn', pending_issue: 'warn', cancelled: '' };
    const statusLabel = { paid: 'Pago', issued: 'Emitido', pending_issue: 'Pendente de emissão', cancelled: 'Cancelado' };
    return {
      html: `
        <div class="card">
          <h3 style="margin-top:0">Novo boleto avulso</h3>
          <form id="boleto-form">
            <div class="row">
              <div class="field"><label>Cliente</label><select name="client_id" required>${options(clients, 'id', 'razao_social')}</select></div>
              <div class="field"><label>Valor</label><input name="amount" type="number" step="0.01" min="0.01" required /></div>
              <div class="field"><label>Vencimento</label><input name="due_date" type="date" required /></div>
              <div class="field"><label>Descrição</label><input name="description" /></div>
            </div>
            <button class="btn" type="submit">Gerar boleto</button>
            <div class="error" id="boleto-error"></div>
          </form>
        </div>
        <div class="card">
          <h3 style="margin-top:0">Boletos (${items.length})</h3>
          ${items.length ? `<table><thead><tr><th>#</th><th>Cliente</th><th>Vencimento</th><th>Valor</th><th>Status</th><th>Linha digitável</th><th>Ações</th></tr></thead><tbody>
            ${items.map((b) => `<tr><td>${b.id}</td><td>${esc(b.razao_social)}</td><td>${fmtDate(b.due_date)}</td><td>${money(b.amount)}</td>
              <td>${badge(statusLabel[b.status] || b.status, statusTone[b.status] || '')}</td><td><code>${esc(b.linha_digitavel)}</code></td>
              <td>
                ${b.status === 'pending_issue' ? `<button class="btn ghost" data-issue="${b.id}">Emitir</button> ` : ''}
                ${['pending_issue', 'issued'].includes(b.status) ? `<button class="btn ghost" data-pay="${b.id}">Pago</button> <button class="btn ghost" data-cancel="${b.id}">Cancelar</button> ` : ''}
                <a class="btn ghost" href="/api/boletos/${b.id}/pdf" target="_blank" rel="noopener">PDF</a>
              </td></tr>`).join('')}
          </tbody></table>` : '<p class="hint">Nenhum boleto gerado.</p>'}
        </div>`,
      bind: (el) => {
        const form = el.querySelector('#boleto-form');
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const body = Object.fromEntries(new FormData(form).entries());
          body.client_id = Number(body.client_id); body.amount = Number(body.amount);
          try { await api('/boletos', { method: 'POST', body }); toast('Boleto gerado.'); renderScreen(); }
          catch (err) { el.querySelector('#boleto-error').textContent = err.message; }
        });
        el.querySelectorAll('[data-issue]').forEach((b) => b.addEventListener('click', async () => {
          try { await api(`/boletos/${b.dataset.issue}/issue`, { method: 'POST', body: {} }); toast('Boleto emitido.'); renderScreen(); }
          catch (err) { toast(err.message, true); }
        }));
        el.querySelectorAll('[data-pay]').forEach((b) => b.addEventListener('click', async () => {
          try { await api(`/boletos/${b.dataset.pay}/pay`, { method: 'PUT', body: {} }); toast('Pagamento confirmado.'); renderScreen(); }
          catch (err) { toast(err.message, true); }
        }));
        el.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
          try { await api(`/boletos/${b.dataset.cancel}/cancel`, { method: 'POST', body: {} }); toast('Boleto cancelado.'); renderScreen(); }
          catch (err) { toast(err.message, true); }
        }));
      },
    };
  },

  async negotiations() {
    const [{ items }, { items: clients }, { items: fees }] = await Promise.all([api('/negotiations'), api('/clients'), api('/fees')]);
    const openFees = fees.filter((f) => ['open', 'overdue'].includes(f.status));
    return {
      html: `
        <div class="card">
          <h3 style="margin-top:0">Nova negociação</h3>
          <form id="neg-form">
            <div class="row">
              <div class="field"><label>Cliente</label><select name="client_id" required>${options(clients, 'id', 'razao_social')}</select></div>
              <div class="field"><label>Desconto</label><input name="discount" type="number" step="0.01" min="0" value="0" /></div>
              <div class="field"><label>Parcelas</label><input name="installments" type="number" min="1" value="1" /></div>
              <div class="field"><label>1º vencimento</label><input name="first_due_date" type="date" required /></div>
            </div>
            <div class="hint" style="margin-bottom:8px">Selecione as mensalidades em aberto:</div>
            <div style="max-height:180px;overflow:auto;margin-bottom:10px">
              ${openFees.map((f) => `<label style="display:flex;gap:6px;align-items:center;margin:4px 0"><input type="checkbox" name="fee_ids" value="${f.id}" style="width:auto" /> ${esc(f.razao_social)} — ${esc(f.competence)} — ${money(f.total)}</label>`).join('') || '<span class="hint">Nenhuma mensalidade em aberto.</span>'}
            </div>
            <button class="btn" type="submit">Criar negociação</button>
            <div class="error" id="neg-error"></div>
          </form>
        </div>
        <div class="card">
          <h3 style="margin-top:0">Negociações (${items.length})</h3>
          ${items.length ? `<table><thead><tr><th>#</th><th>Cliente</th><th>Total</th><th>Parcelas</th><th>Status</th><th>Data</th></tr></thead><tbody>
            ${items.map((n) => `<tr><td>${n.id}</td><td>${esc(n.razao_social)}</td><td>${money(n.total)}</td><td>${n.installments}</td><td>${badge(n.status)}</td><td>${fmtDate(n.created_at)}</td></tr>`).join('')}
          </tbody></table>` : '<p class="hint">Nenhuma negociação registrada.</p>'}
        </div>`,
      bind: (el) => {
        const form = el.querySelector('#neg-form');
        form.first_due_date.value = new Date().toISOString().slice(0, 10);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const body = {
            client_id: Number(form.client_id.value), discount: Number(form.discount.value || 0),
            installments: Number(form.installments.value || 1), first_due_date: form.first_due_date.value,
            fee_ids: [...form.querySelectorAll('input[name="fee_ids"]:checked')].map((i) => Number(i.value)),
          };
          try { await api('/negotiations', { method: 'POST', body }); toast('Negociação criada.'); renderScreen(); }
          catch (err) { el.querySelector('#neg-error').textContent = err.message; }
        });
      },
    };
  },

  async banks() {
    const { items } = await api('/banks');
    return {
      html: `<div class="card">
        <h3 style="margin-top:0">Bancos</h3>
        <p class="hint">As credenciais são guardadas cifradas no servidor. Teste real só ocorre após configurar URL e credenciais.</p>
        ${items.map((b) => `<div class="card" style="background:var(--panel-2)">
          <div class="row" style="justify-content:space-between"><strong>${esc(b.name)} (${esc(b.code)})</strong>${badge(b.status, b.status === 'conectado' ? 'ok' : b.status === 'erro' ? 'danger' : 'warn')}</div>
          <p class="hint">${esc(b.notes || '')}</p>
          <form data-bank="${b.id}">
            <div class="row">
              <div class="field"><label>URL base</label><input name="base_url" value="${esc(b.base_url || '')}" /></div>
              <div class="field"><label>Ambiente</label><select name="environment"><option value="homologacao" ${b.environment === 'homologacao' ? 'selected' : ''}>Homologação</option><option value="producao" ${b.environment === 'producao' ? 'selected' : ''}>Produção</option></select></div>
              <div class="field"><label>Client ID / Token</label><input name="client_id" placeholder="${b.has_config ? 'Configurado' : 'Não configurado'}" /></div>
              <div class="field"><label>Client Secret</label><input name="client_secret" type="password" placeholder="${b.has_config ? 'Configurado' : 'Não configurado'}" /></div>
              <div class="field"><label>Webhook secret</label><input name="webhook_secret" type="password" /></div>
            </div>
            <button class="btn ghost" type="submit">Salvar</button>
            <button class="btn ghost" type="button" data-test="${b.id}">Testar conexão</button>
          </form>
          ${b.last_error ? `<div class="error">${esc(b.last_error)}</div>` : ''}
        </div>`).join('')}
      </div>`,
      bind: (el) => {
        el.querySelectorAll('form[data-bank]').forEach((f) => {
          f.addEventListener('submit', async (e) => {
            e.preventDefault();
            const id = f.dataset.bank;
            const fd = new FormData(f);
            const body = { base_url: fd.get('base_url'), environment: fd.get('environment') };
            const cfg = {};
            for (const k of ['client_id', 'client_secret', 'webhook_secret']) if (String(fd.get(k) || '').trim()) cfg[k] = String(fd.get(k)).trim();
            if (Object.keys(cfg).length) body.config = cfg;
            try { await api(`/banks/${id}`, { method: 'PUT', body }); toast('Banco atualizado.'); renderScreen(); }
            catch (err) { toast(err.message, true); }
          });
        });
        el.querySelectorAll('[data-test]').forEach((b) => b.addEventListener('click', async () => {
          try { const r = await api(`/banks/${b.dataset.test}/test`, { method: 'POST', body: {} }); toast(r.message || (r.ok ? 'Conexão OK' : 'Falha'), !r.ok); renderScreen(); }
          catch (err) { toast(err.message, true); }
        }));
      },
    };
  },

  async charges() {
    const [{ items: rules }, { items: templates }, { items: queue }] = await Promise.all([api('/charge-rules'), api('/templates'), api('/queue')]);
    return {
      html: `
        <div class="card">
          <h3 style="margin-top:0">Regras de cobrança</h3>
          <table><thead><tr><th>Evento</th><th>Descrição</th><th>Dias</th><th>Modelo</th><th>Canal</th><th>Ativa</th></tr></thead><tbody>
            ${rules.map((r) => `<tr><td>${esc(r.event)}</td><td>${esc(r.label)}</td><td>${r.offset_days}</td><td>${esc(r.template_key)}</td><td>${esc(r.channel)}</td>
              <td><button class="btn ghost" data-rule="${r.id}" data-enabled="${r.enabled ? 0 : 1}">${r.enabled ? 'Desativar' : 'Ativar'}</button></td></tr>`).join('')}
          </tbody></table>
        </div>
        <div class="card">
          <h3 style="margin-top:0">Fila de mensagens (${queue.length})</h3>
          <button class="btn" id="process-queue">Processar fila agora</button>
          ${queue.length ? `<table style="margin-top:10px"><thead><tr><th>#</th><th>Cliente</th><th>Canal</th><th>Destinatário</th><th>Status</th><th>Erro</th></tr></thead><tbody>
            ${queue.slice(0, 100).map((q) => `<tr><td>${q.id}</td><td>${esc(q.razao_social || '—')}</td><td>${esc(q.channel)}</td><td>${esc(q.recipient)}</td><td>${badge(q.status)}</td><td>${esc(q.error || '')}</td></tr>`).join('')}
          </tbody></table>` : '<p class="hint">Fila vazia.</p>'}
        </div>
        <div class="card">
          <h3 style="margin-top:0">Modelos de mensagem</h3>
          ${templates.map((t) => `<details><summary>${esc(t.name)} (${esc(t.channel)})</summary><pre style="white-space:pre-wrap;font-size:13px">${esc(t.body)}</pre></details>`).join('')}
        </div>`,
      bind: (el) => {
        el.querySelectorAll('[data-rule]').forEach((b) => b.addEventListener('click', async () => {
          try { await api(`/charge-rules/${b.dataset.rule}`, { method: 'PUT', body: { enabled: b.dataset.enabled === '1' } }); renderScreen(); }
          catch (err) { toast(err.message, true); }
        }));
        el.querySelector('#process-queue').addEventListener('click', async () => {
          try { const r = await api('/queue/process', { method: 'POST', body: {} }); toast(`${r.results.length} mensagem(ns) processada(s).`); renderScreen(); }
          catch (err) { toast(err.message, true); }
        });
      },
    };
  },

  async finance() {
    const [{ items: payables }, { items: withdrawals }] = await Promise.all([api('/payables'), api('/withdrawals')]);
    return {
      html: `
        <div class="card">
          <h3 style="margin-top:0">Nova despesa</h3>
          <form id="payable-form">
            <div class="row">
              <div class="field"><label>Nome</label><input name="name" required /></div>
              <div class="field"><label>Categoria</label><input name="category" /></div>
              <div class="field"><label>Fornecedor</label><input name="supplier" /></div>
              <div class="field"><label>Valor</label><input name="amount" type="number" step="0.01" min="0.01" required /></div>
              <div class="field"><label>Vencimento</label><input name="due_date" type="date" required /></div>
            </div>
            <button class="btn" type="submit">Lançar despesa</button>
          </form>
        </div>
        <div class="card">
          <h3 style="margin-top:0">Despesas (${payables.length})</h3>
          ${payables.length ? `<table><thead><tr><th>Nome</th><th>Categoria</th><th>Vencimento</th><th>Valor</th><th>Status</th><th></th></tr></thead><tbody>
            ${payables.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.category)}</td><td>${fmtDate(p.due_date)}</td><td>${money(p.amount)}</td>
              <td>${badge(p.status === 'paid' ? 'Paga' : 'Aberta', p.status === 'paid' ? 'ok' : 'warn')}</td>
              <td>${p.status !== 'paid' ? `<button class="btn ghost" data-paypay="${p.id}">Pagar</button>` : ''}</td></tr>`).join('')}
          </tbody></table>` : '<p class="hint">Nenhuma despesa.</p>'}
        </div>
        <div class="card">
          <h3 style="margin-top:0">Nova retirada</h3>
          <form id="wd-form">
            <div class="row">
              <div class="field"><label>Descrição</label><input name="description" /></div>
              <div class="field"><label>Valor</label><input name="amount" type="number" step="0.01" min="0.01" required /></div>
              <div class="field"><label>Data</label><input name="date" type="date" required /></div>
            </div>
            <button class="btn" type="submit">Lançar retirada</button>
          </form>
        </div>
        <div class="card">
          <h3 style="margin-top:0">Retiradas (${withdrawals.length})</h3>
          ${withdrawals.length ? `<table><thead><tr><th>Data</th><th>Descrição</th><th>Valor</th></tr></thead><tbody>
            ${withdrawals.map((w) => `<tr><td>${fmtDate(w.date)}</td><td>${esc(w.description)}</td><td>${money(w.amount)}</td></tr>`).join('')}
          </tbody></table>` : '<p class="hint">Nenhuma retirada.</p>'}
        </div>`,
      bind: (el) => {
        const pform = el.querySelector('#payable-form');
        pform.due_date.value = new Date().toISOString().slice(0, 10);
        pform.addEventListener('submit', async (e) => {
          e.preventDefault();
          const body = Object.fromEntries(new FormData(pform).entries());
          body.amount = Number(body.amount);
          try { await api('/payables', { method: 'POST', body }); toast('Despesa lançada.'); renderScreen(); }
          catch (err) { toast(err.message, true); }
        });
        el.querySelectorAll('[data-paypay]').forEach((b) => b.addEventListener('click', async () => {
          try { await api(`/payables/${b.dataset.paypay}/pay`, { method: 'PUT', body: {} }); toast('Despesa paga.'); renderScreen(); }
          catch (err) { toast(err.message, true); }
        }));
        const wform = el.querySelector('#wd-form');
        wform.date.value = new Date().toISOString().slice(0, 10);
        wform.addEventListener('submit', async (e) => {
          e.preventDefault();
          const body = Object.fromEntries(new FormData(wform).entries());
          body.amount = Number(body.amount);
          try { await api('/withdrawals', { method: 'POST', body }); toast('Retirada lançada.'); renderScreen(); }
          catch (err) { toast(err.message, true); }
        });
      },
    };
  },

  async reports() {
    const reports = [
      ['receita_cliente', 'Receita por cliente'], ['receita_banco', 'Receita por banco'], ['inadimplencia', 'Inadimplência'],
      ['financeiro', 'Resultado financeiro'], ['mensagens', 'Mensagens enviadas'],
    ];
    return {
      html: `<div class="card">
        <h3 style="margin-top:0">Relatórios CSV</h3>
        <div class="row">
          <div class="field"><label>Competência</label><input id="report-competence" value="${esc(state.competence)}" placeholder="AAAA-MM" /></div>
        </div>
        <table><thead><tr><th>Relatório</th><th></th></tr></thead><tbody>
          ${reports.map(([k, label]) => `<tr><td>${esc(label)}</td><td><button class="btn ghost" data-report="${k}">Baixar CSV</button></td></tr>`).join('')}
        </tbody></table>
        <p class="hint">O download usa a sessão atual e exige autenticação.</p>
      </div>`,
      bind: (el) => {
        el.querySelectorAll('[data-report]').forEach((b) => b.addEventListener('click', async () => {
          const comp = el.querySelector('#report-competence').value.trim();
          try {
            const res = await fetch(`/api/reports/${b.dataset.report}?format=csv&competence=${encodeURIComponent(comp)}`, { credentials: 'same-origin' });
            if (!res.ok) throw new Error(`Falha ao gerar relatório (${res.status})`);
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = `${b.dataset.report}-${comp}.csv`; a.click();
            URL.revokeObjectURL(url);
          } catch (err) { toast(err.message, true); }
        }));
      },
    };
  },

  async settings() {
    const [s, { items: users }, { items: backups }] = await Promise.all([api('/settings'), api('/users').catch(() => ({ items: [] })), api('/backups')]);
    const sectionForm = (key, fields) => `<form data-setting="${key}" class="card" style="background:var(--panel-2)">
      <h4 style="margin-top:0">${key}</h4>
      <div class="row">${fields.map(([f, label]) => `<div class="field"><label>${esc(label)}</label><input name="${f}" value="${esc(s[key]?.[f] ?? '')}" /></div>`).join('')}</div>
      <button class="btn ghost" type="submit">Salvar</button>
    </form>`;
    return {
      html: `
        <div class="card"><h3 style="margin-top:0">Configurações</h3>
          ${sectionForm('empresa', [['razao_social', 'Razão social'], ['cnpj', 'CNPJ'], ['cidade', 'Cidade'], ['estado', 'UF'], ['telefone', 'Telefone'], ['email', 'E-mail'], ['responsavel', 'Responsável']])}
          ${sectionForm('operacao', [['dia_vencimento', 'Dia de vencimento'], ['multa_percentual', 'Multa %'], ['juros_percentual_mes', 'Juros % mês'], ['hora_inicio_cobranca', 'Início cobrança'], ['hora_fim_cobranca', 'Fim cobrança'], ['backup_manter', 'Backups a manter']])}
          ${sectionForm('whatsapp', [['base_url', 'URL do gerenciador WhatsApp'], ['session', 'Sessão']])}
          ${sectionForm('smtp', [['host', 'Servidor SMTP'], ['port', 'Porta'], ['user', 'Usuário'], ['from', 'Remetente'], ['password', 'Senha (deixe vazio para manter)']])}
          ${sectionForm('botao_pix', [['chave_pix', 'Chave Pix']])}
        </div>
        <div class="card"><h3 style="margin-top:0">Alterar minha senha</h3>
          <form id="pw-form"><div class="row">
            <div class="field"><label>Senha atual</label><input name="current_password" type="password" required /></div>
            <div class="field"><label>Nova senha</label><input name="new_password" type="password" minlength="8" required /></div>
          </div><button class="btn ghost" type="submit">Alterar senha</button></form>
        </div>
        ${users.length ? `<div class="card"><h3 style="margin-top:0">Usuários</h3>
          <table><thead><tr><th>Usuário</th><th>Nome</th><th>Perfil</th><th>Ativo</th><th>Último login</th></tr></thead><tbody>
            ${users.map((u) => `<tr><td>${esc(u.username)}</td><td>${esc(u.name)}</td><td>${esc(u.role)}</td><td>${u.active ? 'Sim' : 'Não'}</td><td>${esc(u.last_login_at || '—')}</td></tr>`).join('')}
          </tbody></table></div>` : ''}
        <div class="card"><h3 style="margin-top:0">Backups</h3>
          <button class="btn" id="backup-now">Gerar backup agora</button>
          <table style="margin-top:10px"><thead><tr><th>Arquivo</th><th>Tamanho</th><th>Data</th></tr></thead><tbody>
            ${backups.map((b) => `<tr><td>${esc(b.filename)}</td><td>${(Number(b.size_bytes) / 1024).toFixed(1)} KB</td><td>${esc(b.created_at)}</td></tr>`).join('') || '<tr><td colspan="3">Nenhum backup.</td></tr>'}
          </tbody></table>
        </div>`,
      bind: (el) => {
        el.querySelectorAll('form[data-setting]').forEach((f) => f.addEventListener('submit', async (e) => {
          e.preventDefault();
          const key = f.dataset.setting;
          const body = { ...s[key] };
          for (const [k, v] of new FormData(f).entries()) {
            if (k === 'password' && !String(v).trim()) continue;
            body[k] = k === 'port' || k === 'dia_vencimento' || k === 'backup_manter' || k === 'multa_percentual' || k === 'juros_percentual_mes' ? Number(v) : v;
          }
          try { await api(`/settings/${key}`, { method: 'PUT', body }); toast('Configuração salva.'); renderScreen(); }
          catch (err) { toast(err.message, true); }
        }));
        el.querySelector('#pw-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          try { await api('/change-password', { method: 'POST', body: { current_password: fd.get('current_password'), new_password: fd.get('new_password') } }); toast('Senha alterada.'); e.target.reset(); }
          catch (err) { toast(err.message, true); }
        });
        el.querySelector('#backup-now').addEventListener('click', async () => {
          try { await api('/backups', { method: 'POST', body: {} }); toast('Backup gerado.'); renderScreen(); }
          catch (err) { toast(err.message, true); }
        });
      },
    };
  },

  async audit() {
    const { items } = await api('/audit');
    return {
      html: `<div class="card"><h3 style="margin-top:0">Registro de auditoria</h3>
        ${items.length ? `<table><thead><tr><th>Data</th><th>Usuário</th><th>Ação</th><th>Entidade</th><th>ID</th></tr></thead><tbody>
          ${items.map((a) => `<tr><td>${esc(a.created_at)}</td><td>${esc(a.user_id || '—')}</td><td>${esc(a.action)}</td><td>${esc(a.entity)}</td><td>${esc(a.entity_id || '')}</td></tr>`).join('')}
        </tbody></table>` : '<p class="hint">Sem registros.</p>'}
      </div>`,
    };
  },
};

async function clientDetail() {
  const d = await api(`/clients/${state.clientId}`);
  const c = d.client;
  return {
    html: `
      <div class="card">
        <button class="btn ghost" id="back-clients">← Voltar</button>
        <h3 style="margin:10px 0 4px">${esc(c.razao_social)}</h3>
        <p class="hint">${esc(c.doc_type)} ${esc(c.cpf_cnpj)} · Código ${esc(c.code)} · Mensalidade ${money(c.monthly_value)}</p>
      </div>
      <div class="card"><h4>Histórico</h4>
        ${d.history.length ? `<table><thead><tr><th>Data</th><th>Tipo</th><th>Descrição</th></tr></thead><tbody>
          ${d.history.map((h) => `<tr><td>${esc(h.created_at)}</td><td>${esc(h.kind)}</td><td>${esc(h.description)}</td></tr>`).join('')}
        </tbody></table>` : '<p class="hint">Sem histórico.</p>'}
      </div>
      <div class="card"><h4>Mensalidades</h4>
        ${d.fees.length ? `<table><thead><tr><th>Competência</th><th>Vencimento</th><th>Valor</th><th>Status</th></tr></thead><tbody>
          ${d.fees.map((f) => `<tr><td>${esc(f.competence)}</td><td>${fmtDate(f.due_date)}</td><td>${money(f.total)}</td><td>${badge(f.status)}</td></tr>`).join('')}
        </tbody></table>` : '<p class="hint">Sem mensalidades.</p>'}
      </div>
      <div class="card"><h4>Contratos</h4>
        ${d.contracts.length ? `<table><thead><tr><th>Número</th><th>Valor</th><th>Vigência</th><th>Status</th><th></th></tr></thead><tbody>
          ${d.contracts.map((k) => `<tr><td>${esc(k.number)}</td><td>${money(k.monthly_value)}</td><td>${fmtDate(k.start_date)} a ${fmtDate(k.end_date)}</td><td>${badge(k.status)}</td><td><a class="btn ghost" href="/api/contracts/${k.id}/pdf" target="_blank" rel="noopener">PDF</a></td></tr>`).join('')}
        </tbody></table>` : '<p class="hint">Sem contratos.</p>'}
      </div>
      <div class="card"><h4>Boletos</h4>
        ${d.boletos.length ? `<table><thead><tr><th>#</th><th>Vencimento</th><th>Valor</th><th>Status</th><th>Linha digitável</th></tr></thead><tbody>
          ${d.boletos.map((b) => `<tr><td>${b.id}</td><td>${fmtDate(b.due_date)}</td><td>${money(b.amount)}</td><td>${badge(b.status)}</td><td><code>${esc(b.linha_digitavel)}</code></td></tr>`).join('')}
        </tbody></table>` : '<p class="hint">Sem boletos.</p>'}
      </div>`,
    bind: (el) => {
      el.querySelector('#back-clients').addEventListener('click', () => { state.clientId = null; renderScreen(); });
    },
  };
}

async function boot() {
  if (await ensureSession()) renderShell();
}

boot();
