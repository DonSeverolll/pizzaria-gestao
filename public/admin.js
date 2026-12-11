const loginView = document.getElementById('loginView');
const dashboardView = document.getElementById('dashboardView');
const loginForm = document.getElementById('loginForm');
const loginMessage = document.getElementById('loginMessage');
const summaryGrid = document.getElementById('summaryGrid');
const tableList = document.getElementById('tableList');
const logoutButton = document.getElementById('logoutButton');
const tableNameInput = document.getElementById('tableName');
const tableCapacityInput = document.getElementById('tableCapacity');
const createTableButton = document.getElementById('createTableButton');
const customersList = document.getElementById('customersList');
const productsList = document.getElementById('productsList');
const ordersList = document.getElementById('ordersList');
const productForm = document.getElementById('productForm');
const adminMenuToggle = document.getElementById('adminMenuToggle');
const adminSidebar = document.getElementById('adminSidebar');
const productCategory = document.getElementById('productCategory');
const foodFields = document.getElementById('foodFields');
const drinkFields = document.getElementById('drinkFields');

// Helpers compartilhados (js/core.js).
const { escapeHtml } = PL.dom;
const { currencyDot } = PL.format;

const statusMap = {
  available: 'Disponível',
  occupied: 'Ocupada',
  reserved: 'Reservada',
  cleaning: 'Aguardando Limpeza',
};

