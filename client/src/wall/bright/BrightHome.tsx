import { useEffect, useState, type ReactNode } from 'react';
import type { CalendarEvent, WallPerson } from '../../api.ts';
import type { WallDoor, WallPanel } from '../contract.ts';
import { houseClock, houseDay, houseTimeZone } from '../home/header.ts';
import { PANEL_POLL_MS } from '../home/reader.ts';
import { HeaderWeather } from '../weather/HeaderWeather.tsx';
import { loadWallWeek } from '../views/week/week.ts';
import { openDayPageNext } from '../views/WallDayDoor.tsx';
import { MODE_EVENT, nextMode, readMode, setMode, type Mode } from '../../mode.ts';
import { choreChart, dayChips, initialOf, longDate, rollingWeek, tintFor } from './bright.ts';
import './bright-home.css';

/**
 * The Gillott House home board (the approved mockup, gillott-wall-mockup.html v2):
 * a header with the date, clock, weather, the light/dark switch and the family;
 * the rolling week as the centrepiece; the chore chart; tonight's dinner and the
 * nearest countdown; and the dock. Every box is fixed on the 1920 by 1080 stage
 * (bright-home.css) and budgets its rows, so nothing scrolls.
 *
 * A chore box is never ticked here: tapping it opens that kid's list behind
 * their PIN (onRing), exactly as the original board's rings did.
 */
export function BrightHome({
  panel,
  now,
  lost,
  onDoor,
  onRing,
  onNote,
  onMeals,
  under = false,
}: {
  panel: WallPanel | null;
  now: Date;
  lost: string | null;
  onDoor: (door: WallDoor) => void;
  onRing: (id: string) => void;
  onNote?: () => void;
  /** Open Groceries & Meals (wall/meals). */
  onMeals?: () => void;
  under?: boolean;
  /** Pat's dock button. The bright dock leaves it out (Pat still answers "Hey Pat" through its own layer). */
  pat?: ReactNode;
}) {
  const blocks = panel?.blocks;
  const today = houseDay(now);
  const people: WallPerson[] = blocks?.pensieve?.people
    ?? (blocks?.tasks?.lists ?? []).map((list) => ({ id: list.id, name: list.name, names: [list.name], face: null }));
  const events = useRollingWeek(today);
  const clock = houseClock(now);
  const house = panel?.branding?.houseName ?? 'Our House';
  const chart = choreChart(blocks?.tasks, people);
  const dinner = blocks?.grocery?.dinner?.find((entry) => entry.day === today) ?? null;
  const countdown = blocks?.calendar?.countdowns?.[0] ?? null;
  const openDay = (page: 'today' | 'week' | 'month' | 'add') => { openDayPageNext(page); onDoor('day'); };

  return (
    <div className="bright-home" inert={under}>
      <header className="b-box b-header">
        <div className="b-house">
          <span className="b-house-name">{house}</span>
          <span className="b-date">{longDate(now, houseTimeZone())}</span>
        </div>
        <div className="b-clock">{clock.time}<small>{clock.half}</small></div>
        <div className="b-weather"><HeaderWeather weather={blocks?.map?.weather} now={now} /></div>
        {lost ? <p className="b-lost" role="status">{lost}</p> : null}
        <span className="b-grow" />
        <ModeButton />
        <div className="b-people" aria-label="The family">
          {people.map((person) => (
            <span key={person.id} className="b-person" data-tint={tintFor(person.id, people)} title={person.name}>{initialOf(person.name)}</span>
          ))}
        </div>
      </header>

      <section className="b-box b-card b-calendar" aria-label="This week">
        <div className="b-cal-top">
          <h2>This Week</h2>
          <div className="b-seg" role="group" aria-label="Calendar view">
            <button type="button" onClick={() => openDay('today')}>Day</button>
            <button type="button" className="on" aria-pressed="true">Week</button>
            <button type="button" onClick={() => openDay('month')}>Month</button>
          </div>
        </div>
        <div className="b-week">
          {rollingWeek(today).map((day) => {
            const { chips, more } = dayChips(day.day, events, people);
            return (
              <button type="button" key={day.day} className="b-day" data-today={day.today ? 'true' : undefined} onClick={() => openDay('week')} aria-label={`${day.dow} ${day.date}: ${chips.length + more} on the calendar`}>
                <span className="b-day-head"><span className="b-dow">{day.dow}</span><span className="b-num">{day.date}</span></span>
                {chips.map((chip) => (
                  <span key={chip.id} className="b-chip" data-tint={chip.tint}>
                    <span className="b-chip-time">{chip.time}</span>
                    <span className="b-chip-title">{chip.title}</span>
                  </span>
                ))}
                {more > 0 ? <span className="b-more">+{more} more</span> : null}
                {day.today && chips.length === 0 ? <span className="b-day-empty">Nothing planned</span> : null}
              </button>
            );
          })}
        </div>
      </section>

      <section className="b-box b-card b-chores" aria-label="Chores" style={{ ['--b-kids' as string]: Math.max(1, chart.kids.length) }}>
        <div className="b-chores-head">
          <h2>Chores</h2>
          {chart.kids.map((kid) => (
            <span key={kid.id} className="b-kid">
              <span className="b-kid-mark" data-tint={kid.tint}>{kid.initial}</span>
              {kid.balance !== null ? <span className="b-bucks" data-tint={kid.tint} title={`${kid.name}'s ${panel?.branding?.coinName ?? 'coins'}`}>{kid.balance}</span> : <span className="b-kid-name">{kid.name}</span>}
            </span>
          ))}
        </div>
        {chart.rows.length === 0
          ? <p className="b-none">{blocks?.tasks ? 'No chores today.' : 'Chores are not on the wall right now.'}</p>
          : chart.rows.map((row) => (
            <div key={row.name} className="b-chore">
              <span className="b-chore-name">{row.name}</span>
              {row.cells.map((cell, index) => {
                const kid = chart.kids[index]!;
                return cell === 'off'
                  ? <span key={kid.id} className="b-check" data-cell="off" aria-label={`${row.name}: not ${kid.name}'s today`}>–</span>
                  : (
                    <button key={kid.id} type="button" className="b-check" data-cell={cell} data-tint={kid.tint}
                      aria-label={`${row.name}, ${kid.name}: ${cell === 'done' ? 'done' : 'to do'}. Open ${kid.name}'s list with a PIN`}
                      onClick={() => onRing(kid.id)}>
                      {cell === 'done' ? '✓' : ''}
                    </button>
                  );
              })}
            </div>
          ))}
        {chart.more > 0 ? <p className="b-chore-more">+{chart.more} more · tap a box to see the whole list</p> : null}
      </section>

      <button type="button" className="b-box b-card b-mini b-dinner" aria-label={`Tonight's dinner: ${dinner ? dinner.dish : 'not planned'}. Open Groceries and Meals`} onClick={() => onMeals?.()}>
        <span className="b-mini-label">Tonight's dinner</span>
        <span className="b-mini-big">{dinner ? dinner.dish : 'Not planned · tap to pick'}</span>
      </button>
      <section className="b-box b-card b-mini b-countdown" aria-label="Countdown">
        <span className="b-mini-label">{countdown ? countdown.label : 'Countdown'}</span>
        <span className="b-mini-big">{countdown ? countdown.words : 'Nothing coming up'}</span>
      </section>

      <nav className="b-box b-dock" aria-label="The wall's doors">
        <button type="button" className="b-door" onClick={() => openDay('week')}>{ICON.calendar}<span>Calendar</span></button>
        <button type="button" className="b-door" onClick={() => onDoor('family')}>{ICON.chores}<span>Chores</span></button>
        <button type="button" className="b-door" onClick={() => onMeals?.()}>{ICON.cart}<span>Groceries</span></button>
        <button type="button" className="b-door" onClick={() => onNote?.()}>{ICON.note}<span>Notes</span></button>
        <button type="button" className="b-door" onClick={() => onDoor('house')}>{ICON.house}<span>House</span></button>
        {/* Add event once the wall may add (the calendar block carries `adds` when a Google account is set up). */}
        {blocks?.calendar?.adds ? <button type="button" className="b-door" data-door="add" onClick={() => openDay('add')}>{ICON.add}<span>Add Event</span></button> : null}
      </nav>
    </div>
  );
}

