import { Badge } from '@/components/ui/badge'
import { label } from '@/features/crm/format'

export function ValueList({ title, values }: { title: string; values: string[] }) {
  return (
    <div className="min-w-0 rounded-[8px] border">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <span className="text-[12px] font-semibold">{title}</span>
        <Badge variant="outline">{values.length.toLocaleString()}</Badge>
      </div>
      <div className="max-h-72 overflow-y-auto p-2">
        {values.length ? (
          <div className="flex flex-wrap gap-1.5">
            {values.map((v) => (
              <Badge key={v} variant="secondary" className="max-w-full truncate">
                {label(v)}
              </Badge>
            ))}
          </div>
        ) : (
          <div className="px-2 py-6 text-center text-sm text-muted-foreground">No values yet</div>
        )}
      </div>
    </div>
  )
}
