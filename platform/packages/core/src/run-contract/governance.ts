// The `governance` block of a Run Contract v6 from the policy of today: gate × risk (ADR-C06 D3).
// This is the one place of that mapping. #124 replaces it with policy per action, risk and
// environment.
//
// The modes are those at the time of issue. The control plane resolves each gate again when the
// intent gets there; the engine performs none of these actions.
import type {
  ChangeFlag,
  DataClass,
  Duration,
  OversightResolution,
  PolicyEngine,
  ProjectConfig,
  RiskTier,
  RunContractAutonomy,
} from '@provex/platform-contracts';

import { blockWindowDuration } from '../workflow/hotl.js';
import type { EngineRunContract } from './canonical.js';
import { RunContractError } from './errors.js';

type Governance = EngineRunContract['governance'];
type ActionMode = Governance['action_modes'][number];
type Mode = Pick<ActionMode, 'mode' | 'block_window_min'>;

export interface GovernanceFacts {
  readonly config: ProjectConfig;
  readonly configHash: string;
  readonly policy: Pick<PolicyEngine, 'oversightMode'>;
  readonly riskTier: RiskTier;
  readonly dataClass: DataClass;
  /** Change flags of the plan: some need two people at G7. */
  readonly changeFlags: readonly ChangeFlag[];
  readonly autonomyLevel: RunContractAutonomy;
}

/** `prohibited` data never reaches a model, so it has no class in a contract. */
const DATA_CLASS = {
  public: 'public',
  internal: 'internal',
  client_confidential: 'confidential',
  client_restricted: 'restricted',
  prohibited: null,
} as const satisfies Record<DataClass, Governance['data_class'] | null>;

/**
 * Projects have no environment yet, so the strictest one: `merge` and `deploy` are never `auto`
 * (I7) and no interceptor may fail open (I8).
 */
const ENVIRONMENT = 'prod';

const AUTO: Mode = { mode: 'auto', block_window_min: null };
const FORBIDDEN: Mode = { mode: 'forbidden', block_window_min: null };

/** The largest window schema 6 can hold. */
const MAX_WINDOW_MIN = 1440;

function dayMinutes(config: ProjectConfig): number {
  const minutes = (time: string) => {
    const [hour = 0, minute = 0] = time.split(':').map(Number);
    return hour * 60 + minute;
  };
  const { start, end } = config.escalation.calendar.working_hours;
  return minutes(end) - minutes(start);
}

/** Minutes of the window as the project counts them: of working time for a working unit. */
function windowMinutes(window: Duration, config: ProjectConfig): number {
  const perUnit = {
    minutes: 1,
    hours: 60,
    days: 24 * 60,
    working_hours: 60,
    working_days: dayMinutes(config),
  }[window.unit];
  return Math.min(Math.ceil(window.value * perUnit), MAX_WINDOW_MIN);
}

function modeOf(resolution: OversightResolution, window: Duration, config: ProjectConfig): Mode {
  switch (resolution.mode) {
    case 'HITL':
      return { mode: resolution.approvalsNeeded >= 2 ? 'dual' : 'hitl', block_window_min: null };
    case 'HOTL': {
      const minutes = windowMinutes(window, config);
      // Nobody can block within no time.
      return minutes === 0 ? AUTO : { mode: 'hotl', block_window_min: minutes };
    }
    case 'AUDIT':
    case 'POLICY':
      return AUTO;
  }
}

export function resolveGovernance(facts: GovernanceFacts): Governance {
  const { config, policy, riskTier, changeFlags } = facts;
  const dataClass = DATA_CLASS[facts.dataClass];
  if (dataClass === null) {
    throw new RunContractError(
      'invalid_input',
      'no Run Contract is issued for prohibited data',
      'governance.data_class',
    );
  }
  const gate = (code: 'G5' | 'G7' | 'G8'): Mode =>
    modeOf(
      policy.oversightMode({
        gate: code,
        riskTier,
        changeFlags,
        ...(code === 'G8' ? { context: { environment: 'production' as const } } : {}),
      }),
      blockWindowDuration(config, code),
      config,
    );
  // The platform pushes and opens the pull request once G5 lets the run pass. The result of an L1
  // run is a proposal: nothing of it is pushed (ADR-M33 §2.9).
  const publish = facts.autonomyLevel === 'L1' ? FORBIDDEN : gate('G5');
  return {
    risk_tier: riskTier,
    environment: ENVIRONMENT,
    data_class: dataClass,
    policy_sha256: facts.configHash,
    action_modes: [
      { action: 'deploy', ...gate('G8') },
      { action: 'merge', ...gate('G7') },
      { action: 'open_pr', ...publish },
      // The platform writes comments of codes only; the engine writes none.
      { action: 'post_comment', ...AUTO },
      { action: 'push_branch', ...publish },
    ],
  };
}
