import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentPerson } from '../../actor.ts';
import type { Actor } from '../../auth.ts';
import { audit } from '../../audit.ts';
import type { DB } from '../../db.ts';
import { maskGuest, guestVisible } from '../../lib/guests.ts';
import { isDemoMode } from '../../demo/index.ts';
import { badRequest, forbidden, json, notFound } from '../../lib/http.ts';
import { inNets } from '../../lib/nets.ts';
import { now, rid } from '../../lib/ids.ts';
import { encodeMarker } from '../../lib/marker.ts';
import { refusePatHouseToken } from '../../lib/pat.ts';
import { completeFolder, exactKeys, fileText, folderEntries, markerRowsByLine, nonBlank, nonBlankTextOrNull, nullable, remapUser, validIso } from '../../lib/restore.ts';
import type {
  BurrowModule,
  Ctx,
  ExportFile,
  PanelApiCtx,
  RestorePeople,
  ViewCtx,
} from '../../module.ts';
import { DINNER_FILE, clearWallDinner, dinnerRoutes, exportDinners, insertDinners, panelDinner, readDinners, setWallDinner, wallDinnerState } from './dinner.ts';

const PANEL_ACTOR = {
  kind: 'agent',
  id: 'panel',
  name: 'Kitchen panel',
  scopes: [],
} as const satisfies Actor;

type GroceryPanelItem = {
  id: string;
  name: string;
  qty_note: string | null;
};

export function norm(name: string): string {
  return name.toLowerCase().trim().replace(/\s+/g, ' ');
}

/** Shared parent/member intake. The caller's audit participates in the same transaction. */
export function addGroceryItem(db: DB, userId: string, input: { name: unknown; qty_note?: unknown },
  recordAudit: (action: string, id: string, meta: { user: string }) => void) {
  const name = itemName(input.name), normName = norm(name), note = qtyNote(input.qty_note), createdAt = now();
  return db.transaction(() => {
    const existing = db.query<{ id: string }, [string]>(
      `SELECT id FROM grocery_items WHERE state='active' AND norm_name=? ORDER BY created_at,id LIMIT 1`,
    ).get(normName);
    if (existing) {
      db.query(`INSERT INTO grocery_item_requests(item_id,user_id,created_at) VALUES(?,?,?)
        ON CONFLICT(item_id,user_id) DO NOTHING`).run(existing.id, userId, createdAt);
      recordAudit('grocery.item.bump', existing.id, { user: userId });
      return intakeItem(db, existing.id, userId)!;
    }
    const id = rid('gri');
    db.query(`INSERT INTO grocery_items(id,name,norm_name,qty_note,state,added_by,created_at,resolved_at)
      VALUES(?,?,?,?,'active',?,?,NULL)`).run(id, name, normName, note, userId, createdAt);
    recordAudit('grocery.item.add', id, { user: userId });
    return intakeItem(db, id, userId)!;
  }).immediate();
}

function personFor(ctx: Ctx): string {
  return ctx.actor.kind === 'user'
    ? ctx.actor.user.id
    : agentPerson(ctx.db, ctx.actor, null);
}

function objectValue(
  value: unknown,
  message = 'a grocery item is required',
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw badRequest(message);
  }
  return value as Record<string, unknown>;
}

function itemName(value: unknown): string {
  if (typeof value !== 'string') throw badRequest('name is required');
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name) throw badRequest('name is required');
  return name;
}

function qtyNote(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw badRequest('qty_note must be text');
  return value.trim() || null;
}

type IntakeRow = {
  id: string;
  name: string;
  qty_note: string | null;
  added_by_name: string | null;
  added_by: string | null;
  created_at: string;
};

function withRequesters(db: DB, item: IntakeRow, viewerId: string) {
  const { added_by, ...shared } = item;
  return {
    ...shared,
    added_by_name: maskGuest(db, { id: added_by, name: item.added_by_name }, viewerId, 'the house').name ?? 'the house',
    requesters: db
      // guests: filtered by helper: guest identities are visible only to their own viewer
      .query<{ id: string; name: string }, [string]>(
        `SELECT u.id, u.name FROM grocery_item_requests r
          JOIN users u ON u.id = r.user_id
         WHERE r.item_id = ? ORDER BY u.sort, u.name`,
      )
      .all(item.id)
      .filter((person) => guestVisible(db, person.id, viewerId))
      .map((person) => maskGuest(db, person, viewerId).name),
  };
}

