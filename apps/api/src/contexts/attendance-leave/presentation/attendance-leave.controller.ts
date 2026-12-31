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
  checkInSchema,
  claimAttendanceSchema,
  decideApprovalRequestSchema,
  importExcelSchema,
  submitApprovalRequestSchema,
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
}
