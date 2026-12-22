import { emailProviders, fiscalProviders, marketplaceProviders, paymentProviders } from './lib/providers';
import { FocusNfeProvider } from './lib/fiscal-focus';
import { SefazProvider } from './lib/fiscal-sefaz';
import { smtpEmailProviderFromEnv } from './lib/smtp-email';
import { tefAdapters } from './lib/tef/adapter';
import { createMockAdapter } from './lib/tef/mock-adapter';
import { RmConnectProvider } from './lib/marketplace-rm-connect';
import { IfoodProvider } from './lib/marketplace-ifood';
import { KeetaProvider } from './lib/marketplace-keeta';
import { RappiProvider } from './lib/marketplace-rappi';
import { createCieloProviderFromEnv } from './lib/providers-cielo';


// Payment providers require a deployment-specific certified adapter. Focus NFe is always available; each company enables it with its own token.
export function registerProviders() {
  const emailProvider = smtpEmailProviderFromEnv();
  if (emailProvider) emailProviders.register(emailProvider);
  if (process.env.FISCAL_FOCUSNFE_DISABLED !== 'true') fiscalProviders.register(new FocusNfeProvider());
  // Direct SEFAZ connector: signs with the company's A1 certificate and talks to the official web services (mutual TLS).
  fiscalProviders.register(new SefazProvider());
  // No real TEF provider ships with the code (each needs its SDK/API, credentials, contract and homologation). The simulator is only for development and never runs in production.
  if (process.env.TEF_ENABLE_SIMULATOR === 'true' && process.env.NODE_ENV !== 'production') tefAdapters.register(createMockAdapter());
  // Cielo E-commerce (official API 3.0, PIX/Cielo2): only registered when the deployment provides MerchantId/MerchantKey.
  // Without credentials POST /payments/charges keeps answering 501 — nothing is faked.
  const cielo = createCieloProviderFromEnv();
  if (cielo) paymentProviders.register(cielo);

  // Marketplaces. RmConnect uses RM_CONNECT_* env configuration; iFood is the official Merchant API adapter
  // (developer.ifood.com.br): it only calls iFood after the company registers its own app credentials
  // (PUT /integrations/marketplace/ifood/credentials, sealed at rest) — without them it sends nothing.
  // Keeta is the official Open Delivery adapter (api-docs.mykeeta.com, spec v1.0.7 archived in
  // docs/RM-INTEGRACOES/vendor): same credential-sealing rule, polling + webhook + order actions per the spec.
  // Rappi is the official Restaurants Public API adapter (dev-portal.rappi.com/pt) with the x-authorization token,
  // the take/reject/ready actions and the signed NEW_ORDER/CANCEL webhooks.
  marketplaceProviders.register(new RmConnectProvider());
  marketplaceProviders.register(new IfoodProvider());
  marketplaceProviders.register(new KeetaProvider());
  marketplaceProviders.register(new RappiProvider());

}
