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
  createDepartmentSchema,
  createDocumentTemplateSchema,
  createEmployeeDependentSchema,
  createEmployeeSchema,
  createEsignEnvelopeSchema,
  createLegalEntitySchema,
  createLifecycleChecklistSchema,
  importExcelSchema,
  offboardEmployeeSchema,
  renewContractSchema,
  scanIdentityDocumentSchema,
  transferEmployeeSchema,
  updateChecklistTaskSchema,
  updateDepartmentSchema,
  updateEmployeeSchema,
  updateLegalEntitySchema,
  uploadDocumentSchema,
  verifyEsignOtpSchema,
  type RequestContextActor,
} from '@qhrm/shared';
import { CurrentActor } from '../../iam/infrastructure/oidc-jwt-auth.guard';
import { validateWithZod } from '../../../shared/zod-validation.pipe';
import { CoreHrUseCases } from '../application/core-hr.use-cases';
import { Wave2LifecycleUseCases } from '../application/wave2-lifecycle.use-cases';

interface HttpBinaryResponse {
  setHeader(name: string, value: string): void;
  send(body: Buffer): void;
}

@Controller('api/v1/core-hr')
export class CoreHrController {
  constructor(
    @Inject(CoreHrUseCases) private readonly useCases: CoreHrUseCases,
    @Inject(Wave2LifecycleUseCases) private readonly wave2Lifecycle: Wave2LifecycleUseCases,
  ) {}

  @Get('overview')
  getOverview(@CurrentActor() actor: RequestContextActor) {
    return this.useCases.getOverview(actor);
  }

  @Get('employees')
  listEmployees(
    @CurrentActor() actor: RequestContextActor,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('search') search?: string,
    @Query('legalEntityId') legalEntityId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('contractType') contractType?: string,
    @Query('status') status?: string,
    @Query('missingDocsOnly') missingDocsOnly?: string,
  ) {
    return this.useCases.listEmployees(actor, {
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
      search,
      legalEntityId,
      departmentId,
      contractType,
      status,
      missingDocsOnly: missingDocsOnly === 'true',
    });
  }

  @Get('employees/:id/profile-360')
  getEmployeeProfile360(
    @CurrentActor() actor: RequestContextActor,
    @Param('id') id: string,
  ) {
    return this.useCases.getEmployeeProfile360(actor, id);
  }

