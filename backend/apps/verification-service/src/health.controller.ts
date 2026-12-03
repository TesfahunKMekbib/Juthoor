import { Controller, Get, Header } from '@nestjs/common';

/** Liveness probe at `GET /health` (outside `/api`, never routed by the gateway); the gateway aggregates it. */
@Controller('health')
export class HealthController {
  @Get()
  @Header('Cache-Control', 'no-store')
  health(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
