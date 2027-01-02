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
  bulkShiftRosterAssignSchema,
  claimAttendanceSchema,
  closeAttendancePeriodSchema,
  createApprovalWorkflowRuleSchema,
  createWorkLocationSchema,
  createWorkShiftSchema,
  decideApprovalRequestSchema,
  importExcelSchema,
  mobileCheckInSchema,
  reopenAttendancePeriodSchema,
  submitApprovalRequestSchema,
  updateApprovalWorkflowRuleSchema,
  updateWorkLocationSchema,
  updateWorkShiftSchema,
  type RequestContextActor,
} from '@qhrm/shared';
import { CurrentActor } from '../../iam/infrastructure/oidc-jwt-auth.guard';
import { validateWithZod } from '../../../shared/zod-validation.pipe';
import { AttendanceLeaveUseCases } from '../application/attendance-leave.use-cases';
import { Wave1OperationsUseCases } from '../application/wave1-operations.use-cases';

@Controller('api/v1/attendance-leave')
export class AttendanceLeaveController {
  constructor(
    @Inject(AttendanceLeaveUseCases) private readonly useCases: AttendanceLeaveUseCases,
    @Inject(Wave1OperationsUseCases) private readonly wave1Ops: Wave1OperationsUseCases,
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
    const body = validateWithZod(mobileCheckInSchema, rawBody ?? {});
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

  // ---- Wave 1: Dynamic Multi-Level Approval Workflow Rules ----
  @Get('workflow-rules')
  listWorkflowRules(@CurrentActor() actor: RequestContextActor) {
    return this.wave1Ops.listWorkflowRules(actor);
  }

  @Post('workflow-rules')
  createWorkflowRule(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createApprovalWorkflowRuleSchema, rawBody);
    return this.wave1Ops.createWorkflowRule(actor, body, headers);
  }

  @Patch('workflow-rules/:id')
  updateWorkflowRule(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(updateApprovalWorkflowRuleSchema, rawBody);
    return this.wave1Ops.updateWorkflowRule(actor, id, body, headers);
  }

  @Delete('workflow-rules/:id')
  deleteWorkflowRule(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.wave1Ops.deleteWorkflowRule(actor, id, headers);
  }

  // ---- Wave 1: Work Locations (GPS Geofencing + Office IP — NO Selfie) ----
  @Get('work-locations')
  listWorkLocations(
    @CurrentActor() actor: RequestContextActor,
    @Query('legalEntityId') legalEntityId?: string,
  ) {
    return this.wave1Ops.listWorkLocations(actor, legalEntityId);
  }

  @Post('work-locations')
  createWorkLocation(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createWorkLocationSchema, rawBody);
    return this.wave1Ops.createWorkLocation(actor, body, headers);
  }

  @Patch('work-locations/:id')
  updateWorkLocation(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(updateWorkLocationSchema, rawBody);
    return this.wave1Ops.updateWorkLocation(actor, id, body, headers);
  }

  @Delete('work-locations/:id')
  deleteWorkLocation(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.wave1Ops.deleteWorkLocation(actor, id, headers);
  }

  // ---- Wave 1: Shift Roster Matrix ----
  @Get('roster')
  getShiftRoster(
    @CurrentActor() actor: RequestContextActor,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.wave1Ops.getShiftRoster(actor, from, to);
  }

  @Post('roster/assign')
  bulkAssignRoster(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(bulkShiftRosterAssignSchema, rawBody);
    return this.wave1Ops.bulkAssignShiftRoster(actor, body, headers);
  }

  @Delete('roster/:id')
  deleteRosterAssignment(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.wave1Ops.deleteRosterAssignment(actor, id, headers);
  }

  // ---- Wave 1: Out-of-Zone Exception Approval & Missing Check-in Reminders ----
  @Post('records/:id/approve-exception')
  approveFlaggedException(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: { note?: string } | undefined,
  ) {
    return this.wave1Ops.approveFlaggedCheckIn(actor, id, rawBody?.note, headers);
  }

  @Get('exceptions')
  getDailyExceptions(
    @CurrentActor() actor: RequestContextActor,
    @Query('workDate') workDate?: string,
  ) {
    return this.wave1Ops.getDailyExceptions(actor, workDate);
  }

  @Post('send-reminders')
  sendAttendanceReminders(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Query('workDate') workDate?: string,
  ) {
    return this.wave1Ops.sendAttendanceReminders(actor, workDate, headers);
  }
}
