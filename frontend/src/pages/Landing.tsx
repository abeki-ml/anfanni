import { ButtonLink } from '../components/ui'
import { usePageTitle } from '../lib/pageTitle'

// Plain, specific copy about what the product really does today (AGENT_BRIEF.md Sections 3 and 4).
// No statistics, testimonials or opportunity details are shown here on purpose (data honesty rule).

const problems = [
  {
    title: 'Where do I start?',
    text: 'Free lessons are everywhere. Àǹfààní recommends one track for you, and shows exactly why.',
  },
  {
    title: 'How do I prove it?',
    text: 'Finish a capstone project, get specific feedback, and your verified skills appear on your own portfolio page.',
  },
  {
    title: 'What is real?',
    text: 'Every opportunity shows its official link and the date a person last checked it. Anything unchecked stays hidden.',
  },
]

const features = [
  ['Five learning tracks', 'From beginner to advanced: Digital Marketing with AI, Data Analysis, AI Automation & Agents, AI Engineering and Machine Learning Engineering. Short notes, a quiz and a practice task in every lesson.'],
  ['An AI mentor and a roadmap', 'Ask any tech or career question. For opportunities and events it checks only listings a person has verified, and says so when there are none. It can also plan your weeks.'],
  ['A real mentor', 'Tap “Talk to a mentor” and WhatsApp opens with a short summary of your question already typed in.'],
  ['Opportunities and tech events', 'Grants, programmes, internships and events in Kwara, with a match score and what to learn to qualify.'],
  ['WhatsApp alerts', 'If you opt in, you hear about a strong match once it is verified. Reply STOP any time.'],
  ['Works on a phone', 'Every page is made for a small screen, and lessons have a text-only mode that saves data.'],
]

const steps = [
  ['Find', 'We find the announcement on the organiser’s own page.'],
  ['Check', 'A person compares every date and rule with that page.'],
  ['Publish', 'Only then does it appear, with its source link and the date we checked.'],
]

export default function Landing() {
  usePageTitle()
  return (
    <div className="flex flex-col gap-16 sm:gap-20">
      <section className="flex flex-col items-start gap-6 pt-4 sm:pt-8">
        <p className="text-sm font-medium text-muted">For young people in Kwara State</p>
        <h1 className="max-w-3xl text-3xl font-semibold leading-tight sm:text-4xl">
          Find real opportunities in Kwara. Learn the skills to get them.
        </h1>
        <p className="max-w-2xl text-base text-muted">
          Pick a digital skill track, build projects that prove it, and see grants, programmes, internships and tech events that
          a person has checked against the official source.
        </p>
        <div className="flex flex-wrap gap-3">
          <ButtonLink to="/auth?mode=signup">Create a free account</ButtonLink>
          <ButtonLink to="/demo" variant="secondary">
            Try the demo — no sign-up
          </ButtonLink>
          <ButtonLink to="/opportunities" variant="secondary">
            Browse opportunities
          </ButtonLink>
        </div>
      </section>

      <section aria-labelledby="problems-heading" className="flex flex-col gap-6">
        <h2 id="problems-heading" className="text-xl font-semibold">
          Three problems, one place
        </h2>
        <div className="grid gap-8 sm:grid-cols-3">
          {problems.map(({ title, text }) => (
            <div key={title} className="flex flex-col gap-2 border-t border-ink/60 pt-4">
              <h3 className="text-base font-semibold">{title}</h3>
              <p className="text-base text-muted">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="features-heading" className="flex flex-col gap-6">
        <h2 id="features-heading" className="text-xl font-semibold">
          What you can do
        </h2>
        <ul className="grid gap-x-10 sm:grid-cols-2">
          {features.map(([title, text]) => (
            <li key={title} className="flex flex-col gap-1 border-t border-line py-5">
              <h3 className="text-base font-semibold">{title}</h3>
              <p className="text-base text-muted">{text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="verify-heading" className="flex flex-col gap-6">
        <div className="flex max-w-2xl flex-col gap-2">
          <h2 id="verify-heading" className="text-xl font-semibold">
            Verified means a person checked it
          </h2>
          <p className="text-base text-muted">Fake offers spread fast on WhatsApp. This is how an opportunity reaches you:</p>
        </div>
        <ol className="grid gap-6 sm:grid-cols-3">
          {steps.map(([title, text], index) => (
            <li key={title} className="flex flex-col gap-1">
              <span className="text-sm font-medium text-brand">Step {index + 1}</span>
              <h3 className="text-base font-semibold">{title}</h3>
              <p className="text-base text-muted">{text}</p>
            </li>
          ))}
        </ol>
        <div>
          <ButtonLink to="/auth?mode=signup">Create a free account</ButtonLink>
        </div>
      </section>
    </div>
  )
}
