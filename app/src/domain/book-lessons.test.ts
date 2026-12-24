import { describe, expect, it } from "vitest";
import { coveredLabels, coveredText, lessonAfter } from "./book-lessons";

const LABELS = ["Unit 1 · 1.1", "Unit 1 · 1.2", "Unit 1 · Read; write", "Unit 1 · Read"];

describe("the covered lessons as text", () => {
  it("is read back as the same lessons, one or several, with the separator in a title too", () => {
    for (const covered of [["Unit 1 · 1.1"], ["Unit 1 · 1.1", "Unit 1 · 1.2"], ["Unit 1 · Read; write", "Unit 1 · 1.2"], ["Unit 1 · Read", "Unit 1 · 1.2"]]) {
      expect(coveredLabels(coveredText(covered)!, LABELS)).toEqual(covered);
    }
    expect(coveredText([])).toBeNull();
  });

  it("is no lesson when a part of it is not in the book", () => {
    for (const typed of ["Unit 1", "Unit 1 · 1.1; songs", "songs; Unit 1 · 1.1", "Unit 1 · 1.1; "]) expect(coveredLabels(typed, LABELS)).toEqual([]);
  });
});

it("the lesson after one is the next in the book, the last at the end, the first for none", () => {
  const book = [{ id: "a" }, { id: "b" }, { id: "c" }];
  expect(["a", "b", "c", undefined, "gone"].map((id) => lessonAfter(book, id)?.id)).toEqual(["b", "c", "c", "a", "a"]);
  expect(lessonAfter([], "a")).toBeUndefined();
});
