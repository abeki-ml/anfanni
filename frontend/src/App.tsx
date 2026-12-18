import { useEffect } from 'react'
import { Route, Routes, useLocation } from 'react-router'
import { AppLayout, PublicLayout } from './components/Layout'
import Landing from './pages/Landing'
import DesignSystem from './pages/DesignSystem'
import {
  Admin,
  Auth,
  Dashboard,
  Guide,
  Lesson,
  NotFound,
  Onboarding,
  OpportunityDetail,
  Opportunities,
  Portfolio,
  Profile,
  Project,
  Tracks,
} from './pages/ComingSoonPages'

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
          <Route path="/onboarding" element={<Onboarding />} />
          <Route path="/p/:username" element={<Portfolio />} />
          <Route path="*" element={<NotFound />} />
        </Route>

        {/* Learner frame: sidebar / bottom bar and top bar */}
        <Route element={<AppLayout />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/guide" element={<Guide />} />
          <Route path="/tracks" element={<Tracks />} />
          <Route path="/tracks/:slug" element={<Tracks />} />
          <Route path="/lessons/:id" element={<Lesson />} />
          <Route path="/projects/:id" element={<Project />} />
          <Route path="/opportunities" element={<Opportunities />} />
          <Route path="/opportunities/:id" element={<OpportunityDetail />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="/design" element={<DesignSystem />} />
        </Route>
      </Routes>
    </>
  )
}
