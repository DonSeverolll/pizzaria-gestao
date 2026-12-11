// Diagnostico de prontidao (ideia do painel de configuracoes do flat): o dono
// ve no painel o que ja esta pronto para vender e o que falta configurar,
// sem abrir a Vercel. Nunca devolve o valor de um segredo, so se existe.
const whatsapp = require('../whatsapp');

const has = (name, env) => Boolean(String(env[name] || '').trim());

function check(key, label, status, detail) {
  return { key, label, status, detail };
}

/**
 * status: "ok" (pronto), "aviso" (funciona, mas falta algo recomendado) ou
 * "pendente" (recurso desligado ate configurar).
 */
function diagnosticar({ provider, settings, env = process.env, isProduction = false }) {
  const checks = [];

  const jwt = String(env.JWT_SECRET || '');
  checks.push(
    jwt.length >= 32
      ? check('jwt', 'Login do painel', 'ok', 'JWT_SECRET configurado.')
      : check('jwt', 'Login do painel', isProduction ? 'pendente' : 'aviso', 'Defina JWT_SECRET com 32+ caracteres aleatórios.')
  );

  const persistent = provider === 'firestore' || provider === 'postgres';
  checks.push(
    persistent
      ? check('banco', 'Banco de dados', 'ok', provider === 'firestore' ? 'Cloud Firestore.' : 'Postgres/Supabase.')
      : check('banco', 'Banco de dados', isProduction ? 'pendente' : 'aviso', 'SQLite local: use DB_PROVIDER=firestore ou postgres em produção.')
  );

  checks.push(
    has('PUBLIC_BASE_URL', env)
      ? check('url', 'Endereço do site', 'ok', String(env.PUBLIC_BASE_URL).trim())
      : check('url', 'Endereço do site', 'aviso', 'Defina PUBLIC_BASE_URL (links do WhatsApp, Mercado Pago, sitemap).')
  );

  const vitrineOk = Boolean(String(settings?.city || '').trim() && String(settings?.address || '').trim());
  checks.push(
    vitrineOk
      ? check('vitrine', 'Textos do site', 'ok', 'Endereço e cidade aparecem na página inicial e no Google.')
      : check('vitrine', 'Textos do site', 'aviso', 'Preencha endereço e "Bairro e cidade" em Configurações para a página inicial e o Google.')
  );

  const pixOk = Boolean(settings?.pix_key && settings?.pix_owner_name && settings?.pix_city);
  checks.push(
    pixOk
      ? check('pix', 'Pix', 'ok', 'Chave, titular e cidade preenchidos.')
      : check('pix', 'Pix', 'pendente', 'Preencha chave Pix, titular e cidade em Configurações.')
  );

  if (has('MERCADOPAGO_ACCESS_TOKEN', env)) {
    checks.push(
      has('MERCADOPAGO_WEBHOOK_SECRET', env)
        ? check('mp', 'Cartão (Mercado Pago)', 'ok', 'Token e assinatura do webhook configurados.')
        : check('mp', 'Cartão (Mercado Pago)', 'aviso', 'Falta MERCADOPAGO_WEBHOOK_SECRET para validar os avisos de pagamento.')
    );
  } else {
    checks.push(check('mp', 'Cartão (Mercado Pago)', 'pendente', 'Defina MERCADOPAGO_ACCESS_TOKEN para aceitar cartão.'));
  }

  const storageOk =
    has('FIREBASE_STORAGE_BUCKET', env) || (has('SUPABASE_URL', env) && has('SUPABASE_SERVICE_ROLE_KEY', env));
  checks.push(
    storageOk
      ? check('fotos', 'Upload de fotos', 'ok', 'Armazenamento de imagens configurado.')
      : check('fotos', 'Upload de fotos', 'pendente', 'Defina FIREBASE_STORAGE_BUCKET ou SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.')
  );

  checks.push(
    whatsapp.numeroWhatsapp(settings?.phone)
      ? check('whatsapp', 'Botão do WhatsApp', 'ok', 'Botão "Fale conosco", pedido pelo WhatsApp e avisos manuais ativos.')
      : check('whatsapp', 'Botão do WhatsApp', 'pendente', 'Preencha o WhatsApp da loja (com DDD) em Configurações.')
  );

  const wa = whatsapp.configuracao(env);
  const faltando = whatsapp.pendencias(wa);
  if (!wa.modo) {
    checks.push(check('whatsapp-api', 'Avisos automáticos no WhatsApp', 'pendente', 'Opcional: WHATSAPP_PROVIDER=meta com as credenciais da Cloud API.'));
  } else if (wa.modo === 'simulado') {
    checks.push(check('whatsapp-api', 'Avisos automáticos no WhatsApp', 'aviso', 'Modo simulado: as mensagens só aparecem no log.'));
  } else if (faltando.length) {
    checks.push(check('whatsapp-api', 'Avisos automáticos no WhatsApp', 'pendente', `Falta ${faltando.join(', ')}.`));
  } else {
    checks.push(
      wa.templateName
        ? check('whatsapp-api', 'Avisos automáticos no WhatsApp', 'ok', `Cloud API com o template "${wa.templateName}".`)
        : check('whatsapp-api', 'Avisos automáticos no WhatsApp', 'aviso', 'Sem WHATSAPP_TEMPLATE_NAME, só chega para quem falou com a loja nas últimas 24h.')
    );
  }

  // Central de Atendimento: recebe mensagens pelo webhook da Meta.
  checks.push(
    has('WHATSAPP_VERIFY_TOKEN', env) && has('WHATSAPP_APP_SECRET', env)
      ? check('atendimento', 'Central de Atendimento', 'ok', 'Webhook do WhatsApp configurado: as mensagens chegam no painel.')
      : check('atendimento', 'Central de Atendimento', 'aviso', 'Opcional: defina WHATSAPP_VERIFY_TOKEN e WHATSAPP_APP_SECRET e cadastre o webhook na Meta.')
  );

  checks.push(
    has('META_ADS_ACCESS_TOKEN', env) && has('META_AD_ACCOUNT_ID', env)
      ? check('anuncios', 'Gasto dos anúncios da Meta', 'ok', 'Sincronização do gasto ligada em Retorno por anúncio.')
      : check('anuncios', 'Gasto dos anúncios da Meta', 'aviso', 'Opcional: META_ADS_ACCESS_TOKEN e META_AD_ACCOUNT_ID puxam o gasto sozinhos. Sem eles, lance o gasto à mão.')
  );

  const pendentes = checks.filter((item) => item.status === 'pendente').length;
  return { pronto: pendentes === 0, pendentes, checks };
}

module.exports = { diagnosticar };
