// The part of LiteLLM's production template (platform/deploy/litellm/config.ctmpl) that is not about model
// providers: the open routes and the guardrails (#122). Shared with the live test, so that test
// runs LiteLLM with what the server runs.
import { parse } from 'yaml';

export interface GatewaySettings {
  readonly general_settings: { readonly allowed_routes: string[] };
  readonly guardrails: {
    readonly guardrail_name: string;
    readonly litellm_params: Record<string, unknown>;
  }[];
}

/** What OpenBao would fill in for the key of the Interceptor Service. */
export const SERVICE_KEY_PLACEHOLDER = 'from-openbao';

export function gatewaySettings(template: string): GatewaySettings {
  const text = template
    .slice(template.indexOf('general_settings:'))
    .replace(/\{\{-? (with|end)\b.*?\}\}/g, '')
    .replace(/\{\{ \.Data\.data\.value \| toJSON \}\}/g, JSON.stringify(SERVICE_KEY_PLACEHOLDER))
    .replace(/\{\{ \. \| toJSON \}\}/g, '"endpoint"');
  return parse(text) as GatewaySettings;
}
