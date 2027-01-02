// The report of a run in its pull request (#120, ADR-C05): the one text of an agent the platform
// publishes. It stands in a code block, where GitHub reads no mention, link, image, HTML or closing
// keyword, under a heading that says who wrote it.
import { createHash } from 'node:crypto';

import type { EvidenceStore } from '@provex/platform-contracts';
import { t } from '@provex/messages';

import type { Run } from '../db/schema.js';
import type { TenantScope } from '../db/tenant-scope.js';

/** Why the runner withheld a report (run event `report_withheld`). */
export type RunReportWithheldReason =
  'virtual_key' | 'secret_found' | 'scan_failed' | 'store_failed';

/** More than the runner's cap of 16,000 characters can need in UTF-8. */
const REPORT_MAX_BYTES = 64_000;

/** The stored report of a run; undefined when there is none or it cannot be read as stored. */
export async function readRunReport(
  scope: TenantScope,
  store: Pick<EvidenceStore, 'get'> | undefined,
  run: Pick<Run, 'id' | 'intent_id'>,
): Promise<string | undefined> {
  if (!store) return undefined;
  const item = (await scope.evidenceItems.listForIntent(run.intent_id)).find(
    ({ run_id, kind }) => run_id === run.id && kind === 'run_report',
  );
  if (!item) return undefined;
  try {
    const bytes = await store.get(item.storage_uri, { maxBytes: REPORT_MAX_BYTES });
    if (createHash('sha256').update(bytes).digest('hex') !== item.sha256) return undefined;
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // The pull request opens without it, and says so.
    return undefined;
  }
}

/** The report's section of a pull request body. */
export function reportSection(report: string | undefined): string {
  if (report === undefined) return t('pr.report.none');
  const longest = Math.max(0, ...[...report.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${t('pr.report.heading')}\n\n${fence}text\n${report}\n${fence}`;
}
