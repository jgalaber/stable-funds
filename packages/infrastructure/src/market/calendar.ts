// Regular sessions and published exceptional closures, 1990–2100.
// Sources and forward-calendar limitations are documented in HISTORICAL_DATA.md.
export const CALENDAR_REVISION = 'NYSE-1990-2100-as-known-2026-12-09';
const DAY = 86_400_000;
const exceptionalClosures: Readonly<Record<string, true>> = { '1994-04-27': true, '2001-09-11': true, '2001-09-12': true, '2001-09-13': true, '2001-09-14': true, '2004-06-11': true, '2007-01-02': true, '2012-10-29': true, '2012-10-30': true, '2018-12-05': true, '2025-01-09': true };
const specialCloseMinutes: Readonly<Record<string, number>> = {
  '1990-12-24': 840, '1991-12-24': 840, '1992-12-24': 840,
  '1994-02-11': 870, '1996-01-08': 840, '1997-10-27': 930,
  '1996-12-24': 780, '1997-12-24': 780, '1998-12-24': 780, '1999-12-24': 780,
  '1997-12-26': 780, '2003-12-26': 780, '2005-06-01': 956,
};
export function parseSession(session: string): Date {
  const date = new Date(`${session}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(session) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== session) throw new Error(`Invalid session: ${session}`);
  const year = date.getUTCFullYear();
  if (year < 1990 || year > 2100) throw new Error(`NYSE calendar supports 1990–2100: ${session}`);
  return date;
}
function iso(date: Date): string { return date.toISOString().slice(0, 10); }
function dayOf(year: number, month: number, day: number): string { return iso(new Date(Date.UTC(year, month - 1, day))); }
function nthWeekday(year: number, month: number, weekday: number, nth: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1));
  return dayOf(year, month, 1 + (weekday - first.getUTCDay() + 7) % 7 + 7 * (nth - 1));
}
function observed(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCDay() === 6) date.setUTCDate(day - 1);
  if (date.getUTCDay() === 0) date.setUTCDate(day + 1);
  return iso(date);
}
function goodFriday(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return dayOf(year, Math.floor(n / 31), n % 31 - 1);
}
const holidayCache = new Map<number, ReadonlySet<string>>();
function holidays(year: number): ReadonlySet<string> {
  const cached = holidayCache.get(year); if (cached) return cached;
  const lastMay = new Date(Date.UTC(year, 5, 0));
  const result = new Set([dayOf(year, 1, 1), nthWeekday(year, 2, 1, 3), goodFriday(year), dayOf(year, 5, lastMay.getUTCDate() - (lastMay.getUTCDay() + 6) % 7), observed(year, 7, 4), nthWeekday(year, 9, 1, 1), nthWeekday(year, 11, 4, 4), observed(year, 12, 25)]);
  // New Year on Saturday is NOT observed on the preceding Friday by NYSE.
  if (new Date(Date.UTC(year, 0, 1)).getUTCDay() === 0) result.add(dayOf(year, 1, 2));
  if (year >= 1998) result.add(nthWeekday(year, 1, 1, 3));
  if (year >= 2022) result.add(observed(year, 6, 19));
  holidayCache.set(year, result); return result;
}
export function isNyseSession(session: string): boolean {
  const date = parseSession(session), weekday = date.getUTCDay();
  return weekday !== 0 && weekday !== 6 && !holidays(date.getUTCFullYear()).has(session) && exceptionalClosures[session] !== true;
}
export function nextNyseSession(session: string): string {
  const date = parseSession(session);
  do { date.setUTCDate(date.getUTCDate() + 1); } while (!isNyseSession(iso(date)));
  return iso(date);
}
export function nyseSessions(start: string, end: string): string[] {
  const first = parseSession(start), last = parseSession(end); const result: string[] = [];
  if (first > last) throw new Error('Calendar start exceeds end');
  for (let time = first.getTime(); time <= last.getTime(); time += DAY) { const session = iso(new Date(time)); if (isNyseSession(session)) result.push(session); }
  return result;
}
export function nyseCloseMinutes(session: string): number {
  if (!isNyseSession(session)) throw new Error(`Not an NYSE session: ${session}`);
  if (specialCloseMinutes[session] !== undefined) return specialCloseMinutes[session];
  const date = parseSession(session), year = date.getUTCFullYear(), month = date.getUTCMonth() + 1, day = date.getUTCDate(), weekday = date.getUTCDay();
  if (year >= 1992 && session === dayOf(year, 11, Number(nthWeekday(year, 11, 4, 4).slice(8)) + 1)) return year === 1992 ? 840 : 780;
  if (year >= 1999 && month === 12 && day === 24 && weekday <= 4) return 780;
  if (year >= 1995 && month === 7 && day === 3 && ([1, 2, 4].includes(weekday) || (year >= 2013 && weekday === 3))) return 780;
  if (year >= 1996 && year < 2013 && month === 7 && day === 5 && weekday === 5) return 780;
  return 960;
}
const newYorkHour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' });
export function nyseCloseInstant(session: string): string {
  const midnight = parseSession(session).getTime();
  // Probe at 12 UTC: no DST transition occurs between this probe and the close.
  const localHour = Number(newYorkHour.format(new Date(midnight + 12 * 3_600_000)));
  return new Date(midnight + (12 - localHour) * 3_600_000 + nyseCloseMinutes(session) * 60_000).toISOString();
}
export function parseAsOf(asOf: string): number {
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(asOf) || !Number.isFinite(Date.parse(asOf))) throw new Error('asOf must be an explicit ISO instant with timezone');
  return Date.parse(asOf);
}
export function isFinalClose(session: string, asOf: string): boolean { return isNyseSession(session) && Date.parse(nyseCloseInstant(session)) <= parseAsOf(asOf); }
export function isCompleteMonthEnd(session: string, asOf: string): boolean {
  return isFinalClose(session, asOf) && nextNyseSession(session).slice(0, 7) !== session.slice(0, 7);
}
export function latestCompleteSession(asOf: string): string {
  const time = parseAsOf(asOf); const date = new Date(time);
  let session = iso(date);
  while (!isFinalClose(session, asOf)) { date.setUTCDate(date.getUTCDate() - 1); session = iso(date); }
  return session;
}
