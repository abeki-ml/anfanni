// Privacy notice (AGENT_BRIEF.md Section 14). DRAFT: Faridat should read and approve this wording.
// It describes only what the app does TODAY, and says clearly what comes with later features.

import { Card, PageHeader } from '../components/ui'

const sections: { title: string; body: string[] }[] = [
  {
    title: 'What we collect today',
    body: [
      'Your name, your email address and your password. (Your password is handled by our login service, Supabase. We never see it.)',
      'Your age range, your highest education and, if you choose, your Local Government Area.',
      'Your WhatsApp number, only if you choose to give it.',
      'Your choices about WhatsApp alerts, and the time you made them. We also record that you accepted this notice, and when.',
    ],
  },
  {
    title: 'What we will collect with later features',
    body: [
      'Your learning progress and quiz scores, the projects you submit and the feedback on them, and what you ask the AI Career Guide and tutor. We will update this notice before those features start collecting anything.',
    ],
  },
  {
    title: 'Why we collect it',
    body: [
      'To create your account, to recommend learning and opportunities that fit you, and, only if you tick the box, to send you WhatsApp alerts about matching opportunities and tech events.',
      'We try to follow the principles of the Nigeria Data Protection Act 2023: collect only what we need, explain why, and ask for your consent.',
    ],
  },
  {
    title: 'Who can see it',
    body: [
      'Your WhatsApp number is never shown to other learners or on any public page.',
      'The people who run Àǹfààní can see the account details needed to run the service, and totals (for example, how many people signed up). They do not show your details to other learners.',
      'Our services see your data in order to run the site: Supabase hosts the login and the database. When those features arrive, the AI provider (Groq) will receive learning questions with personal details removed where possible, and Meta’s WhatsApp service will deliver the alerts you chose.',
    ],
  },
  {
    title: 'Your choices',
    body: [
      'You can switch WhatsApp alerts and event alerts on or off at any time on your Profile page. Switching them off takes effect immediately. When alerts start, replying STOP to a message will also switch them off.',
      'A “Delete my account” button that removes your profile, progress, submissions and phone number is planned for a later phase.',
    ],
  },
]

export default function Privacy() {
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Privacy notice" subtitle="Plain English: what we collect, why, and your choices." />
      <div className="flex flex-col gap-4">
        {sections.map((section) => (
          <Card key={section.title}>
            <h2 className="text-xl font-semibold">{section.title}</h2>
            <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-muted marker:text-ink">
              {section.body.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Card>
        ))}
        <p className="text-sm text-muted">Last updated: 18 December 2026.</p>
      </div>
    </div>
  )
}
