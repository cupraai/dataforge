import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { collapseDiffLines, diffCaptionWords } from "@/entities/caption/captionWordDiff";
import {
  CaptionDiffSplit,
  CaptionDiffStat,
  CaptionDiffView,
  CaptionWordDiff,
} from "./CaptionWordDiff";

function view(before: string, after: string, layout: "inline" | "split" = "inline") {
  return render(
    <CaptionDiffView
      segments={diffCaptionWords(before, after)}
      layout={layout}
      emptySideLabel="No caption"
    />,
  ).container;
}

describe("CaptionDiffView", () => {
  it("tints only the words of a change, leaving its edge spaces unmarked", () => {
    const container = view("a small brown dog", "a brown dog");

    expect(container.querySelector("del")?.textContent).toBe("small");
    expect(container.querySelector("p")?.textContent).toBe("a small brown dog");
  });

  it("sets the second half of a flush swap apart, but not a later insertion", () => {
    const container = view("a red dog runs", "a blue dog runs fast");

    const [swapped, appended] = container.querySelectorAll("ins");
    expect(swapped).toHaveTextContent("blue");
    expect(swapped).toHaveClass("caption-diff__added--flush");
    expect(appended).toHaveTextContent("fast");
    expect(appended).not.toHaveClass("caption-diff__added--flush");
  });

  it("gives a changed line break a visible stand-in without altering the text", () => {
    const container = view("a dog\nin a field", "a dog in a field");

    const removed = container.querySelector("del");
    expect(removed?.querySelector(".caption-diff__break")).not.toBeNull();
    expect(removed?.textContent).toBe("\n");
    expect(container.querySelector("ins .caption-diff__break")).toBeNull();
  });

  it("marks each line of a change spanning several, leaving breaks and indents unmarked", () => {
    const container = view('{\n  "a": 1\n}', '{\n  "a": 1,\n  "b": {\n    "c": 2\n  }\n}');

    const marks = [...container.querySelectorAll("ins")].map((mark) => mark.textContent);
    expect(marks).toEqual([",", '"b": {', '"c": 2', "}"]);
    expect(container.querySelector("p")?.textContent).toBe(
      '{\n  "a": 1,\n  "b": {\n    "c": 2\n  }\n}',
    );
  });

  it("sets a JSON caption in the code font, in either layout, but never an error message", () => {
    const segments = diffCaptionWords('{"a": 1}', '{"a": 2}');
    const inline = render(<CaptionDiffView segments={segments} json />).container;
    expect(inline.querySelector("p")).toHaveClass("caption-diff--json");

    const split = render(<CaptionDiffView segments={segments} layout="split" json />).container;
    for (const side of split.querySelectorAll("p")) expect(side).toHaveClass("caption-diff--json");

    const failed = render(
      <CaptionDiffSplit beforeError json before="Could not read it." after='{"a": 1}' />,
    ).container;
    const [error, after] = failed.querySelectorAll("p");
    expect(error).not.toHaveClass("caption-diff--json");
    expect(after).toHaveClass("caption-diff--json");

    expect(view("a red dog", "a blue dog").querySelector("p")).not.toHaveClass(
      "caption-diff--json",
    );
  });

  it("marks a line break a one-line change joins or splits, but not whole lines' own", () => {
    const joined = view("a big\ndog", "a dog");
    const [word, lineBreak] = joined.querySelectorAll("del");
    expect(word.textContent).toBe("big");
    expect(lineBreak.querySelector(".caption-diff__break")).not.toBeNull();
    expect(joined.querySelector("p")?.textContent).toBe("a big\ndog");

    const removedLine = view("a red car\na blue car\na green car", "a red car\na green car");
    expect([...removedLine.querySelectorAll("del")].map((mark) => mark.textContent)).toEqual([
      "a blue car",
    ]);
    expect(removedLine.querySelector(".caption-diff__break")).toBeNull();
  });

  it("leaves spaces that replace a line break untinted, beside the break's stand-in", () => {
    const container = view("a dog\nruns", "a dog runs");

    expect(container.querySelectorAll("del, ins")).toHaveLength(1);
    expect(container.querySelector("del .caption-diff__break")).not.toBeNull();
    expect(container.querySelector("p")?.textContent).toBe("a dog\n runs");
  });

  it("shows one gap on the side a collapsed removal leaves out, not two in a row", () => {
    const lines = ["one", "two", "three", "gone", "four", "five", "six"];
    const segments = collapseDiffLines(
      diffCaptionWords(lines.join("\n"), lines.filter((line) => line !== "gone").join("\n")),
      0,
    );
    const { container } = render(<CaptionDiffView segments={segments} layout="split" />);

    const [before, after] = container.querySelectorAll("p");
    expect(before.textContent).toBe("…\ngone\n…");
    expect(after.textContent).toBe("…");
  });

  it("stacks two captions that share nothing instead of interleaving them", () => {
    const container = view("a dog", "two cats");

    expect(container.querySelector("p")).toHaveClass("caption-diff--rewrite");
    expect(container.querySelector("del")).toHaveTextContent("a dog");
    expect(container.querySelector("ins")).toHaveTextContent("two cats");
  });

  it("keeps each side of a split view to its own text and changes", () => {
    const container = view("a red dog", "a blue dog", "split");

    const [before, after] = container.querySelectorAll("p");
    expect(before.textContent).toBe("a red dog");
    expect(before.querySelector("ins")).toBeNull();
    expect(after.textContent).toBe("a blue dog");
    expect(after.querySelector("del")).toBeNull();
  });

  it("labels an empty side of a split view", () => {
    const container = view("", "a dog", "split");

    const [before, after] = container.querySelectorAll("p");
    expect(before).toHaveTextContent("No caption");
    expect(after.textContent).toBe("a dog");
  });
});

describe("CaptionDiffStat", () => {
  it("counts the words each side alone has and names them in its tooltip", async () => {
    render(
      <CaptionDiffStat
        segments={diffCaptionWords("a red dog", "a big blue dog")}
        addedVerb="restored"
      />,
    );

    const stat = screen.getByText("−1").parentElement!;
    expect(stat).toHaveTextContent("−1+2");
    fireEvent.mouseEnter(stat.parentElement!);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "1 word removed, 2 words restored",
    );
  });

  it("renders nothing for identical captions", () => {
    const { container } = render(<CaptionDiffStat segments={diffCaptionWords("a dog", "a dog")} />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe("CaptionWordDiff", () => {
  it("explains its tints and sums up the change above the text", () => {
    render(
      <CaptionWordDiff
        before="a red dog"
        after="a blue dog"
        legend={{ removed: "Only in this caption", added: "From the backup" }}
      />,
    );

    expect(screen.getByText("Only in this caption")).toBeInTheDocument();
    expect(screen.getByText("From the backup")).toBeInTheDocument();
    expect(screen.getByText("−1").parentElement).toHaveTextContent("−1+1");
    expect(screen.getByText("red").tagName).toBe("DEL");
  });
});
