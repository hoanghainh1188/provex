import { formatIssue, loadProjectConfig } from '@provex/config';
import { createSimplePolicyEngine } from '@provex/adapter-policy-simple';
import type { ModelRef, PolicyEngine } from '@provex/platform-contracts';

/** An engine over the default configuration plus an optional project override (YAML). */
export function engineFor(overrideYaml = '', models: readonly ModelRef[] = []): PolicyEngine {
  const result = loadProjectConfig(overrideYaml);
  if (!result.ok) throw new Error(result.errors.map((e) => formatIssue(e)).join('\n'));
  return createSimplePolicyEngine({ config: result.config, models });
}
