class IntegrationsService {
  constructor(supabaseClient) {
    this.supabase = supabaseClient
  }

  async getEnabledIntegrations() {
    const { data, error } = await this.supabase
      .from('integrations')
      .select('*')
      .eq('enabled', true)
    
    if (error) throw error
    return data
  }

  async saveCredentials(integrationId, credentials) {
    // Criptografar credenciais antes de salvar
    const { data, error } = await this.supabase
      .from('integration_credentials')
      .upsert({
        integration_id: integrationId,
        credentials: JSON.stringify(credentials),
        updated_at: new Date().toISOString()
      })
      
    if (error) throw error
    return data
  }

  async getActivityLogs(integrationId, limit = 100) {
    const { data, error } = await this.supabase
      .from('integration_logs')
      .select('*')
      .eq('integration_id', integrationId)
      .order('created_at', { ascending: false })
      .limit(limit)
    
    if (error) throw error
    return data
  }
}

export default IntegrationsService