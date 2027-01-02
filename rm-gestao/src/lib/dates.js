'use strict';

function pad(n) {
  return String(n).padStart(2, '0');
}

// Data local no fuso do servidor (YYYY-MM-DD)
function todayISO(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function nowTime() {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isValidDateStr(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function addDays(dateStr, days) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Number(days)));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function diffDays(dateA, dateB) {
  // dateA - dateB em dias
  const a = Date.parse(`${dateA}T00:00:00Z`);
  const b = Date.parse(`${dateB}T00:00:00Z`);
  return Math.round((a - b) / 86400000);
}

function competenceOf(dateStr) {
  return String(dateStr).slice(0, 7);
}

function isValidCompetence(c) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(c || ''));
}

function addMonthsCompetence(competence, months) {
  const [y, m] = competence.split('-').map(Number);
  const total = y * 12 + (m - 1) + Number(months);
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${pad(nm)}`;
}

function monthRange(competence) {
  const [y, m] = competence.split('-').map(Number);
  const start = `${y}-${pad(m)}-01`;
  const endDate = new Date(Date.UTC(y, m, 0));
  const end = `${endDate.getUTCFullYear()}-${pad(endDate.getUTCMonth() + 1)}-${pad(endDate.getUTCDate())}`;
  return { start, end };
}

// Due date within month; if day exceeds month length, use last day (schema limits day<=28 for fees, boletos can be any day).
function dueDateFor(competence, dueDay) {
  const [y, m] = competence.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const day = Math.min(Math.max(Number(dueDay) || 10, 1), last);
  return `${y}-${pad(m)}-${pad(day)}`;
}

module.exports = { todayISO, nowTime, addDays, diffDays, isValidDateStr, competenceOf, isValidCompetence, addMonthsCompetence, monthRange, dueDateFor, pad };
