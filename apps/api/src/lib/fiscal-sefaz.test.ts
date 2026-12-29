import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { ENDPOINTS, SefazProvider, type SoapTransport } from './fiscal-sefaz';
import { mod11 } from './nfe-builder';
import { FiscalTransportError, type FiscalContext, type FiscalOrder } from './providers';
import { block, verifyXmlSignature, value } from './xml-signature';

const pfxBase64 = readFileSync(join(__dirname, '..', 'routes', 'fixtures', 'test-a1.pfx.b64'), 'utf8').trim();
const issuer: FiscalContext['issuer'] = { legalName: 'RM Teste LTDA', tradeName: 'RM', cnpj: '12345678000195', stateRegistration: '131234567', municipalRegistration: '', cnae: '', taxRegime: 'SIMPLES_NACIONAL', street: 'Av. Getúlio Vargas', number: '100', complement: '', district: 'Centro', city: 'Cuiabá', cityIbge: '5103403', uf: 'MT', cep: '78005000', country: 'Brasil', countryCode: '1058', phone: '6533334444', contributorIndicator: '9' };
const context = (overrides: Partial<FiscalContext> = {}) => ({ environment: 'HOMOLOGATION', issuer, crt: 1, token: null, csc: { id: '000001', token: 'CSC-TESTE-123' }, certificate: { pfxBase64, password: 'teste123' }, contingency: false, ...overrides }) as unknown as FiscalContext;
const order = (kind: 'NFE' | 'NFCE'): FiscalOrder => ({
  orderId: 'order-1', ref: `doc-${kind}`, code: 'P1', total: '33.50', issuedAt: new Date('2026-11-17T15:00:00Z'), series: '1', number: '42', discount: '1.50',
  otherExpenses: kind === 'NFCE' ? '3.00' : undefined, freight: kind === 'NFE' ? '5.00' : undefined, nature: 'Venda de mercadoria', finality: '1',
  customer: kind === 'NFE' ? { name: 'Cliente Teste', document: '11144477735', contributorIndicator: '9', address: { street: 'Rua A', number: '1', district: 'Centro', city: 'Cuiabá', cityIbge: '5103403', uf: 'MT', cep: '78005000' } } : { name: null, document: null },
  payments: [{ method: 'PIX', amount: kind === 'NFE' ? '36.50' : '50.00' }],
  items: [
    { name: 'Marmita & cia', quantity: 1, unitPrice: '20.00', total: '20.00', code: 'M1', unit: 'UN', gtin: null, tax: { ncm: '21069090', cest: null, origin: 0, cfop: '5102', icmsCst: '102', icmsRate: null, icmsReduction: null, pisCst: '49', pisRate: null, cofinsCst: '49', cofinsRate: null } },
    { name: 'Suco', quantity: 1.5, unitPrice: '8.00', total: '12.00', code: 'S1', unit: 'L', gtin: '7891234567895', tax: { ncm: '20098990', cest: null, origin: 0, cfop: '5405', icmsCst: '500', icmsRate: null, icmsReduction: null, pisCst: '04', pisRate: null, cofinsCst: '04', cofinsRate: null } },
  ],
});
// Official XSDs (PL_010) are validated when NFE_XSD_DIR points to them and xmllint is installed.
const xsdDir = process.env.NFE_XSD_DIR;
function validate(xml: string, schema: string) {
  if (!xsdDir || !existsSync(join(xsdDir, schema))) return;
  const file = join(mkdtempSync(join(tmpdir(), 'nfe-')), 'doc.xml'); writeFileSync(file, xml);
  try { execFileSync('xmllint', ['--noout', '--schema', join(xsdDir, schema), file], { stdio: 'pipe' }); }
  catch (error) { assert.fail(`XSD ${schema}: ${String((error as { stderr?: Buffer }).stderr ?? error)}`); }
}
const inner = (envelope: string) => envelope.slice(envelope.indexOf('>', envelope.indexOf('<nfeDadosMsg')) + 1, envelope.indexOf('</nfeDadosMsg>'));
const soap = (body: string) => `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg>${body}</nfeResultMsg></soap:Body></soap:Envelope>`;

