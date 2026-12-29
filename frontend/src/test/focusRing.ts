function splitSelectorList(raw: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === "(") depth += 1;
    else if (char === ")" && depth > 0) depth -= 1;
    else if (char === "," && depth === 0) {
      parts.push(raw.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(raw.slice(start).trim());
  return parts.filter(Boolean);
}

/** Whether compiled CSS suppresses `:focus-visible` outlines (`outline: none`) on `element`. */
export function suppressesFocusRing(element: Element, css: string): boolean {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, rawSelectors, declarations] of withoutComments.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
    if (!/(?:^|;)\s*outline\s*:\s*none\s*(?:;|$)/i.test(declarations)) continue;
    for (const selector of splitSelectorList(rawSelectors)) {
      if (!selector.endsWith(":focus-visible")) continue;
      const base = selector.slice(0, -":focus-visible".length).trim();
      if (base && element.matches(base)) return true;
    }
  }
  return false;
}
