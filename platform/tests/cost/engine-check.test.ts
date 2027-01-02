// #121 (design/ADR-C09 D3): the cost of a run as LiteLLM recorded it against the engine's own total.
import { describe, expect, it } from 'vitest';

import { compareEngineCost } from '../../packages/core/src/cost/index.js';

describe('#121: compareEngineCost', () => {
  it.each([
    ['1', '1', 'within'],
    // Exactly 1% of what LiteLLM recorded is still within, on both sides.
    ['1.000000', '0.99', 'within'],
    ['1.000000', '1.01', 'within'],
    ['1.000000', '0.989999', 'above'],
    ['1.000000', '1.010001', 'above'],
    ['0', '0', 'within'],
    ['0', '0.000001', 'above'],
    ['0.000001', '0', 'above'],
    // Past what a double holds to the last decimal.
    ['99999999999.000000', '98999999999.01', 'within'],
    ['99999999999.000000', '98999999999.009999', 'above'],
  ])('LiteLLM %s, engine %s: %s', (gateway, engine, result) => {
    expect(compareEngineCost(gateway, engine)).toBe(result);
  });

  it('without a total of the engine there is nothing to compare', () => {
    expect(compareEngineCost('1', undefined)).toBe('no_engine_total');
  });
});
