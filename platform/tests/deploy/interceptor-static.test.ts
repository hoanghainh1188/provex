// #122 (design/ADR-C08 D1, D3, D5, D6): the Interceptor Service in Compose, what LiteLLM asks it, and the
// routes LiteLLM opens. Live: platform/tests/integration/interceptor.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { parseModelTypes } from '../../apps/interceptor/src/index.js';
import { GUARDRAIL_PATH } from '../../packages/adapters/model-litellm/src/index.js';
import { LLM_HOOKS } from '../../packages/core/src/interceptors/index.js';
import { deployDir, loadCompose, readDeployFile, root } from './compose';
import { gatewaySettings, type GatewaySettings } from './litellm-template';

interface Service {
  image: string;
  profiles: string[];
  build: { context: string; dockerfile: string };
  environment: Record<string, string>;
  networks: string[];
  ports?: string[];
  volumes: string[];
  read_only: boolean;
  cap_drop: string[];
  cap_add?: string[];
  user?: string;
  security_opt: string[];
  healthcheck: { test: string[] };
  depends_on: Record<string, { condition: string }>;
}
const services = loadCompose().services as unknown as Record<string, Service>;
const service = services['sdlc-interceptor']!;
const template = readDeployFile('litellm/config.ctmpl');

describe('the service sdlc-interceptor (D1)', () => {
  it('is in the profile of the configuration that names it, with no published port', () => {
    expect(service.profiles).toEqual(['models']);
    expect(service.ports).toBeUndefined();
    expect(service.networks).toEqual(['sdlc']);
    expect(service.build.dockerfile).toBe('platform/apps/interceptor/Dockerfile');
    expect(service.depends_on['litellm-agent']).toEqual({ condition: 'service_healthy' });
  });

  it('has no secret in its environment; its credentials and the model types are files', () => {
    for (const name of Object.keys(service.environment)) {
      expect(name).not.toMatch(/PASSWORD|SECRET_ID$|TOKEN|KEY$/);
    }
    expect(service.volumes).toEqual([
      'interceptor-approle:/run/sdlc/approle',
      'litellm-models:/run/litellm-models:ro',
      'openbao-ca:/run/sdlc/openbao-ca:ro',
    ]);
    // LiteLLM's configuration with the provider keys is in another volume.
    expect(JSON.stringify(service.volumes)).not.toContain('litellm-config');
  });

  it('runs hardened, as the user of the image', () => {
    expect(service.read_only).toBe(true);
    expect(service.cap_drop).toEqual(['ALL']);
    expect(service.cap_add).toBeUndefined();
    expect(service.user).toBeUndefined();
    expect(service.security_opt).toEqual(['no-new-privileges:true']);
    expect(service.healthcheck.test).toEqual(['CMD', 'node', '/app/dist/healthcheck.js']);
  });

  it('reads its own secrets only, and of them LiteLLM reads the service key only', () => {
    const paths = (role: string) =>
      [
        ...readDeployFile(`openbao/bootstrap/policies/${role}.hcl`).matchAll(/^path "([^"]+)"/gm),
      ].map((m) => m[1]!);
    expect(paths('interceptor')).toEqual(['kv/data/interceptor/*']);
    expect(paths('litellm').filter((p) => p.includes('interceptor'))).toEqual([
      'kv/data/interceptor/service-key',
    ]);
  });
});

describe('what LiteLLM asks (D1, D3)', () => {
  const { guardrails } = gatewaySettings(template);

  it('asks the service at every hook, for every key, and fails closed', () => {
    const modes = { pre_llm: 'pre_call', during_llm: 'during_call', post_llm: 'post_call' };
    expect(guardrails.map((g) => g.litellm_params)).toEqual(
      LLM_HOOKS.map((hook) => ({
        guardrail: 'generic_guardrail_api',
        mode: modes[hook],
        api_base: `http://sdlc-interceptor:8080/${hook}`,
        api_key: 'from-openbao',
        default_on: true,
        unreachable_fallback: 'fail_closed',
        fail_on_error: true,
        timeout: 3,
        ...(hook === 'post_llm' ? { streaming_buffer_until_moderated: true } : {}),
      })),
    );
    expect(service.environment.SDLC_INTERCEPTOR_PORT).toBe('8080');
    expect(GUARDRAIL_PATH).toBe('/beta/litellm_basic_guardrail_api');
  });
});