function intakeItem(db: DB, id: string, viewerId: string) {
  const item = db
    // guests: filtered by helper: guest identities are visible only to their own viewer
    .query<IntakeRow, [string]>(
      `SELECT i.id, i.name, i.qty_note, adder.name AS added_by_name, i.created_at, i.added_by
         FROM grocery_items i
         LEFT JOIN users adder ON adder.id = i.added_by
        WHERE i.id = ? AND i.state = 'active'`,
    )
    .get(id);
  return item ? withRequesters(db, item, viewerId) : null;
}

function intake(db: DB, viewerId: string) {
  return db
    // guests: filtered by helper: guest identities are visible only to their own viewer
    .query<IntakeRow, []>(
      `SELECT i.id, i.name, i.qty_note, adder.name AS added_by_name, i.created_at, i.added_by
         FROM grocery_items i
         LEFT JOIN users adder ON adder.id = i.added_by
        WHERE i.state = 'active'
        ORDER BY i.created_at, i.id`,
    )
    .all()
    .map((item) => withRequesters(db, item, viewerId));
}

function historyNames(db: DB): string[] {
  const rows = db
    .query<{ norm_name: string }, []>(
      `SELECT norm_name FROM grocery_items
        WHERE resolved_at IS NOT NULL
        ORDER BY resolved_at DESC`,
    )
    .all();
  return [...new Set(rows.map(({ norm_name }) => norm_name))].slice(0, 50);
}

function state(ctx: Ctx) {
  const userId = personFor(ctx);
  return {
    viewer: { user_id: userId },
    items: intake(ctx.db, userId),
    history_names: historyNames(ctx.db),
  };
}

function widget(ctx: ViewCtx) {
  const needs = ctx.db
    .query<{ n: number }, []>("SELECT COUNT(*) AS n FROM grocery_items WHERE state = 'active'")
    .get()!.n;
  return { needs };
}

const DEMO_GROCERY_ITEMS: GroceryPanelItem[] = [
  { id: 'demo_gri_1', name: 'Organic whole milk', qty_note: '2 gallons' },
  { id: 'demo_gri_2', name: 'Sourdough loaf', qty_note: '1 loaf' },
  { id: 'demo_gri_3', name: 'Honeycrisp apples', qty_note: '6' },
  { id: 'demo_gri_4', name: 'Crispy taco shells', qty_note: '2 boxes' },
];

function panel(ctx: ViewCtx) {
  const needs = panelItems(ctx.db).length;
  // Tonight's and the next seven days' dinners (dinner.ts), only when one is set.
  const dinner = panelDinner(ctx);
  return dinner ? { needs, dinner } : { needs };
}

function panelItems(db: DB): GroceryPanelItem[] {
  const rows = db
    .query<GroceryPanelItem, []>(
      `SELECT id, name, qty_note FROM grocery_items
        WHERE state = 'active' ORDER BY created_at, id`,
    )
    .all();
  if (rows.length === 0 && isDemoMode()) {
    const anyRow = db.query<{ one: number }, []>('SELECT 1 AS one FROM grocery_items LIMIT 1').get();
    if (!anyRow) return DEMO_GROCERY_ITEMS;
  }
  return rows;
}

function panelState(db: DB) {
  const items = panelItems(db);
  return { needs: items.length, items };
}

function panelItem(db: DB, id: string): GroceryPanelItem {
  return db
    .query<GroceryPanelItem, [string]>(
      `SELECT id, name, qty_note FROM grocery_items
        WHERE id = ? AND state = 'active'`,
    )
    .get(id)!;
}

function auditPanel(
  db: DB,
  action: string,
  target: string,
  meta: Record<string, unknown>,
): void {
  audit(db, PANEL_ACTOR, action, target, meta);
}

