import type { Slot } from '../settings';
import type { StoreHours } from '../types-store';

const DAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
// Brazilian weeks start on Monday on a menu board.
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

const hour = (value: string) => (value.slice(3, 5) === '00' ? `${Number(value.slice(0, 2))}h` : `${Number(value.slice(0, 2))}h${value.slice(3, 5)}`);
const minutesOf = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));

// "Seg a Dom: 11h às 23h" — consecutive days with the same hours are written as one line.
export function weeklyLines(slots: Slot[]): string[] {
  const byDay = new Map<number, string>();
  DAY_ORDER.forEach(day => {
    const ranges = slots.filter(slot => slot.day === day).sort((a, b) => a.start.localeCompare(b.start)).map(slot => `${hour(slot.start)} às ${hour(slot.end)}`);
    if (ranges.length > 0) byDay.set(day, ranges.join(' e '));
  });
  const runs: { days: number[]; text: string }[] = [];
  DAY_ORDER.forEach(day => {
    const text = byDay.get(day);
    if (text === undefined) return;
    const last = runs[runs.length - 1];
    const previous = last ? last.days[last.days.length - 1] : undefined;
    if (last && last.text === text && previous !== undefined && DAY_ORDER.indexOf(previous) === DAY_ORDER.indexOf(day) - 1) last.days.push(day);
    else runs.push({ days: [day], text });
  });
  return runs.map(run => {
    const names = run.days.map(day => DAY_SHORT[day]);
    const label = names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} e ${names[1]}` : `${names[0]} a ${names[names.length - 1]}`;
    return `${label}: ${run.text}`;
  });
}

// Weekday (0 = Sunday), minutes since midnight and calendar day of an instant in the restaurant's time zone (same rule as the API).
export function localClock(date: Date, timeZone: string): { weekday: number; minutes: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
    const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
    return { weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')), minutes: Number(get('hour')) * 60 + Number(get('minute')) };
  } catch { return { weekday: date.getDay(), minutes: date.getHours() * 60 + date.getMinutes() }; }
}

// "Abre hoje às 18h" / "Abre amanhã às 11h" / "Abre Sex às 11h": only for restaurants that follow a weekly schedule.
export function nextOpening(hours: StoreHours, now: Date): string | null {
  if (hours.mode !== 'SCHEDULE' || hours.weekly.length === 0) return null;
  const clock = localClock(now, hours.timezone);
  for (let ahead = 0; ahead < 7; ahead += 1) {
    const day = (clock.weekday + ahead) % 7;
    const starts = hours.weekly.filter(slot => slot.day === day && (ahead > 0 || minutesOf(slot.start) > clock.minutes)).map(slot => slot.start).sort();
    if (starts.length > 0) return `Abre ${ahead === 0 ? 'hoje' : ahead === 1 ? 'amanhã' : DAY_SHORT[day]} às ${hour(starts[0])}`;
  }
  return null;
}

// What the header shows next to the green/red dot.
export function openLabel(open: boolean, hours: StoreHours, now: Date): { text: string; detail: string | null } {
  return open ? { text: 'Aberto agora', detail: null } : { text: 'Fechado', detail: nextOpening(hours, now) };
}
