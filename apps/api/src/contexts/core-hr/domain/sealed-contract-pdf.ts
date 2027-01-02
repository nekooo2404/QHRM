import PDFDocument from 'pdfkit';
import { resolveVietnameseFontPaths } from '../../payroll/domain/payslip-pdf-security';
import { computeDocumentSha256 } from './contract-template-engine';

export interface SealedContractPdfInput {
  documentTitle: string;
  legalEntityName: string;
  renderedBody: string;
  employeeName: string;
  employeeEmail: string;
  employeeSignedAt: string;
  employeeSignedIp: string;
  employerEmail: string;
  employerSignedAt: string;
  employerSignedIp: string;
  envelopeId: string;
}

/**
 * Renders a formal Vietnamese Unicode PDF for a signed contract/decision with an embedded
 * tamper-evident OTP e-Sign Verification Certificate & SHA-256 content hash.
 */
export async function generateSealedContractPdf(
  input: SealedContractPdfInput,
): Promise<{ pdfBuffer: Buffer; sha256Hash: string }> {
  const fonts = resolveVietnameseFontPaths();
  const contentHash = computeDocumentSha256(
    `${input.envelopeId}|${input.renderedBody}|${input.employeeEmail}|${input.employeeSignedAt}|${input.employerEmail}|${input.employerSignedAt}`,
  );

  const pdfBuffer = await new Promise<Buffer>((resolvePdf, rejectPdf) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      info: {
        Title: input.documentTitle,
        Author: `${input.legalEntityName} — QHRM Vault e-Sign`,
        Subject: `Envelope ${input.envelopeId} · SHA-256 ${contentHash}`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolvePdf(Buffer.concat(chunks)));
    doc.on('error', rejectPdf);

    doc.registerFont('VN-Regular', fonts.regular);
    doc.registerFont('VN-Bold', fonts.bold);

    doc
      .font('VN-Bold')
      .fontSize(15)
      .fillColor('#0f172a')
      .text(input.documentTitle.toUpperCase(), { align: 'center' });
    doc.moveDown(0.5);
    doc
      .font('VN-Regular')
      .fontSize(9)
      .fillColor('#475569')
      .text(`${input.legalEntityName} · Mã hồ sơ: ${input.envelopeId}`, { align: 'center' });

    doc.moveDown(1.2);
    doc.font('VN-Regular').fontSize(10.5).fillColor('#0f172a').text(input.renderedBody, {
      lineGap: 4,
    });

    doc.moveDown(1.6);
    if (doc.y + 130 > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
    }
    const boxY = doc.y;
    doc
      .roundedRect(48, boxY, 499, 118, 8)
      .fillAndStroke('#f4f7fb', '#cbd5e1');

    doc
      .font('VN-Bold')
      .fontSize(10)
      .fillColor('#0b57d0')
      .text('CHỨNG THỰC KÝ ĐIỆN TỬ OTP — NIÊM PHONG KHO HỒ SƠ QHRM VAULT', 60, boxY + 12);

    doc
      .font('VN-Regular')
      .fontSize(8.8)
      .fillColor('#1e293b')
      .text(
        `• Người lao động: ${input.employeeName} (${input.employeeEmail}) — Ký OTP lúc ${input.employeeSignedAt} (IP: ${input.employeeSignedIp})`,
        60,
        boxY + 32,
        { width: 475 },
      )
      .text(
        `• Đại diện doanh nghiệp: ${input.employerEmail} — Ký OTP lúc ${input.employerSignedAt} (IP: ${input.employerSignedIp})`,
        60,
        boxY + 54,
        { width: 475 },
      )
      .text(`• Mã băm toàn vẹn (SHA-256): ${contentHash}`, 60, boxY + 78, { width: 475 })
      .text(
        '• Trạng thái lưu trữ: Mã hóa AES-256-GCM (HashiCorp Vault KMS + RustFS S3).',
        60,
        boxY + 96,
        { width: 475 },
      );

    doc.end();
  });

  return { pdfBuffer, sha256Hash: computeDocumentSha256(pdfBuffer) };
}
