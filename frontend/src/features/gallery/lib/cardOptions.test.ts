import { describe, expect, it } from "vite-plus/test";
import {
  cardOptionsFromWire,
  cardOptionsToWire,
  DEFAULT_CARD_OPTIONS,
  readCardOptions,
} from "./cardOptions";

function mirrored(options: object) {
  localStorage.setItem("gallery-card-options", JSON.stringify(options));
  return readCardOptions();
}

describe("card actions in the card options", () => {
  it("default to what is done most from a card", () => {
    expect(DEFAULT_CARD_OPTIONS.cardActions).toEqual([
      "star",
      "edit",
      "copy_caption",
      "move_file",
      "delete",
    ]);
  });

  it("take the default when a mirror predates them", () => {
    expect(mirrored({ megapixels: false }).cardActions).toEqual(DEFAULT_CARD_OPTIONS.cardActions);
  });

  it("stay empty when empty was chosen", () => {
    expect(mirrored({ cardActions: [] }).cardActions).toEqual([]);
  });

  it("drop what the build does not know and follow the catalog's order", () => {
    expect(mirrored({ cardActions: ["delete", "launch", "open"] }).cardActions).toEqual([
      "open",
      "delete",
    ]);
  });

  it("round-trip through the wire format", () => {
    const options = { ...DEFAULT_CARD_OPTIONS, cardActions: ["rename_file" as const] };

    expect(cardOptionsFromWire(cardOptionsToWire(options))).toEqual(options);
  });
});
