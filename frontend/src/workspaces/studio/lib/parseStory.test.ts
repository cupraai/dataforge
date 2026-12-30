import { describe, expect, it } from "vite-plus/test";
import { MAX_STUDIO_TEXT_LENGTH, MAX_STUDIO_TITLE_LENGTH } from "@/shared/constants";
import { makePreset, makeReference } from "@/test/studio";
import {
  applyTagMapping,
  findMediaTags,
  guessTagMapping,
  itemsFromParsedStory,
  parsedStoryCounts,
  parseStory,
} from "./parseStory";
import { presetSlots } from "./slots";

const STORY_MARKDOWN = `
## INTRO

### Title — Harbor Watch

\`\`\`text
subject_definitions:
<Subject 1> is Mara from <Picture 1>, keeper of the lighthouse.
<Subject 2> is Tomas from <Picture 2>, captain of the ferry.

summary:
A title sequence across a misty harbor.
\`\`\`

## CHAPTER 1 — THE ARRIVAL

### 1. First Bell

\`\`\`text
subject_definitions:
<Subject 1> is Mara from <Picture 1>.
<Subject 3> is Lin from <Picture 3>.

detailed_description:
[Shot 1] The harbor bell rings at dawn.
\`\`\`

### 2. Changing Tide

\`\`\`text
subject_definitions:
<Subject 1> is Mara from <Picture 1>.
<Subject 4> is Tomas from <Picture 2>.

detailed_description:
[Shot 1] Waves break against the quay.
\`\`\`

## OUTRO

### The End — Harbor Watch

\`\`\`text
Closing shot over calm water.
\`\`\`
`;

describe("parseStory", () => {
  it("parses plain paragraphs when there are no headings or fences", () => {
    const parsed = parseStory("Dawn over the harbor.\n\n  \nRain at dusk.\n");

    expect(parsed).toEqual({
      mode: "paragraphs",
      sections: [
        {
          part: null,
          prompts: [
            { title: "", text: "Dawn over the harbor." },
            { title: "", text: "Rain at dusk." },
          ],
        },
      ],
    });
    expect(parsedStoryCounts(parsed)).toEqual({
      prompts: 2,
      parts: 0,
      items: 2,
      structured: false,
    });
  });

  it("parses Markdown chapters, scenes, and multi-paragraph fenced prompts", () => {
    const parsed = parseStory(STORY_MARKDOWN);

    expect(parsed.mode).toBe("markdown");
    expect(parsed.sections.map((section) => section.part)).toEqual([
      "INTRO",
      "CHAPTER 1 — THE ARRIVAL",
      "OUTRO",
    ]);
    expect(parsed.sections.map((section) => section.prompts.map((prompt) => prompt.title))).toEqual(
      [["Title — Harbor Watch"], ["First Bell", "Changing Tide"], ["The End — Harbor Watch"]],
    );
    expect(parsed.sections[0].prompts[0].text).toContain("subject_definitions:");
    expect(parsed.sections[0].prompts[0].text).toContain("\n\nsummary:\n");
    expect(parsedStoryCounts(parsed)).toEqual({
      prompts: 4,
      parts: 3,
      items: 7,
      structured: true,
    });
  });

  it("strips leading numbering from scene titles without touching chapter names or bare years", () => {
    const parsed = parseStory(
      [
        "## 1. Act One",
        "### 01. Harbor Dawn",
        "```text\nShot one.\n```",
        "### 12) Evening Fog",
        "```text\nShot two.\n```",
        "### 1984",
        "```text\nShot three.\n```",
        "### 1.",
        "```text\nShot four.\n```",
      ].join("\n\n"),
    );

    expect(parsed.sections[0].part).toBe("1. Act One");
    expect(parsed.sections[0].prompts.map(({ title }) => title)).toEqual([
      "Harbor Dawn",
      "Evening Fog",
      "1984",
      "1.",
    ]);
  });

  it("ignores a top-level document title, cast notes, and horizontal rules around fenced prompts", () => {
    const markdown = [
      "\uFEFF# Harbor Watch\r\n",
      "## Cast\r\n",
      "- Mara\r\n- Tomas\r\n",
      "---\r\n",
      "## Chapter 1 ##\r\n",
      "Notes for the opening sequence.\r\n",
      "### 1. Opening\r\n",
      "Duration: 10s\r\n",
      "~~~prompt\r\nWide shot of the lighthouse.\r\n\r\nFog rolls in.\r\n~~~\r\n",
    ].join("\r\n");

    const parsed = parseStory(markdown);

    expect(parsed.sections).toEqual([
      {
        part: "Chapter 1",
        prompts: [{ title: "Opening", text: "Wide shot of the lighthouse.\n\nFog rolls in." }],
      },
    ]);
  });

  it("handles two-level # chapter / ## scene, single-level scenes, and multi-fence chapters", () => {
    const h1h2 = parseStory("# Act 1\n## 1. Quay\n```\nPrompt A.\n```");
    expect(h1h2.sections).toEqual([
      { part: "Act 1", prompts: [{ title: "Quay", text: "Prompt A." }] },
    ]);

    const scenesOnly = parseStory("### 1. First\n```\nOne.\n```\n### 2. Second\n```\nTwo.\n```");
    expect(scenesOnly.sections).toEqual([
      {
        part: null,
        prompts: [
          { title: "First", text: "One." },
          { title: "Second", text: "Two." },
        ],
      },
    ]);

    const chapterFences = parseStory(
      "## Part A\n```\nOne.\n```\n```\nTwo.\n```\n## Part B\n```\nThree.\n```",
    );
    expect(chapterFences.sections).toEqual([
      {
        part: "Part A",
        prompts: [
          { title: "", text: "One." },
          { title: "", text: "Two." },
        ],
      },
      { part: "Part B", prompts: [{ title: "", text: "Three." }] },
    ]);
  });

  it("handles unfenced Markdown stories with headings", () => {
    const twoLevel = parseStory(
      "## Chapter 1\n\n### 1. Dawn\nFirst line.\n\nSecond paragraph.\n\n### 2. Dusk\nThird line.",
    );
    expect(twoLevel.sections).toEqual([
      {
        part: "Chapter 1",
        prompts: [
          { title: "Dawn", text: "First line.\n\nSecond paragraph." },
          { title: "Dusk", text: "Third line." },
        ],
      },
    ]);

    const oneLevelParts = parseStory("## Part 1\n\nAlpha.\n\nBeta.\n\n## Part 2\n\nGamma.");
    expect(oneLevelParts.sections).toEqual([
      {
        part: "Part 1",
        prompts: [
          { title: "", text: "Alpha." },
          { title: "", text: "Beta." },
        ],
      },
      { part: "Part 2", prompts: [{ title: "", text: "Gamma." }] },
    ]);
  });

  it("clamps oversized headings and prompt bodies to Studio limits", () => {
    const longHeading = "A".repeat(MAX_STUDIO_TITLE_LENGTH + 30);
    const longBody = "B".repeat(MAX_STUDIO_TEXT_LENGTH + 50);
    const parsed = parseStory(
      `## ${longHeading}\n### 1. ${longHeading}\n\`\`\`\n${longBody}\n\`\`\``,
    );

    expect(parsed.sections[0].part).toHaveLength(MAX_STUDIO_TITLE_LENGTH);
    expect(parsed.sections[0].prompts[0].title).toHaveLength(MAX_STUDIO_TITLE_LENGTH);
    expect(parsed.sections[0].prompts[0].text).toHaveLength(MAX_STUDIO_TEXT_LENGTH);
  });
});

