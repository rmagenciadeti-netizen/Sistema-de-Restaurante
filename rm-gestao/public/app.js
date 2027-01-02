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
const ICON_PATHS = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  clients: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  contracts: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h6"/>',
  fees: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z"/><path d="M8 7h8M8 11h8M8 15h5"/>',
  boletos: '<path d="M3 5v14M7 5v14M11 5v14M15 5v14M19 5v14M21 5v14"/>',
  negotiations: '<path d="m11 17 2 2a1 1 0 1 0 3-3"/><path d="m14 14 2.5 2.5a1 1 0 0 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87"/><path d="M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3"/><path d="M3 4h8"/>',
  banks: '<path d="M3 10 12 4l9 6"/><path d="M5 10v8M9 10v8M15 10v8M19 10v8M3 21h18M3 18h18"/>',
  charges: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  finance: '<path d="M20 12V8H6a2 2 0 0 1 0-4h12v4"/><path d="M4 6v12a2 2 0 0 0 2 2h14v-4"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/>',
  reports: '<path d="M3 3v18h18"/><path d="M8 17V9M13 17V5M18 17v-6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  audit: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  alert: '<path d="M10.3 3.7 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  arrow: '<path d="m9 18 6-6-6-6"/>',
};
function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
}
function formatCompetence(value) {
  const months = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const [year, month] = String(value || '').split('-');
  return months[Number(month) - 1] ? `${months[Number(month) - 1]}/${year}` : String(value || '');
}
function initials(name) {
  return String(name || 'RM').trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}
function emptyState(message) {
  return `<div class="empty-state">${icon('check')}<p>${esc(message)}</p></div>`;
}

const SESSION_HINT = 'rmg_sessao_ativa';
function sessionHint() {
  try { return localStorage.getItem(SESSION_HINT) === '1'; } catch { return false; }
}
function setSessionHint(active) {
  try { active ? localStorage.setItem(SESSION_HINT, '1') : localStorage.removeItem(SESSION_HINT); } catch { /* armazenamento indisponível */ }
}

