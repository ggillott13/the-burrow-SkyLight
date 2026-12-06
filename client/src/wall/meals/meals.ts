/**
 * The Groceries & Meals screen's reads, writes and pure parts (the Gillott House;
 * approved mockup gillott-groceries-meals-mockup.html). WallMeals.tsx draws them;
 * test/wall-meals.test.ts checks the pure parts and the server routes.
 *
 * Every write is the wall's own (server/modules/grocery: /items, /items/:id/done|undo,
 * /dinner/:day), from the house's network only, and answers with the screen's whole state.
 */
import { call } from '../../api.ts';

const BASE = '/api/panel/m/grocery';

export type WallGroceryItem = {
  id: string;
  name: string;
  qty_note: string | null;
  added_by: { id: string; name: string } | null;
  done: boolean;
};
export type WallDinnerDay = { day: string; dish: string | null; via: 'phone' | 'voice' | 'wall' | null };
export type WallGroceries = {
  items: WallGroceryItem[];
  quick: string[];
  dinner: { today: string; days: WallDinnerDay[]; recent: string[] };
};

const send = (method: string, body?: unknown): RequestInit =>
  body === undefined ? { method } : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };

export const mealCalls = {
  read: () => call<WallGroceries>(`${BASE}/wall`),
  /** Adding goes through the wall's existing add (it bumps a name already on the list), then the screen reads again. */
  add: async (name: string) => { await call(`${BASE}/items`, send('POST', { name })); return mealCalls.read(); },
  done: (id: string) => call<WallGroceries>(`${BASE}/items/${encodeURIComponent(id)}/done`, send('POST')),
  undo: (id: string) => call<WallGroceries>(`${BASE}/items/${encodeURIComponent(id)}/undo`, send('POST')),
  setDinner: (day: string, dish: string) => call<WallGroceries>(`${BASE}/dinner/${day}`, send('PUT', { dish })),
  clearDinner: (day: string) => call<WallGroceries>(`${BASE}/dinner/${day}`, send('DELETE')),
};

/** Rows the grocery card has room for before "+N more". */
export const GROCERY_ROWS = 9;
/** Days the dinner card shows: tonight and the six after. */
export const DINNER_DAYS = 7;
/** The most letters a grocery name or a dinner may hold on the wall (the dinner table's own limit). */
export const MEAL_MAX = 60;

/** What fits: every item still to get first, then the ticked ones while room is left; the rest counted. */
export function groceryRows(items: readonly WallGroceryItem[], room = GROCERY_ROWS): { rows: WallGroceryItem[]; more: number; toGet: number } {
  const toGet = items.filter((item) => !item.done);
  const got = items.filter((item) => item.done);
  const all = [...toGet, ...got];
  // One row gives way to the "+N more" line when they do not all fit; ticked items, last in line, go first.
  const shown = all.slice(0, all.length > room ? room - 1 : room);
  return { rows: shown, more: all.length - shown.length, toGet: toGet.length };
}

const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const SHORT_DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export type DinnerRow = { day: string; label: string; date: string; dish: string | null; tonight: boolean };

/** The dinner card's rows: "Tonight", "Tomorrow", then weekday names, each with its short date. */
export function dinnerRows(days: readonly WallDinnerDay[], today: string, count = DINNER_DAYS): DinnerRow[] {
  return days.slice(0, count).map((entry, index) => {
    const at = new Date(Date.parse(`${entry.day}T12:00:00Z`));
    const short = `${MONTH[at.getUTCMonth()]} ${at.getUTCDate()}`;
    const tonight = entry.day === today;
    const label = tonight ? 'Tonight' : index === 1 && days[0]?.day === today ? 'Tomorrow' : WEEKDAY[at.getUTCDay()]!;
    const date = tonight || label === 'Tomorrow' ? `${SHORT_DAY[at.getUTCDay()]}, ${short}` : short;
    return { day: entry.day, label, date, dish: entry.dish, tonight };
  });
}

/** "Tuesday, Dec 8" for the sheet's title. */
export function dayTitle(day: string): string {
  const at = new Date(Date.parse(`${day}T12:00:00Z`));
  return `${WEEKDAY[at.getUTCDay()]}, ${MONTH[at.getUTCMonth()]} ${at.getUTCDate()}`;
}

/** The suggestions under the field: the ones that start with what is typed (any case), else all of them. */
export function suggestions(all: readonly string[], typed: string, limit = 6): string[] {
  const start = typed.trim().toLocaleLowerCase('en-US');
  const hits = start ? all.filter((name) => name.toLocaleLowerCase('en-US').startsWith(start)) : all;
  return hits.slice(0, limit);
}
