import { Controller, Get, Header, NotFoundException, Param, StreamableFile, UseGuards } from '@nestjs/common';
import type { VerificationSubjectDto } from '../../../../libs/contracts/index.js';
import { ServiceKeyGuard } from '../../../../libs/common/internal/service-key.guard.js';
import { Public } from '../../../../libs/common/identity/participant.js';
import { ActivitiesService } from './activities.service.js';

/**
 * Service-to-service API for verification-service (plan section 2 step 3; FR-024, FR-028). `@Public()` only opts
 * out of the participant guard: the service-key guard is the credential, so no participant identity can ever
 * reach these routes. The prefix is excluded from `/api` and the gateway never routes `/internal/**` (T6).
 */
@Public()
@UseGuards(ServiceKeyGuard)
@Controller('internal/v1/activities')
export class InternalActivitiesController {
  constructor(private readonly activities: ActivitiesService) {}

  @Get(':id/verification-subject')
  @Header('Cache-Control', 'private, no-store')
  async subject(@Param('id') id: string): Promise<VerificationSubjectDto> {
    const subject = await this.activities.getVerificationSubject(id);
    if (!subject) throw new NotFoundException({ code: 'activity.notFound', message: 'Activity not found' });
    return subject;
  }

  @Get(':id/photos/:photoId')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async photo(@Param('id') id: string, @Param('photoId') photoId: string) {
    const { buffer, mimeType } = await this.activities.getPhotoForVerification(id, photoId);
    return new StreamableFile(buffer, { type: mimeType });
  }
}
