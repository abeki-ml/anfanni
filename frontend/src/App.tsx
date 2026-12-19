import { lazy, useEffect } from 'react'
import { Route, Routes, useLocation } from 'react-router'
import { RequireAuth } from './components/AuthProvider'
import { AppLayout, PublicLayout } from './components/Layout'
import { pages } from './lib/lazyPages'
import Landing from './pages/Landing'
import { NotFound } from './pages/NotFound'

// Only the landing page and the frames are in the first download. Every other page is its own small file that is
// fetched when it is needed (or a moment earlier: see lib/prefetch.ts).
const Admin = lazy(pages.admin)
const Auth = lazy(pages.auth)
const DesignSystem = lazy(pages.design)
const Privacy = lazy(pages.privacy)
const Profile = lazy(pages.profile)
const Dashboard = lazy(pages.dashboard)
const Guide = lazy(pages.guide)
const Onboarding = lazy(pages.onboarding)
const Portfolio = lazy(pages.portfolio)
const Project = lazy(pages.project)
const Demo = lazy(pages.demo)
const Build = lazy(pages.build)
const BuildProject = lazy(pages.buildProject)
const Cv = lazy(pages.cv)
const CertificatePage = lazy(() => pages.certificate().then((m) => ({ default: m.CertificatePage })))
const VerifyPage = lazy(() => pages.certificate().then((m) => ({ default: m.VerifyPage })))
const RoadmapPage = lazy(pages.roadmap)
const Lesson = lazy(pages.lesson)
const TrackList = lazy(() => pages.tracks().then((m) => ({ default: m.TrackList })))
const TrackPage = lazy(() => pages.tracks().then((m) => ({ default: m.TrackPage })))
const Opportunities = lazy(() => pages.opportunities().then((m) => ({ default: m.Opportunities })))
const OpportunityDetail = lazy(() => pages.opportunities().then((m) => ({ default: m.OpportunityDetail })))

// When you open a new page, start at the top (like turning to a fresh page in a book).
function ScrollToTop() {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return null
}

// The map of the website: which address shows which page, and inside which frame.
export default function App() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        {/* Public frame: simple header and footer */}
        <Route element={<PublicLayout />}>
          <Route path="/" element={<Landing />} />
          <Route path="/auth" element={<Auth />} />
          <Route path="/demo" element={<Demo />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/p/:username" element={<Portfolio />} />
          <Route path="/verify/:code" element={<VerifyPage />} />
          <Route path="/certificates/:code" element={<CertificatePage />} />
          <Route path="*" element={<NotFound />} />
        </Route>

        {/* Learner frame: sidebar / bottom bar and top bar */}
        <Route element={<AppLayout />}>
          {/* Open to everyone */}
          <Route path="/tracks" element={<TrackList />} />
          <Route path="/tracks/:slug" element={<TrackPage />} />
          <Route path="/opportunities" element={<Opportunities />} />
          <Route path="/opportunities/:id" element={<OpportunityDetail />} />
          <Route path="/design" element={<DesignSystem />} />

          {/* Members only: logged-out visitors are sent to the login page */}
          <Route element={<RequireAuth />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/guide" element={<Guide />} />
            <Route path="/roadmap" element={<RoadmapPage />} />
            <Route path="/onboarding" element={<Onboarding />} />
            <Route path="/lessons/:id" element={<Lesson />} />
            <Route path="/projects/:id" element={<Project />} />
            <Route path="/build" element={<Build />} />
            <Route path="/build/projects/:id" element={<BuildProject />} />
            <Route path="/build/cv" element={<Cv />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/admin" element={<Admin />} />
          </Route>
        </Route>
      </Routes>
    </>
  )
}
