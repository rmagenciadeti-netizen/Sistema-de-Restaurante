import type { StoreData } from '../types-store';
import { ERRORS } from './messages';
import { localClock } from './hours';

const pad = (value: number) => String(value).padStart(2, '0');
// Value of an <input type="datetime-local"> for an instant, in the browser's own time zone.
export const localInput = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
const minutesOf = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));

// Calendar day (YYYY-MM-DD) of an instant in the restaurant's time zone.
function storeDay(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
    const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch { return localInput(date).slice(0, 10); }
}

// The same rules the API applies to a scheduled order (decideSchedule), so the customer is told before sending. '' = fine.
export function scheduleProblem(data: Pick<StoreData, 'scheduling' | 'hours'>, scheduledAt: string, now = Date.now()): string {
  if (!scheduledAt) return 'Escolha a data e o horário do agendamento.';
  const date = new Date(scheduledAt);
  if (Number.isNaN(date.getTime())) return 'Data e horário inválidos.';
  const { scheduling: rules, hours } = data;
  if (date.getTime() < now + 5 * 60_000) return ERRORS.SCHEDULE_TOO_SOON;
  if (date.getTime() > now + (rules.maxDaysAhead > 0 ? rules.maxDaysAhead : 30) * 86_400_000) return ERRORS.SCHEDULE_TOO_FAR;
  const clock = localClock(date, hours.timezone);
  const day = storeDay(date, hours.timezone);
  if (rules.blockedFrom && rules.blockedTo && day >= rules.blockedFrom && day <= rules.blockedTo) return ERRORS.SCHEDULE_BLOCKED;
  if (rules.slots.length > 0 && !rules.slots.some(slot => slot.day === clock.weekday && clock.minutes >= minutesOf(slot.start) && clock.minutes <= minutesOf(slot.end))) return ERRORS.SCHEDULE_OUTSIDE_SLOTS;
  return '';
}
