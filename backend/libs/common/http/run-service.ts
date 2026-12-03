export interface StartedService {
  app: { listen(port: number): Promise<unknown> };
  port: number;
}

/**
 * Entry-point runner shared by the three `main.ts` files: builds the app (which validates its configuration first)
 * and listens. Any failure is printed as one line (message only, never a stack or values) and ends the process with
 * exit code 1, so an orchestrator sees a failed start. `exit` and `report` are injectable for tests.
 */
export async function runService(
  name: string,
  start: () => Promise<StartedService>,
  exit: (code: number) => void = (code) => process.exit(code),
  report: (line: string) => void = (line) => console.error(line),
): Promise<void> {
  try {
    const { app, port } = await start();
    await app.listen(port);
  } catch (err) {
    report(`${name} failed to start: ${err instanceof Error ? err.message : 'unknown error'}`);
    exit(1);
  }
}
