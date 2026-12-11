// Barra lateral unica do painel. Antes cada pagina tinha sua propria copia do
// menu, o que ja causou listas divergentes entre telas. Aqui tambem escondemos
// as areas que o perfil do funcionario nao acessa (a regra de verdade continua
// no servidor, em backend/auth.js).
// Depende de /js/core.js (window.PL). Este arquivo e carregado com defer no
// <head>, entao so roda depois dos scripts do fim do <body>, inclusive core.js.
(function () {
  // Icones de traco (24x24) de cada area do painel.
  const ICONS = {
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/>',
    pedidos: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    pdv: '<rect x="3" y="10" width="18" height="10" rx="2"/><path d="M7 10V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v4M8 15h2M14 15h2"/>',
    mesas: '<path d="M4 9h16M6 9v11M18 9v11M3 9l2-5h14l2 5"/>',
    produtos: '<path d="M12 21 3.5 6.5a17 17 0 0 1 17 0z"/><circle cx="10" cy="10" r="1.3"/><circle cx="14" cy="13" r="1.3"/>',
    estoque: '<path d="M3 7 12 3l9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7M12 11v10"/>',
    crm: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
    lucro: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    funcionarios: '<rect x="4" y="3" width="16" height="18" rx="3"/><circle cx="12" cy="10" r="3"/><path d="M8 17a4 4 0 0 1 8 0"/>',
    atendimento: '<path d="M4 18.5V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H8z"/><path d="M8 9h8M8 13h5"/>',
    marketing: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12"/>',
    seo: '<circle cx="11" cy="11" r="6.5"/><path d="m20.5 20.5-4.8-4.8M8.5 11h5M11 8.5v5"/>',
    log: '<path d="M8 4h11M8 9h11M8 14h11M8 19h11"/><circle cx="4" cy="4" r="1"/><circle cx="4" cy="9" r="1"/><circle cx="4" cy="14" r="1"/><circle cx="4" cy="19" r="1"/>',
    dev: '<path d="m8 8-5 4 5 4M16 8l5 4-5 4M14 5l-4 14"/>',
    config: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.6 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  };

  const NAV_ITEMS = [
    { key: 'dashboard', label: 'Dashboard', href: '/admin', area: null },
    { key: 'pedidos', label: 'Pedidos', href: '/admin-pedidos.html', area: 'pedidos' },
    { key: 'pdv', label: 'PDV / Balcão', href: '/admin-pdv.html', area: 'pdv' },
    { key: 'mesas', label: 'Mesas e Cadeiras', href: '/admin-mesas.html', area: 'mesas' },
    { key: 'produtos', label: 'Produtos', href: '/admin-produtos.html', area: 'produtos' },
    { key: 'estoque', label: 'Estoque', href: '/admin-estoque.html', area: 'estoque' },
    { key: 'crm', label: 'CRM / Clientes', href: '/admin-crm.html', area: 'crm' },
    { key: 'lucro', label: 'Dashboard de Lucro', href: '/admin-lucro.html', area: 'lucro' },
    { key: 'atendimento', label: 'Atendimento', href: '/admin-atendimento.html', area: 'atendimento' },
    { key: 'marketing', label: 'Retorno por anúncio', href: '/admin-marketing.html', area: 'marketing' },
    { key: 'seo', label: 'SEO e Google', href: '/admin-seo.html', area: 'marketing' },
    { key: 'funcionarios', label: 'Funcionários', href: '/admin-funcionarios.html', area: 'funcionarios', owner: true },
    { key: 'config', label: 'Configurações', href: '/admin-config.html', area: 'config', owner: true },
    { key: 'log', label: 'Log do sistema', href: '/admin-log.html', area: 'log', owner: true },
    // So aparece para a conta Dev.
    { key: 'dev', label: 'Modo Dev', href: '/admin-dev.html', area: 'dev' },
  ];

  // Ate esta largura a barra lateral vira gaveta (comeca fechada).
  const DRAWER_BREAKPOINT = 980;

  function icon(key) {
    return `<svg class="admin-nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[key] || ''}</svg>`;
  }

  function canSee(item, user) {
    if (!item.area) return true;
    if (item.area === 'dev') return Boolean(user?.isDev);
    if (item.owner && !user?.isOwner) return false;
    const permissions = user?.permissions || [];
    return permissions.includes('*') || permissions.includes(item.area);
  }

  function render(sidebar, user) {
    const active = sidebar.dataset.active || '';
    const visible = NAV_ITEMS.filter((item) => canSee(item, user));

    sidebar.innerHTML = `
      <div class="admin-brand">
        <img class="brand-logo brand-logo-admin" data-store-logo src="/logo-pl-real.png" alt="Logo da loja" />
        <div>
          <strong data-store-name>PL Pizza</strong>
          <small>${window.PL.dom.escapeHtml(user?.roleLabel || 'Admin')}</small>
        </div>
      </div>

      <nav class="admin-nav" aria-label="Menu administrativo">
        ${visible
          .map(
            (item) =>
              `<a href="${item.href}" class="admin-nav-item${item.key === active ? ' active' : ''}"${item.key === active ? ' aria-current="page"' : ''}>${icon(item.key)}<span>${item.label}</span></a>`
          )
          .join('')}
      </nav>

      <div class="admin-sidebar-footer">
        <span>Tema</span>
        <button class="theme-switch" data-theme-toggle type="button" aria-label="Alternar tema claro/escuro"></button>
      </div>
    `;

    if (window.PLTheme) {
      window.PLTheme.enhance(sidebar);
    }
  }

  // Nome e logo da loja no menu e no titulo da aba (vem de Configuracoes).
  async function applyStoreBrand() {
    try {
      const response = await fetch('/api/store/public-settings');
      if (!response.ok) return;
      const data = await response.json();
      const name = String(data.companyName || '').trim();
      if (name) {
        document.querySelectorAll('[data-store-name]').forEach((el) => { el.textContent = name; });
        document.title = document.title.replace(/PL Pizza$/, name);
      }
      if (data.logoUrl) {
        document.querySelectorAll('[data-store-logo]').forEach((logo) => {
          const fallback = logo.getAttribute('src');
          logo.addEventListener('error', () => { logo.src = fallback; }, { once: true });
          logo.src = data.logoUrl;
        });
      }
    } catch (error) {
      // Sem rede: fica o nome padrao.
    }
  }

  async function init() {
    const sidebar = document.getElementById('adminSidebar');
    if (!sidebar) return;

    const toggle = document.getElementById('adminMenuToggle');

    // No celular/tablet a barra comeca fechada para nao cobrir o conteudo.
    if (window.innerWidth <= DRAWER_BREAKPOINT) {
      sidebar.classList.remove('open');
      toggle?.setAttribute('aria-expanded', 'false');
    }
    sidebar.dataset.ready = 'true';

    const token = window.PL.auth.getToken();
    let user = null;

    if (token) {
      // Fetch direto (e nao PL.api): aqui um 401 nao deve redirecionar; sem
      // usuario, o menu completo aparece e o servidor barra o que nao pode.
      try {
        const response = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
        if (response.ok) {
          user = (await response.json()).user;
        }
      } catch (error) {
        // Sem rede: mostra o menu completo; o servidor barra o que nao pode.
      }
    }

    render(sidebar, user);
    applyStoreBrand();

    if (toggle) {
      toggle.addEventListener('click', () => {
        const isOpen = sidebar.classList.toggle('open');
        toggle.setAttribute('aria-expanded', String(isOpen));
      });
    }

    // Gaveta aberta no celular: tocar fora dela fecha.
    document.addEventListener('click', (event) => {
      if (window.innerWidth > DRAWER_BREAKPOINT || !sidebar.classList.contains('open')) return;
      if (sidebar.contains(event.target) || toggle?.contains(event.target)) return;
      sidebar.classList.remove('open');
      toggle?.setAttribute('aria-expanded', 'false');
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
