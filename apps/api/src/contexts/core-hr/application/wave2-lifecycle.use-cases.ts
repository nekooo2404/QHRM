import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { asc, desc, eq } from 'drizzle-orm';
import type {
  ChecklistTaskStatus,
  DocumentTemplateCategory,
  HrDocumentCategory,
  LifecycleChecklistType,
  RequestContextActor,
} from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import {
  departments,
  documentTemplates,
  employees,
  employmentContracts,
  esignEnvelopes,
  hrDocuments,
  legalEntities,
  lifecycleChecklists,
  lifecycleChecklistTasks,
  payrollRuns,
} from '../../../infrastructure/db/schema';
import { ObjectStorageService } from '../../../infrastructure/storage/object-storage.service';
import { VaultKmsService } from '../../../infrastructure/storage/vault-kms.service';
import { NotificationHubService } from '../../../infrastructure/notifications/notification-hub.service';
import { ActorResolverService } from '../../iam/infrastructure/actor-resolver.service';
import { getRoleScope } from '../../iam/domain/rbac-policy';
import { encryptWithKey } from '../domain/document-vault';
import { getVnTodayIso } from '../../../shared/vn-date';
import {
  detectLifecycleAlerts,
  generateSixDigitOtp,
  getDefaultChecklistTasks,
  getDefaultVietnameseDocumentTemplates,
  hashOtpCode,
  renderDocumentTemplate,
  verifyOtpCodeHash,
} from '../domain/contract-template-engine';
import { generateSealedContractPdf } from '../domain/sealed-contract-pdf';

const TEMPLATE_TO_VAULT_CATEGORY: Record<DocumentTemplateCategory, HrDocumentCategory> = {
  PROBATION_CONTRACT: 'CONTRACT',
  LABOR_CONTRACT: 'CONTRACT',
  SALARY_ADDENDUM: 'CONTRACT_ADDENDUM',
  APPOINTMENT_DECISION: 'APPOINTMENT_DECISION',
  TERMINATION_DECISION: 'OFFBOARDING_DOSSIER',
  HANDOVER_MINUTES: 'OFFBOARDING_DOSSIER',
};

