import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { GlobalExceptionFilter } from './shared/global-exception.filter';
import { DatabaseService } from './infrastructure/db/database.service';
import { ObjectStorageService } from './infrastructure/storage/object-storage.service';
import { VaultKmsService } from './infrastructure/storage/vault-kms.service';
import { EmailQueueService } from './infrastructure/email/email-queue.service';
import { NotificationHubService } from './infrastructure/notifications/notification-hub.service';
import { ActorResolverService } from './contexts/iam/infrastructure/actor-resolver.service';
import { OidcJwtAuthGuard } from './contexts/iam/infrastructure/oidc-jwt-auth.guard';
import { SsoOutboxWorkerService } from './contexts/iam/infrastructure/sso-outbox-worker.service';
import { SsoEntitlementSyncService } from './contexts/iam/infrastructure/sso-entitlement-sync.service';
import { SSO_INTEGRATION_PORT } from './contexts/iam/application/sso-integration.port';
import { LiveSsoAdapter, LocalDevSsoAdapter } from './contexts/iam/infrastructure/sso-adapters';
import { IamController } from './contexts/iam/presentation/iam.controller';
import { InternalSsoController } from './contexts/iam/presentation/internal-sso.controller';
import { NotificationsController } from './contexts/iam/presentation/notifications.controller';
import { RbacController } from './contexts/iam/presentation/rbac.controller';
import { HealthzController } from './contexts/iam/presentation/healthz.controller';
import { DocumentPageRendererService } from './contexts/core-hr/infrastructure/document-page-renderer.service';
import { IDENTITY_DOCUMENT_OCR_PORT } from './contexts/core-hr/application/identity-document-ocr.port';
import { CompositeIdentityDocumentOcrAdapter } from './contexts/core-hr/infrastructure/identity-document-ocr.adapter';
import { CoreHrUseCases } from './contexts/core-hr/application/core-hr.use-cases';
import { Wave2LifecycleUseCases } from './contexts/core-hr/application/wave2-lifecycle.use-cases';
import { Wave3PerformanceUseCases } from './contexts/core-hr/application/wave3-performance.use-cases';
import { CoreHrController } from './contexts/core-hr/presentation/core-hr.controller';
import { PerformanceController } from './contexts/core-hr/presentation/performance.controller';
import { AttendanceExcelImporterService } from './contexts/attendance-leave/infrastructure/attendance-excel-importer.service';
import { AttendanceLeaveUseCases } from './contexts/attendance-leave/application/attendance-leave.use-cases';
import { Wave1OperationsUseCases } from './contexts/attendance-leave/application/wave1-operations.use-cases';
import { AttendanceLeaveController } from './contexts/attendance-leave/presentation/attendance-leave.controller';
import { VietnamExcelReportsService } from './contexts/payroll/infrastructure/vietnam-excel-reports.service';
import { PayrollUseCases } from './contexts/payroll/application/payroll.use-cases';
import { Wave2FlexPayrollUseCases } from './contexts/payroll/application/wave2-flex-payroll.use-cases';
import { PayrollController } from './contexts/payroll/presentation/payroll.controller';

@Module({
  imports: [
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60_000,
        limit: 120,
      },
    ]),
  ],
  controllers: [
    HealthzController,
    IamController,
    InternalSsoController,
    NotificationsController,
    RbacController,
    CoreHrController,
    PerformanceController,
    AttendanceLeaveController,
    PayrollController,
  ],
  providers: [
    DatabaseService,
    ObjectStorageService,
    VaultKmsService,
    EmailQueueService,
    NotificationHubService,
    ActorResolverService,
    SsoOutboxWorkerService,
    SsoEntitlementSyncService,
    DocumentPageRendererService,
    {
      provide: IDENTITY_DOCUMENT_OCR_PORT,
      useClass: CompositeIdentityDocumentOcrAdapter,
    },
    AttendanceExcelImporterService,
    VietnamExcelReportsService,
    CoreHrUseCases,
    Wave2LifecycleUseCases,
    Wave3PerformanceUseCases,
    AttendanceLeaveUseCases,
    Wave1OperationsUseCases,
    PayrollUseCases,
    Wave2FlexPayrollUseCases,
    {
      provide: SSO_INTEGRATION_PORT,
      useFactory: () => {
        if (process.env.SSO_MODE === 'live') {
          return new LiveSsoAdapter({
            baseUrl: process.env.SSO_BASE_URL ?? 'https://sso.qtsgroup.vn',
            hmacSecret: process.env.SSO_HMAC_SECRET ?? '',
            oauthTokenUrl:
              process.env.SSO_OAUTH_TOKEN_URL ??
              'https://sso.qtsgroup.vn/realms/platform/protocol/openid-connect/token',
            oauthClientId: process.env.SSO_OAUTH_CLIENT_ID ?? 'qhrm-sync-client',
            oauthClientSecret: process.env.SSO_OAUTH_CLIENT_SECRET ?? '',
          });
        }
        return new LocalDevSsoAdapter();
      },
    },
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: OidcJwtAuthGuard,
    },
  ],
})
export class AppModule {}
