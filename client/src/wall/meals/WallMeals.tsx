import { useCallback, useEffect, useState } from 'react';
import type { WallPerson } from '../../api.ts';
import type { WallPanel } from '../contract.ts';
import { houseDay, houseTimeZone } from '../home/header.ts';
import { PANEL_POLL_MS } from '../home/reader.ts';
import { Keyboard } from '../kit/Keyboard.tsx';
import { initialOf, longDate, tintFor } from '../bright/bright.ts';
import { dayTitle, dinnerRows, groceryRows, MEAL_MAX, mealCalls, suggestions, type WallGroceries } from './meals.ts';
import './wall-meals.css';

type Sheet = null | { kind: 'add' } | { kind: 'dinner'; day: string; dish: string | null };

/**
 * Groceries & Meals on the kitchen wall (the Gillott House; approved mockup
 * gillott-groceries-meals-mockup.html): the family's grocery list and the
 * week's dinners side by side. Anyone at the wall may add, tick (and untick for
 * two hours), and set or clear a day's dinner; typing happens on the wall's own
 * keyboard in a sheet over the two cards. Nothing scrolls: each card budgets
 * its rows (meals.ts).
 */
export function WallMeals({ panel, onHome, reload }: { panel: WallPanel; onHome: () => void; reload?: () => Promise<void> }) {
  const [data, setData] = useState<WallGroceries | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [text, setText] = useState('');
  const now = new Date();
  const today = data?.dinner.today ?? houseDay(now);
  const people: WallPerson[] = panel.blocks.pensieve?.people ?? [];

  const read = useCallback(() => {
    mealCalls.read().then((next) => { setData(next); setProblem(''); }).catch(() => setProblem('The house did not answer. The list may be out of date.'));
  }, []);
  useEffect(() => {
    read();
    const id = window.setInterval(read, PANEL_POLL_MS);
    return () => window.clearInterval(id);
  }, [read]);

  /** Every write answers with the whole screen; a refusal leaves what is shown and says so. */
  const act = (write: () => Promise<WallGroceries>, after?: () => void) => {
    if (busy) return;
    setBusy(true);
    write()
      // The home board's dinner card and the panel's grocery count read the panel: read it again now, not in 45 s.
      .then((next) => { setData(next); setProblem(''); after?.(); void reload?.(); })
      .catch(() => setProblem('That did not save. Try again.'))
      .finally(() => setBusy(false));
  };
  const open = (next: Sheet) => { setText(next?.kind === 'dinner' ? next.dish ?? '' : ''); setSheet(next); };
  const close = () => { setSheet(null); setText(''); };
  const save = () => {
    const words = text.trim();
    if (!sheet || !words) return;
    if (sheet.kind === 'add') act(() => mealCalls.add(words), close);
    else act(() => mealCalls.setDinner(sheet.day, words), close);
  };

  const list = groceryRows(data?.items ?? []);
  const dinners = dinnerRows(data?.dinner.days ?? [], today);
  const chips = sheet?.kind === 'add' ? suggestions(data?.quick ?? [], text) : sheet ? suggestions(data?.dinner.recent ?? [], text) : [];

  return (
    <div className="wall-meals">
      <header className="m-top">
        <button type="button" className="m-btn" onClick={onHome}>← Home</button>
        <h1>Groceries &amp; Meals</h1>
        <span className="m-sub">{longDate(now, houseTimeZone())}</span>
        <span className="m-grow" />
        {problem ? <span className="m-problem" role="status">{problem}</span> : null}
        <button type="button" className="m-btn m-dark" onClick={() => open({ kind: 'add' })}>＋ Add groceries</button>
      </header>

      <section className="m-card m-groc" aria-label="Grocery list">
        <h2>Grocery List{data ? <span className="m-count"> · {list.toGet} to get</span> : null}</h2>
        {data && data.quick.length ? (
          <div className="m-quick">
            <span className="m-quick-lab">Quick add</span>
            {data.quick.slice(0, 5).map((name) => (
              <button key={name} type="button" className="m-chip" disabled={busy} onClick={() => act(() => mealCalls.add(name))}>＋ {name}</button>
            ))}
          </div>
        ) : null}
        <div className="m-items">
          {!data ? <p className="m-empty">Reading the list…</p>
            : list.rows.length === 0 ? <p className="m-empty">The list is empty<small>Tap “Add groceries” to start it</small></p>
            : list.rows.map((item) => (
              <button key={item.id} type="button" className="m-item" data-done={item.done ? 'true' : undefined} disabled={busy}
                aria-label={`${item.name}${item.done ? ', got it. Tap to put it back' : '. Tap when you have it'}`}
                onClick={() => act(() => (item.done ? mealCalls.undo(item.id) : mealCalls.done(item.id)))}>
                <span className="m-tick">{item.done ? '✓' : ''}</span>
                <span className="m-name">{item.name}{item.qty_note ? <small>{item.qty_note}</small> : null}</span>
                <span className="m-who">
                  {item.added_by
                    ? <><span className="m-dot" data-tint={tintFor(item.added_by.id, people)}>{initialOf(item.added_by.name)}</span>{item.added_by.name}</>
                    : <><span className="m-dot" data-tint="none">W</span>the wall</>}
                </span>
              </button>
            ))}
          {list.more > 0 ? <p className="m-more">+{list.more} more on the list</p> : null}
        </div>
      </section>

      <section className="m-card m-meals" aria-label="This week's dinners">
        <h2>This Week's Dinners</h2>
        <div className="m-days">
          {dinners.map((row) => (
            <button key={row.day} type="button" className="m-day" data-tonight={row.tonight ? 'true' : undefined}
              onClick={() => open({ kind: 'dinner', day: row.day, dish: row.dish })}
              aria-label={`${row.label}: ${row.dish ?? 'not planned'}. Tap to ${row.dish ? 'change' : 'pick a dinner'}`}>
              <span className="m-dlab"><b>{row.label}</b><span>{row.date}</span></span>
              <span className="m-dish" data-none={row.dish ? undefined : 'true'}>{row.dish ?? 'Not planned · tap to pick'}</span>
              <span className="m-edit" aria-hidden="true">{row.dish ? '✎' : '＋'}</span>
            </button>
          ))}
        </div>
      </section>

      {sheet ? (
        <div className="m-scrim">
          <section className="m-card m-sheet" role="dialog" aria-label={sheet.kind === 'add' ? 'Add to the grocery list' : `Dinner for ${dayTitle(sheet.day)}`}>
            <div className="m-sheet-top">
              <h2>{sheet.kind === 'add' ? 'Add to the grocery list' : `Dinner for ${dayTitle(sheet.day)}`}</h2>
              {sheet.kind === 'dinner' && sheet.dish
                ? <button type="button" className="m-btn" disabled={busy} onClick={() => act(() => mealCalls.clearDinner(sheet.day), close)}>Clear</button>
                : null}
              <button type="button" className="m-btn" onClick={close}>Cancel</button>
              <button type="button" className="m-btn m-dark" disabled={busy || !text.trim()} onClick={save}>{sheet.kind === 'add' ? 'Add' : 'Save'}</button>
            </div>
            <div className="m-field" aria-live="polite">
              {text ? <span>{text}</span> : <span className="m-ph">{sheet.kind === 'add' ? 'What do we need?' : 'Type a dinner, or pick one below'}</span>}
              <span className="m-caret" aria-hidden="true" />
            </div>
            <div className="m-quick m-sheet-chips">
              {chips.length ? <span className="m-quick-lab">{sheet.kind === 'add' ? 'Bought before' : 'Recent'}</span> : null}
              {chips.map((name) => (
                <button key={name} type="button" className="m-chip" onClick={() => setText(name)}>{name}</button>
              ))}
            </div>
            <div className="m-keys">
              <Keyboard value={text} onChange={setText} max={MEAL_MAX} label={sheet.kind === 'add' ? 'Keyboard for the grocery item' : 'Keyboard for the dinner'} />
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
