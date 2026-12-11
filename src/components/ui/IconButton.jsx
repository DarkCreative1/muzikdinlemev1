import { forwardRef } from 'react'
import { Button as BaseButton } from '@base-ui/react/button'
import { cn } from '../../lib/utils.js'

export default forwardRef(function IconButton({ label, active = false, className, children, type = 'button', ...props }, ref) {
  return (
    <BaseButton ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn('icon-btn', active && 'is-active', className)}
      {...props}
    >
      {children}
    </BaseButton>
  )
})
