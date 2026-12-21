import { emailProviders, fiscalProviders, marketplaceProviders } from './lib/providers';
import { FocusNfeProvider } from './lib/fiscal-focus';
import { SefazProvider } from './lib/fiscal-sefaz';
import { smtpEmailProviderFromEnv } from './lib/smtp-email';
import { tefAdapters } from './lib/tef/adapter';
import { createMockAdapter } from './lib/tef/mock-adapter';
import { RmConnectProvider } from './lib/marketplace-rm-connect';
import { IfoodProvider } from './lib/marketplace-ifood';


// Payment providers require a deployment-specific certified adapter. Focus NFe is always available; each company enables it with its own token.
export function registerProviders() {
  const emailProvider = smtpEmailProviderFromEnv();
  if (emailProvider) emailProviders.register(emailProvider);
  if (process.env.FISCAL_FOCUSNFE_DISABLED !== 'true') fiscalProviders.register(new FocusNfeProvider());
  // Direct SEFAZ connector: signs with the company's A1 certificate and talks to the official web services (mutual TLS).
  fiscalProviders.register(new SefazProvider());
  // No real TEF provider ships with the code (each needs its SDK/API, credentials, contract and homologation). The simulator is only for development and never runs in production.
  if (process.env.TEF_ENABLE_SIMULATOR === 'true' && process.env.NODE_ENV !== 'production') tefAdapters.register(createMockAdapter());

  // Marketplaces. RmConnect uses RM_CONNECT_* env configuration; iFood is the official Merchant API adapter
  // (developer.ifood.com.br): it only calls iFood after the company registers its own app credentials
  // (PUT /integrations/marketplace/ifood/credentials, sealed at rest) — without them it sends nothing.
  marketplaceProviders.register(new RmConnectProvider());
  marketplaceProviders.register(new IfoodProvider());

}
