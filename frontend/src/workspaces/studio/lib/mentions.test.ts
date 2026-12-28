import { describe, expect, it } from "vite-plus/test";
import { makePrompt, makeReference, makeStory } from "@/test/studio";
import {
  changeEnd,
  mentionedIn,
  nameFromFile,
  nameProblem,
  openMention,
  renameReference,
  textRuns,
} from "./mentions";
import { promptsOf } from "./story";

const mara = makeReference("mara", "Mara");
const voice = makeReference("voice", "Mara's voice", { kind: "audio", file: "voice.wav" });
const lamp = makeReference("lamp", "Lamp (old)");
const all = [mara, voice, lamp];

describe("names in a prompt", () => {
  it("are found whole, the longest first and in any case", () => {
    const text = "@mara asks in @Mara's voice, near the @Lamp (old). Not @Marathon.";

    expect(mentionedIn(text, all).map(({ id }) => id)).toEqual(["mara", "voice", "lamp"]);
    expect(
      textRuns(text, all)
        .map((run) => run.text)
        .join(""),
    ).toBe(text);
  });

  it("follow a reference's new name, and no other's", () => {
    const story = makeStory({
      references: all,
      items: [makePrompt("p", { text: "@Mara, then @Mara's voice." }), makePrompt("q")],
    });
    const changed = renameReference("mara", "Ada")(story);

    expect(promptsOf(changed)[0].text).toBe("@Ada, then @Mara's voice.");
    expect(changed.references[0].name).toBe("Ada");
    expect(changed.items[1]).toBe(story.items[1]);
  });
});

describe("a reference's name", () => {
  it("comes from its file and is told apart from the others", () => {
    expect(nameFromFile("mara_portrait-01.png", [])).toBe("Mara portrait 01");
    expect(nameFromFile("mara.png", ["Mara", "mara 2"])).toBe("Mara 3");
    expect(nameFromFile("@.png", [])).toBe("Reference");
  });

  it("is refused when prompts could not tell it", () => {
    expect(nameProblem("Mara", "mara", all)).toBeNull();
    expect(nameProblem(" mara ", "lamp", all)).toBe("Another reference has this name.");
    expect(nameProblem("  ", "lamp", all)).not.toBeNull();
    expect(nameProblem("a@b", "lamp", all)).not.toBeNull();
  });
});

describe("changeEnd", () => {
  it("finds where a text was changed last", () => {
    expect(changeEnd("At the quay.", "At dawn on the quay.")).toBe(10);
    expect(changeEnd("At dawn on the quay.", "At the quay.")).toBe(2);
    expect(changeEnd("Quay", "Quay at night")).toBe(13);
  });
});

describe("openMention", () => {
  it("reads what is typed after an @ that starts a word", () => {
    expect(openMention("With @Ma", 8)).toEqual({ start: 5, query: "ma" });
    expect(openMention("@", 1)).toEqual({ start: 0, query: "" });
    expect(openMention("mail@home", 9)).toBeNull();
    expect(openMention("no name here", 5)).toBeNull();
  });
});
