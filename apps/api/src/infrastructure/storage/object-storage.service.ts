import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { requireEnvInProduction } from '../../shared/env-guard';

/**
 * S3-Compatible Object Storage Adapter (RustFS / MinIO / AWS S3).
 * Stores AES-256-GCM encrypted HR document binaries outside PostgreSQL so DB stays lean and fast.
 */
@Injectable()
export class ObjectStorageService {
  private readonly client: S3Client;
  readonly bucket: string;
  private bucketReady = false;

  constructor(
    @Optional()
    @Inject('QHRM_S3_CONFIG')
    config?: {
      endpoint?: string;
      region?: string;
      accessKeyId?: string;
      secretAccessKey?: string;
      bucket?: string;
    },
  ) {
    this.bucket = config?.bucket ?? process.env.S3_BUCKET ?? 'qhrm-vault';
    this.client = new S3Client({
      endpoint:
        config?.endpoint ?? requireEnvInProduction('S3_ENDPOINT', 'http://127.0.0.1:9009'),
      region: config?.region ?? process.env.S3_REGION ?? 'us-east-1',
      forcePathStyle: true,
      credentials: {
        accessKeyId:
          config?.accessKeyId ?? requireEnvInProduction('S3_ACCESS_KEY', 'qhrm_s3_access'),
        secretAccessKey:
          config?.secretAccessKey ??
          requireEnvInProduction('S3_SECRET_KEY', 'qhrm_s3_secret_change_me'),
      },
      requestHandler: {
        requestTimeout: 10_000,
      } as never,
    });
  }

  async ensureBucketExists(): Promise<void> {
    if (this.bucketReady) return;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      this.bucketReady = true;
    } catch {
      try {
        await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('BucketAlreadyOwnedByYou') && !msg.includes('BucketAlreadyExists')) {
          throw err;
        }
      }
      this.bucketReady = true;
    }
  }

  buildDocumentObjectKey(enterpriseId: string, employeeId: string, documentId: string): string {
    return `enterprises/${enterpriseId}/employees/${employeeId}/${documentId}.enc`;
  }

  async putEncryptedObject(
    objectKey: string,
    ciphertext: Buffer,
    metadata: Record<string, string> = {},
  ): Promise<void> {
    await this.ensureBucketExists();
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
        Body: ciphertext,
        ContentType: 'application/octet-stream',
        Metadata: metadata,
      }),
    );
  }

  async getEncryptedObject(objectKey: string): Promise<Buffer> {
    await this.ensureBucketExists();
    const res = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
      }),
    );
    if (!res.Body) {
      throw new Error(`Object storage returned empty body for key ${objectKey}`);
    }
    const bytes = await res.Body.transformToByteArray();
    return Buffer.from(bytes);
  }

  async healthCheck(): Promise<boolean> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      this.bucketReady = true;
      return true;
    } catch {
      this.bucketReady = false;
      return false;
    }
  }
}
