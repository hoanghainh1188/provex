// The texts the engine gets at `start` (#120, ADR-C05 D4). They are data: the engine puts each one in a
// delimited block of its prompt. Cleaned and capped here, before they leave the runner.
import type { StartRequest } from '@provex/contracts';
import type { AgentTask } from '@provex/platform-contracts';

import { AgentRunError } from '../agent/errors.js';
import { capText, cleanText } from '../agent/text.js';

/** Under the limit of the Engine API (65,536), with room for the cut note. */
const MAX_CHARS = 64_000;
const CUT_NOTE = '\n[The platform cut the text here.]';

const CI_FAILED =
  'CI failed on the previous change for this task. Its log is not included. Check the change ' +
  'with lint, type check, tests and build.';

type Task = StartRequest['task'];

function block(text: string, truncated = false): Task['plan'] {
  const capped = capText(cleanText(text), MAX_CHARS, CUT_NOTE);
  if (capped.text === '') return null;
  return { text: capped.text, truncated: truncated || capped.truncated };
}

export function engineTask(task: AgentTask): Task {
  const spec = task.spec.text && block(task.spec.text.text, task.spec.text.truncated);
  if (!spec) throw new AgentRunError('task_unavailable');
  const { taskText, summary } = task.plan;
  const { reviewFeedback } = task;
  return {
    spec,
    plan: taskText ? block(taskText.text, taskText.truncated) : block(summary ?? ''),
    feedback: reviewFeedback
      ? block(reviewFeedback.text, reviewFeedback.truncated)
      : task.ciFailed === true
        ? block(CI_FAILED)
        : null,
  };
}
