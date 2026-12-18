// The AI Career Guide: a chat that recommends tracks and answers questions about careers.

import { ChatBox } from '../components/ChatBox'
import { MentorButton } from '../components/Mentor'
import { ButtonLink, Card, Notice, PageHeader } from '../components/ui'
import { streamGuide } from '../lib/api'

export default function Guide() {
  return (
    <>
      <PageHeader
        title="Career Guide"
        subtitle="Ask any question about tech, learning or careers. For opportunities and events it checks only listings a person has verified, and tells you when it finds nothing."
      />
      <div className="flex max-w-3xl flex-col gap-6">
        <ChatBox
          tall
          context="guide"
          send={streamGuide}
          label="Career Guide"
          placeholder="Ask a question, for example: which track suits me?"
          intro={<p>Try one of these, or ask your own question.</p>}
          suggestions={[
            'Which track should I start with if I only have a phone?',
            'What does a data analyst do every day?',
            'What do I need to learn to build AI apps?',
            'Are there any internships open right now?',
            'Any tech events happening this week?',
          ]}
          footer={<MentorButton />}
        />
        <Card className="flex flex-col items-start gap-2">
          <h2 className="text-base font-semibold">Want a plan, not just answers?</h2>
          <p className="text-sm text-muted">Tell us your goal, skills, hours a week and device. The AI builds a week-by-week roadmap you can tick off.</p>
          <ButtonLink to="/roadmap" variant="secondary" size="sm">
            My roadmap
          </ButtonLink>
        </Card>
        <Notice>The Guide is an AI and can be wrong. For a decision that matters, talk to a mentor.</Notice>
      </div>
    </>
  )
}
