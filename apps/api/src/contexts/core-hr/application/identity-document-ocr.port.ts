import type { OcrDocumentType } from '@qhrm/shared';
import type { ExtractedIdentityFields } from '../domain/vietnam-id-ocr-parser';

export const IDENTITY_DOCUMENT_OCR_PORT = Symbol('IDENTITY_DOCUMENT_OCR_PORT');

export interface IdentityDocumentScanInput {
  imageBuffer: Buffer;
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  documentType: OcrDocumentType;
}

export interface IdentityDocumentOcrPort {
  scanIdentityDocument(input: IdentityDocumentScanInput): Promise<ExtractedIdentityFields>;
}
