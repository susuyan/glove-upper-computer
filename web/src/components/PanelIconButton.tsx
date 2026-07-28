import type { ButtonHTMLAttributes, Ref } from 'react'
import type { LucideIcon } from 'lucide-react'

interface PanelIconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon
  label: string
  ref?: Ref<HTMLButtonElement>
}

export function PanelIconButton({ icon: Icon, label, className = '', ref, ...props }: PanelIconButtonProps) {
  return (
    <button
      {...props}
      ref={ref}
      type={props.type ?? 'button'}
      className={`panel-icon-button${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={label}
    >
      <Icon aria-hidden="true" strokeWidth={1.8} />
    </button>
  )
}
