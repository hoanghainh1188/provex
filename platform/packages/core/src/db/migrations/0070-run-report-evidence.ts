// Migration 0070: the evidence kind `run_report` (issue #120, design/ADR-C05 "Báo cáo", D-05 section
// 6.6, version 1.86). Rules for every migration: see the header of 0001-tenancy.ts and
// design/ADR-M09. Migrations 0001–0069 are merged and never edited.
//
// - `run_report`: what the agent of a succeeded run says about its work, cleaned, capped and scanned
//   for secrets by the runner. Stored in the diffs store next to the run's `diff`; the worker puts it
//   in the pull request. Untrusted text: the run event `report_stored` holds its SHA-256 and size only.
import { defineMigration } from './define.js';

const OLD_KINDS = `'spec', 'plan', 'proposal', 'diff', 'ci_result', 'test_report', 'scan_report',
  'review', 'cost_summary', 'disclosure_note', 'knowledge_read', 'context_snapshot', 'memory_diff'`;

const check = (kinds: string) => [
  `ALTER TABLE evidence_items DROP CONSTRAINT evidence_items_kind_check`,
  `ALTER TABLE evidence_items ADD CONSTRAINT evidence_items_kind_check CHECK (kind IN (${kinds}))`,
];

export const migration0070RunReportEvidence = defineMigration({
  up: check(`${OLD_KINDS}, 'run_report'`),
  down: check(OLD_KINDS),
});
