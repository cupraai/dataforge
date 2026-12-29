import { formatTimecode } from "@/entities/edit/timecode";
import type { ReactNode, Ref } from "react";
import { useClipSample } from "@/workspaces/timeline/hooks/useClipSample";
import type { ProjectTab } from "@/workspaces/timeline/hooks/useEditorLayout";
import { usePlayheadTime } from "@/workspaces/timeline/hooks/usePlayhead";
import {
  CLIP_TAB_LABELS,
  CLIP_TABS,
  clipTabOf,
  TAB_CHANGED,
  type ClipTab as TabId,
} from "@/workspaces/timeline/lib/clipTabs";
import type { PreviewEngine, SourceLocation } from "@/workspaces/timeline/lib/previewEngine";
import {
  clipEnd,
  clipLabel,
  trackById,
  type Clip,
  type EditResult,
  type Project,
} from "@/workspaces/timeline/lib/timeline";
import { useTabList } from "@/shared/hooks/useTabList";
import {
  iconBlend,
  iconClapperboard,
  iconClipboardPaste,
  iconFilm,
  iconImage,
  iconLink,
  iconMusic,
  iconSettings,
  iconTrash2,
  iconTriangleAlert,
  iconType,
  iconUnlink,
} from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { VideoProjectTransition } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { TabList, type TabItem } from "@/shared/ui/TabList";
import { ClipTab, DissolveLength, type TimingActions } from "./ClipTab";
import { ColorTab } from "./ColorTab";
import { EffectsTab } from "./EffectsTab";
import { FrameTab } from "./FrameTab";
import { HeadAction, Hint, InspectorHead, Section, type ClipEdit } from "./InspectorParts";
import { ClipBar } from "./KeyframeControls";
import { MarkersPanel } from "./MarkersPanel";
import { MixPanel, type MixEdit, type TrackEdit } from "./MixPanel";
import { MultiClipInspector, type BatchEdit } from "./MultiClipInspector";
import { SoundTab } from "./SoundTab";
import { TextTab } from "./TextTab";

const KIND_ICONS: Record<Clip["kind"], typeof iconFilm> = {
  video: iconFilm,
  image: iconImage,
  audio: iconMusic,
  title: iconType,
};

/** What the inspector can do; the editor's session makes each one a step to undo. */
export interface InspectorActions extends TimingActions {
  edit: ClipEdit;
  /** Sets one value on every selected clip it applies to. */
  editEach: BatchEdit;
  setEachLength: (seconds: number, final: boolean) => void;
  editTrack: TrackEdit;
  editMix: MixEdit;
  /** Adding, changing or removing a marker. */
  editMarkers: (result: EditResult) => void;
  link: () => void;
  remove: () => void;
  /** Null while no copied clip has settings the chosen ones can take. */
  pasteSettings: (() => void) | null;
  /** Reads the clip's frames and suggests its colors. */
  auto: () => void;
  openSettings: () => void;
  openFiles: () => void;
}

interface ClipInspectorProps {
  engine: PreviewEngine;
  project: Project;
  sources: ReadonlyMap<string, SourceLocation>;
  selection: Clip[];
  transitionId: string | null;
  clipTab: TabId;
  onClipTab: (tab: TabId) => void;
  projectTab: ProjectTab;
  onProjectTab: (tab: ProjectTab) => void;
  cropping: boolean;
  onCropping: (on: boolean) => void;
  onSeek: (time: number) => void;
  /** Whether the wand is reading the selected clip's source right now. */
  autoPending: boolean;
  /** Sound clips whose noise-reduced proxy is still rendering. */
  preparingSound: ReadonlySet<string>;
  textRef: Ref<HTMLTextAreaElement>;
  /** Set on narrow viewports where Inspector floats as an overlay drawer. */
  onClose?: () => void;
  actions: InspectorActions;
}

