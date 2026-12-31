import { describe, it, expect } from 'vitest';
import { DocumentPageRendererService } from './document-page-renderer.service';

describe('Copy-Protected Server-Side Document Page Renderer (PNG + Watermark)', () => {
  it('renders a real rasterized PNG page image with embedded Vietnamese font & watermark', async () => {
    const renderer = new DocumentPageRendererService();
    const content = Buffer.from(
      'HỢP ĐỒNG LAO ĐỘNG ĐIỆN TỬ\nSố: HĐLĐ-QTS-005\nHọ tên: Phạm Khánh Linh\nChức danh: Senior Backend Engineer\nLương cơ bản: 38.000.000 VND',
      'utf8',
    );

    const rendered = await renderer.renderProtectedPage({
      plainBuffer: content,
      fileName: 'HDLD_QTS-005.pdf',
      mimeType: 'application/pdf',
      pageNumber: 1,
      watermarkText: 'linh.pham@qtstech.vn · 2026-12-31 14:00 · 10.0.0.5 · CONFIDENTIAL',
    });

    expect(rendered.pageNumber).toBe(1);
    expect(rendered.totalPages).toBe(1);
    // PNG magic signature: 89 50 4E 47 0D 0A 1A 0A
    expect(rendered.pngBuffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    expect(rendered.pngBuffer.length).toBeGreaterThan(5_000);
  });
});
