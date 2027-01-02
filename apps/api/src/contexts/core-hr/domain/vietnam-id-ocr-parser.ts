import type {
  DependentRelationship,
  EmployeeGender,
  OcrDocumentType,
  OcrExtractionSource,
} from '@qhrm/shared';

export interface ExtractedIdentityFields {
  documentType: OcrDocumentType;
  source: OcrExtractionSource;
  confidence: number; // 0..1
  nationalId: string | null;
  oldNationalId: string | null;
  fullName: string | null;
  lastName: string | null;
  firstName: string | null;
  dateOfBirth: string | null; // YYYY-MM-DD
  gender: EmployeeGender | null;
  permanentAddress: string | null;
  issueDate: string | null; // YYYY-MM-DD
  issuePlace: string | null;
  birthCertificateNo: string | null;
  suggestedRelationship: DependentRelationship | null;
  warnings: string[];
}

/**
 * Splits a Vietnamese full name into lastName (Họ + tên đệm) and firstName (Tên).
 * Example: "Nguyễn Thị Minh Anh" -> { lastName: "Nguyễn Thị Minh", firstName: "Anh" }
 */
export function splitVietnameseFullName(fullName: string): {
  fullName: string;
  lastName: string;
  firstName: string;
} {
  const cleaned = fullName.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return { fullName: '', lastName: '', firstName: '' };
  }
  const tokens = cleaned.split(' ');
  if (tokens.length === 1) {
    return { fullName: cleaned, lastName: cleaned, firstName: cleaned };
  }
  const firstName = tokens[tokens.length - 1];
  const lastName = tokens.slice(0, -1).join(' ');
  return { fullName: cleaned, lastName, firstName };
}

/**
 * Normalizes Vietnamese dates from DDMMYYYY, DD/MM/YYYY, DD-MM-YYYY, or
 * "ngày DD tháng MM năm YYYY" into strict ISO YYYY-MM-DD with calendar validation.
 */
export function normalizeVietnamDateToIso(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let day = 0;
  let month = 0;
  let year = 0;

  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const compactMatch = trimmed.match(/^(\d{2})(\d{2})(\d{4})$/);
    const slashMatch = trimmed.match(/(\d{1,2})\s*[\/.\-]\s*(\d{1,2})\s*[\/.\-]\s*(\d{4})/);
    const vnWordsMatch = trimmed.match(/ng[àa]y\s*(\d{1,2})\s*th[áa]ng\s*(\d{1,2})\s*n[ăa]m\s*(\d{4})/i);

    if (compactMatch) {
      day = Number(compactMatch[1]);
      month = Number(compactMatch[2]);
      year = Number(compactMatch[3]);
    } else if (slashMatch) {
      day = Number(slashMatch[1]);
      month = Number(slashMatch[2]);
      year = Number(slashMatch[3]);
    } else if (vnWordsMatch) {
      day = Number(vnWordsMatch[1]);
      month = Number(vnWordsMatch[2]);
      year = Number(vnWordsMatch[3]);
    } else {
      return null;
    }
  }

  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function normalizeVietnamGender(raw: string | null | undefined): EmployeeGender | null {
  if (!raw) return null;
  const norm = raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
  if (norm === 'nam' || norm === 'male' || norm === 'm') return 'MALE';
  if (norm === 'nu' || norm === 'female' || norm === 'f') return 'FEMALE';
  if (norm === 'khac' || norm === 'other') return 'OTHER';
  return null;
}

/**
 * Official Vietnamese Chip CCCD QR Code Parser (Bộ Công An specification).
 * Standard 7-field pipe-delimited string:
 *   0: 12-digit CCCD number
 *   1: 9-digit old CMND number (may be empty)
 *   2: Full name (UTF-8 Vietnamese with diacritics)
 *   3: Date of birth (DDMMYYYY)
 *   4: Gender ("Nam" / "Nữ")
 *   5: Permanent residence address
 *   6: Issue date (DDMMYYYY)
 */