// ---------------------------------------------------------------- the Groceries & Meals screen (the Gillott House)

/** How long a ticked item stays on the wall's list, struck through, so a wrong tap can be undone. */
export const WALL_UNDO_MS = 2 * 60 * 60 * 1000;
/** How many bought-before names the screen offers as quick adds. */
export const WALL_QUICK = 8;

/** A wall write, from the house's own network only (BURROW_WALL_NETS), as the note and Pat's doors are. */
function wallOnly(ctx: PanelApiCtx): void {
  if (!inNets(ctx.ip, process.env.BURROW_WALL_NETS)) throw forbidden('the grocery list is changed only at the kitchen wall');
}

export type WallGroceryItem = {
  id: string;
  name: string;
  qty_note: string | null;
  /** Who put it on the list, by first name; null when the wall or Pat did, or a guest (a guest is never named here). */
  added_by: { id: string; name: string } | null;
  done: boolean;
};

/** The screen's list: everything still to get, then what was ticked in the last WALL_UNDO_MS, newest tick last. */
function wallItems(db: DB, at: number): WallGroceryItem[] {
  const since = new Date(at - WALL_UNDO_MS).toISOString();
  const rows = db
    // guests: filtered by helper: each adder's name goes through maskGuest below; the wall's viewer is nobody, so a guest is never named
    .query<{ id: string; name: string; qty_note: string | null; adder_id: string | null; adder_name: string | null; state: string }, [string]>(
      `SELECT i.id, i.name, i.qty_note, u.id AS adder_id, u.name AS adder_name, i.state
         FROM grocery_items i LEFT JOIN users u ON u.id = i.added_by
        WHERE i.state = 'active' OR (i.state = 'done' AND i.resolved_at >= ?)
        ORDER BY CASE i.state WHEN 'active' THEN 0 ELSE 1 END, COALESCE(i.resolved_at, i.created_at), i.created_at, i.id`,
    )
    .all(since);
  return rows.map((row) => {
    // THE ONE NAME SEAM: a guest comes back with no id, and is then nobody here.
    const adder = row.adder_id && row.adder_name ? maskGuest(db, { id: row.adder_id, name: row.adder_name }, null) : null;
    return {
      id: row.id,
      name: row.name,
      qty_note: row.qty_note,
      added_by: adder && adder.id && adder.name ? { id: adder.id, name: adder.name } : null,
      done: row.state === 'done',
    };
  });
}

/** Quick adds: the names bought before, newest first, as the family last wrote them, minus what is already on the list. */
function wallQuick(db: DB): string[] {
  const rows = db
    .query<{ name: string; norm_name: string }, []>(
      `SELECT name, norm_name FROM grocery_items WHERE resolved_at IS NOT NULL ORDER BY resolved_at DESC`,
    )
    .all();
  const onList = new Set(
    db.query<{ norm_name: string }, []>("SELECT norm_name FROM grocery_items WHERE state = 'active'").all().map((r) => r.norm_name),
  );
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.norm_name) || onList.has(row.norm_name)) continue;
    seen.add(row.norm_name);
    out.push(row.name);
    if (out.length === WALL_QUICK) break;
  }
  return out;
}

/** GET /api/panel/m/grocery/wall: everything the Groceries & Meals screen draws, in one read. */
export function wallGroceries(db: DB, at = Date.now()) {
  return { items: wallItems(db, at), quick: wallQuick(db), dinner: wallDinnerState(db) };
}
export type WallGroceries = ReturnType<typeof wallGroceries>;

const WALL_ITEM_PATH = /^\/items\/([A-Za-z0-9_-]{1,80})\/(done|undo)$/;
const WALL_DINNER_PATH = /^\/dinner\/([0-9]{4}-[0-9]{2}-[0-9]{2})$/;

async function panelBody(ctx: PanelApiCtx): Promise<Record<string, unknown>> {
  return objectValue(await ctx.body());
}

