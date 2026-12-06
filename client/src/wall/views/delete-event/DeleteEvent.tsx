/**
 * The Delete card over a day's card (this house): which event, Mom or Dad picks
 * their face, types their PIN, and the event is deleted from the family
 * calendar. Every answer is said in words. The PIN's session is closed when the
 * card goes. Google keeps the deleted event in its Trash.
 */
import { useEffect, useRef, useState } from 'react';
import { NumberPad } from '../../kit/NumberPad.tsx';
import { wallCalls, type WallPerson } from '../add-event/calls.ts';
import { WhoMark } from '../add-event/WallAddEvent.tsx';
import { calendarChanged } from './delete.ts';
import './delete-event.css';

export type DeleteTarget = { id: string; title: string; when: string };

export function DeleteEvent({ target, onClose, onDeleted }: { target: DeleteTarget; onClose: () => void; onDeleted: () => void }) {
  const [parents, setParents] = useState<WallPerson[] | null>(null);
  const [person, setPerson] = useState<WallPerson | null>(null);
  const [pin, setPin] = useState('');
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const token = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    wallCalls.people().then(
      (answer) => { if (live) setParents(answer.people.filter((one) => one.parent)); },
      () => { if (live) { setParents([]); setWords('The wall could not read the family. Try again in a minute.'); } },
    );
    return () => {
      live = false;
      const open = token.current;
      if (open) void wallCalls.close(open).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!done) return;
    const id = window.setTimeout(onDeleted, 1500);
    return () => window.clearTimeout(id);
  }, [done, onDeleted]);

  const submit = async (value: string) => {
    if (!person || busy) return;
    const who = person;
    setBusy(true);
    setPin('');
    try {
      const opened = await wallCalls.openPin(who.id, value);
      if (opened.state !== 'open') {
        setWords(opened.state === 'wait' ? `Take a breath. Try again in ${opened.wait_seconds} seconds.` : 'That PIN did not match. Try again.');
        return;
      }
      token.current = opened.wall_session;
      if (!opened.parent) { setWords('Only Mom or Dad can delete events.'); return; }
      const answer = await wallCalls.removeAny(opened.wall_session, target.id);
      setWords(answer.words);
      if (answer.state === 'removed') {
        setDone(true);
        calendarChanged();
      }
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : 'That did not go through. Try again.';
      setWords(`${message[0]!.toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? '' : '.'}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wall-del-layer" role="dialog" aria-modal="true" aria-label={`Delete ${target.title}`}>
      <section className="wall-del-card">
        <header className="wall-del-head">
          <div>
            <p className="wall-del-ask">Delete this event?</p>
            <h2>{target.title}</h2>
            <p className="wall-del-when">{target.when}</p>
          </div>
          <button type="button" className="wall-del-cancel" onClick={onClose}>{done ? 'Done' : 'Cancel'}</button>
        </header>
        {done ? (
          <p className="wall-del-words is-done" role="status">{words || 'Deleted from the family calendar.'}</p>
        ) : (
          <div className="wall-del-body">
            <div className="wall-del-who" role="group" aria-label="Mom or Dad">
              <span className="wall-del-label">Mom or Dad, tap your face</span>
              <div className="wall-del-faces">
                {(parents ?? []).map((one) => (
                  <button type="button" key={one.id} className={`wall-del-face${person?.id === one.id ? ' is-on' : ''}`} aria-pressed={person?.id === one.id}
                    onClick={() => { setPerson(one); setPin(''); setWords(''); }}>
                    <WhoMark person={one} />
                    <span>{one.name}</span>
                  </button>
                ))}
              </div>
              {parents === null ? <p className="wall-del-words">Reading the family…</p> : null}
              <p className="wall-del-note">It goes to Google Calendar's Trash, where it can be put back.</p>
            </div>
            <div className="wall-del-pad">
              <NumberPad value={pin} onChange={(value) => { setPin(value); setWords(''); }} onComplete={(value) => void submit(value)}
                disabled={!person || busy} heading={person ? `${person.name}, your PIN` : 'Tap your face first'}
                note={<span className="wall-del-words" role="status">{busy ? 'Deleting…' : words}</span>} />
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
