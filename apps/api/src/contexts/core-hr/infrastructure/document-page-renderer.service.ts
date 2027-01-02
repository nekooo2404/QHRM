import { Injectable } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import mammoth from 'mammoth';
import { Resvg } from '@resvg/resvg-js';
import { resolveVietnameseFontPaths } from '../../payroll/domain/payslip-pdf-security';

const execFileAsync = promisify(execFile);

export interface RenderedPageResult {
  pageNumber: number;
  totalPages: number;
  pngBuffer: Buffer;
  rendererMode: 'libreoffice-pdftoppm' | 'node-rasterizer';
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapLines(rawText: string, maxCharsPerLine = 78): string[] {
  const output: string[] = [];
  for (const rawLine of rawText.replace(/\r\n/g, '\n').split('\n')) {
    if (rawLine.trim().length === 0) {
      output.push('');
      continue;
    }
    const words = rawLine.split(/\s+/);
    let current = '';
    for (const word of words) {
      if ((current + ' ' + word).trim().length > maxCharsPerLine) {
        if (current) output.push(current);
        current = word;
      } else {
        current = current ? `${current} ${word}` : word;
      }
    }
    if (current) output.push(current);
  }
  return output;
}

/**
 * True Copy-Protected Document Viewer Renderer (.pdf, .docx, .doc -> Server-Watermarked PNG Pages).
 * - Production/Docker path: LibreOffice headless (`soffice --headless --convert-to pdf`) + `pdftoppm -png`
 *   + SVG dynamic watermark compositing via `@resvg/resvg-js`.
 * - Pure Node.js fallback (when LibreOffice/pdftoppm binaries are absent): extracts real content from
 *   `.docx` (mammoth) and `.pdf` (pdf-parse), paginates into A4 canvases, and rasterizes PNG images
 *   with baked-in dynamic diagonal watermark (actor email + timestamp + IP).
 * Zero raw document bytes or copyable DOM text ever leaves the server for non-HR viewers.
 */
@Injectable()
export class DocumentPageRendererService {
  private readonly sofficeBin = process.env.LIBREOFFICE_BIN ?? 'soffice';
  private readonly pdftoppmBin = process.env.PDFTOPPM_BIN ?? 'pdftoppm';

  private async extractReadableText(plainBuffer: Buffer, fileName: string, mimeType: string): Promise<string> {
    const lower = fileName.toLowerCase();
    try {
      if (lower.endsWith('.docx') || mimeType.includes('wordprocessingml')) {
        const res = await mammoth.extractRawText({ buffer: plainBuffer });
        if (res.value.trim().length > 0) return res.value.trim();
      }
      if (lower.endsWith('.pdf') || mimeType === 'application/pdf') {
        if (plainBuffer.subarray(0, 5).toString('ascii') === '%PDF-') {
          // Dynamic import avoids pdf-parse's debug entry side-effect
          const pdfParseModule = await import('pdf-parse/lib/pdf-parse.js' as string);
          const pdfParse = (pdfParseModule.default ?? pdfParseModule) as (
            buf: Buffer,
          ) => Promise<{ text: string }>;
          const parsed = await pdfParse(plainBuffer);
          if (parsed.text?.trim()) return parsed.text.trim();
        }
      }
    } catch {
      // Fall through to UTF-8 text extraction for seeded/plain payloads
    }

    const asText = plainBuffer.toString('utf8').replace(/[^\P{C}\n\t]/gu, ' ').trim();
    return asText.length > 0 ? asText : `[Tệp nhị phân bảo mật: ${fileName} (${plainBuffer.length} bytes)]`;
  }

