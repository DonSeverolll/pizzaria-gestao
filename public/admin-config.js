const settingsForm = document.getElementById('storeSettingsForm');
const hoursForm = document.getElementById('storeHoursForm');
const cashRegisterForm = document.getElementById('cashRegisterForm');
const cashMovementForm = document.getElementById('cashMovementForm');
const storeMessage = document.getElementById('storeMessage');
const cashMessage = document.getElementById('cashMessage');
const adminMenuToggle = document.getElementById('adminMenuToggle');
const adminSidebar = document.getElementById('adminSidebar');
const logoFile = document.getElementById('logoFile');
const uploadLogoButton = document.getElementById('uploadLogoButton');
const logoPreview = document.getElementById('logoPreview');

// Helpers compartilhados (js/core.js).
const { escapeHtml } = PL.dom;
const { currencyDot } = PL.format;

const token = PL.auth.requireToken();

// Esta tela nunca tratou 401 de forma especial: o erro aparece na mensagem do
// formulario (texto vindo do servidor), sem redirecionar.
const apiFetch = PL.api.client({
  token,
  onUnauthorized: 'none',
  errorMessage: 'Erro ao salvar configuração.',
});

async function loadSettings() {
  const data = await apiFetch('/api/store/settings');
  settingsForm.companyName.value = data.company_name || 'PL Pizza';
  settingsForm.logoUrl.value = data.logo_url || '/logo-pl-real.png';
  settingsForm.phone.value = data.phone || '';
  settingsForm.address.value = data.address || '';
  settingsForm.pixKey.value = data.pix_key || '';
  settingsForm.pixOwnerName.value = data.pix_owner_name || '';
  settingsForm.pixCity.value = data.pix_city || '';
  settingsForm.city.value = data.city || '';
  settingsForm.tagline.value = data.tagline || '';
  settingsForm.mapsUrl.value = data.maps_url || '';
  settingsForm.instagramUrl.value = data.instagram_url || '';
  settingsForm.isOpen.checked = Boolean(Number(data.is_open ?? 1));
  settingsForm.deliveryFee.value = data.delivery_fee ?? 9.9;
  settingsForm.deliveryRule.value = data.delivery_rule || 'fixed';
  showLogoPreview(settingsForm.logoUrl.value);
}

function showLogoPreview(url) {
  if (!logoPreview) return;
  if (url) {
    logoPreview.src = url;
    logoPreview.classList.remove('hidden');
  } else {
    logoPreview.classList.add('hidden');
  }
}

async function loadHours() {
  const rows = await apiFetch('/api/store/hours');
  const dayMap = new Map(rows.map((entry) => [Number(entry.day_of_week), entry]));

  ['0', '1', '2', '3', '4', '5', '6'].forEach((value) => {
    const row = dayMap.get(Number(value));
    const entry = document.querySelector(`[data-day="${value}"]`);
    if (!entry) return;
    const enabled = entry.querySelector('[name="enabled"]');
    const openTime = entry.querySelector('[name="openTime"]');
    const closeTime = entry.querySelector('[name="closeTime"]');

    enabled.checked = row ? Boolean(Number(row.enabled)) : true;
    openTime.value = row?.open_time || '18:00';
    closeTime.value = row?.close_time || '23:00';
  });
}

async function loadCashRegister() {
  const cash = await apiFetch('/api/cash/register');
  const summary = document.getElementById('cashSummary');
  if (summary) {
    summary.innerHTML = `
      <div><strong>Status:</strong> ${escapeHtml(cash.status || 'closed')}</div>
      <div><strong>Dinheiro:</strong> ${currencyDot(cash.cash_total)}</div>
      <div><strong>Pix:</strong> ${currencyDot(cash.pix_total)}</div>
      <div><strong>Cartão:</strong> ${currencyDot(cash.card_total)}</div>
      <div><strong>Saídas:</strong> ${currencyDot(cash.withdrawals)}</div>
    `;
  }

  const movementList = document.getElementById('movementList');
  if (movementList && Array.isArray(cash.movements)) {
    movementList.innerHTML = cash.movements.length
      ? cash.movements.map((movement) => `
          <div class="movement-item">
            <span>${escapeHtml(movement.type)}</span>
            <strong>${currencyDot(movement.amount)}</strong>
            <small>${escapeHtml(movement.method || 'dinheiro')} · ${escapeHtml(movement.description || 'Sem descrição')}</small>
          </div>
        `).join('')
      : '<p class="muted-text">Nenhum movimento registrado.</p>';
  }
}

