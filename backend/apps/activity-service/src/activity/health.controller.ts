import { Controller, Get, Header } from '@nestjs/common';
import { Public } from '../../../../libs/common/identity/participant.js';

/** Liveness probe at `GET /health` (outside `/api`, never routed by the gateway); the gateway aggregates it. */
@Public()
@Controller('health')
export class HealthController {
  @Get()
  @Header('Cache-Control', 'no-store')
  health(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
