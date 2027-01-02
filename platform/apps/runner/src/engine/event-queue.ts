// The event queue of a ProvEx Engine that died (issue #118, ADR-C05 D6, D7): `/state/events.jsonl`, read
// through the stopped container. The engine wrote it, so it is untrusted: the events in it are
// checked like those of a `poll`.
import type { DockerClient } from '../docker/client.js';
import { RunnerError } from '../errors.js';
import type { RunnerSettings } from '../settings.js';
import { ownSandbox } from '../workspace/export.js';
import { untarFile } from '../workspace/untar.js';

const QUEUE_FILE = 'events.jsonl';
const MAX_QUEUE_BYTES = 32 * 1024 * 1024;

/** The events as JSON documents. A last line without a line feed is a cut write: left out. */
export async function readEventQueue(
  docker: DockerClient,
  settings: Pick<RunnerSettings, 'instance'>,
  runId: string,
): Promise<string[]> {
  const container = await ownSandbox(docker, settings, runId);
  const archive = await docker.getArchive(container, `/state/${QUEUE_FILE}`);
  try {
    const content = await untarFile(archive, QUEUE_FILE, MAX_QUEUE_BYTES);
    return content.toString('utf8').split('\n').slice(0, -1);
  } catch (error) {
    if (error instanceof RunnerError) throw error;
    throw new RunnerError('runner.workspace.archive_invalid'); // the stream broke off
  } finally {
    archive.destroy();
  }
}
