import { expect, it } from 'vitest';
import { campaignStars, CONTRACTS, nextContract } from '../src/core/campaign';
import type { Progress } from '../src/core/types';

const result = { rating: 2, bestScore: 2000, bestTime: 34, longestShot: 410 };

it('skips cleared contracts and wraps from the final mission to an unfinished one', () => {
  const progress: Progress = { completed: { m08: result, m01: result, m03: result }, unlocked: [] };
  expect(nextContract('m08', progress)).toBe('m02');
  expect(nextContract('m03', progress)).toBe('m04');
  expect(nextContract('m01', progress)).toBe('m02');
  expect(nextContract('range', progress)).toBeUndefined();
  expect(campaignStars(progress)).toBeUndefined();
});

it('counts distinct campaign missions, excluding the range, in any completion order', () => {
  const progress: Progress = { completed: { range: result }, unlocked: [] };
  for (const id of CONTRACTS) if (id !== 'm03') progress.completed[id] = result;
  expect(campaignStars(progress)).toBeUndefined();
  expect(nextContract('m04', progress)).toBe('m03');
  progress.completed.m03 = { ...result, rating: 3 };
  expect(campaignStars(progress)).toBe(17);
  expect(nextContract('m03', progress)).toBeUndefined();
});