async function ensureSession() {
  if (!sessionHint()) {
    state.user = null;
    state.csrf = '';
    renderLogin();
    return false;
  }
  const res = await fetch('/api/me', { credentials: 'same-origin' });
  if (!res.ok) {
    setSessionHint(false);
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
  const mode = state.theme.mode;
  document.querySelectorAll('[data-theme-bar]').forEach((bar) => {
    bar.innerHTML = `<div class="themes" role="group" aria-label="Escolha o tema">
      <button type="button" data-theme-btn="light" class="${mode === 'light' ? 'active' : ''}" aria-pressed="${mode === 'light'}" aria-label="Tema claro" title="Tema claro">Claro</button>
      <button type="button" data-theme-btn="dark" class="${mode === 'dark' ? 'active' : ''}" aria-pressed="${mode === 'dark'}" aria-label="Tema escuro" title="Tema escuro">Escuro</button>
      <button type="button" data-theme-btn="random" class="${mode === 'random' ? 'active' : ''}" aria-pressed="${mode === 'random'}" aria-label="Cores aleatórias" title="Cores aleatórias"><span class="theme-full">Cores aleatórias</span><span class="theme-short">Aleatório</span></button>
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

const NAV_GROUPS = [
  { label: 'Operação', items: [
    ['dashboard', 'Painel', 'Visão financeira e operacional do mês.'],
    ['clients', 'Clientes', 'Cadastro, consulta de CNPJ e histórico de cada cliente.'],
    ['contracts', 'Contratos', 'Geração de contratos com modelos e cláusulas.'],
    ['fees', 'Mensalidades', 'Mensalidades da competência selecionada.'],
  ] },
  { label: 'Cobrança', items: [
    ['boletos', 'Boletos', 'Emissão, pagamento e cancelamento de boletos.'],
    ['negotiations', 'Negociações', 'Acordos e parcelamentos de débitos em aberto.'],
    ['charges', 'Cobranças', 'Fila de cobranças e mensagens enviadas.'],
  ] },
  { label: 'Financeiro', items: [
    ['banks', 'Bancos', 'Contas, saldos e movimentações bancárias.'],
    ['finance', 'Financeiro', 'Contas a pagar, retiradas e resultado do período.'],
    ['reports', 'Relatórios', 'Relatórios financeiros prontos para conferência.'],
  ] },
  { label: 'Sistema', items: [
    ['settings', 'Configurações', 'Parâmetros da empresa, usuários e backups.'],
    ['audit', 'Auditoria', 'Registro de ações realizadas no sistema.'],
  ] },
];
const NAV = NAV_GROUPS.flatMap((group) => group.items);
function navMeta(key) {
  return NAV.find(([k]) => k === key) || NAV[0];
}
function navGroup(key) {
  return (NAV_GROUPS.find((group) => group.items.some(([k]) => k === key)) || NAV_GROUPS[0]).label;
}

function renderLogin() {
  document.body.classList.remove('menu-open');
  document.title = 'Entrar · RM Gestão — Sistema de Gestão Empresarial';
  app.innerHTML = `
    <main class="login-layout">
      <section class="login-story" aria-label="Apresentação do RM Gestão">
        <div>
          <img class="brand-logo-full" src="/brand/rm-logo-full.png" alt="RM — Agência de TI" width="640" height="541" />
          <p class="eyebrow" style="margin-top:var(--space-6)">RM GESTÃO · SISTEMA DE GESTÃO EMPRESARIAL</p>
          <h1>Sua operação inteira em uma tela que responde rápido</h1>
          <p>Clientes, contratos, cobranças e financeiro organizados em um rail lateral fixo. Cada número traz seu sinal de status, e o que exige decisão hoje aparece no topo.</p>
          <div class="login-benefits">
            <div>${icon('check')}<span>Clientes, contratos, financeiro e cobranças sempre a um clique</span></div>
            <div>${icon('alert')}<span>Alertas de atraso e inadimplência com sinal colorido e legível</span></div>
            <div>${icon('lock')}<span>Acesso restrito com sessão protegida e auditoria de ações</span></div>
          </div>
        </div>
        <footer class="hint">RM Agência de TI · Tecnologia • Inovação • Resultados<br />Representação Guappo ERP / TiApps Tecnologia</footer>
      </section>
      <section class="login-area">
        <div class="card login">
          <img class="login-emblem" src="/brand/rm-logo.png" alt="Logotipo RM" width="360" height="342" />
          <p class="eyebrow">RM Gestão · Acesso restrito</p>
          <h2>Entrar no painel</h2>
          <p class="hint">Use o usuário administrador criado na primeira execução do RM Gestão.</p>
          <form id="login-form">
            <div class="field"><label for="login-username">Usuário</label><input id="login-username" name="username" autocomplete="username" required autofocus /></div>
            <div class="field"><label for="login-password">Senha</label><input id="login-password" name="password" type="password" autocomplete="current-password" required /></div>
            <button class="btn" type="submit">Entrar no painel</button>
            <div class="error" id="login-error" role="alert"></div>
          </form>
          <div id="login-theme" data-theme-bar></div>
        </div>
      </section>
    </main>`;
  renderThemeBar();
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const submit = e.target.querySelector('button[type="submit"]');
    const errorEl = document.getElementById('login-error');
    errorEl.textContent = '';
    submit.disabled = true;
    submit.textContent = 'Entrando…';
    try {
      const out = await api('/login', { method: 'POST', body: { username: fd.get('username'), password: fd.get('password') }, revalidate: false });
      state.user = out.user;
      state.csrf = out.csrf;
      setSessionHint(true);
      if (out.user.must_change_password) { renderForcedPasswordChange(out.user); return; }
      renderShell();
    } catch (err) {
      errorEl.textContent = err.message;
      submit.disabled = false;
      submit.textContent = 'Entrar no painel';
    }
  });
}

function renderForcedPasswordChange(user) {
  document.title = 'Trocar senha · RM Gestão';
  app.innerHTML = `
    <main class="login-layout">
      <section class="login-story" aria-label="RM Gestão">
        <div>
          <img class="brand-logo-full" src="/brand/rm-logo-full.png" alt="RM — Agência de TI" width="640" height="541" />
          <p class="eyebrow" style="margin-top:var(--space-6)">RM GESTÃO · SISTEMA DE GESTÃO EMPRESARIAL</p>
          <h1>Primeiro acesso: proteja sua conta.</h1>
          <p>Por segurança, o administrador precisa definir uma senha pessoal antes de entrar no painel. A senha inicial não fica salva no sistema.</p>
        </div>
        <footer class="hint">RM Agência de TI · Tecnologia • Inovação • Resultados</footer>
      </section>
      <section class="login-area">
        <div class="card login">
          <img class="login-emblem" src="/brand/rm-logo.png" alt="Logotipo RM" width="360" height="342" />
          <p class="eyebrow">Troca de senha obrigatória</p>
          <h2>Defina sua nova senha</h2>
          <p class="hint">Conta: ${esc(user.email || user.username)}</p>
          <form id="force-password-form" novalidate>
            <div class="field"><label for="force-current">Senha inicial</label><input id="force-current" name="current_password" type="password" autocomplete="current-password" required /></div>
            <div class="field"><label for="force-new">Nova senha (mín. 8 caracteres)</label><input id="force-new" name="new_password" type="password" autocomplete="new-password" minlength="8" required /></div>
            <div class="field"><label for="force-confirm">Confirmar nova senha</label><input id="force-confirm" name="confirm_password" type="password" autocomplete="new-password" minlength="8" required /></div>
            <div class="error" id="force-error" role="alert"></div>
            <button class="btn" type="submit" style="width:100%">Salvar nova senha e entrar</button>
            <button class="btn ghost" type="button" id="force-logout" style="width:100%;margin-top:var(--space-3)">Sair</button>
          </form>
        </div>
      </section>
    </main>`;
  app.querySelectorAll('.error').forEach((node) => node.setAttribute('role', 'alert'));
  app.querySelector('#force-logout').addEventListener('click', async () => {
    try { await api('/logout', { method: 'POST' }); } catch { /* sessão já encerrada */ }
    state.user = null;
    setSessionHint(false);
    renderLogin();
  });
  app.querySelector('#force-password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const errorEl = document.getElementById('force-error');
    errorEl.textContent = '';
    const current = String(fd.get('current_password') || '');
    const next = String(fd.get('new_password') || '');
    if (next.length < 8) { errorEl.textContent = 'A nova senha deve ter pelo menos 8 caracteres.'; return; }
    if (next !== String(fd.get('confirm_password') || '')) { errorEl.textContent = 'As senhas não conferem.'; return; }
    const submit = e.target.querySelector('button[type="submit"]');
    submit.disabled = true;
    submit.textContent = 'Salvando…';
    try {
      await api('/change-password', { method: 'POST', body: { current_password: current, new_password: next } });
      const out = await api('/login', { method: 'POST', body: { username: user.username, password: next }, revalidate: false });
      state.user = out.user;
      state.csrf = out.csrf;
      setSessionHint(true);
      renderShell();
    } catch (err) {
      errorEl.textContent = err.message;
      submit.disabled = false;
      submit.textContent = 'Salvar nova senha e entrar';
    }
  });
}

function closeMenu() {
  document.body.classList.remove('menu-open');
  const menuBtn = document.querySelector('.mobile-menu');
  if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
}

function renderShell() {
  document.body.classList.remove('menu-open');
  document.title = `${navMeta(state.screen)[1]} · RM Gestão`;
  const userName = state.user?.name || state.user?.username || 'Administrador';
  app.innerHTML = `
    <a class="skip-link" href="#main-content">Pular para o conteúdo</a>
    <div class="drawer-backdrop" data-close-menu></div>
    <div class="shell">
      <aside class="sidebar" aria-label="Menu principal">
        <div class="brand">
          <img class="brand-logo" src="/brand/rm-logo.png" alt="Logotipo RM" width="360" height="342" />
          <div><strong>RM Gestão</strong><small>Sistema de Gestão Empresarial</small></div>
          <button type="button" class="icon-btn close-menu" data-close-menu aria-label="Fechar menu">${icon('close')}</button>
        </div>
        <nav class="nav" aria-label="Navegação principal">
          ${NAV_GROUPS.map((group) => `<div class="nav-group">${esc(group.label)}</div>
            ${group.items.map(([key, label]) => `<button type="button" data-nav="${key}" class="${state.screen === key ? 'active' : ''}" ${state.screen === key ? 'aria-current="page"' : ''}>${icon(key)}<span>${esc(label)}</span></button>`).join('')}`).join('')}
        </nav>
        <div class="sidebar-footer">
          <div class="profile">
            <span class="avatar" aria-hidden="true">${esc(initials(userName))}</span>
            <div><strong>${esc(userName)}</strong><small>${esc(state.user?.role || 'admin')} · sessão ativa</small></div>
          </div>
          <button type="button" data-nav="logout" class="btn ghost" style="width:100%">${icon('logout')}<span>Sair</span></button>
        </div>
      </aside>
      <div class="workspace">
        <header class="topbar">
          <button type="button" class="icon-btn mobile-menu" aria-label="Abrir menu" aria-expanded="false" aria-controls="main-nav">${icon('menu')}</button>
          <div class="breadcrumb"><span>RM Gestão — Sistema de Gestão Empresarial / </span><strong id="screen-title">${esc(navMeta(state.screen)[1])}</strong></div>
          <div class="topbar-tools">
            <div id="theme-bar" data-theme-bar></div>
          </div>
        </header>
        <main id="main-content">
          <div class="page-heading" id="page-heading"></div>
          <div id="content"></div>
        </main>
      </div>
    </div>
    <div id="toast" class="toast" role="status" aria-live="polite"></div>`;
  const sidebar = app.querySelector('.sidebar');
  sidebar.id = 'main-nav';
  const menuBtn = app.querySelector('.mobile-menu');
  const openMenu = () => {
    document.body.classList.add('menu-open');
    menuBtn.setAttribute('aria-expanded', 'true');
    sidebar.querySelector('button[data-nav]')?.focus();
  };
  menuBtn.addEventListener('click', openMenu);
  app.querySelectorAll('[data-close-menu]').forEach((el) => el.addEventListener('click', closeMenu));
  if (!window.rmgMenuKeys) {
    window.rmgMenuKeys = true;
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && document.body.classList.contains('menu-open')) closeMenu();
    });
  }
  app.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', async () => {
    const k = b.dataset.nav;
    if (k === 'logout') {
      try { await api('/logout', { method: 'POST' }); } catch { /* sessão já encerrada */ }
      state.user = null;
      setSessionHint(false);
      closeMenu();
      renderLogin();
      return;
    }
    state.screen = k;
    state.clientId = null;
    closeMenu();
    renderShell();
  }));
  renderThemeBar();
  renderScreen();
}

function renderHeading() {
  const heading = document.getElementById('page-heading');
  if (!heading) return;
  const meta = navMeta(state.screen);
  const dashboard = state.screen === 'dashboard' && !state.clientId;
  heading.innerHTML = dashboard
    ? `<div><p class="eyebrow">RM GESTÃO · PAINEL ADMINISTRATIVO</p><h1>Sua operação inteira em uma tela que responde rápido</h1><p>Clientes, contratos, cobranças e financeiro no mesmo lugar. O que exige decisão hoje aparece primeiro.</p></div>`
    : `<div><p class="eyebrow">RM GESTÃO · ${esc(navGroup(state.screen).toUpperCase())}</p><h1>${esc(meta[1])}</h1><p>${esc(meta[2])}</p></div>`;
}

function enhanceView(el) {
  let labelSeq = 0;
  el.querySelectorAll('table').forEach((table) => {
    if (table.parentElement?.classList.contains('table-wrap')) return;
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', 'Tabela de dados');
    table.parentNode.insertBefore(wrap, table);
    wrap.appendChild(table);
  });
  el.querySelectorAll('.field').forEach((field) => {
    const label = field.querySelector(':scope > label');
    const control = field.querySelector(':scope > input, :scope > select, :scope > textarea');
    if (!label || !control || label.htmlFor) return;
    if (!control.id) control.id = `campo-${state.screen}-${++labelSeq}`;
    label.htmlFor = control.id;
  });
  el.querySelectorAll('.error').forEach((node) => { if (!node.getAttribute('role')) node.setAttribute('role', 'alert'); });
  el.querySelectorAll('.card > p.hint').forEach((hint) => {
    if (/^(Nenhum|Nenhuma|Sem )/.test(hint.textContent.trim())) hint.outerHTML = emptyState(hint.textContent.trim());
  });
}

async function renderScreen() {
  const titleEl = document.getElementById('screen-title');
  const content = document.getElementById('content');
  const meta = navMeta(state.screen);
  if (titleEl) titleEl.textContent = state.clientId && state.screen === 'clients' ? 'Cliente' : meta[1];
  document.title = `${state.clientId && state.screen === 'clients' ? 'Cliente' : meta[1]} · RM Gestão`;
  if (!content) return;
  renderHeading();
  content.classList.toggle('dashboard-content', state.screen === 'dashboard' && !state.clientId);
  content.setAttribute('aria-busy', 'true');
  content.innerHTML = `<div class="grid" aria-label="Carregando dados">
    ${[0, 1, 2, 3].map(() => '<div class="card kpi"><div class="skeleton skeleton-line"></div><div class="skeleton skeleton-value"></div><div class="skeleton skeleton-line" style="margin:16px 0 0"></div></div>').join('')}
  </div><div class="card"><div class="skeleton skeleton-block"></div></div>`;
  try {
    const view = await SCREENS[state.screen]();
    content.innerHTML = view.html;
    content.classList.toggle('dashboard-content', state.screen === 'dashboard' && !state.clientId);
    enhanceView(content);
    if (view.bind) await view.bind(content);
  } catch (err) {
    content.innerHTML = `<div class="card"><div class="empty-state">${icon('alert')}<h3>Não foi possível carregar esta tela</h3><p>${esc(err.message)}</p><button class="btn" type="button" data-retry>${icon('arrow')}<span>Tentar novamente</span></button></div></div>`;
    content.querySelector('[data-retry]')?.addEventListener('click', renderScreen);
  } finally {
    content.setAttribute('aria-busy', 'false');
  }
}

function options(items, valueKey, labelKey, selected) {
  return items.map((i) => `<option value="${esc(i[valueKey])}" ${String(i[valueKey]) === String(selected) ? 'selected' : ''}>${esc(i[labelKey])}</option>`).join('');
}

const SCREENS = {
  async dashboard() {
    const d = await api(`/dashboard?competence=${encodeURIComponent(state.competence)}`);
    const due = d.fees.open + d.fees.overdue;
    const overdueCount = d.overdue.length;
    const overdueTotal = d.overdue.reduce((sum, o) => sum + Number(o.total || 0), 0);
    const monthly = [...d.monthly].reverse().slice(-6);
    const maxMonthly = Math.max(...monthly.flatMap((m) => [Number(m.received) || 0, Number(m.open) || 0]), 1);
    const periodReceived = monthly.reduce((sum, m) => sum + Number(m.received || 0), 0);
    const periodOpen = monthly.reduce((sum, m) => sum + Number(m.open || 0), 0);
    const alert = overdueCount
      ? `<div class="alert-strip danger">${icon('alert')}<div><strong>${overdueCount} ${overdueCount === 1 ? 'mensalidade vencida exige' : 'mensalidades vencidas exigem'} cobrança hoje</strong><span>${money(overdueTotal)} em mensalidades vencidas.</span></div><button class="btn ghost" type="button" data-jump="fees">Ver mensalidades</button></div>`
      : `<div class="alert-strip ok">${icon('check')}<div><strong>Cobrança em dia</strong><span>Nenhuma mensalidade vencida em ${esc(formatCompetence(d.competence))}.</span></div></div>`;
    const kpi = (label, value, sub, iconName) => `<div class="card kpi">
      <div class="kpi-top"><span>${esc(label)}</span>${icon(iconName)}</div>
      <div class="value">${esc(value)}</div><p>${esc(sub)}</p></div>`;
    const chart = monthly.length
      ? `<div class="chart" role="img" aria-label="Recebimentos e valores em aberto por competência">
          ${monthly.map((m) => `<div class="chart-column" title="${esc(formatCompetence(m.competence))}: recebido ${money(m.received)}; em aberto ${money(m.open)}">
            <div class="chart-bars">
              <div class="chart-bar" style="--bar-height:${Math.max(2, Math.round((Number(m.received) || 0) / maxMonthly * 100))}%"></div>
              <div class="chart-bar open" style="--bar-height:${Math.max(2, Math.round((Number(m.open) || 0) / maxMonthly * 100))}%"></div>
            </div><span>${esc(formatCompetence(m.competence))}</span></div>`).join('')}
        </div>
        <div class="chart-foot"><span>Recebido no período <strong>${money(periodReceived)}</strong></span><span>Em aberto <strong>${money(periodOpen)}</strong></span></div>`
      : emptyState('Sem lançamentos para exibir no gráfico.');
    return {
      html: `
        ${alert}
        <div class="dashboard-hero">
          <section class="card cash-card" aria-labelledby="cash-title">
            <div class="section-head">
              <div><p class="eyebrow">Caixa da competência · ${esc(formatCompetence(d.competence))}</p><h2 id="cash-title">Resultado do mês</h2></div>
              ${badge(d.result >= 0 ? 'Resultado positivo' : 'Resultado negativo', d.result >= 0 ? 'ok' : 'danger')}
            </div>
            <div class="cash-value">${money(d.result)}</div>
            <p class="hint">Recebido menos despesas pagas e retiradas.</p>
            <div class="cash-breakdown">
              <div><span>Recebido</span><strong>${money(d.fees.paid_amount)}</strong><span>${d.fees.paid} de ${d.fees.total} ${d.fees.total === 1 ? 'mensalidade paga' : 'mensalidades pagas'}</span></div>
              <div><span>Saídas</span><strong>${money(d.payables_paid + d.withdrawals_total)}</strong><span>${money(d.payables_paid)} em despesas + ${money(d.withdrawals_total)} em retiradas</span></div>
            </div>
          </section>
          <section class="card chart-card" aria-labelledby="chart-title">
            <div class="section-head">
              <div><h2 id="chart-title">Recebimentos por competência</h2>
                <div class="legend"><span><i></i>Recebido</span><span><i class="open"></i>Em aberto</span></div>
              </div>
              <form id="competence-form" class="row" style="margin:0">
                <div class="field" style="margin:0;flex-basis:150px"><label for="dashboard-competence">Competência</label><input id="dashboard-competence" name="competence" type="month" value="${esc(state.competence)}" /></div>
                <button class="btn ghost" type="submit">Atualizar</button>
              </form>
            </div>
            ${chart}
          </section>
        </div>
        <div class="grid">
          ${kpi('Clientes ativos', d.clients_active, `${d.clients_total} ${d.clients_total === 1 ? 'cliente cadastrado' : 'clientes cadastrados'}`, 'clients')}
          ${kpi('Em aberto', money(d.fees.open_amount), `${due} ${due === 1 ? 'mensalidade' : 'mensalidades'} · ${d.fees.overdue} em atraso`, 'fees')}
          ${kpi('Boletos', d.boletos.total, `${d.boletos.paid} pagos · ${d.boletos.pending_issue} a emitir`, 'boletos')}
          ${kpi('Despesas pagas', money(d.payables_paid), `de ${money(d.payables_total)} lançadas`, 'finance')}
        </div>
        <div class="dashboard-bottom">
          <section class="card" aria-labelledby="overdue-title">
            <div class="section-head"><h2 id="overdue-title">Mensalidades em atraso</h2>${badge(`${overdueCount} em atraso`, overdueCount ? 'danger' : 'ok')}</div>
            ${d.overdue.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Mensalidades em atraso"><table><thead><tr><th>Cliente</th><th>Competência</th><th>Vencimento</th><th>Valor</th><th></th></tr></thead><tbody>
              ${d.overdue.map((o) => `<tr><td>${esc(o.razao_social)}</td><td>${esc(formatCompetence(o.competence))}</td><td>${fmtDate(o.due_date)}</td><td>${money(o.total)}</td>
                <td><button class="btn ghost" type="button" data-open-client="${o.client_id}" aria-label="Abrir cliente ${esc(o.razao_social)}">Abrir</button></td></tr>`).join('')}
            </tbody></table></div>` : emptyState('Nenhuma mensalidade em atraso.')}
          </section>
          <section class="card" aria-labelledby="quick-title">
            <div class="section-head"><h2 id="quick-title">Ações rápidas</h2></div>
            <button class="quick-link" type="button" data-jump="clients">${icon('clients')}<span><strong>Cadastrar cliente</strong><small>Novo cadastro e consulta de CNPJ</small></span>${icon('arrow')}</button>
            <button class="quick-link" type="button" data-jump="fees">${icon('fees')}<span><strong>Gerar mensalidades</strong><small>Cobrança da competência selecionada</small></span>${icon('arrow')}</button>
            <button class="quick-link" type="button" data-jump="boletos">${icon('boletos')}<span><strong>Emitir boletos</strong><small>Fila de emissão e baixa de pagamento</small></span>${icon('arrow')}</button>
            <button class="quick-link" type="button" data-jump="finance">${icon('finance')}<span><strong>Lançar despesa</strong><small>Contas a pagar e retiradas</small></span>${icon('arrow')}</button>
          </section>
        </div>`,
      bind: (el) => {
        el.querySelector('#competence-form')?.addEventListener('submit', (e) => {
          e.preventDefault();
          const value = el.querySelector('#dashboard-competence').value;
          if (value) state.competence = value;
          renderScreen();
        });
        el.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => {
          state.screen = b.dataset.jump;
          state.clientId = null;
          renderShell();
        }));
        el.querySelectorAll('[data-open-client]').forEach((b) => b.addEventListener('click', () => {
          state.screen = 'clients';
          state.clientId = Number(b.dataset.openClient);
          renderShell();
        }));
      },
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
  if (await ensureSession()) {
    if (state.user.must_change_password) renderForcedPasswordChange(state.user);
    else renderShell();
  }
}

boot();
