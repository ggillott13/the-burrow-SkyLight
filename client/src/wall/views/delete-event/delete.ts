/**
 * Deleting a family event from a day's card (this house; server remove-any.ts).
 *
 * `deletesOn` is set by the Day door from the panel: the Delete buttons show only
 * once the wall's Google account is set up (the panel carries `adds`). After a
 * delete, `calendarChanged()` asks the month and week readers to read again now
 * rather than at their next poll.
 */
export const CALENDAR_CHANGED = 'burrow-calendar-changed';

let on = false;

export function setDeletesOn(next: boolean): void { on = next; }
export function deletesOn(): boolean { return on; }

/** True for a row the wall may offer to delete: a family event, never the work calendar. */
export function deletableRow(row: { id: string; work: boolean }): boolean {
  return on && !row.work && row.id.startsWith('family:');
}

export function calendarChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CALENDAR_CHANGED));
}

/** Read again whenever a delete changed the calendar. Returns the unsubscribe. */
export function onCalendarChanged(run: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(CALENDAR_CHANGED, run);
  return () => window.removeEventListener(CALENDAR_CHANGED, run);
}
