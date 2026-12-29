import { useId } from "react";
import { useModelInfo } from "@/entities/asset/model/useModelInfo";
import { metadataAsJson, metadataEntries, modelFacts } from "@/entities/asset/model/modelInfo";
import { canShowcase } from "@/entities/asset/model/modelKind";
import { useCopyFeedback } from "@/shared/hooks/useCopyFeedback";
import { iconCheck, iconComfyUi, iconCopy } from "@/shared/icons";
import type { GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { DisclosureButton } from "@/shared/ui/Disclosure";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useInspectorSection } from "./useInspectorSection";

type ModelItem = {
  file: Pick<GalleryItem["file"], "path" | "name" | "modified_at" | "size">;
  model: Pick<GalleryItem["model"], "kind">;
};

function TriggerWord({ word }: { word: string }) {
  const { copyState, copyText } = useCopyFeedback();
  const copied = copyState === "copied";
  const failed = copyState === "error";

  return (
    <li>
      <Button
        size="sm"
        iconEnd={copied ? iconCheck : iconCopy}
        feedback={copyState}
        onClick={() => void copyText(word)}
        aria-label={
          copied
            ? `Copied ${word}`
            : failed
              ? `Could not copy ${word}`
              : `Copy the trigger word ${word}`
        }
      >
        <span className="model-info__trigger">{word}</span>
      </Button>
    </li>
  );
}

/** What is done with a model: compare it in a showcase, and prompt it with its trigger words. */
export function ModelSummary({ item, onShowcase }: { item: ModelItem; onShowcase?: () => void }) {
  const state = useModelInfo(item.file);
  const info = state.status === "ready" ? state.info : null;
  const showcase = onShowcase && canShowcase(info ? info.kind : item.model.kind);

  return (
    <>
      {state.status === "error" && (
        <p className="model-info__error" role="alert">
          {state.message}
        </p>
      )}
      {showcase && (
        <Button icon={iconComfyUi} className="model-info__showcase" onClick={onShowcase}>
          Showcase...
        </Button>
      )}
      {info && info.trigger_words.length > 0 && (
        <section className="model-info__section">
          <h3 className="model-info__heading">Trigger words</h3>
          <ul className="model-info__triggers">
            {info.trigger_words.map((word) => (
              <TriggerWord key={word} word={word} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** The header's facts, as rows of the inspector's Details list. */
export function ModelFactRows({ item }: { item: ModelItem }) {
  const state = useModelInfo(item.file);
  if (state.status !== "ready") return null;
  return modelFacts(state.info).map((fact) => (
    <div key={fact.label} className="inspector__fact">
      <dt>{fact.label}</dt>
      <Tooltip content={fact.title ?? fact.value} whenTruncated={!fact.title}>
        <dd>{fact.value}</dd>
      </Tooltip>
    </div>
  ));
}

/** Every `__metadata__` key: what the trainer wrote down. */
export function ModelMetadata({ item }: { item: ModelItem }) {
  const [open, toggleOpen] = useInspectorSection("modelMetadata");
  const bodyId = useId();
  const state = useModelInfo(item.file);
  const { copyState, copyLabel, copyText } = useCopyFeedback();
  const metadata = state.status === "ready" ? state.info.metadata : null;
  const entries = metadata ? metadataEntries(metadata) : [];
  const empty =
    state.status === "loading"
      ? "Reading..."
      : state.status === "error"
        ? "No metadata could be read."
        : "This file records no metadata.";

  return (
    <section className="inspector__disc" aria-label={`Metadata of ${item.file.name}`}>
      <DisclosureButton
        className="inspector__disc-head"
        open={open}
        controls={bodyId}
        label="Training metadata"
        onClick={toggleOpen}
      >
        {entries.length > 0 && <span className="inspector__disc-count">{entries.length}</span>}
      </DisclosureButton>
      {open && (
        <div id={bodyId} className="inspector__disc-body">
          {entries.length === 0 ? (
            <p className="model-info__empty">{empty}</p>
          ) : (
            <>
              <dl className="inspector__facts model-info__metadata">
                {entries.map((entry) => (
                  <div key={entry.key} className="inspector__fact">
                    <Tooltip content={entry.key} whenTruncated>
                      <dt>{entry.key}</dt>
                    </Tooltip>
                    <dd>
                      {entry.json === null ? (
                        entry.value
                      ) : (
                        <details className="model-info__json">
                          <summary>{entry.summary}</summary>
                          <pre>{entry.json}</pre>
                        </details>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              <Button
                size="sm"
                icon={iconCopy}
                feedback={copyState}
                aria-label={`Copy the metadata of ${item.file.name} as JSON`}
                onClick={() => metadata && void copyText(metadataAsJson(metadata))}
              >
                {copyState === "idle" ? "Copy as JSON" : copyLabel}
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
