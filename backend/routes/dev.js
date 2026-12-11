// Modo Dev (trazido do projeto do flat): a conta Dev ve todas as areas e e a
// unica que libera ou bloqueia areas do painel para cada conta da equipe.
// Para qualquer outra conta estas rotas respondem 404, como se nao existissem.
const express = require('express');

const db = require('../db');
const { authMiddleware, requireDev, ROLE_PERMISSIONS, ROLE_LABELS, PANEL_AREAS, AREA_KEYS, OWNER_AREAS, parseBlockedAreas, isOwner } = require('../auth');
const { handle, badRequest, notFound } = require('../http/errors');
const { positiveId } = require('../http/validation');
const { registrar } = require('../services/audit');

const router = express.Router();

// Areas que o perfil da conta tem; e so essas que faz sentido bloquear.
function roleAreas(role) {
  const base = ROLE_PERMISSIONS[role] || [];
  if (base.includes('*')) return AREA_KEYS;
  return AREA_KEYS.filter((area) => base.includes(area) && !OWNER_AREAS.includes(area));
}

function describe(user) {
  return {
    id: user.id,
    username: user.username,
    name: user.name || user.username,
    role: user.role,
    roleLabel: ROLE_LABELS[user.role] || user.role,
    isOwner: isOwner(user.role),
    areas: roleAreas(user.role),
    blocked: parseBlockedAreas(user.blocked_areas),
  };
}

router.get(
  '/dev/accounts',
  authMiddleware,
  requireDev,
  handle('Erro ao carregar as contas.', async (req, res) => {
    const users = await db.listUsers();
    res.json({
      areas: PANEL_AREAS,
      accounts: users.filter((user) => !Number(user.is_dev)).map(describe),
    });
  })
);

router.put(
  '/dev/accounts/:id/blocked',
  authMiddleware,
  requireDev,
  handle('Erro ao salvar os acessos.', async (req, res) => {
    const id = positiveId(req.params.id);
    const target = id ? await db.getUserById(id) : null;
    if (!target) throw notFound('Conta não encontrada.');
    // A conta Dev tem tudo sempre; nao faz sentido (nem e seguro) restringi-la.
    if (Number(target.is_dev)) throw badRequest('A conta Dev sempre tem acesso a tudo.');

    const requested = Array.isArray(req.body?.blocked) ? req.body.blocked : null;
    if (!requested || requested.some((area) => !AREA_KEYS.includes(area))) {
      throw badRequest('Lista de áreas inválida.');
    }
    // Ordem fixa e so areas que o perfil tem.
    const allowed = roleAreas(target.role);
    const blocked = AREA_KEYS.filter((area) => requested.includes(area) && allowed.includes(area));
    const saved = await db.setUserBlockedAreas(id, blocked);
    await registrar(req, 'DEV_AREAS', { entityType: 'funcionario', entityId: id, summary: `${target.username}: ${blocked.length ? `bloqueado ${blocked.join(', ')}` : 'acesso completo'}` });
    res.json(describe(saved));
  })
);

module.exports = router;