  private renderWatermarkedPagePng(params: {
    fileName: string;
    pageLines: string[];
    pageNumber: number;
    totalPages: number;
    watermarkText: string;
    backgroundImageBase64?: string;
    backgroundImageMime?: string;
  }): Buffer {
    const width = 900;
    const height = 1272; // A4 proportion
    const fonts = resolveVietnameseFontPaths();

    const watermarkRows = [180, 440, 700, 960, 1180]
      .map(
        (y) =>
          `<text x="450" y="${y}" text-anchor="middle" font-family="Be Vietnam Pro, DejaVu Sans, sans-serif" font-size="22" font-weight="700" fill="#be123c" fill-opacity="0.16" transform="rotate(-24 450 ${y})">${escapeXml(params.watermarkText)}</text>`,
      )
      .join('\n');

    let bodySvg: string;
    if (params.backgroundImageBase64) {
      const dataMime = params.backgroundImageMime ?? 'image/png';
      bodySvg = `<rect x="0" y="0" width="${width}" height="${height}" fill="#f8fafc" />
        <image href="data:${dataMime};base64,${params.backgroundImageBase64}" x="24" y="24" width="${width - 48}" height="${height - 84}" preserveAspectRatio="xMidYMid meet" />
        <text x="64" y="${height - 24}" font-family="Be Vietnam Pro, DejaVu Sans, sans-serif" font-size="11.5" fill="#64748b">Tài liệu bảo mật nội bộ · Không được sao chép hoặc phát tán · ${escapeXml(params.watermarkText)}</text>`;
    } else {
      const linesSvg = params.pageLines
        .map(
          (line, idx) =>
            `<text x="64" y="${142 + idx * 24}" font-family="Be Vietnam Pro, DejaVu Sans, sans-serif" font-size="14.5" fill="#0f172a">${escapeXml(line)}</text>`,
        )
        .join('\n');

      bodySvg = `
        <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />
        <rect x="0" y="0" width="${width}" height="82" fill="#f8fafc" />
        <line x1="0" y1="82" x2="${width}" y2="82" stroke="#e2e8f0" stroke-width="1" />
        <text x="64" y="38" font-family="Be Vietnam Pro, DejaVu Sans, sans-serif" font-size="13" font-weight="700" fill="#0066cc">QHRM COPY-PROTECTED VIEWER · AES-256-GCM DECRYPTED IN MEMORY</text>
        <text x="64" y="62" font-family="Be Vietnam Pro, DejaVu Sans, sans-serif" font-size="16" font-weight="700" fill="#0f172a">${escapeXml(params.fileName)}</text>
        <text x="${width - 64}" y="62" text-anchor="end" font-family="Be Vietnam Pro, DejaVu Sans, sans-serif" font-size="13" fill="#64748b">Trang ${params.pageNumber} / ${params.totalPages}</text>
        ${linesSvg}
        <line x1="64" y1="${height - 54}" x2="${width - 64}" y2="${height - 54}" stroke="#e2e8f0" stroke-width="1" />
        <text x="64" y="${height - 28}" font-family="Be Vietnam Pro, DejaVu Sans, sans-serif" font-size="11.5" fill="#64748b">Tài liệu bảo mật nội bộ · Không được sao chép, chụp màn hình hoặc phát tán · ${escapeXml(params.watermarkText)}</text>
      `;
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      ${bodySvg}
      ${watermarkRows}
    </svg>`;

    const resvg = new Resvg(svg, {
      font: {
        fontFiles: [fonts.regular, fonts.bold],
        loadSystemFonts: false,
      },
      fitTo: { mode: 'width', value: width },
    });
    return Buffer.from(resvg.render().asPng());
  }

  private async tryLibreOfficePipeline(
    plainBuffer: Buffer,
    fileName: string,
    pageNumber: number,
    watermarkText: string,
  ): Promise<RenderedPageResult | null> {
    const workDir = await mkdtemp(join(tmpdir(), 'qhrm-doc-'));
    try {
      const lower = fileName.toLowerCase();
      const inputPath = join(workDir, lower.endsWith('.pdf') ? 'input.pdf' : lower.endsWith('.doc') ? 'input.doc' : 'input.docx');
      await writeFile(inputPath, plainBuffer);

      let pdfPath = inputPath;
      if (!lower.endsWith('.pdf')) {
        // Isolate per-job LibreOffice profile directory to prevent concurrent /tmp/.config lock collisions
        const loProfileUri = `file://${join(workDir, 'lo-profile').replace(/\\/g, '/')}`;
        await execFileAsync(
          this.sofficeBin,
          [
            `-env:UserInstallation=${loProfileUri}`,
            '--headless',
            '--nologo',
            '--nodefault',
            '--norestore',
            '--convert-to',
            'pdf',
            '--outdir',
            workDir,
            inputPath,
          ],
          { timeout: 20_000 },
        );
        pdfPath = join(workDir, 'input.pdf');
      }

      const outPrefix = join(workDir, 'page');
      await execFileAsync(this.pdftoppmBin, ['-png', '-r', '150', pdfPath, outPrefix], {
        timeout: 20_000,
      });

      const files = (await readdir(workDir))
        .filter((f) => f.startsWith('page-') && f.endsWith('.png'))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      if (files.length === 0) return null;

      const clampedPage = Math.max(1, Math.min(files.length, pageNumber));
      const rawPng = await readFile(join(workDir, files[clampedPage - 1]));
      const watermarked = this.renderWatermarkedPagePng({
        fileName,
        pageLines: [],
        pageNumber: clampedPage,
        totalPages: files.length,
        watermarkText,
        backgroundImageBase64: rawPng.toString('base64'),
      });

      return {
        pageNumber: clampedPage,
        totalPages: files.length,
        pngBuffer: watermarked,
        rendererMode: 'libreoffice-pdftoppm',
      };
    } catch {
      return null;
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async inspectDocumentPages(params: {
    plainBuffer: Buffer;
    fileName: string;
    mimeType: string;
  }): Promise<{ totalPages: number; rendererMode: 'libreoffice-pdftoppm' | 'node-rasterizer' }> {
    if (params.mimeType.startsWith('image/')) {
      return { totalPages: 1, rendererMode: 'node-rasterizer' };
    }
    const text = await this.extractReadableText(params.plainBuffer, params.fileName, params.mimeType);
    const lines = wrapLines(text);
    const linesPerPage = 42;
    return {
      totalPages: Math.max(1, Math.ceil(lines.length / linesPerPage)),
      rendererMode: 'node-rasterizer',
    };
  }

  async renderProtectedPage(params: {
    plainBuffer: Buffer;
    fileName: string;
    mimeType: string;
    pageNumber: number;
    watermarkText: string;
  }): Promise<RenderedPageResult> {
    // 0. Direct watermarked rasterization for scanned ID / dependent image documents (.jpg, .png, .webp)
    if (params.mimeType.startsWith('image/')) {
      let imageBase64 = params.plainBuffer.toString('base64');
      let imageMime = params.mimeType;
      // Resvg supports PNG & JPEG natively; convert WebP to PNG via sharp if needed
      if (params.mimeType === 'image/webp') {
        try {
          const sharpMod = await import('sharp');
          const sharpFn = sharpMod.default ?? sharpMod;
          const pngBuf = await sharpFn(params.plainBuffer).rotate().png().toBuffer();
          imageBase64 = pngBuf.toString('base64');
          imageMime = 'image/png';
        } catch {
          // Fallback to original buffer
        }
      }
      const pngBuffer = this.renderWatermarkedPagePng({
        fileName: params.fileName,
        pageLines: [],
        pageNumber: 1,
        totalPages: 1,
        watermarkText: params.watermarkText,
        backgroundImageBase64: imageBase64,
        backgroundImageMime: imageMime,
      });
      return {
        pageNumber: 1,
        totalPages: 1,
        pngBuffer,
        rendererMode: 'node-rasterizer',
      };
    }

    // 1. Try native LibreOffice + pdftoppm pipeline first (full-fidelity production Docker path)
    const isRealBinary =
      params.plainBuffer.subarray(0, 5).toString('ascii') === '%PDF-' ||
      (params.plainBuffer[0] === 0x50 && params.plainBuffer[1] === 0x4b);

    if (isRealBinary) {
      const nativeResult = await this.tryLibreOfficePipeline(
        params.plainBuffer,
        params.fileName,
        params.pageNumber,
        params.watermarkText,
      );
      if (nativeResult) return nativeResult;
    }

    // 2. Pure Node.js rasterizer fallback (real PNG with embedded Unicode font + dynamic watermark)
    const text = await this.extractReadableText(params.plainBuffer, params.fileName, params.mimeType);
    const lines = wrapLines(text);
    const linesPerPage = 42;
    const totalPages = Math.max(1, Math.ceil(lines.length / linesPerPage));
    const clampedPage = Math.max(1, Math.min(totalPages, params.pageNumber));
    const pageLines = lines.slice((clampedPage - 1) * linesPerPage, clampedPage * linesPerPage);

    const pngBuffer = this.renderWatermarkedPagePng({
      fileName: params.fileName,
      pageLines,
      pageNumber: clampedPage,
      totalPages,
      watermarkText: params.watermarkText,
    });

    return {
      pageNumber: clampedPage,
      totalPages,
      pngBuffer,
      rendererMode: 'node-rasterizer',
    };
  }
}
