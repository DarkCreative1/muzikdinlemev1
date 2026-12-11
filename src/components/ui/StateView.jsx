import { Empty, EmptyDescription, EmptyMedia, EmptyTitle } from './Empty.jsx'
import { AlertTriangle, Music2, SearchX, WifiOff } from 'lucide-react'
import Button from './Button.jsx'

const icons = {
  empty: <Music2 size={34} strokeWidth={2.5} />,
  search: <SearchX size={34} strokeWidth={2.5} />,
  error: <WifiOff size={34} strokeWidth={2.5} />,
  alert: <AlertTriangle size={34} strokeWidth={2.5} />,
}

// Yükleme / Boş / Hata / Arama Durumları için Temaya Uyumlu Durum Görünümü
export default function StateView({
  kind = 'empty',
  icon,
  title,
  text,
  actionLabel,
  onAction,
  children,
}) {
  return (
    <Empty className="state-view" data-kind={kind} role="status">
      <EmptyMedia className="state-view__icon" aria-hidden="true">
        {icon ?? (icons[kind] || icons.empty)}
      </EmptyMedia>

      <EmptyTitle className="state-view__title">
        {title}
      </EmptyTitle>

      {text && (
        <EmptyDescription className="state-view__text">
          {text}
        </EmptyDescription>
      )}

      {actionLabel && onAction && (
        <Button variant="primary" onClick={onAction}>
          {actionLabel}
        </Button>
      )}

      {children}
    </Empty>
  )
}
