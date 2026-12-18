// The AI Career Guide: a chat that recommends tracks and answers questions about careers.

import { ChatBox } from '../components/ChatBox'
import { MentorButton } from '../components/Mentor'
import { Notice, PageHeader } from '../components/ui'
import { sendGuide } from '../lib/api'

export default function Guide() {
  return (
    <>
      <PageHeader
        title="Career Guide"
        subtitle="Ask about tracks, skills and careers. It answers from Àǹfààní's own lessons and verified opportunities, and tells you when it is not sure."
      />
      <div className="flex max-w-3xl flex-col gap-6">
        <ChatBox
          tall
          context="guide"
          send={sendGuide}
          label="Career Guide"
          placeholder="Ask a question, for example: which track suits me?"
          intro={<p>Try one of these, or ask your own question.</p>}
          suggestions={[
            'Which track should I start with if I only have a phone?',
            'What does a data analyst do every day?',
            'What do I need to learn to build AI apps?',
            'What verified opportunities are open right now?',
          ]}
          footer={<MentorButton />}
        />
        <Notice>The Guide is an AI and can be wrong. For a decision that matters, talk to a mentor.</Notice>
      </div>
    </>
  )
}
