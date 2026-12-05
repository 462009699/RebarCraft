type Token =
  | { type: 'num'; value: number }
  | { type: 'id'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '%' | '^' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
};

const FUNCTIONS: Record<string, (args: number[]) => number> = {
  abs: ([x]) => Math.abs(x),
  sqrt: ([x]) => {
    if (x < 0) throw new Error('sqrt 参数不能为负数');
    return Math.sqrt(x);
  },
  exp: ([x]) => Math.exp(x),
  round: ([x]) => Math.round(x),
  floor: ([x]) => Math.floor(x),
  ceil: ([x]) => Math.ceil(x),
  sin: ([x]) => Math.sin(x),
  cos: ([x]) => Math.cos(x),
  tan: ([x]) => Math.tan(x),
  asin: ([x]) => Math.asin(x),
  acos: ([x]) => Math.acos(x),
  atan: ([x]) => Math.atan(x),
  sind: ([x]) => Math.sin((x * Math.PI) / 180),
  cosd: ([x]) => Math.cos((x * Math.PI) / 180),
  tand: ([x]) => Math.tan((x * Math.PI) / 180),
  rad: ([x]) => (x * Math.PI) / 180,
  deg: ([x]) => (x * 180) / Math.PI,
  min: (args) => {
    if (!args.length) throw new Error('min 至少需要 1 个参数');
    return Math.min(...args);
  },
  max: (args) => {
    if (!args.length) throw new Error('max 至少需要 1 个参数');
    return Math.max(...args);
  },
  pow: ([x, y]) => Math.pow(x, y),
  hypot: (args) => {
    if (!args.length) throw new Error('hypot 至少需要 1 个参数');
    return Math.hypot(...args);
  },
  atan2: ([y, x]) => Math.atan2(y, x),
};

const FUNC_ARITY: Record<string, [number, number]> = {
  abs: [1, 1],
  sqrt: [1, 1],
  exp: [1, 1],
  round: [1, 1],
  floor: [1, 1],
  ceil: [1, 1],
  sin: [1, 1],
  cos: [1, 1],
  tan: [1, 1],
  asin: [1, 1],
  acos: [1, 1],
  atan: [1, 1],
  sind: [1, 1],
  cosd: [1, 1],
  tand: [1, 1],
  rad: [1, 1],
  deg: [1, 1],
  min: [1, 99],
  max: [1, 99],
  pow: [2, 2],
  hypot: [1, 99],
  atan2: [2, 2],
};

function tokenize(raw: string): Token[] {
  // 兼容常见中文全角符号与乘除号
  const s = raw
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/＋/g, '+')
    .replace(/－/g, '-');

  const tokens: Token[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < s.length && s[i + 1] >= '0' && s[i + 1] <= '9')) {
      const start = i;
      while (i < s.length && ((s[i] >= '0' && s[i] <= '9') || s[i] === '.')) i++;
      if (i < s.length && (s[i] === 'e' || s[i] === 'E')) {
        const expPos = i;
        i++;
        if (i < s.length && (s[i] === '+' || s[i] === '-')) i++;
        if (i < s.length && s[i] >= '0' && s[i] <= '9') {
          while (i < s.length && s[i] >= '0' && s[i] <= '9') i++;
        } else {
          i = expPos;
        }
      }
      const num = Number(s.slice(start, i));
      if (!Number.isFinite(num)) throw new Error(`无效数字：${s.slice(start, i)}`);
      tokens.push({ type: 'num', value: num });
      continue;
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      const start = i;
      while (
        i < s.length &&
        ((s[i] >= 'a' && s[i] <= 'z') ||
          (s[i] >= 'A' && s[i] <= 'Z') ||
          (s[i] >= '0' && s[i] <= '9') ||
          s[i] === '_')
      ) {
        i++;
      }
      tokens.push({ type: 'id', value: s.slice(start, i).toLowerCase() });
      continue;
    }
    if (ch === '*' && s[i + 1] === '*') {
      tokens.push({ type: 'op', value: '^' });
      i += 2;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '%' || ch === '^') {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }
    throw new Error(`表达式包含不支持的字符：“${ch}”`);
  }
  return tokens;
}

