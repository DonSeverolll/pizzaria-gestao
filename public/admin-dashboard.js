// Dashboard da operacao (pagina /admin). Le /api/dashboard e desenha os
// graficos com HTML/CSS puro, sem biblioteca. Carregado antes de admin.js,
// que chama PLDashboard.load() depois do login.
(function () {
  const { escapeHtml } = PL.dom;
  const { currency } = PL.format;

  const QUEUE_LABELS = {
    'aguardando-pagamento': 'Aguardando pagamento',
    'em-preparo': 'No forno',
    pronto: 'Prontos',
    'em-entrega': 'Em entrega',
  };

  const api = PL.api.client({ unauthorizedMessage: 'Sessão expirada. Faça login novamente.' });
  let days = 7;

  const el = (id) => document.getElementById(id);

  function trend(value) {
    if (value === null || value === undefined) return '<span class="dash-trend">novo</span>';
    if (value === 0) return '<span class="dash-trend">= ontem</span>';
    const up = value > 0;
    return `<span class="dash-trend ${up ? 'is-up' : 'is-down'}">${up ? '▲' : '▼'} ${Math.abs(value).toLocaleString('pt-BR')}% vs ontem</span>`;
  }

  function kpi(label, value, extra = '') {
    return `<div class="summary-card"><span class="label">${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>${extra}</div>`;
  }

  function renderKpis(data) {
    const cards = [kpi('Pedidos hoje', data.today.orders, trend(data.today.ordersVsYesterday))];
    if (data.includeRevenue) {
      cards.push(kpi('Faturamento hoje', currency(data.today.revenue), trend(data.today.revenueVsYesterday)));
      cards.push(kpi('Ticket médio hoje', currency(data.today.avgTicket)));
      cards.push(kpi(`Faturamento ${data.days} dias`, currency(data.period.revenue), `<span class="dash-trend">${data.period.orders} pedidos</span>`));
    } else {
      cards.push(kpi(`Pedidos em ${data.days} dias`, data.period.orders));
      cards.push(kpi('Cancelados hoje', data.today.cancelled));
    }
    el('dashKpis').innerHTML = cards.join('');
  }

  function renderQueue(queue) {
    el('dashQueue').innerHTML = Object.entries(QUEUE_LABELS)
      .map(
        ([status, label]) =>
          `<a class="dash-chip${queue[status] ? ' is-active' : ''}" href="/admin-pedidos.html"><strong>${escapeHtml(queue[status] || 0)}</strong> ${escapeHtml(label)}</a>`
      )
      .join('');
  }

  function bars(container, entries, { label, value, title }) {
    const max = Math.max(1, ...entries.map(value));
    container.innerHTML = entries
      .map((entry) => {
        const height = Math.round((value(entry) / max) * 100);
        return `<div class="dash-bar" title="${escapeHtml(title(entry))}">
            <span class="dash-bar__value">${value(entry) ? escapeHtml(value(entry) >= 1000 ? `${Math.round(value(entry) / 1000)}k` : Math.round(value(entry))) : ''}</span>
            <span class="dash-bar__fill" style="height: ${height}%"></span>
            <span class="dash-bar__label">${escapeHtml(label(entry))}</span>
          </div>`;
      })
      .join('');
  }

  const dayLabel = (day) => {
    const [, month, date] = day.split('-');
    return `${date}/${month}`;
  };

  function renderSeries(data) {
    const useRevenue = data.includeRevenue;
    el('dashSeriesTitle').textContent = useRevenue ? 'Faturamento por dia (R$)' : 'Pedidos por dia';
    bars(el('dashSeries'), data.series, {
      label: (entry) => dayLabel(entry.day),
      value: (entry) => (useRevenue ? entry.revenue : entry.orders),
      title: (entry) => `${dayLabel(entry.day)}: ${entry.orders} pedidos${useRevenue ? `, ${currency(entry.revenue)}` : ''}`,
    });
  }

  function renderHours(data) {
    // So o intervalo com movimento (a pizzaria nao abre de madrugada).
    const active = data.byHour.filter((entry) => entry.orders > 0).map((entry) => entry.hour);
    const from = active.length ? Math.max(0, Math.min(...active) - 1) : 17;
    const to = active.length ? Math.min(23, Math.max(...active) + 1) : 23;
    bars(el('dashHours'), data.byHour.slice(from, to + 1), {
      label: (entry) => `${entry.hour}h`,
      value: (entry) => entry.orders,
      title: (entry) => `${entry.hour}h: ${entry.orders} pedidos`,
    });
    el('dashPeak').textContent = data.peakHour === null ? '' : `· mais pedidos às ${data.peakHour}h`;
  }

  function list(container, entries, { name, detail }) {
    if (!entries.length) {
      container.innerHTML = '<p class="muted-text">Sem pedidos no período.</p>';
      return;
    }
    const total = entries.reduce((sum, entry) => sum + entry.orders, 0) || 1;
    container.innerHTML = entries
      .map((entry) => {
        const share = Math.round((entry.orders / total) * 100);
        return `<div class="dash-row">
            <div class="dash-row__head"><span>${escapeHtml(name(entry))}</span><strong>${escapeHtml(detail(entry))}</strong></div>
            <div class="dash-row__track"><span style="width: ${share}%"></span></div>
          </div>`;
      })
      .join('');
  }

  function render(data) {
    renderKpis(data);
    renderQueue(data.queue);
    renderSeries(data);
    renderHours(data);
    const withMoney = (entry) => `${entry.orders} · ${currency(entry.revenue)}`;
    const detail = data.includeRevenue ? withMoney : (entry) => `${entry.orders} pedidos`;
    list(el('dashSources'), data.sources, { name: (entry) => entry.label, detail });
    list(el('dashPayments'), data.payments, { name: (entry) => entry.label, detail });
    list(
      el('dashProducts'),
      data.topProducts.map((entry) => ({ ...entry, orders: entry.quantity })),
      {
        name: (entry) => entry.name,
        detail: data.includeRevenue ? (entry) => `${entry.quantity} un · ${currency(entry.revenue)}` : (entry) => `${entry.quantity} un`,
      }
    );
  }

  async function load() {
    if (!el('dashKpis')) return;
    el('dashMessage').textContent = 'Carregando…';
    try {
      render(await api(`/api/dashboard?days=${days}`));
      el('dashMessage').textContent = '';
    } catch (error) {
      el('dashMessage').textContent = error.message;
    }
  }

  document.querySelectorAll('[data-dash-days]').forEach((button) => {
    button.addEventListener('click', () => {
      days = Number(button.dataset.dashDays);
      document.querySelectorAll('[data-dash-days]').forEach((other) => {
        const active = other === button;
        other.classList.toggle('primary', active);
        other.setAttribute('aria-pressed', String(active));
      });
      load();
    });
  });

  window.PLDashboard = { load };
})();
