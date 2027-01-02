/**
 * Safe No-Code Payroll Expression AST Parser & Evaluator (Pure TypeScript).
 *
 * Security Invariants (ADR-0006 Q12):
 * - ZERO `eval()`, ZERO `new Function()`, ZERO property access (`obj.prop` or `obj[...]`).
 * - Strictly whitelisted payroll variables & pure numeric functions:
 *   `MIN`, `MAX`, `ROUND`, `FLOOR`, `CEIL`, `ABS`, `IF`.
 * - Enforces maximum expression length (600 chars) and AST recursion depth (32).
 */

export interface PayrollFormulaVariables {
  baseSalary: number;
  standardWorkDays: number;
  workedDays: number;
  paidLeaveDays: number;
  lateMinutes: number;
  otWeekdayHours: number;
  otWeekendHours: number;
  otHolidayHours: number;
  otNightHours: number;
  dependentsCount: number;
  taxableAllowance: number;
  nonTaxableAllowance: number;
}

export const ALLOWED_FORMULA_VARIABLES: ReadonlyArray<keyof PayrollFormulaVariables> = [
  'baseSalary',
  'standardWorkDays',
  'workedDays',
  'paidLeaveDays',
  'lateMinutes',
  'otWeekdayHours',
  'otWeekendHours',
  'otHolidayHours',
  'otNightHours',
  'dependentsCount',
  'taxableAllowance',
  'nonTaxableAllowance',
];

export const ALLOWED_FORMULA_FUNCTIONS = [
  'MIN',
  'MAX',
  'ROUND',
  'FLOOR',
  'CEIL',
  'ABS',
  'IF',
] as const;

type TokenType =
  | 'NUMBER'
  | 'IDENT'
  | 'OP'
  | 'CMP'
  | 'LPAREN'
  | 'RPAREN'
  | 'COMMA'
  | 'EOF';

interface Token {
  type: TokenType;
  value: string;
}

function tokenize(expr: string): Token[] {
  if (expr.length > 600) {
    throw new Error('Công thức vượt quá giới hạn 600 ký tự.');
  }
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // Two-character comparison operators
    const two = expr.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '==' || two === '!=') {
      tokens.push({ type: 'CMP', value: two });
      i += 2;
      continue;
    }
    if (ch === '<' || ch === '>') {
      tokens.push({ type: 'CMP', value: ch });
      i += 1;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'OP', value: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: ch });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ch });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ch });
      i += 1;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      let numStr = '';
      let dotCount = 0;
      while (i < expr.length && /[0-9._]/.test(expr[i])) {
        if (expr[i] === '.') dotCount += 1;
        if (expr[i] !== '_') numStr += expr[i];
        i += 1;
      }
      if (dotCount > 1 || numStr === '' || numStr === '.') {
        throw new Error(`Số không hợp lệ: "${numStr}".`);
      }
      tokens.push({ type: 'NUMBER', value: numStr });
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      let ident = '';
      while (i < expr.length && /[A-Za-z0-9_]/.test(expr[i])) {
        ident += expr[i];
        i += 1;
      }
      tokens.push({ type: 'IDENT', value: ident });
      continue;
    }

    throw new Error(`Ký tự không được phép trong công thức: "${ch}".`);
  }

  tokens.push({ type: 'EOF', value: '' });
  return tokens;
}

class SafeFormulaParser {
  private pos = 0;
  private depth = 0;
  private readonly maxDepth = 32;

  constructor(
    private readonly tokens: Token[],
    private readonly vars: PayrollFormulaVariables,
  ) {}

  private peek(): Token {
    return this.tokens[this.pos] ?? { type: 'EOF', value: '' };
  }

  private consume(): Token {
    const t = this.peek();
    this.pos += 1;
    return t;
  }

  private enterDepth() {
    this.depth += 1;
    if (this.depth > this.maxDepth) {
      throw new Error('Công thức lồng nhau quá sâu (tối đa 32 cấp).');
    }
  }

  private leaveDepth() {
    this.depth -= 1;
  }

  parseRoot(): number {
    const val = this.parseComparison();
    if (this.peek().type !== 'EOF') {
      throw new Error(`Token thừa không hợp lệ: "${this.peek().value}".`);
    }
    if (!Number.isFinite(val)) {
      throw new Error('Kết quả công thức không phải số hữu hạn.');
    }
    return Math.round(val);
  }

