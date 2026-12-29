import { describe, expect, it } from "vite-plus/test";
import {
  validateCaptionRulesDraft,
  validateSyspromptDraft,
} from "@/entities/caption/instructionValidation";

describe("validateSyspromptDraft", () => {
  it("accepts non-empty level-1 ATX headings and blank drafts", () => {
    expect(validateSyspromptDraft("")).toBeNull();
    expect(validateSyspromptDraft("   \n")).toBeNull();
    expect(validateSyspromptDraft("# Caption instructions\n\nDescribe the scene.")).toBeNull();
    expect(validateSyspromptDraft("\n  #\tTabbed heading\n")).toBeNull();
    expect(validateSyspromptDraft("# Heading with closing hashes ###")).toBeNull();
  });

  it("rejects drafts missing a non-empty level-1 ATX heading", () => {
    expect(validateSyspromptDraft("Plain prose without heading")).toMatch(/non-empty # heading/i);
    expect(validateSyspromptDraft("## Level two heading")).toMatch(/non-empty # heading/i);
    expect(validateSyspromptDraft("#NoSpace")).toMatch(/non-empty # heading/i);
    expect(validateSyspromptDraft("# ###")).toMatch(/non-empty # heading/i);
    expect(validateSyspromptDraft("Setext\n======")).toMatch(/non-empty # heading/i);
  });
});

describe("validateCaptionRulesDraft", () => {
  it("accepts blank drafts and syntactically valid YAML mappings", () => {
    expect(validateCaptionRulesDraft("")).toBeNull();
    expect(validateCaptionRulesDraft("words:\n  min: 8\n  max: 120\n")).toBeNull();
    expect(
      validateCaptionRulesDraft("# comment\ntrigger: sample\nflag:\n  - match: [a, b]\n"),
    ).toBeNull();
    expect(
      validateCaptionRulesDraft(
        "trigger: Alex's jacket\nflag:\n  - match: [twinkl*]\n    note: a still image can't show light changing\n",
      ),
    ).toBeNull();
    expect(
      validateCaptionRulesDraft(
        "flag:\n  - match: [frame]\n    note: describe [foreground] and rock 'n' roll\n",
      ),
    ).toBeNull();
    expect(
      validateCaptionRulesDraft(
        "flag:\n  - match: [\"*glow\", Alex's jacket, can't]\n    note: |\n      A still image can't show [unclosed text.\n",
      ),
    ).toBeNull();
  });

  it("rejects invalid syntax, tabs, aliases, comments-only, and non-mapping roots", () => {
    expect(validateCaptionRulesDraft("words: [unclosed")).toMatch(/Not valid YAML/i);
    expect(validateCaptionRulesDraft("words: [a, b]]")).toMatch(/unexpected ']'/i);
    expect(validateCaptionRulesDraft('trigger: "unclosed\n')).toMatch(/Not valid YAML/i);
    expect(validateCaptionRulesDraft("words:\n\tmin: 8\n")).toMatch(/tabs/i);
    expect(validateCaptionRulesDraft("a: &x 1\nb: *x\n")).toMatch(/aliases/i);
    expect(validateCaptionRulesDraft("flag:\n  - match: [twinkl*, *glow]\n")).toMatch(/aliases/i);
    expect(validateCaptionRulesDraft("# only comments\n")).toMatch(/no rules/i);
    expect(validateCaptionRulesDraft("- one\n- two\n")).toMatch(/not a list/i);
    expect(validateCaptionRulesDraft("just plain text\n")).toMatch(/not a list/i);
  });
});
