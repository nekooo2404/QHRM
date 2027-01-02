import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  createKpiCycleSchema,
  createKpiEvaluationSchema,
  createProbationReviewSchema,
  decideProbationReviewSchema,
  submitKpiManagerReviewSchema,
  submitKpiSelfReviewSchema,
  submitProbationSelfSchema,
  syncKpiBonusToPayrollSchema,
} from '@qhrm/shared';
import { ZodValidationPipe } from '../../../shared/zod-validation.pipe';
import { ActorResolverService } from '../../iam/infrastructure/actor-resolver.service';
import { Wave3PerformanceUseCases } from '../application/wave3-performance.use-cases';

@Controller('/api/v1/performance')
export class PerformanceController {
  constructor(
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
    @Inject(Wave3PerformanceUseCases) private readonly performance: Wave3PerformanceUseCases,
  ) {}

  @Get('overview')
  async getOverview(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Query('cycleId') cycleId?: string,
    @Query('legalEntityId') legalEntityId?: string,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    return this.performance.getOverview(actor, cycleId, legalEntityId);
  }

  @Post('cycles')
  async createCycle(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body(new ZodValidationPipe(createKpiCycleSchema)) body: any,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    return this.performance.createKpiCycle(actor, body, headers);
  }

  @Post('evaluations')
  async createEvaluation(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body(new ZodValidationPipe(createKpiEvaluationSchema)) body: any,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    return this.performance.createEvaluation(actor, body, headers);
  }

  @Post('evaluations/:id/self-review')
  async submitSelfReview(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitKpiSelfReviewSchema)) body: any,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    return this.performance.submitSelfReview(actor, id, body, headers);
  }

  @Post('evaluations/:id/manager-review')
  async submitManagerReview(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitKpiManagerReviewSchema)) body: any,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    return this.performance.submitManagerReview(actor, id, body, headers);
  }

  @Post('evaluations/:id/sync-payroll')
  async syncEvaluationBonusToPayroll(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(syncKpiBonusToPayrollSchema)) body: any,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    return this.performance.syncEvaluationBonusToPayroll(actor, id, body, headers);
  }

  @Post('cycles/:id/sync-all-payroll')
  async syncCycleBonusesToPayroll(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    return this.performance.syncCycleBonusesToPayroll(actor, id, headers);
  }

  @Post('probation-reviews')
  async createProbationReview(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body(new ZodValidationPipe(createProbationReviewSchema)) body: any,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    return this.performance.createProbationReview(actor, body, headers);
  }

  @Post('probation-reviews/:id/self-review')
  async submitProbationSelfReview(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitProbationSelfSchema)) body: any,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    return this.performance.submitProbationSelfReview(actor, id, body, headers);
  }

  @Post('probation-reviews/:id/decide')
  async decideProbationReview(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(decideProbationReviewSchema)) body: any,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    return this.performance.decideProbationReview(actor, id, body, headers);
  }
}