export function parseVietnamCccdQrPayload(
  rawQr: string,
  documentType: OcrDocumentType = 'CCCD',
): ExtractedIdentityFields | null {
  if (!rawQr) return null;
  const parts = rawQr.trim().split('|');
  if (parts.length < 6) return null;

  const cccdRaw = (parts[0] ?? '').replace(/\D/g, '');
  if (!/^\d{12}$/.test(cccdRaw)) return null;

  const oldCmnd = (parts[1] ?? '').replace(/\D/g, '') || null;
  const nameParts = splitVietnameseFullName(parts[2] ?? '');
  const dateOfBirth = normalizeVietnamDateToIso(parts[3]);
  const gender = normalizeVietnamGender(parts[4]);
  const permanentAddress = (parts[5] ?? '').replace(/\s+/g, ' ').trim() || null;
  const issueDate = normalizeVietnamDateToIso(parts[6]);

  const warnings: string[] = [];
  if (!nameParts.fullName) warnings.push('Không đọc được họ tên từ mã QR.');
  if (!dateOfBirth) warnings.push('Không đọc được ngày sinh chuẩn từ mã QR.');

  return {
    documentType,
    source: 'CCCD_QR',
    confidence: 0.99,
    nationalId: cccdRaw,
    oldNationalId: oldCmnd,
    fullName: nameParts.fullName || null,
    lastName: nameParts.lastName || null,
    firstName: nameParts.firstName || null,
    dateOfBirth,
    gender,
    permanentAddress,
    issueDate,
    issuePlace: 'Cục Cảnh sát QLHC về TTXH',
    birthCertificateNo: null,
    suggestedRelationship: documentType === 'DEPENDENT_DOC' ? 'CHILD' : null,
    warnings,
  };
}

/**
 * ICAO TD1 3-line MRZ Parser (back side of Vietnamese chip CCCD).
 * Line 1: IDVNM<9-digit-tail><check><12-digit-cccd><<
 * Line 2: <YYMMDD-dob><check><M/F><YYMMDD-exp><check>VNM<<<<<<<<<<<check>
 * Line 3: SURNAME<<GIVEN<NAMES<<<<<<<<<<
 */
