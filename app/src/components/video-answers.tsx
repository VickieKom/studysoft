type Task = { prompt: string; answer: string | null; verdict: boolean | null };

const verdictText = (verdict: boolean | null) => (verdict === null ? "ждёт проверки" : verdict ? "верно" : "неверно");

/** A past lesson's «Ответы к видео» on the student's card (#462), folded: the tasks the student had under a video with their answers, kept when the video is taken off. */
export function VideoAnswers({ title, tasks }: { title: string; tasks: Task[] }) {
  const name = `Ответы к видео «${title}»`;
  return (
    <details className="w-full">
      <summary className="cursor-pointer text-green-600 hover:text-green-700">{name}</summary>
      <ol aria-label={name} className="mt-1 flex list-decimal flex-col gap-1 pl-5">
        {tasks.map((task, i) => (
          <li key={i}>
            {task.prompt} <span className="font-semibold">{task.answer ?? "Без ответа"}</span>
            <span className="text-text-secondary"> · {verdictText(task.verdict)}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
