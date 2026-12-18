import { useEffect } from 'react'
import { Route, Routes, useLocation } from 'react-router'
import { RequireAuth } from './components/AuthProvider'
import { AppLayout, PublicLayout } from './components/Layout'
import Landing from './pages/Landing'
import Admin from './pages/Admin'
import Auth from './pages/Auth'
import DesignSystem from './pages/DesignSystem'
import Privacy from './pages/Privacy'
import Profile from './pages/Profile'
import Dashboard from './pages/Dashboard'
import Guide from './pages/Guide'
import Onboarding from './pages/Onboarding'
import Portfolio from './pages/Portfolio'
import Project from './pages/Project'
import RoadmapPage from './pages/Roadmap'
import Lesson from './pages/Lesson'
import { TrackList, TrackPage } from './pages/Tracks'
import { NotFound } from './pages/ComingSoonPages'
import { OpportunityDetail, Opportunities } from './pages/Opportunities'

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
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/p/:username" element={<Portfolio />} />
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
            <Route path="/profile" element={<Profile />} />
            <Route path="/admin" element={<Admin />} />
          </Route>
        </Route>
      </Routes>
    </>
  )
}
