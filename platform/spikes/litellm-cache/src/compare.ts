// T1, T2 and T8 (plan, section 6): what the gateway did to the request and to `usage`.
import { isDeepStrictEqual } from 'node:util';

/** A JSON number, string or literal as written on the wire, so `1` and `1.0` stay different. */
class Source {
  constructor(readonly text: string) {}
}

type Tree = Source | Tree[] | { [key: string]: Tree };

const SECTIONS = ['tools', 'system', 'messages', 'output_config'] as const;

export interface Redaction {
  readonly from: string;
  readonly to: string;
}

export interface Breakpoint {
  readonly path: string;
  readonly marker: string;
}

/** Every `cache_control` of a request body, sorted by path. */
export function breakpoints(body: string): Breakpoint[] {
  const found: Breakpoint[] = [];
  const walk = (value: unknown, path: readonly string[]): void => {
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'cache_control') {
        const { type, ttl } = child as { type?: unknown; ttl?: unknown };
        found.push({ path: [...path, key].join('.'), marker: JSON.stringify({ type, ttl }) });
      } else {
        walk(child, [...path, key]);
      }
    }
  };
  walk(JSON.parse(body), []);
  return found.sort((a, b) => (a.path < b.path ? -1 : 1));
}

function parseSources(body: string): Record<string, Tree> {
  const reviver = (_key: string, value: unknown, context?: { source?: string }): unknown =>
    context?.source === undefined ? value : new Source(context.source);
  return JSON.parse(body, reviver) as Record<string, Tree>;
}

/** The value as it was written, without whitespace between tokens and without `cache_control`. */
function write(tree: Tree): string {
  if (tree instanceof Source) return tree.text;
  if (Array.isArray(tree)) return `[${tree.map(write).join(',')}]`;
  const members = Object.entries(tree)
    .filter(([key]) => key !== 'cache_control')
    .map(([key, value]) => `${JSON.stringify(key)}:${write(value)}`);
  return `{${members.join(',')}}`;
}

/** The part of a request that the next turn repeats: tools, system and each message. */
function prefixParts(body: string): { tools: string; system: string; messages: string[] } {
  const { tools = [], system = [], messages = [] } = parseSources(body);
  return {
    tools: write(tools),
    system: write(system),
    messages: Array.isArray(messages) ? messages.map(write) : [],
  };
}

/**
 * T1. `sent` and `received` hold one body per turn of one conversation, in order. Returns one line
 * per problem, naming the turn and the section, never its content. With `redaction` (T8), the
 * replaced text is the only accepted difference.
 */
export function checkRequests(
  sent: readonly string[],
  received: readonly string[],
  redaction?: Redaction,
): string[] {
  if (sent.length !== received.length) {
    return [`${sent.length} requests sent, ${received.length} received`];
  }
  const problems: string[] = [];
  received.forEach((body, index) => {
    const turn = index + 1;
    const original = sent[index] ?? '';
    const expected = redaction ? original.replaceAll(redaction.from, redaction.to) : original;
    if (!isDeepStrictEqual(breakpoints(expected), breakpoints(body))) {
      problems.push(`turn ${turn}: breakpoints differ`);
    }
    const want = JSON.parse(expected) as Record<string, unknown>;
    const got = JSON.parse(body) as Record<string, unknown>;
    for (const section of SECTIONS) {
      if (!isDeepStrictEqual(want[section], got[section])) {
        problems.push(`turn ${turn}: ${section} differs in value`);
      }
    }
    if (index === 0) return;
    const before = prefixParts(received[index - 1] ?? '{}');
    const now = prefixParts(body);
    const shared = now.messages.slice(0, before.messages.length);
    const same = {
      tools: before.tools === now.tools,
      system: before.system === now.system,
      messages: isDeepStrictEqual(before.messages, shared),
    };
    for (const [section, equal] of Object.entries(same)) {
      if (!equal)
        problems.push(`turn ${turn}: ${section} is not byte-identical to turn ${turn - 1}`);
    }
  });
  return problems;
}

const USAGE_FIELDS = [
  'input_tokens',
  'output_tokens',
  'cache_read_input_tokens',
  'cache_creation_input_tokens',
  'cache_creation.ephemeral_5m_input_tokens',
  'cache_creation.ephemeral_1h_input_tokens',
] as const;

function field(value: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (at, key) =>
        at !== null && typeof at === 'object' ? (at as Record<string, unknown>)[key] : undefined,
      value,
    );
}

/** T2. The fields of `usage` that the gateway changed or dropped. */
export function checkUsage(upstream: unknown, received: unknown): string[] {
  return USAGE_FIELDS.filter((path) => field(upstream, path) !== field(received, path));
}
