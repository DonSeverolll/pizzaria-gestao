// Catalogo das integracoes (ideia do flat): que campos cada uma tem, quais
// sao segredos, qual variavel de ambiente serve de alternativa e o padrao.
// A secao "Integracoes e agentes" de Configuracoes e desenhada a partir
// daqui, e a validacao do que se grava tambem.
//
// Todo campo tem `env`: o valor salvo no painel vale primeiro; sem ele, vale a
// variavel de ambiente (Vercel/.env); sem ela, o padrao. Assim quem ja tinha
// tudo na Vercel continua funcionando sem mudar nada.

const INSTRUCOES_PADRAO_AGENTE = `Você atende os clientes da PL Pizza pelo WhatsApp e pelo Instagram.
- Responda em português do Brasil, de forma simpática e objetiva, no tom de uma conversa de WhatsApp: frases curtas, sem listas longas.
- Para cardápio, preços, horário, taxa de entrega e status de pedido, use as ferramentas. Nunca invente preço, sabor ou prazo.
- Para pedir, mande o cliente para o site (o link está nos dados da loja): lá ele monta a pizza e paga por Pix ou cartão. Não feche pedido pela conversa.
- Transfira para um atendente quando houver reclamação, pedido atrasado, troca, reembolso, cancelamento ou quando você não tiver a informação.`;

const sim = { valor: 'true', rotulo: 'Sim' };
const nao = { valor: 'false', rotulo: 'Não' };

