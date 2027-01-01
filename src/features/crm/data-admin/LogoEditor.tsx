import { useMemo, useState } from 'react'
import { Link2, RotateCcw, Save, Search, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import { SectionHeader } from '@/components/app/AppPage'
import { CustomerLogo, LOGODEV_TOKEN, logoDevImageUrl, logoHost } from '@/components/app/CustomerLogo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { uploadCustomerLogo } from '@/features/crm/api'
import { LOGO_FILE_ACCEPT, LOGO_FILE_TYPE_MESSAGE, logoFileExtension, logoUrlProblem } from '@/features/crm/logoRules'
import { useSetCustomerLogoMutation, useUpdateCustomerMutation } from '@/features/crm/queries'
import { logError } from '@/lib/errors'
import type { Customer } from '@/lib/types'

type LogoCandidate = {
  key: string
  label: string
  value: string
  domain: string | null
  url: string
}

function sanitizeFileToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'customer'
}

export function LogoEditor({
  customer: selectedLogoCustomer,
  onClose,
}: {
  customer: Customer | undefined
  onClose: () => void
}) {
  const [logoBusy, setLogoBusy] = useState(false)
  const [logoDomainDraft, setLogoDomainDraft] = useState(selectedLogoCustomer?.domain ?? '')
  const [logoUrlDraft, setLogoUrlDraft] = useState(selectedLogoCustomer?.logo_url ?? '')
  const updateCustomer = useUpdateCustomerMutation()
  const setLogo = useSetCustomerLogoMutation()

  const logoCandidates = useMemo<LogoCandidate[]>(() => {
    if (!selectedLogoCustomer) return []
    const candidates: LogoCandidate[] = []
    const seen = new Set<string>()
    const addDomain = (raw: string | null | undefined, candidateLabel: string) => {
      const domain = logoHost(raw)
      const url = logoDevImageUrl(domain, { width: 192, height: 64, format: 'png', theme: 'dark', fallback: '404' })
      if (!domain || !url || seen.has(`domain:${domain}`)) return
      seen.add(`domain:${domain}`)
      candidates.push({ key: `domain:${domain}`, label: candidateLabel, value: domain, domain, url })
    }
    addDomain(selectedLogoCustomer.domain, 'Current domain')
    addDomain(logoDomainDraft, 'Typed domain')
    const nameUrl = logoDevImageUrl(selectedLogoCustomer.name, { mode: 'name', width: 192, height: 64, format: 'png', theme: 'dark', fallback: '404' })
    if (nameUrl) {
      candidates.push({
        key: `name:${selectedLogoCustomer.id}`,
        label: 'Name match',
        value: selectedLogoCustomer.name,
        domain: null,
        url: nameUrl,
      })
    }
    return candidates
  }, [logoDomainDraft, selectedLogoCustomer])

  async function saveTokenDomain(domain: string) {
    if (!selectedLogoCustomer) return
    const normalized = domain.trim() ? logoHost(domain) : ''
    if (normalized === null) {
      toast.error('Enter a domain like example.com')
      return
    }
    setLogoBusy(true)
    try {
      await updateCustomer.mutateAsync({ id: selectedLogoCustomer.id, values: { domain: normalized } })
      setLogoDomainDraft(normalized)
      toast.success('Token logo domain saved')
    } catch (error) {
      toast.error('Could not save logo domain', { description: logError('LogoEditor.saveTokenDomain', error) })
    } finally {
      setLogoBusy(false)
    }
  }

  async function saveFullLogo(url: string | null) {
    if (!selectedLogoCustomer) return
    const cleanUrl = url?.trim() || null
    setLogoBusy(true)
    try {
      await setLogo.mutateAsync({ id: selectedLogoCustomer.id, logoUrl: cleanUrl })
      setLogoUrlDraft(cleanUrl ?? '')
      toast.success(cleanUrl ? 'Full logo saved' : 'Full logo override cleared')
    } catch (error) {
      toast.error('Could not save full logo', { description: logError('LogoEditor.saveFullLogo', error) })
    } finally {
      setLogoBusy(false)
    }
  }

  async function saveTypedLogo() {
    const url = logoUrlDraft.trim()
    if (url) {
      setLogoBusy(true)
      const problem = await logoUrlProblem(url)
      if (problem) {
        setLogoBusy(false)
        toast.error(problem)
        return
      }
    }
    await saveFullLogo(url || null)
  }

  async function uploadFullLogo(file: File | null | undefined) {
    if (!selectedLogoCustomer || !file) return
    if (!logoFileExtension(file)) {
      toast.error(LOGO_FILE_TYPE_MESSAGE)
      return
    }
    if (!file.type.startsWith('image/')) {
      toast.error('Choose an image file')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Logo files must be 5 MB or smaller')
      return
    }
    setLogoBusy(true)
    try {
      const renamed = new File([file], `${sanitizeFileToken(selectedLogoCustomer.name)}-${file.name}`, { type: file.type })
      const url = await uploadCustomerLogo(selectedLogoCustomer.id, renamed)
      await setLogo.mutateAsync({ id: selectedLogoCustomer.id, logoUrl: url })
      setLogoUrlDraft(url)
      toast.success('Logo uploaded')
    } catch (error) {
      toast.error('Could not upload logo', { description: logError('LogoEditor.uploadFullLogo', error) })
    } finally {
      setLogoBusy(false)
    }
  }


  return (
    <section className="rounded-[8px] border bg-card p-4 shadow-[var(--shadow-xs)]">
      <div className="flex items-start justify-between gap-3">
        <SectionHeader
          title={selectedLogoCustomer ? 'Edit Logo' : 'Pick a Customer'}
          description={selectedLogoCustomer ? selectedLogoCustomer.name : 'Select a customer row to upload or match logos.'}
        />
        {selectedLogoCustomer ? (
          <Button type="button" variant="outline" size="icon" onClick={onClose} aria-label="Close logo editor">
            <X className="size-4" />
          </Button>
        ) : null}
      </div>

      {selectedLogoCustomer ? (
        <div className="mt-4 grid gap-5">
          <div className="grid gap-3 rounded-[8px] border bg-muted/20 p-3">
            <div className="flex items-center gap-3">
              <CustomerLogo name={selectedLogoCustomer.name} domain={selectedLogoCustomer.domain} size={34} />
              <div className="min-w-0">
                <div className="truncate font-medium text-foreground">{selectedLogoCustomer.name}</div>
                <div className="truncate font-mono text-[11.5px] text-muted-foreground">{selectedLogoCustomer.domain || 'No token domain'}</div>
              </div>
            </div>
            <div className="flex h-14 items-center rounded-[8px] border bg-background px-3">
              {selectedLogoCustomer.logo_url ? (
                <CustomerLogo
                  name={selectedLogoCustomer.name}
                  domain={selectedLogoCustomer.domain}
                  logoUrl={selectedLogoCustomer.logo_url}
                  variant="full"
                  width={190}
                  height={42}
                />
              ) : (
                <span className="text-[12.5px] text-muted-foreground">No full logo override</span>
              )}
            </div>
          </div>

          <div className="grid gap-2">
            <Label>Upload full logo</Label>
            <Input
              type="file"
              accept={LOGO_FILE_ACCEPT}
              disabled={logoBusy}
              onChange={(event) => {
                const file = event.target.files?.[0]
                void uploadFullLogo(file)
                event.currentTarget.value = ''
              }}
            />
          </div>

          <div className="grid gap-2">
            <Label>Full logo URL</Label>
            <div className="flex gap-2">
              <Input
                value={logoUrlDraft}
                onChange={(event) => setLogoUrlDraft(event.target.value)}
                placeholder="https://..."
                disabled={logoBusy}
              />
              <Button type="button" onClick={() => void saveTypedLogo()} disabled={logoBusy}>
                <Link2 className="size-4" />
                Save
              </Button>
            </div>
            <Button type="button" variant="outline" onClick={() => void saveFullLogo(null)} disabled={logoBusy || !selectedLogoCustomer.logo_url}>
              <RotateCcw className="size-4" />
              Clear full logo override
            </Button>
          </div>

          <div className="grid gap-2">
            <Label>Token logo.dev domain</Label>
            <div className="flex gap-2">
              <Input
                value={logoDomainDraft}
                onChange={(event) => setLogoDomainDraft(event.target.value)}
                placeholder="example.com"
                disabled={logoBusy}
              />
              <Button type="button" onClick={() => void saveTokenDomain(logoDomainDraft)} disabled={logoBusy}>
                <Save className="size-4" />
                Save
              </Button>
            </div>
          </div>

          <div className="grid gap-3">
            <div className="flex items-center justify-between gap-2">
              <Label>logo.dev matches</Label>
              <Badge variant={LOGODEV_TOKEN ? 'secondary' : 'outline'}>{LOGODEV_TOKEN ? 'Enabled' : 'No token'}</Badge>
            </div>
            {!LOGODEV_TOKEN ? (
              <div className="rounded-[8px] border bg-muted/20 p-3 text-[12.5px] text-muted-foreground">
                Set the publishable logo.dev token to preview and apply logo.dev matches.
              </div>
            ) : (
              <div className="grid gap-2">
                {logoCandidates.map((candidate) => (
                  <div key={candidate.key} className="grid gap-3 rounded-[8px] border p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium text-foreground">{candidate.label}</div>
                        <div className="truncate font-mono text-[11.5px] text-muted-foreground">{candidate.value}</div>
                      </div>
                      <div className="flex h-12 w-36 items-center justify-center rounded-[8px] border bg-background px-2">
                        <img src={candidate.url} alt="" aria-hidden className="max-h-9 max-w-full object-contain" />
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" onClick={() => void saveFullLogo(candidate.url)} disabled={logoBusy}>
                        <Upload className="size-4" />
                        Use as full
                      </Button>
                      {candidate.domain ? (
                        <Button type="button" size="sm" variant="outline" onClick={() => void saveTokenDomain(candidate.domain!)} disabled={logoBusy}>
                          <Search className="size-4" />
                          Use as token
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-4 rounded-[8px] border bg-muted/20 p-4 text-[12.5px] text-muted-foreground">
          Click a row to edit uploaded full logos, full logo URLs, and logo.dev token domains.
        </div>
      )}
    </section>
  )
}
