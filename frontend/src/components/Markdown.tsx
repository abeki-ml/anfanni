// Shows Markdown text (lesson notes, AI answers) with the site's own styling.
// react-markdown never runs HTML from the text, so it is safe for AI output.

import ReactMarkdown from 'react-markdown'

export function Markdown({ children }: { children: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        components={{
          // Links in lessons and AI answers open in a new tab, safely.
          a: ({ children: label, href }) => (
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
