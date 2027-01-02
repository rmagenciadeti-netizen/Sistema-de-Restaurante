'use strict';

const { validateDoc, onlyDigits, formatCEP } = require('./cnpj');

// Parser CSV nativo (RFC 4180): aspas duplas, campos com vírgula/quebra de linha, BOM e ; ou , ou tab como separador.
function detectDelimiter(text) {
  const firstLine = String(text).split(/\r?\n/).find((l) => l.trim() !== '') || '';
  const counts = { ',': 0, ';': 0, '\t': 0, '|': 0 };
  let inQuotes = false;
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in counts) counts[ch] += 1;
  }
  let best = ',';
  let bestN = 0;
  for (const [d, n] of Object.entries(counts)) {
    if (n > bestN) { best = d; bestN = n; }
  }
  return best;
}

function parseCSV(input) {
  let text = String(input || '');
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const delimiter = detectDelimiter(text);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else { inQuotes = false; }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }
  return { delimiter, rows };
}

// Mapeia cabeçalhos (em português, com ou sem acento) para os campos de cliente.
const HEADER_ALIASES = [
  ['razao_social', ['razao social', 'razão social', 'razao', 'nome empresarial', 'empresa', 'nome', 'cliente']],
  ['nome_fantasia', ['nome fantasia', 'fantasia']],
  ['doc_type', ['tipo documento', 'tipo de documento', 'doc_type', 'tipo']],
  ['cpf_cnpj', ['cnpj', 'cpf', 'cnpj/cpf', 'cpf/cnpj', 'cpf_cnpj', 'documento', 'cnpj cpf']],
  ['ie', ['inscricao estadual', 'inscrição estadual', 'ie']],
  ['im', ['inscricao municipal', 'inscrição municipal', 'im']],
  ['data_abertura', ['data abertura', 'data de abertura', 'abertura']],
  ['situacao_cadastral', ['situacao cadastral', 'situação cadastral', 'situacao']],
  ['cnae', ['cnae', 'cnae principal']],
  ['atividade_economica', ['atividade economica', 'atividade econômica', 'atividade', 'cnae descricao']],
  ['natureza_juridica', ['natureza juridica', 'natureza jurídica']],
  ['endereco', ['endereco', 'endereço', 'logradouro', 'rua']],
  ['numero', ['numero', 'número', 'num']],
  ['complemento', ['complemento']],
  ['bairro', ['bairro']],
  ['cidade', ['cidade', 'municipio', 'município']],
  ['estado', ['estado', 'uf']],
  ['cep', ['cep']],
  ['telefone', ['telefone', 'fone', 'tel']],
  ['whatsapp', ['whatsapp', 'celular', 'zap']],
  ['email', ['email', 'e-mail', 'email principal']],
  ['email_financeiro', ['email financeiro', 'email_financeiro', 'financeiro email', 'email cobranca', 'email cobrança']],
  ['responsavel', ['responsavel', 'responsável', 'contato']],
  ['observacoes', ['observacoes', 'observações', 'obs', 'notas']],
  ['status', ['status', 'situacao cliente', 'ativo']],
  ['due_day', ['dia vencimento', 'dia de vencimento', 'due_day', 'vencimento']],
  ['monthly_value', ['valor mensal', 'mensalidade', 'monthly_value', 'valor']],
  ['contratacao_date', ['data contratacao', 'data contratação', 'contratacao']],
  ['cobranca_inicio', ['inicio cobranca', 'início cobrança', 'cobranca_inicio']],
  ['periodicidade', ['periodicidade']],
  ['condicoes_especiais', ['condicoes especiais', 'condições especiais', 'condicoes_especiais']],
];