export function evaluateMathExpression(
  expression: string,
  variables: Record<string, number>,
): number {
  const trimmed = expression.trim();
  if (!trimmed) throw new Error('表达式不能为空');
  const tokens = tokenize(trimmed);
  if (!tokens.length) throw new Error('表达式不能为空');

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseAddSub = (): number => {
    let left = parseMulDiv();
    while (peek()?.type === 'op' && (peek() as any).value in { '+': 1, '-': 1 }) {
      const op = (consume() as { type: 'op'; value: '+' | '-' }).value;
      const right = parseMulDiv();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseMulDiv = (): number => {
    let left = parseUnary();
    while (peek()?.type === 'op' && (peek() as any).value in { '*': 1, '/': 1, '%': 1 }) {
      const op = (consume() as { type: 'op'; value: '*' | '/' | '%' }).value;
      const right = parseUnary();
      if (op === '*') left *= right;
      else if (op === '/') {
        if (Math.abs(right) < 1e-12) throw new Error('除数不能为 0');
        left /= right;
      } else {
        if (Math.abs(right) < 1e-12) throw new Error('取模除数不能为 0');
        left %= right;
      }
    }
    return left;
  };

  const parseUnary = (): number => {
    const t = peek();
    if (t?.type === 'op' && (t.value === '+' || t.value === '-')) {
      consume();
      const val = parseUnary();
      return t.value === '-' ? -val : val;
    }
    return parsePower();
  };

  const parsePower = (): number => {
    const base = parsePrimary();
    if (peek()?.type === 'op' && (peek() as any).value === '^') {
      consume();
      const exp = parseUnary();
      return Math.pow(base, exp);
    }
    return base;
  };

  const parsePrimary = (): number => {
    const t = peek();
    if (!t) throw new Error('表达式不完整');
    if (t.type === 'num') {
      consume();
      return t.value;
    }
    if (t.type === 'lparen') {
      consume();
      const val = parseAddSub();
      if (peek()?.type !== 'rparen') throw new Error('缺少右括号 )');
      consume();
      return val;
    }
    if (t.type === 'id') {
      consume();
      const name = t.value;
      if (peek()?.type === 'lparen') {
        const fn = FUNCTIONS[name];
        if (!fn) throw new Error(`未知函数：${name}`);
        consume();
        const args: number[] = [];
        if (peek()?.type !== 'rparen') {
          args.push(parseAddSub());
          while (peek()?.type === 'comma') {
            consume();
            args.push(parseAddSub());
          }
        }
        if (peek()?.type !== 'rparen') throw new Error(`函数 ${name} 缺少右括号 )`);
        consume();
        const [minArity, maxArity] = FUNC_ARITY[name] ?? [1, 99];
        if (args.length < minArity || args.length > maxArity) {
          throw new Error(
            minArity === maxArity
              ? `函数 ${name} 需要 ${minArity} 个参数`
              : `函数 ${name} 需要 ${minArity}~${maxArity} 个参数`,
          );
        }
        return fn(args);
      }
      if (Object.prototype.hasOwnProperty.call(variables, name)) {
        return variables[name];
      }
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, name)) {
        return CONSTANTS[name];
      }
      if (name.length === 1 && name >= 'a' && name <= 'i') {
        const keys = Object.keys(variables);
        const last = keys[keys.length - 1] ?? 'a';
        throw new Error(`变量“${name}”未启用（当前变量：a ~ ${last}，请增加输入个数）`);
      }
      throw new Error(`未知变量：${name}`);
    }
    throw new Error('表达式语法错误');
  };

  const result = parseAddSub();
  if (pos < tokens.length) {
    throw new Error('表达式存在多余内容或缺少运算符');
  }
  if (!Number.isFinite(result)) {
    throw new Error('表达式计算结果无效');
  }
  return result;
}
