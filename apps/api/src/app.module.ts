import { Module } from '@nestjs/common';
import { DatabaseService } from './infrastructure/db/database.service';
import { ObjectStorageService } from './infrastructure/storage/object-storage.service';
import { VaultKmsService } from './infrastructure/storage/vault-kms.service';
import { ActorResolverService } from './contexts/iam/infrastructure/actor-resolver.service';
import { SSO_INTEGRATION_PORT } from './contexts/iam/application/sso-integration.port';
import { LiveSsoAdapter, LocalDevSsoAdapter } from './contexts/iam/infrastructure/sso-adapters';
import { IamController } from './contexts/iam/presentation/iam.controller';
import { CoreHrController } from './contexts/core-hr/presentation/core-hr.controller';
import { AttendanceLeaveController } from './contexts/attendance-leave/presentation/attendance-leave.controller';
import { PayrollController } from './contexts/payroll/presentation/payroll.controller';

@Module({
  controllers: [
    IamController,
    CoreHrController,
    AttendanceLeaveController,
    PayrollController,
  ],
  providers: [
    DatabaseService,
    ObjectStorageService,
    VaultKmsService,
    ActorResolverService,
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
  ],
})
export class AppModule {}
