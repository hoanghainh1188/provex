// What the agent of a succeeded run says about its work, for the pull request (#120, ADR-C05). It is
// untrusted text for a public place: cleaned, capped, and scanned for secrets with the same Gitleaks
// and configuration as the run's diff. The run events hold codes, the hash and the size only.
import { parseTenantId, type PlatformDatabase, type RunReportWithheldReason } from '@provex/core';
import type { EvidenceStore, RedactedSecret, RunContractView } from '@provex/platform-contracts';

import { capText, cleanText } from '../agent/text.js';
import type { RunnerSettings } from '../settings.js';
import { scanTextForSecrets } from './secrets.js';

export const REPORT_MAX_CHARS = 16_000;
const CUT_NOTE = '\n[The platform cut the report here.]';

export interface ReportDeps {
  readonly db: PlatformDatabase;
  readonly settings: Pick<RunnerSettings, 'git' | 'secretScan'>;
  /** The evidence store of diffs (key prefix `diffs/`). */
  readonly evidence: Pick<EvidenceStore, 'put'>;
}

/** Stores the report, or records why it is withheld. An empty report is no report. */
export async function storeReport(
  deps: ReportDeps,
  contract: RunContractView,
  cloneDir: string,
  raw: string,
  virtualKey: RedactedSecret,
): Promise<void> {
  const scope = deps.db.forTenant(parseTenantId(contract.tenant_id));
  const withhold = (reason: RunReportWithheldReason) =>
    scope.runEvents.append(contract.run_id, 'report_withheld', { reason });

  const cleaned = cleanText(raw);
  if (cleaned === '') return;
  // Before the cut, which could leave half a key.
  const key = virtualKey.reveal();
  if (raw.includes(key) || cleaned.includes(key)) {
    await withhold('virtual_key');
    return;
  }
  const scan = await scanTextForSecrets({
    settings: deps.settings.secretScan,
    cloneDir,
    baseSha: contract.base_sha,
    gitTimeoutMs: deps.settings.git.timeoutMs,
    text: cleaned,
  });
  if (scan.result !== 'clean') {
    await withhold(scan.result === 'found' ? 'secret_found' : 'scan_failed');
    return;
  }
  const { text } = capText(cleaned, REPORT_MAX_CHARS, CUT_NOTE);
  try {
    const { uri, sha256, sizeBytes } = await deps.evidence.put(
      contract.tenant_id,
      `${contract.intent_id}/${contract.run_id}.report.txt`,
      Buffer.from(text, 'utf8'),
      'text/plain; charset=utf-8',
    );
    await scope.transaction(async (tx) => {
      await tx.evidenceItems.record({
        intentId: contract.intent_id,
        runId: contract.run_id,
        kind: 'run_report',
        storageUri: uri,
        sha256,
        sizeBytes,
      });
      await tx.runEvents.append(contract.run_id, 'report_stored', {
        sha256,
        size_bytes: sizeBytes,
      });
    });
  } catch {
    await withhold('store_failed');
  }
}
