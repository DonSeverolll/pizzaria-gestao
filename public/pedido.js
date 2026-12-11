// Acompanhamento publico do pedido (/pedido?codigo=PL-XXXXXX). Usa a mesma
// rota publica do balcao e do chatbot, que nunca devolve endereco nem nome
// completo. Atualiza sozinho enquanto o pedido nao termina.
(function () {
  const { escapeHtml } = PL.dom;
  const { currency } = PL.format;

  const STEPS = [
    { status: 'aguardando-pagamento', label: 'Pedido recebido' },
    { status: 'em-preparo', label: 'Em preparo' },
    { status: 'pronto', label: 'Pronto' },
    { status: 'em-entrega', label: 'Saiu para entrega' },
    { status: 'entregue', label: 'Entregue' },
  ];
  const HEADLINES = {
    'aguardando-pagamento': 'Aguardando a confirmação do pagamento',
    'em-preparo': 'Seu pedido está no forno 🍕',
    pronto: 'Seu pedido está pronto!',
    'em-entrega': 'Saiu para entrega 🛵',
    entregue: 'Pedido entregue. Bom apetite!',
    cancelado: 'Este pedido foi cancelado',
  };
  const REFRESH_MS = 20000;

  const form = document.getElementById('trackingForm');
  const input = document.getElementById('trackingCode');
  const message = document.getElementById('trackingMessage');
  const result = document.getElementById('trackingResult');
  let whatsapp = null;
  let timer = null;

  function renderSteps(status) {
    const current = STEPS.findIndex((step) => step.status === status);
    document.getElementById('trackingSteps').innerHTML =
      status === 'cancelado'
        ? ''
        : STEPS.map((step, index) => {
            const state = index < current ? 'is-done' : index === current ? 'is-current' : '';
            return `<li class="${state}">${escapeHtml(step.label)}</li>`;
          }).join('');
  }

  function render(order) {
    document.getElementById('trackingHeadline').textContent =
      `${order.orderCode} · ${HEADLINES[order.status] || order.status}`;
    renderSteps(order.status);
    document.getElementById('trackingItems').innerHTML = order.items
      .map((item) => `<li>${escapeHtml(item.quantity)}x ${escapeHtml(item.name)}</li>`)
      .join('');
    document.getElementById('trackingTotal').innerHTML = `<strong>Total:</strong> ${escapeHtml(currency(order.total))}`;
    const actions = document.getElementById('trackingActions');
    actions.innerHTML = whatsapp
      ? `<a class="pill pill--outline is-whatsapp" target="_blank" rel="noreferrer" href="https://wa.me/${escapeHtml(whatsapp)}?text=${encodeURIComponent(`Olá! Quero falar sobre o pedido ${order.orderCode}.`)}">Falar sobre este pedido</a>`
      : '';
    result.classList.remove('hidden');
  }

  async function load(code, { silent = false } = {}) {
    clearTimeout(timer);
    if (!silent) message.textContent = 'Buscando…';
    try {
      const response = await fetch(`/api/orders/code/${encodeURIComponent(code)}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Não foi possível consultar o pedido.');
      message.textContent = '';
      render(data);
      if (!['entregue', 'cancelado'].includes(data.status)) {
        timer = setTimeout(() => load(code, { silent: true }), REFRESH_MS);
      }
    } catch (error) {
      if (!silent) {
        message.textContent = error.message;
        result.classList.add('hidden');
      }
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const code = input.value.trim().toUpperCase();
    if (!code) return;
    history.replaceState(null, '', `/pedido?codigo=${encodeURIComponent(code)}`);
    load(code);
  });

  fetch('/api/store/public-settings')
    .then((response) => (response.ok ? response.json() : null))
    .then((settings) => {
      if (!settings) return;
      whatsapp = settings.whatsapp || null;
      if (settings.companyName) {
        document.getElementById('trackingStore').textContent = settings.companyName;
        document.title = `Acompanhar pedido | ${settings.companyName}`;
      }
      const button = document.getElementById('whatsappFloat');
      if (whatsapp && button) {
        button.href = `https://wa.me/${whatsapp}`;
        button.classList.remove('hidden');
      }
    })
    .catch(() => {});

  const initial = new URLSearchParams(window.location.search).get('codigo');
  if (initial) {
    input.value = initial.toUpperCase();
    load(input.value);
  }
})();
