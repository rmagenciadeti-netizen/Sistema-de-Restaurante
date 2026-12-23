import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BANK_INSTITUTIONS, bankInstitution, matchBankInstitution, connectionState, accountBalance, pjServiceLabels, PJ_SERVICE_LABELS, PJ_STATUS } from './banking.ts';

const brandsDir = fileURLToPath(new URL('../public/brands/', import.meta.url));
const receivedDir = fileURLToPath(new URL('../../../docs/RM-CONEXAO-BANCARIA/logos-recebidos/', import.meta.url));

// Mapa oficial: slug -> [arquivo final em public/brands, arquivo original recebido do proprietário].
const OFFICIAL_LOGOS = {
  bb: ['bb.png', 'Banco do Brasil.png'],
  bradesco: ['bradesco.jpg', 'Bradesco.jpg'],
  btg: ['btg.png', 'btg pactual.png'],
  c6: ['c6.jpg', 'c6 bank.jpg'],
  caixa: ['caixa.webp', 'caixa.webp'],
  inter: ['inter-empresas.png', 'inter.jpg'],
  itau: ['itau.png', 'Itau.png'],
  mercadopago: ['mercado-pago.png', 'mercado pago.png'],
  nubank: ['nubank.png', 'nubank.png'],
  pagbank: ['pagbank.jpg', 'pagbank.jpg'],
  picpay: ['picpay.png', 'PicPay.png'],
  santander: ['santander.png', 'Santander.png'],
  sicoob: ['sicoob.jpg', 'Sicoob.jpg'],
  sicredi: ['sicredi.jpg', 'sicredi.jpg'],
};

test('banking: all fourteen institutions are registered, each with a display name and its official supplied logo', () => {
  assert.equal(BANK_INSTITUTIONS.length, 14);
  for (const institution of BANK_INSTITUTIONS) {
    assert.ok(institution.label.length > 0 && institution.wordmark.length > 0);
    assert.ok(institution.logo, `${institution.slug} tem logotipo oficial`);
    assert.match(institution.logo, /^\/brands\/[a-z0-9-]+\.(png|jpg|jpeg|webp)$/, `${institution.slug} points at a shipped brand file`);
  }
  assert.ok(bankInstitution('itau')?.accent, 'Itaú has its unmistakable official orange');
  assert.equal(bankInstitution('nubank')?.logo, '/brands/nubank.png');
  assert.equal(bankInstitution('inter')?.logo, '/brands/inter-empresas.png', 'Inter Empresas (PJ), not Inter PF');
});

test('banking: os 14 logotipos oficiais estão aplicados byte a byte iguais aos arquivos recebidos (nenhuma imagem modificada)', () => {
  assert.equal(Object.keys(OFFICIAL_LOGOS).length, 14);
  for (const [slug, [file, original]] of Object.entries(OFFICIAL_LOGOS)) {
    const institution = bankInstitution(slug);
    assert.ok(institution, `${slug} existe no catálogo`);
    assert.equal(institution.logo, `/brands/${file}`, `${slug} aponta para o arquivo oficial ${file}`);
    const finalPath = `${brandsDir}${file}`;
    const originalPath = `${receivedDir}${original}`;
    assert.ok(existsSync(finalPath), `${file} aplicado em public/brands`);
    assert.ok(existsSync(originalPath), `${original} preservado em docs/RM-CONEXAO-BANCARIA/logos-recebidos`);
    const applied = readFileSync(finalPath);
    const preserved = readFileSync(originalPath);
    assert.ok(applied.length > 500, `${file} não está vazio`);
    assert.ok(applied.equals(preserved), `${file} é idêntico ao original recebido (byte a byte)`);
  }
});

test('banking: formato real de cada arquivo de logotipo confere com a extensão (PNG/JPEG/WebP)', () => {
  for (const [slug, [file]] of Object.entries(OFFICIAL_LOGOS)) {
    const buf = readFileSync(`${brandsDir}${file}`);
    const ext = file.split('.').pop();
    if (ext === 'png') assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], `${slug}: PNG`);
    else if (ext === 'jpg' || ext === 'jpeg') assert.deepEqual([...buf.subarray(0, 2)], [0xff, 0xd8], `${slug}: JPEG`);
    else if (ext === 'webp') assert.equal(buf.subarray(0, 4).toString('ascii') + buf.subarray(8, 12).toString('ascii'), 'RIFFWEBP', `${slug}: WebP`);
    else assert.fail(`${slug}: extensão inesperada ${ext}`);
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
  assert.equal(BANK_INSTITUTIONS.length, 14);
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