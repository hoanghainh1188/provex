// The scenarios of phase 2 (plan, section 5), as the driver's SCENARIOS has them.
import type { ScenarioPlan } from './analyze.js';

export const PLANS: readonly ScenarioPlan[] = [
  { id: 'S1', branches: ['a', 'b', 'c'], conversations: 5, turns: 10 },
  { id: 'S2', branches: ['a', 'b'], conversations: 3, turns: 10 },
  { id: 'S3', branches: ['a', 'b'], conversations: 3, turns: 10 },
  { id: 'S4', branches: ['a', 'b'], conversations: 2, turns: 10 },
  { id: 'S5', branches: ['a', 'b'], conversations: 1, turns: 5 },
];