describe('the routes LiteLLM opens (D6)', () => {
  it('are the same with and without the profile models, and never count_tokens', () => {
    const routes = gatewaySettings(template).general_settings.allowed_routes;
    const dev = parse(readDeployFile('litellm/config.yaml')) as GatewaySettings;
    expect(dev.general_settings.allowed_routes).toEqual(routes);
    expect(new Set(routes).size).toBe(routes.length);
    for (const route of routes) expect(route).toMatch(/^\/[a-z0-9/_]+$/);
    expect(routes.join()).not.toMatch(/count_tokens|token_counter|utils|responses/);
  });

  it('include every route the gateway adapter calls', () => {
    const folder = path.join(root, 'platform/packages/adapters/model-litellm/src');
    const source = fs
      .readdirSync(folder)
      .filter((file) => file !== 'guardrail.ts')
      .map((file) => fs.readFileSync(path.join(folder, file), 'utf8'))
      .join('\n');
    const called = [...source.matchAll(/'(\/(?:v1|key|team|model|spend|health)\/[a-z0-9/_]+)'/g)];
    expect(called.length).toBeGreaterThan(5);
    const routes = gatewaySettings(template).general_settings.allowed_routes;
    for (const [, route] of called) expect(routes, route).toContain(route);
  });
});

describe('the provider types for the residency guard (D5)', () => {
  /** Provider → its models, each with its type, of both templates. */
  const byProvider = (text: string, model: RegExp) =>
    Object.fromEntries(
      text
        .split(/\{\{- if in \$providers "/)
        .slice(1)
        .map((block) => [
          block.slice(0, block.indexOf('"')),
          [...block.matchAll(model)].map((m) => [m[1]!.replace(/^"|"$/g, ''), m[2]!]),
        ]),
    );

  it('both templates have the same models and types', () => {
    const wanted = byProvider(
      template,
      /- model_name: (.+)\n[\s\S]*?\n\s+provider_type: (\S+)/g,
    );
    expect(Object.keys(wanted).length).toBeGreaterThan(2);
    expect(
      byProvider(readDeployFile('litellm/models.ctmpl'), /^\{"model": (.+), "provider_type": "(\S+)"\}$/gm),
    ).toEqual(wanted);
  });

  it('are rendered without a key, readable by the service', () => {
    const models = readDeployFile('litellm/models.ctmpl');
    expect(models).not.toMatch(/api_key|master|salt/);
    const agent = readDeployFile('litellm/agent.hcl');
    expect(agent).toMatch(
      /destination\s+= "\/run\/litellm-models\/models\.jsonl"\n\s+perms\s+= "0644"/,
    );
  });

  it('are read line by line; a wrong line fails, and a name with a cloud deployment is a cloud model', () => {
    const line = (model: string, type: string) =>
      JSON.stringify({ model, provider_type: type }) + '\n';
    expect([...parseModelTypes(`\n${line('a', 'api')}${line('b', 'self_hosted')}`)]).toEqual([
      ['a', 'api'],
      ['b', 'self_hosted'],
    ]);
    const both = [line('a', 'api'), line('a', 'self_hosted')];
    for (const text of [both.join(''), both.reverse().join('')]) {
      expect(parseModelTypes(text).get('a')).toBe('api');
    }
    expect([...parseModelTypes('\n')]).toEqual([]);
    for (const bad of ['x', '{}', line('a', 'other'), line('', 'api')]) {
      expect(() => parseModelTypes(bad), bad).toThrow();
    }
  });
});

describe('bootstrap.sh interceptor-credentials', () => {
  const bootstrap = readDeployFile('openbao/bootstrap.sh');
  const body = /^cmd_interceptor_credentials\(\) \{[\s\S]*?^\}$/m.exec(bootstrap)?.[0] ?? '';

  it('is a command of --help', () => {
    const r = spawnSync(path.join(deployDir, 'openbao/bootstrap.sh'), ['--help'], {
      encoding: 'utf8',
      env: { ...process.env, SDLC_ENV_FILE: '/nonexistent/.env' },
    });
    expect(r.stdout).toContain('interceptor-credentials');
  });

  it('makes the service key inside OpenBao, and never replaces one', () => {
    expect(body).toContain('platform_credentials interceptor sdlc-interceptor models');
    expect(body).toContain('/dev/urandom');
    expect(body).toContain('bao kv put -mount=kv -cas=0 interceptor/service-key value=-');
  });
});
