import { filledItems, goal, LANDING_SIGN_UP, type LandingContent, lines, paragraphs, shownBlocks } from "@/domain/landing";

// The landing (#435) as `/` and the preview show it. One layout from a 360 px
// phone up: blocks stack in one column and go into two or three from 768 px;
// the header's menu hides on a phone and «Пробный урок» stays. Blocks
// alternate white and tinted grounds; an empty block is left out.

const wrap = "mx-auto w-full max-w-6xl px-4";
const section = "py-12 md:py-20";
const h2 = "text-[28px] font-extrabold leading-tight md:text-[38px]";
const cta =
  "inline-flex min-h-14 items-center justify-center rounded-full bg-landing-purple px-6 py-3 text-center text-[17px] font-extrabold leading-snug text-white hover:bg-landing-purple-hover";

function SignUp({ className = "" }: { className?: string }) {
  return (
    <a href="#signup" className={`${cta} ${className}`}>
      {LANDING_SIGN_UP}
    </a>
  );
}

function Check() {
  return (
    <svg aria-hidden="true" className="mt-1 shrink-0" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--landing-sea)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function LandingPage({ content }: { content: LandingContent }) {
  const shown = shownBlocks(content);
  const { header, first, about, price, final, footer } = content;
  const cards = filledItems(content.method.cards);
  const steps = filledItems(content.start.steps);
  const menu = [
    shown.method && { href: "#method", label: "Как я работаю" },
    shown.about && { href: "#about", label: "Обо мне" },
    shown.price && { href: "#price", label: "Цена" },
  ].filter((item): item is { href: string; label: string } => Boolean(item));
  const contacts = [
    footer.telegram && { href: footer.telegram, label: "Telegram" },
    footer.instagram && { href: footer.instagram, label: "Instagram" },
    footer.email && { href: `mailto:${footer.email}`, label: footer.email },
  ].filter((item): item is { href: string; label: string } => Boolean(item));

  return (
    <div className="landing">
      <header className="sticky top-0 z-10 border-b border-landing-line bg-white/95">
        <div className={`${wrap} flex items-center justify-between gap-4 py-3`}>
          <a href="#top" className="flex min-w-0 flex-col text-landing-ink no-underline">
            <span className="truncate text-[17px] font-extrabold leading-snug">{header.name}</span>
            {header.tagline && <span className="truncate text-[13px] font-bold text-landing-deep-sea">{header.tagline}</span>}
          </a>
          {menu.length > 0 && (
            <nav aria-label="Разделы страницы" className="hidden items-center gap-6 text-[15px] font-bold md:flex">
              {menu.map((item) => (
                <a key={item.href} href={item.href} className="text-landing-ink no-underline hover:text-landing-purple">
                  {item.label}
                </a>
              ))}
            </nav>
          )}
          <a href="#signup" className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-landing-purple px-4 text-[15px] font-extrabold text-white hover:bg-landing-purple-hover">
            Пробный урок
          </a>
        </div>
      </header>

      <main>
        {shown.first && (
          <section id="top" className={`bg-landing-lavender ${section}`}>
            <div className={`${wrap} grid items-center gap-8 md:grid-cols-[3fr_2fr] md:gap-12`}>
              <div className="flex min-w-0 flex-col gap-5">
                <h1 className="text-[32px] font-black leading-[1.12] md:text-[52px]">{first.title}</h1>
                {first.subtitle && <p className="max-w-xl whitespace-pre-line text-[17px] md:text-[19px]">{first.subtitle}</p>}
                {first.slogan && <p className="font-extrabold italic text-landing-deep-sea">{first.slogan}</p>}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                  <SignUp />
                  {shown.method && (
                    <a href="#method" className="landing-link inline-flex min-h-11 items-center font-extrabold">
                      Как я работаю ↓
                    </a>
                  )}
                </div>
                {lines(first.trust).length > 0 && (
                  <ul className="flex flex-wrap gap-2">
                    {lines(first.trust).map((fact, i) => (
                      <li key={i} className="rounded-full border border-landing-line bg-white px-3.5 py-1.5 text-[14px] font-bold">
                        {fact}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {first.photo && (
                // eslint-disable-next-line @next/next/no-img-element -- served by the platform after a check, not by the image optimiser
                <img src={first.photo} alt="Фото первого экрана" className="mx-auto aspect-[4/5] w-full max-w-sm rounded-[32px] object-cover" />
              )}
            </div>
          </section>
        )}

        {shown.method && (
          <section id="method" className={`bg-white ${section}`}>
            <div className={`${wrap} flex flex-col gap-7`}>
              <h2 className={h2}>Как я работаю</h2>
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {cards.map((card, i) => (
                  <li key={i} className="flex flex-col gap-2.5 rounded-3xl border border-landing-line p-6">
                    <h3 className="text-[20px] font-black leading-snug">{card.title}</h3>
                    {card.text && <p className="whitespace-pre-line text-[16px]">{card.text}</p>}
                  </li>
                ))}
              </ul>
              <SignUp className="self-start" />
            </div>
          </section>
        )}

        {shown.about && (
          <section id="about" className={`bg-landing-mint ${section}`}>
            <div className={`${wrap} grid items-start gap-8 md:grid-cols-[2fr_3fr] md:gap-12`}>
              {about.photo && (
                // eslint-disable-next-line @next/next/no-img-element -- served by the platform after a check, not by the image optimiser
                <img src={about.photo} alt="Фото: обо мне" className="mx-auto aspect-square w-full max-w-xs rounded-full object-cover" />
              )}
              <div className="flex min-w-0 flex-col gap-4">
                {about.title && <h2 className={h2}>{about.title}</h2>}
                {paragraphs(about.text).map((part, i) => (
                  <p key={i} className="whitespace-pre-line">
                    {part}
                  </p>
                ))}
                {lines(about.facts).length > 0 && (
                  <ul className="flex flex-wrap gap-2">
                    {lines(about.facts).map((fact, i) => (
                      <li key={i} className="rounded-full bg-white px-3.5 py-1.5 text-[14px] font-bold">
                        {fact}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>
        )}

        {shown.start && (
          <section id="start" className={`bg-white ${section}`}>
            <div className={`${wrap} flex flex-col gap-7`}>
              <h2 className={h2}>Как начать</h2>
              <ol className="grid gap-4 md:grid-cols-3">
                {steps.map((step, i) => (
                  <li key={i} className="flex flex-col gap-2.5 rounded-3xl bg-landing-lavender p-6">
                    <span aria-hidden="true" className="flex size-11 items-center justify-center rounded-full bg-landing-purple text-[20px] font-black text-white">
                      {i + 1}
                    </span>
                    <h3 className="text-[20px] font-black leading-snug">{step.title}</h3>
                    {step.text && <p className="whitespace-pre-line text-[16px]">{step.text}</p>}
                  </li>
                ))}
              </ol>
            </div>
          </section>
        )}

        {shown.price && (
          <section id="price" className={`bg-landing-lavender ${section}`}>
            <div className={`${wrap} grid gap-6 md:grid-cols-[2fr_3fr]`}>
              <div className="flex min-w-0 flex-col gap-3 rounded-[28px] bg-landing-ink p-6 text-white md:p-10">
                <h2 className="text-[18px] font-extrabold text-landing-turquoise">Цена</h2>
                {price.amount && <p className="text-[40px] font-black leading-none md:text-[56px]">{price.amount}</p>}
                {price.unit && <p className="text-[18px] font-bold">{price.unit}</p>}
                {price.recommendation && <p className="whitespace-pre-line text-[16px]">{price.recommendation}</p>}
                {price.fixed && <p className="whitespace-pre-line text-[16px] font-extrabold text-landing-turquoise">{price.fixed}</p>}
                <a
                  href="#signup"
                  className="mt-auto inline-flex min-h-14 items-center justify-center self-start rounded-full bg-landing-turquoise px-6 py-3 text-center text-[17px] font-black leading-snug text-landing-ink"
                >
                  {LANDING_SIGN_UP}
                </a>
              </div>
              <div className="flex min-w-0 flex-col gap-5">
                {lines(price.goals).length > 0 && (
                  <div className="flex flex-col gap-2.5">
                    <h3 className="text-[20px] font-black">С чем обычно приходят</h3>
                    <ul className="grid gap-3 sm:grid-cols-2">
                      {lines(price.goals).map(goal).map((item, i) => (
                        <li key={i} className="rounded-[20px] bg-white p-4">
                          <p className="font-black">{item.title}</p>
                          {item.text && <p className="text-[15px]">{item.text}</p>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {lines(price.included).length > 0 && (
                  <div className="flex flex-col gap-2.5">
                    <h3 className="text-[20px] font-black">Что входит</h3>
                    <ul className="flex flex-col gap-2">
                      {lines(price.included).map((item, i) => (
                        <li key={i} className="flex gap-2.5">
                          <Check />
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {price.hours && <p className="whitespace-pre-line text-[15px] font-bold text-landing-deep-sea">{price.hours}</p>}
              </div>
            </div>
          </section>
        )}

        <section id="signup" className={`bg-landing-mint ${section}`}>
          <div className={`${wrap} flex flex-col items-start gap-4`}>
            {final.title && <h2 className={h2}>{final.title}</h2>}
            {final.text && <p className="whitespace-pre-line text-[19px] font-bold">{final.text}</p>}
            <SignUp />
          </div>
        </section>
      </main>

      <footer className="bg-landing-ink text-white">
        <div className={`${wrap} flex flex-wrap items-center justify-between gap-x-7 gap-y-3 py-8 text-[15px]`}>
          <span className="font-extrabold">{[header.name, header.tagline].filter(Boolean).join(" · ")}</span>
          <nav aria-label="Контакты" className="flex flex-wrap gap-x-6 gap-y-1">
            {contacts.map((item) => (
              <a key={item.href} href={item.href} className="inline-flex min-h-11 items-center text-landing-turquoise">
                {item.label}
              </a>
            ))}
            <a href="/policy" className="inline-flex min-h-11 items-center text-landing-turquoise">
              Политика обработки персональных данных
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
