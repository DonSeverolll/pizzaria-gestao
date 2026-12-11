// Dashboard do painel (ideia do painel do flat, adaptada a pizzaria): numeros
// do dia comparados com ontem, faturamento por dia, horario de pico, origem
// dos pedidos, formas de pagamento, produtos mais vendidos e fila da cozinha.
//
// Calculo puro sobre a lista de pedidos, igual no SQLite, Postgres e
// Firestore. Os dias e horas sao os da loja (STORE_TIMEZONE, padrao
// America/Sao_Paulo): o servidor da Vercel roda em UTC, e uma pizza vendida
// as 22h nao pode cair no "dia seguinte".
const { CANAIS } = require('./attribution');

const DEFAULT_TIMEZONE = 'America/Sao_Paulo';
const OPEN_STATUSES = ['aguardando-pagamento', 'em-preparo', 'pronto', 'em-entrega'];
const PAYMENT_LABELS = { pix: 'Pix', cartao: 'Cartão', dinheiro: 'Dinheiro' };

function storeTimezone(env = process.env) {
  const tz = String(env.STORE_TIMEZONE || '').trim() || DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

// "2026-11-17 14:05:00" (UTC, sem fuso), "...+00", ISO ou Date -> ms.
function parseTimestamp(value) {
  if (value instanceof Date) return value.getTime();
  if (value === null || value === undefined) return null;
  const text = String(value)
    .trim()
    .replace(' ', 'T')
    .replace(/([+-]\d{2})$/, '$1:00')
    .replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const hasZone = /(Z|[+-]\d{2}:\d{2})$/i.test(text);
  const ms = new Date(hasZone ? text : `${text}Z`).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function localParts(ms, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(ms))
      .map((part) => [part.type, part.value])
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

function shiftDay(day, delta) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

// Janela de busca no banco: folga de um dia de cada lado cobre qualquer fuso;
// o recorte exato e feito por dia local em buildDashboard.
function queryRange(days, now = new Date()) {
  const start = new Date(now.getTime() - (days + 1) * 24 * 60 * 60 * 1000);
  const end = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

const money = (value) => Math.round(Number(value || 0) * 100) / 100;

function variation(current, previous) {
  if (!previous) return current ? null : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/**
 * @param orders pedidos com items (getOrdersBetween)
 * @param opts { days, now, timeZone, includeRevenue }
 */
function buildDashboard(orders, { days = 7, now = new Date(), timeZone = storeTimezone(), includeRevenue = true } = {}) {
  const today = localParts(now.getTime(), timeZone).day;
  const yesterday = shiftDay(today, -1);
  const firstDay = shiftDay(today, -(days - 1));

  const series = new Map();
  for (let i = days - 1; i >= 0; i -= 1) {
    series.set(shiftDay(today, -i), { day: shiftDay(today, -i), orders: 0, revenue: 0 });
  }

  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0 }));
  const sources = new Map();
  const payments = new Map();
  const products = new Map();
  const statusQueue = Object.fromEntries(OPEN_STATUSES.map((status) => [status, 0]));
  const todayStats = { orders: 0, revenue: 0, cancelled: 0 };
  const yesterdayStats = { orders: 0, revenue: 0 };
  let periodRevenue = 0;
  let periodOrders = 0;
  let periodCancelled = 0;

  for (const order of orders || []) {
    const ms = parseTimestamp(order.created_at);
    if (ms === null) continue;
    const { day, hour } = localParts(ms, timeZone);
    const cancelled = order.status === 'cancelado';
    const value = Number(order.total_value || 0);

    if (OPEN_STATUSES.includes(order.status)) statusQueue[order.status] += 1;

    if (day === yesterday && !cancelled) {
      yesterdayStats.orders += 1;
      yesterdayStats.revenue += value;
    }
    if (day === today) {
      if (cancelled) todayStats.cancelled += 1;
      else {
        todayStats.orders += 1;
        todayStats.revenue += value;
      }
    }

    if (day < firstDay || day > today) continue;
    if (cancelled) {
      periodCancelled += 1;
      continue;
    }

    periodOrders += 1;
    periodRevenue += value;
    const bucket = series.get(day);
    if (bucket) {
      bucket.orders += 1;
      bucket.revenue += value;
    }
    byHour[hour].orders += 1;

    const sourceKey = order.origin === 'balcao' ? 'BALCAO' : order.marketing_source || 'SITE';
    const source = sources.get(sourceKey) || { key: sourceKey, label: CANAIS[sourceKey] || sourceKey, orders: 0, revenue: 0 };
    source.orders += 1;
    source.revenue += value;
    sources.set(sourceKey, source);

    const method = order.payment_method || 'outro';
    const payment = payments.get(method) || { key: method, label: PAYMENT_LABELS[method] || method, orders: 0, revenue: 0 };
    payment.orders += 1;
    payment.revenue += value;
    payments.set(method, payment);

    for (const item of order.items || []) {
      const name = item.product_name || 'Item';
      const entry = products.get(name) || { name, quantity: 0, revenue: 0 };
      entry.quantity += Number(item.quantity || 0);
      entry.revenue += Number(item.item_total || 0);
      products.set(name, entry);
    }
  }

  const peak = byHour.reduce((best, entry) => (entry.orders > best.orders ? entry : best), { hour: null, orders: 0 });
  const sortByOrders = (a, b) => b.orders - a.orders || b.revenue - a.revenue;
  const hideRevenue = (entry) => {
    if (includeRevenue) return { ...entry, revenue: money(entry.revenue) };
    const { revenue, ...rest } = entry;
    return rest;
  };

  const result = {
    timeZone,
    days,
    today: {
      orders: todayStats.orders,
      cancelled: todayStats.cancelled,
      ordersVsYesterday: variation(todayStats.orders, yesterdayStats.orders),
    },
    period: {
      orders: periodOrders,
      cancelled: periodCancelled,
    },
    queue: statusQueue,
    series: Array.from(series.values()).map(hideRevenue),
    byHour,
    peakHour: peak.orders ? peak.hour : null,
    sources: Array.from(sources.values()).sort(sortByOrders).map(hideRevenue),
    payments: Array.from(payments.values()).sort(sortByOrders).map(hideRevenue),
    topProducts: Array.from(products.values())
      .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue)
      .slice(0, 8)
      .map(hideRevenue),
    includeRevenue,
  };

  if (includeRevenue) {
    result.today.revenue = money(todayStats.revenue);
    result.today.avgTicket = todayStats.orders ? money(todayStats.revenue / todayStats.orders) : 0;
    result.today.revenueVsYesterday = variation(todayStats.revenue, yesterdayStats.revenue);
    result.period.revenue = money(periodRevenue);
    result.period.avgTicket = periodOrders ? money(periodRevenue / periodOrders) : 0;
  }

  return result;
}

module.exports = { buildDashboard, queryRange, storeTimezone, parseTimestamp, localParts, OPEN_STATUSES };
