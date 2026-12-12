// Diagnostico de prontidao (ideia do painel de configuracoes do flat): o dono
// ve no painel o que ja esta pronto para vender e o que falta configurar,
// sem abrir a Vercel. Nunca devolve o valor de um segredo, so se existe.
const whatsapp = require('../whatsapp');
const instagram = require('../instagram');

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
    checks.push(check('whatsapp-api', 'Avisos automáticos no WhatsApp', 'pendente', 'Opcional: ligue o WhatsApp em Configurações > Integrações.'));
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
      ? check('atendimento', 'Central de Atendimento', 'ok', 'Webhook da Meta configurado: as mensagens chegam no painel.')
      : check('atendimento', 'Central de Atendimento', 'aviso', 'Opcional: cole a chave secreta do app e o token de verificação em Configurações > Integrações e cadastre o webhook na Meta.')
  );

  const ig = instagram.configuracao(env);
  const faltaIg = instagram.pendencias(ig);
  if (ig.ativo) {
    checks.push(
      faltaIg.length
        ? check('instagram', 'Instagram Direct', 'aviso', `Falta ${faltaIg.join(', ')} em Configurações > Integrações.`)
        : check('instagram', 'Instagram Direct', 'ok', 'As mensagens do Direct chegam na Central de Atendimento.')
    );
  }

  const modoAgente = String(env.AGENTE_MODO || 'desligado');
  if (modoAgente !== 'desligado') {
    checks.push(
      has('ANTHROPIC_API_KEY', env)
        ? check('agente', 'Agente de atendimento (IA)', 'ok', modoAgente === 'automatico' ? 'Responde sozinho no atendimento.' : 'Sugere respostas no atendimento.')
        : check('agente', 'Agente de atendimento (IA)', 'aviso', 'Ligado, mas sem a chave da Anthropic.')
    );
  }

  checks.push(
    has('META_ADS_ACCESS_TOKEN', env) && has('META_AD_ACCOUNT_ID', env)
      ? check('anuncios', 'Gasto dos anúncios da Meta', 'ok', 'Sincronização do gasto ligada em Retorno por anúncio.')
      : check('anuncios', 'Gasto dos anúncios da Meta', 'aviso', 'Opcional: cole o ID da conta e o token dos anúncios em Configurações > Integrações. Sem eles, lance o gasto à mão.')
  );

  const pendentes = checks.filter((item) => item.status === 'pendente').length;
  return { pronto: pendentes === 0, pendentes, checks };
}

module.exports = { diagnosticar };
