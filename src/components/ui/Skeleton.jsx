import { cn } from '../../lib/utils.js'

// shadcn/ui Skeleton, styled with Wavebox's theme tokens.
export default function Skeleton({ className, ...props }) {
  return <div data-slot="skeleton" className={cn('skeleton', className)} {...props} aria-hidden="true" />
}
