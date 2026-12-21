class MarketplaceIntegrations {
  constructor(integrationsService) {
    this.integrationsService = integrationsService
    this.supportedMarketplaces = [
      'iFood',
      'Rappi',
      'Delivery Much',
      'Primavera Entregas',
      'Help Entregas'
    ]
  }

  async getMarketplaceList() {
    return this.supportedMarketplaces
  }

  async setupMarketplaceIntegration(marketplaceName, credentials) {
    if (!this.supportedMarketplaces.includes(marketplaceName)) {
      throw new Error(`Marketplace não suportado: ${marketplaceName}`)
    }

    // Salvar credenciais no serviço principal
    return await this.integrationsService.saveCredentials(
      `marketplace_${marketplaceName.toLowerCase()}`, 
      credentials
    )
  }
}

export default MarketplaceIntegrations