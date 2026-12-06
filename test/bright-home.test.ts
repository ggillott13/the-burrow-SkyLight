/**
 * The Gillott House bright home board (client/src/wall/bright) and its
 * light / dark / auto mode (client/src/mode.ts). Every name here is made up.
 *
 *   tint     an event wears the colour of the first family member its title names, else the family's
 *   week     today and the next six days, chips all-day first, "+N more" past the budget
 *   chores   one row per chore name, one column per kid; a chore in parts is done when every part is
 *   mode     Auto is dark 8 PM to 6 AM; the switch goes Auto, Light, Dark; a stored mode is read back
 *   rules    the new CSS uses tokens only and never transitions a background
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CalendarEvent, TasksBoard, WallPerson } from '../client/src/api.ts';
import { choreChart, dayChips, eventTint, rollingWeek, tintFor } from '../client/src/wall/bright/bright.ts';
import { nextMode, readMode, shadeFor } from '../client/src/mode.ts';

const people: WallPerson[] = [
  { id: 'u1', name: 'Hal', names: ['Hal'], face: null },
  { id: 'u2', name: 'Jo', names: ['Jo'], face: null },
  { id: 'u3', name: 'Kip', names: ['Kip'], face: null },
];

function event(id: string, title: string, day: string, start: string | null, label: string | null): CalendarEvent {
  return {
    id, feed: 'family', title, location: null, all_day: start === null,
    start, end: null, start_date: start === null ? day : null, end_date: null,
    days: [day], start_label: label, end_label: null,
  } as CalendarEvent;
}

describe('tint', () => {
  test('the first person a title names, by family order', () => {
    expect(eventTint({ title: "Jo's dentist" }, people)).toBe('p2');
    expect(eventTint({ title: 'Kip and Hal fishing' }, people)).toBe('p3');
  });
  test('a title that names nobody is the whole family\'s', () => {
    expect(eventTint({ title: 'Pizza night' }, people)).toBe('all');
    expect(tintFor('nobody', people)).toBe('all');
  });
  test('the palette repeats after six people', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}` }));
    expect(tintFor('p6', many)).toBe('p1');
  });
});

describe('week', () => {
  test('today first, then six more, across a month end', () => {
    const week = rollingWeek('2026-11-28');
    expect(week.map((d) => d.day)).toEqual(['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
    expect(week[0]).toMatchObject({ dow: 'Sat', date: 28, today: true });
    expect(week.filter((d) => d.today)).toHaveLength(1);
  });
  test('all-day first, then by start, and the rest counted', () => {
    const day = '2026-12-05';
    const events = [
      event('a', 'Late thing', day, '2026-12-05T23:00:00Z', '5:00 PM'),
      event('b', 'Early thing', day, '2026-12-05T15:00:00Z', '9:00 AM'),
      event('c', 'All-day thing', day, null, null),
      ...['d', 'e', 'f'].map((id, i) => event(id, `More ${i}`, day, `2026-12-05T2${i}:00:00Z`, `${i} PM`)),
      event('z', 'Another day', '2026-12-06', null, null),
    ];
    const { chips, more } = dayChips(day, events, people);
    expect(chips.map((c) => c.title)).toEqual(['All-day thing', 'Early thing', 'More 0', 'More 1']);
    expect(chips[0]!.time).toBe('All day');
    expect(chips.length + more).toBe(6);
  });
});

describe('chores', () => {
  const item = (name: string, done: boolean, part = 'evening') => ({
    id: `${name}-${part}`, name, picture: '', part, day: '2026-12-05', done, state: done ? 'done' : 'to_do',
    steps: [], note: null, habit: true, your_turn: false, repeat: 'every day', flame: false,
  });
  const board = {
    day: '2026-12-05',
    current_part: 'evening',
    lists: [
      { id: 'u2', name: 'Jo', glyph: '', koin: { balance: 12, waiting: 0, newest: null }, items: [item('Teeth', true, 'morning'), item('Teeth', false), item('Trash', true)] },
      { id: 'u3', name: 'Kip', glyph: '', koin: null, items: [item('Teeth', true, 'morning'), item('Teeth', true), item('Dishes', false)] },
    ],
  } as unknown as TasksBoard;

  test('one row per chore, one column per kid, off where the chore is not theirs', () => {
    const chart = choreChart(board, people);
    expect(chart.kids.map((k) => [k.name, k.balance, k.tint])).toEqual([['Jo', 12, 'p2'], ['Kip', null, 'p3']]);
    expect(chart.rows).toEqual([
      { name: 'Teeth', cells: ['todo', 'done'] },
      { name: 'Trash', cells: ['done', 'off'] },
      { name: 'Dishes', cells: ['off', 'todo'] },
    ]);
  });
  test('your_turn does not hide a chore that is on a kid\'s list', () => {
    expect(choreChart(board, people).rows[1]!.cells[0]).toBe('done');
  });
  test('past the row budget the rest are counted', () => {
    const chart = choreChart(board, people, 2);
    expect(chart.rows).toHaveLength(1);
    expect(chart.more).toBe(2);
  });
  test('no board is no rows', () => {
    expect(choreChart(null, people)).toEqual({ kids: [], rows: [], more: 0 });
  });
});

describe('mode', () => {
  test('Auto is dark from 8 PM until 6 AM', () => {
    expect([19, 20, 23, 0, 5, 6, 12].map((h) => shadeFor('auto', h))).toEqual(['light', 'dark', 'dark', 'dark', 'dark', 'light', 'light']);
    expect(shadeFor('light', 22)).toBe('light');
    expect(shadeFor('dark', 12)).toBe('dark');
  });
  test('the switch goes Auto, Light, Dark, Auto', () => {
    expect([nextMode('auto'), nextMode('light'), nextMode('dark')]).toEqual(['light', 'dark', 'auto']);
  });
  test('a kept mode is read back; anything else is Auto', () => {
    const kept = (value: string | null) => ({ getItem: () => value, setItem: () => {} });
    expect(readMode(kept('dark'))).toBe('dark');
    expect(readMode(kept('purple'))).toBe('auto');
    expect(readMode(kept(null))).toBe('auto');
    expect(readMode({ getItem: () => { throw new Error('no storage'); }, setItem: () => {} })).toBe('auto');
  });
});

describe('rules', () => {
  const css = readFileSync(join(import.meta.dir, '../client/src/wall/bright/bright-home.css'), 'utf8');
  test('no raw hex colour in the board\'s CSS', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
  test('no background transition', () => {
    expect(css).not.toMatch(/transition:[^;]*background/);
  });
  test('every person tint the board uses is a token in both halves', () => {
    const tokens = readFileSync(join(import.meta.dir, '../design/tokens.css'), 'utf8');
    for (const n of [1, 2, 3, 4, 5, 6]) expect(tokens.match(new RegExp(`--person-${n}:`, 'g'))?.length).toBe(2);
  });
});
