import { Compass, FolderKanban, SearchCheck } from 'lucide-react'
import { Badge, ButtonLink, Card } from '../components/ui'
import { usePageTitle } from '../lib/pageTitle'

// The three gaps and the product parts come from AGENT_BRIEF.md Sections 3 and 4.
// No statistics or opportunity details are shown here on purpose (data honesty rule).

const gaps = [
  {
    icon: Compass,
    title: 'Where do I start?',
    text: 'Free content is everywhere, but it is hard to know which skill to learn first, in what order, and what is enough to get hired.',
  },
  {
    icon: FolderKanban,
    title: 'How do I prove it?',
    text: 'Certificates are easy to collect. Employers and clients want proof of real work: projects and a portfolio.',
  },
  {
    icon: SearchCheck,
    title: 'Where are the real opportunities?',
    text: 'Grants, programmes and internships are scattered across news sites and WhatsApp forwards, and fake offers are common.',
  },
]

const features = [
  ['Learning tracks', 'AI Engineering, Machine Learning Engineering and Data Analysis, with video, short notes, quizzes and practical tasks.'],
  ['AI Career Guide', 'Tell it what you already know. It recommends a track and a starting point, and shows its reasons.'],
  ['A real mentor', 'When the AI is not enough, chat with a human mentor on WhatsApp, with a short summary already typed in.'],
  ['Projects and portfolio', 'Build a capstone project, get specific AI feedback, and let your portfolio page build itself from the projects you pass.'],
  ['Verified Opportunities Hub', 'Grants, programmes, internships and tech events in Kwara, each with its official source and the date it was last checked.'],
  ['WhatsApp alerts', 'If you opt in, you hear about matching opportunities as soon as they are verified.'],
]

export default function Landing() {
  usePageTitle()
  return (
    <div className="flex flex-col gap-14">
      <section className="flex flex-col items-start gap-5 pt-4">
        <Badge variant="phase">Early preview: some pages are still being built</Badge>
        <h1 className="max-w-3xl text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
          From “where do I start?” to a portfolio and <span className="text-brand">verified opportunities</span>.
        </h1>
        <p className="max-w-2xl text-lg text-muted">
          Àǹfààní helps young people in Kwara State learn in-demand digital skills, prove them with real projects, and find
          opportunities that are checked by a person before you see them.
        </p>
        <div className="flex flex-wrap gap-3">
          <ButtonLink to="/auth?mode=signup">Get started</ButtonLink>
          <ButtonLink to="/opportunities" variant="secondary">
            Browse opportunities
          </ButtonLink>
        </div>
      </section>

      <section aria-labelledby="gaps-heading" className="flex flex-col gap-4">
        <h2 id="gaps-heading" className="text-2xl font-bold">
          Three gaps we close
        </h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {gaps.map(({ icon: Icon, title, text }) => (
            <Card key={title} className="flex flex-col gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand/10 text-brand">
                <Icon aria-hidden="true" className="h-6 w-6" />
              </span>
              <h3 className="text-lg font-semibold">{title}</h3>
              <p className="text-muted">{text}</p>
            </Card>
          ))}
        </div>
      </section>

      <section aria-labelledby="features-heading" className="flex flex-col gap-4">
        <h2 id="features-heading" className="text-2xl font-bold">
          What you get
        </h2>
        <ul className="grid gap-4 sm:grid-cols-2">
          {features.map(([title, text]) => (
            <li key={title}>
              <Card className="h-full">
                <h3 className="text-lg font-semibold">{title}</h3>
                <p className="mt-1 text-muted">{text}</p>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-2xl bg-navy p-6 text-white sm:p-8">
        <h2 className="text-2xl font-bold">Verified means checked by a person</h2>
        <p className="mt-2 max-w-2xl text-white/85">
          Only opportunities that have been checked against their official source are shown. Each one shows its source link
          and the date it was last checked.
        </p>
      </section>
    </div>
  )
}
