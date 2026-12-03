import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { Tone } from './core/types'
import ButtonControl from '@mui/material/Button'
import Chip from '@mui/material/Chip'

const classes = (primary: boolean, existing?: string) => ['app-button', primary ? 'primary' : 'secondary', existing ?? ''].join(' ')
type ButtonProps = {
  type?: ButtonHTMLAttributes<HTMLButtonElement>['type']
  onClick?: ButtonHTMLAttributes<HTMLButtonElement>['onClick']
  disabled?: boolean
  'aria-label'?: string
  className?: string
  'data-testid'?: string
  primary?: boolean
  children: ReactNode
}

export function Button({ primary = false, className, children, ...props }: ButtonProps) {
  return <ButtonControl {...props} variant={primary ? "contained" : "outlined"} className={classes(primary, className)}>{children}</ButtonControl>
}

export function StatusPill({ tone = 'neutral', children, 'data-testid': testId }: { tone?: Tone; children: ReactNode; 'data-testid'?: string }) {
  return <Chip size="small" data-testid={testId} className={"pill " + tone} label={children} />
}

export function LibraryRoot({ children }: { children: ReactNode }) {
  return <>{children}</>
}
