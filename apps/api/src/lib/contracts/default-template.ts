import type { TemplateClauses, TemplateSettings } from './types';

export const DEFAULT_TEMPLATE_KEY = 'rm-restaurant-saas';
export const DEFAULT_TEMPLATE_NAME = 'Contrato de licenciamento SaaS — RM Restaurant';

// RM Agência de TI's legal data is NOT guessed here: the administrator fills it in (CNPJ, address, representative, e-mail, foro) before the first contract can be sent.
export const DEFAULT_SETTINGS: TemplateSettings = {
  provider: { name: 'RM Agência de TI', legalName: 'RM Agência de TI', cnpj: '', address: '', city: '', state: '', representativeName: '', representativeRole: 'Representante legal', email: '', phone: '' },
  forumCity: '',
  signatureValidityDays: 15, otpValidityMinutes: 10, noticeDays: 30, dataAvailabilityDays: 30,
  lateFeePercent: 2, lateInterestMonthlyPercent: 1,
  implantationIncluded: [
    'Criação e configuração inicial do ambiente do CLIENTE no RM Restaurant;',
    'Cadastro da empresa, das unidades e dos usuários iniciais;',
    'Ativação e parametrização dos módulos contratados;',
    'Orientação inicial de uso, por meio remoto, para a equipe do CLIENTE.',
  ],
  implantationExtra: [
    'Migração de dados de outros sistemas;',
    'Treinamentos adicionais, presenciais ou remotos;',
    'Customizações, integrações específicas e desenvolvimentos sob demanda;',
    'Visitas técnicas e instalação de equipamentos.',
  ],
  addendum: { activationRule: 'IMMEDIATE', autoSend: false },
  notifyEmail: '',
};

