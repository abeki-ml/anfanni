// Shows Markdown text (lesson notes, AI answers) with the site's own styling.
// react-markdown never runs HTML from the text, so it is safe for AI output.

import ReactMarkdown from 'react-markdown'
import { Link } from 'react-router'

export function Markdown({ children }: { children: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        components={{
          // A link to one of our own pages (like /lessons/123) moves inside the app. Any other link opens in a new tab, safely.
          a: ({ children: label, href }) =>
            href?.startsWith('/') && !href.startsWith('//') ? (
              <Link to={href}>{label}</Link>
            ) : (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {label}
              </a>
            ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
}
