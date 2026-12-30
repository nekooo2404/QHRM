import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Inject,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import type { ContractType, HrDocumentCategory, HrmIdentityEventPayload, SystemRole } from '@qhrm/shared';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import { ObjectStorageService } from '../../../infrastructure/storage/object-storage.service';
import { VaultKmsService } from '../../../infrastructure/storage/vault-kms.service';
import {
  approvalRequests,
  attendanceConfirmations,
  attendanceRecords,
  departments,
  employees,
  employmentContracts,
  entityTransfers,
  hrDocuments,
  leaveBalances,
  legalEntities,
  payrollRuns,
  ssoOutboxEvents,
} from '../../../infrastructure/db/schema';
import { ActorResolverService } from '../../iam/infrastructure/actor-resolver.service';
import { authorizeAction } from '../../iam/domain/rbac-policy';
import { evaluateEntitlementCeiling } from '../../iam/domain/entitlement-guard';
import {
  SSO_INTEGRATION_PORT,
  type SsoIntegrationPort,
} from '../../iam/application/sso-integration.port';
import {
  evaluateContractExpiry,
  recommendNextContractType,
  validateEntityTransfer,
} from '../domain/contract-and-transfer';
import {
  auditEmployeeDocuments,
  canDownloadRawDocument,
  decryptWithKey,
  encryptWithKey,
  validateHrDocumentUpload,
} from '../domain/document-vault';

interface HttpBinaryResponse {
  setHeader(name: string, value: string): void;
  send(body: Buffer): void;
}

