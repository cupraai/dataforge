import type { Command } from "@/shared/commands/command";
import { iconCode } from "@/shared/icons";

export interface CaptionInstructionCommandContext {
  onEditSysprompt: () => void;
  onEditCaptionRules?: () => void;
}

export const EDIT_SYSPROMPT_COMMAND: Command<CaptionInstructionCommandContext> = {
  id: "cmd:edit-sysprompt",
  title: () => "Edit system prompt",
  section: "app",
  icon: iconCode,
  detail: () => "The captioning instructions for this folder",
  keywords: "sysprompt instructions captioning rules guidelines template",
  state: () => "enabled",
  run: (context) => context.onEditSysprompt(),
};

export const EDIT_CAPTION_RULES_COMMAND: Command<CaptionInstructionCommandContext> = {
  id: "cmd:edit-caption-rules",
  title: () => "Edit caption rules",
  section: "app",
  icon: iconCode,
  detail: () => "Lint rules for captions in this folder",
  keywords: "caption rules lint yaml validation instructions",
  state: (context) => (context.onEditCaptionRules ? "enabled" : "hidden"),
  run: (context) => context.onEditCaptionRules?.(),
};

export const CAPTION_INSTRUCTION_COMMANDS: readonly Command<CaptionInstructionCommandContext>[] = [
  EDIT_SYSPROMPT_COMMAND,
  EDIT_CAPTION_RULES_COMMAND,
];