const orderStatusMap = {
  'aguardando-pagamento': 'Aguardando pagamento',
  'em-preparo': 'Em preparo',
  pronto: 'Pronto',
  'em-entrega': 'Em entrega',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

const orderActionsByStatus = {
  'aguardando-pagamento': [
    { status: 'em-preparo', label: 'Confirmar pagamento', tone: 'primary' },
    { status: 'cancelado', label: 'Cancelar pedido', tone: '' },
  ],
  'em-preparo': [
    { status: 'pronto', label: 'Pronto', tone: 'primary' },
    { status: 'em-entrega', label: 'Em entrega', tone: '' },
  ],
  pronto: [
    { status: 'em-entrega', label: 'Em entrega', tone: 'primary' },
  ],
  'em-entrega': [
    { status: 'entregue', label: 'Entregue', tone: 'primary' },
  ],
};

function maskPaymentKey(value) {
  if (!value) return 'Não informado';
  const trimmed = String(value).trim();
  const lastFour = trimmed.slice(-4).padStart(4, '*');
  return `**** ${lastFour}`;
}

// Esta pagina tem o proprio login: o token e lido a cada chamada (padrao do
// PL.api) e, no 401, volta para a tela de login em vez de redirecionar.
const apiFetch = PL.api.client({
  unauthorizedMessage: 'Sessão expirada. Faça login novamente.',
  onUnauthorized: () => {
    PL.auth.clearToken();
    if (loginView && dashboardView) {
      showLogin();
    }
  },
});

function showLogin() {
  if (loginView && dashboardView) {
    loginView.classList.remove('hidden');
    dashboardView.classList.add('hidden');
  }
}

function showDashboard() {
  if (loginView && dashboardView) {
    loginView.classList.add('hidden');
    dashboardView.classList.remove('hidden');
  }
}

function renderSummary(summary) {
  if (!summaryGrid) return;

  const cards = [
    { label: 'Livres', value: summary.available, tone: 'success' },
    { label: 'Ocupadas', value: summary.occupied, tone: 'danger' },
    { label: 'Reservadas', value: summary.reserved, tone: 'warning' },
    { label: 'Limpando', value: summary.cleaning, tone: 'neutral' },
  ];

  summaryGrid.innerHTML = cards
    .map(
      (card) => `
        <div class="summary-card">
          <span class="label">${card.label}</span>
          <strong>${escapeHtml(card.value)}</strong>
        </div>
      `
    )
    .join('');
}

function renderTableList(tables) {
  if (!tableList) return;

  tableList.innerHTML = tables
    .map(
      (table) => `
        <article class="table-card">
          <div class="row">
            <h3>${escapeHtml(table.name)}</h3>
            <span class="table-status" data-status="${escapeHtml(table.status)}">${escapeHtml(statusMap[table.status] || table.status)}</span>
          </div>
          <div class="capacity">Capacidade: ${escapeHtml(table.capacity)} lugares</div>
          <div class="type-actions">
            <button class="inline-button primary" data-action="next" data-id="${escapeHtml(table.id)}" type="button">Próximo status</button>
            <button class="inline-button" data-action="toggle" data-id="${escapeHtml(table.id)}" type="button">1 clique</button>
          </div>
        </article>
      `
    )
    .join('');

  tableList.querySelectorAll('[data-action]').forEach((button) => {
    button.addEventListener('click', async () => {
      const { id, action } = button.dataset;
      const table = tables.find((item) => String(item.id) === id);
      if (!table) return;

      const nextStatus = action === 'next' ? nextTableStatus(table.status) : toggleStatus(table.status);
      await updateTableStatus(Number(id), nextStatus);
    });
  });
}

function nextTableStatus(current) {
  const order = ['available', 'occupied', 'reserved', 'cleaning'];
  const index = order.indexOf(current);
  return order[(index + 1) % order.length];
}

function toggleStatus(current) {
  return current === 'available' ? 'occupied' : current === 'occupied' ? 'available' : current;
}

async function updateTableStatus(id, status) {
  try {
    const updated = await apiFetch(`/api/tables/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });

    await loadTables();
    console.log('Mesa atualizada:', updated);
  } catch (error) {
    if (loginMessage) loginMessage.textContent = error.message;
  }
}

async function loadTables() {
  try {
    const data = await apiFetch('/api/tables');
    renderSummary(data.summary);
    renderTableList(data.tables);
  } catch (error) {
    if (loginMessage) loginMessage.textContent = error.message;
  }
}

function renderCustomers(customers) {
  if (!customersList) return;

  customersList.innerHTML = customers.length
    ? `
      <div class="customer-table-grid">
        ${customers
          .map(
            (customer) => `
              <article class="table-card">
                <div class="row">
                  <h3>${escapeHtml(customer.name)}</h3>
                  <span class="table-status" data-status="available">Cliente</span>
                </div>
                <div class="capacity"><strong>ID:</strong> ${escapeHtml(customer.id)}</div>
                <div class="capacity"><strong>Nome:</strong> ${escapeHtml(customer.name)}</div>
                <div class="capacity"><strong>Login:</strong> ${escapeHtml(customer.login)}</div>
                <div class="capacity"><strong>Pagamentos:</strong> ${escapeHtml(maskPaymentKey(customer.payment_key))}</div>
                <div class="capacity"><strong>Pedidos:</strong> ${escapeHtml(customer.order_count || 0)}</div>
              </article>
            `
          )
          .join('')}
      </div>
    `
    : '<p>Nenhum cliente cadastrado.</p>';
}

async function loadCustomers() {
  try {
    const customers = await apiFetch('/api/customers');
    renderCustomers(customers);
  } catch (error) {
    if (customersList) customersList.innerHTML = `<p>${escapeHtml(error.message)}</p>`;
  }
}

function renderProducts(products) {
  if (!productsList) return;

  productsList.innerHTML = products.length
    ? products
        .map(
          (product) => `
            <article class="table-card">
              <div class="row">
                <h3>${escapeHtml(product.name)}</h3>
                <span class="table-status" data-status="available">${escapeHtml(product.category)}</span>
              </div>
              <div class="capacity"><strong>Descrição:</strong> ${escapeHtml(product.description || 'Sem descrição')}</div>
              <div class="capacity"><strong>Valor:</strong> ${currencyDot(product.price)}</div>
              <div class="capacity"><strong>Sabores:</strong> ${escapeHtml(product.flavors || '—')}</div>
              <div class="capacity"><strong>Tamanhos:</strong> ${escapeHtml(product.sizes || '—')}</div>
              <div class="capacity"><strong>Borda:</strong> ${escapeHtml(product.dough_type || '—')}</div>
              <div class="capacity"><strong>Medida:</strong> ${escapeHtml(product.measure || '—')}</div>
            </article>
          `
        )
        .join('')
    : '<p>Nenhum produto cadastrado.</p>';
}

async function loadProducts() {
  try {
    const products = await apiFetch('/api/menu');
    renderProducts(products);
  } catch (error) {
    if (productsList) productsList.innerHTML = `<p>${escapeHtml(error.message)}</p>`;
  }
}

const orderStatusPill = {
  'aguardando-pagamento': 'reserved',
  'em-preparo': 'cleaning',
  pronto: 'cleaning',
  'em-entrega': 'cleaning',
  entregue: 'available',
  cancelado: 'occupied',
};

// Resultado do aviso automatico (WhatsApp Cloud API) depois de mudar o status.
function whatsappNotice(result) {
  if (!result) return '';
  if (result.enviado) return result.simulado ? 'WhatsApp (simulado): aviso registrado no log.' : 'Cliente avisado no WhatsApp automaticamente.';
  if (result.motivo === 'pedido sem telefone') return 'Pedido sem telefone: o cliente não foi avisado.';
  if (result.motivo && result.motivo.startsWith('falta configurar')) return `Aviso automático não enviado: ${result.motivo}.`;
  if (result.motivo === 'falha no envio') return 'O aviso automático no WhatsApp falhou. Use o botão "Avisar no WhatsApp".';
  return '';
}

function renderOrders(orders) {
  if (!ordersList) return;

  ordersList.innerHTML = orders.length
    ? orders
        .map((order) => {
          const actions = orderActionsByStatus[order.status] || [];
          return `
            <article class="table-card">
              <div class="row">
                <h3>${escapeHtml(order.order_code || `Pedido #${order.id}`)}</h3>
                <span class="table-status" data-status="${orderStatusPill[order.status] || 'available'}">${escapeHtml(orderStatusMap[order.status] || order.status)}</span>
              </div>
              <div class="capacity"><strong>Cliente:</strong> ${escapeHtml(order.customer_name || 'Cliente')}</div>
              ${order.customer_phone ? `<div class="capacity"><strong>Telefone:</strong> <a href="tel:${escapeHtml(PL.format.telNumber(order.customer_phone))}">${escapeHtml(order.customer_phone)}</a></div>` : ''}
              <div class="capacity"><strong>Local:</strong> ${escapeHtml(order.delivery_location || 'Sem endereço')}</div>
              <div class="capacity"><strong>Pagamento:</strong> ${escapeHtml(order.payment_method || '—')}${order.origin === 'balcao' ? ' (balcão)' : ''}</div>
              ${order.origem_label && order.origin !== 'balcao' ? `<div class="capacity"><strong>Origem:</strong> ${escapeHtml(order.origem_label)}${order.marketing_campaign ? ` · ${escapeHtml(order.marketing_campaign)}` : ''}</div>` : ''}
              ${order.notes ? `<div class="capacity"><strong>Observações:</strong> ${escapeHtml(order.notes)}</div>` : ''}
              <div class="capacity"><strong>Valor total:</strong> ${currencyDot(order.total_value)}</div>
              <div class="capacity"><strong>Itens:</strong> ${escapeHtml(order.items?.map((item) => `${item.product_name} x ${item.quantity}`).join(', ') || 'Nenhum item')}</div>
              <div class="type-actions">
                ${actions
                  .map(
                    (action) => `
                      <button class="inline-button ${action.tone}" data-order-status="${action.status}" data-order-id="${escapeHtml(order.id)}" type="button">${action.label}</button>
                    `
                  )
                  .join('') || '<span class="muted-text">Sem ações disponíveis</span>'}
                ${order.whatsapp_link ? `<a class="inline-button whatsapp-button" href="${escapeHtml(order.whatsapp_link)}" target="_blank" rel="noreferrer" title="Abre o WhatsApp com a mensagem da etapa atual">Avisar no WhatsApp</a>` : ''}
              </div>
              <p class="muted-text order-notice" data-order-notice="${escapeHtml(order.id)}" aria-live="polite"></p>
            </article>
          `;
        })
        .join('')
    : '<p>Nenhum pedido encontrado.</p>';

  ordersList.querySelectorAll('[data-order-status]').forEach((button) => {
    button.addEventListener('click', async () => {
      const status = button.dataset.orderStatus;
      const id = button.dataset.orderId;

      if (status === 'cancelado' && !confirm(`Cancelar o pedido #${id}?`)) {
        return;
      }

      // O servidor recusa transicoes fora do perfil (ex.: cozinha confirmando
      // pagamento): mostra o motivo em vez de falhar em silencio.
      button.disabled = true;
      let notice = '';
      try {
        const updated = await apiFetch(`/api/orders/${id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        });
        notice = whatsappNotice(updated?.whatsapp);
      } catch (error) {
        alert(error.message);
      } finally {
        button.disabled = false;
      }
      await loadOrders();
      const target = ordersList.querySelector(`[data-order-notice="${CSS.escape(String(id))}"]`);
      if (target && notice) target.textContent = notice;
    });
  });
}

async function loadOrders() {
  try {
    const orders = await apiFetch('/api/orders');
    renderOrders(orders);
  } catch (error) {
    if (ordersList) ordersList.innerHTML = `<p>${escapeHtml(error.message)}</p>`;
  }
}

async function handleProductCreate(event) {
  event.preventDefault();
  if (!productForm) return;

  const payload = {
    name: document.getElementById('productName').value.trim(),
    category: document.getElementById('productCategory').value,
    price: Number(document.getElementById('productPrice').value),
    image: document.getElementById('productImage').value.trim(),
    description: document.getElementById('productDescription').value.trim(),
    flavors: document.getElementById('productFlavors').value.trim(),
    sizes: document.getElementById('productSizes').value.trim(),
    doughType: document.getElementById('productDoughType').value.trim(),
    measure: document.getElementById('productMeasure').value.trim(),
  };

  try {
    await apiFetch('/api/products', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    productForm.reset();
    loadProducts();
  } catch (error) {
    if (productsList) productsList.innerHTML = `<p>${escapeHtml(error.message)}</p>`;
  }
}

if (loginForm) {
  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (loginMessage) loginMessage.textContent = '';

    const username = document.getElementById('username').value;
    const password = document.getElementById('password').value;

    try {
      // Login usa fetch direto: aqui um 401 significa "senha errada", nao sessao expirada.
      const data = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });

      const body = await data.json();
      if (!data.ok) {
        throw new Error(body.message || 'Falha ao autenticar.');
      }

      PL.auth.setToken(body.token);
      showDashboard();
      if (window.PLDashboard) window.PLDashboard.load();
      await loadTables();
    } catch (error) {
      if (loginMessage) loginMessage.textContent = error.message;
    }
  });
}

if (logoutButton) {
  logoutButton.addEventListener('click', () => {
    PL.auth.clearToken();
    showLogin();
    if (loginForm) loginForm.reset();
    if (loginMessage) loginMessage.textContent = '';
  });
}

if (createTableButton) {
  createTableButton.addEventListener('click', async () => {
    const name = tableNameInput.value.trim();
    const capacity = Number(tableCapacityInput.value);

    if (!name || !capacity || capacity <= 0) {
      if (loginMessage) loginMessage.textContent = 'Informe nome da mesa e capacidade válida.';
      return;
    }

    try {
      await apiFetch('/api/tables', {
        method: 'POST',
        body: JSON.stringify({ name, capacity }),
      });

      tableNameInput.value = '';
      tableCapacityInput.value = '';
      if (loginMessage) loginMessage.textContent = '';
      await loadTables();
    } catch (error) {
      if (loginMessage) loginMessage.textContent = error.message;
    }
  });
}

if (productCategory && foodFields && drinkFields) {
  const updateProductFields = () => {
    const category = productCategory.value;
    const isFood = category === 'Comida' || category === 'Pizza';
    const isDrink = category === 'Bebida';

    foodFields.classList.toggle('hidden', !isFood);
    drinkFields.classList.toggle('hidden', !isDrink);
  };

  productCategory.addEventListener('change', updateProductFields);
  updateProductFields();
}

if (productForm) {
  productForm.addEventListener('submit', handleProductCreate);
}

if (PL.auth.getToken()) {
  if (loginView && dashboardView) {
    showDashboard();
    if (window.PLDashboard) window.PLDashboard.load();
  }
  // A pagina de mesas nao tem a tela de login do dashboard, mas tambem lista
  // as mesas: antes ela ficava sempre vazia.
  if (tableList || summaryGrid) loadTables();
  if (customersList) loadCustomers();
  if (productsList) loadProducts();
  if (ordersList) loadOrders();
} else {
  if (loginView && dashboardView) {
    showLogin();
  }
  if (customersList) customersList.innerHTML = '<p>Faça login como administrador para ver os clientes.</p>';
  if (productsList) productsList.innerHTML = '<p>Faça login como administrador para ver os produtos.</p>';
  if (ordersList) ordersList.innerHTML = '<p>Faça login como administrador para ver os pedidos.</p>';
}
