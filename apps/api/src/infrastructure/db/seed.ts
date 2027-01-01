import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import type { ContractType, SystemRole } from '@qhrm/shared';
import { runMigrations } from './migrate';

const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}
import {
  DEFAULT_VN_2025_POLICY,
  calculateGrossToNetPayslip,
} from '../../contexts/payroll/domain/vn-payroll-calculator';
import { encryptWithKey } from '../../contexts/core-hr/domain/document-vault';
import { ObjectStorageService } from '../storage/object-storage.service';
import { VaultKmsService } from '../storage/vault-kms.service';

export async function seedDatabase(adminConnectionString?: string): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('FATAL: db:seed (development fixture data) is strictly forbidden in NODE_ENV=production.');
  }

  const adminUrl =
    adminConnectionString ??
    process.env.DATABASE_ADMIN_URL ??
    'postgres://qhrm_admin:qhrm_admin_password@localhost:5439/qhrm';

  await runMigrations(adminUrl);
  const pool = new Pool({ connectionString: adminUrl });
  const objectStorage = new ObjectStorageService();
  const vaultKms = new VaultKmsService();
  await objectStorage.ensureBucketExists();

  const entQts = '11111111-1111-4111-8111-111111111111';
  const entSgc = '22222222-2222-4222-8222-222222222222';

  const leTech = '11111111-aaaa-4111-8111-111111111101';
  const leRetail = '11111111-bbbb-4111-8111-111111111102';
  const leSgc = '22222222-aaaa-4222-8222-222222222201';

  const dBoard = 'd1000000-0000-4000-8000-000000000001';
  const dEng = 'd1000000-0000-4000-8000-000000000002';
  const dHr = 'd1000000-0000-4000-8000-000000000003';
  const dFin = 'd1000000-0000-4000-8000-000000000004';
  const dRetailOps = 'd1000000-0000-4000-8000-000000000005';
  const dRetailSales = 'd1000000-0000-4000-8000-000000000006';
  const dSgcOps = 'd2000000-0000-4000-8000-000000000001';

  const polQts = 'c1000000-0000-4000-8000-000000000001';
  const polSgc = 'c2000000-0000-4000-8000-000000000001';
  const runQtsTech = 'f1000000-0000-4000-8000-000000000001';

  try {
    // 1. Enterprises
    await pool.query(
      `INSERT INTO enterprises (id, slug, name, tax_code, governance_mode, subscription_state, seat_limit, expires_at, grace_ends_at, allowed_modules, allowed_email_domains)
       VALUES
         ($1, 'qts-group', 'Tập đoàn QTS Group', '0316889900', 'MULTI_APP_DELEGATED', 'ACTIVE', 250, '2027-12-31T23:59:59Z', '2028-01-07T23:59:59Z', '["CORE_HR","ATTENDANCE_LEAVE","PAYROLL","MULTI_ENTITY"]'::jsonb, '["qtsgroup.vn","qtstech.vn","qtsretail.vn"]'::jsonb),
         ($2, 'saigon-coffee', 'Công ty TNHH Saigon Coffee Roasters', '0319442211', 'SINGLE_APP_OWNER', 'ACTIVE', 30, '2027-06-30T23:59:59Z', '2027-07-07T23:59:59Z', '["CORE_HR","ATTENDANCE_LEAVE"]'::jsonb, '["saigoncoffee.vn"]'::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [entQts, entSgc],
    );

    // 2. Legal Entities
    await pool.query(
      `INSERT INTO legal_entities (id, enterprise_id, code, name, tax_code, address, region_code, is_default)
       VALUES
         ($1, $4, 'QTS-TECH', 'Công ty CP Công nghệ QTS (QTS Tech)', '0316889901', 'Tầng 12, Saigon Centre, Quận 1, TP.HCM', 'I', true),
         ($2, $4, 'QTS-RETAIL', 'Công ty TNHH Bán lẻ QTS (QTS Retail)', '0316889902', '72 Lê Thánh Tôn, Quận 1, TP.HCM', 'I', false),
         ($3, $5, 'SGC-HQ', 'Saigon Coffee Roasters — Trụ sở chính', '0319442211', '24 Thảo Điền, TP. Thủ Đức, TP.HCM', 'I', true)
       ON CONFLICT (id) DO NOTHING`,
      [leTech, leRetail, leSgc, entQts, entSgc],
    );

    // 3. Departments
    await pool.query(
      `INSERT INTO departments (id, enterprise_id, legal_entity_id, parent_id, code, name)
       VALUES
         ($1, $8, $10, NULL, 'BOD', 'Ban Tổng Giám đốc'),
         ($2, $8, $10, $1, 'ENG', 'Khối Kỹ thuật Phần mềm'),
         ($3, $8, $10, $1, 'HR', 'Phòng Nhân sự & Văn hóa'),
         ($4, $8, $10, $1, 'FIN', 'Phòng Tài chính & Tiền lương'),
         ($5, $8, $11, NULL, 'OPS', 'Vận hành Chuỗi Cửa hàng'),
         ($6, $8, $11, $5, 'SALES', 'Kinh doanh & Chăm sóc KH'),
         ($7, $9, $12, NULL, 'ROAST', 'Vận hành & Rang xay')
       ON CONFLICT (id) DO NOTHING`,
      [dBoard, dEng, dHr, dFin, dRetailOps, dRetailSales, dSgcOps, entQts, entSgc, leTech, leRetail, leSgc],
    );

    // 3b. Work Shifts per Legal Entity (Real shifts read by AttendanceLeaveUseCases)
    for (const [entId, leId] of [
      [entQts, leTech],
      [entQts, leRetail],
      [entSgc, leSgc],
    ] as const) {
      await pool.query(
        `INSERT INTO work_shifts (enterprise_id, legal_entity_id, code, name, start_time, end_time, break_minutes, grace_minutes, standard_hours, is_night_shift, is_rotating)
         VALUES
           ($1, $2, 'HC-0800', 'Ca Hành chính (08:00 - 17:00)', '08:00', '17:00', 60, 15, 8.00, false, false),
           ($1, $2, 'CA-DEM', 'Ca Đêm (22:00 - 06:00)', '22:00', '06:00', 30, 10, 7.50, true, true)
         ON CONFLICT (enterprise_id, legal_entity_id, code) DO NOTHING`,
        [entId, leId],
      );
    }

    // 4. Statutory Policies & Default CCCD Password Policies
    for (const [polId, entId] of [
      [polQts, entQts],
      [polSgc, entSgc],
    ] as const) {
      await pool.query(
        `INSERT INTO statutory_policies (
           id, enterprise_id, effective_from, base_salary_cap_vnd, regional_min_wage_vnd,
           personal_deduction_vnd, dependent_deduction_vnd,
           employee_bhxh_rate, employee_bhyt_rate, employee_bhtn_rate,
           employer_bhxh_rate, employer_bhyt_rate, employer_bhtn_rate, employer_kpcd_rate,
           tax_brackets_json
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb)
         ON CONFLICT (enterprise_id, effective_from) DO NOTHING`,
        [
          polId,
          entId,
          DEFAULT_VN_2025_POLICY.effectiveFrom,
          DEFAULT_VN_2025_POLICY.baseSalaryCapVnd,
          DEFAULT_VN_2025_POLICY.regionalMinWageVnd,
          DEFAULT_VN_2025_POLICY.personalDeductionVnd,
          DEFAULT_VN_2025_POLICY.dependentDeductionVnd,
          DEFAULT_VN_2025_POLICY.employeeBhxhRate,
          DEFAULT_VN_2025_POLICY.employeeBhytRate,
          DEFAULT_VN_2025_POLICY.employeeBhtnRate,
          DEFAULT_VN_2025_POLICY.employerBhxhRate,
          DEFAULT_VN_2025_POLICY.employerBhytRate,
          DEFAULT_VN_2025_POLICY.employerBhtnRate,
          DEFAULT_VN_2025_POLICY.employerKpcdRate,
          JSON.stringify(DEFAULT_VN_2025_POLICY.taxBrackets),
        ],
      );

      await pool.query(
        `INSERT INTO payslip_password_policies (enterprise_id, rule)
         VALUES ($1, 'CCCD')
         ON CONFLICT (enterprise_id) DO NOTHING`,
        [entId],
      );
    }

    // 5. Employees, Contracts, Encrypted HR Docs, Attendance, Confirmations, Leave Balances
    const seedEmployees: Array<{
      id: string;
      enterpriseId: string;
      legalEntityId: string;
      departmentId: string;
      employeeCode: string;
      email: string;
      firstName: string;
      lastName: string;
      jobTitle: string;
      role: SystemRole;
      hireDate: string;
      dependentsCount: number;
      salary: number;
      taxableAllow: number;
      nonTaxableAllow: number;
      contractType: ContractType;
      endDate: string | null;
    }> = [
      { id: 'e1000000-0000-4000-8000-000000000001', enterpriseId: entQts, legalEntityId: leTech, departmentId: dBoard, employeeCode: 'QTS-001', email: 'owner@qtsgroup.vn', firstName: 'Hoàng Quân', lastName: 'Bùi', jobTitle: 'Tổng Giám đốc (Company Owner)', role: 'TENANT_ADMIN', hireDate: '2020-03-01', dependentsCount: 2, salary: 68_000_000, taxableAllow: 4_000_000, nonTaxableAllow: 730_000, contractType: 'INDEFINITE', endDate: null },
      { id: 'e1000000-0000-4000-8000-000000000002', enterpriseId: entQts, legalEntityId: leTech, departmentId: dHr, employeeCode: 'QTS-002', email: 'hr@qtstech.vn', firstName: 'Minh Anh', lastName: 'Nguyễn', jobTitle: 'Trưởng phòng Nhân sự', role: 'ENTITY_HR_ADMIN', hireDate: '2021-05-15', dependentsCount: 1, salary: 34_000_000, taxableAllow: 2_000_000, nonTaxableAllow: 730_000, contractType: 'INDEFINITE', endDate: null },
      { id: 'e1000000-0000-4000-8000-000000000003', enterpriseId: entQts, legalEntityId: leTech, departmentId: dFin, employeeCode: 'QTS-003', email: 'payroll@qtstech.vn', firstName: 'Thu Hà', lastName: 'Trần', jobTitle: 'Chuyên viên C&B / Payroll Lead', role: 'PAYROLL_ADMIN', hireDate: '2022-01-10', dependentsCount: 1, salary: 28_000_000, taxableAllow: 1_500_000, nonTaxableAllow: 730_000, contractType: 'FIXED_TERM_36M', endDate: '2027-01-10' },
      { id: 'e1000000-0000-4000-8000-000000000004', enterpriseId: entQts, legalEntityId: leTech, departmentId: dEng, employeeCode: 'QTS-004', email: 'nam.le@qtstech.vn', firstName: 'Hải Nam', lastName: 'Lê', jobTitle: 'Engineering Manager', role: 'LINE_MANAGER', hireDate: '2020-09-01', dependentsCount: 2, salary: 52_000_000, taxableAllow: 3_000_000, nonTaxableAllow: 730_000, contractType: 'INDEFINITE', endDate: null },
      { id: 'e1000000-0000-4000-8000-000000000005', enterpriseId: entQts, legalEntityId: leTech, departmentId: dEng, employeeCode: 'QTS-005', email: 'linh.pham@qtstech.vn', firstName: 'Khánh Linh', lastName: 'Phạm', jobTitle: 'Senior Backend Engineer', role: 'EMPLOYEE', hireDate: '2023-04-01', dependentsCount: 0, salary: 38_000_000, taxableAllow: 1_500_000, nonTaxableAllow: 730_000, contractType: 'FIXED_TERM_36M', endDate: '2027-01-05' },
      { id: 'e1000000-0000-4000-8000-000000000006', enterpriseId: entQts, legalEntityId: leTech, departmentId: dEng, employeeCode: 'QTS-006', email: 'duc.vo@qtstech.vn', firstName: 'Minh Đức', lastName: 'Võ', jobTitle: 'Product Designer', role: 'EMPLOYEE', hireDate: '2024-02-15', dependentsCount: 0, salary: 29_000_000, taxableAllow: 1_000_000, nonTaxableAllow: 730_000, contractType: 'FIXED_TERM_12M', endDate: '2027-01-14' },
      { id: 'e1000000-0000-4000-8000-000000000007', enterpriseId: entQts, legalEntityId: leTech, departmentId: dEng, employeeCode: 'QTS-007', email: 'thao.do@qtstech.vn', firstName: 'Phương Thảo', lastName: 'Đỗ', jobTitle: 'QA Automation Engineer', role: 'EMPLOYEE', hireDate: '2026-11-01', dependentsCount: 0, salary: 22_000_000, taxableAllow: 500_000, nonTaxableAllow: 730_000, contractType: 'PROBATION', endDate: '2027-01-04' },
      { id: 'e1000000-0000-4000-8000-000000000008', enterpriseId: entQts, legalEntityId: leTech, departmentId: dHr, employeeCode: 'QTS-008', email: 'vy.huynh@qtstech.vn', firstName: 'Tường Vy', lastName: 'Huỳnh', jobTitle: 'Talent Acquisition Specialist', role: 'EMPLOYEE', hireDate: '2024-08-01', dependentsCount: 1, salary: 19_500_000, taxableAllow: 1_000_000, nonTaxableAllow: 730_000, contractType: 'FIXED_TERM_12M', endDate: '2027-01-22' },
      { id: 'e1000000-0000-4000-8000-000000000009', enterpriseId: entQts, legalEntityId: leRetail, departmentId: dRetailOps, employeeCode: 'QTS-R01', email: 'tuan.nguyen@qtsretail.vn', firstName: 'Anh Tuấn', lastName: 'Nguyễn', jobTitle: 'Giám đốc Vận hành Bán lẻ', role: 'LINE_MANAGER', hireDate: '2021-10-01', dependentsCount: 2, salary: 42_000_000, taxableAllow: 2_500_000, nonTaxableAllow: 730_000, contractType: 'INDEFINITE', endDate: null },
      { id: 'e1000000-0000-4000-8000-000000000010', enterpriseId: entQts, legalEntityId: leRetail, departmentId: dRetailSales, employeeCode: 'QTS-R02', email: 'mai.bui@qtsretail.vn', firstName: 'Ngọc Mai', lastName: 'Bùi', jobTitle: 'Cửa hàng trưởng Quận 1', role: 'EMPLOYEE', hireDate: '2023-06-01', dependentsCount: 1, salary: 18_500_000, taxableAllow: 1_200_000, nonTaxableAllow: 730_000, contractType: 'FIXED_TERM_36M', endDate: '2027-06-01' },
      { id: 'e1000000-0000-4000-8000-000000000011', enterpriseId: entQts, legalEntityId: leRetail, departmentId: dRetailSales, employeeCode: 'QTS-R03', email: 'khoa.dang@qtsretail.vn', firstName: 'Đăng Khoa', lastName: 'Đặng', jobTitle: 'Chuyên viên Bán hàng', role: 'EMPLOYEE', hireDate: '2025-03-01', dependentsCount: 0, salary: 14_000_000, taxableAllow: 800_000, nonTaxableAllow: 730_000, contractType: 'FIXED_TERM_12M', endDate: '2027-03-01' },
      { id: 'e1000000-0000-4000-8000-000000000012', enterpriseId: entQts, legalEntityId: leRetail, departmentId: dRetailOps, employeeCode: 'QTS-R04', email: 'hanh.ly@qtsretail.vn', firstName: 'Mỹ Hạnh', lastName: 'Lý', jobTitle: 'HRBP QTS Retail', role: 'ENTITY_HR_ADMIN', hireDate: '2022-07-01', dependentsCount: 0, salary: 24_000_000, taxableAllow: 1_000_000, nonTaxableAllow: 730_000, contractType: 'INDEFINITE', endDate: null },
      { id: 'e2000000-0000-4000-8000-000000000001', enterpriseId: entSgc, legalEntityId: leSgc, departmentId: dSgcOps, employeeCode: 'SGC-001', email: 'founder@saigoncoffee.vn', firstName: 'Quốc Bảo', lastName: 'Trương', jobTitle: 'Giám đốc Điều hành (Company Owner)', role: 'TENANT_ADMIN', hireDate: '2022-01-01', dependentsCount: 1, salary: 38_000_000, taxableAllow: 2_000_000, nonTaxableAllow: 730_000, contractType: 'INDEFINITE', endDate: null },
      { id: 'e2000000-0000-4000-8000-000000000002', enterpriseId: entSgc, legalEntityId: leSgc, departmentId: dSgcOps, employeeCode: 'SGC-002', email: 'trang.ngo@saigoncoffee.vn', firstName: 'Thùy Trang', lastName: 'Ngô', jobTitle: 'Quản lý Vận hành', role: 'LINE_MANAGER', hireDate: '2023-02-01', dependentsCount: 0, salary: 21_000_000, taxableAllow: 1_000_000, nonTaxableAllow: 730_000, contractType: 'FIXED_TERM_36M', endDate: '2027-02-01' },
      { id: 'e2000000-0000-4000-8000-000000000003', enterpriseId: entSgc, legalEntityId: leSgc, departmentId: dSgcOps, employeeCode: 'SGC-003', email: 'phuc.ho@saigoncoffee.vn', firstName: 'Hoàng Phúc', lastName: 'Hồ', jobTitle: 'Head Roaster', role: 'EMPLOYEE', hireDate: '2024-05-01', dependentsCount: 0, salary: 17_500_000, taxableAllow: 500_000, nonTaxableAllow: 730_000, contractType: 'FIXED_TERM_12M', endDate: '2027-01-11' },
    ];

    let seq = 1;
    for (const item of seedEmployees) {
      const nationalId = `07929${String(seq).padStart(7, '0')}`;
      const phone = `0909${String(100000 + seq * 137).slice(0, 6)}`;
      const bankAccount = `00710088${String(seq).padStart(5, '0')}`;
      seq += 1;

      await pool.query(
        `INSERT INTO employees (
           id, enterprise_id, legal_entity_id, department_id, employee_code, email,
           first_name, last_name, job_title, role, status, hire_date, dependents_count,
           source_version, national_id, phone, bank_name, bank_account_number, bank_branch
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'ACTIVE',$11,$12,2,$13,$14,'VCB',$15,'CN TP.HCM')
         ON CONFLICT (id) DO UPDATE SET
           bank_account_number = CASE WHEN employees.bank_account_number = '' THEN EXCLUDED.bank_account_number ELSE employees.bank_account_number END`,
        [
          item.id,
          item.enterpriseId,
          item.legalEntityId,
          item.departmentId,
          item.employeeCode,
          item.email,
          item.firstName,
          item.lastName,
          item.jobTitle,
          item.role,
          item.hireDate,
          item.dependentsCount,
          nationalId,
          phone,
          bankAccount,
        ],
      );

      await pool.query(
        `INSERT INTO employment_contracts (
           enterprise_id, legal_entity_id, employee_id, contract_number, contract_type,
           start_date, end_date, base_salary_vnd, insurance_salary_vnd,
           taxable_allowance_vnd, non_taxable_allowance_vnd, prior_fixed_term_count, status
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'ACTIVE')
         ON CONFLICT (enterprise_id, contract_number) DO NOTHING`,
        [
          item.enterpriseId,
          item.legalEntityId,
          item.id,
          `HĐLĐ-${item.employeeCode}-2026`,
          item.contractType,
          item.hireDate,
          item.endDate,
          item.salary,
          Math.min(item.salary, 46_800_000),
          item.taxableAllow,
          item.nonTaxableAllow,
          item.contractType === 'FIXED_TERM_36M' ? 2 : item.contractType === 'FIXED_TERM_12M' ? 1 : 0,
        ],
      );

      await pool.query(
        `INSERT INTO leave_balances (
           enterprise_id, legal_entity_id, employee_id, year,
           entitled_days, seniority_days, carried_over_days, used_days, pending_days
         )
         VALUES ($1,$2,$3,2026,12.00,$4,1.00,$5,$6)
         ON CONFLICT (enterprise_id, employee_id, year) DO NOTHING`,
        [
          item.enterpriseId,
          item.legalEntityId,
          item.id,
          Number(item.hireDate.slice(0, 4)) <= 2021 ? 1 : 0,
          item.employeeCode.endsWith('5') ? 4 : 2,
          item.employeeCode === 'QTS-005' ? 3 : 0,
        ],
      );

      const isLate = item.employeeCode === 'QTS-006';
      const isMissing = item.employeeCode === 'QTS-007';
      await pool.query(
        `INSERT INTO attendance_records (
           enterprise_id, legal_entity_id, employee_id, work_date,
           check_in_time, check_out_time, worked_hours, late_minutes,
           early_leave_minutes, ot_weekday_hours, status
         )
         VALUES ($1,$2,$3,'2026-12-31',$4,$5,$6,$7,0,$8,$9)
         ON CONFLICT (enterprise_id, employee_id, work_date) DO NOTHING`,
        [
          item.enterpriseId,
          item.legalEntityId,
          item.id,
          isLate ? '08:22' : '08:04',
          isMissing ? null : '17:15',
          isMissing ? 0 : isLate ? 7.88 : 8.18,
          isLate ? 22 : 0,
          item.employeeCode === 'QTS-005' ? 4 : 0,
          isMissing ? 'MISSING_CHECKOUT' : isLate ? 'LATE' : 'PRESENT',
        ],
      );

      await pool.query(
        `INSERT INTO attendance_confirmations (
           enterprise_id, legal_entity_id, employee_id, period,
           worked_days, late_minutes, ot_hours, approved_early_late_count, status
         )
         VALUES ($1,$2,$3,'2026-12',22.00,$4,$5,$6,'PENDING_CONFIRMATION')
         ON CONFLICT (enterprise_id, employee_id, period) DO NOTHING`,
        [
          item.enterpriseId,
          item.legalEntityId,
          item.id,
          item.employeeCode === 'QTS-006' ? 22 : 0,
          item.employeeCode === 'QTS-005' ? 6 : 0,
          item.employeeCode === 'QTS-005' ? 1 : 0,
        ],
      );

      // Encrypted HR Documents stored in RustFS S3 + encrypted with per-Enterprise HashiCorp Vault KMS key
      const existingDocs = await pool.query(
        `SELECT COUNT(*)::int AS cnt FROM hr_documents WHERE employee_id = $1 AND object_key <> ''`,
        [item.id],
      );
      if (existingDocs.rows[0].cnt === 0) {
        // Clear any legacy rows with empty object_key from pre-migration 0003
        await pool.query(`DELETE FROM hr_documents WHERE employee_id = $1 AND object_key = ''`, [item.id]);
        const { key, kmsKeyRef } = await vaultKms.getOrCreateEnterpriseKey(item.enterpriseId);

        if (item.employeeCode !== 'QTS-007') {
          const docId = randomUUID();
          const objectKey = objectStorage.buildDocumentObjectKey(item.enterpriseId, item.id, docId);
          const text = `HỢP ĐỒNG LAO ĐỘNG ĐIỆN TỬ\nSố: HĐLĐ-${item.employeeCode}-2026\nHọ tên: ${item.lastName} ${item.firstName}\nCCCD: ${nationalId}\nLưu trữ: s3://${objectStorage.bucket}/${objectKey}\nKMS: ${kmsKeyRef}`;
          const enc = encryptWithKey(Buffer.from(text, 'utf8'), key);
          await objectStorage.putEncryptedObject(objectKey, enc.ciphertext, {
            'enterprise-id': item.enterpriseId,
            'employee-code': item.employeeCode,
          });
          await pool.query(
            `INSERT INTO hr_documents (
               id, enterprise_id, legal_entity_id, employee_id, category, file_name, mime_type,
               uploaded_by, algorithm, storage_bucket, object_key, kms_key_ref,
               iv_hex, auth_tag_hex, sha256, byte_length, preview_summary
             )
             VALUES ($1,$2,$3,$4,'CONTRACT',$5,'application/pdf','hr@qtstech.vn',$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
            [
              docId,
              item.enterpriseId,
              item.legalEntityId,
              item.id,
              `HDLD_${item.employeeCode}_2026.pdf`,
              enc.algorithm,
              objectStorage.bucket,
              objectKey,
              kmsKeyRef,
              enc.ivHex,
              enc.authTagHex,
              enc.sha256,
              enc.byteLength,
              text,
            ],
          );
        }
        if (item.employeeCode !== 'QTS-006' && item.employeeCode !== 'QTS-007') {
          const docId = randomUUID();
          const objectKey = objectStorage.buildDocumentObjectKey(item.enterpriseId, item.id, docId);
          const text = `BẢN SAO CCCD ĐÃ MÃ HÓA\nSố CCCD: ${nationalId}\nHọ tên: ${item.lastName} ${item.firstName}\nLưu trữ: s3://${objectStorage.bucket}/${objectKey}\nKMS: ${kmsKeyRef}`;
          const enc = encryptWithKey(Buffer.from(text, 'utf8'), key);
          await objectStorage.putEncryptedObject(objectKey, enc.ciphertext, {
            'enterprise-id': item.enterpriseId,
            'employee-code': item.employeeCode,
          });
          await pool.query(
            `INSERT INTO hr_documents (
               id, enterprise_id, legal_entity_id, employee_id, category, file_name, mime_type,
               uploaded_by, algorithm, storage_bucket, object_key, kms_key_ref,
               iv_hex, auth_tag_hex, sha256, byte_length, preview_summary
             )
             VALUES ($1,$2,$3,$4,'ID_CARD',$5,'application/pdf','hr@qtstech.vn',$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
            [
              docId,
              item.enterpriseId,
              item.legalEntityId,
              item.id,
              `CCCD_${item.employeeCode}.pdf`,
              enc.algorithm,
              objectStorage.bucket,
              objectKey,
              kmsKeyRef,
              enc.ivHex,
              enc.authTagHex,
              enc.sha256,
              enc.byteLength,
              text,
            ],
          );
        }
      }
    }

    // 6. Seed Approval Requests
    await pool.query(
      `INSERT INTO approval_requests (
         id, enterprise_id, legal_entity_id, employee_id, request_type, leave_category,
         start_date, end_date, days_or_hours, reason, status, steps_json, current_step_index, manager_decided_by
       )
       VALUES
         ('a1000000-0000-4000-8000-000000000001', $1, $2, 'e1000000-0000-4000-8000-000000000005', 'LEAVE', 'ANNUAL_PAID', '2027-01-06', '2027-01-08', 3.00, 'Nghỉ phép năm về quê thăm gia đình đầu năm', 'PENDING_MANAGER', '["LINE_MANAGER","ENTITY_HR_ADMIN"]'::jsonb, 0, NULL),
         ('a1000000-0000-4000-8000-000000000002', $1, $2, 'e1000000-0000-4000-8000-000000000006', 'OVERTIME', NULL, '2026-12-30', '2026-12-30', 3.50, 'Hoàn thiện bộ giao diện phát hành quý 1', 'PENDING_MANAGER', '["LINE_MANAGER"]'::jsonb, 0, NULL),
         ('a1000000-0000-4000-8000-000000000003', $1, $3, 'e1000000-0000-4000-8000-000000000010', 'ATTENDANCE_CORRECTION', NULL, '2026-12-29', '2026-12-29', 8.00, 'Quên check-out do kiểm kê kho cuối tháng tại cửa hàng Q1', 'PENDING_HR', '["LINE_MANAGER","ENTITY_HR_ADMIN"]'::jsonb, 1, 'tuan.nguyen@qtsretail.vn')
       ON CONFLICT (id) DO NOTHING`,
      [entQts, leTech, leRetail],
    );

    // 7. Seed Dec 2026 Payroll Run + Payslips for QTS Tech
    const techEmployees = seedEmployees.filter((e) => e.legalEntityId === leTech);
    let totalGross = 0;
    let totalNet = 0;
    let totalEmployer = 0;

    const computedSlips = techEmployees.map((emp) => {
      const otHours = emp.employeeCode === 'QTS-005' ? 6 : 0;
      const calc = calculateGrossToNetPayslip(
        {
          baseSalaryVnd: emp.salary,
          insuranceSalaryVnd: Math.min(emp.salary, 46_800_000),
          taxableAllowanceVnd: emp.taxableAllow,
          nonTaxableAllowanceVnd: emp.nonTaxableAllow,
          standardWorkDays: 22,
          workedDays: 22,
          paidLeaveDays: 0,
          otWeekdayHours: otHours,
          otWeekendHours: 0,
          otHolidayHours: 0,
          otNightHours: 0,
          dependentsCount: emp.dependentsCount,
        },
        DEFAULT_VN_2025_POLICY,
      );
      totalGross += calc.grossIncomeVnd;
      totalNet += calc.netPayVnd;
      totalEmployer += calc.employerInsuranceVnd;
      return { emp, calc };
    });

    await pool.query(
      `INSERT INTO payroll_runs (
         id, enterprise_id, legal_entity_id, period_year, period_month,
         standard_work_days, policy_id, policy_effective_from, status,
         total_gross_vnd, total_net_vnd, total_employer_cost_vnd, previous_net_vnd
       )
       VALUES ($1,$2,$3,2026,12,22,$4,$5,'CALCULATED',$6,$7,$8,$9)
       ON CONFLICT (enterprise_id, legal_entity_id, period_year, period_month) DO NOTHING`,
      [
        runQtsTech,
        entQts,
        leTech,
        polQts,
        DEFAULT_VN_2025_POLICY.effectiveFrom,
        totalGross,
        totalNet,
        totalEmployer,
        Math.round(totalNet * 0.97),
      ],
    );

    for (const { emp, calc } of computedSlips) {
      await pool.query(
        `INSERT INTO payslips (
           enterprise_id, legal_entity_id, payroll_run_id, employee_id,
           worked_days, paid_leave_days, base_salary_vnd, prorated_salary_vnd,
           overtime_pay_vnd, taxable_allowance_vnd, non_taxable_allowance_vnd,
           gross_income_vnd, employee_bhxh_vnd, employee_bhyt_vnd, employee_bhtn_vnd,
           employer_insurance_vnd, taxable_income_vnd, pit_vnd, net_pay_vnd, snapshot_json
         )
         VALUES ($1,$2,$3,$4,22.00,0.00,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb)
         ON CONFLICT (enterprise_id, payroll_run_id, employee_id) DO NOTHING`,
        [
          entQts,
          leTech,
          runQtsTech,
          emp.id,
          emp.salary,
          calc.proratedSalaryVnd,
          calc.overtimePayVnd,
          emp.taxableAllow,
          emp.nonTaxableAllow,
          calc.grossIncomeVnd,
          calc.employeeBhxhVnd,
          calc.employeeBhytVnd,
          calc.employeeBhtnVnd,
          calc.employerInsuranceVnd,
          calc.taxableIncomeVnd,
          calc.pitVnd,
          calc.netPayVnd,
          JSON.stringify({ policyEffectiveFrom: DEFAULT_VN_2025_POLICY.effectiveFrom, calc }),
        ],
      );
    }

    // 8. Seed SSO Outbox Events
    await pool.query(
      `INSERT INTO sso_outbox_events (
         enterprise_id, tenant_slug, operation_id, employee_code, source_version,
         event_type, payload_json, status, attempts, sent_at
       )
       VALUES
         ($1, 'qts-group', 'op-seed-qts-007', 'QTS-007', 2, 'EMPLOYEE_CREATED', '{"operationId":"op-seed-qts-007","tenantSlug":"qts-group","employeeCode":"QTS-007","sourceVersion":2,"eventType":"EMPLOYEE_CREATED","email":"thao.do@qtstech.vn","firstName":"Phương Thảo","lastName":"Đỗ"}'::jsonb, 'SENT', 1, NOW()),
         ($1, 'qts-group', 'op-seed-qts-005', 'QTS-005', 2, 'EMPLOYEE_UPDATED', '{"operationId":"op-seed-qts-005","tenantSlug":"qts-group","employeeCode":"QTS-005","sourceVersion":2,"eventType":"EMPLOYEE_UPDATED","email":"linh.pham@qtstech.vn","firstName":"Khánh Linh","lastName":"Phạm"}'::jsonb, 'SENT', 1, NOW())
       ON CONFLICT (operation_id) DO NOTHING`,
      [entQts],
    );

    console.log('✅ Full multi-tenant PostgreSQL seed completed (2 Enterprises, 3 Legal Entities, 15 Employees, Encrypted Docs, Payroll, Outbox).');
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  seedDatabase().catch((err) => {
    console.error('❌ Seed failed:', err);
    process.exit(1);
  });
}
