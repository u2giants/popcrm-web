import { toast } from 'sonner'
import { DrawerSection } from '@/components/app/DetailDrawer'
import { Button } from '@/components/ui/button'
import { DEFAULT_DEFUNCT_REASON, type DefunctReason } from '@/features/crm/api'
import { useCanEditCustomers } from '@/features/crm/customerEditRights'
import { useSetContactDefunctMutation } from '@/features/crm/queries'
import { logError } from '@/lib/errors'

export function ContactStatusSection({ contactId, defunct }: { contactId: string; defunct: boolean }) {
  const setDefunctMutation = useSetContactDefunctMutation()
  // Owner rule (2026-12-28): administrators, sales, and sales assistants may mark or undo a defunct contact.
  const canMarkDefunct = useCanEditCustomers()

  async function markDefunct(reason: DefunctReason | null) {
    try {
      await setDefunctMutation.mutateAsync({ id: contactId, reason })
      toast.success(reason ? 'Marked defunct' : 'Marked current again')
    } catch (error) {
      const e = error as { code?: string; message?: string }
      if (e.code === '42501' || /row-level security|permission denied/i.test(e.message ?? '')) {
        toast.error('Only admin, sales, and sales assistants can mark contacts defunct')
        return
      }
      toast.error('Could not change status', { description: logError('ContactDrawer.markDefunct', error) })
    }
  }

  return (
    <DrawerSection title="Status">
      <div className="flex flex-wrap items-center gap-2">
        {defunct ? (
          <span className="rounded-full bg-destructive/12 px-2.5 py-[2px] text-[12px] font-[500] text-destructive">
            Defunct
          </span>
        ) : (
          <span className="text-[12px] text-muted-foreground">Current</span>
        )}
        {canMarkDefunct ? (
          <Button
            size="sm"
            variant="outline"
            disabled={setDefunctMutation.isPending}
            onClick={() => void markDefunct(defunct ? null : DEFAULT_DEFUNCT_REASON)}
          >
            {defunct ? 'Mark current again' : 'Mark defunct'}
          </Button>
        ) : null}
      </div>
    </DrawerSection>
  )
}
