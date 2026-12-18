// Privacy notice (AGENT_BRIEF.md Section 14). DRAFT: Faridat should read and approve this wording.
// It describes what the app does TODAY. If a feature changes what is collected, change this text in the same step.

import { PageHeader } from '../components/ui'

const sections: { title: string; body: string[] }[] = [
  {
    title: 'What we collect',
    body: [
      'Your name, your email address and your password. (Your password is handled by our login service, Supabase. We never see it.)',
      'Your age range, your highest education and, if you choose, your Local Government Area.',
      'Your WhatsApp number, only if you choose to give it. We also keep your alert choices and the time you made them, and that you accepted this notice, and when.',
      'Your learning progress and quiz scores, the projects you submit (a link and a write-up) and the feedback on them.',
      'What you tell the onboarding form about your skills, goals and interests, including any text you write about yourself.',
      'What you ask the AI mentor (the Career Guide and the lesson tutor), and the AI’s answers. We keep these so we can check that the AI behaves well.',
      'If you make a roadmap: your goal, the skills you list, your weekly hours and device, the plan the AI wrote, and which steps you ticked.',
      'When you tap “Talk to a mentor”: which mentor, and the short summary we wrote for you.',
    ],
  },
  {
    title: 'Why we collect it',
    body: [
      'To create your account, to recommend learning and opportunities that fit you, to review your projects, and, only if you tick the box, to send you WhatsApp alerts about matching opportunities and tech events.',
      'We try to follow the principles of the Nigeria Data Protection Act 2023: collect only what we need, explain why, and ask for your consent.',
    ],
  },
  {
    title: 'Who can see it',
    body: [
      'Your WhatsApp number is never shown to other learners, on any public page, or in the admin pages.',
      'Your portfolio is private until you switch it on. If you do, people with the link can see your name, a short bio, your verified skills and the projects you passed. Never your email or phone number.',
      'The people who run Àǹfààní can see your name, area, progress, project write-ups and mentor requests, so they can review work and help you. They do not show your details to other learners.',
      'Our services handle your data to run the site. Supabase hosts the login and the database. The AI provider (Groq) receives your questions, roadmap goals and project write-ups with phone numbers and email addresses removed first. Meta’s WhatsApp service delivers the alerts you chose. A mentor you contact sees what you send on WhatsApp, including your WhatsApp number.',
    ],
  },
  {
    title: 'Your choices',
    body: [
      'You can switch WhatsApp alerts and event alerts on or off at any time on your Profile page. Replying STOP to an alert also switches them off straight away.',
      'You can switch your portfolio on or off at any time on your Profile page.',
      'A “Delete my account” button is not built yet.',
    ],
  },
]

export default function Privacy() {
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Privacy notice" subtitle="Plain English: what we collect, why, and your choices." />
      <div className="flex flex-col gap-8">
        {sections.map((section) => (
          <section key={section.title} className="flex flex-col gap-3 border-t border-line pt-6">
            <h2 className="text-xl font-semibold">{section.title}</h2>
            <ul className="flex list-disc flex-col gap-2 pl-5 text-base text-muted marker:text-ink">
              {section.body.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
        ))}
        <p className="text-sm text-muted">Last updated: 18 December 2026.</p>
      </div>
    </div>
  )
}
