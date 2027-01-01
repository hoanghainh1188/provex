/** Aborts on Ctrl-C, `kill` and a closed terminal window, so the caller's cleanup still runs. */
export function interruptSignal(): AbortSignal {
  const controller = new AbortController();
  const stop = (): void => {
    console.error('stopping, please wait for the cleanup');
    controller.abort(new Error('stopped by the person'));
  };
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(name, stop);
  // A closed window takes the output with it; a failed write must not end the cleanup.
  for (const stream of [process.stdout, process.stderr]) stream.on('error', () => undefined);
  return controller.signal;
}