export function parseVietnamCccdMrz(
  rawText: string,
  documentType: OcrDocumentType = 'CCCD',
): ExtractedIdentityFields | null {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+/g, '').toUpperCase())
    .filter((l) => l.length >= 24 && l.includes('<'));

  const idIdx = lines.findIndex((l) => l.startsWith('IDVNM'));
  if (idIdx < 0 || idIdx + 2 >= lines.length) return null;

  const l1 = lines[idIdx];
  const l2 = lines[idIdx + 1];
  const l3 = lines[idIdx + 2];

  // Extract 12-digit CCCD from ICAO TD1 line 1 (chars 0..4="IDVNM", 5..13=9-digit tail, 14=check digit, 15..26=12-digit CCCD)
  const cccdMatch = l1.slice(15).match(/(\d{12})/) ?? l1.match(/(0\d{11})/);
  const nationalId = cccdMatch?.[1] ?? null;

  // Line 2: YYMMDD (0..6), check (6), sex (7)
  let dateOfBirth: string | null = null;
  let gender: EmployeeGender | null = null;
  const l2Match = l2.match(/^(\d{2})(\d{2})(\d{2})\d([MF<])/);
  if (l2Match) {
    const yy = Number(l2Match[1]);
    const currentTwoDigitYear = new Date().getUTCFullYear() % 100;
    const fullYear = yy > currentTwoDigitYear ? 1900 + yy : 2000 + yy;
    dateOfBirth = normalizeVietnamDateToIso(`${l2Match[3]}/${l2Match[2]}/${fullYear}`);
    gender = l2Match[4] === 'M' ? 'MALE' : l2Match[4] === 'F' ? 'FEMALE' : null;
  }

  // Line 3: NGUYEN<<VAN<AN<<<<<
  const cleanName = l3
    .replace(/<+/g, ' ')
    .replace(/[^A-Z\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const titleName = cleanName
    ? cleanName
        .split(' ')
        .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
        .join(' ')
    : '';
  const nameParts = splitVietnameseFullName(titleName);

  if (!nationalId && !nameParts.fullName) return null;

  return {
    documentType,
    source: 'CCCD_MRZ',
    confidence: 0.92,
    nationalId,
    oldNationalId: null,
    fullName: nameParts.fullName || null,
    lastName: nameParts.lastName || null,
    firstName: nameParts.firstName || null,
    dateOfBirth,
    gender,
    permanentAddress: null,
    issueDate: null,
    issuePlace: 'Cục Cảnh sát QLHC về TTXH',
    birthCertificateNo: null,
    suggestedRelationship: documentType === 'DEPENDENT_DOC' ? 'CHILD' : null,
    warnings: ['Đã nhận diện từ mặt sau (MRZ không dấu) — vui lòng bổ sung dấu tiếng Việt và địa chỉ thường trú.'],
  };
}

function toTitleCaseVietnamese(input: string): string {
  return input
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((word) => {
      if (!word) return '';
      const lower = word.toLocaleLowerCase('vi-VN');
      return lower.charAt(0).toLocaleUpperCase('vi-VN') + lower.slice(1);
    })
    .join(' ');
}

/**
 * Structured OCR text parser for Vietnamese CCCD front/back (Tesseract vie+eng output).
 */
export function parseVietnamCccdOcrText(
  rawText: string,
  documentType: OcrDocumentType = 'CCCD',
): ExtractedIdentityFields {
  // Check if MRZ block is present first (back side of chip CCCD)
  const mrzParsed = parseVietnamCccdMrz(rawText, documentType);

  const normalized = rawText.replace(/\r\n/g, '\n');
  const lines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  // 1. 12-digit CCCD (or 9-digit CMND)
  const cccdLabelMatch = normalized.match(/(?:S[ốo]\s*\/?\s*No\.?|CCCD|CMND)\s*[:.]?\s*(\d{9,12})/i);
  const standalone12 = normalized.match(/\b(0\d{11})\b/);
  const nationalId = cccdLabelMatch?.[1] ?? standalone12?.[1] ?? mrzParsed?.nationalId ?? null;

  // 2. Full name ("Họ và tên / Full name:" on same line or next line)
  let rawFullName: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const inlineMatch = line.match(/(?:H[ọo]\s*v[àa]\s*t[êe]n(?:\s*\/?\s*Full\s*name)?)\s*[:.]\s*(.+)$/i);
    if (inlineMatch && inlineMatch[1].trim().length >= 3) {
      rawFullName = inlineMatch[1].trim();
      break;
    }
    if (/H[ọo]\s*v[àa]\s*t[êe]n|Full\s*name/i.test(line) && lines[i + 1]) {
      const candidate = lines[i + 1].replace(/^[:.\-\s]+/, '').trim();
      if (candidate.length >= 3 && !/\d{4}/.test(candidate)) {
        rawFullName = candidate;
        break;
      }
    }
  }
  const formattedName = rawFullName
    ? rawFullName === rawFullName.toUpperCase()
      ? toTitleCaseVietnamese(rawFullName)
      : rawFullName.replace(/\s+/g, ' ').trim()
    : mrzParsed?.fullName ?? null;
  const nameParts = splitVietnameseFullName(formattedName ?? '');

  // 3. Date of birth
  const dobMatch = normalized.match(
    /(?:Ng[àa]y\s*sinh(?:\s*\/?\s*Date\s*of\s*birth)?)\s*[:.]?\s*(\d{1,2}\s*[\/.\-]\s*\d{1,2}\s*[\/.\-]\s*\d{4})/i,
  );
  const dateOfBirth = normalizeVietnamDateToIso(dobMatch?.[1]) ?? mrzParsed?.dateOfBirth ?? null;

  // 4. Gender
  const sexMatch = normalized.match(/(?:Gi[ớo]i\s*t[íi]nh(?:\s*\/?\s*Sex)?)\s*[:.]?\s*(Nam|N[ữũu]|Male|Female)/i);
  const gender = normalizeVietnamGender(sexMatch?.[1]) ?? mrzParsed?.gender ?? null;

  // 5. Permanent residence address (may wrap across 2 lines)
  let permanentAddress: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const addrMatch = line.match(
      /(?:N[ơo]i\s*th[ườưo]+[n]?g\s*tr[úu](?:\s*\/?\s*Place\s*of\s*residence)?)\s*[:.]?\s*(.*)$/i,
    );
    if (addrMatch) {
      const chunks: string[] = [];
      if (addrMatch[1].trim().length >= 3) chunks.push(addrMatch[1].trim());
      if (lines[i + 1] && !/(?:C[óo]\s*gi[áa]\s*tr[ịi]|Date\s*of\s*expiry|IDVNM)/i.test(lines[i + 1])) {
        chunks.push(lines[i + 1].trim());
      }
      if (
        chunks.length < 2 &&
        lines[i + 2] &&
        !/(?:C[óo]\s*gi[áa]\s*tr[ịi]|Date\s*of\s*expiry|IDVNM)/i.test(lines[i + 2])
      ) {
        chunks.push(lines[i + 2].trim());
      }
      if (chunks.length > 0) {
        permanentAddress = chunks.join(', ').replace(/,\s*,/g, ',').replace(/\s+/g, ' ').trim();
        break;
      }
    }
  }

  // 6. Issue date (back side)
  const issueDateMatch = normalized.match(
    /(?:Ng[àa]y\s*c[ấa]p|Date\s*of\s*issue|Ng[àa]y\s*\d{1,2}\s*th[áa]ng\s*\d{1,2}\s*n[ăa]m\s*\d{4})\s*[:.]?\s*(\d{1,2}\s*[\/.\-]\s*\d{1,2}\s*[\/.\-]\s*\d{4})?/i,
  );
  const issueDate =
    normalizeVietnamDateToIso(issueDateMatch?.[1] ?? issueDateMatch?.[0]) ?? null;

  const foundCount = [nationalId, nameParts.fullName, dateOfBirth, gender, permanentAddress].filter(Boolean).length;
  const confidence = mrzParsed && foundCount <= 3
    ? mrzParsed.confidence
    : Number(Math.min(0.95, 0.35 + foundCount * 0.12).toFixed(2));

  const warnings: string[] = [];
  if (!nationalId) warnings.push('Chưa nhận diện được số CCCD (9–12 chữ số) — vui lòng nhập thủ công.');
  if (!nameParts.fullName) warnings.push('Chưa nhận diện được Họ và tên — vui lòng kiểm tra lại.');
  if (!dateOfBirth) warnings.push('Chưa nhận diện được Ngày sinh.');
  if (!permanentAddress) warnings.push('Chưa nhận diện được Địa chỉ thường trú.');

  return {
    documentType,
    source: mrzParsed && foundCount <= 3 ? 'CCCD_MRZ' : foundCount > 0 ? 'LOCAL_TESSERACT' : 'MANUAL_FALLBACK',
    confidence: foundCount === 0 ? 0 : confidence,
    nationalId,
    oldNationalId: null,
    fullName: nameParts.fullName || null,
    lastName: nameParts.lastName || null,
    firstName: nameParts.firstName || null,
    dateOfBirth,
    gender,
    permanentAddress,
    issueDate,
    issuePlace: nationalId?.length === 12 ? 'Cục Cảnh sát QLHC về TTXH' : null,
    birthCertificateNo: null,
    suggestedRelationship: documentType === 'DEPENDENT_DOC' ? 'CHILD' : null,
    warnings,
  };
}

