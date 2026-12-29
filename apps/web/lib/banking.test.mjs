import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BANK_INSTITUTIONS, bankInstitution, matchBankInstitution, connectionState, accountBalance, pjServiceLabels, PJ_SERVICE_LABELS, PJ_STATUS } from './banking.ts';

const brandsDir = fileURLToPath(new URL('../public/brands/', import.meta.url));
const receivedDir = fileURLToPath(new URL('../../../docs/RM-CONEXAO-BANCARIA/logos-recebidos/', import.meta.url));

// Escopo 22/12/2026 (rodada 22): slug -> [derivada QUADRADA 512x512 em public/brands, original preservado em logos-recebidos].
const OFFICIAL_LOGOS = {
  bb: ['bb.png', 'Banco do Brasil.png'],
  bradesco: ['bradesco.png', 'Bradesco.jpg'],
  btg: ['btg.png', 'btg pactual.png'],
  c6: ['c6.png', 'c6 bank.jpg'],
  caixa: ['caixa.webp', 'caixa.webp'],
  cresol: ['cresol.png', 'cresol.jpg'],
  inter: ['inter-empresas-2.png', 'inter empresas.png'],
  itau: ['itau.png', 'Itau.png'],
  mercadopago: ['mercado-pago.png', 'mercado pago.png'],
  nubank: ['nubank.png', 'nubank.png'],
  pagbank: ['pagbank.webp', 'pagbank.jpg'],
  picpay: ['picpay.png', 'PicPay.png'],
  santander: ['santander.png', 'Santander.png'],
  sicoob: ['sicoob.png', 'Sicoob.jpg'],
  sicredi: ['sicredi.png', 'sicredi.jpg'],
};

// Cor oficial de fundo de cada marca (tile do padrão BrandMark) — 15 marcas, nenhuma em branco/preto genérico.
const MARK_BG = {
  sicredi: '#FFFFFF', sicoob: '#0D4D5C', bb: '#EDEA37', caixa: '#023DF5', itau: '#FF6200', bradesco: '#D20252',
  santander: '#FFFFFF', inter: '#FFF9EF', nubank: '#820AD1', c6: '#222120', btg: '#01226A',
  mercadopago: '#FFFFFF', pagbank: '#5EBC4C', picpay: '#013E27', cresol: '#025A44',
};

// SHA-256 dos 15 arquivos ORIGINAIS recebidos do proprietário (prova de que os originais nunca são alterados).
const ORIGINAL_SHA256 = {
  'Banco do Brasil.png': 'f7766f7e6d2b0f9f88eef08c3c2e96059826d2860cce4d59f87615114fbdf7bd',
  'Bradesco.jpg': '6b0f0ff385552f4b29687e9cc2c1bdf1753dd36561fa2e98eac58ebfdf3e94ea',
  'btg pactual.png': '5899aa208fcbdfc20b65aa33ebb01125f7665b453156f1b692c6f6a56f3885c7',
  'c6 bank.jpg': '26bdbb3114a9549bbb5a1cc880a474fa9c581ec6d8c4d72536a120beaae6d075',
  'caixa.webp': 'cd9da4949a42c27528e74027debd946e240956c3a9fec87f088651d7ca5ff813',
  'cresol.jpg': '628eb84a0103e4405843d3854bf701d1e92e733d7b2d8216656c65b4b2c6fe95',
  'inter empresas.png': '41044ec9bf473e1d08510e5ba7d587e51314624971e83b33586f6ce9c36e5ef2',
  'Itau.png': 'f750ba6744b43fd530bdf1bc25e6200ec7eab1cb4076679f985d447bdad77672',
  'mercado pago.png': '1508d41a419dec7316dafc3107137b0674ea3be56a009d03aa8a6cadda718c17',
  'nubank.png': '0dbbc43449bc0da49f4c5b31d7f31d0adaa6681f8d108d45dd19135fe4f1fd61',
  'pagbank.jpg': 'fe67480ed0f4c2fa71d98b4272dd7affab5c166eacc04d27631b9314d6325027',
  'PicPay.png': '1c33ab4ac5364b1ae455b95568e6bf6bd6ac5e19f34d91bd8a0c07a02c01c1c9',
  'Santander.png': '2a68edbb5e182bcf9a6394351d640e23a17856077652663b1098e3fd00059e88',
  'Sicoob.jpg': '99947b535bf69d94e5aa61f1cbefeea03db89647f77fe74f4c40008a52b06276',
  'sicredi.jpg': 'fc1f2319fe313219bdcc7e4ffb678d244d6695a8ebf1ab821fe581141534fc3e',
};

