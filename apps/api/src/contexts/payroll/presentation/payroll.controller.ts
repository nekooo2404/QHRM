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
  createPayrollFormulaSchema,
  createSalaryAdvanceSchema,
  createStatutoryPolicySchema,
  decideSalaryAdvanceSchema,
  simulatePayrollFormulaSchema,
  transitionPayrollRunSchema,
  updatePasswordPolicySchema,
  updatePayrollFormulaSchema,
  updateStatutoryPolicySchema,
  type AccountingStandard,
  type BankUncTemplate,
  type RequestContextActor,
} from '@qhrm/shared';
import { CurrentActor } from '../../iam/infrastructure/oidc-jwt-auth.guard';
import { validateWithZod } from '../../../shared/zod-validation.pipe';
import { PayrollUseCases } from '../application/payroll.use-cases';
import { Wave2FlexPayrollUseCases } from '../application/wave2-flex-payroll.use-cases';

interface HttpBinaryResponse {
  setHeader(name: string, value: string): void;
  send(body: Buffer): void;
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@Controller('api/v1/payroll')
export class PayrollController {
  constructor(
    @Inject(PayrollUseCases) private readonly useCases: PayrollUseCases,
    @Inject(Wave2FlexPayrollUseCases) private readonly wave2Flex: Wave2FlexPayrollUseCases,
  ) {}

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

  // ---- Wave 2: No-code Safe AST Formulas, Salary Advances & TT200/TT133 Accounting Journal ----
  @Get('formulas')
  listFormulas(@CurrentActor() actor: RequestContextActor) {
    return this.wave2Flex.listFormulas(actor);
  }

  @Post('formulas/simulate')
  simulateFormula(@Body() rawBody: unknown) {
    const body = validateWithZod(simulatePayrollFormulaSchema, rawBody);
    return this.wave2Flex.simulateFormula(body.expression, body.variables);
  }

  @Post('formulas')
  createFormula(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createPayrollFormulaSchema, rawBody);
    return this.wave2Flex.createFormula(actor, body, headers);
  }

  @Patch('formulas/:id')
  updateFormula(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(updatePayrollFormulaSchema, rawBody);
    return this.wave2Flex.updateFormula(actor, id, body, headers);
  }

  @Delete('formulas/:id')
  deleteFormula(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.wave2Flex.deleteFormula(actor, id, headers);
  }

  @Get('salary-advances')
  listSalaryAdvances(@CurrentActor() actor: RequestContextActor) {
    return this.wave2Flex.listSalaryAdvances(actor);
  }

  @Post('salary-advances')
  requestSalaryAdvance(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createSalaryAdvanceSchema, rawBody);
    return this.wave2Flex.requestSalaryAdvance(actor, body, headers);
  }

  @Post('salary-advances/:id/decide')
  decideSalaryAdvance(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(decideSalaryAdvanceSchema, rawBody);
    return this.wave2Flex.decideSalaryAdvance(actor, id, body, headers);
  }

  @Get('runs/:id/export/accounting-journal')
  async exportAccountingJournal(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') runId: string,
    @Query('standard') standardParam: string | undefined,
    @Res() res: HttpBinaryResponse,
  ) {
    const standard: AccountingStandard =
      standardParam?.toUpperCase() === 'TT133' ? 'TT133' : 'TT200';
    const { buffer, fileName } = await this.wave2Flex.exportAccountingJournalXlsx(
      actor,
      runId,
      standard,
      headers,
    );
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buffer);
  }
}
