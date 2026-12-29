// The answers the fake sends, and the checks of what it is sent.

export interface Reply {
  status: number;
  type: string;
  body: string;
}
export interface Context {
  /** Address of this server, for the links in its answers. */
  root: string;
  method: string;
  body: Fields;
  /** Header X-Trial-User: send-gitlab-review.sh writes as the reviewer. */
  trialUser: string | undefined;
}
export type Fields = Readonly<Record<string, unknown>>;

/** The request is wrong: answered with 400. */
export class BadRequest extends Error {}

export const json = (status: number, value: unknown): Reply => ({
  status,
  type: 'application/json',
  body: JSON.stringify(value),
});
export const plain = (body: string): Reply => ({ status: 200, type: 'text/plain; charset=utf-8', body });
export const page = (body: string): Reply => ({ status: 200, type: 'text/html; charset=utf-8', body });
export const notFound = (): Reply => json(404, { message: 'Not Found' });

/** A number in a path; anything else is NaN, which no record has. */
export const id = (part: string | undefined): number => (/^\d+$/.test(part ?? '') ? Number(part) : NaN);

export function parseFields(text: string): Fields {
  let value: unknown;
  try {
    value = JSON.parse(text || '{}');
  } catch {
    throw new BadRequest('the body is not JSON');
  }
  return asFields(value, 'the body');
}

export function asFields(value: unknown, what: string): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new BadRequest(`${what} is not an object`);
  return value as Fields;
}

/** A text field; without `fallback` it is required. */
export function text(fields: Fields, name: string, fallback?: string): string {
  const value = fields[name] ?? fallback;
  if (typeof value !== 'string') throw new BadRequest(`${name} is not a string`);
  return value;
}

/** A line of a file: the engine reads it as an unsigned integer. */
export function line(fields: Fields): number {
  const value = fields.line;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
    throw new BadRequest('line is not a line number');
  return value;
}

/** A branch name, which is passed to git: never an option or a range. */
export function branch(fields: Fields, name: string): string {
  const value = text(fields, name);
  if (!/^[\w][\w./-]*$/.test(value) || value.includes('..')) throw new BadRequest(`${name} is not a branch`);
  return value;
}