/** What is chosen on the timeline, at full height, or the project's mix and markers. */
export function ClipInspector(props: ClipInspectorProps) {
  const { project, selection, transitionId, onClose, actions } = props;
  const dissolve = project.transitions.find((item) => item.id === transitionId);
  if (dissolve) {
    return (
      <DissolveView project={project} dissolve={dissolve} onClose={onClose} actions={actions} />
    );
  }
  if (selection.length > 1) {
    const linked = selection.some((clip) => clip.link_id);
    return (
      <MultiClipInspector
        project={project}
        selection={selection}
        tab={props.clipTab}
        onTab={props.onClipTab}
        preparingSound={props.preparingSound}
        onBatchEdit={actions.editEach}
        onBatchLength={actions.setEachLength}
        onClose={onClose}
        actions={
          <>
            {linked ? (
              <HeadAction icon={iconUnlink} label="Unlink" onClick={actions.unlink} />
            ) : (
              <HeadAction icon={iconLink} label="Link picture and sound" onClick={actions.link} />
            )}
            <PasteSettings onPaste={actions.pasteSettings} />
            <HeadAction
              icon={iconTrash2}
              label="Delete clips"
              shortcut={SHORTCUTS.editorDelete}
              danger
              onClick={actions.remove}
            />
          </>
        }
      />
    );
  }
  if (selection.length === 1) return <ClipView {...props} clip={selection[0]} />;
  return <ProjectView {...props} />;
}

function PasteSettings({ onPaste }: { onPaste: (() => void) | null }) {
  return (
    <HeadAction
      icon={iconClipboardPaste}
      label={onPaste ? "Paste settings..." : "Paste settings: copy a clip first"}
      shortcut={SHORTCUTS.editorPasteAttributes}
      disabled={!onPaste}
      onClick={() => onPaste?.()}
    />
  );
}

/** The tabs with the open one's settings; each tab scrolls from its own top. */
function Tabbed<T extends string>({
  label,
  ids,
  active,
  onTab,
  item,
  panelKey,
  children,
}: {
  label: string;
  ids: readonly T[];
  active: T;
  onTab: (tab: T) => void;
  item: (id: T) => TabItem;
  panelKey?: string;
  children: ReactNode;
}) {
  const tabs = useTabList(ids, active, onTab);
  return (
    <>
      <TabList tabs={tabs} item={item} label={label} className="video-editor__tabs" />
      <div
        {...tabs.panelProps(active)}
        key={`${panelKey ?? ""}${active}`}
        className="video-editor__settings"
        data-scroll-lock-allow
      >
        {children}
      </div>
    </>
  );
}

function ClipView({
  engine,
  project,
  sources,
  clip,
  clipTab,
  onClipTab,
  cropping,
  onCropping,
  onSeek,
  autoPending,
  preparingSound,
  textRef,
  onClose,
  actions,
}: ClipInspectorProps & { clip: Clip }) {
  // Animated values are shown, and keyed, at the playhead.
  const time = usePlayheadTime(engine);
  const tab = clipTabOf(clip, clipTab);
  const { frame_rate: frameRate } = project;
  const missing = Boolean(clip.source_id && sources.get(clip.source_id)?.missing);
  const common = { clip, time, onEdit: actions.edit };
  return (
    <>
      <InspectorHead
        icon={KIND_ICONS[clip.kind]}
        title={clipLabel(project, clip)}
        meta={`${formatTimecode(clip.start, frameRate)} to ${formatTimecode(
          clipEnd(clip),
          frameRate,
        )}, ${trackById(project, clip.track_id)?.name ?? ""}`}
        onClose={onClose}
        actions={
          <>
            <PasteSettings onPaste={actions.pasteSettings} />
            <HeadAction
              icon={iconTrash2}
              label="Delete clip"
              shortcut={SHORTCUTS.editorDelete}
              danger
              onClick={actions.remove}
            />
          </>
        }
      />
      <ClipBar {...common} frameRate={frameRate} onSeek={onSeek} />
      <Tabbed
        label="Settings"
        ids={CLIP_TABS[clip.kind]}
        active={tab}
        onTab={onClipTab}
        item={(id) => ({
          label: CLIP_TAB_LABELS[id],
          mark: TAB_CHANGED[id](clip) ? "changed" : undefined,
        })}
        panelKey={clip.id}
      >
        {missing && (
          <div className="video-editor__missing" role="status">
            <Icon icon={iconTriangleAlert} />
            <p>
              <strong>The file is missing.</strong> Its settings are kept.
            </p>
            <Button size="sm" onClick={actions.openFiles}>
              Find it
            </Button>
          </div>
        )}
        {tab === "text" && clip.title && (
          <TextTab title={clip.title} textRef={textRef} onEdit={actions.edit} />
        )}
        {tab === "clip" && <ClipTab {...common} project={project} actions={actions} />}
        {tab === "frame" && <FrameTab {...common} cropping={cropping} onCropping={onCropping} />}
        {(tab === "color" || tab === "effects") && (
          <PictureTab
            tab={tab}
            engine={engine}
            clip={clip}
            location={clip.source_id ? sources.get(clip.source_id) : undefined}
            onEdit={actions.edit}
            autoPending={autoPending}
            onAuto={actions.auto}
          />
        )}
        {tab === "sound" && <SoundTab {...common} preparing={preparingSound.has(clip.id)} />}
      </Tabbed>
    </>
  );
}