const sha256 = buf => createHash('sha256').update(buf).digest('hex');

// Dimensões reais lidas do próprio binário (PNG / WebP) — sem dependência externa.
function imageSize(buf) {
  if (buf.subarray(0, 4).toString('latin1') === '\x89PNG') return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), format: 'png' };
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    const chunk = buf.subarray(12, 16).toString('ascii');
    if (chunk === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3), format: 'webp' };
    if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, format: 'webp' };
    if (chunk === 'VP8L') { const bits = buf.readUInt32LE(21); return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff), format: 'webp' }; }
  }
  return null;
}

test('banking: all fifteen institutions are registered, each with a display name and its official supplied logo', () => {
  assert.equal(BANK_INSTITUTIONS.length, 15);
  for (const institution of BANK_INSTITUTIONS) {
    assert.ok(institution.label.length > 0 && institution.wordmark.length > 0);
    assert.ok(institution.logo, `${institution.slug} tem logotipo oficial`);
    assert.match(institution.logo, /^\/brands\/[a-z0-9-]+\.(png|jpg|jpeg|webp)$/, `${institution.slug} points at a shipped brand file`);
    assert.equal(institution.markBg, MARK_BG[institution.slug], `${institution.slug} tem a cor oficial da marca para o tile`);
    assert.match(institution.markBg, /^#[0-9A-F]{6}$/, `${institution.slug}: cor do tile em hexadecimal`);
    assert.equal('logoLayout' in institution, false, `${institution.slug}: moldura única quadrada (sem layout alternativo)`);
  }
  assert.ok(bankInstitution('itau')?.accent, 'Itaú has its unmistakable official orange');
  assert.equal(bankInstitution('nubank')?.logo, '/brands/nubank.png');
  assert.equal(bankInstitution('inter')?.logo, '/brands/inter-empresas-2.png', 'Inter Empresas (PJ), not Inter PF');
});

test('banking: as 15 derivadas são QUADRADAS 512x512 (moldura 1:1 para todas) e os originais seguem intactos', () => {
  assert.equal(Object.keys(OFFICIAL_LOGOS).length, 15);
  assert.equal(Object.keys(MARK_BG).length, 15);
  for (const [slug, [file, original]] of Object.entries(OFFICIAL_LOGOS)) {
    const institution = bankInstitution(slug);
    assert.ok(institution, `${slug} existe no catálogo`);
    assert.equal(institution.logo, `/brands/${file}`, `${slug} aponta para a derivada ${file}`);
    const derivedPath = `${brandsDir}${file}`;
    const originalPath = `${receivedDir}${original}`;
    assert.ok(existsSync(derivedPath), `${file} existe em public/brands`);
    assert.ok(existsSync(originalPath), `${original} preservado em logos-recebidos`);
    const originalBuf = readFileSync(originalPath);
    assert.equal(sha256(originalBuf), ORIGINAL_SHA256[original], `${original} original intacto (SHA-256)`);
    const derived = readFileSync(derivedPath);
    assert.ok(derived.length > 1000, `${file} não está vazio`);
    assert.ok(!derived.equals(originalBuf), `${file} é derivada tratada (não é cópia crua do original)`);
    const size = imageSize(derived);
    assert.ok(size, `${file} tem assinatura de imagem válida`);
    assert.deepEqual([size.width, size.height], [512, 512], `${file} é quadrada 512x512 (mesma moldura 1:1 para todas)`);
  }
});

test('banking: a free-text bank name matches its institution accent-insensitively', () => {
  assert.equal(matchBankInstitution('Itaú Unibanco S.A.'), 'itau');
  assert.equal(matchBankInstitution('bradesco'), 'bradesco');
  assert.equal(matchBankInstitution('Banco do Brasil'), 'bb');
  assert.equal(matchBankInstitution('Mercado Pago'), 'mercadopago');
  assert.equal(matchBankInstitution('Banco local'), null);
  assert.equal(matchBankInstitution(null), null);
});

test('banking: connection states are honest — registered is NOT connected', () => {
  const registered = connectionState(true);
  assert.equal(registered.key, 'registered');
  assert.match(registered.hint, /Sem conexão automática/);
  const available = connectionState(false);
  assert.equal(available.key, 'available');
  assert.match(available.hint, /Open Finance/);
  for (const state of [registered, available]) {
    assert.ok(!/^(Conectado|Sincronizando)/.test(state.label), 'no simulated connection state');
    assert.ok(!state.label.includes('Conectado') && !state.label.includes('Sincronizando'));
  }
});

test('banking: the real balance is the opening balance plus paid movements', () => {
  assert.equal(accountBalance(1000, 500, 250), 1250);
  assert.equal(accountBalance(-250.5, 100.25, 0), -150.25);
  assert.equal(accountBalance(0, 0, 0), 0);
});

test('banking §PJ: toda instituição é empresarial (PJ) e ninguém se declara homologado sem evidência', () => {
  assert.equal(BANK_INSTITUTIONS.length, 15);
  const statuses = Object.keys(PJ_STATUS);
  for (const institution of BANK_INSTITUTIONS) {
    assert.equal(institution.pj.modality, 'PJ', `${institution.slug} nasce em PJ`);
    assert.ok(statuses.includes(institution.pj.status), `${institution.slug}: estado do painel válido`);
    assert.notEqual(institution.pj.status, 'OPERATIONAL_PRODUCTION', `${institution.slug}: nenhuma homologação em produção sem evidência`);
    assert.notEqual(institution.pj.status, 'SANDBOX_HOMOLOGATED', `${institution.slug}: nenhum sandbox homologado sem credenciais/teste`);
    for (const service of institution.pj.services) assert.ok(PJ_SERVICE_LABELS[service], `${institution.slug}: serviço PJ conhecido (${service})`);
    assert.ok(institution.pj.requirement.length > 0, `${institution.slug}: requisito PJ documentado`);
    if (institution.pj.status === 'AWAITING_PJ_CREDENTIALS') {
      assert.ok(institution.pj.services.length > 0, `${institution.slug}: serviços PJ oficialmente disponíveis listados`);
      assert.match(institution.pj.documentation ?? '', /^https:\/\//, `${institution.slug}: portal oficial de desenvolvedores`);
    }
  }
});

test('banking §PJ: Inter Empresas (PJ) sem misturar PF e Nubank como limitação oficial (nunca API PF como PJ)', () => {
  assert.equal(bankInstitution('inter')?.label, 'Inter Empresas');
  assert.equal(matchBankInstitution('Inter'), 'inter');
  assert.equal(matchBankInstitution('Banco Inter S.A.'), 'inter');
  const nubank = bankInstitution('nubank');
  assert.equal(nubank?.pj.status, 'UNAVAILABLE_OFFICIAL_LIMITATION');
  assert.deepEqual(nubank?.pj.services, []);
  assert.equal(nubank?.pj.documentation, null);
  assert.match(nubank?.pj.requirement ?? '', /nenhuma API PF/i);
  assert.ok(pjServiceLabels(bankInstitution('itau')).includes('Pix PJ'));
  assert.ok(pjServiceLabels(bankInstitution('bb')).includes('Extrato'));
  assert.deepEqual(pjServiceLabels(nubank), []);
});