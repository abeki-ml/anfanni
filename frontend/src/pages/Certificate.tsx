// The printable certificate (/certificates/<ID>) and the public check page (/verify/<ID>).
//
// Both read the same public answer: the name, track, date, ID and whether it is valid or revoked. Nothing else about the person.
// "Download / Print" uses the browser's own print dialog (Save as PDF): no paid PDF service. The print layout is A4 landscape,
// plain black and white, so it also works on a basic printer.

import { useEffect } from 'react'
import { Link, useParams } from 'react-router'
import { Award, BadgeCheck, CircleX, Printer, ShieldAlert } from 'lucide-react'
import { Button, ButtonLink, EmptyState, ErrorState, LoadingState, Notice, PageHeader } from '../components/ui'
import { certificateQrUrl, verifyCertificate, type CertificateData } from '../lib/api'
import { useLoad } from '../lib/useLoad'

const DISCLAIMER = 'Course videos by their credited creators. This certificate is issued by Àǹfààní and is not endorsed by them.'

// While a page that prints is on screen, tell the printer which paper to use.
function usePrintPage(css: string) {
  useEffect(() => {
    const style = document.createElement('style')
    style.setAttribute('data-print-page', 'true')
    style.textContent = css
    document.head.appendChild(style)
    return () => style.remove()
  }, [css])
}

const verifyLink = (code: string) => `${window.location.origin}/verify/${code}`

function NotFoundCertificate() {
  return (
    <EmptyState
      icon={CircleX}
      title="No certificate with this ID"
      message="Check the ID and try again. It looks like ANF-XXXX-XXXX."
      action={<ButtonLink to="/">Go to the home page</ButtonLink>}
    />
  )
}

export function CertificatePage() {
  const { code = '' } = useParams()
  usePrintPage('@page { size: A4 landscape; margin: 0; }')
  const page = useLoad(() => verifyCertificate(code), [code])
  if (page.status === 'loading') return <LoadingState label="Loading your certificate…" />
  if (page.status === 'error') return page.status_code === 404 ? <NotFoundCertificate /> : <ErrorState message={page.message} onRetry={page.retry} />
  const c = page.data
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h1 className="text-2xl font-semibold">Your certificate</h1>
        <Button onClick={() => window.print()}>
          <Printer aria-hidden="true" className="h-4 w-4" /> Download / Print
        </Button>
      </div>
      <p className="mb-4 text-sm text-muted print:hidden">In the print window, choose “Save as PDF” to download it, or choose your printer. It is laid out for A4 landscape and works in black and white.</p>
      {!c.valid && <Notice tone="warning" className="mb-4 print:hidden">This certificate has been revoked and is no longer valid.</Notice>}
      {c.demo && <Notice className="mb-4 print:hidden">This is a sample certificate from a demo account. It is not a real achievement.</Notice>}
      <CertificateSheet certificate={c} />
    </>
  )
}

export function CertificateSheet({ certificate: c }: { certificate: CertificateData }) {
  return (
    <article
      aria-label={`Certificate for ${c.full_name}`}
      className="cert-sheet relative mx-auto flex w-full max-w-4xl flex-col items-center gap-5 border-[6px] border-double border-ink bg-white p-8 text-center text-black print:m-0 print:h-[210mm] print:w-[297mm] print:max-w-none print:justify-center print:border-[8px] sm:p-12"
    >
      {c.demo && <p className="border-2 border-black px-3 py-1 text-xs font-bold uppercase tracking-widest">Sample certificate · demo account · not a real achievement</p>}
      <p className="text-sm font-semibold uppercase tracking-[0.3em]">Àǹfààní</p>
      <h2 className="text-3xl font-semibold sm:text-4xl">Certificate of Completion</h2>
      <p className="text-base">This certifies that</p>
      <p className="border-b border-black px-6 pb-1 text-3xl font-semibold sm:text-5xl" data-testid="certificate-name">{c.full_name}</p>
      <p className="text-base">has successfully completed</p>
      <p className="text-2xl font-semibold sm:text-3xl">{c.track}</p>
      {!c.valid && <p className="rotate-[-6deg] border-4 border-black px-6 py-1 text-3xl font-bold uppercase tracking-widest">Revoked</p>}
      <div className="mt-2 grid w-full max-w-2xl grid-cols-1 items-end gap-6 text-left sm:grid-cols-3">
        <div>
          <p className="text-sm">Date issued</p>
          <p className="font-semibold">{c.issued_at}</p>
          <p className="mt-3 text-sm">Certificate ID</p>
          <p className="font-mono font-semibold">{c.code}</p>
        </div>
        <div className="text-center">
          <div className="mx-auto mb-1 w-48 border-b border-black pt-6 font-serif text-2xl italic">{c.signed_by}</div>
          <p className="font-semibold">{c.signed_by}</p>
          <p className="text-sm">{c.signed_title}, {c.issued_by}</p>
        </div>
        <div className="flex flex-col items-center gap-1 sm:items-end">
          <img src={certificateQrUrl(c.code)} alt={`QR code to verify certificate ${c.code}`} width={96} height={96} className="h-24 w-24" />
          <p className="max-w-[12rem] break-all text-xs sm:text-right">Verify: {verifyLink(c.code)}</p>
        </div>
      </div>
      <p className="mt-2 max-w-2xl text-xs">Issued by {c.issued_by}. {DISCLAIMER}</p>
    </article>
  )
}

export function VerifyPage() {
  const { code = '' } = useParams()
  const page = useLoad(() => verifyCertificate(code), [code])
  return (
    <>
      <PageHeader title="Check a certificate" subtitle="This page shows only the name, the course, the date and whether the certificate is valid." />
      {page.status === 'loading' && <LoadingState label="Checking the certificate…" />}
      {page.status === 'error' && (page.status_code === 404 ? <NotFoundCertificate /> : <ErrorState message={page.message} onRetry={page.retry} />)}
      {page.status === 'ready' && page.data.demo && <Notice className="mb-4 max-w-xl">This is a sample certificate from a demo account. It is not a real achievement.</Notice>}
      {page.status === 'ready' && (
        <div className="flex max-w-xl flex-col gap-4 rounded-lg border border-line p-6">
          <div className="flex items-center gap-2">
            {page.data.valid ? <BadgeCheck aria-hidden="true" className="h-6 w-6 text-brand" /> : <ShieldAlert aria-hidden="true" className="h-6 w-6 text-red-700" />}
            <span className={`text-xl font-semibold ${page.data.valid ? 'text-brand' : 'text-red-700'}`}>{page.data.valid ? 'Valid certificate' : 'Revoked certificate'}</span>
          </div>
          <dl className="grid gap-3 text-base sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted">Name</dt>
            <dd className="font-semibold">{page.data.full_name}</dd>
            <dt className="text-muted">Course</dt>
            <dd className="font-semibold">{page.data.track}</dd>
            <dt className="text-muted">Date issued</dt>
            <dd className="font-semibold">{page.data.issued_at}</dd>
            <dt className="text-muted">Certificate ID</dt>
            <dd className="font-mono font-semibold">{page.data.code}</dd>
          </dl>
          <p className="text-sm text-muted">Issued by {page.data.issued_by}, signed by {page.data.signed_by} ({page.data.signed_title}). {DISCLAIMER}</p>
          <p className="flex items-center gap-1 text-sm text-muted"><Award aria-hidden="true" className="h-4 w-4" /> <Link to="/tracks" className="underline underline-offset-2">Learn something new at Àǹfààní</Link></p>
        </div>
      )}
    </>
  )
}
