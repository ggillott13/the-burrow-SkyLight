/**
 * The Gillott House: Mom or Dad deletes ANY family calendar event at the wall (remove-any.ts), not only
 * the ones the wall added. A kid's PIN is refused, the work calendar is never touched, the delete carries
 * the version the wall read (If-Match), and every outcome is audited without a title.
 */
import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { cleanupWall, configureWall, picnic, removeWallDir, wallHouse } from './fixtures/calendar-wall.ts';

afterEach(cleanupWall);
afterAll(removeWallDir);

const PHONE_ID = 'phonemade0123abc';

/** A house with one event a parent made on a phone: on "Google" and in the wall's mirror. */
function withPhoneEvent() {
  const h = wallHouse({ allow: true });
  configureWall();
  h.google.events.set(PHONE_ID, { id: PHONE_ID, summary: 'Testing Burrow', status: 'confirmed', etag: '"7"', start: { date: '2026-12-06' }, end: { date: '2026-12-07' } });
  h.app.db.query(`INSERT INTO calendar_events (id, feed_id, title, location, all_day, start_at, end_at, start_date, end_date, updated_at)
    VALUES (?, 'family', 'Testing Burrow', NULL, 1, NULL, NULL, '2026-12-06', '2026-12-07', ?)`).run(`family:${PHONE_ID}`, new Date().toISOString());
  return h;
}
const path = (id: string) => `/wall/family-events/${encodeURIComponent(id)}`;
const mirrored = (h: ReturnType<typeof wallHouse>) =>
  h.app.db.query<{ id: string }, [string]>('SELECT id FROM calendar_events WHERE id = ?').get(`family:${PHONE_ID}`) !== null;

describe('a parent deletes any family event', () => {
  test('Dad deletes an event made on a phone: Google gets a DELETE with If-Match, the mirror forgets it, it is audited', async () => {
    const h = withPhoneEvent();
    const answer = await h.wall('DELETE', path(`family:${PHONE_ID}`), { session: h.pin('Alex', true) });
    const body = await answer.json() as { state: string; words: string };
    expect(body.state).toBe('removed');
    expect(h.google.events.has(PHONE_ID)).toBe(false);
    expect(mirrored(h)).toBe(false);
    const audit = h.audits().filter((a) => a.action === 'calendar.wall.remove');
    expect(audit.map((a) => JSON.parse(a.meta!))).toEqual([{ via: 'wall', outcome: 'removed', any: true }]);
    expect(JSON.stringify(audit)).not.toContain('Testing Burrow');
  });

  test("a kid's PIN is refused before Google is asked", async () => {
    const h = withPhoneEvent();
    const before = h.google.calls.length;
    const answer = await h.wall('DELETE', path(`family:${PHONE_ID}`), { session: h.pin('Nora') });
    expect(answer.status).toBe(403);
    expect(h.google.calls.length).toBe(before);
    expect(h.google.events.has(PHONE_ID)).toBe(true);
  });

  test('the work calendar and made-up ids are refused', async () => {
    const h = withPhoneEvent();
    const session = h.pin('Alex', true);
    for (const aim of [`work:${PHONE_ID}`, PHONE_ID, 'family:../../x', 'family:']) {
      expect((await h.wall('DELETE', path(aim), { session })).status, aim).toBe(403);
    }
    expect(h.google.events.has(PHONE_ID)).toBe(true);
  });

  test('changed on a phone between the read and the delete: left alone, said in words', async () => {
    const h = withPhoneEvent();
    let bumped = false;
    h.google.answer = (call) => {
      if (call.method === 'DELETE' && !bumped) {
        bumped = true;
        h.google.events.set(PHONE_ID, { ...h.google.events.get(PHONE_ID)!, etag: '"8"' });
      }
      return undefined;
    };
    const body = await (await h.wall('DELETE', path(`family:${PHONE_ID}`), { session: h.pin('Sam', true) })).json() as { state: string; words: string };
    expect(body).toMatchObject({ state: 'not_removed', words: 'It changed on a phone. Look again.' });
    expect(h.google.events.has(PHONE_ID)).toBe(true);
    expect(mirrored(h)).toBe(true);
  });

  test('switched off by a parent: nothing is deleted', async () => {
    const h = withPhoneEvent();
    h.app.db.query('UPDATE calendar_wall_setting SET allow_adds = 0').run();
    const body = await (await h.wall('DELETE', path(`family:${PHONE_ID}`), { session: h.pin('Alex', true) })).json() as { state: string };
    expect(body.state).toBe('not_removed');
    expect(h.google.events.has(PHONE_ID)).toBe(true);
  });

  test('an event the wall added still goes the wall\'s own way', async () => {
    const h = wallHouse({ allow: true });
    configureWall();
    const added = await (await h.add(picnic(), { session: h.pin('Alex', true) })).json() as { state: string; event: { id: string } };
    expect(added.state).toBe('saved');
    const body = await (await h.wall('DELETE', path(added.event.id), { session: h.pin('Alex', true) })).json() as { state: string };
    expect(body.state).toBe('removed');
    const state = h.app.db.query<{ state: string }, []>('SELECT state FROM calendar_wall_events').get()?.state;
    expect(state).toBe('removed');
  });
});