async function panelApi(ctx: PanelApiCtx): Promise<Response | null> {
  if (ctx.method === 'GET' && ctx.subPath === '/state') {
    return json(panelState(ctx.db));
  }

  if (ctx.method === 'POST' && ctx.subPath === '/items') {
    const body = await panelBody(ctx);
    const name = itemName(body.name);
    const normName = norm(name);
    const note = qtyNote(body.qty_note);
    const createdAt = now();

    const item = ctx.db.transaction(() => {
      const existing = ctx.db
        .query<{ id: string }, [string]>(
          `SELECT id FROM grocery_items
            WHERE state = 'active' AND norm_name = ?
            ORDER BY created_at, id LIMIT 1`,
        )
        .get(normName);
      if (existing) {
        auditPanel(ctx.db, 'grocery.panel.item.bump', existing.id, {});
        return panelItem(ctx.db, existing.id);
      }

      const id = rid('gri');
      ctx.db.query(
        `INSERT INTO grocery_items
           (id, name, norm_name, qty_note, state, added_by, created_at, resolved_at)
         VALUES (?, ?, ?, ?, 'active', NULL, ?, NULL)`,
      ).run(id, name, normName, note, createdAt);
      auditPanel(ctx.db, 'grocery.panel.item.add', id, {});
      return panelItem(ctx.db, id);
    }).immediate();

    return json(item);
  }

  // ── the Groceries & Meals screen (the Gillott House) ──
  if (ctx.method === 'GET' && ctx.subPath === '/wall') {
    return json(wallGroceries(ctx.db));
  }

  const itemMatch = ctx.method === 'POST' ? WALL_ITEM_PATH.exec(ctx.subPath) : null;
  if (itemMatch) {
    wallOnly(ctx);
    const [, id, verb] = itemMatch as unknown as [string, string, 'done' | 'undo'];
    const at = Date.now();
    ctx.db.transaction(() => {
      if (verb === 'done') {
        const changed = ctx.db
          .query("UPDATE grocery_items SET state = 'done', resolved_at = ? WHERE id = ? AND state = 'active'")
          .run(new Date(at).toISOString(), id).changes;
        if (!changed) throw notFound('no such item on the list');
        auditPanel(ctx.db, 'grocery.panel.item.done', id, {});
      } else {
        // Undo only what the wall still shows struck through: a tick from the last WALL_UNDO_MS.
        const changed = ctx.db
          .query("UPDATE grocery_items SET state = 'active', resolved_at = NULL WHERE id = ? AND state = 'done' AND resolved_at >= ?")
          .run(id, new Date(at - WALL_UNDO_MS).toISOString()).changes;
        if (!changed) throw notFound('that item cannot be put back');
        auditPanel(ctx.db, 'grocery.panel.item.undo', id, {});
      }
    }).immediate();
    return json(wallGroceries(ctx.db, at));
  }

  const dinnerMatch = ctx.method === 'PUT' || ctx.method === 'DELETE' ? WALL_DINNER_PATH.exec(ctx.subPath) : null;
  if (dinnerMatch) {
    wallOnly(ctx);
    const day = dinnerMatch[1]!;
    if (ctx.method === 'PUT') {
      const body = await panelBody(ctx);
      // The day and the way it was set; never the dish (as the phone's PUT audits).
      setWallDinner(ctx.db, day, body.dish, (set) => auditPanel(ctx.db, 'grocery.dinner.set', set, { via: 'wall' }));
    } else {
      clearWallDinner(ctx.db, day, (set, cleared) => auditPanel(ctx.db, 'grocery.dinner.clear', set, { via: 'wall', cleared }));
    }
    return json(wallGroceries(ctx.db));
  }

  return null;
}