if (settingsForm) {
  settingsForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await apiFetch('/api/store/settings', {
        method: 'POST',
        body: JSON.stringify({
          companyName: settingsForm.companyName.value,
          logoUrl: settingsForm.logoUrl.value,
          phone: settingsForm.phone.value,
          address: settingsForm.address.value,
          pixKey: settingsForm.pixKey.value,
          pixOwnerName: settingsForm.pixOwnerName.value,
          pixCity: settingsForm.pixCity.value,
          city: settingsForm.city.value,
          tagline: settingsForm.tagline.value,
          mapsUrl: settingsForm.mapsUrl.value,
          instagramUrl: settingsForm.instagramUrl.value,
          isOpen: settingsForm.isOpen.checked,
          deliveryFee: Number(settingsForm.deliveryFee.value || 0),
          deliveryRule: settingsForm.deliveryRule.value,
        }),
      });
      storeMessage.textContent = 'Configurações da loja atualizadas com sucesso.';
      loadDiagnostico();
    } catch (error) {
      storeMessage.textContent = error.message;
    }
  });
}

if (hoursForm) {
  hoursForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const rows = Array.from(document.querySelectorAll('[data-day]')).map((container) => ({
      dayOfWeek: Number(container.dataset.day),
      enabled: container.querySelector('[name="enabled"]').checked,
      openTime: container.querySelector('[name="openTime"]').value,
      closeTime: container.querySelector('[name="closeTime"]').value,
    }));

    try {
      await apiFetch('/api/store/hours', {
        method: 'POST',
        body: JSON.stringify(rows),
      });
      storeMessage.textContent = 'Horários de funcionamento atualizados.';
    } catch (error) {
      storeMessage.textContent = error.message;
    }
  });
}

if (cashRegisterForm) {
  cashRegisterForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const payload = {
        initialBalance: Number(cashRegisterForm.initialBalance.value || 0),
        openedBy: cashRegisterForm.openedBy.value || 'admin',
        notes: cashRegisterForm.notes.value || '',
      };

      await apiFetch('/api/cash/register/open', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      cashMessage.textContent = 'Caixa aberto com sucesso.';
      await loadCashRegister();
    } catch (error) {
      cashMessage.textContent = error.message;
    }
  });
}

if (cashMovementForm) {
  cashMovementForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const payload = {
        registerId: Number(cashMovementForm.registerId.value),
        type: cashMovementForm.type.value,
        amount: Number(cashMovementForm.amount.value || 0),
        method: cashMovementForm.method.value,
        description: cashMovementForm.description.value,
      };

      await apiFetch('/api/cash/register/movement', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      cashMessage.textContent = 'Movimento registrado.';
      await loadCashRegister();
      cashMovementForm.reset();
    } catch (error) {
      cashMessage.textContent = error.message;
    }
  });
}

if (uploadLogoButton) {
  uploadLogoButton.addEventListener('click', async () => {
    const file = logoFile.files[0];
    if (!file) {
      storeMessage.textContent = 'Escolha um arquivo de imagem antes de enviar.';
      return;
    }

    const formData = new FormData();
    formData.append('image', file);

    try {
      uploadLogoButton.disabled = true;
      uploadLogoButton.textContent = 'Enviando...';

      // FormData: PL.api nao define Content-Type (o navegador poe o boundary).
      const data = await apiFetch('/api/uploads/image', {
        method: 'POST',
        body: formData,
        errorMessage: 'Erro ao enviar a logo.',
      });

      settingsForm.logoUrl.value = data.url;
      showLogoPreview(data.url);
      storeMessage.textContent = 'Logo enviada! Clique em "Salvar configurações" para aplicar no site.';
    } catch (error) {
      storeMessage.textContent = error.message;
    } finally {
      uploadLogoButton.disabled = false;
      uploadLogoButton.textContent = 'Enviar logo';
    }
  });
}

const DIAG_BADGES = { ok: 'Pronto', aviso: 'Atenção', pendente: 'Falta' };

// O que falta para a loja vender por completo (GET /api/admin/diagnostico).
async function loadDiagnostico() {
  const summary = document.getElementById('diagSummary');
  const list = document.getElementById('diagList');
  if (!summary || !list) return;
  try {
    const data = await apiFetch('/api/admin/diagnostico', { errorMessage: 'Erro ao carregar o diagnóstico.' });
    summary.textContent = data.pronto
      ? 'Tudo pronto: a loja já pode vender por todos os canais.'
      : `${data.pendentes} item(ns) para configurar. A loja funciona, mas esses recursos ficam desligados.`;
    list.innerHTML = data.checks
      .map(
        (item) => `
          <li class="diag-item" data-status="${escapeHtml(item.status)}">
            <span class="diag-item__badge">${escapeHtml(DIAG_BADGES[item.status] || item.status)}</span>
            <strong>${escapeHtml(item.label)}</strong>
            <small>${escapeHtml(item.detail)}</small>
          </li>`
      )
      .join('');
  } catch (error) {
    summary.textContent = error.message;
  }
}

loadSettings().then(loadDiagnostico, loadDiagnostico);
loadHours();
loadCashRegister();