  @Post('employees')
  createEmployee(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createEmployeeSchema, rawBody);
    return this.useCases.createEmployee(actor, body, headers);
  }

  @Post('employees/import-excel')
  importEmployeesExcel(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(importExcelSchema, rawBody);
    return this.useCases.importEmployeesExcel(actor, body, headers);
  }

  @Post('employees/:id/transfer')
  transferEmployee(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(transferEmployeeSchema, rawBody);
    return this.useCases.transferEmployee(actor, id, body, headers);
  }

  @Post('employees/:id/offboard')
  offboardEmployee(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(offboardEmployeeSchema, rawBody);
    return this.useCases.offboardEmployee(actor, id, body, headers);
  }

  @Patch('employees/:id')
  updateEmployee(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(updateEmployeeSchema, rawBody);
    return this.useCases.updateEmployee(actor, id, body, headers);
  }

  @Post('employees/:id/contracts/renew')
  renewContract(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(renewContractSchema, rawBody);
    return this.useCases.renewContract(actor, id, body, headers);
  }

  // ---- Legal Entities CRUD ----
  @Get('legal-entities')
  listLegalEntities(@CurrentActor() actor: RequestContextActor) {
    return this.useCases.listLegalEntities(actor);
  }

  @Post('legal-entities')
  createLegalEntity(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createLegalEntitySchema, rawBody);
    return this.useCases.createLegalEntity(actor, body, headers);
  }

  @Patch('legal-entities/:id')
  updateLegalEntity(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(updateLegalEntitySchema, rawBody);
    return this.useCases.updateLegalEntity(actor, id, body, headers);
  }

  @Delete('legal-entities/:id')
  deleteLegalEntity(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.useCases.deleteLegalEntity(actor, id, headers);
  }

  // ---- Departments CRUD ----
  @Get('departments')
  listDepartments(
    @CurrentActor() actor: RequestContextActor,
    @Query('legalEntityId') legalEntityId?: string,
  ) {
    return this.useCases.listDepartments(actor, legalEntityId);
  }

  @Post('departments')
  createDepartment(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createDepartmentSchema, rawBody);
    return this.useCases.createDepartment(actor, body, headers);
  }

  @Patch('departments/:id')
  updateDepartment(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(updateDepartmentSchema, rawBody);
    return this.useCases.updateDepartment(actor, id, body, headers);
  }

  @Delete('departments/:id')
  deleteDepartment(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.useCases.deleteDepartment(actor, id, headers);
  }

  @Get('documents')
  listDocuments(@CurrentActor() actor: RequestContextActor) {
    return this.useCases.listDocuments(actor);
  }

  @Post('documents/upload')
  uploadDocument(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(uploadDocumentSchema, rawBody);
    return this.useCases.uploadDocument(actor, body, headers);
  }

  /**
   * Automated Vietnam CCCD & Dependent Document OCR (QR + Offline Tesseract vie+eng + optional Vision AI).
   */
  @Post('ocr/scan-identity')
  scanIdentityDocument(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(scanIdentityDocumentSchema, rawBody);
    return this.useCases.scanIdentityDocument(actor, body, headers);
  }

  @Post('employees/:id/dependents')
  createEmployeeDependent(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createEmployeeDependentSchema, rawBody);
    return this.useCases.createEmployeeDependent(actor, id, body, headers);
  }

  @Delete('employees/:id/dependents/:dependentId')
  deleteEmployeeDependent(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Param('dependentId') dependentId: string,
  ) {
    return this.useCases.deleteEmployeeDependent(actor, id, dependentId, headers);
  }

  @Get('documents/:id/preview')
  previewDocument(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.useCases.previewDocument(actor, id, headers);
  }

  /**
   * True Copy-Protected Server-Watermarked PNG Page Stream (.pdf & .docx).
   * Client receives only rasterized PNG bytes with embedded email + timestamp + IP watermark.
   */
  @Get('documents/:id/pages/:pageNum')
  async getProtectedDocumentPage(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Param('pageNum') pageNum: string,
    @Res() res: HttpBinaryResponse,
  ) {
    const parsedPage = Math.max(1, Number(pageNum) || 1);
    const rendered = await this.useCases.renderDocumentPagePng(actor, id, parsedPage, headers);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('X-Document-Total-Pages', String(rendered.totalPages));
    res.setHeader('X-Document-Renderer', rendered.rendererMode);
    res.send(rendered.pngBuffer);
  }

  @Get('documents/:id/download')
  async downloadDocument(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Res() res: HttpBinaryResponse,
  ) {
    const { doc, plain } = await this.useCases.downloadDocumentRaw(actor, id, headers);
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(doc.fileName)}"`);
    res.send(plain);
  }

  // ---- Wave 2: Document Templates, Built-in OTP e-Sign Vault Seal, Checklists & Executive Analytics ----
  @Get('document-templates')
  listDocumentTemplates(@CurrentActor() actor: RequestContextActor) {
    return this.wave2Lifecycle.listDocumentTemplates(actor);
  }

  @Post('document-templates')
  createDocumentTemplate(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createDocumentTemplateSchema, rawBody);
    return this.wave2Lifecycle.createDocumentTemplate(actor, body, headers);
  }

  @Delete('document-templates/:id')
  deleteDocumentTemplate(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.wave2Lifecycle.deleteDocumentTemplate(actor, id, headers);
  }

  @Get('esign-envelopes')
  listEsignEnvelopes(@CurrentActor() actor: RequestContextActor) {
    return this.wave2Lifecycle.listEsignEnvelopes(actor);
  }

  @Post('esign-envelopes')
  createEsignEnvelope(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createEsignEnvelopeSchema, rawBody);
    return this.wave2Lifecycle.createEsignEnvelope(actor, body, headers);
  }

  @Post('esign-envelopes/:id/send-otp')
  sendEsignOtp(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    return this.wave2Lifecycle.sendEsignOtp(actor, id, headers);
  }

  @Post('esign-envelopes/:id/sign')
  verifyAndSignEnvelope(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(verifyEsignOtpSchema, rawBody);
    return this.wave2Lifecycle.verifyAndSignEnvelope(actor, id, body.otpCode, headers);
  }

  @Get('checklists')
  listChecklists(@CurrentActor() actor: RequestContextActor) {
    return this.wave2Lifecycle.listChecklists(actor);
  }

  @Post('checklists')
  createChecklist(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(createLifecycleChecklistSchema, rawBody);
    return this.wave2Lifecycle.createChecklist(actor, body, headers);
  }

  @Patch('checklists/tasks/:taskId')
  updateChecklistTask(
    @CurrentActor() actor: RequestContextActor,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('taskId') taskId: string,
    @Body() rawBody: unknown,
  ) {
    const body = validateWithZod(updateChecklistTaskSchema, rawBody);
    return this.wave2Lifecycle.updateChecklistTask(actor, taskId, body.status, headers);
  }

  @Get('lifecycle-alerts')
  getLifecycleAlerts(@CurrentActor() actor: RequestContextActor) {
    return this.wave2Lifecycle.getLifecycleAlerts(actor);
  }

  @Get('analytics/executive')
  getExecutiveAnalytics(@CurrentActor() actor: RequestContextActor) {
    return this.wave2Lifecycle.getExecutiveAnalytics(actor);
  }
}
