import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  aggregateAttendancePeriodSchema,
  checkInSchema,
  claimAttendanceSchema,
  closeAttendancePeriodSchema,
  createWorkShiftSchema,
  decideApprovalRequestSchema,
  importExcelSchema,
  reopenAttendancePeriodSchema,
  submitApprovalRequestSchema,
  updateWorkShiftSchema,
  type RequestContextActor,
} from '@qhrm/shared';
import { CurrentActor } from '../../iam/infrastructure/oidc-jwt-auth.guard';
import { validateWithZod } from '../../../shared/zod-validation.pipe';
import { AttendanceLeaveUseCases } from '../application/attendance-leave.use-cases';

@Controller('api/v1/attendance-leave')
export class AttendanceLeaveController {
  constructor(
    @Inject(AttendanceLeaveUseCases) private readonly useCases: AttendanceLeaveUseCases,
  ) {}

  @Get('summary')
  getSummary(
    @CurrentActor() actor: RequestContextActor,
    @Query('period') period?: string,
    @Query('workDate') workDate?: string,
  ) {
    return this.useCases.getSummary(actor, period, workDate);
  }

  @Post('send-confirmation-emails')
  sendAttendanceConfirmationEmails(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Query('period') period?: string,
  ) {
    return this.useCases.sendConfirmationEmails(actor, period, headers);
  }

  @Post('confirm')
  confirmMyAttendance(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Query('period') period?: string,
  ) {
    return this.useCases.confirmMyAttendance(actor, period, headers);
  }

  @Post('claim')
  claimAttendanceDiscrepancy(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(claimAttendanceSchema, rawBody);
    return this.useCases.claimAttendanceDiscrepancy(actor, body, headers);
  }

  @Post('check-in')
  checkIn(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(checkInSchema, rawBody ?? {});
    return this.useCases.checkInOut(actor, body, headers);
  }

  @Post('requests')
  submitRequest(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(submitApprovalRequestSchema, rawBody);
    return this.useCases.submitApprovalRequest(actor, body, headers);
  }

  @Post('requests/:id/decide')
  decideRequest(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(decideApprovalRequestSchema, rawBody);
    return this.useCases.decideApprovalRequest(actor, id, body, headers);
  }

  @Post('import-excel')
  importAttendanceExcel(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(importExcelSchema, rawBody);
    return this.useCases.importAttendanceExcel(actor, body, headers);
  }

  // ---- Work Shifts CRUD ----
  @Get('shifts')
  listShifts(
    @CurrentActor() actor: RequestContextActor,
    @Query('legalEntityId') legalEntityId?: string,
  ) {
    return this.useCases.listShifts(actor, legalEntityId);
  }

  @Post('shifts')
  createShift(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createWorkShiftSchema, rawBody);
    return this.useCases.createShift(actor, body, headers);
  }

  @Patch('shifts/:id')
  updateShift(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(updateWorkShiftSchema, rawBody);
    return this.useCases.updateShift(actor, id, body, headers);
  }

  @Delete('shifts/:id')
  deleteShift(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.useCases.deleteShift(actor, id, headers);
  }

  // ---- Monthly Attendance Periods (Aggregate -> Close -> Reopen) ----
  @Get('periods')
  listPeriods(@CurrentActor() actor: RequestContextActor) {
    return this.useCases.listAttendancePeriods(actor);
  }

  @Post('periods/aggregate')
  aggregatePeriod(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(aggregateAttendancePeriodSchema, rawBody);
    return this.useCases.aggregateAttendancePeriod(actor, body, headers);
  }

  @Post('periods/:id/close')
  closePeriod(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(closeAttendancePeriodSchema, rawBody ?? {});
    return this.useCases.closeAttendancePeriod(actor, id, body, headers);
  }

  @Post('periods/:id/reopen')
  reopenPeriod(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(reopenAttendancePeriodSchema, rawBody);
    return this.useCases.reopenAttendancePeriod(actor, id, body, headers);
  }
}
