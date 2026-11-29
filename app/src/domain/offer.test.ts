import { describe, expect, it } from "vitest";
import { STARTING_BRIEF } from "./brief";
import { answerText, cardFromBrief, convenientTimeText, introNote, MAX_INTRO_NOTE_LENGTH, offerText } from "./offer";

// The offer's text and what «Стал учеником» takes from the brief (#340).
// The answers are synthetic.

const brief = {
  questions: [...STARTING_BRIEF, { id: "own-1", key: null, text: "Как относится к английскому?", options: [] }],
  answers: {
    goals: { choices: ["Разговорный английский"], note: "Говорить без страха" },
    measure: { choices: [], note: "Отвечает на уроке" },
    pains: { choices: ["Стесняется говорить"], note: "" },
    school: { choices: [], note: "Путает времена" },
    interests: { choices: [], note: "Динозавры" },
    "own-1": { choices: [], note: "Любит песни" },
  },
  convenientTime: { timeZone: "Europe/Moscow" as const, days: ["Вт" as const, "Чт" as const], ranges: [{ from: "16:00", to: "19:00" }] },
};

describe("the brief on the student's card", () => {
  it("joins the ticked choices and the note of an answer", () => {
    expect(answerText({ choices: ["Игры", "Спорт"], note: " футбол " })).toBe("Игры, Спорт, футбол");
    expect(answerText({ choices: [], note: "" })).toBe("");
    expect(answerText(undefined)).toBe("");
  });

  it("gives «Интересы», «Цель семьи» with the main measure, and «Пробелы» from the pains and the school", () => {
    expect(cardFromBrief(brief)).toEqual({
      interests: "Динозавры",
      familyGoal: "Разговорный английский, Говорить без страха\nГлавная метрика: Отвечает на уроке",
      gaps: "Стесняется говорить\nПутает времена",
    });
  });

  it("leaves a field empty when its questions are unanswered or removed from the template", () => {
    expect(cardFromBrief({ ...brief, questions: [STARTING_BRIEF[0]!], answers: {} })).toEqual({ interests: null, familyGoal: null, gaps: null });
  });

  it("writes the whole brief, «Удобное время» and the intro's outcome into the note", () => {
    expect(introNote(brief, { level: "A1", notes: "Хорошо понимает на слух" })).toBe(
      [
        "Бриф вводного",
        "Цели: Разговорный английский, Говорить без страха",
        "Главная метрика: Отвечает на уроке",
        "Боли: Стесняется говорить",
        "Проблемы в школе: Путает времена",
        "Интересы ребёнка: Динозавры",
        "Как относится к английскому?: Любит песни",
        "Удобное время: Вт, Чт · 16:00–19:00 (Москва)",
        "Итог вводного: A1. Хорошо понимает на слух",
      ].join("\n"),
    );
    expect(introNote(null, { level: null, notes: null })).toBe("Бриф вводного");
  });

  it("cuts a note longer than a teacher's note may be, so it stays editable", () => {
    const note = introNote(null, { level: "A1", notes: "а".repeat(MAX_INTRO_NOTE_LENGTH * 2) });
    expect(note).toHaveLength(MAX_INTRO_NOTE_LENGTH);
    expect(note.endsWith("…")).toBe(true);
  });

  it("says nothing of «Удобное время» when it is empty", () => {
    expect(convenientTimeText({ timeZone: "Europe/Moscow", days: [], ranges: [] })).toBe("");
    expect(convenientTimeText({ timeZone: "Asia/Novosibirsk", days: ["Сб"], ranges: [] })).toBe("Сб (Новосибирск)");
  });
});

describe("the offer's text for a messenger", () => {
  it("lists what is filled in and ends with the link", () => {
    const text = offerText(
      "Маша",
      { noticed: "Понимает на слух", level: "A2", plan: "Два раза в неделю", price: 1000, priceNote: "Цена закреплена на полгода", slots: ["вторник 17:00", "четверг 17:00"] },
      "https://example.test/o#token",
    );
    expect(text).toBe(
      [
        "Предложение по занятиям — Маша",
        "Что я заметила: Понимает на слух",
        "Уровень: A2",
        "План: Два раза в неделю",
        "Цена: 1000 ₽ за занятие",
        "Цена закреплена на полгода",
        "Время, которое я предлагаю: вторник 17:00; четверг 17:00",
        "Подробнее: https://example.test/o#token",
      ].join("\n"),
    );
    expect(offerText("Маша", { noticed: null, level: null, plan: null, price: null, priceNote: null, slots: [] }, "u")).toBe("Предложение по занятиям — Маша\nПодробнее: u");
  });
});
