/**
 * The Gillott House: only Mom and Dad add, change or remove calendar events at the wall when
 * BURROW_WALL_CAL_ADDERS=parents (the house's docker-compose default). A kid's PIN is refused before
 * Google is asked, and the Who step lists only the parents. Unset keeps the original rule.
 */
import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { cleanupWall, configureWall, picnic, removeWallDir, wallHouse } from './fixtures/calendar-wall.ts';

afterEach(() => { delete process.env.BURROW_WALL_CAL_ADDERS; cleanupWall(); });
afterAll(removeWallDir);

describe('parents-only adding at the wall', () => {
  test('a kid is refused with words and Google is never asked; a parent saves', async () => {
    const h = wallHouse({ allow: true });
    configureWall();
    process.env.BURROW_WALL_CAL_ADDERS = 'parents';
    const before = h.google.calls.length;
    const kid = await h.add(picnic(), { session: h.pin('Nora') });
    expect(kid.status).toBe(403);
    expect(JSON.stringify(await kid.json())).toContain('Only Mom or Dad');
    expect(h.google.calls.length).toBe(before);
    const parent = await h.add(picnic(), { session: h.pin('Alex', true) });
    expect((await parent.json()).state).toBe('saved');
  });

  test('the Who step lists only the parents', async () => {
    const h = wallHouse({ allow: true });
    configureWall();
    process.env.BURROW_WALL_CAL_ADDERS = 'parents';
    const { people } = await (await h.wall('GET', '/wall/people')).json() as { people: { name: string; parent: boolean }[] };
    expect(people.length).toBeGreaterThan(0);
    expect(people.every((p) => p.parent)).toBe(true);
  });

  test('unset, any family PIN may add, as before', async () => {
    const h = wallHouse({ allow: true });
    configureWall();
    expect((await (await h.add(picnic(), { session: h.pin('Nora') })).json()).state).toBe('saved');
    const { people } = await (await h.wall('GET', '/wall/people')).json() as { people: { parent: boolean }[] };
    expect(people.some((p) => !p.parent)).toBe(true);
  });
});
