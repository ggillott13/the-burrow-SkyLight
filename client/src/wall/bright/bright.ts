/**
 * The bright home board's pure parts (no React, no network): whose colour an
 * event wears, the rolling week's days and chips, and the chore chart's rows.
 * BrightHome.tsx draws them; test/bright-home.test.ts checks them.
 */
import type { CalendarEvent, TasksBoard, WallPerson } from '../../api.ts';
import { peopleInTitle } from '../people/match.ts';

/** How many people get their own colour before the palette repeats (design/tokens.css --person-1..6). */
export const PERSON_COLOURS = 6;

/** Days on the home week: today and the six after it. */
export const WEEK_LENGTH = 7;
/** Chips a day shows before "+N more". */
export const DAY_CHIPS = 5;
/** Chore rows the chart shows before "+N more". */
export const CHORE_ROWS = 7;

/** A family member's colour: 'p1'..'p6' by family order, or 'all' for the whole family. */
export type Tint = `p${number}` | 'all';

export function tintFor(personId: string | null, people: readonly Pick<WallPerson, 'id'>[]): Tint {
  if (!personId) return 'all';
  const at = people.findIndex((person) => person.id === personId);
  return at < 0 ? 'all' : `p${(at % PERSON_COLOURS) + 1}`;
}

/** The colour an event wears: the first family member its title names, else the whole family's. */
export function eventTint(event: Pick<CalendarEvent, 'title'>, people: readonly WallPerson[]): Tint {
  const named = peopleInTitle(event.title, people.map((person) => ({ id: person.id, names: person.names?.length ? person.names : [person.name] })));
  return tintFor(named[0] ?? null, people);
}

export function initialOf(name: string): string {
  return Array.from(name.trim())[0]?.toLocaleUpperCase('en-US') ?? '?';
}

/** YYYY-MM-DD plus whole days, at noon UTC so no zone moves the day. */
export function addDay(day: string, n: number): string {
  const at = new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000);
  return at.toISOString().slice(0, 10);
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export type WeekDay = { day: string; dow: string; date: number; today: boolean };

/** Today and the next six days. */
export function rollingWeek(today: string): WeekDay[] {
  return Array.from({ length: WEEK_LENGTH }, (_, index) => {
    const day = addDay(today, index);
    const at = new Date(Date.parse(`${day}T12:00:00Z`));
    return { day, dow: WEEKDAY[at.getUTCDay()]!, date: at.getUTCDate(), today: index === 0 };
  });
}

export type Chip = { id: string; time: string; title: string; tint: Tint };

/** One day's chips: all-day first, then by start; at most DAY_CHIPS, the rest counted. */
export function dayChips(day: string, events: readonly CalendarEvent[], people: readonly WallPerson[], limit = DAY_CHIPS): { chips: Chip[]; more: number } {
  const on = events
    .filter((event) => event.days.includes(day))
    .sort((a, b) => Number(b.all_day) - Number(a.all_day) || (a.start ?? '').localeCompare(b.start ?? '') || a.title.localeCompare(b.title));
  const room = on.length > limit ? limit - 1 : limit;
  const chips = on.slice(0, room).map((event) => ({
    id: `${event.id}@${day}`,
    time: event.all_day ? 'All day' : (event.start_label ?? ''),
    title: event.title,
    tint: eventTint(event, people),
  }));
  return { chips, more: on.length - chips.length };
}

/** A chore chart cell: done, still to do, or not this kid's (not on their list today). */
export type Cell = 'done' | 'todo' | 'off';
export type ChoreKid = { id: string; name: string; initial: string; tint: Tint; balance: number | null };
export type ChoreRow = { name: string; cells: Cell[] };

/** The chart: one column per list on the board, one row per chore name in the order they first appear. */
export function choreChart(board: TasksBoard | null | undefined, people: readonly Pick<WallPerson, 'id'>[], limit = CHORE_ROWS): { kids: ChoreKid[]; rows: ChoreRow[]; more: number } {
  const lists = board?.lists ?? [];
  const kids = lists.map((list) => ({
    id: list.id,
    name: list.name,
    initial: initialOf(list.name),
    tint: tintFor(list.id, people),
    balance: list.koin ? list.koin.balance : null,
  }));
  const names: string[] = [];
  for (const list of lists) for (const item of list.items) if (!names.includes(item.name)) names.push(item.name);
  const all = names.map((name) => ({
    name,
    cells: lists.map((list): Cell => {
      // Every item on a kid's list is theirs (a rotating chore is only on the list of whoever's turn it is);
      // a chore done in parts (morning and evening) is done once every part is.
      const items = list.items.filter((entry) => entry.name === name);
      if (items.length === 0) return 'off';
      return items.every((entry) => entry.done) ? 'done' : 'todo';
    }),
  }));
  const room = all.length > limit ? limit - 1 : limit;
  return { kids, rows: all.slice(0, room), more: all.length - Math.min(all.length, room) };
}

/** "Saturday, December 5" in the house's zone. */
export function longDate(now: Date, zone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric' }).format(now);
}