describe("media tag mapping and storyboard materialization", () => {
  const references = [
    makeReference("lin", "Lin"),
    makeReference("mara", "Mara"),
    makeReference("tomas", "Tomas"),
    makeReference("wind", "Storm wind", { kind: "audio", file: "wind.wav" }),
  ];

  it("detects numbered media tags and matches names on the same line regardless of shelf order", () => {
    const parsed = parseStory(STORY_MARKDOWN);
    const tags = findMediaTags(parsed);

    expect(tags).toEqual([
      { tag: "<Picture 1>", kind: "image", number: 1, promptCount: 3 },
      { tag: "<Picture 2>", kind: "image", number: 2, promptCount: 2 },
      { tag: "<Picture 3>", kind: "image", number: 3, promptCount: 1 },
    ]);
    // Shelf order is [Lin, Mara, Tomas], while the text names Mara=1, Tomas=2, Lin=3.
    expect(guessTagMapping(parsed, tags, references)).toEqual({
      "<Picture 1>": "mara",
      "<Picture 2>": "tomas",
      "<Picture 3>": "lin",
    });
  });

  it("falls back to unclaimed shelf order when tag lines contain no reference names", () => {
    const parsed = parseStory(
      "### 1. Harbor\n```\nShow <Picture 1>, <Picture 2>, and <Audio 1>.\n```",
    );
    const tags = findMediaTags(parsed);

    expect(guessTagMapping(parsed, tags, references)).toEqual({
      "<Picture 1>": "lin",
      "<Picture 2>": "mara",
      "<Audio 1>": "wind",
    });
  });

  it("rewrites mapped tags to @mentions, plugs only each scene's references, and keeps unmapped tags", () => {
    const parsed = parseStory(STORY_MARKDOWN);
    const items = itemsFromParsedStory(parsed, {
      workflowId: "w1",
      groups: presetSlots(makePreset()),
      references,
      tagMapping: { "<Picture 1>": "mara", "<Picture 3>": "lin" },
    });

    expect(
      items.map((item) => (item.type === "part" ? `PART:${item.name}` : `SCENE:${item.title}`)),
    ).toEqual([
      "PART:INTRO",
      "SCENE:Title — Harbor Watch",
      "PART:CHAPTER 1 — THE ARRIVAL",
      "SCENE:First Bell",
      "SCENE:Changing Tide",
      "PART:OUTRO",
      "SCENE:The End — Harbor Watch",
    ]);

    const intro = items[1];
    const firstBell = items[3];
    if (intro.type !== "prompt" || firstBell.type !== "prompt") {
      throw new Error("Expected prompt items");
    }
    // <Picture 1> mapped to @Mara; <Picture 2> left unmapped and stays literal.
    expect(intro.text).toContain("Mara from @Mara,");
    expect(intro.text).toContain("Tomas from <Picture 2>,");
    expect(intro.references).toEqual({ "Image 1": "mara" });

    // First Bell plugs only Mara and Lin into Image 1 and Image 2.
    expect(firstBell.text).toContain("Mara from @Mara.");
    expect(firstBell.text).toContain("Lin from @Lin.");
    expect(firstBell.references).toEqual({ "Image 1": "mara", "Image 2": "lin" });
  });

  it("pads a rewritten @mention when immediately followed by a word character", () => {
    expect(applyTagMapping("<Picture 1>close", { "<Picture 1>": "mara" }, references)).toBe(
      "@Mara close",
    );
  });
});