// Tokens like [[MODULES_TABLE]] are replaced by blocks computed from the license; {{path}} placeholders by data (see document.ts).
export const DEFAULT_CLAUSES: TemplateClauses = {
  contract: [
    { id: 'objeto', title: 'CLÁUSULA 1 — DO OBJETO', paragraphs: [
      '1.1. O presente contrato tem por objeto o licenciamento de uso do software RM Restaurant, na modalidade SaaS (Software as a Service), mediante acesso remoto pela internet, de acordo com as condições comerciais e as licenças contratadas, descritas neste instrumento.',
      '1.2. O licenciamento é não exclusivo, intransferível e temporário, e não representa venda, cessão ou transferência de propriedade intelectual, de código-fonte ou de qualquer outro direito sobre o software, além do direito de uso aqui contratado.',
    ] },
    { id: 'licencas', title: 'CLÁUSULA 2 — DAS LICENÇAS E DOS MÓDULOS', paragraphs: [
      '2.1. O CLIENTE está autorizado a utilizar somente os módulos incluídos na licença contratada e devidamente habilitados, conforme a tabela abaixo.',
      '[[MODULES_TABLE]]',
      '2.2. É proibido ao CLIENTE acessar, desbloquear, explorar ou utilizar módulos restritos, não contratados ou não habilitados, sem autorização formal da RM AGÊNCIA DE TI.',
      '2.3. A disponibilização de um novo módulo pela RM AGÊNCIA DE TI não significa contratação automática. A inclusão de módulos dependerá de aditivo contratual ou de aceite formal do CLIENTE, nas condições comerciais ali previstas.',
      '[[LIMITS]]',
    ] },
    { id: 'valores', title: 'CLÁUSULA 3 — DOS VALORES E DOS PAGAMENTOS', paragraphs: [
      '3.1. Pela implantação e pela licença de uso, o CLIENTE pagará à RM AGÊNCIA DE TI os valores abaixo, que correspondem à negociação registrada no cadastro comercial do CLIENTE.',
      '[[SETUP_TABLE]]',
      '[[RECURRING_TABLE]]',
      '3.2. A cobrança poderá ser mensal, trimestral, semestral ou anual, conforme a periodicidade indicada acima, e será realizada na forma de pagamento e no dia de vencimento informados.',
      '[[LATE_PAYMENT]]',
    ] },
    { id: 'implantacao', title: 'CLÁUSULA 4 — DA IMPLANTAÇÃO', paragraphs: [
      '4.1. A implantação compreende a configuração inicial do ambiente do CLIENTE no software. Estão incluídos os seguintes serviços:',
      '[[IMPLANTATION_INCLUDED]]',
      '4.2. Os serviços adicionais abaixo não estão incluídos no valor da implantação e dependem de proposta prévia e de aceite do CLIENTE:',
      '[[IMPLANTATION_EXTRA]]',
      '4.3. A implantação depende do fornecimento, pelo CLIENTE, das informações e dos acessos necessários; a demora no fornecimento poderá postergar os prazos.',
    ] },
    { id: 'obrigacoes-rm', title: 'CLÁUSULA 5 — DAS OBRIGAÇÕES DA RM AGÊNCIA DE TI', paragraphs: ['5.1. Compete à RM AGÊNCIA DE TI:'], items: [
      'disponibilizar o software conforme a licença contratada;',
      'manter a infraestrutura necessária ao funcionamento do software, conforme as condições contratadas;',
      'disponibilizar suporte técnico conforme o plano contratado;',
      'proteger os dados armazenados, adotando medidas técnicas e administrativas de segurança;',
      'manter controles de acesso adequados ao ambiente do CLIENTE;',
      'comunicar, com antecedência razoável, as manutenções programadas relevantes.',
    ] },
    { id: 'obrigacoes-cliente', title: 'CLÁUSULA 6 — DAS OBRIGAÇÕES DO CLIENTE', paragraphs: ['6.1. Compete ao CLIENTE:'], items: [
      'utilizar o software de acordo com a licença contratada e com a legislação aplicável;',
      'manter suas credenciais de acesso protegidas, respondendo pelo uso que delas for feito;',
      'não compartilhar acessos indevidamente com terceiros;',
      'não copiar, revender, sublicenciar ou disponibilizar o sistema a terceiros;',
      'não acessar módulos não contratados;',
      'manter seus dados cadastrais e de contato atualizados;',
      'efetuar os pagamentos nos respectivos vencimentos.',
    ] },
    { id: 'vigencia', title: 'CLÁUSULA 7 — DA VIGÊNCIA', paragraphs: ['[[VALIDITY_BLOCK]]'] },
    { id: 'cancelamento', title: 'CLÁUSULA 8 — DO CANCELAMENTO', paragraphs: [
      '8.1. Qualquer das partes poderá solicitar o cancelamento deste contrato mediante aviso prévio por escrito de {{settings.noticeDays}} dias, observadas as condições legais e contratuais aplicáveis, inclusive as da cláusula 9.',
      '8.2. Durante o aviso prévio, o software permanece disponível e as cobranças continuam a ser devidas normalmente.',
      '8.3. Encerrado o contrato, o acesso ao software será desativado. Os dados do CLIENTE ficarão disponíveis para exportação por {{settings.dataAvailabilityDays}} dias, contados do encerramento; depois disso poderão ser eliminados, ressalvadas as hipóteses de guarda obrigatória prevista em lei.',
      '8.4. O cancelamento não exime o CLIENTE do pagamento dos valores vencidos até a data de encerramento.',
    ] },
    { id: 'fidelidade', title: 'CLÁUSULA 9 — DA FIDELIDADE E DA MULTA', paragraphs: [
      '9.1. O presente contrato possui período de fidelidade de {{loyalty.months}} meses, de {{loyalty.start}} a {{loyalty.end}}.',
      '9.2. O cancelamento por iniciativa do CLIENTE durante o período de fidelidade ensejará multa calculada pela seguinte fórmula: Multa = parcelas restantes × mensalidade contratada × {{loyalty.percent}}%.',
      '9.3. Consideram-se parcelas restantes as mensalidades com vencimento posterior à data em que o cancelamento produzir efeitos e até o término do período de fidelidade. A mensalidade contratada é de {{loyalty.monthly}}. {{loyalty.example}}',
      '9.4. A multa é proporcional ao saldo remanescente da fidelidade, diminuindo a cada parcela cumprida, não pode exceder a obrigação principal (Código Civil, art. 412) e poderá ser reduzida equitativamente nas hipóteses do art. 413 do Código Civil. Esta cláusula somente produz efeitos na medida em que for juridicamente válida, observadas a proporcionalidade e a natureza da relação contratual.',
      '9.5. Não será devida a multa quando o cancelamento decorrer de descumprimento contratual da RM AGÊNCIA DE TI ou de evento que impeça o uso regular do software por culpa exclusiva dela.',
    ], paragraphsNoLoyalty: [
      '9.1. O presente contrato não possui período de fidelidade. O CLIENTE poderá solicitar o cancelamento a qualquer tempo, observado o aviso prévio da cláusula 8, sem multa por quebra de fidelidade.',
    ] },
    { id: 'lgpd', title: 'CLÁUSULA 10 — DA LGPD E DA PROTEÇÃO DE DADOS', paragraphs: [
      '10.1. As partes comprometem-se a observar a Lei nº 13.709/2018 (LGPD) no tratamento de dados pessoais relacionados a este contrato.',
      '10.2. Em relação aos dados pessoais de clientes, funcionários e fornecedores do CLIENTE inseridos no software, o CLIENTE atua como controlador e a RM AGÊNCIA DE TI como operadora, tratando esses dados somente para prestar o serviço contratado e conforme as instruções documentadas do CLIENTE.',
      '10.3. A RM AGÊNCIA DE TI adotará medidas técnicas e administrativas aptas a proteger os dados contra acessos não autorizados e situações acidentais ou ilícitas de destruição, perda, alteração, comunicação ou difusão, incluindo controle de acesso, criptografia de informações sensíveis, registros de auditoria e isolamento dos dados de cada cliente.',
      '10.4. As partes manterão confidencialidade sobre as informações a que tiverem acesso em razão deste contrato, durante a vigência e após o seu término.',
      '10.5. O CLIENTE é responsável pela licitude da coleta e pela base legal dos dados que inserir no software, bem como por conceder acesso apenas a pessoas autorizadas.',
      '10.6. A RM AGÊNCIA DE TI comunicará ao CLIENTE, em prazo razoável, a ocorrência de incidente de segurança que possa acarretar risco ou dano relevante aos titulares, e cooperará no atendimento a titulares de dados e a autoridades.',
      '10.7. A RM AGÊNCIA DE TI poderá utilizar provedores de infraestrutura e de serviços (hospedagem, banco de dados, e-mail e mensageria) como suboperadores, mantidas as obrigações de proteção aqui previstas.',
      '10.8. Os dados pessoais dos representantes do CLIENTE (nome, CPF, e-mail, telefone e evidências da assinatura eletrônica, como endereço IP e data e hora) são tratados pela RM AGÊNCIA DE TI, como controladora, para a formalização, a execução e a guarda deste contrato e para o cumprimento de obrigações legais e regulatórias.',
    ] },
    { id: 'propriedade', title: 'CLÁUSULA 11 — DA PROPRIEDADE INTELECTUAL', paragraphs: [
      '11.1. O software, o código-fonte, a arquitetura, as interfaces, as marcas, a documentação e as tecnologias relacionadas pertencem exclusivamente aos respectivos titulares e são protegidos pela legislação de propriedade intelectual.',
      '11.2. O CLIENTE recebe somente o direito de uso contratado, sendo vedado copiar, modificar, descompilar, realizar engenharia reversa, sublicenciar, ceder ou comercializar o software.',
      '11.3. Os dados inseridos pelo CLIENTE no software permanecem de sua propriedade.',
    ] },
    { id: 'gerais', title: 'CLÁUSULA 12 — DAS DISPOSIÇÕES GERAIS', paragraphs: [
      '12.1. Comunicações: as comunicações entre as partes serão feitas por e-mail, para {{provider.email}} (RM AGÊNCIA DE TI) e {{legalRep.email}} (CLIENTE), e, para assuntos financeiros, {{finance.email}}, considerando-se recebidas na data do envio, salvo comprovação de falha. Cada parte deve manter seus dados de contato atualizados.',
      '12.2. Alterações contratuais: este contrato somente poderá ser alterado por aditivo escrito, inclusive eletrônico, assinado pelas partes. A liberação de novos módulos e a alteração de valores serão formalizadas por aditivo, que preserva o contrato original e os documentos anteriores.',
      '12.3. Validade eletrônica: as partes concordam em assinar este instrumento eletronicamente, por meio da plataforma RM Restaurant, e reconhecem a assinatura eletrônica, com a identificação dos signatários, a data, a hora, o endereço IP e as demais evidências de validação ali registradas, como válida, eficaz e suficiente para comprovar a autoria e a integridade do documento, nos termos do art. 10, § 2º, da Medida Provisória nº 2.200-2/2001 e da Lei nº 14.063/2020.',
      '12.4. A tolerância de uma parte quanto ao descumprimento de qualquer cláusula não implica novação ou renúncia. Se alguma disposição for considerada inválida, as demais permanecem em vigor. Nenhuma das partes poderá ceder este contrato sem o consentimento da outra.',
      '12.5. Fica eleito o foro da comarca de {{settings.forumCity}}, com renúncia a qualquer outro, por mais privilegiado que seja, para dirimir questões decorrentes deste contrato.',
    ] },
  ],
  addendum: [
    { id: 'objeto', title: 'CLÁUSULA 1 — DO OBJETO DO ADITIVO', paragraphs: [
      '1.1. O presente aditivo altera o CONTRATO Nº {{parent.number}} (versão original assinada em {{parent.signedAt}}), celebrado entre as partes, para incluir na licença do CLIENTE, a partir de {{addendum.date}}, os módulos abaixo.',
      '[[ADDED_MODULES]]',
    ] },
    { id: 'valores', title: 'CLÁUSULA 2 — DOS VALORES', paragraphs: [
      '2.1. Em razão da inclusão dos módulos, a mensalidade contratada passa a ser a seguinte:',
      '[[ADDENDUM_VALUES]]',
      '2.2. Permanecem inalterados a periodicidade, o dia de vencimento, a forma de pagamento e as demais condições comerciais do contrato original, salvo o que consta desta cláusula.',
    ] },
    { id: 'modulos', title: 'CLÁUSULA 3 — DOS MÓDULOS CONTRATADOS APÓS O ADITIVO', paragraphs: [
      '3.1. Após este aditivo, a licença do CLIENTE passa a compreender os módulos abaixo, e o CLIENTE somente está autorizado a utilizar os módulos contratados e habilitados.',
      '[[MODULES_TABLE]]',
    ] },
    { id: 'ratificacao', title: 'CLÁUSULA 4 — DA RATIFICAÇÃO', paragraphs: [
      '4.1. Ficam ratificadas todas as demais cláusulas e condições do contrato original, que permanece íntegro, bem como os documentos anteriores, que ficam arquivados e preservados.',
      '4.2. As partes assinam este aditivo eletronicamente, nos termos da cláusula 12.3 do contrato original, art. 10, § 2º, da Medida Provisória nº 2.200-2/2001 e da Lei nº 14.063/2020.',
    ] },
  ],
};
