import { expect, test } from 'vitest';
import { History } from './history';

test('undo and redo walk the states', () => {
  const h = new History('a');
  h.commit('b'); h.commit('c');
  expect(h.undo()).toBe('b');
  expect(h.undo()).toBe('a');
  expect(h.undo()).toBeNull();
  expect(h.redo()).toBe('b');
  expect(h.canRedo).toBe(true);
});
test('an identical state is not recorded', () => {
  const h = new History('a');
  expect(h.commit('a')).toBe(false);
  expect(h.canUndo).toBe(false);
});
test('a new commit after undo drops the redo branch', () => {
  const h = new History('a');
  h.commit('b'); h.undo(); h.commit('c');
  expect(h.canRedo).toBe(false);
  expect(h.undo()).toBe('a');
});
test('the oldest states are dropped past the limit', () => {
  const h = new History('0', 3);
  for (const s of ['1', '2', '3']) h.commit(s);
  expect(h.undo()).toBe('2');
  expect(h.undo()).toBe('1');
  expect(h.undo()).toBeNull();
});