@Injectable()
export class Wave2LifecycleUseCases {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
    @Inject(ObjectStorageService) private readonly objectStorage: ObjectStorageService,
    @Inject(VaultKmsService) private readonly vaultKms: VaultKmsService,
    @Inject(NotificationHubService) private readonly notificationHub: NotificationHubService,
  ) {}

  private assertCanManageHrLifecycle(
    actor: RequestContextActor,
    action: string,
    targetLegalEntityId?: string | null,
  ) {
    if (
      actor.role !== 'TENANT_ADMIN' &&
      actor.role !== 'PLATFORM_ADMIN' &&
      actor.role !== 'ENTITY_HR_ADMIN' &&
      !actor.isCompanyOwner
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_SCOPE',
        message: 'Chỉ Quản trị nhân sự hoặc Chủ doanh nghiệp mới có quyền thực hiện thao tác này.',
        action,
        routeTo: 'COMPANY_OWNER',
      });
    }
    if (
      targetLegalEntityId &&
      actor.role === 'ENTITY_HR_ADMIN' &&
      !actor.isCompanyOwner &&
      !actor.allowedLegalEntityIds.includes(targetLegalEntityId)
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_SCOPE',
        message: 'Bạn không có quyền thao tác hồ sơ thuộc Pháp nhân khác.',
        action,
        routeTo: 'COMPANY_OWNER',
      });
    }
  }

  private extractClientIp(headers?: Record<string, string | string[] | undefined>): string {
    const xff = headers?.['x-forwarded-for'] ?? headers?.['x-real-ip'];
    if (Array.isArray(xff)) return xff[0]?.split(',')[0]?.trim() || '127.0.0.1';
    if (typeof xff === 'string') return xff.split(',')[0]?.trim() || '127.0.0.1';
    return '127.0.0.1';
  }

  // ============================================================================
  // 1. Document Templates CRUD (auto-seeds 3 standard VN templates if empty)
  // ============================================================================

  async listDocumentTemplates(actor: RequestContextActor) {
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      let rows = await db
        .select()
        .from(documentTemplates)
        .orderBy(asc(documentTemplates.code));

      if (rows.length === 0) {
        const defaults = getDefaultVietnameseDocumentTemplates();
        for (const tpl of defaults) {
          await db
            .insert(documentTemplates)
            .values({
              enterpriseId: actor.enterpriseId,
              legalEntityId: null,
              code: tpl.code,
              name: tpl.name,
              category: tpl.category,
              bodyTemplate: tpl.bodyTemplate,
              active: true,
              createdBy: 'system',
            })
            .onConflictDoNothing();
        }
        rows = await db
          .select()
          .from(documentTemplates)
          .orderBy(asc(documentTemplates.code));
      }

      return rows.map((r) => ({
        id: r.id,
        legalEntityId: r.legalEntityId,
        code: r.code,
        name: r.name,
        category: r.category,
        bodyTemplate: r.bodyTemplate,
        active: r.active,
        createdBy: r.createdBy,
        updatedAt: r.updatedAt.toISOString(),
      }));
    });
  }

  async createDocumentTemplate(
    actor: RequestContextActor,
    body: {
      legalEntityId?: string | null;
      code: string;
      name: string;
      category: DocumentTemplateCategory;
      bodyTemplate: string;
      active: boolean;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManageHrLifecycle(actor, 'document_template:write');
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [created] = await db
        .insert(documentTemplates)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId ?? null,
          code: body.code.toUpperCase(),
          name: body.name,
          category: body.category,
          bodyTemplate: body.bodyTemplate,
          active: body.active,
          createdBy: actor.email,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'document_template:create',
        'document_templates',
        created.id,
        { code: created.code, category: created.category },
        headers,
      );
      return created;
    });
  }

  async deleteDocumentTemplate(
    actor: RequestContextActor,
    id: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManageHrLifecycle(actor, 'document_template:delete');
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await db.delete(documentTemplates).where(eq(documentTemplates.id, id));
      await this.actorResolver.recordAudit(
        db,
        actor,
        'document_template:delete',
        'document_templates',
        id,
        {},
        headers,
      );
      return { deleted: true, id };
    });
  }

  // ============================================================================
  // 2. Built-in OTP e-Sign Envelopes + Vault KMS Sealed PDF
  // ============================================================================

  async listEsignEnvelopes(actor: RequestContextActor) {
    const scope = getRoleScope(actor.role);
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [rows, allEmps, allEntities] = await Promise.all([
        db.select().from(esignEnvelopes).orderBy(desc(esignEnvelopes.createdAt)).limit(100),
        db.select().from(employees),
        db.select().from(legalEntities),
      ]);
      const empMap = new Map(allEmps.map((e) => [e.id, e]));
      const leMap = new Map(allEntities.map((l) => [l.id, l.name]));

      return rows
        .filter((env) => {
          if (scope === 'SELF') return env.employeeId === actor.employeeId;
          if (scope === 'LEGAL_ENTITY' && !actor.allowedLegalEntityIds.includes(env.legalEntityId)) {
            return false;
          }
          if (scope === 'DEPARTMENT') {
            const e = empMap.get(env.employeeId);
            return e?.id === actor.employeeId || (actor.departmentId && e?.departmentId === actor.departmentId);
          }
          return true;
        })
        .map((env) => {
          const emp = empMap.get(env.employeeId);
          return {
            id: env.id,
            employeeId: env.employeeId,
            employeeCode: emp?.employeeCode ?? '',
            employeeName: emp ? `${emp.lastName} ${emp.firstName}` : '',
            employeeEmail: emp?.email ?? '',
            legalEntityName: leMap.get(env.legalEntityId) ?? '',
            documentTitle: env.documentTitle,
            category: env.category,
            renderedBody: env.renderedBody,
            status: env.status,
            providerCode: env.providerCode,
            sha256Hash: env.sha256Hash,
            vaultDocumentId: env.vaultDocumentId,
            employeeSignedAt: env.employeeSignedAt ? env.employeeSignedAt.toISOString() : null,
            employerSignerEmail: env.employerSignerEmail,
            employerSignedAt: env.employerSignedAt ? env.employerSignedAt.toISOString() : null,
            createdBy: env.createdBy,
            createdAt: env.createdAt.toISOString(),
          };
        });
    });
  }

  async createEsignEnvelope(
    actor: RequestContextActor,
    body: {
      employeeId: string;
      templateId?: string;
      documentTitle: string;
      category: DocumentTemplateCategory;
      effectiveDate?: string;
      customBody?: string;
      employerSignerEmail?: string;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManageHrLifecycle(actor, 'esign:create');

    const createdBundle = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, body.employeeId))
        .limit(1);
      if (!emp) throw new BadRequestException('Không tìm thấy nhân viên.');

      const [[le], [dept], [contract], [tpl]] = await Promise.all([
        db.select().from(legalEntities).where(eq(legalEntities.id, emp.legalEntityId)).limit(1),
        emp.departmentId
          ? db.select().from(departments).where(eq(departments.id, emp.departmentId)).limit(1)
          : Promise.resolve([undefined]),
        db
          .select()
          .from(employmentContracts)
          .where(eq(employmentContracts.employeeId, emp.id))
          .orderBy(desc(employmentContracts.startDate))
          .limit(1),
        body.templateId
          ? db.select().from(documentTemplates).where(eq(documentTemplates.id, body.templateId)).limit(1)
          : Promise.resolve([undefined]),
      ]);

      const rawTemplate =
        body.customBody?.trim() ||
        tpl?.bodyTemplate ||
        getDefaultVietnameseDocumentTemplates().find((d) => d.category === body.category)?.bodyTemplate ||
        getDefaultVietnameseDocumentTemplates()[1].bodyTemplate;

      const effectiveDate = body.effectiveDate ?? new Date().toISOString().slice(0, 10);
      const renderedBody = renderDocumentTemplate(rawTemplate, {
        employeeCode: emp.employeeCode,
        employeeName: `${emp.lastName} ${emp.firstName}`,
        employeeEmail: emp.email,
        nationalId: emp.nationalId,
        phone: emp.phone,
        jobTitle: emp.jobTitle,
        departmentName: dept?.name ?? 'Phòng ban',
        legalEntityName: le?.name ?? 'Công ty',
        legalEntityTaxCode: le?.taxCode ?? '',
        legalEntityAddress: le?.address ?? 'Việt Nam',
        baseSalaryVnd: contract?.baseSalaryVnd ?? 0,
        taxableAllowanceVnd: contract?.taxableAllowanceVnd ?? 0,
        nonTaxableAllowanceVnd: contract?.nonTaxableAllowanceVnd ?? 0,
        contractType: contract?.contractType ?? 'FIXED_TERM_12M',
        hireDate: emp.hireDate,
        effectiveDate,
      });

      const [env] = await db
        .insert(esignEnvelopes)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: emp.legalEntityId,
          employeeId: emp.id,
          templateId: tpl?.id ?? null,
          documentTitle: body.documentTitle,
          category: body.category,
          renderedBody,
          status: 'PENDING_EMPLOYEE_OTP',
          providerCode: 'INTERNAL_OTP',
          employerSignerEmail: (body.employerSignerEmail ?? actor.email).toLowerCase(),
          auditTrailJson: [
            {
              event: 'CREATED',
              actorEmail: actor.email,
              at: new Date().toISOString(),
            },
          ],
          createdBy: actor.email,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'esign:create_envelope',
        'esign_envelopes',
        env.id,
        { employeeCode: emp.employeeCode, documentTitle: env.documentTitle },
        headers,
      );

      return { env, emp };
    });

    await this.notificationHub.notifyMany(
      actor.enterpriseId,
      [{ employeeId: createdBundle.emp.id, email: createdBundle.emp.email }],
      {
        category: 'SYSTEM',
        title: `Bạn có văn bản cần ký điện tử: ${createdBundle.env.documentTitle}`,
        body: `${actor.displayName} đã phát hành "${createdBundle.env.documentTitle}". Vui lòng vào Cổng cá nhân (ESS) để xem nội dung và ký xác thực OTP.`,
        actionUrl: '/ess',
        resourceType: 'esign_envelopes',
        resourceId: createdBundle.env.id,
        sendEmail: true,
      },
    );

    return createdBundle.env;
  }

  async sendEsignOtp(
    actor: RequestContextActor,
    envelopeId: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const otpCode = generateSixDigitOtp();
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    const otpHash = hashOtpCode(envelopeId, otpCode);

    const target = await this.dbService.withTenantTx(actor.enterpriseId, async (db, client) => {
      await client.query(`SELECT id FROM esign_envelopes WHERE id = $1 FOR UPDATE`, [envelopeId]);
      const [env] = await db
        .select()
        .from(esignEnvelopes)
        .where(eq(esignEnvelopes.id, envelopeId))
        .limit(1);
      if (!env) throw new BadRequestException('Không tìm thấy hồ sơ ký điện tử.');
      if (env.status === 'SIGNED' || env.status === 'VOIDED') {
        throw new BadRequestException('Văn bản này đã hoàn tất hoặc đã hủy.');
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, env.employeeId))
        .limit(1);

      if (env.status === 'PENDING_EMPLOYEE_OTP') {
        if (actor.employeeId !== env.employeeId) {
          throw new ForbiddenException('Chỉ đúng người lao động mới được yêu cầu mã OTP ký hợp đồng của mình.');
        }
        await db
          .update(esignEnvelopes)
          .set({
            employeeOtpHash: otpHash,
            employeeOtpExpiresAt: expiresAt,
            employeeOtpAttempts: 0,
            updatedAt: new Date(),
          })
          .where(eq(esignEnvelopes.id, env.id));

        await this.actorResolver.recordAudit(
          db,
          actor,
          'esign:send_otp',
          'esign_envelopes',
          env.id,
          { status: env.status, role: 'EMPLOYEE' },
          headers,
        );
        return {
          recipientEmail: emp?.email ?? actor.email,
          recipientEmployeeId: emp?.id ?? actor.employeeId,
          title: env.documentTitle,
          roleLabel: 'Người lao động',
        };
      }

      // PENDING_EMPLOYER_OTP
      this.assertCanManageHrLifecycle(actor, 'esign:employer_otp', env.legalEntityId);
      await db
        .update(esignEnvelopes)
        .set({
          employerSignerEmail: actor.email.toLowerCase(),
          employerOtpHash: otpHash,
          employerOtpExpiresAt: expiresAt,
          employerOtpAttempts: 0,
          updatedAt: new Date(),
        })
        .where(eq(esignEnvelopes.id, env.id));

      await this.actorResolver.recordAudit(
        db,
        actor,
        'esign:send_otp',
        'esign_envelopes',
        env.id,
        { status: env.status, role: 'EMPLOYER' },
        headers,
      );

      return {
        recipientEmail: actor.email,
        recipientEmployeeId: actor.employeeId,
        title: env.documentTitle,
        roleLabel: 'Đại diện doanh nghiệp',
      };
    });

    // Security: Send raw OTP strictly via email (skipInAppRecord prevents plaintext OTP persistence in notifications table)
    await this.notificationHub.notifyMany(
      actor.enterpriseId,
      [{ employeeId: target.recipientEmployeeId, email: target.recipientEmail }],
      {
        category: 'SYSTEM',
        title: `Mã xác thực ký điện tử — ${target.title}`,
        body: `Mã xác thực OTP 6 số dành cho ${target.roleLabel} để ký "${target.title}" là: ${otpCode}. Mã có hiệu lực trong 10 phút và tự động khóa sau 5 lần nhập sai.`,
        actionUrl: '/ess',
        resourceType: 'esign_otp',
        resourceId: envelopeId,
        sendEmail: true,
        skipInAppRecord: true,
      },
    );

    return {
      sentTo: target.recipientEmail,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async verifyAndSignEnvelope(
    actor: RequestContextActor,
    envelopeId: string,
    otpCode: string,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const clientIp = this.extractClientIp(headers);
    const now = new Date();

    const stepResult = await this.dbService.withTenantTx(actor.enterpriseId, async (db, client) => {
      // Lock envelope row to prevent concurrent duplicate signing / S3 sealing races
      await client.query(`SELECT id FROM esign_envelopes WHERE id = $1 FOR UPDATE`, [envelopeId]);
      const [env] = await db
        .select()
        .from(esignEnvelopes)
        .where(eq(esignEnvelopes.id, envelopeId))
        .limit(1);
      if (!env) throw new BadRequestException('Không tìm thấy hồ sơ ký điện tử.');
      if (env.status === 'SIGNED' || env.status === 'VOIDED') {
        throw new BadRequestException('Văn bản này đã hoàn tất hoặc đã hủy.');
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, env.employeeId))
        .limit(1);
      const [le] = await db
        .select()
        .from(legalEntities)
        .where(eq(legalEntities.id, env.legalEntityId))
        .limit(1);

      const trail = [...(env.auditTrailJson ?? [])];

      if (env.status === 'PENDING_EMPLOYEE_OTP') {
        if (actor.employeeId !== env.employeeId) {
          throw new ForbiddenException('Chỉ đúng nhân sự nhận văn bản mới có quyền ký bước này.');
        }
        if ((env.employeeOtpAttempts ?? 0) >= 5) {
          throw new BadRequestException('Mã OTP đã bị khóa do nhập sai quá 5 lần. Vui lòng bấm "Gửi mã OTP" mới.');
        }
        if (!env.employeeOtpExpiresAt || env.employeeOtpExpiresAt.getTime() < now.getTime()) {
          throw new BadRequestException('Mã OTP đã hết hạn hoặc chưa được gửi. Vui lòng bấm "Gửi mã OTP" lại.');
        }
        if (!verifyOtpCodeHash(env.id, otpCode, env.employeeOtpHash)) {
          const nextAttempts = (env.employeeOtpAttempts ?? 0) + 1;
          await db
            .update(esignEnvelopes)
            .set({
              employeeOtpAttempts: nextAttempts,
              ...(nextAttempts >= 5 ? { employeeOtpHash: null, employeeOtpExpiresAt: null } : {}),
              updatedAt: now,
            })
            .where(eq(esignEnvelopes.id, env.id));
          return { invalidOtp: true as const, remaining: Math.max(0, 5 - nextAttempts) };
        }

        trail.push({
          event: 'EMPLOYEE_SIGNED_OTP',
          actorEmail: actor.email,
          ip: clientIp,
          at: now.toISOString(),
        });

        const [updated] = await db
          .update(esignEnvelopes)
          .set({
            status: 'PENDING_EMPLOYER_OTP',
            employeeSignedAt: now,
            employeeSignedIp: clientIp,
            employeeOtpHash: null,
            employeeOtpAttempts: 0,
            auditTrailJson: trail,
            updatedAt: now,
          })
          .where(eq(esignEnvelopes.id, env.id))
          .returning();

        await this.actorResolver.recordAudit(
          db,
          actor,
          'esign:employee_signed',
          'esign_envelopes',
          env.id,
          { ip: clientIp },
          headers,
        );
        return { invalidOtp: false as const, finalized: false as const, env: updated, emp, le };
      }

      // Final step: PENDING_EMPLOYER_OTP -> generate Vietnamese PDF + Vault KMS AES-256-GCM + RustFS S3!
      this.assertCanManageHrLifecycle(actor, 'esign:employer_sign', env.legalEntityId);
      if ((env.employerOtpAttempts ?? 0) >= 5) {
        throw new BadRequestException('Mã OTP đại diện công ty đã bị khóa do nhập sai quá 5 lần. Vui lòng gửi lại mã mới.');
      }
      if (!env.employerOtpExpiresAt || env.employerOtpExpiresAt.getTime() < now.getTime()) {
        throw new BadRequestException('Mã OTP đại diện công ty đã hết hạn. Vui lòng gửi lại mã OTP.');
      }
      if (!verifyOtpCodeHash(env.id, otpCode, env.employerOtpHash)) {
        const nextAttempts = (env.employerOtpAttempts ?? 0) + 1;
        await db
          .update(esignEnvelopes)
          .set({
            employerOtpAttempts: nextAttempts,
            ...(nextAttempts >= 5 ? { employerOtpHash: null, employerOtpExpiresAt: null } : {}),
            updatedAt: now,
          })
          .where(eq(esignEnvelopes.id, env.id));
        return { invalidOtp: true as const, remaining: Math.max(0, 5 - nextAttempts) };
      }

      const { pdfBuffer, sha256Hash } = await generateSealedContractPdf({
        documentTitle: env.documentTitle,
        legalEntityName: le?.name ?? 'QTS Group',
        renderedBody: env.renderedBody,
        employeeName: emp ? `${emp.lastName} ${emp.firstName}` : 'Nhân sự',
        employeeEmail: emp?.email ?? '',
        employeeSignedAt: env.employeeSignedAt
          ? env.employeeSignedAt.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
          : now.toISOString(),
        employeeSignedIp: env.employeeSignedIp ?? '127.0.0.1',
        employerEmail: actor.email,
        employerSignedAt: now.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
        employerSignedIp: clientIp,
        envelopeId: env.id,
      });

      const { key, kmsKeyRef } = await this.vaultKms.getOrCreateEnterpriseKey(actor.enterpriseId);
      const encrypted = encryptWithKey(pdfBuffer, key);
      const safeFileName = `Signed_${emp?.employeeCode ?? 'EMP'}_${env.id.slice(0, 8)}.pdf`;
      const objectKey = this.objectStorage.buildDocumentObjectKey(
        actor.enterpriseId,
        env.employeeId,
        `esign-${randomUUID()}`,
      );

      await this.objectStorage.putEncryptedObject(objectKey, encrypted.ciphertext, {
        envelope_id: env.id,
        sha256: sha256Hash,
      });

      const vaultCategory =
        TEMPLATE_TO_VAULT_CATEGORY[env.category as DocumentTemplateCategory] ?? 'CONTRACT';

      const [vaultDoc] = await db
        .insert(hrDocuments)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: env.legalEntityId,
          employeeId: env.employeeId,
          category: vaultCategory,
          fileName: safeFileName,
          mimeType: 'application/pdf',
          byteLength: encrypted.byteLength,
          sha256: sha256Hash,
          storageBucket: this.objectStorage.bucket,
          objectKey,
          kmsKeyRef,
          ivHex: encrypted.ivHex,
          authTagHex: encrypted.authTagHex,
          previewSummary: `[Đã ký OTP] ${env.documentTitle} · Niêm phong SHA-256: ${sha256Hash.slice(0, 16)}...`,
          uploadedBy: actor.email,
        })
        .returning();

      trail.push({
        event: 'EMPLOYER_SIGNED_AND_VAULT_SEALED',
        actorEmail: actor.email,
        ip: clientIp,
        sha256Hash,
        vaultDocumentId: vaultDoc.id,
        at: now.toISOString(),
      });

      const [finalEnv] = await db
        .update(esignEnvelopes)
        .set({
          status: 'SIGNED',
          employerSignerEmail: actor.email.toLowerCase(),
          employerSignedAt: now,
          employerSignedIp: clientIp,
          employerOtpHash: null,
          sha256Hash,
          vaultDocumentId: vaultDoc.id,
          auditTrailJson: trail,
          updatedAt: now,
        })
        .where(eq(esignEnvelopes.id, env.id))
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'esign:sealed_to_vault',
        'esign_envelopes',
        env.id,
        { sha256Hash, vaultDocumentId: vaultDoc.id, ip: clientIp },
        headers,
      );

      return { invalidOtp: false as const, finalized: true as const, env: finalEnv, emp, le };
    });

    if (stepResult.invalidOtp) {
      throw new BadRequestException(
        stepResult.remaining > 0
          ? `Mã OTP không chính xác (còn ${stepResult.remaining} lần thử).`
          : 'Mã OTP đã bị khóa do nhập sai quá 5 lần. Vui lòng bấm "Gửi mã OTP" mới.',
      );
    }

    if (!stepResult.finalized && stepResult.env.employerSignerEmail) {
      await this.notificationHub.notifyMany(
        actor.enterpriseId,
        [{ email: stepResult.env.employerSignerEmail }],
        {
          category: 'APPROVAL',
          title: `Chờ công ty ký hoàn tất: ${stepResult.env.documentTitle}`,
          body: `${stepResult.emp ? `${stepResult.emp.lastName} ${stepResult.emp.firstName}` : 'Nhân viên'} đã ký OTP. Vui lòng vào Nhân sự → Hợp đồng & Ký số OTP để ký xác nhận và niêm phong Vault.`,
          actionUrl: '/employees',
          resourceType: 'esign_envelopes',
          resourceId: stepResult.env.id,
          sendEmail: true,
        },
      );
    } else if (stepResult.finalized && stepResult.emp) {
      await this.notificationHub.notifyMany(
        actor.enterpriseId,
        [{ employeeId: stepResult.emp.id, email: stepResult.emp.email }],
        {
          category: 'SYSTEM',
          title: `Hợp đồng đã ký hoàn tất & lưu Vault: ${stepResult.env.documentTitle}`,
          body: `"${stepResult.env.documentTitle}" đã hoàn tất ký điện tử 2 bên (SHA-256: ${stepResult.env.sha256Hash?.slice(0, 16)}...) và lưu bảo mật trong Kho hồ sơ QHRM.`,
          actionUrl: '/ess',
          resourceType: 'esign_envelopes',
          resourceId: stepResult.env.id,
          sendEmail: true,
        },
      );
    }

    return stepResult.env;
  }

  // ============================================================================
  // 3. Cross-Department Onboarding / Offboarding Checklists & 30-day Alerts
  // ============================================================================

  async listChecklists(actor: RequestContextActor) {
    this.assertCanManageHrLifecycle(actor, 'checklist:read');
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [lists, tasks, allEmps] = await Promise.all([
        db.select().from(lifecycleChecklists).orderBy(desc(lifecycleChecklists.createdAt)).limit(100),
        db.select().from(lifecycleChecklistTasks).orderBy(asc(lifecycleChecklistTasks.sortOrder)),
        db.select().from(employees),
      ]);
      const empMap = new Map(allEmps.map((e) => [e.id, e]));
      const tasksByList = new Map<string, typeof tasks>();
      for (const t of tasks) {
        const arr = tasksByList.get(t.checklistId) ?? [];
        arr.push(t);
        tasksByList.set(t.checklistId, arr);
      }

      const scopedLists = lists.filter((c) => {
        if (actor.legalEntityId && c.legalEntityId !== actor.legalEntityId) return false;
        if (
          actor.role === 'ENTITY_HR_ADMIN' &&
          !actor.isCompanyOwner &&
          !actor.allowedLegalEntityIds.includes(c.legalEntityId)
        ) {
          return false;
        }
        return true;
      });

      return scopedLists.map((c) => {
        const emp = empMap.get(c.employeeId);
        const listTasks = tasksByList.get(c.id) ?? [];
        const doneCount = listTasks.filter((t) => t.status === 'DONE' || t.status === 'SKIPPED').length;
        return {
          id: c.id,
          employeeId: c.employeeId,
          employeeCode: emp?.employeeCode ?? '',
          employeeName: emp ? `${emp.lastName} ${emp.firstName}` : '',
          checklistType: c.checklistType,
          title: c.title,
          targetDate: c.targetDate,
          status: c.status,
          progressPct: listTasks.length > 0 ? Math.round((doneCount / listTasks.length) * 100) : 0,
          doneCount,
          totalCount: listTasks.length,
          tasks: listTasks.map((t) => ({
            id: t.id,
            ownerTeam: t.ownerTeam,
            title: t.title,
            description: t.description,
            dueDate: t.dueDate,
            status: t.status,
            completedBy: t.completedBy,
            completedAt: t.completedAt ? t.completedAt.toISOString() : null,
          })),
          createdAt: c.createdAt.toISOString(),
        };
      });
    });
  }

  async createChecklist(
    actor: RequestContextActor,
    body: {
      employeeId: string;
      checklistType: LifecycleChecklistType;
      title?: string;
      targetDate: string;
    },
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManageHrLifecycle(actor, 'checklist:create');
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, body.employeeId))
        .limit(1);
      if (!emp) throw new BadRequestException('Không tìm thấy nhân viên.');

      const fullName = `${emp.lastName} ${emp.firstName}`;
      const title =
        body.title?.trim() ||
        (body.checklistType === 'ONBOARDING'
          ? `Onboarding nhân sự mới — ${fullName}`
          : `Offboarding & Bàn giao — ${fullName}`);

      const [created] = await db
        .insert(lifecycleChecklists)
        .values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: emp.legalEntityId,
          employeeId: emp.id,
          checklistType: body.checklistType,
          title,
          targetDate: body.targetDate,
          status: 'OPEN',
          createdBy: actor.email,
        })
        .returning();

      const defaults = getDefaultChecklistTasks(body.checklistType, body.targetDate);
      for (let i = 0; i < defaults.length; i += 1) {
        const d = defaults[i];
        await db.insert(lifecycleChecklistTasks).values({
          enterpriseId: actor.enterpriseId,
          checklistId: created.id,
          ownerTeam: d.ownerTeam,
          title: d.title,
          description: d.description,
          dueDate: d.dueDate,
          status: 'TODO',
          sortOrder: i + 1,
        });
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'checklist:create',
        'lifecycle_checklists',
        created.id,
        { checklistType: body.checklistType, employeeCode: emp.employeeCode },
        headers,
      );
      return created;
    });
  }

  async updateChecklistTask(
    actor: RequestContextActor,
    taskId: string,
    status: ChecklistTaskStatus,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    this.assertCanManageHrLifecycle(actor, 'checklist_task:update');
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [task] = await db
        .select()
        .from(lifecycleChecklistTasks)
        .where(eq(lifecycleChecklistTasks.id, taskId))
        .limit(1);
      if (!task) throw new BadRequestException('Không tìm thấy đầu việc checklist.');

      const [parentList] = await db
        .select({ legalEntityId: lifecycleChecklists.legalEntityId })
        .from(lifecycleChecklists)
        .where(eq(lifecycleChecklists.id, task.checklistId))
        .limit(1);
      if (parentList) {
        this.assertCanManageHrLifecycle(actor, 'checklist_task:update', parentList.legalEntityId);
      }

      const isDone = status === 'DONE' || status === 'SKIPPED';
      const [updated] = await db
        .update(lifecycleChecklistTasks)
        .set({
          status,
          completedBy: isDone ? actor.email : null,
          completedAt: isDone ? new Date() : null,
        })
        .where(eq(lifecycleChecklistTasks.id, taskId))
        .returning();

      const siblingTasks = await db
        .select()
        .from(lifecycleChecklistTasks)
        .where(eq(lifecycleChecklistTasks.checklistId, task.checklistId));
      const allFinished = siblingTasks.every((t) => t.status === 'DONE' || t.status === 'SKIPPED');

      await db
        .update(lifecycleChecklists)
        .set({
          status: allFinished ? 'COMPLETED' : 'OPEN',
          completedAt: allFinished ? new Date() : null,
        })
        .where(eq(lifecycleChecklists.id, task.checklistId));

      await this.actorResolver.recordAudit(
        db,
        actor,
        'checklist_task:update',
        'lifecycle_checklist_tasks',
        taskId,
        { status, checklistCompleted: allFinished },
        headers,
      );
      return updated;
    });
  }

  async getLifecycleAlerts(actor: RequestContextActor) {
    this.assertCanManageHrLifecycle(actor, 'lifecycle_alerts:read');
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allEmps, allContracts, allEntities] = await Promise.all([
        db.select().from(employees),
        db
          .select()
          .from(employmentContracts)
          .orderBy(desc(employmentContracts.startDate)),
        db.select().from(legalEntities),
      ]);
      const leMap = new Map(allEntities.map((l) => [l.id, l.name]));
      const latestContractByEmp = new Map<string, typeof allContracts[number]>();
      for (const c of allContracts) {
        if (!latestContractByEmp.has(c.employeeId)) {
          latestContractByEmp.set(c.employeeId, c);
        }
      }

      const todayIso = getVnTodayIso();
      const alerts = detectLifecycleAlerts({
        todayIso,
        employees: allEmps
          .filter((e) => !actor.legalEntityId || e.legalEntityId === actor.legalEntityId)
          .map((e) => {
            const c = latestContractByEmp.get(e.id);
            return {
              id: e.id,
              employeeCode: e.employeeCode,
              fullName: `${e.lastName} ${e.firstName}`,
              status: e.status,
              legalEntityName: leMap.get(e.legalEntityId) ?? '',
              nationalId: e.nationalId,
              bankAccountNumber: e.bankAccountNumber,
              contractType: c?.contractType ?? 'FIXED_TERM_12M',
              contractEndDate: c?.endDate ?? null,
            };
          }),
      });

      return { todayIso, total: alerts.length, alerts };
    });
  }

  // ============================================================================
  // 4. Executive HR & Cost Analytics Dashboard (CEO / CFO / Company Owner)
  // ============================================================================

  async getExecutiveAnalytics(actor: RequestContextActor) {
    const canViewAnalytics =
      actor.role === 'TENANT_ADMIN' ||
      actor.role === 'PLATFORM_ADMIN' ||
      actor.role === 'ENTITY_HR_ADMIN' ||
      actor.role === 'PAYROLL_ADMIN' ||
      Boolean(actor.isCompanyOwner);
    if (!canViewAnalytics) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_SCOPE',
        message: 'Chỉ Ban giám đốc, HR Admin hoặc Kế toán tiền lương mới có quyền xem phân tích quỹ lương & nhân sự điều hành.',
        action: 'analytics:executive',
        routeTo: 'COMPANY_OWNER',
      });
    }
    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allEmps, allDepts, allEntities, allContracts, allRuns, openChecklists, pendingEnvelopes] =
        await Promise.all([
          db.select().from(employees),
          db.select().from(departments),
          db.select().from(legalEntities),
          db.select().from(employmentContracts).orderBy(desc(employmentContracts.startDate)),
          db
            .select()
            .from(payrollRuns)
            .orderBy(desc(payrollRuns.periodYear), desc(payrollRuns.periodMonth))
            .limit(36),
          db.select().from(lifecycleChecklists).where(eq(lifecycleChecklists.status, 'OPEN')),
          db.select().from(esignEnvelopes),
        ]);

      const scopedEmps = allEmps.filter(
        (e) => !actor.legalEntityId || e.legalEntityId === actor.legalEntityId,
      );
      const activeEmps = scopedEmps.filter((e) => e.status === 'ACTIVE');
      const terminatedEmps = scopedEmps.filter((e) => e.status === 'TERMINATED');
      const totalBasePool = activeEmps.length + terminatedEmps.length;
      const turnoverRatePct =
        totalBasePool > 0 ? Math.round((terminatedEmps.length / totalBasePool) * 1000) / 10 : 0;

      // Latest 6-month payroll cost series (aggregated across selected/all legal entities)
      const scopedRuns = allRuns.filter(
        (r) =>
          r.runType === 'MONTHLY' &&
          (!actor.legalEntityId || r.legalEntityId === actor.legalEntityId),
      );
      const byPeriod = new Map<
        string,
        { period: string; totalGrossVnd: number; totalNetVnd: number; totalEmployerCostVnd: number }
      >();
      for (const r of scopedRuns) {
        const key = `${r.periodYear}-${String(r.periodMonth).padStart(2, '0')}`;
        const prev = byPeriod.get(key) ?? {
          period: key,
          totalGrossVnd: 0,
          totalNetVnd: 0,
          totalEmployerCostVnd: 0,
        };
        prev.totalGrossVnd += r.totalGrossVnd;
        prev.totalNetVnd += r.totalNetVnd;
        prev.totalEmployerCostVnd += r.totalEmployerCostVnd;
        byPeriod.set(key, prev);
      }
      const monthlyCostSeries = Array.from(byPeriod.values())
        .sort((a, b) => a.period.localeCompare(b.period))
        .slice(-6);

      const latestCost = monthlyCostSeries[monthlyCostSeries.length - 1] ?? null;

      // Department breakdown
      const deptMap = new Map(allDepts.map((d) => [d.id, d.name]));
      const leMap = new Map(allEntities.map((l) => [l.id, l.name]));
      const contractByEmp = new Map<string, typeof allContracts[number]>();
      for (const c of allContracts) {
        if (!contractByEmp.has(c.employeeId)) contractByEmp.set(c.employeeId, c);
      }

      const deptAgg = new Map<string, { departmentName: string; headcount: number; baseSalaryPoolVnd: number }>();
      for (const e of activeEmps) {
        const dName = (e.departmentId ? deptMap.get(e.departmentId) : undefined) ?? 'Chưa phân phòng';
        const cur = deptAgg.get(dName) ?? { departmentName: dName, headcount: 0, baseSalaryPoolVnd: 0 };
        cur.headcount += 1;
        cur.baseSalaryPoolVnd += contractByEmp.get(e.id)?.baseSalaryVnd ?? 0;
        deptAgg.set(dName, cur);
      }

      const alerts = detectLifecycleAlerts({
        todayIso: new Date().toISOString().slice(0, 10),
        employees: activeEmps.map((e) => {
          const c = contractByEmp.get(e.id);
          return {
            id: e.id,
            employeeCode: e.employeeCode,
            fullName: `${e.lastName} ${e.firstName}`,
            status: e.status,
            legalEntityName: leMap.get(e.legalEntityId) ?? '',
            nationalId: e.nationalId,
            bankAccountNumber: e.bankAccountNumber,
            contractType: c?.contractType ?? 'FIXED_TERM_12M',
            contractEndDate: c?.endDate ?? null,
          };
        }),
      });

      return {
        kpis: {
          activeHeadcount: activeEmps.length,
          terminatedHeadcount: terminatedEmps.length,
          turnoverRatePct,
          latestPeriod: latestCost?.period ?? null,
          latestGrossVnd: latestCost?.totalGrossVnd ?? 0,
          latestNetVnd: latestCost?.totalNetVnd ?? 0,
          latestEmployerCostVnd: latestCost?.totalEmployerCostVnd ?? 0,
          openChecklistsCount: openChecklists.length,
          pendingEsignCount: pendingEnvelopes.filter(
            (e) => e.status === 'PENDING_EMPLOYEE_OTP' || e.status === 'PENDING_EMPLOYER_OTP',
          ).length,
          complianceRisksCount: alerts.length,
        },
        monthlyCostSeries,
        departmentBreakdown: Array.from(deptAgg.values()).sort(
          (a, b) => b.baseSalaryPoolVnd - a.baseSalaryPoolVnd,
        ),
        topAlerts: alerts.slice(0, 6),
      };
    });
  }
}
