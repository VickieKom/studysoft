"use client";

import { useRef, useState } from "react";
import { overlapWarning } from "@/domain/schedule";
import { routerClient } from "./router-client";

type At = { studentId: string; date: string; time: string; durationMinutes: number; exceptLessonId?: string };

/**
 * The overlap warning while a time is being chosen (#81): «в это время уже
 * урок с …», or null. Only the latest check counts, so a slow answer for a
 * time already changed never shows. It only warns: saving stays allowed.
 */
export function useOverlapWarning(): [string | null, (at: At) => void] {
  return useLatestWarning<At>(
    (at) => Boolean(at.studentId),
    (at) => routerClient.teacher.schedule.overlaps.query({ ...at, durationMinutes: at.durationMinutes as 45 | 60 | 90 }),
  );
}

type IntroAt = { date: string; time: string; durationMinutes: number };

/** The same warning for «Записать на вводный» (#383): the time is the teacher's, the request's child may have no card. */
export function useIntroOverlapWarning(requestId: string): [string | null, (at: IntroAt) => void] {
  return useLatestWarning<IntroAt>(
    () => true,
    (at) => routerClient.teacher.requests.introOverlaps.query({ id: requestId, ...at }),
  );
}

function useLatestWarning<T extends { date: string; time: string }>(ready: (at: T) => boolean, ask: (at: T) => Promise<{ names: string[] }>): [string | null, (at: T) => void] {
  const [warning, setWarning] = useState<string | null>(null);
  const latest = useRef(0);

  function check(at: T) {
    const request = ++latest.current;
    if (!ready(at) || !at.date || !/^\d{2}:\d{2}$/.test(at.time)) return setWarning(null);
    ask(at)
      .then(({ names }) => {
        if (request === latest.current) setWarning(names.length > 0 ? overlapWarning(names) : null);
      })
      .catch(() => {
        if (request === latest.current) setWarning(null);
      });
  }

  return [warning, check];
}
