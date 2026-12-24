import { describe, expect, it } from "vite-plus/test";
import { isEditableTarget } from "./isEditableTarget";

function input(type: string): HTMLInputElement {
  const element = document.createElement("input");
  element.type = type;
  return element;
}

function customSlider(): HTMLElement {
  const element = document.createElement("div");
  element.setAttribute("role", "slider");
  return element;
}

describe("isEditableTarget", () => {
  it("keeps every key for a text field", () => {
    for (const key of ["2", "e", "ArrowLeft"]) {
      expect(isEditableTarget({ target: input("text"), key })).toBe(true);
    }
  });

  it.each([
    ["a range input", () => input("range")],
    ["a custom slider", customSlider],
  ])("leaves %s only the keys that move it", (_name, make) => {
    for (const key of ["ArrowLeft", "ArrowUp", "Home", "End", "PageUp", "PageDown"]) {
      expect(isEditableTarget({ target: make(), key })).toBe(true);
    }
    for (const key of ["2", "e", " ", "Delete"]) {
      expect(isEditableTarget({ target: make(), key })).toBe(false);
    }
  });
});
