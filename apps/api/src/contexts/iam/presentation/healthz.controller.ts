import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../../../infrastructure/db/database.service';
import { ObjectStorageService } from '../../../infrastructure/storage/object-storage.service';
import { VaultKmsService } from '../../../infrastructure/storage/vault-kms.service';
import { Public } from '../infrastructure/oidc-jwt-auth.guard';

@Controller('healthz')
export class HealthzController {
  constructor(
    @Inject(DatabaseService) private readonly dbService: DatabaseService,
    @Inject(ObjectStorageService) private readonly objectStorage: ObjectStorageService,
    @Inject(VaultKmsService) private readonly vaultKms: VaultKmsService,
  ) {}

  @Public()
  @Get()
  async check() {
    const [dbUp, s3Up, vaultUp] = await Promise.all([
      this.dbService.healthCheck(),
      this.objectStorage.healthCheck(),
      this.vaultKms.healthCheck(),
    ]);
    const payload = {
      status: dbUp && s3Up && vaultUp ? 'ok' : 'degraded',
      service: 'qhrm-api',
      postgresRls: dbUp,
      objectStorageS3: s3Up,
      vaultKms: vaultUp,
      timestamp: new Date().toISOString(),
    };
    if (!dbUp || !s3Up || !vaultUp) {
      throw new ServiceUnavailableException(payload);
    }
    return payload;
  }
}
