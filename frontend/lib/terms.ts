export const CURRENT_TERMS_VERSION = '1.0';
export const CURRENT_TERMS_EFFECTIVE_DATE = '22 de dezembro de 2026';

export interface TermsSection {
  title: string;
  paragraphs?: string[];
  items?: string[];
}

export const TERMS_SECTIONS: TermsSection[] = [
  {
    title: 'Sobre o TributAI e a natureza da inteligência artificial',
    paragraphs: [
      'O TributAI é uma ferramenta de apoio baseada em inteligência artificial local (modelo de linguagem executado na própria infraestrutura da organização), destinada a oferecer orientações e explicações sobre tributação e sistemas de gestão.',
      'As respostas são geradas automaticamente por um modelo de inteligência artificial. O sistema não presta consultoria contábil, jurídica ou tributária e não substitui o acompanhamento de profissional habilitado, a legislação oficial ou os sistemas oficiais da Receita Federal e dos demais órgãos.',
    ],
  },
  {
    title: 'Limitação de responsabilidade',
    paragraphs: [
      'A inteligência artificial pode produzir respostas incorretas, incompletas, desatualizadas, imprecisas ou sem sentido, inclusive quando parecem confiantes. Isso é uma característica conhecida dessas tecnologias.',
      'O usuário é o único responsável por avaliar e confirmar as informações antes de utilizá-las. Não nos responsabilizamos por decisões tomadas com base nas respostas, por eventuais erros, perdas, danos diretos ou indiretos, prejuízos fiscais, multas ou pela exatidão dos dados inseridos no sistema.',
      'O TributAI deve ser usado somente como auxílio e fonte de explicações. Consulte sempre a legislação vigente, fontes oficiais e um profissional habilitado antes de tomar decisões.',
    ],
  },
  {
    title: 'Responsabilidade pelas informações inseridas',
    paragraphs: [
      'A pessoa que utiliza o sistema é integralmente responsável pelas informações que adiciona: perguntas enviadas ao chat, documentos, títulos, fontes e conteúdos cadastrados na base de conhecimento.',
      'Você declara que possui autorização e base legal para inserir tais informações e se compromete a mantê-las verdadeiras, atualizadas e adequadas à finalidade do sistema.',
    ],
  },
  {
    title: 'Dados pessoais e dados sensíveis: o que não inserir',
    paragraphs: [
      'Não insira no chat nem na base de conhecimento dados pessoais desnecessários, especialmente dados sensíveis ou de terceiros, como:',
    ],
    items: [
      'CPF, RG, CNH, título de eleitor ou outros documentos de identificação de pessoas;',
      'endereços, telefones, e-mails ou dados financeiros de clientes, funcionários ou terceiros;',
      'dados de saúde, biométricos, genéticos, religiosos, políticos, sindicais ou de vida sexual;',
      'senhas, chaves de acesso, tokens, dados bancários ou cartões;',
      'informações protegidas por sigilo profissional, comercial ou fiscal sem autorização.',
    ],
  },
  {
    title: 'Aprendizado e uso do conteúdo pela IA',
    paragraphs: [
      'Ao utilizar o chat ou cadastrar documentos, o conteúdo informado pode ser armazenado e utilizado pelo sistema para buscar respostas, melhorar o aprendizado sobre os conteúdos e aperfeiçoar o funcionamento do assistente.',
      'Por isso, a pessoa que insere informações deve estar ciente de que elas podem ser processadas pela IA. Não insira dados pessoais, sigilosos ou estratégicos se não houver autorização e necessidade para isso.',
    ],
  },
  {
    title: 'Senhas, acesso e segurança da conta',
    paragraphs: [
      'Cada usuário é responsável por sua senha e por manter o sigilo de suas credenciais. Não compartilhe sua senha e não permita que outra pessoa use sua conta.',
      'Comunique imediatamente o administrador do sistema em caso de suspeita de acesso indevido. O administrador pode redefinir senhas, desativar contas e encerrar sessões por motivos de segurança.',
      'O sistema registra sessões, endereço IP, navegador e tentativas de acesso para fins de segurança e auditoria. Após várias tentativas inválidas, a conta pode ser bloqueada temporariamente.',
    ],
  },
  {
    title: 'Privacidade e proteção de dados (LGPD)',
    paragraphs: [
      'O tratamento de dados pessoais observa a Lei nº 13.709/2018 (Lei Geral de Proteção de Dados Pessoais - LGPD). Os dados de cadastro (como telefone e senha protegida por criptografia), registros de acesso e conteúdos inseridos são armazenados em infraestrutura controlada pela organização.',
      'Os dados são tratados para as finalidades de autenticação, funcionamento do assistente, segurança da informação, registro de aceite dos termos, auditoria e cumprimento de obrigações legais ou regulatórias, com base nas hipóteses legais aplicáveis, como execução de contrato, legítimo interesse e consentimento quando cabível.',
      'O sistema funciona localmente, sem envio intencional dos dados para APIs comerciais de terceiros. A organização mantém controles de acesso, backups e registros de auditoria pelo tempo necessário às finalidades e às obrigações legais aplicáveis.',
      'Para informações sobre o tratamento de dados pessoais e para exercer os seus direitos, entre em contato com o administrador do sistema ou com o encarregado de proteção de dados (DPO) indicado pela organização.',
    ],
  },
  {
    title: 'Direitos do titular dos dados',
    paragraphs: [
      'Nos termos da LGPD, o titular pode solicitar, conforme aplicável:',
    ],
    items: [
      'confirmação da existência de tratamento e acesso aos dados;',
      'correção de dados incompletos, inexatos ou desatualizados;',
      'anonimização, bloqueio ou eliminação de dados desnecessários, excessivos ou tratados em desconformidade;',
      'portabilidade, informações sobre compartilhamento e sobre as consequências do não fornecimento do consentimento;',
      'revogação do consentimento, quando o tratamento se basear nessa hipótese.',
    ],
  },
  {
    title: 'Registro de aceite, logs e auditoria',
    paragraphs: [
      'Ao aceitar estes termos, o sistema registra a versão aceita, a data e a hora do aceite, o endereço IP e o navegador utilizado, como evidência de consentimento e para fins de segurança e auditoria.',
      'O uso de versões futuras dos termos pode exigir um novo aceite. Se houver alteração relevante, os usuários serão informados e deverão aceitar a nova versão para continuar utilizando o sistema.',
    ],
  },
  {
    title: 'Uso permitido e usos proibidos',
    paragraphs: [
      'É permitido usar o TributAI apenas para finalidades lícitas e relacionadas às atividades da organização. É proibido usar o sistema para:',
    ],
    items: [
      'praticar atos ilícitos, discriminatórios, fraudulentos ou que violem direitos de terceiros;',
      'inserir conteúdo ilegal, ofensivo ou protegido por sigilo sem autorização;',
      'tentar burlar controles de segurança, acessar contas de terceiros ou comprometer o funcionamento do sistema;',
      'sobrecarregar a infraestrutura ou automatizar consultas de forma abusiva.',
    ],
  },
  {
    title: 'Disponibilidade e atualizações',
    paragraphs: [
      'O sistema pode passar por manutenções, atualizações e indisponibilidades temporárias. Os modelos de IA e a base de conhecimento podem ser atualizados a qualquer momento.',
      'Estes termos podem ser atualizados para refletir mudanças legais, técnicas ou operacionais. A versão vigente e a data de vigência são sempre exibidas nesta página.',
    ],
  },
  {
    title: 'Declaração de aceite',
    paragraphs: [
      'Ao marcar a opção de aceite e continuar, você declara que leu, compreendeu e concorda com estes Termos de Uso e Privacidade, que está ciente de que o TributAI é uma IA de apoio que pode cometer erros, que não substitui profissional habilitado e que as informações inseridas e as senhas de acesso são de sua responsabilidade.',
    ],
  },
];

export function hasAcceptedCurrentTerms(user: { termsAcceptedVersion?: string | null }): boolean {
  return user.termsAcceptedVersion === CURRENT_TERMS_VERSION;
}