  private parseComparison(): number {
    let left = this.parseAddSub();
    if (this.peek().type === 'CMP') {
      const op = this.consume().value;
      const right = this.parseAddSub();
      switch (op) {
        case '<':
          return left < right ? 1 : 0;
        case '<=':
          return left <= right ? 1 : 0;
        case '>':
          return left > right ? 1 : 0;
        case '>=':
          return left >= right ? 1 : 0;
        case '==':
          return Math.abs(left - right) < 1e-9 ? 1 : 0;
        case '!=':
          return Math.abs(left - right) >= 1e-9 ? 1 : 0;
      }
    }
    return left;
  }

  private parseAddSub(): number {
    let left = this.parseMulDiv();
    while (this.peek().type === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const right = this.parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  private parseMulDiv(): number {
    let left = this.parseUnary();
    while (this.peek().type === 'OP' && (this.peek().value === '*' || this.peek().value === '/')) {
      const op = this.consume().value;
      const right = this.parseUnary();
      if (op === '/') {
        if (Math.abs(right) < 1e-12) return 0; // Guard divide-by-zero safely
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  private parseUnary(): number {
    if (this.peek().type === 'OP' && this.peek().value === '-') {
      this.consume();
      return -this.parseUnary();
    }
    if (this.peek().type === 'OP' && this.peek().value === '+') {
      this.consume();
      return this.parseUnary();
    }
    return this.parsePrimary();
  }

  private parsePrimary(): number {
    this.enterDepth();
    try {
      const tok = this.peek();

      if (tok.type === 'NUMBER') {
        this.consume();
        return Number(tok.value);
      }

      if (tok.type === 'LPAREN') {
        this.consume();
        const inner = this.parseComparison();
        if (this.peek().type !== 'RPAREN') {
          throw new Error('Thiếu dấu ngoặc đóng ")".');
        }
        this.consume();
        return inner;
      }

      if (tok.type === 'IDENT') {
        this.consume();
        const name = tok.value;

        // Function call
        if (this.peek().type === 'LPAREN') {
          this.consume();
          const args: number[] = [];
          if (this.peek().type !== 'RPAREN') {
            args.push(this.parseComparison());
            while (this.peek().type === 'COMMA') {
              this.consume();
              args.push(this.parseComparison());
            }
          }
          if (this.peek().type !== 'RPAREN') {
            throw new Error(`Thiếu dấu ")" khi gọi hàm ${name}.`);
          }
          this.consume();
          return this.evalFunction(name.toUpperCase(), args);
        }

        // Whitelisted variable lookup
        if (!(ALLOWED_FORMULA_VARIABLES as readonly string[]).includes(name)) {
          throw new Error(`Biến "${name}" không nằm trong danh sách biến lương được phép.`);
        }
        return Number(this.vars[name as keyof PayrollFormulaVariables] ?? 0);
      }

      throw new Error(`Biểu thức không hợp lệ gần "${tok.value || 'cuối công thức'}".`);
    } finally {
      this.leaveDepth();
    }
  }

  private evalFunction(fn: string, args: number[]): number {
    switch (fn) {
      case 'MIN':
        if (args.length < 2) throw new Error('Hàm MIN cần ít nhất 2 tham số.');
        return Math.min(...args);
      case 'MAX':
        if (args.length < 2) throw new Error('Hàm MAX cần ít nhất 2 tham số.');
        return Math.max(...args);
      case 'ROUND':
        if (args.length !== 1) throw new Error('Hàm ROUND cần đúng 1 tham số.');
        return Math.round(args[0]);
      case 'FLOOR':
        if (args.length !== 1) throw new Error('Hàm FLOOR cần đúng 1 tham số.');
        return Math.floor(args[0]);
      case 'CEIL':
        if (args.length !== 1) throw new Error('Hàm CEIL cần đúng 1 tham số.');
        return Math.ceil(args[0]);
      case 'ABS':
        if (args.length !== 1) throw new Error('Hàm ABS cần đúng 1 tham số.');
        return Math.abs(args[0]);
      case 'IF':
        if (args.length !== 3) {
          throw new Error('Hàm IF cần đúng 3 tham số: IF(điều_kiện, giá_trị_đúng, giá_trị_sai).');
        }
        return args[0] !== 0 ? args[1] : args[2];
      default:
        throw new Error(`Hàm "${fn}" không được hỗ trợ.`);
    }
  }
}

export function evaluateSafePayrollFormula(
  expression: string,
  variables: PayrollFormulaVariables,
): { valid: true; valueVnd: number } | { valid: false; error: string } {
  try {
    const trimmed = expression.trim();
    if (!trimmed) {
      return { valid: false, error: 'Công thức không được để trống.' };
    }
    const tokens = tokenize(trimmed);
    const parser = new SafeFormulaParser(tokens, variables);
    const valueVnd = parser.parseRoot();
    return { valid: true, valueVnd };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Công thức không hợp lệ.',
    };
  }
}