/** The two tabs that show the clip's own picture in small. */
function PictureTab({
  tab,
  engine,
  clip,
  location,
  onEdit,
  autoPending,
  onAuto,
}: {
  tab: "color" | "effects";
  engine: PreviewEngine;
  clip: Clip;
  location: SourceLocation | undefined;
  onEdit: ClipEdit;
  autoPending: boolean;
  onAuto: () => void;
}) {
  const sample = useClipSample(engine, clip, location);
  return tab === "effects" ? (
    <EffectsTab clip={clip} sample={sample} onEdit={onEdit} />
  ) : (
    <ColorTab
      clip={clip}
      sample={sample}
      onEdit={onEdit}
      autoPending={autoPending}
      onAuto={onAuto}
    />
  );
}

function DissolveView({
  project,
  dissolve,
  onClose,
  actions,
}: {
  project: Project;
  dissolve: VideoProjectTransition;
  onClose?: () => void;
  actions: InspectorActions;
}) {
  const nameOf = (id: string) => {
    const clip = project.clips.find((item) => item.id === id);
    return clip ? clipLabel(project, clip) : "?";
  };
  return (
    <>
      <InspectorHead
        icon={iconBlend}
        title="Cross-dissolve"
        meta={`${nameOf(dissolve.from_clip_id)} into ${nameOf(dissolve.to_clip_id)}`}
        onClose={onClose}
        actions={
          <HeadAction
            icon={iconTrash2}
            label="Remove dissolve"
            shortcut={SHORTCUTS.editorDelete}
            danger
            onClick={() => actions.removeDissolve(dissolve.id)}
          />
        }
      />
      <div className="video-editor__settings" data-scroll-lock-allow>
        <Section title="Dissolve">
          <DissolveLength
            project={project}
            dissolve={dissolve}
            onChange={actions.setDissolveLength}
          />
          <Hint>
            Its length is how far the two clips lie over each other. Longer pulls the next clip, and
            all that follows, forward. You can also drag its edges on the timeline.
          </Hint>
        </Section>
      </div>
    </>
  );
}

function ProjectView({
  engine,
  project,
  projectTab,
  onProjectTab,
  onSeek,
  onClose,
  actions,
}: ClipInspectorProps) {
  const { clips, frame_rate: frameRate, height, markers, width } = project;
  return (
    <>
      <InspectorHead
        icon={iconClapperboard}
        title={project.name}
        meta={
          `${width} × ${height}, ${Number(frameRate.toFixed(3))} fps, ` +
          `${clips.length} ${clips.length === 1 ? "clip" : "clips"}`
        }
        onClose={onClose}
        actions={
          <HeadAction icon={iconSettings} label="Project settings" onClick={actions.openSettings} />
        }
      />
      <Tabbed
        label="Project"
        ids={["mix", "markers"] as const}
        active={projectTab}
        onTab={onProjectTab}
        item={(id) =>
          id === "mix" ? { label: "Mix" } : { label: "Markers", count: markers.length }
        }
      >
        {projectTab === "mix" ? (
          <MixPanel project={project} onTrackEdit={actions.editTrack} onMixEdit={actions.editMix} />
        ) : (
          <MarkersAtPlayhead
            engine={engine}
            project={project}
            onSeek={onSeek}
            onEdit={actions.editMarkers}
          />
        )}
      </Tabbed>
    </>
  );
}

function MarkersAtPlayhead({
  engine,
  ...props
}: {
  engine: PreviewEngine;
  project: Project;
  onSeek: (time: number) => void;
  onEdit: (result: EditResult) => void;
}) {
  return <MarkersPanel {...props} time={usePlayheadTime(engine)} />;
}
