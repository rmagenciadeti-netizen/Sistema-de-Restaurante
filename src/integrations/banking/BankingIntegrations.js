class BankingIntegrations {
  constructor(integrationsService) {
    this.integrationsService = integrationsService
    this.supportedBanks = [
      'Sicredi',
      'Sicoob',
      'Itaú',
      'Bradesco',
      'Banco do Brasil',
      'Inter',
      'Nubank',
      'PicPay'
    ]
  }

  async getBankList() {
    return this.supportedBanks
  }

  async setupBankIntegration(bankName, credentials) {
    if (!this.supportedBanks.includes(bankName)) {
      throw new Error(`Banco não suportado: ${bankName}`)
    }

    // Salvar credenciais no serviço principal
    return await this.integrationsService.saveCredentials(
      `bank_${bankName.toLowerCase()}`, 
      credentials
    )
  }
}

export default BankingIntegrations