/**
 * Structured OCR text parser for Vietnamese Birth Certificate (Giấy khai sinh / Trích lục khai sinh)
 * and Dependent Identity Documents.
 */
export function parseVietnamDependentDocOcrText(rawText: string): ExtractedIdentityFields {
  const normalized = rawText.replace(/\r\n/g, '\n');

  // If the scanned dependent doc is actually a CCCD, delegate to CCCD parser with DEPENDENT_DOC tag
  if (/C[ĂA]N\s*C[ƯỚƯO]+C\s*C[ÔO]NG\s*D[ÂA]N|CITIZEN\s*IDENTITY\s*CARD|IDVNM/i.test(normalized)) {
    return parseVietnamCccdOcrText(rawText, 'DEPENDENT_DOC');
  }

  // Birth certificate number ("Số: 123/2022" or "Số đăng ký: ...")
  const certNoMatch = normalized.match(/(?:S[ốo]\s*(?:đ[ăa]ng\s*k[ýy]|quy[ểe]n)?|Gi[ấa]y\s*khai\s*sinh\s*s[ốo])\s*[:.]\s*([A-Za-z0-9\/\-.]{2,32})/i);
  const birthCertificateNo = certNoMatch?.[1]?.trim() ?? null;

  // Personal ID number (Số định danh cá nhân: 12 digits)
  const personalIdMatch = normalized.match(/(?:S[ốo]\s*đ[ịi]nh\s*danh\s*c[áa]\s*nh[âa]n|CCCD)\s*[:.]?\s*(\d{9,12})/i);
  const nationalId = personalIdMatch?.[1] ?? null;

  // Full name ("Họ, chữ đệm và tên:")
  const nameMatch = normalized.match(
    /(?:H[ọo]\s*,?\s*ch[ữũu]\s*đ[ệe]m\s*v[àa]\s*t[êe]n|H[ọo]\s*v[àa]\s*t[êe]n)\s*[:.]\s*([^\n]{3,80})/i,
  );
  const rawName = nameMatch?.[1]?.trim() ?? null;
  const formattedName = rawName
    ? rawName === rawName.toUpperCase()
      ? toTitleCaseVietnamese(rawName)
      : rawName.replace(/\s+/g, ' ').trim()
    : null;
  const nameParts = splitVietnameseFullName(formattedName ?? '');

  // Date of birth ("Ngày, tháng, năm sinh: 15/05/2021" or "ngày 15 tháng 05 năm 2021")
  const dobMatch = normalized.match(
    /(?:Ng[àa]y\s*,?\s*th[áa]ng\s*,?\s*n[ăa]m\s*sinh|Ng[àa]y\s*sinh)\s*[:.]?\s*((?:\d{1,2}\s*[\/.\-]\s*\d{1,2}\s*[\/.\-]\s*\d{4})|(?:ng[àa]y\s*\d{1,2}\s*th[áa]ng\s*\d{1,2}\s*n[ăa]m\s*\d{4}))/i,
  );
  const dateOfBirth = normalizeVietnamDateToIso(dobMatch?.[1]) ?? null;

  // Gender
  const sexMatch = normalized.match(/Gi[ớo]i\s*t[íi]nh\s*[:.]?\s*(Nam|N[ữũu])/i);
  const gender = normalizeVietnamGender(sexMatch?.[1]);

  // Residence / birthplace
  const addrMatch = normalized.match(/(?:N[ơo]i\s*c[ưư]?\s*tr[úu]|N[ơo]i\s*sinh|Qu[êe]\s*qu[áa]n)\s*[:.]\s*([^\n]{5,200})/i);
  const permanentAddress = addrMatch?.[1]?.trim() ?? null;

  const foundCount = [nameParts.fullName, dateOfBirth, gender, nationalId || birthCertificateNo].filter(Boolean).length;
  const warnings: string[] = [];
  if (!nameParts.fullName) warnings.push('Chưa đọc được Họ tên người phụ thuộc — vui lòng nhập kiểm tra.');
  if (!dateOfBirth) warnings.push('Chưa đọc được Ngày sinh người phụ thuộc.');

  return {
    documentType: 'DEPENDENT_DOC',
    source: foundCount > 0 ? 'LOCAL_TESSERACT' : 'MANUAL_FALLBACK',
    confidence: foundCount === 0 ? 0 : Number(Math.min(0.92, 0.35 + foundCount * 0.14).toFixed(2)),
    nationalId,
    oldNationalId: null,
    fullName: nameParts.fullName || null,
    lastName: nameParts.lastName || null,
    firstName: nameParts.firstName || null,
    dateOfBirth,
    gender,
    permanentAddress,
    issueDate: null,
    issuePlace: null,
    birthCertificateNo,
    suggestedRelationship: 'CHILD',
    warnings,
  };
}
