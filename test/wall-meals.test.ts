/**
 * Groceries & Meals on the kitchen wall (the Gillott House): the grocery
 * module's wall routes and the screen's pure parts. Every name here is made up.
 *
 *   read     one read carries the list (to get, then ticked in the last two hours), quick adds and the dinner window
 *   tick     anyone at the wall ticks an item, and can put it back for two hours; each is audited
 *   dinner   anyone at the wall sets or clears a day's dinner, via 'wall' with nobody named; a bad dish is refused
 *   fence    every wall write answers only the house's network
 *   export   a wall dinner survives the export and reads back as a wall dinner
 *   screen   the grocery rows budget, the dinner rows' words, the suggestions
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';
import { rid } from '../server/lib/ids.ts';
import { seedUsers, userId } from '../server/seed.ts';
import { exportDinners, readDinners } from '../server/modules/grocery/dinner.ts';
import type { RestorePeople } from '../server/module.ts';
import { dinnerRows, groceryRows, suggestions, type WallGroceries, type WallGroceryItem } from '../client/src/wall/meals/meals.ts';

type App = ReturnType<typeof createApp>;
const PANEL = '/api/panel/m/grocery';
let tmp: string;
// Under test an unset BURROW_WALL_NETS is closed (server/lib/nets.ts); the wall here is the host's own loopback.
const NETS_BEFORE = process.env.BURROW_WALL_NETS;
beforeAll(() => { tmp = mkdtempSync(join(tmpdir(), 'burrow-wall-meals-')); process.env.BURROW_WALL_NETS = '127.0.0.1'; });
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
  if (NETS_BEFORE === undefined) delete process.env.BURROW_WALL_NETS;
  else process.env.BURROW_WALL_NETS = NETS_BEFORE;
});

function freshApp(): App {
  const app = createApp(join(tmp, `${rid('meals')}.sqlite`));
  seedUsers(app.db);
  return app;
}

function wall(app: App, path: string, method = 'GET', body?: unknown, ip = '127.0.0.1'): Promise<Response> {
  const headers: Record<string, string> = { host: 'burrow.local' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.fetch(new Request(`http://burrow.local${PANEL}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), ip);
}
const read = async (app: App) => (await (await wall(app, '/wall')).json()) as WallGroceries;
const add = async (app: App, name: string) => (await (await wall(app, '/items', 'POST', { name })).json()) as { id: string };
const actions = (app: App) => app.db.query<{ action: string }, []>("SELECT action FROM audit_log WHERE action LIKE 'grocery.%' ORDER BY rowid").all().map((r) => r.action);

describe('read', () => {
  test('the list, quick adds and the dinner window in one read', async () => {
    const app = freshApp();
    await add(app, 'Oat milk');
    const state = await read(app);
    expect(state.items).toEqual([{ id: expect.any(String), name: 'Oat milk', qty_note: null, added_by: null, done: false }]);
    expect(state.dinner.days.length).toBe(8);
    expect(state.dinner.days[0]!.day).toBe(state.dinner.today);
    expect(Array.isArray(state.quick)).toBe(true);
  });

  test('an item a family member added names them; a guest is never named', async () => {
    const app = freshApp();
    const parent = userId('Alex');
    const at = new Date().toISOString();
    app.db.query(`INSERT INTO grocery_items (id, name, norm_name, qty_note, state, added_by, created_at, resolved_at) VALUES ('gri_a', 'Rice', 'rice', NULL, 'active', ?, ?, NULL)`).run(parent, at);
    const guest = rid('usr');
    app.db.query(`INSERT INTO users (id, slug, name, role, auth_kind, secret_hash, glyph, created_at) VALUES (?, 'visitor', 'Visitor', 'guest', 'password', 'x', 'V', ?)`).run(guest, at);
    app.db.query(`INSERT INTO grocery_items (id, name, norm_name, qty_note, state, added_by, created_at, resolved_at) VALUES ('gri_b', 'Limes', 'limes', NULL, 'active', ?, ?, NULL)`).run(guest, at);
    const items = (await read(app)).items;
    expect(items.find((i) => i.name === 'Rice')!.added_by).toEqual({ id: parent, name: 'Alex' });
    expect(items.find((i) => i.name === 'Limes')!.added_by).toBeNull();
  });
});

describe('tick', () => {
  test('tick, then put back, each audited; a stale or unknown id is refused', async () => {
    const app = freshApp();
    const { id } = await add(app, 'Basil');
    const done = (await (await wall(app, `/items/${id}/done`, 'POST')).json()) as WallGroceries;
    expect(done.items).toEqual([expect.objectContaining({ id, done: true })]);
    expect((await wall(app, `/items/${id}/done`, 'POST')).status).toBe(404);
    const back = (await (await wall(app, `/items/${id}/undo`, 'POST')).json()) as WallGroceries;
    expect(back.items).toEqual([expect.objectContaining({ id, done: false })]);
    expect((await wall(app, `/items/${id}/undo`, 'POST')).status).toBe(404);
    expect((await wall(app, '/items/nobody/done', 'POST')).status).toBe(404);
    expect(actions(app)).toEqual(['grocery.panel.item.add', 'grocery.panel.item.done', 'grocery.panel.item.undo']);
  });

  test('a tick older than two hours leaves the wall and cannot be put back', async () => {
    const app = freshApp();
    const { id } = await add(app, 'Flour');
    await wall(app, `/items/${id}/done`, 'POST');
    app.db.query('UPDATE grocery_items SET resolved_at = ? WHERE id = ?').run(new Date(Date.now() - 3 * 3600_000).toISOString(), id);
    expect((await read(app)).items).toEqual([]);
    expect((await wall(app, `/items/${id}/undo`, 'POST')).status).toBe(404);
    expect((await read(app)).quick).toEqual(['Flour']);
  });
});

describe('dinner', () => {
  test('set at the wall: via wall, nobody named; cleared; audited without the dish', async () => {
    const app = freshApp();
    const today = (await read(app)).dinner.today;
    const set = (await (await wall(app, `/dinner/${today}`, 'PUT', { dish: 'Lentil soup' })).json()) as WallGroceries;
    expect(set.dinner.days[0]).toEqual({ day: today, dish: 'Lentil soup', via: 'wall' });
    expect(app.db.query<{ set_by: string | null }, [string]>('SELECT set_by FROM grocery_dinners WHERE day = ?').get(today)).toEqual({ set_by: null });
    const cleared = (await (await wall(app, `/dinner/${today}`, 'DELETE')).json()) as WallGroceries;
    expect(cleared.dinner.days[0]!.dish).toBeNull();
    const audits = app.db.query<{ action: string; meta: string }, []>("SELECT action, meta FROM audit_log WHERE action LIKE 'grocery.dinner.%' ORDER BY rowid").all();
    expect(audits.map((a) => a.action)).toEqual(['grocery.dinner.set', 'grocery.dinner.clear']);
    expect(audits.map((a) => a.meta).join(' ')).not.toContain('Lentil');
  });

  test('a dish that is empty or too long, or a day outside the window, is refused', async () => {
    const app = freshApp();
    const today = (await read(app)).dinner.today;
    expect((await wall(app, `/dinner/${today}`, 'PUT', { dish: '  ' })).status).toBe(400);
    expect((await wall(app, `/dinner/${today}`, 'PUT', { dish: 'x'.repeat(61) })).status).toBe(400);
    expect((await wall(app, '/dinner/2001-01-01', 'PUT', { dish: 'Soup' })).status).toBe(400);
  });

  test('the table still refuses a phone line with nobody, and a wall line with someone', () => {
    const app = freshApp();
    const at = new Date().toISOString();
    expect(() => app.db.query("INSERT INTO grocery_dinners (day, dish, via, set_by, set_at) VALUES ('2030-01-01', 'Soup', 'phone', NULL, ?)").run(at)).toThrow();
    expect(() => app.db.query("INSERT INTO grocery_dinners (day, dish, via, set_by, set_at) VALUES ('2030-01-02', 'Soup', 'wall', ?, ?)").run(userId('Alex'), at)).toThrow();
  });
});

describe('fence', () => {
  test('every wall write answers only the house\'s network', async () => {
    const app = freshApp();
    const { id } = await add(app, 'Salt');
    const today = (await read(app)).dinner.today;
    for (const [path, method, body] of [[`/items/${id}/done`, 'POST'], [`/dinner/${today}`, 'PUT', { dish: 'Soup' }], [`/dinner/${today}`, 'DELETE']] as const) {
      expect((await wall(app, path, method, body, '203.0.113.9')).status).toBe(403);
    }
    expect((await read(app)).items[0]!.done).toBe(false);
  });
});

describe('export', () => {
  test('a wall dinner is kept by the export and read back as a wall dinner', async () => {
    const app = freshApp();
    const today = (await read(app)).dinner.today;
    await wall(app, `/dinner/${today}`, 'PUT', { dish: 'Fish tacos' });
    const [file] = exportDinners(app.db);
    expect(file!.content).toContain('Fish tacos');
    expect(file!.content).toContain('- Set at the kitchen wall');
    const rows = readDinners(file!.content!, { list: [] } as unknown as RestorePeople);
    expect(rows).toEqual([{ day: today, dish: 'Fish tacos', via: 'wall', set_by: null, set_at: expect.any(String) }]);
  });
});

describe('screen', () => {
  const item = (name: string, done = false): WallGroceryItem => ({ id: name, name, qty_note: null, added_by: null, done });
  test('everything to get first; ticked items give way; the rest counted', () => {
    const items = [item('a', true), item('b'), item('c'), item('d', true)];
    expect(groceryRows(items, 9)).toEqual({ rows: [item('b'), item('c'), item('a', true), item('d', true)], more: 0, toGet: 2 });
    const many = Array.from({ length: 12 }, (_, i) => item(`i${i}`, i > 8));
    const fit = groceryRows(many, 9);
    expect(fit.rows).toHaveLength(8);
    expect(fit.rows.every((r) => !r.done)).toBe(true);
    expect(fit.more).toBe(4);
  });
  test('Tonight, Tomorrow, then weekdays with short dates', () => {
    const days = ['2026-12-05', '2026-12-06', '2026-12-07'].map((day) => ({ day, dish: null, via: null }));
    expect(dinnerRows(days, '2026-12-05').map((r) => [r.label, r.date, r.tonight])).toEqual([
      ['Tonight', 'Sat, Dec 5', true], ['Tomorrow', 'Sun, Dec 6', false], ['Monday', 'Dec 7', false],
    ]);
  });
  test('suggestions start with what is typed, in any case', () => {
    expect(suggestions(['Apples', 'apple juice', 'Bread'], 'APP')).toEqual(['Apples', 'apple juice']);
    expect(suggestions(['A', 'B'], '')).toEqual(['A', 'B']);
  });
});
