import { useEffect, useState } from "react";
import { IdeogramBoxOverlay } from "@/features/captions/IdeogramBoxOverlay";
import type { CaptionPicture } from "@/features/captions/captionPicture";
import { pictureColors } from "@/entities/edit/pictureColors";
import { iconPipette } from "@/shared/icons";
import { NEW_BOX } from "@/entities/caption/editor/codeEditorJsonEdits";
import { moveEdge } from "@/entities/caption/editor/codeEditorJsonWidgets";
import {
  HEX_COLOR,
  type IdeogramBox,
  type IdeogramBoxBounds,
} from "@/entities/caption/ideogramCaption";
import { Button } from "@/shared/ui/Button";
import { TextInput } from "@/shared/ui/Field";
import { IconButton } from "@/shared/ui/IconButton";
import { NumberField } from "@/shared/ui/NumberField";

const EDGES = [
  { edge: "top", label: "Top" },
  { edge: "left", label: "Left" },
  { edge: "bottom", label: "Bottom" },
  { edge: "right", label: "Right" },
] as const;

const share = (from: number, to: number) => `${Math.round((to - from) / 10)}%`;

interface BoxPanelProps {
  picture: CaptionPicture | null;
  index: number;
  boxes: readonly IdeogramBox[];
  onChange: (bounds: IdeogramBoxBounds) => void;
  onRemove: () => void;
  onChooseElement: (index: number) => void;
}

/** One box by hand: drag it on the picture, or set its edges. */
export function BoxPanel({
  picture,
  index,
  boxes,
  onChange,
  onRemove,
  onChooseElement,
}: BoxPanelProps) {
  const bounds = boxes.find((box) => box.index === index) ?? NEW_BOX;

  return (
    <div className="caption-panel caption-panel--box">
      {picture && (
        <div
          className="caption-panel__picture"
          style={{
            aspectRatio: picture.aspect,
            width: `min(100%, calc(var(--picture-height) * ${picture.aspect}))`,
          }}
        >
          <img src={picture.url} alt="" draggable={false} />
          <IdeogramBoxOverlay
            boxes={boxes}
            activeIndex={index}
            onSelect={(chosen) => chosen !== null && onChooseElement(chosen)}
            onBoxChange={(_index, next) => onChange(next)}
          />
        </div>
      )}
      <div className="caption-panel__edges">
        {EDGES.map(({ edge, label }) => (
          <NumberField
            key={edge}
            label={label}
            name={`${label} edge`}
            min={0}
            max={1000}
            value={Math.round(bounds[edge])}
            onChange={(value) => value !== null && onChange(moveEdge(bounds, edge, value))}
          />
        ))}
      </div>
      <div className="caption-panel__foot">
        <span className="caption-panel__note">
          {share(bounds.left, bounds.right)} × {share(bounds.top, bounds.bottom)} of the picture
        </span>
        <Button size="sm" variant="danger" onClick={onRemove}>
          Remove box
        </Button>
      </div>
    </div>
  );
}

interface EyeDropperWindow {
  EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> };
}

interface ColorPanelProps {
  picture: CaptionPicture | null;
  value: string;
  onChange: (color: string) => void;
  onRemove: () => void;
}

/** One palette color: the picker, its hex value, or one of the picture's own colors. */
export function ColorPanel({ picture, value, onChange, onRemove }: ColorPanelProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [found, setFound] = useState<string[]>([]);
  const url = picture?.url;
  useEffect(() => {
    if (!url) return;
    let current = true;
    void pictureColors(url).then((colors) => {
      if (current) setFound(colors);
    });
    return () => {
      current = false;
    };
  }, [url]);

  const text = draft ?? value;
  const change = (color: string) => {
    setDraft(null);
    onChange(color.toUpperCase());
  };
  const { EyeDropper } = window as EyeDropperWindow;

  return (
    <div className="caption-panel caption-panel--color">
      <div className="caption-panel__color">
        <input
          type="color"
          className="caption-panel__well"
          aria-label="Color picker"
          value={value.toLowerCase()}
          onChange={(event) => change(event.target.value)}
        />
        <TextInput
          className="caption-panel__hex"
          aria-label="Color as hex"
          aria-invalid={!HEX_COLOR.test(text)}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          value={text}
          data-first=""
          onChange={(event) => {
            const typed = event.target.value;
            if (HEX_COLOR.test(typed)) change(typed);
            else setDraft(typed);
          }}
          onBlur={() => setDraft(null)}
        />
        {EyeDropper && (
          <IconButton
            icon={iconPipette}
            label="Pick from the screen"
            onClick={() => {
              new EyeDropper().open().then(
                (picked) => change(picked.sRGBHex),
                // Closed without a choice.
                () => {},
              );
            }}
          />
        )}
      </div>
      {found.length > 0 && (
        <div role="group" aria-label="Colors in this picture">
          <span className="caption-panel__note">In this picture</span>
          <div className="caption-panel__colors">
            {found.map((color) => (
              <button
                key={color}
                type="button"
                className="caption-panel__swatch"
                style={{ background: color }}
                aria-label={color}
                aria-pressed={color === value}
                onClick={() => change(color)}
              />
            ))}
          </div>
        </div>
      )}
      <div className="caption-panel__foot">
        <Button size="sm" variant="danger" onClick={onRemove}>
          Remove color
        </Button>
      </div>
    </div>
  );
}