/** The one-tap light / dark / auto switch. */
function ModeButton() {
  const [mode, setShown] = useState<Mode>(() => readMode());
  useEffect(() => {
    const changed = () => setShown(readMode());
    window.addEventListener(MODE_EVENT, changed);
    return () => window.removeEventListener(MODE_EVENT, changed);
  }, []);
  const words: Record<Mode, string> = { auto: 'Auto', light: 'Light', dark: 'Dark' };
  return (
    <button type="button" className="b-mode" data-mode-choice={mode} onClick={() => setMode(nextMode(mode))}
      aria-label={`Screen: ${words[mode]}. Tap for ${words[nextMode(mode)]}`}>
      {mode === 'dark' ? ICON.moon : mode === 'light' ? ICON.sun : ICON.auto}
      <span>{words[mode]}</span>
    </button>
  );
}

/** The rolling week's events, read from the calendar's wall route and kept on a failed read. */
function useRollingWeek(today: string): CalendarEvent[] {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  useEffect(() => {
    let live = true;
    const read = () => {
      loadWallWeek(today)
        .then((week) => { if (live && week && Array.isArray(week.events)) setEvents(week.events); })
        .catch(() => { /* keep what is on screen */ });
    };
    read();
    const id = window.setInterval(read, PANEL_POLL_MS);
    return () => { live = false; window.clearInterval(id); };
  }, [today]);
  return events;
}

const svg = (children: ReactNode) => <svg viewBox="0 0 48 48" aria-hidden="true">{children}</svg>;
const ICON = {
  calendar: svg(<><rect x="7" y="10" width="34" height="31" rx="5" /><path d="M7 19h34M16 6v8M32 6v8M15 27h6M27 27h6M15 34h6" /></>),
  chores: svg(<><rect x="9" y="7" width="30" height="35" rx="5" /><path d="M16 18l3 3 6-6M16 31l3 3 6-6M29 19h4M29 32h4" /></>),
  cart: svg(<><path d="M5 8h6l4 22h22l4-15H14" /><circle cx="18" cy="38" r="3" /><circle cx="34" cy="38" r="3" /></>),
  note: svg(<><path d="M10 8h22l7 7v25H10z" /><path d="M31 8v8h8M16 24h16M16 31h11" /></>),
  house: svg(<><path d="M6 23L24 8l18 15M11 20v20h26V20M20 40V29h8v11" /></>),
  sun: svg(<><circle cx="24" cy="24" r="8" /><path d="M24 5v6M24 37v6M5 24h6M37 24h6M10.5 10.5l4.2 4.2M33.3 33.3l4.2 4.2M10.5 37.5l4.2-4.2M33.3 14.7l4.2-4.2" /></>),
  moon: svg(<path d="M33 31.5A14 14 0 0 1 18.5 9a15 15 0 1 0 20.5 20.5 14 14 0 0 1-6 2z" />),
  add: svg(<path d="M24 10v28M10 24h28" />),
  auto: svg(<><circle cx="24" cy="24" r="14" /><path d="M24 10a14 14 0 0 1 0 28z" className="fill" /></>),
};
