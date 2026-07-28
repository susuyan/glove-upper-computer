import type { ButtonHTMLAttributes } from 'react'
import type { LucideIcon } from 'lucide-react'

interface PanelIconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon
  label: string
}

export function PanelIconButton({ icon: Icon, label, className = '', ...props }: PanelIconButtonProps) {
  return (
    <button
      {...props}
      type={props.type ?? 'button'}
      className={`panel-icon-button${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={label}
    >
      <Icon aria-hidden="true" strokeWidth={1.8} />
    </button>
  )
}
