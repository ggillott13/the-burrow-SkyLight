/**
 * THE GILLOTT HOUSE: A PARENT DELETES ANY FAMILY EVENT AT THE WALL.
 *
 * The wall's original rule (`remove.ts`, ISC-65) removes only events the wall
 * itself added. This house also lets Mom or Dad, with a parent PIN, delete any
 * event on the FAMILY calendar from a day's card: one made on a phone, in
 * Google Calendar, or by voice. It never touches the work calendar. Google
 * keeps a deleted event in its Trash, so a mistake can be put back there.
 *
 * Same gates as every wall write: inside BURROW_WALL_NETS (the route's fence),
 * the switch a parent turned on, a connected family feed and a ready wall key.
 * An event the wall added goes the original way (`removeEvent`), so its own
 * bookkeeping stays right. Any other is read first for its version, then sent
 * a DELETE with If-Match, so an event changed on a phone in between is left
 * alone and said so. Every outcome is audited as `calendar.wall.remove` with
 * `any: true`, never a title or a time.
 */

import { audit } from '../../../audit.ts';
import type { DB } from '../../../db.ts';
import { forbidden } from '../../../lib/http.ts';
import { isStandaloneCalendar, whyNot } from './add.ts';
import { answerEdit, editGate, type EditAnswer, type Editor } from './change.ts';
import { removeEvent } from './remove.ts';
import { deleteMirrorRow, wallRow } from './store.ts';
import { LostAnswer, WallRefusal, deleteWallEvent, dropToken, getWallEvent, wallToken, type Reply } from './writer.ts';

/** A Google event id as the mirror keeps it after `family:` (letters, digits, `_` for a repeat's one day). */
const EVENT_ID = /^[A-Za-z0-9_-]{1,1024}$/;

export async function removeFamilyEvent(db: DB, payloadId: unknown, editor: Editor): Promise<EditAnswer> {
  if (!editor.parent || editor.actor.kind !== 'user' || editor.actor.user.role !== 'admin') {
    throw forbidden('Only Mom or Dad can delete events at the wall');
  }
  if (typeof payloadId !== 'string' || !payloadId.startsWith('family:')) {
    throw forbidden('the wall deletes only events on the family calendar');
  }
  const id = payloadId.slice('family:'.length);
  if (!EVENT_ID.test(id)) throw forbidden('that is not a family calendar event');
  // One the wall added keeps the wall's own way, tombstone and all.
  if (wallRow(db, id)) return removeEvent(db, payloadId, editor);

  const done = (outcome: string): void => {
    audit(db, editor.actor, 'calendar.wall.remove', id, { via: 'wall', outcome, any: true });
  };
  const removed = (words = 'Deleted from the family calendar.'): EditAnswer => {
    db.transaction(() => {
      deleteMirrorRow(db, id);
      done('removed');
    }).immediate();
    return answerEdit(200, 'removed', id, words);
  };
  const notRemoved = (outcome: string, status: number, words: string): EditAnswer => {
    db.transaction(() => done(outcome)).immediate();
    return answerEdit(status, 'not_removed', id, words);
  };

  const mirrored = db.query<{ id: string }, [string]>('SELECT id FROM calendar_events WHERE id = ?').get(`family:${id}`);
  if (!mirrored) return answerEdit(200, 'removed', id, 'It was already gone from the calendar.');
  const why = whyNot(db, Date.now());
  if (why && why.outcome !== 'cap') return notRemoved(why.outcome, 409, why.words);
  if (isStandaloneCalendar(db)) return removed();

  let token: string;
  let read: Reply;
  try {
    token = await wallToken(db);
    read = await getWallEvent(db, token, id);
  } catch (error) {
    if (!(error instanceof WallRefusal || error instanceof LostAnswer)) throw error;
    return notRemoved('not_removed', 200, 'Google did not answer, so nothing was deleted. Try again in a minute.');
  }
  if (read.status === 404 || read.status === 410 || (read.status === 200 && read.body.status === 'cancelled')) {
    return removed('It was already gone from the calendar.');
  }
  if (read.status === 401) dropToken();
  if (read.status !== 200 || typeof read.body.etag !== 'string' || read.body.etag === '') {
    return notRemoved('not_removed', 200, 'Google did not answer, so nothing was deleted. Try again in a minute.');
  }

  let reply: Reply | null = null;
  try {
    reply = await deleteWallEvent(db, token, id, read.body.etag, editGate(db));
  } catch (error) {
    if (error instanceof WallRefusal) return notRemoved('not_removed', 200, `Not deleted. ${error.message}`);
    if (!(error instanceof LostAnswer)) throw error;
  }
  if (reply) {
    if ((reply.status >= 200 && reply.status < 300) || reply.status === 410) return removed();
    if (reply.status === 412) return notRemoved('changed_on_phone', 200, 'It changed on a phone. Look again.');
    if (reply.status === 401) dropToken();
    if (reply.status >= 400 && reply.status < 500) return notRemoved('not_removed', 200, 'Not deleted. Google said no.');
  }
  // No answer, or a busy one: ask whether it is still there.
  try {
    const check = await getWallEvent(db, token, id);
    if (check.status === 404 || check.status === 410 || (check.status === 200 && check.body.status === 'cancelled')) return removed();
  } catch (error) {
    if (!(error instanceof LostAnswer || error instanceof WallRefusal)) throw error;
  }
  db.transaction(() => done('not_sure')).immediate();
  return answerEdit(202, 'not_sure', id, 'Not sure it was deleted. Look again in a minute.');
}