@Controller('api/v1/core-hr')
export class CoreHrController {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ActorResolverService) private readonly actorResolver: ActorResolverService,
    @Inject(SSO_INTEGRATION_PORT) private readonly ssoPort: SsoIntegrationPort,
    @Inject(ObjectStorageService) private readonly objectStorage: ObjectStorageService,
    @Inject(VaultKmsService) private readonly vaultKms: VaultKmsService,
  ) {}

  @Get('overview')
  async getOverview(@Headers() headers: Record<string, string | string[] | undefined>) {
    const actor = await this.actorResolver.resolveActor(headers);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allEmps, allEntities, allContracts, allAttendance, allApprovals, allRuns] =
        await Promise.all([
          db.select().from(employees),
          db.select().from(legalEntities),
          db.select().from(employmentContracts),
          db.select().from(attendanceRecords).where(eq(attendanceRecords.workDate, '2026-12-31')),
          db.select().from(approvalRequests),
          db.select().from(payrollRuns).orderBy(desc(payrollRuns.createdAt)),
        ]);

      const scopedEmps = allEmps.filter(
        (e) => !actor.legalEntityId || e.legalEntityId === actor.legalEntityId,
      );
      const empMap = new Map(scopedEmps.map((e) => [e.id, e]));
      const leMap = new Map(allEntities.map((le) => [le.id, le]));
      const today = new Date('2026-12-31T00:00:00.000Z');

      const expiringContracts = allContracts
        .filter((c) => empMap.has(c.employeeId) && c.status === 'ACTIVE')
        .map((c) => {
          const emp = empMap.get(c.employeeId)!;
          const le = leMap.get(c.legalEntityId);
          const assessment = evaluateContractExpiry(c.endDate, today);
          return {
            contractId: c.id,
            contractNumber: c.contractNumber,
            contractType: c.contractType,
            endDate: c.endDate,
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: `${emp.lastName} ${emp.firstName}`,
            legalEntityName: le?.name ?? '',
            daysRemaining: assessment.daysRemaining,
            urgency: assessment.urgency,
            recommendedNextType: recommendNextContractType(
              c.contractType as ContractType,
              c.priorFixedTermCount,
            ),
          };
        })
        .filter((x) => x.urgency !== 'NONE')
        .sort((a, b) => (a.daysRemaining ?? 999) - (b.daysRemaining ?? 999));

      const todayAttendance = allAttendance.filter((a) => empMap.has(a.employeeId));
      const pendingApprovals = allApprovals.filter(
        (a) =>
          empMap.has(a.employeeId) &&
          (a.status === 'PENDING_MANAGER' || a.status === 'PENDING_HR'),
      );
      const scopedRuns = allRuns.filter(
        (r) => !actor.legalEntityId || r.legalEntityId === actor.legalEntityId,
      );

      return {
        kpis: {
          totalActiveEmployees: scopedEmps.filter((e) => e.status === 'ACTIVE').length,
          legalEntityCount: allEntities.length,
          presentTodayCount: todayAttendance.filter(
            (a) => a.status === 'PRESENT' || a.status === 'LATE',
          ).length,
          attendanceAnomaliesCount: todayAttendance.filter(
            (a) => a.status === 'MISSING_CHECKOUT' || a.status === 'LATE',
          ).length,
          pendingApprovalsCount: pendingApprovals.length,
          expiringContractsCount: expiringContracts.length,
        },
        expiringContracts,
        latestPayrollRun: scopedRuns[0] ?? null,
      };
    });
  }

  @Get('employees')
  async listEmployees(@Headers() headers: Record<string, string | string[] | undefined>) {
    const actor = await this.actorResolver.resolveActor(headers);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allEmps, allEntities, allDepts, allContracts, allTransfers] = await Promise.all([
        db.select().from(employees).orderBy(employees.employeeCode),
        db.select().from(legalEntities),
        db.select().from(departments),
        db.select().from(employmentContracts),
        db.select().from(entityTransfers).orderBy(desc(entityTransfers.createdAt)),
      ]);

      const leMap = new Map(allEntities.map((le) => [le.id, le]));
      const deptMap = new Map(allDepts.map((d) => [d.id, d]));

      const items = allEmps
        .filter((e) => !actor.legalEntityId || e.legalEntityId === actor.legalEntityId)
        .map((e) => {
          const le = leMap.get(e.legalEntityId);
          const dept = e.departmentId ? deptMap.get(e.departmentId) : undefined;
          const contract = allContracts.find(
            (c) => c.employeeId === e.id && c.status === 'ACTIVE',
          );
          return {
            ...e,
            fullName: `${e.lastName} ${e.firstName}`,
            legalEntityCode: le?.code ?? '',
            legalEntityName: le?.name ?? '',
            departmentName: dept?.name ?? '',
            contract: contract ?? null,
          };
        });

      return {
        employees: items,
        departments: allDepts.filter(
          (d) => !actor.legalEntityId || d.legalEntityId === actor.legalEntityId,
        ),
        transfers: allTransfers,
      };
    });
  }

  @Post('employees')
  async createEmployee(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body()
    body: {
      legalEntityId: string;
      departmentId: string;
      employeeCode: string;
      email: string;
      firstName: string;
      lastName: string;
      jobTitle: string;
      role?: SystemRole;
      dependentsCount?: number;
      baseSalaryVnd: number;
      contractType: ContractType;
      nationalId?: string;
      phone?: string;
    },
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    const auth = authorizeAction(actor, 'employee:write', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: body.legalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }

    const { employee, outboxId, payload } = await this.dbService.withTenantTx(
      actor.enterpriseId,
      async (db) => {
        const snapshot = await this.actorResolver.getEntitlementSnapshot(db, actor.enterpriseId);
        const entitlement = evaluateEntitlementCeiling({
          snapshot,
          requiredModule: 'CORE_HR',
          action: 'employee:create',
          isMutation: true,
          consumesSeat: true,
          actorRole: actor.role,
          now: new Date(),
        });
        if (!entitlement.allowed) {
          throw new ForbiddenException(entitlement.guidedError);
        }

        const hireDate = new Date().toISOString().slice(0, 10);
        const employeeCode = body.employeeCode.trim().toUpperCase();
        const email = body.email.trim().toLowerCase();

        const [createdEmp] = await db
          .insert(employees)
          .values({
            enterpriseId: actor.enterpriseId,
            legalEntityId: body.legalEntityId,
            departmentId: body.departmentId,
            employeeCode,
            email,
            firstName: body.firstName.trim(),
            lastName: body.lastName.trim(),
            jobTitle: body.jobTitle.trim(),
            role: body.role ?? 'EMPLOYEE',
            status: 'ACTIVE',
            hireDate,
            dependentsCount: body.dependentsCount ?? 0,
            sourceVersion: 1,
            nationalId: body.nationalId ?? `07929${String(Date.now()).slice(-7)}`,
            phone: body.phone ?? `0909${String(Date.now()).slice(-6)}`,
          })
          .returning();

        await db.insert(employmentContracts).values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId,
          employeeId: createdEmp.id,
          contractNumber: `HĐLĐ-${employeeCode}-${Date.now().toString().slice(-4)}`,
          contractType: body.contractType,
          startDate: hireDate,
          endDate: body.contractType === 'INDEFINITE' ? null : '2027-12-31',
          baseSalaryVnd: body.baseSalaryVnd,
          insuranceSalaryVnd: Math.min(body.baseSalaryVnd, 46_800_000),
          taxableAllowanceVnd: 1_000_000,
          nonTaxableAllowanceVnd: 730_000,
          priorFixedTermCount: 0,
          status: 'ACTIVE',
        });

        await db.insert(leaveBalances).values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId,
          employeeId: createdEmp.id,
          year: 2026,
          entitledDays: '12.00',
          seniorityDays: '0.00',
          carriedOverDays: '0.00',
          usedDays: '0.00',
          pendingDays: '0.00',
        });

        await db.insert(attendanceConfirmations).values({
          enterpriseId: actor.enterpriseId,
          legalEntityId: body.legalEntityId,
          employeeId: createdEmp.id,
          period: '2026-12',
          workedDays: '22.00',
          lateMinutes: 0,
          otHours: '0.00',
          approvedEarlyLateCount: 0,
          status: 'PENDING_CONFIRMATION',
        });

        // Transactional Outbox written atomically inside the same PostgreSQL transaction!
        const operationId = `op-${employeeCode}-${Date.now()}`;
        const outboxPayload: HrmIdentityEventPayload = {
          operationId,
          tenantSlug: actor.enterpriseSlug,
          employeeCode,
          sourceVersion: 1,
          eventType: 'EMPLOYEE_CREATED',
          email,
          firstName: createdEmp.firstName,
          lastName: createdEmp.lastName,
        };
        const [outboxRow] = await db
          .insert(ssoOutboxEvents)
          .values({
            enterpriseId: actor.enterpriseId,
            tenantSlug: actor.enterpriseSlug,
            operationId,
            employeeCode,
            sourceVersion: 1,
            eventType: 'EMPLOYEE_CREATED',
            payloadJson: outboxPayload,
            status: 'PENDING',
            attempts: 0,
          })
          .returning();

        await this.actorResolver.recordAudit(db, actor, 'employee:create', 'employees', createdEmp.id, {
          employeeCode,
          legalEntityId: body.legalEntityId,
        });

        return { employee: createdEmp, outboxId: outboxRow.id, payload: outboxPayload };
      },
    );

    // Best-effort immediate dispatch outside the DB transaction (never rolls back employee save)
    const push = await this.ssoPort.pushIdentityEvent(payload, payload.operationId);
    await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      await db
        .update(ssoOutboxEvents)
        .set({
          attempts: 1,
          status: push.outcome === 'PROCESSED' ? 'SENT' : 'RETRYING',
          sentAt: push.outcome === 'PROCESSED' ? new Date() : null,
          lastError: push.error ?? null,
        })
        .where(eq(ssoOutboxEvents.id, outboxId));
    });

    return employee;
  }

  @Post('employees/:id/transfer')
  async transferEmployee(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Body() body: { toLegalEntityId: string; toDepartmentId: string; reason: string },
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    const auth = authorizeAction(actor, 'employee:transfer', {
      enterpriseId: actor.enterpriseId,
      legalEntityId: body.toLegalEntityId,
    });
    if (!auth.allowed) {
      throw new ForbiddenException(auth.guidedError);
    }

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const snapshot = await this.actorResolver.getEntitlementSnapshot(db, actor.enterpriseId);
      const entitlement = evaluateEntitlementCeiling({
        snapshot,
        requiredModule: 'MULTI_ENTITY',
        action: 'employee:transfer',
        isMutation: true,
        actorRole: actor.role,
        now: new Date(),
      });
      if (!entitlement.allowed) {
        throw new ForbiddenException(entitlement.guidedError);
      }

      const [emp] = await db.select().from(employees).where(eq(employees.id, id)).limit(1);
      const [targetLe] = await db
        .select()
        .from(legalEntities)
        .where(eq(legalEntities.id, body.toLegalEntityId))
        .limit(1);
      if (!emp || !targetLe) {
        throw new BadRequestException('Không tìm thấy nhân sự hoặc Pháp nhân đích.');
      }

      const validation = validateEntityTransfer({
        employeeStatus: emp.status as 'ACTIVE' | 'TERMINATED',
        fromEnterpriseId: emp.enterpriseId,
        toEnterpriseId: targetLe.enterpriseId,
        fromLegalEntityId: emp.legalEntityId,
        toLegalEntityId: targetLe.id,
      });
      if (!validation.valid) {
        throw new BadRequestException(validation.reason);
      }

      const [transfer] = await db
        .insert(entityTransfers)
        .values({
          enterpriseId: actor.enterpriseId,
          employeeId: emp.id,
          fromLegalEntityId: emp.legalEntityId,
          toLegalEntityId: targetLe.id,
          effectiveDate: new Date().toISOString().slice(0, 10),
          reason: body.reason,
          approvedBy: actor.email,
        })
        .returning();

      await db
        .update(employees)
        .set({
          legalEntityId: targetLe.id,
          departmentId: body.toDepartmentId,
          sourceVersion: emp.sourceVersion + 1,
          updatedAt: new Date(),
        })
        .where(eq(employees.id, emp.id));

      await this.actorResolver.recordAudit(db, actor, 'employee:transfer', 'entity_transfers', transfer.id, {
        employeeId: emp.id,
        fromLegalEntityId: emp.legalEntityId,
        toLegalEntityId: targetLe.id,
      });

      return transfer;
    });
  }

  @Get('documents')
  async listDocuments(@Headers() headers: Record<string, string | string[] | undefined>) {
    const actor = await this.actorResolver.resolveActor(headers);
    const isSelfOnly = actor.role === 'EMPLOYEE';

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [allEmps, allDocs] = await Promise.all([
        db.select().from(employees),
        db.select().from(hrDocuments).orderBy(desc(hrDocuments.uploadedAt)),
      ]);

      const scopedEmps = allEmps.filter(
        (e) =>
          (!actor.legalEntityId || e.legalEntityId === actor.legalEntityId) &&
          (!isSelfOnly || e.id === actor.employeeId),
      );
      const empMap = new Map(scopedEmps.map((e) => [e.id, e]));

      const documents = allDocs
        .filter((d) => empMap.has(d.employeeId))
        .map((d) => {
          const emp = empMap.get(d.employeeId)!;
          return {
            id: d.id,
            employeeId: d.employeeId,
            employeeCode: emp.employeeCode,
            employeeName: `${emp.lastName} ${emp.firstName}`,
            category: d.category as HrDocumentCategory,
            fileName: d.fileName,
            mimeType: d.mimeType,
            uploadedBy: d.uploadedBy,
            uploadedAt: d.uploadedAt.toISOString(),
            algorithm: d.algorithm,
            storageBucket: d.storageBucket,
            objectKey: d.objectKey,
            kmsKeyRef: d.kmsKeyRef,
            byteLength: d.byteLength,
            sha256Short: d.sha256.slice(0, 12),
          };
        });

      const complianceAlerts = scopedEmps
        .map((emp) => {
          const empDocs = allDocs.filter((d) => d.employeeId === emp.id);
          const audit = auditEmployeeDocuments({
            employeeStatus: emp.status as 'ACTIVE' | 'TERMINATED',
            uploadedCategories: empDocs.map((d) => d.category as HrDocumentCategory),
          });
          return {
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: `${emp.lastName} ${emp.firstName}`,
            ...audit,
          };
        })
        .filter((x) => !x.isCompliant);

      return {
        canDownloadRaw: canDownloadRawDocument(actor.role),
        documents,
        complianceAlerts,
      };
    });
  }

  @Post('documents/upload')
  async uploadDocument(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body()
    body: {
      employeeId: string;
      category: HrDocumentCategory;
      fileName: string;
      mimeType: string;
      contentBase64: string;
    },
  ) {
    const actor = await this.actorResolver.resolveActor(headers);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, body.employeeId))
        .limit(1);
      if (!emp) {
        throw new BadRequestException('Không tìm thấy nhân sự trong Enterprise hiện tại.');
      }
      const auth = authorizeAction(actor, 'employee:write', {
        enterpriseId: actor.enterpriseId,
        legalEntityId: emp.legalEntityId,
      });
      if (!auth.allowed) {
        throw new ForbiddenException(auth.guidedError);
      }

      const validation = validateHrDocumentUpload(body.fileName, body.mimeType);
      if (!validation.valid) {
        throw new BadRequestException(validation.reason);
      }

      const plainBuf = Buffer.from(body.contentBase64, 'base64');
      // 1. Fetch/provision per-Enterprise 256-bit key from HashiCorp Vault KMS
      const { key, kmsKeyRef } = await this.vaultKms.getOrCreateEnterpriseKey(actor.enterpriseId);
      // 2. Encrypt binary with AES-256-GCM
      const encrypted = encryptWithKey(plainBuf, key);
      // 3. Upload ciphertext object to RustFS/S3 (zero binary blobs stored in PostgreSQL)
      const docId = randomUUID();
      const objectKey = this.objectStorage.buildDocumentObjectKey(actor.enterpriseId, emp.id, docId);
      await this.objectStorage.putEncryptedObject(objectKey, encrypted.ciphertext, {
        'enterprise-id': actor.enterpriseId,
        'employee-code': emp.employeeCode,
        'sha256': encrypted.sha256,
      });

      const previewSummary = `Tệp mã hóa ${body.fileName} (${plainBuf.length} bytes · AES-256-GCM)\nLưu trữ: s3://${this.objectStorage.bucket}/${objectKey}\nKMS Key: ${kmsKeyRef}\nHồ sơ của: ${emp.lastName} ${emp.firstName} (${emp.employeeCode})\nDanh mục: ${body.category}\nSHA-256: ${encrypted.sha256.slice(0, 24)}...`;

      const [record] = await db
        .insert(hrDocuments)
        .values({
          id: docId,
          enterpriseId: actor.enterpriseId,
          legalEntityId: emp.legalEntityId,
          employeeId: emp.id,
          category: body.category,
          fileName: body.fileName,
          mimeType: body.mimeType,
          uploadedBy: actor.email,
          algorithm: encrypted.algorithm,
          storageBucket: this.objectStorage.bucket,
          objectKey,
          kmsKeyRef,
          ivHex: encrypted.ivHex,
          authTagHex: encrypted.authTagHex,
          sha256: encrypted.sha256,
          byteLength: encrypted.byteLength,
          previewSummary,
        })
        .returning();

      await this.actorResolver.recordAudit(
        db,
        actor,
        'document:upload',
        'hr_documents',
        record.id,
        {
          employeeId: emp.id,
          category: body.category,
          fileName: body.fileName,
          objectKey,
          kmsKeyRef,
        },
        headers,
      );

      return {
        id: record.id,
        fileName: record.fileName,
        category: record.category,
        algorithm: record.algorithm,
        storageBucket: record.storageBucket,
        objectKey: record.objectKey,
        kmsKeyRef: record.kmsKeyRef,
        byteLength: record.byteLength,
      };
    });
  }

  @Get('documents/:id/preview')
  async previewDocument(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);

    return this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [doc] = await db.select().from(hrDocuments).where(eq(hrDocuments.id, id)).limit(1);
      if (!doc) {
        throw new BadRequestException('Không tìm thấy tài liệu.');
      }
      if (actor.role === 'EMPLOYEE' && doc.employeeId !== actor.employeeId) {
        throw new ForbiddenException({
          code: 'FORBIDDEN_SCOPE',
          message: 'Nhân viên chỉ được xem hồ sơ của chính mình.',
          action: 'document:preview',
          routeTo: 'COMPANY_OWNER',
        });
      }

      await this.actorResolver.recordAudit(
        db,
        actor,
        'document:preview',
        'hr_documents',
        doc.id,
        { fileName: doc.fileName, objectKey: doc.objectKey },
        headers,
      );

      return {
        id: doc.id,
        fileName: doc.fileName,
        category: doc.category,
        mimeType: doc.mimeType,
        algorithm: doc.algorithm,
        storageBucket: doc.storageBucket,
        objectKey: doc.objectKey,
        kmsKeyRef: doc.kmsKeyRef,
        canDownloadRaw: canDownloadRawDocument(actor.role),
        copyProtected: !canDownloadRawDocument(actor.role),
        watermarkText: `${actor.email} · ${new Date().toISOString().slice(0, 16)} · CONFIDENTIAL`,
        previewSummary: doc.previewSummary,
      };
    });
  }

  @Get('documents/:id/download')
  async downloadDocument(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Param('id') id: string,
    @Res() res: HttpBinaryResponse,
  ) {
    const actor = await this.actorResolver.resolveActor(headers);
    if (!canDownloadRawDocument(actor.role)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_SCOPE',
        message:
          'Tài liệu được mã hóa bảo vệ chống sao chép. Nhân sự thông thường không được phép tải/copy file gốc ra ngoài.',
        action: 'document:download_raw',
        routeTo: 'COMPANY_OWNER',
      });
    }

    const doc = await this.dbService.withTenantTx(actor.enterpriseId, async (db) => {
      const [row] = await db.select().from(hrDocuments).where(eq(hrDocuments.id, id)).limit(1);
      if (!row) return null;
      await this.actorResolver.recordAudit(
        db,
        actor,
        'document:download_raw',
        'hr_documents',
        row.id,
        { fileName: row.fileName, objectKey: row.objectKey, kmsKeyRef: row.kmsKeyRef },
        headers,
      );
      return row;
    });

    if (!doc) {
      throw new BadRequestException('Không tìm thấy tài liệu.');
    }

    // Fetch ciphertext from RustFS S3 and decrypt in-memory using per-Enterprise Vault KMS key
    const [ciphertext, { key }] = await Promise.all([
      this.objectStorage.getEncryptedObject(doc.objectKey),
      this.vaultKms.getOrCreateEnterpriseKey(actor.enterpriseId),
    ]);
    const plain = decryptWithKey(ciphertext, doc.ivHex, doc.authTagHex, key);

    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(doc.fileName)}"`);
    res.send(plain);
  }
}