const CATALOGO = [
  {
    chave: 'META_APP',
    titulo: 'App da Meta (WhatsApp e Instagram)',
    resumo: 'Base dos dois canais: valida os webhooks e protege a conversa com a Meta.',
    campos: [
      {
        nome: 'appSecret',
        rotulo: 'Chave secreta do app',
        tipo: 'segredo',
        env: 'WHATSAPP_APP_SECRET',
        padraoRegex: '^[A-Za-z0-9]{16,64}$',
        ajuda: 'developers.facebook.com > seu app > Configurações do app > Básico > Chave secreta do app.',
      },
      {
        nome: 'verifyToken',
        rotulo: 'Token de verificação do webhook',
        tipo: 'segredo',
        env: 'WHATSAPP_VERIFY_TOKEN',
        padraoRegex: '^[A-Za-z0-9._~-]{16,128}$',
        gerar: true,
        ajuda: 'Texto que você inventa e cola também na Meta ao cadastrar o webhook. Use "Gerar" e copie antes de salvar.',
      },
      {
        nome: 'graphVersion',
        rotulo: 'Versão da Graph API',
        tipo: 'texto',
        env: 'WHATSAPP_GRAPH_VERSION',
        padrao: 'v26.0',
        padraoRegex: '^v\\d+\\.\\d+$',
      },
    ],
    passos: [
      'Em developers.facebook.com, crie (ou abra) um app do tipo Empresa e copie a chave secreta em Configurações do app > Básico.',
      'Clique em "Gerar" no token de verificação, copie e salve.',
      'Cadastre as URLs de webhook abaixo na Meta (WhatsApp > Configuração e Instagram > Webhooks) com esse mesmo token.',
    ],
    docs: 'https://developers.facebook.com/docs/graph-api/webhooks/getting-started',
  },
  {
    chave: 'WHATSAPP',
    titulo: 'WhatsApp',
    resumo: 'Recebe e responde mensagens na Central de Atendimento e avisa o cliente quando o pedido muda de etapa.',
    campos: [
      {
        nome: 'modo',
        rotulo: 'Modo',
        tipo: 'select',
        env: 'WHATSAPP_PROVIDER',
        padrao: '',
        opcoes: [
          { valor: 'desligado', rotulo: 'Desligado' },
          { valor: 'simulado', rotulo: 'Simulação (não envia de verdade)' },
          { valor: 'meta', rotulo: 'WhatsApp Cloud API (produção)' },
        ],
      },
      { nome: 'phoneNumberId', rotulo: 'ID do número de telefone', tipo: 'texto', env: 'WHATSAPP_PHONE_NUMBER_ID', padraoRegex: '^\\d{5,25}$' },
      {
        nome: 'accessToken',
        rotulo: 'Token de acesso permanente',
        tipo: 'segredo',
        env: 'WHATSAPP_ACCESS_TOKEN',
        padraoRegex: '^[A-Za-z0-9_-]{20,1024}$',
        ajuda: 'Token de usuário do sistema com whatsapp_business_messaging. O token temporário de 24h serve só para teste.',
      },
      {
        nome: 'templateName',
        rotulo: 'Modelo aprovado para avisos de pedido',
        tipo: 'texto',
        env: 'WHATSAPP_TEMPLATE_NAME',
        padraoRegex: '^[a-z0-9_]{1,512}$',
        ajuda: 'Opcional. Corpo com {{1}} nome, {{2}} código do pedido e {{3}} etapa. Sem ele, o aviso só chega para quem falou com a loja nas últimas 24h.',
      },
      { nome: 'templateLang', rotulo: 'Idioma do modelo', tipo: 'texto', env: 'WHATSAPP_TEMPLATE_LANG', padrao: 'pt_BR', padraoRegex: '^[a-z]{2}(_[A-Z]{2})?$' },
    ],
    passos: [
      'No app da Meta, adicione o produto WhatsApp e cadastre o número da pizzaria.',
      'Em WhatsApp > Configuração da API, copie o ID do número de telefone.',
      'Em Configurações do negócio > Usuários do sistema, gere um token permanente e cole aqui.',
      'No webhook do WhatsApp, assine o campo "messages".',
    ],
    docs: 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started',
  },
  {
    chave: 'INSTAGRAM',
    titulo: 'Instagram Direct',
    resumo: 'As mensagens do Direct entram na mesma Central de Atendimento do WhatsApp.',
    campos: [
      {
        nome: 'ativo',
        rotulo: 'Receber o Direct na Central de Atendimento',
        tipo: 'booleano',
        env: 'INSTAGRAM_ENABLED',
        padrao: 'false',
        opcoes: [sim, nao],
      },
      { nome: 'pageId', rotulo: 'ID da Página do Facebook', tipo: 'texto', env: 'INSTAGRAM_PAGE_ID', padraoRegex: '^\\d{5,25}$' },
      {
        nome: 'igAccountId',
        rotulo: 'ID da conta profissional do Instagram',
        tipo: 'texto',
        env: 'INSTAGRAM_ACCOUNT_ID',
        padraoRegex: '^\\d{5,25}$',
        ajuda: 'Serve para ignorar as mensagens que a própria loja manda.',
      },
      {
        nome: 'pageToken',
        rotulo: 'Token da Página',
        tipo: 'segredo',
        env: 'INSTAGRAM_PAGE_TOKEN',
        padraoRegex: '^[A-Za-z0-9_-]{20,1024}$',
        ajuda: 'Permissões instagram_basic, instagram_manage_messages e pages_messaging.',
      },
    ],
    passos: [
      'Transforme o Instagram da loja em conta profissional e ligue-o a uma Página do Facebook.',
      'No app da Meta, adicione Messenger > Configurações do Instagram e gere o token da Página.',
      'Em Instagram > Webhooks, cadastre a URL do Instagram abaixo e assine "messages".',
      'No app do Instagram: Configurações > Mensagens e respostas > Ferramentas conectadas > permitir acesso a mensagens.',
    ],
    docs: 'https://developers.facebook.com/docs/messenger-platform/instagram',
  },
  {
    chave: 'META_ADS',
    titulo: 'Anúncios da Meta',
    resumo: 'Puxa o gasto dos anúncios para o Retorno por anúncio.',
    campos: [
      { nome: 'adAccountId', rotulo: 'ID da conta de anúncios', tipo: 'texto', env: 'META_AD_ACCOUNT_ID', padraoRegex: '^(act_)?\\d{5,25}$' },
      { nome: 'accessToken', rotulo: 'Token com ads_read', tipo: 'segredo', env: 'META_ADS_ACCESS_TOKEN', padraoRegex: '^[A-Za-z0-9_-]{20,1024}$' },
    ],
    passos: [
      'No Gerenciador de Negócios, copie o ID da conta de anúncios (act_…).',
      'Dê ao usuário do sistema acesso à conta e gere um token com ads_read.',
      'Salve e use "Sincronizar com a Meta" em Retorno por anúncio.',
    ],
    docs: 'https://developers.facebook.com/docs/marketing-api/insights',
  },
  {
    chave: 'AGENTE_IA',
    titulo: 'Agente de atendimento (IA)',
    resumo: 'O Claude sugere respostas na Central de Atendimento ou responde sozinho, consultando o cardápio, o horário e os pedidos de verdade.',
    campos: [
      {
        nome: 'modo',
        rotulo: 'Modo',
        tipo: 'select',
        env: 'AGENTE_MODO',
        padrao: 'desligado',
        opcoes: [
          { valor: 'desligado', rotulo: 'Desligado' },
          { valor: 'sugerir', rotulo: 'Sugerir respostas (o atendente revisa e envia)' },
          { valor: 'automatico', rotulo: 'Responder automaticamente' },
        ],
      },
      { nome: 'whatsapp', rotulo: 'Atender no WhatsApp', tipo: 'booleano', env: 'AGENTE_WHATSAPP', padrao: 'true', opcoes: [sim, nao] },
      { nome: 'instagram', rotulo: 'Atender no Instagram', tipo: 'booleano', env: 'AGENTE_INSTAGRAM', padrao: 'true', opcoes: [sim, nao] },
      {
        nome: 'apiKey',
        rotulo: 'Chave da API da Anthropic',
        tipo: 'segredo',
        env: 'ANTHROPIC_API_KEY',
        padraoRegex: '^sk-ant-[A-Za-z0-9_-]{20,}$',
        ajuda: 'Crie em platform.claude.com > API Keys. Fica cifrada e só o final aparece aqui.',
      },
      {
        nome: 'modelo',
        rotulo: 'Modelo',
        tipo: 'select',
        env: 'AGENTE_MODELO',
        padrao: 'claude-opus-5-5',
        opcoes: [
          { valor: 'claude-opus-5-5', rotulo: 'Claude Opus 5.5 (mais capaz)' },
          { valor: 'claude-sonnet-5-5', rotulo: 'Claude Sonnet 5.5 (equilíbrio)' },
          { valor: 'claude-haiku-5-5', rotulo: 'Claude Haiku 5.5 (mais rápido e barato)' },
        ],
      },
      {
        nome: 'esforco',
        rotulo: 'Esforço de raciocínio',
        tipo: 'select',
        env: 'AGENTE_ESFORCO',
        padrao: 'low',
        opcoes: [
          { valor: 'low', rotulo: 'Baixo: respostas rápidas (recomendado para conversa)' },
          { valor: 'medium', rotulo: 'Médio' },
          { valor: 'high', rotulo: 'Alto' },
        ],
      },
      {
        nome: 'instrucoes',
        rotulo: 'Instruções do agente',
        tipo: 'textarea',
        env: 'AGENTE_INSTRUCOES',
        padrao: INSTRUCOES_PADRAO_AGENTE,
        max: 8000,
        ajuda: 'Tom, promoções, regras da casa, o que pode e o que não pode prometer. Cardápio, horário, endereço e taxa de entrega já vão automaticamente.',
      },
      {
        nome: 'limiteAutomatico',
        rotulo: 'Máximo de respostas automáticas por conversa',
        tipo: 'numero',
        env: 'AGENTE_LIMITE',
        padrao: '6',
        padraoRegex: '^([1-9]|[1-4]\\d|50)$',
      },
      {
        nome: 'palavrasHumano',
        rotulo: 'Palavras que passam a conversa para um atendente',
        tipo: 'texto',
        env: 'AGENTE_PALAVRAS_HUMANO',
        padrao: 'reclamação, reembolso, cancelar, cancelamento, atrasado, atraso, procon, gerente, atendente',
        max: 500,
      },
      {
        nome: 'somenteForaDoHorario',
        rotulo: 'Responder sozinho só fora do horário abaixo',
        tipo: 'booleano',
        env: 'AGENTE_SO_FORA_DO_HORARIO',
        padrao: 'false',
        opcoes: [sim, nao],
      },
      { nome: 'horarioInicio', rotulo: 'Início do horário da equipe', tipo: 'texto', env: 'AGENTE_HORARIO_INICIO', padrao: '18:00', padraoRegex: '^([01]\\d|2[0-3]):[0-5]\\d$' },
      { nome: 'horarioFim', rotulo: 'Fim do horário da equipe', tipo: 'texto', env: 'AGENTE_HORARIO_FIM', padrao: '23:30', padraoRegex: '^([01]\\d|2[0-3]):[0-5]\\d$' },
    ],
    passos: [
      'Crie uma chave em platform.claude.com e cole aqui.',
      'Comece em "Sugerir respostas": o botão "Sugerir resposta" aparece na Central de Atendimento e nada sai sem revisão.',
      'Quando confiar no tom, passe para "Responder automaticamente". Quando um atendente responde numa conversa, o agente pausa nela.',
    ],
    docs: 'https://platform.claude.com/docs',
  },
];

const CHAVES = CATALOGO.map((item) => item.chave);

function integracao(chave) {
  return CATALOGO.find((item) => item.chave === chave) || null;
}

module.exports = { CATALOGO, CHAVES, INSTRUCOES_PADRAO_AGENTE, integracao };
