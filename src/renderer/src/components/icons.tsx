interface IconProps {
  className?: string
}

const paths = {
  copy: 'M9 9h11v12H9z M15 6V3H4v12h2',
  check: 'M4 12l5 5L20 6',
  plus: 'M12 5v14M5 12h14',
  summary: 'M5 5h14M5 10h14M5 15h10M5 20h6',
  write: 'M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1z M14 6l4 4M13 20h8',
  translate: 'M2 6h12M8 3v3M12 6Q10 14 3 17M5 9q2 4 6 6M12 21l5-12 5 12M14 17h6',
  tasks: 'M3 6l2 2 3-4M11 6h10M3 13l2 2 3-4M11 13h10M11 20h7',
  code: 'M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16',
  learn: 'M2 5q5-2 10 1 5-3 10-1v14q-5-2-10 1-5-3-10-1zM12 6v14',
  prompt: 'M4 4h16v13H9l-5 4zM8 9h8M8 13h5'
}

export function PromptIcon({ name, className = 'h-4 w-4' }: IconProps & { name: string }): React.ReactElement {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={paths[name as keyof typeof paths] ?? paths.prompt} />
    </svg>
  )
}

export function SearchIcon({ className = 'h-4 w-4' }: IconProps): React.ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.2-3.2" />
    </svg>
  )
}

export function ChevronRightIcon({ className = 'row-chevron' }: IconProps): React.ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}

export function CloseIcon({ className = 'h-4 w-4' }: IconProps): React.ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  )
}