function exportGrocery(db: DB): ExportFile[] {
  const inline = (value: string) => value.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim();
  const itemRows = db
    // guests: export/restore/migration: household-readable durable content preserves authors
    .query<
      {
        id: string;
        name: string;
        norm_name: string;
        qty_note: string | null;
        state: 'active' | 'done';
        added_by: string | null;
        created_at: string;
        resolved_at: string | null;
      },
      []
    >(
      `SELECT i.id, i.name, i.norm_name, i.qty_note, i.state,
              u.name AS added_by, i.created_at, i.resolved_at
         FROM grocery_items i LEFT JOIN users u ON u.id = i.added_by
        ORDER BY i.created_at, i.id`,
    )
    .all();
  const requestRows = db
    // guests: export/restore/migration: household-readable durable content preserves authors
    .query<{ item_id: string; user: string; created_at: string }, []>(
      `SELECT r.item_id, u.name AS user, r.created_at
         FROM grocery_item_requests r JOIN users u ON u.id = r.user_id
        ORDER BY r.item_id, u.sort, u.name, u.id`,
    )
    .all();
  const requestsByItem = new Map<string, typeof requestRows>();
  for (const request of requestRows) {
    const requests = requestsByItem.get(request.item_id) ?? [];
    requests.push(request);
    requestsByItem.set(request.item_id, requests);
  }
  const renderItems = (items: typeof itemRows) =>
    items.length === 0
      ? '_Nothing here._'
      : items.map((row) => {
          const requests = requestsByItem.get(row.id) ?? [];
          const requestList = requests.length === 0
            ? '_No additional requesters._'
            : requests.map((request) =>
                `- ${inline(request.user)} · ${request.created_at}\n` +
                `<!-- grocery-request:${encodeMarker(request)} -->`,
              ).join('\n');
          return (
            `## ${inline(row.name)}\n\n` +
            `- State: ${row.state}\n` +
            `- Quantity: ${row.qty_note ? inline(row.qty_note) : '—'}\n` +
            `- Added by: ${row.added_by ? inline(row.added_by) : 'the house'}\n` +
            `- Added: ${row.created_at}\n` +
            `- Resolved: ${row.resolved_at ?? '—'}\n\n` +
            `### Requesters\n\n${requestList}\n\n` +
            `<!-- grocery-item:${encodeMarker(row)} -->`
          );
        }).join('\n\n');
  const activeItems = itemRows.filter(({ state }) => state === 'active');
  const resolvedItems = itemRows.filter(({ state }) => state !== 'active');
  const listMd =
    '# Grocery List\n\nShared household needs, followed by the resolved history.\n\n' +
    `# Active\n\n${renderItems(activeItems)}\n\n` +
    `# Resolved\n\n${renderItems(resolvedItems)}\n`;
  return [{ path: 'grocery/list.md', content: listMd }, ...exportDinners(db)];
}

/**
 * The reader of `exportGrocery`: `grocery/list.md` (with `grocery/dinner.md`
 * once a dinner has been set; dinner.ts reads it), or an older export's
 * five-file set, from before orders, staples, stores and switches were
 * dropped (its items' `store_id`/`order_id` are ignored, and `ordered` or
 * `dismissed` items come back done).
 */
