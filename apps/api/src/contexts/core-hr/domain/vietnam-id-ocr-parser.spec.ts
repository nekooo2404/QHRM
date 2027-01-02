import { describe, it, expect } from 'vitest';
import {
  normalizeVietnamDateToIso,
  parseVietnamCccdMrz,
  parseVietnamCccdOcrText,
  parseVietnamCccdQrPayload,
  parseVietnamDependentDocOcrText,
  splitVietnameseFullName,
} from './vietnam-id-ocr-parser';

describe('Vietnam CCCD & Dependent Document OCR Domain Parser', () => {
  it('splits Vietnamese full names accurately into lastName and firstName', () => {
    expect(splitVietnameseFullName('Nguyễn Thị Minh Anh')).toEqual({
      fullName: 'Nguyễn Thị Minh Anh',
      lastName: 'Nguyễn Thị Minh',
      firstName: 'Anh',
    });
    expect(splitVietnameseFullName('  Trần   An  ')).toEqual({
      fullName: 'Trần An',
      lastName: 'Trần',
      firstName: 'An',
    });
  });

  it('normalizes Vietnamese dates (DDMMYYYY, DD/MM/YYYY, Vietnamese prose) and rejects invalid dates', () => {
    expect(normalizeVietnamDateToIso('15081995')).toBe('1995-08-15');
    expect(normalizeVietnamDateToIso('5/3/2021')).toBe('2021-03-05');
    expect(normalizeVietnamDateToIso('ngày 09 tháng 11 năm 2018')).toBe('2018-11-09');
    expect(normalizeVietnamDateToIso('31/02/2024')).toBeNull();
  });

  it('parses official Bộ Công An chip CCCD QR payload with 100% Vietnamese diacritics accuracy', () => {
    const qr =
      '079095001234|025123456|Nguyễn Văn An|15081995|Nam|123 Lê Lợi, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh|10052021';
    const res = parseVietnamCccdQrPayload(qr);

    expect(res).not.toBeNull();
    expect(res?.source).toBe('CCCD_QR');
    expect(res?.confidence).toBe(0.99);
    expect(res?.nationalId).toBe('079095001234');
    expect(res?.oldNationalId).toBe('025123456');
    expect(res?.lastName).toBe('Nguyễn Văn');
    expect(res?.firstName).toBe('An');
    expect(res?.dateOfBirth).toBe('1995-08-15');
    expect(res?.gender).toBe('MALE');
    expect(res?.permanentAddress).toBe('123 Lê Lợi, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh');
    expect(res?.issueDate).toBe('2021-05-10');
    expect(res?.issuePlace).toBe('Cục Cảnh sát QLHC về TTXH');
  });

  it('parses 3-line ICAO TD1 MRZ from the back side of chip CCCD', () => {
    const mrz = [
      'IDVNM0950012347079095001234<<4',
      '9508152M3508159VNM<<<<<<<<<<<6',
      'NGUYEN<<VAN<AN<<<<<<<<<<<<<<<<',
    ].join('\n');

    const res = parseVietnamCccdMrz(mrz);
    expect(res).not.toBeNull();
    expect(res?.source).toBe('CCCD_MRZ');
    expect(res?.nationalId).toBe('079095001234');
    expect(res?.dateOfBirth).toBe('1995-08-15');
    expect(res?.gender).toBe('MALE');
    expect(res?.lastName).toBe('Nguyen Van');
    expect(res?.firstName).toBe('An');
  });

  it('parses bilingual front-side CCCD OCR text when QR is unreadable', () => {
    const ocrText = `
      CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
      CĂN CƯỚC CÔNG DÂN
      Số / No.: 001198004567
      Họ và tên / Full name:
      TRẦN THỊ BÍCH NGỌC
      Ngày sinh / Date of birth: 22/11/1998
      Giới tính / Sex: Nữ
      Nơi thường trú / Place of residence:
      Số 45 Phố Huế, Phường Hàng Bài
      Quận Hoàn Kiếm, Hà Nội
      Có giá trị đến / Date of expiry: 22/11/2038
    `;

    const res = parseVietnamCccdOcrText(ocrText);
    expect(res.source).toBe('LOCAL_TESSERACT');
    expect(res.nationalId).toBe('001198004567');
    expect(res.fullName).toBe('Trần Thị Bích Ngọc');
    expect(res.lastName).toBe('Trần Thị Bích');
    expect(res.firstName).toBe('Ngọc');
    expect(res.dateOfBirth).toBe('1998-11-22');
    expect(res.gender).toBe('FEMALE');
    expect(res.permanentAddress).toContain('Số 45 Phố Huế');
    expect(res.permanentAddress).toContain('Quận Hoàn Kiếm, Hà Nội');
  });

  it('parses Vietnamese Birth Certificate (Giấy khai sinh) for dependent tax deduction', () => {
    const birthCertText = `
      CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
      GIẤY KHAI SINH
      Số: 128/2022
      Họ, chữ đệm và tên: NGUYỄN MINH KHÔI
      Ngày, tháng, năm sinh: ngày 14 tháng 06 năm 2022
      Giới tính: Nam
      Số định danh cá nhân: 079222008899
      Nơi cư trú: 123 Lê Lợi, Quận 1, TP. Hồ Chí Minh
    `;

    const res = parseVietnamDependentDocOcrText(birthCertText);
    expect(res.documentType).toBe('DEPENDENT_DOC');
    expect(res.fullName).toBe('Nguyễn Minh Khôi');
    expect(res.dateOfBirth).toBe('2022-06-14');
    expect(res.gender).toBe('MALE');
    expect(res.nationalId).toBe('079222008899');
    expect(res.birthCertificateNo).toBe('128/2022');
    expect(res.suggestedRelationship).toBe('CHILD');
  });
});