test('access key check digit (mod 11) matches an authorized key', () => {
  // Example from the Manual de Orientação do Contribuinte (MOC), cDV = 5.
  const key = '52060433009911002506550120000007800267301615';
  assert.equal(String(mod11(key.slice(0, 43))), key[43]);
});

test('NFC-e is built, signed, gets QR Code v3 (homologação) and is authorized with nfeProc', async () => {
  const sent: { url: string; action: string; body: string }[] = [];
  const transport: SoapTransport = async (url, action, envelope, tls) => {
    assert.ok(tls.pfx.length > 0 && tls.passphrase === 'teste123', 'mutual TLS uses the A1 certificate');
    sent.push({ url, action, body: inner(envelope) });
    const key = /Id="NFe(\d{44})"/.exec(envelope)![1];
    return soap(`<retEnviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>2</tpAmb><cStat>104</cStat><xMotivo>Lote processado</xMotivo><protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>MT</verAplic><chNFe>${key}</chNFe><dhRecbto>2026-11-17T11:00:01-04:00</dhRecbto><nProt>151260000000001</nProt><digVal>abc=</digVal><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></retEnviNFe>`);
  };
  const result = await new SefazProvider(transport).emit(order('NFCE'), 'NFCE', context());
  assert.equal(result.status, 'AUTHORIZED'); assert.equal(result.protocol, '151260000000001'); assert.equal(result.accessKey!.length, 44);
  assert.equal(sent[0].url, 'https://homologacao.sefaz.mt.gov.br/nfcews/services/NfeAutorizacao4');
  assert.equal(sent[0].action, 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4/nfeAutorizacaoLote');
  const nfe = /<NFe [\s\S]*<\/NFe>/.exec(sent[0].body)![0];
  assert.ok(verifyXmlSignature(nfe, 'infNFe'), 'signature verifies');
  assert.equal(value(nfe, 'xProd'), 'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL');
  assert.equal(value(nfe, 'vNF'), '33.50'); assert.equal(value(nfe, 'vTroco'), '16.50'); assert.equal(value(nfe, 'dhEmi'), '2026-11-17T11:00:00-04:00');
  assert.equal(value(nfe, 'qrCode'), `http://homologacao.sefaz.mt.gov.br/nfce/consultanfce?p=${result.accessKey}|3|2`);
  validate(sent[0].body, 'enviNFe_v4.00.xsd');
  assert.ok(result.xml!.startsWith('<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe'));
  validate(result.xml!, 'procNFe_v4.00.xsd');
});

test('NF-e (production, QR-less) keeps freight, recipient and validates; QR v2 hash uses the CSC', async () => {
  const provider = new SefazProvider(async () => { throw new Error('não usado'); });
  const nfe = provider.signDocument(order('NFE'), 'NFE', context());
  assert.ok(verifyXmlSignature(nfe.xml, 'infNFe')); validate(nfe.xml, 'nfe_v4.00.xsd');
  assert.equal(value(nfe.xml, 'xNome'), 'RM Teste LTDA'); assert.equal(value(block(nfe.xml, 'ICMSTot'), 'vFrete'), '5.00'); assert.equal(value(nfe.xml, 'mod'), '55');
  const nfce = provider.signDocument(order('NFCE'), 'NFCE', context({ environment: 'PRODUCTION' }));
  const seq = `${nfce.key}|2|1|1`;
  assert.equal(value(nfce.xml, 'qrCode'), `http://www.sefaz.mt.gov.br/nfce/consultanfce?p=${seq}|${createHash('sha1').update(seq + 'CSC-TESTE-123').digest('hex').toUpperCase()}`);
  validate(nfce.xml, 'nfe_v4.00.xsd');
});

test('lost answer keeps the key/XML for consultation; contingency NFC-e is signed off-line with tpEmis 9', async () => {
  const provider = new SefazProvider(async () => { throw new Error('socket hang up'); });
  await assert.rejects(provider.emit(order('NFCE'), 'NFCE', context()), (error: unknown) => error instanceof FiscalTransportError && error.accessKey!.length === 44 && error.xml!.includes('<Signature'));
  const offline = await provider.emit(order('NFCE'), 'NFCE', context({ contingency: true }));
  assert.equal(offline.status, 'PROCESSING'); assert.equal(offline.contingency, true); assert.equal(offline.accessKey![34], '9');
  assert.match(value(offline.xml!, 'qrCode')!, /\|3\|2\|17\|33\.50\|3\|\|[A-Za-z0-9+/=]+$/);
  validate(offline.xml!, 'nfe_v4.00.xsd');
});

test('consultation, cancellation, CC-e and inutilization speak the official layouts', async () => {
  const bodies: string[] = []; let reply = '';
  const provider = new SefazProvider(async (_url, _action, envelope) => { bodies.push(inner(envelope)); return soap(reply); });
  const key = '51261112345678000195550010000000421123456780';
  reply = '<retConsSitNFe versao="4.00"><cStat>217</cStat><xMotivo>Rejeicao: NF-e nao consta na base de dados da SEFAZ</xMotivo></retConsSitNFe>';
  assert.equal((await provider.consult({ ref: 'r', kind: 'NFE', number: '42', series: '1', accessKey: key }, context())).status, 'NOT_FOUND');
  validate(bodies.at(-1)!, 'consSitNFe_v4.00.xsd');
  reply = '<retEnvEvento versao="1.00"><cStat>128</cStat><retEvento versao="1.00"><infEvento><cStat>135</cStat><xMotivo>Evento registrado</xMotivo><nProt>151260000000099</nProt></infEvento></retEvento></retEnvEvento>';
  const cancelled = await provider.cancel({ number: '42', accessKey: key, protocol: '151260000000001' }, 'Venda desfeita pelo cliente', context());
  assert.equal(cancelled.cancelled, true); assert.equal(cancelled.protocol, '151260000000099');
  validate(bodies.at(-1)!, 'envEventoCancNFe_v1.00.xsd'); assert.ok(verifyXmlSignature(bodies.at(-1)!, 'infEvento'));
  assert.equal((await provider.correct({ ref: 'r', kind: 'NFE', number: '42', series: '1', accessKey: key }, 'Corrige o endereço do destinatário', 2, context())).status, 'REGISTERED');
  validate(bodies.at(-1)!, 'envCCe_v1.00.xsd');
  reply = '<retInutNFe versao="4.00"><infInut><cStat>102</cStat><xMotivo>Inutilizacao de numero homologado</xMotivo><nProt>151260000000123</nProt></infInut></retInutNFe>';
  const inut = await provider.inutilize({ kind: 'NFCE', series: '1', numberFrom: 50, numberTo: 52, year: 2026, justification: 'Falha no sistema ao emitir a nota' }, context());
  assert.equal(inut.status, 'REGISTERED'); assert.equal(inut.protocol, '151260000000123');
  validate(bodies.at(-1)!, 'inutNFe_v4.00.xsd'); assert.ok(verifyXmlSignature(bodies.at(-1)!, 'infInut'));
  assert.ok(bodies.at(-1)!.includes('Id="ID5126' + '12345678000195' + '65' + '001' + '000000050' + '000000052"'));
  await assert.rejects(provider.consult({ ref: 'r', kind: 'NFE', number: '42', series: '1', accessKey: key }, context({ issuer: { ...issuer, uf: 'ZZ' } } as Partial<FiscalContext>)), /tabela de serviços/);
});

test('direct connector covers all 27 UFs and resolves each state to its official authorizer', async () => {
  assert.equal(Object.keys(ENDPOINTS).length, 27);
  assert.equal(ENDPOINTS.SP.NFE.PRODUCTION.authorize, 'https://nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx');
  assert.equal(ENDPOINTS.SP.NFCE.PRODUCTION.retAuthorize, 'https://nfce.fazenda.sp.gov.br/ws/NFeRetAutorizacao4.asmx');
  assert.equal(ENDPOINTS.AC.NFE.HOMOLOGATION.status, 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx');
  assert.equal(ENDPOINTS.MG.NFCE.HOMOLOGATION.authorize, 'https://hnfce.fazenda.mg.gov.br/nfce/services/NFeAutorizacao4');
  assert.equal(ENDPOINTS.MG.qr.HOMOLOGATION.url, 'https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml');
  const urls: string[] = [];
  const provider = new SefazProvider(async (url, _action, envelope) => {
    urls.push(url);
    return soap(`<retEnviNFe versao="4.00"><cStat>104</cStat><xMotivo>Lote processado</xMotivo><protNFe versao="4.00"><infProt><chNFe>${/Id="NFe(\d{44})"/.exec(envelope)![1]}</chNFe><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo><nProt>151260000000001</nProt></infProt></protNFe></retEnviNFe>`);
  });
  const result = await provider.emit(order('NFCE'), 'NFCE', context({ environment: 'PRODUCTION', issuer: { ...issuer, uf: 'SP' } } as Partial<FiscalContext>));
  assert.equal(result.status, 'AUTHORIZED');
  assert.equal(urls[0], 'https://nfce.fazenda.sp.gov.br/ws/NFeAutorizacao4.asmx');
});

test('QR Code version can be chosen manually: 2.0 needs a valid CSC id, 3.0 signs offline and the version is returned', () => {
  const provider = new SefazProvider(async () => { throw new Error('não usado'); });
  const v2 = provider.signDocument(order('NFCE'), 'NFCE', context({ environment: 'PRODUCTION', qrVersion: '2' }));
  assert.equal(v2.qrVersion, 2);
  const seq = `${v2.key}|2|1|1`;
  assert.equal(value(v2.xml, 'qrCode'), `http://www.sefaz.mt.gov.br/nfce/consultanfce?p=${seq}|${createHash('sha1').update(seq + 'CSC-TESTE-123').digest('hex').toUpperCase()}`);
  const v3 = provider.signDocument(order('NFCE'), 'NFCE', context({ environment: 'HOMOLOGATION', qrVersion: '3' }));
  assert.equal(v3.qrVersion, 3);
  assert.equal(value(v3.xml, 'qrCode'), `http://homologacao.sefaz.mt.gov.br/nfce/consultanfce?p=${v3.key}|3|2`);
  assert.throws(() => provider.signDocument(order('NFCE'), 'NFCE', context({ qrVersion: '2', csc: null })), /CSC/);
  assert.throws(() => provider.signDocument(order('NFCE'), 'NFCE', context({ qrVersion: '2', csc: { id: 'ABC', token: 'x' } })), /ID do CSC/);
});

test('receipt consultation (NFeRetAutorizacao4) resolves an asynchronous batch', async () => {
  const sent: { url: string; body: string }[] = [];
  const key = '51261112345678000195550010000000421123456780';
  const provider = new SefazProvider(async (url, _action, envelope) => {
    sent.push({ url, body: inner(envelope) });
    return soap(`<retConsReciNFe versao="4.00"><cStat>104</cStat><protNFe versao="4.00"><infProt><chNFe>${key}</chNFe><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo><nProt>151260000000777</nProt></infProt></protNFe></retConsReciNFe>`);
  });
  const result = await provider.consultReceipt('NFCE', '351260000000123', context());
  assert.equal(result.status, 'AUTHORIZED'); assert.equal(result.protocol, '151260000000777'); assert.equal(result.accessKey, key);
  assert.equal(sent[0].url, 'https://homologacao.sefaz.mt.gov.br/nfcews/services/NfeRetAutorizacao4');
  assert.match(sent[0].body, /<consReciNFe[^>]*><tpAmb>2<\/tpAmb><nRec>351260000000123<\/nRec><\/consReciNFe>/);
  assert.match(sent[0].url, /NfeRetAutorizacao4/);
  await assert.rejects(provider.consultReceipt('NFCE', '123', context()), /recibo inválido/);
});

test('registration consultation and document distribution parse the official answers', async () => {
  const sent: { url: string; action: string; body: string }[] = []; let reply = '';
  const provider = new SefazProvider(async (url, action, envelope) => { sent.push({ url, action, body: inner(envelope) }); return soap(reply); });
  reply = '<retConsCad versao="2.00"><infCons><xServ>CONSULTAR</xServ><UF>MT</UF><IE>123456789</IE><cStat>111</cStat><xMotivo>Consulta cadastro com uma ocorrencia</xMotivo><infCad><IE>123456789</IE><CNPJ>12345678000195</CNPJ><UF>MT</UF><cSit>1</cSit><indCredNFe>1</indCredNFe><indCredCTe>0</indCredCTe><xNome>RM Teste LTDA</xNome><xFant>RM Teste</xFant><CNAE>5611201</CNAE><dIniAtiv>2020-01-15</dIniAtiv><ender><xLgr>Av. Central</xLgr><nro>100</nro><xBairro>Centro</xBairro><cMun>5103403</cMun><xMun>Cuiaba</xMun><CEP>78005000</CEP></ender></infCad></infCons></retConsCad>';
  const registration = await provider.consultRegistration({ cnpj: '12.345.678/0001-95' }, context());
  assert.equal(registration.found, true); assert.equal(registration.registrations.length, 1);
  assert.equal(registration.registrations[0].ie, '123456789'); assert.equal(registration.registrations[0].situation, '1');
  assert.equal(registration.registrations[0].name, 'RM Teste LTDA'); assert.equal(registration.registrations[0].address?.city, 'Cuiaba');
  assert.equal(sent[0].url, 'https://homologacao.sefaz.mt.gov.br/nfews/v2/services/CadConsultaCadastro4');
  assert.equal(sent[0].action, 'http://www.portalfiscal.inf.br/nfe/wsdl/CadConsultaCadastro4/consultaCadastro');
  assert.match(sent[0].body, /<ConsCad[^>]*versao="2.00"><infCons><xServ>CONSULTAR<\/xServ><UF>MT<\/UF><CNPJ>12345678000195<\/CNPJ><\/infCons><\/ConsCad>/);
  await assert.rejects(provider.consultRegistration({ cnpj: '123' }, context()), /CNPJ inválido/);
  reply = '<retConsCad versao="2.00"><infCons><cStat>259</cStat><xMotivo>Rejeicao: CNPJ nao cadastrado</xMotivo></infCons></retConsCad>';
  const missing = await provider.consultRegistration({ ie: '999' }, context());
  assert.equal(missing.found, false); assert.equal(missing.statusCode, '259'); assert.equal(missing.registrations.length, 0);

  const docXml = '<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><chNFe>51261112345678000195550010000000421123456780</chNFe></resNFe>';
  reply = `<retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><tpAmb>2</tpAmb><verAplic>1.0</verAplic><cStat>138</cStat><xMotivo>Documento localizado</xMotivo><dhResp>2026-12-29T10:00:00-03:00</dhResp><ultNSU>000000000000010</ultNSU><maxNSU>000000000000010</maxNSU><loteDistDFeInt><docZip NSU="000000000000010" schema="resNFe_v1.01.xsd">${gzipSync(Buffer.from(docXml)).toString('base64')}</docZip></loteDistDFeInt></retDistDFeInt>`;
  const distribution = await provider.distribute({ lastNsu: '0' }, context());
  assert.equal(distribution.found, true); assert.equal(distribution.lastNsu, '000000000000010'); assert.equal(distribution.maxNsu, '000000000000010');
  assert.equal(distribution.documents.length, 1); assert.equal(distribution.documents[0].nsu, '000000000000010');
  assert.equal(distribution.documents[0].schema, 'resNFe_v1.01.xsd'); assert.equal(distribution.documents[0].xml, docXml);
  assert.equal(sent.at(-1)!.url, 'https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx');
  assert.equal(sent.at(-1)!.action, 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse');
  assert.match(sent.at(-1)!.body, /<distDFeInt[^>]*versao="1.01"><tpAmb>2<\/tpAmb><cUFAutor>51<\/cUFAutor><CNPJ>12345678000195<\/CNPJ><distNSU><ultNSU>000000000000000<\/ultNSU><\/distNSU><\/distDFeInt>/);
  reply = '<retDistDFeInt versao="1.01"><cStat>137</cStat><xMotivo>Nenhum documento localizado</xMotivo><ultNSU>000000000000010</ultNSU><maxNSU>000000000000010</maxNSU></retDistDFeInt>';
  const empty = await provider.distribute({ nsu: '10' }, context());
  assert.equal(empty.found, false); assert.equal(empty.documents.length, 0);
  assert.match(sent.at(-1)!.body, /<consNSU><NSU>000000000000010<\/NSU><\/consNSU>/);
  await provider.distribute({ accessKey: '51261112345678000195550010000000421123456780' }, context());
  assert.match(sent.at(-1)!.body, /<consChNFe><chNFe>51261112345678000195550010000000421123456780<\/chNFe><\/consChNFe>/);
  await assert.rejects(provider.distribute({ accessKey: '123' }, context()), /Chave de acesso inválida/);
});

test('NF-e contingency goes to the UF Sefaz Virtual: SVC-AN (tpEmis 5) or SVC-RS (tpEmis 6)', async () => {
  const sent: { url: string; body: string }[] = [];
  const provider = new SefazProvider(async (url, _action, envelope) => {
    sent.push({ url, body: inner(envelope) });
    const key = /Id="NFe(\d{44})"/.exec(envelope)?.[1];
    if (!key) {
      const queried = /<chNFe>(\d{44})<\/chNFe>/.exec(envelope)![1];
      return soap(`<retConsSitNFe versao="4.00"><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo><protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${queried}</chNFe><dhRecbto>2026-11-17T11:00:01-04:00</dhRecbto><nProt>151260000000555</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></retConsSitNFe>`);
    }
    return soap(`<retEnviNFe versao="4.00"><tpAmb>2</tpAmb><cStat>104</cStat><xMotivo>Lote processado</xMotivo><protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${key}</chNFe><dhRecbto>2026-11-17T11:00:01-04:00</dhRecbto><nProt>151260000000555</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></retEnviNFe>`);
  });
  const svcAn = await provider.emit(order('NFE'), 'NFE', context({ contingency: true }));
  assert.equal(svcAn.status, 'AUTHORIZED'); assert.equal(svcAn.contingency, true); assert.equal(svcAn.accessKey![34], '5');
  assert.equal(sent[0].url, 'https://hom.sefazvirtual.fazenda.gov.br/NFeAutorizacao4/NFeAutorizacao4.asmx');
  assert.match(sent[0].body, /<tpEmis>5<\/tpEmis>/);
  assert.match(sent[0].body, /<xJust>[^<]*SVCAN<\/xJust>/);
  validate(sent[0].body, 'enviNFe_v4.00.xsd');
  const svcRs = await provider.emit(order('NFE'), 'NFE', context({ contingency: true, issuer: { ...issuer, uf: 'AC' } }));
  assert.equal(svcRs.status, 'AUTHORIZED'); assert.equal(svcRs.accessKey![34], '6');
  assert.equal(sent[1].url, 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx');
  assert.match(sent[1].body, /<tpEmis>6<\/tpEmis>/);
  // Consultation of a key signed in contingency asks the same SVC; a normal key keeps the UF authorizer.
  await provider.consult({ ref: 'r', kind: 'NFE', number: '42', series: '1', accessKey: svcAn.accessKey! }, context());
  assert.equal(sent[2].url, 'https://hom.sefazvirtual.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx');
  assert.throws(() => provider.signDocument(order('NFCE'), 'NFCE', context({ qrVersion: '9' as never })), /Versão do QR Code inválida/);
});

test('Reforma Tributária (NT 2025.002-RTC): IBSCBS and IS are built, totalled and validated in PL_010i', () => {
  const provider = new SefazProvider(async () => { throw new Error('não usado'); });
  const base = order('NFE');
  const tax = { ibsCbsCst: '000', cClassTrib: '000001', ibsUfRate: '0.10', ibsMunRate: '0.05', cbsRate: '0.90', isCst: '000', isClassTrib: '000001', isRate: '1.00' };
  const withTax = { ...base, items: base.items.map(item => ({ ...item, tax: { ...item.tax, ...tax } })) };
  const doc = provider.signDocument(withTax, 'NFE', context());
  validate(doc.xml, 'nfe_v4.00.xsd');
  const ibs = [...doc.xml.matchAll(/<IBSCBS>[\s\S]*?<\/IBSCBS>/g)].map(match => match[0]);
  const is = [...doc.xml.matchAll(/<IS>[\s\S]*?<\/IS>/g)].map(match => match[0]);
  assert.equal(ibs.length, 2); assert.equal(is.length, 2);
  let vBC = 0, vIBSUF = 0, vIBSMun = 0, vIBS = 0, vCBS = 0, vIS = 0;
  for (const group of ibs) {
    assert.equal(value(group, 'CST'), '000'); assert.equal(value(group, 'cClassTrib'), '000001');
    assert.equal(value(group, 'pIBSUF'), '0.1000'); assert.equal(value(group, 'pIBSMun'), '0.0500'); assert.equal(value(group, 'pCBS'), '0.9000');
    const baseCents = Math.round(Number(value(group, 'vBC')) * 100);
    const uf = Math.round(baseCents * 0.10 / 100); const mun = Math.round(baseCents * 0.05 / 100); const cbs = Math.round(baseCents * 0.90 / 100);
    assert.equal(value(group, 'vIBSUF'), (uf / 100).toFixed(2)); assert.equal(value(group, 'vIBSMun'), (mun / 100).toFixed(2));
    assert.equal(value(group, 'vIBS'), ((uf + mun) / 100).toFixed(2)); assert.equal(value(group, 'vCBS'), (cbs / 100).toFixed(2));
    vBC += baseCents; vIBSUF += uf; vIBSMun += mun; vIBS += uf + mun; vCBS += cbs;
  }
  for (const group of is) {
    assert.equal(value(group, 'CSTIS'), '000'); assert.equal(value(group, 'cClassTribIS'), '000001'); assert.equal(value(group, 'pIS'), '1.0000');
    const baseCents = Math.round(Number(value(group, 'vBCIS')) * 100);
    const expected = Math.round(baseCents * 1.00 / 100);
    assert.equal(value(group, 'vIS'), (expected / 100).toFixed(2)); vIS += expected;
  }
  const ibsTot = block(doc.xml, 'IBSCBSTot')!; const isTot = block(doc.xml, 'ISTot')!;
  assert.equal(value(ibsTot, 'vBCIBSCBS'), (vBC / 100).toFixed(2));
  assert.equal(value(ibsTot, 'vIBSUF'), (vIBSUF / 100).toFixed(2)); assert.equal(value(ibsTot, 'vIBSMun'), (vIBSMun / 100).toFixed(2));
  assert.equal(value(ibsTot, 'vIBS'), (vIBS / 100).toFixed(2)); assert.equal(value(ibsTot, 'vCBS'), (vCBS / 100).toFixed(2));
  assert.equal(value(isTot, 'vIS'), (vIS / 100).toFixed(2));
  const oneItem = (patch: Record<string, unknown>) => ({ ...base, items: [{ ...base.items[0], tax: { ...base.items[0].tax, ...patch } }] });
  assert.throws(() => provider.signDocument(oneItem({ ibsCbsCst: '000', cClassTrib: null }), 'NFE', context()), /cClassTrib do IBS\/CBS deve ter 6 dígitos/);
  assert.throws(() => provider.signDocument(oneItem({ ibsCbsCst: '00', cClassTrib: '000001' }), 'NFE', context()), /CST IBS\/CBS inválido/);
  assert.throws(() => provider.signDocument(oneItem({ isCst: '000' }), 'NFE', context()), /Imposto Seletivo \(IS\): informe o cClassTrib do IS com 6 dígitos/);
  assert.throws(() => provider.signDocument(oneItem({ isCst: null, isClassTrib: '000001', isRate: '1.00' }), 'NFE', context()), /Imposto Seletivo \(IS\): informe o CST do IS com 3 dígitos/);
});
