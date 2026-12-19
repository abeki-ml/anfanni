// A learner's public portfolio at /p/<username>. Built from their headline, bio, skills, links, case studies they approved
// and certificates. A phone number is never shown; an email only if the learner chose to show it.

import { Link, useParams } from 'react-router'
import { BadgeCheck, ExternalLink as ExternalIcon, UserRound } from 'lucide-react'
import { Badge, ButtonLink, Card, EmptyState, ErrorState, LoadingState, Notice, PageHeader, Section } from '../components/ui'
import { getPortfolio } from '../lib/api'
import { useAuth } from '../lib/authContext'
import { useLoad } from '../lib/useLoad'

export default function Portfolio() {
  const { username = '' } = useParams()
  const { session } = useAuth()
  const page = useLoad(() => getPortfolio(username), [username, Boolean(session)])

  if (page.status === 'loading') return <LoadingState label="Loading portfolio…" />
  if (page.status === 'error') {
    return page.status_code === 404 ? (
      <EmptyState
        icon={UserRound}
        title="This portfolio is not available"
        message="It may not exist, or its owner has not made it public."
        action={<ButtonLink to="/">Go to the home page</ButtonLink>}
      />
    ) : (
      <ErrorState message={page.message} onRetry={page.retry} />
    )
  }

  const p = page.data
  return (
    <>
      <PageHeader
        title={p.name}
        subtitle={p.headline ?? p.bio ?? undefined}
        eyebrow={p.target_role ? `${p.target_role} · Kwara State, Nigeria` : p.track ? `${p.track} learner · Kwara State, Nigeria` : 'Kwara State, Nigeria'}
        actions={p.is_owner ? <ButtonLink to="/profile" variant="secondary">Edit portfolio settings</ButtonLink> : undefined}
      />
      <div className="flex max-w-3xl flex-col gap-10">
        {p.is_owner && !p.is_public && (
          <Notice tone="warning">Only you can see this page. Switch “Show my portfolio publicly” on in your profile to share it.</Notice>
        )}

        {p.headline && p.bio && <p className="text-base">{p.bio}</p>}

        {(p.links.github || p.links.linkedin || p.contact) && (
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {p.links.github && <li><a href={p.links.github} target="_blank" rel="noopener noreferrer" className="font-medium text-brand underline underline-offset-2">GitHub</a></li>}
            {p.links.linkedin && <li><a href={p.links.linkedin} target="_blank" rel="noopener noreferrer" className="font-medium text-brand underline underline-offset-2">LinkedIn</a></li>}
            {p.contact && <li><a href={`mailto:${p.contact.email}`} className="font-medium text-brand underline underline-offset-2">{p.contact.email}</a></li>}
          </ul>
        )}

        {p.self_skills.length > 0 && (
          <Section title="Skills">
            <ul className="flex flex-wrap gap-2">{p.self_skills.map((s) => <li key={s}><Badge>{s}</Badge></li>)}</ul>
          </Section>
        )}

        {p.case_studies.length > 0 && (
          <Section title="Case studies">
            <ul className="flex flex-col gap-4">
              {p.case_studies.map((c) => (
                <li key={c.title}>
                  <Card className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-semibold">{c.title}</h3>
                      <Badge>{c.level} practice project</Badge>
                      {c.approved_by_team && <Badge variant="verified">Approved by the Àǹfààní team</Badge>}
                    </div>
                    <p className="text-sm text-muted">{c.client}</p>
                    {c.screenshot_url && <img src={c.screenshot_url} alt={`Screenshot of ${c.title}`} loading="lazy" className="w-full rounded-lg border border-line" />}
                    {c.case_study && (
                      <dl className="flex flex-col gap-2">
                        <div><dt className="text-sm font-semibold">The problem</dt><dd className="text-muted">{c.case_study.problem}</dd></div>
                        <div><dt className="text-sm font-semibold">Tools</dt><dd className="text-muted">{c.case_study.tools}</dd></div>
                        <div><dt className="text-sm font-semibold">What I did</dt><dd className="text-muted">{c.case_study.what_i_did}</dd></div>
                        <div><dt className="text-sm font-semibold">Result</dt><dd className="text-muted">{c.case_study.result}</dd></div>
                      </dl>
                    )}
                    <div className="flex flex-wrap gap-4 text-sm">
                      {c.repo_url && <a href={c.repo_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand underline underline-offset-2">Code <ExternalIcon aria-hidden="true" className="h-3.5 w-3.5" /></a>}
                      {c.live_url && <a href={c.live_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand underline underline-offset-2">Live project <ExternalIcon aria-hidden="true" className="h-3.5 w-3.5" /></a>}
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {p.certificates.length > 0 && (
          <Section title="Certificates">
            <ul className="flex flex-col gap-2">
              {p.certificates.map((c) => (
                <li key={c.code} className="text-base">
                  {c.track}, issued {c.issued_at}.{' '}
                  <Link to={`/verify/${c.code}`} className="font-medium text-brand underline underline-offset-2">Check certificate {c.code}</Link>
                </li>
              ))}
            </ul>
          </Section>
        )}

        <Section title="Verified skills">
          {p.skills.length === 0 ? (
            <EmptyState
              icon={BadgeCheck}
              title="No verified skills yet"
              message="Skills appear here after a capstone project passes its review. Each one links to the evidence."
            />
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {p.skills.map((skill) => (
                <li key={skill.name}>
                  <Card className="flex h-full flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{skill.name}</span>
                      <Badge variant="verified">Verified</Badge>
                    </div>
                    {skill.evidence && (
                      <p className="text-sm text-muted">
                        From “{skill.evidence.project}”{skill.evidence.score !== null && `, scored ${skill.evidence.score}%`}
                      </p>
                    )}
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Projects">
          {p.projects.length === 0 ? (
            <EmptyState title="No passed projects yet" message="Passed capstone projects, with their scores and links, are listed here." />
          ) : (
            <ul className="flex flex-col gap-4">
              {p.projects.map((project, index) => (
                <li key={index}>
                  <Card className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold">{project.project}</h3>
                      <Badge variant="success">{project.score}%</Badge>
                    </div>
                    {project.summary && <p className="text-muted">{project.summary}</p>}
                    <p className="text-sm text-muted">{project.label}</p>
                    {project.link && (
                      <a href={project.link} target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-1 text-sm font-medium text-brand underline underline-offset-2">
                        View the project <ExternalIcon aria-hidden="true" className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <p className="text-sm text-muted">{p.lessons_completed} lessons completed on Àǹfààní.</p>
      </div>
    </>
  )
}
