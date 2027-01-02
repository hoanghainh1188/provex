// The provider type of each gateway model (issue #122, design/ADR-C08 D5), from the file LiteLLM's sidecar
// renders next to the gateway's configuration: one JSON object per line, no key in it.
import fs from 'node:fs/promises';

import { PROVIDER_TYPES, type ProviderType } from '@provex/platform-contracts';
import { z } from 'zod';

const line = z.strictObject({ model: z.string().min(1), provider_type: z.enum(PROVIDER_TYPES) });

/** Throws when a line is not one of the sidecar's. */
export function parseModelTypes(text: string): ReadonlyMap<string, ProviderType> {
  const types = new Map<string, ProviderType>();
  for (const row of text.split('\n').filter((l) => l.trim() !== '')) {
    const { model, provider_type } = line.parse(JSON.parse(row));
    // LiteLLM may spread one name over several deployments: one in the cloud makes it a cloud model.
    if (types.get(model) !== 'api') types.set(model, provider_type);
  }
  return types;
}

/**
 * Read at every call, because the sidecar renders it again when a provider changes. A file that
 * cannot be read gives no types: `local_only` then allows nothing, and the other policies do not
 * need it.
 */
export async function readModelTypes(
  file: string,
  onUnreadable: () => void,
): Promise<ReadonlyMap<string, ProviderType>> {
  try {
    return parseModelTypes(await fs.readFile(file, 'utf8'));
  } catch {
    onUnreadable();
    return new Map();
  }
}
