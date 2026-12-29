const MAX_RULES_BYTES = 256 * 1024;
const SYSPROMPT_HEADING_ERROR =
  "The system prompt must start with a non-empty # heading, such as # Caption instructions.";

const CLOSING_DELIMITERS: Record<string, string> = {
  "[": "]",
  "{": "}",
};

/** Matches backend `validate_sysprompt`: non-blank drafts must start with an ATX `#` heading. */
export function validateSyspromptDraft(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const firstLine = trimmed.split(/\r?\n/, 1)[0];
  if (!firstLine.startsWith("# ") && !firstLine.startsWith("#\t")) {
    return SYSPROMPT_HEADING_ERROR;
  }
  const headingContent = firstLine
    .slice(1)
    .replace(/[ \t]+#+[ \t]*$/, "")
    .trim();
  return headingContent ? null : SYSPROMPT_HEADING_ERROR;
}

/** Strips unquoted `#` comments and checks quotes, flow brackets, and aliases on one line. */
function inspectYamlLine(
  line: string,
  lineNumber: number,
  stack: Array<{ expected: string; line: number }>,
): { code: string; error: string | null; startsBlockScalar: boolean } {
  let quote: "'" | '"' | null = null;
  let codeEnd = line.length;
  let atNodeStart = true;
  let closedFlow = false;

  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index];
    const prev = index > 0 ? line[index - 1] : " ";
    const next = line[index + 1];

    if (quote !== null) {
      if (quote === '"' && ch === "\\") {
        index += 1;
        continue;
      }
      if (quote === "'" && ch === "'" && next === "'") {
        index += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }

    if (ch === " " || ch === "\t") continue;

    if (ch === "#" && (index === 0 || prev === " " || prev === "\t")) {
      codeEnd = index;
      break;
    }

    if (atNodeStart && stack.length === 0 && (ch === "|" || ch === ">")) {
      if (/^[|>][+-]?\d*[ \t]*(?:#.*)?$/.test(line.slice(index))) {
        return { code: line.slice(0, index + 1), error: null, startsBlockScalar: true };
      }
    }

    if (atNodeStart && (ch === '"' || ch === "'")) {
      quote = ch;
      atNodeStart = false;
      closedFlow = false;
      continue;
    }

    if (atNodeStart && (ch === "&" || ch === "*") && /^[A-Za-z0-9_-]/.test(line.slice(index + 1))) {
      return {
        code: "",
        error: "YAML aliases are not supported in .captionrules.",
        startsBlockScalar: false,
      };
    }

    if ((atNodeStart || stack.length > 0) && (ch === "[" || ch === "{")) {
      stack.push({ expected: CLOSING_DELIMITERS[ch], line: lineNumber });
      atNodeStart = true;
      closedFlow = false;
      continue;
    }

    if ((stack.length > 0 || atNodeStart || closedFlow) && (ch === "]" || ch === "}")) {
      const top = stack.pop();
      if (!top || top.expected !== ch) {
        return {
          code: "",
          error: `Not valid YAML on line ${lineNumber}: unexpected '${ch}'.`,
          startsBlockScalar: false,
        };
      }
      atNodeStart = false;
      closedFlow = true;
      continue;
    }

    if (stack.length > 0 && ch === ",") {
      atNodeStart = true;
      closedFlow = false;
      continue;
    }

    if (ch === ":" && (next === undefined || next === " " || next === "\t")) {
      atNodeStart = true;
      closedFlow = false;
      continue;
    }

    if (
      atNodeStart &&
      stack.length === 0 &&
      ch === "-" &&
      (next === undefined || next === " " || next === "\t")
    ) {
      closedFlow = false;
      continue;
    }

    atNodeStart = false;
    closedFlow = false;
  }

  if (quote !== null) {
    return {
      code: "",
      error: `Not valid YAML on line ${lineNumber}: unclosed ${quote} string.`,
      startsBlockScalar: false,
    };
  }

  return { code: line.slice(0, codeEnd), error: null, startsBlockScalar: false };
}

/** Fast client-side YAML syntax check for `.captionrules`; full schema validation stays on save. */
export function validateCaptionRulesDraft(text: string): string | null {
  if (!text.trim()) return null;
  if (new TextEncoder().encode(text).length > MAX_RULES_BYTES) {
    return "The rule file is too large.";
  }

  const lines = text.split(/\r?\n/);
  const stack: Array<{ expected: string; line: number }> = [];
  let sawContent = false;
  let firstContentLine: { code: string; line: number } | null = null;
  let blockScalarIndent: number | null = null;

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index];
    const lineNumber = index + 1;

    if (blockScalarIndent !== null) {
      if (raw.trim() === "") continue;
      const leadingSpaces = /^( *)/.exec(raw)?.[1].length ?? 0;
      if (leadingSpaces > blockScalarIndent) continue;
      blockScalarIndent = null;
    }

    if (/^[ ]*\t/.test(raw)) {
      return `Not valid YAML on line ${lineNumber}: tabs cannot indent YAML.`;
    }

    const { code, error, startsBlockScalar } = inspectYamlLine(raw, lineNumber, stack);
    if (error) return error;

    if (startsBlockScalar) {
      blockScalarIndent = /^( *)/.exec(raw)?.[1].length ?? 0;
    }

    const trimmed = code.trim();
    if (!trimmed) continue;

    if (trimmed === "---" || trimmed === "...") {
      if (sawContent) {
        return "Not valid YAML: multiple YAML documents are not supported.";
      }
      continue;
    }

    sawContent = true;
    if (firstContentLine === null) {
      firstContentLine = { code: trimmed, line: lineNumber };
    }

    if (trimmed.startsWith(":")) {
      return `Not valid YAML on line ${lineNumber}.`;
    }
  }

  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    return `Not valid YAML on line ${unclosed.line}: missing '${unclosed.expected}'.`;
  }

  if (firstContentLine === null) {
    return "The rule file has no rules to check.";
  }

  const first = firstContentLine.code;
  const startsMapping = first.startsWith("{") || /^[^-][^:]*:(?:$|\s)/.test(first);
  if (!startsMapping) {
    return "The rule file must hold settings such as trigger: or flag:, not a list.";
  }

  return null;
}
