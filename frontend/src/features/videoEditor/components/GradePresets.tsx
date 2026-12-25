import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GradedThumb, NEUTRAL_GRADIENT } from "@/features/gallery/components/GradedThumb";
import type { ColorSample } from "@/features/gallery/hooks/useColorSample";
import {
  adjustEqual,
  compileColorTransform,
  isAdjustIdentity,
} from "@/features/gallery/lib/colorAdjust";
import {
  deleteVideoProjectGrade,
  listVideoProjectGrades,
  saveVideoProjectGrade,
} from "@/features/videoEditor/api/videoProjects";
import { formatApiError } from "@/shared/api/http";
import { iconPlus, iconX } from "@/shared/icons";
import { useNotify } from "@/shared/notifications/notifications";
import type { ColorAdjust, VideoProjectGrade } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { TextInput } from "@/shared/ui/Field";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";
import { Hint, Section } from "./InspectorParts";

const GRADES_QUERY_KEY = ["video-project-grades"] as const;

interface GradePresetsProps {
  /** The colors a Save keeps; omitted where there is no one clip to save from. */
  current?: ColorAdjust;
  /** The clip's own picture, to show what each grade does to it. */
  sample?: ColorSample;
  onApply: (adjust: ColorAdjust) => void;
}

/** Grades saved by name in any project, to give generated shots one consistent look. */
export function GradePresets({ current, sample, onApply }: GradePresetsProps) {
  const queryClient = useQueryClient();
  const notify = useNotify();
  const { data: grades = [] } = useQuery({
    queryKey: GRADES_QUERY_KEY,
    queryFn: async () => (await listVideoProjectGrades()).grades,
  });
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: GRADES_QUERY_KEY });
      return true;
    } catch (caught) {
      setError(formatApiError(caught));
      return false;
    }
  };
  const save = async () => {
    const trimmed = name?.trim();
    if (!trimmed || !current) return;
    if (await run(() => saveVideoProjectGrade(trimmed, current))) setName(null);
  };
  const remove = async (grade: VideoProjectGrade) => {
    if (!(await run(() => deleteVideoProjectGrade(grade.id)))) return;
    notify({
      message: `Deleted the grade ${grade.name}`,
      variant: "success",
      undo: () => run(() => saveVideoProjectGrade(grade.name, grade.adjust)),
    });
  };

  return (
    <Section
      title="Saved grades"
      end={
        current && (
          <Button
            icon={iconPlus}
            size="sm"
            variant="text"
            disabled={isAdjustIdentity(current) || name !== null}
            onClick={() => setName("")}
          >
            Save this one
          </Button>
        )
      }
    >
      {name !== null && (
        <div className="video-editor__grade-name">
          <TextInput
            size="sm"
            value={name}
            maxLength={60}
            placeholder="Name of the grade"
            aria-label="Name of the grade"
            autoFocus
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void save();
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setName(null);
              }
            }}
          />
          <Button size="sm" variant="primary" disabled={!name.trim()} onClick={() => void save()}>
            Save
          </Button>
        </div>
      )}
      {grades.length > 0 ? (
        <ul className="editor-looks video-editor__grades">
          {grades.map((grade) => (
            <GradeTile
              key={grade.id}
              grade={grade}
              sample={sample}
              pressed={current !== undefined && adjustEqual(current, grade.adjust)}
              onApply={() => onApply(grade.adjust)}
              onDelete={() => void remove(grade)}
            />
          ))}
        </ul>
      ) : (
        name === null && <Hint>None yet. Save a clip's colors to use them on other clips.</Hint>
      )}
      {error && (
        <p className="video-editor__hint video-editor__hint--error" role="alert">
          {error}
        </p>
      )}
    </Section>
  );
}

function GradeTile({
  grade,
  sample,
  pressed,
  onApply,
  onDelete,
}: {
  grade: VideoProjectGrade;
  sample?: ColorSample;
  pressed: boolean;
  onApply: () => void;
  onDelete: () => void;
}) {
  const transform = useMemo(() => compileColorTransform(grade.adjust), [grade.adjust]);
  return (
    <li className="video-editor__grade">
      <button type="button" className="editor-looks__item" aria-pressed={pressed} onClick={onApply}>
        <GradedThumb sample={sample} transform={transform} swatch={NEUTRAL_GRADIENT} />
        <Tooltip content={grade.name} whenTruncated>
          <span className="video-editor__grade-label">{grade.name}</span>
        </Tooltip>
      </button>
      <IconButton
        icon={iconX}
        label={`Delete the grade ${grade.name}`}
        tooltip="Delete"
        size="2xs"
        variant="ghost"
        className="video-editor__grade-delete"
        onClick={onDelete}
      />
    </li>
  );
}
