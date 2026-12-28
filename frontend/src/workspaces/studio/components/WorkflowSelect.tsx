import { Select } from "@/shared/ui/Select";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import type { OpenWorkflow } from "@/workspaces/studio/lib/openWorkflow";

interface WorkflowSelectProps {
  value: string;
  onChange: (open: OpenWorkflow) => void;
}

/** Which of the project's workflows renders something. */
export function WorkflowSelect({ value, onChange }: WorkflowSelectProps) {
  const { workflows } = useStudio();
  return (
    <Select
      size="sm"
      aria-label="Workflow"
      value={value}
      onChange={(event) => {
        const chosen = workflows.get(event.currentTarget.value);
        if (chosen) onChange(chosen);
      }}
    >
      {[...workflows.values()].map(({ workflow: { id, preset } }) => (
        <option key={id} value={id}>
          {preset}
        </option>
      ))}
    </Select>
  );
}
