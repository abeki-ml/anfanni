// Phase 1 placeholder screens. Every route in the app loads, and each page that is
// not built yet says so clearly and names the phase that builds it
// (AGENT_BRIEF.md Section 16). Each page moves into its own file in its phase.

import { useParams } from 'react-router'
import {
  Briefcase,
  Compass,
  FolderKanban,
  GraduationCap,
  House,
  LogIn,
  ShieldCheck,
  Sparkles,
  UserRound,
  Rocket,
  type LucideIcon,
} from 'lucide-react'
import { Badge, ButtonLink, Card, EmptyState, PageHeader } from '../components/ui'

type ComingSoonProps = {
  title: string
  phase: string // e.g. "Phase 3"
  what: string // plain-English description of what will be on this page
  icon: LucideIcon
  detail?: string // extra line, e.g. the lesson id from the web address
}

function ComingSoon({ title, phase, what, icon: Icon, detail }: ComingSoonProps) {
  return (
    <>
      <PageHeader title={title} />
      <Card className="flex flex-col items-start gap-4">
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand/10 text-brand">
          <Icon aria-hidden="true" className="h-6 w-6" />
        </span>
        <Badge variant="phase">Coming in {phase}</Badge>
        <p className="max-w-2xl text-lg">{what}</p>
        {detail && <p className="text-muted">{detail}</p>}
        <ButtonLink to="/" variant="secondary">
          Back to the home page
        </ButtonLink>
      </Card>
    </>
  )
}

export const Auth = () => (
  <ComingSoon
    title="Log in or sign up"
    phase="Phase 2"
    icon={LogIn}
    what="Sign up with your email, add your WhatsApp number, and choose whether you want opportunity alerts on WhatsApp."
  />
)

export const Onboarding = () => (
  <ComingSoon
    title="Tell us about you"
    phase="Phase 5"
    icon={Compass}
    what="A short form about what you already know and what you want. The Career Guide then recommends a track and shows why."
  />
)

export const Dashboard = () => (
  <ComingSoon
    title="Dashboard"
    phase="Phase 3"
    icon={House}
    what="Your progress, your next lesson, and later the tech events happening in Ilorin this week."
  />
)

export const Guide = () => (
  <ComingSoon
    title="Career Guide"
    phase="Phase 4"
    icon={Sparkles}
    what="Chat with the AI Career Guide about tracks and careers. When you need a person, tap “Talk to a mentor”."
  />
)

export const Tracks = () => {
  const { slug } = useParams()
  return (
    <ComingSoon
      title={slug ? 'Learning track' : 'Learning tracks'}
      phase="Phase 3"
      icon={GraduationCap}
      what="AI Engineering, Machine Learning Engineering and Data Analysis, with modules and lessons."
      detail={slug ? `Track: ${slug}` : undefined}
    />
  )
}

export const Lesson = () => {
  const { id } = useParams()
  return (
    <ComingSoon
      title="Lesson"
      phase="Phase 3"
      icon={GraduationCap}
      what="An embedded video, short notes, a quiz and a box to ask the AI tutor."
      detail={`Lesson: ${id}`}
    />
  )
}

export const Project = () => {
  const { id } = useParams()
  return (
    <ComingSoon
      title="Capstone project"
      phase="Phase 6"
      icon={FolderKanban}
      what="The project brief, an AI build guide, and submission for an AI review against the rubric."
      detail={`Project: ${id}`}
    />
  )
}

export const Portfolio = () => {
  const { username } = useParams()
  return (
    <ComingSoon
      title="Portfolio"
      phase="Phase 6"
      icon={FolderKanban}
      what="A public page built from the projects a learner has passed, with their verified skills."
      detail={`Portfolio of: ${username}`}
    />
  )
}

export const Opportunities = () => (
  <ComingSoon
    title="Opportunities"
    phase="Phase 7"
    icon={Briefcase}
    what="Verified grants, programmes, internships and tech events in Kwara. Nothing is listed until a person has checked it against its official source."
  />
)

export const OpportunityDetail = () => {
  const { id } = useParams()
  return (
    <ComingSoon
      title="Opportunity details"
      phase="Phase 7"
      icon={Briefcase}
      what="Full details, eligibility, the official source link and the date it was last checked."
      detail={`Opportunity: ${id}`}
    />
  )
}

export const Profile = () => (
  <ComingSoon
    title="Your profile"
    phase="Phase 2"
    icon={UserRound}
    what="Your details and your settings, including the WhatsApp alert boxes you can switch on or off at any time."
  />
)

export const Admin = () => (
  <ComingSoon
    title="Admin"
    phase="Phase 7"
    icon={ShieldCheck}
    what="Only for the admin: verify opportunities, manage mentors and see impact stats. Access will be checked on the server, not just hidden in the menu."
  />
)

export const NotFound = () => (
  <>
    <PageHeader title="Page not found" />
    <EmptyState
      icon={Rocket}
      title="We could not find that page"
      message="The link may be old or mistyped. Go back to the home page and try again."
      action={<ButtonLink to="/">Go to the home page</ButtonLink>}
    />
  </>
)
