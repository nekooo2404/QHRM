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
  Res,
} from '@nestjs/common';
import {
  calculatePayrollRunSchema,
  createPayrollAdjustmentSchema,
  createStatutoryPolicySchema,
  transitionPayrollRunSchema,
  updatePasswordPolicySchema,
  updateStatutoryPolicySchema,
  type BankUncTemplate,
  type RequestContextActor,
} from '@qhrm/shared';
import { CurrentActor } from '../../iam/infrastructure/oidc-jwt-auth.guard';
import { validateWithZod } from '../../../shared/zod-validation.pipe';
import { PayrollUseCases } from '../application/payroll.use-cases';

interface HttpBinaryResponse {
  setHeader(name: string, value: string): void;
  send(body: Buffer): void;
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@Controller('api/v1/payroll')
export class PayrollController {
  constructor(@Inject(PayrollUseCases) private readonly useCases: PayrollUseCases) {}

  @Get('runs')
  listRuns(@CurrentActor() actor: RequestContextActor) {
    return this.useCases.listRuns(actor);
  }

  @Post('password-policy')
  updatePasswordPolicy(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(updatePasswordPolicySchema, rawBody);
    return this.useCases.updatePasswordPolicy(actor, body, headers);
  }

  @Post('runs/:id/send-payslip-emails')
  sendPayslipEmails(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') runId: string,
  ) {
    return this.useCases.sendPayslipEmails(actor, runId, headers);
  }

  @Get('payslips/:id')
  getPayslipDetail(
    @CurrentActor() actor: RequestContextActor,
    @Param('id') payslipId: string,
  ) {
    return this.useCases.getPayslipDetail(actor, payslipId);
  }

  @Get('payslips/:id/pdf')
  async downloadProtectedPayslipPdf(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') payslipId: string,
    @Res() res: HttpBinaryResponse,
  ) {
    const { pdfBuffer, fileName } = await this.useCases.generatePayslipPdfBuffer(
      actor,
      payslipId,
      headers,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(pdfBuffer);
  }

  @Get('runs/:id/payslips')
  listRunPayslips(
    @CurrentActor() actor: RequestContextActor,
    @Param('id') runId: string,
  ) {
    return this.useCases.listRunPayslips(actor, runId);
  }

  @Get('my-payslips')
  listMyPayslips(@CurrentActor() actor: RequestContextActor) {
    return this.useCases.listMyPayslips(actor);
  }

  @Get('annual-settlement')
  getAnnualTaxSettlement(
    @CurrentActor() actor: RequestContextActor,
    @Query('year') year?: string,
  ) {
    return this.useCases.getAnnualTaxSettlementPreview(
      actor,
      Number(year) || new Date().getUTCFullYear(),
    );
  }

  @Post('runs/calculate')
  calculateRun(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(calculatePayrollRunSchema, rawBody);
    return this.useCases.calculateRun(actor, body, headers);
  }

  @Post('runs/:id/transition')
  transitionRun(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(transitionPayrollRunSchema, rawBody);
    return this.useCases.transitionRun(actor, id, body.targetStatus, headers);
  }

  @Post('runs/:id/recalculate')
  recalculateRun(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.useCases.recalculateRun(actor, id, headers);
  }

  // ---- Statutory Policies CRUD (4-Zone Regional Min Wages) ----
  @Get('statutory-policies')
  listStatutoryPolicies(@CurrentActor() actor: RequestContextActor) {
    return this.useCases.listStatutoryPolicies(actor);
  }

  @Post('statutory-policies')
  createStatutoryPolicy(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createStatutoryPolicySchema, rawBody);
    return this.useCases.createStatutoryPolicy(actor, body, headers);
  }

  @Patch('statutory-policies/:id')
  updateStatutoryPolicy(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(updateStatutoryPolicySchema, rawBody);
    return this.useCases.updateStatutoryPolicy(actor, id, body, headers);
  }

  // ---- Payroll Adjustments CRUD ----
  @Get('adjustments')
  listPayrollAdjustments(
    @CurrentActor() actor: RequestContextActor,
    @Query('periodYear') periodYear?: string,
    @Query('periodMonth') periodMonth?: string,
    @Query('legalEntityId') legalEntityId?: string,
  ) {
    return this.useCases.listPayrollAdjustments(actor, {
      periodYear: periodYear ? Number(periodYear) : undefined,
      periodMonth: periodMonth ? Number(periodMonth) : undefined,
      legalEntityId,
    });
  }

  @Post('adjustments')
  createPayrollAdjustment(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createPayrollAdjustmentSchema, rawBody);
    return this.useCases.createPayrollAdjustment(actor, body, headers);
  }

  @Delete('adjustments/:id')
  cancelPayrollAdjustment(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.useCases.cancelPayrollAdjustment(actor, id, headers);
  }

  @Get('runs/:id/export/bank-unc')
  async exportBankUnc(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') runId: string,
    @Query('bank') bank: string = 'VCB',
    @Res() res: HttpBinaryResponse,
  ) {
    const normalized: BankUncTemplate =
      bank === 'TCB' || bank === 'BIDV' ? bank : 'VCB';
    const { buffer, fileName } = await this.useCases.exportBankUncExcel(
      actor,
      runId,
      normalized,
      headers,
    );
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }

  @Get('runs/:id/export/bhxh-d02lt')
  async exportBhxhD02Lt(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') runId: string,
    @Res() res: HttpBinaryResponse,
  ) {
    const { buffer, fileName } = await this.useCases.exportBhxhD02LtExcel(actor, runId, headers);
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }

  @Get('runs/:id/export/pit-05kk')
  async exportPit05Kk(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') runId: string,
    @Res() res: HttpBinaryResponse,
  ) {
    const { buffer, fileName } = await this.useCases.exportPit05KkExcel(actor, runId, headers);
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }
}