const FIELD_LABELS = {
  razao_social: 'Razão social',
  nome_fantasia: 'Nome fantasia',
  cpf_cnpj: 'CNPJ/CPF',
  ie: 'Inscrição estadual',
  im: 'Inscrição municipal',
  data_abertura: 'Data de abertura',
  situacao_cadastral: 'Situação cadastral',
  cnae: 'CNAE',
  atividade_economica: 'Atividade econômica',
  natureza_juridica: 'Natureza jurídica',
  endereco: 'Endereço',
  numero: 'Número',
  complemento: 'Complemento',
  bairro: 'Bairro',
  cidade: 'Cidade',
  estado: 'UF',
  cep: 'CEP',
  telefone: 'Telefone',
  whatsapp: 'WhatsApp',
  email: 'E-mail',
  email_financeiro: 'E-mail financeiro',
  responsavel: 'Responsável',
  observacoes: 'Observações',
  status: 'Status',
  due_day: 'Dia de vencimento',
  monthly_value: 'Valor mensal',
  contratacao_date: 'Data de contratação',
  cobranca_inicio: 'Início da cobrança',
  periodicidade: 'Periodicidade',
  condicoes_especiais: 'Condições especiais',
};

function normalizeHeader(h) {
  return String(h || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function mapHeaders(headers) {
  const mapping = {};
  const used = new Set();
  headers.forEach((h, idx) => {
    const norm = normalizeHeader(h);
    if (!norm) return;
    // 1) nome exato de campo
    if (FIELD_LABELS[norm] || Object.prototype.hasOwnProperty.call(FIELD_LABELS, norm)) {
      if (!used.has(norm)) { mapping[idx] = norm; used.add(norm); return; }
    }
    for (const [field, aliases] of HEADER_ALIASES) {
      if (used.has(field)) continue;
      if (aliases.includes(norm)) { mapping[idx] = field; used.add(field); return; }
    }
  });
  return mapping;
}

function normalizeDate(value) {
  const v = String(value || '').trim();
  if (!v) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{2})[/.-](\d{2})[/.-](\d{4})$/.exec(v);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
}

function parseNumberBR(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return value;
  let v = String(value).trim().replace(/R\$\s*/i, '').replace(/\s/g, '');
  if (v.includes(',')) v = v.replace(/\./g, '').replace(',', '.');
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function normalizeStatus(value) {
  const v = normalizeHeader(value);
  if (!v) return 'active';
  if (['inativo', 'inactive', 'nao', 'nao ativo', '0', 'false', 'encerrado'].includes(v)) return 'inactive';
  return 'active';
}

/**
 * Converte linhas CSV (com cabeçalho) em registros de cliente validados, com erros por linha.
 * Retorna { headers, mapping, records, errors, summary }.
 */
function parseClientImport(csvText, existingDocs = new Set()) {
  const { rows } = parseCSV(csvText);
  if (!rows.length) {
    return { headers: [], mapping: {}, records: [], errors: [{ row: 0, messages: ['Arquivo vazio ou sem cabeçalho.'] }], summary: { total: 0, valid: 0, invalid: 0, duplicates: 0 } };
  }
  const headers = rows[0].map((h) => String(h).trim());
  const mapping = mapHeaders(headers);
  const mappedFields = new Set(Object.values(mapping));
  const records = [];
  const errors = [];
  const seenDocs = new Set();
  let duplicates = 0;

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    const rowNumber = i + 1;
    const raw = {};
    Object.entries(mapping).forEach(([idx, field]) => {
      raw[field] = row[Number(idx)] !== undefined ? String(row[Number(idx)]).trim() : '';
    });
    const messages = [];
    if (!raw.razao_social) messages.push('Razão social é obrigatória.');
    const docCheck = validateDoc(raw.cpf_cnpj || '');
    if (!onlyDigits(raw.cpf_cnpj)) messages.push('CNPJ/CPF é obrigatório.');
    else if (!docCheck.ok) messages.push(`CNPJ/CPF inválido: ${raw.cpf_cnpj}`);
    let docType = docCheck.type || (onlyDigits(raw.cpf_cnpj).length === 11 ? 'CPF' : 'CNPJ');
    if (raw.doc_type) {
      const dt = String(raw.doc_type).toUpperCase().includes('CPF') ? 'CPF' : 'CNPJ';
      if (docCheck.type && dt !== docCheck.type) messages.push(`Tipo de documento (${dt}) não corresponde ao número informado (${docCheck.type}).`);
      docType = dt;
    }
    let dueDay = null;
    if (raw.due_day) {
      const n = Number(String(raw.due_day).replace(/\D/g, ''));
      if (!Number.isInteger(n) || n < 1 || n > 28) messages.push('Dia de vencimento deve ser entre 1 e 28.');
      else dueDay = n;
    }
    let monthlyValue = 0;
    if (raw.monthly_value) {
      const n = parseNumberBR(raw.monthly_value);
      if (n === null || n < 0) messages.push('Valor mensal inválido.');
      else monthlyValue = n;
    }
    const dataAbertura = raw.data_abertura ? normalizeDate(raw.data_abertura) : null;
    if (raw.data_abertura && !dataAbertura) messages.push('Data de abertura inválida.');
    const contratacao = raw.contratacao_date ? normalizeDate(raw.contratacao_date) : null;
    const cobrancaInicio = raw.cobranca_inicio ? normalizeDate(raw.cobranca_inicio) : null;
    const email = raw.email || '';
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) messages.push('E-mail inválido.');
    const emailFin = raw.email_financeiro || '';
    if (emailFin && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailFin)) messages.push('E-mail financeiro inválido.');

    const docDigits = onlyDigits(raw.cpf_cnpj);
    let duplicate = false;
    if (docDigits && docCheck.ok) {
      if (existingDocs.has(docDigits) || seenDocs.has(docDigits)) {
        duplicate = true;
        duplicates += 1;
        messages.push('CNPJ/CPF já cadastrado (duplicado).');
      }
      seenDocs.add(docDigits);
    }

    const record = {
      row: rowNumber,
      valid: messages.length === 0,
      duplicate,
      data: {
        razao_social: raw.razao_social || '',
        nome_fantasia: raw.nome_fantasia || null,
        doc_type: docType,
        cpf_cnpj: docDigits,
        ie: raw.ie || null,
        im: raw.im || null,
        data_abertura: dataAbertura,
        situacao_cadastral: raw.situacao_cadastral || null,
        cnae: raw.cnae || null,
        atividade_economica: raw.atividade_economica || null,
        natureza_juridica: raw.natureza_juridica || null,
        endereco: raw.endereco || null,
        numero: raw.numero || null,
        complemento: raw.complemento || null,
        bairro: raw.bairro || null,
        cidade: raw.cidade || null,
        estado: raw.estado ? raw.estado.toUpperCase().slice(0, 2) : null,
        cep: raw.cep ? onlyDigits(raw.cep).slice(0, 8) || null : null,
        telefone: raw.telefone || null,
        whatsapp: raw.whatsapp || null,
        email: email || null,
        email_financeiro: emailFin || null,
        responsavel: raw.responsavel || null,
        observacoes: raw.observacoes || null,
        status: normalizeStatus(raw.status),
        due_day: dueDay,
        monthly_value: monthlyValue,
        contratacao_date: contratacao,
        cobranca_inicio: cobrancaInicio,
        periodicidade: raw.periodicidade || 'mensal',
        condicoes_especiais: raw.condicoes_especiais || null,
      },
    };
    if (messages.length) errors.push({ row: rowNumber, messages });
    records.push(record);
  }

  return {
    headers,
    mapping: Object.fromEntries(Object.entries(mapping).map(([idx, f]) => [headers[Number(idx)], f])),
    unmatchedHeaders: headers.filter((_, idx) => mapping[idx] === undefined),
    records,
    errors,
    summary: {
      total: records.length,
      valid: records.filter((r) => r.valid).length,
      invalid: records.filter((r) => !r.valid).length,
      duplicates,
    },
  };
}

module.exports = { parseCSV, detectDelimiter, normalizeHeader, mapHeaders, parseClientImport, parseNumberBR, normalizeDate, FIELD_LABELS };