function restoreGrocery(db: DB, files: readonly ExportFile[], people: RestorePeople): void {
  const entries = folderEntries(files, 'grocery');
  if (entries.length === 0) return;

  const current = ['list.md'];
  const withDinner = ['dinner.md', 'list.md'];
  const legacy = ['list.md', 'orders.md', 'staples.md', 'stores.md', 'switches.json'];
  completeFolder('grocery', entries, current, withDinner, legacy);

  const content = fileText(files, 'grocery/list.md')!;
  const markerRows = (label: string) =>
    markerRowsByLine(content, `grocery-${label}`, (index) => `grocery ${label} marker ${index} is malformed`);

  const items = markerRows('item');
  const requests = markerRows('request');
  const dinnerText = fileText(files, DINNER_FILE);
  const dinners = dinnerText === undefined ? [] : readDinners(dinnerText, people);
  const itemKeys = [
    'added_by', 'created_at', 'id', 'name', 'norm_name', 'qty_note', 'resolved_at', 'state',
  ];
  const text = (value: unknown) => value as string;

  db.transaction(() => {
    for (const [index, row] of items.entries()) {
      const item = { ...row };
      if (Object.hasOwn(item, 'store_id')) delete item.store_id;
      if (Object.hasOwn(item, 'order_id')) delete item.order_id;
      if (!exactKeys(item, itemKeys)
        || !nonBlank(item.id) || !nonBlank(item.name) || !nonBlank(item.norm_name)
        || !nonBlankTextOrNull(item.qty_note)
        || typeof item.state !== 'string'
        || !['active', 'done', 'ordered', 'dismissed'].includes(item.state)
        || !validIso(item.created_at)
        || (item.resolved_at !== null && !validIso(item.resolved_at))) {
        throw new Error(`grocery item marker ${index} is malformed`);
      }
      const addedBy = remapUser(people, item.added_by, `grocery item marker ${index} is malformed`);
      const state = item.state === 'ordered' || item.state === 'dismissed'
        ? 'done'
        : text(item.state);
      db.query(
        `INSERT INTO grocery_items
           (id, name, norm_name, qty_note, state, added_by, created_at, resolved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        text(item.id), text(item.name), text(item.norm_name), nullable(item.qty_note),
        state, addedBy, text(item.created_at), nullable(item.resolved_at),
      );
    }
    for (const [index, row] of requests.entries()) {
      if (!exactKeys(row, ['created_at', 'item_id', 'user']) || !nonBlank(row.item_id) || !validIso(row.created_at)) {
        throw new Error(`grocery request marker ${index} is malformed`);
      }
      const userId = remapUser(people, row.user, `grocery request marker ${index} is malformed`);
      if (!userId) throw new Error(`grocery request marker ${index} is malformed`);
      db.query('INSERT INTO grocery_item_requests (item_id, user_id, created_at) VALUES (?, ?, ?)')
        .run(text(row.item_id), userId, text(row.created_at));
    }
    insertDinners(db, dinners);
  }).immediate();
}

export const grocery: BurrowModule = {
  id: 'grocery',
  title: 'Groceries',
  nav: { label: 'Groceries', glyph: '🧺', href: '/grocery', order: 74 },
  migrations: [
    {
      name: 'grocery/001_schema.sql',
      sql: readFileSync(join(import.meta.dir, 'schema.sql'), 'utf8'),
    },
    {
      name: 'grocery/002_flatten.sql',
      sql: readFileSync(join(import.meta.dir, '002_flatten.sql'), 'utf8'),
    },
    {
      name: 'grocery/003_dinner.sql',
      sql: readFileSync(join(import.meta.dir, '003_dinner.sql'), 'utf8'),
    },
    {
      name: 'grocery/004_wall_dinner.sql',
      sql: readFileSync(join(import.meta.dir, '004_wall_dinner.sql'), 'utf8'),
    },
  ],
  routes: [
    {
      method: 'GET',
      path: '/state',
      scope: 'grocery:read',
      handler: state,
    },
    {
      method: 'POST',
      path: '/items',
      scope: 'grocery:write',
      handler: async (ctx) => {
        refusePatHouseToken(ctx);
        const userId = personFor(ctx);
        const body = objectValue(await ctx.body<unknown>());
        return addGroceryItem(ctx.db, userId, { name: body.name, qty_note: body.qty_note },
          (action, id, meta) => audit(ctx.db, ctx.actor, action, id, meta));
      },
    },
    {
      method: 'POST',
      path: '/items/:id/done',
      scope: 'grocery:write',
      handler: (ctx) => {
        refusePatHouseToken(ctx);
        const userId = personFor(ctx);
        const id = ctx.params.id!;
        const resolvedAt = now();

        return ctx.db.transaction(() => {
          const item = intakeItem(ctx.db, id, userId);
          if (!item) throw notFound('no such active grocery item');
          ctx.db.query(
            "UPDATE grocery_items SET state = 'done', resolved_at = ? WHERE id = ?",
          ).run(resolvedAt, id);
          audit(ctx.db, ctx.actor, 'grocery.item.done', id, { user: userId });
          return { ...item, state: 'done', resolved_at: resolvedAt };
        }).immediate();
      },
    },
    // Dinner, one line a day (dinner.ts): read, set and clear on a parent's phone, and Pat's door.
    ...dinnerRoutes,
  ],
  widget,
  panel,
  panelApi,
  exportContent: exportGrocery,
  restore: restoreGrocery,
};
