import { jest } from '@jest/globals';
import { runService } from './run-service.js';

describe('runService', () => {
  it('listens on the configured port and does not exit on success', async () => {
    const listen = jest.fn(async (_port: number) => undefined);
    const exit = jest.fn();
    await runService(
      'svc',
      async () => ({ app: { listen }, port: 3001 }),
      exit,
      () => undefined,
    );
    expect(listen).toHaveBeenCalledWith(3001);
    expect(exit).not.toHaveBeenCalled();
  });

  it('exits with code 1 and prints one line when the start fails (bad configuration)', async () => {
    const exit = jest.fn();
    const lines: string[] = [];
    await runService(
      'svc',
      async () => {
        throw new Error('Invalid svc configuration: X is required');
      },
      exit,
      (l) => lines.push(l),
    );
    expect(exit).toHaveBeenCalledWith(1);
    expect(lines).toEqual(['svc failed to start: Invalid svc configuration: X is required']);
  });

  it('exits with code 1 when listening fails, and never prints a non-error value', async () => {
    const exit = jest.fn();
    const lines: string[] = [];
    await runService(
      'svc',
      async () => ({
        app: {
          listen: async () => {
            throw 'secret-looking string';
          },
        },
        port: 1,
      }),
      exit,
      (l) => lines.push(l),
    );
    expect(exit).toHaveBeenCalledWith(1);
    expect(lines).toEqual(['svc failed to start: unknown error']);
  });
});
