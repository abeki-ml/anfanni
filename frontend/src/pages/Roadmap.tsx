// "My roadmap": the AI turns your goal, skills, weekly hours and device into a week-by-week plan with
// topics, our lessons, practice tasks and a project. You tick steps off, and you can ask the AI to change the plan.

import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { CircleCheck, Flag } from 'lucide-react'
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, Notice, PageHeader, ProgressBar, SelectField, TextAreaField, TextField } from '../components/ui'
import {
  adjustRoadmap, ApiError, createRoadmap, getRoadmap, tickRoadmapStep,
  type Roadmap, type RoadmapInput, type RoadmapState,
} from '../lib/api'
import { DEVICE_LABELS, HOUR_CHOICES, parseSkills, percentDone, weeksLabel, withStepDone } from '../lib/roadmap'
import { useLoad } from '../lib/useLoad'
import { CACHE } from '../lib/prefetch'

const FALLBACK_DEFAULTS = { skills: [], hours_per_week: 5, device_access: 'laptop_sometimes' }
const CHANGE_IDEAS = ['Make it slower', 'Add more practice', 'Focus more on SQL', 'Fewer topics each week']

function RoadmapForm({ defaults, onCreated, onCancel }: { defaults: RoadmapState['defaults']; onCreated: (roadmap: Roadmap) => void; onCancel?: () => void }) {
  const [goal, setGoal] = useState('')
  const [skills, setSkills] = useState(defaults.skills.join(', '))
  const [hours, setHours] = useState(String(defaults.hours_per_week))
  const [device, setDevice] = useState(defaults.device_access)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const hourOptions = Array.from(new Set([...HOUR_CHOICES, Number(hours)])).sort((a, b) => a - b)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const list = parseSkills(skills)
    if (goal.trim().length < 5) return setProblem('Tell us your goal in a few words, for example "get a remote data analyst job".')
    if (list.length > 15 || list.some((skill) => skill.length < 2 || skill.length > 60)) return setProblem('List up to 15 skills, separated by commas.')
    setProblem(null)
    setBusy(true)
    try {
      const input: RoadmapInput = { goal: goal.trim(), skills: list, hours_per_week: Number(hours), device_access: device }
      onCreated((await createRoadmap(input)).roadmap)
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex max-w-2xl flex-col gap-5" aria-label="Make my roadmap">
      <TextAreaField
        label="What is your goal?"
        hint="For example: get a remote data analyst job within a year."
        value={goal}
        onChange={(e) => setGoal(e.target.value)}
        maxLength={300}
        rows={3}
        required
      />
      <TextField label="Skills you already have" hint="Separate with commas. Leave it empty if you are starting from zero." value={skills} onChange={(e) => setSkills(e.target.value)} />
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <SelectField label="Hours you can study each week" value={hours} onChange={(e) => setHours(e.target.value)}>
          {hourOptions.map((h) => (
            <option key={h} value={h}>
              {h} hours
            </option>
          ))}
        </SelectField>
        <SelectField label="Your device" value={device} onChange={(e) => setDevice(e.target.value)}>
          {Object.entries(DEVICE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
      </div>
      {problem && <Notice tone="error">{problem}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={busy}>
          Make my roadmap
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Keep my current roadmap
          </Button>
        )}
        {busy && <span className="text-sm text-muted">The AI is planning. This takes about 20 seconds.</span>}
      </div>
    </form>
  )
}

function Step({ id, done, disabled, onToggle, children }: { id: string; done: boolean; disabled?: boolean; onToggle: (id: string, done: boolean) => void; children: React.ReactNode }) {
  return (
    <li>
      <label className={`flex items-start gap-3 py-1 ${disabled ? 'opacity-70' : 'cursor-pointer'}`}>
        <input type="checkbox" checked={done} disabled={disabled} onChange={(e) => onToggle(id, e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-primary" />
        <span className={done ? 'text-muted line-through' : ''}>{children}</span>
      </label>
    </li>
  )
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-sm font-medium text-muted">{title}</h4>
      <ul className="flex flex-col">{children}</ul>
    </div>
  )
}

function RoadmapView({ initial, defaults }: { initial: Roadmap; defaults: RoadmapState['defaults'] }) {
  const [roadmap, setRoadmap] = useState(initial)
  const [pending, setPending] = useState<string | null>(null) // the step being saved right now
  const [error, setError] = useState<string | null>(null)
  const [change, setChange] = useState('')
  const [changing, setChanging] = useState(false)
  const [changed, setChanged] = useState(false)
  const [starting, setStarting] = useState(false)

  // The tick shows at once (so it feels instant); the server saves it in the background, and its answer replaces ours.
  // If saving fails, the tick goes back to how it was and a message says so.
  async function toggle(stepId: string, done: boolean) {
    const before = roadmap
    setPending(stepId)
    setError(null)
    setRoadmap(withStepDone(before, stepId, done))
    try {
      setRoadmap((await tickRoadmapStep(stepId, done)).roadmap)
    } catch (e) {
      setRoadmap(before)
      setError(e instanceof ApiError ? e.message : 'Could not save that tick. Please try again.')
    } finally {
      setPending(null)
    }
  }

  async function submitChange(event: FormEvent) {
    event.preventDefault()
    if (change.trim().length < 3) return
    setChanging(true)
    setError(null)
    setChanged(false)
    try {
      setRoadmap((await adjustRoadmap(change.trim())).roadmap)
      setChange('')
      setChanged(true)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')
    } finally {
      setChanging(false)
    }
  }

  if (starting) {
    return (
      <div className="flex flex-col gap-5">
        <Notice tone="warning">A new roadmap replaces this one and clears your ticks.</Notice>
        <RoadmapForm defaults={defaults} onCancel={() => setStarting(false)} onCreated={(next) => { setRoadmap(next); setStarting(false) }} />
      </div>
    )
  }

  const { progress, project } = roadmap
  return (
    <div className="flex flex-col gap-8">
      <Card className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">{roadmap.title}</h2>
        <p className="text-muted">{roadmap.summary}</p>
        <p className="text-sm text-muted">
          Goal: {roadmap.goal} · {roadmap.total_weeks} weeks · {roadmap.hours_per_week} hours a week · {DEVICE_LABELS[roadmap.device_access] ?? roadmap.device_access}
        </p>
        <div className="flex flex-col gap-1.5">
          <ProgressBar value={percentDone(roadmap)} label="Roadmap progress" />
          <p className="text-sm text-muted">
            {progress.done} of {progress.total} steps done
          </p>
        </div>
      </Card>

      {error && <Notice tone="error">{error}</Notice>}

      <ol className="flex flex-col gap-4">
        {roadmap.stages.map((stage, index) => (
          <li key={stage.id}>
            <Card className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <Badge variant="phase">{weeksLabel(stage)}</Badge>
                  <span className="text-sm text-muted">Stage {index + 1}</span>
                </div>
                <h3 className="text-lg font-semibold">{stage.title}</h3>
                <p className="text-muted">{stage.focus}</p>
              </div>
              <Group title="Learn">
                {stage.topics.map((topic) => (
                  <Step key={topic.id} id={topic.id} done={topic.done} disabled={pending === topic.id} onToggle={toggle}>
                    {topic.text}
                  </Step>
                ))}
              </Group>
              {stage.lessons.length > 0 && (
                <Group title="Our lessons">
                  {stage.lessons.map((lesson) => (
                    <Step key={lesson.id} id={lesson.id} done={lesson.done} disabled={lesson.completed || pending === lesson.id} onToggle={toggle}>
                      <Link to={`/lessons/${lesson.lesson_id}`} className="font-medium text-brand underline underline-offset-2">
                        {lesson.title}
                      </Link>
                      {lesson.completed && <span className="ml-2 text-xs text-muted">Finished in Learn</span>}
                    </Step>
                  ))}
                </Group>
              )}
              <Group title="Practice">
                {stage.practice.map((task) => (
                  <Step key={task.id} id={task.id} done={task.done} disabled={pending === task.id} onToggle={toggle}>
                    {task.text}
                  </Step>
                ))}
              </Group>
            </Card>
          </li>
        ))}
        <li>
          <Card className="flex flex-col gap-3">
            <div className="flex items-center gap-2 text-sm font-medium text-muted">
              <Flag aria-hidden="true" className="h-4 w-4" /> Your project
            </div>
            <h3 className="text-lg font-semibold">{project.title}</h3>
            <p className="text-muted">{project.description}</p>
            <ul className="list-disc pl-5 text-sm text-muted">
              {project.deliverables.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <ul>
              <Step id={project.id} done={project.done} disabled={pending === project.id} onToggle={toggle}>
                I finished this project
              </Step>
            </ul>
          </Card>
        </li>
      </ol>

      <section aria-labelledby="change-title" className="flex max-w-2xl flex-col gap-3">
        <h2 id="change-title" className="text-xl font-semibold">
          Ask the AI to change it
        </h2>
        <p className="text-sm text-muted">Your ticks stay on every step that is still in the plan.</p>
        <div className="flex flex-wrap gap-2">
          {CHANGE_IDEAS.map((idea) => (
            <button key={idea} type="button" onClick={() => setChange(idea)} className="min-h-9 rounded-lg border border-line px-3 py-1.5 text-sm text-ink transition-colors hover:bg-ink/5">
              {idea}
            </button>
          ))}
        </div>
        <form onSubmit={submitChange} className="flex flex-col items-start gap-3">
          <TextAreaField label="What should change?" className="w-full" value={change} onChange={(e) => setChange(e.target.value)} maxLength={500} rows={2} />
          <Button type="submit" loading={changing} disabled={change.trim().length < 3}>
            Update my roadmap
          </Button>
        </form>
        {changed && (
          <Notice tone="success">
            <span className="inline-flex items-center gap-2">
              <CircleCheck aria-hidden="true" className="h-4 w-4" /> Roadmap updated.
            </span>
          </Notice>
        )}
      </section>

      <div className="border-t border-line pt-6">
        <Button variant="secondary" onClick={() => setStarting(true)}>
          Start again with a new goal
        </Button>
      </div>
    </div>
  )
}

function RoadmapLoaded({ state }: { state: RoadmapState }) {
  const [created, setCreated] = useState<Roadmap | null>(null)
  const defaults = state.defaults ?? FALLBACK_DEFAULTS
  const roadmap = created ?? state.roadmap ?? null
  if (roadmap) return <RoadmapView initial={roadmap} defaults={defaults} />
  if (state.ai_available === false) {
    return <EmptyState title="The roadmap maker is not switched on yet" message="It needs the AI to be set up. You can still follow a track from the Learn page." />
  }
  return <RoadmapForm defaults={defaults} onCreated={setCreated} />
}

export default function RoadmapPage() {
  const page = useLoad(getRoadmap, [], { cache: CACHE.roadmap })
  return (
    <>
      <PageHeader title="My roadmap" subtitle="A week-by-week plan from where you are to your goal, built from your skills, your hours and your device." />
      {page.status === 'loading' && <LoadingState label="Loading your roadmap…" />}
      {page.status === 'error' && <ErrorState message={page.message} onRetry={page.retry} />}
      {page.status === 'ready' && <RoadmapLoaded state={page.data} />}
    </>
  )
}
