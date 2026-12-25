import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

export const selectClass = 'w-full rounded-[7px] border bg-background px-[9px] py-[7px] text-sm outline-none focus:border-ring'

/**
 * The frame of every "New …" window. Put the form in its own component and pass
 * it as the child: it mounts only while the window is open (#51), so every
 * opening starts empty instead of showing the last entry and inviting
 * duplicates. It stays inside DialogContent so Radix keeps its close animation.
 */
export function CreateDialogShell({
  open,
  onClose,
  title,
  description,
  className,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  description: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className={cn('sm:max-w-[520px]', className)}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {open ? children : null}
      </DialogContent>
    </Dialog>
  )
}

export function CreateDialogButtons({
  label,
  pendingLabel = 'Adding…',
  pending,
  canSave,
  onSave,
  onClose,
}: {
  label: string
  pendingLabel?: string
  pending: boolean
  canSave: boolean
  onSave: () => Promise<void>
  onClose: () => void
}) {
  return (
    <DialogFooter>
      <Button variant="outline" size="sm" onClick={onClose} disabled={pending}>Cancel</Button>
      <Button size="sm" disabled={!canSave} onClick={() => void onSave()}>
        {pending ? pendingLabel : label}
      </Button>
    </DialogFooter>
  )
}

/** A label above one control, with an optional error or hint below it. */
export function FormField({
  label,
  htmlFor,
  error,
  hint,
  className,
  children,
}: {
  label: string
  htmlFor?: string
  error?: string | false
  hint?: string | false
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cn('grid gap-1', className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? <span className="text-[11px] text-destructive">{error}</span> : null}
      {hint ? <span className="text-[11px] text-muted-foreground">{hint}</span> : null}
    </div>
  )
}
