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
  type RequestContextActor,
} from '@qhrm/shared';
import { ZodValidationPipe } from '../../../shared/zod-validation.pipe';
import { CurrentActor } from '../../iam/infrastructure/oidc-jwt-auth.guard';
import { Wave3PerformanceUseCases } from '../application/wave3-performance.use-cases';

@Controller('/api/v1/performance')
export class PerformanceController {
  constructor(
    @Inject(Wave3PerformanceUseCases) private readonly performance: Wave3PerformanceUseCases,
  ) {}

  @Get('overview')
  async getOverview(
    @CurrentActor() actor: RequestContextActor,
    @Query('cycleId') cycleId?: string,
    @Query('legalEntityId') legalEntityId?: string,
  ) {
    return this.performance.getOverview(actor, cycleId, legalEntityId);
  }

  @Post('cycles')
  async createCycle(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body(new ZodValidationPipe(createKpiCycleSchema)) body: any,
  ) {
    return this.performance.createKpiCycle(actor, body, headers);
  }

  @Post('evaluations')
  async createEvaluation(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body(new ZodValidationPipe(createKpiEvaluationSchema)) body: any,
  ) {
    return this.performance.createEvaluation(actor, body, headers);
  }

  @Post('evaluations/:id/self-review')
  async submitSelfReview(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitKpiSelfReviewSchema)) body: any,
  ) {
    return this.performance.submitSelfReview(actor, id, body, headers);
  }

  @Post('evaluations/:id/manager-review')
  async submitManagerReview(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitKpiManagerReviewSchema)) body: any,
  ) {
    return this.performance.submitManagerReview(actor, id, body, headers);
  }

  @Post('evaluations/:id/sync-payroll')
  async syncEvaluationBonusToPayroll(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = new ZodValidationPipe(syncKpiBonusToPayrollSchema).transform(rawBody ?? {});
    return this.performance.syncEvaluationBonusToPayroll(actor, id, body, headers);
  }

  @Post('cycles/:id/sync-all-payroll')
  async syncCycleBonusesToPayroll(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.performance.syncCycleBonusesToPayroll(actor, id, headers);
  }

  @Post('probation-reviews')
  async createProbationReview(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body(new ZodValidationPipe(createProbationReviewSchema)) body: any,
  ) {
    return this.performance.createProbationReview(actor, body, headers);
  }

  @Post('probation-reviews/:id/self-review')
  async submitProbationSelfReview(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitProbationSelfSchema)) body: any,
  ) {
    return this.performance.submitProbationSelfReview(actor, id, body, headers);
  }

  @Post('probation-reviews/:id/decide')
  async decideProbationReview(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(decideProbationReviewSchema)) body: any,
  ) {
    return this.performance.decideProbationReview(actor, id, body, headers);
  }
}
