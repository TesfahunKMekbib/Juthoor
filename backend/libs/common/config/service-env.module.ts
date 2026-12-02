import { type DynamicModule, Global, Module } from '@nestjs/common';

/** Injection token for the validated environment of this service (the same object the config checks ran on). */
export const SERVICE_ENV = Symbol('SERVICE_ENV');
export type ServiceEnv = Readonly<Record<string, string | undefined>>;

/**
 * Makes the validated env available to every provider, so the configuration that was checked at boot is the one in
 * use (no second read of process.env inside a module). Exception: values read when a module file loads, such as the
 * upload limits in decorators of `activities.controller.ts`, still come from process.env; entry points pass
 * process.env, and the e2e harness sets those variables before importing the app.
 */
@Global()
@Module({})
export class ServiceEnvModule {
  static forRoot(env: ServiceEnv): DynamicModule {
    return { module: ServiceEnvModule, providers: [{ provide: SERVICE_ENV, useValue: env }], exports: [SERVICE_ENV] };
  }
}
