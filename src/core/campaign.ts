import type { Progress } from './types';

// Development can load a single mission or the range. Neither changes what
// counts as finishing the campaign.
export const CONTRACTS = ['m01', 'm02', 'm03', 'm04', 'm05', 'm06', 'm07', 'm08'];

export function nextContract(current: string, { completed }: Progress): string | undefined {
  const index = CONTRACTS.indexOf(current);
  if (index < 0) return;
  for (let offset = 1; offset < CONTRACTS.length; offset++) {
    const id = CONTRACTS[(index + offset) % CONTRACTS.length];
    if (!completed[id]) return id;
  }
}

export function campaignStars({ completed }: Progress): number | undefined {
  let total = 0;
  for (const id of CONTRACTS) {
    if (!completed[id]) return;
    total += completed[id].rating;
  }
  return total;
}
